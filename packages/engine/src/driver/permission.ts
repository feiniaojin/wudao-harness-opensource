// 内核架构弧 P3 T3.2 —— 权限管线族（自 agent-driver.ts 纯搬家）：ask 停泊/应答
// （askPermission/answerPermission/denyPendingAsk）、持久问证台账（askLedger）、
// run 门（canUseTool 组装）、技能注入判定（decideSkillInjection）、/permissions
// 命令面。约定与 model-switch.ts 同：零模块级可变状态——族私有停泊状态
// （pendingResolve/askLedgerStore/parkedAskSession/parkedAskRequestId/
// stopTreeAskSeq）住在 buildPermission 闭包里，工厂级状态（pendingPermission/
// busy/o/…）经 PermissionCore 活视图读写同一闭包变量；函数体逐字搬，闭包变量
// 引用改为 core.* 显式寻址。
// 分层门纪律：不直连 types.ts / contract.ts / repl.ts（既有环）——类型本地镜像。
import type { LoopOptions, ModelClient, PermissionDecision, SessionStore, SessionEntry, SpoofInspection, PendingRequestKind } from "@wudao-org/core";
import { createJsonlSessionStore, inspectToolInput } from "@wudao-org/core";
import { askAnswerToDecision, applyAskAnswer, protectedSettingsFile, type AskAnswer } from "../services/permission.js";
import { buildPermissionAskEntry, buildPermissionSettledEntry } from "./permission-ledger.js";
import { askDigestPrefix } from "../services/ask-evidence.js";
import { askReviewIntro } from "../services/ask-reviewer.js";
import { gitRiskAskWarning } from "../services/git-safety.js";
import {
  approvalGatedCall, approvalReceiptMatches, humanSettledThisCall, markHumanSettled,
  recordApprovalReceipt, type ApprovalGateState,
} from "../services/approval-gate.js";
import { planModeDenied } from "../services/plan.js";
import { runPermissionsCommand } from "../commands/permissions.js";
import { join } from "node:path";

/** types.ts RuleGate 的同形镜像（环纪律见文件头注）。 */
export type RuleGate = (
  toolName: string,
  input: Record<string, unknown>,
) => PermissionDecision | "ask" | Promise<PermissionDecision | "ask">;

/** types.ts PendingPermission 的同形镜像（环纪律见文件头注）。 */
export interface PendingPermissionMirror {
  readonly toolName: string;
  readonly summary: string;
  readonly input: Record<string, unknown>;
  readonly settingsFile?: string;
  readonly warning?: string;
  readonly sidecar?: string;
  readonly askDigest?: string;
  readonly askReview?: string;
  readonly spoof?: SpoofInspection;
}

/** contract.ts SubmitOutcome 的同形镜像。 */
type SubmitOutcome = "started" | "steered" | "notice" | "noop" | "cleared" | "frontend";

/** repl.ts ReplCommand permissions 成员的同形镜像。 */
type PermissionsCmd = { readonly kind: "permissions"; readonly args: string };

/** opts（AgentDriverOptions）的只读结构子集（环纪律：types.ts 在既有环上）。 */
export interface PermissionOptionsView {
  readonly workspaceRoot?: string;
  readonly persistPermissionAsks?: boolean;
  readonly summarize: (toolName: string, input: Record<string, unknown>) => string;
  readonly model: ModelClient;
  readonly onPermissionAsk?: (
    toolName: string,
    summary: string,
    input: Record<string, unknown>,
    ctx?: { readonly sidecarReason?: string; readonly askDigest?: string; readonly askReview?: string; readonly spoof?: SpoofInspection },
  ) => Promise<AskAnswer>;
  readonly canUseTool?: RuleGate;
  readonly onAskRule?: (rule: string, persist: boolean) => void;
}

/** 权限族的核心缝。 */
export interface PermissionCore {
  get o(): PermissionOptionsView;
  get sessionId(): string;
  get busy(): boolean;
  get pendingPermission(): PendingPermissionMirror | null;
  set pendingPermission(v: PendingPermissionMirror | null);
  get agentWorkspaceRoot(): string;
  get initRun(): boolean;
  get planRun(): boolean;
  readonly approvalGate: ApprovalGateState;
  readonly powerGuard: { readonly sync: (on: boolean) => void };
  readonly stopTree: { readonly registerPendingRequest: (memberId: string, requestId: string, kind: PendingRequestKind) => void; readonly resolvePendingRequest: (requestId: string) => void };
  readonly sessionStore: SessionStore | undefined;
  readonly appendHistory: (...entries: { kind: "notice"; text: string }[]) => void;
  readonly emit: () => void;
  readonly notificationHook: (kind: "permission") => void;
}

export interface PermissionHandlers {
  readonly askPermission: (
    toolName: string,
    input: Record<string, unknown>,
    ctx?: { readonly sidecarReason?: string },
    summaryOverride?: string,
  ) => Promise<PermissionDecision>;
  readonly decideSkillInjection: (toolName: string, input: Record<string, unknown>) => Promise<PermissionDecision>;
  readonly denyPendingAsk: () => void;
  readonly answerPermission: (allow: boolean, reason?: string, scope?: "session" | "always") => boolean;
  readonly runPermissionGate: (plan: boolean) => LoopOptions["canUseTool"];
  readonly permissionsCommand: (cmd: PermissionsCmd) => SubmitOutcome;
}

export function buildPermission(core: PermissionCore): PermissionHandlers {
  const { appendHistory, emit, notificationHook, powerGuard, stopTree, approvalGate } = core;

  // 当前 parked ask 在回收簿里的请求 id（answerPermission/denyPendingAsk 了
  // 结时出簿——正常答案不该在停止时被当作僵尸回收）。
  let parkedAskRequestId: string | null = null;
  let stopTreeAskSeq = 0;

  // A parked permission ask suspends the loop's gate (core does not race
  // canUseTool against the abort signal), so interrupt/detach must resolve it
  // as a deny or the run would hang forever. Denied → the loop sees the
  // already-aborted signal right after the gate and returns its aborted
  // terminal promptly.
  const denyPendingAsk = (): void => {
    // ω99-252 — the interrupted settle moves ABOVE the park check: an interrupt
    // while a FRONTEND dialog is in flight (onPermissionAsk pending, nothing
    // parked) must not leave the ask's evidence line as a phantom "still
    // waiting" marker either (会话终局形：interrupted). A hard crash before any
    // cleanup is exactly the standing line the morning observe reads.
    if (parkedAskSession !== null) {
      askLedger(buildPermissionSettledEntry(parkedAskSession, "interrupted", Date.now()), parkedAskSession);
      parkedAskSession = null;
    }
    // stop-tree：本次了结（无论 interrupt 还是别处复用）把回收簿里的登记
    // 一并出簿——已答/已拒的 ask 不再是「挂起请求」。
    if (parkedAskRequestId !== null) {
      stopTree.resolvePendingRequest(parkedAskRequestId);
      parkedAskRequestId = null;
    }
    const resolve = pendingResolve;
    if (resolve === null || core.pendingPermission === null) return;
    core.pendingPermission = null;
    pendingResolve = null;
    powerGuard.sync(core.busy && core.pendingPermission === null);
    resolve({ kind: "deny", reason: "interrupted" });
  };

  // Driver-level permission ask: park the question and suspend the gate until
  // answerPermission resolves it (the frontend-less path; the TUI passes
  // onPermissionAsk and never parks here).
  let pendingResolve: ((answer: AskAnswer) => void) | null = null;
  // ω99-248: #5 — the parked ask's PERSISTENT evidence (面一): parking appends
  // a permission_ask line to the session JSONL's M35 §2 generic lane (the 217
  // receipts' seam); resolving APPENDS a settle line — the ask line's bytes
  // never move (append-only). The record carries only core.sessionId/toolName/
  // summary/question/at — never input/env/keys (安全纪律); the full input
  // already rides the transcript's pre-dispatch tool-call message. Best-effort
  // like the 217 receipts: a failed persist must not break the ask seam. M24:
  // generic entries never reach state.messages/system prompt — zero cache cost.
  let askLedgerStore: import("@wudao-org/core").SessionStore | null | undefined;
  const askLedger = (entry: import("@wudao-org/core").SessionEntry, parkedSessionId?: string): void => {
    if (core.o.persistPermissionAsks === false) return; // the pet lane's isolation opt-out
    const sid = parkedSessionId ?? core.sessionId;
    if (askLedgerStore === undefined) {
      askLedgerStore = core.sessionStore ?? (core.o.workspaceRoot !== undefined
        ? createJsonlSessionStore(join(core.o.workspaceRoot, ".wudao", "sessions"))
        : null);
    }
    if (askLedgerStore === null) return; // in-memory driver (m58 posture) — nothing to persist
    askLedgerStore.appendEntry(sid, entry).catch(() => { /* ω99-248: best-effort — the UI ask already parked */ });
  };
  // Which session file the standing ask line landed in (the settle append must
  // answer THAT line even if the live id rotated while parked).
  let parkedAskSession: string | null = null;
  const askPermission = async (
    toolName: string,
    input: Record<string, unknown>,
    ctx?: { readonly sidecarReason?: string },
    /** M64-A: an explicit summary override (the peer-hold approval dialog —
     *  not a tool call, so core.o.summarize has nothing to say about it). */
    summaryOverride?: string,
  ): Promise<PermissionDecision> => {
    const summary = summaryOverride ?? core.o.summarize(toolName, input);
    // ω-4e: the asker digest when this ask is child-originated (undefined on
    // top-level asks — both ask paths below then behave byte-identically).
    const digest = askDigestPrefix();
    // M63-A: the waiting-for-input notification fires at the ask seam — both
    // the parked path and the frontend relay path.
    notificationHook("permission");
    // design 70 §3.2: the advisory ask-reviewer sits AFTER the whole
    // deterministic pipeline (this ask only fires because every rule fell
    // through to the human) and BEFORE the prompt renders — a decoration on
    // the ask, never a 6th permission layer. The live model is passed (no
    // captured client — a /model switch cannot strand a stale reviewer).
    // Fail-closed: undefined → both ask paths below render byte-identically.
    const review = await askReviewIntro(core.o.model, toolName, input, {
      receipt: (line) => appendHistory({ kind: "notice", text: line }),
    });
    // ω99-318: the visual-spoofing inspection — computed BEFORE the lane fork
    // so BOTH lanes (frontend callback + parked) carry the same payload; the
    // JSONL ask line above/below is five-field pinned and stays untouched.
    // Pure + capped (walk 64 strings / depth 4 / head+tail 2000cp windows /
    // 8-issue + 8-url caps) — zero hazard on the ask path. Reveal-not-block:
    // the answer semantics are byte-identical with or without this payload.
    const spoof = inspectToolInput(input);
    const askCtx = digest !== undefined || review !== undefined || spoof !== null
      ? {
          ...ctx,
          ...(digest !== undefined ? { askDigest: digest } : {}),
          ...(review !== undefined ? { askReview: review } : {}),
          ...(spoof !== null ? { spoof } : {}),
        }
      : ctx;
    // ω99-252: #2 — the evidence lane is lane-complete (车道全化): the ask line
    // lands BEFORE the lane fork — evidence is the FACT of asking («正在问»),
    // not a UI state. Whether the ask parks (frontend-less) or rides the
    // frontend's onPermissionAsk callback (the Ink prompt / the pet card / a
    // Slack relay), the session JSONL carries the same five-field line, so a
    // crash mid-dialog leaves the same morning evidence in every lane. Each
    // lane settles at its own closing seam: the parked lane at
    // answerPermission / denyPendingAsk; the callback lane right after the
    // awaited answer below (a frontend answer does NOT pass through
    // answerPermission — 侦察结论).
    parkedAskSession = core.sessionId;
    askLedger(buildPermissionAskEntry(core.sessionId, toolName, summary, Date.now()));
    if (core.o.onPermissionAsk) {
      const answer = await core.o.onPermissionAsk(toolName, summary, input, askCtx);
      // The callback lane's settle (ω99-252): the dialog resolved — append the
      // outcome line. A crash before this point leaves the standing ask line
      // (the morning evidence); an interrupt that already settled clears
      // parkedAskSession, so a LATE answer after it adds no second line.
      if (parkedAskSession !== null) {
        askLedger(buildPermissionSettledEntry(parkedAskSession, answer.kind, Date.now()), parkedAskSession);
        parkedAskSession = null;
      }
      // ω99-56: the approval gate's receipt — recorded from the SAME answer
      // the frontend records its own session rule from (askPermission is the
      // one seam both ask paths share), so the two can never drift.
      recordApprovalReceipt(approvalGate, answer, toolName, input);
      // ω99-70: this call is now human-settled — when this ask was an
      // escalation INSIDE core.o.canUseTool, the run gate's flip must not re-ask
      // the decision the human just made (identity-keyed per call).
      markHumanSettled(approvalGate, toolName, input);
      return askAnswerToDecision(answer);
    }
    return await new Promise<PermissionDecision>((resolve) => {
      const settingsFile = core.o.workspaceRoot !== undefined ? protectedSettingsFile(toolName, input) : undefined;
      // workspace-ux B2: the git-risk boundary judges from the LIVE agent
      // root (the tree the pending write would touch), not the boot root.
      const warning = core.o.workspaceRoot !== undefined ? gitRiskAskWarning(toolName, input, core.agentWorkspaceRoot) : undefined;
      const sidecar = ctx?.sidecarReason;
      core.pendingPermission = {
        toolName,
        summary,
        input,
        ...(settingsFile !== undefined ? { settingsFile } : {}),
        ...(warning !== undefined ? { warning } : {}),
        ...(sidecar !== undefined ? { sidecar } : {}),
        ...(digest !== undefined ? { askDigest: digest } : {}),
        ...(review !== undefined ? { askReview: review } : {}),
        ...(spoof !== null ? { spoof } : {}),
      };
      pendingResolve = (answer: AskAnswer): void => {
        recordApprovalReceipt(approvalGate, answer, toolName, input); // ω99-56
        markHumanSettled(approvalGate, toolName, input); // ω99-70 (per-call; see above)
        resolve(askAnswerToDecision(answer));
      };
      // ω99-248 — the ask's persistent evidence line already landed ABOVE the
      // lane fork (ω99-252); this lane's settle appends later at
      // answerPermission / denyPendingAsk — never a rewrite of the ask line.
      // stop-tree：停泊即入回收簿（memberId=根会话——parked 槽是 driver 的
      // 单槽面，子代理经共享 gate 发起的 ask 也停在这里；按根登记，
      // withdrawPending(root) 必然圈中）。正常了结（answerPermission）出簿；
      // interrupt 时由 withdrawPending 列出 → denyPendingAsk 统一 drain 成
      // reject（「停干净」：abort 后不留僵尸确认框）。
      parkedAskRequestId = `ask-${(stopTreeAskSeq += 1)}`;
      stopTree.registerPendingRequest(core.sessionId, parkedAskRequestId, "permission");
      // 夜移 028: the ask parks the run on a human — drop the power
      // assertion (debounced; a quick answer re-arms inside the window).
      powerGuard.sync(core.busy && core.pendingPermission === null);
      emit();
    });
  };

  // cc-plugins D2: the skill-injection decide — the SAME composition the run
  // gate below uses (the plan/init read-only whitelist when either is armed,
  // the frontend's mode rules via core.o.canUseTool, then the ask seam: the TUI's
  // prompt, a parked core.pendingPermission, or the web frontend's relay). An `a`
  // answer records a shell session rule through the normal
  // askRelay/applyAskAnswer path, so "first execution prompts, the rest of
  // the session remembers" is the PIPELINE's own behavior — this seam adds
  // no caching of its own.
  const decideSkillInjection = async (toolName: string, input: Record<string, unknown>): Promise<PermissionDecision> => {
    if (core.initRun || core.planRun) {
      const denied = planModeDenied(toolName);
      if (denied) return denied;
    }
    if (core.o.canUseTool) {
      const d = await core.o.canUseTool(toolName, input);
      if (d && typeof d !== "string") return d;
    }
    return askPermission(toolName, input);
  };

  // Permission gate: mode-style rules (opts.canUseTool) run first and
  // short-circuit on allow/deny; only ask-shaped decisions reach the ask.
  // M37 §1: in plan mode the read-only whitelist runs BEFORE everything —
  // an out-of-whitelist call never reaches the ask.
  const runPermissionGate = (plan: boolean): LoopOptions["canUseTool"] => async (toolName, input) => {
    // M55 §A1: an /init run shares the plan-mode read-only whitelist (the
    // draft flow never writes — the harness writes AFTER confirmation).
    if (plan || core.initRun) {
      const denied = planModeDenied(toolName);
      if (denied) return denied;
    }
    // ω99-56 — the file-edits approval gate (deslop). While armed, an
    // edit-class call WITHOUT a receipt for this exact tool+path never
    // silently passes: the frontend gate still runs first (its deny and
    // ask outcomes stand — narrowing composes, and auto-mode's sidecar
    // path is consulted exactly as before), but its silent ALLOWS flip
    // to the human ask. A recorded receipt (the `a`/`p` answer's
    // path-scoped session rule) falls through to the normal path below,
    // where the pipeline's own session layer honors it — no re-ask.
    // Subagent children use the frontend's subagent gate, not this run
    // gate: v1 covers the main line (the deslop skill says so too).
    // ω99-70 — the flip targets SILENT allows only: an ask resolved
    // INSIDE core.o.canUseTool (the TUI's sidecar escalation routes through
    // driver.ask → this askPermission) marked the call human-settled;
    // the human's own allow stands instead of being re-asked.
    if (approvalGate.armed && approvalGatedCall(toolName) && !approvalReceiptMatches(approvalGate.receipts, toolName, input)) {
      if (core.o.canUseTool) {
        const d = await core.o.canUseTool(toolName, input);
        if (d && typeof d !== "string" && d.behavior === "deny") return d;
        if (d && typeof d !== "string" && d.behavior === "allow" && humanSettledThisCall(approvalGate, input)) return d;
      }
      return askPermission(toolName, input);
    }
    if (core.o.canUseTool) {
      const d = await core.o.canUseTool(toolName, input);
      if (d && typeof d !== "string") return d;
    }
    return askPermission(toolName, input);
  };

  const answerPermission = (allow: boolean, reason?: string, scope?: "session" | "always"): boolean => {
    const resolve = pendingResolve;
    if (resolve === null || core.pendingPermission === null) return false;
    const toolName = core.pendingPermission.toolName;
    const input = core.pendingPermission.input;
    // 0.3.14 #1: the web lane's scope — `a`/`p` synthesize the same answers
    // the local menus do; applyAskAnswer owns the protected-write
    // degradation centrally (allow-once, no rule).
    const answer: AskAnswer = !allow
      ? { kind: "deny", ...(reason !== undefined ? { reason } : {}) }
      : scope === "session"
        ? { kind: "session" }
        : scope === "always"
          ? { kind: "always" }
          : { kind: "allow" };
    // ω99-248 — the answer APPENDS the settle line (同意/拒绝——never a
    // rewrite of the ask line; the record's evidence loop closes here).
    if (parkedAskSession !== null) {
      askLedger(buildPermissionSettledEntry(parkedAskSession, answer.kind, Date.now()), parkedAskSession);
      parkedAskSession = null;
    }
    // stop-tree：人已答——回收簿出簿（正常了结的 ask 不是僵尸）。
    if (parkedAskRequestId !== null) {
      stopTree.resolvePendingRequest(parkedAskRequestId);
      parkedAskRequestId = null;
    }
    core.pendingPermission = null;
    pendingResolve = null;
    // 夜移 028: the human answered — work resumes, re-arm the assertion.
    powerGuard.sync(core.busy && core.pendingPermission === null);
    emit();
    if (allow && core.o.onAskRule !== undefined) {
      const { sessionRule, persistentRule } = applyAskAnswer(answer, toolName, input);
      // 夜移 009: exactly ONE dispatch per answer. `always` rides the
      // persist=true call alone — the sink's recordAskRules records the
      // session copy from it (a second (rule,false) dispatch would
      // double-record AND double-notify once sinks grew receipts).
      if (persistentRule !== null) core.o.onAskRule(persistentRule, true);
      else if (sessionRule !== null) core.o.onAskRule(sessionRule, false);
    }
    resolve(answer);
    return true;
  };

  // M55 §B8: /permissions — view / add / remove the settings.json
  // permission rules. The write rides the existing hot-reload (the
  // watcher re-reads on mtime); rules touching the settings-file immunity
  // layer are refused inside the command (hard rule).
  const permissionsCommand = (cmd: PermissionsCmd): SubmitOutcome => {
    if (core.o.workspaceRoot === undefined) {
      appendHistory({ kind: "notice", text: "（permissions 不可用——无工作区）" }); // ω99-166d-ii: #24（括号 notice 族中文化）
      return "notice";
    }
    void runPermissionsCommand({ workspaceRoot: core.o.workspaceRoot, args: cmd.args })
      .then((text) => appendHistory({ kind: "notice", text }))
      .catch((err) => {
        appendHistory({ kind: "notice", text: `⚠️ permissions 命令失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #24 failed 回执中文化（command→命令；permissions token 保留 ASCII；err 三元原样）。
      });
    return "notice";
  };


  return {
    askPermission, decideSkillInjection, denyPendingAsk, answerPermission,
    runPermissionGate, permissionsCommand,
  };
}
