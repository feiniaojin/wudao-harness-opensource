// Shared tool-set builder for all frontends (one-shot CLI, readline REPL, Ink
// TUI). Extracted from index.ts so the TUI builds the exact same tool surface
// without an import cycle.
import { providerPort } from "../ports/provider-port.js";
import { browserPort } from "../ports/browser-port.js";
import type { BrowserRuntime } from "../ports/browser-port.js";
import {
  createCronTools,
  createMonitorTools,
  createReadFileTool,
  createWriteFileTool,
  createEditTool,
  createShellTool,
  createRunScriptTool,
  createPythonKernelTool,
  createGlobTool,
  createGrepTool,
  createListDirTool,
  createTodoTool,
  createSleepTool,
  createNotebookTool,
  createParentMessageTool,
  createMessageChildTool,
  createReadStateTable,
  createCtxInspectTool,
  createContextRemainingTool,
  createSessionResultTool,
  createSearchHistoryTool,
  createNotesTools,
  createNewContextTool,
  createWebFetchTool,
  createWebSearchTool,
  resolveWorkspacePath,
  toModelToolDefinition,
  createPendingWriteGate,
  type AgentMessage,
  type FileHistory,
  type IdentifiedOutputDelta,
  type TurnDiffTracker,
  type ForkContext,
  type LoopEvent,
  type ModelClient,
  type PermissionDecision,
  type LongOutputConfig,
  type LogSlimmingPorts,
  type ReadStateTable,
  type Tool,
  type WebFetchOptions,
  type WebSearchConfig,
  type WriteVerifyConfig,
  createWaitTool,
  type DiagnosticsLayer,
  type CronTask,
  type MonitorRegistry,
} from "@wudao-org/core";
// 2026-12-31 读文件 token 效率弧 M4：outline 符号表工具（createListDirTool 同族 import 面）。
import { createOutlineTool } from "../outline/tool.js";
// ω99-112: the browser sextet (static import is deliberate — this module is
// tiny; the heavy playwright-core driver sits behind the runtime's dynamic
// import and never enters this graph).

import { createAgentsTaskTool, createRegistryTools, createSessionRegistry, firstHandWorkProbe } from "../agents/index.js";
import type { AgentRegistry, ModelResolution, ModelOverrides } from "../agents/index.js";
// ω99-57: the parent-side child-mail lane (task tool sink + driver drain).
import type { ChildMailLane } from "../agents/child-mail.js";
// M64-A §A: the peer-messaging pair (list_agents / send_message) — built over
// the session's peer runtime; a fixed tool-array position (session-start
// registration, prefix stability).
import { createPeerTools } from "../peer/tools.js";
import type { PeerRuntime } from "../peer/runtime.js";
import { createMemoryWriteTool, createMemorySearchTool } from "../memory/tools.js";
// M-Memory 弧第二半 — 长期记忆三件套（tools.ts 装配缝；store 是 core 的
// openMemoryStore 面，与 M49 store 不同型——互斥缝见 buildToolSet）。
import { createLongtermMemoryTools, createLongtermMemorySearchTool } from "./longterm-memory.js";
// 夜移 029: the skill-search scorer + its threshold-gated tool face.
import { createDiscoverSkillsTool, skillSearchEligible } from "./skill-search.js";
import type { LoadedSkill } from "./skills.js";
import { createDiagnosticsLayer } from "./diagnostics.js";
import { createConstitutionSuggestTool } from "./constitution/tools.js";
// ω99-212: the computer octet (screen_capture / computer_type / computer_key /
// computer_click / app_activate / app_list / computer_scroll / computer_drag)
// — macOS 电脑操作面（截屏/打字/按键/点击/切应用/滚轮/拖拽）。纯层在
// computer/exec.ts（注入防线/键码白名单/长文分块/滚动与拖拽 argv 构造）；
// ask 姿态在 permission.ts 的 DEFAULT_ASK_TOOLS。
import { createComputerTools } from "../computer/tools.js";
// ω99-236: #2 — the doc trio (make/read/append/replace × xlsx/docx/pptx, the
// twelve faces) rides its ROSTER module now (src/doc-suite.ts — 单一描述清
// 单: 构造序 + 读册 + 写册 + 回执册 + 摘要器映射). The twelve per-face
// static imports and their comment chain (ω99-123/124/126/221/222/223/228/
// 229/231) migrated there wholesale; this seam consumes the roster with ONE
// construction call, split around the computer octet's historical slot so the
// tool-list bytes are UNCHANGED in the default state (宪法切片 +
// ω99-221..231 邻接钉的命). The settings gate (docSuite.enabled, opt-out —
// misc-config.resolveDocSuiteEnabled → setDocSuiteRuntimeEnabled at boot)
// lives in the roster's constructor head: off → [] (off = 新会话生效).
import { createDocSuiteTools, DOC_SUITE_MAKE_COUNT } from "../doc/doc-suite.js";
import { createScheduleWakeupTool } from "../commands/loop.js";
import type { LoopController } from "../commands/loop.js";
// ω99-118: the page-watch trio (thin shell over the cron runtime).
import { createWatchTools } from "./watch.js";
import type { CronRuntime } from "./cron.js";
// ω99-15: the mission tool quartet (late-bound controller box, same pattern
// as schedule_wakeup above).
import { createMissionTools } from "./mission.js";
import type { MissionController } from "./mission.js";
// ω99-313: the durable schedule trio (schedule_add / schedule_list /
// schedule_remove) over the resident daemon's face.
import { createScheduleTools } from "./schedules.js";
import type { ScheduleToolFace } from "./schedules.js";
// 持久 bash（prime-agent #3640 引进弧）— the persistent-shell trio
// (shell_start / shell_read / shell_stop) over core's runtime + storage.
import { createPersistentShellTools } from "./persistent-shell-tools.js";
// 139 E17（opencode wait 同形）— the in-call park over background jobs:
// the composite WaitJobs seam (persistent shells + monitor watches).
import { createWaitJobs } from "./wait-jobs.js";
import type { MonitorRuntime } from "./monitor.js";
// 127 项 1: the cross-session chain handoff tool (continue_task) over the
// same daemon face + the live session id seam.
import { createContinueTaskTool } from "@wudao-org/core";
// ω99-249: #8 — the goal query tool (late-bound GoalState runtime box).
import { createGoalTools } from "./goal-runtime.js";
import type { GoalRuntime } from "./goal-runtime.js";
import { createContextDoctorTool } from "./context-doctor.js";
import type { ContextDoctorBox } from "./context-doctor.js";
import { createReadSessionTool } from "./read-session.js";
import type { SessionReadBox } from "./read-session.js";
import { createCriticReviewTool } from "@wudao-org/core";
import { isFeatureAblated } from "./args.js";


/** M30 orchestration wiring (optional — omitted keeps a self-sufficient set). */
export interface AgentsTooling {
  /** Shared background registry; created (default 3, ceiling 16) when absent.
   *  Pass one when a frontend needs the same handle for TUI counts/lifecycle. */
  readonly registry?: AgentRegistry;
  /** Session id: namespaces worktree paths and the roster cache. */
  readonly runId?: string;
  /** Resolves task tool provider/model/effort overrides to a child model. */
  readonly resolveModel?: (overrides: ModelOverrides) => ModelResolution;
  /** Session-level reasoning effort — the receipt baseline. */
  readonly defaultEffort?: string;
  /** Registry concurrency (default 3, hard ceiling 16). */
  readonly maxConcurrent?: number;
  /** M31 §1: dim-notice channel for write-scope overlap warnings (TUI). */
  readonly onNotice?: (text: string) => void;
  /** M40 §2: the plugin agent layer for the task tool's roster
   *  (builtin < plugin < workspace). Built by collectPluginAgents. */
  readonly pluginAgents?: readonly import("../agents/core-bind.js").RosterPluginAgent[];
  /** M63-B: the session's hook object — the task tool derives its
   *  SubagentStart/Stop faces from it (children stay otherwise hookless). */
  readonly hooks?: import("@wudao-org/core").AgentHooks;
  /** M63-C R1: the fire-runtime view — the subagent-position compile is
   *  contract-complete (common fields incl. the live prompt_id, `if` mode
   *  gating, mcp_tool entries, asyncRewake). The view references the
   *  PARENT's session context — the right context for a child-position
   *  hook. */
  readonly hookRuntime?: import("./hooks-config.js").NonNeverRuntime;
  /** M64-C §C: the session's team runtime, LAZY — no team machinery exists
   *  until the model's first `teammate:` spawn; the task tool routes named
   *  subagents there (roster role reuse, mailboxes, plan flow). */
  readonly teams?: { readonly getTeam: () => import("../teams/runtime.js").TeamRuntime };
}

// ---------------------------------------------------------------------------
// M35 §1 — deferred tool loading. The builtin DEFER CANDIDATES are the
// orchestration tools (task / agent_*): big definitions, rarely needed, and
// already excluded from every child set (so children never defer). MCP tools
// are NEVER deferred — they arrive as extraTools from operator config, and
// deferring them would hide operator-provided surface behind a model decision.
// WUDAO_DEFER_TOOLS=off disables the marking entirely → full load (the loop
// then sees no shouldDefer tools and requests are byte-identical to pre-M35).
// ---------------------------------------------------------------------------

/**
 * 2026-11-06 Terminal-Bench 取证：容器任务只挂了一个真正需要的工具，请求里
 * 却躺着 85 个工具定义 / 114KB schema（实测快照）。模型要在 85 个并列选项里
 * 挑，两条代价同时发生：单次调用变慢（GLM 带 85 工具时同一 prompt 从 6s
 * 涨到 10min+ 未返回），且选错/选漏的概率随选项数上升。
 *
 * 病根不是「工具太多」——harness 有 85 个工具是合理的；病根是**一次性全给**。
 * defer 机制本来就是为这个存在的（工具不进请求的 tools 数组，只进
 * load_tools 的目录，模型要了再展开），此前却只覆盖 4 个 orchestration 工具，
 * 等于把最占地方的那 80 个（browser/computer/doc 三族）全留在常驻面。
 *
 * 现在的候选集合 = 所有「定义大、且多数任务用不上」的族。常驻面只留干活
 * 必需的那一小撮：文件读写改、shell、搜索、todo、上下文自省、ask_user。
 * 分类原则按**能力族**而不是单个工具名——同族工具总是一起被需要，拆开只会
 * 让模型多次 load。
 */
export const DEFER_CANDIDATE_TOOL_NAMES: ReadonlySet<string> = new Set([
  // 2026-11-06 用户定调：**只有 docs 家族默认延后**。理由：它一个族就 17 个
  // 工具、使用频率又低（做文档才需要），却占了近三分之一的自述体积；而
  // computer/browser/agents/monitor/shell-bg 是产品主线（buddy、桌面自动化、
  // 后台任务），模型看得见才知道能用——默认进视野。
  "make_docx", "make_xlsx", "make_pptx",
  "read_docx", "read_xlsx", "read_pptx",
  "append_docx", "append_xlsx", "append_pptx",
  "replace_docx", "replace_xlsx", "replace_pptx",
  "set_docx_header", "clear_docx_header", "set_docx_first_page",
  "set_docx_even_pages", "set_pptx_notes",
]);

// ---------------------------------------------------------------------------
// M62 §6 — defer mode with the AUTO threshold. settings `tools.defer`:
//   "auto" (default) — at startup, estimate the defer candidates' schema
//                      bytes with the canonical serializer (/4 ≈ tokens);
//                      total ≤ 10% of contextWindowTokens → load EVERYTHING
//                      eagerly (skip the load_tools round trip); otherwise
//                      keep deferring.
//   "on"              — always defer (the M35 behavior).
//   "off"             — always eager.
// The WUDAO_DEFER_TOOLS=off env kill switch keeps winning over everything
// (it is the ablation surface; explicit settings "on" does not resurrect
// deferral against the env ablation).
// ---------------------------------------------------------------------------

export type DeferMode = "auto" | "on" | "off";

let sessionDeferMode: DeferMode | undefined;

/** Set the session's tools.defer mode (startup-only, from settings). */
export function setSessionDeferMode(mode: DeferMode | undefined): void {
  sessionDeferMode = mode;
}

/** Resolve the effective mode: settings value (tolerant) under the env
 *  ablation. Pure. */
export function resolveDeferMode(
  settingsValue: unknown,
  env: NodeJS.ProcessEnv = process.env,
): DeferMode {
  if ((env.WUDAO_DEFER_TOOLS ?? "").trim().toLowerCase() === "off") return "off";
  if (settingsValue === "auto" || settingsValue === "on" || settingsValue === "off") {
    return settingsValue;
  }
  return "auto";
}

/** Canonical-serializer bytes of the defer candidates' tool definitions
 *  (the same serialization every byte-prefix assertion uses). Pure. */
export function estimateDeferCandidateBytes(tools: readonly Tool[]): number {
  const candidates = tools.filter((t) => DEFER_CANDIDATE_TOOL_NAMES.has(t.name));
  if (candidates.length === 0) return 0;
  return Buffer.byteLength(
    providerPort().serializePrompt({ systemPrompt: "", tools: candidates.map(toModelToolDefinition), messages: [] }),
    "utf8",
  );
}

/** The AUTO verdict: defer-candidate schema tokens (bytes / 4) fit within
 *  10% of the context window → eager. Pure.
 *
 *  2026-11-06 Terminal-Bench 取证：这个判据**只看窗口占比**，于是 100 万
 *  窗口下 60KB 的候选集只占 1.5%，永远判「装得下」——defer 一次都没触发
 *  过，实测请求里躺着 85 个工具定义。窗口大不等于应该一次给 85 个并列选项：
 *  模型要在里面挑，慢和选错的代价与窗口大小无关。
 *
 *  所以判据补一条**选择面宽度**上限：候选工具数超过 EAGER_TOOL_COUNT_CEILING
 *  就一定 defer。窗口占比保留（它抓的是另一种形态：工具少但每个特别大）。 */
export const EAGER_TOOL_COUNT_CEILING = 24;

export function deferCandidatesFitWindow(tools: readonly Tool[], contextWindowTokens: number): boolean {
  const candidates = tools.filter((t) => DEFER_CANDIDATE_TOOL_NAMES.has(t.name));
  if (candidates.length > EAGER_TOOL_COUNT_CEILING) return false;
  return estimateDeferCandidateBytes(tools) / 4 <= 0.1 * contextWindowTokens;
}

/** The session-resolved defer switch buildToolSet applies: env ablation →
 *  off; unset → on (legacy default); auto → the threshold verdict. */
export function sessionDeferEnabled(tools: readonly Tool[], contextWindowTokens: number, env: NodeJS.ProcessEnv = process.env): boolean {
  if ((env.WUDAO_DEFER_TOOLS ?? "").trim().toLowerCase() === "off") return false;
  const mode = sessionDeferMode ?? "on";
  if (mode === "off") return false;
  if (mode === "on") return true;
  return !deferCandidatesFitWindow(tools, contextWindowTokens);
}

/** M59 §3: the web tool runtime injected into buildToolSet — fetch caps and
 *  the optional search provider config. */
export interface WebToolsRuntime {
  readonly fetch?: Pick<WebFetchOptions, "maxChars" | "allowedPorts">;
  readonly search?: WebSearchConfig;
}

export function deferToolsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.WUDAO_DEFER_TOOLS ?? "").trim().toLowerCase() !== "off";
}

/** Mark the defer candidates with shouldDefer (pure — returns new objects).
 *  The builtin whitelist WINS over buildTool's fail-closed `() => false`
 *  default (per-tool defer policy is deliberately out of scope: candidate
 *  status is a property of the builtin set, not a caller knob). */
export function markDeferCandidates(
  tools: readonly Tool[],
  enabled: boolean = deferToolsEnabled(),
): Tool[] {
  return tools.map((t) =>
    enabled && DEFER_CANDIDATE_TOOL_NAMES.has(t.name)
      ? { ...t, shouldDefer: () => true }
      : t,
  );
}

// ---------------------------------------------------------------------------
// M-Pulse/M-Companion Plan3 T6 — companion turn 工具面。用户消息是 companion
// 注入（[脉搏·显化] directive）的那一轮，run 的 tools 数组按白名单过滤成
// 只读面：directive 合同自述「工具面=只读族+schedule_wakeup」，请求要与之
// 相符。fail-closed：白名单外一律不装载（宁缺勿滥）——过滤在 run 装配处实施
// （repl 的 runTurn 换 state.tools），不改任何工具定义本身。前缀按
// 私有器官包的 amplifier/directive.ts 模板字面钉死（模板即协议，
// 改模板必须同步这里）。缓存代价声明（M24 口径）：companion turn 前后各断
// 一次 tool 列表前缀（全量→过滤→全量）——心跳有日预算封顶，断裂是低频事件。
// ---------------------------------------------------------------------------

/** companion 注入文本（directive）的固定前缀（grep 钉死，出处见上）。 */
export const COMPANION_DIRECTIVE_PREFIX = "[脉搏·显化]";

/** 一段用户文本是否是 companion 注入（directive 格式认定，防误标）。 */
export function isCompanionDirectiveText(text: string): boolean {
  return text.startsWith(COMPANION_DIRECTIVE_PREFIX);
}

/** companion turn 的工具白名单（builtin 实名，grep 钉死；未挂载的名字自然
 *  匹配不到——过滤只做成员筛选，不造工具）。只读检索族 + memory_search（M49
 *  与 M-Memory 两库同名，一票覆盖）+ memory_save（Plan4 T5 纳入——教训沉淀是
 *  反思三产物之一；memory_save 自身权限面已限写域，companion 轮用它自查补记）
 *  + mission 只读面（mission_know 列表——controller.know() 纯读）+ goal 只读查询
 *  + web_fetch（Plan8.9 终拍——用户令「不要使用 Brave，使用浏览器或者 curl」：
 *  零配置恒注册的取页工具（M59 §3），伴侣轮「查新闻/看看某页」的动作面就绪，
 *  无需任何搜索源配置）+ web_search（条件注册工具，配置在场才有，缺席时按名
 *  过滤天然兼容——名单里挂着也不造工具）。任务派发（task/agent_*）、write/edit/shell 族、browser/computer/doc
 *  族、memory_forget（轮内只沉淀不遗忘）全部排除。
 *
 *  Plan8.9 —— schedule_wakeup 出列：directive 合同不再点名它（arm 档退役——
 *  3~10min 心跳就是下一轮），且宠物车道的 cron 是 inert（实测模型调它被拒后
 *  直接放弃行动改报"唤醒托底不可用"——一个用不上的工具留在名单里只会教会
 *  模型依赖一个不存在的后门）。
 *  2026-12-28 上下文收集弧 5：list_dir 入白名单（只读目录列举——grep 并列的
 *  read 类；companion turn 的检索面跟随主工具池的只读族）。M24：directive
 *  轮的过滤工具数组字节变化 = 一次性跨版本冷轮（cold turn expected）。 */
export const COMPANION_TURN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "read_file",
  "glob",
  "grep",
  "list_dir",
  "outline",
  "memory_search",
  "memory_save",
  "person_save",
  "self_save",
  "mission_know",
  "goal",
  "web_fetch",
  "web_search",
]);

/** 把会话工具数组过滤成 companion turn 只读面（纯函数：不改输入、保持原序
 *  ——会话内的相对字节序不动，只有成员变化）。 */
export function filterCompanionTurnTools(tools: readonly Tool[]): Tool[] {
  return tools.filter((t) => COMPANION_TURN_TOOL_NAMES.has(t.name));
}

/** companion turn 认定门：drain 位 park、runTurn 位 claim 的待过滤文本队列
 *  （FIFO，cap 4）。R1 旁路修复：单槽 armed 布尔在连续两条注入时会把第二条
 *  认成全量面——队列让每条停泊的 directive 各自消耗一个名额。语义：
 *   · park 只收 directive 格式文本（非 directive 拒收——fail-closed）；
 *   · claim 仅当本轮文本 === 队列头时出队并认作 companion turn（人类插队
 *     文本不等于头 → 不认，队列原样保留给停泊的 directive 终成轮时命中）；
 *   · 超容丢弃**新**条（已 park 的是承诺，必须兑现；现实上注入队列深度 1
 *     ——no-catch-up——cap 4 是防御性余量）。 */
export interface CompanionTurnGate {
  park(text: string): void;
  claim(turnText: string): boolean;
  pending(): readonly string[];
  /** T7 让位：一个 claim 命中的 companion turn 当前在途（claim 置位 →
   *  settleClaimed 复位；人类插队轮不置位）——「当前在途轮是否 companion
   *  turn」的唯一事实源。 */
  currentClaimed(): boolean;
  /** T7 让位：在途的 companion turn 收口（runTurn 尾部，工具面恢复的同处）
   *  ——与 claim 严格配对，每轮收口恰好一次。 */
  settleClaimed(): void;
  /** T7 让位清空：丢弃全部停泊 directive（让位后被中断的陪伴轮不再与用户
   *  的下一轮争道）；不动在途位——在途位永远由 settleClaimed 收。 */
  clearPending(): void;
}

/** gate 容量（防御性余量；见 CompanionTurnGate）。 */
export const COMPANION_TURN_GATE_CAP = 4;

export function createCompanionTurnGate(cap: number = COMPANION_TURN_GATE_CAP): CompanionTurnGate {
  const queue: string[] = [];
  let claimedInFlight = false;
  return {
    park(text) {
      if (!isCompanionDirectiveText(text)) return;
      if (queue.length >= cap) return;
      queue.push(text);
    },
    claim(turnText) {
      if (queue.length === 0 || queue[0] !== turnText) return false;
      queue.shift();
      claimedInFlight = true;
      return true;
    },
    pending: () => [...queue],
    currentClaimed: () => claimedInFlight,
    settleClaimed() {
      claimedInFlight = false;
    },
    clearPending() {
      queue.length = 0;
    },
  };
}

// Read tools + coding tools + the task (subagent) tool. `canUseTool` gates the
// SUBAGENT's internal tool calls; `onSubagentEvent` is threaded through so each
// frontend can render task-tool events at its own log level.
export function buildToolSet(opts: {
  readonly workspaceRoot: string;
  /** workspace-ux B2: the switchable agent-root box, SHARED with the driver
   *  (AgentDriverOptions.agentRootBox — applyAgentRoot writes it). Present →
   *  the builtin file tools (read_file/glob/grep/list_dir/write_file/edit), shell,
   *  and run_script's child cwd read the root through it AT EXECUTION TIME, so
   *  an agentRootSwitch re-roots mid-session without rebuilding the tool array
   *  (definitions stay byte-identical — the tool-list prefix, and therefore
   *  the prompt cache, is untouched). Absent → a private box pinned to
   *  workspaceRoot: identical behavior for every existing caller. */
  readonly agentRootBox?: { current: string };
  readonly model: ModelClient;
  readonly canUseTool: (toolName: string, input: Record<string, unknown>) => Promise<PermissionDecision>;
  readonly contextWindowTokens: number;
  readonly onSubagentEvent?: (e: LoopEvent) => void;
  /** ω99-8: every child (subagent) model call's usage → cost attribution.
   *  Observational seam on the task tool (both spawn paths); recorder
   *  failures are isolated, never affect the child. Absent → the task tool's
   *  event lane is untouched (bytes identical). */
  readonly onSubagentUsage?: (info: { readonly childId?: string; readonly model: string; readonly usage: import("@wudao-org/core").ModelUsage }) => void;
  /** Sandbox shell (M21). Applied to shell ONLY — file tools stay host-side (v1 boundary). */
  readonly sandbox?: { readonly image?: string; readonly dockerPath?: string };
  /** ω99-57: the parent-side child-mail lane. Present → the task tool's
   *  isolated/worktree children draw the global message_parent tool and
   *  their mid-run sends land on this lane (the driver drains it between
   *  the peer and monitor lanes). Absent → children draw no mail tool and
   *  every dispatch stays byte-identical to pre-ω99-57. */
  readonly childMail?: ChildMailLane;
  /** ω99-79: the session's subagent-delta box. The DRIVER arms its sink at
   *  run start (AgentDriverOptions.subagentUpdateBox, cleared at run end);
   *  the task tool's loopOptions forward every child's identified delta
   *  (core ω99-76 namespaces them `sub:<childIdentity>:<rawId>`) onto it.
   *  Absent → the task tool's loopOptions stay byte-identical (no key, no
   *  wrapper) and child deltas stay unobserved. */
  readonly subagentUpdateBox?: { sink?: (delta: IdentifiedOutputDelta) => void };
  /** ω99-86 (53 停泊债清偿): the session's live-effort box — the DRIVER arms
   *  its getter at run start (AgentDriverOptions.effortLiveBox, the ω99-79
   *  subagentUpdateBox discipline) and the task tool reads it AT SPAWN: the
   *  parent's live /effort level becomes the child's effortSent trail
   *  (ω99-53's persistence-only stamp — never a wire field). Absent box or
   *  unarmed slot (idle, or a driver-less frontend) ⇒ no key ⇒ the task
   *  tool's loopOptions stay byte-identical (the documented degradation,
   *  same semantics as 79's idle-spawn deltas). */
  readonly effortLiveBox?: { get?: () => string | undefined };
  /** MCP tools (mcp__*) — appended AFTER the builtin set; NOT handed to the
   *  subagent `task` tool's child set (v1: subagents stay builtin-only). */
  readonly extraTools?: readonly Tool[];
  /** M24 B1: live view of the model-visible messages, so read_file can elide
   *  re-reads whose exact bytes are already in context. Also the M30 pilot
   *  nudge probe (first-hand parent work). */
  readonly contextProbe?: () => readonly AgentMessage[];
  /** M24 B2: parent conversation exposure for shareContext/fork subagents
   *  (undefined while the caller's state is not wired up yet). */
  readonly getForkContext?: () => ForkContext | undefined;
  /** M52 §3: live system-prompt getter — with contextProbe this enables the
   *  ctx_inspect tool (the model seeing its own occupancy). Late-bound: tools
   *  are built before the AgentState exists. */
  readonly getSystemPrompt?: () => string;
  /** 125 项 2（codex get_context_remaining 形）：上下文水位线查询工具的
   *  触发线输入缝 — present（且 ctx_inspect 的两缝在场）→ 只读的
   *  context_remaining 工具挂进 TOP-LEVEL 集，紧随 ctx_inspect（同族定位，
   *  跨版本一次性冷点）。getThreshold 在调用时重读（live 窗口 + 项 1 的
   *  ratio/headroom/reserve——/model //provider 切换自然生效）。缺省 →
   *  零新表面（子代理集、无驱动前端、测试夹具的字节不变）。 */
  readonly contextRemaining?: {
    readonly getThreshold: () => {
      readonly windowTokens: number;
      readonly thresholdRatio?: number;
      readonly headroomTokens?: number;
      readonly outputReserveTokens?: number;
    };
  };
  /** stop-tree（openwork opencode-interruption 移植）: the session's
   *  foreground-dispatch port (single-slot box; the SAME instance reaches the
   *  driver as AgentDriverOptions.stopTreeBox, which arms its slots). The
   *  task tool's foreground spawn sites register/settle through it; absent →
   *  no bookkeeping, every dispatch byte-identical. */
  readonly stopTree?: import("@wudao-org/core").StopTreeDispatchPort;
  /** 2026-12-27 subagent-view — 子代理运行表登记盒（同一实例经
   *  AgentDriverOptions.subagentTrackBox 到 driver）；缺席 → 零登记。 */
  readonly subagentTrack?: { current?: import("../driver/subagent-tracker.js").SubagentTrackPort };
  /** M24: per-session spill directory for shell outputs truncated past
   *  the inline cap (<root>/.wudao/spill/<sessionId>). */
  readonly spillDir?: string;
  /** ω-4d: the session's login-shell snapshot provider (the frontends build
   *  it with maybeLoginShellEnv(workspaceRoot) beside their spillDir lines).
   *  Rides the TOP-LEVEL shell AND the worktree children's — the same
   *  session, user, and shell, ONE shared capture (the provider memoizes).
   *  Absent → the pre-ω-4d env (every eval site, defaultChildToolsFor, and
   *  non-CLI embedders — the documented boundary). run_script needs nothing:
   *  its inner call() re-enters these same tool instances. */
  readonly loginShellEnv?: () => Promise<Readonly<Record<string, string>> | undefined>;
  /** 调研 141 #1 — request_secret 的会话凭据提供器（SessionSecrets 的
   *  snapshot 读面）。Rides the TOP-LEVEL shell AND the worktree children's
   *  — the same session, the same user-approved credentials（loginShellEnv
   *  同款纪律）。Absent → 零 overlay 零遮蔽，与 pre-141 字节相同（evals/
   *  嵌入方/测试夹具的文档化边界）。request_secret 工具本体不进本名册
   *  ——它是 M34 §1 同款的顶层前端追加件（ask_user 邻位）。 */
  readonly sessionSecrets?: () => Readonly<Record<string, string>>;
  /** M30-β: orchestration (roles, background registry). */
  readonly agents?: AgentsTooling;
  /** M32: the session's read-state table — read_file records, edit/write_file
   *  gate fail-closed, and the external-change prober diffs against it. Pass
   *  the SAME instance the frontend hands to the prober; absent → a private
   *  table (freshness still works inside this set, the prober just can't see it). */
  readonly readState?: ReadStateTable;
  /** M37 §2: the session's file history (write_file/edit snapshots) — the
   *  SAME instance the frontend drives /rewind with. Absent → no snapshots.
   *  Rides the TOP-LEVEL coding tools only (worktree children write a
   *  different tree; their changes are git-diffable instead). */
  readonly history?: FileHistory;
  /** 夜移 032 (codex turn-diff): the per-run net file-change ledger — the
   *  SAME instance the frontend hands to the driver (reset at run start,
   *  receipt at run settle); absent → no ledger, unchanged behavior. Rides
   *  the TOP-LEVEL coding tools only (child sidechains write their own
   *  trees; codex merges environments, wudao v1 does not). */
  readonly turnDiff?: TurnDiffTracker;
  /** M46 §1: write-verify config (settings.json writeVerify + env), injected
   *  so core stays settings-unaware. Absent → tools return the pre-M46
   *  results (tests pin that boundary). Rides the TOP-LEVEL coding tools AND
   *  the worktree children (checkers are session-free). */
  readonly writeVerify?: WriteVerifyConfig;
  /** M51 §2: diagnostic baseline-diff layer (new-only lines after the verify
   *  output). Rides wherever writeVerify rides; absent → M46 results. */
  readonly diagnostics?: DiagnosticsLayer;
  /** M46 §2: long-output shaping (settings.json longOutput + env). Rides the
   *  TOP-LEVEL shell only — it needs the per-session spillDir seam the
   *  worktree children don't carry. */
  readonly longOutput?: LongOutputConfig;
  /** 借鉴弧 C1（a reference project C3）：超长诊断日志的证据保全瘦身端口（廉价档
   *  ModelClient + 可选阈值覆盖）。缺省不注入 = shell 字节同 pre-C1。
   *  Rides the TOP-LEVEL shell only（与 longOutput 同界——需要 spill 缝）。 */
  readonly logSlimming?: LogSlimmingPorts;
  /** 114 取证弧：python_kernel 的会话旋钮（settings pythonKernel 节点，
   * 前端 boot 时解析注入——misc-config.loadPythonKernelSettings）。缺省
   * 缺席 = core 工厂缺省（idle 15min）。 */
  readonly pythonKernel?: { readonly idleTimeoutMs?: number };
  /** M49 §1: the session's memory store. Present → memory_write +
   *  memory_search join the TOP-LEVEL set, and read-only children gain
   *  memory_search (children never write memory). Absent → zero memory
   *  surface (the pre-M49 tool set, tests pin that boundary).
   *  M-Memory 弧第二半：驱动装配已统一换轨到 longtermMemory（memory_search
   *  两边同名，互斥——同传 fail-closed 拒绝，见下）；本缝为 M49 兼容面保留。 */
  readonly memory?: { readonly store: import("../memory/store.js").MemoryStore };
  /** M-Memory 弧第二半 — 长期记忆库（core openMemoryStore，
   *  .wudao/memory/memory.jsonl）。在场 → memory_save / memory_search /
   *  memory_forget 进顶层集，只读子集（worktree children）带 memory_search
   *  （子 agent 永不写长期记忆，M49 同界）。缺席 → 零长期记忆面。新槽位 =
   *  一次性冷前缀点（M24 声明：工具列表前缀稳定，新增工具天然断一次）。 */
  readonly longtermMemory?: { readonly store: import("@wudao-org/core").MemoryStore };
  /** M59 §3: web runtime — fetch caps (maxChars/allowedPorts; the tool itself
   *  is zero-config ALWAYS registered) and the optional search provider
   *  config (present → web_search registered; absent → search stays out of
   *  the tool list). allowDomains lives in the permission gate, not here. */
  readonly web?: WebToolsRuntime;
  /** ω99-112: the session's browser runtime — present → the six browser_*
   *  tools join the TOP-LEVEL set at ONE fixed position (after the web face,
   *  before the scheduler trio; prefix stability), registered at session
   *  start like every builtin so the tool-list prefix stays byte-stable all
   *  session. Absent → zero browser surface (tests pin the byte-identical
   *  boundary). The runtime's construction is zero-IO; playwright-core loads
   *  only inside its default port's launch() (a dynamic import — the heavy
   *  driver never rides this module's static graph). Subagents never see
   *  them (top-level only, v1). */
  readonly browser?: BrowserRuntime;
  /** ω99-138: the browser_see vision materials — present → the screenshot
   *  sink is injected into browserPort().browserToolsFor (PNG bytes → the workspace
   *  AttachmentStore → a durable ImageBlock on the tool result, the SAME
   *  channel as `--image`). `modelAcceptsImages` is read AT EVERY
   *  browser_see call (a live getter, so /model switches take effect at call
   *  time): false → the sink declines → browser_see degrades to its honest
   *  text table — one browser_see on a text-only main model must NEVER
   *  poison every later request with a typed image refusal (the arc's #1 UX
   *  trap). Absent → no sink (browser_see's no-channel degradation). */
  readonly browserVision?: {
    readonly store: import("@wudao-org/core").AttachmentStore;
    readonly modelAcceptsImages: () => boolean;
  };
  /** ω99-212: the computer sextet's vision materials — screen_capture 的图片
   * 附件缝（与 browserVision 同形同纪律：字节只经 AttachmentStore 落
   *  .wudao/attachments；modality 每次调用时读，文本主模型 typed 拒——绝不
   *  给后续请求喂图像拒绝）。缺席 → screen_capture typed 拒（其余五工具
   *  不受影响），REPL 等未接线前端同 browser_see 的无 sink 降级。 */
  readonly computerVision?: {
    readonly store: import("@wudao-org/core").AttachmentStore;
    readonly modelAcceptsImages: () => boolean;
  };
  /** M61 §1: the session's scheduler runtime — present → the cron_create /
   *  cron_list / cron_delete trio joins the TOP-LEVEL set (session-scoped,
   *  registered at startup like every other builtin, so the tool-list prefix
   *  segment stays byte-stable all session). Absent → zero scheduling
   *  surface (tests pin that boundary). Subagents never see them.
   *  ω99-118: `runtime` (the live CronRuntime itself, carrying createTask)
   *  gates the page-watch trio — and ONLY together with `browser` (a watch
   *  without the browser face can never look; fail-closed absent). The
   *  table-only seam (the pre-118 shape every fixture pins) registers no
   *  watch tools — those bytes stay frozen. */
  readonly cron?: {
    readonly table: { list(): readonly CronTask[]; add(task: CronTask): Promise<void>; remove(id: string): Promise<boolean> };
    readonly sessionId?: string;
    readonly env?: NodeJS.ProcessEnv;
    readonly runtime?: CronRuntime;
  };
  /** ω-4a: the session's monitor runtime — present → the monitor_start /
   *  monitor_list / monitor_stop trio joins the TOP-LEVEL set beside the
   *  scheduler trio (fixed position, registered at session start like every
   *  builtin so the tool-list prefix stays byte-stable). An INERT runtime
   *  (kill switch) still registers the trio — the tools answer with the
   *  refusal (fail-closed; same posture as cron). Subagents never see them. */
  readonly monitor?: {
    readonly registry: MonitorRegistry;
    readonly refusal?: string;
    /** 139 E17（opencode wait 同形）：wait 工具的 monitor 车道——泊等
     *  watch 终态 + 内联后取消排队副本。整个 MonitorRuntime 结构满足此
     *  pick（driver 直接传 runtime 实例）。缺席 = wait 只有持久 shell
     *  车道。 */
    readonly waitFace?: Pick<MonitorRuntime, "wait" | "cancelPending">;
  };
  /** M61 §2: the late-bound /loop controller seam — present → the
   *  schedule_wakeup model tool joins the top-level set (session-start
   *  registration; the dynamic /loop's self-scheduling surface). */
  readonly loop?: { readonly getController: () => LoopController | undefined };
  /** ω99-15: the late-bound mission controller seam — present → the
   *  mission_plan / mission_next / mission_complete / mission_fail quartet
   *  joins the TOP-LEVEL set (session-start registration, fixed position;
   *  the task-campaign surface over the .wudao/mission.json ledger).
   *  Subagents never see them (top-level only, v1). */
  readonly mission?: { readonly getController: () => MissionController | undefined };
  /** ω99-249: the late-bound GoalState runtime seam — present → the
   *  read-only `goal` query tool joins the TOP-LEVEL set at a FIXED position
   *  (tail append after the mission quartet; session-start registration, so
   *  the tool-list prefix stays byte-stable within a session — the new slot
   *  is a declared cross-version cold turn, mission-tools precedent). */
  readonly goalFace?: { readonly getRuntime: () => GoalRuntime | undefined };
  /** 132-P1-2 — context_doctor 的晚绑快照盒（session-engine 在 driver 存在
   *  后回填 get；缺席 = 工具诚实拒答，one-shot/REPL 家族纪律）。 */
  readonly contextDoctor?: ContextDoctorBox;
  /** 123-2 — read_session 的台账读取缝（宿主绑 store；缺席 = 诚实拒答）。
   *  只读白名单——defer 闲时轮可用（同 schedule_list 律）。 */
  readonly sessionRead?: SessionReadBox;
  /** M64-A §A: the session's peer-messaging runtime — present → the
   *  list_agents / send_message pair joins the TOP-LEVEL set at a FIXED
   *  position (after the scheduler trio, before the loop tool), registered at
   *  session start like every builtin so the tool-list prefix stays
   *  byte-stable. An INERT runtime (kill switch / sandbox) still registers
   *  the pair — the tools then answer with the refusal (fail-closed, never a
   *  silent no-op; same posture as the cron trio). Subagents never see them. */
  readonly peer?: PeerRuntime;
  /** ω-2b (I3): the session's persisted-tool-result loader — present → the
   *  read-only `session_result` recovery tool joins the TOP-LEVEL set beside
   *  ctx_inspect (fixed position, session-start registration: the tool-list
   *  prefix stays byte-stable all session). Built by the frontends with
   *  {store, sessionId}. Absent → no recovery surface (tests pin that
   *  boundary). Subagents never see it — sidechains are not searched. */
  readonly sessionResult?: { readonly load: import("@wudao-org/core").SessionResultLoader };
  /** 121 挖掘 TOP5 #1: the session's conversation-ledger corpus loader —
   *  present → the read-only `search_history` tool joins the TOP-LEVEL set
   *  right after session_result (append-only tail, M24: every earlier tool
   *  keeps its exact bytes and index; the new slot is a declared one-time
   *  cross-version cold turn, never mid-session). Built by the frontends
   *  with {store, live sessionId} over the append-only JSONL — a PURE
   *  BYPASS READ (the RL trajectory exporter's source), zero new persisted
   *  files. Absent → zero surface (tests pin that boundary). Subagents
   *  never see it: a child searching the parent's ledger would cross the
   *  sidechain isolation line, and side-*.jsonl transcripts are separate
   *  ledgers this loader never touches. */
  readonly historySearch?: { readonly load: import("@wudao-org/core").HistorySearchLoader };
  /** 121 §1 续章: the session's persistent-notes face — present → the
   *  note_write / note_read pair joins the TOP-LEVEL set right after
   *  search_history (append-only tail, M24: every earlier tool keeps its
   *  exact bytes and index; the new slots are declared one-time cross-version
   *  cold turns, never mid-session). Storage is PLAIN FILES under
   *  <workspace>/.wudao/notes/<sessionId>/ (append-only, tag-indexed); the
   *  files never enter model context by themselves — note_read is the only
   *  door (按需读取). note_read rides the read class (READ_TOOLS);
   *  note_write is deliberately NOT in any auto-allow roster (the write
   *  face — ask posture by the fail-closed default). Subagents never see
   *  them (the notes dir is parent-session-scoped). */
  readonly notes?: { readonly sessionId: () => string };
  /** 125 项 1（codex new_context 形）: the model-side context-rotation face —
   *  present → the `new_context` tool joins the TOP-LEVEL set right after the
   *  notes pair (append-only tail, M24: every earlier tool keeps its exact
   *  bytes and index; the new slot is a declared one-time cross-version cold
   *  turn, never mid-session). The tool's execute reaches the loop's rotation
   *  port through this box; the loop installs the implementation per run, so
   *  between runs (and on every frontend that wires no box) the tool answers
   *  fail-closed. Registered ONLY where compaction is on (a rotation IS a
   *  tier-2 boundary); subagents never see it (child sets draw from the pool,
   *  rotation is a parent-session capability — v1 boundary). */
  readonly newContext?: { readonly portBox: import("@wudao-org/core").NewContextPortBox };
  /** 夜移 029: the session's loaded skills — present AND enough model-visible
   *  ones (skillSearchEligible: >= SKILL_SEARCH_MIN_SKILLS manifest lines) →
   *  the read-only `discover_skills` search tool joins the TOP-LEVEL set at a
   *  fixed position. Skills are session-static (live reload is
   *  restart-scoped), so the decision is boot-time and the tool-list prefix
   *  stays byte-stable all session; below the threshold the manifest scans
   *  fine and the tool stays OUT (zero surface, tests pin that boundary —
   *  every existing fixture's tool bytes are unchanged). Subagents never see
   *  it (the skill manifest is parent-facing). */
  readonly skills?: readonly LoadedSkill[];
  /** ω99-313: the resident durable-schedule daemon's face — present → the
   *  schedule_add / schedule_list / schedule_remove trio joins the TOP-LEVEL
   *  set at the APPEND-ONLY TAIL (M24: every earlier tool keeps its exact
   *  bytes and index; the new slot is a declared cross-version cold turn).
   *  Absent → zero durable-scheduling surface (the REPL/one-shot/pet-lane
   *  sessions and every hermetic fixture keep their tool bytes unchanged —
   *  缺省关). Subagents never see them (the daemon is a host singleton). */
  readonly schedules?: ScheduleToolFace;
}): Tool[] {
  // M51 §2: the diagnostics layer rides the SAME feature family as
  // write-verify (one construction per tool set — every frontend: one-shot,
  // REPL, TUI, web, worktree children — gets it with no prop threading; the
  // explicit opts.diagnostics stays the test/override seam).
  // M53 §5: --no-diagnostics removes the baseline-diff layer (write-verify
  // receipts stay); --no-elision removes read_file's zero-repeat probe (the
  // contextProbe seam is also the ctx_inspect/pilot source, so elision alone
  // is gated HERE, at the read_file construction, not by dropping the probe).
  const diagnostics = isFeatureAblated("diagnostics")
    ? undefined
    : opts.diagnostics
      ?? (opts.writeVerify !== undefined && opts.writeVerify.enabled
        ? createDiagnosticsLayer({ workspaceRoot: opts.workspaceRoot, config: opts.writeVerify })
        : undefined);
  const readState = opts.readState ?? createReadStateTable();
  // 借鉴弧 ζ1（Reasonix 蒸馏）——陈旧未决写拒绝门：写工具经 LIVE 链访问器
  // （各前端 hand 给 contextProbe 的同一闭包——REPL/one-shot/engine 三处都
  // 是 state.messages 原链）查未决表。readState 在场=本进程内重新读过
  // （freshness gate 重新武装——若未决写真落了盘，mtime 已动，freshness 会
  // 拒；没落盘则心智模型为真，写安全）。无 contextProbe（evals/嵌入方）或
  // 推导失败 = fail-open 不拦（门缺席时 write_file/edit 行为与 ζ1 前逐字节
  // 一致）。worktree 子集（childToolsFor）不挂：子 sidechain 是独立链，v1
  // 诚实边界（同树 task 子代理与父共享本组工具实例——门按工作区事实拦截，
  // 其 read 落共享 readState，经 hasFreshRead 面放行）。
  const pendingWriteGate = opts.contextProbe !== undefined
    ? createPendingWriteGate(
        () => opts.contextProbe?.(),
        (absPath) => readState.get(absPath) !== undefined,
      )
    : undefined;
  // workspace-ux B2: the LIVE agent root. The builtin file tools' options
  // objects carry workspaceRoot as a GETTER over this box (never spread — a
  // spread would evaluate it once — and the core factories resolve it per
  // EXECUTION), so the boundary moves with an agentRootSwitch without
  // rebuilding the tool array. Session-anchored seams below (spill, cron
  // store, the task tool's sidechains, todo's plan.md, the diagnostics layer)
  // keep the boot root.
  const agentRootBox = opts.agentRootBox ?? { current: opts.workspaceRoot };
  // 2026-12-28 上下文收集弧 5：M24 declaration — the main tool array gains
  // list_dir (readOnlyTools order [glob, grep, list_dir] → main tool order
  // read_file, glob, grep, list_dir, write_file, …) and grep switches to the
  // production rg backend (preferRipgrep: true; tool definition bytes are
  // unchanged) = ONE cross-version cold turn (cold turn expected); frozen
  // within a session (the array is built once at session start).
  // 2026-12-31 读文件 token 效率弧 C2：grep 接入会话 spillDir（结果内容变化，不动 tool 定义字节）。
  // 2026-12-31 读文件 token 效率弧 M4：outline 入 readOnlyTools 尾（list_dir 之后；主工具序 read_file, glob, grep, list_dir, outline, write_file, …）= ONE cross-version cold turn (cold turn expected)；会话内冻结。
  const readOnlyTools = [
    createGlobTool({ get workspaceRoot() { return agentRootBox.current; } }),
    createGrepTool({ get workspaceRoot() { return agentRootBox.current; }, preferRipgrep: true, ...(opts.spillDir !== undefined ? { spillDir: opts.spillDir } : {}) }),
    createListDirTool({ get workspaceRoot() { return agentRootBox.current; } }),
    createOutlineTool({ get workspaceRoot() { return agentRootBox.current; } }),
  ];
  const readFile = createReadFileTool({
    get workspaceRoot() { return agentRootBox.current; },
    ...(opts.contextProbe && !isFeatureAblated("elision") ? { contextProbe: opts.contextProbe } : {}),
    readState,
  });
  // todo_write (M23): the long-task board — context write + .wudao/plan.md copy.
  // Placed with the coding tools so `coder` subagents get it too; it never
  // reaches a child set for read-only roles. The plan.md copy stays anchored
  // to the BOOT root (.wudao is session runtime data, not a workspace file).
  const codingTools = [
    readFile,
    ...readOnlyTools,
    createWriteFileTool({
      get workspaceRoot() { return agentRootBox.current; },
      readState,
      ...(opts.history ? { history: opts.history } : {}),
      ...(opts.turnDiff ? { turnDiff: opts.turnDiff } : {}),
      ...(opts.writeVerify ? { writeVerify: opts.writeVerify } : {}),
      ...(diagnostics ? { diagnostics } : {}),
      ...(pendingWriteGate ? { pendingWrites: pendingWriteGate } : {}),
    }),
    createEditTool({
      get workspaceRoot() { return agentRootBox.current; },
      readState,
      ...(opts.history ? { history: opts.history } : {}),
      ...(opts.turnDiff ? { turnDiff: opts.turnDiff } : {}),
      ...(opts.writeVerify ? { writeVerify: opts.writeVerify } : {}),
      ...(diagnostics ? { diagnostics } : {}),
      ...(pendingWriteGate ? { pendingWrites: pendingWriteGate } : {}),
    }),
    createShellTool({
      get workspaceRoot() { return agentRootBox.current; },
      ...(opts.spillDir ? { spillDir: opts.spillDir } : {}),
      ...(opts.longOutput ? { longOutput: opts.longOutput } : {}),
      ...(opts.sandbox ? { sandbox: opts.sandbox } : {}),
      ...(opts.loginShellEnv !== undefined ? { loginShellEnv: opts.loginShellEnv } : {}),
      ...(opts.sessionSecrets !== undefined ? { sessionSecrets: opts.sessionSecrets } : {}),
      ...(opts.logSlimming !== undefined ? { logSlimming: opts.logSlimming } : {}),
    }),
    createTodoTool({ workspaceRoot: opts.workspaceRoot }),
    // 123-3 — critic 终态评审：todo 板 done 项的独立复核（side-call）。
    // contextProbe 是既有的 messages 只读缝；无该缝（evals/嵌入方）不挂。
    // 挂载条件=defer 关（defer 开时它是顶层零配置面不该藏——load_tools
    // 的预算目录已保它的存在性）；晚绑读 state（板/任务话/工作证据）。
    ...(process.env.WUDAO_DEFER_RUN === "1" || opts.contextProbe === undefined ? [] : [createCriticReviewTool({
      model: opts.model,
      getBoard: () => {
        const msgs = (opts.contextProbe as () => readonly AgentMessage[])();
        for (let i = msgs.length - 1; i >= 0; i -= 1) {
          const m = msgs[i];
          if (m === undefined || m.role !== "tool") continue;
          if (!String(m.content).startsWith("[todo board")) continue;
          const text = String(m.content);
          const doneItems = text.split("\n").filter((l) => l.startsWith("☑ ")).map((l) => l.slice(2));
          const incompleteItems = text.split("\n").filter((l) => l.startsWith("◐ ") || l.startsWith("☐ ")).map((l) => l.slice(2));
          if (doneItems.length === 0) return undefined; // 无完成项=无可评审
          return { doneItems, incompleteItems, boardText: text };
        }
        return undefined;
      },
      getTaskStatement: () => {
        for (const m of (opts.contextProbe as () => readonly AgentMessage[])()) {
          if (m.role === "user" && !String(m.content).startsWith("[")) return String(m.content).slice(0, 500);
        }
        return undefined;
      },
      getRecentWork: () => (opts.contextProbe as () => readonly AgentMessage[])().slice(-16),
    })]),
    // 夜移 026 (Strands sleep): bounded temporal wait for the coder roles —
    // letting a background build make progress without a shell permission
    // round. Fixed tail position in the group (prefix stability); worktree
    // children get it too (a child waiting on its own build is the same
    // use case).
    createSleepTool(),
    // 夜移 027 (Strands notebook): compaction-safe scratchpad — working
    // notes that survive context compaction on disk, outside the user's
    // tree. Boot-root anchored like todo's plan.md (.wudao is session
    // runtime data); children get it too (their own drafts, their own
    // .wudao under the worktree root).
    createNotebookTool({ workspaceRoot: opts.workspaceRoot }),
    // ω99-57: the global child→parent mail tool (fixed tail position in the
    // group — prefix stability). ONE copy for the parent's array and every
    // child pool; the sender is runtime-derived (the ambient mail scope
    // runSubagent enters), so the top-level face is the same tool refusing
    // with a typed error — no child-specific prompt section anywhere.
    createParentMessageTool(),
  ];
  // M49 §1: memory surface — write + search at top level; the pool below
  // (what the task tool's children draw from by name) carries BOTH so a role
  // listing memory_search finds it, but the default child set (and every
  // worktree child below) is search-only.
  // M-Memory 弧第二半：memory_search 两系统同名——同传两缝是装配错误
  // （模型会看到两个同名工具），构建期 fail-closed 拒绝。
  if (opts.memory !== undefined && opts.longtermMemory !== undefined) {
    throw new Error("buildToolSet: memory (M49) 与 longtermMemory (M-Memory) 互斥——memory_search 同名，只能装配其一");
  }
  const memoryTools = opts.memory
    ? [createMemoryWriteTool(opts.memory.store), createMemorySearchTool(opts.memory.store)]
    : [];
  // M-Memory 弧第二半：长期记忆三件套（顶层全量；池里同载——task tool 的
  // 子集按名抽取时找得到）。挂载位=M49 槽位之后（append-only 尾纪律）。
  // 记忆两库收敛：workspaceRoot 透传给块档门（memory_save 拦截台账的锚）。
  const longtermMemoryTools = opts.longtermMemory !== undefined
    ? createLongtermMemoryTools({ store: opts.longtermMemory.store, workspaceRoot: opts.workspaceRoot })
    : [];
  const toolPool = [...codingTools, ...memoryTools, ...longtermMemoryTools];
  // M50 §1: run_script (PTC) — the model batches its tool calls as one JS
  // program over a file-RPC channel in a sandboxed child; ONLY the program's
  // stdout enters context. Every inner call() re-enters the SAME gate the
  // loop uses (`opts.canUseTool`, sidecar layer included — contextProbe
  // precedent), per call. Top level ONLY (children never see it, v1) and
  // never the workflow task tool's allowTools surface by default; recursion
  // (run_script inside a script) is refused inside the tool itself.
  const runScriptTool = createRunScriptTool({
    tools: toolPool,
    gate: opts.canUseTool,
    // workspace-ux B2: the child follows the LIVE agent root (spawn-time read).
    get cwd() { return agentRootBox.current; },
  });
  // 114 取证弧（forensics §3/§6-5）— python_kernel：持久 Python kernel，
  // 会话内跨调用的计算状态车道（挂载位=run_script 邻近缝：紧随其后，
  // append-only——新槽位=跨版本一次性冷点，M24 声明见 python-kernel.ts 头）。
  // 与 run_script 同界的 v1 边界：TOP-LEVEL ONLY——不进 run_script 的内层
  // call() 池（kernel 是纯计算车道不调工具）、不进子 agent 集（childToolsFor
  // 不含它）、不 defer。cwd 沿 live root（kernel spawn 时读；驻留期间 root
  // 切换不改已活 kernel 的 cwd，reset 后跟新根）。idle 回收窗可由前端经
  // opts.pythonKernel 注入（settings pythonKernel.idleTimeoutMs）；缺省
  // 15min。工具带 stop() 面——driver dispose 遍历 tools 收编（kernel 随
  // driver dispose 死）。
  const pythonKernelTool = createPythonKernelTool({
    get cwd() { return agentRootBox.current; },
    ...(opts.pythonKernel?.idleTimeoutMs !== undefined ? { idleTimeoutMs: opts.pythonKernel.idleTimeoutMs } : {}),
  });
  // M30: the registry is shared between the task tool and the agent_* tools —
  // one per tool set unless the frontend hands one in (TUI counts, lifecycle).
  const registry = opts.agents?.registry
    ?? createSessionRegistry({ ...(opts.agents?.maxConcurrent !== undefined ? { maxConcurrent: opts.agents.maxConcurrent } : {}) });
  // ω99-60: the global parent→child steer tool, BOUND to this session's
  // registry — the same instance the task tool spawns through, so a steer
  // addresses exactly this session's bg-N children. Fixed tail position in
  // the session pool (prefix stable; run_script's inner set stays without
  // it — steering is orchestration-adjacent, like task/agent_*). A
  // construction without a registry (core's bare factory) is the typed
  // no-edge refusal, never a silent no-op.
  const sessionPool = [...toolPool, createMessageChildTool(registry)];
  // M30 §D: worktree children get the SAME builtin set re-rooted at their
  // worktree. No contextProbe (the child reads a different tree than the
  // parent's context elides against); sandbox policy rides along. M49 §1:
  // worktree children keep the read-only memory search only.
  const childToolsFor = (root: string): readonly Tool[] => [
    createReadFileTool({ workspaceRoot: root }),
    createGlobTool({ workspaceRoot: root }),
    createGrepTool({ workspaceRoot: root, preferRipgrep: true, ...(opts.spillDir !== undefined ? { spillDir: opts.spillDir } : {}) }),
    createListDirTool({ workspaceRoot: root }),
    createOutlineTool({ workspaceRoot: root }),
    createWriteFileTool({ workspaceRoot: root, ...(opts.writeVerify ? { writeVerify: opts.writeVerify } : {}), ...(diagnostics ? { diagnostics } : {}) }),
    createEditTool({ workspaceRoot: root, ...(opts.writeVerify ? { writeVerify: opts.writeVerify } : {}), ...(diagnostics ? { diagnostics } : {}) }),
    createShellTool({ workspaceRoot: root, ...(opts.sandbox ? { sandbox: opts.sandbox } : {}), ...(opts.loginShellEnv !== undefined ? { loginShellEnv: opts.loginShellEnv } : {}), ...(opts.sessionSecrets !== undefined ? { sessionSecrets: opts.sessionSecrets } : {}) }),
    createTodoTool({ workspaceRoot: root }),
    createSleepTool(),
    createNotebookTool({ workspaceRoot: root }),
    // ω99-57: worktree children keep the mail tool (context-free — same
    // serialized definition as the pool copy; fixed tail position).
    createParentMessageTool(),
    // ω99-60: worktree children keep the steer tool too (bound to the same
    // session registry; fixed tail position — grandchild symmetry).
    createMessageChildTool(registry),
    ...(opts.memory ? [createMemorySearchTool(opts.memory.store)] : []),
    // M-Memory 弧第二半：worktree children 带只读 memory_search（新库——
    // 与 M49 子集同界：子 agent 永不写长期记忆）。
    ...(opts.longtermMemory ? [createLongtermMemorySearchTool(opts.longtermMemory.store)] : []),
  ];
  const contextProbe = opts.contextProbe;
  // The orchestration task tool (M30): roster roles, background spawn, child
  // sessions, reportSchema, reasoning receipt. Children NEVER see the
  // orchestration tools (ORCHESTRATION_TOOL_NAMES filter inside).
  const taskTool = createAgentsTaskTool({
    model: opts.model,
    allTools: sessionPool,
    registry,
    workspaceRoot: opts.workspaceRoot,
    runId: opts.agents?.runId ?? "session",
    loopOptions: {
      compaction: { contextWindowTokens: opts.contextWindowTokens },
      // ω99-79: the children's identified deltas ride the parent's
      // loopOptions into core ω99-76's forwarding (the callId arrives
      // namespaced `sub:<childIdentity>:<rawId>`, toolName stays the child's
      // real tool); the box's sink is DRIVER-armed per run — absent box or
      // unarmed sink (idle, or a driver-less frontend) is a safe no-op.
      ...(opts.subagentUpdateBox !== undefined
        ? { onToolUpdate: (delta: IdentifiedOutputDelta) => { opts.subagentUpdateBox!.sink?.(delta); } }
        : {}),
    },
    canUseTool: opts.canUseTool,
    onSubagentEvent: opts.onSubagentEvent,
    // ω99-8: the cost-attribution observer rides the same options thread.
    ...(opts.onSubagentUsage !== undefined ? { onSubagentUsage: opts.onSubagentUsage } : {}),
    ...(opts.getForkContext ? { getForkContext: opts.getForkContext } : {}),
    // Pilot nudge probe: the same live message view read_file elides against.
    ...(contextProbe ? { pilotProbe: () => firstHandWorkProbe(contextProbe) } : {}),
    ...(opts.agents?.resolveModel ? { resolveModel: opts.agents.resolveModel } : {}),
    ...(opts.agents?.defaultEffort !== undefined ? { defaultEffort: opts.agents.defaultEffort } : {}),
    // ω99-86: the live-effort box's getter face — read LATE (at spawn), so
    // the driver's per-run arming governs and an absent box keeps the task
    // tool's spawns byte-identical.
    ...(opts.effortLiveBox !== undefined
      ? { effortLive: () => opts.effortLiveBox!.get?.() }
      : {}),
    // M31 §1: a sandboxed session exempts scoped roles' shell; overlap
    // warnings reach the human through the notice channel.
    ...(opts.sandbox ? { sandboxedRunCommand: true } : {}),
    ...(opts.agents?.onNotice ? { onNotice: opts.agents.onNotice } : {}),
    // M63-B: the SubagentStart/Stop faces ride the task tool.
    ...(opts.agents?.hooks ? { hooks: opts.agents.hooks } : {}),
    // M63-C R1: the fire-runtime view for the subagent position.
    ...(opts.agents?.hookRuntime ? { hookRuntime: opts.agents.hookRuntime } : {}),
    // M64-C §C: named subagents become teammates.
    ...(opts.agents?.teams ? { teams: opts.agents.teams } : {}),
    // ω99-57: the child-mail lane (absent → children draw no mail tool).
    ...(opts.childMail ? { childMail: opts.childMail } : {}),
    // stop-tree: 前台派生登记口原样透传（缺省 → 任务工具零登记）。
    ...(opts.stopTree ? { stopTree: opts.stopTree } : {}),
    // 2026-12-27 subagent-view: 子代理运行表登记盒原样透传（缺省 → 零登记）。
    ...(opts.subagentTrack ? { subagentTrack: opts.subagentTrack } : {}),
    // M40 §2: plugin agents join the roster between builtins and workspace.
    ...(opts.agents?.pluginAgents ? { pluginAgents: opts.agents.pluginAgents } : {}),
    childToolsFor,
  });
  // M62 §6: the defer candidates are computed BEFORE baseTools — the auto
  // threshold estimates THEIR schema bytes over this very array.
  const deferCandidates: readonly Tool[] = [taskTool, ...createRegistryTools(registry)];
  // ω99-236: the doc trio's twelve faces, built ONCE from the roster in
  // canonical mount order (make×3 head, then read/append/replace ×9 — see
  // doc-suite.ts). Spread in TWO segments around the computer octet's
  // historical slot below: the default-state bytes are byte-identical to the
  // pre-roster per-face mounts (顺序逐字不变——宪法切片与邻接钉的命).
  const docSuiteTools = createDocSuiteTools(opts.workspaceRoot);
  const baseTools = [
    ...sessionPool,
    runScriptTool,
    // 114: the persistent python kernel — run_script's neighboring slot
    // (append-only; the schema joining the tools list is a declared one-time
    // cross-version cold turn, never mid-session).
    pythonKernelTool,
    // M59 §3: the web surface. web_fetch is ZERO-CONFIG ALWAYS registered
    // (defaults inside core; opts.web?.fetch only tunes maxChars/ports);
    // web_search exists ONLY when a provider is configured. TOP-LEVEL ONLY
    // (v1 boundary): like ask_user/ctx_inspect, the open-world tools stay
    // parent-facing — subagent role pools and worktree children do not draw
    // them, so a child cannot silently gain network egress.
    createWebFetchTool({
      ...(opts.spillDir !== undefined ? { spillDir: opts.spillDir } : {}),
      ...(opts.web?.fetch !== undefined
        ? {
          ...(opts.web.fetch.maxChars !== undefined ? { maxChars: opts.web.fetch.maxChars } : {}),
          ...(opts.web.fetch.allowedPorts !== undefined ? { allowedPorts: opts.web.fetch.allowedPorts } : {}),
        }
        : {}),
    }),
    ...(opts.web?.search !== undefined
      ? [createWebSearchTool(opts.web.search)]
      : []),
    // ω99-112: the browser sextet — top-level only, ONE fixed position after
    // the web face and before the scheduler trio (prefix stability). The
    // runtime owns the whole lifecycle (launch-once, idle reaping, honest
    // kernel errors); click/type-submit carry their ask posture in the
    // permission layer's DEFAULT_ASK_TOOLS, not in the tools.
    // ω99-138: with vision materials the screenshot sink rides along — PNG
    // bytes land in the workspace AttachmentStore (.wudao/attachments) as a
    // durable ImageBlock (the SAME channel the --image flag uses); the
    // closure re-checks the main model's image modality AT EVERY CALL so a
    // text-only main model degrades browser_see to its text table instead of
    // poisoning every later request with a typed image refusal.
    ...(opts.browser !== undefined
      ? browserPort().browserToolsFor(
          opts.browser,
          opts.browserVision === undefined
            ? undefined
            : async (png) => {
                const vision = opts.browserVision!;
                if (!vision.modelAcceptsImages()) return undefined; // the modality pre-check declines
                const [ref] = await vision.store.saveImages([{ data: Buffer.from(png).toString("base64"), mediaType: "image/png" }]);
                if (ref === undefined) throw new Error("the attachment store returned no ref for the screenshot");
                return { kind: "image" as const, ref };
              },
        )
      : []),
    // M61 §1: the scheduler trio — top-level only, fixed position (prefix
    // stability), built fail-closed over the session's live task table.
    ...(opts.cron !== undefined
      ? createCronTools({
          workspaceRoot: opts.workspaceRoot,
          sessionId: opts.cron.sessionId ?? "session",
          table: opts.cron.table,
          ...(opts.cron.env !== undefined ? { env: opts.cron.env } : {}),
        })
      : []),
    // ω99-118: the page-watch trio — top-level only, fixed position right
    // after the scheduler trio (prefix stability). DUAL gate: the live cron
    // runtime (createTask — the watch shell only consumes, never re-stamps)
    // AND the browser face (a watch that can never look is fail-closed OUT,
    // not registered — same posture as cron's absent seam).
    ...(opts.cron?.runtime !== undefined && opts.browser !== undefined
      ? createWatchTools({ runtime: opts.cron.runtime })
      : []),
    // ω-4a: the monitor trio — top-level only, fixed position beside the
    // scheduler trio (prefix stability), fail-closed over the session's live
    // registry. The tail confinement delegate is core's resolver; kind=command
    // refuses under this set's own sandbox posture.
    ...(opts.monitor !== undefined
      ? createMonitorTools({
          registry: opts.monitor.registry,
          confinePath: (p) => resolveWorkspacePath(opts.workspaceRoot, p),
          ...(opts.monitor.refusal !== undefined ? { refusal: opts.monitor.refusal } : {}),
          ...(opts.sandbox !== undefined ? { sandbox: true } : {}),
        })
      : []),
    ...(opts.loop !== undefined ? [createScheduleWakeupTool(opts.loop.getController)] : []),
    // ω99-15: the mission quartet — top-level only, fixed position after the
    // loop tool (prefix stability), late-bound over the controller box.
    ...(opts.mission !== undefined ? createMissionTools(opts.mission.getController) : []),
    // ω99-249: the goal query tool — top-level only, tail append after the
    // mission quartet (prefix stability), late-bound over the runtime box.
    ...(opts.goalFace !== undefined ? createGoalTools(opts.goalFace.getRuntime) : []),
    // 132-P1-2 — context_doctor（只读账单；defer 闲时轮白名单——同 schedule_list 律）。
    ...(opts.contextDoctor !== undefined ? [createContextDoctorTool(opts.contextDoctor)] : []),
    // 123-2 — read_session（整会话预算读取；只读白名单同律）。
    ...(opts.sessionRead !== undefined ? [createReadSessionTool(opts.sessionRead)] : []),
    // M64-A §A: the peer-messaging pair — top-level only, fixed position
    // (prefix stability), fail-closed over the session runtime.
    ...(opts.peer !== undefined ? createPeerTools(opts.peer) : []),
    // 夜移 029: the skill-search tool — top-level only, fixed position
    // (prefix stability), threshold-gated over the session-static skill list
    // (boot-time decision; below the threshold zero surface). Pure in-memory
    // read; auto-allowed through the isReadOnly tool check + READ_TOOLS.
    ...(opts.skills !== undefined && skillSearchEligible(opts.skills)
      ? [createDiscoverSkillsTool(opts.skills)]
      : []),
    // P2-13 (96 队列 #13): constitution_suggest — top-level only, fixed
    // position (append-only tail, prefix stability), ZERO-CONFIG always
    // registered: the model can ALWAYS suggest a clause into the pending
    // inbox (~/.wudao/constitution-pending/). The destination is hardcoded
    // in the store (no path parameter exists) — the active constitution is
    // unreachable by construction; only /constitution approve writes it.
    createConstitutionSuggestTool(),
    // ω99-236: the doc trio's make faces (roster head — createDocSuiteTools'
    // first DOC_SUITE_MAKE_COUNT entries; the per-face posture comments live
    // in doc-suite.ts beside each constructor now). Same position as the
    // pre-roster mounts: right after constitution_suggest, before the
    // computer octet — 顺序逐字不变.
    ...docSuiteTools.slice(0, DOC_SUITE_MAKE_COUNT),
    // ω99-212: #3 — the computer octet, top-level only, append-only tail
    // right after make_docx (prefix stability), ZERO-CONFIG always-on (the
    // seven system faces need no seam; screen_capture degrades honestly to a
    // typed refusal without computerVision — no capture, no poisoned request).
    // Subagents never see them (physical-input tools are parent-facing, the
    // same posture as the browser sextet). The six action faces' ask posture
    // lives in the CLI permission layer (DEFAULT_ASK_TOOLS), never here.
    // ω99-220: #7 — scroll/drag join the array TAIL (after app_list): the
    // six earlier faces keep their exact bytes and indices (append-only,
    // M24); the deferred tail (task …) shifts two slots — re-pinned in
    // constitution.test.ts on the ω99-123/124/126/212 precedent. One
    // cross-version cold turn for sessions spanning the upgrade, never
    // inside a session.
    ...createComputerTools(
      opts.computerVision === undefined
        ? {}
        : { vision: { store: opts.computerVision.store, modelAcceptsImages: opts.computerVision.modelAcceptsImages } },
    ),
    // ω99-236: the doc trio's read/append/replace faces (roster tail —
    // createDocSuiteTools from DOC_SUITE_MAKE_COUNT on; per-face posture
    // comments live in doc-suite.ts). Same position as the pre-roster mounts:
    // right after the computer octet, before the defer tail — 顺序逐字不变.
    ...docSuiteTools.slice(DOC_SUITE_MAKE_COUNT),
    // M62 §6: the session-resolved defer decision (auto threshold / on /
    // off / env ablation) replaces the always-on default.
    ...markDeferCandidates(deferCandidates, sessionDeferEnabled(deferCandidates, opts.contextWindowTokens)),
    // 持久 bash（prime-agent #3640 引进弧）— the persistent-shell trio
    // (shell_start / shell_read / shell_stop): 长构建/watch 进程的跨任务基建
    // （记录/封顶窗口/进程注册表在 core/persistent-shell.ts；工具包装在
    // cli/persistent-shell-tools.ts）。零配置常开（constitution_suggest 家
    // 族），但排在 MCP 段之前——builtin 段内 append-only（M24：新槽位=声明
    // 过的跨版本一次性冷点，MCP 尾部位置不动）；top-level only（子代理/
    // 工作区子集不带——进程生命周期归父会话）；沙箱会话零注册（host 直起
    // 的持久进程是 docker 沙箱的逃逸面——browser 家族的 fail-closed 缺席
    // 姿态）。driver 的 outstandingWork getter 消费 outstanding()（存活
    // shell 进压缩摘要的 Outstanding Work——跨任务恢复指针）。
    ...(opts.sandbox === undefined
      ? [
        ...createPersistentShellTools({ workspaceRoot: opts.workspaceRoot }),
        // 139 E17（opencode wait 同形）：wait 工具——单次工具调用内泊等
        // 后台作业（持久 shell + monitor watch），终态内联返回、帽 270s
        // 锚 prompt-cache TTL、仅 steer/stop 唤醒（execute 的 signal 面）、
        // 内联后取消 monitor 排队副本。紧跟持久 shell 三件之后的
        // append-only 尾位（M24：新槽位=声明过的跨版本一次性冷点，MCP
        // 尾部位置不动）；top-level only（子代理不带——泊等的作业归父
        // 会话）；沙箱会话零注册（持久 shell 族缺席——无作业可等，
        // browser 家族的 fail-closed 缺席姿态）。
        createWaitTool({
          jobs: createWaitJobs({
            workspaceRoot: opts.workspaceRoot,
            ...(opts.monitor?.waitFace !== undefined ? { monitor: opts.monitor.waitFace } : {}),
          }),
        }),
      ]
      : []),
    // MCP tools stay eager (see DEFER_CANDIDATE_TOOL_NAMES). M62 §6: a
    // server marked alwaysLoad:true is guaranteed-eager by construction —
    // but note the cache law: the tool-set prefix is frozen per session, so
    // an MCP server appearing/disappearing between sessions invalidates the
    // prefix once (documented in the README MCP section).
    ...(opts.extraTools ?? []),
  ];
  // M52 §3: ctx_inspect rides the TOP-LEVEL set when the frontend wired the
  // live seams (contextProbe + systemPrompt getter) — the model's view of its
  // own budget, measured over the very array it joins (late-bound closure).
  // Read-only, never deferred, never a child tool.
  if (opts.contextProbe !== undefined && opts.getSystemPrompt !== undefined) {
    const probe = opts.contextProbe;
    const sys = opts.getSystemPrompt;
    baseTools.push(
      createCtxInspectTool(() => ({
        systemPrompt: sys(),
        tools: baseTools.map(toModelToolDefinition),
        messages: probe(),
        contextWindowTokens: opts.contextWindowTokens,
      })),
    );
    // 125 项 2（codex get_context_remaining 形）：水位线查询面 — ctx_inspect
    // 给占用明细，这里给决策面（剩余/距压缩线），与 loop 的 effectiveThreshold
    // 读同一条线（core 的 resolveCompactionThresholdTokens 单一真值点）。
    // 只读（READ_TOOLS 面），top-level only，紧随 ctx_inspect 的家族定位。
    if (opts.contextRemaining !== undefined) {
      const getThreshold = opts.contextRemaining.getThreshold;
      baseTools.push(
        createContextRemainingTool(() => ({
          systemPrompt: sys(),
          tools: baseTools.map(toModelToolDefinition),
          messages: probe(),
          contextWindowTokens: opts.contextWindowTokens,
          threshold: getThreshold(),
        })),
      );
    }
  }
  // ω-2b (I3): the paged tool-result recovery tool — top-level only, fixed
  // position after ctx_inspect (prefix stability), fail-absent when the
  // frontend wired no loader.
  if (opts.sessionResult !== undefined) {
    baseTools.push(createSessionResultTool(opts.sessionResult.load));
  }
  // 121 挖掘 TOP5 #1: the conversation-history search tool — top-level only,
  // fixed position after session_result (the session-ledger retrieval family's
  // second face: session_result pages tool-output originals back in, this one
  // searches the conversation flow compaction swallowed — user/assistant text
  // + assistant reasoning, scope all/recent over the compact boundary).
  // Read-only bypass read of the JSONL; fail-absent when the frontend wired
  // no loader; subagents never see it (sidechain isolation).
  if (opts.historySearch !== undefined) {
    baseTools.push(createSearchHistoryTool(opts.historySearch.load));
  }
  // 121 §1 续章: the persistent-notes pair — top-level only, fixed position
  // right after search_history (the retrieval family's sibling lane:
  // search_history recovers what compaction swallowed from the RAW ledger,
  // note_write/note_read are the model's PROACTIVE save/read over the same
  // long-task knowledge — plain markdown files under .wudao/notes/, one per
  // note, append-only, never entering model context by themselves). The
  // boot workspace root is the anchor (session-anchored seam — agent-root
  // switches do not move it); fail-absent when the frontend wired no
  // session id. Subagents never see them.
  if (opts.notes !== undefined) {
    baseTools.push(...createNotesTools({ workspaceRoot: opts.workspaceRoot, sessionId: opts.notes.sessionId }));
  }
  // 125 项 1: the model-side rotation tool — top-level only, fixed position
  // right after the notes pair (the retrieval family's orchestration sibling:
  // note_write/search_history KEEP knowledge across boundaries, new_context
  // OPENS one deliberately). Fail-absent when the frontend wired no port box.
  if (opts.newContext !== undefined) {
    const box = opts.newContext.portBox;
    baseTools.push(createNewContextTool(() => box.current));
  }
  // ω99-313: the durable schedule trio — top-level only, APPEND-ONLY TAIL
  // (M24: 缺省关 — absent seam keeps every tool byte identical; the daemon
  // is hosted by `wudao ui` alone, so REPL/one-shot/pet sessions and every
  // existing fixture see zero new surface). Session-start registration, so
  // the tool-list prefix stays byte-stable all session.
  if (opts.schedules !== undefined) {
    // 131 弧（zcode off-peak 引进）— defer（闲时）轮的排程不可见律：闲时
    // 火的 spawn 子进程带 WUDAO_DEFER_RUN=1，本轮工具集不挂排程/交棒类
    // （schedule_add/remove/continue_task/defer_task）——防递归在 provider
    // 可见性层解决（zcode 双层 denylist 的第一层）；schedule_list 只读保留
    // （闲时轮里查任务表无害且有用）。
    const deferTurn = process.env.WUDAO_DEFER_RUN === "1";
    if (!deferTurn) baseTools.push(...createScheduleTools(opts.schedules));
    else baseTools.push(...createScheduleTools(opts.schedules).filter((t) => t.name === "schedule_list"));
    // 127 项 1: continue_task — 跨会话交棒面，紧跟 schedules 三件套（同一
    // append-only 尾，M24 会话启动注册）。挂载门 = 守护面带结构化 list（只有
    // daemon 宿主会话接线 schedules；one-shot/REPL/pet/子代理不挂——
    // fail-closed 家族：headless 腿无排程权是 v1 的 D 缺口边界）。live 会话
    // 缝是 EXECUTE-TIME 读（宿主在 createDriverSession 返回后才晚绑
    // liveSessionId——121 项 2 的同款纪律；绑好前调用 = 工具拒答，不静默）。
    // 工具面读 daemon 的 add/list（单宿主法则——绝不直写 schedules.json）；
    // baton 落 .wudao/task-chain/<task_id>.md（纯 markdown，无新 JSON 格式）。
    const scheduleFace = opts.schedules;
    const scheduleList = scheduleFace.list;
    if (scheduleList !== undefined && !deferTurn) { // 131：闲时轮不挂交棒面（防递归同律）
      baseTools.push(
        createContinueTaskTool({
          workspaceRoot: opts.workspaceRoot,
          face: {
            add: (input) => scheduleFace.add(input),
            list: () => scheduleList(),
          },
          sessionId: () => scheduleFace.liveSessionId?.(),
        }),
      );
    }
  }
  // 2026-11-06 Terminal-Bench 取证（承接 DEFER_CANDIDATE_TOOL_NAMES 的大注释）：
  // defer 标记此前只在「会话池」那一段内部生效（taskTool + registry），而
  // computer 八件套、doc 十七件套、持久 shell 三件套、browser 族等全部挂载在
  // 那段之外——候选集合写多大都是空转。实测：容器任务只需要 1 个工具，请求
  // 里躺着 85 个定义 / 114KB schema。
  //
  // 这里在**全部挂载完成之后**统一打标：按名字挑，与挂载位置彻底解耦。这样
  // 候选集就是一张纯策略表，新增一个工具族只需在表里加名字，不必再关心它
  // 被 spread 在哪一段（那正是此前失效的原因）。
  //
  // 幂等：已经打过标的（上一段已处理过的 taskTool/registry）保持原样，
  // shouldDefer 恒为 () => true，重复套不改变语义。
  // ablation 必须穿透这一层：WUDAO_DEFER_TOOLS=off（或 sessionDeferEnabled
  // 的 auto 判定为「装得下」）时，一个都不许标——否则这条开关就只是摆设，
  // 而它正是 evals 用来隔离「defer 到底有没有用」的那一格。
  if (!sessionDeferEnabled(baseTools, opts.contextWindowTokens)) return baseTools;
  return baseTools.map((t) =>
    DEFER_CANDIDATE_TOOL_NAMES.has(t.name) && t.shouldDefer?.() !== true
      ? { ...t, shouldDefer: () => true }
      : t,
  );
}
