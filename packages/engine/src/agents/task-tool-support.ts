// ω99 拆分运动 弧 B：task-tool 的 spawn 支撑族外提（角色名册/子轮默认值/工具
// 组装/参数解析/选项类型/领航 nudge/用量观察包装/状态词映射/前台 child 运行
// 器——原 task-tool.ts 模块级段逐字保留；task-tool.ts re-export 门面保公共面。
// executeTask 走 type-only 互引（Parameters<typeof executeTask> 的 ctx 契约
// 单源）——类型级循环安全。
import {
  runSubagent,
  toSubagentType,
  createReadFileTool,
  createGlobTool,
  createGrepTool,
  createListDirTool,
  createWriteFileTool,
  createEditTool,
  createShellTool,
  createTodoTool,
  createParentMessageTool,
  createSteerMailbox,
  formatSteerText,
  DEFAULT_MAX_IMAGES,
} from "@wudao-org/core";
import type { AgentMessage, LoopEvent, LoopOptions, ModelClient, ModelUsage, Tool, ForkContext, ChildSessionOptions, ImageBlock } from "@wudao-org/core";
import { createOutlineTool } from "../outline/tool.js";
import type { AgentRoleProfile } from "./core-bind.js";
import { BUILTIN_ROLES } from "./core-bind.js";
import type { ModelOverrides } from "./contract.js";
import { KERNEL_POLICY } from "../services/kernel-policy.js";
import { decorateChildGate } from "../services/ask-evidence.js";
import { laneAsParentMail } from "./child-mail.js";
// 125 项 3：usage 行的 per-child 身份（goal 上卷的去重键）。
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { ChildMailLane } from "./child-mail.js";
import type { ChildApprovalFace } from "./child-approvals.js";
import type { executeTask } from "./task-tool.js";
// 2026-12-27 subagent-view 拆分：记忆注入块与图片交接块自 task-tool.ts 外提
//（把压力推向拆分——task-tool.ts 处 1000 行硬帽边界）。
import {
  agentMemoryPaths,
  buildMemoryInjection,
  effectiveMemoryTier,
  memoryPromptSection,
  readAgentMemory,
} from "./agent-memory.js";
import { resolveGlobalHome } from "../services/settings-layer.js";

export const BUILTIN_ROLE_NAMES: readonly string[] = [...BUILTIN_ROLES.keys()];

/** M41: the child-turn default is kernel policy (single source) — the
 *  <3-samples budget fallback and the budgets-off fuse both resolve here. */
export const DEFAULT_CHILD_TURNS = KERNEL_POLICY.registry.childTurns;

/** Default worktree-child tool set: the builtin coding tools re-rooted at the
 *  child's worktree. Frontends with session-level policy (sandbox, spill
 *  dirs) pass their own factory through AgentsTooling. ω99-57: the global
 *  mail tool joins (context-free — the sender is derived at run time).
 *  2026-12-28 上下文收集弧 5：M24 declaration — the child tool set gains
 *  list_dir and grep switches to the production rg backend (definition bytes
 *  unchanged) = ALSO ONE cross-version cold turn (cold turn expected);
 *  frozen within a session.
 *  2026-12-31 读文件 token 效率弧：child 工具集 +outline = ALSO ONE cross-version cold turn (cold turn expected)。 */
export function defaultChildToolsFor(root: string): readonly Tool[] {
  return [
    createReadFileTool({ workspaceRoot: root }),
    createGlobTool({ workspaceRoot: root }),
    createGrepTool({ workspaceRoot: root, preferRipgrep: true }),
    createListDirTool({ workspaceRoot: root }),
    createOutlineTool({ workspaceRoot: root }),
    createWriteFileTool({ workspaceRoot: root }),
    createEditTool({ workspaceRoot: root }),
    createShellTool({ workspaceRoot: root }),
    createTodoTool({ workspaceRoot: root }),
    createParentMessageTool(),
  ];
}

/** A JSON object accepted as a string (models sometimes stringify nested
 *  params) — undefined when the text is not a JSON object. */
export function parseJsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** M80 (direction b): the explicit image hand-off — attachment ids the
 *  PARENT names for an isolated child. Shape-checked pure and fail-closed
 *  (before any roster/session work burns effort): an array of non-empty
 *  strings, at most DEFAULT_MAX_IMAGES, no duplicates. Id→ref resolution
 *  against the parent conversation runs later, once the role is known. */
export function parseImageIdsArg(v: unknown): { ok: true; ids: readonly string[] } | { ok: false; error: string } {
  if (v === undefined) return { ok: true, ids: [] };
  if (!Array.isArray(v)) return { ok: false, error: "images must be an array of attachment id strings" };
  const ids: string[] = [];
  for (const item of v) {
    if (typeof item !== "string" || item.trim() === "") {
      return { ok: false, error: "images must be an array of attachment id strings" };
    }
    if (ids.includes(item)) return { ok: false, error: `duplicate attachment id "${item}"` };
    ids.push(item);
  }
  if (ids.length > DEFAULT_MAX_IMAGES) {
    return { ok: false, error: `images accepts at most ${DEFAULT_MAX_IMAGES} attachment ids (got ${ids.length})` };
  }
  return { ok: true, ids };
}

export interface AgentsTaskToolOptions {
  readonly model: ModelClient;
  /** Coding tools (orchestration tools MUST NOT be in here — they are
   *  filtered defensively anyway). */
  readonly allTools: readonly Tool[];
  readonly registry: import("./core-bind.js").AgentRegistry;
  readonly workspaceRoot: string;
  /** Session id — namespaces worktree paths and the roster cache buster. */
  readonly runId: string;
  readonly loopOptions?: Omit<LoopOptions, "canUseTool">;
  readonly canUseTool?: LoopOptions["canUseTool"];
  readonly onSubagentEvent?: (event: LoopEvent) => void;
  /** ω99-8: every child model call's usage, for cost attribution. Observational
   *  — recorder failures are isolated and never affect the child's events.
   *  125 项 3: info.childId identifies WHICH child the row came from (stamped
   *  by subagentEventWithUsage's per-child wrapper — the rollup dedupes on it
   *  to count subagents, not calls). Absent only for recorders bypassing the
   *  wrapper; additive, existing consumers ignore it. */
  readonly onSubagentUsage?: (info: { childId?: string; model: string; usage: ModelUsage }) => void;
  readonly getForkContext?: () => ForkContext | undefined;
  /** True when the parent has first-hand tool results visible (pilot nudge). */
  readonly pilotProbe?: () => boolean;
  /** Resolves caller/role model overrides to a child ModelClient. Absent →
   *  caller overrides fail closed; role pins degrade with a note. */
  readonly resolveModel?: (overrides: ModelOverrides) => { ok: true; model: ModelClient; effectiveEffort: string } | { ok: false; error: string };
  /** Session-level reasoning effort — the receipt baseline. */
  readonly defaultEffort?: string;
  /** ω99-86 (53 停泊债清偿): the parent's LIVE effort getter — the box face
   *  the driver arms per run (AgentDriverOptions.effortLiveBox via
   *  buildToolSet, the ω99-79 subagentUpdateBox discipline: read LATE, at
   *  spawn time, so run-scoped arming works). The surviving value rides the
   *  child's loopOptions.effortSent (its assistant trail, ω99-53) — the
   *  parent's live level is the single source of truth, so the child's
   *  trail matches what its requests actually run at. Absent/unarmed ⇒ no
   *  key ⇒ byte-identical spawns (the pre-ω99-86 default). */
  readonly effortLive?: () => string | undefined;
  /** Builds the tool set for a worktree child rooted at its worktree.
   *  Defaults to the builtin coding tools re-rooted at the child's tree. */
  readonly childToolsFor?: (root: string) => readonly Tool[];
  /** M31 §1: the session runs shell sandboxed (--sandbox) — exempts
   *  scoped roles' shell from the write-scope guard. */
  readonly sandboxedRunCommand?: boolean;
  /** M31 §1: dim-notice channel for overlap warnings (TUI seam). */
  readonly onNotice?: (text: string) => void;
  /** M31 §2: the adaptive-budget stats file. Defaults to
   *  `<workspaceRoot>/.wudao/agents-stats.json`. */
  readonly statsPath?: string;
  /** M40 §2: the plugin agent layer — slots into the roster between the
   *  builtins and `.wudao/agents/*.json` (builtin < plugin < workspace).
   *  Built by collectPluginAgents from the loaded plugins. */
  readonly pluginAgents?: readonly import("./core-bind.js").RosterPluginAgent[];
  /** M63-B: the session's hook object — the SubagentStart/Stop faces are
   *  derived from it and threaded to EVERY child (foreground and registry
   *  background spawns alike). */
  readonly hooks?: import("@wudao-org/core").AgentHooks;
  /** M63-C R1: the fire-runtime view — the subagent-position compile gets
   *  the full contract (common fields / `if` / mcp / rewake). */
  readonly hookRuntime?: import("../services/hooks-config.js").NonNeverRuntime;
  /** M64-C §C: the session's team runtime (lazy — frontends hand a factory
   *  so no team machinery exists until the first teammate spawns). The
   *  `teammate: "<name>"` argument routes here: a named subagent IS a
   *  teammate (roster role reuse, mailboxes, plan flow, wake). */
  readonly teams?: { readonly getTeam: () => import("../teams/runtime.js").TeamRuntime };
  /** ω99-57: the parent-side child-mail lane. When set (and the pool carries
   *  the global message_parent tool), every isolated/worktree child of THIS
   *  task tool draws the tool and its send lands on the lane — the parent
   *  reads it at its next model call. Absent → children draw no mail tool
   *  and no guidance line rides their brief (byte-identical to pre-ω99-57). */
  readonly childMail?: import("./child-mail.js").ChildMailLane;
  /** stop-tree（openwork opencode-interruption 移植）: the session's
   *  foreground-dispatch port (the driver's StopCoordinator arm — the same
   *  box buildToolSet receives). FOREGROUND dispatches (fork / isolated /
   *  worktree) register/settle through it so the driver's interrupt can plan
   * the stop tree; background registry spawns do NOT (they return
   *  immediately — their lifecycle belongs to agent_cancel). Absent/unarmed
   *  slots → no bookkeeping, every dispatch byte-identical. */
  readonly stopTree?: import("@wudao-org/core").StopTreeDispatchPort;
  /** 2026-12-27 subagent-view — 子代理运行表登记盒（driver 回填 tracker；
   *  派发时登记、settle 回写、子事件更新——缺席 → 零登记）。 */
  readonly subagentTrack?: { current?: import("../driver/subagent-tracker.js").SubagentTrackPort };
}

export const PILOT_NUDGE =
  "pilot advisory: no first-hand work in this run yet — do one unit yourself before delegating more; this spawn proceeded.";

/** ω99-8: the cost-attribution observer — wraps a child's event stream so
 *  every `usage` event reaches the recorder FIRST (isolated: a recorder
 *  failure never touches the child's events or run), then forwards the
 *  stream VERBATIM to the frontend renderer. The model key is the ANSWERING
 *  model (usage.model, else the fallback chain's name, else the spawn
 *  config's id) so WUDAO_PRICE_<MODEL> keys stay priceable — the M61
 *  evaluator-label lesson, not repeated. Callers with no recorder pass
 *  their onEvent through UNWRAPPED (zero bytes moved on that path).
 *  125 项 3: the wrapper is created ONCE PER CHILD, so it stamps a stable
 *  per-child childId on every row — the goal rollup dedupes on it（「M 个
 *  子代理」是子代理数，不是模型调用行数；foreground runChild 与 background
 *  spawn 两个调用点各建一个包装器，正好一子一代）。 */
export function subagentEventWithUsage(
  onEvent: ((event: LoopEvent) => void) | undefined,
  onUsage: (info: { childId?: string; model: string; usage: ModelUsage }) => void,
  childModel: ModelClient,
): (event: LoopEvent) => void {
  const childId = `sub-${randomUUID()}`;
  return (event: LoopEvent) => {
    if (event.type === "usage") {
      try {
        onUsage({ childId, model: event.usage.model ?? event.usage.fallbackModel ?? childModel.modelId ?? "unknown", usage: event.usage });
      } catch {
        // Observational only — attribution is an account concern, never a run concern.
      }
    }
    onEvent?.(event);
  };
}

/** Registry status (queued|running|done|failed|aborted) → the tool
 *  vocabulary the agent_* tools surface (matches registry-tools.ts). */
export function stateWord(status: string | undefined): string {
  if (status === "done") return "completed";
  if (status === "aborted") return "cancelled";
  return status ?? "unknown";
}

/** Shared foreground runner: delegates to core's runSubagent with the
 *  effective child role and tool set; notes ride as appended meta lines. */
export async function runChild(
  ctx: Parameters<typeof executeTask>[1],
  o: {
    readonly childRole: AgentRoleProfile;
    readonly prompt: string;
    readonly forkFrom?: ForkContext;
    readonly session?: ChildSessionOptions;
    readonly notes: readonly string[];
    readonly model?: ModelClient;
    readonly allTools: readonly Tool[];
    /** M31 §2: the resolved dispatch budget (explicit > adaptive > role). */
    readonly budgetTurns?: number;
    /** ω99-86: the guarded live effort (see the effortToSend block) — rides
     *  the foreground child's loopOptions exactly like the background
     *  spawn's spec. Absent ⇒ no key (byte-identical literal). */
    readonly effortSent?: string;
    /** M80: image refs riding the isolated child's first user message. */
    readonly promptImages?: readonly ImageBlock[];
    /** ω99-43: the durable-approval face for a session'd foreground child
     *  (built at the dispatch site; rides the decorated gate). */
    readonly childApprovals?: ChildApprovalFace;
    /** ω99-5b §B: the finishing tool whose captured tool_use becomes the
     *  canonical-JSON report (schema'd foreground children only). */
    readonly finalTool?: string;
    /** M31 §2: telemetry receipt for budget sampling (sync children). */
    readonly onResult?: (info: { turns: number; budgetLimited: boolean }) => void;
    /** 2026-12-27 subagent-view: per-dispatch observer (SubagentTracker's
     *  onChildEvent) chained AROUND the shared usage/event stream — tracker
     *  runs first, then the existing ctx observer. Absent ⇒ unchanged. */
    readonly onEvent?: (event: LoopEvent) => void;
    /** 2026-12-27 subagent-view: per-dispatch steer queue (foreground mailbox
     *  → the child loop's steering drain). Absent ⇒ no key. */
    readonly steering?: LoopOptions["steering"];
  },
): Promise<string> {
  // M41: the fuse is always stated — budgetTurns > role maxTurns > the
  // parent loop's fuse (if the frontend passed one) > the kernel-policy
  // childTurns (the value the core `?? 20` used to supply; identical
  // semantics, single source).
  const loopOptions = {
    ...ctx.loopOptions,
    maxTurns: o.budgetTurns ?? o.childRole.maxTurns ?? ctx.loopOptions?.maxTurns ?? KERNEL_POLICY.registry.childTurns,
    // ω99-86: the guarded live effort — the foreground twin of the
    // background spawn's conditional spread (absent ⇒ no key).
    ...(o.effortSent !== undefined ? { effortSent: o.effortSent } : {}),
    // 2026-12-27 subagent-view: per-dispatch steer queue (absent ⇒ no key).
    ...(o.steering !== undefined ? { steering: o.steering } : {}),
  };
  // ω99-8: with a recorder wired, the child's stream passes through the cost
  // observer (usage → recorder first, isolated, then forwarded VERBATIM);
  // without one onEvent stays ctx.onSubagentEvent itself (byte-identical to
  // the pre-ω99-8 spread below).
  const baseEvent = ctx.onSubagentUsage !== undefined
    ? subagentEventWithUsage(ctx.onSubagentEvent, ctx.onSubagentUsage, o.model ?? ctx.model)
    : ctx.onSubagentEvent;
  // 2026-12-27 subagent-view: the per-dispatch observer (SubagentTracker)
  // chains AHEAD of the shared stream — tracker first, then base observer.
  const onEvent = o.onEvent !== undefined
    ? (e: LoopEvent) => { o.onEvent!(e); baseEvent?.(e); }
    : baseEvent;
  const answer = await runSubagent({
    model: o.model ?? ctx.model,
    allTools: o.allTools,
    subagentType: toSubagentType(o.childRole),
    prompt: o.prompt,
    // ω99-57: the mail sink (a fork dispatch ignores it by core's ruling).
    ...(ctx.childMail !== undefined ? { parentMail: laneAsParentMail(ctx.childMail) } : {}),
    ...(o.promptImages !== undefined ? { promptImages: o.promptImages } : {}),
    // M63-B: the SubagentStart/Stop faces (foreground children).
    ...(ctx.subagentHooks !== undefined ? { subagentHooks: ctx.subagentHooks } : {}),
    // M63-C §3: the subagent position — the role profile's own hooks, armed
    // for this child's run only.
    ...(ctx.compileRoleHooks !== undefined && o.childRole.hooks !== undefined
      ? { runHooks: ctx.compileRoleHooks(o.childRole) ?? undefined }
      : {}),
    ...(o.forkFrom !== undefined ? { forkFrom: o.forkFrom } : {}),
    loopOptions,
    // ω99-5b §B: the finishing-tool report extraction (isolated children).
    ...(o.finalTool !== undefined ? { finalTool: o.finalTool } : {}),
    // ω-4e: the foreground child's gate carries its asker context (same
    // decoration as the background registry spawn above) — covers isolated,
    // worktree and fork children alike, all of which hand their asks to this
    // one shared gate. ω99-43: session'd children also carry their
    // approval-receipt face (replay + fail-closed commit).
    ...(ctx.canUseTool !== undefined
      ? { canUseTool: decorateChildGate(ctx.canUseTool, { kind: "child", role: o.childRole.id, brief: o.prompt }, () => ctx.getForkContext?.()?.messages, o.childApprovals) }
      : {}),
    ...(onEvent !== undefined ? { onEvent } : {}),
    ...(o.session !== undefined ? { session: o.session } : {}),
    ...(o.onResult !== undefined ? { onResult: o.onResult } : {}),
  });
  return o.notes.length > 0 ? `${answer}\n\n${o.notes.join("\n")}` : answer;
}

// ---------------------------------------------------------------------------
// round5 采纳（hive 凭据预检）——扇出失败放大消除。
//
// hive 在向 N 个子代理扇出之前先做一次凭据检查：凭据坏时得到的是 1 个
// 立即错误，而不是 N 个各自独立失败的孩子。我们的同位缝：executeTask 在
// 并发扇出（registry 已有 ≥2 个在飞孩子）时，先打一发 max_tokens=1 的
// 最小模型请求——auth 类失败（401/403）立即向父层返回错误、不再派生；
// 非 auth 类（网络抖动/超载等瞬时故障）放行（fail-open：孩子自己会暴露
// 真实错误，预检不放大也不掩盖）。预检有界（10s）——挂死的凭据端点不得
// 无限阻塞派生路径。
//
// 成功结果带 TTL 记忆（模块级 memo）：同一波扇出的后续派生不重复打模
// 型；auth 失败不记忆——下一个扇出重试（用户可能刚换了 key）。
// ---------------------------------------------------------------------------

/** 预检请求的 QuerySource 标签（后台源：过载类失败不重试，直接抛）。 */
export const CREDENTIAL_PREFLIGHT_QUERY_SOURCE = "credential-preflight";

/** 成功记忆的 TTL（ms）。 */
export const CREDENTIAL_PREFLIGHT_TTL_MS = 60_000;

/** 预检的有界等待（ms）——挂死的凭据端点不得无限阻塞派生路径。 */
export const CREDENTIAL_PREFLIGHT_DEADLINE_MS = 10_000;

let preflightOkAt = 0;

/** 测试隔离：清掉成功记忆（beforeEach 用）。 */
export function resetCredentialPreflightMemoForTests(): void {
  preflightOkAt = 0;
}

/** auth 类失败的识别：provider 缝的形状优先（ProviderHttpError.status 401/
 * 403——key-pool 同款分类），消息文本兜底（不带 status 的适配器）。locale
 * 无关的只是 status 位；文本位是尽力而为的补充，不作为唯一依据。 */
export function isAuthClassError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { status?: unknown }).status;
  if (typeof status === "number" && (status === 401 || status === 403)) return true;
  return /\b(?:401|403)\b|unauthorized|forbidden|invalid[ _-]api[ _-]?key|authentication/i.test(err.message);
}

/** 阻塞式凭据预检（fail-fast，不是后台健康检查）。返回 undefined = 放行；
 * 返回错误消息 = auth 类失败，调用方应立即失败、不派生孩子。从不抛；
 * 超过 CREDENTIAL_PREFLIGHT_DEADLINE_MS 未答 → 按放行处理（有界）。 */
export async function credentialPreflight(model: ModelClient): Promise<string | undefined> {
  if (Date.now() - preflightOkAt < CREDENTIAL_PREFLIGHT_TTL_MS) return undefined; // 成功记忆有效
  try {
    await Promise.race([
      model.generate({
        systemPrompt: "credential preflight",
        messages: [{ role: "user", content: "hi" }],
        tools: [],
        maxTokens: 1,
        querySource: CREDENTIAL_PREFLIGHT_QUERY_SOURCE,
      }),
      new Promise((resolve) => setTimeout(resolve, CREDENTIAL_PREFLIGHT_DEADLINE_MS)),
    ]);
    preflightOkAt = Date.now();
    return undefined;
  } catch (err) {
    if (isAuthClassError(err)) return err instanceof Error ? err.message : String(err);
    return undefined; // 非 auth：fail-open，不拦扇出
  }
}


// ---------------------------------------------------------------------------
// 2026-12-27 subagent-view 拆分：task-tool.ts 处 1000 行硬帽边界——两段纯
// 支撑逻辑外提（记忆注入面 + 图片交接解析）。语义逐字保留，仅换居所。
// ---------------------------------------------------------------------------

/** M64-B §B: the role's persistent memory, resolved at spawn (the tier-
 *  routed MEMORY.md read + bounded injection + pre-created directory when
 *  the file is absent). Fork children skip it (they replay the parent
 *  prompt) — the caller only calls this for isolated/worktree dispatches.
 *  Also returns the admission dir (dirname of MEMORY.md) so the write-scope
 *  guard can always allow the role's OWN memory dir. */
export async function resolveMemorySurface(o: {
  readonly profile: AgentRoleProfile;
  readonly workspaceRoot: string;
}): Promise<{ readonly memorySection: string; readonly memoryDir: string }> {
  // Fix round 1 (MEDIUM): the admitted/routed path is the ROLE'S OWN memory
  // directory (dirname of MEMORY.md) — never the tier root. A child reaches
  // exactly its own memory; sibling roles' files (same tier) stay out of
  // reach, and the user tier admits one role dir, not <globalHome>/agent-memory/**.
  const tier = effectiveMemoryTier(o.profile.memory);
  const paths = agentMemoryPaths(tier, o.profile.id, {
    workspaceRoot: o.workspaceRoot,
    globalHome: resolveGlobalHome(),
  });
  const memoryDir = dirname(paths.file);
  // A role with no memory file yet gets its memory DIRECTORY pre-created:
  // write-back rides the ordinary write_file (no mkdir tool in most role
  // sets), so the harness owns the layout and the first note lands.
  const fileText = await readAgentMemory(paths.file);
  if (fileText === undefined) await mkdir(memoryDir, { recursive: true }).catch(() => {});
  const injection = fileText !== undefined ? buildMemoryInjection(fileText) : { body: "", truncated: false, droppedLines: 0 };
  const memorySection = memoryPromptSection({
    tier: paths.tier,
    role: o.profile.id,
    file: paths.file,
    content: injection.body,
    truncated: injection.truncated,
    fileExists: fileText !== undefined,
    ...(fileText !== undefined && fileText.trim() === "" ? { fileEmpty: true } : {}),
  });
  return { memorySection, memoryDir };
}

/** M80 (direction b + c): resolve the named attachment ids against the
 *  PARENT conversation (images ride user turns and tool results; assistant
 *  history never carries them). Fail-closed: an id absent from the parent
 *  history — or a session with no parent view at all — refuses the spawn
 *  (never a silent image drop). Direction c: when the parent history has
 *  images this dispatch did NOT attach, one deterministic meta line names
 *  the ids so the parent can hand them off on a re-dispatch. */
export function resolvePromptImages(o: {
  readonly imageIds: readonly string[];
  readonly parentMessages: readonly AgentMessage[] | undefined;
  readonly session: ChildSessionOptions | undefined;
}):
  | { readonly ok: true; readonly promptImages?: readonly ImageBlock[]; readonly unattachedImagesNote?: string }
  | { readonly ok: false; readonly content: string } {
  const historyImages: ImageBlock[] = [];
  for (const m of o.parentMessages ?? []) {
    if (m.role === "assistant") continue;
    if (m.images !== undefined && m.images.length > 0) historyImages.push(...m.images);
  }
  let promptImages: readonly ImageBlock[] | undefined;
  if (o.imageIds.length > 0) {
    if (o.parentMessages === undefined) {
      return {
        ok: false,
        content: "task failed: images need the parent conversation — this context exposes no conversation view to resolve attachment ids against",
      };
    }
    const byId = new Map(historyImages.map((b) => [b.ref.attachmentId, b]));
    const refs: ImageBlock[] = [];
    for (const id of o.imageIds) {
      const block = byId.get(id);
      if (block === undefined) {
        return {
          ok: false,
          content: `task failed: unknown attachment id "${id}" — ids must name images in this conversation's history (see the receipt's unattached-images line for the available ids)`,
        };
      }
      refs.push(block);
    }
    promptImages = refs;
  }
  if (promptImages !== undefined && o.session !== undefined && (o.session.mode === "resume" || o.session.mode === "fork")) {
    return {
      ok: false,
      content: "task failed: images attach to a fresh child's first message — they cannot ride a resume/fork child session (its transcript replays as-is)",
    };
  }
  const attached = new Set(o.imageIds);
  const unattached = historyImages.filter((b) => !attached.has(b.ref.attachmentId));
  let unattachedImagesNote: string | undefined;
  if (unattached.length > 0) {
    const ids = [...new Set(unattached.map((b) => b.ref.attachmentId))].sort();
    unattachedImagesNote = `parent history has ${unattached.length} unattached image${unattached.length === 1 ? "" : "s"}: ${ids.join(", ")} (pass images:[...] to share)`;
  }
  return {
    ok: true,
    ...(promptImages !== undefined ? { promptImages } : {}),
    ...(unattachedImagesNote !== undefined ? { unattachedImagesNote } : {}),
  };
}

/** 2026-12-27 subagent-view（评审修 1）：steer 路由跟当前活跃轮。首轮用
 *  调用方给的 initial；followUp 起 resume 轮时新建 mailbox 并重绑 active。 */
export function liveSteerRouter(
  initial: (text: string) => void,
  resumed: (text: string, steering: NonNullable<LoopOptions["steering"]>) => Promise<unknown>,
): { readonly steer: (text: string) => void; readonly followUp: (text: string) => Promise<void> } {
  let active = initial;
  return {
    steer: (text: string) => active(text),
    followUp: (text: string) => {
      const mb = createSteerMailbox();
      active = (t: string) => mb.submit(formatSteerText(t, "user"));
      return resumed(text, { take: () => mb.take() }).then(() => undefined);
    },
  };
}
