// 调研 143 #2（dsh-computer-use 四层的我方装配面）+ 143 #3 增量（身份置信
// 度双阈值门）+ 143 #4 收尾控制族（图片能力门控的投递边界守卫 + 跨进程防重放
// 打字熔断 + expect 验证/防循环）—— withComputerControls：在既有 computer 十
// 工具面外挂控制（渐进暴露门 → 读控租约 → 动作面身份置信度门 → 敏感目标一
// 次性确认 → 跨进程打字防重放 → 底层执行 → observe 读后核租约/diff 投影 →
// expect 验证/防循环 → 投递边界守卫），全部经 ComputerToolOptions.controls 缝
// opt-in——controls 缺席时十面字节级不变（既有 computer 家族回归的根保证，
// 也是默认装配零冷点的原因：工具列表字节不动，M24 前缀稳定）。
// 层序（每层先于底层工具的副作用）：
//   1. 渐进暴露——observe 相位下动作面 typed 拒（授权缝一次成局）；
//   2. 读控租约——read=读面（observe/capture/wait），control=操作面；目标
//      app：ref 路径=观察表 app、app_activate=args.app、坐标/焦点路径=""
//      （前台通配——结构不可知时的唯一入口）；observe 无 app 参数时读后按
//      table.app 核（内容未发射前拦下——helper 读过进程内存，模型上下文零进）；
//   3. 身份置信度门（143 #3）——动作面 ax: 稳定 ID 多候选歧义：唯一=直达、
//      中间带=拒执行+回退全量表自判、下阈以下=拒执行防打错目标；diff 投影
//      的帧对齐置信度门在层 5 内（回退全量+identity-low-confidence 标注）；
//   4. 敏感确认——type/click 的 ref 目标命中密码框/支付面判据 → 确认缝铸
//      令牌（sha256(动作+observationId+TTL)）即铸即焚单次消费；确认缝缺席
//      → fail-closed（dsh approval-policy never 姿态）。坐标/焦点路径无结构
//      身份可判——不在本判据面（诚实边界：那两条路走租约+ask 管线守门）；
//   4.5 跨进程打字防重放（143 #4，Reasonix input_guard 同形）——computer_type
//      执行前向文件锁登记簿 reserve 签名（app/窗口/状态哈希/目标/文本哈希）；
//      命中重放（另一进程/车道或近期重试向同一目标输入相同文本）→ 熔断停
//      手并报冲突；登记簿基建故障 → fail-open（回执附护栏缺席注记，绝不因
//      护栏自身故障阻合法输入）；
//   5. 底层执行（+ observe 的读后核租约与 diff 投影）；
//   5.5 expect 验证/防循环（143 #4，Reasonix expect 同形）——动作带 expect 断言
//      时动作后采样观察核对（settle 判「停」、expect 判「成」）；验证失败/观察
//      无变化计连击，达阈 → 「疑似无进展循环已熔断」带最后观察摘要；expect
//      参数只在 expect.enabled 时挂上动作面 schema（缺省零字节）；
//   6. 投递边界守卫（143 #4，Reasonix _guard_visual_result 同形）——宿主视觉
//      通道关时任何带图结果剥图换文字面（防御纵深，盖未来附图面）。
import type { Tool, ToolResult, ToolUpdateFn } from "@wudao-org/core";
import { ComputerConfirmationManager, sensitiveTargetReason } from "./confirmations.js";
import { ComputerLeaseManager } from "./leases.js";
import type { ComputerLeaseGrantRule, ComputerLeaseIdentity, ComputerLeaseScope } from "./lease-types.js";
import {
  COMPUTER_ACTION_TOOL_NAMES,
  COMPUTER_READ_TOOL_NAMES,
  createComputerExposureGate,
  type ComputerExposureGate,
} from "./exposure.js";
import { projectObservationDiff, renderDiffReceipt, OBSERVE_DIFF_MAX_BYTES } from "./diff.js";
import {
  IDENTITY_CONFIDENCE_HIGH,
  IDENTITY_CONFIDENCE_LOW,
  identityConfidenceBand,
  renderIdentityFallbackNote,
  stableIdConfidence,
  type IdentityThresholds,
} from "./identity.js";
import { displayRole, isEmptyObservation } from "./exec.js";
import type { ObserveTable } from "./exec.js";
import type { ObserveState } from "./observe-tools.js";
import { annotateElementLine, elementStableId, isStableIdRef, resolveStableId } from "./element-id.js";
import { ComputerInputGuard } from "./input-guard.js";
import {
  EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES,
  parseExpectArg,
  renderExpectFuse,
  verifyExpectation,
  type ComputerExpectInput,
} from "./expect.js";
import { guardVisualResult, hostVisionEnabled } from "./vision-gate.js";
import type { ComputerVisionSeam } from "./tool-helpers.js";
import { err } from "./tool-helpers.js";

/** 调研 143 #4 — 动作面的 expect 参数 schema（只在 expect.enabled 时挂上；
 *  Reasonix SKILL 的三断言形：text_present 全部出现才算过、text_absent 全部
 *  不出现才算过、contains=true 子串宽容）。 */
const EXPECT_PARAM_SCHEMA = {
  type: "object" as const,
  description: "动作后自动验证（期望目标状态变化）：动作执行并停稳后采样界面元素表核对断言，通过=已生效即结束；全部不满足才失败。连续失败/观察无变化会触发无进展熔断。",
  properties: {
    text_present: { type: ["string", "array"] as const, items: { type: "string" as const }, description: '期望出现的文本（如 "已完成"）——元素标题/值等值匹配；给数组则全部出现才算过。' },
    text_absent: { type: ["string", "array"] as const, items: { type: "string" as const }, description: '期望消失的文本（如 "加载中"）——全部不出现才算过；给数组同理。' },
    contains: { type: "boolean" as const, description: "true=改子串匹配（宽容 UIA 文本首尾空白）；缺省=等值匹配。" },
  },
  additionalProperties: false as const,
};

/** 交互授权缝的统一答案形（dsh approval outcome 的我方窄化）。 */
export type ControlApproval = "approved" | "rejected" | "cancelled";

/** computer 面四层控制的装配缝（宿主 opt-in；任何子缝缺席=该层不激活或
 *  fail-closed，见各层注记）。 */
export interface ComputerControls {
  /** 四维身份源（车道/会话/轮）。缺席 → 单车道固定身份（主车道等价物）。 */
  readonly identity?: () => ComputerLeaseIdentity;
  /** 第 3 层：敏感目标一次性确认。request 缺席 → 敏感动作 fail-closed 拒。 */
  readonly confirmations?: {
    readonly ttlMs?: number;
    readonly request?: (req: { readonly tool: string; readonly target: string; readonly reason: string }) => Promise<ControlApproval>;
  };
  /** 第 2 层：读控租约。配 grants/allowAllApps 静态直通；request 缺席 →
   *  未配置的 app fail-closed 拒（不给静默放行）。 */
  readonly leases?: {
    readonly grants?: readonly ComputerLeaseGrantRule[];
    readonly allowAllApps?: boolean;
    readonly controlTtlMs?: number;
    readonly request?: (req: { readonly scope: ComputerLeaseScope; readonly app: string; readonly laneId: string; readonly reason: string }) => Promise<ControlApproval>;
  };
  /** 第 1 层：渐进暴露。progressive=true → 初始 observe-only；动作面首调
   *  经 requestActAccess 问用户（批准 → act 一次成局）。progressive 缺席 →
   *  全量可用（默认装配不变）。 */
  readonly exposure?: {
    readonly progressive?: boolean;
    readonly requestActAccess?: () => Promise<boolean>;
  };
  /** 第 4 层：观察 diff 投影。enabled 缺席 → 全量回执照旧。 */
  readonly diff?: {
    readonly enabled?: boolean;
    readonly maxBytes?: number;
  };
  /** 调研 143 #3 — 身份置信度双阈值门（pi-computer-use 同形）：① diff 投影
   *  的帧对齐置信度（需 diff.enabled 同开——无投影即无可回退）；② 动作面
   *  ax: 稳定 ID 多候选歧义。enabled 缺席 → 两处均按既有语义（143-2
   *  字节级不变）。high/low 缺省 = identity.ts 的单点常量。 */
  readonly identityConfidence?: {
    readonly enabled?: boolean;
    readonly high?: number;
    readonly low?: number;
  };
  /** 调研 143 #4 — 跨进程防重放打字熔断（Reasonix input_guard 同形）。
   *  registryPath 缺席 → tmpdir 按用户隔离的缺省位（同机跨进程汇合；宿主要
   *  按工作区隔离时显式给）。reserve 命中重放 → 熔断停手报冲突；登记簿基建
   *  故障 → fail-open。TTL 缺省 600s（INPUT_GUARD_TTL_MS）。 */
  readonly inputGuard?: {
    readonly registryPath?: string;
    readonly ttlMs?: number;
  };
  /** 调研 143 #4 — 动作后 expect 验证 + 防循环熔断（Reasonix expect 同形）。
   *  enabled 缺席 → 动作面 schema 不含 expect 参数、零验证零采样（缺省字节
   *  零变化）。maxConsecutiveFailures 缺省 = EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES。 */
  readonly expect?: {
    readonly enabled?: boolean;
    readonly maxConsecutiveFailures?: number;
  };
}

const DEFAULT_IDENTITY: ComputerLeaseIdentity = { laneId: "main", sessionId: "main", turn: 0 };

/** 包装十工具面（纯装饰：不改工具定义字节，只拦 execute——expect.enabled 的
 *  动作面 schema 扩展是唯一的声明过例外：opt-in 宿主自担冷点）。 */
export function withComputerControls(
  tools: readonly Tool[],
  wiring: {
    readonly controls?: ComputerControls;
    readonly observeState: ObserveState;
    /** 调研 143 #4 — 投递边界守卫的宿主 envelope（缺席 → 边界守卫不激活；
     *  源头门（screen_capture/observe 的 typed 拒）不受影响）。 */
    readonly vision?: ComputerVisionSeam;
    /** 调研 143 #4 — expect 动作后采样缝（settle 引擎的同一采样器）。 */
    readonly sampleObserve?: (appParam: string | undefined) => Promise<ObserveTable | undefined>;
    /** 调研 143 #4 — guard TTL 时钟/重试等待缝（缺省 Date.now/setTimeout）。 */
    readonly now?: () => number;
    readonly sleep?: (ms: number) => Promise<void>;
  },
): Tool[] {
  const { controls, observeState } = wiring;
  if (controls === undefined) return [...tools];
  const vision = wiring.vision;
  const sampleObserve = wiring.sampleObserve;
  const identity = (): ComputerLeaseIdentity => controls.identity?.() ?? DEFAULT_IDENTITY;
  const gate: ComputerExposureGate = createComputerExposureGate(controls.exposure?.progressive === true ? "observe" : "act");
  const confirmations = new ComputerConfirmationManager({ ...(controls.confirmations?.ttlMs !== undefined ? { ttlMs: controls.confirmations.ttlMs } : {}) });
  const leases = controls.leases === undefined ? undefined : new ComputerLeaseManager({
    ...(controls.leases.grants !== undefined ? { grants: controls.leases.grants } : {}),
    ...(controls.leases.allowAllApps !== undefined ? { allowAllApps: controls.leases.allowAllApps } : {}),
    ...(controls.leases.controlTtlMs !== undefined ? { controlTtlMs: controls.leases.controlTtlMs } : {}),
  });
  const diffOn = controls.diff?.enabled === true;
  const diffMaxBytes = controls.diff?.maxBytes ?? OBSERVE_DIFF_MAX_BYTES;
  const identityOn = controls.identityConfidence?.enabled === true;
  const identityThresholds: IdentityThresholds = {
    high: controls.identityConfidence?.high ?? IDENTITY_CONFIDENCE_HIGH,
    low: controls.identityConfidence?.low ?? IDENTITY_CONFIDENCE_LOW,
  };
  // 调研 143 #4 — 本件三员的装配态。
  const inputGuard = controls.inputGuard === undefined ? undefined : new ComputerInputGuard({
    ...(controls.inputGuard.registryPath !== undefined ? { registryPath: controls.inputGuard.registryPath } : {}),
    ...(controls.inputGuard.ttlMs !== undefined ? { ttlMs: controls.inputGuard.ttlMs } : {}),
    ...(wiring.now !== undefined ? { now: wiring.now } : {}),
    ...(wiring.sleep !== undefined ? { waitMs: wiring.sleep } : {}),
  });
  const expectOn = controls.expect?.enabled === true;
  const expectMaxFails = controls.expect?.maxConsecutiveFailures ?? EXPECT_FUSE_MAX_CONSECUTIVE_FAILURES;
  /** expect 连击计数（闭包态随工具集=会话生命周期）：带 expect 的动作验证
   *  失败/观察无变化 +1；验证通过清零；熔断后不清零（仍失败仍熔断，成功即
   *  解除——比「一次性永久断电」更窄的熔断语义）。 */
  let expectStreak = 0;

  /** 目标 app 解析：动作面（type/click/scroll/drag 的 ref 端=观察表 app；
   *  app_activate=args.app；其余坐标/焦点路径="" 前台通配）。 */
  const actionTargetApp = (toolName: string, args: Record<string, unknown>): string => {
    if (toolName === "app_activate") return typeof args["app"] === "string" ? args["app"] as string : "";
    const hasRef = toolName === "computer_drag"
      ? args["startRef"] !== undefined || args["endRef"] !== undefined
      : args["ref"] !== undefined;
    if (hasRef) return observeState.lastObservation?.table.app ?? "";
    return "";
  };

  /** 租约问询+落册编排（ask → seam；拒绝 → 会话域终局）。返回 undefined=放行。 */
  const ensureLease = async (scope: ComputerLeaseScope, app: string, reason: string): Promise<string | undefined> => {
    if (leases === undefined) return undefined;
    const id = identity();
    const decision = leases.decide(id, app, scope);
    if (decision.kind === "granted") return undefined;
    if (decision.kind === "denied") return decision.reason;
    const request = controls.leases?.request;
    if (request === undefined) {
      return `computer ${scope} 租约缺席：${app === "" ? "前台应用" : app} 未配置授权且本会话无交互授权缝——fail-closed；请在宿主侧配置 computer 租约（grants/allowAllApps）或接入授权缝`;
    }
    const outcome = await request({ scope, app, laneId: id.laneId, reason });
    if (outcome === "approved") {
      if (scope === "read") leases.grantRead(id.sessionId, app);
      else leases.grantControl(id, app);
      return undefined;
    }
    if (outcome === "rejected") {
      leases.deny(id.sessionId, app, scope);
      return `computer ${scope} 租约：${app === "" ? "前台应用" : app} 的授权被拒绝——本会话不再重试`;
    }
    return `computer ${scope} 租约请求被取消（${app === "" ? "前台应用" : app}）`;
  };

  /** 敏感目标确认编排（判据命中 → 确认缝；批准 → 铸令牌即铸即焚单次消费）。 */
  const ensureConfirmation = async (toolName: string, args: Record<string, unknown>): Promise<string | undefined> => {
    if (toolName !== "computer_type" && toolName !== "computer_click") return undefined;
    const rawRef = args["ref"];
    if (typeof rawRef !== "string" || rawRef === "") return undefined;
    const observation = observeState.lastObservation;
    if (observation === undefined) return undefined; // 无观察 → 底层工具自会拒（stale 族）
    const ref = isStableIdRef(rawRef) ? resolveStableId(rawRef, observation.refs) : rawRef;
    if (ref === undefined) return undefined; // 稳定 ID 未命中 → 底层拒
    const entry = observation.refs.get(ref);
    if (entry === undefined) return undefined;
    const reason = sensitiveTargetReason(toolName, entry);
    if (reason === undefined) return undefined;
    const request = controls.confirmations?.request;
    if (request === undefined) {
      return `${reason}——但本会话未接入确认缝（approval 缝缺席）：fail-closed 拒绝执行；请用户手动完成该动作，或由宿主接入 computer 确认缝`;
    }
    const target = `[${ref}] ${displayRole(entry.role)}${entry.title !== "" ? `「${entry.title}」` : ""}`;
    const outcome = await request({ tool: toolName, target, reason });
    if (outcome !== "approved") {
      return outcome === "rejected"
        ? `${reason}——用户已拒绝；不要重试同一动作，改走其它路径或询问用户`
        : `${reason}——确认被取消`;
    }
    // 即铸即焚：令牌绑定精确动作参数+本次 observationId+TTL，单次消费——
    // 同参数重放需重新确认（审批与动作哈希绑定纪律）。
    const minted = confirmations.mint(args, observation.sha256);
    const consumed = confirmations.consume(minted.token, args, observation.sha256);
    if (!consumed.ok) return `${toolName}: ${consumed.reason}`;
    return undefined;
  };

  /** 调研 143 #3 — 动作面身份置信度门：ax: 稳定 ID 多候选歧义 → 双阈值。
   *  唯一候选=高置信直达（既有语义）；中间带=拒执行 + 自动回退全量表
   *  （identity-low-confidence 标注——模型拿完整表自判后用精确 [eN] 重发）；
   *  下阈以下=拒执行（防打错目标），只给重观察出路、不发撞名表。eN 编号
   *  是当次快照的精确索引（helper sha 守卫）→ 恒高置信，门零打扰；坐标/
   *  焦点路径无结构身份，不在本判据面（与敏感确认同界的诚实边界）。 */
  const ensureActionIdentity = (toolName: string, args: Record<string, unknown>): string | undefined => {
    if (!identityOn || !COMPUTER_ACTION_TOOL_NAMES.has(toolName)) return undefined;
    const rawRef = args["ref"];
    if (typeof rawRef !== "string" || !isStableIdRef(rawRef)) return undefined;
    const observation = observeState.lastObservation;
    if (observation === undefined) return undefined; // 无观察 → 底层 stale 族自拒
    let candidates = 0;
    for (const entry of observation.refs.values()) {
      if (elementStableId(entry.role, entry.title) === rawRef) candidates += 1;
    }
    if (candidates <= 1) return undefined; // 唯一（或未命中——底层typed拒）→ 既有语义
    const confidence = stableIdConfidence(candidates);
    const band = identityConfidenceBand(confidence, identityThresholds);
    if (band === "high") return undefined;
    if (band === "middle") {
      // 中间带：不执行 + 全量表自判（「自动回退全量观察」的动作面形——
      // 表来自 lastObservation，零新观察零派生）。
      const table = observation.table.elementLines
        .map((l) => annotateElementLine(l, observation.refs))
        .join("\n");
      return `${toolName}: [identity-low-confidence] 稳定 ID ${rawRef} 在当前观察里有 ${candidates} 个撞名候选，身份匹配置信度 ${confidence.toFixed(2)}（中间带：≥low ${identityThresholds.low} 且 <high ${identityThresholds.high}）——拒绝按猜测执行，已自动回退全量观察，请从下方完整元素表自判目标后用精确 [eN] 编号重发：\n${table}`;
    }
    return `${toolName}: [identity-low-confidence] 稳定 ID ${rawRef} 在当前观察里有 ${candidates} 个撞名候选，身份匹配置信度 ${confidence.toFixed(2)} 低于下阈 ${identityThresholds.low}——拒绝执行（防打错目标）。请重新 screen_observe 后用精确 [eN] 编号（或带位置区分的 @ax: ID）重试。`;
  };

  return tools.map((tool) => {
    const isRead = COMPUTER_READ_TOOL_NAMES.has(tool.name);
    const isAction = COMPUTER_ACTION_TOOL_NAMES.has(tool.name);
    if (!isRead && !isAction) return tool; // 非本面工具（未来新增员）原样透传
    const underlying = tool.execute.bind(tool);
    /** 1–5.5 控制层主体（从原 wrapped 体逐字承接 + 143 #4 两新员；箭头函数
     *  在 controls 非空收窄之后成局——闭包捕获保持窄化）。 */
    const runWithControls = async (args: Record<string, unknown>, onUpdate?: ToolUpdateFn, signal?: AbortSignal): Promise<ToolResult> => {
      // 1. 渐进暴露门（动作面在 observe 相位 → 授权缝问询；批准且门真开
      //    了才放行——locked 相位不越级）。
      const exposureRefusal = gate.refusalFor(tool.name);
      if (exposureRefusal !== undefined) {
        const ask = controls.exposure?.requestActAccess;
        const opened = isAction && ask !== undefined && await ask() ? gate.authorizeAct() : false;
        if (!opened) return err(exposureRefusal);
      }
      // 2. 读控租约（pre：目标 app 结构可知时先问后读）。
      if (leases !== undefined) {
        const scope: ComputerLeaseScope = isRead ? "read" : "control";
        if (!(tool.name === "app_list")) {
          let app: string | undefined;
          if (tool.name === "screen_observe") {
            app = typeof args["app"] === "string" && args["app"] !== "" ? args["app"] as string : undefined;
          } else if (isRead) {
            app = tool.name === "computer_wait" ? observeState.lastObservation?.table.app ?? "" : "";
          } else {
            app = actionTargetApp(tool.name, args);
          }
          if (app !== undefined) {
            const refusal = await ensureLease(scope, app, `${scope} 租约请求：${tool.name} → ${app === "" ? "前台应用" : app}`);
            if (refusal !== undefined) return err(refusal);
          }
        }
      }
      // 3. 调研 143 #3 — 动作面身份置信度门（先于敏感确认：被拒的动作
      //    不打扰用户确认）。
      const identityRefusal = ensureActionIdentity(tool.name, args);
      if (identityRefusal !== undefined) return err(identityRefusal);
      // 4. 敏感目标一次性确认。
      const confirmRefusal = await ensureConfirmation(tool.name, args);
      if (confirmRefusal !== undefined) return err(confirmRefusal);
      // 5前置. 调研 143 #4 — expect 剥离与 typed 校验（先于 4.5 的签名预留：
      //    无效 expect 拒在预留之前——typed 拒不烧防重放签名，重发不再误判重放；
      //    expect 是包装层参数，底层 schema 不识，必须先剥再传）。
      let expectInput: ComputerExpectInput | undefined;
      if (expectOn && isAction && args["expect"] !== undefined) {
        const parsed = parseExpectArg(args["expect"]);
        if (!parsed.ok) return err(`${tool.name}: ${parsed.error}`);
        expectInput = parsed.expect;
      }
      // 4.5 调研 143 #4 — 跨进程防重放打字熔断：computer_type 执行前 reserve
      //     签名（app/窗口/状态哈希/目标/文本哈希——身份全部来自 harness 侧
      //     结构，绝不采信模型自报）。命中重放 → 停手报冲突；基建故障 →
      //     fail-open（附护栏缺席注记）。
      let guardNote: string | undefined;
      if (inputGuard !== undefined && tool.name === "computer_type") {
        const observation = observeState.lastObservation;
        const rawRef = args["ref"];
        let target = "";
        if (typeof rawRef === "string" && rawRef !== "") {
          target = isStableIdRef(rawRef) && observation !== undefined
            ? resolveStableId(rawRef, observation.refs) ?? rawRef
            : rawRef;
        }
        const decision = await inputGuard.reserve({
          app: observation?.table.app ?? "",
          window: observation?.table.window ?? "",
          stateHash: observation?.sha256 ?? "",
          target,
          text: typeof args["text"] === "string" ? args["text"] as string : "",
        });
        if (decision === false) {
          const who = target === "" ? "焦点输入框" : `[${target}]`;
          const where = observation === undefined ? "前台" : `${observation.table.app}「${observation.table.window}」`;
          return err(`computer_type: 检测到并发同目标打字——防重放登记簿里 TTL 窗口内已有向同一目标输入相同文本的记录（另一进程/车道，或本会话近期的同参重放），已熔断本次输入。目标：${who}（${where}）。如确需再次输入：先重新 screen_observe 确认界面状态（状态已变化即新输入、不再算重放）、换目标或稍后重试；不要原样重发。`);
        }
        if (decision === undefined) guardNote = "（防重放护栏缺席：guard 基建故障，fail-open 放行）";
      }
      // 5. 底层执行（+ observe 的读后核租约与 diff 投影）。
      const underlyingArgs: Record<string, unknown> = expectInput === undefined
        ? args
        : Object.fromEntries(Object.entries(args).filter(([key]) => key !== "expect"));
      const prevObservation = tool.name === "screen_observe" ? observeState.lastObservation : undefined;
      const shaBeforeExpect = observeState.lastObservation?.sha256;
      const appParamForExpect = observeState.lastObservation?.appParam;
      let result = await underlying(underlyingArgs, onUpdate, signal);
      if (result.isError === true) return result;
      if (guardNote !== undefined) result = { ...result, content: `${result.content}${guardNote}` };
      if (tool.name === "screen_observe" && leases !== undefined && !(typeof args["app"] === "string" && args["app"] !== "")) {
        // 前台 observe（无 app 或空串——与前置判定同一口径）：读后按
        // table.app 核租约——未授权则内容零发射。
        const tableApp = observeState.lastObservation?.table.app;
        if (tableApp !== undefined) {
          const refusal = await ensureLease("read", tableApp, `read 租约请求（前台观察读到 ${tableApp}）：screen_observe`);
          if (refusal !== undefined) {
            return err(`screen_observe: ${refusal}`);
          }
        }
      }
      if (tool.name === "screen_observe" && diffOn && prevObservation !== undefined) {
        const curr = observeState.lastObservation;
        if (curr !== undefined && curr !== prevObservation && !isEmptyObservation(prevObservation.table) && !isEmptyObservation(curr.table)) {
          const projection = projectObservationDiff(
            prevObservation.table,
            curr.table,
            diffMaxBytes,
            identityOn ? { high: identityThresholds.high } : undefined,
          );
          if (projection.kind === "diff") {
            result = { ...result, content: renderDiffReceipt(curr.table.app, curr.table.window, projection.text) };
          } else if (projection.kind === "full" && projection.identityConfidence !== undefined) {
            // 调研 143 #3 — 身份置信度回退的全量：附 identity-low-confidence
            // 标注（reason 码 + 实测值 + 双阈），其余全量回执原样（读面永不
            // 拒绝——下阈的「拒动作」只在动作面）。
            result = { ...result, content: `${result.content}\n${renderIdentityFallbackNote(projection.identityConfidence, identityThresholds)}` };
          }
        }
      }
      // 5.5 调研 143 #4 — expect 验证/防循环：动作后采样核对（settle 判「停」、
      //     expect 判「成」）。只挂带 expect 的动作——无断言即无「无进展」的
      //     证据面（诚实边界，也是缺省零采样零字节纪律的根）。
      if (expectInput !== undefined) {
        if (sampleObserve === undefined) {
          return err(`${tool.name}: expect 验证无法执行——本装配未接采样缝（sampleObserve 缺席）；请改为动作后自行 screen_observe 核对。`);
        }
        const sampled = await sampleObserve(appParamForExpect);
        if (sampled === undefined) {
          return err(`${tool.name}: expect 验证无法完成——动作已执行但动作后观察采样失败（无法核对目标状态）；请 screen_observe 亲自确认后再继续。`);
        }
        const verified = verifyExpectation(expectInput, sampled);
        if (verified.ok) {
          expectStreak = 0; // 已生效即结束（Reasonix 纪律③）
          return { ...result, content: `${result.content}\n${verified.note}` };
        }
        expectStreak += 1;
        const noChange = sampled.sha256 === shaBeforeExpect;
        if (expectStreak >= expectMaxFails) {
          return err(renderExpectFuse(expectStreak, sampled));
        }
        const changeNote = noChange ? "（观察与动作前完全无变化——动作可能未生效）" : "";
        return err(`${tool.name}: expect 验证失败——${verified.reason}${changeNote}。可重新观察（screen_observe）核对现状后换路径重试，或放宽断言；连续失败会触发无进展熔断（当前 ${expectStreak}/${expectMaxFails}）。`);
      }
      return result;
    };
    const wrapped = async (args: Record<string, unknown>, onUpdate?: ToolUpdateFn, signal?: AbortSignal): Promise<ToolResult> => {
      const result = await runWithControls(args, onUpdate, signal);
      // 6. 调研 143 #4 — 投递边界守卫：宿主通道关时任何带图结果剥图换文字面
      //（防御纵深——源头门之外的最后一道，盖未来新增附图面）。
      return vision === undefined ? result : guardVisualResult(tool.name, result, hostVisionEnabled(vision));
    };
    /** 5.5 的 schema 扩展只在 expect.enabled 的动作面（opt-in 宿主自担冷点；
     *  缺省路径工具字节零变化）。 */
    if (expectOn && isAction) {
      return {
        ...tool,
        parameters: {
          ...tool.parameters,
          properties: {
            ...tool.parameters.properties,
            expect: EXPECT_PARAM_SCHEMA,
          },
        },
        execute: wrapped,
      };
    }
    return { ...tool, execute: wrapped };
  });
}
