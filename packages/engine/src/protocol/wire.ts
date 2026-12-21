// engine/protocol/wire —— 连接面的 wire 类型 + 纯函数（P5 T5.2 自
// web/protocol-wire.ts 迁入）：帧/插件/改进提案形状、ConnectionState/
// UiSnapshot/车道快照合并族、重连常数与 vault 判定。浏览器专属件
// （domWebSocket/location 三读）留 web 薄壳；socket 端口形状在
// engine/ports/socket-factory；客户端状态机本体在 engine/transport/client。
import type { DriverStatus, HistoryEntry, ClientOp, LaneStatusWire } from "./core.js";
// —— 协议类型/纯函数族外提（ω99 拆分运动：纯移动段外提）——
export interface RecoveryStatusRowWire {
  readonly sessionId: string;
  readonly state: "blocked" | "active" | "recovering" | "unfinished" | "terminal" | "tracked";
  readonly verifiedDone?: number;
  readonly remaining?: number;
  readonly permissionAsk?: {
    readonly toolName: string;
    readonly summary: string;
    readonly question: string;
  };
}

// ---------------------------------------------------------------------------
// cc-plugins C1 — the plugin-management ops (PROTOCOL "pluginList" …
// "pluginDisable"). TYPES + client methods only here; the settings page's
// 插件 tab that consumes them is C2. Same marketplace engine as /plugin and
// `wudao plugin` — engine failures reject with the engine's message.
// ---------------------------------------------------------------------------

/** One installed row (the 已装 list): the install registry + enable state.
 *  `adhoc` rows are the session's `--plugin` mounts (always enabled). */
export interface InstalledPluginRowWire {
  readonly id: string;
  readonly name: string;
  readonly market: string;
  readonly scope: "user" | "project" | "adhoc";
  readonly enabled: boolean;
  readonly version?: string;
}

/** pluginList's reply. */
export interface PluginListResult {
  readonly installed: readonly InstalledPluginRowWire[];
}

// ---------------------------------------------------------------------------
// MCP visibility — mcpList's reply types (mirrors the driver's
// McpListPayload in cli/src/driver/settings-ops.ts; the web never imports
// the CLI package).
// ---------------------------------------------------------------------------

/** One mcpList row: the EFFECTIVE entry for a server name. `command` is
 *  process-list-visible data only (stdio: command + args; http: the
 *  redacted URL) — env/headers never ride the wire. */
export interface McpServerRowWire {
  readonly name: string;
  readonly tier: "user" | "root" | "project";
  readonly transport: "stdio" | "http";
  readonly command: string;
  /** The earlier same-name tiers this entry replaced ([] when none). */
  readonly replaces: readonly ("user" | "root")[];
  /** This session's runtime lane: 未连接 = not connected YET (lazy load
   *  included), never an error. */
  readonly connected: boolean;
  readonly tools: number;
  readonly failure?: string;
}

/** mcpList's reply. */
export interface McpListResult {
  readonly servers: readonly McpServerRowWire[];
  readonly warnings: readonly string[];
  /** The three config file paths (the tab's where-to-add hints). */
  readonly files: { readonly user: string; readonly root: string; readonly project: string };
}

/** The install-preview counts (the loader dry-run's mapping — the 将安装
 *  numbers an install reply and a discover entry share). */
export interface InstallDetailWire {
  readonly skills: number;
  readonly commands: number;
  readonly agents: number;
  readonly hooks: number;
  readonly mcp: number;
}

/** One discover entry: `detail` carries the counts when the entry's source
 *  resolves to a local directory; `null` for git-location sources
 *  (inspectable only by cloning — render "—"). */
export interface MarketplacePluginEntryWire {
  readonly name: string;
  readonly description?: string;
  readonly version?: string;
  readonly detail: InstallDetailWire | null;
}

/** One pluginMarketList row: the registered market + its discover entries.
 *  A market whose materialization cannot be read lists with `plugins: []`
 *  (pluginMarketUpdate is the repair path). */
export interface MarketplaceRowWire {
  readonly name: string;
  readonly source: string;
  readonly addedAt: string;
  readonly description?: string;
  readonly plugins: readonly MarketplacePluginEntryWire[];
}

/** pluginMarketList's reply. */
export interface PluginMarketListResult {
  readonly marketplaces: readonly MarketplaceRowWire[];
}

/** pluginMarketAdd / pluginMarketUpdate's reply (the engine's registry row). */
export interface PluginMarketInfoWire {
  readonly name: string;
  readonly source: string;
  readonly addedAt: string;
  readonly description?: string;
}

/** The hot-rescan receipt riding the mutating replies (absent when the
 *  rescan itself failed — the ⚠️ line rides `warnings` instead). */
export interface RescanReceiptWire {
  readonly skills: number;
  readonly plugins: number;
  readonly hooks: number;
}

/** pluginMarketRemove's reply: the cascaded uninstall ids + engine warnings
 *  (e.g. a corrupt install registry removed nothing). */
export interface PluginMarketRemoveResult {
  readonly removedPlugins: readonly string[];
  readonly warnings: readonly string[];
  readonly rescan?: RescanReceiptWire;
}

/** pluginInstall's reply: the installed dir + the install preview. */
export interface PluginInstallResult {
  readonly dir: string;
  readonly detail: InstallDetailWire;
  readonly warnings: readonly string[];
  readonly rescan?: RescanReceiptWire;
}

/** 长期记忆条目（M-Memory 新库）— the 管理记忆 face's 长期记忆 段。 */
export interface LongtermMemoryEntryWire {
  readonly id: string;
  readonly kind: string;
  readonly text: string;
  readonly tags: readonly string[];
  readonly createdAt: string;
  readonly useCount: number;
}

/** pluginInstallSpec's reply — preview:true 携带 inspect 面（未安装）；
 *  安装形与 pluginInstall 同构（name/format 补齐）。 */
export interface PluginSpecInstallResult {
  readonly preview: boolean;
  readonly name?: string;
  readonly dir?: string;
  readonly format?: string;
  readonly detail: InstallDetailWire;
  readonly warnings: readonly string[];
  readonly rescan?: RescanReceiptWire;
}

/** pluginUninstall's reply (`warnings` non-empty when the engine refused to
 *  guess a deletion — e.g. a rootless project record). */
export interface PluginUninstallResult {
  readonly id: string;
  readonly warnings: readonly string[];
  readonly rescan?: RescanReceiptWire;
}

/** pluginEnable / pluginDisable's reply. */
export interface PluginToggleResult {
  readonly id: string;
  readonly enabled: boolean;
  readonly rescan?: RescanReceiptWire;
}

// ---------------------------------------------------------------------------
// 永续 v6 wave2（reef C1）——门控自改进面（PROTOCOL "improvementFace"）。
// The web mirror of the cli improve store's wire rows (.wudao/proposals/ 记录
// 卡——设置→偏好→改进提案 的数据)。Optional-op era：老 server 缺 op → 整节
// 隐藏（零噪音门），绝不白屏。
// ---------------------------------------------------------------------------

/** One improvement record card's status grammar (the two human gates are
 *  offered → consent and gated → activate; the rest is bookkeeping). */
export type ImprovementStatus =
  | "offered"
  | "proposing"
  | "gated"
  | "gate-failed"
  | "rejected"
  | "ignored"
  | "abandoned"
  | "activated"
  | "undone";

/** The paired-replay gate's archived verdict (the card's 门禁 result face). */
export interface ImprovementGateWire {
  readonly ok: boolean;
  readonly reason?: string;
  readonly paired: { readonly baselineOk: boolean; readonly candidateOk: boolean; readonly errors: readonly string[] };
  readonly suites: readonly { readonly name: string; readonly status: string; readonly errors: readonly string[] }[];
  readonly durationMs: number;
  readonly at: string;
}

/** One improvement record (the driver's toImprovementWire row). */
export interface ImprovementWire {
  readonly id: string;
  readonly fingerprint: string;
  readonly subject: string;
  readonly stage: string;
  readonly count: number;
  readonly streak: number;
  readonly status: ImprovementStatus;
  readonly attempts: number;
  readonly problemSummary?: string;
  readonly ruleText?: string;
  readonly scope?: string;
  readonly paths?: readonly string[];
  readonly gate?: ImprovementGateWire;
  readonly ruleFile?: string;
  readonly lastError?: string;
  readonly preview?: string;
  readonly createdAt: string;
  readonly decidedAt?: string;
}

/** improvementFace's reply — list carries rows; decisions carry the verdict. */
export interface ImprovementFaceResult {
  readonly ok: boolean;
  readonly message: string;
  readonly records?: readonly ImprovementWire[];
}

export type ConnectionState =
  | "connecting"
  | "authenticating"
  | "connected"
  | "reconnecting"
  | "closed"
  | "auth-failed"
  /** The reconnect cap tripped — the banner offers a manual retry. */
  | "gave-up";

export interface UiSnapshot {
  readonly connection: ConnectionState;
  /** Reconnect attempt count while reconnecting (0 otherwise). */
  readonly reconnectAttempt: number;
  readonly lastClose: { readonly code: number; readonly reason: string } | null;
  readonly status: DriverStatus | null;
  readonly history: readonly HistoryEntry[];
  /** M74-ide §3: how many reset:true history replays have landed (the auth
   *  replay, every reconnect, /clear, resume). Consumers watching history for
   *  NEW entries (the IDE tree's write-refresh) reseed their high-water mark
   *  when this changes — a replay is a replacement, not an append. */
  readonly historyEpoch: number;
  /** ω99-235: #3 — the pet lane's own status (the state frame's `pet` field).
   *  undefined = this server hosts no pet lane (old server / lane occupied)
   *  — the pet relay then derives frames from the MAIN status, today's
   *  behavior. Only a state frame carries it; other channels spread it. */
  readonly pet?: DriverStatus | null;
  /** 多 driver 并发弧 C — 副车道快照表（state 帧 `lanes` 字段的客户端形）。
   *  undefined = 老 server（不发 lanes）——单车道路径字节不变，一切车道面
   *  隐藏；`{}` = 能力在场、零副车道。每车道自带 history/historyEpoch（与
   *  主车道同一套 replace/append 纪律：该车道的 reset 只 bump 它自己的
   *  epoch）。 */
  readonly lanes?: Record<string, LaneSnapshot>;
}

// ---------------------------------------------------------------------------
// 多 driver 并发弧 C（2026-09-16）——副车道（secondary lane）的 wire 镜像族。
// 车道寻址模型：主车道不需要 id（帧/操作不带 sid = 主车道，旧客户端零变
// 化）；每个副车道持一个 lane id（web 端 mint、server 认领——侧栏点开「尚
// 无车道的会话」时 `resume {id, sid}` 就是开车道动作，会话史的 reset 重放
// 帧带同一 sid 收据化这次采纳）。state 帧的 `lanes` 按 lane id 携带每车道
// 的最小状态（busy + 它此刻持有的会话——车道会话可轮换，id ≠ lane id）；
// history 帧的 `sid` 把 entries 路由进对应车道。全部加性可选——老 server
// 不发 lanes/sid、忽略写 op 里的未知 sid 字段，零破坏。
// ---------------------------------------------------------------------------

// （LaneStatusWire 在 ./core.js——state 帧车道状态的模型面引用 DriverStatus。）
/** The client-side per-lane view: the wire status + the lane's own history
 *  channel (entries + epoch — the main lane's replacement discipline, keyed
 *  per lane; a lane's reset bumps ONLY that lane's epoch). */
export interface LaneSnapshot {
  readonly busy: boolean;
  readonly sessionId: string;
  /** 0.5.11 — the lane's own model block (value-stable across frames; see
   *  mergeLaneStatuses). */
  readonly model?: DriverStatus["model"];
  /** 2026-12-20 运行中切换会话弧——车道视图=完整会话面的读取源（spec
   *  §4.3.1）：server 的 lane status 本就直通全量 DriverStatus（字节一直
   *  在 wire 上），此前客户端合并丢弃。四字段全 optional：老 server/字段
   *  缺席=undefined（消费端回落主车道显示）。值签名纪律同 model——同值
   *  帧不换身份（mergeLaneStatuses）。 */
  readonly agentRoot?: string;
  readonly mode?: string;
  readonly pendingPermission?: DriverStatus["pendingPermission"];
  readonly live?: DriverStatus["live"];
  readonly history: readonly HistoryEntry[];
  readonly historyEpoch: number;
}

/** Mint a web-side lane id (the resume-with-sid adoption's `sid` target). */
export function mintLaneId(): string {
  return `L-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** State-frame merge: the incoming lanes record is AUTHORITATIVE for
 *  busy/sessionId/membership (the server re-reads every lane on each push —
 *  the pet 双车道重读纪律), while each lane's history/epoch ride the
 *  client-side snapshot across the merge. A lane absent from the frame is
 *  GONE (the server closed it — its history dies with it); an absent/null
 *  frame field (old server / pre-lanes frame) keeps the previous snapshot
 *  untouched. Returns the PREVIOUS identity when nothing changed (state
 *  frames arrive per keystroke — no churn without a diff). */
export function mergeLaneStatuses(
  prev: Record<string, LaneSnapshot> | undefined,
  next: Record<string, LaneStatusWire> | null | undefined,
): Record<string, LaneSnapshot> | undefined {
  if (next === undefined || next === null) return prev;
  let changed = prev === undefined || Object.keys(prev).length !== Object.keys(next).length;
  const out: Record<string, LaneSnapshot> = {};
  for (const [sid, w] of Object.entries(next)) {
    if (w === null || typeof w !== "object") {
      changed = true; // a malformed row drops (fail-closed membership)
      continue;
    }
    const busy = w.busy === true;
    const sessionId = typeof w.sessionId === "string" ? w.sessionId : "";
    // 0.5.11 — the model block rides VALUE-STABLY: the server rebuilds the
    // status object on every push (per-keystroke frames), so identity compare
    // would churn the snapshot per frame; the signature (label|provider + the
    // choices matrix's provider:model pairs) moves only on a real switch.
    const model = w.model === undefined || w.model === null ? undefined : w.model;
    // 2026-12-20 — the session-face quartet rides the same discipline (wire
    // 直通全量 DriverStatus；agentRoot/mode 串、permission/live 值签名——
    // 同值帧零 churn，流式更新/切根/翻档才换身份)。
    const agentRoot = typeof w.agentRoot === "string" && w.agentRoot !== "" ? w.agentRoot : undefined;
    const mode = typeof w.mode === "string" && w.mode !== "" ? w.mode : undefined;
    const pendingPermission = w.pendingPermission ?? undefined;
    const live = w.live ?? undefined;
    const ex = prev?.[sid];
    if (
      ex === undefined || ex.busy !== busy || ex.sessionId !== sessionId ||
      laneModelSig(ex.model) !== laneModelSig(model) ||
      ex.agentRoot !== agentRoot || ex.mode !== mode ||
      lanePermSig(ex.pendingPermission) !== lanePermSig(pendingPermission) ||
      laneLiveSig(ex.live) !== laneLiveSig(live)
    ) {
      out[sid] = {
        busy,
        sessionId,
        history: ex?.history ?? [],
        historyEpoch: ex?.historyEpoch ?? 0,
        ...(model !== undefined ? { model } : {}),
        ...(agentRoot !== undefined ? { agentRoot } : {}),
        ...(mode !== undefined ? { mode } : {}),
        ...(pendingPermission !== undefined ? { pendingPermission } : {}),
        ...(live !== undefined ? { live } : {}),
      };
      changed = true;
    } else out[sid] = ex;
  }
  return changed ? out : prev;
}

/** 0.5.11 — the value signature mergeLaneStatuses keys model-block changes
 *  on: label|provider + the choices matrix pairs. Pure; "" when absent. */
function laneModelSig(m: DriverStatus["model"] | undefined): string {
  if (m === undefined || m === null || typeof m.label !== "string") return "";
  return `${m.label}|${m.provider ?? ""}|${(m.choices ?? []).map((c) => `${c.provider}:${c.model}`).join(",")}`;
}

/** 2026-12-20 — the permission card's value signature (toolName|summary;
 * payload/input 不进签名——卡片身份只随决策面移动). "" when absent. */
function lanePermSig(p: DriverStatus["pendingPermission"] | null | undefined): string {
  if (p === undefined || p === null) return "";
  return `${p.toolName}|${p.summary ?? ""}`;
}

/** 2026-12-20 — the live stream's value signature (reasoning|answer|busyTools
 *  的 name 摘要序列). 流式更新必换身份（视图要跟字）；等值帧零 churn. */
function laneLiveSig(l: DriverStatus["live"] | null | undefined): string {
  if (l === undefined || l === null) return "";
  return `${l.reasoning ?? ""}|${l.answer ?? ""}|${(l.busyTools ?? []).map((t) => t.name).join(",")}`;
}

/** History-frame apply (a frame WITH sid): append/replace into THAT lane
 *  only — the main lane's arrays are never touched. A lane's frame may beat
 *  its first state frame (the adoption race) — the entry auto-creates with a
 *  placeholder status the next state frame reconciles. */
export function applyLaneHistory(
  prev: Record<string, LaneSnapshot> | undefined,
  sid: string,
  entries: readonly HistoryEntry[],
  reset: boolean,
): Record<string, LaneSnapshot> {
  const ex = prev?.[sid];
  return {
    ...(prev ?? {}),
    [sid]: {
      busy: ex?.busy ?? false,
      sessionId: ex?.sessionId ?? "",
      history: reset ? [...entries] : [...(ex?.history ?? []), ...entries],
      historyEpoch: (ex?.historyEpoch ?? 0) + (reset ? 1 : 0),
      // 0.5.11 — history 帧只动 history/epoch；model 块随既有快照过桥
      //（此前重建时静默丢弃——状态帧带来的模型面被每条 sid history 帧
      // 抹掉，副车道 chip 因此永远空）。
      ...(ex?.model !== undefined ? { model: ex.model } : {}),
      // 2026-12-20 — 会话面四字段同款过桥（history 帧不抹车道视图源）。
      ...(ex?.agentRoot !== undefined ? { agentRoot: ex.agentRoot } : {}),
      ...(ex?.mode !== undefined ? { mode: ex.mode } : {}),
      ...(ex?.pendingPermission !== undefined ? { pendingPermission: ex.pendingPermission } : {}),
      ...(ex?.live !== undefined ? { live: ex.live } : {}),
    },
  };
}


/** Default reconnect backoff: 1s → 2s → 4s → 8s → 16s → 30s (cap). */
export function defaultBackoff(attempt: number): number {
  return [1000, 2000, 4000, 8000, 16000, 30000][Math.min(attempt - 1, 5)] ?? 30000;
}

/** Reconnect attempts before the terminal gave-up state (the banner's
 *  manual 重连 button resets this). Configurable via the client options. */
export const MAX_RECONNECT_ATTEMPTS = 8;
/** 2026-12-04 回前台守卫（protocol.ts 的 attachResumeGuard）：帧流停摆判死
 *  阈（> 服务端 ping 间隔 30s 一拍余量——桌面应用里 pet 车道每拍推状态帧，
 *  活连接的实际帧距 ≤15s）。 */
export const RESUME_STALL_MS = 45_000;
/** 回前台后给挂起栈的优雅吐纳窗（毫秒）——积压 close/state 帧先送达。 */
export const RESUME_GRACE_MS = 1_600;

/** ω-3a: one qualifier per WudaoClient instance. The op envelope's numeric
 *  ids restart at 1 on every page load, so the server's idempotency vault
 *  namespaces them by client instance — a reloaded page must never join or
 *  conflict with the previous page's ops (same id, possibly same payload,
 *  genuinely a new request). Minted once per client; rides every op frame. */
export function mintClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof c?.randomUUID === "function") return c.randomUUID();
  return `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** ω-3a: the MUTATIONS the server vaults — and therefore the ops this client
 *  replays on reconnect under their original ids (the vault joins the
 *  original execution or replays its cached result, so the replay never
 *  re-executes what already landed). Reads are NOT here: they keep failing
 *  on a drop (re-executing them would be safe, but serving a 5-minute-cached
 *  read server-side is not — and a fresh fetch is one op away). Dual-form
 *  ops replay only in their mutating form (`switch` with n,
 *  `recentWorkspaces` with add). Mirrors the server's isVaultedMutation. */
export function isRetryableMutation(op: ClientOp): boolean {
  switch (op.op) {
    case "submit":
    case "interrupt":
    case "setMode":
    case "answerPermission":
    // 借鉴弧 α2/α1 — vaulted on the server, retried here: both converge on
    // replay (nothing left parked/queued answers false), and the vault keeps
    // a mid-flap replay from re-executing against a MOVED queue.
    case "recallSteer":
    // 会话流四修 Task 4 — the α2 CAS family's preempt twin: a replay finds
    // the entry consumed/moved → false (convergent), but the family law
    // vaults driver-state mutations so a mid-flap replay re-serves the
    // original verdict instead of re-firing the preempt against a MOVED
    // queue. Mirrors the server's isVaultedMutation.
    case "steerNow":
    case "answerAskUser":
    // 借鉴弧 δ — the same family law: convergent refusals on replay, the
    // vault keeps a mid-flap replay from detaching a MOVED busy row.
    case "detachToolCall":
    case "resume":
    case "rewind":
    // ω-3a review M1 follow-up: /edit arming is a mutation (an armed edit
    // branch is driver state) — replayed like every other vaulted mutation.
    case "edit":
    case "settingsSaveKey":
    case "settingsSet":
    // Provider management §5: a provider write is a side effect that must
    // survive a mid-flap replay exactly once — vaulted like settingsSet
    // (delete converges on replay, the /models probe is a read: not vaulted).
    case "settingsSaveProvider":
    // 2026-12-01 provider-page rebuild — minting a preset row is NOT
    // convergent (a replay would mint a duplicate instance), so it vaults/
    // replays like settingsSaveProvider. Mirrors the server's
    // isVaultedMutation.
    case "settingsCreatePreset":
    case "switchWorkspace":
    case "panelRootSet":
    // P0-3（12-18 工作区=会话配置）：chip 的纯上下文切换是 driver 状态写
    //（过滤根/新会话默认根）——重放须 join 原执行，vaulted 同族。
    case "contextRootSet":
    case "agentRootSwitch":
    case "attachmentSave":
    // ω99-55: the file lane's save writes content-addressed objects — a
    // mutation the server vaults (mirrors its isVaultedMutation).
    case "fileSave":
    case "pluginMarketAdd":
    case "pluginMarketUpdate":
    case "pluginMarketRemove":
    case "pluginInstall":
    // guided-install 弧：spec 直装 — 重放收敛到 already-exists 拒绝（同目录唯一登记），与 pluginInstall 同族。
    case "pluginInstallSpec":
    // M-Memory：tombstone 删除幂等（重放收敛 unknown-id 拒绝）。
    case "longtermMemoryForget":
    case "pluginUninstall":
    case "pluginEnable":
    case "pluginDisable":
    // persona-settings T5: persona writes are side effects — vaulted like
    // the other registry mutations (delete converges on replay).
    case "personaSave":
    case "personaDelete":
    // ω99-235: #5 — the pet lane's ops are mutations of the SECOND driver
    // session — replayed like their main-lane twins (mirrors the server's
    // isVaultedMutation).
    case "petSubmit":
    case "petInterrupt":
    case "petAnswerPermission":
    // M85-pet §2 — the pet toolbar's four writes (same-family evolution):
    // petNewSession archives (a replay must join the original rotation,
    // never double-archive); petSetModel/petSetEffort write the lane's own
    // liveConfig (the setMode family); petSetWorkspace mirrors the already-
    // vaulted agentRootSwitch twin. Mirrors the server's isVaultedMutation.
    case "petNewSession":
    case "petSetModel":
    case "petSetEffort":
    case "petSetWorkspace":
    // ω99-260: the memory decision is a side effect — vaulted like the
    // other registry mutations (ok/del converge on replay; a replayed
    // second ok answers ok:false, never breaks).
    // ω99-264: the memory REWRITE is the same kind of side effect — its
    // replay convergence is the driver's content-equal short-circuit.
    case "memoryDecide":
    case "memoryEdit":
    // ω99-314: the time machine's restore is a working-face side effect —
    // replayed (mirrors the server's isVaultedMutation) so a mid-flap retry
    // joins the original execution, never double-reverts.
    case "fileRevert":
    // ω99-317: the schedules management writes — setEnabled is a state write
    // (settingsSet shape), runNow would double-run on a mid-flap replay —
    // both replayed (mirrors the server's isVaultedMutation). The delete
    // (schedulesRemove) converges on replay and stays out, the
    // sessionDelete precedent.
    case "schedulesSetEnabled":
    case "schedulesRunNow":
      return true;
    // 永续 v6 wave2（reef C1）：改进提案面的五个决策是写副作用（镜像服务端
    // isVaultedMutation——consent 起子代理、activate 写规则文件，恰一次）；
    // list 是读，不 retry。
    case "improvementFace":
      return op.action !== "list";
    case "switch":
      return op.n !== undefined;
    case "recentWorkspaces":
      return op.add !== undefined;
    default:
      return false;
  }
}

