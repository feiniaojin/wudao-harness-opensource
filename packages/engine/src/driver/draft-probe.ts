// 供应商草稿探活（spec: 2026-12-09-provider-draft-probe-design.md）。
//
// 零落盘：草稿只作为请求参数——本模块不 import 任何文件读写，也无法落盘。
// 矩阵固定两次：openai-chat(/chat/completions) → anthropic(/v1/messages)；
// 每次请求双发 Authorization: Bearer 与 x-api-key（实测多协议网关普遍接受
// 多种鉴权头，同请求双发是合法 HTTP 且不增加请求数）。
// anthropic 步骤额外发 "anthropic-version: 2023-06-01"（对齐生产探活
// settings-ops.ts 的做法；严格 anthropic 网关缺此头会 400 造成假阴性，
// 对 OpenAI 网关则该头 inert，故只挂 anthropic 步骤）。
//
// 计时说明（M2）：deps.now 用于「总预算」的粗算；单次超时走真实
// setTimeout 的 Promise.race（fetchOnce）。二者混用是有意的——测试用真
// timer 驱动单次超时、now 驱动「总预算是否已耗尽」的判定；真实运行时二者
// 都来自墙上时钟（Date.now / setTimeout），一致性无虞。测试里若注入假 now，
// 预算判定走假时钟而单次超时仍走真 timer——这是刻意的分工，不是缺陷。
import { truncateSafe } from "@wudao-org/core";
import { classifyTestResponse } from "./test-response.js";
import type { TestConnectionState } from "./test-connection-types.js";

/** 测试连接的人话失败态（自 settings-ops.ts 迁入：该文件已顶到 1797 行帽值，
 *  本弧的所有新增都必须落在这里；settings-ops 保留同名 re-export，
 *  provider-registry-ops.ts:51 的 import 路径零改动）。 */
export const TEST_MESSAGES: Readonly<Record<TestConnectionState, string>> = {
  ok: "连接成功",
  auth: "Key 无效或无余额——检查是否复制完整、账户是否有余额",
  network: "网络不通——检查网络或稍后再试",
  model: "模型名不存在——试试推荐模型",
  "no-key": "请先保存或粘贴 Key 再测试",
  "no-endpoint": "请先设置端点地址(WUDAO_BASE_URL)",
  http: "服务返回异常",
};

export interface ProbeDraftInput {
  readonly baseUrl: string;
  /** 表单里手选的协议（提示用；探测矩阵固定，不改变顺序）。 */
  readonly wire?: "openai-chat" | "anthropic" | "responses";
  readonly key?: string;
  readonly model?: string;
  /** 该 provider 已存的凭据（表单没填 Key 时的回落源，由调用方读出后传入——
   *  本模块不读凭据文件，零落盘）。 */
  readonly storedKey?: string;
  /** keyless 端点（Ollama/vLLM）：允许无 Key 探活。 */
  readonly keyless?: boolean;
  /** 仅用于回落已存凭据时定位（delegate 读它，probeDraft 不读文件）。 */
  readonly provider?: string;
}

export interface ProbeAttempt {
  readonly wire: string;
  readonly url: string;
  readonly status: number | null;
  readonly bodySnippet: string;
}

export interface ProbeDraftResult {
  readonly ok: boolean;
  readonly state: TestConnectionState;
  readonly message: string;
  readonly detectedWire?: "openai-chat" | "anthropic";
  readonly detectedAuth?: "bearer+x-api-key";
  /** 命中时实际使用的模型名（表单回填用——探活已在服务端拉过 /models）。 */
  readonly probeModel?: string;
  readonly attempts: readonly ProbeAttempt[];
  readonly effectiveBaseUrl: string;
}

export interface ProbeDraftDeps {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly totalBudgetMs?: number;
  readonly now?: () => number;
}

const PROBE_MODEL = "wudao-probe";
const DEFAULT_TIMEOUT_MS = 3_000;
const DEFAULT_TOTAL_BUDGET_MS = 10_000;

/** 端点规整：只去尾部 /。保留用户填入的 /v1——openai 端点的版本前缀由用户
 *  base 自带（http://h:1/v1 → /v1/chat/completions），不能统一剥离。 */
function trimBase(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

/** 地址卫生：0.0.0.0 是监听地址，不是可连接地址。 */
function sanitizeHost(base: string): { base: string; rewritten: boolean } {
  try {
    const u = new URL(base);
    if (u.hostname === "0.0.0.0") {
      u.hostname = "127.0.0.1";
      return { base: u.toString().replace(/\/$/, ""), rewritten: true };
    }
  } catch {
    /* 非法 URL 交给 fetch 去失败，归因走 network */
  }
  return { base, rewritten: false };
}

/** 拼探测 URL。anthropic 的 path 已自带 /v1；若 base 也以 /v1 结尾则剥掉重复的那段。 */
function stepUrl(base: string, hadV1: boolean, path: string): string {
  if (path.startsWith("/v1/")) {
    return hadV1 ? `${base}${path.slice(3)}` : `${base}${path}`;
  }
  return `${base}${path}`;
}

const MATRIX: readonly { wire: "openai-chat" | "anthropic"; path: string }[] = [
  { wire: "openai-chat", path: "/chat/completions" },
  { wire: "anthropic", path: "/v1/messages" },
];

/** 单次探测请求 + 硬超时。即便 fetch 实现忽略 abort signal（测试桩即如此），
 *  race 也会在 ms 后拒绝，保证探测不会无限等待。 */
async function fetchOnce(
  doFetch: typeof fetch,
  url: string,
  init: RequestInit,
  ms: number,
  controller: AbortController,
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("probe-timeout"));
    }, ms);
  });
  try {
    return await Promise.race([doFetch(url, init), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** 探活前先从 /models 取一个真实模型名。
 *
 *  2026-12-09 实测教训：占位名 "wudao-probe" 对需要真实模型的路由网关是**必然
 *  400**（workbuddy：`model [wudao-probe] service info not found`）——那不是
 *  「端点拒绝请求」，是「模型名不存在」，占位名把后者伪装成前者，用户完全无从
 *  下手。所以先问端点自己要一个模型；拿不到才退回占位名。
 */
async function resolveProbeModel(
  doFetch: typeof fetch,
  base: string,
  hadV1: boolean,
  headers: Record<string, string>,
  budgetMs: number,
): Promise<string[] | undefined> {
  const url = stepUrl(base, hadV1, "/models");
  const controller = new AbortController();
  try {
    const res = await fetchOnce(
      doFetch,
      url,
      { method: "GET", headers, signal: controller.signal },
      budgetMs,
      controller,
    );
    if (!res.ok) return undefined;
    const parsed = (await res.json().catch(() => undefined)) as { data?: unknown } | undefined;
    const rows = Array.isArray(parsed?.data) ? parsed.data : [];
    const ids: string[] = [];
    for (const row of rows) {
      const id = (row as { id?: unknown })?.id;
      if (typeof id === "string" && id !== "") ids.push(id);
    }
    return ids.length > 0 ? ids : undefined;
  } catch {
    return undefined;
  }
}

export async function probeDraft(deps: ProbeDraftDeps, input: ProbeDraftInput): Promise<ProbeDraftResult> {
  const doFetch = deps.fetchImpl ?? fetch;
  const perTryMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const budgetMs = deps.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  const trimmedBase = trimBase(input.baseUrl);
  const hadV1 = /\/v1$/.test(trimmedBase);
  const { base, rewritten } = sanitizeHost(trimmedBase);
  const pastedKey = input.key?.trim() ?? "";
  const key = pastedKey !== "" ? pastedKey : (input.storedKey?.trim() ?? "");
  // 模型名：表单给了就用；否则先向端点要一个真实模型（见 resolveProbeModel）。
  // 列表第一个不一定可用（实测：workbuddy 列表头部 hy4-preview-f 在上游
  // 无服务），矩阵每步失败后换下一个候选再试，最多试 3 个。
  let discoveredModels: string[] | undefined;
  let model = input.model?.trim() ?? "";
  if (model === "") {
    const probeHeaders: Record<string, string> = {};
    if (key !== "") {
      probeHeaders["Authorization"] = `Bearer ${key}`;
      probeHeaders["x-api-key"] = key;
    }
    const discovered = await resolveProbeModel(doFetch, base, hadV1, probeHeaders, Math.min(perTryMs, budgetMs));
    discoveredModels = discovered;
    if (discovered !== undefined && discovered.length > 0) model = discovered[0]!;
  }
  if (model === "") model = PROBE_MODEL;

  // spec §3.4 鉴权解析：表单有 Key 用表单的；没有则回落到该 provider 的已存
  // 凭据；两者都空且端点非 keyless → 直接报 no-key，**不发匿名探活**（匿名
  // 探活对需要鉴权的网关只会得到一个误导性的 401，说「Key 无效」）。
  if (key === "" && input.keyless !== true) {
    return {
      ok: false,
      state: "no-key",
      message: TEST_MESSAGES["no-key"],
      attempts: [],
      effectiveBaseUrl: base,
    };
  }

  const attempts: ProbeAttempt[] = [];
  // 用户手选的协议优先探测（表单里选 anthropic 就先打 /v1/messages），另一条
  // 作为兜底——选了也不算数，探测结论永远以实测为准。
  const ordered = input.wire === "anthropic"
    ? [MATRIX[1]!, MATRIX[0]!]
    : MATRIX;
  // 模型候选：表单指定的单个模型，或 /models 预取的前 3 个（实测：workbuddy
  // 列表头部 hy4-preview-f 上游无服务，第二个才是可用的）。每一步协议探测失败
  // 后换下一个候选重试，直到预算耗尽（上限 5 个候选——实测 workbuddy 可用模型排在第 4 位）。
  const modelCandidates = input.model !== undefined && input.model.trim() !== ""
    ? [model]
    : discoveredModels !== undefined
      ? discoveredModels.slice(0, 5)
      : [model];
  outer: for (const step of ordered) {
    for (const candidate of modelCandidates) {
    const elapsed = now() - startedAt;
    if (elapsed >= budgetMs) break;
    const url = stepUrl(base, hadV1, step.path);
    const controller = new AbortController();
    const tryBudget = Math.min(perTryMs, budgetMs - elapsed);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (key !== "") {
      headers["Authorization"] = `Bearer ${key}`;
      headers["x-api-key"] = key;
    }
    if (step.wire === "anthropic") {
      // 对齐生产探活（settings-ops）：严格 anthropic 网关缺此头会 400。
      headers["anthropic-version"] = "2023-06-01";
    }
    try {
      const res = await fetchOnce(
        doFetch,
        url,
        {
          method: "POST",
          headers,
          body: JSON.stringify({ model: candidate, messages: [{ role: "user", content: "ping" }], max_tokens: 1, stream: false }),
          signal: controller.signal,
        },
        tryBudget,
        controller,
      );
      const body = await res.text().catch(() => "");
      attempts.push({ wire: step.wire, url, status: res.status, bodySnippet: truncateSafe(body, 200) });
      if (res.ok) {
        const note = rewritten ? "（已把 0.0.0.0 换成 127.0.0.1 探测：0.0.0.0 是监听地址，不是可连接地址）" : "";
        return {
          ok: true,
          state: "ok",
          message: `${step.wire === "anthropic" ? "已自动识别为 Anthropic 协议（POST /v1/messages）" : "已自动识别为 OpenAI 协议（POST /chat/completions）"}，鉴权同时携带 Bearer 与 x-api-key${note}`,
          detectedWire: step.wire,
          detectedAuth: "bearer+x-api-key",
          probeModel: candidate,
          attempts,
          effectiveBaseUrl: base,
        };
      }
    } catch {
      // 传输层失败（超时 / 拒连 / DNS）：记一条网络尝试后终止——无谓再探下一种协议。
      attempts.push({ wire: step.wire, url, status: null, bodySnippet: "" });
      break outer;
    }
    } // next candidate
  }

  // 归因：优先非 404；全是 404 说明两条路径都不存在。
  const non404 = attempts.find((a) => a.status !== null && a.status !== 404);
  const pick = non404 ?? attempts[attempts.length - 1];
  const all404 = attempts.length > 0 && attempts.every((a) => a.status === 404);
  const state: TestConnectionState = pick === undefined
    ? "network"
    : all404
      ? "model"
      : classifyTestResponse(pick.status, pick.bodySnippet);
  const detail = pick?.bodySnippet !== undefined && pick.bodySnippet !== "" ? ` — ${pick.bodySnippet}` : "";
  const record = attempts
    .map((a) => `${a.wire}(${a.url}) → ${a.status ?? "网络错误"}`)
    .join("；");
  const head = all404
    ? "两种协议路径都不存在（全 404）——确认 baseUrl 是否少了或多了 /v1，或端口是否正确"
    : state === "network"
      ? "网络不通——检查网络或稍后再试"
      : state === "auth"
        ? "端点可达但鉴权失败——Key 可能无效，或该网关要求其它凭据头"
        : "端点可达但请求被拒";
  const sanitizeNote = rewritten ? "（已把 0.0.0.0 换成 127.0.0.1 探测）" : "";
  return {
    ok: false,
    state,
    message: `${head}${sanitizeNote}${detail}\n   尝试记录：${record}`,
    attempts,
    effectiveBaseUrl: base,
  };
}
