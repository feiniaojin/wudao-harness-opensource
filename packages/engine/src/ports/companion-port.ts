// CompanionPort —— 伴侣（果蝇大脑，私有仓 wudao-brain）的注入缝。
// kernel-architecture spec §2.5 缝 6（P4 T4.2d 落地）：
//   - 公开仓的 engine **不得** import 私有伴侣包（红线：
//     本包源内对私有包名零字面命中——开源即断）；
//   - engine 定义本端口（伴侣轮工具面/脉搏裁决/回退生产者/愿望-日记 runner
//     的存储面），companion-wiring（私有仓）在 wiring 适配文件里实现之；
//   - 入口装配期可选注入；**缺席 = 无伴侣功能优雅降级**（laneOfSessionId
//     恒 main、脉搏判定恒 null、生产者束全吞 no-op——主循环行为不受扰）。
// 类型镜像：./companion-types.ts；typeof 面：
// ./companion-port-shape*.generated.ts（两个 brain 包各一）。
import type { CompanionPortShape } from "./companion-port-shape.generated.js";
import type { CompanionPortShape2 } from "./companion-port-shape2.generated.js";
import type { CompanionProducers, CompanionSettings, PulseSpokenLine } from "./companion-types.js";

/** 端口全集（companion-wiring 面 + companion 面的并）。 */
export type CompanionPort = CompanionPortShape & CompanionPortShape2;

// —— 缺席降级面（bind 前/永不 bind 时的行为等价物）———————————————
// 语义：无伴侣功能——车道恒归 main（主循环路径），脉搏/回退生产者 no-op
// 全吞（与 companion-wiring「方法永不 reject（全吞面）」契约一致），
// store 家族在**被使用时**才 fail-visible（/wish /journal 面给出明确错）。
const degradedProducers: CompanionProducers = {
  onMissionAffectOutcome: async () => {},
  onSessionCorrections: async () => {},
  onRewindApplied: async () => {},
} as unknown as CompanionProducers;

const degraded: CompanionPort = {
  laneOfSessionId: () => "main",
  decidePulseSpoken: (): PulseSpokenLine | null => null,
  createDriverCompanionProducers: () => degradedProducers,
  createCompanionStore: () => {
    throw new Error("companion 未装配（CompanionPort 缺席）——/wish、/journal 及伴侣功能不可用");
  },
  utcDay: (nowMs: number) => new Date(nowMs).toISOString().slice(0, 10),
  resolveLaneConfig: (s: CompanionSettings | null | undefined) => ({
    modes: { main: "off" as const, pet: s?.modes?.pet ?? ("off" as const) },
    lanes: { pet: false, main: false },
  }),
  isDriveId: () => false,
  WISH_KINDS: [],
  WISH_EVENT_KIND: "wish",
  WISH_ADOPTED_EVENT_KIND: "wish-adopted",
  WISH_IGNORED_EVENT_KIND: "wish-ignored",
} as unknown as CompanionPort;

let bound: CompanionPort = degraded;

/** 装配点绑定（cli/src/kernel-bindings.ts ← wudao-brain 的 wiring 适配实现）。幂等。 */
export function bindCompanionPort(port: CompanionPort): void {
  bound = port;
}

/** 取用伴侣面；未装配时返回降级面（优雅降级，绝不抛错——与 ProviderPort
 * 的 fail-fast 不同：companion 是可选器官，缺席不阻断主循环）。 */
export function companionPort(): CompanionPort {
  return bound;
}

export type * from "./companion-types.js";
