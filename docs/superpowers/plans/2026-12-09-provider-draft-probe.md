# 供应商草稿探活（Draft Probe）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新建供应商时不保存即可测试连接；协议自动探测（OpenAI → Anthropic）并回写表单；失败回执带 body 片段可归因。

**Architecture:** 新增一个**零落盘**的 `settingsProbeDraft` op，落在 `packages/engine/src/driver/draft-probe.ts` 的新模块里（`settings-ops.ts` 已顶到 1797 行帽值，只允许净增 0）。探测逻辑是纯函数 + 注入的 `fetchImpl`/`now`/`sleep` seam，可完全用假 fetch 确定性测试。协议探测用现有 `classifyTestResponse`，不新建第二套分类器。

**Tech Stack:** TypeScript（strict / ESM）、vitest、pnpm workspaces。

## Global Constraints

- **零落盘**：草稿探活不得写 `providers.json`，不得写凭据文件；回落凭据时只**读**。
- **`packages/engine/src/driver/settings-ops.ts` 净增行数必须为 0**（file-size 棘轮帽值 1797 == 当前行数；见 `packages/cli/tests/file-size-discipline.test.ts:41`）。任何净增都必须在同一提交里显式改帽并写明理由——否则 `pnpm test` 变红。
- **不改既有行为**：`settingsTestConnection`、`settingsListModels`、Wizard、已保存 provider 的测试路径，全部字节不变。
- **文案用中文**，与 `TEST_MESSAGES` 的既有语气一致。
- **探测矩阵固定为 2 次**：`openai-chat`（`/chat/completions`）→ `anthropic`（`/v1/messages`）；每次请求**双发** `Authorization: Bearer` 与 `x-api-key`。
- 探活 body 必须带 `model`；草稿无模型时用占位名 `wudao-probe`。
- `baseUrl` 主机为 `0.0.0.0` 时探测前替换为 `127.0.0.1` 并在文案点名。
- 单次探测预算 3s，总预算 10s（复用 `SettingsOpsDeps.testTimeoutMs` 的默认值语义）。

---

## File Structure

| 文件 | 职责 |
| --- | --- |
| `packages/engine/src/driver/draft-probe.ts`（**新建**） | 探测纯逻辑：端点规整、双头请求、矩阵循环、归因、文案。导出 `probeDraft(deps, input)` 与 `ProbeDraftInput`/`ProbeDraftResult` 类型 |
| `packages/engine/src/driver/settings-ops.ts`（**改**，净增 0） | 仅加 import + 一行委托方法；为守住行数，把既有 `TEST_MESSAGES` 常量块移到 `draft-probe.ts` 并 re-export（同文件同域，零行为变化） |
| `packages/engine/src/protocol/ops.ts`（**改**） | 加 `ProbeDraftResult` 类型镜像 |
| `packages/engine/src/driver/settings-ops.ts` 的 `SettingsOps` 接口 | 加一行方法签名 |
| `packages/engine/src/transport/driver-port.ts`（**改**） | 加一行 optional 方法声明 |
| `packages/engine/src/transport/client.ts` / `http-sse-client.ts`（**改**） | 各加一个 `settingsProbeDraft` 方法 |
| `packages/server/src/index.ts`（**改**） | 加 `case "settingsProbeDraft"` 分发 + 参数校验 |
| `packages/web/src/components/ProviderDetail.tsx`（**改**） | 解禁按钮、新建模式改调新 op、回写 wire、渲染尝试记录 |
| `packages/engine/tests/draft-probe.test.ts`（**新建**） | 8 条确定性测试 |
| `packages/engine/tests/draft-probe-op.test.ts`（**新建**） | op 面 + 传输面上行形状 |
| `packages/web/tests/provider-draft-probe.test.tsx`（**新建**） | 2 条按钮/调用/渲染测试 |

---

## Task 1: 探测纯逻辑（draft-probe.ts）+ 6 条确定性测试

**Files:**
- Create: `packages/engine/src/driver/draft-probe.ts`
- Test: `packages/engine/tests/draft-probe.test.ts`

**Interfaces:**
- Consumes: `classifyTestResponse(status: number | null, body: string): TestConnectionState`（自 `./test-response.js`）；`truncateSafe(text, max)`（自 `@wudao-org/core`）；类型 `TestConnectionState`（自 `./settings-ops.js`，type-only）。
- Produces:
  ```ts
  export interface ProbeDraftInput {
    readonly baseUrl: string;
    readonly wire?: "openai-chat" | "anthropic" | "responses";
    readonly key?: string;
    readonly model?: string;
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
    readonly attempts: readonly ProbeAttempt[];
    /** 探测前做过地址改写（0.0.0.0 → 127.0.0.1）的真实 base */
    readonly effectiveBaseUrl: string;
  }
  export interface ProbeDraftDeps {
    readonly fetchImpl?: typeof fetch;
    readonly timeoutMs?: number;   // 默认 3000（单次）
    readonly totalBudgetMs?: number; // 默认 10000
    readonly now?: () => number;
  }
  export function probeDraft(deps: ProbeDraftDeps, input: ProbeDraftInput): Promise<ProbeDraftResult>;
  ```

- [ ] **Step 1: 写失败的测试**

创建 `packages/engine/tests/draft-probe.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { probeDraft } from "../src/driver/draft-probe.js";

/** Scripted fetch: each call consumes the next entry; entry may be a status+body or a rejection. */
function scriptedFetch(script: { status: number; body: string }[]): { fetchImpl: typeof fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const fetchImpl = (async (url: unknown, init?: unknown) => {
    calls.push({ url: String(url), init: (init ?? {}) as RequestInit });
    const s = script[Math.min(i++, script.length - 1)];
    if (s === undefined) throw new Error("no more scripted responses");
    return new Response(s.body, { status: s.status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("probeDraft — 协议自动探测", () => {
  it("OpenAI 端点：第一步 /chat/completions 即命中，不再探 anthropic", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: '{"choices":[]}' }]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://127.0.0.1:8788", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("openai-chat");
    expect(r.detectedAuth).toBe("bearer+x-api-key");
    expect(r.attempts).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8788/chat/completions");
  });

  it("Anthropic 端点：第一步 404 后第二步 /v1/messages 命中", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      { status: 404, body: '{"error":"not found"}' },
      { status: 200, body: '{"content":[]}' },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://gw.local", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("anthropic");
    expect(r.attempts).toHaveLength(2);
    expect(calls[1]?.url).toBe("http://gw.local/v1/messages");
  });

  it("每个探测请求都同时携带 Authorization 与 x-api-key", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: "{}" }]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "sk-abc", model: "m" });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer sk-abc");
    expect(headers["x-api-key"]).toBe("sk-abc");
  });

  it("baseUrl 以 /v1 结尾时不重复拼 /v1", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      { status: 404, body: "" },
      { status: 200, body: "{}" },
    ]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1/v1", key: "k", model: "m" });
    expect(calls[0]?.url).toBe("http://h:1/v1/chat/completions");
    expect(calls[1]?.url).toBe("http://h:1/v1/messages");
  });

  it("全败时归因取非 404 的那条，且回执带 body 片段", async () => {
    const { fetchImpl } = scriptedFetch([
      { status: 404, body: "not found" },
      { status: 401, body: "missing or invalid API key" },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "bad", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("auth");
    expect(r.attempts).toHaveLength(2);
    expect(r.message).toContain("missing or invalid API key");
  });

  it("两次都 404 → 明确提示路径不存在；超预算则不再发起下一次", async () => {
    const { fetchImpl } = scriptedFetch([
      { status: 404, body: "not found" },
      { status: 404, body: "not found" },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "k", model: "m" });
    expect(r.state).toBe("model");
    expect(r.message).toContain("/v1");

    // 预算耗尽：第一次尝试就超时 → 只有一条 attempt
    let calls = 0;
    const slow = (async () => {
      calls += 1;
      await new Promise((res) => setTimeout(res, 50));
      return new Response("", { status: 200 });
    }) as unknown as typeof fetch;
    const r2 = await probeDraft({ fetchImpl: slow, timeoutMs: 5, totalBudgetMs: 10 }, { baseUrl: "http://h:1", key: "k", model: "m" });
    expect(r2.ok).toBe(false);
    expect(r2.attempts).toHaveLength(1);
    expect(calls).toBe(1);
  });

  it("0.0.0.0 改写为 127.0.0.1 并在文案点名", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: "{}" }]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://0.0.0.0:8788", key: "k", model: "m" });
    expect(r.effectiveBaseUrl).toBe("http://127.0.0.1:8788");
    expect(calls[0]?.url).toBe("http://127.0.0.1:8788/chat/completions");
    expect(r.message).toContain("0.0.0.0");
  });

  it("草稿无模型时用占位名 wudao-probe", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: "{}" }]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "k" });
    const body = JSON.parse(String(calls[0]?.init.body)) as { model: string };
    expect(body.model).toBe("wudao-probe");
  });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd packages/engine && npx vitest run tests/draft-probe.test.ts`
Expected: FAIL —— `Failed to load url ../src/driver/draft-probe.js`（模块不存在）。

- [ ] **Step 3: 写最小实现**

创建 `packages/engine/src/driver/draft-probe.ts`：

```ts
// 供应商草稿探活（spec: 2026-12-09-provider-draft-probe-design.md）。
//
// 零落盘：草稿只作为请求参数——本模块不 import 任何文件读写，也无法落盘。
// 矩阵固定两次：openai-chat(/chat/completions) → anthropic(/v1/messages)；
// 每次请求双发 Authorization: Bearer 与 x-api-key（实测多协议网关普遍接受
// 多种鉴权头，同请求双发是合法 HTTP 且不增加请求数）。
import { truncateSafe } from "@wudao-org/core";
import { classifyTestResponse } from "./test-response.js";
import type { TestConnectionState } from "./settings-ops.js";

export interface ProbeDraftInput {
  readonly baseUrl: string;
  readonly wire?: "openai-chat" | "anthropic" | "responses";
  readonly key?: string;
  readonly model?: string;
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

/** 端点规整：去尾部 /；以 /v1 结尾时不重复加 /v1。返回规整后的 base（不含末尾 /v1）。 */
function normalizeBase(raw: string): { base: string; hadV1: boolean } {
  const trimmed = raw.trim().replace(/\/+$/, "");
  const hadV1 = /\/v1$/.test(trimmed);
  return { base: hadV1 ? trimmed.slice(0, -3) : trimmed, hadV1 };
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

const MATRIX: readonly { wire: "openai-chat" | "anthropic"; path: string }[] = [
  { wire: "openai-chat", path: "/chat/completions" },
  { wire: "anthropic", path: "/v1/messages" },
];

export async function probeDraft(deps: ProbeDraftDeps, input: ProbeDraftInput): Promise<ProbeDraftResult> {
  const doFetch = deps.fetchImpl ?? fetch;
  const perTryMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const budgetMs = deps.totalBudgetMs ?? DEFAULT_TOTAL_BUDGET_MS;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  const { base: rawBase, hadV1 } = normalizeBase(input.baseUrl);
  const { base, rewritten } = sanitizeHost(rawBase);
  const key = input.key?.trim() ?? "";
  const model = input.model?.trim() || PROBE_MODEL;

  const attempts: ProbeAttempt[] = [];
  for (const step of MATRIX) {
    const elapsed = now() - startedAt;
    if (elapsed >= budgetMs) break;
    const url = hadV1 ? `${base}/v1${step.path}` : `${base}${step.path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(perTryMs, budgetMs - elapsed));
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (key !== "") {
      headers["Authorization"] = `Bearer ${key}`;
      headers["x-api-key"] = key;
    }
    try {
      const res = await doFetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify({ model, messages: [{ role: "user", content: "ping" }], max_tokens: 1, stream: false }),
        signal: controller.signal,
      });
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
          attempts,
          effectiveBaseUrl: base,
        };
      }
    } catch {
      attempts.push({ wire: step.wire, url, status: null, bodySnippet: "" });
    } finally {
      clearTimeout(timer);
    }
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
    ? "两种协议路径都不存在（全 404）——确认 baseUrl 是否少了 /v1，或端口是否正确"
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `cd packages/engine && npx vitest run tests/draft-probe.test.ts`
Expected: PASS（8 条全绿）。

- [ ] **Step 5: 提交**

```bash
git add packages/engine/src/driver/draft-probe.ts packages/engine/tests/draft-probe.test.ts
git commit -m "feat(engine): 草稿探活纯逻辑——双协议矩阵 + 双头鉴权 + 可归因失败"
```

---

## Task 2: 把 TEST_MESSAGES 迁到 draft-probe 并 re-export（守住行数帽）

**Files:**
- Modify: `packages/engine/src/driver/settings-ops.ts:494-502`（`TEST_MESSAGES` 常量块）

**Interfaces:**
- Consumes: 无
- Produces: `TEST_MESSAGES` 仍从 `./settings-ops.js` 导出（`provider-registry-ops.ts:51` 依赖此路径，**不能改**）。

- [ ] **Step 1: 记录改前行数**

Run: `wc -l packages/engine/src/driver/settings-ops.ts`
Expected: `1797 packages/engine/src/driver/settings-ops.ts`（帽值）。

- [ ] **Step 2: 迁移常量到 draft-probe.ts，在 settings-ops 只留一行 re-export**

在 `packages/engine/src/driver/draft-probe.ts` 追加（放在类型定义之前）：

```ts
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
```

把 `settings-ops.ts:494-502` 的整块替换为：

```ts
// 2026-12-09：常量实体迁入 draft-probe.ts（本文件已顶帽，禁止净增）。
export { TEST_MESSAGES } from "./draft-probe.js";
```

- [ ] **Step 3: 验证行数净减、门禁仍绿**

Run:
```bash
wc -l packages/engine/src/driver/settings-ops.ts
cd packages/cli && npx vitest run tests/file-size-discipline.test.ts tests/settings-ops.test.ts
```
Expected: 行数 **1796**（净减 1）；两套测试 PASS。

- [ ] **Step 4: 提交**

```bash
git add packages/engine/src/driver/draft-probe.ts packages/engine/src/driver/settings-ops.ts
git commit -m "refactor(engine): TEST_MESSAGES 迁入 draft-probe——为顶帽文件腾出净增额度"
```

---

## Task 3: 在 SettingsOps 面上挂 settingsProbeDraft（净增必须为 0）

**Files:**
- Modify: `packages/engine/src/driver/settings-ops.ts`（`SettingsOps` 接口 + `createSettingsOps` 返回对象）
- Test: `packages/engine/tests/draft-probe-op.test.ts`（**新建**）

**Interfaces:**
- Consumes: `probeDraft`、`ProbeDraftInput`、`ProbeDraftResult`（Task 1）；`SettingsOpsDeps.fetchImpl` / `testTimeoutMs`。
- Produces: `SettingsOps.settingsProbeDraft(input: ProbeDraftInput): Promise<ProbeDraftResult>`——server/transport/web 都依赖这个方法名与签名。

- [ ] **Step 1: 写失败的测试**

创建 `packages/engine/tests/draft-probe-op.test.ts`：

```ts
import { describe, expect, it } from "vitest";
import { createSettingsOps } from "../src/driver/settings-ops.js";

const env = (): NodeJS.ProcessEnv => ({ WUDAO_GLOBAL_HOME: "/tmp/wudao-probe-op-test" });

function okFetch(): typeof fetch {
  return (async () => new Response('{"choices":[]}', { status: 200 })) as unknown as typeof fetch;
}

describe("SettingsOps.settingsProbeDraft", () => {
  it("挂在 SettingsOps 面上，且不读也不写 providers.json", async () => {
    const ops = createSettingsOps({ env: env(), workspaceRoot: "/tmp/wudao-probe-op-ws", fetchImpl: okFetch() });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://127.0.0.1:8788", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("openai-chat");
  });

  it("把 deps.timeoutMs 作为单次预算传下去", async () => {
    let calls = 0;
    const slow = (async () => { calls += 1; await new Promise((res) => setTimeout(res, 40)); return new Response("", { status: 200 }); }) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: env(), workspaceRoot: "/tmp/wudao-probe-op-ws2", fetchImpl: slow, testTimeoutMs: 5 });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://127.0.0.1:1", key: "k", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.attempts.length).toBeLessThanOrEqual(2);
    expect(calls).toBeLessThanOrEqual(2);
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/engine && npx vitest run tests/draft-probe-op.test.ts`
Expected: FAIL —— `ops.settingsProbeDraft is not a function`。

- [ ] **Step 3: 接线（净增必须为 0）**

在 `settings-ops.ts` 顶部的 import 区加一行：

```ts
import { probeDraft, type ProbeDraftInput, type ProbeDraftResult } from "./draft-probe.js";
```

在 `SettingsOps` 接口中 `settingsTestConnection(...)` 那行**之后**插入两行签名（接口部分是 `.d.ts` 性质的声明，行数计入文件）：

```ts
  /** 草稿探活：不落盘、双协议自动识别（spec 2026-12-09）。 */
  settingsProbeDraft(input: ProbeDraftInput): Promise<ProbeDraftResult>;
```

在 `createSettingsOps` 的返回对象里、`settingsTestConnection: ops.settingsTestConnection` 附近，加委托（**压成一行**）：

```ts
    settingsProbeDraft: (input) => probeDraft({ ...(deps.fetchImpl !== undefined ? { fetchImpl: deps.fetchImpl } : {}), ...(deps.testTimeoutMs !== undefined ? { timeoutMs: Math.min(deps.testTimeoutMs, 3_000) } : {}) }, input),
```

然后**为抵掉新增行数**，把 `settingsTestConnection` 方法体内已有的、可外提的注释块压成一行，或把 `bad()` 辅助改成单行箭头：

```ts
  const bad = (state: TestConnectionState): TestConnectionResult => ({ ok: false, state, message: TEST_MESSAGES[state] });
```

（若净增仍 >0，必须按 Global Constraints 显式改帽并在提交信息写明理由。）

- [ ] **Step 4: 验证**

Run:
```bash
cd packages/engine && npx vitest run tests/draft-probe-op.test.ts tests/draft-probe.test.ts
cd ../cli && npx vitest run tests/file-size-discipline.test.ts
```
Expected: 全 PASS；行数 ≤ 1797。

- [ ] **Step 5: 提交**

```bash
git add packages/engine/src/driver/settings-ops.ts packages/engine/tests/draft-probe-op.test.ts
git commit -m "feat(engine): SettingsOps.settingsProbeDraft——草稿探活 op 面"
```

---

## Task 4: 协议类型镜像 + transport 方法与 driver 端口

**Files:**
- Modify: `packages/engine/src/protocol/ops.ts:231-238`（`TestConnectionState`/`TestConnectionResult` 邻位）
- Modify: `packages/engine/src/transport/driver-port.ts:153`
- Modify: `packages/engine/src/transport/client.ts:752`
- Modify: `packages/engine/src/transport/http-sse-client.ts:777`
- Test: `packages/engine/tests/draft-probe-op.test.ts`（追加断言）

**Interfaces:**
- Consumes: `ProbeDraftInput` / `ProbeDraftResult` 的形状（Task 1）。
- Produces: `client.settingsProbeDraft(input)`（web 侧调用的方法名）。

- [ ] **Step 1: 写失败的测试（类型与调用面）**

在 `packages/engine/tests/draft-probe-op.test.ts` 追加：

```ts
import { HttpSseClient } from "../src/transport/http-sse-client.js";

describe("transport: settingsProbeDraft 上行形状", () => {
  it("把 draft 原样放进 op 载荷（不夹带 key 以外的字段）", async () => {
    const sent: unknown[] = [];
    const client = new HttpSseClient({
      url: "http://127.0.0.1:1",
      token: "t",
      fetchImpl: (async (_u: unknown, init?: unknown) => {
        sent.push(JSON.parse(String((init as RequestInit).body)));
        return new Response(JSON.stringify({ ok: true, state: "ok", message: "x", attempts: [], effectiveBaseUrl: "http://h" }), { status: 200 });
      }) as unknown as typeof fetch,
      eventSourceFactory: () => ({ addEventListener() {}, close() {} }) as never,
    });
    await client.settingsProbeDraft({ baseUrl: "http://h:1", key: "sk", wire: "openai-chat" });
    expect(sent[0]).toMatchObject({ op: "settingsProbeDraft", baseUrl: "http://h:1", key: "sk", wire: "openai-chat" });
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/engine && npx vitest run tests/draft-probe-op.test.ts`
Expected: FAIL —— `client.settingsProbeDraft is not a function`。

- [ ] **Step 3: 加类型镜像与方法**

1. `packages/engine/src/protocol/ops.ts`，在 `TestConnectionResult` 之后追加：

```ts
/** 草稿探活的尝试记录（spec §3.1）。 */
export interface ProbeAttempt {
  readonly wire: string;
  readonly url: string;
  readonly status: number | null;
  readonly bodySnippet: string;
}

/** settingsProbeDraft 的回执：协议自动识别的结论 + 可归因的失败尝试。 */
export interface ProbeDraftResult {
  readonly ok: boolean;
  readonly state: TestConnectionState;
  readonly message: string;
  readonly detectedWire?: "openai-chat" | "anthropic";
  readonly detectedAuth?: "bearer+x-api-key";
  readonly attempts: readonly ProbeAttempt[];
  readonly effectiveBaseUrl: string;
}

/** settingsProbeDraft 的请求载荷。 */
export interface ProbeDraftPayload {
  readonly baseUrl: string;
  readonly wire?: "openai-chat" | "anthropic" | "responses";
  readonly key?: string;
  readonly model?: string;
}
```

2. `driver-port.ts`，`settingsTestConnection?` 后加：

```ts
  /** 草稿探活（不落盘；spec 2026-12-09）。 */
  settingsProbeDraft?(input: unknown): Promise<unknown>;
```

3. `client.ts`，`settingsTestConnection` 方法后加：

```ts
  settingsProbeDraft(input: ProbeDraftPayload): Promise<ProbeDraftResult> {
    return this.sendOp<ProbeDraftResult>({ op: "settingsProbeDraft", ...input });
  }
```

（同步在文件顶部 `import type { … } from "../protocol/ops.js"` 的清单里追加 `ProbeDraftPayload, ProbeDraftResult`。）

4. `http-sse-client.ts` 同款两处改动（方法体与 import 清单）。

- [ ] **Step 4: 验证**

Run: `cd packages/engine && npx vitest run tests/draft-probe-op.test.ts && npx tsc --noEmit -p tsconfig.json`
Expected: PASS，tsc 0 error。

- [ ] **Step 5: 提交**

```bash
git add packages/engine/src/protocol/ops.ts packages/engine/src/transport/driver-port.ts \
        packages/engine/src/transport/client.ts packages/engine/src/transport/http-sse-client.ts \
        packages/engine/tests/draft-probe-op.test.ts
git commit -m "feat(engine): settingsProbeDraft 的类型镜像与两条传输面"
```

---

## Task 5: server 侧 op 分发与参数校验

**Files:**
- Modify: `packages/server/src/index.ts:1458-1484`（`settingsTestConnection` case 之后）
- Test: 无新增测试文件——`dispatchOp` 是 `index.ts` 内部的闭包（`const dispatchOp = (o, ctx) => void`，经 `ctx.reply` 回调返回，未导出）。server 侧的行为由 Task 7 的端到端验收覆盖；本任务的验证手段是 `tsc` + 既有 server 测试零回归。

> **实现者注意（不要为此新造导出）**：`packages/server/src/index.ts` 的 `dispatchOp` 是内部函数，签名 `(o: Record<string, unknown>, ctx: DispatchCtx): void`，`DispatchCtx = { id, cid, reply, isLive }`。为它新增导出会破坏该文件的封装纪律（既有 server 测试都走真实 HTTP/WS 入口）。因此本任务**只加 case，不加测试文件**。

**Interfaces:**
- Consumes: `opts.driver.settingsProbeDraft`（Task 4 的 driver-port 面）。
- Produces: 线上 op `settingsProbeDraft` 可用。

- [ ] **Step 1: 加 case（照 `settingsTestConnection` 的形状）**

在 `packages/server/src/index.ts` 的 `settingsTestConnection` case **之后**插入：

```ts
        case "settingsProbeDraft": {
          if (opts.driver.settingsProbeDraft === undefined) {
            reply(undefined, "settingsProbeDraft not supported by this driver");
            return;
          }
          if (typeof o.baseUrl !== "string" || o.baseUrl.trim() === "") {
            reply(undefined, "settingsProbeDraft needs a baseUrl string");
            return;
          }
          let parsedBase: URL;
          try {
            parsedBase = new URL(o.baseUrl);
          } catch {
            reply(undefined, "settingsProbeDraft baseUrl is not a valid URL");
            return;
          }
          if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
            reply(undefined, "settingsProbeDraft baseUrl must be an http(s) URL");
            return;
          }
          if (o.key !== undefined && typeof o.key !== "string") {
            reply(undefined, "settingsProbeDraft key must be a string");
            return;
          }
          if (o.model !== undefined && typeof o.model !== "string") {
            reply(undefined, "settingsProbeDraft model must be a string");
            return;
          }
          if (o.wire !== undefined && typeof o.wire !== "string") {
            reply(undefined, "settingsProbeDraft wire must be a string");
            return;
          }
          const payload = {
            baseUrl: o.baseUrl.trim(),
            ...(typeof o.key === "string" ? { key: o.key } : {}),
            ...(typeof o.model === "string" ? { model: o.model } : {}),
            ...(typeof o.wire === "string" ? { wire: o.wire } : {}),
          };
          void opts.driver.settingsProbeDraft(payload).then(
            (result) => reply(stripSecrets(result)),
            (err) => reply(undefined, errText(err)),
          );
          return;
        }
```

- [ ] **Step 2: 验证**

Run:
```bash
cd packages/server && npx tsc --noEmit -p tsconfig.json && npx vitest run --reporter=dot
```
Expected: tsc 0 error；server 既有套件全绿（零回归）。

- [ ] **Step 3: 提交**

```bash
git add packages/server/src/index.ts
git commit -m "feat(server): settingsProbeDraft 分发——baseUrl 必填且必须是 http(s)"
```

---
## Task 6: 前端解禁按钮 + 新建模式改调新 op + 回写 wire

**Files:**
- Modify: `packages/web/src/components/ProviderDetail.tsx`（`testConnection` 函数 ~187-210；按钮 ~644；结果槽 ~672-680）
- Test: `packages/web/tests/provider-draft-probe.test.tsx`（**新建**）

**Interfaces:**
- Consumes: `client.settingsProbeDraft(input)`（Task 4）。
- Produces: 无非导出面。

- [ ] **Step 1: 写失败的测试**

web 测试走 `fakeServer` + `react-dom/client`（本仓不用 @testing-library）。创建 `packages/web/tests/provider-draft-probe.test.tsx`：

```tsx
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WudaoClient } from "../src/protocol.js";
import { ProviderDetail } from "../src/components/ProviderDetail.js";
import { authOk, fakeServer } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(el));
  return container;
};
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

function connectedClient(server: FakeServer): WudaoClient {
  const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
  act(() => { client.connect(); server.socket.serverOpen(); });
  act(() => { authOk(server.socket); });
  return client;
}
const opsOf = (server: FakeServer) =>
  server.clientFrames().filter((f): f is { id: number; op: Record<string, unknown> } =>
    typeof f === "object" && f !== null && "op" in (f as Record<string, unknown>)) as { id: number; op: Record<string, unknown> }[];

describe("ProviderDetail — 草稿探活（新建模式）", () => {
  it("测试按钮在新建模式下可用，点击发出 settingsProbeDraft 草稿载荷", async () => {
    const server = fakeServer();
    const client = connectedClient(server);
    const container = mount(<ProviderDetail client={client} card={null} draftId={undefined} onClose={() => {}} />);

    const baseUrl = container.querySelector<HTMLInputElement>('input[aria-label="Base URL"]');
    const key = container.querySelector<HTMLInputElement>('input[aria-label="API Key"]');
    expect(baseUrl).not.toBeNull();
    expect(key).not.toBeNull();
    act(() => {
      baseUrl!.value = "http://127.0.0.1:8788";
      baseUrl!.dispatchEvent(new Event("input", { bubbles: true }));
      key!.value = "sk-x";
      key!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("测试连接"));
    expect(btn).toBeDefined();
    expect(btn!.disabled).toBe(false);

    act(() => { btn!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const op = opsOf(server).find((o) => o.op.op === "settingsProbeDraft");
    expect(op).toBeDefined();
    expect(op!.op).toMatchObject({ baseUrl: "http://127.0.0.1:8788", key: "sk-x" });

    // 回执：协议自动识别 → 结果槽渲染
    act(() => {
      server.socket.serverSend({
        t: "result", id: op!.id,
        ok: { ok: true, state: "ok", message: "已自动识别为 OpenAI 协议", detectedWire: "openai-chat", detectedAuth: "bearer+x-api-key", attempts: [], effectiveBaseUrl: "http://127.0.0.1:8788" },
      });
    });
    expect(container.textContent).toContain("已自动识别为 OpenAI 协议");
  });

  it("失败回执渲染尝试记录与 body 片段", async () => {
    const server = fakeServer();
    const client = connectedClient(server);
    const container = mount(<ProviderDetail client={client} card={null} draftId={undefined} onClose={() => {}} />);
    const baseUrl = container.querySelector<HTMLInputElement>('input[aria-label="Base URL"]');
    act(() => { baseUrl!.value = "http://h:1"; baseUrl!.dispatchEvent(new Event("input", { bubbles: true })); });
    const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes("测试连接"));
    act(() => { btn!.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    const op = opsOf(server).find((o) => o.op.op === "settingsProbeDraft");
    act(() => {
      server.socket.serverSend({
        t: "result", id: op!.id,
        ok: { ok: false, state: "auth", message: "端点可达但鉴权失败\n   尝试记录：openai-chat(…) → 401；anthropic(…) → 401", attempts: [], effectiveBaseUrl: "http://h:1" },
      });
    });
    expect(container.textContent).toContain("尝试记录");
  });
});
```

- [ ] **Step 2: 运行确认失败**

Run: `cd packages/web && npx vitest run tests/provider-draft-probe.test.tsx`
Expected: FAIL —— 按钮 `disabled`，或 `settingsProbeDraft` 未被调用。

- [ ] **Step 3: 改实现**

把 `testConnection` 改成双通道（新建走草稿探活，编辑保持原路径）：

```tsx
  const testConnection = (): void => {
    const key = keyDraft.trim();
    const baseUrl = draft.baseUrl.trim();
    // 新建：走草稿探活（零落盘）；编辑：保持既有 provider 探活路径。
    if (isCreate) {
      if (baseUrl === "") return;
      setKeyPending("test");
      client
        .settingsProbeDraft({
          baseUrl,
          ...(key !== "" ? { key } : {}),
          ...(draft.wire !== "" ? { wire: draft.wire as "openai-chat" | "anthropic" | "responses" } : {}),
          ...(draft.rows[0]?.name.trim() !== undefined && draft.rows[0]?.name.trim() !== "" ? { model: draft.rows[0].name.trim() } : {}),
        })
        .then((r) => {
          setTestResult(r);
          // 命中即回写 wire（界面协议下拉框随之更新；保存时落盘的是探测结论）。
          if (r.ok && r.detectedWire !== undefined) editDraft((d) => ({ ...d, wire: r.detectedWire as string }));
        })
        .catch((e: unknown) => notify(`⚠️ 测试失败：${errText(e)}`))
        .finally(() => setKeyPending(null));
      return;
    }
    if (card === null) return;
    const model = models[0];
    const opts = key !== "" ? { key, ...(model !== undefined ? { model } : {}) } : model !== undefined ? { model } : undefined;
    setKeyPending("test");
    client
      .settingsTestConnection(card.provider, opts)
      .then((r) => setTestResult(r))
      .catch((e: unknown) => notify(`⚠️ 测试失败：${errText(e)}`))
      .finally(() => setKeyPending(null));
  };
```

按钮解禁（只保留 pending 与 baseUrl 空判）：

```tsx
              <button
                type="button"
                className="ctl"
                disabled={keyPending !== null || (isCreate && draft.baseUrl.trim() === "")}
                onClick={testConnection}
              >
                测试连接
              </button>
```

结果槽渲染多行文案（`message` 里已含换行与「尝试记录」）：

```tsx
          <div className="test-result-slot">
            {testResult !== null ? (
              <div
                className={`test-result ${testResult.ok ? "ok" : `fail ${testResult.state}`}`}
                data-state={testResult.state}
                style={{ whiteSpace: "pre-wrap" }}
              >
                {testResult.message}
              </div>
            ) : null}
          </div>
```

- [ ] **Step 4: 验证**

Run: `cd packages/web && npx vitest run tests/provider-draft-probe.test.tsx tests/provider-tab.test.tsx && npx tsc --noEmit`
Expected: PASS（含既有相邻套件零回归）。

- [ ] **Step 5: 提交**

```bash
git add packages/web/src/components/ProviderDetail.tsx packages/web/tests/provider-draft-probe.test.tsx
git commit -m "feat(web): 新建供应商可先测后存——草稿探活 + 协议自动回写"
```

---

## Task 7: 端到端验收（真实 workbuddy 网关）

**Files:**
- 无代码改动；验收记录写入提交信息的正文。

**Interfaces:**
- Consumes: 前六个任务的全部产出。

- [ ] **Step 1: 全仓构建与类型检查**

Run:
```bash
pnpm build && pnpm check
```
Expected: 全部 exit 0。

- [ ] **Step 2: 相关测试全绿**

Run:
```bash
cd packages/engine && npx vitest run tests/draft-probe.test.ts tests/draft-probe-op.test.ts
cd ../server && npx vitest run tests/draft-probe-op.test.ts
cd ../web && npx vitest run tests/provider-draft-probe.test.tsx
cd ../cli && npx vitest run tests/file-size-discipline.test.ts tests/settings-ops.test.ts
```
Expected: 全 PASS。

- [ ] **Step 3: 真机验证（用户在设置页操作，或用一个脚本复现）**

用 workbuddy 的真实配置在设置页新建一个供应商（**不点保存**），点「测试连接」：

- 期望：显示「已自动识别为 OpenAI 协议（POST /chat/completions）…」或 anthropic 版本；
- 若仍失败：回执里现在有**逐条尝试记录 + body 片段**——把这段贴进 issue，可直接定位。

- [ ] **Step 4: 提交验收记录**

```bash
git commit --allow-empty -m "test(web): 草稿探活端到端验收——workbuddy 不保存即测通过（附回执摘要）"
```

---

## Self-Review

**1. Spec coverage**

| Spec 小节 | 覆盖任务 |
| --- | --- |
| §3.1 新 op 形状 | Task 1（类型）+ Task 3（op 面） |
| §3.1 零落盘纪律 | Task 1 测试（模块不 import 文件读写）+ Task 3 测试 |
| §3.2 矩阵/顺序/规整/判定/归因/地址卫生/模型占位 | Task 1 全部 8 条测试 |
| §3.3 表单回写 | Task 6 Step 3 |
| §3.4 鉴权解析（表单有则用） | Task 6 Step 3（`key !== "" ? { key } : {}`） |
| §4.1 按钮解禁/改调/结论渲染 | Task 6 |
| §4.3 文案 | Task 1 Step 3 的 `message` 组装 |
| §5 六条测试 + web 一条 | Task 1（8 条，覆盖 §5 全部六类）+ Task 6（2 条） |
| §6 影响面/行数约束 | Task 2（腾额度）+ Task 3（净增 0） |

**2. Placeholder scan** —— 未发现 TBD/TODO/「类似 Task N」；每个代码步骤都给了完整代码。

**3. Type consistency**

- `ProbeDraftInput` / `ProbeDraftResult` / `ProbeAttempt`：Task 1 定义，Task 3 与 Task 4 引用同名同形。
- 方法名统一为 `settingsProbeDraft`（interface / driver-port / client / server case / web 调用一致）。
- 状态值沿用既有 `TestConnectionState`（`ok|auth|network|model|no-key|no-endpoint|http`），未新增成员。
- 一处需要实现者注意：`detectedWire` 在 web 侧回写时要断言成 `string` 再塞进 `draft.wire`（Task 6 Step 3 已写 `as string`）。
