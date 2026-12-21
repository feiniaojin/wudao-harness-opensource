// @wudao-org/server — the localhost WS protocol server for an AgentDriver (M43-A
// §2). node:http serves the static frontend (placeholder when absent) and
// carries the WS endpoint; `ws` is the ONLY new runtime dependency. The server
// is transport-only: it relays the driver's two channels (append-only history,
// small full-snapshot status) and ops, and owns none of the agent logic — the
// driver is injected as the structural UiDriverPort below (the CLI's
// AgentDriver satisfies it; this package never imports the CLI, keeping the
// workspace graph acyclic).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
// ω99-242 — the crash-recovery coordinator's server-facing slice + the
// status row type (the recoveryStatus op's reply shape). The coordinator
// itself lives in recovery.ts; this file only mounts it like petDriver.
import type { RecoveryStatusRow } from "./recovery.js";

export type {
  RecoveryJournalEntry,
  RecoveryJournalFold,
  FoldSessionState,
  RecoveryObservation,
  RecoveryClassification,
  RecoverySettle,
  RecoveryPort,
  RecoveryStatusRow,
  RecoveryCoordinatorOptions,
  RecoveryCoordinator,
} from "./recovery.js";
export {
  createRecoveryJournal,
  foldRecoveryLines,
  classifyRecovery,
  createRecoveryCoordinator,
  RECOVERY_INTERVAL_MS,
  RECOVERY_CONCURRENCY,
  RECOVERY_ROTATION_BOUND,
} from "./recovery.js";

/** Loopback hostnames the Host header may carry (DNS-rebinding guard)。*/
/** Close codes (documented in PROTOCOL.md)。*/
// P5 T5.2（内核架构弧）：UiDriverPort/ResumeOutcome 的单一事实源已迁
// @wudao-org/engine（transport/driver-port + protocol/core；spec §5.5 缝 5）。
// server 是入口、允许依赖 engine——本文件 re-export 保面，既有 import 面
// （cli/companion/ui.ts 等）字节不变。engine→server 的类型依赖随本次搬家
// 全数拆除（构建序 engine 先于 server）。
export type { UiDriverPort, ResumeOutcome } from "@wudao-org/engine/protocol";

/** ω99-235: #1 — the pet lane's server surface (this file's whole lane: the
 *  narrow port below, the optional UiServerOptions.petDriver mount, the three
 *  pet ops (#3), the dual-lane state frames (#4/#5), the sessions lane mark
 *  (#6), and the vaulted-set join (#2)). The desktop sprite's own session —
 *  a SECOND driver the same host process mounts beside the main one. The
 *  five-method slice is all the pet ops and the state frame's `pet` field
 *  consume — history/loop-events/settings/plugin surfaces stay main-lane-only
 *  (no /commands, no resume).
 *  ω99-271: #2 — the "Bubble is a pure send face: no history replay" premise
 *  is RETIRED (user report 09-10: 「很多消息没有展示完全，也看不到完整的会话
 *  信息」): the lane driver HAS the full pet.jsonl history (ui.ts resumes it
 *  into getHistory at boot) — the window just had no way to ask. The port
 *  gains ONE read; the send-face discipline (no commands, no resume, no
 *  loop-event relay) stands. */
export interface UiPetDriverPort {
  subscribe(cb: () => void): () => void;
  getStatus(): unknown;
  /** pet-file-command v1 — the submit face gains the main lane's images
   *  increment (M79 §4 discipline): OPTIONAL second arg, old drivers/hosts
   *  that take only text are untouched at runtime (the arg is ignored).
   *  ref-only ImageBlocks, shape-validated at the op boundary; the real
   *  PetLaneDriver's AgentDriver.submit already accepts this envelope. */
  submit(text: string, opts?: { readonly images?: readonly unknown[] }): unknown;
  interrupt(): void;
  answerPermission(allow: boolean, reason?: string, scope?: "session" | "always"): boolean;
  /** ω99-271 — the lane's own session history (pet.jsonl, already
   *  branch-walked at boot). Structurally minimal read: `text` optional so
   *  the driver's HistoryEntry union (tool/edit/board entries lack text)
   *  assigns without a cli-side type dependency. */
  getHistory(): readonly { kind: string; text?: string }[];
  /** M85-pet §2（spec 2026-11-08-pet-session-and-buddy-ui-design.md §2）——
   *  精灵工具栏四面，全 OPTIONAL（可选方法族契约：老驱动/老宿主缺面 → op 层
   *  "pet ops not supported by this driver" 干净拒答，宠物窗控件降级）。签名
   *  镜像 driver 真面（ui.ts 把 PetLaneDriver 原样 Object.assign 钉进本端口，
   *  server 包结构型消费、永不 import cli）。 */
  /** 归档活 pet 会话并空史重开（Task 2 的车道轮换编排：rename 原子迁史 + 空史
   *  重开，绝不 close/recreate）。返回归档 id 或 null（零轮次空会话跳过归档）。 */
  newPetSession?(): Promise<string | null>;
  /** 模型 chip：provider/model/effort 落 pet 车道自己的 liveConfig（Task 1 的
   *  重解析窄缝，与主窗互不牵动）。void 不抛错：坏档/坏 provider 落会话内
   *  notice——op 回执恒 true（诚实面在史里，不在回执里）。 */
  configureModel?(cfg: { provider?: string; model?: string; effort?: string }): void;
  /** 工作区 chip 的真值源：agentRoot = 精灵自己的 agent root（主车道
   *  AgentRootStatusResult 的同形读；server 只消费 agentRoot 一字段——
   *  workspaceName/workspacePath 由状态帧按 basename/全路径派生）。 */
  agentRootStatus?(): Promise<{ readonly agentRoot: string }>;
  /** 工作区切换：主车道 agentRootSwitch 的镜像（idle 即切 / busy 停泊到运行
   *  收束——v1 不发明新语义，spec「工作区切换语义 = 主车道镜像」）。 */
  agentRootSwitch?(path: string): Promise<unknown>;
  /** M-Fly — companion 只读快照（脑状态面板；宿主把 pet 车道的 companion
   *  runtime.snapshot() 钉进本面。缺面 → op 层干净拒答，面板降级）。 */
  companionSnapshot?(): Promise<unknown>;
}

/** 多 driver 并发弧 B —— sid 寻址车道的驱动面：UiDriverPort 的交互切片
 *  （状态/历史两个中继道 + submit/interrupt/setMode/answerPermission 四个
 *  必选写面 + recallSteer/steerNow/answerAskUser/detachToolCall 四个可选写面）。
 *  结构化注入如 UiDriverPort：本包不 import cli，真实副车道由宿主的车道
 *  管理器装配传入（参照 pet 车道的降配清单）。完整 UiDriverPort 天然满足
 *  本接口（必需面全在场）——主车道就是 opts.driver 原样入表（key "main"）。
 *  会话寻址面（resume/sessions/settings/file/plugin/persona/…）刻意不在
 *  本接口：v1 车道弧只车道化「交互写面 + 两个中继道」（见 PROTOCOL.md
 *  Lanes 节）。 */
export interface LaneDriverPort {
  /** 状态帧订阅：任何车道的 emit 都触发一次全表重读合并推送。 */
  subscribe(cb: () => void): () => void;
  /** 车道状态快照（推送时重读——永不携带陈旧车道态）。 */
  getStatus(): unknown;
  /** 车道当前史（auth 重放面 + petHistory 式拉取的数据源）。 */
  getHistory(): readonly unknown[];
  /** 史推送道：副车道帧由 server 侧统一标注 sid，driver 自身零感知。 */
  onHistory(cb: (entries: readonly unknown[], reset: boolean) => void): () => void;
  submit(text: string, opts?: { readonly plan?: boolean; readonly expand?: boolean; readonly images?: readonly unknown[]; readonly files?: readonly unknown[]; readonly steer?: "queue" | "now" }): unknown;
  interrupt(): void;
  /** 0.4.0 集成缝：车道工厂打开后恢复到该会话（主 driver 的同形方法）。 */
  resume(id: string): Promise<{ ok: boolean; not_found?: boolean; occupied?: { pid: number } }>;
  setMode(mode: string): void;
  answerPermission(allow: boolean, reason?: string, scope?: "session" | "always"): boolean;
  /** 以下三面 OPTIONAL——与 UiDriverPort 的同款可选面同形，server op 层
   *  沿用「not supported by this driver」干净拒答族。 */
  recallSteer?(index: number, text: string): boolean;
  /** 会话流四修 Task 4（spec §3）— α2 CAS 家族的抢占孪生：命中触发流抢占
   *  返回 true；miss（已消费/撤销/移位）返回 false 且零动作。OPTIONAL 同
   *  recallSteer。 */
  steerNow?(index: number, text: string): boolean;
  answerAskUser?(answer?: string): boolean;
  detachToolCall?(callId?: string): unknown;
  /** 2026-12-20 运行中切换会话弧——车道视图确认卡「切换」答的落点：只改
   *  该车道会话的绑定根（append agent_root + 移活根；上下文根进程级不
   *  牵动——P0-3/P0-4）。OPTIONAL 同族（缺席=「not supported」干净拒）；
   *  返回 unknown 同 UiDriverPort 镜像位（server 纯中继）。 */
  agentRootSwitch?(path: string): Promise<unknown>;
}

/** ω99-242: #3 — the crash-recovery coordinator's server-facing slice (the
 *  petDriver mounting precedent: a host process owns the coordinator and
 *  mounts it here; the server relays its status and forwards the ONE
 *  invalidation seam). All three members are OPTIONAL-mounted: absent → the
 *  recoveryStatus op answers a clean "not supported" and the submit op's
 *  invalidation call is skipped — today's byte-identical behavior.
 *  M24 声明（§二.10）：恢复注入发生在 resume 边界=冷转预期（cold turn
 *  expected）——详见 recovery.ts 头注与弧报告。 */
export interface UiRecoveryPort {
  /** A manual client submit landed on the driver's CURRENT session — cancel
   *  that session's pending recovery (invariant 7; permission replies ride
   *  answerPermission and deliberately never reach this seam). */
  noteUserInput(): void;
  /** Structured per-session rows (the web reconciliation line's X/Y). */
  status(): readonly RecoveryStatusRow[];
  /** Graceful-shutdown checkpoint — freeze the in-flight session before the
   *  engine dies (the orphan self-exit path calls this before exit(0)). */
  stop(): Promise<void>;
}

/** ω99-235 — the pet lane's fixed session id, as a SERVER-SIDE LITERAL: this
 *  package never imports the CLI (the workspace graph stays acyclic), so the
 *  twin of cli/src/ui.ts's exported PET_SESSION_ID lives here — the pet-ops
 *  tests pin both sides to the same bytes ("pet"). */
export const PET_LANE_SESSION_ID = "pet";

// ω99-272: #3 — petHistory 全保真（用户令 09-10「本地转写无限」+ 报障「看不
// 到完整的会话信息」）：271 的轮上限 50 / 单轮字上限 8000（保头尾 + 中段省略
// 标注）全撤——史是「完整会话信息」的承载体，任何 server 侧截断都会让宠物窗
// 拿到一套被裁过的假史；可读性由宠物窗折叠 UI 承接，不靠丢内容。配对规则不
// 动：user.text 开轮、其后非空 assistant.text 以 \n\n 连接、error 只在无
// assistant 文本时兜底为 a、其余 kind（tool/notice/board/…）跳过、无先导
// user 的悬挂 assistant 丢弃。

export interface PetHistoryTurnWire {
  readonly q: string;
  readonly a: string;
  /** M-UX —— 说出档旗（源头剥标记后，说话泡检测的显式信号；缺省=非说出档）。
   *  旧客户端不读此字段（附加式兼容）。 */
  readonly spoken?: boolean;
}

/** Pair the lane driver's session history into chat turns for the pet window. */
