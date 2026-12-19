// 内核架构弧 P3 T3.3 —— 会话存取/恢复/压缩触发族（自 agent-driver.ts 纯搬家）：
// /clear /rewind /compact /edit /tree /switch 命令面 + loadHistory/resume/
// continueSession/会话清单与回收站 + 压缩事件（compacted 族）的轮转记账 +
// 分支树助手。约定同 model-switch.ts / permission.ts：零模块级可变状态，
// 一切经 PersistenceCore 活视图读写 driver 工厂闭包里的同一变量；函数体
// 逐字搬，闭包变量引用改为 core.* 显式寻址。
// 分层门纪律：不直连 types.ts / contract.ts / repl.ts / format.ts /
// fs-panels.ts / session-delete.ts / session-search.ts / session-list.ts /
// session-recap.ts / tui/resume.ts / schedules.ts（均在 agent-driver 既有环
// 上）——类型本地镜像；值面经 core.sessionIo 袋注入（agent-driver 本就
// import 它们，边在基线内）。

import { providerPort } from "../ports/provider-port.js";
import { companionPort } from "../ports/companion-port.js";
import type { AgentHooks, AgentMessage, AgentState, FileHistory, LoopEvent, LoopOptions, ModelClient, PrefixLedger, ReadStateTable, SessionEntry, SessionLeaseBox, WorldState } from "@wudao-org/core";
import { createJsonlSessionStore, applyLatestSummaryWindow, manualCompact, compactionRetentionFor, resolveCompactionThresholdTokens, planCompaction, chainForTurn, commonPrefixLength, listBranchLeaves, nodeKey, renderBranchTree, activeBranchLeafKey, resumeChain, SUMMARY_MARKER, estimateTokens, estimateTokensBreakdown, truncateSafe, SESSION_ID_RE, sessionLeaseBoxFor, repairOrphanedToolCalls, forkPredatesCompaction, branchSummaryNote, worldStateDiff, toModelToolDefinition, reconcileCtx, writeCtxFile, latestSummaryWindow, messageEntryId, replaceSystemPrompt } from "@wudao-org/core";


import type { LoadedSkill } from "../services/skills.js";
import type { CronRuntime } from "../services/cron.js";
import { createSkillReadClassifier } from "../services/skills.js";
import { refineAutoRuntimeFor } from "../memory/auto-refine.js";
import { coldCacheResumeDecision } from "../services/cache-clock-ledger.js";
import { loadEffectiveProfiles } from "../services/provider-registry.js";
import { parseRewindTarget, formatRewindList, formatRewindTurnList, applyRewind } from "../services/rewind.js";
import { fireResumePrewarm } from "../services/resume-prewarm.js";
import { runSessionSearch } from "../services/session-search.js";
import { formatCompactedLine, truncate } from "../services/log.js";
import { join } from "node:path";
import { stat } from "node:fs/promises";
import { buildActiveBranchEntry, buildRewindTurnEntry, windowChainFromEntries } from "../services/session-entry.js";
import { ensureWorkspaceRootEntry } from "../services/session-list.js";
import type { SessionRuntimeFields } from "./session-runtime.js";
import { sessionRootFromEntries } from "./session-runtime.js";

/** contract.ts SubmitOutcome / ResumeOutcome 的同形镜像（环纪律见文件头注）。 */
type SubmitOutcome = "started" | "steered" | "notice" | "noop" | "cleared" | "frontend";
type ResumeOutcome = { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" } | { readonly ok: false; readonly reason: "occupied"; readonly holderPid: number };

/** types.ts BranchLeaf 的同形镜像。 */
interface BranchLeaf {
  readonly n: number;
  readonly leafKey: string;
  readonly forkPreview: string;
  readonly messageCount: number;
  readonly isCurrent: boolean;
}

/** repl.ts ReplCommand 对应成员的同形镜像。 */
type RewindCmd = { readonly kind: "rewind"; readonly args: string };
type CompactCmd = { readonly kind: "compact"; readonly focus?: string };
type EditCmd = { readonly kind: "edit"; readonly n?: number; readonly raw: string };
type TreeCmd = { readonly kind: "tree" };
type SwitchCmd = { readonly kind: "switch"; readonly n?: number; readonly raw: string };

/** 既有环上模块的类型同形镜像（环纪律——`typeof import()` 同样铸 depcruise
 *  边，故手写签名；agent-driver 装配处结构校验兜底漂移）。 */
interface SessionRow {
  readonly id: string;
  readonly mtime: Date;
  readonly messages: number;
  readonly firstUser: string;
  readonly model: string;
  readonly name?: string;
  readonly unfinished: boolean;
  readonly errored: boolean;
}
interface SessionSearchHit {
  readonly sessionId: string;
  readonly name: string;
  readonly firstUser: string;
  readonly mtime: string;
  readonly kind: "user" | "assistant";
  readonly snippet: string;
}
type SessionDeleteResult =
  | { readonly deleted: true }
  | { readonly deleted: false; readonly reason: "invalid-id" | "not-found" | "active" };
type SessionRestoreResult =
  | { readonly restored: true }
  | { readonly restored: false; readonly reason: "invalid-id" | "not-found" | "target-exists" };
interface ScheduleLastRun {
  readonly ok: boolean;
  readonly at: number;
  readonly mode?: string;
}
interface ScheduleListRow {
  readonly id: string;
  readonly kind: "task" | "reminder";
  readonly prompt: string;
  readonly trigger: string;
  readonly triggerKind?: "calendar" | "event" | "idle";
  readonly eventSource?: "file" | "webhook";
  readonly nextRunAt: number | null;
  readonly enabled: boolean;
  readonly paused: boolean;
  readonly lastFiredAt: number | null;
  readonly consecutiveFailures: number;
  readonly lastRun?: ScheduleLastRun | null;
  readonly sessionId?: string;
}
type ScheduleActionResult = { readonly ok: boolean; readonly message: string };
/** HistoryEntry 的宽松镜像（kind 基座 + 开放字段）；notice 精确镜像供收据锚。 */
type HistoryEntry = { readonly kind: string; readonly text?: string; readonly [k: string]: unknown };
type ReceiptAnchor = { readonly afterMessageIndex: number; readonly notice: { readonly kind: "notice"; readonly text: string; readonly detail?: string; readonly card?: boolean; readonly source?: string } };

/** 既有环上模块的值面（agent-driver 本就 import 它们，边在基线内；经
 *  sessionIo 袋注入，装配处结构校验，函数体逐字免改写）。 */
export interface PersistenceSessionIo {
  readonly collectSessionRows: (sessionsDir: string, opts?: { readonly filterWorkspaceRoot?: string; readonly filterBootRoot?: string }) => Promise<SessionRow[]>;
  readonly driverSessionListFilter: (currentRoot: string, argv?: readonly string[]) => Promise<string | undefined>;
  readonly isUnfinishedTail: (messages: readonly AgentMessage[]) => boolean;
  readonly isErrorTail: (messages: readonly AgentMessage[]) => boolean;
  readonly sessionNameSource: (entries: readonly import("@wudao-org/core").SessionEntry[]) => { name: string; source?: "derived" | "manual" | "llm" } | undefined;
  readonly searchSessionFiles: (dir: string, q: string, opts?: { readonly filterWorkspaceRoot?: string }) => Promise<readonly SessionSearchHit[]>;
  readonly deleteSessionFile: (dir: string, id: string, opts?: { readonly guardIds?: readonly string[] }) => Promise<SessionDeleteResult>;
  readonly sessionLeaseAlive: (dir: string, id: string) => Promise<boolean>;
  readonly restoreSessionFile: (dir: string, id: string) => Promise<SessionRestoreResult>;
  readonly listTrashedSessions: (dir: string, opts?: { readonly filterWorkspaceRoot?: string; readonly filterBootRoot?: string }) => Promise<readonly SessionRow[]>;
  readonly resumeEntries: (messages: readonly AgentMessage[], sessionId: string) => HistoryEntry[];
  readonly resumeEntriesAnchored: (messages: readonly AgentMessage[], sessionId: string, anchors: readonly ReceiptAnchor[]) => HistoryEntry[];
  readonly receiptNoticesFromEntries: (entries: readonly import("@wudao-org/core").SessionEntry[]) => HistoryEntry[];
  readonly receiptAnchorsFromEntries: (entries: readonly import("@wudao-org/core").SessionEntry[]) => ReceiptAnchor[];
  readonly rebaseAnchorsToWindow: (anchors: readonly ReceiptAnchor[], chainFileIndexes: readonly number[], windowStart: number) => ReceiptAnchor[];
  readonly chainFileIndexesFromEntries: (entries: readonly import("@wudao-org/core").SessionEntry[], chain: readonly AgentMessage[]) => number[];
  readonly scheduleRowsOf: (tasks: readonly unknown[]) => readonly ScheduleListRow[];
  readonly lastRunsOf: (entries: readonly unknown[]) => Map<string, ScheduleLastRun>;
  readonly loadSchedulesStore: (opts: { readonly workspaceRoot: string; readonly env?: NodeJS.ProcessEnv }) => Promise<{ readonly tasks: readonly unknown[] }>;
  readonly SCHEDULES_SESSION_ID: string;
  readonly countQuotaParkEntries: (entries: readonly import("@wudao-org/core").SessionEntry[]) => number;
}

/** opts（AgentDriverOptions）的只读结构子集（环纪律：types.ts 在既有环上）。 */
export interface PersistenceOptionsView {
  readonly workspaceRoot?: string;
  readonly model: ModelClient;
  readonly fileHistory?: FileHistory;
  readonly hooks?: AgentHooks;
  readonly readState?: ReadStateTable;
  readonly cron?: CronRuntime;
  readonly skills?: readonly LoadedSkill[];
  readonly compaction?: LoopOptions["compaction"];
  readonly schedule?: {
    readonly pause: (id: string) => Promise<string>;
    readonly unpause: (id: string) => Promise<string>;
    readonly rm: (id: string) => Promise<string>;
    readonly runNow: (id: string, opts?: { readonly resetBreaker?: boolean }) => Promise<string>;
  };
  readonly onCompacted?: (summaryMessage: AgentMessage) => void;
  /** 前缀账本（Prefix Ledger）：受戒改写缝（replaceSystemPrompt）声明
   *  prompt_tail_append。 */
  readonly prefixLedger?: PrefixLedger;
  /** Omp 调研 r7（cacheWarmSuffixTokens）：/compact 的 manualCompact 消费
   *  snapshot 作为免费层回退的 cacheState（warm-prefix 受害者守卫）。 */
  readonly warmCacheState?: import("../services/compaction-warm-cache.js").WarmCacheTracker;
  readonly onCompactBoundary?: (info: {
    readonly firstKeptEntryId: string;
    readonly reason: string;
    readonly tier: 0 | 1 | 2 | 3;
    readonly windowIndex?: number;
    readonly worldState?: WorldState;
  }) => void;
  readonly onHistoryReplaced?: (messages: readonly AgentMessage[], sessionId: string) => void;
}

/** 会话存取族的核心缝：driver 工厂闭包变量的活视图（可变量 get/set 读写
 *  同一闭包变量；函数值晚绑定的经 getter 取）。 */
export interface PersistenceCore {
  get o(): PersistenceOptionsView;
  get sessionId(): string;
  get state(): AgentState;
  get busy(): boolean;
  get modelLive(): { provider?: string; model?: string; effort?: string };
  /** 用户裁定 12-19（会话级状态架构收敛）——会话运行时的换入缝三件（重放块
   *  收敛后的唯一读侧入口；旧的单字段 setter 与 bootModelLive/bootMode/
   *  restoreMode 随 resume 内联重放退役——见 agent-driver swapSessionRuntime）。 */
  readonly swapSessionRuntime: (fields: SessionRuntimeFields) => { readonly rootMoved: boolean };
  /** 同 id 链轮换（/switch 分支）的 keep 运行时：当前字段原样（identity 换入）。 */
  readonly currentSessionRuntime: () => SessionRuntimeFields;
  /** 采纳会话的运行时构建（entries 缺席=无记录基线；session-runtime.ts 纯函数
   *  的驱动侧包装——boot 基线/上下文根的读点在 driver 闭包里）。 */
  readonly adoptedSessionRuntime: (entries: readonly SessionEntry[] | undefined, messages: readonly AgentMessage[]) => SessionRuntimeFields;
  /** 采纳路（调用侧未持条目）的异步自读重放：读会话自身 JSONL → 重建 →
   *  id 未再轮换才换入（TUI 选卡 loadHistory 等）。 */
  readonly replaySessionRuntimeFromFile: (id: string) => void;
  get agentWorkspaceRoot(): string;
  /** P0-3（12-18 工作区=会话配置）：工作区上下文根的只读活视图——列表过滤
   *  根与 resume 无记录回落读它（chip 纯上下文切换/applyAgentRoot 写它）。 */
  get workspaceContextRoot(): string;
  get compactionAbort(): { readonly signal: AbortSignal } | null;
  set compactionAbort(v: { readonly signal: AbortSignal } | null);
  get driverObj(): { resume(id: string): Promise<ResumeOutcome> };
  get goalController(): { readonly active: () => boolean; readonly restoreFromEntries: (entries: readonly import("@wudao-org/core").SessionEntry[]) => boolean } | undefined;
  get goalRuntime(): { readonly onCompacted: () => void; readonly restoreFromEntries: (entries: readonly import("@wudao-org/core").SessionEntry[]) => boolean } | undefined;
  get history(): readonly HistoryEntry[];
  set history(v: readonly HistoryEntry[]);
  get historyOut(): readonly HistoryEntry[];
  set historyOut(v: readonly HistoryEntry[]);
  get live(): { reasoning: string; answer: string; busyTools: readonly unknown[] };
  set live(v: { reasoning: string; answer: string; busyTools: readonly unknown[] });
  readonly answerBuf: { readonly reset: () => void };
  readonly reasoningBuf: { readonly reset: () => void };
  get pendingThinking(): boolean | undefined;
  set pendingThinking(v: boolean | undefined);
  get ctxTokens(): { used: number | null; window: number; nearLimit: boolean } | null;
  set ctxTokens(v: { used: number | null; window: number; nearLimit: boolean } | null);
  get lastPromptTokens(): number;
  set lastPromptTokens(v: number);
  get queued(): readonly string[];
  set queued(v: readonly string[]);
  readonly queueRef: { current: string[] };
  readonly metaNotes: { text: string; source: string }[];
  get pendingEditCut(): number | null;
  set pendingEditCut(v: number | null);
  get rewoundCutKey(): string | null;
  set rewoundCutKey(v: string | null);
  get planBoard(): string | null;
  set planBoard(v: string | null);
  get boardProgress(): { done: number; total: number } | null;
  set boardProgress(v: { done: number; total: number } | null);
  get ctxUnknown(): boolean;
  set ctxUnknown(v: boolean);
  get windowBoundaryCount(): number;
  set windowBoundaryCount(v: number);
  get agentRotationsUsed(): number;
  set agentRotationsUsed(v: number);
  get lastWorldSnapshot(): WorldState | undefined;
  set lastWorldSnapshot(v: WorldState | undefined);
  get quotaParks(): number;
  set quotaParks(v: number);
  get parked(): { readonly provider: string; readonly resetAt: string; readonly attempt: number } | null;
  set parked(v: { readonly provider: string; readonly resetAt: string; readonly attempt: number } | null);
  readonly compactInstructionsRider: ReturnType<typeof import("../services/project-context.js").getCompactInstructionsRider> | undefined;
  readonly sessionStore: ReturnType<typeof createJsonlSessionStore> | undefined;
  readonly sessionLeases: SessionLeaseBox | undefined;
  readonly agentRootBox: { current?: string } | undefined;
  /** 用户裁定 12-19（会话级状态架构收敛）：可选 runtime——显式给（采纳路的
   *  重放/无记录基线）整体换入；缺省=新会话语义（boot 默认+上下文根）。 */
  readonly setSessionId: (id: string, runtime?: SessionRuntimeFields) => void;
  readonly resetHistory: () => void;
  readonly rebuildSnapshotCatalog: (entries: readonly import("@wudao-org/core").SessionEntry[]) => void;
  readonly clearSkillHooks: (why: string) => void;
  readonly sessionStartHook: (source: import("@wudao-org/core").SessionStartSource) => void;
  readonly sessionEndHook: (source: import("@wudao-org/core").SessionEndSource) => void;
  readonly startRun: (text: string, plan: boolean, images?: never, files?: never, mode?: { readonly continueRun?: boolean }) => void;
  readonly armRetryLink: () => void;
  readonly refreshSessionName: () => void;
  readonly refreshGitBranch: () => void;
  readonly armFileWatch: (root: string) => void;
  readonly sessionIdle: () => boolean;
  readonly worldStateSnapshot: () => WorldState;
  readonly appendHistory: (...entries: { kind: "notice"; text: string; detail?: string; source?: string }[]) => void;
  readonly emit: () => void;
  readonly sessionIo: PersistenceSessionIo;
}

export interface PersistenceHandlers {
  readonly recordActiveBranch: (leafKey: string) => void;
  readonly loadHistoryFn: (messages: readonly AgentMessage[], id: string, receiptNotices?: readonly HistoryEntry[], anchors?: readonly ReceiptAnchor[], preloadedEntries?: readonly SessionEntry[]) => void;
  readonly rewindTo: (target: number | "last" | "list") => Promise<string>;
  readonly rewindTurn: (n?: number) => Promise<string>;
  readonly editTargets: () => readonly { readonly n: number; readonly index: number; readonly text: string }[];
  readonly rewindCommand: (cmd: RewindCmd) => SubmitOutcome;
  readonly compactCommand: (cmd: CompactCmd) => SubmitOutcome;
  readonly editCommand: (cmd: EditCmd) => SubmitOutcome;
  readonly treeCommand: (cmd: TreeCmd) => SubmitOutcome;
  readonly switchCommand: (cmd: SwitchCmd) => SubmitOutcome;
  readonly onOutputLimitRecovery: (ev: Extract<LoopEvent, { type: "output_limit_recovery" }>) => void;
  readonly onEmptyFinalRecovery: (ev: Extract<LoopEvent, { type: "empty_final_recovery" }>) => void;
  readonly formatEditList: (targets: readonly { readonly n: number; readonly index: number; readonly text: string }[]) => string;
  readonly beginEditFn: (n: number) => string | undefined;
  readonly allMessagesForTree: () => Promise<readonly AgentMessage[]>;
  readonly currentLeafKey: () => string | null;
  readonly treeText: () => Promise<string>;
  readonly switchBranchFn: (n?: number) => Promise<string>;
  readonly branchLeavesFn: () => Promise<readonly BranchLeaf[]>;
  readonly disarmEditFn: () => boolean;
  readonly sessions: (opts?: { readonly scope?: "workspace" | "all" }) => Promise<readonly SessionRow[]>;
  readonly searchSessions: (q: string) => Promise<readonly SessionSearchHit[]>;
  readonly schedulesList: () => Promise<readonly ScheduleListRow[]>;
  readonly schedulesSetEnabled: (id: string, enabled: boolean) => Promise<ScheduleActionResult>;
  readonly schedulesRemove: (id: string) => Promise<ScheduleActionResult>;
  readonly schedulesRunNow: (id: string, opts?: { readonly resetBreaker?: boolean }) => Promise<ScheduleActionResult>;
  readonly deleteSessionFn: (id: string) => Promise<SessionDeleteResult>;
  readonly trashSessions: () => Promise<readonly SessionRow[]>;
  readonly restoreSession: (id: string) => Promise<SessionRestoreResult>;
  readonly resumeFn: (id: string) => Promise<ResumeOutcome>;
  readonly continueSessionFn: (id: string) => Promise<{ readonly started: boolean; readonly refused?: "busy" | "not_found" | "settled" | "shape" }>;
}

export function buildPersistence(core: PersistenceCore): PersistenceHandlers {
  const { appendHistory, emit, sessionIo } = core;
  const { collectSessionRows, driverSessionListFilter, isUnfinishedTail, isErrorTail, sessionNameSource, searchSessionFiles, countQuotaParkEntries, deleteSessionFile, sessionLeaseAlive, restoreSessionFile, listTrashedSessions, resumeEntries, resumeEntriesAnchored, receiptNoticesFromEntries, receiptAnchorsFromEntries, rebaseAnchorsToWindow, chainFileIndexesFromEntries, scheduleRowsOf, lastRunsOf, loadSchedulesStore, SCHEDULES_SESSION_ID } = sessionIo;

  // M53 review fix — record WHICH branch is active, as a session entry next
  // to the messages. The JSONL keeps trunk + abandoned + branch in file
  // order; without this marker a fresh load would flatten them into one
  // conversation. Fire-and-forget like the frontends' persistence; the load
  // path falls back to the linear-last chain when the leaf is not (yet) on
  // disk (a crash between this append and the turn's persistence).
  const recordActiveBranch = (leafKey: string): void => {
    if (core.o.workspaceRoot === undefined) return;
    createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions"))
      .appendEntry(core.sessionId, buildActiveBranchEntry(leafKey))
      .catch(() => { /* best-effort: /tree //switch still work in-memory */ });
  };



  // Shared by the public loadHistory() and resume() — the conversation swap.
  // (ω99-217 #1 续) receiptNotices: 已持久化 settle 收据的重建 notice（文件
  // 序），并入 resumeEntries 结果的尾端——resume() 用已载条目同步喂入（在
  // 「↪ 已恢复」notice 之前）；其余调用侧（loadHistory/switch）不喂则行为
  // 与改动前逐字节一致（零回放）。尾端并入是有意取舍：收据在 JSONL 里与
  // 消息交错的位置受宿主持久化时序影响（宿主尾部消息经 onRunComplete 异步
  // 落盘，可能晚于收据行），按邻接消息交错会把收据放回它概括的回答之前；
  // 尾端并入对三消费者（面板逐条 run 分组/胶囊/chip 计数）零语义损失。
  const loadHistoryFn = (messages: readonly AgentMessage[], id: string, receiptNotices: readonly HistoryEntry[] = [], anchors?: readonly ReceiptAnchor[], preloadedEntries?: readonly SessionEntry[]): void => {
    // M53 §1: a wholesale swap disarms any pending /edit — the branch point
    // belonged to the conversation being replaced. P2-10: it also ends any
    // rewind window — the adopted chain lands on a file leaf.
    core.pendingEditCut = null;
    core.rewoundCutKey = null;
    core.state.messages = [...messages];
    // 前缀账本（评审修 3）：整段历史替换（loadHistory/resume、/rewind、/switch、
    // /edit 剪枝共用本缝）——声明 history_rewrite 并重置主链比较基点（下一
    // 调用回到 first/session_start 语义；回溯环保留给 /ctx-diff）。
    core.o.prefixLedger?.declare("history_rewrite");
    core.o.prefixLedger?.resetStream("main");
    core.queueRef.current = [];
    core.queued = [];
    const resumedBase = messages.length > 0 ? resumeEntries(messages, id) : [];
    // 118 续修（09-27）：anchors 存在时走交错重建（收据回到各自回合下方），
    // 否则维持旧尾端并入（零回放调用侧行为不变）。
    core.history = anchors !== undefined && anchors.length > 0
      ? resumeEntriesAnchored(messages, id, anchors)
      : receiptNotices.length > 0 ? [...resumedBase, ...receiptNotices] : resumedBase;
    core.historyOut = core.history;
    // fix-round-1（Task 2 High，2f2e91aa 移植）：id 轮换先于 reset 发射。帧时刻消费者（server
    // 史中继在 onHistory 回调内采样 getStatus().sessionId 做投影门控）必须读
    // 到与帧内容一致的 id——原序 reset 先发，读到的是**上一个**会话的 id：非
    // pet→pet 归档重放不过投影（沉默拍/标记直落主窗），pet→非 pet 反向误投影
    // （字节不变性破，静默丢行）。两位置间只有 resetHistory（只读 history/
    // 监听器），无任何依赖旧 id 的代码；setSessionId 内随轮换失效状态快照。
    // #48: route through core.setSessionId (as its own contract claims) — the
    // sessionIdBox AND the lease rotation both follow the adopted id (the
    // old bare assignment left the box stale on resume).
    //
    // 用户裁定 12-19（会话级状态架构收敛）——换 sessionId 的统一重放入口：
    // 消息（上方换血）与模型/强度/护盾/活根（setSessionId 的 runtime 参——
    // resume 传已载条目=同步重放；TUI 选卡等未持条目=先落无记录基线，紧随
    // 的异步自读重放覆盖）同缝落地，「消息每次只发当前会话——模型/工作空间
    // 一样」。同 id 的链轮换（/switch 分支//edit 重放形）不在此列——会话没
    // 换，运行时保持当前值（identity 换入零帧零落地，绝不让基线闪断模型面）。
    const sameSession = core.sessionId === id;
    core.setSessionId(id, sameSession ? core.currentSessionRuntime() : core.adoptedSessionRuntime(preloadedEntries, messages));
    if (!sameSession && preloadedEntries === undefined) core.replaySessionRuntimeFromFile(id);
    core.resetHistory();
    // The adopted session's OWN name (a swap changed the conversation — the
    // previous session's name never survives it; a nameless id reads null).
    core.refreshSessionName();
    core.live = { reasoning: "", answer: "", busyTools: [] };
    // ω99-41: epoch reset — buffer and core.live wipe as a pair.
    core.answerBuf.reset();
    core.reasoningBuf.reset();
    core.pendingThinking = undefined;
    core.boardProgress = null;
    core.ctxTokens = null;
    core.lastPromptTokens = 0;
    core.emit();
    // M53 §1: the frontend's identity-based persistence base must follow the
    // swap (the reloaded chain is a NEW set of objects — without this the
    // next run would re-append the whole chain to the JSONL).
    core.o.onHistoryReplaced?.(core.state.messages, id);
    // M61 §1: the scheduler follows the adopted session — restore the
    // session's restorable tasks (unexpired recurring + un-fired one-shots).
    if (core.o.cron !== undefined) {
      core.o.cron.setSessionId(id);
      void core.o.cron.restoreOnResume().catch(() => {});
    }
    // 113-B3: a conversation swap resets the park counter (the adopted
    // session's own rows recount at resume(); a plain loadHistory swap has no
    // park core.history by construction) and clears any core.parked face.
    core.quotaParks = 0;
    core.parked = null;
  };



  // /rewind's engine — shared by the submit routing and the driver-level op.
  // Plan6 T4 — 回退观察缝的 companion 生产者（工作区根缺席的 stub 驱动 → 全 no-op）。
  // Plan8 T4 — 车道归因：driver 闭包 core.sessionId 推导（ui.ts pet 车道的 driver
  // core.sessionId="pet" → lane="pet"；主窗 → "main"；构造时刻读——pet 恒 "pet"，
  // 主会话轮换永不落 "pet"，归因不随轮换漂移）。
  const rewindProducers = companionPort().createDriverCompanionProducers(core.o.workspaceRoot, {
    lane: companionPort().laneOfSessionId(core.sessionId),
  });



  const rewindTo = async (target: number | "last" | "list"): Promise<string> => {
    const h = core.o.fileHistory;
    if (!h) {
      const text = "(文件历史不可用——本会话未记录快照)";
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    if (target === "list") {
      const text = formatRewindList(await h.list(), core.o.workspaceRoot ?? "");
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    const entries = await h.list();
    if (entries.length === 0) {
      const text = "(本会话未记录文件改动——没有可回退的内容)";
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    const n = target === "last" ? (entries[entries.length - 1]?.seq ?? 0) : target;
    const { summary } = await applyRewind(h, n, {
      workspaceRoot: core.o.workspaceRoot ?? "",
      ...(core.o.readState !== undefined ? { readState: core.o.readState } : {}),
      pushMetaNote: (t) => core.metaNotes.push({ text: t, source: "回滚" }),
      // Plan6 T4 — 回退生产者：每个被回退文件（去重后的工作区相对路径）→
      // action-reverted affect 行。观察缝直通共享生产者（off 门在生产者侧）。
      onReverted: rewindProducers.onFileReverted,
    });
    core.appendHistory({ kind: "notice", text: summary });
    return summary;
  };



  // P2-10 (96 队列) — /rewind turn: the conversation档. `turn` lists the
  // active chain's recent user messages (the /edit face); `turn <n>` swaps
  // the ACTIVE CHAIN to everything before message n — branch semantics,
  // never truncation: the rewound turns stay in the JSONL (visible via
  // /tree, reachable via /switch), the next submit links its parentUuid at
  // the cut, and the file journal is untouched (file restoration stays the
  // explicit /rewind <m> second step). The swap reuses the M53 /edit-cut
  // pattern — the surviving prefix keeps its objects, so the frontends'
  // identity-based persistence appends only what comes next.
  const rewindTurn = async (n?: number): Promise<string> => {
    if (n === undefined) {
      const text = formatRewindTurnList(editTargets());
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    if (core.busy) {
      // The /switch discipline (field-verified): a chain swap mid-run is an
      // explicit refusal, never core.queued — the in-flight run owns core.state.messages.
      const text = "⚠️ 运行中无法 /rewind turn（任务进行中）";
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    const target = editTargets().find((t) => t.n === n);
    if (target === undefined) {
      const text = `用法：/rewind turn <n>——没有第 ${n} 条消息（裸 /rewind turn 列出可选消息，1 = 最近一条）`;
      core.appendHistory({ kind: "notice", text });
      return text;
    }
    const before = core.state.messages.length;
    const cut = target.index;
    core.state.messages = core.state.messages.slice(0, cut);
    core.pendingEditCut = null; // a fresh cut disarms any armed /edit (its point sat on the abandoned tail)
    core.history = resumeEntries(core.state.messages, core.sessionId);
    core.historyOut = core.history;
    core.resetHistory();
    core.boardProgress = null;
    core.planBoard = null;
    core.ctxTokens = null; // the rewound chain is a different projection — the estimate restarts unknown
    core.rewoundCutKey =
      core.state.messages.length > 0 ? nodeKey(core.state.messages[core.state.messages.length - 1] as AgentMessage) : null;
    core.emit();
    // Persistence — both APPENDS; the rewound lines never leave the file:
    // the audit receipt, then the active-branch record (the swap's restart
    // story; the M53 /switch seam).
    if (core.o.workspaceRoot !== undefined) {
      createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions"))
        .appendEntry(core.sessionId, buildRewindTurnEntry({ n, fromMessages: before, toMessages: core.state.messages.length }))
        .catch(() => { /* best-effort audit — the swap itself already succeeded */ });
    }
    if (core.rewoundCutKey !== null) recordActiveBranch(core.rewoundCutKey);
    const preview = truncateSafe(target.text.split("\n")[0] ?? "", 60);
    const text = `↩ 已回退到第 ${n} 条消息之前（"${preview}"）—— 活跃链上余 ${core.state.messages.length} 条；回退掉的轮次仍留在分支树上（/tree, /switch）`;
    core.appendHistory({ kind: "notice", text });
    return text;
  };



  // -------------------------------------------------------------------------
  // M53 §1 — session branching: /edit arming, /tree rendering, /switch swap.
  // -------------------------------------------------------------------------
  // The /edit listing: plain user prompts of the ACTIVE chain, 1 = most
  // recent. Machinery user messages (summary markers, [system note: …],
  // language blocks) all start with "[" and are excluded.
  interface EditTarget { readonly n: number; readonly index: number; readonly text: string }
  const editTargets = (): readonly EditTarget[] => {
    const out: EditTarget[] = [];
    for (let i = core.state.messages.length - 1; i >= 0; i -= 1) {
      const m = core.state.messages[i];
      if (m === undefined || m.role !== "user") continue;
      if (m.content.startsWith("[")) continue;
      out.push({ n: out.length + 1, index: i, text: m.content });
    }
    return out;
  };
  const formatEditList = (targets: readonly EditTarget[]): string =>
    targets.length === 0
      ? "(还没有可编辑的消息)"
      : `最近消息（1 = 最近一条；/edit <n> 把它放回输入——重发即开分叉）：\n${targets.map((t) => `  ${t.n}. ${truncateSafe(t.text.split("\n")[0] ?? "", 80)}`).join("\n")}`;



  const beginEditFn = (n: number): string | undefined => {
    if (core.busy) return undefined;
    const target = editTargets().find((t) => t.n === n);
    if (target === undefined) return undefined;
    core.pendingEditCut = target.index;
    return target.text;
  };



  // The tree source: the session JSONL when a workspace is configured (the
  // abandoned branches core.live there — in-memory core.state holds only the active
  // chain); the in-memory chain otherwise (stub-tool drivers, tests).
  const allMessagesForTree = async (): Promise<readonly AgentMessage[]> => {
    if (core.o.workspaceRoot !== undefined) {
      try {
        const store = createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions"));
        const entries = await store.loadSessionEntries(core.sessionId);
        if (entries.length > 0) return entries.filter((e): e is AgentMessage => "role" in e);
      } catch {
        // unreadable store → the in-memory chain is the best view available
      }
    }
    return [...core.state.messages];
  };



  // The active chain's last user turn (turn key of /tree //switch marking).
  const currentLeafKey = (): string | null => {
    for (let i = core.state.messages.length - 1; i >= 0; i -= 1) {
      const m = core.state.messages[i];
      if (m !== undefined && m.role === "user") return nodeKey(m);
    }
    return null;
  };



  const treeText = async (): Promise<string> => {
    const all = await allMessagesForTree();
    // P2-10: in a /rewind turn window the active chain ends mid-tree (a
    // prefix, not a leaf) — the greatest-chain marking would swallow the
    // abandoned tail back into "current". Render unmarked and name the core.state.
    if (core.rewoundCutKey !== null) {
      return `会话树（已回退——活跃链从切点之前续接；/switch <n> 可切换）：\n${renderBranchTree(all, null)}`;
    }
    return `会话树（← = 活跃链；/edit <n> 开分叉，/switch <n> 切换）：\n${renderBranchTree(all, currentLeafKey())}`;
  };



  const switchBranchFn = async (n?: number): Promise<string> => {
    const all = await allMessagesForTree();
    const leaves = listBranchLeaves(all, currentLeafKey()).map((l) =>
      // P2-10: in a rewind window NO leaf is the active chain (it is a
      // prefix) — core's set-membership isCurrent would mark the abandoned
      // branch current AND make the switch-back a no-op refusal.
      core.rewoundCutKey !== null ? { ...l, isCurrent: false } : l,
    );
    if (leaves.length === 0) return "(还没有分支——本会话没有轮次)";
    if (n === undefined) {
      const lines = leaves.map((l) => `  ${l.n}.${l.isCurrent ? " *" : ""} ${l.forkPreview !== "" ? `分叉自 "${l.forkPreview}"` : "从头开始"} · ${l.messageCount} 条消息${l.isCurrent ? "（当前）" : ""}`);
      return `分支（/switch <n> 切换；* = 当前）：\n${lines.join("\n")}`;
    }
    const leaf = leaves.find((l) => l.n === n);
    if (leaf === undefined) return `用法：/switch [<n>]——没有分支 ${n}（选 1-${leaves.length}，或裸 /switch 列出）`;
    if (leaf.isCurrent) return `(分支 ${n} 已是活跃链)`;
    const chain = chainForTurn(all, leaf.leafKey);
    // M53 §2: when the fork predates the compaction boundary, the abandoned
    // branch's work since the fork is (partly) swallowed by the summary — a
    // plain swap would drop it entirely. Digest the span (16k, newest-first)
    // and inject it ONCE as the switching turn's leading context through the
    // MetaNote channel: the next model call sees it, the persisted core.history
    // never gains a message.
    let summaryNote = "";
    const fork = commonPrefixLength(core.state.messages, chain);
    if (fork > 0 && forkPredatesCompaction(core.state.messages, fork, SUMMARY_MARKER)) {
      summaryNote = branchSummaryNote(core.state.messages.slice(fork));
      if (summaryNote !== "") core.metaNotes.push({ text: summaryNote, source: "压缩摘要" });
    }
    // M53 review fix: the swap rebuilds the chain with the SAME load-time
    // projection resume uses — 三文件 spec §4.1（2026-12-11）：最新窗口投影
    // （最后一条摘要 + 其后消息；更早窗口的冻结字节不再复活——旧 chain:true
    // 会把 2.14M token 撑回上下文）and orphaned tool calls repaired — so
    // switching to a branch that compacted on its own never resurrects
    // frozen bytes.
    // And the swap changes WHICH chain is active: record it so a restart
    // resumes the switched-to branch, never the flattened file.
    loadHistoryFn(repairOrphanedToolCalls(applyLatestSummaryWindow(chain)), core.sessionId);
    recordActiveBranch(leaf.leafKey);
    return `⑂ switched to branch ${n} · ${chain.length} messages on the chain${summaryNote !== "" ? ` (branch-summary injected: ${summaryNote.length} chars)` : ""}`;
  };



  // ω99-258: the structured leaf table — switchBranchFn's data twin (same
  // read path, same P2-10 rewind-window mirror: no leaf is "current" while
  // the active chain is a rewound prefix), minus the notice formatting.
  const branchLeavesFn = async (): Promise<readonly BranchLeaf[]> => {
    const all = await allMessagesForTree();
    const leaves = listBranchLeaves(all, currentLeafKey());
    return core.rewoundCutKey !== null ? leaves.map((l) => ({ ...l, isCurrent: false })) : leaves;
  };



  // ω99-258: void a pending arm (the web banner's cancel). A wholesale chain
  // swap already disarms via loadHistoryFn; this is the banner's own door.
  const disarmEditFn = (): boolean => {
    core.pendingEditCut = null;
    return true;
  };



  // M37 §2: /rewind [n|last] — list the session's recorded file changes,
  // or roll the workspace back to before a step (read-core.state entries for
  // the touched files drop; the model learns via the MetaNote queue).
  // P2-10 (96 队列): the `turn` sub-grammar adds the conversation档 —
  // `turn` lists (read-only, allowed mid-run like bare /switch), `turn <n>`
  // swaps the active chain (refused mid-run, the /switch discipline).
  // The file forms keep their exact core.busy/usage bytes.
  const rewindCommand = (cmd: RewindCmd): SubmitOutcome => {
    const target = parseRewindTarget(cmd.args);
    if (core.busy && target.kind !== "turn-list") {
      core.appendHistory({
        kind: "notice",
        text:
          target.kind === "turn"
            ? "⚠️ 运行中无法 /rewind turn（任务进行中）"
            : "⚠️ 运行中无法 /rewind（任务进行中）",
      });
      return "notice";
    }
    if (target.kind === "bad") {
      core.appendHistory({
        kind: "notice",
        text: /^turn\b/i.test(target.raw)
          ? `用法：/rewind turn [<n>]——无法识别 "${target.raw}"（裸 /rewind turn 列出消息清单）`
          : `用法：/rewind [<n>|last]——无法识别 "${target.raw}"`,
      });
      return "notice";
    }
    if (target.kind === "turn-list" || target.kind === "turn") {
      void rewindTurn(target.kind === "turn" ? target.n : undefined).catch((err) => {
        core.appendHistory({ kind: "notice", text: `⚠️ rewind 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #6 failed 回执中文化（rewind token 保留 ASCII；err 三元原样）。
      });
      return "notice";
    }
    void rewindTo(target.kind === "list" ? "list" : target.kind === "last" ? "last" : target.n).catch((err) => {
      core.appendHistory({ kind: "notice", text: `⚠️ rewind 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #7 failed 回执中文化（rewind 孪生臂；err 三元原样）。
    });
    return "notice";
  };


  // M52 §1: /compact — manual compaction NOW, regardless of occupancy.
  // The same tier pipeline minus the threshold gate; reason "manual" all
  // the way down (the notice line + the compact_boundary session entry).
  const compactCommand = (cmd: CompactCmd): SubmitOutcome => {
    if (core.busy) {
      core.appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /compact（任务进行中）" });
      return "notice";
    }
    // ω99-45: compaction needs a SETTLED session — the isIdle gate. A
    // second /compact while one is in flight, or a not-yet-drained
    // queue/monitor backlog, would race this driver-level rewrite of
    // core.state.messages. (core.busy is checked first so its notice stays
    // byte-identical.)
    if (!core.sessionIdle()) {
      core.appendHistory({ kind: "notice", text: "⚠️ 会话未空闲，无法 /compact（压缩进行中或队列/monitor 未清）" });
      return "notice";
    }
    // ω99-45: the compaction's own cancellation controller — created
    // synchronously so isIdle sees the session core.busy immediately, aborted
    // by interrupt()/setActive(false) at the same cancel point the run
    // uses, cleared at the compaction's settle.
    const compactAbort = new AbortController();
    core.compactionAbort = compactAbort;
    // 前缀账本声明戳（三审修正词表）：手动压缩 = messages 整段改写——下一
    // 主车道调用声明 manual_compact（区别于自动压缩边界 compaction）。
    core.o.prefixLedger?.declare("manual_compact");
    void (async () => {
      try {
        const toolDefs = core.state.tools.map(toModelToolDefinition);
        // Rebuild the ghost-skill map over the existing messages (the
        // loop builds its own at execution time; manual compaction walks
        // the recorded calls instead).
        const classifier = createSkillReadClassifier(core.o.skills ?? []);
        const reads = new Map<string, { name: string; path: string }>();
        for (const m of core.state.messages) {
          if (m.role !== "assistant" || !m.toolCalls) continue;
          for (const tc of m.toolCalls) {
            const read = classifier(tc.name, tc.arguments as Record<string, unknown>);
            if (read !== undefined) reads.set(tc.id, read);
          }
        }
        // M63-A: the manual PreCompact gate — the hook sees trigger
        // "manual" and may DEFER this compaction (the same contract the
        // loop applies to its auto compactions). Zero extra awaits when
        // no hook is configured (timing-sensitive callers ride this path).
        const manualPreHook = core.o.hooks?.onPreCompact;
        if (manualPreHook !== undefined) {
          let manualPre: import("@wudao-org/core").PreCompactDecision = "compact";
          try {
            manualPre = (await manualPreHook(core.state.messages, "manual")) ?? "compact";
          } catch {
            manualPre = "compact";
          }
          if (typeof manualPre === "object" && manualPre.defer) {
            core.appendHistory({ kind: "notice", text: `⏸ 压缩已推迟：${manualPre.reason ?? "preCompact 钩子推迟"}` }); // ω99-166f-iii: #8（#7 孪生；fallback 串同步中文）
            return;
          }
        }
        // 125 项 1/项 2: the manual rotation's identity + world snapshot,
        // computed BEFORE manualCompact (the snapshot must describe the
        // window being closed — core.state.messages is replaced below). Index
        // = boundaries so far + 1; the diff baseline is the last boundary's
        // snapshot (undefined on a never-compacted session → no diff).
        const manualWindowIdentity = { index: core.windowBoundaryCount + 1, sessionKey: core.sessionId.slice(0, 8) };
        const manualWorldSnapshot = core.worldStateSnapshot();
        const manualWorldDiff =
          core.lastWorldSnapshot !== undefined ? worldStateDiff(core.lastWorldSnapshot, manualWorldSnapshot) : undefined;
        const out = await manualCompact(
          { systemPrompt: core.state.systemPrompt, tools: toolDefs, messages: core.state.messages, model: core.o.model, signal: compactAbort.signal },
          {
            keepRecent: core.o.compaction?.keepRecent ?? 6,
            // Omp 调研 r7（cacheWarmSuffixTokens）：warm-prefix 受害者守卫——
            // 免费层回退（clearTier/microcompact）不碰当前命中窗口内的候选
            //（tier-2 摘要的缓存代价已由 M58 cold-turn 声明，不受此守卫约束）。
            // 无快照（未观察/压缩后已作废）= undefined = 守卫 no-op。
            ...(core.o.warmCacheState?.snapshot() !== undefined
              ? { cacheState: core.o.warmCacheState?.snapshot() }
              : {}),
            systemPrompt: core.state.systemPrompt,
            tools: toolDefs,
            skillReads: reads,
            // M58 §C#2: the command's focus phrase + the session's standing
            // compact instructions ride the tier-2 summary instruction.
            ...(cmd.focus !== undefined ? { focus: cmd.focus } : {}),
            ...(core.o.compaction?.compactInstructions !== undefined || core.compactInstructionsRider !== undefined
              ? { compactInstructions: core.o.compaction?.compactInstructions ?? core.compactInstructionsRider }
              : {}),
            // M58 §C#12: the session's current reasoning_effort rides the
            // summary request (explicit caller value wins).
            ...(core.o.compaction?.reasoningEffort !== undefined
              ? { reasoningEffort: core.o.compaction.reasoningEffort }
              : core.modelLive.effort !== undefined && core.modelLive.effort !== ""
                ? { reasoningEffort: core.modelLive.effort }
                : {}),
            // #38: the digest front-stage switch forwards to the MANUAL
            // compact too (the loop's auto path already spreads it at the
            // runAgentLoop call — an escape must not silently stop working
            // the moment the user types /compact).
            ...(core.o.compaction?.zeroLlmDigest !== undefined ? { zeroLlmDigest: core.o.compaction.zeroLlmDigest } : {}),
            // 125 项 1/项 2: the rotation identity + world diff ride the
            // manual boundary's summary header (same seat as the loop's
            // auto compactions).
            windowIdentity: manualWindowIdentity,
            ...(manualWorldDiff !== undefined && manualWorldDiff !== "" ? { worldDiff: manualWorldDiff } : {}),
          },
        );
        if (out === null) {
          core.appendHistory({ kind: "notice", text: "（无可压缩——无 span、无双分区、无大块可清）" }); // ω99-166d-ii: #20（=repl #7 逐字孪生）
          return;
        }
        core.state.messages = out.messages;
        core.ctxUnknown = true;
        core.ctxTokens = { used: null, window: core.o.compaction?.contextWindowTokens ?? 64_000, nearLimit: false };
        core.emit();
        core.appendHistory({ kind: "notice", text: formatCompactedLine(out.tier, "manual", out.beforeTokens, out.afterTokens) });
        if (out.summaryMessage !== undefined) core.o.onCompacted?.(out.summaryMessage);
        if (out.firstKeptEntryId !== undefined) {
          // 125 项 1/项 2: the manual boundary carries the same additive
          // window fields (and advances the bookkeeping identically).
          core.o.onCompactBoundary?.({
            firstKeptEntryId: out.firstKeptEntryId,
            reason: "manual",
            tier: out.tier,
            windowIndex: manualWindowIdentity.index,
            worldState: manualWorldSnapshot,
          });
          core.windowBoundaryCount = Math.max(core.windowBoundaryCount, manualWindowIdentity.index);
          core.lastWorldSnapshot = manualWorldSnapshot;
        }
        // M63-A: the manual PostCompact observer + the compact boundary
        // as a SessionStart source (the session continues past it).
        // ω99-7: manual /compact arms the auto-refine compact trigger
        // too (the memoized singleton — OFF stays a no-op).
        if (core.o.workspaceRoot !== undefined) {
          (await refineAutoRuntimeFor(core.o.workspaceRoot))?.noteCompacted();
        }
        try {
          await core.o.hooks?.onPostCompact?.(core.state.messages, "manual");
        } catch {
          /* observer isolation */
        }
        core.sessionStartHook("compact");
        // M63-C §3: compaction clears the skill-position scope.
        core.clearSkillHooks("compaction");
      } catch (err) {
        // ω99-45: an aborted compaction is a CANCEL, not a failure — no
        // boundary landed, the core.history is untouched, and the notice says
        // so instead of crying provider error.
        core.appendHistory({
          kind: "notice",
          text: compactAbort.signal.aborted
            ? "⚠️ compact 已中止——未写入边界" // ω99-166c-iii: #9
            : `⚠️ compact 失败：${err instanceof Error ? err.message : String(err)}`, // ω99-166c-i: #11 failed 回执中文化（三元失败臂；:4886 aborted 散面不触=166c-ii 域）。
        });
      } finally {
        // ω99-45: the controller dies at settle — isIdle sees the session
        // quiet again. Identity-checked: only the OWNER clears (a guard
        // against an impossible overlap the isIdle gate above already
        // excludes).
        if (core.compactionAbort === compactAbort) {
          core.compactionAbort = null;
          // ω99-85: the settle drain — the twin of the run settle seam
          // (core.startRun's completion drain): a submit core.parked while the
          // compaction held the window runs NOW, as a fresh run on the
          // post-boundary chain (the abort path lands here too — an
          // Esc-cancelled compaction still owes the core.parked submit its
          // run; the user message is never dropped). Report 95 R2
          // discipline, verbatim: core.emit() runs subscribers
          // synchronously, so a racing submit/poller can flip core.busy back
          // to true inside this window — re-check AFTER the core.emit and
          // park the payload back at the head rather than double a run.
          // The low-priority lanes (cron/peer/childMail) deliberately do
          // NOT fire here, unlike the run settle's else-if: their
          // pollers' ω99-45 guards release the instant core.compactionAbort
          // cleared above and self-serve on their next tick — this
          // seam's only tenant is the core.parked submit.
          const next = core.queueRef.current.shift();
          if (next !== undefined) {
            core.queued = [...core.queueRef.current];
            core.emit();
            if (core.busy) {
              core.queueRef.current = [next, ...core.queueRef.current];
              core.queued = [...core.queueRef.current];
              core.emit();
            } else {
              core.startRun(next, false);
            }
          }
        }
      }
    })();
    return "notice";
  };


  // M53 §1: /edit [<n>] — list the recent user messages, or arm message n
  // for editing. Frontends with an input box intercept the numeric form
  // BEFORE submit (driver.beginEdit); this path arms the branch for the rest.
  const editCommand = (cmd: EditCmd): SubmitOutcome => {
    if (core.busy) {
      core.appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /edit（任务进行中）" });
      return "notice";
    }
    if (cmd.n === undefined) {
      core.appendHistory({ kind: "notice", text: formatEditList(editTargets()) });
      return "notice";
    }
    const text = beginEditFn(cmd.n);
    if (text === undefined) {
      core.appendHistory({ kind: "notice", text: `用法：/edit <n>——没有第 ${cmd.n} 条消息（裸 /edit 列出可选消息，1 = 最近一条）` });
      return "notice";
    }
    core.appendHistory({ kind: "notice", text: `✎ 已把第 ${cmd.n} 条消息放回输入——重发(改或不改)即从其父节点开分叉；原文：${truncate(text, 80)}` });
    return "notice";
  };


  // M53 §1: /tree — the ASCII branch topology (read-only; allowed while core.busy — reads the persisted tree, never the core.live run).
  const treeCommand = (cmd: TreeCmd): SubmitOutcome => {
    void treeText()
      .then((text) => core.appendHistory({ kind: "notice", text }))
      .catch((err) => core.appendHistory({ kind: "notice", text: `⚠️ tree 失败：${err instanceof Error ? err.message : String(err)}` })); // ω99-166c-i: #12 failed 回执中文化（tree token 保留 ASCII；err 三元原样）。
    return "notice";
  };


  // M53 §1: /switch [<n>] — list the branches, or swap the active chain.
  const switchCommand = (cmd: SwitchCmd): SubmitOutcome => {
    if (core.busy && cmd.n !== undefined) {
      core.appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /switch（任务进行中）" });
      return "notice";
    }
    void switchBranchFn(cmd.n)
      .then((text) => core.appendHistory({ kind: "notice", text }))
      .catch((err) => core.appendHistory({ kind: "notice", text: `⚠️ switch 失败：${err instanceof Error ? err.message : String(err)}` })); // ω99-166c-i: #13 failed 回执中文化（switch token 保留 ASCII；err 三元原样）。
    return "notice";
  };





  const onOutputLimitRecovery = (ev: Extract<LoopEvent, { type: "output_limit_recovery" }>): void => {
    // 夜移 013 surfacing: without these notices a cut answer is
    // indistinguishable from a finished one in every frontend. The
    // nudge line is dim (the continuation streams right after); the
    // exhausted line is the ⚠️ incompleteness marker.
    // 调研 141 #4（goose 3f455b0fc）：exhausted 且 reasoningConsumed → 分类
    // 文案（预算去向 + 指引），与 one-shot CLI 的 index.ts 通知孪生。
    core.appendHistory({
      kind: "notice",
      text: ev.kind === "nudge"
        ? `✂️ 输出被截断，已请求从中断处继续${ev.maxTokens !== undefined ? `（输出上限提升至 ${ev.maxTokens}）` : ""}…`
        : ev.reasoningConsumed === true
          ? "⚠️ 输出被截断：续写次数用尽，回答可能不完整——本轮推理思考占用了大部分输出预算（>60%）；可重发该问题、调低推理力度（reasoning effort）档，或 /compact 压缩后重试"
          : "⚠️ 输出被截断：续写次数用尽，回答可能不完整",
    });
  };



  const onEmptyFinalRecovery = (ev: Extract<LoopEvent, { type: "empty_final_recovery" }>): void => {
    // 夜移 024 surfacing (the 013 idiom): a blank final answer is
    // indistinguishable from a finished one without these lines.
    // The nudge line is dim (the retry streams right after); the
    // exhausted line is the ⚠️ emptiness marker.
    core.appendHistory({
      kind: "notice",
      text: ev.kind === "nudge"
        ? "🕳 模型未给出可见回答，已要求重答…"
        : "⚠️ 模型未给出可见回答：重答次数用尽，回答可能为空",
    });
  };







  // P0 用户报障 12-17（用户拍板「不同会话本就属于不同空间，列表必须跟着
  // 当前工作空间走」）→ P0-3 追加裁定 12-18（第三条）：**列表恒全量**——
  // 「空间|全部」toggle 退役，缺省不再按工作空间过滤；过滤根的判定机器
  // （sessionOwnerRoot/sessionRootVisibility：agent_root 优先、realpath 归
  // 一、recorded=undefined 归启动根）**保留为能力**，只经 sessions 的
  // scope:"workspace" 显式选用。目录仍是启动根的 .wudao/sessions（flat
  // store 是既定架构，存储位置不动）。P0-3 首裁的「过滤根=上下文根」就此
  // 作废——contextRoot 只剩「新会话默认根」职责（agent-driver 的轮换/记账
  // 缝读它）。
  const sessionListFilterOpts = async (): Promise<{ readonly filterWorkspaceRoot: string; readonly filterBootRoot: string } | {}> => {
    if (core.o.workspaceRoot === undefined) return {};
    const filter = await driverSessionListFilter(core.workspaceContextRoot);
    return filter !== undefined ? { filterWorkspaceRoot: filter, filterBootRoot: core.o.workspaceRoot } : {};
  };

  const sessions = async (opts?: { readonly scope?: "workspace" | "all" }): Promise<readonly SessionRow[]> => {
    if (core.o.workspaceRoot === undefined) return [];
    // P0-3 追加裁定 12-18：缺省=全量（列表恒全量）；scope:"workspace" 显式
    // 启用过滤能力（过滤根=上下文根——机器同 P0-3 首裁，供未来按空间收窄
    // 的调用面；--all(argv) 提升语义不变）。
    return collectSessionRows(
      join(core.o.workspaceRoot, ".wudao", "sessions"),
      opts?.scope === "workspace" ? await sessionListFilterOpts() : {},
    );
  };

  const searchSessions = async (q: string): Promise<readonly SessionSearchHit[]> => {
    if (core.o.workspaceRoot === undefined) return [];
    // P0-3 追加裁定：搜索与列表同可见面（「列表不显示的会话搜索也不翻出」
    // 这条 12-17 相干律随之升级为「同全量」）。
    return searchSessionFiles(
      join(core.o.workspaceRoot, ".wudao", "sessions"),
      q.trim(),
      {},
    );
  };

  const schedulesList = async (): Promise<readonly ScheduleListRow[]> => {
    if (core.o.workspaceRoot === undefined) return [];
    try {
      const store = await loadSchedulesStore({ workspaceRoot: core.o.workspaceRoot });
      const rows = scheduleRowsOf(store.tasks);
      let runs = new Map<string, ScheduleLastRun>();
      try {
        const entries = await createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions")).loadSessionEntries(SCHEDULES_SESSION_ID);
        runs = lastRunsOf(entries);
      } catch {
        // no log yet (nothing ever ran) — every row's lastRun stays null
      }
      return rows.map((r) => ({ ...r, lastRun: runs.get(r.id) ?? null }));
    } catch {
      return [];
    }
  };

  const schedulesSetEnabled = async (id: string, enabled: boolean): Promise<ScheduleActionResult> => {
    const daemon = core.o.schedule;
    if (daemon === undefined) return { ok: false, message: "⚠️ 本进程没有调度守护——请在 wudao ui 宿主里管理定时任务" };
    const message = enabled ? await daemon.unpause(id) : await daemon.pause(id);
    return { ok: !message.startsWith("⚠️"), message };
  };

  const schedulesRemove = async (id: string): Promise<ScheduleActionResult> => {
    const daemon = core.o.schedule;
    if (daemon === undefined) return { ok: false, message: "⚠️ 本进程没有调度守护——请在 wudao ui 宿主里管理定时任务" };
    const message = await daemon.rm(id);
    return { ok: !message.startsWith("⚠️"), message };
  };

  const schedulesRunNow = async (id: string, opts?: { readonly resetBreaker?: boolean }): Promise<ScheduleActionResult> => {
    const daemon = core.o.schedule;
    if (daemon === undefined) return { ok: false, message: "⚠️ 本进程没有调度守护——请在 wudao ui 宿主里管理定时任务" };
    const message = await daemon.runNow(id, opts);
    return { ok: !message.startsWith("⚠️"), message };
  };

  const deleteSessionFn = async (id: string): Promise<SessionDeleteResult> => {
    if (core.o.workspaceRoot === undefined) return { deleted: false, reason: "not-found" };
    const sessionsRoot = join(core.o.workspaceRoot, ".wudao", "sessions");
    const guardIds = [core.sessionId];
    // "pet" 是 ui.ts PET_SESSION_ID / server PET_LANE_SESSION_ID 的本文件
    // 字面孪生（server :322 先例——跨层不 import，注释互指）。
    if (await sessionLeaseAlive(sessionsRoot, "pet")) guardIds.push("pet"); // 精灵会话正在写（本进程或他进程）
    if (await sessionLeaseAlive(sessionsRoot, id)) guardIds.push(id); // 他进程 resume 持有 → 不可删
    return deleteSessionFile(sessionsRoot, id, { guardIds });
  };

  const trashSessions = async (): Promise<readonly SessionRow[]> => {
    if (core.o.workspaceRoot === undefined) return [];
    // P0-3 追加裁定 12-18：回收站与列表同全量可见面（过滤能力只留在
    // sessions 的 scope:"workspace"）。
    return listTrashedSessions(join(core.o.workspaceRoot, ".wudao", "sessions"));
  };

  const restoreSession = async (id: string): Promise<SessionRestoreResult> => {
    if (core.o.workspaceRoot === undefined) return { restored: false, reason: "not-found" };
    return restoreSessionFile(join(core.o.workspaceRoot, ".wudao", "sessions"), id);
  };

  const resumeFn = async (id: string): Promise<ResumeOutcome> => {
    if (core.o.workspaceRoot === undefined) return { ok: false, reason: "not_found" };
    try {
      const sessionsDir = join(core.o.workspaceRoot, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      // 三文件存储 §3.2（review 修 3）：对账写回的 by-construction 纪律——
      // fullLogBytes 必须取**内容读取之前**的 stat。落在 stat 之后、读取之
      // 前的 append 会进 entries 却不进 bytes（recorded < actual = 安全向，
      // 下次 resume 尾部对账补齐）；取**晚于读取**的 fresh stat 则可能记
      // 入 ctx 体内没有的消息（recorded > covered = 下次 resume 判 ok 静默
      // 丢消息）。大小相等判死循环不存在：observed 永远 ≤ actual。
      const logSizeAtRead = await stat(join(sessionsDir, `${id}.jsonl`)).then((s) => s.size).catch(() => undefined);
      const entries = await store.loadSessionEntries(id);
      // An id with no recorded entries is not a session the store knows —
      // report not-found instead of adopting an empty conversation.
      if (entries.length === 0) return { ok: false, reason: "not_found" };
      // #48: adoption must OWN the lease before the swap — fail fast with
      // the holder named instead of adopting a session another process is
      // actively writing (the in-memory swap below would otherwise fork a
      // second writer against the same JSONL).
      if (core.sessionLeases !== undefined) {
        const r = await core.sessionLeases.acquire(id);
        if (!r.ok) {
          core.appendHistory({ kind: "notice", text: `⚠️ 会话 ${id} 正被进程 ${r.holder.pid} 占用 — 无法接管(该会话已在另一进程运行)` });
          // ω99-225: the refusal now carries its reason AND the holder's
          // pid — the caller can tell a core.busy session from a missing one
          // instead of guessing off a bare boolean.
          return { ok: false, reason: "occupied", holderPid: r.holder.pid };
        }
      }
      // M53 review fix: branch-aware — walk the chain the recorded
      // active_branch entry names (linear-last fallback when absent or
      // corrupt), exactly like the CLI's resolveSession.
      // 三文件 spec §4.1（2026-12-11，取代 M52 §1 的 chain:true resume 语义）:
      // 最新窗口投影 — keep from the LAST summary marker (最后一条摘要 + 其后
      // 消息 = 当前窗口)；更早摘要折掉的原文不再复活（resume 回撑 2.14M 的
      // 根因，见 docs/research/35）。chain:true 仍归上下文报告等分析面。
      //
      // 三文件存储 §2.3/§3.2（spec 2026-12-11）：resume 先读 ctx 视图——这条
      // 路径上不再有任何投影函数；ctx 不可信（缺失/损坏/定位失败/新边界已
      // 落）才走全量日志兜底（Step 1 的 applyLatestSummaryWindow，语义与
      // ctx 内容形状 latestSummaryWindow 逐字对齐）。
      const chainMessages = resumeChain(entries.filter((e): e is AgentMessage => "role" in e), activeBranchLeafKey(entries));
      const chainWindow = latestSummaryWindow(chainMessages);
      // 收据窗口锚点换算（压缩会话重开收据堆尾修复）：下方 loadHistoryFn 喂
      // 的 messages 是最新摘要窗口（链尾切片），而 receiptAnchorsFromEntries 按
      // 全文件消息序计数——两套位号在压缩会话上错位，交错 walk 会把收据滑进
      // 末条目的 +∞ 槽（全部堆在会话尾部；pet.json 极端形 1582 枚全挤）。先经
      // rebaseAnchorsToWindow 换算到窗口坐标系：窗口内回合的收据归位到各自
      // 回合下方、窗口前回合的收据丢弃（其视图已折进摘要）。ctx 快路径（deep
      // -equal chainWindow）与全量兜底（applyLatestSummaryWindow 同形）共用——
      // 两窗口的差别只在 marker 行的 role 判定（真实 marker 恒为 user 行），
      // 长度一致，windowStart 同值。
      const windowStart = chainMessages.length - chainWindow.length + 1;
      const windowedAnchors = rebaseAnchorsToWindow(
        receiptAnchorsFromEntries(entries),
        chainFileIndexesFromEntries(entries, chainMessages),
        windowStart,
      );
      let messages: AgentMessage[];
      const reconciled = await reconcileCtx(sessionsDir, id);
      // review 修 2（分支锚校验）：ctx 快路径必须与**分支选择后的**活跃链
      // 逐字一致才可信。仅比链尾 entry id 不够——/rewind turn 后链尾与 ctx
      // 尾可以重新会合（ctx 继续追加 post-rewind 消息），而被回退掉的轮
      // 次仍留在文件里：尾部对账从锚点往后取**一切**消息（分支盲），会把
      // 废弃分支的内容并回 live 上下文。全窗口 deep-equal（双方都是 JSON
      // round-trip 形，键序稳定）一并关死 rewind / /switch / 文件内 fork 的
      // 分叉；不一致 → 全量兜底 + 按**当前活跃链**重建 ctx（自愈回快路径）。
      const chainWindowJson = JSON.stringify(chainWindow);
      if (reconciled.kind === "ok" && JSON.stringify(reconciled.messages) === chainWindowJson) {
        messages = repairOrphanedToolCalls(reconciled.messages);
        // §2.1 系统提示字节快照：header 的字节是权威事实——resume 逐字节复
        // 现（重建会让前缀在第 0 字节分叉，M24）。走 replaceSystemPrompt
        // （idle 边界的唯一受戒改写缝——本会话还没有任何模型调用）。空串
        // 是合法快照（isCtxHeaderLine 已做形状门），不做 !=="" 的误杀。
        replaceSystemPrompt(core.state, reconciled.header.systemPrompt);
        // 前缀账本声明戳：resume 的逐字节复现走受戒改写缝——已声明。
        core.o.prefixLedger?.declare("prompt_tail_append");
        // 崩溃 A 修复：把对账补齐的尾部物化回 ctx。fullLogBytes 记**对账
        // 观测值**（reconcileCtx 的 stat 在读日志之前——recorded ≤ covered
        // 恒成立，见函数头纪律），不是 fresh stat（见 review 修 3 的竞态）。
        // 失败静默——ctx 是可重建视图。
        if (reconciled.healedTail.length > 0) {
          void (async () => {
            const last = reconciled.messages[reconciled.messages.length - 1];
            if (last === undefined) return;
            await writeCtxFile(sessionsDir, id, { ...reconciled.header, fullLogBytes: reconciled.observedFullLogBytes, ctxLastEntryId: messageEntryId(last) }, reconciled.messages);
          })().catch(() => {});
        }
      } else {
        messages = repairOrphanedToolCalls(applyLatestSummaryWindow(chainMessages));
        // §3.3 ctx 重建（修复路径 + 懒重建）：对账失败（ctx 损坏/定位失败/
        // 分支分叉）或新边界已落（崩溃 C）→ 用**活跃链**的窗口重建 ctx。
        // 内容 = latestSummaryWindow 形状（Step 1 的 applyLatestSummaryWindow
        // 语义，逐字对齐）；系统提示取本会话当前字节（压缩时刻的快照已不
        // 可得，诚实记录本会话将用的字节）；fullLogBytes 记 entries 读取前
        // 的 stat（同一 by-construction 纪律）。未压缩过的会话没有窗口 → 不建。
        const window = chainWindow;
        const hasMarker = window[0] !== undefined && window[0].role === "user" && window[0].content.startsWith(SUMMARY_MARKER);
        if (hasMarker && logSizeAtRead !== undefined) {
          void (async () => {
            const last = window[window.length - 1];
            if (last === undefined) return;
            await writeCtxFile(sessionsDir, id, {
              v: 1,
              systemPrompt: core.state.systemPrompt,
              createdAt: new Date().toISOString(),
              fullLogBytes: logSizeAtRead,
              ctxLastEntryId: messageEntryId(last),
            }, window);
          })().catch(() => {});
        }
      }
      // (ω99-217 #1 续 → 118 续修 09-27 → 收据窗口换算)：resume 路径的锚定
      // 交错（此前尾端并入是收据堆底部的残余路径）。锚点从同批已载条目计算，
      // 经窗口坐标系换算后由 loadHistoryFn 的第五参（anchors）传入交错重建。
      //
      // 用户裁定 12-19（会话级状态架构收敛）——resume 的会话级重放不再各自
      // 内联：第五参传已载 entries，loadHistoryFn 的 setSessionId(runtime) 同
      // 步换入重放后的运行时（模型/强度/护盾/活根——session-runtime.ts 的纯
      // 重放函数，语义与原内联块逐字对齐）。
      loadHistoryFn(messages, id, [], windowedAnchors, entries);
      // P0-5 用户裁定 12-19（resume 污染止血）：resumedRoot 是否来自**会话自身
      // 条目**（agent_root/MetaNote/workspace_root 真命中）——下方补记账的加门
      // 位（纯兜底采纳只动内存活根，不落盘）。与 loadHistoryFn 内的重放读同一
      // 纯函数（sessionRootFromEntries），同输入同结论——这里只要布尔位。
      // P0-3 用户裁定 12-18（工作区=会话配置）：会话的**归属根**链（agent_root
      // → MetaNote 残迹 → workspace_root → 兜底 bootRoot——P0-5：无记录回
      // bootRoot 不回 contextRoot，「B 上下文点开无记录老会话把活根拉到 B」
      // 的事故形就此关死）。contextRoot 本身不动（列表留在用户上下文——乙）。
      const resumedRootFromRecord = sessionRootFromEntries(
        entries,
        messages,
        { scanMessageNotes: core.agentRootBox !== undefined },
      ).fromRecord;
      // M61 §3: a still-active goal restores on resume (counters reset).
      if (core.goalController !== undefined) core.goalController.restoreFromEntries(entries);
      // ω99-249: the core.live GoalState restores too (counters kept as
      // persisted; the mission ledger reconciles the status at the next
      // run boundary — honest resume, no counter fiction).
      core.goalRuntime?.restoreFromEntries(entries);
      // ω99-314: the snapshot catalog restores from the same read (the
      // adopt-then-revert flow keeps its guard-3 baseline).
      core.rebuildSnapshotCatalog(entries);
      // 113-B3: the adopted session's park counter restores from the same
      // read (loadHistoryFn's swap reset it; the file rows are the truth).
      core.quotaParks = countQuotaParkEntries(entries);
      // 125 项 1/项 2: the adopted session's window chain restores from the
      // same read — the resumed conversation continues the chain from the
      // entries (core.setSessionId's reset above cleared the old session's;
      // pre-125 boundary rows count, windowIndex or not).
      {
        const chain = windowChainFromEntries(entries);
        core.windowBoundaryCount = chain.boundaryCount;
        core.lastWorldSnapshot = chain.lastWorldState;
      }
      core.appendHistory({ kind: "notice", text: `↪ 已恢复 ${id.slice(0, 8)} · ${messages.length} 条消息` }); // ω99-166f-iii: #20
      // 133 top1（deepagents 64dccb060 形）— 缓存时钟决策点：会话文件的
      // mtime 即"上次缓存承载请求"的时刻；台账里最后一条 model_change/
      // thinking_level_change 是被缓存的身份；本进程接下来要用的身份是
      // core.modelLive。冷 + 前缀够大 + 估价过阈 → 一条信息性通知（轮转
      // offer）；身份变化 → 独立通知；暖/无记录 → 沉默。纯决策层，零
      // 请求字节改动（M24）。注册表/估算失败静默——时钟永不破坏 resume。
      // 与 128-2 预热的协同：offer 成立时用户可能轮转开窗，跳过自动预热
      // （预热的冷读会白烧）；不成立时照常预热。严格不劣于现状。
      let skipPrewarm = false;
      try {
        const lastActivityMs = await stat(join(core.o.workspaceRoot, ".wudao", "sessions", `${id}.jsonl`))
          .then((s) => s.mtimeMs)
          .catch(() => undefined);
        const catalogModels =
          core.modelLive.provider !== undefined ? loadEffectiveProfiles().get(core.modelLive.provider)?.models : undefined;
        const pinned = core.modelLive.model !== undefined ? providerPort().catalogPricesFor(catalogModels, core.modelLive.model) : undefined;
        const decision = coldCacheResumeDecision({
          entries,
          lastActivityMs,
          nowMs: Date.now(),
          currentIdentity:
            core.modelLive.model !== undefined
              ? {
                  model: core.modelLive.model,
                  ...(core.modelLive.provider !== undefined ? { provider: core.modelLive.provider } : {}),
                  ...(core.modelLive.effort !== undefined ? { reasoningEffort: core.modelLive.effort } : {}),
                }
              : undefined,
          prefixTokens: estimateTokens(core.state.systemPrompt, core.state.tools.map(toModelToolDefinition), core.state.messages),
          price:
            pinned !== undefined && pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0
              ? { inputPerM: pinned.inputPerM, cacheReadPerM: pinned.cacheReadPerM }
              : undefined,
        });
        if (decision.notice !== undefined) core.appendHistory({ kind: "notice", text: decision.notice });
        skipPrewarm = decision.offer.offer;
      } catch {
        // The clock is advisory — any failure here leaves resume exactly as
        // it was (prewarm below still runs).
      }
      // 128-2（codex 形，变体）— the resume prewarm: the user is about to
      // READ the core.history (the idle window); one background max_tokens:1
      // same-prefix request re-warms the provider's prefix cache so their
      // next message rides warm bytes. Fire-and-forget, silent failure,
      // WUDAO_DISABLE_RESUME_PREWARM=1 family kill switch. 133 top1: skipped
      // when the cold-cache offer fired (pending rotation decision).
      if (!skipPrewarm) fireResumePrewarm(core.o.model, {
        systemPrompt: core.state.systemPrompt,
        tools: core.state.tools,
        messages: core.state.messages,
      });
      // M63-A: a runtime /resume adoption is a session boundary.
      core.sessionStartHook("resume");
      // M63-B: the adoption ENDED the previous session.
      core.sessionEndHook("resume");
      // P0 二修 12-18 → P0-5 用户裁定 12-19（补记账加门）—— resume 的归属
      // re-point 只对**有真相源的会话**落：resumedRoot 来自会话自身条目
      // （agent_root/workspace_root/MetaNote 命中）时 ensure 补写对齐（re-point
      // 冗余但无害——归属仍以 agent_root 为准）；纯兜底采纳（bootRoot 推定）
      // **只动内存活根，不落盘**——P0-2 引入此写的动机（无记录 owner=
      // undefined → 归启动根 → 在真实工作区列表被藏）已随 P0-3「列表恒全
      // 量」消失，对无记录会话只剩污染作用（12-19 事故的永久写点）。best-
      // effort：失败不挡 resume。
      // **位置纪律（钉随迁弧修实踩）**：必须落在缓存时钟决策点**之后**——
      // 133 时钟把 mtime 读作「上次缓存承载请求」，这次 append 会刷新它；
      // 先写后判把冷窗误读成刚用过（arc133-cache-clock-resume 两红实踩）。
      // 同根复跑 no-op（ensureWorkspaceRootEntry），不二次刷新。
      try {
        if (resumedRootFromRecord) await ensureWorkspaceRootEntry(store, id, core.agentWorkspaceRoot);
      } catch { /* 归属记账失败静默——会话自身的记录仍是真相源 */ }
      return { ok: true };
    } catch {
      // An unreadable/corrupt session file degrades to not-found for the
      // caller (same honest ceiling as the empty-entries arm above).
      return { ok: false, reason: "not_found" };
    }
  };

  // ω99-286（续，标记见上）— 断口续跑的实现（接口注释是语义契约）。存在
  // 性 → 采纳（复用 resume 载入链；本进程已持有该 id 则免重载——装载即
  // 事实源）→ isUnfinishedTail 判据（settled 尾不空转，零模型调用）→
  // core.startRun 的 continueRun 形（同包装 minus 用户回合）。
  const continueSessionFn = async (id: string): Promise<{ readonly started: boolean; readonly refused?: "busy" | "not_found" | "settled" | "shape" }> => {
    if (core.o.workspaceRoot === undefined) return { started: false, refused: "shape" };
    // 形状门（fail-closed，路径拼接前；279 deleteSession 同款）：side- 前缀
    // 是副链文件，绝不当作主会话采纳。
    if (!SESSION_ID_RE.test(id) || id.startsWith("side-")) return { started: false, refused: "shape" };
    // 并发门：run / 手动 compact 进行中不双跑（续跑无停泊车道，诚实拒答）。
    if (core.busy || core.compactionAbort !== null) return { started: false, refused: "busy" };
    try {
      const store = core.sessionStore ?? createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions"));
      const entries = await store.loadSessionEntries(id);
      // 无条目 = store 不认识的 id（225 resume 同款诚实上限）。
      if (entries.length === 0) return { started: false, refused: "not_found" };
      // 采纳：非当前会话 → resume 载入链一字不差（租约 + 链投影 + 孤儿修补
      // + 收据回放 + hooks）；当前会话（web 流程先 resume 后点继续）已载，
      // 免重载——重载会重复 ↪ 通知并重置水印。
      if (id !== core.sessionId) {
        const outcome = await core.driverObj.resume(id);
        if (!outcome.ok) return { started: false, refused: "not_found" };
      }
      // 尾形判据：装载（修补）后的 core.state.messages 尾——settled 尾在此拒，
      // 一发模型调用都不花。ω99-289（续，标记见上）— 错误尾（合成
      // "(error: …)" assistant）接进同一道门：中断形或失败形，其一过关。
      const tailUnfinished = isUnfinishedTail(core.state.messages);
      if (!tailUnfinished && !isErrorTail(core.state.messages)) return { started: false, refused: "settled" };
      if (!tailUnfinished) {
        // ω99-289（续，标记见上）错误臂——先全门后变异：合成错误的前驱必须是中断形
        // （首腿败→user 尾；工具轮后败→tool_result 尾）。settled 前驱
        // （构造上不可达的防御形状）在此拒：core.state 一字未动，fail-closed。
        if (!isUnfinishedTail(core.state.messages.slice(0, -1))) return { started: false, refused: "settled" };
        // 过门后变异（全部在内存——append-only 日志一字不动，:3745 的
        // 合成错误条目留在盘上原支）。① pop：core.state 尾回到失败点前驱，
        // 模型输入尾即前驱（字节原样，不注引导语）。
        core.state.messages = core.state.messages.slice(0, -1);
        // ② /edit 分支臂同款重建块：core.history 全量重建（折叠工具轮——
        // 已接受行为）、board/plan 视图复位。
        core.history = resumeEntries(core.state.messages, core.sessionId);
        core.historyOut = core.history;
        core.resetHistory();
        core.boardProgress = null;
        core.planBoard = null;
        // ③ 分支重链：重试轮首条新消息 parentUuid 链失败点前驱（见
        // core.armRetryLink——旧错误支孤儿在树，重试不是删除）。
        core.armRetryLink();
      }
      core.startRun("", false, undefined, undefined, { continueRun: true });
      return { started: true };
    } catch {
      // 不可读/损坏的会话文件 → 诚实拒（225 resume 同款收敛）。
      return { started: false, refused: "not_found" };
    }
  };

  return {
    recordActiveBranch, loadHistoryFn, rewindTo, rewindTurn, editTargets,
    formatEditList, beginEditFn, allMessagesForTree, currentLeafKey, treeText,
    switchBranchFn, branchLeavesFn, disarmEditFn,
    rewindCommand, compactCommand, editCommand, treeCommand, switchCommand,
    onOutputLimitRecovery, onEmptyFinalRecovery,
    sessions, searchSessions, schedulesList, schedulesSetEnabled, schedulesRemove,
    schedulesRunNow, deleteSessionFn, trashSessions, restoreSession, resumeFn, continueSessionFn,
  };
}
