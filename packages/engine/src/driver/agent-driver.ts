// M43-A §1 — AgentDriver: the framework-agnostic frontend logic, extracted
// verbatim from tui/use-agent.ts. One driver owns one conversation: it drives
// the loop, maps events to HistoryEntry[] (the append-only channel), keeps a
// small full-snapshot status (the state channel — NEVER containing history,
// so a streaming delta cannot fan out O(history) payloads), parks permission
// asks, owns the runtime mode, and exposes the ops every frontend submits
// through. React (the TUI) is a useSyncExternalStore adapter over this class;
// the WS server (wudao ui) is another consumer.
import { providerPort } from "../ports/provider-port.js";
import type { BuiltinProviderName, PersonaRegistry, PersonaRuntime, ProtocolId, ProviderConfig, ProviderName, ReasoningEffort, ResolvedPersona } from "../ports/provider-port.js";
import { companionPort } from "../ports/companion-port.js";
import { truncateSafe, truncateTailSafe, formatCtxDiffReport } from "@wudao-org/core"; // 113-A4
import { open, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { runAgentLoop, observeRun, createOtlpExporterFromEnv, resolveWorkspacePath, repairOrphanedToolCalls, parseTodoBoard, estimateTokens, estimateTokensBreakdown, toModelToolDefinition, createJsonlSessionStore, applySummaryMarkers, applyLatestSummaryWindow, manualCompact, compactionRetentionFor, compactionOpportunity, resolveCompactionThresholdTokens, planCompaction, classifyCacheClock, usagePrefixFingerprint, shouldTrustUsage, chainForTurn, commonPrefixLength, listBranchLeaves, nodeKey, renderBranchTree, activeBranchLeafKey, resumeChain, shouldTaskContinue, taskContinueMessage, TASK_CONTINUE_CAP, SUMMARY_MARKER, replaceSystemPrompt, sessionLeaseBoxFor, SESSION_ID_RE, readStateEntry, isValidImageBlock, isValidFileBlock, clearTier, isQuotaParkError, createStreamPreemptChannel, microcompact, cumulativeModifiedFiles, activeToolsOf, goalTokensTotal, StopCoordinator, persistentShellRuntime, DEFAULT_TODO_STALE_INTERVAL_TURNS, DEFAULT_TODO_STALE_COOLDOWN_TURNS } from "@wudao-org/core"
import type { AgentHooks, AgentMessage, AgentState, FileHistory, IdentifiedOutputDelta, LoopEvent, LoopOptions, ModelClient, NotificationKind, PermissionDecision, ReadStateTable, SessionEntry, SessionLeaseBox, SessionStartSource, Terminal, Tool, ImageBlock, FileBlock, SpoofInspection, RosterPluginAgent, StreamPreemptChannel, WorldState } from "@wudao-org/core";
import { renderTurnDiff } from "../services/turn-diff-render.js";
import { truncate, formatCompactedLine, modelLabel, RESULT_PREVIEW_CHARS } from "../services/log.js";
// ω99-41: streaming deltas accumulate in chunk buffers (linear) and fold into
// `live` only at the observation seams — see the block beside the `live` decl.
import { createTextBuffer } from "../services/stream-text.js";
import { createFileChangeWatcher } from "../services/file-change.js";
import { resolveGenericShapingRuntime } from "../services/output-config.js";
// 夜移 028: the refCounted caffeinate holder's driver-side guard — one sync
// line at every busy/pendingPermission transition below.
import { createSleepGuard } from "../services/prevent-sleep.js";
import { SESSION_END_BUDGET_MS, buildConfiguredHooks, composeAgentHooks } from "../services/hooks-config.js";
import { composeReflectHooks, reflectRuntimeFor } from "../services/reflect-config.js";
import { languageBlockFor, resolveLanguageBlockMode, reasoningBlockFor, resolveReasoningLanguageMode, resolveLanguagePreference, type LanguageBlockMode, type ReasoningLanguageMode, type LanguagePreference } from "../services/language.js";
import { createExternalChangeProber, type ExternalChangeProber } from "../services/file-changes.js";
// ω99-314: 文件级时光机——content-addressed 快照仓纯层（写前捕获 observer +
// settle 索引 + fileRevert 的数据面）。
import { withSnapshotCapture, snapshotIndexFromEntries, latestAfterShaByPath, sha256Hex, type SnapshotStore, type FileSnapshotRow } from "../services/snapshots.js";
// ω99-319（Bash/命令级改动归因）: shell 前后指纹扫描的 observer + 足迹形状
// ——settle 缝把足迹 merge 进 changes（cmd 归因标记）+ command_footprint 泛型
// 条目；读侧回放（changes[].cmd 的 resume 重建）在 resume.ts 的白名单。
import { withCommandFootprint, type CommandFootprint } from "../services/cmd-footprint.js";
// 用户报障 12-18（方案C）: shell-only 轮收据文本收敛——目录分布摘要纯函数
// （changes 载荷零改动，文本只是展示摘要）。
import { cmdChangeSummaryText } from "../services/cmd-receipt.js";
import { buildPlanPrompt, buildPlanRevisionPrompt, buildPlanExecutionPrompt, parsePlanReviewInput, createTodoBoardSource, PLAN_REVIEW_HINT, appendPlanApprovalTrace } from "../services/plan.js";
import { modeLabel, type Mode } from "../services/permission.js";
// ω99-56 — the file-edits approval gate (deslop): a pure helper module over
// the permission pipeline's own receipt machinery (see approval-gate.ts).
import { createApprovalGateState } from "../services/approval-gate.js";
import type { Sidecar } from "../services/sidecar.js";
import { resumeEntries, resumeEntriesAnchored, receiptAnchorsFromEntries, receiptNoticesFromEntries, rebaseAnchorsToWindow, chainFileIndexesFromEntries } from "./resume.js";
import type { ReceiptAnchor } from "./resume.js";
import { parseReplCommand, FIND_TUI_ONLY_NOTICE } from "../services/repl-commands.js";
import { listSlashCommands } from "../services/slash-commands.js";
import type { SlashCommandInfo } from "../services/slash-commands.js";
import { expandMentions } from "../services/mentions.js";
import { applyRewind } from "../services/rewind.js";
// Plan6 T4 — 回退生产者（driver 形态共享面）：off 门读 settings.json（缺档/坏档
// fail-safe off）；方法内部全吞——记账绝不弄断回退回执。

// Plan8 T3 — companion turn 认定门（park/claim/收口位）+ 只读白名单过滤：与
// repl 路径同一实现（tools.ts 的 gate 是两入口共享的 claim 汇，非各自为政）。
import { createCompanionTurnGate, filterCompanionTurnTools, isCompanionDirectiveText } from "../services/tools.js";
// Plan8.6 —— 伴侣轮「说出」档识别（与 repl 收口同一纯函数，fail-closed 不误报）。

// Plan8 T3 — 让位决策（一次闩）：repl-commands 的共享范式，判定面全注入。
import { createCompanionYieldDecision } from "../services/repl-commands.js";
import { buildExpandedSkillMessage, buildSubstitutedSkillMessage, createSkillReadClassifier, findSkill, formatSkillError, isSkillPruned, skillBodyNeedsInjection } from "../services/skills.js";
import { reconcileSkillCatalog } from "../services/skill-catalog.js";
import type { LoadedSkill } from "../services/skills.js";
import type { PluginCommand } from "../services/plugins.js";
import { collectSessionRows, driverSessionListFilter, isErrorTail, isUnfinishedTail, sessionNameSource } from "../services/session-list.js";
// ω99-277: #2 — 会话全文搜索纯层（切换会话弹框的搜索车道；searchSessions 的引擎）。
// 调研 137 A1：驱动装配换投影优先路径（raw-scan 保留为 fail-open 回落腿，
// 语义/编排同源；SessionSearchHit 形状不变，server/web 零改动）。
import type { SessionSearchHit } from "./session-search.js";
import { searchSessionFilesWithProjection } from "./session-search-cache.js";
// ω99-279: #4 — 回收站式删除纯层（切换会话弹框的清理车道；deleteSession 的引擎）。
import { deleteSessionFile, sessionLeaseAlive, restoreSessionFile, listTrashedSessions, type SessionDeleteResult, type SessionRestoreResult } from "./session-delete.js";
// 夜移 005: the background title call's pure helpers.
import { buildTitleRequest, sanitizeTitle, TITLE_QUERY_SOURCE } from "../services/session-title.js";
import { fireResumePrewarm } from "../services/resume-prewarm.js";
// round5 采纳（helixharness 变更清单封存）：run 收束缝的封存器。
import { sealWorkspaceChanges, CHANGE_MANIFEST_ENTRY_TYPE } from "../services/change-manifest.js";
import { runRestack } from "../services/restack.js";
// The away-recap pure layer (the title lane's read-only cousin).
import type { RecapPayload } from "../services/session-recap.js";
import {
  RECAP_MIN_NEW_MESSAGES,
  RECAP_QUERY_SOURCE,
  buildRecapRequest,
  composeRecapStats,
  countNewMessages,
  sanitizeRecap,
} from "../services/session-recap.js";
// 夜移 014: the /btw side-question lane's shared envelope/marker (the REPL
// lane imports the same module — both frontends fork with identical bytes).
// ω99-316 (/btw 侧问): the detached side-question engine — clone, freeze,
// stamp, run (maxTurns=3), never touching this session's state/JSONL/store.
// (The envelope/querySource/maxTokens constants moved into the engine —
// ../btw.js stays the single source both lanes share.)
import { runSideQuestion, type SideQuestionRunResult, type SideQuestionResult } from "../services/side-question.js";
import type { SessionRow } from "../services/session-list.js";
import type { AgentRegistry } from "../agents/index.js";
import { runMemoryCommand } from "../memory/commands.js";
// M-Memory 弧第二半 — /memory 新动词面（长期记忆；旧动词回落上方 M49 面）。
// 记忆两库收敛：memoryList/Decide/Edit 三 op retarget 到新库——audit 行构造
// 器、surfaced 簿记与新库句柄都从本模块取。
import {
  longtermMemoryRuntimeFor,
  runLongtermMemoryVerb,
  openLongtermMemoryStore,
  longtermMemoryAuditRow,
  readLongtermMemorySurfaced,
  markLongtermMemorySurfaced,
} from "../services/longterm-memory.js";
// ω99-260: 面一 — the memory faces' data seam（记忆两库收敛：retarget 到新
// 库后，M49 的 openMemoryStore 句柄只余拦截台账的路径锚 memoryStorePath）。
import { memoryStorePath } from "../memory/store.js";
import { createMemorySignatureTracker } from "./memory-signature.js";
import { blockedLearningCountAt } from "../memory/guard.js"; // 永续 v6 弧 A：被拦学习输入计数（memoryList.blocked）
// 永续 v6 弧 A（记忆两库收敛续）：改写缝的块档门与拦截台账（与新库 save 路径同一道门）。
import { buildBlockedRecord } from "../memory/guard.js";
import { runRefineCommand } from "../memory/refine.js";
import { refineAutoRuntimeFor, observeAutoRefineOnHooks } from "../memory/auto-refine.js";
import { spawnBackgroundReview, REVIEW_MIN_TOOL_CALLS } from "../memory/review.js";
// ω-4f (design 84): Dream consolidation — stage 2 (ledger→curated ledger).
import { spawnDreamRun } from "../memory/dream.js";
// 永续 v6 wave2（reef C1）：门控自改进——触发器（收束缝）+ 提案/决策面。
import { maybeOfferImprovements } from "../improve/trigger.js";
import { listImprovements, readImprovement, writeImprovement, withStatus, toImprovementWire, activateImprovement, undoImprovement, type ImprovementFaceResult } from "../improve/store.js";
import { consentToGenerate } from "../improve/propose.js";
import { runSessionSearch } from "../services/session-search.js";
import { createTaintTracker, argsCarryTaint } from "../services/taint.js";
import { buildContextReport, formatContextReport } from "../services/context-report.js";
// PB-2（探针基础设施弧）— /probe 的读面渲染（进程内 bus 单例，与 REPL 同源）。
import { formatProbeReport, parseProbeArgs, getDefaultProbeBus } from "../services/probe.js";
import { buildStatuslineSnapshot } from "../services/statusline.js";
// ω99-253 (see git-branch.ts for the cost discipline and null semantics).
import { readGitBranch } from "../services/git-branch.js";
import type { StatuslineSnapshot } from "../services/statusline.js";
import { isFeatureAblated } from "../services/args.js";
import { buildClearBoundaryEntry, windowChainFromEntries } from "../services/session-entry.js";
import type { LoopReflectionEntryInfo } from "../services/session-entry.js";
import { formatStatusReport } from "../commands/status.js";
import { formatCostReport, recordUsage, emptyUsageTotals } from "../commands/cost.js";
// P0-4 (96 队列): the cross-session wallet ledger (/cost all + sessionEnd flush).
import { aggregateCostLedger, readCostLedger, renderWalletReport, fetchWalletBalance } from "../commands/wallet.js";
import type { WalletBalanceOutcome } from "../commands/wallet.js";
import { renameSession, validateSessionName } from "../commands/rename.js";
import { runDiffCommand } from "../commands/diff.js";
import { runConfigCommand } from "../commands/config.js";
import { buildInitPrompt, extractInitDraft, formatInitPreview, applyInitDraft, hasExistingAgentsMd } from "../commands/init.js";
import { availableModels, applyModelSelection, asMutableConfig, validateEffort } from "../commands/model.js";
import type { ModelChoice, ModelSelection } from "../commands/model.js";
// M63 §A: the /provider command's shared machinery (pure halves; the client
// rebuild reaches the frontend through the onProviderSwitch seam below).

// SDD 2026-08-23 persona: the /persona command's pure layer (parse → resolve
// → apply → record) — the driver's handler is a thin shell over it, exactly
// like the REPL's (repl.ts ~1668), with appendHistory notices for output.
import {
  resolveActivePersona,
  PERSONA_SWITCH_CACHE_NOTE,
} from "../commands/persona.js";
import type { PersonaChainSources } from "../commands/persona.js";

import { loadEffectiveProfiles, resolveSessionCachePricing } from "../services/provider-registry.js";
import { coldCacheResumeDecision } from "../services/cache-clock-ledger.js";

// ω99-320: the session's soft-warn slot (run-scoped accounting + live notice).
import type { SoftWarnSlot } from "../services/soft-warn-tracker.js";
// cc-plugins B1: the /plugin command face (same engine as `wudao plugin`).
import { runPluginSlashCommand } from "../commands/plugins-command.js";
// P1-5 (96 队列): /trust — the workspace trust gate's command face.
import { runTrustCommand } from "../commands/trust.js";
import { runConstitutionCommand } from "../commands/constitution.js";
// P1-7 (96 队列): /worktree — the main session's isolated worktree (the
// pure halves: adapter over core's createChildWorktree/removeChildWorktree,
// the remove guard, the status/usage text, the generic session entries).
import {
  WORKTREE_USAGE,
  enterMainWorktree,
  formatWorktreeStatus,
  recordWorktreeEntry,
  removeMainWorktree,
  worktreeRemoveBlocked,
  type WorktreeEntryData,
} from "../commands/worktree.js";
// P1-7: the extension face's rescan at the switched operation root.
import { refreshLiveSkillsAt, rescanExtensionsAt } from "../services/extension-state.js";
import { exportEntriesFromHistory, prepareExport, writeExportFile } from "../commands/export.js";
import { collectUncommittedDiff, buildReviewPrompt, hasReviewableContent, formatNoDiffNotice, createGitFn } from "../commands/review.js";
import { runMcpStatusCommand } from "../commands/mcp-status.js";
import { runMcpAuthCommand } from "../commands/mcp-auth.js";
import { runAgentsCommand } from "../commands/agents-roster.js";
import { validateAddDirPath, buildAddedDirEntry, formatAddDirNotice, ADDED_DIR_TYPE } from "../commands/add-dir.js";
import { formatDoctorReport, type DoctorInput } from "../commands/doctor.js";
import { buildTaskRows, formatTasksReport } from "../commands/tasks.js";
import { VERSION } from "../services/version.js";
import { getCompactInstructionsRider } from "../services/project-context.js";
// workspace-ux B1: the recents write behind panelRootSet (settings-ops owns
// the store; its AgentDriver/UiDriverPort imports are type-only, so this
// runtime import cannot cycle back).
import { recordRecentWorkspace } from "./settings-ops.js";
// M61 §1: the in-session scheduler runtime (cron tools + fire-on-idle).
import type { CronRuntime } from "../services/cron.js";
// 113-B3 — the quota-park policy件 (constants, the JSONL attribution row,
// the wake-injection codec, the user-facing copy). Behavior wiring below.
import {
  QUOTA_PARK_MAX_PER_SESSION,
  QUOTA_PARK_REARM_CAP,
  QUOTA_PARK_REARM_MS,
  QUOTA_PARK_RESET_HORIZON_MS,
  QUOTA_PARK_WAKE_MARGIN_MS,
  countQuotaParkEntries,
  formatQuotaGiveUpNotice,
  formatQuotaParkNotice,
  quotaParkEntry,
  quotaWakeOf,
  quotaWakePrompt,
} from "./quota-park.js";
// ω-4a: the monitor runtime (monitor tools + steering-lane event delivery).
import type { MonitorRuntime } from "../services/monitor.js";
// M61 §2: the /loop controller (+ its schedule_wakeup tool seam).
import { createLoopController } from "../commands/loop.js";
import type { LoopController } from "../commands/loop.js";
// M61 §3: the /goal controller (the blocking prompt-based Stop hook).
import { createGoalController, buildEvaluatorModel, parseGoalCommand } from "../services/goal.js";
import type { GoalController } from "../services/goal.js";
// ω99-19: the mission campaign's shared slash parse (the driver reuses the
// REPL's exact grammar — status/clear aliases/start — zero re-parsing).
import { parseMissionCommand } from "../services/mission.js";
import type { MissionController } from "../services/mission.js";
// M-Drive Plan5 T5 — /wish 命令族（愿望卡的采纳面）：与 REPL 分支同一 runner
// （commands/wish.ts，one grammar two faces 范式），store 只读写 companion events。
import { runWishCommand } from "../commands/wish.js";
// M-Within/M-Remember P6 Plan6 T3 — /journal 日记命令（companion 安静整理产物
// 的读面）：store-only 无 runtime 依赖——driver 有 workspaceRoot 即可跑真 runner。
import { runJournalCommand } from "../commands/journal.js";

// ω99-249: #6 — the model-side GoalState runtime — the budgeted goal derived from
// the mission ledger (injection/settlement/查询 all live in goal-runtime.ts).
import { createGoalRuntime, GOAL_BUDGET_SALVAGE_PROMPT } from "../services/goal-runtime.js";
import type { GoalRuntime, GoalWebSnapshot } from "../services/goal-runtime.js";
// M61 §4: the durable scheduling daemon (hosted by `wudao ui`).
import {
  parseScheduleCommand,
  loadSchedulesStore,
  scheduleRowsOf,
  lastRunsOf,
  SCHEDULES_SESSION_ID,
  type ScheduleLastRun,
  type ScheduleActionResult,
} from "../services/schedules.js";
import type { ScheduleDaemon, ScheduleListRow } from "../services/schedules.js";
import { extractFileReceipt } from "./file-receipt.js";
// v7 γ2——运行终态留名：成因词表（回执行 + 指纹账）。
import { interruptedNotice, describeRunEndCause, type RunEndCause } from "../services/run-end-cause.js";
import { appendFailureEvent, buildObservedEvent, failureFingerprintPath } from "../services/failure-fingerprints.js";

// —— ω99-326a 模块拆分桥（re-export 门面：importer 与测试的既有路径零演进）——
export type {
  HistoryEntry, LiveState, RuleGate, PendingPermission, FileTreeEntry, FileTreeResult,
  FileReadResult, FileWriteResult, FileRevertResult, BranchLeaf, MemoryEntryMirror,
  CtxInfoResult, PanelRootSetResult, AgentRootStatusResult, AgentRootSwitchResult,
  ContextRootSetResult, DriverStatus, DriverPersonaContext, AgentDriverOptions, SessionAnatomyResult,
} from "./types.js";
export type { SubmitOutcome, DriverExtensionSwap, ResumeOutcome, AgentDriver } from "./contract.js";
export { notePreview, formatMs, formatRunStats } from "./format.js";
export { modeSteeringNote } from "./mode-steering.js";
import type {
  HistoryEntry, LiveState, RuleGate, PendingPermission, FileTreeEntry, FileTreeResult, MemoryEntryMirror,
  FileReadResult, FileWriteResult, FileRevertResult, BranchLeaf, CtxInfoResult,
  PanelRootSetResult, AgentRootStatusResult, AgentRootSwitchResult, ContextRootSetResult, DriverStatus,
  DriverPersonaContext, AgentDriverOptions, SessionAnatomyResult,
} from "./types.js";
import type { SubmitOutcome, DriverExtensionSwap, ResumeOutcome, AgentDriver } from "./contract.js";
import {
  EMPTY_LIVE, BUSY_TAIL_CAP_CHARS, DIFF_CAP_CHARS, BG_STATUS_POLL_MS, CRON_POLL_MS,
  DELTA_EMIT_INTERVAL_MS, str, isAbortError, newSessionId, SOFT_IDLE_WARN_NOTICE,
  notePreview, formatMs, formatRunStats,
} from "./format.js";
import {
  readExistingForDiff, HIDDEN_ENTRY_NAMES, FILE_READ_LIMIT_BYTES, FILE_READ_PREFIX_BYTES,
  FILE_WRITE_LIMIT_BYTES, FILE_WRITE_CURRENT_PREFIX_BYTES, BINARY_EXTENSIONS, LANGUAGE_BY_EXTENSION,
  isHiddenEntryName, isSensitiveRelPath, relWithinWorkspace, fileTreeListing, fileReadContent,
  fileWriteContent, capDiff, sameAgentRoot, lastAssistantAnswer,
} from "./fs-panels.js";
import { AUTO_MODE_CONTRACT, modeSteeringNote } from "./mode-steering.js";
// 借鉴弧 δ（penguin-harness 367ab084 思想）— 运行中工具调用转后台的车道。
import { createDetachLane, describeDetachVerdict, backgroundedNotice, type DetachVerdict } from "./detach-lane.js";
// 124b 项 1：流抢占的旁路审计（不进会话 JSONL/模型所见——见该件头注）。
import { appendStreamPreemptAudit } from "./stream-preempt-audit.js";
// 拆分运动（弧 δ 顺带件）：五条同形空闲轮询缝（cron/peer/monitor/childMail/
// detach）的公共工厂。
import { createIdleSeam, createStatusPoll } from "./idle-seam.js";
// M63 §A: the /provider command's shared machinery（agent-driver 侧打包——
// 分层门：model-switch.ts 不直连本模块（铸新环），经 core.providerCmd 注入）。
import { validateProviderName, providerRows, formatProviderList, recordProviderChange, envOnlyProviderResolver, borrowedKeyPoolNote, PROVIDER_SWITCH_CACHE_NOTE } from "../commands/provider.js";
// 内核架构弧 P3 T3.1 —— 模型/供应商切换族外提件（纯搬家）。
import { buildModelSwitch, type ModelSwitchCore } from "./model-switch.js";
// 内核架构弧 P3 T3.2 —— 权限管线族外提件（纯搬家）。
import { buildPermission, type PermissionCore } from "./permission.js";
// 内核架构弧 P3 T3.3 —— 会话存取/恢复/压缩触发族外提件（纯搬家）。
import { buildPersistence, type PersistenceCore, type PersistenceSessionIo } from "./persistence.js";
// 内核架构弧 P3 T3.4 —— 车道装配与状态族外提件（纯搬家）。
import { buildLanes, type LanesCore } from "./lanes.js";
// 内核架构弧 P3 T3.5 —— 斜杠命令族外提件（纯搬家）。
import { buildCommands, type CommandsCore } from "./commands.js";
// 用户裁定 12-19（会话级状态架构收敛）—— SessionRuntime：模型/强度/护盾/
// 活根的会话级持有者 + JSONL 重放纯函数（换 sessionId 的统一换入缝消费）。
import {
  replaySessionModelLive, replaySessionMode, sessionRootFromEntries,
  type SessionRuntime, type SessionRuntimeFields,
} from "./session-runtime.js";

export function createAgentDriver(opts: AgentDriverOptions): AgentDriver {
  // Runtime-mutable truth (the hook's refs). The snapshot objects handed out
  // are rebuilt only on emit, so subscribers can use reference equality.
  let live: LiveState = EMPTY_LIVE;
  // Plan8.6 —— 本 run 是否是伴侣轮（[脉搏·显化] 注入起的工作指令轮）。由 run
  // IIFE 的 claim 置位、finally 复位；flushAssistantSegment（中途工具轮界的
  // 分段落条）读它——伴侣轮的中间推理片段同样不进对话面（用户令 09-11：只看
  // 最终形成的东西）。
  let companionTurnInFlight = false;
  // #302 (0.3.29): how far into live.reasoning has already ridden a committed
  // history entry (flushed segments carry their call-window slice; the run-end
  // reply carries the rest). Reset with `live` at each submit.
  let reasoningMark = 0;
  // ω99-41: streaming text accumulates in chunk buffers (O(1) per delta) and
  // folds into `live` only at observation seams — emit()/flushAssistantSegment()
  // materialize before any read; the epoch resets below wipe buffer+live in
  // pairs. The old per-delta full-string spread (answer/reasoning + ev.text)
  // rebuilt the whole string (and the object) on every token: quadratic churn
  // on long replies, while live's observers only ever sample it at (throttled)
  // emit time.
  const answerBuf = createTextBuffer();
  const reasoningBuf = createTextBuffer();
  let pendingThinking: boolean | undefined; // undefined = no delta since the last fold
  // materialize：把缓冲一次性 fold 进 live。所有 live 文本读点之前必须先跑。
  const materializePending = (): void => {
    const a = answerBuf.takeJoined();
    const r = reasoningBuf.takeJoined();
    if (a === "" && r === "" && pendingThinking === undefined) return;
    live = {
      ...live,
      ...(a !== "" ? { answer: live.answer + a } : {}),
      ...(r !== "" ? { reasoning: live.reasoning + r } : {}),
      ...(pendingThinking !== undefined ? { thinking: pendingThinking } : {}),
    };
    pendingThinking = undefined;
  };
  // #302: assistant messages whose prose already landed in history as an
  // interleaved segment — dedupes the multi-tool / deferred re-emit paths.
  const committedAssistantSegments = new WeakSet<AgentMessage>();
  let busy = false;
  // ω99-314: 快照目录（守卫 3 的比对基准）——每文件最新 afterSha，按文件序
  // last-wins。settle 时随索引行更新；resume/boot/loadHistory 从持久
  // file_snapshot 条目重建（snapshotIndexFromEntries → latestAfterShaByPath）。
  // key = 与收据行同形的 workspace 相对路径（posix 分隔）。
  const snapshotCatalog = new Map<string, string>();
  /** ω99-314: 目录的重建入口（三处回放缝共用）——条目读侧纯函数 + 文件序
   *  last-wins 覆盖（后到的恢复/settle 记录天然盖过旧的）。 */
  const rebuildSnapshotCatalog = (entries: readonly import("@wudao-org/core").SessionEntry[]): void => {
    const next = latestAfterShaByPath(snapshotIndexFromEntries(entries));
    if (next.size === 0 && snapshotCatalog.size === 0) return;
    for (const [k, v] of next) snapshotCatalog.set(k, v);
  };
  // ω99-249: the GoalState runtime's LATE-BOUND view — the runtime itself is
  // created near the driver tail (it needs sessionStore/sessionId seams that
  // only exist there), but buildStatus snapshots on every emit from the
  // factory prefix on, so the status reads through this ref (goalBox's
  // discipline, inverted). webSnapshot is a PURE read — no transitions.
  const goalRuntimeRef: { current?: GoalRuntime } = {};
  // 夜移 005: the auto-title attempt fires at most once per driver lifetime
  // (success OR failure — no retry loops on a background best-effort).
  let titleTried = false;
  let queued: string[] = [];
  let boardProgress: { done: number; total: number } | null = null;
  let ctxTokens: { used: number | null; window: number; nearLimit: boolean } | null = null;
  let cachePercent: number | null = null;
  let pendingPermission: PendingPermission | null = null;
  // 夜移 028 (CCB preventSleep): hold a macOS power assertion exactly while
  // the driver is ACTIVELY working — `busy && pendingPermission === null`.
  // A run parked on a human permission dialog does NOT hold it (dialogs sit
  // for hours; sleep prevention is for unattended runs). The guard composes
  // across every driver in this process via the shared refCounted
  // controller; release is debounced so the settle→queue-drain seam between
  // back-to-back runs never churns the assertion. The default singleton is
  // env-gated off for the test environment.
  const powerGuard = createSleepGuard();
  // M37 §1: the plan board awaiting review + the flag marking the run that
  // will produce it (consumed at its completion seam).
  let planBoard: string | null = null;
  let planRun = false;
  // ω99-51 (session projection seam): the todo domain's shared source — the
  // plan-review seam below reads it INSTEAD of the lastTodoBoard backscan
  // (byte-equal by construction; docs/research/106-*.md). Fed live at every
  // tool_call_finished; array-reference resync covers load/rewind/compaction
  // replacement/branch switch without further wiring.
  const todoSource = createTodoBoardSource();
  // workspace-ux B1: the file panel's VIEW root. Starts at the agent root
  // (opts.workspaceRoot, cwd when absent) and moves ONLY through panelRootSet
  // — deliberately decoupled from o.workspaceRoot so the panel can re-root
  // without disturbing the session (the agent tools, shell cwd, and the
  // session store keep reading o.workspaceRoot; the agent-root switch is B2's
  // own op). fileTree/fileRead resolve every path against this root.
  let panelRoot = opts.workspaceRoot ?? process.cwd();
  // 用户裁定 12-19（会话级状态架构收敛）—— activeSession：会话级可变状态
  // 的唯一持有者（与消息同生命周期；见 driver/session-runtime.ts 头注）。
  // 模型/强度/护盾/活根收进一个对象，换 sessionId（resume/loadHistory 采纳、
  // /clear 轮换）只经 setSessionId→swapSessionRuntime **整个换掉**——「消息
  // 每次只发当前会话，模型/工作空间一样」。boot 默认是只读基线
  // （bootModelLive/bootMode/bootRoot，构造时快照——任何切换发生前的启动
  // 默认）。字段写（/model //effort /provider /setMode /worktree 确认卡）只
  // 写当前会话的 activeSession + 落对应 JSONL 条目——绝不写回 boot 基线。
  // sessionId（id 权威，有自己的轮换漏斗）与 activeSession.id 在 swap 缝
  // 一起盖印，结构上不分离。
  let sessionId = opts.sessionId ?? newSessionId();
  let activeSession: SessionRuntime = {
    id: sessionId,
    // workspace-ux B2: the agent's SWITCHABLE workspace root — what the
    // builtin file tools resolve against, where shell runs, and what this
    // driver's file-shaped reads (diff previews, git-risk warnings, /init's
    // AGENTS.md probe) use. Starts at opts.workspaceRoot (cwd when absent)
    // and moves ONLY through agentRootSwitch / session swaps — idle
    // immediately, busy at the run's settle seam (see pendingAgentRoot).
    // o.workspaceRoot stays the SESSION anchor (the JSONL store, spill,
    // settings/memory writes) — the workspace root is not a session-store
    // concept, so the switch never touches any of those.
    agentWorkspaceRoot: opts.workspaceRoot ?? process.cwd(),
    // M55 §B7 (/model, /effort): the live model-state overlay（同 provider 的
    // /model 与 /effort 落这里；/provider 重建换整个对象）。0.3.31：必须从
    // 解析后的配置起播（sessionMeta），不能空——空 provider 位会让 /model
    // 的跨 provider 守卫敞开（kimi-400）。
    modelLive: { ...opts.sessionMeta },
    // 护盾档（P0-5 起 setMode 只写本会话；boot 链=CLI 旗标 > 持久默认档 >
    // "workspace"，session.ts 解析后传入）。
    mode: opts.mode ?? "workspace",
  };
  // 138 续：boot 根的只读镜像（会话锚；活根会随切换走，这个不跟——
  // agentRootStatus 的 bootRoot 字段读它）。
  const bootRoot = activeSession.agentWorkspaceRoot;
  // 用户裁定 12-19（护盾=会话级）——mode 的 boot 基线（构造时快照）：换
  // sessionId 无记录回落它，不是「保持上一个会话翻到的档」。
  const bootMode: Mode = activeSession.mode;
  // 用户裁定 12-19（所有输入框设置=会话级）——activeSession.modelLive 的 boot 基线：构造时
  // 快照（任何切换发生前的启动默认）。换 sessionId 按会话自身条目逐位覆盖，
  // 无记录回落它——绝不吃「上一个会话切到的值」（A 切 X → 打开 B：B 是
  // 启动默认，不是 X）。
  const bootModelLive: { readonly provider?: string; readonly model?: string; readonly effort?: string } = { ...activeSession.modelLive };
  // P0-3 用户裁定 12-18（工作区=会话配置）——工作区**上下文根**：管**新会话
  // 默认根**（新对话/clear 轮换落它：记账+活根；scope:"workspace" 过滤能力
  // 也读它——追加裁定第三条后列表缺省恒全量，过滤职责只剩能力面）。boot 时
  // =活根（既有行为等价）。P0-4 用户裁定 12-18（会话切根不牵动上下文）后，
  // 唯二合法的变更缝：contextRootSet（chip 显式切上下文）与 boot-adopt
  // （bootRootAdopt：桌面上次工作区/车道默认根）——确认卡 agentRootSwitch、
  // /worktree enter/exit、排队收束**只移本会话的根，不再牵动它**（「A 会话
  // 切换工作空间，不允许影响到其他会话」）；resume 重放也不动它（乙：打开
  // 的 A 会话在 B 上下文下不被牵动）。有会话打开（state.messages 非空）时
  // chip 切换不动活根——当前对话继续在它自己的绑定根跑工具。
  let workspaceContextRoot = activeSession.agentWorkspaceRoot;
  // ω99-253: #3 — the branch face's cached read (declared with the
  // workspace-root family it belongs to). The VALUE rides DriverStatus
  // verbatim; the read itself runs at exactly three seams — boot (below,
  // once), the run-settle boundary, and applyAgentRoot (an idle/parked
  // agent-root switch moves the root the branch describes). Fire-and-forget
  // with a monotonic seq (last-issued read wins; an out-of-order landing is
  // dropped); a value CHANGE re-emits, an unchanged re-read stays quiet; a
  // failure resolves null and never throws into the main chain. The emit
  // path itself NEVER spawns — buildStatus only reads this variable.
  let gitBranch: string | null = null;
  let gitBranchSeq = 0;
  const refreshGitBranch = (): void => {
    // The root gate: a stub driver without a workspaceRoot reads nothing
    // (zero spawns in tests/headless lanes); the read follows the LIVE
    // agent root — the same root the 224 workspace anchor shows.
    if (o.workspaceRoot === undefined) return;
    const seq = ++gitBranchSeq;
    void gitBranchReader(activeSession.agentWorkspaceRoot).then(
      (name) => {
        if (seq !== gitBranchSeq) return; // superseded by a later read
        if (name === gitBranch) return; // unchanged — no frame
        gitBranch = name;
        emit();
      },
      () => {
        if (seq !== gitBranchSeq) return;
        if (gitBranch === null) return;
        gitBranch = null; // a failed re-read degrades to the null face
        emit();
      },
    );
  };
  const gitBranchReader = opts.gitBranchReader ?? readGitBranch;
  // The session name's cached face (the same discipline as the branch read
  // above: the VALUE rides DriverStatus verbatim; the emit path only ever
  // reads the variable). Knowledge lands at: the boot/resume read (inside
  // the receipt-replay IIFE below — the SAME loadSessionEntries, zero extra
  // file IO), the auto-title fork (its appendEntry landed → the title IS the
  // newest truth), /rename's landing, and any wholesale swap / id rotation
  // (the name belongs to the session id — a swap or clear never carries the
  // old session's name over). A monotonic seq keeps the last knowledge
  // standing: a superseded read lands silently, and every direct write
  // invalidates in-flight reads. Unchanged values never re-emit.
  let sessionName: string | null = null;
  let sessionNameSeq = 0;
  const setSessionNameCached = (name: string | null): void => {
    sessionNameSeq += 1; // direct knowledge — supersedes any in-flight read
    if (name === sessionName) return; // unchanged — no frame
    sessionName = name;
    emit();
  };
  const refreshSessionName = (): void => {
    if (sessionStore === undefined && o.workspaceRoot === undefined) return; // no store — nothing to read
    const seq = ++sessionNameSeq;
    const id = sessionId;
    void (async () => {
      try {
        const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
        const named = sessionNameSource(await store.loadSessionEntries(id));
        if (seq !== sessionNameSeq) return; // superseded by newer knowledge
        setSessionNameCached(named === undefined ? null : named.name);
      } catch {
        /* best-effort — a failed read keeps the current face */
      }
    })();
  };
  // 125 项 1/项 2（codex 窗口链/WorldState 差分）— the session's window-chain
  // bookkeeping, rebuilt from the session entries at boot/resume (the
  // windowChainFromEntries 同族读取) and advanced at every compact boundary
  // this process lands. windowBoundaryCount = compact_boundary rows so far
  // (the next rotation opens at count+1, even for pre-125 rows that carry no
  // windowIndex — the count IS the chain); lastWorldSnapshot = the last
  // boundary's world snapshot (the next rotation's diff baseline; undefined
  // until a boundary carried one).
  let windowBoundaryCount = 0;
  let lastWorldSnapshot: WorldState | undefined;
  // 三文件 spec §4.2（2026-12-11，步骤 1）— 压缩「无进展」守卫的会话级盒子：
  // 压缩落地后 occupancy 仍 ≥ 触发线 → loop 置位，本会话后续 run 的自动压缩
  // 跳过并记 no-progress 归因；occupancy 回落阈值之下自动重臂。盒子归 driver
  // （会话级）而非 run 局部 —— pet.jsonl 1172 次压缩死循环的根因之一正是
  // run 局部 thrash 计数每 run 归零（docs/research/35 §一.3）。
  const compactionNoProgress: { current: boolean } = { current: false };
  /** 125 项 2: the driver-side WorldState extractor — the mechanical face the
   *  spec pins (GoalState + 文件台账 + 活跃工具), a pure read of the live
   *  goal runtime and the message chain. Called at rotation time (auto: the
   *  loop's snapshot callback; manual: the /compact path) so the snapshot
   *  describes the window being CLOSED. */
  const worldStateSnapshot = (): WorldState => {
    const goal = goalRuntimeRef.current?.snapshot();
    return {
      ...(goal !== undefined
        ? {
            goalSummary: goal.objective.length > 80 ? `${truncateSafe(goal.objective, 79)}…` : goal.objective,
            goalBudgetUsed: goalTokensTotal(goal.tokensUsed),
          }
        : {}),
      changedFiles: cumulativeModifiedFiles(state.messages),
      activeTools: activeToolsOf(state.messages),
    };
  };
  // 用户裁定 12-19（会话级状态架构收敛）—— 会话运行时的**统一换入缝**：整个
  // 换掉 activeSession（id 在此与 sessionId 盖印合一）。三件的落地副作用收在
  // 这里（此前散在 resume 重放//clear 对齐/applyAgentRoot 三处，逐缝各自记得）：
  // 活根 → agentRootBox（工具边界）+ FileChanged 重挂 + git 分支面重读 + 移动
  // 才 emit（55233a47「chip 随会话根刷新」纪律：raw 串不等才发帧，值不变零帧）；
  // 护盾 → landMode 的 record=false 臂（emit+ω99-233 引导注记+M64-A peer tier
  // 跟随；换入不重复落 mode_change 条目）。activeSession.modelLive 是纯叠加位，消费者惰性读。
  // 字段写侧（/model //effort //provider //worktree 确认卡/setMode）不经过本缝
  // ——它们写的是**当前**会话的字段（activeSession.X = …），语义不变。
  const swapSessionRuntime = (fields: SessionRuntimeFields): { readonly rootMoved: boolean } => {
    const prevRoot = activeSession.agentWorkspaceRoot;
    const prevMode = activeSession.mode;
    const prevModel = activeSession.modelLive;
    const root = fields.agentWorkspaceRoot;
    activeSession = { id: sessionId, ...fields };
    // 活根落地（同值也不省略 box 对齐；watch/branch 面重读——resume 同款既有
    // 纪律：根被解析过就重新对 footing，移动才发帧）。
    if (agentRootBox !== undefined) agentRootBox.current = root;
    armFileWatch(root);
    refreshGitBranch();
    // 护盾落地（同值零动作——peer tier/引导注记只随真变化走；landMode 自带
    // emit）。
    if (fields.mode !== prevMode) landMode(fields.mode, false);
    // 状态帧闭环（异步自读重放的落地形）：根或模型身份（provider/model/
    // effort 任一位）变化都要有自己的帧——getStatus 是 cache-then-serve，
    // 不 emit 订阅者永远读旧快照（chip 停在旧值——55233a47 同族纪律）。
    // 同值换入零帧（值不变零帧纪律 255 同形）。
    const rootMoved = root !== prevRoot;
    const modelMoved =
      fields.modelLive.model !== prevModel.model
      || fields.modelLive.provider !== prevModel.provider
      || fields.modelLive.effort !== prevModel.effort;
    if (rootMoved || modelMoved) emit();
    // 2026-12-24 主车道 resume 洞修（用户报障「显示 glm-5.3 报 kimi-code 400」）：
    // 采纳重放只换字段不换 client——重启后 client 回 boot 默认，resume 重放
    // modelLive=会话的 provider，但请求仍走 boot 端点（显示与实际分裂）。此处
    // 是全部换 sessionId 路径的统一缝：重放的 provider ≠ client 实际端点时经
    // onProviderSwitch resolve+build 重建（含 sidecar——「换端点必换审核」）。
    // 解析/构建失败=保持现 client 零噪音（绝不带错端点发请求，也不挡 resume）。
    const replayedProvider = fields.modelLive.provider;
    // 判据三重：重放有 provider、**当前 client 端点已知**（boot config 带
    // provider——测试的裸 config/modelOverride 形没有，盲换会扔掉脚本化
    // 模型挂真端点=超时，v0.6.2 两红的根因）、且确实不同。
    if (replayedProvider !== undefined && replayedProvider !== "" && clientProviderLive !== undefined && replayedProvider !== clientProviderLive) {
      if (o.onProviderSwitch !== undefined) {
        try {
          const res = o.onProviderSwitch.resolve(replayedProvider);
          if (res.ok) {
            const landedAdopt = { ...res.config, ...(fields.modelLive.model !== undefined && fields.modelLive.model !== "" ? { model: fields.modelLive.model } : {}) };
            const clientAdopt = o.onProviderSwitch.build(landedAdopt);
            if (clientAdopt !== undefined) {
              o = { ...o, model: clientAdopt };
              clientProviderLive = replayedProvider;
              if (o.sidecarFactory !== undefined) {
                try {
                  const nextSidecar = o.sidecarFactory(landedAdopt);
                  if (nextSidecar !== undefined) o = { ...o, sidecar: nextSidecar };
                } catch { /* 静默保留 */ }
              }
            }
          }
        } catch { /* best-effort——保持现 client */ }
      }
    }
    return { rootMoved };
  };
  /** 同 id 链轮换（/switch 分支）的 keep 运行时：当前字段原样再换入——会话
   * 没换，模型/护盾/活根保持（identity 换入：值不变 → 零帧零档位副作用）。 */
  const currentSessionRuntime = (): SessionRuntimeFields => ({
    modelLive: activeSession.modelLive,
    agentWorkspaceRoot: activeSession.agentWorkspaceRoot,
    mode: activeSession.mode,
  });
  /** 新会话（/clear 轮换、public setSessionId 采纳无重放）的 fresh 运行时：
   * 模型/护盾回落启动默认（boot 基线），根落**上下文根**（P0-3 用户裁定
   * 12-18：新对话默认根——用户当前 chip 选择，不继承上一会话的切根）。 */
  const freshSessionRuntime = (): SessionRuntimeFields => ({
    modelLive: { ...bootModelLive },
    agentWorkspaceRoot: workspaceContextRoot,
    mode: bootMode,
  });
  /** 采纳会话（loadHistory/resume 换 sessionId）的运行时：从会话自身条目重放
   * （agent_root → MetaNote 残迹 → workspace_root 归属链 + model_change/
   * thinking_level_change/mode_change，session-runtime.ts 的纯函数），无记录
   * 回落启动默认 + 会话锚（P0-5：无记录回 bootRoot，不是进程级 contextRoot
   * ——「B 上下文点开无记录老会话把活根拉到 B」的事故形就此关死）。
   * entries 缺席=同步段先落无记录基线（调用侧的异步自读重放随后覆盖）。 */
  const adoptedSessionRuntime = (
    entries: readonly SessionEntry[] | undefined,
    messages: readonly AgentMessage[],
  ): SessionRuntimeFields => {
    if (entries === undefined) {
      return {
        modelLive: { ...bootModelLive },
        agentWorkspaceRoot: o.workspaceRoot ?? activeSession.agentWorkspaceRoot,
        mode: bootMode,
      };
    }
    const rootInfo = sessionRootFromEntries(entries, messages, { scanMessageNotes: agentRootBox !== undefined });
    return {
      modelLive: replaySessionModelLive(entries, bootModelLive),
      agentWorkspaceRoot: rootInfo.root ?? o.workspaceRoot ?? activeSession.agentWorkspaceRoot,
      mode: replaySessionMode(entries) ?? bootMode,
    };
  };
  /** 采纳路（TUI 选卡 loadHistory 等——调用侧未持条目）的异步自读重放：读
   * 会话自身 JSONL → 重建运行时 → id 未再轮换才换入（竞态守卫：读盘期间又
   * 换了会话则弃置）。失败静默——保持无记录基线（与 resume 兜底同语义）。 */
  const replaySessionRuntimeFromFile = (id: string): void => {
    if (o.workspaceRoot === undefined && sessionStore === undefined) return;
    void (async () => {
      try {
        const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
        const entries = await store.loadSessionEntries(id);
        if (sessionId !== id) return; // 读盘期间 id 已再轮换——弃置
        if (entries.length === 0) return; // 零条目=全新会话——保持 fresh/无记录基线（P0-3 语义不被空文件覆盖）
        swapSessionRuntime(adoptedSessionRuntime(entries, state.messages));
      } catch {
        /* best-effort — 无记录基线保持 */
      }
    })();
  };
  // Every id change routes through here so the optional hook box never goes stale.
  const setSessionId = (id: string, runtime?: SessionRuntimeFields): void => {
    sessionId = id;
    if (sessionIdBox !== undefined) sessionIdBox.current = id;
    // fix-round-1（Task 2 High，2f2e91aa 移植）：缓存状态快照不得活过 id 轮换。getStatus()
    // 是 cache-then-serve（emit() 才重建快照）——轮换后、下一次 emit 前的帧
    // 时刻读取（reset 发射内的采样）会拿到旧 id 的快照。置 null 走惰性重建
    // （buildStatus 读闭包新 id），零监听器副作用（emit 的次序与次数不变）。
    statusSnapshot = null;
    // #48: the lease follows the id (/clear's fresh id, a fork's new id) —
    // the old session's lock is released so another process may take it.
    sessionLeases?.rotate(id);
    // ω99-316: side turns are session-scoped — a new session's side lane
    // starts clean (prior side turns from the old session never ride into
    // the new one's /btw projections).
    resetSideTurns(); // 内核架构弧 P3：sideTurns 收口进 buildLanes（纯搬家）
    // 125 项 1/项 2: the window chain is session-scoped — a fresh id starts a
    // fresh chain (resume() rebuilds from the adopted session's entries right
    // after its loadHistoryFn swap below).
    windowBoundaryCount = 0;
    lastWorldSnapshot = undefined;
    // 三文件 spec §4.2: the guard is session-scoped — a fresh id starts
    // fresh (the adopted session's own runs re-trip it if pathological).
    compactionNoProgress.current = false;
    // 用户裁定 12-19（会话级状态架构收敛）：id 轮换=会话边界——会话级三件
    // （模型/护盾/活根）随 id **换血**。显式 runtime（loadHistory/resume 采纳
    // 的重放/无记录基线）整体换入；缺省=新会话语义（/clear 轮换、public
    // setSessionId）——回落启动默认（模型/护盾）+ 上下文根（新会话默认根），
    // 绝不吃「上一个会话切到的值」。
    swapSessionRuntime(runtime ?? freshSessionRuntime());
  };
  let lastPromptTokens = 0;
  // 弧 B1：报告时刻的前缀指纹（与 lastPromptTokens 同生命周期，run 边界不重置——报告值就是跨 run 有效的占用真相）
  let lastUsageFingerprint: string | undefined;
  let active = true;
  let disposed = false;
  // M55 §A3 (/cost): session-cumulative usage folded from every `usage`
  // LoopEvent, plus the wall-clock origin (driver creation = session start).
  let usageTotals = emptyUsageTotals();
  const startedAt = Date.now();
  // M58 §C#2: the session's standing compact-instructions rider — the WUDAO.md/
  // AGENTS.md `## Compact Instructions` section, parsed ONCE at session start
  // (driver creation) through the memoized project-context loader and woven
  // into EVERY tier-2 summary instruction this session: the loop's auto/
  // boundary/reactive compactions (loopOptions below) and the manual
  // /compact path alike. undefined = no section anywhere → status quo.
  const compactInstructionsRider = opts.workspaceRoot !== undefined ? getCompactInstructionsRider(opts.workspaceRoot) : undefined;
  // M55 §A1 (/init): the flag marking the run whose answer carries the
  // AGENTS.md draft, and the parked draft awaiting `ok` (the plan-review
  // convention — preview first, no write without confirmation).
  let initRun = false;
  let initDraft: { readonly content: string; readonly hasExisting: boolean } | null = null;
  // M51 §4 (A8): true from a compaction event until the next real usage —
  // the estimate must not repaint a number over the unknown window.
  let ctxUnknown = false;
  // M53 §1: an armed /edit — the index into state.messages where the branch
  // cuts (messages before it stay; the edited turn and everything after it
  // remain on the tree in the JSONL, but leave the active chain). The NEXT
  // plain submit consumes it (startRun), any swap/clear disarms it.
  let pendingEditCut: number | null = null;
  // P2-10 (96 队列): /rewind turn's window marker — the node key of the cut
  // parent while the active chain sits rewound to a mid-tree PREFIX (before
  // the next submit). In this window the chain does not end at a file leaf,
  // so the greatest-chain resolution used for /tree marking and /switch's
  // isCurrent would swallow the abandoned tail back into "current" — both
  // surfaces therefore switch to their window faces. The next submit (or any
  // swap/resume) clears it.
  let rewoundCutKey: string | null = null;
  let pendingModelApply: ModelSelection | null = null;
  // 推理档三级配置 S4 (/language): the session language tier — activeSession.modelLive's
  // twin. /language (or setLanguage) mutates it per-knob; the per-submit
  // seam re-folds resolveLanguagePreference(env, undefined, languageLive)
  // so the spec chain (ablation > session > settings/env) holds on EVERY
  // request, and getStatus/withSettingsOps surface the fold
  // (gateStatus.language on the wire).
  let languageLive: Partial<LanguagePreference> = { ...opts.languagePreference };
  const languageFold = (): LanguagePreference => resolveLanguagePreference(process.env, undefined, languageLive);
  // M63 §A: a provider switch parked behind a busy run — the resolved target
  // config awaits the run's settle (the next turn boundary); `build` runs
  // there, never mid-run, and the entry write rides the same success gate
  // (a build that throws at settle leaves the JSONL untouched). `modelInFlight`
  // is the mid-stream guard: a switch submitted while a model call is
  // STREAMING is refused outright (spec §A 流式中禁止), not queued — except
  // the 0.3.33 same-name key refresh (settings-originated, endpoint-
  // preserving), which parks like any busy-run switch and lands at settle.
  let pendingProviderApply: {
    readonly config: ProviderConfig;
    readonly provider: string;
    readonly model: string;
    readonly from?: string;
    readonly writeEntry: () => void;
  } | null = null;
  let modelInFlight = false;
  // cc-plugins A3: an extension rescan parked behind a busy run — applied at
  // run settle (never mid-run: an in-flight run's requests keep their prompt
  // and hook bytes). Successive parks merge, later fields winning.
  let pendingExtSwap: DriverExtensionSwap | null = null;
  // 夜移 018 (延迟预取 wudao 适配): late-arriving tools (deferred MCP load)
  // parked behind a busy run — appended at run settle, order-preserved.
  // Same discipline as pendingExtSwap: the in-flight request's tool bytes
  // are frozen for the run's lifetime (the within-run M24 invariant).
  let pendingTools: Tool[] = [];
  const landTools = (list: readonly Tool[], atSettle: boolean): void => {
    if (list.length === 0) return;
    state.tools = [...state.tools, ...list];
    o = { ...o, tools: [...o.tools, ...list] };
    appendHistory({
      kind: "notice",
      text: `↳ 工具已加载：${list.map((t) => t.name).join(", ")}（一次性工具集变更${atSettle ? " —— 运行收束时落地；下一轮带上它们" : ""}）`, // ω99-166f-iii: #1
    });
  };
  const applyExtSwap = (ext: DriverExtensionSwap): void => {
    o = {
      ...o,
      ...(ext.skills !== undefined ? { skills: ext.skills } : {}),
      ...(ext.pluginCommands !== undefined ? { pluginCommands: ext.pluginCommands } : {}),
      ...(ext.pluginAgents !== undefined ? { pluginAgents: ext.pluginAgents } : {}),
      ...(ext.hooks !== undefined ? { hooks: ext.hooks } : {}),
    };
    // setOptions can never land a prompt: the loop reads STATE. The swap is
    // the ONE seam that may rewrite it (idle, or at run settle) — through
    // core's sanctioned rewriter, which documents the tail-only contract.
    if (ext.systemPrompt !== undefined) {
      replaceSystemPrompt(state, ext.systemPrompt);
      // 前缀账本声明戳：受戒改写缝（尾缀追加）——已声明的缓存代价。
      o.prefixLedger?.declare("prompt_tail_append");
    }
    // 提示词冻结后的中途变化：尾追加（早先字节不动）+ 进持久历史（不是一次性投影）。
    if (ext.systemMessage !== undefined && ext.systemMessage !== "") {
      const tail = state.messages.at(-1);
      state.messages.push({ role: "user", content: ext.systemMessage, uuid: randomUUID(), ...(tail?.uuid !== undefined ? { parentUuid: tail.uuid } : {}) });
    }
  };
  // workspace-ux B2: an agent-root switch parked behind a busy run — the
  // validated path awaits the run's settle seam (the same turn boundary the
  // parked /model and /provider switches land at), then applyAgentRoot runs
  // BEFORE the follow-up drain so the next run starts on the new root. Last
  // write wins; an interrupted run still settles it (the user's confirmed
  // switch must not silently vanish).
  // P1-7 (96 队列): the slot is now {path, extRescan} — agentRootSwitch parks
  // {extRescan:false} (byte-stable); a /worktree enter/exit parks
  // {extRescan:true} so the extension face rescans at the switched root.
  let pendingAgentRoot: { readonly path: string; readonly extRescan: boolean } | null = null;
  // P1-7 (96 队列): the session's main worktree (/worktree enter/exit). The
  // OPERATION root switches through the SAME applyAgentRoot seam above; the
  // SESSION anchor (o.workspaceRoot — every persistent write) NEVER moves
  // (red line 1). `activeWorktree` is the LANDED state; `pendingWorktreeOp`
  // is the bookkeeping parked behind a busy run (flips at the settle seam,
  // with the parked root switch). prevRoot is the root to switch BACK to on
  // exit — captured at enter time, immune to later re-roots.
  let activeWorktree: { readonly path: string; readonly branch: string; readonly name: string; readonly enteredAt: string; readonly prevRoot: string } | null = null;
  let pendingWorktreeOp:
    | { readonly kind: "enter"; readonly wt: { readonly path: string; readonly branch: string; readonly name: string }; readonly prevRoot: string }
    | { readonly kind: "exit-keep"; readonly wt: { readonly path: string; readonly branch: string; readonly name: string; readonly enteredAt: string }; readonly prevRoot: string }
    | null = null;
  // True from an enter's SYNC prologue until its async body resolves — the
  // git creation window where activeWorktree is still null but a second
  // enter must already be refused (no nesting through the async gap).
  let worktreeOpInFlight = false;
  // M55 §B9 (/export): a render parked because the target file exists — `ok`
  // overwrites, anything else cancels (the /init confirmation convention).
  let pendingExport: { readonly path: string; readonly content: string } | null = null;
  // M55 §C1 (/add-dir): live set of added workspace directories (not persisted in driver).
  const addedDirs: string[] = [];
  // M55 §C1: session store for recording added_dir entries (only if provided).
  const sessionStore = opts.sessionStore;

  const state: AgentState = {
    systemPrompt: opts.systemPrompt,
    messages: opts.initialMessages ? [...opts.initialMessages] : [],
    tools: opts.tools,
    status: "idle",
  };
  // M24: the tool set's probe/fork closures read through this handle at
  // execution time; fire once so the caller can wire it up.
  opts.onStateReady?.(state);

  let o = opts;
  // 2026-12-24：client 实际端点追踪（swapModelClient 不自知 provider——由
  // swapSessionRuntime 重建/applyProviderSwitch 落地/settle 排空显式记账）。
  let clientProviderLive = opts.statusline?.provider;
  // The memory store's content-signature face — the 253/255 cached-read
  // discipline, extracted to memory-signature.ts (the 借鉴弧 α2 rider: the
  // file-size ratchet pushes toward extraction). The tracker owns the seq +
  // the store read; the VALUE rides DriverStatus through memorySig.current().
  // 记忆两库收敛：签名源改钉新库（memoryList 的同库同面——pending 计入，
  // 迁移/确认/沉淀/遗忘都会移动签名）。
  const memorySig = createMemorySignatureTracker({
    workspaceRoot: opts.workspaceRoot,
    emit: () => emit(), // late-bound — emit is declared below (TDZ-safe through the arrow); opts (not the mutable o) — the root never swaps
    openStore: (root) => ({
      load: async () => {
        const store = longtermMemoryRuntimeFor()?.store ?? openLongtermMemoryStore(root);
        return store.list({ includePending: true }).map((e) => longtermMemoryAuditRow(e));
      },
    }),
  });


  // SDD 2026-08-23 persona: the MANUAL layer's engagement flag (spec §1's
  // top layer — a session-local /persona <id> switch). The persona itself
  // lives in the injected runtime's current; this only answers "did this
  // session switch manually?" for the /persona list's provenance mark
  // ([manual] beats the chain marks) — --off clears it and falls back to
  // the resolution chain (env > binding > default).
  let personaManualLayerOn = false;
  // Task 3: the provider-switch seam (frontend-owned) clears the manual
  // layer through THIS slot — the flag is private to the driver closure, so
  // the driver installs the clearer onto the injected context object (both
  // at creation and on every setOptions swap that brings a bare context).
  const wirePersonaClearer = (ctx: DriverPersonaContext): void => {
    if (ctx.clearManualLayer === undefined) ctx.clearManualLayer = () => { personaManualLayerOn = false; };
  };
  if (o.persona !== undefined) wirePersonaClearer(o.persona);
  // submit() is sync, so a persona_change record is fired un-awaited — two
  // rapid switches would race their appendFile writes and could persist OUT
  // OF ORDER (the REPL awaits each record before reading the next line, so
  // it never has this problem). Serialize the writes: each record lands
  // after the previous one settles, keeping the JSONL order = switch order.
  let personaRecordChain: Promise<void> = Promise.resolve();

  // M63-A: the session-surface hook fires — one helper per surface so every
  // boundary uses the same isolation (observer semantics: a throwing or slow
  // hook never blocks the driver action that fired it; the promise is voided).
  const sessionStartHook = (source: SessionStartSource): void => {
    void (async () => {
      try {
        // cc-plugins E4 (final-review I1): the returned additionalContext
        // parks on the MetaNote projection (declared below with the prober;
        // every fire site runs after the factory body, so the closure ref is
        // safe) — it reaches the next model call, never persisted history.
        const ctx = await o.hooks?.onSessionStart?.(source, { sessionId });
        if (typeof ctx === "string" && ctx !== "") metaNotes.push({ text: ctx, source: `SessionStart 钩子（${source}）` });
      } catch {
        /* observer isolation */
      }
    })();
  };
  const notificationHook = (kind: NotificationKind): void => {
    void (async () => {
      try {
        await o.hooks?.onNotification?.(kind, { sessionId });
      } catch {
        /* observer isolation */
      }
    })();
  };
  // M63-B: the SessionEnd fire — always VOIDED (the 1.5s shared budget at the
  // bridge bounds it; teardown/clear never waits on hooks).
  const sessionEndHook = (source: import("@wudao-org/core").SessionEndSource): void => {
    // R1 fix: the deadline is created HERE — every composed layer (config,
    // plugins, extensions) shares this one budget instead of each minting
    // its own 1.5s window.
    const info = { sessionId, budgetEndsAt: Date.now() + SESSION_END_BUDGET_MS };
    void (async () => {
      try {
        await o.hooks?.onSessionEnd?.(source, info);
      } catch {
        /* observer isolation */
      }
    })();
    // P0-4 (96 队列): fold the session's cost rows into the cross-session
    // wallet ledger. SYNC fs (async at the teardown boundary is unreliable);
    // the registry's own flushed flag makes the repeated fires (clear /
    // resume / exit) a no-op. Telemetry — a failed flush is a notice, never a
    // teardown blocker.
    try {
      if (o.workspaceRoot !== undefined && o.costRegistry !== undefined) {
        o.costRegistry.flushToLedger(o.workspaceRoot, sessionId);
      }
    } catch (err) {
      try {
        appendHistory({ kind: "notice", text: `⚠️ cost 台账落盘失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #1 failed 回执中文化（ledger flush→台账落盘；err 三元原样）。
      } catch {
        /* appendHistory itself unavailable — nothing more to do */
      }
    }
  };
  const stopFailureHook = (kind: import("@wudao-org/core").StopFailureKind, message: string): void => {
    void (async () => {
      try {
        await o.hooks?.onStopFailure?.(kind, { message, sessionId });
      } catch {
        /* observer isolation */
      }
    })();
  };
  // M63-C §3: the skill-position overlay — frontmatter hooks armed at
  // invocation, in effect for the session's REMAINDER, cleared by /clear and
  // by compaction (the spec's position semantics). Entries accumulate per
  // event across invocations; the compiled overlay composes OVER the
  // session's configured hooks for every run.
  const skillHookEntries = new Map<string, readonly unknown[]>();
  let skillHooksCompiled: import("@wudao-org/core").AgentHooks | undefined;
  const armSkillHooks = (skill: import("../services/skills.js").LoadedSkill): void => {
    if (skill.hooks === undefined) return;
    for (const [event, entries] of Object.entries(skill.hooks)) {
      if (!Array.isArray(entries)) continue;
      skillHookEntries.set(event, [...(skillHookEntries.get(event) ?? []), ...entries]);
    }
    try {
      const settings = Object.fromEntries([...skillHookEntries.entries()]) as never;
      skillHooksCompiled = buildConfiguredHooks(settings, {
        // workspace-ux B2: the overlay's hooks run where the agent runs —
        // the SWITCHABLE root (cwd fallback is identical to the old shape).
        workspaceRoot: activeSession.agentWorkspaceRoot,
        // M63-C R1: the FULL fire runtime — the overlay's payloads carry the
        // §2 common fields (incl. the live prompt_id), `if` gates on the
        // session mode, mcp_tool entries work, asyncRewake reaches the lane.
        ...(skillFireRuntime?.getMode !== undefined ? { getMode: skillFireRuntime.getMode } : {}),
        ...(skillFireRuntime?.common !== undefined ? { common: skillFireRuntime.common } : {}),
        ...(skillFireRuntime?.mcp !== undefined ? { mcp: skillFireRuntime.mcp } : {}),
        ...(skillFireRuntime?.rewake !== undefined ? { rewake: skillFireRuntime.rewake } : {}),
        // R6-I1: the overlay's warn output rides the history notice channel.
        warn: (m) => appendHistory({ kind: "notice", text: m }),
      }) ?? undefined;
      appendHistory({ kind: "notice", text: `🪝 技能钩子已挂载（${[...skillHookEntries.keys()].join(", ")}）——会话级，/clear 或压缩后卸载` }); // ω99-166f-iii: #2
    } catch {
      /* a broken frontmatter hooks node never blocks the skill itself */
    }
  };
  const clearSkillHooks = (why: string): void => {
    if (skillHookEntries.size === 0) return;
    skillHookEntries.clear();
    skillHooksCompiled = undefined;
    appendHistory({ kind: "notice", text: `🪝 技能钩子已卸载（${why}）` }); // ω99-166f-iii: #3
  };
  // ω99-56 — the file-edits approval gate (deslop): armed at /skill:<name>
  // invocation when the frontmatter declares `approval-gate: file-edits`,
  // disarmed by /clear. Deliberate divergence from the skill-hooks position:
  // COMPACTION does NOT clear it — a human-approval posture is fail-closed
  // state and must survive context loss (the hooks overlay is advisory; this
  // gate guards deletions). Re-invoking the skill re-arms idempotently.
  const approvalGate = createApprovalGateState();
  const armApprovalGate = (skill: import("../services/skills.js").LoadedSkill): void => {
    if (skill.approvalGate !== "file-edits" || approvalGate.armed) return;
    approvalGate.armed = true;
    appendHistory({
      kind: "notice",
      text: "🚧 审批门已布防（file-edits）——未获本会话批准的路径上 edit/write_file 将先询问；/clear 解除", // ω99-166c-iii: #1
    });
  };
  const disarmApprovalGate = (why: string): void => {
    if (!approvalGate.armed) return;
    approvalGate.armed = false;
    approvalGate.receipts.clear();
    approvalGate.humanSettled = null; // ω99-70: the per-call marker dies with the posture
    appendHistory({ kind: "notice", text: `🚧 审批门已解除 (${why})` }); // ω99-166c-iii: #2
  };
  const instructionsLoadedHook = (source: import("@wudao-org/core").InstructionsLoadedSource): void => {
    void (async () => {
      try {
        await o.hooks?.onInstructionsLoaded?.(source, {});
      } catch {
        /* observer isolation */
      }
    })();
  };
  let history: HistoryEntry[] =
    o.initialMessages && o.initialMessages.length > 0 ? resumeEntries(o.initialMessages, sessionId) : [];
  // P1-5: boot notices land BELOW the resume divider (they describe THIS
  // process's boot, not the resumed conversation's past).
  for (const notice of o.bootNotices ?? []) {
    history = [...history, { kind: "notice", text: notice }];
  }
  // 118（回合收据归位）的嫁接输入，在 arming 时捕获（boot 读在飞时 `o` 可能
  // 被 setOptions 整体换掉——捕获对不随后动）：bootMessages = 本次 boot 的
  // 消息链；bootBaseLen = divider+折叠基座的长度（嫁接边界）；bootPrefix =
  // 前缀同一性快照（竞态守卫用它判「自 arming 以来 history 是否只发生过纯
  // 追加」——appendHistory 保前缀元素身份，整表重建换新对象必败）。
  const bootMessages = o.initialMessages;
  const bootBaseLen = history.length - (o.bootNotices?.length ?? 0);
  const bootPrefix = history;
  let historyOut: readonly HistoryEntry[] = history;
  let statusSnapshot: DriverStatus | null = null;

  // 113-B3 — quota park state. Declared ABOVE buildStatus: the status pollers
  // fire emit() synchronously during construction (bgPoll/cron seam start),
  // so a later declaration would be a TDZ read. The behavioral helpers live
  // down at the cron seams (their closures only run post-construction).
  let quotaParks = 0; // restored from the JSONL at boot/resume (the file IS the durable count)
  // 125 项 1 — the session's spent MODEL-side rotations (the same durable-count
  // discipline as quotaParks: the JSONL's context_rotation entries ARE the
  // count). Restored in the boot replay below; incremented at the compacted
  // event's consume; read at every startRun (LoopOptions.contextRotation).
  let agentRotationsUsed = 0;
  let parked: { readonly provider: string; readonly resetAt: string; readonly attempt: number } | null = null;
  // Late-bound: continueSession lives on the finished driver object (declared
  // far below); the wake seams close over this slot and read it at fire time.
  let continueParkedSession: ((id: string) => Promise<{ readonly started: boolean }>) | undefined;

  const statusListeners = new Set<() => void>();
  const historyListeners = new Set<(entries: readonly HistoryEntry[], reset: boolean) => void>();
  const eventListeners = new Set<(event: LoopEvent) => void>();

  // 泊车显示律（报障 2026-12-13「提示下一轮生效但界面不切」）的单值源：
  // busy 期切换停泊后，显示面立即显示停泊选择——显示 = 下一条请求将用什
  // 么；收束落地或被守卫丢弃时回正（丢弃路径本就有 notice，停泊槽清空后
  // 两处消费方自动回落 activeSession.modelLive）。effort 不 overlay：provider 泊车的
  // effort 重置在落地时才算得出；pendingModelApply 的 model/provider 可选
  // （effort-only 泊车两者皆空 → 显示面不动）。消费方有两处——状态帧
  // buildStatus 的 model 块与 TUI 状态行 snapshotForStatusline 的
  // model/provider 段——必须读同一值，否则 web 状态帧切了 TUI 状态行不切。
  const parkedModelFace = (): { readonly label: string | undefined; readonly provider: string | undefined } => ({
    label: pendingProviderApply?.model ?? (pendingModelApply?.model !== undefined ? pendingModelApply.model : undefined),
    provider: pendingProviderApply?.provider ?? pendingModelApply?.provider,
  });

  const buildStatus = (): DriverStatus => {
    // 泊车显示律：label/provider 停泊选择优先（单值源 parkedModelFace 的
    // 头注；snapshotForStatusline 消费同一值）。
    const { label: pendingLabel, provider: pendingProv } = parkedModelFace();
    return {
      live,
      busy,
      queued: [...queued],
      boardProgress,
      ctxTokens,
      mode: activeSession.mode,
      cachePercent,
      bg: bgPoll.get(),
      pendingPermission,
      planBoard,
      sessionId,
      // P0 二修 12-18 —— 切根后侧栏列表的刷新信号源：当前 agent 根的镜像
      // （applyAgentRoot/resume 重放都写 activeSession.agentWorkspaceRoot；idle 与排队落
      // 地两条路都 emit）。web 盯它的跨帧变化 bump sessionsEpoch 重取——
      // 修复前切根只换过滤根、列表不重拉，用户看到旧根的行。
      agentRoot: activeSession.agentWorkspaceRoot,
      // P0-3（12-18 工作区=会话配置）：上下文根镜像（新会话默认根/过滤能力
      // 的读根——追加裁定第三条后列表恒全量，web 不再盯它重取）。与
      // agentRoot 分离是正常态：chip 纯上下文切换只动它；resume/会话切换只
      // 动 agentRoot。
      contextRoot: workspaceContextRoot,
      // M45: read live from the sidecar instance (the same one the gate layer
      // classifies through) — every setGating poke rebuilds this snapshot.
      sidecar: o.sidecar !== undefined ? { checks: o.sidecar.checks(), breakerOpen: o.sidecar.breakerOpen() } : null,
      // M57 §2: the picker's data — identity from the live model state, list
      // from the same source /model reads. Absent identity meta → null (the
      // web simply hides the clickable segment).
      model:
        pendingLabel === undefined && activeSession.modelLive.model === undefined && o.statusline === undefined
          ? null
          : {
            // 泊车显示律：label/provider 停泊选择优先（见 buildStatus 头注）。
            label: pendingLabel ?? activeSession.modelLive.model ?? o.statusline?.model ?? "unset",
            // The live switch state first; the frontend's statusline meta is
            // the fallback until the first switch rewrites activeSession.modelLive.
            ...(pendingProv !== undefined || activeSession.modelLive.provider !== undefined || o.statusline?.provider !== undefined
              ? { provider: pendingProv ?? activeSession.modelLive.provider ?? o.statusline?.provider }
              : {}),
            // S5: the session-effective effort rides the same block (absent
            // when neither a switch nor boot meta set one — the env tier
            // stays settingsStatus's to report).
            ...(activeSession.modelLive.effort !== undefined && activeSession.modelLive.effort !== ""
              ? { effort: activeSession.modelLive.effort }
              : {}),
            choices: (o.availableModels ?? availableModels()).map((c) => ({
              provider: c.provider,
              model: c.model,
              source: c.source,
              // Task 5: the registry-cataloged window rides the choice (absent
              // when uncataloged — the field is optional end to end).
              ...(c.contextLength !== undefined ? { contextLength: c.contextLength } : {}),
            })),
          },
      // S4: the session-effective language fold — the same value the next
      // submit's transient blocks use.
      language: languageFold(),
      // ω99-249: the live goal's face (pure read; null when no goal is live).
      goal: goalRuntimeRef.current?.webSnapshot() ?? null,
      // ω99-253: the cached branch (a pure variable read — emit never spawns;
      // null until the boot read lands, then whatever the last read said).
      gitBranch,
      // The cached session name (same pure-variable read — the store is never
      // touched here; null until some knowledge seam lands a name).
      sessionName,
      // The cached memory-store signature (the same pure-variable read — the
      // store is never touched here; absent until some knowledge seam lands a
      // value, and forever on a storeless stub driver).
      ...(memorySig.current() !== undefined ? { memorySignature: memorySig.current() } : {}),
      // 113-B3: the quota-parked face (absent = not parked; a run start clears).
      ...(parked !== null ? { parked } : {}),
    };
  };

  const emit = (): void => {
    // ω99-41: every observer samples live through this seam — fold the pending
    // delta window first so the broadcast snapshot always carries the full
    // accumulated text (byte parity with the old synchronous accumulation).
    materializePending();
    if (!active || disposed) return;
    statusSnapshot = buildStatus();
    for (const cb of [...statusListeners]) cb();
  };

  const appendHistory = (...entries: HistoryEntry[]): void => {
    if (entries.length === 0) return;
    if (!active || disposed) return;
    history = [...history, ...entries];
    historyOut = history;
    const batch = [...entries];
    for (const cb of [...historyListeners]) cb(batch, false);
  };

  // #302 (0.3.29): flush the just-finished model call's prose as its own
  // history entry, so text and tools interleave chronologically in the
  // transcript — previously every segment of a tool-heavy turn pooled into
  // ONE reply pinned under the tool stream ("模型只回答一次"). Fires at the
  // top of every tool phase (the first tool_call_started of a call); later
  // tools of the same call are WeakSet no-ops. Reads state.messages, not
  // live.answer, so non-streaming providers segment identically; live.answer
  // resets so the live card only ever shows the CURRENT call's streaming
  // text and the run-end commit sees just the final segment. A prose-less
  // pure-tool-call turn commits nothing (no empty cards).
  const flushAssistantSegment = (): void => {
    // ω99-41: the cursor below slices the FULL reasoning and the emptiness
    // check reads the fresh answer — fold the pending delta window first.
    materializePending();
    for (let i = state.messages.length - 1; i >= 0; i -= 1) {
      const m = state.messages[i];
      if (m === undefined || m.role !== "assistant") continue;
      if (committedAssistantSegments.has(m)) return;
      committedAssistantSegments.add(m);
      // 136（2026-11-02 用户报障「思考过程没有流式输出／思考和结果一股脑」
      // 根因）：此前只在 m.content !== "" 时落条目 —— 纯工具调用的模型调用
      //（工具重回合的常态）思考被整段丢弃：live 卡在 tool_call_started 被
      // 清空，历史里又没有对账条目，用户只在回合末尾看到最后一轮思考与正文
      // 同时出现。10-27 用户令「LLM 返回的任何内容都要展示」同样要求这段
      // 思考进转录 → 有思考无正文也落一条 assistant 条目（text 空串，前端
      // 只渲染思考块；无思考无正文仍零条目，老历史零变化）。
      const segmentReasoning =
        live.reasoning.length > reasoningMark ? live.reasoning.slice(reasoningMark) : "";
      if (!companionTurnInFlight && (m.content !== "" || segmentReasoning !== "")) {
        appendHistory({
          kind: "assistant",
          text: m.content,
          ...(segmentReasoning !== "" ? { reasoning: segmentReasoning } : {}),
        });
      }
      // #454 (0.3.83 报障「思考过程一直在会话最底部不断追加」): the live
      // reasoning card mirrors the CURRENT call only — the same discipline
      // the answer line below already follows. #302 advanced the mark but
      // never cleared the VIEW buffer, so ReasoningBlock accumulated the
      // whole run (「思考过程 · N 字」 climbing across ~70 tool calls). Reset
      // buffer AND mark together: the run-end slice reads below then read
      // slice(0) of a buffer holding just this call's segment —
      // byte-identical to the old slice(mark) of the run-long text.
      reasoningMark = 0;
      if (live.reasoning !== "" || live.answer !== "") {
        live = { ...live, reasoning: "", answer: "" };
      }
      return;
    }
  };

  // Whole-history replacement (clear / loadHistory): notify with the full new
  // list + reset flag so live subscribers replace instead of appending.
  const resetHistory = (): void => {
    if (!active || disposed) return;
    const full = [...history];
    for (const cb of [...historyListeners]) cb(full, true);
  };

  // (ω99-217 #1 续 → 118 修复) boot resume: initialMessages 只重建了消息
  // 索引——已持久化的 settle 收据从会话文件 best-effort 回放。118 起回放
  // 不再尾部追加（报障「打开历史会话时回合收据全堆在最底部」）：收据按
  // 文件序锚定（receiptAnchorsFromEntries）后经 resumeEntriesAnchored 一次
  // 重建交错基座——每枚收据落在其锚点消息的视图条目之后、下一回合之前，
  // 经 resetHistory 整表重发（/clear、loadHistory、/rewind 同款既有机制：
  // server 中继 reset 帧、TUI useSyncExternalStore 全量换表）。boot notices
  // 仅在确有收据可插时浮到 divider 正下方（保持「最前」：先于一切收据，
  // 收据描述重启前的过去、归位到各自回合下方）；无收据 → 零动作，老文件
  // 逐字节不变。竞态守卫（IIFE 是 fire-and-forget）：落地时以 bootPrefix
  // 做前缀同一性校验——只放行「自 arming 以来仅纯追加」的 history（新 run
  // 的条目全在尾部，插入边界全落在 boot 前缀内部，天然不被打断/错位）；
  // 期间发生过整表重建（/clear、resume/loadHistory 换会话、/rewind、/edit
  // 分支）则身份必败 → 弃置收据（其描述的视图已被换掉；重建路径自身本就
  // 不回放收据，弃置与现状一致）。无条目/无文件 → 零回放，新启动行为不
  // 变；workspaceRoot 缺失（stub 驱动）不读盘。（IIFE 排在 appendHistory/
  // resetHistory 声明之后——同步前缀里的引用先于声明就是 TDZ；首个 await
  // 之后的引用本无此问题，tsc 的 CFA 不区分两者。）
  if (
    bootMessages !== undefined
    && bootMessages.length > 0
    && (sessionStore !== undefined || o.workspaceRoot !== undefined)
  ) {
    void (async () => {
      try {
        const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
        const entries = await store.loadSessionEntries(sessionId);
        // 快照边界钳制 + 活尾去重：读的是「现在」的文件，重建的是「boot 时」
        // 的消息链。①锚点消息数超出 bootMessages.length 的收据属于读盘期间
        // 新落的 run（其视图条目已在活尾部），回放进旧基座既错位又重复，弃；
        // ②读跨越了完整 run 的极端形（宿主消息行晚于收据行落盘——3403 注释
        // 的既有宿主时序）里新收据仍锚在旧消息数上：本进程 run 的 UI 收据已
        // 在活尾部，按 notice.text 对尾段去重（收据无跨边界稳定 id，文本是
        // 诚实上限——同文老收据被误弃属化妆级损失，远好于重复/错位）。
        const tailNoticeTexts = new Set(
          history.slice(bootPrefix.length)
            .filter((e): e is Extract<HistoryEntry, { kind: "notice" }> => e.kind === "notice")
            .map((e) => e.text),
        );
        // 收据窗口锚点换算（收据堆尾修复续）：bootMessages 的来源
        // （resolveSession）是 applyLatestSummaryWindow(resumeChain(...))——
        // 压缩会话下它是窗口切片，全文件位号的收据锚直接 clamp 会把收据几乎
        // 全部静默丢弃。按同一投影（重读 entries 重建链+窗口）先换算到窗口
        // 坐标系，clamp 保留在换算之后——语义回到「读盘期间新落 run 的收据
        // 不进旧基座」（坐标系对了，钳制才钳对东西）。未压缩会话
        // （windowStart=1 且链=全文件消息序）下换算恒等，行为逐字节不变。
        const roleEntries = entries.filter((e): e is AgentMessage => "role" in e);
        const bootChain = resumeChain(roleEntries, activeBranchLeafKey(entries));
        const bootWindowStart = bootChain.length - applyLatestSummaryWindow(bootChain).length + 1;
        const anchors = rebaseAnchorsToWindow(
          receiptAnchorsFromEntries(entries).filter((a) => !tailNoticeTexts.has(a.notice.text)),
          chainFileIndexesFromEntries(entries, bootChain),
          bootWindowStart,
        ).filter((a) => a.afterMessageIndex <= bootMessages.length);
        if (
          anchors.length > 0
          && history.length >= bootPrefix.length
          && bootPrefix.every((e, i) => history[i] === e)
        ) {
          // 前缀完好（仅纯追加）：divider 头 + 浮前的 boot notices + 交错
          // 基座（resumeEntriesAnchored 自带 divider，slice(1) 去重）+ 尾部
          // 原样（boot notices 之后的一切——含读盘期间用户已开跑的新 run）。
          const interleaved = resumeEntriesAnchored(bootMessages, sessionId, anchors);
          history = [
            bootPrefix[0]!,
            ...bootPrefix.slice(bootBaseLen),
            ...interleaved.slice(1),
            ...history.slice(bootPrefix.length),
          ];
          historyOut = history;
          resetHistory();
        }
        // The resumed session's name rides the SAME read (zero extra file
        // IO): the status face carries it from the first post-boot frame —
        // no run, no user action. A nameless file stays null, quietly.
        const named = sessionNameSource(entries);
        if (named !== undefined) setSessionNameCached(named.name);
        // 113-B3: the quota-park counter restores from the same read — the
        // JSONL IS the durable count (a restart mid-window keeps the bound).
        quotaParks = countQuotaParkEntries(entries);
        // 125 项 1/项 2: the window chain restores from the same read —
        // boundary count (the chain, pre-125 rows included) + the last
        // boundary's world snapshot (the diff baseline). Same await-boundary
        // note as goalRuntime below.
        {
          const chain = windowChainFromEntries(entries);
          windowBoundaryCount = chain.boundaryCount;
          lastWorldSnapshot = chain.lastWorldState;
        }
        // ω99-249: the live goal restores from the same file (counters kept;
        // the ledger 随动 reconciles at the next run boundary). This
        // reference sits AFTER the first await — see the TDZ note above.
        goalRuntime?.restoreFromEntries(entries);
        // ω99-314: the snapshot catalog restores from the same read (file
        // order; the guard-3 baseline survives restarts).
        rebuildSnapshotCatalog(entries);
      } catch {
        /* best-effort replay — an unreadable store reads as zero */
      }
    })();
  }

  // Steering queue (M18): texts submitted while a run is in flight. Drained by
  // the loop before each model call; whatever survives run end (a steer that
  // landed too late) is auto-started as a fresh run.
  const queueRef: { current: string[] } = { current: [] };
  // 124b 项 1（codex instant_interrupt）：在飞运行的流抢占通道——run 内创
  // 建（startRun），run 的 finally 缝清除。submitCore 的 busy 臂停车文本后
  // 调 request()：正在流式的模型调用立即中断（模型调用之间的 request 打
  // 在陈旧控制器上，无害空操作——那种提交照旧在轮界 drain 落地）。
  const streamPreemptRef: { current?: StreamPreemptChannel } = {};
  // M63-B R1 fix: SYSTEM-authored steering texts (the FileChanged delivery)
  // live in their OWN lane. The user queue's run-settle fallback auto-starts
  // a follow-up run from leftover entries — a file change must NEVER launch a
  // run — so the system lane is drained ONLY by the loop's mid-run take();
  // leftover system notes wait for the next run's first model call.
  const systemSteerQueue: string[] = [];
  // ω-5a I23: the cold-cache notice fired once per session (the mute — the
  // consult itself may run every startRun; only the NOTICE is one-shot).
  let coldCacheWarned = false;
  let coldWindowCleared = false; // 研究弧A#1：TTL 冷窗 tier-0 免费清理，每个冷窗一次

  // M32 §2/§3: the external-change prober + its MetaNote queue. One per
  // session (the round-robin cursor persists across runs); absent opts
  // (stub-tool tests) → no probing, and the queue stays an always-empty no-op.
  // 0.3.10（用户反馈：「系统注入」太笼统，要标明是什么钩子）：每条注记
  // 随入队携带来源标签。loop 把一批注记并成一个 payload、每个模型调用只
  // yield 一个 meta_note 事件（非一注一事件），故来源在 take() 时记入
  // takenNoteSources，事件到达时整批收割（splice 清空，杜绝跨批泄漏）。
  // loop 内部注入（safety notes / 工具钩子上下文）不经此队列、无来源 →
  // 前端按「系统注入」回退。信封与投影字节零变化（标签只进 UI 历史）。
  const metaNotes: { text: string; source: string }[] = [];
  const takenNoteSources: string[] = [];
  // 121 §4（a reference harness budget death salvage）— the ONE-SHOT wrap-up round armed
  // at the settle that crossed the goal's budget, fired at the settle seam's
  // system-injection lane (before cron/peer/child-mail: a dying goal outranks
  // scheduled work). Cleared by ANY startRun — whichever run comes next, its
  // onRunStart injects the budget note (goalBudgetNote), so the directive
  // reaches the model exactly once; the salvage lane only guarantees a run
  // happens at all when nothing else would. The salvage run's own settle
  // reports no NEW crossing (already budget_limited), so nothing re-arms:
  // bounded at one wrap-up round per crossing, never a loop.
  let pendingBudgetSalvage = false;
  // ω99-233 boot 播种：session 以 auto 起步（opts.mode ← settings
  // defaultPermissionMode，即上文 `opts.mode ?? "workspace"` 初值）时播种同一
  // 「进 auto」契约常量——首问即带契约，无需等切换；resume 到 auto 档会话
  // 同享（resume 重建 driver 时 opts.mode 即该档——行为正确非边界）。
  // /clear 随队列一起清（M80 pre-clear 纪律：排队注记是 pre-clear 上下文）。
  if (activeSession.mode === "auto") metaNotes.push({ text: AUTO_MODE_CONTRACT, source: "权限档位" });
  const prober: ExternalChangeProber | null =
    opts.readState !== undefined && opts.workspaceRoot !== undefined
      ? createExternalChangeProber({
          readState: opts.readState,
          workspaceRoot: opts.workspaceRoot,
          push: (text) => metaNotes.push({ text, source: "文件变更探测" }),
        })
      : null;

  let gen: AsyncGenerator<LoopEvent, Terminal> | null = null;
  let abort: AbortController | null = null;
  let interrupted = false;
  // v7 γ2——关窗中止旗：setActive(false) 在 run 在飞时置位（与 abort 同点）。
  // 消费循环可能因 gen.return() 先到 done 而不走 !active 断流分支，此旗是
  // settle 侧可靠的成因来源（每轮 run 起点复位）。
  let shutdownInterrupted = false;
  // ω99-45: the manual /compact's cancellation controller. Non-null exactly
  // while a compaction is in flight (created in the /compact case, cleared at
  // its settle); interrupt()/setActive(false) abort it alongside the run's
  // own controller. The loop's AUTO compaction needs no twin here — it
  // already rides the run's signal (LoopOptions.signal → tier2Compact).
  let compactionAbort: AbortController | null = null;

  // stop-tree（openwork opencode-interruption 的 wudao 移植）——本 driver 的
  // 停止协调器：一棵前台委派树（任务工具的派生点经 stopTreeBox 登记）+
  // 挂起请求回收簿（parked ask 在停泊时登记）+ submission 的 admission 三
  // 态簿。纯状态机、零 IO：interrupt() 经它「裁谁停、收哪些挂起请求」，
  // 真正的停止臂（denyPendingAsk/abort/gen.return——子级联则由 loop 的工具
  // 批 abort 竞态承担）原样保留，本协调器只是把停止从「只停根」升级成
  // 「停树 + 停干净 + 对账」。不接线宿主（无 stopTreeBox）时树里只有根，
  // 每条停止臂的执行逐字节与旧路径一致。
  const stopTree = new StopCoordinator();
  if (o.stopTreeBox !== undefined) {
    // 武装一次（树跨 run 存续：run N 的 detached 孩子在 run N+1 期间仍该被
    // 停）。属主链凭据 = 派生时刻的 live sessionId——会话中途轮换后旧边自
    // 动校验不过（保守跳过 + warn，绝不误停新会话名下的树）。
    o.stopTreeBox.register = (childId, childSessionId): void => {
      stopTree.registerChild(sessionId, childId, sessionId, childSessionId);
    };
    o.stopTreeBox.settle = (childId): void => {
      stopTree.childSettled(childId);
    };
  }
  // 本轮 run 的 submission id（admission 对账簿的键；run 起点登记，各终局
  // 臂落 accepted/unknown 判定）。
  let stopTreeSubmissionId: string | null = null;
  let stopTreeSubmissionSeq = 0;

  // M49 §4: the session's taint tracker — tool results carrying user-file /
  // MCP bytes get a WeakMap taint bit (never serialized), Pass/Forward
  // re-packaging inherits it, and the sidecar probe reads it.
  const taint = createTaintTracker();
  // ω99-45: the ONE "session settled" predicate (the isIdle() method's body).
  // The run dimensions (model call, busy tools, provider retries) all ride
  // `busy`'s lifetime — modelInFlight/busyTools are kept explicit per the
  // state-bit enumeration; the compaction, queue, and monitor dimensions are
  // the ones the old ad-hoc conditions kept missing.
  const sessionIdle = (): boolean =>
    !busy
    && !modelInFlight
    && live.busyTools.length === 0
    && queueRef.current.length === 0
    && compactionAbort === null
    && (o.monitor?.pending().length ?? 0) === 0;




  // ask 停泊/应答/持久问证台账/run 门/技能注入判定与 /permissions 命令面
  // 逐字搬；族私有停泊状态住 buildPermission 闭包，工厂级状态经
  // PermissionCore 活视图读写同一闭包变量；新文件零模块级可变状态）。
  const permissionCore: PermissionCore = {
    get o() { return o; },
    get sessionId() { return sessionId; },
    get busy() { return busy; },
    get pendingPermission() { return pendingPermission; },
    set pendingPermission(v) { pendingPermission = v; },
    get agentWorkspaceRoot() { return activeSession.agentWorkspaceRoot; },
    get initRun() { return initRun; },
    get planRun() { return planRun; },
    approvalGate,
    powerGuard,
    stopTree,
    sessionStore,
    appendHistory,
    emit,
    notificationHook,
  };
  const {
    askPermission, decideSkillInjection, denyPendingAsk, answerPermission: answerPermissionFn,
    runPermissionGate, permissionsCommand,
  } = buildPermission(permissionCore);

  // M64-A §A: the peer-hold approval dialog. A held inbound message surfaces
  // through the SAME ask seam a tool ask uses (the TUI/web/Slack prompts all
  // render it; headless frontends park it as pendingPermission). The dialog
  // names the sender + preview; an unanswered dialog dies at dialogExpiry
  // (the runtime's timer — a late answer to an expired hold is a no-op). The
  // waiting-for-input notification reuses the permission kind (M63-A seam —
  // no new hook events).
  if (o.peer !== undefined) {
    o.peer.approvalSink.current = async (held): Promise<boolean> => {
      const decision = await askPermission(
        "peer_message",
        { from: held.from, preview: held.preview },
        undefined,
        `peer message from ${held.from} (tier ${held.tier}): ${held.preview}`,
      );
      return decision.behavior === "allow";
    };
  }

  // The run body, started by submit() for a fresh prompt and re-started from
  // the completion seam for each queued follow-up. `plan` (M37 §1) flips this
  // run into plan mode (read-only whitelist + plan stop gate).
  // ω99-286（续，标记见上）— `mode.continueRun` is the 断点续跑 form: the SAME
  // wrapper minus the user turn (no append, no onUserTurn 落盘 — the historical
  // tail user/tool_result IS the model input tail; 不注引导语，前缀字节稳定).
  // 2026-12-25 task-autocomplete（裁定 C）：任务续跑计数 + 本轮是否续跑注入
  // 标（用户自己的新指令/排队 steer 起的 run 重置计数——续跑链只数连续
  // 自动注入段）。CAP 在纯函数侧（core task-continue）。
  let taskContinueCount = 0;
  let taskContinueArmed = false;
  const startRun = (text: string, plan: boolean, images?: readonly ImageBlock[], files?: readonly FileBlock[], mode?: { readonly continueRun?: boolean }): void => {
    // 2026-12-25：用户/排队/调度起的 run 重置续跑链；续跑注入本身不重置。
    if (!taskContinueArmed) taskContinueCount = 0;
    taskContinueArmed = false;
    // #48 (hermes#4 turn-lease slice): the run gate. The RUN is where this
    // process becomes a run-writer for `sessionId` — the cross-process lease
    // must be held before the first model call. Sync fast-path: a session
    // this box already saw refused (a failed resume, a refused run) rejects
    // the submit BEFORE the user message is even built — no write at all.
    const heldNow = sessionLeases?.heldNow(sessionId);
    if (heldNow !== undefined) {
      appendHistory({ kind: "notice", text: `⚠️ 会话 ${sessionId} 正被进程 ${heldNow.pid} 占用 — 该会话已在另一处运行,本次输入未执行` });
      emit();
      return;
    }
    const leaseGate = sessionLeases === undefined ? undefined : sessionLeases.acquire(sessionId);
    busy = true;
    // 121 §4: any run start delivers the budget note itself (onRunStart
    // injects goalBudgetNote while the goal is budget_limited), so the armed
    // salvage round is moot — a user submit or a racing system injection
    // wins the "last answer opportunity" instead, exactly once either way.
    pendingBudgetSalvage = false;
    // 113-B3: a new run ends any parked face (the wake fired, or the user
    // typed — either way the session is being driven again; a re-park below
    // re-arms the face with a fresh attempt).
    parked = null;
    powerGuard.sync(busy && pendingPermission === null);
    interrupted = false;
    shutdownInterrupted = false; // v7 γ2：上一轮的关窗旗不漏进本轮
    // stop-tree：新一轮提交周期——generation 递增；本轮的 submission 登记
    // 进 admission 簿（发出后丢了终态回复的轮，interrupt/错误臂会标成
    // unknown——「响应丢了≠没受理，绝不重放」，openwork 同款纪律）。
    stopTree.beginTurn();
    stopTreeSubmissionId = `submit-${(stopTreeSubmissionSeq += 1)}`;
    stopTree.trackSubmission(stopTreeSubmissionId);
    // M63-C R1 (§2 prompt_id): one id per submitted prompt — the run's
    // hook invocations all carry it through the common stdin fields.
    if (promptIdBox !== undefined) promptIdBox.current = randomUUID();
    // M45 §1.5: the breaker's consecutive-rejection counter is per-RUN state —
    // a fresh submit starts from zero (run end naturally resets it).
    o.sidecar?.resetRun();
    state.status = "running";
    // ω-5a I23: consult the cold-cache predictor BEFORE the user message is
    // pushed (fresh prompts only — startRun is busy-guarded upstream). The
    // consult runs every startRun; the NOTICE is one-shot per session (the
    // mute). Human-facing only — nothing model-visible changes. Kill-switch
    // gated (--no-cold-cache-warning).
    if (!isFeatureAblated("cold-cache-warning") && o.coldCache !== undefined) {
      const cold = o.coldCache.preSend(state.messages.length);
      if (cold !== undefined && !coldCacheWarned) {
        coldCacheWarned = true;
        appendHistory({ kind: "notice", text: `❄️ 缓存可能已冷（${cold.reason}）——约 ${cold.reprocessTokens} token 需重新处理（${cold.confidence}）` }); // ω99-166f-iii: #4（reason/confidence 插值原样）
      }
      // 研究弧A#1（TTL 冷窗免费清理，超越 CC timeBasedMC）：冷预测
      // confidence=expired 且 reason=idle 时，前缀重写已不可避免——此刻
      // 做 tier-0 清除的边际缓存代价为零（debt-free window）。超越点：
      // ①per-provider 政策表（COLD_CACHE_POLICIES 文档化窗口，不硬编码
      // 60min）；②只做 tier-0（清除旧大工具结果，无摘要调用零延迟）；
      // ③每个冷窗一次（idle 后首 run）；④冷转预期收据（notice 带归因）。
      // identity_changed 不触发——那是换模型（旧工具结果可能是新模型
      // 还需要的上下文），与 idle 的「同一对话隔夜回来」语义不同。
      if (
        cold !== undefined && cold.confidence === "expired" && cold.reason === "idle" &&
        !coldWindowCleared && state.messages.length > 0
      ) {
        const cleared = clearTier(state.messages, {
          keepRecent: o.compaction?.keepRecent,
          // 冷窗=免费：缺省 fitsTokens=全清（fits 语义是「estimate 装得下就停」——
          // 设 ∞ 反而零清除，直传缺省才是「清所有够旧的大结果」）。
        });
        if (cleared.cleared > 0) {
          state.messages = cleared.messages;
          coldWindowCleared = true;
          appendHistory({ kind: "notice", text: `❄️ 冷窗免费清理：TTL 已过（idle ${Math.round(cold.idleSeconds / 60)}min），清除 ${cleared.cleared} 条旧工具结果——零边际缓存代价（前缀重写本来就要发生）` });
        }
      }
    }
    // ω99-286（续，标记见上）— 断点续跑模式跳过整个用户回合段：/edit 分支
    // （续跑不是分支事件，arm 留给下一个 plain submit）、user turn 构建与
    // push、夜移 017 落盘（续跑没有新消息——历史尾部的 user/tool_result 已
    // 在盘上，那条「不可再生消息」早已耐久）、记忆召回 / 语言块 / 推理语言块
    // （全是 per-turn 派生，无新 turn 无对象）、history 的 user 行。state
    // 尾部即模型输入尾（字节原样——不注引导语）。run 的其余一切（租约门、
    // busy/状态翻转、缓冲复位、loop、settle/持久）与普通 run 逐字节同路。
    // P2-10 (ω99-286 hoist): a run is a turn — a /rewind turn window closes at
    // its top in BOTH modes (a continue turn starts from the current tail just
    // the same; leaving the window open would mis-scope the next /rewind).
    rewoundCutKey = null;
    if (mode?.continueRun !== true) {
      // M53 §1: an armed /edit branches HERE — cut the active chain back to the
      // edited message's parent (the old turns stay on the tree via the JSONL;
      // the rendered history is rebuilt from the surviving prefix), then link
      // the new user message's parentUuid at the cut so resume walks the branch.
      let branchedThisRun = false;
      if (pendingEditCut !== null) {
        const cut = Math.max(0, Math.min(pendingEditCut, state.messages.length));
        pendingEditCut = null;
        branchedThisRun = true;
        state.messages = state.messages.slice(0, cut);
        history = resumeEntries(state.messages, sessionId);
        historyOut = history;
        resetHistory();
        boardProgress = null;
        planBoard = null;
      }
      // M53 §1: every user message the driver pushes carries its node link —
      // linear turns point at the chain predecessor (identity: uuid when the
      // predecessor has one, else its entry-id fingerprint), a branched turn at
      // the cut point. Persistence-only metadata; provider bytes are unaffected.
      const parentKey = state.messages.length > 0 ? nodeKey(state.messages[state.messages.length - 1] as AgentMessage) : undefined;
      const turnUuid = randomUUID();
      const userTurn: AgentMessage = {
        role: "user",
        content: text,
        uuid: turnUuid,
        ...(parentKey !== undefined ? { parentUuid: parentKey } : {}),
        // M79 §5: durable image refs ride the user turn (never bytes; the
        // provider resolves the transient data URL at request build).
        ...(images !== undefined && images.length > 0 ? { images } : {}),
        // ω99-55: content-addressed file blocks ride the same turn (bytes stay
        // in the store; request build projects handle text).
        ...(files !== undefined && files.length > 0 ? { files } : {}),
      };
      state.messages.push(userTurn);
      // 夜移 017 (#31): the user's turn is durable the moment it exists — a
      // crash mid-run must never lose the one message the user cannot
      // regenerate. Fired before anything else on the path (recall note,
      // transient tails, first model call) so even a crash between here and
      // the model is covered; the identity dedup at onRunComplete keeps the
      // JSONL single-line.
      o.onUserTurn?.(userTurn);
      // M53 review fix: a branch cut changes WHICH chain is active — record it
      // so a restart resumes the branch, never the flattened file.
      if (branchedThisRun) recordActiveBranch(turnUuid);
      // M49 §1: bounded auto-recall rides the run's FIRST model call through
      // the MetaNote queue (projection-only — the conversation stays clean).
      const recallNote = o.memoryRecall?.(text);
      if (recallNote !== undefined) metaNotes.push({ text: recallNote, source: "记忆召回" });
      // M47 §2: the language transient block — appended AFTER the user prompt
      // (turn tail, pure append: every earlier byte keeps its position, so the
      // prefix cache stays warm). It rides state.messages into persistence and
      // the task tool's inheritance check; no history entry (model-facing only).
      const languageBlock = languageBlockFor(text, o.languageBlock ?? languageFold().reply);
      let transientTailUuid = turnUuid;
      if (languageBlock !== undefined) {
        const blockUuid = randomUUID();
        state.messages.push({ role: "user", content: languageBlock, uuid: blockUuid, parentUuid: turnUuid });
        transientTailUuid = blockUuid;
      }
      // 夜移 012: the reasoning-language block rides the same turn tail (pure
      // append after the response block — prefix bytes never move). Same
      // persistence path and the same inheritance scan the task tool reads.
      const reasoningBlock = reasoningBlockFor(text, o.reasoningLanguage ?? languageFold().reasoning);
      if (reasoningBlock !== undefined) {
        state.messages.push({ role: "user", content: reasoningBlock, uuid: randomUUID(), parentUuid: transientTailUuid });
      }
      // M79b: the durable refs ride the HISTORY entry too — the surfaces (web
      // history bubbles) need the pointer to re-render the image; bytes still
      // never enter the log.
      // Plan8.6 —— 念头轮不进对话面：伴侣轮的用户文本是 [脉搏·显化] 内部指令
      //（模型的工作指令，不是人对它说的话）。落进 history 的 user 行会被宠物窗
      // 按问答轮配对成「用户提问」，用户看到的就是自己的念头分析——用户令
      // 09-11「念头不应该输出给我，我只关心最终形成的东西」。会话副作用的
      // 记账面（thoughts/journal/spoken）照旧，只是不进对话投影。
      if (!isCompanionDirectiveText(text)) {
        appendHistory({ kind: "user", text, ...(images !== undefined && images.length > 0 ? { images } : {}), ...(files !== undefined && files.length > 0 ? { files } : {}) });
      }
    }
    live = { ...EMPTY_LIVE, busyTools: [] };
    // ω99-41: epoch reset — buffer and live wipe as a pair (the old text never
    // folds into the new epoch's live; same erasure the live reset performs).
    answerBuf.reset();
    reasoningBuf.reset();
    pendingThinking = undefined;
    // #302: the run-end reasoning slice starts from zero each submit.
    reasoningMark = 0;
    emit();

    void (async () => {
      // #48: the awaited half of the run gate — a fresh refusal (first
      // encounter with a foreign-held session) aborts the run here, before
      // the loop, the model, or any tool side effect. The user message
      // above already landed in THIS driver's history (a single
      // line-atomic append; the run — the thing that corrupts — never
      // starts). The refusal caches in the box, so the NEXT submit refuses
      // synchronously, before even that.
      if (leaseGate !== undefined) {
        // #48: an INFRASTRUCTURE failure (the sessions root is unusable —
        // ENOTDIR on a broken .wudao, EACCES, …) is not a holder conflict:
        // nobody can hold a lease over an unwritable root. Degrade OPEN
        // with one honest notice; letting it reject would kill this run
        // IIFE as an unhandled rejection (the run dies silently, busy
        // never resets). A LIVE foreign holder below stays fail-closed.
        let r: Awaited<ReturnType<SessionLeaseBox["acquire"]>> | undefined;
        try {
          r = await leaseGate;
        } catch (err) {
          appendHistory({ kind: "notice", text: `⚠️ 会话租约不可用（${err instanceof Error ? err.message : String(err)}）— 本次运行无跨进程占用保护` });
          emit();
        }
        if (r !== undefined && !r.ok) {
          appendHistory({ kind: "notice", text: `⚠️ 会话 ${sessionId} 正被进程 ${r.holder.pid} 占用 — 该会话已在另一处运行,本次输入未执行` });
          state.status = "idle";
          busy = false;
          powerGuard.sync(busy && pendingPermission === null);
          emit();
          return;
        }
      }
      // 内核架构弧 P3：权限 run 门（canUseTool 组装）外提 driver/permission.ts（纯搬家）。
      const gate = runPermissionGate(plan);

      // Per-run AbortController: the signal travels into the loop → provider
      // fetches and tool races, so interrupt() settles hung calls in
      // milliseconds (gen.return alone waits out the current await).
      const ac = new AbortController();
      abort = ac;
      // 124b 项 1：本 run 的流抢占通道——用户 busy-submit 即时中断在飞模型
      // 流（Esc 的运行中止语义不变；两路 signal 在 loop 内合成）。工具执
      // 行与压缩不接该通道：抢占永不打断它们。
      const preemptChannel = createStreamPreemptChannel();
      streamPreemptRef.current = preemptChannel;
      // 内核架构弧 P3：steering take（run 内轮界排空）外提 driver/lanes.ts（纯搬家）。
      // 调研引入弧 R3：peekNext 同缝带出（用户队首的非破坏性窥视——loop 的
      // 出口边界规则据此持留用户转向，见 lanes.ts peekNext 注释）。
      // 前缀账本声明戳：run 内轮界排空的 steering 注入改写消息前缀——
      // 每次实际取到文本即声明（未取到不声明）。
      const rawSteerTake = makeSteeringTake();
      const take = (): string | undefined => {
        const t = rawSteerTake();
        if (t !== undefined) o.prefixLedger?.declare("steering_inject");
        return t;
      };
      // 二审修正 D：运行边界设盒——主车道 run 启动即设流键（loop 内所有
      // 未打 querySource 的调用自然继承）。
      o.prefixLedger?.beginStream("main");
      // M61 §3: the goal evaluator composes at the STOP hook position — the
      // user-configured hook runs FIRST (its block wins), then the goal's.
      // M63-C §3: the skill-position overlay composes over the configured
      // hooks (its onRunStop, if any, runs before the goal's evaluator).
      const overlayStop = (state: AgentState): Promise<import("@wudao-org/core").StopHookDecision> => {
        const base = skillHooksCompiled?.onRunStop;
        if (base === undefined) return Promise.resolve("allow");
        return (async () => {
          try {
            const d = await base(state);
            if (typeof d === "object") return d;
            return "allow";
          } catch {
            return "allow";
          }
        })();
      };
      const composedStop = goalController !== undefined
        ? async (state: AgentState): Promise<import("@wudao-org/core").StopHookDecision> => {
            let user: import("@wudao-org/core").StopHookDecision = "allow";
            try { user = (await o.hooks?.onRunStop?.(state)) ?? "allow"; } catch { user = "allow"; }
            if (typeof user === "object") return user; // both shapes block
            const overlaid = await overlayStop(state);
            if (typeof overlaid === "object") return overlaid;
            return goalController.onStop(state);
          }
        : o.hooks?.onRunStop !== undefined || skillHooksCompiled?.onRunStop !== undefined
          ? async (state: AgentState): Promise<import("@wudao-org/core").StopHookDecision> => {
              try {
                const d = await o.hooks?.onRunStop?.(state);
                if (typeof d === "object") return d;
              } catch {
                /* degrade to the overlay */
              }
              return overlayStop(state);
            }
          : undefined;
      // ω-2b (I2-a): the CLI-built retention exclude set — every tool that
      // declared compactionExempt keeps its old results through the cheap
      // compaction tiers. Computed once per run from the CURRENT tool set.
      const retention = compactionRetentionFor(o.tools);
      // ω-1b: the loop-level generic large-result backstop. The spill anchor
      // follows o.workspaceRoot — the SESSION anchor the store/spill/settings
      // writes already read (NOT activeSession.agentWorkspaceRoot, which the B2 switch can
      // move mid-session). Absent anchor → backstop off (resolver contract).
      const genericShaping = resolveGenericShapingRuntime(
        o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao", "spill", sessionId) : undefined,
        process.env,
      );
      // ω99-4c: lint/test 反射回路 — edit/write 落盘后自动 lint、run 收尾自动
      // test，失败输出回喂模型。进程级单例（boot root 冻结）；未配置 reflect
      // 节 = undefined = hooks 原样（字节零变化）。
      const reflect = o.workspaceRoot !== undefined ? await reflectRuntimeFor(o.workspaceRoot) : undefined;
      // ω99-7: auto-refine 触发层 — 进程级单例；未配置 refine.auto（默认
      // OFF）= undefined = hooks 原样。receipt 走 history notice（不注入对话）。
      const autoRefine = o.workspaceRoot !== undefined
        ? await refineAutoRuntimeFor(o.workspaceRoot, { onNotice: (text) => { appendHistory({ kind: "notice", text }); } })
        : undefined;
      // ω99-319: run 级命令足迹队列（sideTurns 同族纪律）——withCommandFootprint
      // observer 在 hooks 链收，settle 缝消费（changes[].cmd merge +
      // command_footprint 泛型条目 + 快照目录播种）。run 结束即弃（跨 run 零
      // 串扰——每条足迹的归因窗口只在各自命令的 pre/post 配对里）。
      const cmdFootprints: CommandFootprint[] = [];
      // 137：会话身份下发探针（监督者按会话归并事件）。
      let catalogBoundary = true;
      const run = runAgentLoop(state, o.model, {
        sessionId,
        maxTurns: o.maxTurns,
        // 2026-12-03 §2.3（db52dc13 移植）：pet 车道的上下文合成投影直通（缺省 undefined =
        // 直通——主会话字节零变化；core 只在 buildModelInput 缝应用）。
        ...(o.messagesProjection !== undefined ? { messagesProjection: o.messagesProjection } : {}),
        // ω-long-2 (用户令 2026-11-05「希望可以无限跑下去，可以无限重置而
        // 不会退出」): 切片续跑接线。此前 core 的弧 C 续跑从未被 CLI 装备
        // ——maxTurns 是纯终点，200 轮一到整个 run 直接死。装备后到达上限
        // 只重置预算窗续跑；maxSlices 是「一个 run 允许几次重置」，缺省
        // 无限（Infinity）⇒ 真正跑不完的任务可以一直跑。
        // 停止出口仍然存在且必须存在：模型自己 end_turn（收工）即停；
        // 用户 abort / steer 接管即停；预算（sessionBudget/maxRunMs）耗尽
        // 即停。切片只是「撞轮次上限」不再等于「死」。
        ...(o.maxSlices !== undefined && o.maxSlices > 0
          ? { continuation: { sessionId, maxSlices: o.maxSlices } }
          : {}),
        // 取证弧 0921（polyglot 三败题根因）: the output-limit ladder ran
        // nudge-only in the product path — escalateTo existed in core, was
        // passed by nothing, so a length-stop retried at the SAME 4096 cap
        // until exhaustion. Supply the profile's continuation tier (undefined
        // on unpinned providers ≡ the absent-object default: nudges, no
        // escalation — byte-identical). Cap-raising fires only on cap-free
        // requests (admission clips keep ownership).
        outputLimitRecovery: {
          // 0.5.7 — 分级阶梯优先（GLM: 48k→64k→96k→128k），单档兜底。
          ...(providerPort().outputEscalationLadderFor(activeSession.modelLive.provider) !== undefined
            ? { ladder: providerPort().outputEscalationLadderFor(activeSession.modelLive.provider) }
            : { escalateTo: providerPort().outputLimitEscalateFor(activeSession.modelLive.provider) }),
        },
        gates: plan ? { ...(o.gates ?? {}), plan: true } : o.gates,
        // M53 §5: the --no-loop-safety ablation seam (core stays env-free).
        ...(isFeatureAblated("loop-safety") ? { loopSafety: false } : {}),
        ...(genericShaping !== undefined ? { genericResultShaping: genericShaping } : {}),
        // ω-4b: the reflection fork arms at second loop verdicts (core
        // default OFF — the CLI wiring is the opt-in layer); the
        // --no-loop-reflection ablation keeps it off.
        ...(isFeatureAblated("loop-reflection") ? {} : { reflection: {} }),
        canUseTool: gate,
        // M62 §7: compaction === undefined (autoCompactEnabled:false from the
        // frontends) reaches the loop as NO compaction — the old spread of
        // `...undefined` would have silently re-armed it with the default
        // window.
        ...(o.compaction !== undefined
          ? {
              compaction: {
                ...o.compaction,
                // 三文件 spec §4.2: the session-level no-progress box (see
                // compactionNoProgress above) — cross-run by construction.
                noProgressGuard: compactionNoProgress,
                // 借鉴弧 B1：压缩经济学定价（catalog > env > 缺省；显式值优先）。
                ...(o.compaction.cachePricing === undefined ? { cachePricing: resolveSessionCachePricing(activeSession.modelLive.provider, activeSession.modelLive.model ?? o.model.modelId) } : {}),
                classifySkillRead: createSkillReadClassifier(o.skills ?? []),
                // 调研引入弧 A3 (prime #3685 形): 压缩时刻的未完成工作快照 —
                //  运行中子代理（registry）+ 后台化工具任务（detach lane）+
                //  存活持久 shell（prime #3640：id=shell id 即压缩后的恢复
                //  指针，note=command 截断）。空清单字节不变（renderOutstandingWork
                //  的 no-op 契约）。
                outstandingWork: () => {
                  const items: import("@wudao-org/core").OutstandingWorkItem[] = [];
                  for (const s of o.agentsRegistry?.status() ?? []) {
                    if (s.status === "queued" || s.status === "running") {
                      items.push({ kind: "subagent", id: s.id, note: `${s.status} agent` });
                    }
                  }
                  for (const t of detachLane.runningSnapshot()) {
                    items.push({ kind: "background_bash", id: t.toolName, note: truncate(t.summary, 60) });
                  }
                  // 持久 bash：本进程所有、仍在跑的 shell 才计（跨进程/重启
                  // 遗留的不归本 run——压缩摘要只列还挂得住恢复指针的工作）。
                  for (const s of (o.workspaceRoot !== undefined
                    ? persistentShellRuntime(o.workspaceRoot).outstanding()
                    : [])) {
                    items.push({ kind: "background_bash", id: s.id, note: truncate(s.command, 60) });
                  }
                  return items;
                },
                // ω-2b (I2-a): the retention exclude set (see `retention`
                // above — undefined = no exempt tool, status-quo options).
                ...(retention !== undefined ? { retention } : {}),
                // M58 §C#2: the standing rider reaches the loop's own compactions
                // (an explicit caller-provided compactInstructions still wins).
                ...(o.compaction.compactInstructions === undefined && compactInstructionsRider !== undefined
                  ? { compactInstructions: compactInstructionsRider }
                  : {}),
                // M58 §C#12: the session's CURRENT reasoning_effort rides every
                // tier-2 summary request (read at run start — settled /model //effort
                // switches count; an explicit caller value wins, same rule as the
                // rider).
                // ω99-245: #9 — THIS read is the effort window PIN (codex
                // session/reasoning_effort.rs 四转移的本地形态): ①变更=轮界
                // 事件（运行中 /effort 只停泊 pendingModelApply，收束才落地）；
                // ②本 read = 采样建 pin——run 内 activeSession.modelLive 不再变，采样与压缩
                // 共用同一快照；③压缩只读快照绝不写状态（摘要失败走静态回退，
                // pin 与停泊双存活——R4 失败路径钉）；④收束落地后下一 run 重
                // 读 = 重建基线。空闲 /compact 读 live 值是正确面：无采样窗口
                // 打开，用户最新意图即基线（裁定见 omega99-245 报告 §一）。
                ...(o.compaction.reasoningEffort === undefined && activeSession.modelLive.effort !== undefined && activeSession.modelLive.effort !== ""
                  ? { reasoningEffort: activeSession.modelLive.effort }
                  : {}),
                // 125 项 1（codex 窗口链）: the rotation identity — read at run
                // start (baseWindowCount = boundaries landed so far, this
                // process's or rebuilt from the entries at boot/resume); the
                // loop advances the index per in-run boundary. sessionKey =
                // the session id's short prefix (the chain is unique within
                // one session as sessionKey#N — no separate UUID needed).
                windowIdentity: {
                  sessionKey: sessionId.slice(0, 8),
                  baseWindowCount: windowBoundaryCount,
                },
                // 125 项 2（codex WorldState 差分）: the diff baseline (the
                // last boundary's snapshot; absent on a never-compacted
                // session → the first rotation injects no diff) + the
                // extractor the loop calls at each rotation. In-run chaining
                // is the loop's own (the second compaction diffs against the
                // first's snapshot, not this stale baseline).
                worldState: {
                  ...(lastWorldSnapshot !== undefined ? { previous: lastWorldSnapshot } : {}),
                  snapshot: worldStateSnapshot,
                },
              },
            }
          : {}),
        // 125 项 1：模型侧轮转端口——宿主盒（工具读同一实例）+ 会话已用额度
        // （boot 重放 + 本引擎事件自增；loop 在运行期装实现）。压缩关或盒缺
        // 席 = 不装（new_context 工具 fail-closed 或根本未注册）。
        ...(o.compaction !== undefined && o.contextRotationBox !== undefined
          ? { contextRotation: { port: o.contextRotationBox, rotationsUsed: agentRotationsUsed } }
          : {}),
        // ω99-53: the same CURRENT effort as the trail — every pushed
        // assistant message this run (final + interrupted partials) carries
        // it as persistence-only metadata, so cache-report can attribute an
        // effort-switch cold turn later. Same read-at-run-start rule and
        // same guard as the compaction thread above (empty = unset).
        ...(activeSession.modelLive.effort !== undefined && activeSession.modelLive.effort !== ""
          ? { effortSent: activeSession.modelLive.effort }
          : {}),
        signal: ac.signal,
        // M63-C §3: the skill-position overlay composes OVER the configured
        // hooks for every run (armed at /skill invocation).
        hooks: (() => {
          const base = skillHooksCompiled !== undefined ? composeAgentHooks(o.hooks, skillHooksCompiled) : o.hooks;
          const withStop = composedStop !== undefined ? { ...base, onRunStop: composedStop } : base;
          // ω99-4c: reflect composes INNERMOST (last-consulted) — a
          // user/skill/goal stop decision outranks the reflection's block.
          // ω99-7: auto-refine composes OUTERMOST as a pure OBSERVER — the
          // chain above decides the stop; a refine may only follow a stop.
          // ω99-314: 快照写前捕获再叠一层 observe-only（先捕获后委托，永不
          // block/改写）——onPreToolUse 在 canUseTool 之前跑，bypass/auto 模式
          // 下捕获同样在场。路径按 LIVE agent root 解析（工具写哪照哪）。
          const reflected = observeAutoRefineOnHooks(composeReflectHooks(withStop, reflect), autoRefine, () => o.model);
          const captured = withSnapshotCapture(reflected, o.snapshots, () => o.agentRootBox?.current ?? o.workspaceRoot);
          // ω99-319: 命令足迹 observer 叠最外层（observe-only：shell 前后配对
          // 扫描，永不 block/改写；非 shell 零扫描零成本；after 内容播种走
          // 314 快照仓）。emit 进本 run 的 cmdFootprints 队列——M24：全程旁路
          // 模型可见面，产出只走 settle 的 appendEntries。
          return withCommandFootprint(captured, {
            ...(o.snapshots !== undefined ? { store: o.snapshots } : {}),
            liveRoot: () => o.agentRootBox?.current ?? o.workspaceRoot,
            emit: (fp) => { cmdFootprints.push(fp); },
          });
        })(),
        steering: { take, peekNext: makeSteeringPeek() },
        // 124b 项 1：流抢占通道（见 streamPreemptRef 的注释）——loop 拿它
        // 给每次模型调用换新 signal；AbortError 归类出抢占时被弃 partial
        // 走旁路审计（stream_preempted 事件），循环立即续跑注入新指令。
        streamPreempt: preemptChannel,
        // 弧 δ — the loop seam (TDZ discipline same as onToolUpdate: the
        // callback only fires after toolMeta exists).
        toolDetach: detachLane.loopOptions.toolDetach,
        onDetachedCall: (d) => {
          detachLane.register(d, toolMeta.get(d.call.id)?.summary ?? "");
        },
        // ω99-63: the run's identified-delta consumer — the loop enriches
        // every delta with its call's identity (core invariant, the ONE
        // execution point), so the driver only routes: match the busyTools
        // row by callId and fold a per-call bounded tail (append concatenates,
        // snapshot replaces the whole view; both clip to the LAST cap chars —
        // the row payload is O(1) bounded, LiveState never grows unbounded).
        // The field is assigned ON THE ELEMENT, never a rebuilt { ...t, tail }
        // — the finished/abort paths remove busy rows by OBJECT IDENTITY (the
        // setGating abort-review I1 rule); only the container refreshes, like
        // every other busyTools write. emit() fires per delta: the tool-side
        // publisher (ω99-49 AdaptivePublisher) already rate-limits the stream,
        // and getStatus() only refreshes through emit — the per-beat tail must
        // land in the snapshot immediately.
        onToolUpdate: (delta) => {
          const row = busyEntries.get(delta.toolCallId);
          if (row === undefined) return; // no busy row (finished/denied) — nothing to show
          const next = delta.kind === "append" ? (row.tail ?? "") + delta.text : delta.text;
          row.tail = next.length > BUSY_TAIL_CAP_CHARS ? truncateTailSafe(next, BUSY_TAIL_CAP_CHARS) : next;
          live = { ...live, busyTools: [...live.busyTools] };
          emit();
        },
        // ω99-68 (ω99-48 停泊债的 CLI 接线): the failed-attempt settlement
        // seam — when a streaming attempt dies mid-flight (non-abort), core
        // hands the COMPLETE log-only assistant_attempt entry HERE (the call
        // awaited before the rethrow, isolated by its own safeCall). The
        // driver owns the injected session store, so this is a verbatim
        // pass-through onto the M35 §2 generic lane: no field added, dropped,
        // or rewritten, no buildXxxEntry helper — the entry is not a message
        // and never re-enters the model-visible history (load() filters
        // generic entries). Threaded only when a store was supplied; abort
        // paths never fire it (core guards — the 夜移 001 interrupted twin
        // keeps its bytes instead). sessionId is read at call time (the
        // goalController appendEntry idiom), so a mid-run session rotation
        // still writes to the live id.
        ...(sessionStore !== undefined
          ? {
              appendAttemptEntry: (entry: Parameters<NonNullable<LoopOptions["appendAttemptEntry"]>>[0]) =>
                sessionStore.appendEntry(sessionId, entry),
            }
          : {}),
        // M62 §1: path-gated context rules (absent when the workspace has none).
        ...(o.contextRules !== undefined ? { contextRules: o.contextRules } : {}),
        // M32: external changes surface as <file_changed> MetaNotes riding the
        // last tool_result tail (projection-only — history stays clean).
        // 141 #2：复用 D15 同族轮界 note 缝，在压缩后、首个 assistant
        // step 前追加持久帧；轮内磁盘变化留到下一用户轮，system 永不重建。
        beforeModelCall: async () => {
          await prober?.probe();
          if (!catalogBoundary) return;
          catalogBoundary = false;
          if (o.workspaceRoot !== undefined) {
            const fresh = await refreshLiveSkillsAt(activeSession.agentWorkspaceRoot ?? o.workspaceRoot,
              o.configChangeSkills === undefined ? undefined : () => o.configChangeSkills!.decide("skills", o.configChangeSkills!.path));
            if (fresh !== undefined) o = { ...o, skills: fresh };
          }
          if (reconcileSkillCatalog(state, o.skills ?? [])) {
            o.prefixLedger?.declare("prompt_tail_append");
          }
        },
        // 0.3.10：take() 记录被消费注记的来源——与 loop 合并后的 meta_note
        // 事件按批配对（事件到达时 splice 收割；单线程下 take 与 yield 间
        // 无交错）。返回类型仍是 string（loop 缝零改动）。
        metaNotes: {
          take: () => {
            const note = metaNotes.shift();
            if (note !== undefined) takenNoteSources.push(note.source);
            return note?.text;
          },
        },
        // 夜移 003（codex time_reminder）：周期性当前时间 grounding——run 首
        // 轮必注入、其后墙钟漂移 ≥30min 再注入；走 MetaNote 投影（前缀缓存
        // 安全、不落盘）。纯模型侧信息，人类侧 notice 过滤（见 meta_note）。
        timeReminder: { intervalMs: 30 * 60_000 },
        // 调研 139 D15（deepseek ad9c7144d2）：todo 板 stale 清单和解提醒——
        // 板上有 open 项且距上次板变更 ≥10 个 assistant 轮、距上次提醒 ≥5 个
        // assistant 轮时，经同一轮水位线 note 发射面注入有界摘录（open 项
        // ≤10 行）+ 和解指令（更新状态或清板）。节拍锚从消息链推（resume
        // 自动重建）；净板/无板/todo_write 不在活动工具集 → 零提醒零开销；
        // 投影-only，前缀与转录零接触。子 agent 经 loopOptions 展开继承，
        // 无 todo_write 的子集自动静默（工具在场门）。
        todoStale: { intervalTurns: DEFAULT_TODO_STALE_INTERVAL_TURNS, cooldownTurns: DEFAULT_TODO_STALE_COOLDOWN_TURNS },
        // ω-long-1 (114 §4.2-3, P5e 截止盲视 4/7 真实超时): turn-budget
        // watermark — the model learns how many turns of the current slice
        // remain at the 50%/20% milestones, so it can stop opening new
        // fronts while a pace change is still possible. The fuses
        // (maxTurns/maxRunMs) are silent until they kill and sessionBudget
        // watches TOKENS, not turns; this is the missing third signal.
        turnBudget: true,
        // 夜移 035 (codex turn_timing): the run's phase recorder, threaded
        // verbatim (consumer-owned — created before the run, completed+read
        // at the consumer's settle; complete is idempotent).
        ...(o.turnProfile !== undefined ? { turnProfile: o.turnProfile } : {}),
        // 波次 8 #45 (dsh #17): pre-dispatch durability barrier — threaded
        // straight through when the frontend supplies one.
        ...(o.onBeforeToolDispatch !== undefined ? { onBeforeToolDispatch: o.onBeforeToolDispatch } : {}),
        // 夜移 036: the driver owns the session-lifetime budget; the loop
        // pairs it with the root threadId (runSubagent rebinds per child).
        ...(o.sessionBudget !== undefined
          ? { sessionBudget: { budget: o.sessionBudget, threadId: "root" } }
          : {}),
      });

      // 135 — 可观测投影：缺省不启用。WUDAO_OTEL_ENDPOINT 未设时
      // createOtlpExporterFromEnv 返回 null，observeRun(undefined) 原样返回
      // 内层 generator（同一引用）——开关闭合时连包装层都不存在（字节零影响）。
      // 开启时：每次 run 结算出一棵 span 树，异步批量发出，失败静默。
      {
        const exporter = createOtlpExporterFromEnv();
        const tracingEnv = process.env["WUDAO_OTEL_CONTENT"];
        const contentMode = tracingEnv === "off" || tracingEnv === "full" ? tracingEnv : "hash";
        gen = exporter === null
          ? run
          : observeRun(run, {
              sessionId,
              contentMode,
              homeDir: process.env["HOME"],
              onSettled: (traceRun) => {
                try {
                  exporter.enqueue(traceRun);
                } catch {
                  /* 导出永不打断运行 */
                }
              },
            });
      }

      // M25 §A5: context watermark refresh — same occupancy measure the loop's
      // compaction trigger uses (max(estimate, last real prompt usage)), so
      // the status bar never disagrees with the compactor about "nearly full".
      // M51 §4 (A8): after a compaction the window is UNKNOWN until the next
      // real usage — keep `used: null` (the bar shows `ctx …/M`) instead of
      // repainting a stale estimate over the rewritten history.
      const updateCtxTokens = (fromUsage = false): void => {
        const window = o.compaction?.contextWindowTokens ?? 64_000;
        if (ctxUnknown && !fromUsage) {
          ctxTokens = { used: null, window, nearLimit: false };
          emit();
          return;
        }
        if (fromUsage) ctxUnknown = false;
        const toolDefs = state.tools.map(toModelToolDefinition);
        const used = Math.max(
          estimateTokens(state.systemPrompt, toolDefs, state.messages),
          lastPromptTokens,
        );
        ctxTokens = { used, window, nearLimit: used >= 0.8 * window };
        emit();
      };

      // Identity-keyed bookkeeping: started events stash name+summary keyed by
      // toolCallId (never leaked into public types); finished events build the
      // history entry from that stash. A diffShown flag marks calls whose diff
      // entry already landed in history at started — write_file overwrites
      // (existing file → new content) and every edit — so failures can be
      // surfaced at completion.
      const toolMeta = new Map<string, { name: string; summary: string; diffShown?: boolean }>();
      const busyEntries = new Map<string, { name: string; summary: string; callId?: string; tail?: string }>();
      // ω99-79: arm the subagent box for THIS run — the task tool's
      // loopOptions forward every child's identified delta (core ω99-76,
      // `sub:<childIdentity>:<rawId>`) onto box.sink. Rows key on the
      // childIdentity SEGMENT, never the full namespaced id: a child
      // switching raw tools (call_0 → call_1) keeps ONE row, its summary
      // tracking the latest toolName and its tail showing the latest tool's
      // bounded end. The row builds LAZILY on first delta (children never
      // produce a tool_call_started in the parent stream); the tail follows
      // the parent sink's exact discipline (append concatenates, snapshot
      // replaces, both clip to the LAST BUSY_TAIL_CAP_CHARS; the field lands
      // ON THE ELEMENT, only the container refreshes — the object-identity
      // removal rule). The sub: guard keeps this sink child-only: a
      // parent-shaped id is the loopOptions sink's traffic above, untouched.
      if (o.subagentUpdateBox !== undefined) {
        o.subagentUpdateBox.sink = (delta: IdentifiedOutputDelta): void => {
          if (!delta.toolCallId.startsWith("sub:")) return;
          const childIdentity = delta.toolCallId.split(":")[1];
          if (childIdentity === undefined || childIdentity === "") return;
          let row = busyEntries.get(childIdentity);
          if (row === undefined) {
            row = { name: "subagent", summary: delta.toolName, callId: childIdentity };
            busyEntries.set(childIdentity, row);
            live = { ...live, busyTools: [...live.busyTools, row] };
          }
          row.summary = delta.toolName;
          const next = delta.kind === "append" ? (row.tail ?? "") + delta.text : delta.text;
          row.tail = next.length > BUSY_TAIL_CAP_CHARS ? truncateTailSafe(next, BUSY_TAIL_CAP_CHARS) : next;
          live = { ...live, busyTools: [...live.busyTools] };
          emit();
        };
      }
      // ω99-86 (53 停泊债清偿): arm the live-effort box for THIS run — the
      // task tool's spawn site reads box.get() so every child dispatched
      // inside the run carries the SAME current effort level this run's own
      // requests/trail carry (activeSession.modelLive.effort, read through the closure at
      // spawn time — a mid-run setter change stays live for later spawns of
      // the same run, exactly like the loopOptions seam above). Cleared at
      // the run's finally seam (below) so an idle-period spawn reads an
      // unarmed slot — the documented 79-style degradation.
      if (o.effortLiveBox !== undefined) {
        o.effortLiveBox.get = () => activeSession.modelLive.effort;
      }
      // M49 §2: the run's review trigger facts — tool-call count and success
      // (interrupted / aborted / errored runs never spawn a review).
      let runToolCalls = 0;
      // ω99-315: the run's 断流重连 counter — only the idle class (a hung
      // connection the providers' dual-tier watchdog killed), folded into the
      // settle stats receipt. Network-class recoveries deliberately don't
      // count (they're ordinary transport retries, not watchdog kills).
      let runIdleReconnects = 0;
      // 借鉴弧 B1：本 run 的存量缓存债（最新经济学回执，run-stats 面）。
      let runCacheDebtTokens = 0;
      // ω99-320: the run's soft-idle-warn counter — the soft tier's pure
      // callback (315) finally surfaces: every warn of every stream this run
      // fired (multiple model calls accrue; the semantics are「本 run 所有流
      // 的所有软警告之和」, 如实不夸大——不是 N 次断流). The FIRST warn also
      // lands ONE gentle live notice (「还活着」——90s 静默期用户不再误判死机);
      // later warns count silently (notify 刷屏比静默更糟). Listener cleared
      // at the run's settle seam (迟来回调写不进下一个 run). Pure bypass: the
      // callback object never enters ModelInput/request bytes (M24).
      let softIdleWarns = 0;
      let softWarnNoticeSent = false;
      o.softWarnSlot?.setListener(() => {
        softIdleWarns += 1;
        if (softWarnNoticeSent) return;
        softWarnNoticeSent = true;
        appendHistory({ kind: "notice", text: SOFT_IDLE_WARN_NOTICE });
      });
      // 0.3.15（用户需求：执行耗时可见）：本 run 的墙钟记账。runStartMs 打在
      // run 体入口；llmMs 折算每条 usage 行的 durationMs（reflection/evaluator
      // 分叉也是真实模型耗时，计入），null = 尚无任何行上报（脚本模型——
      // 模型段按 omit-never-null 整体省略，不拿 0 冒充）；toolMs 折算每个
      // finished 调用的 I21 durationMs；lastCallMs 只跟 answering 模型自己的
      // 行（最终回复的自身生成耗时，落在 assistant 条目上）。
      const runStartMs = performance.now();
      // ω99-249: the goal's TURN-BOUNDARY injection — the short <goal_context>
      // status line rides the SAME MetaNote queue 233's mode steering uses
      // (drained by the loop's first model call, projected as a tail-side
      // suffix onto the last tool_result or a trailing user message; never
      // persisted, never in the system prompt — M24 prefix bytes zero-cost).
      // onRunStart also reconciles the ledger 随动 and materializes the goal
      // for a newly-claimed budgeted task; undefined = no goal, zero noise.
      const goalLine = goalRuntime?.onRunStart();
      if (goalLine !== undefined) metaNotes.push({ text: goalLine, source: "目标" });
      // ω99-249: the run's SPLIT usage accumulator — folded into the goal at
      // settle (input=promptTokens, output=completionTokens; every loop usage
      // row counts — the /goal --budget ω99-8b partition: subagent/evaluator
      // calls never reach the loop's usage events, so no extra filter here).
      const runGoalUsage = { input: 0, output: 0 };
      // 夜移 032: the run's net-change ledger starts empty — the previous
      // run's result is NOT carried over (its bytes are the new baseline).
      o.turnDiff?.resetRun();
      let llmMs: number | null = null;
      let toolMs = 0;
      let lastCallMs: number | undefined;
      let runOk = true;
      // v7 γ2——本轮的终态成因（取消/中止留名）：interrupted=true ⇒ user-abort
      // （该旗只有 interrupt() 置位）；detached/shutdownInterrupted/!active ⇒
      // shutdown（前端卸载/关窗的三条落点：事件断流、setActive 置旗、abort
      // 形 throw）；abort 形结束皆非 ⇒ null（成因不可知——绝不臆造，回执维
      // 持无括注旧形）。
      let runEndCause: RunEndCause | null = null;
      // v7 γ2——事件循环因 !active 断流（无 terminal 的中止）：见消费循环的
      // detach 分支。完成形 terminal 不置位（完成了就是完成了，不因事后的
      // deactivate 被改记成中止）。
      let detached = false;
      // v7 γ3——本轮实际服务模型回执：answering usage 行的 fallbackModel/
      // fallbackFrom 标注（M62 §7），最后一次换腿作答胜出（多轮回合的收尾
      // 调用是「本轮由谁答」）。主模型作答=undefined（omit-when-no-fallback，
      // 零噪音）。reflection 行不算（旁路判定不是作答）。
      let runServedBy: { readonly model: string; readonly from?: string } | undefined;
      // M61 §3: the settled terminal, visible to the finally seam (the goal
      // stall guard keys on stopBlockCapped).
      let settledTerminal: Terminal | undefined;
      // ω-4b: the fork's usage row (reflectionTokens-stamped) — parked here
      // so the reflection_fork event can stitch it into its session entry
      // (core emits the usage event immediately before reflection_fork).
      let lastReflectionUsage: import("@wudao-org/core").ModelUsage | undefined;

      // OOM fix: coalesce delta-driven status emissions. Deltas still
      // accumulate IN FULL — into the ω99-41 chunk buffers, folded into `live`
      // at the emit/materialize seam — and only emit() (the snapshot rebuild +
      // subscriber/render fan-out) is rate-limited to one per window, with a
      // trailing flush at the next non-delta event or run end so no state is
      // ever lost. At streaming rates a per-delta emit re-renders the TUI per
      // token and churns O(n²) accumulated-prefix strings through ink's render
      // caches.
      let deltaEmitTimer: ReturnType<typeof setTimeout> | null = null;
      const flushDeltaEmit = (): void => {
        if (deltaEmitTimer === null) return;
        clearTimeout(deltaEmitTimer);
        deltaEmitTimer = null;
        emit();
      };
      const scheduleDeltaEmit = (): void => {
        if (deltaEmitTimer !== null) return;
        deltaEmitTimer = setTimeout(() => {
          deltaEmitTimer = null;
          emit();
        }, DELTA_EMIT_INTERVAL_MS);
        deltaEmitTimer.unref?.();
      };

      // abort-honesty: a tool still in flight when the run aborts never gets
      // its tool_call_finished (core skips race-lost calls), so its outcome is
      // UNKNOWN — the write may or may not have landed. Mirror the C7-B
      // failure-entry form (kind:"error", same fields) so history never reads
      // as a silent success. Scans live.busyTools — the in-flight set, pruned
      // at tool_call_finished — NOT busyEntries, which retains every started
      // call for the whole run (finished ones included). One-shot flag: the
      // aborted-terminal path and the abort-shaped-throw path below are
      // structurally exclusive, but a settle that re-enters the catch (e.g. a
      // throwing history listener mid-append) must not duplicate entries.
      let abortOutcomeEntriesDone = false;
      const appendAbortOutcomeEntries = (): void => {
        if (abortOutcomeEntriesDone) return;
        abortOutcomeEntriesDone = true;
        for (const busy of live.busyTools) {
          appendHistory({
            kind: "error",
            text: `${busy.name} 失败：运行已中断——结果未知，请在磁盘核验`, // ω99-166c-i: #2 特款（无 ⚠️；interrupted 子句 em-dash→中文破折号；busy.name 插值原样）。
          });
        }
      };

      // Plan8 T3 — companion turn 认定 + 工具面交换（repl runTurn 范式移植）。
      // 落位纪律：claim 放 run IIFE 内、try 的紧前——lease 拒绝等早退路径在 claim
      // 之前（run 不真起就不认领，在途位永不悬挂）；claim 到 try 之间零语句
      // （无抛错窗），try 内三条收口路径（正常/中断/出错）都达下面的 finally
      // 恢复。换面是 run 内交换：state.tools 换成白名单只读面（保序），备份在
      // 闭包里，finally 位原样恢复——早于一切 settle 读者（持久化/复审 fork/
      // 下一轮 startRun 的备份面）。M24 代价声明：companion turn 前后各断一次
      // tool 列表前缀（全量→过滤→全量）——心跳有日预算封顶，断裂是低频事件。
      const companionTurn = companionTurnGate.claim(text);
      companionTurnInFlight = companionTurn; // Plan8.6：中途分段落条面读它（finally 复位）
      if (companionTurn) companionYield.reArm(); // 新陪伴轮成轮 → 让位闩重新武装（每轮恰好一次让位机会）
      const companionToolsBackup = state.tools;
      if (companionTurn) state.tools = filterCompanionTurnTools(state.tools);

      try {
        // Manual next() loop (not for-await): the generator's return value —
        // the Terminal — carries the "aborted" reason the bookkeeping below
        // keys off; for-await would discard it.
        let terminal: Terminal | undefined;
        for (;;) {
          const r = await run.next();
          if (r.done) {
            terminal = r.value;
            settledTerminal = terminal;
            break;
          }
          const ev = r.value;
          for (const cb of [...eventListeners]) cb(ev);
          o.onEvent?.(ev);
          if (!active) {
            // detached: stop consuming events (close like for-await would)
            // v7 γ2 — detach 是一种「中止」：没有 terminal 的断流，之前
            // 静默走完成结算（无回执、无孤儿修复）。置 detached 旗让下面的
            // interrupted 结算分支接管（关窗成因的回执落点）。
            detached = true;
            void run.return(undefined as never);
            break;
          }
          // Trailing flush: the first non-delta event settles any pending
          // delta window BEFORE its own transition renders (the snapshot the
          // subscriber sees at a tool/model boundary already carries every
          // accumulated delta).
          if (ev.type !== "reasoning_delta" && ev.type !== "assistant_delta") flushDeltaEmit();
          switch (ev.type) {
            case "turn_retried":
              // ω99-315: the run-stats 断流重连 counter keys on the structured
              // class — exactly reasonClass === "idle".
              if (ev.reasonClass === "idle") runIdleReconnects += 1;
              break;
            case "model_call_started":
              // M63 §A: a model call is in flight — /provider refuses while
              // this is set (mid-stream), queues only between calls.
              modelInFlight = true;
              updateCtxTokens();
              break;
            case "model_call_finished":
              modelInFlight = false;
              // Model-call boundaries: refresh the watermark from the current
              // state (pre-call estimate / post-call estimate with the reply).
              updateCtxTokens();
              break;
            case "usage":
              // 0.3.15: fold the row's wall clock into the run's model time
              // (every row — the reflection/evaluator forks are real spend);
              // the answering model's own rows also refresh the final reply's
              // generation stamp.
              if (ev.usage.durationMs !== undefined) {
                llmMs = (llmMs ?? 0) + ev.usage.durationMs;
                if (ev.usage.reflectionTokens === undefined) lastCallMs = ev.usage.durationMs;
              }
              // ω-4b: a side verdict's prompt size never anchors occupancy
              // (or clears the post-compaction unknown) — only the answering
              // model's own rows move the watermark; the row is parked for
              // the reflection_fork entry. /cost still folds it below (the
              // call is real spend).
              if (ev.usage.reflectionTokens !== undefined) {
                lastReflectionUsage = ev.usage;
              } else {
                // The provider's real prompt size beats the estimate — and it
                // is the only thing that clears the post-compaction unknown.
                lastPromptTokens = ev.usage.promptTokens;
                // 弧 B1 第二触点：报告时刻的前缀指纹快照。usage 行到达时
                // state.messages 已含本答的 assistant —— 请求前缀 = 去掉它
                // （指纹函数的 upto 语义），决策处 shouldTrustUsage 比对。
                lastUsageFingerprint = usagePrefixFingerprint(state.messages, state.messages.length - 1);
                updateCtxTokens(true);
                // v7 γ3——作答行的换腿标注收拢（最后一答胜出）。
                if (ev.usage.fallbackModel !== undefined) {
                  runServedBy = {
                    model: ev.usage.fallbackModel,
                    ...(ev.usage.fallbackFrom !== undefined ? { from: ev.usage.fallbackFrom } : {}),
                  };
                } else {
                  runServedBy = undefined; // 主模型作答的后续调用清掉早前换腿——收尾调用是「本轮由谁答」
                }
              }
              // M55 §A3: fold into the session totals /cost renders.
              usageTotals = recordUsage(usageTotals, ev.usage);
              // ω99-249: the goal's SPLIT meter — per-row here, settled onto
              // the goal in ONE batch at the run boundary (onRunSettle).
              runGoalUsage.input += ev.usage.promptTokens;
              runGoalUsage.output += ev.usage.completionTokens ?? 0;
              break;

            case "reflection_fork": {
              // ω-4b: the loop-safety challenger settled — hand the
              // adjudication to the persistence seam (session-engine appends
              // the loop_reflection entry; front-ends that care render the
              // event itself).
              o.onLoopReflection?.({
                kind: ev.kind,
                evidence: ev.evidence,
                outcome: ev.outcome,
                ...(ev.rationale !== undefined ? { rationale: ev.rationale } : {}),
                ...(ev.directive !== undefined ? { directive: ev.directive } : {}),
                turn: ev.turn,
                ...(lastReflectionUsage !== undefined ? { usage: lastReflectionUsage } : {}),
              });
              lastReflectionUsage = undefined;
              break;
            }

            case "reasoning_delta":
              // ω99-41: buffer, don't rebuild — the fold happens at the next
              // observation seam (emit / flushAssistantSegment / run end).
              // Plan8.6 —— 伴侣轮的内心推理不上实时面（live.reasoning 直接喂
              // 宠物窗的思考态）：用户令 09-11「念头不应该输出给我」。轮收口
              // 的 spoken 行才是可见产出。
              if (!companionTurnInFlight) {
                reasoningBuf.push(ev.text);
                pendingThinking = true;
                scheduleDeltaEmit();
              }
              break;
            case "assistant_delta":
              // 0.3.8: the body stream opens — the thought is done talking.
              // Plan8.6 —— 同上：伴侣轮正文留在 state.messages（模型下一拍的
              // 输入）但不进 live 流面；说完的那一句经 [脉搏] 判定后才露。
              if (!companionTurnInFlight) {
                answerBuf.push(ev.text);
                pendingThinking = false;
                scheduleDeltaEmit();
              }
              break;
            case "tool_call_started": {
              // #302: the call's prose is complete the moment its tool phase
              // opens — commit it ahead of the tool entries (chronological).
              flushAssistantSegment();
              const summary = o.summarize(ev.toolName, ev.input);
              // ω99-63: the call's id rides the row from the start (it is
              // known HERE) — the onToolUpdate consumer matches deltas onto
              // rows by this key; without it a delta cannot find its call.
              const busyTool = { name: ev.toolName, summary, callId: ev.toolCallId };
              busyEntries.set(ev.toolCallId, busyTool);
              live = { ...live, busyTools: [...live.busyTools, busyTool] };
              emit();
              // History entries must be complete when pushed: Ink 7's <Static>
              // renders each item once and never re-renders flushed items, so a
              // tool entry mutated later would never show its preview in a real
              // terminal. The in-flight phase is covered by live.busyTools; the
              // tool entry lands at tool_call_finished with the preview set.
              // Edit entries render entirely from the call input (never
              // mutated), so they can push here.
              if (ev.toolName === "edit") {
                appendHistory({
                  kind: "edit",
                  path: str(ev.input.path),
                  oldString: str(ev.input.old_string),
                  newString: str(ev.input.new_string),
                });
                // C7-B: the edit entry above is already immutable in history
                // (Ink <Static> renders once), so a failed or denied call can
                // only surface as a separate error entry at finished — the
                // write_file overwrite precedent below, mirrored. diffShown
                // routes finished there AND keeps the success path silent
                // (the diff already shown stands alone).
                toolMeta.set(ev.toolCallId, { name: ev.toolName, summary, diffShown: true });
              } else if (ev.toolName === "write_file") {
                // Overwriting an existing file renders as a diff (old on-disk
                // content → input.content) via the same DiffView entry. The
                // await resolves before tool_call_finished is consumed, so the
                // fallback (no file / read failure / no workspaceRoot) still
                // stashes toolMeta in time for the preview entry.
                // workspace-ux B2: the diff preview resolves from the LIVE
                // agent root — the same boundary write_file itself uses.
                const existing = await readExistingForDiff(activeSession.agentWorkspaceRoot, ev.input);
                if (existing !== undefined) {
                  appendHistory({
                    kind: "edit",
                    path: str(ev.input.path),
                    oldString: capDiff(existing),
                    newString: capDiff(str(ev.input.content)),
                  });
                  // Mark that a diff was shown so errors can be surfaced at completion
                  toolMeta.set(ev.toolCallId, { name: ev.toolName, summary, diffShown: true });
                } else {
                  toolMeta.set(ev.toolCallId, { name: ev.toolName, summary });
                }
              } else {
                toolMeta.set(ev.toolCallId, { name: ev.toolName, summary });
              }
              break;
            }
            case "tool_call_finished": {
              runToolCalls += 1;
              // 弧 δ: the backgrounded close — the row converts to a receipt
              // notice (the truth-point receipt; the real result lands later
              // through the lane). No tool entry: nothing settled yet.
              if (ev.backgrounded === true) {
                const meta = toolMeta.get(ev.toolCallId);
                appendHistory({ kind: "notice", text: backgroundedNotice(meta?.name, meta?.summary) });
                const bt0 = busyEntries.get(ev.toolCallId);
                if (bt0) live = { ...live, busyTools: live.busyTools.filter((t) => t !== bt0) };
                emit();
                break;
              }
              // ω99-51: the projection seam's run-time inflow — the result
              // message is already on the chain here, so the todo fold sees
              // each board the moment it lands (subscribers get notified at
              // turn granularity without any consumer paying a rescan).
              todoSource.sync(state.messages);
              // 0.3.15: the I21 per-call wall clock folds into the run's tool
              // time (absent on the never-executed truncated-guard path).
              if (ev.durationMs !== undefined) toolMs += ev.durationMs;
              // M49 §4: record the finished result's provenance against the
              // message object the loop just pushed (WeakMap side channel —
              // verbatim re-packaging inherits the taint inside record()).
              for (let i = state.messages.length - 1; i >= 0; i -= 1) {
                const m = state.messages[i];
                if (m !== undefined && m.role === "tool" && m.toolCallId === ev.toolCallId) {
                  taint.record(m, ev.provenance);
                  break;
                }
              }
              // M23: a todo board result becomes a checklist entry (and feeds
              // the live progress indicator) instead of a plain tool preview.
              const board = parseTodoBoard(ev.result);
              if (board) {
                appendHistory({ kind: "board", done: board.done, total: board.total, lines: board.lines });
                boardProgress = { done: board.done, total: board.total };
                const bt0 = busyEntries.get(ev.toolCallId);
                if (bt0) {
                  live = { ...live, busyTools: live.busyTools.filter((t) => t !== bt0) };
                }
                emit();
                break;
              }
              const meta = toolMeta.get(ev.toolCallId);
              if (meta) {
                // If a diff entry was already shown for a call that failed (an
                // edit, or a write_file over an existing file), surface the
                // error as a separate entry. C7-B M1: core's edit/write_file
                // failure results already carry their own "<name> failed: "
                // prefix (core edit.ts / write-file.ts), so unconditionally
                // re-prepending ours doubled it ("edit failed: edit failed: …").
                // ω99-166d-ii: #27 — the receipt prefix itself goes Chinese
                // (c-i 遗留款); a result leading with the exact Chinese
                // template bytes passes through as-is (still truncated), and a
                // result leading with the legacy English self-prefix gets that
                // lead stripped and re-rendered so exactly ONE prefix shows
                // (the C7-B M1 invariant survives the swap; core keeps its
                // English bytes — those files sit outside this arc's
                // whitelist). The match is byte-exact — no case folding, no
                // fuzzy matching. Results without either prefix (gate denials,
                // stubs, other tools) keep getting the prefix prepended.
                if (meta.diffShown && ev.isError) {
                  const failurePrefix = `${meta.name} 失败：`;
                  const legacySelfPrefix = meta.name + " failed: ";
                  appendHistory({
                    kind: "error",
                    text: ev.result.startsWith(failurePrefix)
                      ? truncate(ev.result, RESULT_PREVIEW_CHARS)
                      : `${failurePrefix}${truncate(
                          ev.result.startsWith(legacySelfPrefix)
                            ? ev.result.slice(legacySelfPrefix.length)
                            : ev.result,
                          RESULT_PREVIEW_CHARS,
                        )}`,
                  });
                } else if (!meta.diffShown) {
                  // ω99-125: a deliverable receipt (make_xlsx/make_pptx/
                  // make_docx, name-gated) rides the entry as `file` for the
                  // web's file card.
                  // Errors never carry it (失败卡没有交付物可定位).
                  const file = ev.isError ? undefined : extractFileReceipt(meta.name, ev.result);
                  // Normal tool entry (no diff was shown)
                  appendHistory({
                    kind: "tool",
                    name: meta.name,
                    summary: meta.summary,
                    isError: ev.isError,
                    resultPreview: ev.result, // 审计完整性（09-16 用户令）：数据层带全文，显示层做披露（web 卡 8/50 行帽+TUI 单行截断）；truncate 只进展示缝不进数据
                    // ω-5b (I21): slow-tool telemetry rides the history receipt.
                    ...(ev.durationMs !== undefined ? { durationMs: ev.durationMs } : {}),
                    ...(file !== undefined ? { file } : {}),
                  });
                }
                // If diffShown && !isError, stay silent (diff already shown)
              }
              const bt = busyEntries.get(ev.toolCallId);
              if (bt) {
                live = { ...live, busyTools: live.busyTools.filter((t) => t !== bt) };
                emit();
              }
              break;
            }
            case "gate_injected": {
              // M23: a stop gate fired — the [system note: …] user message the
              // loop injected. Rendered as a (yellow) notice, never Markdown.
              appendHistory({ kind: "notice", text: ev.text });
              break;
            }
            case "defer_loaded": {
              // M35 §1: the run's one load_tools applied — the caller persists
              // a deferred_loaded entry (§2) and shows the count in the bar.
              // R6 quickwin (ui-review-r5 P2 follow-up): the pick also rides
              // history as a dim notice — the web/TUI render history, not the
              // onDeferLoaded seam (that one only reaches the session store).
              appendHistory({
                kind: "notice",
                text: `⏳ 延迟工具已加载：${ev.names.join(", ")}——定义下一轮并入工具列表（本次运行工具集已冻结）`, // ω99-166e-i: #5（延迟工具加载回执中文化；names 插值原样）
              });
              o.onDeferLoaded?.(ev.names);
              break;
            }
            case "context_rule_loaded": {
              // M62 §1: a gated rule's body entered the history after a
              // matching read — the spec's one-line notice.
              appendHistory({ kind: "notice", text: `已加载 ${ev.source}` }); // ω99-166f-iii: #5
              break;
            }
            case "steered": {
              // The loop consumed a mid-run steer (it is now a normal user
              // message in state.messages); surface the injection as a dim
              // notice so the user sees it took effect.
              // M63-A fix: a BLOCKED steer never entered history — say so,
              // naming the prompt gate's reason, or the user would think the
              // steer landed.
              appendHistory({
                kind: "notice",
                text: ev.blockedReason !== undefined
                  ? `↳ steering blocked by prompt hook (${truncate(ev.blockedReason, 60)}) — text dropped: ${truncate(ev.text, 40)}`
                  : `↳ steering applied: ${truncate(ev.text, 60)}`,
              });
              break;
            }
            case "steer_held": {
              // 调研引入弧 R3（r3 §1.3 ① 出口边界规则）：回答已收口，用户
              // 转向被持留——不延长本轮，run 收口后由结算缝起全新轮（文本
              // 仍在停泊队列）。一条 dim 通知告诉用户它去哪了。
              appendHistory({
                kind: "notice",
                text: `↳ steering held for next turn（回答已收口,不延长本轮）: ${truncate(ev.text, 60)}`,
              });
              break;
            }
            case "stream_preempted": {
              // 124b 项 1（codex instant_interrupt）：在飞模型流被用户的
              // 新提交抢占——被弃 partial 已在 loop 侧彻底丢弃（不进转录/
              // JSONL/模型所见，M24），这里做三件事：
              //   (1) UI 保真：已流出的文本展示为一条助手条目（UI-only——
              //       用户看着它流出来，静默消失才是断崖）；
              //   (2) live 缓冲清零：被弃文本不得漏进后续段/收尾条目
              //       （flushAssistantSegment 读 state.messages，看不到被
              //       弃内容，不会自己清）；
              //   (3) 旁路审计 + 用户提示：量/时刻落 .wudao/logs/stream-
              //       preempt-audit.jsonl（不进会话 JSONL），notice 告知
              //       已中断且新指令正在处理。
              materializePending();
              if (live.answer !== "" || live.reasoning !== "") {
                appendHistory({
                  kind: "assistant",
                  text: live.answer,
                  ...(live.reasoning !== "" ? { reasoning: live.reasoning } : {}),
                });
                reasoningMark = 0;
                live = { ...live, reasoning: "", answer: "" };
                emit();
              }
              if (o.workspaceRoot !== undefined) {
                void appendStreamPreemptAudit(o.workspaceRoot, {
                  at: ev.preemptedAt,
                  turn: ev.turn,
                  droppedTextChars: ev.droppedTextChars,
                  droppedReasoningChars: ev.droppedReasoningChars,
                  ...(sessionId !== undefined ? { sessionId } : {}),
                }).catch(() => { /* 旁路审计 fire-and-forget：失败绝不打断运行 */ });
              }
              appendHistory({
                kind: "notice",
                text: `⚡ 已中断当前生成（${ev.droppedTextChars + ev.droppedReasoningChars} 字被弃）——正在处理你的新指令`,
              });
              break;
            }
            case "meta_note": {
              // M32: a system-class note (file_changed diff, …) was projected
              // for this model call. The model sees the full payload; the
              // human gets a preview. 0.3.6 反馈：预览剥掉 <system_note>
              // 投影包装（那是给模型的信封，不是给人看的），折叠空白成
              // 单行再截断。0.3.7：截断丢信息时携带全文 detail。0.3.9
              // （用户裁定）：注入上下文是模型可见的会话内容——卡片形态
              // 而非胶囊（胶囊专属 harness 内部状态，与模型上下文无关
              // 的才用胶囊）；↳ 前缀随胶囊形态退役。0.3.10（用户反馈：
              // 「系统注入」太笼统，要标明是什么钩子）：take() 时记录的
              // 来源整批收割——loop 把本批注记并成一个事件，多来源去重后
              // 以「 + 」连接；loop 内部注入（safety/hook 上下文）不经
              // 驱动队列、无来源 → 不带 source 字段，前端回退「系统注入」。
              // 夜移 003：时间提醒是纯模型侧 grounding——用户的时钟就在
              // 屏幕上，告知几点不是可操作信息。整批注记剥掉时间信封后
              // 为空 → 不发 notice；合并批次里则只剥时间、其余照常展示。
              const humanText = ev.text.replace(/<system_note>\s*\[current time: [^\]]*\]\s*<\/system_note>\n?/g, "");
              if (notePreview(humanText) === "") break;
              const sources = [...new Set(takenNoteSources.splice(0))];
              const full = notePreview(humanText, false);
              const line = truncate(notePreview(humanText), 100);
              appendHistory({
                kind: "notice",
                text: line,
                card: true,
                ...(sources.length > 0 ? { source: sources.join(" + ") } : {}),
                ...(full !== line ? { detail: full } : {}),
              });
              break;
            }
            case "prompt_blocked": {
              // M63-B: the user-channel notice for a submit-time prompt block
              // (the model sees the [prompt blocked] replacement instead).
              appendHistory({ kind: "notice", text: `⛔ 提示词被钩子拦截：${truncate(ev.reason, 80)}` }); // ω99-166f-iii: #6
              break;
            }
            case "compact_deferred": {
              // M63-A: a PreCompact hook deferred this compaction — one dim
              // notice so the user sees why the context stayed big.
              appendHistory({ kind: "notice", text: `⏸ 压缩已推迟：${ev.reason}` }); // ω99-166f-iii: #7
              if (ev.economics !== undefined) runCacheDebtTokens = ev.economics.carriedDebtTokens; // 借鉴弧 B1：回执采样
              break;
            }
            case "reasoning_elided": {
              // Omp r7 Item 2 — tier-reasoning（request-only 免费层）的透明
              // 回执：旧 thinking 换成冻结标记，持久化历史不动（M24）。
              appendHistory({
                kind: "notice",
                text: `🧠 旧推理已省略：${ev.elided} 块 / ≈${ev.elidedTokens} tokens（模型可见投影；完整 reasoning 留在会话里）`,
              });
              break;
            }
            case "output_limit_recovery":
              onOutputLimitRecovery(ev);
              break;
            case "empty_final_recovery":
              onEmptyFinalRecovery(ev);
              break;
            case "compacted": {
              // M25 §A4: transparency — magnitudes, tier word, trigger word.
              appendHistory({
                kind: "notice",
                text: formatCompactedLine(ev.tier, ev.trigger, ev.beforeTokens, ev.afterTokens),
              });
              // 前缀账本声明戳：压缩边界 = 下一主车道调用的已声明缓存代价
              // （摘要器侧由流键自带声明；这里盖主流）。
              o.prefixLedger?.declare("compaction");
              // Omp 调研 r7（cacheWarmSuffixTokens）：压缩边界落地 = 旧命中
              // 数作废（前缀已改写，旧快照不再描述任何现存缓存段）。
              o.warmCacheState?.invalidate();
              if (ev.economics !== undefined) runCacheDebtTokens = ev.economics.carriedDebtTokens; // 借鉴弧 B1：入账后的新债为现值
              // ω99-249: the live goal's lifetime compaction count — mid-turn
              // compaction + same-run continuation just counts (persisted on
              // the next settle row; prime's queue/rollback has no equivalent
              // here and none is invented).
              goalRuntime?.onCompacted();
              // M51 §4 (A8): the context just got rewritten — occupancy is
              // unknown until the next real usage. Show `ctx …/M`, not a
              // stale number.
              ctxUnknown = true;
              ctxTokens = { used: null, window: o.compaction?.contextWindowTokens ?? 64_000, nearLimit: false };
              emit();
              // M63-A: the session continues across a compaction boundary —
              // a SessionStart source the picker can hook.
              sessionStartHook("compact");
              // M63-C §3: compaction clears the skill-position scope.
              clearSkillHooks("compaction");
              // Tier-2 marker: persist immediately so the JSONL is authoritative
              // even if the run dies mid-flight (mirrors the one-shot CLI).
              // 三文件存储 §1.2: the second argument carries the ctx-rebuild
              // inputs — event-carried (retainedTail/windowIndex) plus the
              // CURRENT state.systemPrompt bytes (§2.1 snapshot, never rebuilt).
              if (ev.summaryMessage) {
                o.onCompacted?.(ev.summaryMessage, {
                  systemPrompt: state.systemPrompt,
                  ...(ev.retainedTail !== undefined ? { retainedTail: ev.retainedTail } : {}),
                  ...(ev.windowIndex !== undefined ? { windowIndex: ev.windowIndex } : {}),
                });
              }
              // M52 §1: the boundary entry rides the same event — the session
              // records where the kept region began (chain continuation).
              // 125 项 1/项 2: the rotation's windowIndex + worldState ride the
              // entry (additive fields) and advance this process's chain
              // bookkeeping so the next run's baseWindowCount/diff baseline
              // are current without re-reading the file.
              if (ev.firstKeptEntryId !== undefined) {
                o.onCompactBoundary?.({
                  firstKeptEntryId: ev.firstKeptEntryId,
                  reason: ev.reason,
                  tier: ev.tier,
                  ...(ev.windowIndex !== undefined ? { windowIndex: ev.windowIndex } : {}),
                  ...(ev.worldState !== undefined ? { worldState: ev.worldState } : {}),
                });
                if (ev.windowIndex !== undefined) windowBoundaryCount = Math.max(windowBoundaryCount, ev.windowIndex);
                if (ev.worldState !== undefined) lastWorldSnapshot = ev.worldState;
              }
              // 125 项 1: an agent-initiated rotation — the budget counter ticks
              // HERE and the host seam persists the context_rotation JSONL row
              // (its durable half; resume replays the count from it).
              if (ev.agentRotation !== undefined) {
                agentRotationsUsed += 1;
                o.onContextRotation?.(ev.agentRotation);
              }
              break;
            }
            default:
              break;
          }
        }
        // ω99-41: a terminal landing inside the delta window leaves the tail
        // buffered — fold before the run-end reads of live.reasoning below (the
        // interrupted-partial and final-reply reasoning slices must stay
        // byte-identical to the old synchronous accumulation).
        materializePending();
        // Aborted runs (Esc/^C, or the loop's own abort terminal) get the same
        // session-consistency treatment as error turns: a synthetic assistant
        // reply keeps alternation provider-legal. 夜移 001 (dsh interrupted-
        // stream finalization): a mid-stream abort may ALREADY have committed
        // the delivered prefix as an `interrupted` assistant — then the
        // synthetic would stack a second assistant on the real one, so it is
        // skipped, and the transcript gets the REAL text (not just a notice).
        if (interrupted || terminal?.reason === "aborted" || detached || shutdownInterrupted) {
          runOk = false;
          runEndCause = interrupted ? "user-abort" : detached || shutdownInterrupted || !active ? "shutdown" : null;
          // stop-tree：本轮被停，无终态 assistant 回复——submission 落
          // unknown（发出无回响）。本地提交的受理是可证的（run 确实起过），
          // 但「没有终态回复」这一事实必须留痕：后继发送/重放决策读三态。
          if (stopTreeSubmissionId !== null) stopTree.markAdmissionLost(stopTreeSubmissionId);
          const tail = state.messages.at(-1);
          const committedPartial = tail?.role === "assistant" && tail.interrupted === true ? tail : undefined;
          if (tail?.role !== "assistant") {
            state.messages.push({ role: "assistant", content: "(interrupted)" });
          }
          if (committedPartial !== undefined && !companionTurn) {
            appendHistory({
              kind: "assistant",
              text: committedPartial.content,
              // #302: only the reasoning that streamed since the last flushed
              // segment — earlier slices already ride their own entries.
              ...(live.reasoning.length > reasoningMark
                ? { reasoning: live.reasoning.slice(reasoningMark) }
                : {}),
            });
          }
          // An abort during the tool phase can leave the assistant toolCalls
          // without tool results — repair in place or the NEXT run's
          // ModelInput gets an illegal sequence (provider 400).
          state.messages = repairOrphanedToolCalls(state.messages);
          // abort-honesty: surface still-in-flight tools before the notice
          // (the notice stays last).
          appendAbortOutcomeEntries();
          // v7 γ2——中断留名：成因非用户手动（关窗/看门狗）时括注人话；用户
          // 手动停止维持 166c-ii 逐字节旧形（= repl :1940/:1981 逐字——用户
          // 刚按了停止，成因自明，括注是噪音）；成因不可知（null）也维持
          // 旧形（绝不臆造）。结构化成因恒入 run_end_receipt（下文 settle 块）。
          appendHistory({ kind: "notice", text: interruptedNotice(runEndCause) });
          // ω99-166c-ii: #1 interrupted 族中文化（= repl :1940/:1981 逐字）。
        } else {
          const finalMsg = lastAssistantAnswer(state.messages);
          // stop-tree：终态 assistant 回复落地（非 tool-call 续轮的最终答
          // ——openwork hasTerminalReply 的同款判据）——本 submission 的
          // admission 对账成立。
          if (finalMsg !== undefined && stopTreeSubmissionId !== null) {
            stopTree.markTerminalReply(stopTreeSubmissionId);
          }
          if (finalMsg) {
            // 0.3.8: the turn's accumulated thought rides the committed reply
            // (UI history only — state.messages and request bytes untouched).
            // 0.3.29 (#302): intermediate segments already carried their own
            // call-window reasoning at each tool boundary — the final entry
            // takes only what streamed since the last boundary (single-call
            // turns: reasoningMark === 0, byte-identical to the old behavior).
            // Plan8.6 —— 伴侣轮的对话面只有「说出」档：三选一里 silent 是缺省
            // 态（念头沉淀进账本，不占对话），arm 是申报（行动走自己的通道）。
            // 只有行首 [脉搏] 的产出才是说给用户的话——剥掉协议标记后落一行
            // assistant（宠物窗按 q="" 的宠物行渲染）；其余一律不落，用户的
            // 对话面里只有它真正做出来的东西。
            const companionSpoken = companionTurn ? companionPort().decidePulseSpoken(finalMsg.content) : null;
            if (companionTurn && companionSpoken === null) {
              // 静默/申报轮：对话面零行（持久化走 JSONL 的原生消息链，不受影响）
            } else appendHistory({
              kind: "assistant",
              text: companionSpoken !== null ? companionSpoken.text : finalMsg.content,
              ...(live.reasoning.length > reasoningMark
                ? { reasoning: live.reasoning.slice(reasoningMark) }
                : {}),
              // 0.3.15: the reply's own generation time (the final answering
              // call's durationMs; absent when the provider never reported).
              ...(lastCallMs !== undefined ? { durationMs: lastCallMs } : {}),
              // v7 γ3——本轮实际服务模型回执（换腿作答才带；主模型=缺席
              // 零噪音）。UI 历史面，永不回写 state.messages（M24 零影响）。
              ...(runServedBy !== undefined ? { servedBy: runServedBy } : {}),
            });
          }
        }
      } catch (err) {
        // stop-tree：run 以错误收场且无终态 assistant 回复——发出无回响，
        // submission 落 unknown（绝不重放：丢回响的提交仍可能已被受理）。
        if (stopTreeSubmissionId !== null) stopTree.markAdmissionLost(stopTreeSubmissionId);
        if (interrupted || isAbortError(err)) {
          runOk = false;
          runEndCause = interrupted ? "user-abort" : detached || shutdownInterrupted || !active ? "shutdown" : null;
          // Abort-shaped throw (belt-and-braces path): same bookkeeping as the
          // aborted terminal above — never surfaced as a run error. 夜移 001:
          // skip the synthetic when the loop already committed a partial.
          if (state.messages.at(-1)?.role !== "assistant") {
            state.messages.push({ role: "assistant", content: "(interrupted)" });
          }
          state.messages = repairOrphanedToolCalls(state.messages);
          // abort-honesty: same in-flight surfacing as the aborted-terminal
          // path above (the one-shot helper guarantees exactly-once).
          appendAbortOutcomeEntries();
          // v7 γ2——孪生臂同款中断留名（见 aborted-terminal 路径注）。
          appendHistory({ kind: "notice", text: interruptedNotice(runEndCause) });
          // ω99-166c-ii: #2 interrupted 族中文化（孪生臂同款）。
        } else if (isQuotaParkError(err)) {
          // 113-B3（prime-agent #2375 形）— the account-quota park arm. The
          // run ends in the new PARKED terminal (not the ordinary failure):
          // one Chinese notice with the reset moment, one quota_park
          // attribution row on the M35 §2 generic lane (never model-visible),
          // and a one-shot wake at resetAt+30s on the M61 scheduler whose
          // marker the drain seams decode into continueSession on THIS
          // session. M24: state.messages is untouched — the user/tool tail a
          // quota 429 lands on IS the continue-able shape (isUnfinishedTail),
          // so the wake replays the warm prefix with zero synthetic messages.
          // Bounded: >8 cumulative parks per session, or a reset >24h out,
          // give up (the ordinary error terminal, honestly attributed).
          runOk = false;
          const provider = err.provider ?? "unknown";
          const attempt = quotaParks + 1;
          const horizonBreach = err.resetAt.getTime() - Date.now() > QUOTA_PARK_RESET_HORIZON_MS;
          const withinCap = attempt <= QUOTA_PARK_MAX_PER_SESSION;
          const parkStore = sessionStore !== undefined || o.workspaceRoot !== undefined
            ? (sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions")))
            : undefined;
          quotaParks = attempt; // the JSONL row below is the same count's durable half
          if (withinCap && !horizonBreach) {
            parked = { provider, resetAt: err.resetAt.toISOString(), attempt };
            // Parked ≠ failed: state.status keeps "running" (the finally seam
            // below resets it to idle) — the face is DriverStatus.parked.
            appendHistory({ kind: "notice", text: formatQuotaParkNotice({ provider, resetAt: err.resetAt, attempt }) });
            parkStore?.appendEntry(sessionId, quotaParkEntry({ provider, resetAt: err.resetAt.toISOString(), attempt }))
              .catch(() => { /* 217 best-effort law: a failed persist never breaks the settle seam */ });
            // The wake one-shot (resetAt+30s margin). A refused scheduler
            // (kill-switch env / symlinked store) degrades to an honest
            // manual-continue notice — the park itself stands.
            void o.cron?.createTask({ prompt: quotaWakePrompt(sessionId), schedule: { type: "at", at: err.resetAt.getTime() + QUOTA_PARK_WAKE_MARGIN_MS } })
              .then(() => undefined, () => {
                appendHistory({ kind: "notice", text: "⚠️ 无法注册自动唤醒（调度器不可用）——请在配额恢复后手动继续（提交任意消息即可续跑）" });
                emit();
              });
          } else {
            const reason = !withinCap ? "cap" as const : "horizon" as const;
            const giveUpText = formatQuotaGiveUpNotice({ provider, resetAt: err.resetAt, attempt, reason });
            parked = null;
            state.status = "error";
            appendHistory({ kind: "error", text: giveUpText });
            stopFailureHook("error", giveUpText);
            // isErrorTail shape ("(error: …" prefix) — a later manual
            // /continue still adopts the session (ω99-289 error arm).
            state.messages.push({ role: "assistant", content: `(error: ${giveUpText})` });
            parkStore?.appendEntry(sessionId, quotaParkEntry({ provider, resetAt: err.resetAt.toISOString(), attempt, gaveUp: true, reason }))
              .catch(() => { /* same best-effort law */ });
          }
        } else {
          // Error isolation (M12): report in the history and append a synthetic
          // assistant reply so it never ends on a user message.
          runOk = false;
          const msg = `${err instanceof Error ? err.message : String(err)}${providerPort().formatFallbackTrail(err)}`; // L81：带全链轨迹，主模型死因不被 fallback 的错盖
          state.status = "error";
          appendHistory({ kind: "error", text: msg });
          // M63-B: the failed-run observability face (kind = the error class).
          stopFailureHook(
            (err instanceof Error && err.name === "ContextLengthError") || (err instanceof Error && /context length|too big|413/i.test(err.message)) ? "context" : "error",
            msg,
          );
          state.messages.push({ role: "assistant", content: `(error: ${msg})` });
        }
      } finally {
        // 前缀账本（评审修 8）：run 收口即声明过期——声明不被「读取即清空」
        // 烧掉（同轮声明可覆盖后续多次调用），只在 run 边界清空。
        o.prefixLedger?.expireDeclarations();
        // Plan8 T3 — companion 轮收口（与 repl 的工具面恢复同款纪律）：
        // state.tools 恢复全量 + 认定门在途位复位（claim → settle 严格配对，
        // 让位判定回到准确态）。置于 finally 首位——三条收口路径（正常/中断/
        // 出错）都到达，且早于一切 settle 读者（持久化、复审 fork、settle
        // drain 的下一轮 startRun——后者若先到会备份到白名单面造成永久缩面）。
        if (companionTurn) {
          state.tools = companionToolsBackup;
          companionTurnGate.settleClaimed();
          companionTurnInFlight = false; // Plan8.6：对话面门复位（早于一切 settle 读者）
        }
        // Settle any pending delta window before the run-end state change —
        // the clearing emit below is the one subscribers see, and a stale
        // timer must not outlive the run.
        flushDeltaEmit();
        // stop-tree：root 落定（childSettled 对任意成员位起效，root 的落定
        // 由 run 收束上报）——活动停止计划的全员（root + 前台子树）齐了即
        // tree_settled。
        stopTree.childSettled(sessionId);
        gen = null;
        abort = null;
        // ω99-79: disarm the subagent box at the run's own terminal (the
        // same finally that resets busyTools below — the sub rows ride that
        // reset, and the box must stop accepting: a detached child's late
        // deltas no-op on the cleared slot instead of writing phantom rows
        // into the NEXT run's live). Covers ok / interrupted / error /
        // inactive — every exit the seam settles.
        if (o.subagentUpdateBox !== undefined) o.subagentUpdateBox.sink = undefined;
        // ω99-320: the soft-warn slot's disarm — the run's own terminal (ok /
        // interrupted / error / inactive alike). The counter lives in the run
        // closure, so the settle stats below still read the full count (no
        // stream is alive here — nothing can fire between disarm and settle).
        // A late guard callback lands on the cleared slot (no-op), never in
        // the NEXT run's counts.
        o.softWarnSlot?.setListener(undefined);
        // ω99-86: the live-effort box's twin disarm — the run's own terminal
        // (ok / interrupted / error / inactive alike). A spawn AFTER the run
        // (idle dispatch) reads the cleared slot and falls back to the
        // session's own effort baseline, never a stale run's level.
        if (o.effortLiveBox !== undefined) o.effortLiveBox.get = undefined;
        // workspace-ux B2 race: busy=false is the driver's PUBLIC idle signal
        // — a peer that reads it (or submits on it) must never see the stale
        // agent root. The parked switch lands real-fs awaits deep in the seam
        // below, so the ACTIVE path clears busy only after it HAS landed
        // (right before the queue drain); the inactive path skips the seam
        // entirely (its parked switches are dropped), so it clears here.
        if (!active) busy = false;
        powerGuard.sync(busy && pendingPermission === null);
        // cc-plugins A3: an extension rescan parked while this run was in
        // flight lands HERE — the turn boundary. The settled run's requests
        // all carried the old prompt/hooks bytes; the NEXT run reads the new
        // ones (deliberate symmetry with pendingModelApply: an interrupted
        // run settles here too, so a queued rescan survives an Esc).
        if (pendingExtSwap !== null) {
          const swap = pendingExtSwap;
          pendingExtSwap = null;
          applyExtSwap(swap);
          if (active) appendHistory({ kind: "notice", text: "↻ 扩展重扫已在运行收束时落地——下一轮带上新的技能/插件/钩子" }); // ω99-166f-iii: #9
        }
        // 夜移 018: the late tools parked while this run was in flight land
        // HERE — the turn boundary (same symmetry as the ext swap above).
        if (pendingTools.length > 0) {
          const list = pendingTools;
          pendingTools = [];
          landTools(list, true);
        }
        // M63 §A: the mid-stream guard is per-run — an aborted call that
        // never reached model_call_finished must not wedge /provider closed.
        modelInFlight = false;
        if (state.status === "running") state.status = "idle";
        // v7 γ2——终态成因回执（a reference harness #6162 的 wudao 落点）：取消/中止的
        // run 在会话 JSONL 留「谁/什么结束了它」的结构化一行（含 user-abort
        // ——UI 括注是噪音，账面不缺席）；正常/失败结束缺席（omit-when-no-
        // cause，老读侧零感知）。resume/考古面据此回答「这轮为什么没了」。
        // 刻意住在 if (active) 泳道之外：关窗（shutdown）时下面的收据泳道整
        // 条被跳过——而关窗恰是这条回执存在的第一理由（早上考古的证据）。
        if (runEndCause !== null && (sessionStore !== undefined || o.workspaceRoot !== undefined)) {
          (sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions")))
            .appendEntries(sessionId, [{ type: "run_end_receipt", data: { cause: runEndCause, text: describeRunEndCause(runEndCause) } }])
            .catch(() => { /* 同 217 best-effort 律：UI 回执/账面落不下绝不破坏 settle */ });
        }
        // v7 γ2——「怎么结束」入指纹账（「怎么失败」的姊妹面）：仅 shutdown
        // 且有进行中 mission 时落（subject=mission objective，跨会话稳定可数
        // ——「这个目标第 N 次被关窗打断」）；user-abort 不落（deliberate，
        // 无追查价值——防污染词面守卫）；无 mission 不落（无稳定 subject，
        // 账面只剩噪音）。fire-and-forget：账落不下值一行 stderr，绝不挡
        // settle。
        if (runEndCause === "shutdown" && o.workspaceRoot !== undefined) {
          const objective = o.missionBox?.current?.snapshot()?.objective;
          if (objective !== undefined && objective !== "") {
            void appendFailureEvent(
              failureFingerprintPath(o.workspaceRoot),
              buildObservedEvent({
                subject: objective,
                stage: "run-end",
                cause: describeRunEndCause(runEndCause),
                at: new Date().toISOString(),
              }),
            ).catch((err: unknown) => {
              process.stderr.write(`wudao: 结束方式指纹落盘失败（继续，不影响运行结算）：${err instanceof Error ? err.message : String(err)}\n`);
            });
          }
        }
        if (active) {
          live = { reasoning: "", answer: "", busyTools: [] };
          // ω99-41: epoch reset — buffer and live wipe as a pair (flushDeltaEmit
          // above already folded the tail into the final broadcast).
          answerBuf.reset();
          reasoningBuf.reset();
          pendingThinking = undefined;
          emit();
          // M37 §1: a finished plan run leaves its artifact under review — the
          // latest board is the plan (a board-less plan run just says so).
          // ω99-51: read through the shared projection source — the seam's
          // snapshot, byte-equal to the retired backscan.
          if (planRun) {
            planRun = false;
            const board = todoSource.current(state.messages);
            planBoard = board ?? null;
            appendHistory({ kind: "notice", text: board !== undefined ? PLAN_REVIEW_HINT : "(规划运行未产出看板——没有可审内容；/plan <goal> 重试)" });
          }
          // M55 §A1: a finished /init run parks its draft for review. The
          // preview is the ONLY thing that lands before the user answers —
          // the file is still untouched (applyInitDraft runs on `ok`).
          if (initRun) {
            initRun = false;
            if (runOk) {
              const answer = lastAssistantAnswer(state.messages);
              const draft = answer !== undefined ? extractInitDraft(answer.content) : undefined;
              if (draft === undefined) {
                initDraft = null;
                appendHistory({ kind: "notice", text: "（/init 未产出 <agents-md-draft> 块——无可写入；/init 重试）" }); // ω99-166d-ii: #16（=repl #10 逐字孪生）
              } else {
                // workspace-ux B2: /init's overwrite probe reads the LIVE agent
                // root (that is where the draft would land).
                const hasExisting = o.workspaceRoot !== undefined && hasExistingAgentsMd(activeSession.agentWorkspaceRoot);
                initDraft = { content: draft, hasExisting };
                appendHistory({ kind: "notice", text: formatInitPreview({ draft, hasExisting }) });
              }
            } else {
              initDraft = null;
            }
          }
          // 0.3.15（用户需求：任务整体执行时间统计）：run 落定的耗时收据——
          // total · 模型 · 工具 (次数)，作为本 run 的最后一条 history 条目，
          // ok / 中断 / 出错路径都会落（finally seam），slack 摘要 footer 搬运
          // 同一段文本。
          // 夜移 032 (codex turn-diff): the run's net file-change receipt —
          // one before→after pair per file no matter how many writes landed.
          // Preview rides the notice text; the full git-style diff rides the
          // detail (0.3.7 expandable notice). Same settle seam as the stats
          // receipt (ok / 中断 / 出错都落 — partial writes are evidence too).
          // ω99-217: #1 — 收据持久化：两枚 settle 收据同 seam 落进 session
          // JSONL 的 M35 §2 泛型车道（turn_diff_receipt / run_stats_receipt，
          // data=写者契约），resume/boot 时 receiptNoticesFromEntries 按文件
          // 序重建回 history——改动面板/胶囊/chip 重启后还在（216 的诚实边界
          // 「resume 重建索引后归零」就此闭环）。best-effort：落盘失败
          // fire-and-forget（UI 收据已落，绝不破坏 run）；只进 JSONL 永不进
          // state.messages/system prompt——load() 滤泛型=store 既有契约，M24
          // 前缀缓存零影响。sidechain（子 agent run）v1 不落（turn-diff
          // tracker 本就 parent-run 域）。
          const settledReceipts: import("@wudao-org/core").SessionEntry[] = [];
          if (process.env.WUDAO_G2_PROBE) console.log("G2: receipts block reached, cause=", runEndCause);
          // ω99-319: 命令足迹的 settle 面先行折叠——非 deleted 足迹文件 merge 进
          // 本轮 changes（同 path 时 cmd 行 wins，op 用足迹 kind）；deleted 只走
          // command_footprint 条目（changes 只有两态，不 merge——诚实形状）。
          // 首命令 wins（首触归因；后续命令的完整记录在各自的条目里）。
          const fpRows = new Map<string, { readonly cmd: string; readonly kind: "modified" | "created"; readonly afterSha?: string }>();
          for (const fp of cmdFootprints) {
            for (const f of fp.files) {
              if (f.kind === "deleted") continue;
              if (fpRows.has(f.path)) continue;
              fpRows.set(f.path, { cmd: fp.command, kind: f.kind, ...(f.afterSha !== undefined ? { afterSha: f.afterSha } : {}) });
            }
          }
          // turn = 与改动面板同序的轮号（计数基准 = 已落的携带非空 changes 的
          // notice 条数）——command_footprint 条目也用同一序（deleted-only 轮
          // 无 changes 收据，条目照落、序号取「本 run 若落收据将是第 N 轮」）。
          const turnOrdinal =
            history.filter((e) => e.kind === "notice" && e.changes !== undefined && e.changes.length > 0).length + 1;
          if (o.workspaceRoot !== undefined && ((o.turnDiff !== undefined && o.turnDiff.files().length > 0) || fpRows.size > 0)) {
            const root = o.workspaceRoot;
            const netFiles = o.turnDiff !== undefined ? o.turnDiff.files() : [];
            const netRender = renderTurnDiff(netFiles, (p) => relative(root, p));
            // ω99-314（文件级时光机）: settle 时的快照索引——before 内容
            // （turnDiff 内存里的本轮首写前状态）落 blob（fail-open，缺席=
            // 该行无 beforeSha、无恢复面）；afterSha 从内存内容可算（守卫 3
            // 的比对基准）。索引行 {turn,run,path,beforeSha,afterSha} 随同
            // 一批 settleReceipts 进 M35 §2 泛型车道（217 三缝范式）。
            const beforeShaByPath = new Map<string, string>();
            if (o.snapshots !== undefined) {
              for (const f of netFiles) {
                if (f.before === undefined) continue; // 新建——无旧可快照
                const rel = relative(root, f.path).split(sep).join("/");
                const blobSha = await o.snapshots.ensureBlob(f.before); // 幂等去重（写前捕获先行时此处多为 dedup 命中）
                if (blobSha !== null) beforeShaByPath.set(rel, blobSha);
              }
            }
            // ω99-216（托付闭环·亲验改动）: the light summary the changes
            // panel aggregates — same gate, same seam (see the type
            // comment): rel path / created-vs-modified / write count.
            // before/after 全内容快照 NEVER ride the entry——ω99-314 起
            // 行可带 beforeSha（blob 的仓内指针，可选、append-only：老
            // 收据缺省、老前端不读零变化）。
            // ω99-288（续，标记见上）: 每文件 +M/−K 行数随轻摘要过境——
            // renderTurnDiff 在数据层从 hunk 累计（与 netFiles 同序 zip），
            // 绝不解析已渲染的 detail 文本。
            // ω99-319: 足迹行 merge——被足迹覆盖的 turnDiff 行让位（cmd 行
            // wins），足迹行按首命令序连续追加（面板按 cmd 相邻分组）；足迹
            // 行的 beforeSha：与 turnDiff 重叠时用其内存 before（本轮首写前
            // 状态——有效回退点），纯足迹路径用快照目录的「最后已知内容」
            // （播种链：上一轮的 after 即本轮的 before——超越点②）。
            const netRelSet = new Set(netFiles.map((f) => relative(root, f.path).split(sep).join("/")));
            const changes: { path: string; op: "created" | "modified"; writes: number; plus?: number; minus?: number; beforeSha?: string; cmd?: string }[] = [];
            for (let i = 0; i < netFiles.length; i += 1) {
              const f = netFiles[i]!;
              const rel = relative(root, f.path).split(sep).join("/");
              if (fpRows.has(rel)) continue; // cmd 行 wins——足迹行替换（下方追加）
              const c = netRender.counts[i];
              const beforeSha = beforeShaByPath.get(rel);
              changes.push({
                path: relative(root, f.path),
                op: f.op,
                writes: f.writes,
                ...(c !== undefined ? { plus: c.plus, minus: c.minus } : {}),
                ...(beforeSha !== undefined ? { beforeSha } : {}),
              });
            }
            for (const [rel, row] of fpRows) {
              const beforeSha = netRelSet.has(rel) ? beforeShaByPath.get(rel) : snapshotCatalog.get(rel);
              changes.push({
                path: rel,
                op: row.kind,
                writes: 1,
                cmd: row.cmd,
                ...(beforeSha !== undefined ? { beforeSha } : {}),
              });
            }
            // ω99-319: shell-only 轮的收据文本（netFiles 空时 netRender.text 为
            // ""——给非空替代行；收益语，不写实现术语）。
            // 用户报障 12-18（方案C）：收据文本收敛——目录分布摘要，文件名
            // 永不平铺（完整清单在 changes 载荷，改动面板照旧消费）。
            const receiptText =
              netFiles.length > 0 ? netRender.text : cmdChangeSummaryText([...fpRows.keys()]);
            appendHistory({
              kind: "notice",
              text: receiptText,
              ...(netRender.detail !== "" ? { detail: netRender.detail } : {}),
              changes,
            });
            settledReceipts.push({ type: "turn_diff_receipt", data: { text: receiptText, ...(netRender.detail !== "" ? { detail: netRender.detail } : {}), changes } });
            // ω99-314（续）: file_snapshot 索引条目——一文件一行，随同一
            // 批 appendEntries 落（读侧 snapshotIndexFromEntries 按文件序
            // 重建目录）。目录（守卫 3 基准）同步更新；LRU 帽检查
            // fire-and-forget（仓只增 + 1GB 帽，慢路径绝不卡 settle）。
            for (const f of netFiles) {
              const rel = relative(root, f.path).split(sep).join("/");
              const beforeSha = beforeShaByPath.get(rel);
              if (beforeSha === undefined) continue;
              const afterSha = sha256Hex(f.after);
              snapshotCatalog.set(rel, afterSha);
              settledReceipts.push({
                type: "file_snapshot",
                data: { turn: turnOrdinal, run: sessionId, path: rel, beforeSha, afterSha },
              });
            }
            // ω99-319（续）: 纯足迹文件的播种——afterSha 在场才动目录（run 末
            // 真身以 turnDiff 为准的重叠路径已在上面循环处理，跳过）；before
            // 行只在目录已有「最后已知内容」时落（首见=诚实缺 beforeSha）。
            // 目录更新使「下一次任何改动都有前快照」（含 resume 重建——
            // file_snapshot 行过 snapshotIndexFromEntries 同一读侧）。
            for (const [rel, row] of fpRows) {
              if (row.afterSha === undefined || netRelSet.has(rel)) continue;
              const beforeSha = snapshotCatalog.get(rel);
              if (beforeSha !== undefined) {
                settledReceipts.push({
                  type: "file_snapshot",
                  data: { turn: turnOrdinal, run: sessionId, path: rel, beforeSha, afterSha: row.afterSha },
                });
              }
              snapshotCatalog.set(rel, row.afterSha);
            }
            if (o.snapshots !== undefined) void o.snapshots.enforceLruCap().catch(() => {});
          }
          // ω99-319（续）: command_footprint 条目——一条命令一条（含 deleted
          // 文件的完整记录），与 217/314 收据同一批 appendEntries（M35 §2 泛型
          // 车道，load() 滤泛型——M24 零影响）。deleted-only 轮无 changes 收据
          // 但条目照落（诚实记录在 JSONL，面板 v1 不显形——brief 面3 的 v1 边界）。
          for (const fp of cmdFootprints) {
            settledReceipts.push({
              type: "command_footprint",
              data: { turn: turnOrdinal, run: sessionId, command: fp.command, files: fp.files },
            });
          }
          // 0.3.82（0.3.81 凌乱反馈）: the retired per-call breaker receipts,
          // aggregated to ONE run-settle capsule — the count is sidecar state
          // (permission.ts notes each auto-allow), so the audit trail survives
          // the de-clutter. UI-ONLY by parity: the per-call receipts were
          // never persisted, so this one stays out of settledReceipts too.
          // (REPL prints its own aggregate at ITS settle — one-shot below.)
          if (o.sidecar !== undefined && o.sidecar.breakerAllows() > 0) {
            appendHistory({
              kind: "notice",
              text: `🛡 sidecar:熔断中 — 本轮共自动放行 ${o.sidecar.breakerAllows()} 次（未分类）`,
            });
          }
          const statsText = formatRunStats(performance.now() - runStartMs, llmMs, toolMs, runToolCalls, runIdleReconnects, softIdleWarns, runCacheDebtTokens);
          appendHistory({ kind: "notice", text: statsText });
          // ω99-315: the 217 receipt's additive extension — the idle count
          // rides the data payload (omit-when-zero keeps old-session bytes
          // identical; the validator tolerates the field both ways).
          // ω99-320: softIdleWarns rides the same additive lane (idleReconnects
          // 同形：>0 才带——「等待较久」与「断流重连」一条收据看全网络健康)。
          settledReceipts.push({
            type: "run_stats_receipt",
            data: {
              text: statsText,
              ...(runIdleReconnects > 0 ? { idleReconnects: runIdleReconnects } : {}),
              ...(softIdleWarns > 0 ? { softIdleWarns } : {}),
              ...(runCacheDebtTokens > 0 ? { cacheDebtTokens: runCacheDebtTokens } : {}),
              // v7 γ3——服务模型回执随收据持久（resume/考古面：跨会话也能
              // 答「那轮是谁答的」；315/320 同款 additive lane，缺席=旧读侧
              // 零感知）。
              ...(runServedBy !== undefined ? { servedBy: runServedBy } : {}),
            },
          });
          if (settledReceipts.length > 0 && (sessionStore !== undefined || o.workspaceRoot !== undefined)) {
            (sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions")))
              .appendEntries(sessionId, settledReceipts)
              .catch(() => { /* ω99-217: best-effort — the UI receipt already landed; a failed persist must not break the settle seam */ });
          }
          // ω99-249: the goal's RUN-BOUNDARY SETTLEMENT — adjacent to the 217
          // receipt batch (same seam family): the run's split usage + wall
          // time fold onto the live goal as ONE appended goal_state row, then
          // the ledger 随动 projects any mid-run mission_complete/fail. A
          // budget crossing pushes the safe-pause note onto the SAME metaNotes
          // queue (injected at the next model call — the in-flight run is
          // never killed; 轮界才生效). Entry appends are fire-and-forget
          // inside the runtime: a failed write never breaks the run chain.
          const goalSettle = goalRuntime?.onRunSettle({
            input: runGoalUsage.input,
            output: runGoalUsage.output,
            ms: performance.now() - runStartMs,
          });
          if (goalSettle !== undefined) {
            metaNotes.push({ text: goalSettle.budgetNote, source: "目标预算" });
            // 121 §4: budget death must not stop mid-air — arm the ONE
            // wrap-up round (the model's last answer opportunity; the note
            // above is its directive). Fired at the settle seam below.
            pendingBudgetSalvage = true;
          }
          // ω99-253: the branch face's RUN-BOUNDARY refresh — the run may have
          // checked out a branch (shell git checkout / the model's own
          // tool calls) or be about to land a parked agent-root switch below;
          // ONE read at the boundary, never per frame. Fire-and-forget: the
          // landing re-emits only when the value actually changed.
          refreshGitBranch();
          // The memory signature's RUN-BOUNDARY refresh (the settle seam the
          // web subscription keys on): another window's write — or this run's
          // own memory tools / Dream lane — becomes visible HERE, one read at
          // the boundary, never per frame (between settles is an honest
          // snapshot window — no polling by design).
          void memorySig.refresh();
          emit(); // the status face now carries the settled goal
          // 夜移 005 (dsh session-title): after the first successful run, upgrade
          // the derived session name to an LLM title — one tiny background call,
          // its own system prompt (zero shared prefix bytes with the session),
          // never in the main transcript. Fire-and-forget: any failure silently
          // keeps the derived name. A manual /rename or a prior llm title (or a
          // legacy untagged name) is respected — only "derived" upgrades.
          if (o.autoTitle === true && !titleTried && runOk && o.workspaceRoot !== undefined) {
            titleTried = true;
            void (async () => {
              try {
                const store = createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
                const current = sessionNameSource(await store.loadSessionEntries(sessionId));
                if (current !== undefined && current.source !== "derived") return;
                const req = buildTitleRequest(state.messages);
                if (req === undefined) return;
                const reply = await o.model.generate({
                  systemPrompt: req.systemPrompt,
                  messages: [{ role: "user", content: req.user }],
                  tools: [],
                  reasoningEffort: "low",
                  maxTokens: 64,
                  querySource: TITLE_QUERY_SOURCE,
                });
                const title = sanitizeTitle(reply.content);
                if (title === undefined) return;
                await store.appendEntry(sessionId, { type: "session_name", name: title, source: "llm" });
                setSessionNameCached(title); // the entry landed — the status face follows (one frame)
                appendHistory({ kind: "notice", text: `🏷️ 已自动命名：${title}` }); // ω99-166f-ii: #1
                o.onSessionRenamed?.(title);
              } catch {
                // Fail-closed: the derived name stays, nothing surfaces.
              }
            })();
          }
          o.onRunComplete?.(state.messages);
          // round5 采纳（helixharness 变更清单封存）：成功收束的 run 把工作区
          // 变更集（staged + unstaged + untracked）封存成内容寻址清单，落会话
          // JSONL 的 generic entry 车道（append-only）。fire-and-forget +
          // fail-open（无 git / 非仓库 / 封存失败 → 静默跳过，绝不打断收束
          // 缝）——同 autoTitle 的异步纪律。用户事后可用一份新的 git status
          // 重推导 manifestDigest 与封存的 manifestSha256 对比，验证「agent
          // 改了什么」的答案未被篡改。
          if (runOk && o.workspaceRoot !== undefined) {
            void (async () => {
              try {
                const sealed = await sealWorkspaceChanges(o.workspaceRoot as string, sessionId);
                if (sealed === undefined) return; // 无可封存的 git 事实
                const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
                await store.appendEntry(sessionId, { type: CHANGE_MANIFEST_ENTRY_TYPE, data: JSON.parse(sealed) });
              } catch {
                // fail-closed on the receipt only：封存失败不影响 run 语义。
              }
            })();
          }
          // M63-A: the run settled — the completion notification.
          notificationHook("idle");
          touchLastSettle(); // 123-5 — 空闲清理的计时锚（内核架构弧 P3：收口 driver/lanes.ts） // 123-5 — 空闲清理的计时锚（每次收束重置）
          // M61 §2: each settled run re-arms the /loop's next wakeup
          // (fresh prompt; fire-on-idle — rounds never stack).
          void loopController?.onRunEnd();
          // M61 §3: the stall guard — a block-capped stop pauses evaluation
          // and KEEPS the goal; the next user prompt resumes it.
          goalController?.onRunEnd({ ...(settledTerminal?.stopBlockCapped !== undefined ? { stopBlockCapped: settledTerminal.stopBlockCapped } : {}) });
          // M49 §2: the background review fork — a successful run with ≥3
          // tool calls spawns a shareContext reviewer (maxTurns 2, read tools
          // + memory_write) through the session registry; the 🧠 receipt
          // lands as a notice when it settles. Disabled runs (kill switch),
          // failed/interrupted runs, and registry-less sessions skip it.
          if (
            o.backgroundReview === true
            && runOk
            && runToolCalls >= REVIEW_MIN_TOOL_CALLS
            && o.workspaceRoot !== undefined
            && o.agentsRegistry !== undefined
          ) {
            void spawnBackgroundReview({
              workspaceRoot: o.workspaceRoot,
              model: o.model,
              registry: o.agentsRegistry,
              systemPrompt: state.systemPrompt,
              messages: state.messages,
              tools: o.tools,
              onReceipt: (line) => appendHistory({ kind: "notice", text: line }),
            });
          }
          // ω-4f (design 84 §3(f)): Dream memory consolidation — the SAME
          // run-settle seam, immediately after the review fork (stage 2 of
          // the two-stage composition: fork = transcript→ledger, Dream =
          // ledger→curated ledger). All due-gates (kill switch, ≥8
          // unprocessed, 30-min interval, module single-flight) run INSIDE
          // the spawn — a not-due dream returns undefined before any child
          // exists, so this seam costs one store read on a quiet session.
          // Successful-settle gating mirrors the site's semantics minus the
          // review-specific bits (tool-call count / the backgroundReview
          // flag are transcript-review concerns; Dream's input is the
          // ledger, and WUDAO_DREAM is its own kill switch). The 🧠 receipt
          // lands as a notice when it settles — the review's channel.
          if (runOk && o.workspaceRoot !== undefined && o.agentsRegistry !== undefined) {
            void spawnDreamRun({
              workspaceRoot: o.workspaceRoot,
              model: o.model,
              registry: o.agentsRegistry,
              onReceipt: (line) => appendHistory({ kind: "notice", text: line }),
            });
          }
          // 永续 v6 wave2（reef C1）：门控自改进的触发器——与 Dream 同一收束
          // 缝（失败事件都在运行/调度里落账，收束是它们最近的可读点）。纯读
          // 台账 fold + 建 offered 记录 + 一条通知；两道人工门之前零模型调用
          // 零规则写入（kill switch WUDAO_IMPROVE=off；fail-open：坏台账静默）。
          if (runOk && o.workspaceRoot !== undefined) {
            void maybeOfferImprovements({
              workspaceRoot: o.workspaceRoot,
              onNotice: (line) => appendHistory({ kind: "notice", text: line }),
            });
          }
          // Steering fallback seam: whatever the loop never drained (a steer
          // submitted during/after the final model call, or an aborted run)
          // auto-starts as a fresh run — the M14 path (user entry is pushed at
          // START time, so history order stays conversational).
          // M55 §B7 / M63 §A（内核架构弧 P3 拆分）：排队的 /model //effort 与
          // /provider 切换在轮界落地——实件外提 driver/model-switch.ts（纯搬家）。
          settleParkedSwitches();
          // workspace-ux B2: an agent-root switch parked while this run was in
          // flight lands HERE — the turn boundary (an aborted run settles it
          // too: the user's confirmed switch survives an interrupt, the same
          // symmetry as the parked model/provider switches). It applies BEFORE
          // the follow-up drain below, so a queued steer's run starts on the
          // NEW root; the settled run's requests all stayed on the old one.
          // B2 review: a pending switch that ended up matching the live root
          // (the user switched back mid-run) lands SILENTLY — no notice, no
          // note, nothing moved.
          // M90 (d33a673 review follow-up): this segment is the seam's throw
          // surface between "run settled" and the busy flip — a throw inside
          // the landing (fs or a listener failure under the receipt) used to
          // skip the flip entirely, wedging busy=true forever: every later
          // submit parked. The finally flips busy on EVERY exit; the success
          // order is exactly the old one (the flip still waits for the parked
          // root to land, still precedes the drain), and the throw itself
          // escapes unwrapped — on that path nothing after the failure point
          // runs (no drain, no queued take), so the flip cannot race a peer
          // into a stale footing.
          try {
            if (pendingAgentRoot !== null) {
              const pendingRoot = pendingAgentRoot;
              pendingAgentRoot = null;
              if (!(await sameAgentRoot(pendingRoot.path, activeSession.agentWorkspaceRoot))) {
                await applyAgentRoot(pendingRoot.path, pendingRoot.extRescan);
              }
              // P1-7 (96 队列): the /worktree op parked WITH this switch
              // settles its bookkeeping here — inside the same awaited seam,
              // BEFORE busy flips, so a peer reading idle sees the landed
              // state (the same atomicity the parked switch itself gets).
              // This runs even when the root itself was a same-root no-op
              // (the worktree bookkeeping is its own transition).
              if (pendingWorktreeOp !== null) {
                const op = pendingWorktreeOp;
                pendingWorktreeOp = null;
                if (op.kind === "enter") {
                  activeWorktree = { ...op.wt, enteredAt: new Date().toISOString(), prevRoot: op.prevRoot };
                  writeWorktreeEntry("worktree_enter", op.wt);
                  appendHistory({
                    kind: "notice",
                    text: `🌳 已进入 worktree ${op.wt.name}（分支 ${op.wt.branch}）——轮界生效\n  路径：${op.wt.path}\n  下一轮的工具在其中运行；会话 · 导出 · 成本仍留在原根`, // ω99-166f-i: #1
                  });
                } else {
                  activeWorktree = null;
                  writeWorktreeEntry("worktree_exit", { name: op.wt.name, path: op.wt.path, branch: op.wt.branch, mode: "keep" });
                  appendHistory({
                    kind: "notice",
                    text: `🌳 已退出 worktree ${op.wt.name}（keep）——轮界生效，树与分支保留在 ${op.wt.path}`, // ω99-166f-i: #2
                  });
                }
              }
            }
          } finally {
            // The parked switches have ALL landed (the root one awaited real
            // fs above: the box, the watchers, the receipt notice, and the
            // <workspace_changed> MetaNote). Only now is the driver externally
            // idle — from the next emit on, a peer's submit() starts on the
            // NEW root, and the drain below is synchronous through startRun,
            // so no peer can slip a run in between.
            // 124b 项 1：run 终结即解除抢占通道（之后到达的 request 是无
            // 害空操作；下一次 startRun 换新通道）。
            if (streamPreemptRef.current === preemptChannel) streamPreemptRef.current = undefined;
            busy = false;
            // 夜移 028: debounced release — the queue drain below may
            // synchronously startRun the next queued prompt, and that
            // re-acquire cancels the pending release (assertion continuity).
            powerGuard.sync(busy && pendingPermission === null);
          }
          const next = queueRef.current.shift();
          queued = [...queueRef.current];
          emit();
          // Report 95 R2: re-check busy AFTER the emit — the status fan-out
          // runs subscribers synchronously, so a frontend's submit() (or a
          // poller's startRun) can land INSIDE this settle window (busy=false
          // above → drain below) and flip busy back to true; an unconditional
          // startRun(next) would be a double run over the single-owner
          // state.messages. Park the payload back at the head — the racing
          // run's mid-run steering drain delivers it into that run's next
          // model call (its own settle drain, if the loop is already past
          // every drain).
          if (next !== undefined) {
            if (busy) {
              queueRef.current = [next, ...queueRef.current];
              queued = [...queueRef.current];
              emit();
            } else {
              startRun(next, false);
            }
          }
          // M61 §1: a scheduled task that armed during the run fires now —
          // one run, straight from the pending queue (no catch-up by count).
          // M64-A §A: an accepted peer message that armed during the run
          // rides the same settle seam, strictly after scheduled work.
          // Report 95 R2 follow-up: the same busy re-check as the drain
          // above — the idle emit already ran subscribers, so a racing
          // startRun may hold busy here, and the take is DESTRUCTIVE: guard
          // BEFORE it. The armed fire stays put; the racing run's
          // low-priority take lane delivers it before its next model call
          // (or the next pollCron/pollPeer tick / settle seam, once idle).
          else if (!busy) {
            // 121 §4（a reference harness budget death salvage）— the budget-dead goal's
            // wrap-up round, strictly BEFORE cron/peer/child-mail: the dying
            // goal's last answer outranks scheduled work. ONE round per
            // crossing (armed above at the crossing settle; cleared by any
            // run start, including this one). The persisted prompt is the
            // user-visible turn; the directive rides the budget note onto
            // this run's first model call (MetaNote projection).
            if (pendingBudgetSalvage) {
              pendingBudgetSalvage = false;
              appendHistory({ kind: "notice", text: "🪫 目标预算已耗尽——触发最后一次收尾回答（总结已完成/未完成/成果落盘）" });
              startRun(GOAL_BUDGET_SALVAGE_PROMPT, false);
            } else if (
              runOk && runEndCause === null
              && shouldTaskContinue({ messages: state.messages, mode: activeSession.mode, pendingPermission: pendingPermission !== null, continueCount: taskContinueCount }).cont
            ) {
              // 2026-12-25 task-autocomplete（裁定 C）：run 自然收口（非 abort/
              // 非 shutdown）且无排队 steer 且判决=续。auto 档全自动（提问当
              // 报告收下）；workspace/ask/plan 只灭假停（实质提问停——纯函数
              // 侧启发式）。权限卡在场恒停。不续时落到原 else（cron/peer 调度
              // 照常）——续跑只在真续时占用本缝。
              const verdict = shouldTaskContinue({ messages: state.messages, mode: activeSession.mode, pendingPermission: pendingPermission !== null, continueCount: taskContinueCount });
              taskContinueArmed = true;
              startRun(taskContinueMessage(verdict.anchor), false);
            } else if (runOk && runEndCause === null && taskContinueCount >= TASK_CONTINUE_CAP) {
              // CAP 耗尽：自然停 + 中文提示（不炸不重试；board 未完是诚实状态）。
              appendHistory({ kind: "notice", text: `任务续跑已达上限（${TASK_CONTINUE_CAP} 次）——todo board 尚有未完项，请检查是否需要新指令` });
            } else {
              const scheduled = drainCronInjection();
              if (scheduled !== undefined) {
                appendHistory({ kind: "notice", text: `⏰ ${truncate(scheduled, 80)}` });
                startRun(scheduled, false);
              } else {
                const peer = o.peer?.takeInjection();
                if (peer !== undefined) {
                  appendHistory({ kind: "notice", text: `📬 ${truncate(peer.split("\n")[0] ?? "", 80)}` });
                  startRun(peer, false);
                } else {
                  // ω99-57: child mail, strictly after peer (same order as the
                  // mid-run take lane above).
                  const childMailText = o.childMail?.take();
                  if (childMailText !== undefined) {
                    appendHistory({ kind: "notice", text: `📨 ${truncate(childMailText.split("\n")[0] ?? "", 80)}` });
                    startRun(childMailText, false);
                  }
                }
              }
            }
          }
        }
      }
    })();
  };


  // ω99-289（续，标记见上）— 失败重试的分支重链缝（continueSession 错误臂
  // 的第三步）。/edit 分支的 fork 链接挂在新 user 回合的 parentUuid 上
  // （startRun 落盘）；continueRun 重试轮没有 user 回话，而 loop 自己 push
  // 的 assistant/tool 消息不带 uuid/链接——若无链接，重试轮在盘上线性尾随
  // 旧合成错误条目，下次 resume 会把它读回活动链（「孤儿在树」落空）。此缝
  // 一次性包装宿主持久化回调（onBeforeToolDispatch/onRunComplete——消息落
  // 盘的唯一通道，startRun 调用时读取 o 上的现值），在重试轮**第一条新消息
  // 持久化之前**给它盖 parentUuid=失败点前驱的 key：其后所有新消息线性尾随
  // 它，链走新支——旧错误条目孤儿在树（append-only 一字不动，重试=分支不
  // 是删除；连续重试每次链同一前驱，多条错误支并存）。守卫：①单发——首发
  // 即解除（o 重绑回原回调，model-swap 重绑同款先例）；②前缀完整性——
  // tier-2 压缩会把 state.messages 整体换血，前缀断则放弃盖链（退回旧行
  // 为，诚实保守）；③首条新消息必须尚无 parentUuid——plain submit 的 user
  // 回话自带链接（或空会话首条无前驱），绝不误盖。重试被租约拒绝等零回调
  // 场景由下一个 run 的首发安全收敛：形状不合即不盖、只解除。
  const armRetryLink = (): void => {
    if (o.onBeforeToolDispatch === undefined && o.onRunComplete === undefined) return; // 无持久化面：无盘可孤儿化
    const preRun = [...state.messages];
    if (preRun.length === 0) return;
    const predKey = nodeKey(preRun[preRun.length - 1] as AgentMessage);
    const origBefore = o.onBeforeToolDispatch;
    const origComplete = o.onRunComplete;
    const disarm = (): void => {
      o = {
        ...o,
        ...(origBefore !== undefined ? { onBeforeToolDispatch: origBefore } : {}),
        ...(origComplete !== undefined ? { onRunComplete: origComplete } : {}),
      };
    };
    const stamp = (messages: readonly AgentMessage[]): void => {
      disarm(); // 单发：无论命中与否，首发即解除
      if (messages.length < preRun.length) return;
      for (let i = 0; i < preRun.length; i += 1) if (messages[i] !== preRun[i]) return;
      const first = messages[preRun.length];
      if (first === undefined || first.parentUuid !== undefined) return;
      (messages as AgentMessage[])[preRun.length] = { ...first, parentUuid: predKey };
    };
    o = {
      ...o,
      ...(origBefore !== undefined
        ? {
            onBeforeToolDispatch: (messages: readonly AgentMessage[]) => {
              stamp(messages);
              return origBefore(messages);
            },
          }
        : {}),
      ...(origComplete !== undefined
        ? {
            onRunComplete: (messages: readonly AgentMessage[]) => {
              stamp(messages);
              origComplete(messages);
            },
          }
        : {}),
    };
  };

  // 用户裁定 12-19（所有输入框设置=会话级）——护盾档的统一落地面：setMode
  // （用户切换，record=true）与 resume 重放（restoreMode 缝，record=false）
  // 共用同一纪律（变量+emit+ω99-233 引导注记+M64-A peer tier 跟随）。写侧：
  // 切换落 mode_change 条目（append-only，与 model_change 同族的
  // record-where-it-happened——读侧 resume 重放扫最后一条）；重放不重复记账。
  // best-effort——条目写失败不回滚（本会话档位已生效，仅下次 resume 回落
  // 启动默认）。P0-5 语义保持：全局 defaultMode 零写入（设置页是唯一写口）。
  const landMode = (next: Mode, record: boolean): void => {
    const prev = activeSession.mode;
    activeSession.mode = next;
    emit();
    // ω99-233: 进/出 auto 的模型侧引导（见 modeSteeringNote 注记）——
    // 追加语义（append-only、随下次首个模型调用单次冲刷），M24 零代价；
    // 不进 appendHistory notice（UI 已有 modechip 示档）。
    const note = modeSteeringNote(next, prev);
    if (note !== null) metaNotes.push({ text: note, source: "权限档位" });
    // M64-A fix: the peer tier follows the LIVE mode (the classification
    // matrix and the registry entry both) — shift+tab flips it for every
    // driver-based frontend.
    void o.peer?.setTier(next === "auto" ? "bypass" : "normal").catch(() => {});
    if (record && o.workspaceRoot !== undefined) {
      const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
      void store.appendEntry(sessionId, { type: "mode_change", data: { mode: next, at: new Date().toISOString() } })
        .catch(() => { /* best-effort：本会话档位已生效，仅 resume 重放回落启动默认 */ });
    }
  };

  // 内核架构弧 P3 T3.3 —— 会话存取/恢复/压缩触发族外提至
  // driver/persistence.ts（纯搬家：/rewind /compact /edit /tree /switch
  // 命令面、loadHistory/resume/continueSession/会话清单与回收站、压缩恢复
  // 事件逐字搬；闭包变量经 PersistenceCore 活视图显式传参，零模块级状态）。
  const persistenceCore: PersistenceCore = {
    get o() { return o; },
    get sessionId() { return sessionId; },
    get state() { return state; },
    get busy() { return busy; },
    get modelLive() { return activeSession.modelLive; },
    // 用户裁定 12-19（会话级状态架构收敛）——会话运行时的换入缝三件：换
    // sessionId 的统一入口（loadHistory/resume 采纳经 setSessionId(runtime)
    // 内部走 swap；这里暴露给 persistence 的是采纳路的构建/自读/换入面）。
    // 旧的单字段 setter（modelLive/agentWorkspaceRoot）与 restoreMode/
    // bootModelLive/bootMode 随重放块收敛退役——写侧只写当前会话的字段。
    swapSessionRuntime,
    currentSessionRuntime,
    adoptedSessionRuntime,
    replaySessionRuntimeFromFile,
    get agentWorkspaceRoot() { return activeSession.agentWorkspaceRoot; },
    // scope:"workspace" 过滤能力与 resume 无记录回落读它。
    // 列表过滤根与 resume 无记录回落读它。
    get workspaceContextRoot() { return workspaceContextRoot; },
    get compactionAbort() { return compactionAbort; },
    set compactionAbort(v) { compactionAbort = v; },
    get driverObj() { return driverObj; },
    get goalController() { return goalController; },
    get goalRuntime() { return goalRuntime; },
    get history() { return history; },
    set history(v) { history = v as HistoryEntry[]; },
    get historyOut() { return historyOut; },
    set historyOut(v) { historyOut = v; },
    get live() { return live; },
    set live(v) { live = v; },
    answerBuf,
    reasoningBuf,
    get pendingThinking() { return pendingThinking; },
    set pendingThinking(v) { pendingThinking = v; },
    get ctxTokens() { return ctxTokens; },
    set ctxTokens(v) { ctxTokens = v; },
    get lastPromptTokens() { return lastPromptTokens; },
    set lastPromptTokens(v) { lastPromptTokens = v; },
    get queued() { return queued; },
    set queued(v) { queued = [...v]; },
    queueRef,
    metaNotes,
    get pendingEditCut() { return pendingEditCut; },
    set pendingEditCut(v) { pendingEditCut = v; },
    get rewoundCutKey() { return rewoundCutKey; },
    set rewoundCutKey(v) { rewoundCutKey = v; },
    get planBoard() { return planBoard; },
    set planBoard(v) { planBoard = v; },
    get boardProgress() { return boardProgress; },
    set boardProgress(v) { boardProgress = v; },
    get ctxUnknown() { return ctxUnknown; },
    set ctxUnknown(v) { ctxUnknown = v; },
    get windowBoundaryCount() { return windowBoundaryCount; },
    set windowBoundaryCount(v) { windowBoundaryCount = v; },
    get agentRotationsUsed() { return agentRotationsUsed; },
    set agentRotationsUsed(v) { agentRotationsUsed = v; },
    get lastWorldSnapshot() { return lastWorldSnapshot; },
    set lastWorldSnapshot(v) { lastWorldSnapshot = v; },
    get quotaParks() { return quotaParks; },
    set quotaParks(v) { quotaParks = v; },
    get parked() { return parked; },
    set parked(v) { parked = v; },
    compactInstructionsRider,
    sessionStore,
    get sessionLeases() { return sessionLeases; },
    get agentRootBox() { return agentRootBox; },
    setSessionId,
    resetHistory,
    rebuildSnapshotCatalog,
    clearSkillHooks,
    sessionStartHook,
    sessionEndHook,
    startRun,
    armRetryLink,
    refreshSessionName,
    refreshGitBranch,
    get armFileWatch() { return armFileWatch; },
    sessionIdle,
    worldStateSnapshot,
    appendHistory,
    emit,
    sessionIo: {
      collectSessionRows, driverSessionListFilter, isUnfinishedTail, isErrorTail, sessionNameSource,
      // 调研 137 A1：投影优先（惰性建暖 + 增量 + fail-open 回落 raw-scan）。
      searchSessionFiles: searchSessionFilesWithProjection, countQuotaParkEntries,
      deleteSessionFile, sessionLeaseAlive, restoreSessionFile, listTrashedSessions,
      resumeEntries, resumeEntriesAnchored, receiptNoticesFromEntries, receiptAnchorsFromEntries, rebaseAnchorsToWindow, chainFileIndexesFromEntries,
      // DurableTask 形状不跨文件镜像（分层门）——装配侧一次收窄，体内逐字。
      scheduleRowsOf: scheduleRowsOf as unknown as PersistenceSessionIo["scheduleRowsOf"],
      lastRunsOf, loadSchedulesStore, SCHEDULES_SESSION_ID,
    },
  };
  const {
    recordActiveBranch, loadHistoryFn, rewindTo, rewindTurn,
    editTargets, formatEditList, beginEditFn, allMessagesForTree, currentLeafKey, treeText,
    switchBranchFn, branchLeavesFn, disarmEditFn,
    rewindCommand, compactCommand, editCommand, treeCommand, switchCommand,
    onOutputLimitRecovery, onEmptyFinalRecovery,
    sessions: sessionsFn, searchSessions: searchSessionsFn,
    schedulesList: schedulesListFn, schedulesSetEnabled: schedulesSetEnabledFn,
    schedulesRemove: schedulesRemoveFn, schedulesRunNow: schedulesRunNowFn,
    deleteSessionFn, trashSessions: trashSessionsFn, restoreSession: restoreSessionFn,
    resumeFn, continueSessionFn,
  } = buildPersistence(persistenceCore);

  const submitCore = (text: string, plan: boolean, images?: readonly ImageBlock[], files?: readonly FileBlock[], steer?: "queue" | "now"): SubmitOutcome => {
    // M61 §3: a user prompt resumes a stall-paused goal's evaluation.
    goalController?.onUserPrompt();
    if (busy) {
      // M53 §5: --no-steering disables the queue entirely — the submit is
      // refused with a notice instead of parking (the ablation's whole point:
      // measure runs that never see a mid-run injection).
      if (isFeatureAblated("steering")) {
        appendHistory({ kind: "notice", text: "⚠️ steering 已禁用（--no-steering）——请等待本轮运行结束" }); // ω99-166c-iv: #1
        return "notice";
      }
      // Plan8 T3 — 让位（repl 主通道取线点的 driver 等价缝）：companion 轮在途
      // + 用户 submit → 一次闩中断该 run（脉冲永不凌驾于人）。判定面 =
      // busy（在途）+ gate.currentClaimed（在途轮确系 companion）；中断走
      // interrupt() 全套（挂起 ask deny / stop-tree / 流抢占），停泊队列清空
      // （被中断的陪伴轮不与用户下一轮争道）。闩内后续提交零动作——宁漏让
      // 不乱中断。本条文本照常停泊 steering 队列：abort 收口后 settle drain
      // 即刻起用户轮（不等陪伴轮演完）。steering 禁用档不让位（文本被拒，
      // 中断无处可去）。
      companionYield.maybeYield();
      // Single in-flight run: park the steer in the queue — the loop drains it
      // before the next model call (mid-run steering); if the run has already
      // passed its final drain, the completion seam starts it as a new run.
      // (A plan submission while busy steers the in-flight run as plain text —
      // plan mode is a property of the run, not of a parked steer.)
      queueRef.current = [...queueRef.current, text];
      queued = [...queueRef.current];
      emit();
      // 124b 项 1（codex instant_interrupt）：busy-submit 的抢占档。会话流
      // 四修 spec §3（用户裁定）：缺省 queue——停车即止，在飞模型流跑到
      // 自然结束（排队文本由轮界 take()/结算 drain 落地，「发送打断 LLM」
      // 不再是缺省体验）；显式 now 才即时抢占（用户明确要改主意时）。
      // request() 只中断当前模型调用（工具执行/压缩不受影响）；被弃 partial
      // 由 loop 旁路审计（stream_preempted 事件），循环立即续跑并从 steering
      // 队列取到刚停车的这条文本。模型调用之间的空窗 request() 是无害空操
      // 作（那种提交照旧在轮界落地）。内部调用方（/review 自动提示、plan
      // 执行/修订、skill 替换）不带 steer → 天然继承排队语义（spec 波及
      // 声明）。
      if (steer === "now") streamPreemptRef.current?.request();
      return "steered";
    }
    // ω99-85 (45's parked debt): the fourth concurrency mouth — an idle
    // /compact in flight (busy=false, compactionAbort≠null). Falling through
    // to startRun lands the user turn INSIDE the compaction window:
    // manualCompact finishes from its entry snapshot and REPLACES
    // state.messages wholesale, wiping the turn from memory while its JSONL
    // line chains off a span the boundary just cut. Same law as the busy arm
    // above: attachments cannot park (their refs would strand across the
    // boundary — the routedSubmit busy refusals do not fire, busy is false),
    // a steering ablation refuses the park, text parks in the steering queue
    // for the /compact's settle drain — zero memory, zero disk until the
    // window closes. (A plan submission parks as plain text, the same plan-
    // flag loss the busy-steer arm accepts: plan mode is a property of the
    // run, not of a parked steer.)
    if (compactionAbort !== null) {
      if (images !== undefined || files !== undefined) {
        appendHistory({ kind: "notice", text: "⚠️ compact 进行中无法提交附件——请等其结束后再重新提交" }); // ω99-166c-iv: #3
        return "notice";
      }
      if (isFeatureAblated("steering")) {
        appendHistory({ kind: "notice", text: "⚠️ steering 已禁用（--no-steering）——请等待本轮运行结束" }); // ω99-166c-iv: #2
        return "notice";
      }
      queueRef.current = [...queueRef.current, text];
      queued = [...queueRef.current];
      emit();
      return "steered";
    }
    // M63 §C: the browse-only guard — the wizard boot's placeholder key must
    // never reach a provider (a run would surface a raw 401, the exact
    // cryptic failure the wizard exists to prevent). Refused BEFORE any
    // state changes, with the way back to configuration named. Commands
    // (/provider, /model, the settings ops) still work — the completion path
    // rides them.
    if (o.onProviderSwitch?.isPlaceholderLive?.() === true) {
      appendHistory({
        kind: "error",
        text: "尚未配置任何模型 Key(只读浏览模式)——无法开始对话。在 Web 界面点击「去配置」完成新手向导,或在设置页保存 Key 后重试",
      });
      return "notice";
    }
    startRun(text, plan, images, files);
    return "started";
  };



  // ω99-260: 面一 — the memory faces' data/decide closures. 记忆两库收敛：
  // 三个 op retarget 到新库（.wudao/memory/——pending 人审队列与 confirmed
  // 内核架构弧 P3 T3.5 —— 斜杠命令族（记忆三面/技能 fork/worktree 四助手/
  // /persona 命令面）外提至 driver/commands.ts（纯搬家：函数体逐字搬，闭包
  // 变量经 CommandsCore 活视图，零模块级可变状态）。
  const commandsCore: CommandsCore = {
    get o() { return o; },
    get sessionId() { return sessionId; },
    get busy() { return busy; },
    appendHistory,
    emit,
    metaNotes,
    get submitCore() { return submitCore; },
    get state() { return state; },
    get activeWorktree() { return activeWorktree; },
    set activeWorktree(v) { activeWorktree = v; },
    get pendingWorktreeOp() { return pendingWorktreeOp; },
    set pendingWorktreeOp(v) { pendingWorktreeOp = v; },
    get worktreeOpInFlight() { return worktreeOpInFlight; },
    set worktreeOpInFlight(v) { worktreeOpInFlight = v; },
    get pendingAgentRoot() { return pendingAgentRoot; },
    set pendingAgentRoot(v) { pendingAgentRoot = v; },
    get memorySig() { return memorySig; },
    get sessionStore() { return sessionStore; },
    get personaManualLayerOn() { return personaManualLayerOn; },
    set personaManualLayerOn(v) { personaManualLayerOn = v; },
    personaRecordChainRef: { get chain() { return personaRecordChain; }, set chain(v) { personaRecordChain = v; } },
    get applyAgentRoot() { return applyAgentRoot; },
    get agentWorkspaceRoot() { return activeSession.agentWorkspaceRoot; },
  };
  const {
    memoryAuditStore, memoryListFn, memoryDecideFn, memoryEditFn, runSkillFork,
    writeWorktreeEntry, worktreeStatusText, runWorktreeEnter, runWorktreeExit,
    personaCommand, worktreeCommand,
  } = buildCommands(commandsCore);


  // 内核架构弧 P3 T3.1 —— 模型/供应商/推理档/语言切换族外提至
  // driver/model-switch.ts（纯搬家：case 体与私有助手逐字搬，闭包变量经
  // core 活视图显式传参——getter/setter 读写的就是本工厂闭包里的同一个
  // 变量；新文件零模块级可变状态）。
  const modelSwitchCore: ModelSwitchCore = {
    get o() { return o; },
    swapModelClient: (client) => { o = { ...o, model: client }; },
    noteClientProvider: (provider) => { if (provider !== undefined) clientProviderLive = provider; },
    // 2026-12-24 sidecar 弧（T2）：「换端点必换审核」——模型身份落地的统一
    // 重建缝。工厂缺席（测试直注形状）→ no-op；抛错保留旧实例+警告（审核
    // 不裸奔）。新实例=熔断/缓存清零（换模型=重新建立信任基线）。
    rebuildSidecar: (config) => {
      if (o.sidecarFactory === undefined) return;
      try {
        const next = o.sidecarFactory(config);
        if (next !== undefined) o = { ...o, sidecar: next };
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ 审核分类器切换失败：${err instanceof Error ? err.message : String(err)}——保留旧实例` });
      }
    },
    providerCmd: {
      validateProviderName, providerRows, formatProviderList, recordProviderChange,
      envOnlyProviderResolver, borrowedKeyPoolNote, PROVIDER_SWITCH_CACHE_NOTE,
    },
    get modelLive() { return activeSession.modelLive; },
    set modelLive(v) { activeSession.modelLive = v; },
    get pendingModelApply() { return pendingModelApply; },
    set pendingModelApply(v) { pendingModelApply = v; },
    get pendingProviderApply() { return pendingProviderApply; },
    set pendingProviderApply(v) { pendingProviderApply = v; },
    get modelInFlight() { return modelInFlight; },
    get busy() { return busy; },
    get ctxTokens() { return ctxTokens; },
    get sessionId() { return sessionId; },
    get languageLive() { return languageLive; },
    set languageLive(v) { languageLive = v; },
    appendHistory,
    emit,
    languageFold,
  };
  const {
    applyModelSwitch, applyProviderSwitch, settleParkedSwitches,
    modelCommand, providerCommand, effortCommand, languageCommand,
  } = buildModelSwitch(modelSwitchCore);


  // M80: the conversation wipe shared by the public clear() and the ROUTED
  // /clear (routedSubmit's case below). Everything session-scoped that lives
  // IN the driver resets: messages, the steering queue, the rendered history
  // (plus the reset frame to subscribers), the live overlays, the plan board,
  // and the ctx watermark. The armed /edit cut disarms here too — its branch
  // point belonged to the conversation being dropped (the documented
  // "any swap/clear disarms it" contract, now literally true on both paths).
  const clearConversation = (): void => {
    // M61 §3: /clear drops the goal with it (spec: /clear 连带清除).
    if (goalController !== undefined && goalController.active()) {
      appendHistory({ kind: "notice", text: goalController.clear("/clear") });
    }
    pendingEditCut = null;
    state.messages = [];
    queueRef.current = [];
    queued = [];
    // M80 review R1: the MetaNote queue is pre-clear context (a /rewind
    // files-rewound note, a /switch branch digest, a skill-fork result, the
    // memory-recall note, Slack thread context) — the loop drains the queue
    // into the next run's FIRST model call as <system_note> blocks, so a
    // queued note would ride into the "empty" post-clear conversation. Drain
    // it with the wipe; the external-change prober re-pushes on the next
    // actual change, the recall note re-derives from the next prompt.
    metaNotes.length = 0;
    // 0.3.10：已 take 未发火的来源随清除一起死（其注记已随回滚消亡）。
    takenNoteSources.length = 0;
    // M63-B R1: the system steering lane is pre-clear context as well.
    systemSteerQueue.length = 0;
    // M63-C §3: /clear ends the skill-position scope.
    clearSkillHooks("/clear");
    // ω99-56: /clear also ends the approval-gate posture (a fresh session
    // starts unarmed; compaction deliberately does NOT — fail-closed).
    disarmApprovalGate("/clear");
    history = [];
    historyOut = history;
    resetHistory();
    live = { reasoning: "", answer: "", busyTools: [] };
    // ω99-41: epoch reset — buffer and live wipe as a pair.
    answerBuf.reset();
    reasoningBuf.reset();
    pendingThinking = undefined;
    boardProgress = null;
    planBoard = null;
    planRun = false;
    // Fresh session: the watermark starts unmeasured, and a stale prompt-usage
    // number from the cleared context must not mask the next run's estimate.
    ctxTokens = null;
    lastPromptTokens = 0;
    emit();
    // M63-A: /clear is a session boundary — fired in the shared wipe so BOTH
    // the routed /clear (which then rotates the session id) and frontends
    // calling clear() directly see it exactly once.
    sessionStartHook("clear");
    // M63-B: the PREVIOUS session ends here (SessionEnd).
    sessionEndHook("clear");
  };

  // The routing seam (M43-A Task 3). Driver-executable commands and
  // @-mention expansion run HERE; UI-presentational commands return
  // "frontend" untouched. The parse names mirror parseReplCommand's routing
  // (builtin > plugin > extension), so both frontends agree on every line.
  const routedSubmit = (text: string, submitOpts?: { readonly plan?: boolean; readonly expand?: boolean; readonly images?: readonly ImageBlock[]; readonly files?: readonly FileBlock[]; readonly steer?: "queue" | "now" }): SubmitOutcome => {
    const expand = submitOpts?.expand !== false;
    // M79 §5: the submit envelope's optional images. Admission is fail-closed
    // BEFORE any routing side effect: junk blocks refuse with a notice, a
    // mid-run submit parks TEXT ONLY (an image steer is refused rather than
    // silently stripped — nothing may strand admitted attachments), and any
    // routed COMMAND refuses images (the command registry has no
    // `input.images` declaration slot yet — M80 TODO, dsh
    // CommandDefinition.input.images, research 40 §3).
    const images = submitOpts?.images !== undefined && submitOpts.images.length > 0 ? submitOpts.images : undefined;
    if (images !== undefined) {
      if (!images.every((b) => isValidImageBlock(b))) {
        appendHistory({ kind: "notice", text: "⚠️ 提交时图片块无效（应为 {kind:'image', ref:{attachmentId, mediaType, byteLength}}）——未提交任何内容" }); // ω99-166c-iv: #12
        return "notice";
      }
      if (busy) {
        appendHistory({ kind: "notice", text: "⚠️ 运行中无法提交图片——请等本轮结束后再重新提交" }); // ω99-166c-iv: #13
        return "notice";
      }
    }
    // ω99-55: the file lane, the same fail-closed law (junk blocks / a busy
    // run / a routed command each refuse with a notice — nothing strands).
    const files = submitOpts?.files !== undefined && submitOpts.files.length > 0 ? submitOpts.files : undefined;
    if (files !== undefined) {
      if (!files.every((b) => isValidFileBlock(b))) {
        appendHistory({ kind: "notice", text: "⚠️ 提交时文件块无效（应为 {kind:'file', name, bytes, attachmentId:'sha256:<hex>'}）——未提交任何内容" }); // ω99-166c-iv: #14
        return "notice";
      }
      if (busy) {
        appendHistory({ kind: "notice", text: "⚠️ 运行中无法提交文件——请等本轮结束后再重新提交" }); // ω99-166c-iv: #15
        return "notice";
      }
    }
    if (submitOpts?.plan === true) {
      // A pre-flagged plan submission (the /plan path below and the one-shot
      // seam): the envelope is already built — no re-parse, no expansion.
      return submitCore(text, true, images, files, submitOpts?.steer);
    }
    if (!expand) {
      // A pre-built envelope (plugin/extension invocation): verbatim.
      return submitCore(text, false, images, files, submitOpts?.steer);
    }
    const cmd = parseReplCommand(text, (o.pluginCommands ?? []).map((c) => c.name), (o.extensionCommands ?? []).map((c) => c.name), o.skills ?? []);
    // ui-review-r5 C1: an IMAGE-ONLY send (empty text + staged images) is a
    // PROMPT — parseReplCommand("") parses as noop, so the command-mismatch
    // refusal below would reject exactly what the web composer arms for
    // ("look at this screenshot"). Nothing to parse → straight to the core
    // submit path (the busy-steer/browse-guard/queueing arms live there).
    // ω99-55: a FILE-ONLY send arms the same way ("review this pdf").
    if ((images !== undefined && images.length > 0) || (files !== undefined && files.length > 0)) {
      if (text.trim() === "") {
        return submitCore(text, true, images, files, submitOpts?.steer);
      }
    }
    if ((images !== undefined || files !== undefined) && cmd.kind !== "prompt") {
      appendHistory({ kind: "notice", text: `⚠️ 附件无法随命令 "${text.split(/\s/)[0] ?? text}" 提交（尚无命令声明附件输入）——未提交任何内容` }); // ω99-166c-iv: #16
      return "notice";
    }
    switch (cmd.kind) {
      case "noop":
        return "noop";
      // M80: /clear — the driver-owned reset. The TUI/REPL intercept /clear
      // BEFORE submit (their frontends own the confirm flow and the id
      // rotation), so this arm runs only for frontends that submit the line
      // verbatim (web/WS, Slack, direct API consumers) — and for them THIS is
      // the whole clear: the conversation state is wiped so the NEXT model
      // request serializes an empty prompt (before M80 the "cleared" context
      // silently rode along), the session id rotates to a fresh segment, and
      // the boundary marker lands on the old id's JSONL. Why a fresh id
      // instead of a branch cut: core's resume projection is per-id linear
      // (resumeChain walks parentUuid from the recorded active_branch leaf;
      // an "empty leaf" is not representable — an empty leafKey is skipped
      // and the load falls back to the flattened file), so the segment id IS
      // the clear boundary; resume of the pre-clear id still reaches the old
      // content, untouched. Cache note (the M24 invariant): the next request
      // runs on a COLD prefix — expected and fine. A clear is a boundary, not
      // a cache violation: nothing rewrote history bytes anywhere; the
      // post-clear conversation starts a fresh JSONL and warms its own
      // prefix from turn one.
      case "clear": {
        if (busy) {
          appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /clear（任务进行中）" });
          return "notice";
        }
        const from = sessionId;
        clearConversation();
        // P0-3 用户裁定 12-18（工作区=会话配置）：新对话默认落**上下文根**——
        // 轮换点把活根对齐 workspaceContextRoot（新段的归属记账由
        // pendingRootSegment 延迟到首条 user 轮落 workspace_root=活根，同值）。
        // 用户裁定 12-19（会话级状态架构收敛）：轮换=换 sessionId——setSessionId
        // 缺省 runtime 即 fresh 运行时（模型/强度/护盾回落启动默认 + 根落上下
        // 文根），整个换掉 activeSession；本块只剩人可见/模型可见的两条回执
        // （移动才发——symlink 同目录形的冗余迁移不值一条噪音回执）。移动走
        // 统一换入缝的同步 footing（box/watch/branch + <workspace_changed>
        // MetaNote——新会话首次模型调用的诚实工作目录告知，M24 前缀纪律：投
        // 影通道，永不落盘）。contextRoot 本身不动（用户的上下文不随轮换漂移）。
        const prevRoot = activeSession.agentWorkspaceRoot;
        setSessionId(newSessionId());
        if (activeSession.agentWorkspaceRoot !== prevRoot) {
          appendHistory({ kind: "notice", text: `工作区上下文已随新会话切换 → ${basename(activeSession.agentWorkspaceRoot)} (${activeSession.agentWorkspaceRoot})` });
          metaNotes.push({ text: `<workspace_changed path="${activeSession.agentWorkspaceRoot}">`, source: "工作区变更" });
        }
        // 前缀账本（评审修 3）：/clear = 整段历史替换 + 轮换——声明
        // history_rewrite 并重置主链（下一调用回到 first/session_start）。
        o.prefixLedger?.declare("history_rewrite");
        o.prefixLedger?.resetStream("main");
        // The fresh segment is nameless — the pre-clear session's name must
        // not ride the new id's status face.
        setSessionNameCached(null);
        // The scheduler's scope follows the rotation (the setSessionId
        // convention). Frontend-owned bindings (the extensions' session
        // channel, the file-history dir, the spill dir) stay on the pre-clear
        // instances — the web engine binds those per process lifetime, the
        // same as its resume path.
        o.cron?.setSessionId(sessionId);
        if (sessionStore !== undefined) {
          void sessionStore.appendEntry(from, buildClearBoundaryEntry(sessionId)).catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ clear 边界记录未写入：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-iii: #7
          });
        }
        o.onSessionCleared?.({ fromSessionId: from, toSessionId: sessionId });
        // The frontend's identity-based persistence base must follow the
        // wholesale replacement (same contract as /switch's loadHistory) —
        // with it, the next run persists only post-clear turns, under the
        // fresh segment id.
        o.onHistoryReplaced?.(state.messages, sessionId);
        emit();
        return "cleared";
      }
      case "exit":
      case "help":
      case "resume":
      case "pluginCommand":
      case "extensionCommand":
        // UI-presentational / frontend-owned — the caller renders it.
        return "frontend";
      // 内核架构弧 P3：本 case 体逐字外提 driver/commands.ts（纯搬家）。
      case "persona":
        return personaCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/persistence.ts（纯搬家）。
      case "rewind":
        return rewindCommand(cmd);
      // M49 §1: /memory [list|del <id>|ok <id>] — the memory store's command
      // face (workspace-scoped; the store is .wudao/memory.jsonl).
      // M-Memory 弧第二半：新动词面（search/save/forget/list/refresh/on/off）
      // 先走长期记忆（.wudao/memory/memory.jsonl）；旧动词（del/ok/edit/dream）
      // 回落 M49 原面。
      case "memory": {
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（memory 不可用——无工作区）" }); // ω99-166d-ii: #17（括号 notice 族中文化）
          return "notice";
        }
        // 前缀账本声明戳（评审修 3）：/memory refresh 的长期记忆注入块走
        // 尾缀换轨（replaceSystemPrompt 同形）——prompt_tail_append。
        o.prefixLedger?.declare("prompt_tail_append");
        void (async () => {
          const lts = longtermMemoryRuntimeFor();
          const ltsText = lts === undefined
            ? undefined
            : await runLongtermMemoryVerb({ workspaceRoot: o.workspaceRoot as string, verbArgs: cmd.args, runtime: lts, state });
          if (ltsText !== undefined) return ltsText;
          return runMemoryCommand(
            o.workspaceRoot as string,
            cmd.args,
            // ω-4f: the dream verb's session model + registry (other verbs
            // ignore it; a registry-less session gets the usage line instead).
            o.agentsRegistry !== undefined ? { model: o.model, registry: o.agentsRegistry } : undefined,
          );
        })()
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ memory 命令失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #8 failed 回执中文化（command→命令；memory token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // ω99-3a: /refine [instructions]|rollback <refineId> — the Continual
      // Harness session refiner (the same engine the REPL lane runs). The
      // driver threads the session model + live trajectory; runRefineCommand
      // owns the pending/rollback discipline. Busy-safe like /memory: the
      // plan rides a one-shot prompt, the apply is store-only.
      case "refine": {
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（refine 不可用——无工作区）" }); // ω99-166d-ii: #18（括号 notice 族中文化）
          return "notice";
        }
        void runRefineCommand(o.workspaceRoot, cmd.args, { model: o.model, messages: state.messages })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ refine 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #9 failed 回执中文化（refine token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // ω99-62: /find — the TUI overlay's graceful degradation, driver lane.
      // One arm covers every frontend that submits through this routing
      // seam (web/desktop via `wudao ui`, Slack, direct API consumers); the
      // TUI never reaches here (app.tsx intercepts /find before its parse —
      // test-pinned), and the readline REPL answers the same bytes from its
      // own chain branch. A notice, not an error: the command is REAL, it
      // just lives on a surface this frontend doesn't have — the copy says
      // what it does and names the cross-session sibling (/search). Bare
      // /find answers the same shape (the copy carries the usage pointer);
      // works mid-run for free — nothing starts, no model call, no JSONL.
      case "find": {
        appendHistory({ kind: "notice", text: FIND_TUI_ONLY_NOTICE });
        return "notice";
      }
      // M49 §3: /search <query> — CJK-aware search across .wudao/sessions
      // (the same engine the `wudao sessions search` subcommand uses).
      case "search": {
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（search 不可用——无工作区）" }); // ω99-166d-ii: #19（括号 notice 族中文化）
          return "notice";
        }
        void runSessionSearch(o.workspaceRoot, cmd.query)
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ search 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #10 failed 回执中文化（search token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "btw":
        return btwCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/persistence.ts（纯搬家）。
      case "compact":
        return compactCommand(cmd);
      // M52 §3: /context — the occupancy report over the REAL projection (compact boundary → clear → microcompact, then counting). The notice entry renders in every driver frontend (TUI + Web).
      case "context": {
        appendHistory({
          kind: "notice",
          text: formatContextReport(
            buildContextReport({
              systemPrompt: state.systemPrompt,
              tools: state.tools,
              messages: state.messages,
              contextWindowTokens: o.compaction?.contextWindowTokens ?? 64_000,
            }),
          ),
        });
        return "notice";
      }
      // 内核架构弧 P3：本 case 体逐字外提 driver/persistence.ts（纯搬家）。
      case "edit":
        return editCommand(cmd);
      // PB-2（探针基础设施弧）— /probe：探针遥测直读查询（读面 notice；busy
      // 安全——零模型调用，/context 同族；REPL 本地处理，此路覆盖 TUI/Web submit）。
      case "probe": {
        appendHistory({ kind: "notice", text: formatProbeReport(getDefaultProbeBus(), parseProbeArgs(cmd.args)) });
        return "notice";
      }
      // 内核架构弧 P3：本 case 体逐字外提 driver/persistence.ts（纯搬家）。
      case "tree":
        return treeCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/persistence.ts（纯搬家）。
      case "switch":
        return switchCommand(cmd);
      // M55 §A2: /status — the offline one-pager from the driver's own live state (version/mode/session/ctx/watermark + the loaded surfaces).
      case "status": {
        // M55 §B7: the live overlay (initial sessionMeta + any /model //effort
        // switches) — /status shows what the NEXT request will carry.
        const meta = activeSession.modelLive;
        const keySnapshot = o.statusline?.keys?.snapshot();
        appendHistory({
          kind: "notice",
          text: formatStatusReport({
            version: VERSION,
            provider: meta.provider,
            model: meta.model,
            mode: modeLabel(activeSession.mode),
            sessionId,
            ctx: ctxTokens === null ? null : { used: ctxTokens.used, window: ctxTokens.window },
            ...(keySnapshot !== undefined ? { keys: keySnapshot } : {}),
            // ω99-83: the frontend's holder — 42's reasoning line on the
            // driver lanes, same conditional-spread form as the keys line.
            ...(o.mandatoryRepairArmed?.current ? { reasoningMandatoryPreArmed: true } : {}),
            surfaces: {
              skills: (o.skills ?? []).length,
              plugins: (o.pluginCommands ?? []).length,
              extensions: (o.extensionCommands ?? []).length,
              mcp: o.tools.filter((t) => t.name.startsWith("mcp__")).length,
              tools: o.tools.length,
            },
          }),
        });
        return "notice";
      }
      // M55 §A3: /cost — session totals folded from the usage events + the
      // wall clock since the driver was created. M56 §3: the registry summary
      // adds the $ line (priced) + the unpriced≠free note. P0-4 (96 队列):
      // `scope: "all"` swaps in the cross-session wallet view (.wudao/costs.jsonl)
      // — the ledger renders first, then the lazy balance fetch appends its line(s) (unconfigured → silent; failure → one line;
      // the ≤8s wait rides the command's async notice, never the submit path).
      case "cost": {
        if (cmd.scope === "all") {
          if (o.workspaceRoot === undefined) {
            appendHistory({ kind: "notice", text: "（cost 全景不可用——无工作区）" }); // ω99-166d-ii: #21（括号 notice 族中文化）
            return "notice";
          }
          const root = o.workspaceRoot;
          void (async () => {
            try {
              const agg = aggregateCostLedger(readCostLedger(root));
              let balance: WalletBalanceOutcome | undefined;
              try {
                balance = await fetchWalletBalance({ provider: activeSession.modelLive.provider });
              } catch (err) {
                balance = { balanceError: err instanceof Error ? err.message : String(err) };
              }
              appendHistory({ kind: "notice", text: renderWalletReport(agg, balance ?? {}) });
            } catch (err) {
              appendHistory({ kind: "notice", text: `⚠️ cost all 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #14 failed 回执中文化（cost all 子命令 token 保留 ASCII；err 三元原样）。
            }
          })();
          return "notice";
        }
        const costSummary = o.costRegistry?.summary();
        appendHistory({
          kind: "notice",
          text: formatCostReport(usageTotals, { startedAt, ...(costSummary !== undefined ? { cost: costSummary } : {}) }),
        });
        return "notice";
      }
      // M55 §A4: /rename <name> — append a fresh session_name entry (the store is append-only; the last entry wins on read, so /resume and /search pick the new name up with no rewrite).
      case "rename": {
        const v = validateSessionName(cmd.name);
        if (!v.ok) {
          appendHistory({ kind: "notice", text: v.error });
          return "notice";
        }
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（rename 不可用——无工作区）" }); // ω99-166d-ii: #22（括号 notice 族中文化）
          return "notice";
        }
        void renameSession({ workspaceRoot: o.workspaceRoot, sessionId, name: v.name })
          .then((r) => {
            appendHistory({ kind: "notice", text: r.notice });
            setSessionNameCached(r.name); // the rename landed — the face follows
            o.onSessionRenamed?.(r.name);
            // M64-A §A: the peer registry follows the rename (list_agents /
            // send_message addressing picks the new name up immediately).
            void o.peer?.rename(r.name).catch(() => {});
          })
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ rename 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #15 failed 回执中文化（rename token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // M55 §A5: /diff — git uncommitted (porcelain + stat) plus this
      // session's per-turn file journal (the /rewind data face).
      case "diff": {
        void runDiffCommand({
          workspaceRoot: o.workspaceRoot ?? "",
          ...(o.fileHistory !== undefined ? { fileHistory: o.fileHistory } : {}),
        })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ diff 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #16 failed 回执中文化（diff token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // 前缀账本 L3：/ctx-diff [n]——缺省最近两次；回溯窗外诚实拒绝。
      // 评审修 7：未挂载与「挂载但无记录」分开说（TUI/Web 驱动道挂载，
      // 传统 REPL 道不挂载）。
      case "ctxDiff": {
        const text =
          o.prefixLedger !== undefined
            ? formatCtxDiffReport(o.prefixLedger, { ...(cmd.n !== undefined ? { n: cmd.n } : {}) })
            : "（ctx-diff）前缀账本未挂载——本命令在驱动面会话（TUI/Web 引擎道）可用。";
        appendHistory({ kind: "notice", text });
        return "notice";
      }
      // M55 §A6 + M62 §3: /config — the effective-settings view; `set local
      // <k> <v>` writes the local tier (auto-gitignored on first write).
      case "config": {
        void runConfigCommand({ workspaceRoot: o.workspaceRoot ?? "", args: cmd.args })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ config 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #17 failed 回执中文化（config token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // M55 §B10: /review and /security-review — template prompt commands
      // over the CURRENT UNCOMMITTED diff. The request lands as a user
      // message and the normal loop runs (the model reads what it needs);
      // the security variant pins the audit checklist. No diff (or not a
      // repo) → a notice, never an empty review run.
      case "review":
      case "securityReview": {
        if (busy) {
          appendHistory({ kind: "notice", text: `⚠️ 运行中无法 ${cmd.kind === "securityReview" ? "/security-review" : "/review"}` }); // ω99-166c-iv: #17
          return "notice";
        }
        const security = cmd.kind === "securityReview";
        const focus = cmd.focus;
        void (async () => {
          try {
            // P1-7: the review reads the tree the agent works in — the LIVE
            // operation root (a /worktree enter must review the worktree's
            // diff, not the original repo's).
            const diff = await collectUncommittedDiff(createGitFn(activeSession.agentWorkspaceRoot));
            if (!diff.repo) {
              appendHistory({ kind: "notice", text: `（${security ? "安全审查" : "审查"}不可用——不是 git 仓库）` }); // ω99-166c-iv: #18
              return;
            }
            if (!hasReviewableContent(diff)) {
              appendHistory({ kind: "notice", text: formatNoDiffNotice(activeSession.agentWorkspaceRoot) });
              return;
            }
            if (busy) {
              appendHistory({ kind: "notice", text: "⚠️ 收集 diff 期间一轮运行开始了——请重试审查" }); // ω99-166c-iv: #19
              return;
            }
            submitCore(buildReviewPrompt({ diff, security, focus }), false);
          } catch (err) {
            appendHistory({ kind: "notice", text: `⚠️ review 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #18 failed 回执中文化（review token 保留 ASCII；err 三元原样）。
          }
        })();
        return "notice";
      }
      // M55 §B11: /mcp — server status from the loaded runtime (config +
      // the session's mcp__ tool lane + the bridge's latency/counter
      // snapshot). Read-only; allowed while busy.
      // P2-16b: "/mcp auth|unauth <server>" routes to the OAuth runner
      // (fire-and-forget — the flow waits up to 5 minutes on a human in a
      // browser; the authorization URL lands as a notice the moment it is
      // built, via the log sink).
      case "mcp": {
        if (cmd.args !== "") {
          void runMcpAuthCommand({
            args: cmd.args,
            workspaceRoot: o.workspaceRoot ?? process.cwd(),
            deps: { log: (line) => { appendHistory({ kind: "notice", text: line }); } },
          })
            .then((text) => { appendHistory({ kind: "notice", text }); })
            .catch((err) => {
              appendHistory({ kind: "notice", text: `⚠️ /mcp 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #19 failed 回执中文化（/mcp 斜杠 token 原样；err 三元原样）。
            });
          return "notice";
        }
        appendHistory({ kind: "notice", text: runMcpStatusCommand({ workspaceRoot: o.workspaceRoot ?? "", toolNames: o.tools.map((t) => t.name) }) });
        return "notice";
      }
      // M55 §B12: /agents — the roster listing (builtin / plugin /
      // workspace, pin + write-scope summaries, shadowing receipts).
      case "agents": {
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（agents 不可用——无工作区）" }); // ω99-166d-ii: #23（括号 notice 族中文化）
          return "notice";
        }
        void runAgentsCommand({ workspaceRoot: o.workspaceRoot, pluginAgents: o.pluginAgents })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ agents 列表失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #20 failed 回执中文化（listing→列表；agents token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // cc-plugins B1: /plugin — the plugin/marketplace command face over the
      // A1/A2 engine (the same one `wudao plugin` drives; notices 中文).
      // Config-only ops run even while busy; the two directory-deleting ops
      // (uninstall, marketplace remove — cascade) refuse with the /clear
      // family notice inside the runner, BEFORE any engine call. A successful
      // mutating op hot-rescans (A3): skills/commands/agents/hooks swap in at
      // the turn boundary; plugin MCP servers stay boot-static (restart
      // applies them — the install notice says so).
      case "plugin": {
        void runPluginSlashCommand({ args: cmd.args, cwd: o.workspaceRoot ?? process.cwd(), busy })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ /plugin 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #21 failed 回执中文化（/plugin 斜杠 token 原样；err 三元原样）。
          });
        return "notice";
      }
      // P1-5 (96 队列): /trust — the workspace trust gate's face. Config-only
      // (reads/writes ~/.wudao/trust.json + the hot rescan), busy-safe like
      // /plugin's config ops; the runner never touches a run's files.
      case "trust": {
        void runTrustCommand({ args: cmd.args, cwd: o.workspaceRoot ?? process.cwd() })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ /trust 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #22 failed 回执中文化（/trust 斜杠 token 原样；err 三元原样）。
          });
        return "notice";
      }
      // P2-13 (96 队列 #13): /constitution — the user constitution's face
      // (status / show / approve / reject over ~/.wudao/constitution*).
      // Config-only, busy-safe like /trust: the writes never touch a run's
      // files; approvals load into the session-static prompt section on the
      // NEXT session start (the receipt says so).
      case "constitution": {
        void runConstitutionCommand({ args: cmd.args })
          .then((text) => appendHistory({ kind: "notice", text }))
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ /constitution 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #23 failed 回执中文化（/constitution 斜杠 token 原样；err 三元原样）。
          });
        return "notice";
      }
      // 内核架构弧 P3：本 case 体与四助手逐字外提 driver/commands.ts（纯搬家）。
      case "worktree":
        return worktreeCommand(cmd);
      // M55 §C1: /add-dir <path> — add a workspace directory.
      case "addDir": {
        const input = cmd.path.trim();
        if (input === "") {
          appendHistory({ kind: "notice", text: "用法：/add-dir <path>" });
          return "notice";
        }
        const validation = validateAddDirPath({
          input,
          cwd: o.workspaceRoot ?? process.cwd(),
          existingPaths: addedDirs,
        });
        if (!validation.ok) {
          appendHistory({ kind: "notice", text: validation.error });
          return "notice";
        }
        addedDirs.push(validation.absPath);
        // Record the session entry if we have a store
        if (sessionStore !== undefined) {
          const entry = buildAddedDirEntry(validation.absPath);
          void sessionStore.appendEntry(sessionId, entry).catch(() => {
            // ignore errors
          });
        }
        appendHistory({ kind: "notice", text: formatAddDirNotice({ absPath: validation.absPath, count: addedDirs.length }) });
        return "notice";
      }
      // M55 §C2: /doctor — health check.
      case "doctor": {
        // Extract API key from the model client if available
        const providerKey = (o.model as unknown as { apiKey?: string })?.apiKey;
        const doctorInput: DoctorInput = {
          cwd: o.workspaceRoot ?? process.cwd(),
          nodeVersion: process.version.slice(1),
          requiredNode: ">=22",
          providerKey,
          settingsPath: o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao", "settings.json") : undefined,
          mcpConfigPath: o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao", "mcp.json") : undefined,
          sessionDir: o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao", "sessions") : undefined,
          wudaoDir: o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao") : undefined,
          evalDir: o.workspaceRoot !== undefined ? join(o.workspaceRoot, ".wudao", "evals") : undefined,
          // M59 §3: web checks (search guidance; fetch always-on).
          ...(o.webDoctor !== undefined ? { web: o.webDoctor } : {}),
          // M61 §4: the durable daemon's status line.
          ...(o.schedule !== undefined ? { schedules: o.schedule.doctorLine() } : {}),
        };
        appendHistory({ kind: "notice", text: formatDoctorReport(doctorInput) });
        return "notice";
      }
      // M55 §C3: /tasks — background agent listing.
      case "tasks": {
        const snapshot = o.agentsRegistry?.status();
        if (snapshot) {
          const rows = buildTaskRows(snapshot);
          appendHistory({ kind: "notice", text: formatTasksReport(rows) });
        } else {
          appendHistory({ kind: "notice", text: "tasks: 后台 agent 注册表不可用" });
        }
        return "notice";
      }
      // 内核架构弧 P3：/model /provider /effort /language 四 case 外提至
      // driver/model-switch.ts（命令体逐字搬，cmd 原样传参）。
      case "model":
        return modelCommand(cmd);
      case "provider":
        return providerCommand(cmd);
      case "effort":
        return effortCommand(cmd);
      case "language":
        return languageCommand(cmd);
      // 内核架构弧 P3：/permissions 命令面外提 driver/permission.ts（纯搬家）。
      case "permissions":
        return permissionsCommand(cmd);
      // M55 §B9: /export [file] — the session as markdown (default
      // .wudao/exports/<session>.md). An existing target is never overwritten
      // silently: the render parks and `ok` confirms.
      case "export": {
        if (o.workspaceRoot === undefined) {
          appendHistory({ kind: "notice", text: "（export 不可用——无工作区）" }); // ω99-166d-ii: #25（括号 notice 族中文化）
          return "notice";
        }
        const meta = activeSession.modelLive;
        void prepareExport({
          workspaceRoot: o.workspaceRoot,
          sessionId,
          fileArg: cmd.file,
          entries: exportEntriesFromHistory(history),
          ...(meta.model !== undefined ? { model: meta.model } : {}),
        })
          .then((r) => {
            if (r.kind === "ok") {
              pendingExport = null;
              appendHistory({ kind: "notice", text: `已导出会话 ${sessionId.slice(0, 8)} → ${r.path}（${r.content.length} 字节）` }); // ω99-166f-iii: #13（→ ${r.path} 路径段保留箭头）
              return;
            }
            pendingExport = { path: r.path, content: r.content };
            appendHistory({ kind: "notice", text: r.hint });
          })
          .catch((err) => {
            appendHistory({ kind: "notice", text: `⚠️ export 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #25 failed 回执中文化（export token 保留 ASCII；err 三元原样）。
          });
        return "notice";
      }
      // M55 §A1: /init — a read-only scan run whose answer carries the
      // AGENTS.md draft; the completion seam parks it as a preview awaiting
      // `ok` (routed in "prompt" below). No file is touched in this run.
      case "init": {
        if (busy) {
          appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /init（任务进行中）" });
          return "notice";
        }
        initDraft = null;
        emit();
        initRun = true;
        // P1-7: /init's probe reads the LIVE operation root — a worktree
        // enter means the draft targets the worktree's tree.
        return submitCore(
          buildInitPrompt({ workspaceRoot: activeSession.agentWorkspaceRoot, hasExisting: hasExistingAgentsMd(activeSession.agentWorkspaceRoot) }),
          false,
        );
      }
      // M37 §1: /plan <goal> — a read-only plan run; the produced board waits
      // for review at the input (ok / 改 <意见>, routed below).
      case "plan": {
        if (busy) {
          appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /plan（任务进行中）" });
          return "notice";
        }
        if (cmd.goal === "") {
          appendHistory({ kind: "notice", text: "用法：/plan <goal>——先只读规划，回 ok 才执行 · 改 <意见> 可修订" });
          return "notice";
        }
        planBoard = null;
        emit();
        planRun = true;
        return submitCore(buildPlanPrompt(cmd.goal), true);
      }
      // M27 /skill:name: resolve against the loaded skills and submit the full
      // SKILL.md as a <skill> user message through the normal prompt path.
      // Unknown → listing notice.
      case "skill": {
        const skill = findSkill(o.skills ?? [], cmd.name);
        if (!skill) {
          appendHistory({ kind: "notice", text: formatSkillError(cmd.name, o.skills ?? []) });
          return "notice";
        }
        // M63-C §3: the skill's frontmatter hooks arm HERE — the invocation
        // is the position's trigger (both the fork and inline paths).
        armSkillHooks(skill);
        // ω99-56: a `approval-gate: file-edits` skill arms the per-path edit
        // approval posture at the same invocation trigger.
        armApprovalGate(skill);
        // M53 §4: `context: fork` executes in an isolated fork instead.
        if (skill.context === "fork") return runSkillFork(skill, cmd.args);
        // cc-plugins D2: invocation-time preprocessing. A body with NO
        // injection syntax stays fully synchronous (the pure substitution
        // pass) — the ordering contract of every pre-D2 skill submit is
        // unchanged. A body that wants dynamic injection goes async: each
        // `!`cmd` / ```! span executes under the trust tiers through
        // decideSkillInjection (the same gate a shell tool call hits);
        // a denial or a failed exec surfaces as a notice and NOTHING is
        // submitted (a half-expanded envelope must never reach the model).
        const expandOpts = {
          sessionId,
          ...(o.workspaceRoot !== undefined ? { workspaceRoot: o.workspaceRoot } : {}),
          prunedFromContext: isSkillPruned(state.messages, skill.name),
        };
        if (!skillBodyNeedsInjection(skill)) {
          return submitCore(buildSubstitutedSkillMessage(skill, cmd.args, expandOpts), false);
        }
        void (async () => {
          try {
            const text = await buildExpandedSkillMessage(skill, cmd.args, {
              ...expandOpts,
              decide: decideSkillInjection,
            });
            submitCore(text, false);
          } catch (err) {
            appendHistory({ kind: "notice", text: `⚠️ 技能 ${skill.name}：${err instanceof Error ? err.message : String(err)}` }); // ω99-166f-iii: #14
          }
        })();
        return "notice";
      }
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "goal":
        return goalCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "mission":
        return missionCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "wish":
        return wishCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "pulse":
        return pulseCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "journal":
        return journalCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "schedule":
        return scheduleCommand(cmd);
      // 内核架构弧 P3：本 case 体逐字外提 driver/lanes.ts（纯搬家）。
      case "loop":
        return loopCommand(cmd);
      case "prompt": {
        // M37 §1: review-time input while a plan board is pending. `ok` (or a
        // short confirmation) executes the board with NORMAL tools; `改 <意见>`
        // runs another read-only plan round; anything else falls through to a
        // normal prompt and the board stays under review.
        if (planBoard !== null) {
          const review = parsePlanReviewInput(cmd.text);
          if (review?.kind === "approve") {
            const board = planBoard;
            planBoard = null;
            emit();
            // 审批痕: the raw confirmation word lands verbatim as a genuine
            // user message BEFORE the wrapper (submitCore's own push links at
            // it as the chain predecessor). M24: pushed at the approval
            // moment — a turn boundary, before the execution run starts,
            // never mid-run.
            appendPlanApprovalTrace(state.messages, cmd.text);
            return submitCore(buildPlanExecutionPrompt(board), false);
          }
          if (review?.kind === "revise") {
            planRun = true;
            return submitCore(buildPlanRevisionPrompt(review.feedback), true);
          }
        }
        // M55 §A1: a parked /init draft consumes an approval exactly like a
        // plan board (`ok` — the same PLAN_APPROVAL_WORDS); any other input
        // stays a normal prompt and the draft keeps waiting. THE WRITE: an
        // existing AGENTS.md gets a dated append, never an overwrite.
        if (initDraft !== null) {
          const review = parsePlanReviewInput(cmd.text);
          if (review?.kind === "approve") {
            const d = initDraft;
            initDraft = null;
            void applyInitDraft({ workspaceRoot: activeSession.agentWorkspaceRoot, draft: d.content })
              .then((r) => appendHistory({ kind: "notice", text: r.notice }))
              .catch((err) => {
                appendHistory({ kind: "notice", text: `⚠️ /init 写入失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #30 failed 回执中文化（write→写入；/init 斜杠 token 原样；err 三元原样）。
              });
            return "notice";
          }
        }
        // M55 §B9: a parked /export overwrite confirmation — same `ok`
        // convention; any other input cancels (the render is dropped).
        if (pendingExport !== null) {
          const review = parsePlanReviewInput(cmd.text);
          if (review?.kind === "approve") {
            const pending = pendingExport;
            pendingExport = null;
            void writeExportFile(pending.path, pending.content)
              .then(() => appendHistory({ kind: "notice", text: `exported → ${pending.path} (确认后已覆写)` })) // ω99-166c-iii: #11
              .catch((err) => {
                appendHistory({ kind: "notice", text: `⚠️ /export 写入失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #31 failed 回执中文化（write→写入；/export 斜杠 token 原样；err 三元原样）。
              });
            return "notice";
          }
          pendingExport = null;
          appendHistory({ kind: "notice", text: "（导出已取消——目标文件未改动）" }); // ω99-166f-iii: #15
          // fall through: the cancelling input is also a normal prompt
        }
        // M34 §2: expand @<path> mentions in the raw prompt BEFORE it enters
        // the conversation (read_file constraints + the <file> envelope).
        // Notices surface as dim lines; expansion must never block a prompt —
        // a failure falls back to the raw text. No workspaceRoot → verbatim.
        // 会话流四修 spec §3：这是用户自己的 prompt 通道（含 @-mention 展开
        // 后的文本）——steer 档随迁（缺省/absent = queue；"now" = 停车+抢占）。
        // 系统侧生成的提交（/review 自动提示、plan 执行/修订、skill 替换）
        // 不带 steer → 天然继承排队语义（spec 波及声明）。
        if (o.workspaceRoot === undefined) return submitCore(cmd.text, false, images, files, submitOpts?.steer);
        void (async () => {
          let expanded = cmd.text;
          try {
            const mention = await expandMentions(cmd.text, o.workspaceRoot as string);
            for (const n of mention.notices) appendHistory({ kind: "notice", text: n });
            expanded = mention.text;
          } catch {
            // fall back to the raw text
          }
          // steer 档直传：非 busy 时 submitCore 不读它（新 run 照常起跑），
          // busy 臂才分档——档位属于提交时刻的用户意图。
          submitCore(expanded, false, images, files, submitOpts?.steer);
        })();
        return busy ? "steered" : "started";
      }
    }
  };

  /** M61 review fix: the registry label for an evaluator usage row — its own
   *  model name when the row carries one (the matrix-cheap client), else the
   *  session's model (the effort=low fallback). */
  const evaluatorLabelFor = (_u: import("@wudao-org/core").ModelUsage): string =>
    goalEvaluatorLabelRef.current ?? o.statusline?.model ?? "evaluator";
  const goalEvaluatorLabelRef: { current?: string } = {};

  // 内核架构弧 P3 T3.4 —— 车道装配与状态族外提至 driver/lanes.ts（纯搬家：
  // /btw 侧问车道、五胞胎空闲缝 + companion 车道、空闲 microcompact、
  // steering take、/goal /mission /wish /pulse /journal /schedule /loop 命令面、
  // goal/loop/goalRuntime 控制器装配逐字搬；族私有状态住 buildLanes 闭包，
  // 工厂级状态经 LanesCore 活视图，零模块级可变状态）。
  const lanesCore: LanesCore = {
    get o() { return o; },
    get sessionId() { return sessionId; },
    get state() { return state; },
    get busy() { return busy; },
    get interrupted() { return interrupted; },
    get compactionAbort() { return compactionAbort; },
    get active() { return active; },
    get disposed() { return disposed; },
    get queued() { return queued; },
    set queued(v) { queued = [...v]; },
    queueRef,
    systemSteerQueue,
    metaNotes,
    get modelLive() { return activeSession.modelLive; },
    get lastPromptTokens() { return lastPromptTokens; },
    set lastPromptTokens(v) { lastPromptTokens = v; },
    get lastUsageFingerprint() { return lastUsageFingerprint; },
    set lastUsageFingerprint(v) { lastUsageFingerprint = v; },
    get ctxUnknown() { return ctxUnknown; },
    set ctxUnknown(v) { ctxUnknown = v; },
    startRun,
    routedSubmit,
    sessionIdle,
    get driverObj() { return driverObj; },
    get continueParkedSession() { return continueParkedSession; },
    goalRuntimeRef,
    get usageTotals() { return usageTotals; },
    set usageTotals(v) { usageTotals = v; },
    appendHistory,
    emit,
    get sessionStore() { return sessionStore; },
    get history() { return history; },
    get submitCore() { return submitCore; },
    laneIo: {
      truncate, parseScheduleCommand,
      createCompanionTurnGate, createCompanionYieldDecision,
      QUOTA_PARK_REARM_CAP, QUOTA_PARK_REARM_MS, quotaWakeOf, quotaWakePrompt,
      CRON_POLL_MS, BG_STATUS_POLL_MS,
      RECAP_MIN_NEW_MESSAGES, RECAP_QUERY_SOURCE, buildRecapRequest, composeRecapStats, countNewMessages, sanitizeRecap,
    },
  };
  const {
    startLanes, resetSideTurns, touchLastSettle, enqueueSideQuestion,
    bgPoll, cronSeam, peerSeam, monitorSeam, childMailSeam, detachSeam, companionSeam,
    detachLane, companionTurnGate, companionYield,
    drainCronInjection, makeSteeringTake, makeSteeringPeek, stopIdleCompactTimer,
    goalController, loopController, goalRuntime,
    btwCommand, goalCommand, missionCommand, wishCommand, pulseCommand, journalCommand,
    scheduleCommand, loopCommand,
    sideQuestionFn, recapFn,
  } = buildLanes(lanesCore);
  startLanes(); // 内核架构弧 P3：seam 点火收在 destructure 后（原构造序原样）

  // M63-B: the FileChanged watchers — the driver owns them so delivery rides
  // its own steering queue. Started at creation, stopped at dispose. The
  // deliver closure reads the driver through a late-bound box (the object
  // literal below is not yet bound when the watchers are armed).
  const driverBox0: { current: AgentDriver | null } = { current: null };
  // M63-C R1: the fire-runtime view for the skill-position overlay compile.
  const skillFireRuntime = o.hookRuntime;
  // M63-C R1 (§2 prompt_id): minted per submit (see startRun).
  const promptIdBox = o.promptIdBox;
  const sessionIdBox = o.sessionIdBox;
  if (sessionIdBox !== undefined) sessionIdBox.current = sessionId;
  // #48: the lease box — explicit override or the root-memoized default.
  // Same instance the engine's boot acquire and index.ts's resolveSession
  // fail-fast landed on (the per-root memo is the whole point).
  const sessionLeases: SessionLeaseBox | undefined =
    o.sessionLeases ?? (opts.workspaceRoot !== undefined ? sessionLeaseBoxFor(join(opts.workspaceRoot, ".wudao", "sessions")) : undefined);
  // R6-I1: install the warn sink BEFORE any hook can fire.
  if (o.hookWarnSink !== undefined) o.hookWarnSink.current = (m) => appendHistory({ kind: "notice", text: m });
  // M63-C: bind the asyncRewake sink to the system steering lane.
  if (o.rewakeSink !== undefined) {
    o.rewakeSink.current = (message: string): void => {
      if (disposed || !active) return;
      systemSteerQueue.push(`[hook wake] ${message}`);
      emit();
    };
  }
  let fileWatchHandle: import("../services/file-change.js").FileChangeWatchHandle | null = null;
  // workspace-ux B2: the watcher set is compiled against the BOOT root at
  // creation and RE-armed against the live agent root by applyAgentRoot —
  // FileChanged matchers watch the tree the agent actually works in. The
  // boot-time guard keeps the no-root status quo (no o.workspaceRoot → no
  // watchers); a later switch to a real root arms them there.
  const armFileWatch = (root: string): void => {
    fileWatchHandle?.stop();
    fileWatchHandle = null;
    if (o.fileChangeWatch === undefined || o.fileChangeWatch.targets.length === 0) return;
    const noteFor = o.fileChangeWatch.noteFor ?? ((path: string) => `[file_changed] ${path}`);
    fileWatchHandle = createFileChangeWatcher(
      o.fileChangeWatch.targets,
      root,
      {
        fire: o.fileChangeWatch.fire,
        deliver: (path) => driverBox0.current?.steer(noteFor(path)),
      },
      (line) => appendHistory({ kind: "notice", text: line }),
    );
  };
  if (o.fileChangeWatch !== undefined && o.fileChangeWatch.targets.length > 0 && o.workspaceRoot !== undefined) {
    armFileWatch(o.workspaceRoot);
  }
  // workspace-ux B2: the switch's ONE landing point (idle via the op, busy via
  // the settle seam). Wholesale migration of the agent's footing, in order:
  // the switchable root variable, the shared box (the tool boundary +
  // hookWorkspaceRoot), the FileChanged watchers; then the human-visible
  // receipt (notice) and the model-visible one (<workspace_changed> MetaNote —
  // rides the next first model call; the system prompt and the persisted
  // conversation stay untouched, so the KV prefix survives the switch). The
  // recents record is best-effort, same discipline as panelRootSet. o.workspaceRoot
  // (the SESSION anchor) is deliberately NOT written.
  const agentRootBox = opts.agentRootBox;
  const applyAgentRoot = async (path: string, extRescan = false, contextAdopt = false, bootAdopt = false): Promise<void> => {
    activeSession.agentWorkspaceRoot = path;
    // P0-4 用户裁定 12-18（会话切根不牵动上下文）：上下文根**只**随两类缝动
    // ——contextRootSet（chip 显式切上下文：contextAdopt 臂）与 boot-adopt
    // （bootRootAdopt 通道：桌面上次工作区/车道默认根，boot 时=活根的既有行
    // 为等价）。确认卡 agentRootSwitch//worktree 只移本会话的根——「A 会话切
    // 换工作空间，不允许影响到其他会话」：新会话默认空间保持用户原上下文。
    // resume 重放不经过本缝（列表/上下文留在用户的上下文——乙）。
    if (contextAdopt || bootAdopt) workspaceContextRoot = path;
    if (agentRootBox !== undefined) agentRootBox.current = path;
    armFileWatch(activeSession.agentWorkspaceRoot);
    // 138（2026-11-03 用户报障「岔开会话后工作目录没带过去」）：根切换落
    // 一条 agent_root 会话条目——MetaNote 是纯投影（M24 前缀纪律，永不落
    // 盘），此前 resume 扫消息链找 <workspace_changed> 是死路：条目不在消
    // 息里，岔轮/恢复永远回落 boot 根。append-only JSONL 不受压缩改写，
    // 最后一条 agent_root 就是会话的当前根。best-effort：写失败不挡切换。
    // P0-3（12-18 工作区=会话配置）：contextAdopt（空对话的 chip 切换）不落
    // agent_root——空会话的归属由首条 user 轮的延迟记账（workspace_root=活根）
    // 在**创建时**定格；agentRootSwitch（确认卡）//worktree/boot-adopt
    // （bootRootAdopt）的显式改绑照旧落 agent_root（138 的重放真相源）。
    if (o.workspaceRoot !== undefined && !contextAdopt) {
      void (sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot, ".wudao", "sessions")))
        .appendEntry(sessionId, { type: "agent_root", data: { path, at: new Date().toISOString() } })
        .catch(() => { /* best-effort — the switch itself already landed */ });
    }
    // Best-effort (same discipline as panelRootSet): a failed recents write
    // must not fail the switch — but it is AWAITED so the op's receipt
    // implies the row landed (the switcher menu reads it right after).
    await recordRecentWorkspace(path).catch(() => undefined);
    appendHistory({
      kind: "notice",
      // P0-3（12-18 工作区=会话配置）：contextAdopt 臂的回执述上下文切换（活
      // 根随空会话的默认根落定）；显式改绑臂（确认卡//worktree）保持「agent
      // 工作目录已切换」——它确实移了会话的工作目录。
      text: contextAdopt
        ? `工作区上下文已切换 → ${basename(path)} (${path})——新会话将从这里开始`
        : `agent 工作目录已切换 → ${basename(path)} (${path})`,
    });
    metaNotes.push({ text: `<workspace_changed path="${path}">`, source: "工作区变更" });
    // P1-7 (96 队列): a /worktree switch additionally re-roots the extension
    // face (hard constraint 5 — the same turn boundary as the root itself).
    // Same observer discipline as /trust's rescan: a failure degrades to a
    // notice, never fails the switch; the seam is injectable for tests.
    if (extRescan) {
      const rescan = o.worktreeRescan ?? rescanExtensionsAt;
      try {
        const counts = await rescan(path);
        appendHistory({ kind: "notice", text: `↻ 扩展面已在新根目录重扫——${counts.skills} 技能 · ${counts.plugins} 插件 · ${counts.hooks} 钩子` }); // ω99-166f-iii: #16
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ 在新根目录重扫扩展失败（${err instanceof Error ? err.message : String(err)}）——已加载的 skills/plugins/hooks 保持不变` }); // ω99-166c-iv: #20
      }
    }
    // ω99-253: the root moved — the branch face re-reads the NEW root here
    // (the ONE landing point of agent-root switches, idle and parked alike;
    // /worktree enter/exit rides the same seam, so its fresh checkout shows
    // its branch the moment the receipt lands).
    refreshGitBranch();
    emit();
  };
  // M63-B: the skills-position ConfigChange poll (advisory block — no reload
  // consumer). Same stat-key pattern as the permission watcher.
  let configSkillsTimer: ReturnType<typeof setInterval> | null = null;
  if (o.configChangeSkills !== undefined) {
    let skillsKey: string | null = null;
    let first = true;
    const poll = async (): Promise<void> => {
      let part: string;
      try {
        const st = await stat(o.configChangeSkills!.path);
        part = `${st.mtimeMs}:${st.size}`;
      } catch {
        part = "missing";
      }
      if (!first && skillsKey !== null && skillsKey !== part) {
        const allowed = await o.configChangeSkills!.decide("skills", o.configChangeSkills!.path);
        if (!allowed) {
          appendHistory({ kind: "notice", text: "⚙️ 技能目录变更被 configChange 钩子拦截——技能目录保持已加载状态" }); // ω99-166f-iii: #17
        } else {
          // 141 #2：live 目录不再改写 system；下一用户轮经 stat 门检测并
          // 发持久 entry/delta。轮内仍不注入（保持当前 run 请求前缀稳定）。
          appendHistory({ kind: "notice", text: "⚙️ 技能已变更（configChange 钩子放行）——下一用户轮刷新目录（持久提醒，不改 system 前缀）" }); // ω99-166f-iii: #18
        }
        skillsKey = part; // consumed either way; a re-write re-fires
      } else if (first) {
        first = false;
        skillsKey = part;
      }
    };
    void poll();
    configSkillsTimer = setInterval(() => { void poll(); }, 1000);
    configSkillsTimer.unref?.();
  }

  // M63-A: the creation fire — the session's FIRST boundary. The source is
  // explicit when the frontend knows it (--fork-session), else derived from
  // the seed: history present = a boot resume, empty = a fresh startup.
  sessionStartHook(o.sessionStartSource ?? (opts.initialMessages !== undefined && opts.initialMessages.length > 0 ? "resume" : "startup"));
  // M63-B: the session's startup context load — the instructions face.
  instructionsLoadedHook("session_start");
  // ω99-253: the branch face's BOOT read — once per driver, fire-and-forget;
  // the landing re-emits when the value arrives (null stays null quietly:
  // a non-repo workspace never surfaces a face). Together with the settle
  // and root-switch refreshes this is the read's WHOLE life — emit paths
  // only ever read the cached variable.
  refreshGitBranch();
  // The memory signature's BOOT read (same discipline): the store read once
  // at creation (JSONL 小文件，读廉价) — absent until it lands, then the
  // cached value rides every frame.
  void memorySig.refresh();
  const driverObj: AgentDriver = {
    subscribe(cb: () => void): () => void {
      statusListeners.add(cb);
      return () => statusListeners.delete(cb);
    },
    onHistory(cb: (entries: readonly HistoryEntry[], reset: boolean) => void): () => void {
      historyListeners.add(cb);
      return () => historyListeners.delete(cb);
    },
    onLoopEvent(cb: (event: LoopEvent) => void): () => void {
      eventListeners.add(cb);
      return () => eventListeners.delete(cb);
    },
    getStatus(): DriverStatus {
      if (statusSnapshot === null) statusSnapshot = buildStatus();
      // S4: the language fold is LIVE — the env leg (WUDAO_REASONING_LANGUAGE
      // etc.) can flip without a driver event, and the next submit re-folds
      // fresh; a memoized pair would disagree with the very request it
      // describes. Referential stability keeps holding while the pair is
      // unchanged (a new object ONLY on an actual fold change).
      const language = languageFold();
      if (statusSnapshot.language.reply !== language.reply || statusSnapshot.language.reasoning !== language.reasoning) {
        statusSnapshot = { ...statusSnapshot, language };
      }
      return statusSnapshot;
    },
    refreshStatus(): void {
      // setLanguage's mutate+emit minus the mutate: the snapshot re-derives
      // (buildStatus re-reads availableModels through the invalidated memo)
      // and every subscriber — the server's state push among them — refires.
      emit();
    },
    setLanguage(pref: Partial<LanguagePreference>): void {
      languageLive = { ...languageLive, ...pref };
      emit();
    },
    getLanguage(): LanguagePreference {
      return languageFold();
    },
    getEffort(): string | undefined {
      return activeSession.modelLive.effort !== undefined && activeSession.modelLive.effort !== "" ? activeSession.modelLive.effort : undefined;
    },
    keyRefreshPending(): boolean {
      // 0.3.32c kimi-401: either same-name carve-out leg — the wizard
      // placeholder (M63 §C) or a credentials-file key the live pool lacks.
      return o.onProviderSwitch?.isPlaceholderLive?.() === true || o.onProviderSwitch?.keyRefreshPending?.() === true;
    },
    providerRefreshPending(): boolean {
      // 2026-08-31 config-drift: every same-name refresh leg — the key legs
      // (placeholder + file-key drift) plus the endpoint/wire drift a
      // settings row save introduces. Inlined rather than calling
      // keyRefreshPending() through `this`: the driver object is passed
      // around and its methods must not depend on the receiver.
      const seam = o.onProviderSwitch;
      return seam?.isPlaceholderLive?.() === true || seam?.keyRefreshPending?.() === true || seam?.configRefreshPending?.() === true;
    },
    revokeCredentialKeys(revoked: readonly string[]): boolean {
      // 凭证删除失效弧（OSS PR#5 eb560b49 语义移植）：转发到 live seam 的
      // 命中探针。不依赖 receiver（driver 对象到处传递，方法体不能依赖
      // this）；无 seam 的前端（脚本模型测试）安全 false——没有 live 会话
      // 需要失效。
      return o.onProviderSwitch?.revokeCredentialKeys?.(revoked) ?? false;
    },
    // M85-pet §1: pet 车道的历史重置面——/clear 的共享 wipe（clearConversation）
    // 去掉 id 轮换（车道不变量：活 id 恒 "pet"，归档换文件不换 id）。绝不走
    // close/recreate：pet 与主车道共享 in-process sidecar（审计/熔断）。忙 →
    // 先 interrupt（用户点新会话即明确意图）；interrupt() 自带 !busy 早退但
    // 无条件停掉在飞压缩与后台任务（ω99-45/弧 δ 的同一漏斗——重置即明确
    // 停止），故直接调用、不另判 busy。
    resetSessionKeepId(): void {
      driverObj.interrupt();
      clearConversation();
      // sessionId 不动；clear 边界条目不落——归档侧（车道轮换的上层任务）
      // 已把旧 pet.jsonl 改名，新史从空文件开。
    },
    // M85-pet §2: 工具栏的模型配置面——/model 与 /provider 的程序化孪生：
    // 复用 applyModelSwitch / applyProviderSwitch 的全部落地纪律（context
    // 窗口守卫、忙时停泊到运行收束、model_change / provider_change JSONL
    // 条目与回执 notice）。provider 变化 → seam.resolve + seam.build 重建
    // model client（session-engine-switch 的既有重建路径——boot 同款
    // withPersona(createProvider(liveConfig, …)) 表达式，persona 链跟随与
    // 窗口重算都在缝里）；provider 未变仅换 model 不重建（provider client
    // 持 liveConfig 活引用，/model 的既定语义）；effort 校验后随所选车道
    // 落 activeSession.modelLive + liveConfig（onModelSwitch 缝）。空对象 no-op。
    configureModel(cfg: { provider?: string; model?: string; effort?: string }): void {
      if (cfg.provider === undefined && cfg.model === undefined && cfg.effort === undefined) return;
      // Per-knob fail-closed：坏 effort 档只拒那一档（回执说明），其余档照常。
      let effort: ReasoningEffort | undefined;
      if (cfg.effort !== undefined) {
        const v = validateEffort(cfg.effort);
        if (v.ok) effort = v.level;
        else appendHistory({ kind: "notice", text: `⚠️ 模型配置：${v.error}——推理档未变` });
      }
      const curProvider = activeSession.modelLive.provider ?? o.statusline?.provider;
      if (cfg.provider !== undefined && cfg.provider !== curProvider) {
        const seam = o.onProviderSwitch;
        if (seam === undefined) {
          // 脚本化模型会话（modelOverride 测试缝）没有 provider 重建缝——
          // provider 腿诚实降级：不重建、不谎称切换，仅落 model/effort 叠加。
          appendHistory({ kind: "notice", text: `⚠️ 模型配置：本会话为脚本化模型（无供应商切换缝）——未切换到 ${cfg.provider}，仅应用 model/effort` });
          if (cfg.model !== undefined || effort !== undefined) {
            applyModelSwitch(
              { ...(cfg.model !== undefined ? { model: cfg.model } : {}), ...(effort !== undefined ? { effort } : {}) },
              `模型配置 → ${curProvider ?? "?"}/${cfg.model ?? activeSession.modelLive.model ?? "?"}`,
            );
          }
          return;
        }
        const r = seam.resolve(cfg.provider);
        if (!r.ok) {
          appendHistory({ kind: "notice", text: `⚠️ 模型配置：切换到 ${cfg.provider} 失败——${r.error}` });
          return;
        }
        // cfg.model 覆写解析出的默认 model；cfg.effort 折进
        // config.reasoningEffort——供应商切换按 S2 会重 derive effort，显式
        // 给出的档要在其后生效；busy 停泊时它随 pendingProviderApply 原子
        // 落地（不另停泊一条会在轮界被切换覆盖掉的 effort——settle 处
        // pendingModelApply 先于 pendingProviderApply 排空）。
        const next = {
          ...r.config,
          ...(cfg.model !== undefined ? { model: cfg.model } : {}),
          ...(effort !== undefined ? { reasoningEffort: effort } : {}),
        };
        applyProviderSwitch(next, cfg.provider, `供应商 → ${cfg.provider}/${next.model}`);
        return;
      }
      // provider 未给或与当前一致（/provider 同名 no-op 的同款语义）。
      if (cfg.model !== undefined || effort !== undefined) {
        applyModelSwitch(
          {
            ...(cfg.model !== undefined ? { model: cfg.model } : {}),
            ...(cfg.provider !== undefined ? { provider: cfg.provider } : {}),
            ...(effort !== undefined ? { effort } : {}),
          },
          `模型 → ${cfg.provider ?? curProvider ?? "?"}/${cfg.model ?? activeSession.modelLive.model ?? "?"}`,
        );
      }
    },
    getHistory(): readonly HistoryEntry[] {
      return historyOut;
    },
    getMode(): Mode {
      return activeSession.mode;
    },
    getSessionId(): string {
      return sessionId;
    },
    setOptions(next: AgentDriverOptions): void {
      o = next;
      // Task 3: a swapped-in persona context object must carry the manual-
      // layer clearer too (frontends keep identity stable, but the driver
      // never depends on that).
      if (o.persona !== undefined) wirePersonaClearer(o.persona);
    },
    replaceExtensions(ext: DriverExtensionSwap): void {
      if (busy) {
        pendingExtSwap = pendingExtSwap === null ? ext : { ...pendingExtSwap, ...ext };
        return;
      }
      applyExtSwap(ext);
    },
    addTools(tools: readonly Tool[]): void {
      if (tools.length === 0) return;
      if (busy) {
        pendingTools = [...pendingTools, ...tools];
        return;
      }
      landTools(tools, false);
    },
    state,
    get persona(): DriverPersonaContext | undefined {
      return o.persona;
    },
    submit(text: string, submitOpts?: { readonly plan?: boolean; readonly expand?: boolean; readonly images?: readonly ImageBlock[]; readonly files?: readonly FileBlock[]; readonly steer?: "queue" | "now" }): SubmitOutcome {
      return routedSubmit(text, submitOpts);
    },
    isIdle(): boolean {
      return sessionIdle();
    },
    interrupt(): void {
      // M61 §2: Esc clears /loop's PENDING wakeups only — explicit scheduled
      // tasks stay armed (spec: Esc 只清 /loop 的 pending 唤醒).
      const cleared = loopController?.clearPendingOnEsc() ?? 0;
      if (cleared > 0) appendHistory({ kind: "notice", text: `⏹ /loop：已清除 ${cleared} 个待唤醒任务（显式定时任务不受影响）` }); // ω99-166f-iii: #19
      // ω99-45: an in-flight /compact rides HERE too — the same cancel point
      // as the run's abort, reached while !busy (a manual compaction runs
      // idle; the early return below used to make Esc a no-op against it).
      // Aborting cancels the summarizer's provider call; no boundary lands.
      compactionAbort?.abort();
      // 弧 δ: an explicit stop reaches the BACKGROUND tasks too (用户意图优
      // 先) — before the !busy early return.
      detachLane.stopAll();
      if (!busy) return;
      // M51 §3: an `interruptBehavior: "block"` tool is uninterruptible — Esc
      // surfaces the notice and the run waits for the tool to settle (the
      // loop never raced it against the abort signal). Any OTHER busy tool
      // interrupts normally.
      const blocking = live.busyTools
        .map((t) => o.tools.find((tool) => tool.name === t.name))
        .find((tool) => tool?.interruptBehavior === "block");
      if (blocking !== undefined) {
        appendHistory({ kind: "notice", text: `⏳ ${blocking.name} 不可中断——等待其结束（稍后再按 Esc）` }); // ω99-166e-i: #6（不可中断等待回执中文化；blocking.name 插值原样）
        return;
      }
      interrupted = true;
      // stop-tree（openwork opencode-interruption 移植）：先裁后停——计划停
      // 止树（前台委派子树逐层校验属主，坏边跳过 + warn）并回收树成员的挂
      // 起请求（withdrawPending 列出 → 下面的 denyPendingAsk 统一 drain 成
      // reject）。纯簿记：真正的停止臂（denyPendingAsk / abort / gen.return；
      // 子级联由 loop 的工具批 abort 竞态承担）原样跟在后面，行为不回退。
      stopTree.requestStop(sessionId, sessionId);
      stopTree.withdrawPending(sessionId);
      // Abort first: the signal rejects the in-flight fetch / loses the tool
      // race, so the loop returns its aborted terminal promptly instead of
      // waiting out a hung await. gen.return is belt-and-braces for any path
      // the signal cannot reach. A parked permission ask suspends the gate
      // outside any signal race — deny it so the run can unwind.
      denyPendingAsk();
      abort?.abort();
      void gen?.return(undefined as never);
    },
    listSlashCommands(): readonly SlashCommandInfo[] {
      return listSlashCommands({
        skills: o.skills ?? [],
        pluginCommands: o.pluginCommands ?? [],
        extensionCommands: o.extensionCommands ?? [],
      });
    },
    async sessions(opts?: { readonly scope?: "workspace" | "all" }): Promise<readonly SessionRow[]> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      // 用户需求 12-17 全部会话出口 — scope:"all" 透传（web 侧栏「全部」态）。
      return sessionsFn(opts);
    },
    // ω99-277（续，标记见上）— 弹框搜索车道：同一 sessions 目录、同一
    // worktree 过滤，q 预滤 + 只读扫描。
    async searchSessions(q: string): Promise<readonly SessionSearchHit[]> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return searchSessionsFn(q);
    },
    // ω99-313 — 定时任务与提醒的读面：store 只读扫描（REPL /schedule list
    // 同一事实源）；refused → []（web 面隐藏，不致命）。
    // ω99-317 — 读面加性补：join「上次运行」（schedules 会话日志的
    // schedule_run 条目，文件序最后一条胜）；无日志/无此 task 的条目 → null。
    async schedulesList(): Promise<readonly ScheduleListRow[]> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return schedulesListFn();
    },
    // ω99-317 — 管理面写面三件：全部路由 o.schedule（守护是调度存储的唯一
    // 所有者）。回执判据 ok = !message.startsWith("⚠️")——与
    // createScheduleTools 的拒答判据同一事实源。无守护（headless/REPL 形
    // driver）→ {ok:false} 诚实指路 wudao ui（软降级，非异常）。
    async schedulesSetEnabled(id: string, enabled: boolean): Promise<ScheduleActionResult> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return schedulesSetEnabledFn(id, enabled);
    },
    async schedulesRemove(id: string): Promise<ScheduleActionResult> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return schedulesRemoveFn(id);
    },
    async schedulesRunNow(id: string, opts?: { readonly resetBreaker?: boolean }): Promise<ScheduleActionResult> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return schedulesRunNowFn(id, opts);
    },
    // ω99-279（续，标记见上）— 弹框清理车道：回收站式 rename 进 .trash/。
    // 纯层的三因拒答（invalid-id/not-found/active）原样回。
    // ω99-281: #2 — 守卫从进程内知识扩到跨进程 lease 事实：guardIds =
    // 当前主会话（闭包 sessionId，随 resume/clear/fork 走 setSessionId 轮换）
    // + 活跃 pet 车道 + 目标会话自己的 lease（.leases/<id>.json——他进程
    // resume 正在持，279 边界①：不守则 rename 后对方下一次 append 在原路径
    // 脏复活）。活性统一走 sessionLeaseAlive（pet 车道锁与 core lease 同
    // 载荷形，进程死了下次 boot 偷回；这里只读，绝不动 pet 车道本体）。
    async deleteSession(id: string): Promise<SessionDeleteResult> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return deleteSessionFn(id);
    },
    // ω99-283（续，标记见上）— 回收站面：列表直通 listTrashedSessions；
    // 恢复直通 restoreSessionFile（无 guardIds——恢复永不破坏，占用由
    // target-exists 拒）。deleteSession 的守卫段零动（279/281 语义原样）。
    async trashSessions(): Promise<readonly SessionRow[]> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return trashSessionsFn();
    },
    async restoreSession(id: string): Promise<SessionRestoreResult> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return restoreSessionFn(id);
    },
    async resume(id: string): Promise<ResumeOutcome> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return resumeFn(id);
    },
    rewind(target: number | "last" | "list"): Promise<string> {
      return rewindTo(target);
    },
    async continueSession(id: string): Promise<{ readonly started: boolean; readonly refused?: "busy" | "not_found" | "settled" | "shape" }> {
      // 内核架构弧 P3：会话存取族外提 driver/persistence.ts（纯搬家）。
      return continueSessionFn(id);
    },
    listEditTargets(): readonly { readonly n: number; readonly text: string }[] {
      return editTargets().map((t) => ({ n: t.n, text: t.text }));
    },
    beginEdit(n: number): string | undefined {
      return beginEditFn(n);
    },
    tree(): Promise<string> {
      return treeText();
    },
    async switchBranch(n?: number): Promise<string> {
      if (busy && n !== undefined) return "⚠️ 运行中无法切换分支"; // ω99-166c-iv: #21
      return switchBranchFn(n);
    },
    async branchLeaves(): Promise<readonly BranchLeaf[]> {
      return branchLeavesFn();
    },
    disarmEdit(): boolean {
      return disarmEditFn();
    },
    // ω99-260: 面一 wiring — the memory faces' read/decide seams（永续 v6 弧 A: blocked 计数随回执）.
    async memoryList(): Promise<{ readonly entries: readonly MemoryEntryMirror[]; readonly blocked: number }> {
      // 内核架构弧 P3：记忆三面外提 driver/commands.ts；wrapper 保留签名
      // 落地纪律（ω99-268：panel 自带 fetch 即签名知识——同一次 load 零额
      // 外 IO；外提时误删，回填）。
      const r = await memoryListFn();
      if (o.workspaceRoot !== undefined) memorySig.setCached(memorySig.compute(r.entries));
      return r;
    },
    async memoryDecide(id: string, action: "ok" | "del"): Promise<{ readonly ok: boolean; readonly message: string }> {
      // 内核架构弧 P3：记忆三面外提 driver/commands.ts；wrapper 保留签名
      // 落地纪律（ω99-268：写已落库——签名面立即跟随而非等 settle；ok:false
      // 未写零动。外提时误删，回填）。
      const r = await memoryDecideFn(id, action);
      if (r.ok) await memorySig.refresh();
      return r;
    },
    // ω99-264: the panel's 改写 seam — the edit closure (short-circuit +
    // update + conditional confirm).
    async memoryEdit(id: string, content: string): Promise<{ readonly ok: boolean; readonly message: string }> {
      // 内核架构弧 P3：同 decide 的落地纪律（content-equal 短路未写——落
      // 定同值零帧。外提时误删，回填）。
      const r = await memoryEditFn(id, content);
      if (r.ok) await memorySig.refresh();
      return r;
    },
    // 永续 v6 wave2（reef C1）：门控自改进面——管理面（设置→偏好→改进提案）
    // 的数据与决策缝。全部守卫在任何模型调用之前（consent 的门禁环境检查、
    // 状态门）；决策幂等收敛（MISS 形）；consent 的子代理/门禁异步落定时
    // 走 appendHistory notice（与触发通知同车道）。
    async improvementFace(action: "list" | "consent" | "ignore" | "activate" | "reject" | "undo", id?: string): Promise<ImprovementFaceResult> {
      const root = o.workspaceRoot;
      if (root === undefined) {
        return action === "list" ? { ok: true, message: "没有打开的工作区", records: [] } : { ok: false, message: "没有打开的工作区" };
      }
      if (action === "list") {
        return { ok: true, message: "", records: (await listImprovements(root)).map(toImprovementWire) };
      }
      if (id === undefined) return { ok: false, message: "缺少提案 id" };
      const MISS = "没有这条改进提案（可能已处理过）";
      const record = await readImprovement(root, id);
      if (record === undefined) return { ok: false, message: MISS };
      const now = new Date().toISOString();
      if (action === "consent") {
        if (o.agentsRegistry === undefined) return { ok: false, message: "本会话没有子代理注册表——无法生成提案" };
        return consentToGenerate({
          workspaceRoot: root,
          id,
          model: o.model,
          registry: o.agentsRegistry,
          onNotice: (line) => appendHistory({ kind: "notice", text: line }),
        });
      }
      if (action === "ignore") {
        const next = withStatus(record, "ignored", { decidedAt: now });
        if (next === undefined) return { ok: false, message: MISS };
        await writeImprovement(root, next);
        return { ok: true, message: "已忽略这个失败的改进触发（不再重复提醒）" };
      }
      if (action === "reject") {
        const next = withStatus(record, "rejected", { decidedAt: now });
        if (next === undefined) return { ok: false, message: MISS };
        await writeImprovement(root, next);
        return { ok: true, message: "已驳回该提案（留档——同一失败模式不会再自动提案）" };
      }
      if (action === "activate") {
        const r = await activateImprovement(root, record, now);
        if (!r.ok) return { ok: false, message: r.message };
        return { ok: true, message: `已激活该规则（${r.record.ruleFile ?? ""}）——下次会话生效` };
      }
      const r = await undoImprovement(root, record, now);
      return { ok: r.ok, message: r.message };
    },
    // ω99-213: #2 — the away recap op. All gates run BEFORE any model call,
    // so a non-qualifying return costs zero calls: session identity first
    // (the mark belongs to THIS conversation only), then the ≥3-new-messages
    // server-side twin of the web's dual gate (the client's away threshold is
    // client-local — only the viewer knows when it was last visible).
    // ω99-316: /btw 侧问的 server op 半边。全部守卫在任何模型调用之前
    // （recap 同款纪律）：会话比对 + 空文本拒。旁路 run 走 enqueueSideQuestion
    // （快照原子取请求时刻、轮间串行、每轮重克隆）；工具冻结意味着零副作用
    // 面，无需权限门。M24：旁路绝不写 session JSONL/store——这里的全部
    // 可观察效果就是返回值本身。
    async sideQuestion(id: string, text: string): Promise<SideQuestionResult> {
      // 内核架构弧 P3：车道族外提 driver/lanes.ts（纯搬家）。
      return sideQuestionFn(id, text);
    },
    async recap(id: string, sinceMark: number, sinceTs?: number): Promise<RecapPayload | undefined> {
      // 内核架构弧 P3：车道族外提 driver/lanes.ts（纯搬家）。
      return recapFn(id, sinceMark, sinceTs);
    },
    // M74-ide §1: the file-panel data ops. workspace-ux B1: both resolve
    // against panelRoot — the PANEL's view root, not the agent's workspace
    // root (it starts there but moves with panelRootSet). No root-shaped
    // branch remains: panelRoot always exists (cwd fallback), so the panel
    // always has something to list.
    async fileTree(path: string): Promise<FileTreeResult> {
      return fileTreeListing(panelRoot, path);
    },
    async fileRead(path: string): Promise<FileReadResult> {
      return fileReadContent(panelRoot, path);
    },
    async fileWrite(path: string, content: string, base: string): Promise<FileWriteResult> {
      return fileWriteContent(panelRoot, path, content, base);
    },
    // ω99-314（续，标记见上）— 文件级时光机：把指定文件恢复到指定快照。
    // 守卫序（接口注释是语义契约；blob 缺席检在 pre-restore 快照之前——
    // 一个恢复不出来的请求不必先动仓）。写入 tmp+rename 原子写；回执落
    // history notice（含守卫 3 的明示语）；目录与持久索引随恢复更新。
    async fileRevert(path: string, sha: string): Promise<FileRevertResult> {
      // ①活跃回合 409（286 同判据：run 或手动 compact 进行中不双跑不双写）。
      if (busy || compactionAbort !== null) {
        return { ok: false, reason: "busy", message: "任务正在跑，等它停下来再恢复" };
      }
      const store = o.snapshots;
      const root = o.workspaceRoot;
      if (store === undefined || root === undefined) {
        return { ok: false, reason: "no-store", message: "本会话未启用文件快照，无法恢复" };
      }
      // 形状门：sha 必须 64 位小写十六进制（fail-closed，解析路径前）。
      if (typeof path !== "string" || path === "" || !/^[0-9a-f]{64}$/.test(sha)) {
        return { ok: false, reason: "bad-path", message: "恢复请求的形状不对（路径或快照编号无效）" };
      }
      const resolved = await resolveWorkspacePath(root, path);
      if (!resolved.ok) {
        return { ok: false, reason: "bad-path", message: resolved.error };
      }
      // ④blob 缺席（LRU 淘汰/删仓）→ typed 拒；文件一字节未动。
      const blob = await store.readBlob(sha);
      if (blob === null) {
        return { ok: false, reason: "evicted", message: "快照已被清理，无法恢复" };
      }
      const rel = relWithinWorkspace(await realpath(root).catch(() => root), resolved.absPath);
      // ③哈希核验：当前内容 sha ≠ 目录里该文件最新 afterSha（含文件被删）
      // → 不拒，回执/判决明示（UI 确认面在 ask 侧，本 op 诚实报事实）。
      const current = await readFile(resolved.absPath, "utf8").catch(() => undefined);
      const latest = snapshotCatalog.get(rel);
      // 文件被删（current undefined）也算「被改过」——恢复会盖掉删除。
      const stale = latest !== undefined && (current === undefined || sha256Hex(current) !== latest);
      // ②pre-restore 安全快照——恢复本身可撤销（超越点①）：恢复前的旧内容
      // 再落一份（fail-open：快照尽力而为，双保险的另一半是 UI 的 ask 确认）。
      let preSha: string | null = null;
      if (current !== undefined) preSha = await store.ensureBlob(current);
      // 原子写（fileWriteContent 同款惯用法：同目录 tmp + rename）。
      const tmp = join(dirname(resolved.absPath), `.${basename(resolved.absPath)}.wudao-${randomUUID()}.tmp`);
      await writeFile(tmp, blob, "utf8");
      await rename(tmp, resolved.absPath);
      // 读状态刷新（同 write_file 写后纪律）：恢复内容计为已读，模型下一次
      // edit/write_file 不被「文件变了」的盲写门冤枉。
      if (o.readState?.get(resolved.absPath) !== undefined) {
        const after = await stat(resolved.absPath);
        o.readState.record(resolved.absPath, readStateEntry(blob, after.mtimeMs));
      }
      // 目录 + 持久索引随恢复更新（before=恢复前内容，after=恢复后内容；
      // 同一泛型车道 best-effort 落盘——resume 后守卫 3 基准照活）。
      snapshotCatalog.set(rel, sha);
      if (preSha !== null) {
        const turn = history.filter((e) => e.kind === "notice" && e.changes !== undefined && e.changes.length > 0).length + 1;
        void (sessionStore ?? createJsonlSessionStore(join(root, ".wudao", "sessions")))
          .appendEntries(sessionId, [{ type: "file_snapshot", data: { turn, run: sessionId, path: rel, beforeSha: preSha, afterSha: sha } }])
          .catch(() => { /* best-effort — the revert already landed */ });
      }
      const staleNote = stale ? "（文件在快照之后被改过，恢复已覆盖这些改动——覆盖前已再留一份快照）" : "";
      appendHistory({ kind: "notice", text: `↩ 已恢复 ${rel}——这一轮开始前它是这个样子${staleNote}` });
      emit();
      return { ok: true, stale, message: `已恢复 ${rel}${staleNote}` };
    },
    // workspace-ux B1: the panel-root ops. Validation mirrors
    // switchWorkspace's exists-and-directory gate with the two typed failure
    // states; the recents record is best-effort (a failed file write must not
    // fail the switch — the panel already moved, the menu just misses one
    // row). No busy guard BY DESIGN: the view root disrupts nothing the run
    // touches. emit() pokes the status channel so a live frontend re-reads;
    // panelRoot deliberately rides the op receipt, not the status snapshot.
    async panelRootSet(path: string): Promise<PanelRootSetResult> {
      const st = await stat(path).catch(() => undefined);
      if (st === undefined) throw new Error(`no such directory: ${path}`);
      if (!st.isDirectory()) throw new Error(`not a directory: ${path}`);
      panelRoot = path;
      await recordRecentWorkspace(path).catch(() => undefined);
      emit();
      return { root: panelRoot };
    },
    // P0-3 用户裁定 12-18（工作区=会话配置）—— chip 的**纯上下文切换**。只改
    // workspaceContextRoot（列表过滤根 + 新会话默认根）；「会话打开」判据 =
    // state.messages 非空（用户轮在 submit 起点同步落 messages——busy 必非空，
    // 空+busy 不可达；空对话的 chip 切换=boot-adopt 既有行为等价）：
    //   - 有会话打开：**不动活根、不 append agent_root**（乙：当前对话保持打开、继续在自己的绑定根跑工具）；movedSessionRoot=false——前端据此武
    //     装「会话跟随」确认卡（其「切换」答 = agentRootSwitch 显式改绑通道）。
    //   - 空对话：活根随上下文一起落（applyAgentRoot 的 contextAdopt 臂——全
    //     footing 迁移，不落 agent_root；归属由首条 user 轮的延迟记账定格）。
    // busy-safe BY DESIGN：上下文根不碰任何 run 的立足面（纯视图变量），立即
    // 生效不排队——与 panelRootSet 同纪律。校验同 panelRootSet 的类型化双拒。
    async contextRootSet(path: string): Promise<ContextRootSetResult> {
      const st = await stat(path).catch(() => undefined);
      if (st === undefined) throw new Error(`no such directory: ${path}`);
      if (!st.isDirectory()) throw new Error(`not a directory: ${path}`);
      if (state.messages.length > 0) {
        workspaceContextRoot = path;
        await recordRecentWorkspace(path).catch(() => undefined);
        appendHistory({
          kind: "notice",
          text: `工作区上下文已切换 → ${basename(path)} (${path})——当前会话仍在 ${basename(activeSession.agentWorkspaceRoot)} 运行（工具目录未动）`,
        });
        emit();
        return { contextRoot: workspaceContextRoot, movedSessionRoot: false };
      }
      await applyAgentRoot(path, false, true);
      return { contextRoot: workspaceContextRoot, movedSessionRoot: true };
    },
    async agentRootStatus(): Promise<AgentRootStatusResult> {
      // workspace-ux B2: agentRoot is the SWITCHABLE root (agentRootSwitch's
      // variable — cwd fallback unchanged). aligned compares REALPATHS (raw
      // strings are stored/reported as given): a symlinked pick — macOS
      // tmpdir's /var vs /private/var — must not false-negative the flag.
      const norm = async (p: string): Promise<string> => realpath(p).catch(() => p);
      const [panelReal, agentReal] = await Promise.all([norm(panelRoot), norm(activeSession.agentWorkspaceRoot)]);
      // 138 续（用户令 2026-11-03「下拉列表给一个默认空间的选项，方便切回
      // 去」）：bootRoot = 会话锚（CLI 的 cwd / 桌面端的数据目录）——切走后
      // 一键回默认的落点。加性字段，老前端零变化。
      return { panelRoot, agentRoot: activeSession.agentWorkspaceRoot, bootRoot, contextRoot: workspaceContextRoot, aligned: panelReal === agentReal };
    },
    // workspace-ux B2: the confirm-card action. Validation mirrors
    // panelRootSet's exists-and-directory gate (typed errors, nothing moves)
    // and runs BEFORE queueing, so the pending slot never holds a bad path.
    // Busy → park to the settle seam (the run keeps the old root throughout);
    // idle → land now. A switch whose end state already holds is a receipted
    // no-op (no notice, no note — the model would learn nothing new): idle
    // compares against the LIVE root; busy compares against the PENDING
    // switch first (last write wins — re-confirming the queued pick changes
    // nothing, and switching back to the live root supersedes the queue).
    async agentRootSwitch(path: string): Promise<AgentRootSwitchResult> {
      const st = await stat(path).catch(() => undefined);
      if (st === undefined) throw new Error(`no such directory: ${path}`);
      if (!st.isDirectory()) throw new Error(`not a directory: ${path}`);
      if (busy) {
        if (await sameAgentRoot(path, pendingAgentRoot?.path ?? activeSession.agentWorkspaceRoot)) {
          return pendingAgentRoot !== null ? { applied: false, queued: true } : { applied: true, queued: false };
        }
        // P1-7: an explicit switch SUPERSEDES a queued /worktree op — last
        // write wins over the whole slot, so the worktree bookkeeping is
        // cancelled with a receipt (an enter's created directory is left in
        // place; an exit-keep leaves the session in the worktree).
        if (pendingWorktreeOp !== null) {
          const wasEnter = pendingWorktreeOp.kind === "enter";
          const name = pendingWorktreeOp.wt.name;
          pendingWorktreeOp = null;
          appendHistory({
            kind: "notice",
            text: `（排队的 /worktree ${wasEnter ? "enter" : "exit"}（${name}）已被本次根切换取代——从未落地${wasEnter ? "；已创建的 worktree 目录保留原处（git worktree list）" : "；会话仍留在 worktree 中"}）`, // ω99-166e-i: #7（/worktree 取代回执中文化；模板较长保持单行结构不变）
          });
        }
        pendingAgentRoot = { path, extRescan: false };
        return { applied: false, queued: true };
      }
      if (await sameAgentRoot(path, activeSession.agentWorkspaceRoot)) return { applied: true, queued: false };
      await applyAgentRoot(path);
      return { applied: true, queued: false };
    },
    // P0-4 用户裁定 12-18（会话切根不牵动上下文）——boot-adopt 的**显式通道**
    // （host-side only：adoptBootWorkspace 的桌面「上次工作区」与车道默认根落
    // 地，不上 wire op 面——用户的改绑入口仍是 agentRootSwitch、chip 是
    // contextRootSet）。活根+上下文根一起走（boot 时=活根的既有行为等价——
    // 否则车道/桌面 boot 后 contextRoot 留在会话锚，轮换新对话会落错根），
    // agent_root 照落（resume/fork 继承，138 的重放真相源）。校验同款类型化
    // 双拒；boot 恒 idle（构造点调用）——busy 拒绝是防御面，adoptBootWorkspace
    // 的 catch 静默回落 boot 根。
    async bootRootAdopt(path: string): Promise<AgentRootSwitchResult> {
      if (busy) throw new Error("boot-adopt requires an idle driver（boot/车道构造点专用通道）");
      const st = await stat(path).catch(() => undefined);
      if (st === undefined) throw new Error(`no such directory: ${path}`);
      if (!st.isDirectory()) throw new Error(`not a directory: ${path}`);
      if (await sameAgentRoot(path, activeSession.agentWorkspaceRoot)) return { applied: true, queued: false };
      await applyAgentRoot(path, false, false, true);
      return { applied: true, queued: false };
    },
    // M76-ux2 §8: the ctx hover's breakdown — estimateTokensBreakdown over
    // the SAME live state the watermark's updateCtxTokens reads (never a
    // cached snapshot), available clamped at zero so a post-compaction
    // estimate above the window cannot render a negative remainder.
    // 140 — 会话解剖：系统提示词 + 消息链全量直读（监控面板的「会话解剖」
    // 数据源）。与下方 ctxInfo 同一活 state（持久真身，非模型投影——投影的
    // 裁剪不在此）。压缩后的链带 SUMMARY_MARKER/桩，面板按原文渲染。
    async sessionAnatomy(): Promise<SessionAnatomyResult> {
      return {
        systemPrompt: state.systemPrompt,
        messages: state.messages.map((m) => ({ ...m }) as Record<string, unknown>),
      };
    },
    async ctxInfo(): Promise<CtxInfoResult> {
      const b = estimateTokensBreakdown(state.systemPrompt, state.tools.map(toModelToolDefinition), state.messages);
      const window = o.compaction?.contextWindowTokens ?? 64_000;
      return {
        systemTokens: b.systemTokens,
        toolsTokens: b.toolsTokens,
        messagesTokens: b.messagesTokens,
        imagesTokens: b.imagesTokens,
        availableTokens: Math.max(0, window - b.total),
      };
    },
    snapshotForStatusline(): StatuslineSnapshot {
      const meta = o.statusline ?? { model: "unset", version: "0" };
      // 泊车显示律：与 buildStatus 的 model 块读同一单值源（parkedModelFace
      // 头注）——busy 期泊车后 TUI 状态行与 web 状态帧同时切显示。
      const parked = parkedModelFace();
      return buildStatuslineSnapshot(buildStatus(), {
        // M63 §A: the live overlay wins over the frontend's static meta — a
        // provider switch repaints the model segment (label + provider) at
        // the switch itself, before any setOptions refresh arrives. The
        // parked choice is part of that overlay（泊车显示律）: a switch
        // parked behind a busy run shows the parked selection here too;
        // the slot draining at settle — or a guard drop — falls back to
        // activeSession.modelLive (and then the static meta).
        model: parked.label !== undefined
          ? modelLabel({ provider: parked.provider, model: parked.label })
          : activeSession.modelLive.model !== undefined && activeSession.modelLive.model !== ""
            ? modelLabel({ provider: activeSession.modelLive.provider, model: activeSession.modelLive.model })
            : meta.model,
        version: meta.version,
        ...(parked.provider !== undefined
          ? { provider: parked.provider }
          : activeSession.modelLive.provider !== undefined
            ? { provider: activeSession.modelLive.provider }
            : meta.provider !== undefined
              ? { provider: meta.provider }
              : {}),
        ...(meta.sessionName !== undefined ? { sessionName: meta.sessionName } : {}),
        ...(meta.keys !== undefined ? { keys: meta.keys } : {}),
      });
    },
    clear(): void {
      // M80: the shared wipe (clearConversation above). Unlike the ROUTED
      // /clear this does NOT rotate the session id or write the boundary
      // marker — frontends calling clear() directly (the TUI) own the id
      // rotation themselves; the routed path is the driver-owned variant.
      clearConversation();
    },
    setSessionId(id: string): void {
      // 用户裁定 12-19（会话级状态架构收敛）：id 轮换=会话边界——内部漏斗换
      // 入 fresh 运行时（启动默认+上下文根）；采纳既有会话时随后的异步自读
      // 重放会带会话自己的记录覆盖（零条目=全新会话，保持 fresh——P0-3）。
      const rotated = id !== sessionId;
      setSessionId(id);
      // M61 §1: the scheduler's scope follows the rotation.
      o.cron?.setSessionId(id);
      // The adopted id's own name (a fresh id reads nameless → null).
      refreshSessionName();
      emit();
      if (rotated) replaySessionRuntimeFromFile(id);
    },
    loadHistory(messages: readonly AgentMessage[], id: string): void {
      loadHistoryFn(messages, id);
      // (ω99-217 #1 续 → 118 续修 09-27)：loadHistory picker 路径也改为锚定
      // 交错（此前尾端 appendHistory 是用户报障"收据全在底部"的残余路径——
      // 118 只修了 boot，切换会话的 loadHistory 仍走旧路）。读条目后用
      // receiptAnchorsFromEntries + resumeEntriesAnchored 重建交错历史，
      // resetHistory 整表帧覆盖（boot 修复同款机制）。
      if (sessionStore !== undefined || o.workspaceRoot !== undefined) {
        void (async () => {
          try {
            const store = sessionStore ?? createJsonlSessionStore(join(o.workspaceRoot as string, ".wudao", "sessions"));
            const entries = await store.loadSessionEntries(id);
            const anchors = receiptAnchorsFromEntries(entries);
            if (anchors.length > 0) {
              // 收据窗口锚点换算（收据堆尾修复续）：picker 唯一调用方（TUI
              // app.tsx loadSession）喂的是 applySummaryMarkers 扁平最新窗口
              // + orphan 修复的 messages——按同形口径换算（链=全文件 role 行、
              // 窗口=最后一条摘要标记之后；无分支时与 resume 的链窗口逐字同
              // 形）。旧 clamp ≤ messages.length 在压缩会话下等于把收据几乎
              // 全部静默丢弃（文件位号 ≫ 窗口长）——错；换算后窗口内回合的
              // 收据归位、窗口前的丢弃，clamp 保留在读侧竞态守卫语义（读盘
              // 期间新落的收据不进旧基座）。未压缩会话换算恒等，行为不变。
              const roleEntries = entries.filter((e): e is AgentMessage => "role" in e);
              const windowStart = roleEntries.length - applyLatestSummaryWindow(roleEntries).length + 1;
              const rebased = rebaseAnchorsToWindow(anchors, chainFileIndexesFromEntries(entries, roleEntries), windowStart)
                .filter((a) => a.afterMessageIndex <= messages.length);
              if (rebased.length > 0) {
                history = resumeEntriesAnchored(messages, id, rebased);
                historyOut = history;
                resetHistory();
              }
            }
            // ω99-314: the picker's load rebuilds the snapshot catalog too
            // (same read, same file order).
            rebuildSnapshotCatalog(entries);
          } catch {
            /* best-effort replay — an unreadable store reads as zero */
          }
        })();
      }
      // M63-A: the /resume picker's adoption is a session boundary.
      sessionStartHook("resume");
      // M63-B: the adoption ENDED the previous session.
      sessionEndHook("resume");
    },
    notify(text: string): void {
      appendHistory({ kind: "notice", text });
    },
    pushMetaNote(text: string): void {
      metaNotes.push({ text, source: "系统通道" });
    },
    setMode(next: Mode): void {
      // 用户裁定 12-19（护盾会话级）——setMode 只写内存档 + 本会话的
      // mode_change 条目（landMode 的 record=true 臂）——总原则「消息发送框的
      // 所有设置只影响当前会话」。0.3.75 现场修复引入的「切换即
      // read-modify-write 全局 permissions.defaultMode」就此退役（A 会话翻护盾
      // 不再污染他会话的启动默认——与工作区串道同族的进程级泄漏）；「重启保持」
      // 需求由设置页承接：全局默认档的唯一写入口收归 settingsSet
      // "permissions.defaultMode"（PermissionsTab 权限档面，显式动作+回执
      // 「新会话以此档起步」）。条目让 resume 重放能回本会话自己的档（读侧：
      // persistence.ts resumeFn 扫最后一条 mode_change）。
      landMode(next, true);
    },
    ask(toolName: string, input: Record<string, unknown>, ctx?: { readonly sidecarReason?: string }): Promise<PermissionDecision> {
      return askPermission(toolName, input, ctx);
    },
    // 借鉴弧 α2（CC 2.1.269 思想）— steering 未读撤回：CAS 删队列中一条仍未
    // 消费的排队消息（index 是状态帧快照里的下标，text 是同帧文本——两者仍
    // 逐字相符才删，防「帧到按钮点之间队列已被动过」的错杀；已被 loop 的
    // mid-run take() 或结算 drain 消费/开跑的条目天然不在数组里 → false）。
    // 只动 USER 队列：系统车道（FileChanged）与 cron/peer/childMail/monitor
    // 低优先车道不是用户的话，永不可撤。撤回发生在 flush 之前——连 token
    // 都不花（M24 零代价：既不进历史也不动前缀）。
    recallSteer(index: number, text: string): boolean {
      const q = queueRef.current;
      if (!Number.isInteger(index) || index < 0 || index >= q.length || q[index] !== text) return false;
      queueRef.current = q.filter((_, i) => i !== index);
      queued = [...queueRef.current];
      appendHistory({ kind: "notice", text: `↩ 已撤回排队消息:${truncate(text, 60)}` });
      emit();
      return true;
    },
    // 会话流四修 Task 4（spec §3）—— 已停车消息的按条抢占：busy 缺省排队
    // （submitCore 的 steer 档）之后，用户对队列里某条仍未消费的消息显式
    // 改主意「现在就说」。与 α2 recallSteer 同款 CAS 寻址（index 是状态帧
    // 快照里的下标，text 是同帧文本——两者仍逐字相符才动手，防「帧到按钮
    // 点之间队列已被动过」的错杀；已 drain/撤销/移位的条目天然不在数组里
    // → false 且零动作）。命中只调 request()：正在流式的模型调用立即中断
    // （stream_preempted 旁路审计照旧），循环立即续跑从队列取到这条文本；
    // 模型调用之间的空窗 request() 是无害空操作。存储不改——队列仍是
    // string[]。注意：抢占不删队列条目（消费仍走 loop 的 take()/drain，
    // 与 submit steer:"now" 的停车+抢占两步完全同构）。
    steerNow(index: number, text: string): boolean {
      const q = queueRef.current;
      if (!Number.isInteger(index) || index < 0 || index >= q.length || q[index] !== text) return false;
      streamPreemptRef.current?.request();
      return true;
    },
    // 借鉴弧 ζ2（Amp Restack 思想）— /restack 的数据缝：会话归因条目 +
    // workspaceRoot 交给 restack.ts 纯层（拒绝面与安全律在那侧钉死）；
    // 运行中拒做（归因在 settle 缝落账）。
    restack(mode: "preview" | "apply"): void {
      void (async () => {
        try {
          const store = sessionStore ?? (o.workspaceRoot !== undefined ? createJsonlSessionStore(join(o.workspaceRoot, ".wudao", "sessions")) : undefined);
          if (busy) { appendHistory({ kind: "notice", text: "⚠️ 运行中无法 /restack——先等本轮收口（归因数据在运行落定时记录）" }); return; }
          if (store === undefined || o.workspaceRoot === undefined) { appendHistory({ kind: "notice", text: "（此会话无存储接线——/restack 在当前运行时不可用）" }); return; }
          appendHistory({ kind: "notice", text: await runRestack(mode, { cwd: o.workspaceRoot, loadEntries: () => store.loadSessionEntries(sessionId) }) });
        } catch (err) {
          appendHistory({ kind: "notice", text: `⚠️ /restack 失败：${err instanceof Error ? err.message : String(err)}` });
        }
      })();
    },

    // 弧 δ — the user face (full contract: contract.ts + detach-lane.ts).
    detachToolCall(callId?: string): DetachVerdict {
      const verdict = detachLane.detach(callId, live.busyTools, o.tools);
      emit();
      return verdict;
    },
    answerPermission(allow: boolean, reason?: string, scope?: "session" | "always"): boolean {
      // 内核架构弧 P3：应答臂外提 driver/permission.ts（纯搬家）。
      return answerPermissionFn(allow, reason, scope);
    },
    /** M63-B (R1 fix): park a SYSTEM-authored steering text (the FileChanged
     *  delivery) in the SYSTEM lane — delivered by the loop's mid-run drain
     *  (turn-boundary append, prefix-stable), but NEVER auto-starting a run:
     *  the run-settle fallback reads only the USER queue. */
    steer(text: string): void {
      if (disposed || !active) return;
      systemSteerQueue.push(text);
      emit();
    },
    setCachePercent(percent: number | null): void {
      if (cachePercent === percent) return;
      cachePercent = percent;
      emit();
    },
    setGating(toolName: string, on: boolean): void {
      if (!active || disposed || !busy) return;
      const touches = live.busyTools.some((t) => t.name === toolName && t.gating !== on);
      if (!touches) return;
      live = {
        ...live,
        // abort-review I1: assign the badge flag ON THE ELEMENT — never
        // rebuild ({ ...t, gating }). The finished handler removes busy rows
        // by OBJECT IDENTITY (busyEntries.get(id) → filter(t !== bt)); a
        // rebuilt element escapes that filter, strands the completed tool in
        // busyTools, and the abort scan then files a bogus "outcome unknown"
        // entry for a call whose receipt already showed success. Containers
        // stay fresh like every other busyTools write; only the field moves.
        busyTools: live.busyTools.map((t) => {
          if (t.name === toolName && t.gating !== on) t.gating = on;
          return t;
        }),
      };
      emit();
    },
    taintProbe(input: Record<string, unknown>): string | undefined {
      return argsCarryTaint(taint, input);
    },
    setActive(next: boolean): void {
      if (active === next) return;
      active = next;
      if (!next) {
        // Abort the in-flight run's signal too: a hung fetch/tool settles from
        // the AbortError path even if the generator body never reaches a yield.
        // v7 γ2：在飞 run 的卸载=关窗中止——置旗给 settle 侧留名（gen.return
        // 可能先于 !active 断流分支到 done，旗是可靠来源）。
        if (busy) shutdownInterrupted = true;
        denyPendingAsk();
        abort?.abort();
        // ω99-45: the in-flight /compact's cancel point mirrors the run's —
        // an unmounting frontend must not leave a summarizer running.
        compactionAbort?.abort();
        void gen?.return(undefined as never);
        bgPoll.stop();
      } else {
        bgPoll.start();
      }
    },
    dispose(): void {
      disposed = true;
      // stop-tree：卸下派生登记盒的槽——dispose 后的迟到派生零登记（无主
      // 协调器不再收树）。
      if (o.stopTreeBox !== undefined) {
        o.stopTreeBox.register = undefined;
        o.stopTreeBox.settle = undefined;
      }
      // 夜移 028: this driver's hold ends here even if a transition was
      // missed (the guard is per-driver; the shared refCount keeps other
      // drivers' assertions alive).
      powerGuard.release();
      // M63-B: frontend shutdown ends the session (the bridge bounds all
      // SessionEnd commands to the shared 1.5s budget; the fire is voided so
      // teardown never waits).
      sessionEndHook("exit");
      bgPoll.stop();
      cronSeam.stop();
      fileWatchHandle?.stop();
      configSkillsTimer?.unref?.();
      if (configSkillsTimer !== null) clearTimeout(configSkillsTimer);
      // Plan8 T5 — the idle microcompact timer dies with the driver (it lived
      // in a bare block before; a leaked 1s interval kept touching user faces
      // after teardown — see the declaration note above).
      stopIdleCompactTimer(); // 内核架构弧 P3：定时器清理收口 driver/lanes.ts
      peerSeam.stop();
      monitorSeam.stop();
      childMailSeam.stop();
      detachSeam.stop();
      // M-Pulse Plan3 T6: the pulse's idle seam dies with the driver.
      companionSeam.stop();
      // 弧 δ: teardown reaps the background tasks (the monitor-children
      // doctrine — resume never resurrects a lie).
      detachLane.stopAll();
      // ω-4a: the driver owns the monitor runtime's lifecycle — dispose reaps
      // every watched child and closes every watcher (idempotent).
      o.monitor?.stop();
      // M64-A §A: the driver owns the runtime's lifecycle — dispose closes
      // the inbox socket and unregisters the session (idempotent).
      void o.peer?.stop().catch(() => {});
      // 114 取证弧: tools that own a session-scoped child die with the
      // driver — any tool face carrying a FUNCTION stop() (python_kernel's
      // persistent kernel) is torn down here (bounded kill ladder inside,
      // idempotent; browser-runtime discipline: the kernel ALSO self-reaps on
      // idle and via the process-exit hook, so this is the eager
      // belt-and-braces). typeof-guarded: an extra-tools face carrying a
      // non-function `stop` field must never throw the teardown.
      for (const t of o.tools) {
        const stop = (t as { stop?: unknown }).stop;
        if (typeof stop === "function") stop();
      }
    },
  };
  // 2026-12-21 Bug2 修（用户报障「/provider 切换后运行链没吃新模型」）——
  // 构造期同步重放：带史采纳（车道 open 的 spawnSession）此前不触发任何采纳
  // 缝（sessionId 直接构造、无轮换），会话级运行时恒为 boot 默认——条目里的
  // provider_change/model_change 对车道永久丢失。resumeRuntimeEntries 由
  // session-engine 与 resumeHistory 同源一次读盘透传；在此同步换入（零竞态
  // ——早于任何 run/emit）。跨 provider 的**client 重建**走 /provider 落地的
  // 同一缝（onProviderSwitch.resolve+build + o.model 换入）；无 seam（脚本
  // 测试桩）或解析失败=保持 boot 端点（best-effort，与 /provider 拒答同款
  // 诚实性——绝不带错端点发请求）。
  if (o.resumeRuntimeEntries !== undefined && o.resumeRuntimeEntries.length > 0 && o.resumeHistory !== undefined) {
    const replayed = adoptedSessionRuntime(o.resumeRuntimeEntries, o.resumeHistory);
    swapSessionRuntime(replayed);
    const baseProvider = o.statusline?.provider;
    const live = replayed.modelLive;
    if (o.onProviderSwitch !== undefined && live.provider !== undefined && baseProvider !== undefined && live.provider !== baseProvider) {
      const res = o.onProviderSwitch.resolve(live.provider);
      if (res.ok) {
        const landedForAdopt = { ...res.config, ...(live.model !== undefined && live.model !== "" ? { model: live.model } : {}) };
        const client = o.onProviderSwitch.build(landedForAdopt);
        if (client !== undefined) {
          o = { ...o, model: client };
          clientProviderLive = live.provider; // 2026-12-24：client 端点记账（swapSessionRuntime 判据）
          // 2026-12-24 sidecar 弧 T4：采纳重放换端点必换审核（与 client 同缝）。
          if (o.sidecarFactory !== undefined) {
            try {
              const nextSidecar = o.sidecarFactory(landedForAdopt);
              if (nextSidecar !== undefined) o = { ...o, sidecar: nextSidecar };
            } catch { /* 静默保留旧实例（构造期零噪音——与异步自读重放同语义） */ }
          }
        }
      }
    }
  }
  driverBox0.current = driverObj;
  // 113-B3: the late-bound slot the wake seams read (continueSession lives on
  // the finished object above; the seams were created long before it).
  continueParkedSession = driverObj.continueSession;

  return driverObj;
}

