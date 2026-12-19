// ω99 拆分运动 弧 B：session-engine 的持久化 seam 族外提（原 createAgentDriver
// options 体内连续段，闭包体逐字保留——仅两类机械改写：两个可变 let
// （earlyUserPersist/freshBootPending）走单一 persistState holder（单绑定+直写，
// 不双份）；model 的 rotate() 走 getModel()（/provider 重建换实例后仍指向活模型）。
// 其余闭包自由变量收进 ctx 显式线程。
import type { AgentMessage, SessionStore } from "@wudao-org/core";
import { appendCtxEntries, writeCtxFile, messageEntryId } from "@wudao-org/core";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { AgentDriverOptions, AgentDriver } from "./agent-driver.js";
import type { CompactedCtxInfo } from "./types.js";
import type { MutableProviderConfig } from "../commands/model.js";
import type { SessionAllowlist } from "../services/permission.js";
import type { MissionController } from "../services/mission.js";
import { selectMessagesToPersist } from "../services/persist.js";
import { modelStateDivergence } from "../services/run.js";
import { buildWorkspaceRootEntry } from "../services/session-list.js";
import { appendSessionEntry, buildDeferredLoadedEntry, buildCompactBoundaryEntry, buildClearBoundaryEntry, buildLoopReflectionEntry } from "../services/session-entry.js";

/** The persistence seams' shared state — the extracted twin of the engine's
 *  two `let` bindings (ONE holder object; every site reads/writes through it,
 *  never a second binding). */
export interface SessionPersistState {
  earlyUserPersist: Promise<void>;
  freshBootPending: boolean;
  /** P0 二修 12-18 —— /clear 轮换新段的**归属记账武装**：这个段 id 的
   * workspace_root 延迟到它的首条 user 轮落（ω99-211 同纪律——零消息段
   * 不落空行）。onSessionCleared 武装、onUserTurn 消费（一次性）、
   * onHistoryReplaced（换会话采纳既有会话）卸下。 */
  pendingRootSegment?: string;
}

/** The seams' closure context (verbatim free variables, now explicit). */
export interface SessionPersistCtx {
  readonly store: SessionStore;
  readonly loadedRef: AgentMessage[];
  /** P0 二修 12-18 —— 记账根的**活视图**：当前 agent 根（agentRootBox 的
   * 缝内等价物——driver 的 applyAgentRoot/resume 重放都会写它）。freshBoot
   * 与轮换新段的 workspace_root 记它，不再记启动根（桌面端=数据目录——
   * owner=数据目录会让会话在真实工作区的列表里被藏）。 */
  readonly getLiveRoot: () => string;
  /** 三文件存储 §1.2: the sessions root the store writes under — the ctx
   *  view `<id>.ctx.jsonl` lives beside the full log (same directory, so
   *  writeCtxFile's tmp+rename stays on one volume). */
  readonly sessionsDir: string;
  readonly sessionId: string;
  readonly liveConfig: MutableProviderConfig;
  readonly allowlist: SessionAllowlist;
  readonly missionBox: { current?: MissionController };
  readonly memoryRuntime: { refresh: () => Promise<void> };
  readonly driverBox: { current: AgentDriver | null };
  readonly persistFailed: (e: unknown) => void;
  /** The engine's live model (the /provider rebuild rebinds it — read through
   *  the getter so a rotation always hits the CURRENT wrapper). */
  readonly getModel: () => { rotate: () => void };
  readonly persistState: SessionPersistState;
}

export function createSessionPersistenceSeams(ctx: SessionPersistCtx): Pick<
  AgentDriverOptions,
  | "onUserTurn"
  | "onBeforeToolDispatch"
  | "onRunComplete"
  | "onCompacted"
  | "onCompactBoundary"
  | "onDeferLoaded"
  | "onLoopReflection"
  | "onHistoryReplaced"
  | "onSessionCleared"
> {
  const { store, loadedRef, getLiveRoot, sessionsDir, sessionId, liveConfig, allowlist, missionBox, memoryRuntime, driverBox, persistFailed, getModel, persistState } = ctx;
  // 三文件存储 §1.2: the ctx view's own FIFO — one promise tail per engine, so
  // in-window appends and post-compaction whole-file rebuilds land strictly in
  // issue order (a rebuild racing an append would drop the appended line; the
  // missed bytes are recoverable via reconcile, but the tail makes the normal
  // path correct without relying on the crash path). ctx is a REBUILDABLE
  // view: a failed job never breaks the tail.
  let ctxTail: Promise<void> = Promise.resolve();
  const enqueueCtx = (job: () => Promise<void>): void => {
    ctxTail = ctxTail.then(job, job).then(
      () => undefined,
      () => undefined, // ctx write failures are non-fatal — resume's reconcile heals from the full log
    );
  };
  /** The dual write (spec §2.2): the full log stays the ONLY source of truth
   *  (its append result is what the caller awaits / .catch-es); the ctx view
   *  mirrors in-window messages when it exists (appendCtxEntries no-ops on an
   *  uncompacted session — legacy path, ctx materializes at first compaction). */
  const appendWithCtx = (sid: string, m: AgentMessage): Promise<void> => {
    const p = store.append(sid, m);
    enqueueCtx(() => appendCtxEntries(sessionsDir, sid, [m]));
    return p;
  };
  // 三文件存储 §2.2: the rebuild inputs stashed by onCompacted — the rebuild
  // itself fires from onCompactBoundary (the same loop event, dispatched
  // immediately after), so fullLogBytes stats a full log whose summary AND
  // boundary rows have both landed (the store's FIFO makes the two awaited
  // appends a settled prefix).
  let pendingCtx: { readonly sid: string; readonly summary: AgentMessage; readonly info: CompactedCtxInfo; readonly summaryLanded: Promise<void> } | undefined;
  return {
    // 夜移 017 (#31): the user's own turn persists BEFORE the first model
    // call — a crash mid-run must never lose the one un-regenerable message.
    // The loadedRef reservation is SYNCHRONOUS (a fast model can settle the
    // whole run before any append resolves — an async reserve would race the
    // run-complete pass into a duplicate line); the append's failure path
    // un-reserves so run-complete retries. The store has no internal append
    // serialization, so run-complete awaits `earlyUserPersist` first — the
    // user line always lands before the run's tail in the JSONL.
    onUserTurn: (m) => {
      loadedRef.push(m);
      const sid = driverBox.current?.getSessionId() ?? sessionId;
      // ω99-211: #2 — the first materializing write: a still-armed fresh boot
      // id lands its deferred bookkeeping (model_change/thinking_level_change
      // for the live config — a fresh session diverges from {} exactly like
      // the old boot write — plus workspace_root) immediately BEFORE the user
      // line. All writes enqueue in THIS tick: the store's one FIFO queue
      // then flushes them back-to-back in issue order, and earlyUserPersist
      // (the user line itself) keeps the 夜移 017 crash-safety contract
      // verbatim — no await gap widens the window for another store instance
      // (the auto-title fork's own writer) to interleave.
      if (persistState.freshBootPending && sid === sessionId) {
        persistState.freshBootPending = false;
        const div = modelStateDivergence(
          { provider: liveConfig.provider, model: liveConfig.model, reasoningEffort: liveConfig.reasoningEffort },
          {},
        );
        if (div.modelChange !== undefined) void store.appendEntry(sid, div.modelChange);
        if (div.effortChange !== undefined) void store.appendEntry(sid, div.effortChange);
        // Fresh arm ⇒ the file has no entries: nothing recorded to re-point,
        // the entry is append-ready without the load-read.
        // P0 二修 12-18 —— 记账根=活视图 agent 根：桌面 boot-adopt 后首条
        // user 轮落的是真实工作区，不是启动的数据目录（数据目录不再是任何
        // 新会话的归属）。
        void store.appendEntry(sid, buildWorkspaceRootEntry(getLiveRoot()));
      }
      // P0 二修 12-18 —— /clear 轮换的新段同款归属记账（仅 workspace_root，
      // 不加 model_change——轮换段的 M80 记账现状保持）：武装由
      // onSessionCleared 落，一次性；同 tick 先于 user 行入队，store 的单
      // FIFO 保序（boot 臂同纪律）。
      if (persistState.pendingRootSegment === sid) {
        persistState.pendingRootSegment = undefined;
        void store.appendEntry(sid, buildWorkspaceRootEntry(getLiveRoot()));
      }
      persistState.earlyUserPersist = appendWithCtx(sid, m).catch((e) => {
        const i = loadedRef.indexOf(m);
        if (i >= 0) loadedRef.splice(i, 1);
        persistFailed(e);
      });
    },
    // 波次 8 #45 (dsh session-checkpoint-policy): the pre-dispatch durability
    // barrier — the ORDERED PREFIX (everything selectMessagesToPersist would
    // pick from the messages the loop hands us, i.e. the user turn and each
    // tool-carrying assistant plus any real messages before it) lands on the
    // JSONL BEFORE any tool body runs. A crash mid-tool then leaves a durable
    // unmatched tool_use — repairOrphanedToolCalls answers it with the
    // UNKNOWN-outcome text instead of the side effect vanishing untraceably.
    // earlyUserPersist is awaited first (same discipline as onRunComplete:
    // the user line always lands before the run's tail). Projection markers
    // never persist — selectMessagesToPersist's filters apply unchanged.
    // A rejection fails the batch CLOSED inside the loop (nothing executes).
    onBeforeToolDispatch: async (messages) => {
      await persistState.earlyUserPersist;
      const toPersist = selectMessagesToPersist(messages, loadedRef);
      if (toPersist.length === 0) return;
      const sid = driverBox.current?.getSessionId() ?? sessionId;
      for (const m of toPersist) {
        await appendWithCtx(sid, m);
        loadedRef.push(m);
      }
    },
    // Persistence mirrors the TUI: identity-based tail selection against the
    // loaded base; the session follows the driver (the resume op rotates it).
    onRunComplete: (messages) => {
      (async () => {
        await persistState.earlyUserPersist;
        const toPersist = selectMessagesToPersist(messages, loadedRef);
        const sid = driverBox.current?.getSessionId() ?? sessionId;
        for (const m of toPersist) {
          await appendWithCtx(sid, m);
          loadedRef.push(m);
        }
      })().catch(persistFailed);
      // M49 §1: refresh the recall pool (the run may have written memories).
      void memoryRuntime.refresh();
    },
    onCompacted: (summaryMessage, info) => {
      const sid = driverBox.current?.getSessionId() ?? sessionId;
      const summaryLanded = store.append(sid, summaryMessage).catch(persistFailed);
      // 三文件存储 §1.2: stash the rebuild inputs (event-carried tail + the
      // compaction-moment systemPrompt bytes); the rebuild itself fires from
      // onCompactBoundary so fullLogBytes stats the settled full log.
      if (info !== undefined) {
        pendingCtx = { sid, summary: summaryMessage, info, summaryLanded };
      }
    },
    // M52 §1: the compact_boundary entry rides the same event as the marker.
    onCompactBoundary: (info) => {
      const sid = driverBox.current?.getSessionId() ?? sessionId;
      const boundaryLanded = appendSessionEntry(store, sid, buildCompactBoundaryEntry(info)).catch(persistFailed);
      // 三文件存储 §2.2: the ctx REBUILD — whole-file atomic replace (tmp +
      // fsync + rename) after the summary + boundary rows landed. Window =
      // the summary + the kept-verbatim tail; header carries the §2.1
      // systemPrompt snapshot and the post-boundary fullLogBytes so resume's
      // reconcileCtx has its self-contained accounting baseline.
      const pending = pendingCtx;
      pendingCtx = undefined;
      if (pending === undefined) return;
      const boundaryForRebuild = boundaryLanded;
      enqueueCtx(async () => {
        await pending.summaryLanded;
        await boundaryForRebuild;
        const window = [pending.summary, ...(pending.info.retainedTail ?? [])];
        const fullLogBytes = await stat(join(sessionsDir, `${pending.sid}.jsonl`)).then((s) => s.size).catch(() => undefined);
        if (fullLogBytes === undefined) return; // full log unreadable — ctx stays absent; resume falls back + rebuilds
        await writeCtxFile(sessionsDir, pending.sid, {
          v: 1,
          systemPrompt: pending.info.systemPrompt,
          ...(pending.info.windowIndex !== undefined ? { windowIndex: pending.info.windowIndex } : {}),
          createdAt: new Date().toISOString(),
          fullLogBytes,
          ctxLastEntryId: messageEntryId(window[window.length - 1] ?? pending.summary),
        }, window);
      });
    },
    onDeferLoaded: (names) => {
      appendSessionEntry(store, driverBox.current?.getSessionId() ?? sessionId, buildDeferredLoadedEntry(names)).catch(persistFailed);
    },
    // ω-4b: the loop-safety reflection fork's adjudication — the audit entry
    // lands on the JSONL (append-only; the directive's durable record, since
    // the note itself is projection-only).
    onLoopReflection: (info) => {
      appendSessionEntry(store, driverBox.current?.getSessionId() ?? sessionId, buildLoopReflectionEntry(info)).catch(persistFailed);
    },
    // M53 §1: /switch swapped the conversation for a reloaded chain — the
    // identity-based persistence base must follow or the next run would
    // re-append the whole chain to the JSONL.
    onHistoryReplaced: (messages, swappedTo) => {
      loadedRef.length = 0;
      loadedRef.push(...messages);
      // P0 二修 12-18 —— 换会话（loadHistory/resume//switch 采纳既有会话）
      // 不是新段：轮换武装卸下（被采纳会话的归属走它自己的记录/resume 的
      // re-point；后续 /clear 轮换会重新武装）。/clear 臂的调用序是
      // onSessionCleared **先**武装、onHistoryReplaced 紧随（同一个轮换的
      // 两半）——swappedTo 即刚武装的段 id，保持武装不卸。
      if (persistState.pendingRootSegment !== swappedTo) persistState.pendingRootSegment = undefined;
    },
    // M80: the routed /clear rotated the session id — the clear_boundary
    // marker lands on the PRE-clear id's JSONL (append-only; this engine
    // owns the store, so the seam writes it — the driver holds no
    // sessionStore here).
    onSessionCleared: (info) => {
      // ω99-211 — a /clear rotating away from a STILL-UNMATERIALIZED
      // fresh boot id writes no boundary marker: the from-id has no content
      // to boundary-mark (appendEntry would materialize the very empty row
      // the deferral exists to prevent). Any other from-id keeps the M80
      // marker verbatim.
      if (persistState.freshBootPending && info.fromSessionId === sessionId) {
        persistState.freshBootPending = false; // the boot segment is abandoned — nothing will ever materialize it
      } else {
        appendSessionEntry(store, info.fromSessionId, buildClearBoundaryEntry(info.toSessionId)).catch(persistFailed);
      }
      // P0 二修 12-18 —— 轮换开启一个新段：归属记账武装到新段 id（延迟到
      // 它的首条 user 轮，ω99-211 纪律）。桌面「新对话」正是这条路——修复
      // 前新段零归属条目 → owner=undefined → 归启动根（数据目录）→ 在真实
      // 工作区的列表里被藏。boot 段被放弃的同形照常武装（两个分支都开新段）。
      persistState.pendingRootSegment = info.toSessionId;
      // ω99-73: the routed /clear ends the session allowlist too — the
      // engine's mirror of the REPL wipe (repl.ts /clear). The driver itself
      // holds no allowlist; THIS engine seam is where the web/Slack lanes'
      // `a` receipts live, and they must not outlive the boundary the
      // conversation just crossed (`p` rules live in .wudao/settings.json).
      allowlist.clear();
      // ω99-34: the driver shares the wrapper across the rotation (one
      // instance for the whole engine lifetime — the /provider rebuild is
      // the only replacement seam), so its diff state is pre-clear context
      // exactly like the REPL's: reset it with the SAME rotate() API. Here
      // there is no break renderer (no onBreak on this wrapper), but the
      // reset still matters — the untreated pair armed phantom one-shots
      // and fired a mislabeled "message:user" window-advance receipt for
      // what is really a session rotation.
      getModel().rotate();
      // ω99-36: the rotation is a session boundary — settle a dangling SHELL
      // mission (a non-empty campaign keeps resuming across it). Fire-and-
      // forget: the clear path never blocks on the ledger write.
      void missionBox.current?.settleAtSessionBoundary();
    },
  };
}
