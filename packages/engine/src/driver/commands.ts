// 内核架构弧 P3 T3.5 —— 斜杠命令族（自 agent-driver.ts 纯搬家）：记忆三面
// （memoryAuditStore/memoryListFn/memoryDecideFn/memoryEditFn）、技能 fork
// （runSkillFork）、worktree 四助手与命令面、/persona 命令面。约定同前四块：
// 零模块级可变状态，一切经 CommandsCore 活视图读写 driver 工厂闭包里的同一
// 变量；函数体逐字搬。
// 分层门纪律：不直连 types.ts / contract.ts / repl.ts（既有环）——类型本地镜像。
import { providerPort } from "../ports/provider-port.js";
import type { ResolvedPersona } from "../ports/provider-port.js";
import type { AgentMessage } from "@wudao-org/core";
import { recordWorktreeEntry } from "../commands/worktree.js";
import type { WorktreeEntryData } from "../commands/worktree.js";
import { WORKTREE_USAGE, enterMainWorktree, removeMainWorktree, worktreeRemoveBlocked } from "../commands/worktree.js";
import { longtermMemoryRuntimeFor, openLongtermMemoryStore, longtermMemoryAuditRow, readLongtermMemorySurfaced } from "../services/longterm-memory.js";
import { blockedLearningCountAt, screenLearningInput, appendBlockedLearningAt, buildBlockedRecord } from "../memory/guard.js";
import { memoryStorePath } from "../memory/store.js";
import { markLongtermMemorySurfaced } from "../services/longterm-memory.js";
import { neuterWriteTools } from "../memory/review.js";


import { truncate } from "../services/log.js";
import { formatWorktreeStatus } from "../commands/worktree.js";
import { buildSubstitutedSkillMessage, formatSkillError, isSkillPruned } from "../services/skills.js";
import type { LoadedSkill } from "../services/skills.js";
import { parsePersonaArgument, resolvePersonaSwitch, resolveActivePersona, personaSwitchBreaksCache, recordPersonaChange, formatPersonaList, PERSONA_SWITCH_CACHE_NOTE } from "../commands/persona.js";
import type { PersonaChainSources } from "../commands/persona.js";

type SubmitOutcome = "started" | "steered" | "notice" | "noop" | "cleared" | "frontend";
type PersonaCmd = { readonly kind: "persona"; readonly rest: string };
/** types.ts MemoryEntryMirror 的宽松镜像（环纪律）。 */
type MemoryEntryMirror = { readonly id: string };
type WorktreeCmd = { readonly kind: "worktree"; readonly args: string };

/** 记忆/工作树/人格命令族的核心缝。 */
export interface CommandsCore {
  get o(): Record<string, any>;
  get sessionId(): string;
  get busy(): boolean;
  readonly appendHistory: (...entries: any[]) => void;
  readonly emit: () => void;
  readonly metaNotes: { text: string; source: string }[];
  get submitCore(): (text: string, plan: boolean, images?: readonly any[], files?: readonly any[]) => any;
  get state(): any;
  get activeWorktree(): any;
  set activeWorktree(v: any);
  get pendingWorktreeOp(): any;
  set pendingWorktreeOp(v: any);
  get worktreeOpInFlight(): boolean;
  set worktreeOpInFlight(v: boolean);
  get pendingAgentRoot(): { readonly path: string; readonly extRescan: boolean } | null;
  set pendingAgentRoot(v: { readonly path: string; readonly extRescan: boolean } | null);
  get memorySig(): any;
  get personaManualLayerOn(): boolean;
  set personaManualLayerOn(v: boolean);

  get personaRecordChainRef(): { chain: Promise<void> };
  get applyAgentRoot(): (path: string, extRescan?: boolean) => Promise<void>;
  get agentWorkspaceRoot(): string;
  get sessionStore(): any;
}

export interface CommandsHandlers {
  readonly memoryAuditStore: () => any;
  readonly memoryListFn: () => Promise<{ readonly entries: readonly any[]; readonly blocked: number }>;
  readonly memoryDecideFn: (id: string, action: "ok" | "del") => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly memoryEditFn: (id: string, content: string) => Promise<{ readonly ok: boolean; readonly message: string }>;
  readonly runSkillFork: (skill: LoadedSkill, args: string) => SubmitOutcome;
  readonly writeWorktreeEntry: (kind: "worktree_enter" | "worktree_exit", data: Omit<WorktreeEntryData, "at">) => void;
  readonly worktreeStatusText: () => string;
  readonly runWorktreeEnter: (nameRaw: string) => void;
  readonly runWorktreeExit: (mode: "keep" | "remove") => void;
  readonly personaCommand: (cmd: PersonaCmd) => SubmitOutcome;
  readonly worktreeCommand: (cmd: WorktreeCmd) => SubmitOutcome;
}

export function buildCommands(core: CommandsCore): CommandsHandlers {
  const { appendHistory, emit, metaNotes } = core;

  // 面都在这里；M49 旧库冻结为只读历史）。句柄优先走会话 runtime 单例
  // （core store 是 per-handle 索引——命令道/工具道/审核道共一个索引，本
  // 进程写即时互见）。无工作区 → the honest empties: the panel's 空态, the
  // card's hide, ok:false verdicts. Structured only — runMemoryCommand (TUI)
  // never rides this path. 永续 v6 弧 A: blocked = 物理工作区拦截台账计数
  // （台账锚保持 .wudao/memory-blocked.jsonl——web 文案的既定契约）。
  const memoryAuditStore = () =>
    longtermMemoryRuntimeFor()?.store ?? (core.o.workspaceRoot !== undefined ? openLongtermMemoryStore(core.o.workspaceRoot) : undefined);
  const memoryListFn = async (): Promise<{ readonly entries: readonly MemoryEntryMirror[]; readonly blocked: number }> => {
    if (core.o.workspaceRoot === undefined) return { entries: [], blocked: 0 };
    const store = memoryAuditStore();
    if (store === undefined) return { entries: [], blocked: 0 };
    // 全量面（confirmed + pending）：pending 按记忆两库收敛语义在首次 list
    // 后标记 surfaced（一次性提醒的 M49 语义保留——决定仍开着，surfaced 只
    // 说明提醒消费过）。
    const all = store.list({ includePending: true });
    const surfaced = await readLongtermMemorySurfaced(core.o.workspaceRoot).catch(() => new Set<string>());
    const pendingIds = all.filter((e) => e.confidence === "pending").map((e) => e.id);
    if (pendingIds.length > 0) await markLongtermMemorySurfaced(core.o.workspaceRoot, pendingIds).catch(() => {});
    const entries = all.map((e) => longtermMemoryAuditRow(e, surfaced));
    const blocked = await blockedLearningCountAt(core.o.workspaceRoot).catch(() => 0);
    return { entries, blocked };
  };
  const memoryDecideFn = async (
    id: string,
    action: "ok" | "del",
  ): Promise<{ readonly ok: boolean; readonly message: string }> => {
    const MISS = "没有这条待审记忆（可能已处理过）";
    if (core.o.workspaceRoot === undefined) return { ok: false, message: MISS };
    const store = memoryAuditStore();
    if (store === undefined) return { ok: false, message: MISS };
    const all = store.list({ includePending: true });
    const target = all.find((e) => e.id === id);
    if (target === undefined) return { ok: false, message: MISS };
    if (action === "del") {
      // del = 新库 tombstone forget（对两种 confidence 通用——丢弃已生效的
      // 条目与丢弃待审同门）。
      await store.forget(id);
      return { ok: true, message: "已删除一条记忆" };
    }
    if (target.confidence !== "pending") return { ok: false, message: MISS };
    // ok = pending → confirmed：append 同 id 的 confirmed 行（后行胜，useCount
    // 不动——审阅决定不是使用）。
    await store.save({ kind: target.kind, text: target.text, tags: [...target.tags], confidence: "confirmed" });
    return { ok: true, message: "已确认一条记忆" };
  };
  // ω99-264: the panel's 改写 closure — 合流语义：内容哈希 id 的库上，改写
  // 改变内容 = 改变 id——旧 id tombstone + 新内容 save（confidence 沿原态：
  // confirmed 原态改后仍 confirmed〔用户点「改写」= 自己的授权链终点，不重
  // 走人审门〕、pending 原态改后仍 pending〔改写不替用户审〕）。A byte-equal
  // content with the id present answers ok with ZERO writes (the vault's
  // mid-flap replay must never reach the store; trim differences are REAL
  // changes, no fuzzy matching). 先存新后忘旧（forget 失败=短暂重复，save 失
  // 胜=条目丢失——重复可自愈，丢失不可）。永续 v6 弧 A: a blocked rewrite
  // (credential/injection-shaped) changes NOTHING（拦截台账留痕可见）。
  const memoryEditFn = async (
    id: string,
    content: string,
  ): Promise<{ readonly ok: boolean; readonly message: string }> => {
    const MISS = "没有这条记忆（可能已处理过）";
    if (core.o.workspaceRoot === undefined) return { ok: false, message: MISS };
    const store = memoryAuditStore();
    if (store === undefined) return { ok: false, message: MISS };
    const target = store.list({ includePending: true }).find((e) => e.id === id);
    if (target === undefined) return { ok: false, message: MISS };
    const wasActive = target.confidence === "confirmed";
    if (target.text === content) {
      // The vault-replay short-circuit: converged, zero writes.
      return { ok: true, message: wasActive ? "已改写一条记忆" : "已改写一条记忆（仍待你确认）" };
    }
    const screen = screenLearningInput(content);
    if (screen.blocked) {
      await appendBlockedLearningAt(memoryStorePath(core.o.workspaceRoot), buildBlockedRecord({
        at: new Date().toISOString(),
        source: "edit",
        reasons: screen.reasons,
        content,
      })).catch(() => {});
      return { ok: false, message: "这条改写被拦下：内容含密钥值或指令注入形状，未入库（拦截清单可见）" };
    }
    await store.save({ kind: target.kind, text: content, tags: [...target.tags], confidence: target.confidence });
    await store.forget(id); // the old id's tombstone（编辑产生新 id——旧 id 必须退场）
    return { ok: true, message: wasActive ? "已改写一条记忆" : "已改写一条记忆（仍待你确认）" };
  };

  // M53 §4: a `context: "fork"` skill runs its invocation in an ISOLATED fork
  // (read-only neutered tools, bounded turns) through the session registry —
  // the whole SKILL.md never enters the mainline; the fork's final answer
  // returns as a notice + a one-shot MetaNote the next model call sees.
  // Without a registry (stub-tool frontends) it degrades to the inline path
  // with a notice, never an error.
  // cc-plugins D2: the fork envelope gets the SUBSTITUTION pass only — the
  // child is a model context with no approval surface of its own, so
  // `!`cmd`` spans stay literal for it (the child's tools are neutered
  // read-only anyway; a fork-context injection seam belongs with D3's
  // invocation pass, not bolted on here).
  const runSkillFork = (skill: LoadedSkill, args: string): SubmitOutcome => {
    const registry = core.o.agentsRegistry;
    if (registry === undefined || core.o.workspaceRoot === undefined) {
      appendHistory({ kind: "notice", text: `(技能 ${skill.name} 请求分叉，但未配置后台 agent 注册表——改为内联运行)` });
      return core.submitCore(buildSubstitutedSkillMessage(skill, args, {
        sessionId: core.sessionId,
        ...(core.o.workspaceRoot !== undefined ? { workspaceRoot: core.o.workspaceRoot } : {}),
        prunedFromContext: isSkillPruned(core.state.messages, skill.name),
      }), false);
    }
    const envelope = buildSubstitutedSkillMessage(skill, args, {
      sessionId: core.sessionId,
      workspaceRoot: core.o.workspaceRoot,
    });
    try {
      const spawned = registry.spawn({
        model: core.o.model,
        allTools: neuterWriteTools(core.o.tools),
        role: {
          id: `skill-fork-${skill.name}`,
          description: `isolated skill fork (${skill.name})`,
          systemPrompt: core.state.systemPrompt,
          toolNames: [],
        },
        prompt: `${envelope}\n\n[system note: you are an isolated fork executing this skill — answer with the skill's result; your answer returns to the main conversation]`,
        forkFrom: { systemPrompt: core.state.systemPrompt, tools: neuterWriteTools(core.o.tools), messages: [] },
        maxTurns: 8,
        graceTools: [],
        onSettle: () => {},
      });
      appendHistory({ kind: "notice", text: `⑂ 技能 fork ${skill.name} 运行中（结果会回到这里）` }); // ω99-166f-iii: #10
      void spawned.done.then((result: { ok: boolean; report?: string; error?: string }) => {
        const report = result.ok ? (result.report ?? "(fork finished with no report)") : `⚠️ skill fork 失败：${result.error ?? result.report}`; // ω99-166c-i: #3 failed 回执中文化（skill fork token 保留 ASCII；error??report 插值原样）。
        appendHistory({ kind: "notice", text: `⑂ 技能 fork ${skill.name}：${truncate(report, 400)}` }); // ω99-166f-iii: #11
        if (result.ok) metaNotes.push({ text: `[技能 ${skill.name} 在隔离 fork 中运行；结果如下]\n${report}`, source: `技能 fork · ${skill.name}` }); // ω99-166f-iii: #12（source 字段已中文原样）
      });
      return "notice";
    } catch (err) {
      appendHistory({ kind: "notice", text: `⚠️ skill fork 启动失败（${err instanceof Error ? err.message : String(err)}）——改为内联运行` }); // ω99-166c-iv: #4
      return core.submitCore(envelope, false);
    }
  };
  // switches at the TURN BOUNDARY through the SAME core.applyAgentRoot seam the
  // TUI's agentRootSwitch uses; the SESSION anchor (core.o.workspaceRoot) never
  // moves — worktree_enter/worktree_exit entries and every persistent write
  // stay at the original repo (red line 1). The /provider discipline: enter
  // parks behind a core.busy run and lands at its settle; remove — destructive —
  // NEVER queues (refused while core.busy), and is refused again on uncommitted
  // changes (red line 2, CC 同款防丢).
  const writeWorktreeEntry = (kind: "worktree_enter" | "worktree_exit", data: Omit<WorktreeEntryData, "at">): void => {
    if (core.o.workspaceRoot === undefined) return; // no session root → nothing to pin to
    void recordWorktreeEntry({ workspaceRoot: core.o.workspaceRoot, sessionId: core.sessionId, kind, data })
      .catch((err) => {
        core.appendHistory({ kind: "notice", text: `⚠️ worktree 切换记录未写入：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-iii: #6
      });
  };

  const worktreeStatusText = (): string =>
    formatWorktreeStatus(
      core.activeWorktree === null || core.o.workspaceRoot === undefined
        ? null
        : {
          name: core.activeWorktree.name,
          path: core.activeWorktree.path,
          branch: core.activeWorktree.branch,
          enteredAt: core.activeWorktree.enteredAt,
          sessionRoot: core.o.workspaceRoot,
        },
      core.pendingWorktreeOp === null
        ? null
        : core.pendingWorktreeOp.kind === "enter"
          ? `entering worktree ${core.pendingWorktreeOp.wt.name} (${core.pendingWorktreeOp.wt.branch}) — queued: lands at the next turn boundary`
          : `exiting worktree ${core.pendingWorktreeOp.wt.name} (keep) — queued: lands at the next turn boundary`,
    );

  /** enter: guards sync, git creation async. Idle → land now (with the
   *  core.busy re-check after the async gap — a run that started while git was
   *  working must not be re-rooted mid-run); core.busy → park to the settle. */
  const runWorktreeEnter = (nameRaw: string): void => {
    if (core.activeWorktree !== null) {
      core.appendHistory({ kind: "notice", text: `⚠️ 拒绝 /worktree enter：已在 worktree 中（${core.activeWorktree.name}，分支 ${core.activeWorktree.branch}）——请先 /worktree exit（不嵌套，CC 同款门）` }); // ω99-166c-iv: #5
      return;
    }
    if (core.pendingWorktreeOp !== null || core.worktreeOpInFlight) {
      core.appendHistory({ kind: "notice", text: "⚠️ 拒绝 /worktree enter：一次切换已排队到下一轮边界——/worktree 查看其状态" }); // ω99-166c-iv: #6
      return;
    }
    const name = nameRaw.trim() !== "" ? nameRaw.trim() : `session-${core.sessionId.slice(0, 8)}`;
    core.worktreeOpInFlight = true;
    void (async () => {
      try {
        // Base the worktree on the tree the agent currently works in (the
        // session root unless an agentRootSwitch moved it).
        const r = await enterMainWorktree(core.agentWorkspaceRoot, name);
        if (!r.ok) {
          core.appendHistory({ kind: "notice", text: `⚠️ /worktree enter 失败：${r.error}` }); // ω99-166c-i: #5 failed 回执中文化（/worktree enter 斜杠 token 原样；r.error 插值原样）。
          return;
        }
        const wt = r.worktree;
        const prevRoot = core.agentWorkspaceRoot;
        // The async gap could have started a run — never re-root mid-run
        // (red line 4): park instead.
        if (core.busy) {
          core.pendingAgentRoot = { path: wt.path, extRescan: true };
          core.pendingWorktreeOp = { kind: "enter", wt, prevRoot };
          core.appendHistory({
            kind: "notice",
            text: `🌳 worktree ${wt.branch} 已创建——有运行在飞，切换在其收束时落地（下一轮界）\n  路径：${wt.path}`, // ω99-166f-i: #3
          });
          core.emit();
          return;
        }
        // Bookkeeping BEFORE the landing: the guard must hold from the first
        // fs await of core.applyAgentRoot onward (a peer submit in the landing
        // window must see in-a-worktree, not create a sibling).
        core.activeWorktree = { ...wt, enteredAt: new Date().toISOString(), prevRoot };
        await core.applyAgentRoot(wt.path, true);
        writeWorktreeEntry("worktree_enter", wt);
        core.appendHistory({
          kind: "notice",
          text: `🌳 已进入 worktree ${wt.name}（分支 ${wt.branch}）\n  路径：${wt.path}\n  下一轮的工具在其中运行；会话 · 导出 · 成本仍留在原根`, // ω99-166f-i: #4
        });
      } finally {
        core.worktreeOpInFlight = false;
      }
    })();
  };

  /** exit keep|remove. keep while core.busy parks the switch back; remove is
   *  destructive and NEVER queues — refused while core.busy, refused again on
   *  uncommitted changes, and only then: root back FIRST, delete after. */
  const runWorktreeExit = (mode: "keep" | "remove"): void => {
    if (core.activeWorktree === null) {
      core.appendHistory({ kind: "notice", text: "⚠️ 拒绝 /worktree exit：当前不在 worktree 中——/worktree 查看会话状态" }); // ω99-166c-iv: #7
      return;
    }
    if (core.pendingWorktreeOp !== null || core.worktreeOpInFlight) {
      core.appendHistory({ kind: "notice", text: "⚠️ 拒绝 /worktree exit：一次切换已排队到下一轮边界" }); // ω99-166c-iv: #8
      return;
    }
    const wt = core.activeWorktree;
    if (core.busy) {
      if (mode === "remove") {
        core.appendHistory({ kind: "notice", text: "⚠️ 拒绝 /worktree exit remove：运行进行中（其工具可能仍在树中工作）——请等到轮边界后再 /worktree exit remove" }); // ω99-166c-iv: #9
        return;
      }
      core.pendingAgentRoot = { path: wt.prevRoot, extRescan: true };
      core.pendingWorktreeOp = { kind: "exit-keep", wt, prevRoot: wt.prevRoot };
      core.appendHistory({ kind: "notice", text: `🌳 /worktree exit keep 已排队——有运行在飞，切回在其收束时落地（下一轮界）` }); // ω99-166f-i: #5
      core.emit();
      return;
    }
    core.worktreeOpInFlight = true;
    void (async () => {
      try {
      // The async-gap re-check: a run that started since must not be
      // re-rooted (or have its tree deleted) mid-run.
      if (core.busy) {
        if (mode === "remove") {
          core.appendHistory({ kind: "notice", text: "⚠️ 拒绝 /worktree exit remove：一轮运行刚刚开始（其工具可能仍在树中工作）——请在其落定后重试" }); // ω99-166c-iv: #10
          return;
        }
        core.pendingAgentRoot = { path: wt.prevRoot, extRescan: true };
        core.pendingWorktreeOp = { kind: "exit-keep", wt, prevRoot: wt.prevRoot };
        core.appendHistory({ kind: "notice", text: "🌳 /worktree exit keep 已排队——运行刚起步，切回在其收束时落地（下一轮界）" }); // ω99-166f-i: #6
        core.emit();
        return;
      }
      if (mode === "remove") {
        const verdict = await worktreeRemoveBlocked(wt.path);
        if (verdict.blocked) {
          core.appendHistory({ kind: "notice", text: `⚠️ 拒绝 /worktree exit remove：${verdict.reason}` }); // ω99-166c-iv: #11
          core.emit();
          return;
        }
      }
      // Root back FIRST (the tools must never point into a deleted tree),
      // then the bookkeeping; removal runs last.
      await core.applyAgentRoot(wt.prevRoot, true);
      core.activeWorktree = null;
      if (mode === "keep") {
        writeWorktreeEntry("worktree_exit", { name: wt.name, path: wt.path, branch: wt.branch, mode: "keep" });
        core.appendHistory({ kind: "notice", text: `🌳 已退出 worktree ${wt.name}（keep）——树与分支保留在 ${wt.path}（分支 ${wt.branch}）` }); // ω99-166f-i: #7
        return;
      }
      const cleanup = await removeMainWorktree(wt.path);
      writeWorktreeEntry("worktree_exit", {
        name: wt.name,
        path: wt.path,
        branch: wt.branch,
        mode: "remove",
        cleanup: { removed: cleanup.removed, branchDeleted: cleanup.branchDeleted, ...(cleanup.reason !== undefined ? { reason: cleanup.reason } : {}) },
      });
      core.appendHistory({
        kind: "notice",
        text: cleanup.removed
          ? `🌳 已退出 worktree ${wt.name}（remove）——树已删除${cleanup.branchDeleted ? `，分支 ${wt.branch} 已删除` : `，分支 ${wt.branch} 保留（${cleanup.reason ?? "未合并"}——未破坏任何东西；可手动合并或删除）`}` // ω99-166f-i: #8
          : `🌳 已退出 worktree ${wt.name}——根已切回，但删除失败（${cleanup.reason ?? "未知"}）——树仍保留在 ${wt.path}`, // ω99-166f-i: #9
      });
      } finally {
        core.worktreeOpInFlight = false;
      }
    })();
  };
  // SDD 2026-08-23 persona 层：driver 级 /persona 处理器 — 与 REPL
  // 处理器（repl.ts ~1668）语义逐行对齐，stdout.write → appendHistory
  // notice。切换是 PersonaRuntime.current 的字段替换（次轮生效、无
  // client 重建——/model 先例）。frontend 注入 persona seam 后 TUI/Web
  // 的 /persona 在这里闭环；未注入 → 降级告知（back-compat）。
  const personaCommand = (cmd: PersonaCmd): SubmitOutcome => {
    const p = core.o.persona;
    if (p === undefined) {
      core.appendHistory({
        kind: "notice",
        text: "（此前端不支持切换 persona——未注入 persona 上下文，前端提供之前 persona 不可用；/persona 归 readline REPL 所有；如需预设，用 WUDAO_PERSONA=<id> 重启）",
      }); // ω99-166f-ii: #11
      return "notice";
    }
    const arg = parsePersonaArgument(cmd.rest);
    // PersonaArgument 的 error 变体没有 kind 字段（Task 12 类型）——
    // `in` 判别是该联合上唯一的窄化写法（`.ok` 在 kind 变体上不存在）。
    if ("error" in arg) {
      core.appendHistory({ kind: "notice", text: arg.error });
      return "notice";
    }
    if (arg.kind === "list") {
      // provenance 标注（controller ruling）：本会话手动层在 → [manual]；
      // 否则走解析链 provenance 映射 env→[env]、binding→[bound:<id>]、
      // default→[default]、none→无标（与 resolveActivePersona 同源）。
      const markForList = (): string | undefined => {
        if (core.personaManualLayerOn) return "manual";
        const chain = p.chain();
        const active = resolveActivePersona(p.registry, chain);
        if (active.provenance === "env") return "env";
        if (active.provenance === "binding") return `bound:${chain.bindingId as string}`;
        if (active.provenance === "default") return "default";
        return undefined;
      };
      core.appendHistory({ kind: "notice", text: formatPersonaList(p.registry, p.runtime.current?.definition.id ?? null, markForList()) });
      return "notice";
    }
    // Phase B 对齐：mismatch note 检查 LIVE wire 说的协议（frontend 的
    // 构造缝按 wire 分发——driver 不再假设 openai-chat-only）。调用点
    // 必须在 runtime.current 赋值之后：providerPort().applyWirePersona 读 runtime 的
    // 当前 persona。
    const liveProtocol = p.wire();
    const mismatchNoteFor = (target: ResolvedPersona | null): string => {
      if (target === null) return "";
      const wireDefined = providerPort().applyWirePersona(p.runtime, liveProtocol) !== null;
      return (target.layers.headers || target.layers.body) && !wireDefined
        ? `\n注：此 persona 未定义 ${liveProtocol} 的 headers/body——这里只有 prompt 层生效` // ω99-166f-ii: #12
        : "";
    };
    const oldPersona = p.runtime.current;
    const recordChange = (
      to: { id: string | null; layers: ResolvedPersona["layers"]; spec?: string },
      cold: boolean,
      reason: "manual" | "off",
    ): void => {
      if (core.o.workspaceRoot === undefined) return; // 无工作区 = 不落盘（/memory 同款边界）
      const write = async (): Promise<void> => {
        try {
          await recordPersonaChange({
            workspaceRoot: core.o.workspaceRoot as string,
            sessionId: core.sessionId,
            to,
            ...(oldPersona !== null ? { from: { id: oldPersona.definition.id } } : {}),
            coldTurnExpected: cold,
            reason,
          });
        } catch (err) {
          core.appendHistory({ kind: "notice", text: `⚠️ persona 切换记录未写入：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-iii: #8
        }
      };
      core.personaRecordChainRef.chain = core.personaRecordChainRef.chain.then(write, write);
    };
    if (arg.kind === "off") {
      // --off = 清手动层、走解析链（env > binding > default；REPL 的
      // bootstrap 兜底在此泛化为全链），不是强制 null。链上坏
      // binding/default 落穿并带 warning——呈现，不吞。
      const back = resolveActivePersona(p.registry, p.chain());
      p.runtime.current = back.resolved;
      core.personaManualLayerOn = false;
      const cold = personaSwitchBreaksCache(oldPersona, back.resolved);
      recordChange(
        {
          id: back.resolved?.definition.id ?? null,
          layers: back.resolved?.layers ?? { headers: false, body: false, prompt: false },
          // Layer-selection Task 1: the effective qualified ref when the
          // re-walked chain lands on a qualified binding/default.
          ...(back.spec !== undefined ? { spec: back.spec } : {}),
        },
        cold,
        "off",
      );
      core.appendHistory({
        kind: "notice",
        text: `persona → ${back.resolved?.definition.id ?? "off (bare client)"} —— 下一个请求即生效${mismatchNoteFor(back.resolved)}${cold ? `\n${PERSONA_SWITCH_CACHE_NOTE}` : ""}${back.warning !== undefined ? `\n⚠️ ${back.warning}` : ""}`,
      }); // ω99-166f-ii: #13
      return "notice";
    }
    const v = resolvePersonaSwitch(p.registry, arg.id, arg.flag);
    if (!v.ok) {
      core.appendHistory({ kind: "notice", text: v.error });
      return "notice"; // fail-closed：runtime.current 未动
    }
    p.runtime.current = v.resolved;
    core.personaManualLayerOn = true;
    const cold = personaSwitchBreaksCache(oldPersona, v.resolved);
    recordChange({ id: v.resolved.definition.id, layers: v.resolved.layers }, cold, "manual");
    const on = (["headers", "body", "prompt"] as const).filter((k) => v.resolved.layers[k]).join("+");
    // I1 对齐（final review）：层标了开但 live wire 上什么都没定义——
    // wire 字节不变；直说，别让 "[headers+body]" 暗示了 wire 效果。
    const mismatchNote = mismatchNoteFor(v.resolved);
    core.appendHistory({
      kind: "notice",
      text: `persona → ${v.resolved.definition.id} [${on}] —— 下一个请求即生效${mismatchNote}${cold ? `\n${PERSONA_SWITCH_CACHE_NOTE}` : ""}`,
    }); // ω99-166f-ii: #14
    return "notice";
  };


  // P1-7 (96 队列): /worktree — bare = status; enter [name] / exit
  // keep|remove run through the helpers above (turn-boundary switch,
  // session root pinned). Busy behavior: enter and exit-keep QUEUE to
  // the settle (the /provider discipline); exit-remove REFUSES.
  const worktreeCommand = (cmd: WorktreeCmd): SubmitOutcome => {
    const verb = cmd.args.trim();
    if (verb === "") {
      core.appendHistory({ kind: "notice", text: worktreeStatusText() });
      return "notice";
    }
    const ws = verb.search(/\s/);
    const head = ws === -1 ? verb : verb.slice(0, ws);
    const rest = ws === -1 ? "" : verb.slice(ws + 1).trim();
    if (head === "enter") {
      // The name may be multi-word/unsafe — core's slugify owns the
      // vocabulary; empty rest means the driver's auto name.
      runWorktreeEnter(rest);
      return "notice";
    }
    if (head === "exit" && (rest === "keep" || rest === "remove")) {
      runWorktreeExit(rest);
      return "notice";
    }
    core.appendHistory({ kind: "notice", text: WORKTREE_USAGE });
    return "notice";
  };


  return {
    memoryAuditStore, memoryListFn, memoryDecideFn, memoryEditFn,
    runSkillFork, writeWorktreeEntry, worktreeStatusText, runWorktreeEnter, runWorktreeExit,
    personaCommand, worktreeCommand,
  };
}
