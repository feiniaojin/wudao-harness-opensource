// companion-bridge —— 私有伴侣仓（../wudao-brain：@wudao-org/companion[-wiring]）
// 的可选加载缝（开源断连弧，kernel-architecture spec 缝 6 的 cli 侧收口）。
//
// 为什么存在：公开仓冷克隆（无 ../wudao-brain）必须可装可建可打包——cli 对
// 私有包**零静态 import**（tsc/esbuild 都不再解析它们），本桥以动态 import
// （变量 specifier——tsc 不做解析检查；esbuild 原样保留运行时 import）加载，
// 全部失败 = 缺席降级面。在场（开发树）= 真面直通，行为与静态 import 等价。
//
// 类型纪律：公开类型从 @wudao-org/engine 的 CompanionPort 镜像族取（engine 的
// companion-types.ts 是私有仓的生成镜像——公开仓自有）；engine 没有的窄类型
// （SignalInputs/ContextTuple/CompanionRuntime 等）在本文件本地最小声明（结构
// 类型；动态 import 的模块命名空间是 any，赋值不做型检——结构一致性由加载期
// 运行时形状校验 + 常量漂移断言兜底，brain 仓自身的 tsc 是第一道结构闸）。
//
// 时序纪律：动态 import 是异步的。本模块求值即启动加载（fire-and-forget），
// 并导出 companionBridgeReady 供入口 await；全部入口（index.ts main、
// runRepl、startUiSession、vitest setup）await 之后再触碰任何伴侣面。异步函数
// （settleCompanionTurnOutput）自带 await；同步包装只在已就绪语境调用
// （REPL/ui 装配块、收口缝——都在入口 await 之后）。缺席形态下这些路径全部
// 被降级门挡住（车道恒 off、runtime 恒无注入），同步包装不会被触达。
//
// 端口绑定：加载成功即 bindCompanionPort(createCompanionPort())——engine 的
// CompanionPort 从缺席降级面切到真面（幂等；kernel-bindings 不再静态装配
// companion，engine 缺省绑降级面，此处置换）。
import { join } from "node:path";
import {
  bindCompanionPort,
  type BeatMode,
  type CompanionLane,
  type CompanionLaneConfig,
  type CompanionPort,
  type CompanionProducers,
  type CompanionSettings,
  type CompanionSnapshot,
  type CompanionStore,
  type PersonRow,
} from "@wudao-org/engine/ports/companion-port";
import type { Tool } from "@wudao-org/core";

// —— 本地最小类型镜像（engine 镜像族没有的窄面；结构等同私有仓声明）———————

/** companion 信号输入（@wudao-org/companion pulse.ts 的结构镜像）。 */
export interface BridgeSignalInputs {
  readonly nowMs: number;
  readonly userAwayMs: number | null;
  readonly mission: {
    readonly active: boolean;
    readonly oldestTodoSinceMs: number | null;
  };
  readonly goal: {
    readonly active: boolean;
    readonly budgetRemaining: boolean;
    readonly lastSettlementMs: number | null;
  };
}

/** mission 面：一行 = 一个 mission 的停滞投影原料。 */
export interface BridgeMissionFace {
  listMissions(): readonly {
    status: string;
    oldestTodoSinceMs: number | null;
  }[];
}

/** goal 面：replay() 返回停滞投影原料；null = 无 goal 条目。 */
export interface BridgeGoalFace {
  replay(): {
    status: string;
    budgetRemainingPermil: number | null;
    lastSettlementMs: number | null;
  } | null;
}

/** readSignalInputs 的依赖（faces + 时钟注入）。 */
export interface BridgeSignalAdapterDeps {
  readonly missionFace: BridgeMissionFace;
  readonly goalFace: BridgeGoalFace;
  readonly nowMs: number;
  readonly lastUserTurnMs?: number | null;
}

/** 世界感官读出的不透明面（消费方只透传不解读——结构细节属私有仓）。 */
export type BridgeWorldSense = { readonly [key: string]: unknown };

/** 最近一次活动证据（自上次 tick 起累计的墙钟毫秒）。 */
export interface BridgeCompanionActivity {
  readonly activityMs: number;
  readonly idleMs: number;
}

/** 上下文元组的不透明面（laneTuple 构造、runtime 消费；cli 只透传）。 */
export type BridgeContextTuple = { readonly [key: string]: unknown };

/** 反思题材（@wudao-org/companion reflection.ts 的结构镜像）。 */
export interface BridgeReflectionSubject {
  readonly id: string;
  readonly kind: "task-red" | "corrected" | "reverted" | "big-green" | "decision";
  readonly title: string;
  readonly spanRefs: readonly string[];
  readonly atMs: number;
}

/** companion runtime 构造参数（companion-wiring companion-runtime.ts 的结构镜像）。 */
export interface BridgeCompanionRuntimeOptions {
  readonly rootDir: string;
  readonly now?: () => number;
  readonly tickMs?: number;
  readonly ownerId?: string;
  readonly workspace?: string;
  readonly readSignals: (nowMs: number) => BridgeSignalInputs;
  readonly readActivity?: (nowMs: number) => BridgeCompanionActivity;
  readonly isRunInFlight?: () => boolean;
  readonly buildTuple?: (nowMs: number) => BridgeContextTuple;
  readonly lane?: CompanionLane;
  readonly senseFetcher?: () => Promise<BridgeWorldSense | null>;
  readonly trainingGains?: { readonly [key: string]: number };
  readonly engramRecallBoost?: number;
}

/** tick 结果（消费方只读布尔面——reason 值域属私有仓）。 */
export interface BridgeCompanionTickResult {
  readonly acted: boolean;
  readonly reason: string;
  readonly owner: boolean;
  readonly injectionQueued: boolean;
}

/** 伴侣脉搏 runtime（companion-wiring CompanionRuntime 的结构镜像，全成员保真）。 */
export interface BridgeCompanionRuntime {
  tick(): Promise<BridgeCompanionTickResult>;
  snapshot(): Promise<CompanionSnapshot>;
  takeInjection(): string | undefined;
  isOwner(): boolean;
  setMode(lane: CompanionLane, mode: BeatMode): Promise<void>;
  setMode(mode: BeatMode): Promise<void>;
  getMode(): BeatMode;
  getMode(lane: CompanionLane): BeatMode;
  isAnyLaneActive(): boolean;
  stop(): void;
}

/** 共享生产者束构造参数（companion-wiring companion-producer.ts 的结构镜像）。 */
export interface BridgeCompanionProducersOptions {
  readonly workspaceRoot: string | undefined;
  readonly isModuleOff: () => boolean | Promise<boolean>;
  readonly now?: () => number;
  readonly lane?: CompanionLane;
}

// —— 协议常量镜像（逐字冻结的 kind/阈值——漂移断言在加载期兜底）————————
// 语义同私有仓声明：events 行 kind 是幂等键/读面的协议标识符，改值=改协议。
// 开发树加载成功后与真值逐个比对，不一致抛错（fail-fast：协议漂移必须当场揭发，
// 绝不静默落错行的 kind）。
export const THOUGHT_PULSE_EVENT_KIND = "thought-pulse";
export const USER_CHAT_EVENT_KIND = "user-chat";
/** 用户开口行的幂等桶宽（ms）：同 5 分钟窗内多次说话 = 一行。 */
export const USER_CHAT_BUCKET_MS = 5 * 60_000;
export const WISH_ADOPTED_EVENT_KIND = "wish-adopted";
export const WISH_IGNORED_EVENT_KIND = "wish-ignored";
export const LTS_MEMORY_CAPTURE_MAX_PER_SESSION = 2;
export const LESSON_MIN_CHARS = 6;
export const LESSON_MAX_CHARS = 120;
/** 祈使式标记（用户直接下的规则）。最长前缀优先。 */
export const LESSON_IMPERATIVE_MARKERS: readonly string[] = [
  "别再", "不要再", "以后不要", "以后别", "以后记得", "以后要", "记住",
];
/** 纠错式（任务点名的「不对 / 应该是」族），门槛比祈使式高（≥8 字）。 */
export const LESSON_CORRECTIVE_MARKERS: readonly string[] = [
  "不对，是", "不是，是", "不对", "不是", "应该是", "应该",
];

// —— 加载态 ——————————————————————————————————————————————

/** 私有包子路径清单（string 列表 + 变量 specifier 动态 import——tsc 零解析：
 *  字面量类型会让 tsc 尝试解析模块，缺席树直接 TS2307；宽 string 则返回 any）。 */
const SPECS: readonly string[] = [
  "@wudao-org/companion-wiring",
  "@wudao-org/companion-wiring/runtime",
  "@wudao-org/companion-wiring/signals",
  "@wudao-org/companion-wiring/store",
  "@wudao-org/companion-wiring/sense",
  "@wudao-org/companion-wiring/people",
  "@wudao-org/companion-wiring/self",
  "@wudao-org/companion-wiring/memory-recall",
  "@wudao-org/companion-wiring/spoken",
  "@wudao-org/companion-wiring/producer",
  "@wudao-org/companion-wiring/engine-port",
  "@wudao-org/companion",
];

type WiringModules = {
  wiring: Record<string, unknown>;
  runtime: Record<string, unknown>;
  signals: Record<string, unknown>;
  store: Record<string, unknown>;
  sense: Record<string, unknown>;
  people: Record<string, unknown>;
  self: Record<string, unknown>;
  memoryRecall: Record<string, unknown>;
  spoken: Record<string, unknown>;
  producer: Record<string, unknown>;
  enginePort: Record<string, unknown>;
  companion: Record<string, unknown>;
};

let modules: WiringModules | null = null;
let loading: Promise<void> | null = null;

/** 伴侣仓是否在场并已装载（缺席 = 全部包装走降级面）。 */
export function companionPresent(): boolean {
  return modules !== null;
}

const debugLog = (...args: readonly unknown[]): void => {
  if (process.env.WUDAO_COMPANION_DEBUG === "1") console.error("[companion-bridge]", ...args);
};

/**
 * 装载私有伴侣仓（幂等；缺席解析为降级态，绝不 reject）。全-or-无：任一子路径
 * 失败即整体视为缺席（半装载的伴侣 = 不一致的器官集，不如没有）。
 */
export function loadCompanionBridge(): Promise<void> {
  if (loading !== null) return loading;
  loading = (async () => {
    try {
      const loaded = await Promise.all(SPECS.map((spec) => import(spec)));
      const next: WiringModules = {
        wiring: loaded[0], runtime: loaded[1], signals: loaded[2], store: loaded[3],
        sense: loaded[4], people: loaded[5], self: loaded[6], memoryRecall: loaded[7],
        spoken: loaded[8], producer: loaded[9], enginePort: loaded[10], companion: loaded[11],
      };
      validateFaces(next);
      modules = next;
      // 端口置换：缺席降级面 → 真面（engine 幂等 bind；此后 engine 内部一切
      // companionPort() 读到的都是真面——与旧 kernel-bindings 静态装配等价）。
      bindCompanionPort((next.enginePort.createCompanionPort as () => CompanionPort)());
      debugLog("private companion repo loaded (real faces)");
    } catch (err) {
      debugLog("companion absent — degraded faces active:", err instanceof Error ? err.message : String(err));
    }
  })();
  return loading;
}

/** 本模块求值即启动装载（入口/测试另行 await companionBridgeReady 收口时序）。 */
export const companionBridgeReady: Promise<void> = loadCompanionBridge();
void companionBridgeReady;

// —— 加载期形状与漂移校验（开发树 fail-fast；缺席路径不经过）—————————

function validateFaces(m: WiringModules): void {
  const fn = (mod: Record<string, unknown>, name: string): unknown => {
    const v = mod[name];
    if (typeof v !== "function") throw new Error(`companion-bridge: 面 ${name} 缺席或非函数（私有仓形状漂移）`);
    return v;
  };
  fn(m.wiring, "extractLessonCandidates");
  for (const name of ["createCompanionRuntime", "readCompanionSettings", "resolveLaneConfig", "laneTuple"]) fn(m.runtime, name);
  fn(m.signals, "readSignalInputs");
  for (const name of ["companionDirOf", "createCompanionStore"]) fn(m.store, name);
  fn(m.sense, "createWorldSenseFetcher");
  for (const name of ["createPersonSaveTool", "appendPersonSeedsForText"]) fn(m.people, name);
  fn(m.self, "createSelfSaveTool");
  fn(m.memoryRecall, "createMemoryRecallTool");
  for (const name of ["decidePulseSpoken", "renderPulseSpokenNotice", "pulseSpokenEvent", "answerAfterDirective"]) fn(m.spoken, name);
  fn(m.producer, "createCompanionProducers");
  fn(m.enginePort, "createCompanionPort");
  for (const name of ["hashString", "draftLessonFromAnswer"]) fn(m.companion, name);
  // 协议常量漂移断言：镜像值 ≠ 真值 = 私有仓改了冻结协议——当场揭发。
  const drift = (mod: Record<string, unknown>, name: string, mirrored: unknown): void => {
    const real = mod[name];
    const same = Array.isArray(mirrored)
      ? Array.isArray(real) && mirrored.length === real.length && mirrored.every((v, i) => v === real[i])
      : mirrored === real;
    if (!same) {
      throw new Error(
        `companion-bridge: 协议常量 ${name} 漂移（镜像 ${JSON.stringify(mirrored)} ≠ 真值 ${JSON.stringify(real)}）——` +
        "同步 companion-bridge.ts 的镜像或回退私有仓改动",
      );
    }
  };
  drift(m.runtime, "THOUGHT_PULSE_EVENT_KIND", THOUGHT_PULSE_EVENT_KIND);
  drift(m.runtime, "WISH_ADOPTED_EVENT_KIND", WISH_ADOPTED_EVENT_KIND);
  drift(m.runtime, "WISH_IGNORED_EVENT_KIND", WISH_IGNORED_EVENT_KIND);
  drift(m.sense, "USER_CHAT_EVENT_KIND", USER_CHAT_EVENT_KIND);
  drift(m.sense, "USER_CHAT_BUCKET_MS", USER_CHAT_BUCKET_MS);
  drift(m.wiring, "LTS_MEMORY_CAPTURE_MAX_PER_SESSION", LTS_MEMORY_CAPTURE_MAX_PER_SESSION);
  drift(m.wiring, "LESSON_MIN_CHARS", LESSON_MIN_CHARS);
  drift(m.wiring, "LESSON_MAX_CHARS", LESSON_MAX_CHARS);
  drift(m.wiring, "LESSON_IMPERATIVE_MARKERS", LESSON_IMPERATIVE_MARKERS);
  drift(m.wiring, "LESSON_CORRECTIVE_MARKERS", LESSON_CORRECTIVE_MARKERS);
}

// —— 缺席降级面 ——————————————————————————————————————————————
// 语义对齐 engine ports/companion-port.ts 的缺席面：车道恒 off、脉搏判定恒
// null、生产者全吞 no-op、store 家族**被使用时**才 fail-visible（/wish /journal
// 出明确错），主循环行为不受扰。

const unavailable = (): Error =>
  new Error("companion 未装配（私有仓 @wudao-org/companion[-wiring] 缺席）——宠物/伴侣功能不可用");

/** 缺席态的工具桩：**构造不炸、execute 才 fail-visible**。ui.ts 的 pet 车道
 *  extraTools 是无条件构造面（与 degradedStore 同一契约）——工具若在构造期 throw，
 *  缺席形态整个 `wudao ui` 起不来（2026-12-08 打包 dmg 实测：sidecar 握手前 exit 1）。 */
const degradedTool = (name: string): Tool => ({
  name,
  description: `${name}（companion 未装配——不可用）`,
  parameters: { type: "object", properties: {}, additionalProperties: true },
  execute: () => { throw unavailable(); },
}) as unknown as Tool;

/** 方法级 fail-visible 的 store 代理（构造不炸、使用才炸——ui.ts 无条件构造面）。 */
const degradedStore = (): CompanionStore =>
  new Proxy({}, {
    get(_t, _prop) { throw unavailable(); },
  }) as unknown as CompanionStore;

const degradedRuntime = (): BridgeCompanionRuntime => ({
  tick: async () => ({ acted: false, reason: "stopped", owner: false, injectionQueued: false }),
  snapshot: async () => degradedSnapshot(),
  takeInjection: () => undefined,
  isOwner: () => false,
  setMode: async () => { throw unavailable(); },
  getMode: () => "off",
  isAnyLaneActive: () => false,
  stop: () => { /* no-op 安全 */ },
});

const degradedSnapshot = (): CompanionSnapshot => ({
  mode: "off",
  dayUtc: new Date().toISOString().slice(0, 10),
  beatsToday: 0,
  maxBeatsPerDay: 0,
  dailyCapPermil: 0,
  budgetRemainingPermil: 0,
  drives: [],
  moodLabels: [],
  emotion: null,
  self: null,
  brain: null,
  brainWaves: null,
  lastDream: null,
  weekTrail: "",
  wishCooldownRemainingMs: 0,
  everStarted: false,
  laneModes: { main: "off", pet: "off" },
  laneEnabled: { pet: false, main: false },
}) as unknown as CompanionSnapshot;

const degradedProducers: CompanionProducers = {
  onMissionAffectOutcome: async () => { /* 全吞 no-op */ },
  onFileReverted: async () => { /* 全吞 no-op */ },
  onSessionCorrections: async () => { /* 全吞 no-op */ },
};

// —— 统一面：在场 = 真面直通 / 缺席 = 降级面 ————————————————————

/** 构造伴侣脉搏 runtime（repl 主窗道 / ui pet 道）。 */
export function createCompanionRuntime(opts: BridgeCompanionRuntimeOptions): BridgeCompanionRuntime {
  return modules !== null
    ? (modules.runtime.createCompanionRuntime as (o: BridgeCompanionRuntimeOptions) => BridgeCompanionRuntime)(opts)
    : degradedRuntime();
}

/** settings.json 读出（.wudao/companion/settings.json；缺档/缺席 → null）。 */
export async function readCompanionSettings(companionDir: string): Promise<CompanionSettings | null> {
  return modules !== null
    ? (modules.runtime.readCompanionSettings as (d: string) => Promise<CompanionSettings | null>)(companionDir)
    : null;
}

/** settings → 车道配置（缺省：两道 off / 双 false——缺席 = 无伴侣功能）。 */
export function resolveLaneConfig(s: CompanionSettings | null | undefined): CompanionLaneConfig {
  if (modules !== null) {
    return (modules.runtime.resolveLaneConfig as (v: CompanionSettings | null | undefined) => CompanionLaneConfig)(s);
  }
  // 降级面读档兼容：档上 pet 道的合法档位如实保留（主道语义恒 off——缺席不点
  // 灯）；坏值经 fail-safe off（asBeatMode 同款方向，绝不因坏档猜活）。
  const petMode: BeatMode = s?.modes?.pet === "signal" || s?.modes?.pet === "always" ? s.modes.pet : "off";
  return {
    modes: { main: "off", pet: petMode },
    lanes: { pet: false, main: false },
  };
}

/** affect 元组的 workspace 维构造器（车道归因用；缺席面不可达——车道恒关）。 */
export function laneTuple(workspace: string): (nowMs: number) => BridgeContextTuple {
  if (modules !== null) {
    return (modules.runtime.laneTuple as (w: string) => (nowMs: number) => BridgeContextTuple)(workspace);
  }
  return () => { throw unavailable(); };
}

/** mission/goal 面投影成信号输入（缺席 → 全零输入：无信号）。 */
export function readSignalInputs(deps: BridgeSignalAdapterDeps): BridgeSignalInputs {
  return modules !== null
    ? (modules.signals.readSignalInputs as (d: BridgeSignalAdapterDeps) => BridgeSignalInputs)(deps)
    : {
        nowMs: deps.nowMs,
        userAwayMs: null,
        mission: { active: false, oldestTodoSinceMs: null },
        goal: { active: false, budgetRemaining: false, lastSettlementMs: null },
      };
}

/** companion 落盘根（纯路径函数——缺席面同式）。 */
export function companionDirOf(rootDir: string): string {
  return modules !== null
    ? (modules.store.companionDirOf as (r: string) => string)(rootDir)
    : join(rootDir, ".wudao", "companion");
}

/** 创建 companion store（缺席 = 方法级 fail-visible 代理：构造不炸、使用才炸）。 */
export function createCompanionStore(rootDir: string): CompanionStore {
  return modules !== null
    ? (modules.store.createCompanionStore as (r: string) => CompanionStore)(rootDir)
    : degradedStore();
}

/** 世界感官抓取器（缺席 = 恒 null——无世界感官，只剩时序面）。 */
export function createWorldSenseFetcher(cacheDir: string): () => Promise<BridgeWorldSense | null> {
  return modules !== null
    ? (modules.sense.createWorldSenseFetcher as (d: string) => () => Promise<BridgeWorldSense | null>)(cacheDir)
    : async () => null;
}

/** person_save 工具（pet 车道常驻；缺席面不可达——车道恒关，触达即 fail-visible）。 */
export function createPersonSaveTool(store: CompanionStore): Tool {
  if (modules !== null) return (modules.people.createPersonSaveTool as (s: CompanionStore) => Tool)(store);
  return degradedTool("person_save");
}

/** 现行熏种子回写（缺席 = no-op——熏习失败绝不弄断收口）。 */
export async function appendPersonSeedsForText(
  store: CompanionStore, people: readonly PersonRow[], text: string, thoughtId: string, nowMs: number,
): Promise<void> {
  if (modules !== null) {
    await (modules.people.appendPersonSeedsForText as
      (s: CompanionStore, p: readonly PersonRow[], t: string, id: string, at: number) => Promise<void>)(
      store, people, text, thoughtId, nowMs,
    );
  }
}

/** self_save 工具（pet 车道；缺席面不可达）。 */
export function createSelfSaveTool(store: CompanionStore, evidenceSupplier: () => Promise<readonly string[]>): Tool {
  if (modules !== null) {
    return (modules.self.createSelfSaveTool as (s: CompanionStore, e: () => Promise<readonly string[]>) => Tool)(store, evidenceSupplier);
  }
  return degradedTool("self_save");
}

/** 记忆回取工具（pet 车道；缺席面不可达）。 */
export function createMemoryRecallTool(store: CompanionStore): Tool {
  if (modules !== null) return (modules.memoryRecall.createMemoryRecallTool as (s: CompanionStore) => Tool)(store);
  return degradedTool("memory_recall");
}

/** 标记识别（fail-closed：缺席恒 null = 照常 silent）。 */
export function decidePulseSpoken(answerText: string): { readonly text: string } | null {
  return modules !== null
    ? (modules.spoken.decidePulseSpoken as (t: string) => { readonly text: string } | null)(answerText)
    : null;
}

/** 通知卡渲染串（缺席面不可达——decide 恒 null 先挡）。 */
export function renderPulseSpokenNotice(text: string): string {
  return modules !== null
    ? (modules.spoken.renderPulseSpokenNotice as (t: string) => string)(text)
    : `💓 [脉搏] ${text}\n详情 /pulse`;
}

/** speak 线事件行构造（幂等键 spoken-<thoughtId>；缺席面不可达）。 */
export function pulseSpokenEvent(thoughtId: string, text: string, nowMs: number): {
  readonly sourceId: string;
  readonly kind: string;
  readonly payload: unknown;
  readonly atMs: number;
} {
  return modules !== null
    ? (modules.spoken.pulseSpokenEvent as (id: string, t: string, at: number) => {
      readonly sourceId: string; readonly kind: string; readonly payload: unknown; readonly atMs: number;
    })(thoughtId, text, nowMs)
    : { sourceId: `spoken-${thoughtId}`, kind: "pulse-spoken", payload: { text }, atMs: nowMs };
}

/** 只认指令之后产出的收口判定（缺席恒 null = 本轮无产出）。 */
export function answerAfterDirective(
  messages: readonly { readonly role: string; readonly content: unknown }[],
  directive: string,
): string | null {
  return modules !== null
    ? (modules.spoken.answerAfterDirective as
      (m: readonly { readonly role: string; readonly content: unknown }[], d: string) => string | null)(messages, directive)
    : null;
}

/** 共享生产者束（缺席 = 全吞 no-op 束——记账绝不弄断任何回执）。 */
export function createCompanionProducers(opts: BridgeCompanionProducersOptions): CompanionProducers {
  return modules !== null
    ? (modules.producer.createCompanionProducers as (o: BridgeCompanionProducersOptions) => CompanionProducers)(opts)
    : degradedProducers;
}

/** 稳定哈希（念头行幂等 id 口径；缺席面 = 同式 FNV-1a 本地镜像——确定性保持）。 */
export function hashString(s: string): number {
  if (modules !== null) return (modules.companion.hashString as (v: string) => number)(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** 反思产出抽教训行（缺席恒 null——反思红线：没说出口的教训绝不编）。 */
export function draftLessonFromAnswer(
  answerText: string,
  subject: BridgeReflectionSubject,
): { readonly text: string } | null {
  return modules !== null
    ? (modules.companion.draftLessonFromAnswer as
      (t: string, s: BridgeReflectionSubject) => { readonly text: string } | null)(answerText, subject)
    : null;
}

/** 用户消息 → lesson 候选（缺席 = 恒空——宁缺勿滥的缺席面就是无）。 */
export function extractLessonCandidates(texts: readonly string[], cap?: number): readonly string[] {
  return modules !== null
    ? (modules.wiring.extractLessonCandidates as (t: readonly string[], c?: number) => readonly string[])(texts, cap)
    : [];
}
