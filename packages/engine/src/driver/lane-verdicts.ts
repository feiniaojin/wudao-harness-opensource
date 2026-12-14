// 调研 139 E19（a reference harness packages/formal-proof 范式，2026-12-15）—— lanes.ts
// 散落门禁的单点规则模块化：类型化状态 × 动作 → 裁决的**纯函数决策表**。
// 本文件零依赖、零闭包——全部判定是从 lanes.ts 原 if 链**逐字节转录**的
// 显式表（每张表的每行都能在 lanes.ts 改造前的 git 历史里找到对应分支；
// 转录等价性由 tests/lane-verdicts.test.ts 的全叉积枚举 × 独立 oracle 钉死，
// 表内容由 golden 文件守卫——任何表变更必须显式再生成黄金文件）。
//
// 收录的判定面（盘点于 2026-12-15，全部是函数体内的散落 if 链）：
//   ① 空闲缝持有门（原 idleHeld：busy/interrupted/compactionAbort/active/
//      disposed 五旗 OR）——五胞胎缝 + 空闲 microcompact 计时器共用；
//   ② steering 排空优先序（原 take 的七级 ladder：user→cron→peer→childMail
//      →monitor→detach→system）；
//   ③ cron 注入解码（原 drainCronInjection：空/普通注入/配额唤醒标记三态）；
//   ④ 配额唤醒重排裁决（原 handleQuotaWake：续跑成功/超帽停止/重排重试）；
//   ⑤ 空闲 microcompact 入口门（原计时器体首段的 occupied/kill 开关/空消息/
//      过小时线/压缩时机五元判定）；
//   ⑥ 车道命令面可用门（七个 *Command 的 controller 缺席 if：通知文案随表
//      单点收口）。
// 盘点边界（有意不收）：各缝的 armable 装配谓词（构造期一次评估的存在性
// 接线，非函数体内判定）、companion 认定门/让位（判定住在 companion 模块，
// lanes.ts 只装配）、sideQuestionFn/recapFn 的参数校验（校验非门禁）。
//
// fail-closed 纪律：任何表的未知键一律落到最保守裁决（hold/skip/wake 路径
// 不触发）——与 Tool 工厂 fail-closed 同族 DNA。

// ─────────────────────────────────────────────────────────────────────────────
// ① 空闲缝持有门 —— 原 lanes.ts idleHeld 的五旗 OR。
// 任一旗为真 → "hold"（缝泊车：轮询不 drain、不 landed）；五旗全假 → "open"。
// ─────────────────────────────────────────────────────────────────────────────

/** 五个持有旗（ω99-45 压缩持有语义的成员集，逐字对应原表达式）。 */
export interface IdleSeamHoldState {
  /** 一个 run 在途。 */
  readonly busy: boolean;
  /** 用户中断（Esc 面）尚未收束。 */
  readonly interrupted: boolean;
  /** 压缩窗口开着（compactionAbort !== null）。 */
  readonly compacting: boolean;
  /** 前端不活跃。 */
  readonly inactive: boolean;
  /** driver 已 dispose。 */
  readonly disposed: boolean;
}

export type IdleSeamVerdict = "hold" | "open";

const idleSeamKey = (s: IdleSeamHoldState): string =>
  `busy=${s.busy ? 1 : 0};interrupted=${s.interrupted ? 1 : 0};compacting=${s.compacting ? 1 : 0};inactive=${s.inactive ? 1 : 0};disposed=${s.disposed ? 1 : 0}`;

/** 全叉积 32 行（canonical 序：busy 外层 → disposed 内层，二进制递增）。 */
export const IDLE_SEAM_DECISIONS: Readonly<Record<string, IdleSeamVerdict>> = {
  "busy=0;interrupted=0;compacting=0;inactive=0;disposed=0": "open",
  "busy=0;interrupted=0;compacting=0;inactive=0;disposed=1": "hold",
  "busy=0;interrupted=0;compacting=0;inactive=1;disposed=0": "hold",
  "busy=0;interrupted=0;compacting=0;inactive=1;disposed=1": "hold",
  "busy=0;interrupted=0;compacting=1;inactive=0;disposed=0": "hold",
  "busy=0;interrupted=0;compacting=1;inactive=0;disposed=1": "hold",
  "busy=0;interrupted=0;compacting=1;inactive=1;disposed=0": "hold",
  "busy=0;interrupted=0;compacting=1;inactive=1;disposed=1": "hold",
  "busy=0;interrupted=1;compacting=0;inactive=0;disposed=0": "hold",
  "busy=0;interrupted=1;compacting=0;inactive=0;disposed=1": "hold",
  "busy=0;interrupted=1;compacting=0;inactive=1;disposed=0": "hold",
  "busy=0;interrupted=1;compacting=0;inactive=1;disposed=1": "hold",
  "busy=0;interrupted=1;compacting=1;inactive=0;disposed=0": "hold",
  "busy=0;interrupted=1;compacting=1;inactive=0;disposed=1": "hold",
  "busy=0;interrupted=1;compacting=1;inactive=1;disposed=0": "hold",
  "busy=0;interrupted=1;compacting=1;inactive=1;disposed=1": "hold",
  "busy=1;interrupted=0;compacting=0;inactive=0;disposed=0": "hold",
  "busy=1;interrupted=0;compacting=0;inactive=0;disposed=1": "hold",
  "busy=1;interrupted=0;compacting=0;inactive=1;disposed=0": "hold",
  "busy=1;interrupted=0;compacting=0;inactive=1;disposed=1": "hold",
  "busy=1;interrupted=0;compacting=1;inactive=0;disposed=0": "hold",
  "busy=1;interrupted=0;compacting=1;inactive=0;disposed=1": "hold",
  "busy=1;interrupted=0;compacting=1;inactive=1;disposed=0": "hold",
  "busy=1;interrupted=0;compacting=1;inactive=1;disposed=1": "hold",
  "busy=1;interrupted=1;compacting=0;inactive=0;disposed=0": "hold",
  "busy=1;interrupted=1;compacting=0;inactive=0;disposed=1": "hold",
  "busy=1;interrupted=1;compacting=0;inactive=1;disposed=0": "hold",
  "busy=1;interrupted=1;compacting=0;inactive=1;disposed=1": "hold",
  "busy=1;interrupted=1;compacting=1;inactive=0;disposed=0": "hold",
  "busy=1;interrupted=1;compacting=1;inactive=0;disposed=1": "hold",
  "busy=1;interrupted=1;compacting=1;inactive=1;disposed=0": "hold",
  "busy=1;interrupted=1;compacting=1;inactive=1;disposed=1": "hold",
};

export function decideIdleSeamHold(state: IdleSeamHoldState): IdleSeamVerdict {
  // fail-closed：未知键按 hold（最保守——缝泊车永不放大副作用）。
  return IDLE_SEAM_DECISIONS[idleSeamKey(state)] ?? "hold";
}

// ─────────────────────────────────────────────────────────────────────────────
// ② steering 排空优先序 —— 原 lanes.ts take() 的七级 if-return ladder。
// 表序即优先序：第一条「有货」的车道独赢。user 行在运行时由 take() 先行
// 排空（它带 queued 同步 + emit 两项副作用，其余车道无）；机器车道按表序
// 惰性 drain——drain 返回 undefined ≡ 该车道无货（唯一偏差：cron 车道取到
// 唤醒标记时 drain 返回 undefined 并转③解码，继续走下一行，见③注记）。
// ─────────────────────────────────────────────────────────────────────────────

export type SteeringLaneName = "user" | "cron" | "peer" | "childMail" | "monitor" | "detach" | "system";
/** 机器车道（user 之外——运行时专用类型）。 */
export type MachineSteeringLane = Exclude<SteeringLaneName, "user">;

export interface SteeringDrainRow {
  readonly lane: SteeringLaneName;
  readonly ruleId: string;
  /** 出处注记（迁移自原 ladder 各行注释，评审可对源）。 */
  readonly why: string;
}

/** 优先序表（原 take() 的 ladder 逐行转录；改序=行为弧，须过黄金再生成）。 */
export const STEERING_DRAIN_TABLE: readonly SteeringDrainRow[] = [
  { lane: "user", ruleId: "steer/user-queue", why: "用户队列最前——队首即下一条 drain（R3 窥视缝的语义来源）" },
  { lane: "cron", ruleId: "steer/cron-scheduled", why: "M61 §1 低优先级车道：到期定时任务严格排在人类条目之后；配额唤醒标记在本车道被③消费、永不 steer" },
  { lane: "peer", ruleId: "steer/peer", why: "M64-A §A：peer 投递在定时任务之后、轮间安全点读出（绝不打断运行中工具）" },
  { lane: "childMail", ruleId: "steer/child-mail", why: "ω99-57：子→父邮件在 peer 之后、monitor 之前（T0-2）——父的下一模型调用先读到、再对结算动作" },
  { lane: "monitor", ruleId: "steer/monitor", why: "ω-4a：监控事件附在上一批工具结果之后、本次模型调用之前（turn-tail 安全点）" },
  { lane: "detach", ruleId: "steer/detach", why: "弧 δ：后台落定结果在 monitor 之后（turn-tail 追加；M24——注入是 user 消息）" },
  { lane: "system", ruleId: "steer/system-notes", why: "M63-B (R1 fix)：system 车道（FileChanged 注记）仅 run 中消费——残留等下一 run 首个模型调用，不自行起 run" },
];

/** 各车道是否有货（决策输入；运行时无法无损探测，仅测试/推导面使用）。 */
export type SteeringAvailability = Readonly<Record<SteeringLaneName, boolean>>;

/** 纯裁决：有货车道中表序最前者独赢；全空 → undefined。 */
export function decideSteeringDrain(available: SteeringAvailability): SteeringLaneName | undefined {
  for (const row of STEERING_DRAIN_TABLE) {
    if (available[row.lane]) return row.lane;
  }
  return undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// ③ cron 注入解码 —— 原 drainCronInjection 的三态判定。
// takeInjection 取到空 → none；取到普通注入 → steer（原样返回给 steering）；
// 取到配额唤醒标记 → wake-consumed（标记转④续跑停泊会话，永不进模型）。
// ─────────────────────────────────────────────────────────────────────────────

export interface CronDrainState {
  /** takeInjection() 是否取到注入。 */
  readonly present: boolean;
  /** quotaWakeOf() 是否解出唤醒标记（present=false 时恒 false）。 */
  readonly isWake: boolean;
}

export type CronDrainVerdict = "none" | "steer" | "wake-consumed";

/** 全叉积 4 行（isWake=1 ∧ present=0 不可达，防御行按 none fail-closed）。 */
export const CRON_DRAIN_DECISIONS: Readonly<Record<string, CronDrainVerdict>> = {
  "present=0;isWake=0": "none",
  "present=0;isWake=1": "none",
  "present=1;isWake=0": "steer",
  "present=1;isWake=1": "wake-consumed",
};

export function decideCronDrain(state: CronDrainState): CronDrainVerdict {
  // fail-closed：未知键按 none（不 steer、不唤醒——零副作用）。
  return CRON_DRAIN_DECISIONS[`present=${state.present ? 1 : 0};isWake=${state.isWake ? 1 : 0}`] ?? "none";
}

// ─────────────────────────────────────────────────────────────────────────────
// ④ 配额唤醒重排裁决 —— 原 handleQuotaWake 的三分支。
// 续跑成功 → consumed（清计数，终态）；续跑被拒且重排数超帽 → halt（⚠️ 通
// 知 + 停止自动重试，会话停在 parked 休止态）；否则 → rearm（+2min 一次性
// 重排 + 如实通知）。started 恒先于 overCap 判（续跑成功绝不重排）。
// ─────────────────────────────────────────────────────────────────────────────

export interface QuotaWakeState {
  /** continueParkedSession 是否真的起了 run（outcome.started === true）。 */
  readonly started: boolean;
  /** 本次重排计数（含本回合）是否已过 QUOTA_PARK_REARM_CAP。 */
  readonly overCap: boolean;
}

export type QuotaWakeVerdict = "consumed" | "halt" | "rearm";

/** 全叉积 4 行。 */
export const QUOTA_WAKE_DECISIONS: Readonly<Record<string, QuotaWakeVerdict>> = {
  "started=0;overCap=0": "rearm",
  "started=0;overCap=1": "halt",
  "started=1;overCap=0": "consumed",
  "started=1;overCap=1": "consumed",
};

export function decideQuotaWake(state: QuotaWakeState): QuotaWakeVerdict {
  // fail-closed：未知键按 halt？不——按 rearm 会放大重试；halt 会误停。原链
  // 缺省路径=rearm，但未知键意味着状态构造损坏，取 consumed（零副作用、不
  // 重排、不通知）最保守。
  return QUOTA_WAKE_DECISIONS[`started=${state.started ? 1 : 0};overCap=${state.overCap ? 1 : 0}`] ?? "consumed";
}

// ─────────────────────────────────────────────────────────────────────────────
// ⑤ 空闲 microcompact 入口门 —— 原计时器体首段的五元判定。
// occupied（缝持有 ∨ 会话非空闲）／killSwitch（WUDAO_DISABLE_IDLE_MICRO
// COMPACT=1）／emptyMessages 任一为真 → skip；三者皆假时：过 60 分钟线 →
// compact（无理由标注）；未过线 → 只认压缩时机（usage_over / cache_dying）
// 才 compact 并携带理由（无窗口知识/时钟 warm/未过软线一律机会=none → skip，
// 字节等于改造前的各 return 臂）。
// ─────────────────────────────────────────────────────────────────────────────

export type MicrocompactOpportunity = "none" | "usage_over" | "cache_dying";

export interface MicrocompactGateState {
  /** idleHeld() 或 !sessionIdle()——「会话不安静」复合旗。 */
  readonly occupied: boolean;
  /** 环境杀死开关。 */
  readonly killSwitch: boolean;
  /** core.state.messages 为空。 */
  readonly emptyMessages: boolean;
  /** 空闲时长是否已过 IDLE_MICROCOMPACT_AFTER_MS（60min）。 */
  readonly idleOverHour: boolean;
  /** 压缩时机（仅未过线时由 compactionOpportunity 解出；过线臂不评估）。 */
  readonly opportunity: MicrocompactOpportunity;
}

export type MicrocompactOutcome = "skip" | "compact" | "compact:usage_over" | "compact:cache_dying";

const microcompactKey = (s: MicrocompactGateState): string =>
  `occupied=${s.occupied ? 1 : 0};killSwitch=${s.killSwitch ? 1 : 0};emptyMessages=${s.emptyMessages ? 1 : 0};idleOverHour=${s.idleOverHour ? 1 : 0};opportunity=${s.opportunity}`;

/** 全叉积 48 行（canonical 序：三守卫旗 → 小时线 → 时机）。 */
export const MICROCOMPACT_DECISIONS: Readonly<Record<string, MicrocompactOutcome>> = {
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=none": "skip",
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=usage_over": "compact:usage_over",
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=cache_dying": "compact:cache_dying",
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=none": "compact",
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=usage_over": "compact",
  "occupied=0;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=cache_dying": "compact",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=none": "skip",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=none": "skip",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=none": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=none": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=none": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=none": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=0;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=none": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=none": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=0;emptyMessages=0;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=none": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=none": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=0;emptyMessages=1;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=none": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=none": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=1;emptyMessages=0;idleOverHour=1;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=none": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=0;opportunity=cache_dying": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=none": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=usage_over": "skip",
  "occupied=1;killSwitch=1;emptyMessages=1;idleOverHour=1;opportunity=cache_dying": "skip",
};

export interface MicrocompactVerdict {
  readonly proceed: boolean;
  /** 提前触发理由（过 60 分钟线的常规臂恒 undefined——通知文案零变化）。 */
  readonly reason: MicrocompactOpportunity | undefined;
}

export function decideMicrocompactGate(state: MicrocompactGateState): MicrocompactVerdict {
  // fail-closed：未知键按 skip（不触碰消息历史——最保守）。
  const outcome = MICROCOMPACT_DECISIONS[microcompactKey(state)] ?? "skip";
  if (outcome === "skip") return { proceed: false, reason: undefined };
  if (outcome === "compact") return { proceed: true, reason: undefined };
  return { proceed: true, reason: outcome === "compact:usage_over" ? "usage_over" : "cache_dying" };
}

// ─────────────────────────────────────────────────────────────────────────────
// ⑥ 车道命令面可用门 —— 七个 *Command 开头的 controller 缺席 if。
// 裁决二元（dispatch/gate）；缺席通知文案随表单点收口（原七处散落字面量
// 逐字节转录——含全/半角括号差异，勿「归一」）。/pulse 是无条件指针桩（无
// 可用门），不入表。
// ─────────────────────────────────────────────────────────────────────────────

export type LaneCommandName = "btw" | "goal" | "mission" | "wish" | "journal" | "schedule" | "loop";

export interface LaneCommandFace {
  readonly ruleId: string;
  /** 面缺席/入参畸形时的门通知文案（逐字节=改造前字面量）。 */
  readonly gateNotice: string;
}

export const LANE_COMMAND_FACES: Readonly<Record<LaneCommandName, LaneCommandFace>> = {
  btw: {
    ruleId: "cmd/btw-empty-arg",
    gateNotice: "用法：/btw <问题> — 不打断主任务，借用会话缓存前缀旁路提问",
  },
  goal: {
    ruleId: "cmd/goal-absent",
    gateNotice: "(此会话无 goal 界面——/goal 在当前运行时不可用)",
  },
  mission: {
    ruleId: "cmd/mission-absent",
    gateNotice: "(此会话无任务战役界面——/mission 在当前运行时不可用)",
  },
  wish: {
    ruleId: "cmd/wish-absent",
    gateNotice: "（此会话无工作区根——/wish 需要 .wudao/companion 存储）",
  },
  journal: {
    ruleId: "cmd/journal-absent",
    gateNotice: "（此会话无工作区根——/journal 需要 .wudao/companion 存储）",
  },
  schedule: {
    ruleId: "cmd/schedule-absent",
    gateNotice: "（durable 调度由 `wudao ui` 宿主承载——启动它管理 durable 任务；会话级调度是 cron_create/cron_list/cron_delete）",
  },
  loop: {
    ruleId: "cmd/loop-absent",
    gateNotice: "(无调度器可用——检查 WUDAO_DISABLE_CRON 与 .wudao/cron.json)",
  },
};

export type LaneCommandVerdict = "dispatch" | "gate";

/** available 的语义随面而异：controller 在位（goal/mission/schedule/loop）、
 *  workspaceRoot 在位（wish/journal）、入参非空（btw）——运行时负责探针，
 *  本裁决只收口「缺席 → gate」这一单点规则。 */
export function decideCommandFace(name: LaneCommandName, available: boolean): LaneCommandVerdict {
  return available ? "dispatch" : "gate";
}
