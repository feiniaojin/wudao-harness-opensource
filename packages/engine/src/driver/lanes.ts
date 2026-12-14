// 内核架构弧 P3 T3.4 —— 车道装配与状态族（自 agent-driver.ts 纯搬家）：
// /btw 侧问车道、五胞胎空闲缝（cron/peer/monitor/childMail/detach）+
// companion 车道（认定门/让位/pulse 缝）、空闲 microcompact 计时器、
// steering take（run 内轮界排空）、/goal /mission /wish /pulse /journal
// /schedule /loop 命令面、goal/loop/goalRuntime 控制器装配与
// sideQuestion/recap 方法。约定同前几块：零模块级可变状态，族私有状态
// （sideTurns/sideLane/quotaWakeRearms/lastSettleAt）住 buildLanes 闭包，
// 工厂级状态经 LanesCore 活视图读写同一闭包变量；函数体逐字搬。
// 分层门纪律：不直连 types.ts / contract.ts / repl.ts / repl-commands.ts /
// tools.ts / quota-park.ts / session-recap.ts / log.ts（均在 agent-driver
// 既有环上）——类型本地镜像；值面（quotaWakePrompt/quotaWakeOf/
// truncate/companion 三件）经 core.laneIo 袋注入或安全直连。
import { companionPort } from "../ports/companion-port.js";
import {
  LANE_COMMAND_FACES, STEERING_DRAIN_TABLE,
  decideCommandFace, decideCronDrain, decideIdleSeamHold, decideMicrocompactGate, decideQuotaWake,
  type MachineSteeringLane, type MicrocompactOpportunity,
} from "./lane-verdicts.js";
import type { AgentMessage, ModelClient } from "@wudao-org/core";
import { createJsonlSessionStore, estimateTokens, toModelToolDefinition, microcompact, compactionRetentionFor, planCompaction, resolveCompactionThresholdTokens, classifyCacheClock, compactionOpportunity, shouldTrustUsage, usagePrefixFingerprint } from "@wudao-org/core";
import type { SideQuestionRunResult, SideQuestionResult } from "../services/side-question.js";
import { join } from "node:path";
import { createStatusPoll, createIdleSeam } from "./idle-seam.js";
import { createDetachLane } from "./detach-lane.js";
import { createGoalController, buildEvaluatorModel, parseGoalCommand } from "../services/goal.js";
import { createGoalRuntime } from "../services/goal-runtime.js";
import { createLoopController } from "../commands/loop.js";
import { runSideQuestion } from "../services/side-question.js";
import { parseMissionCommand } from "../services/mission.js";
import { runWishCommand } from "../commands/wish.js";
import { runJournalCommand } from "../commands/journal.js";

import { recordUsage } from "../commands/cost.js";

type SubmitOutcome = "started" | "steered" | "notice" | "noop" | "cleared" | "frontend";
type BtwCmd = { readonly kind: "btw"; readonly question: string };
type GoalCmd = { readonly kind: "goal"; readonly args: string };
type MissionCmd = { readonly kind: "mission"; readonly args: string };
type WishCmd = { readonly kind: "wish"; readonly args: string };
type PulseCmd = { readonly kind: "pulse"; readonly args: string };
type JournalCmd = { readonly kind: "journal"; readonly args: string };
type ScheduleCmd = { readonly kind: "schedule"; readonly args: string };
type LoopCmd = { readonly kind: "loop"; readonly args: string };
/** session-recap.ts RecapPayload 的宽松镜像（环纪律）。 */
type RecapPayloadMirror = { readonly [k: string]: unknown };

/** 既有环上模块的值面经 laneIo 袋注入（agent-driver 本就 import 它们）。 */
export interface LanesIo {
  readonly QUOTA_PARK_REARM_CAP: number;
  readonly QUOTA_PARK_REARM_MS: number;
  readonly quotaWakeOf: (text: string) => string | undefined;
  readonly quotaWakePrompt: (id: string) => string;
  readonly truncate: (text: string, cap: number) => string;
  readonly parseScheduleCommand: (args: string) => { readonly kind: string; readonly [k: string]: unknown };
  readonly createCompanionTurnGate: () => any;
  readonly createCompanionYieldDecision: (opts: any) => any;
  readonly CRON_POLL_MS: number;
  readonly BG_STATUS_POLL_MS: number;
  readonly RECAP_MIN_NEW_MESSAGES: number;
  readonly RECAP_QUERY_SOURCE: string;
  readonly buildRecapRequest: (entries: any) => any;
  readonly composeRecapStats: (entries: any) => any;
  readonly countNewMessages: (entries: any) => number;
  readonly sanitizeRecap: (raw: string) => any;
}

/** 车道族的核心缝：driver 工厂闭包变量的活视图。 */
export interface LanesCore {
  get o(): Record<string, any>;
  get sessionId(): string;
  get state(): any;
  get busy(): boolean;
  get interrupted(): boolean;
  get compactionAbort(): { readonly signal: AbortSignal } | null;
  get active(): boolean;
  get disposed(): boolean;
  get queued(): readonly string[];
  set queued(v: readonly string[]);
  readonly queueRef: { current: string[] };
  readonly systemSteerQueue: string[];
  readonly metaNotes: { text: string; source: string }[];
  get modelLive(): { provider?: string; model?: string; effort?: string };
  get lastPromptTokens(): number | undefined;
  set lastPromptTokens(v: number | undefined);
  get lastUsageFingerprint(): string | undefined;
  set lastUsageFingerprint(v: string | undefined);
  get ctxUnknown(): boolean;
  set ctxUnknown(v: boolean);
  get startRun(): (text: string, plan: boolean) => void;
  get routedSubmit(): (text: string, opts?: Record<string, unknown>) => unknown;
  get sessionIdle(): () => boolean;
  get driverObj(): { interrupt(): void };
  get continueParkedSession(): ((id: string) => Promise<{ readonly started: boolean }>) | undefined;
  readonly goalRuntimeRef: { current?: any };
  get usageTotals(): any;
  set usageTotals(v: any);
  readonly appendHistory: (...entries: any[]) => void;
  get sessionStore(): { appendEntry(id: string, entry: unknown): Promise<void> } | undefined;
  get history(): any[];
  get submitCore(): (text: string, plan: boolean) => unknown;
  readonly emit: () => void;
  readonly laneIo: LanesIo;
  /** dispose 清理缝（idle microcompact 定时器经此收口——变量不跨文件）。 */
}

export interface LanesHandlers {
  /** 装配完（driver 侧 destructure 之后）再点火——原构造序原样保留；
   *  构建期 seam 即 start 会在 driver 的 bgPoll 解构前触发 emit（TDZ）。 */
  readonly startLanes: () => void;
  readonly resetSideTurns: () => void;
  /** run 收束刷新空闲清理锚（原 driver settle 的 lastSettleAt 写点收口）。 */
  readonly touchLastSettle: () => void;
  readonly enqueueSideQuestion: (question: string) => Promise<unknown>;
  readonly bgPoll: { start(): void; stop(): void; get(): any };
  readonly cronSeam: { start(): void; stop(): void };
  readonly peerSeam: { start(): void; stop(): void };
  readonly monitorSeam: { start(): void; stop(): void };
  readonly childMailSeam: { start(): void; stop(): void };
  readonly detachSeam: { start(): void; stop(): void };
  readonly companionSeam: { start(): void; stop(): void };
  readonly detachLane: any;
  readonly companionTurnGate: any;
  readonly companionYield: any;
  readonly drainCronInjection: () => string | undefined;
  readonly makeSteeringTake: () => () => string | undefined;
  /** 调研引入弧 R3：steering 队列的非破坏性用户队首窥视（loop 出口边界
   *  规则的来源缝）。 */
  readonly makeSteeringPeek: () => () => { text: string; source: "user" | "machine" } | undefined;
  readonly stopIdleCompactTimer: () => void;
  readonly goalController: any;
  readonly loopController: any;
  readonly goalRuntime: any;
  readonly btwCommand: (cmd: BtwCmd) => SubmitOutcome;
  readonly goalCommand: (cmd: GoalCmd) => SubmitOutcome;
  readonly missionCommand: (cmd: MissionCmd) => SubmitOutcome;
  readonly wishCommand: (cmd: WishCmd) => SubmitOutcome;
  readonly pulseCommand: (cmd: PulseCmd) => SubmitOutcome;
  readonly journalCommand: (cmd: JournalCmd) => SubmitOutcome;
  readonly scheduleCommand: (cmd: ScheduleCmd) => SubmitOutcome;
  readonly loopCommand: (cmd: LoopCmd) => SubmitOutcome;
  readonly sideQuestionFn: (id: string, text: string) => Promise<SideQuestionResult>;
  readonly recapFn: (id: string, sinceMark: number, sinceTs?: number) => Promise<any>;
}

export function buildLanes(core: LanesCore): LanesHandlers {
  const { appendHistory, emit, queueRef } = core;
  const {
    QUOTA_PARK_REARM_CAP, QUOTA_PARK_REARM_MS, quotaWakeOf, quotaWakePrompt, truncate,
    parseScheduleCommand, createCompanionTurnGate, createCompanionYieldDecision,
    CRON_POLL_MS, BG_STATUS_POLL_MS,
    RECAP_MIN_NEW_MESSAGES, RECAP_QUERY_SOURCE, buildRecapRequest, composeRecapStats, countNewMessages, sanitizeRecap,
  } = core.laneIo;
  // ω99-316 (/btw 侧问): the side lane's accumulated transcript — each side
  // round re-clones the LATEST main projection and appends these prior side
  // turns after it (per-round re-clone: the side lane always sees the
  // freshest main context). Reset with the session (setSessionId) — side
  // turns are session-scoped, never persisted, never main-visible.
  let sideTurns: AgentMessage[] = [];
  // Side runs serialize on this chain — two concurrent /btw submissions must
  // not interleave their snapshots (each still clones the main core.state at ITS
  // submit time; the chain only orders the detached loops themselves).
  let sideLane: Promise<unknown> = Promise.resolve();
  const enqueueSideQuestion = (question: string): Promise<SideQuestionRunResult> => {
    // Atomic MAIN snapshot at submit time — the honest edge: a mid-run answer
    // being streamed (assistant pushed, tool results pending) is sanitized
    // OUT of the projection, never half-included.
    const systemPrompt = core.state.systemPrompt;
    const messages = [...core.state.messages];
    const tools = [...core.state.tools];
    const model = core.o.model;
    const effort = core.modelLive.effort;
    const start = (): Promise<SideQuestionRunResult> =>
      // priorTurns read at RUN START (the chain serializes: every earlier
      // round's turns have landed by then) — NOT at enqueue, so a core.queued
      // follow-up still sees the round that preceded it.
      runSideQuestion({
        question,
        systemPrompt,
        messages,
        priorTurns: [...sideTurns],
        tools,
        model,
        ...(effort !== undefined && effort !== "" ? { reasoningEffort: effort } : {}),
      });
    const p = sideLane.then(start, start);
    // Land this round's turns INSIDE the chain (before the promise the
    // caller awaits resolves) — the next core.queued round's priorTurns read at
    // start is therefore monotonic.
    const run = p.then((result) => {
      sideTurns = [...sideTurns, ...result.turns];
      return result;
    });
    sideLane = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  // M30: bg-count polling — the registry exposes no change notification, so
  // status() is re-aggregated on an interval (emit only on change).
  // M49 §4 注：taint 追踪器留在 agent-driver（startRun 事件面使用——本块
  // 仅迁 bgPoll 起算面，注释随原文归位）。
  // M30: bg-count polling — the registry exposes no change notification, so
  // status() is re-aggregated on an interval (emit only on change). The
  // status-poll twin of the idle seams (idle-seam.ts); get() is the old
  // closure core.state's getStatus face.
  const bgPoll = createStatusPoll({
    intervalMs: BG_STATUS_POLL_MS,
    armable: () => core.o.agentsRegistry !== undefined,
    sample: () => {
      if (core.o.agentsRegistry === undefined) return undefined;
      const all = core.o.agentsRegistry.status();
      return {
        active: all.filter((s: { status: string }) => s.status === "queued" || s.status === "running").length,
        spawned: all.length,
      };
    },
    onChange: () => emit(),
  });

  // The idle-seam family (idle-seam.ts): the five same-shaped poll lanes —
  // cron (M61 §1), peer (M64-A §A), monitor (ω-4a), childMail (ω99-57), and
  // the δ detach lane below — share ONE factory (held predicate, drain
  // source, landed handler, unref'd timer). The shared hold predicate is the
  // ω99-45 compaction hold exactly: a run, an interrupt, a compaction, an
  // inactive frontend, or dispose parks every seam. 拆分运动（弧 δ 顺带件）：
  // 五胞胎外提为一家，逐字节同行为（各缝的 notice 文案/drain 源原样参数化）。
  // 调研 139 E19：五旗 OR 判定改走 lane-verdicts.ts 的 32 行决策表（转录
  // 等价由 tests/lane-verdicts.test.ts 全叉积钉死）；probe 序保持原短路序。
  const idleHeld = (): boolean =>
    decideIdleSeamHold({
      busy: core.busy,
      interrupted: core.interrupted,
      compacting: core.compactionAbort !== null,
      inactive: !core.active,
      disposed: core.disposed,
    }) === "hold";
  // M61 §1: the fire-on-idle seam. A scheduled task that armed while the
  // session was idle (no run to drain it) starts its run HERE — one fire,
  // never once per missed occurrence (the runtime dedupes by task). The
  // runtime's own tick (15s) decides due-ness; this poll only drains what is
  // already armed.
  // 113-B3 — quota park behavior: the cron wake decoder + the wake handler.
  // A model call that throws the typed QuotaParkError ends the run PARKED
  // (the error arm below): the session JSONL gets one quota_park attribution
  // row (M35 §2 generic lane — never model-visible, M24 前缀零影响), the user
  // gets one Chinese notice carrying the reset moment, and a one-shot `at`
  // task is registered on the scheduler at resetAt+30s whose prompt is a
  // machine marker the drain seams below decode back into "continue THAT
  // session" (continueSession 断口续跑 — 既有暖前缀重放，无需特化). If the
  // process exits before the wake, the scheduler's durable store + startup
  // tick + foreign-task adoption fire the same marker into whatever process
  // is live then — the parked session resumes there. (The core.state slots above:
  // quotaParks / parked / core.continueParkedSession.)
  // 113-B3: refused-wake re-arms per parked id (bounded; see handleQuotaWake)。
  const quotaWakeRearms = new Map<string, number>();
  const handleQuotaWake = (id: string): void => {
    void (async () => {
      const outcome = await core.continueParkedSession?.(id).catch(() => undefined);
      // 调研 139 E19：三分支改走 lane-verdicts.ts 决策表（started 恒先于
      // overCap 判——续跑成功绝不重排；重排计数含本回合，与原 ++ 后比对同序）。
      const rearms = (quotaWakeRearms.get(id) ?? 0) + 1;
      const verdict = decideQuotaWake({ started: outcome?.started === true, overCap: rearms > QUOTA_PARK_REARM_CAP });
      if (verdict === "consumed") {
        quotaWakeRearms.delete(id);
        return;
      }
      if (verdict === "halt") {
        appendHistory({ kind: "notice", text: `⚠️ 配额唤醒多次无法续跑（已重试 ${QUOTA_PARK_REARM_CAP} 次）——已停止自动重试，请在配额恢复后手动继续该会话` });
        emit();
        return;
      }
      // The wake was consumed (the one-shot self-deleted on take) but the
      // resume was refused — core.busy / a compaction window / an unreadable
      // session. Losing it would strand the parked session forever: re-arm a
      // short one-shot (+2min) so the wake retries, with an honest notice.
      // BOUNDED (≤5 re-arms per id): a resume that keeps failing is telling
      // us something — stop the churn and say so (the tail-anchored decode
      // makes a marker hijack rare; this cap makes it harmless).
      quotaWakeRearms.set(id, rearms);
      appendHistory({ kind: "notice", text: `⏰ 配额唤醒暂不可续（会话忙或不可读）——${Math.round(QUOTA_PARK_REARM_MS / 60_000)} 分钟后自动重试` });
      try {
        await core.o.cron?.createTask({ prompt: quotaWakePrompt(id), schedule: { type: "at", at: Date.now() + QUOTA_PARK_REARM_MS } });
      } catch {
        appendHistory({ kind: "notice", text: "⚠️ 配额唤醒重排失败——请在配额恢复后手动继续该会话" });
      }
      emit();
    })();
  };
  /** The cron drain wrapper every seam uses: ordinary scheduled injections
   *  pass through; a quota-wake marker is consumed HERE (continueSession on
   *  the parked session) and returns undefined — never a steer, never a
   *  core.startRun prompt (the marker must never reach the model). */
  const drainCronInjection = (): string | undefined => {
    const scheduled = core.o.cron?.takeInjection();
    // 调研 139 E19：三态判定改走 lane-verdicts.ts 决策表；quotaWakeOf 的
    // 探测序保持原样（仅在取到注入时解码一次）。
    const wake = scheduled === undefined ? undefined : quotaWakeOf(scheduled);
    const verdict = decideCronDrain({ present: scheduled !== undefined, isWake: wake !== undefined });
    if (verdict === "steer") return scheduled;
    if (verdict === "wake-consumed") {
      handleQuotaWake(wake as string);
      return undefined;
    }
    return undefined;
  };
  const cronSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => core.o.cron !== undefined,
    drain: () => drainCronInjection(),
    landed: (scheduled: string) => {
      appendHistory({ kind: "notice", text: `⏰ ${truncate(scheduled, 80)}` });
      core.startRun(scheduled, false);
    },
  });
  // M64-A §A: the peer-delivery idle seam — same track as cron (空闲即新开
  // turn). Accepted messages drain through the steering lane mid-run; when
  // the frontend is idle this poll starts the fresh turn.
  const peerSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => core.o.peer !== undefined && core.o.peer.refusal === undefined,
    drain: () => core.o.peer?.takeInjection(),
    landed: (delivered: string) => {
      appendHistory({ kind: "notice", text: `📬 ${truncate(delivered.split("\n")[0] ?? "", 80)}` });
      core.startRun(delivered, false);
    },
  });
  // ω-4a: the monitor-event idle seam — same track as cron/peer (空闲即新开
  // turn). Events drain through the steering lane mid-run; when the frontend
  // is idle this poll starts the fresh turn. The guard deliberately does NOT
  // use core.sessionIdle() — pending monitor events are this seam's own work
  // (draining them is its purpose), so a full isIdle gate would never open.
  const monitorSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => core.o.monitor !== undefined && core.o.monitor.refusal === undefined,
    drain: () => core.o.monitor?.takeInjection(),
    landed: (watched: string) => {
      appendHistory({ kind: "notice", text: `👁 ${truncate(watched.split("\n")[0] ?? "", 80)}` });
      core.startRun(watched, false);
    },
  });
  // ω99-57: the child-mail idle seam — same track as cron/peer/monitor (空闲
  // 即新开 turn). A background child's message sent while the frontend is
  // idle starts the fresh turn here (an awaited foreground child never needs
  // it: its messages drain inside the parent's open run). First line of the
  // formatted text is the human notice.
  const childMailSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => core.o.childMail !== undefined,
    drain: () => core.o.childMail?.take(),
    landed: (childMailText: string) => {
      appendHistory({ kind: "notice", text: `📨 ${truncate(childMailText.split("\n")[0] ?? "", 80)}` });
      core.startRun(childMailText, false);
    },
  });

  // 弧 δ — the detach lane (session-scoped; rationale: detach-lane.ts).
  const detachLane = createDetachLane({
    onNotice: (text: string) => { appendHistory({ kind: "notice", text }); emit(); },
    onChange: () => emit(),
  });
  const detachSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => true,
    drain: () => detachLane.takeInjection(),
    landed: (landed: string) => {
      appendHistory({ kind: "notice", text: `🔄 ${truncate(landed.split("\n")[0] ?? "", 80)}` });
      core.startRun(landed, false);
    },
  });

  // M-Pulse/M-Companion Plan3 T6 — the companion pulse's idle seam: the same
  // track as cron/peer/monitor (空闲即新开 turn), declared LAST (lowest
  // priority — its poll only lands when it holds the pulse). Absent seam →
  // zero surface (no frontend passes it yet; default behavior byte-identical).
  // Plan8 T3（补 Plan 3 遗留）—— driver 路径的 companion turn 三件套装配：
  //   ① 认定门：seam landed 位 park（directive 格式才收，fail-closed），run
  //      IIFE 位 claim（本轮文本 === 队列头——人类插队文本不等于头 → 不认，
  //      防误标；认轮不误认：用户轮 settle 只认 idle 起的轮，永不吃 steer）；
  //   ② 工具面：claim 命中的轮把 core.state.tools 换成 COMPANION_TURN_TOOL_NAMES
  //      只读白名单（与 repl 路径同一过滤函数——保序成员筛选），run finally
  //      位恢复全量（三路径：正常/中断/出错都到达，早于一切 settle 读者）；
  //   ③ 让位：companion 轮在途 + 用户 submit → 一次闩中断该 run（沿 repl
  //      范式；中断面 = interrupt() 即 Esc 同型全套——挂起 ask 的 deny、
  //      stop-tree、流抢占全走正路）。
  const companionTurnGate = createCompanionTurnGate();
  const companionYield = createCompanionYieldDecision({
    gate: companionTurnGate,
    isRunInFlight: () => core.busy,
    // 中断面注入 core.driverObj.interrupt（TDZ 惰性引用——maybeYield 只在 submit
    // 时到达，构造期早已完成；resetSessionKeepId 同款先例）。
    abortRun: () => core.driverObj.interrupt(),
    onYield: () => { appendHistory({ kind: "notice", text: "💓 已让位：用户输入中断陪伴轮" }); emit(); },
  });
  const companionSeam = createIdleSeam({
    intervalMs: CRON_POLL_MS,
    held: idleHeld,
    armable: () => core.o.companion !== undefined,
    drain: () => core.o.companion?.takeInjection(),
    landed: (pulse: string) => {
      // Plan8.6 —— 念头不进对话面（用户令 09-11「小精灵的念头不应该输出给我，
      // 我只关心它最终形成的东西」）：此前这里把 directive 首行
      //（`[脉搏·显化] 你心里有个念头在长大：`）当通知行印出来，等于把内心独白
      // 塞进用户视野。念头照旧落盘（pulse-thoughts/journal 四面可复盘），
      // 对话面只出它真正做出来的东西（回答/行为）。
      // Plan8 T3：park 后起轮——本 run 的 IIFE claim 命中即换只读白名单面
      //（repl 的 park+程序化提交范式，落在 seam landed+core.startRun 这对缝上）。
      // 非 directive 格式的 pulse 被 park 拒收 → claim 不命中 → 全量面
      //（fail-closed：过滤只认停泊过的 directive，不猜）。
      companionTurnGate.park(pulse);
      core.startRun(pulse, false);
    },
  });

  // 123-5 — 空闲清理的锚：上次 run 收束时刻（settle 刷新；空闲计时从此起算）。
  let lastSettleAt = Date.now();
  /** 123-5 — idle microcompact 的空闲门槛（zcode 同值 60min）。 */
  const IDLE_MICROCOMPACT_AFTER_MS = 60 * 60_000;
  // Plan8 T5（T3 遗留 timer 泄漏修）— the idle microcompact timer was born in
  // a bare block and never cleared: dispose() couldn't see it, so every
  // driver teardown leaked a live 1s interval (the five idle seams all die
  // at dispose; this cousin now does too — same teardown discipline, the
  // interval is unref'd so it never keeps the process alive, but a leaked
  // timer still fires user faces on a core.disposed driver forever).
  let idleCompactTimer: ReturnType<typeof setInterval> | null = null;
  // 123-5（zcode off-peak 家族同源思想引进）— the idle microcompact pass:
  // 空闲 ≥60 分钟时对旧工具结果跑 tier-0/1 清理（纯变换零 LLM）——用户
  // 永远不为「清理旧上下文」等待：等待发生在他们离开的时候。不走五胞胎
  // seam（它们的 armable 只在 start 时评估一次——时间依赖的门永不开），
  // 自持 unref'd 定时器同纪律：poll 内查 held/kill switch/门槛，变化才
  // 有回执，无变化零噪音，landed 不开 run（维护不是输入）。压缩仍在请求
  // 路径上有自己的阈值线——这里是旁路免费档。
  // dispose 清理缝：idle microcompact 定时器经 stopIdleCompactTimer 收口。
  let idleCompactClear: (() => void) | undefined;
  {
    const timer = setInterval(() => {
      // 调研 139 E19：入口门（原首段四个早退 return + 60 分钟线/时机臂）改走
      // lane-verdicts.ts 的 48 行决策表。输入探针保持原短路序；时机解析只在
      // 「原代码会到达该臂」时执行（occupied/kill/empty/过线任一为真时
      // compactionOpportunity 等零调用——与原早退路径逐字节等价）。
      const occupied = idleHeld() || !core.sessionIdle();
      const killSwitch = process.env.WUDAO_DISABLE_IDLE_MICROCOMPACT === "1";
      const emptyMessages = core.state.messages.length === 0;
      const idleOverHour = Date.now() - lastSettleAt >= IDLE_MICROCOMPACT_AFTER_MS;
      // 调研引入弧 B2（2026-10 spec research-import，deepagents TTL 窗口 ×
      // nanobot 报告用量）：60 分钟门槛之前先问缓存感知时机——
      // compactionOpportunity 内部先走 thresholdDecision（B1 用量驱动触发
      // 面），再把 cache-clock 分类耦合进来：用量过线（usage_over，量到了
      // 该压——反正下一 run 轮顶 loop 会做同样的免费层清理，此刻做用户零
      // 等待）或时钟入将逝窗口且用量过软线（cache_dying，此刻改写历史的
      // 边际成本最低——回来反正要付全量重算）时，提前做同一趟 tier-0/1
      // 纯清理。保守性（「默认行为不变，仅当新判断更积极才提前压缩」）：
      // 旧 60 分钟臂原样保留；新臂的一切缺省面（无窗口知识 / 时钟 warm /
      // 读不到钟 age_unknown / 未过软线）都 skip——字节等于现状。
      let threshold: number | undefined;
      let opportunity: MicrocompactOpportunity = "none";
      if (!occupied && !killSwitch && !emptyMessages && !idleOverHour) {
        const windowTokens = core.o.compaction?.contextWindowTokens;
        if (windowTokens !== undefined && windowTokens > 0) { // 无窗口知识 → 时机=none（现状）
          threshold = resolveCompactionThresholdTokens({
            windowTokens,
            thresholdRatio: core.o.compaction?.thresholdRatio,
            headroomTokens: core.o.compaction?.headroomTokens,
            outputReserveTokens: core.o.compaction?.outputReserveTokens,
          });
          // 弧 B1 第二触点就位：报告值采信 = 指纹比对（报告时刻快照 vs 决策
          // 时刻当前前缀）。指纹不等（会话在报告后又长了）或快照缺席时退回
          // 估算值 —— thresholdDecision 的 fallback 语义，行为不回退。
          const decision = compactionOpportunity(
            // 会话内空闲时钟：无台账身份可比（无换模型证据 → idle 车道），
            // lastSettleAt 即「上次缓存承载请求」时刻（123-5 锚）。
            classifyCacheClock(Date.now(), lastSettleAt, undefined, undefined),
            {
              // 弧 B1：报告值采信（指纹相等）才 trusted —— 否则估算说了算。
              trusted: core.lastPromptTokens !== undefined
                && shouldTrustUsage(core.lastPromptTokens, core.lastUsageFingerprint, usagePrefixFingerprint(core.state.messages, core.state.messages.length)),
              estimatedTokens: estimateTokens(core.state.systemPrompt, core.state.tools.map(toModelToolDefinition), core.state.messages),
              ...(core.lastPromptTokens !== undefined ? { reportedTokens: core.lastPromptTokens } : {}),
            },
            threshold,
            // 软线取 0.8×触发线：may_be_cold 不是 expired——国产模型无文档
            // TTL，「可能已冷」仍可能在暖；软线贴近触发线，只在「马上就要
            // 压」的水位赌将逝窗口。M24 缓存声明：此臂改写历史的代价上限
            // = 下次请求一次冷读，换来 aged 结果提前让位 + 用户零等待。
            { softThresholdTokens: Math.floor(threshold * 0.8) },
          );
          // 判定序保证 compactNow=true 时 reason ∈ {usage_over, cache_dying}；
          // 显式排除 "no" 仅为类型收窄（防御直接构造的 classification）。
          if (decision.compactNow) {
            opportunity = decision.reason === "no" ? "none" : decision.reason;
          }
        }
      }
      const gate = decideMicrocompactGate({ occupied, killSwitch, emptyMessages, idleOverHour, opportunity });
      if (!gate.proceed) return;
      const opportunityReason = gate.reason;
      const toolDefs = core.state.tools.map(toModelToolDefinition);
      const before = estimateTokens(core.state.systemPrompt, toolDefs, core.state.messages);
      // KV 缓存弧（2026-11-07）：与 loop 的 tier-1 同一条纪律——桩化保前段，
      // 改写点之后的缓存才不会从第一个桩字节起全灭。预算同源（planCompaction）。
      const compacted = microcompact(core.state.messages, {
        retention: compactionRetentionFor(core.o.tools),
        headKeep: planCompaction(core.state.messages, {
          targetTokens: threshold ?? estimateTokens(core.state.systemPrompt, toolDefs, core.state.messages),
          ...(core.o.compaction?.keepRecent !== undefined ? { keepRecent: core.o.compaction.keepRecent } : {}),
        }).headKeep,
      });
      if (compacted.length === core.state.messages.length && compacted.every((m, i) => m === core.state.messages[i])) {
        lastSettleAt = Date.now(); // nothing aged past the bar — quiet, re-arm the window
        return;
      }
      core.state.messages = compacted;
      // 前缀账本声明戳（评审修 3）：空闲 microcompact 改写消息中段——下一
      // 主车道调用声明 compaction（tier-1 同族语义）。
      core.o.prefixLedger?.declare("compaction");
      const after = estimateTokens(core.state.systemPrompt, toolDefs, core.state.messages);
      core.ctxUnknown = true;
      emit();
      appendHistory({
        kind: "notice",
        text: `♻️ 空闲清理：你离开期间清掉了过期的旧工具结果（~${before.toLocaleString("en-US")} → ~${after.toLocaleString("en-US")} tokens）——上下文更轻，无需等待${
          opportunityReason === undefined
            ? ""
            : opportunityReason === "cache_dying"
              ? "（提前触发：缓存正处重建窗口，此刻整理最省）"
              : "（提前触发：用量已过压缩线，先清过期结果再继续）"
        }`,
      });
      lastSettleAt = Date.now(); // re-arm: another hour of quiet before the next pass
    }, CRON_POLL_MS);
    // 内核架构弧 P3：dispose 清理经 stopIdleCompactTimer 收口（变量不跨文件）。
    idleCompactClear = () => clearInterval(timer);
    timer.unref?.();
  }

  // 内核架构弧 P3 T3.2 —— 权限管线族外提至 driver/permission.ts（纯搬家：

  // The steering seam: mid-run submits ride this take() into the loop,
  // which drains it before every model call and appends each text as a
  // plain user message (next generation sees it). A steer that lands after
  // the final model call's drain is still in the queue at run end → the
  // finally seam below auto-starts it as a fresh run (M14 fallback).
  const take = (): string | undefined => {
    const next = core.queueRef.current.shift();
    if (next !== undefined) {
      core.queued = [...queueRef.current];
      core.emit();
      return next;
    }
    // 调研 139 E19：七级 if-return ladder 改走 lane-verdicts.ts 的
    // STEERING_DRAIN_TABLE（表序即优先序）。机器车道按表序惰性 drain——
    // drain 返回 undefined ≡ 无货，继续下一行（cron 车道取到唤醒标记时
    // drainCronInjection 消费标记后返回 undefined，同样继续：与原 ladder
    // 逐臂等价）。纯裁决 decideSteeringDrain（全叉积枚举测试面）与本循环
    // 读同一张表——「无法无损探测机器车道是否有货」是运行时约束，不是
    // 语义分叉；各行出处注记随表迁移（why 字段，含 Plan8 T3 companion
    // 不经本拍/M63-B system 车道 mid-run-only 的原文）。
    const drainMachineLane = (lane: MachineSteeringLane): string | undefined => {
      switch (lane) {
        case "cron":
          return drainCronInjection();
        case "peer":
          return core.o.peer?.takeInjection();
        case "childMail":
          return core.o.childMail?.take();
        case "monitor":
          return core.o.monitor?.takeInjection();
        case "detach":
          return detachLane.takeInjection();
        case "system":
          return core.systemSteerQueue.shift() ?? undefined;
      }
    };
    for (const row of STEERING_DRAIN_TABLE) {
      if (row.lane === "user") continue; // 已在上方先行排空（带 queued 同步 + emit 两项副作用）
      const drained = drainMachineLane(row.lane);
      if (drained !== undefined) return drained;
    }
    return undefined;
  };

  // 调研引入弧 R3（MiniMax Code r3 §1.3 ① 出口边界规则）：非破坏性窥视
  // 缝——用户队首在场 → { source:"user", text }；否则 undefined（机器车道
  // 不可窥视，语义 =「非用户持留」→ loop 照常消费）。take 的车道优先序是
  // 用户队列最前，故队首即 drain 的下一条。
  const peekNext = (): { text: string; source: "user" | "machine" } | undefined => {
    const head = core.queueRef.current[0];
    return head === undefined ? undefined : { text: head, source: "user" };
  };

  // 夜移 014 → ω99-316: /btw <question> — the cache-shared side question
  // (真 CC sideQuestion.ts 的 wudao 适配, now a DETACHED LOOP). The fork
  // rides the session's prefix bytes: systemPrompt, the full message
  // core.history, and the tool list are identical to the main run's (the
  // same-table freeze keeps the tool DECLARATIONS byte-identical while
  // execute returns a structured frozen error — an empty table would
  // evict the prefix cache), so the provider's prefix cache absorbs the
  // whole conversation and the side call costs only the suffix tokens.
  // The side run is a cloned State through core runAgentLoop with
  // maxTurns=3 (SIDE_QUESTION_MAX_TURNS) — never this session's
  // AgentState, never the JSONL, never the store. Works mid-run by
  // design — a side question that must wait for the run to finish is
  // not a side question; the snapshot is taken atomically at submit
  // time (mid-run half-messages are sanitized out — the honest edge:
  // an answer streamed but not yet committed is not in the snapshot).
  // The answer is a driver notice: visible in every frontend (one
  // wiring), never a core.state message, never persisted, never
  // model-visible.
  const btwCommand = (cmd: BtwCmd): SubmitOutcome => {
    // 调研 139 E19：可用门通知文案收口 lane-verdicts.ts LANE_COMMAND_FACES。
    if (decideCommandFace("btw", cmd.question !== "") === "gate") {
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.btw.gateNotice }); // ω99-166d-i: #38
      return "notice";
    }
    void enqueueSideQuestion(cmd.question).then((result) => {
      appendHistory({
        kind: "notice",
        text: result.answer === "" ? "💬（旁问没有产生回答——请换个问法直接提问）" : `💬 ${result.answer}`,
      });
    })
      .catch((err: unknown) => {
        appendHistory({ kind: "notice", text: `⚠️ 旁问失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-205: #2
      });
    return "notice";
  };


  // M61 §3: /goal <condition> — set (replaces) + start; bare = status;
  // clear|stop|off|reset|none|cancel clears.
  const goalCommand = (cmd: GoalCmd): SubmitOutcome => {
    // 调研 139 E19：门走表；前置真值臂保持 TS 窄化（goalController 是本文件
    // 后段装配的类型化局部——decideCommandFace(available=false) 恒 gate，两臂
    // 同真假，行为零变化）。
    const goalVerdict = decideCommandFace("goal", goalController !== undefined);
    if (goalController === undefined || goalVerdict === "gate") {
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.goal.gateNotice });
      return "notice";
    }
    void (async () => {
      const parsed = parseGoalCommand(cmd.args);
      try {
        if (parsed.kind === "status") {
          appendHistory({ kind: "notice", text: goalController.status() });
        } else if (parsed.kind === "clear") {
          appendHistory({ kind: "notice", text: goalController.clear() });
        } else if (parsed.kind === "usage") {
          // ω99-13: malformed --gate/--budget never starts a run.
          appendHistory({ kind: "notice", text: parsed.message });
        } else {
          const notice = await goalController.set(parsed.condition, { gate: parsed.gate, budgetTokens: parsed.budgetTokens });
          appendHistory({ kind: "notice", text: notice });
          // 设置即开局: the condition itself is the first turn's
          // instruction (submitted through the normal routing).
          if (!notice.startsWith("⚠️")) core.submitCore(parsed.condition, false);
        }
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ /goal 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #26 failed 回执中文化（/goal 斜杠 token 原样；err 三元原样）。
      }
    })();
    return "notice";
  };


  // ω99-19: /mission — the driver/desktop slash face, mirroring the
  // REPL's exact semantics (bare = status, clear aliases = abandon,
  // else = start) over the SAME late-bound box the mission_* tool set
  // reads: one ledger, two faces. No auto-run on start (the campaign's
  // first move is mission_plan's decomposition, not a turn).
  const missionCommand = (cmd: MissionCmd): SubmitOutcome => {
    const mission = core.o.missionBox?.current;
    if (decideCommandFace("mission", mission !== undefined) === "gate") { // 调研 139 E19：门走表
      // ω99-165: D 族空面通知去术语化（B2 授权同弧收口，与 :5587/:5675 对仗）。
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.mission.gateNotice });
      return "notice";
    }
    void (async () => {
      const parsed = parseMissionCommand(cmd.args);
      try {
        if (parsed.kind === "status") {
          appendHistory({ kind: "notice", text: mission.status() });
        } else if (parsed.kind === "clear") {
          appendHistory({ kind: "notice", text: await mission.abandon() });
        } else {
          appendHistory({ kind: "notice", text: await mission.start(parsed.objective) });
        }
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ /mission 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #27 failed 回执中文化（/mission 斜杠 token 原样；err 三元原样；m81:192 钉随改）。
      }
    })();
    return "notice";
  };


  // M-Drive Plan5 T5: /wish — the driver/desktop slash face over the SAME
  // commands/wish.ts runner the REPL branch calls: one grammar, two faces
  // (/trust 范式). Store-only: reads/appends the workspace companion
  // events (same .wudao/companion store the runtime ticks), never ticks,
  // never starts a mission; no workspaceRoot → the empty-face notice.
  const wishCommand = (cmd: WishCmd): SubmitOutcome => {
    const wishRoot = core.o.workspaceRoot;
    if (decideCommandFace("wish", wishRoot !== undefined) === "gate") { // 调研 139 E19：门走表
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.wish.gateNotice });
      return "notice";
    }
    void (async () => {
      try {
        const text = await runWishCommand({
          store: companionPort().createCompanionStore(wishRoot),
          args: cmd.args,
          nowMs: Date.now(),
        });
        appendHistory({ kind: "notice", text });
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ /wish 失败：${err instanceof Error ? err.message : String(err)}` });
      }
    })();
    return "notice";
  };


  // M-Pulse P3 Plan6 T1: /pulse — the REPL owns the companion's status
  // face for now: the status card reads the runtime's snapshot() and the
  // on/off switches ride the runtime instance, neither of which the
  // driver path holds yet (mode 真源统一 + driver 生产者接线是 Plan6
  // T4/T5——届时此臂换成同款 runner）。/find 同款 pointer notice。
  const pulseCommand = (cmd: PulseCmd): SubmitOutcome => {
    appendHistory({
      kind: "notice",
      text: "（/pulse 暂由 wudao REPL 承载——桌面端随后续里程碑开放；现阶段请在 wudao REPL 里使用 /pulse）",
    });
    return "notice";
  };


  // M-Within/M-Remember P6 Plan6 T3: /journal — the driver/desktop slash
  // face over the SAME commands/journal.ts runner the REPL branch calls
  // (one grammar, two faces — /wish 范式). Store-only read over
  // journal.jsonl (no runtime needed — unlike /pulse); no workspaceRoot
  // → the empty-face notice.
  const journalCommand = (cmd: JournalCmd): SubmitOutcome => {
    const journalRoot = core.o.workspaceRoot;
    if (decideCommandFace("journal", journalRoot !== undefined) === "gate") { // 调研 139 E19：门走表
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.journal.gateNotice });
      return "notice";
    }
    void (async () => {
      try {
        const text = await runJournalCommand({
          store: companionPort().createCompanionStore(journalRoot),
          args: cmd.args,
          nowMs: Date.now(),
        });
        appendHistory({ kind: "notice", text });
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ /journal 失败：${err instanceof Error ? err.message : String(err)}` });
      }
    })();
    return "notice";
  };


  // M61 §4: /schedule — the durable task group (list/add/rm +
  // ω99-5a pause/unpause/run, the goose daemon verbs).
  const scheduleCommand = (cmd: ScheduleCmd): SubmitOutcome => {
    const daemon = core.o.schedule;
    if (decideCommandFace("schedule", daemon !== undefined) === "gate") { // 调研 139 E19：门走表
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.schedule.gateNotice }); // ω99-166d-ii: #26（durable 宿主指引中文化）
      return "notice";
    }
    const parsed = parseScheduleCommand(cmd.args);
    void (async () => {
      try {
        if (parsed.kind === "list") {
          appendHistory({ kind: "notice", text: daemon.listText() });
        } else if (parsed.kind === "rm") {
          appendHistory({ kind: "notice", text: await daemon.rm(parsed.id) });
        } else if (parsed.kind === "add") {
          appendHistory({ kind: "notice", text: await daemon.add({ schedule: parsed.schedule, prompt: parsed.prompt, createdFrom: `/schedule (${core.sessionId.slice(0, 8)})`, ...(parsed.runtime !== undefined ? { runtime: parsed.runtime } : {}) }) });
        } else if (parsed.kind === "pause" || parsed.kind === "unpause" || parsed.kind === "run") {
          const text = parsed.kind === "pause" ? await daemon.pause(parsed.id)
            : parsed.kind === "unpause" ? await daemon.unpause(parsed.id)
            : await daemon.runNow(parsed.id);
          appendHistory({ kind: "notice", text });
        } else if (parsed.kind === "snooze") {
          // ω99-313: 提醒稍后再响（分钟缺省 = 该提醒自带的 snoozeMinutes）。
          appendHistory({ kind: "notice", text: await daemon.snooze(parsed.id, parsed.minutes) });
        } else if (parsed.kind === "webhook") {
          // 借鉴弧 ε: webhook 任务的触发地址回执（curl 一行，token 常驻任务上）。
          appendHistory({ kind: "notice", text: await daemon.webhookLine(parsed.id) });
        } else {
          appendHistory({ kind: "notice", text: parsed.error }); // ω99-166d-i: 缝B — parsed.error 自带 用法： 头，拆包裹防双头
        }
      } catch (err) {
        appendHistory({ kind: "notice", text: `⚠️ /schedule 失败：${err instanceof Error ? err.message : String(err)}` }); // ω99-166c-i: #28 failed 回执中文化（/schedule 斜杠 token 原样；err 三元原样）。
      }
    })();
    return "notice";
  };


  // M61 §2: /loop [interval] [prompt] — fixed interval, dynamic
  // self-pacing (schedule_wakeup), stop, or status.
  const loopCommand = (cmd: LoopCmd): SubmitOutcome => {
    // 调研 139 E19：门走表；前置真值臂保持 TS 窄化（同 goalCommand 注）。
    const loopVerdict = decideCommandFace("loop", loopController !== undefined);
    if (loopController === undefined || loopVerdict === "gate") {
      appendHistory({ kind: "notice", text: LANE_COMMAND_FACES.loop.gateNotice });
      return "notice";
    }
    void loopController.command(cmd.args)
      .then((text: string) => appendHistory({ kind: "notice", text }))
      .catch((err: unknown) => appendHistory({ kind: "notice", text: `⚠️ /loop 失败：${err instanceof Error ? err.message : String(err)}` })); // ω99-166c-i: #29 failed 回执中文化（catch 内联；/loop 斜杠 token 原样；err 三元原样）。
    return "notice";
  };


  const goalEvaluatorLabelRef: { current?: string } = {};
  /** The evaluator's label row (cheap-matrix name when the row carries one
   *  (the matrix-cheap client), else the session's model (the effort=low
   *  fallback). */
  const evaluatorLabelFor = (_u: unknown): string =>
    goalEvaluatorLabelRef.current ?? core.o.statusline?.model ?? "evaluator";

  // M61 §3: the goal controller — the evaluator runs at the stop-hook
  // position (cheapest matrix model, fallback = the session model at effort
  // low); its tokens fold into core.usageTotals' own evaluator column; entries
  // persist through the session store when the frontend supplied one.
  const goalController = core.o.goal === true && core.o.workspaceRoot !== undefined
    ? (() => {
        const evaluator = core.o.evaluatorOverride ?? buildEvaluatorModel(core.o.model, {
          provider: core.o.statusline?.provider,
          model: core.o.statusline?.model ?? "session",
        }, process.env);
        goalEvaluatorLabelRef.current = evaluator.label.split(" @ ")[0]!.split("/").pop();
        return createGoalController({
        workspaceRoot: core.o.workspaceRoot,
        sessionId: () => core.sessionId,
        getMessages: () => core.state.messages,
        evaluator,
        backgroundBusy: () => {
          const all = core.o.agentsRegistry?.status() ?? [];
          // 113-B2（prime-agent #2465 形）: the detach lane's live work holds
          // the goal round too — a /bg task still running means the very work
          // the goal would evaluate is in flight; a continuation now races the
          // completion notice (a burned round + the model may re-issue the
          // same long command). The hold is deterministic (zero model calls
          // in the verdict) and the recovery rides the lane's EXISTING settle
          // machinery: the landed result's core.startRun (detachSeam / steering
          // drain) starts the next run, whose stop seam re-evaluates the
          // goal — no new polling surface, user prompts are never gated.
          return all.some((b: { status: string }) => b.status === "queued" || b.status === "running")
            || detachLane.runningCount() > 0;
        },
        appendEntry: async (entry: any) => {
          if (core.sessionStore !== undefined) await core.sessionStore.appendEntry(core.sessionId, entry);
        },
        notify: (text: string) => appendHistory({ kind: "notice", text }),
        onEvaluatorUsage: (u: any) => {
          core.usageTotals = recordUsage(core.usageTotals, u);
          // M61 review fix: the cheap-matrix evaluator's $ is VISIBLE — its
          // rows reach the cost registry under the evaluator's own label
          // (priced when WUDAO_PRICE_<MODEL> covers it; otherwise the
          // unpriced≠free note counts it).
          core.o.costRegistry?.record({ model: evaluatorLabelFor(u), provider: "evaluator", usage: u });
          emit();
        },
        env: process.env,
        });
      })()
    : undefined;

  // M61 §2: the /loop controller, created after the routing seams exist so
  // its submit/notify closures land in the core.history. Bound to THIS driver's
  // cron runtime; the tool set's schedule_wakeup reads it through opts.loopBox.
  const loopController = core.o.cron !== undefined && core.o.workspaceRoot !== undefined
    ? createLoopController({
        cron: core.o.cron,
        workspaceRoot: core.o.workspaceRoot,
        skills: core.o.skills ?? [],
        env: process.env,
        submit: (prompt: string) => {
          void core.routedSubmit(prompt, { expand: false });
        },
        notify: (text: string) => appendHistory({ kind: "notice", text }),
      })
    : undefined;
  if (core.o.loopBox !== undefined && loopController !== undefined) core.o.loopBox.current = loopController;
  // ω99-13b: same late-bound fill for the /goal controller — the session
  //  engine's usage wrapper (opts.goalBox's creator) meters --budget through
  //  it. goalController above is already in scope (created before the loop
  //  controller).
  if (core.o.goalBox !== undefined && goalController !== undefined) core.o.goalBox.current = goalController;

  // ω99-249: the model-side GoalState runtime — the budgeted goal derived
  // from the mission ledger. Created inside the driver because it owns the
  // driver's seams (core.sessionStore + live core.sessionId + the late-bound
  // missionBox); every entry append is fire-and-forget (the 217 receipt law).
  // The run boundaries below drive it: onRunStart injects the short status
  // line through core.metaNotes (233's seam — tail-side projection, zero prefix
  // bytes), onRunSettle folds the run's split usage + wall time, onCompacted
  // counts the goal's lifetime compactions, webSnapshot feeds DriverStatus.
  const goalRuntime = core.o.missionBox !== undefined && (core.sessionStore !== undefined || core.o.workspaceRoot !== undefined)
    ? createGoalRuntime({
        appendEntry: (entry: any) =>
          (core.sessionStore ?? createJsonlSessionStore(join(core.o.workspaceRoot as string, ".wudao", "sessions"))).appendEntry(core.sessionId, entry),
        getMission: () => core.o.missionBox?.current?.snapshot(),
      })
    : undefined;
  if (goalRuntime !== undefined) core.goalRuntimeRef.current = goalRuntime;
  if (core.o.goalRuntimeBox !== undefined && goalRuntime !== undefined) core.o.goalRuntimeBox.current = goalRuntime;

  const sideQuestionFn = async (id: string, text: string): Promise<SideQuestionResult> => {
    if (id !== core.sessionId) throw new Error("旁问失败：会话不匹配（sideQuestion forks THIS session's prefix）");
    const question = text.trim();
    if (question === "") throw new Error("旁问失败：空文本");
    const result = await enqueueSideQuestion(question);
    return { answer: result.answer, rounds: result.rounds };
  };

  const recapFn = async (id: string, sinceMark: number, sinceTs?: number): Promise<RecapPayloadMirror | undefined> => {
    // `id` shadows nothing — the closure's live session id IS `core.sessionId`.
    if (id !== core.sessionId) return undefined;
    if (!Number.isInteger(sinceMark) || sinceMark < 0 || sinceMark > core.history.length) return undefined;
    const slice = core.history.slice(sinceMark);
    if (countNewMessages(slice) < RECAP_MIN_NEW_MESSAGES) return undefined;
    const stats = { ...composeRecapStats(slice), sinceTs: sinceTs ?? null };
    const req = buildRecapRequest(slice);
    // No assistant-shaped content in the window: stats-only, no call.
    if (req === undefined) return { stats };
    try {
      const reply = await core.o.model.generate({
        systemPrompt: req.systemPrompt,
        messages: [{ role: "user", content: req.user }],
        tools: [],
        reasoningEffort: "low",
        maxTokens: 512,
        querySource: RECAP_QUERY_SOURCE,
      });
      const narrative = sanitizeRecap(reply.content);
      return narrative === undefined ? { stats } : { stats, narrative };
    } catch {
      // Fail-closed: the degraded stats-only card, nothing fabricated.
      return { stats };
    }
  };

  const startLanes = (): void => {
    bgPoll.start();
    cronSeam.start();
    peerSeam.start();
    monitorSeam.start();
    childMailSeam.start();
    detachSeam.start();
    companionSeam.start();
  };
  const resetSideTurns = (): void => { sideTurns = []; };
  const touchLastSettle = (): void => { lastSettleAt = Date.now(); };

  return {
    startLanes, resetSideTurns, touchLastSettle,
    enqueueSideQuestion,
    bgPoll, cronSeam, peerSeam, monitorSeam, childMailSeam, detachSeam, companionSeam,
    detachLane, companionTurnGate, companionYield,
    drainCronInjection, makeSteeringTake: () => take, makeSteeringPeek: () => peekNext, stopIdleCompactTimer: () => idleCompactClear?.(),
    goalController, loopController, goalRuntime,
    btwCommand, goalCommand, missionCommand, wishCommand, pulseCommand, journalCommand,
    scheduleCommand, loopCommand,
    sideQuestionFn, recapFn,
  };
}
