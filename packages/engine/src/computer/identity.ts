// 调研 143 #3（pi-computer-use view.ts 的 identityConfidence 面；143-2 的
// diff 投影只回退了变化预算，本弧补身份置信度）—— 元素身份匹配的置信度
// 构造 + 双阈值分档。
// 置信度来源裁定：ComputerVisionSeam 无置信面（只有 store/modelAccepts
// Images——图片投递门控是 143 #4 的弧），按匹配结构构造：
//   · 帧对齐置信度 = 当前帧身份键在旧帧的命中率（pi `changesBetween` 的
//     identityConfidence 公式换我方身份键 role|title|x,y——[eN] 编号是当次
//     快照位置序号，跨帧比编号无意义）；
//   · 稳定 ID 解析置信度 = 1/候选数（`ax:` 撞名多候选歧义——130-C1 的
//     「撞了取首个」在这里拿到它的诚实度量）。
// 双阈值（常量单点；纯函数可注入阈值=单点改动的可测性）：
//   ≥HIGH（0.9）→ 精确身份结果（diff 投影照出 / 唯一候选直达）；
//   [LOW,HIGH)（0.5–0.9）→ 结果附 reason 码 + 自动回退全量观察
//     （identity-low-confidence 标注，模型拿完整表自判）；
//   <LOW（0.5）→ 拒绝执行动作（防打错目标；观察是读面——读不拒绝，
//     下阈在 diff 站点同样回退全量，只在动作站点升级为拒）。
import { observeRefEntry, type ObserveTable } from "./exec.js";

/** 高阈：≥ 此值 = 精确身份结果。 */
export const IDENTITY_CONFIDENCE_HIGH = 0.9;
/** 低阈：< 此值 = 拒绝执行动作（防打错目标）。 */
export const IDENTITY_CONFIDENCE_LOW = 0.5;
/** 最小表规模守卫（pi 同值）：当前帧身份数 ≤ 此值不启用置信门——小表
 * 对齐天然可靠，门只会误伤。 */
export const IDENTITY_CONFIDENCE_MIN_ELEMENTS = 8;

/** 双阈值（可注入；缺省=模块常量单点）。 */
export interface IdentityThresholds {
  readonly high: number;
  readonly low: number;
}

export const DEFAULT_IDENTITY_THRESHOLDS: IdentityThresholds = {
  high: IDENTITY_CONFIDENCE_HIGH,
  low: IDENTITY_CONFIDENCE_LOW,
};

export type IdentityConfidenceBand = "high" | "middle" | "low";

/** 置信度 → 档（纯；边界含 low：≥high=high、[low,high)=middle、<low=low）。 */
export function identityConfidenceBand(
  confidence: number,
  t: IdentityThresholds = DEFAULT_IDENTITY_THRESHOLDS,
): IdentityConfidenceBand {
  if (confidence >= t.high) return "high";
  if (confidence >= t.low) return "middle";
  return "low";
}

/** 身份键（role|title|x,y——diff 对齐与置信度共一把尺，单源）。 */
export function identityKeyOfEntry(e: { readonly role: string; readonly title: string; readonly x?: number; readonly y?: number }): string {
  return `${e.role}|${e.title}|${e.x ?? ""},${e.y ?? ""}`;
}

/** 元素行 → 身份键。行不合形 → undefined（不猜）。 */
export function observeIdentityKey(line: string): string | undefined {
  const e = observeRefEntry(line);
  return e === undefined ? undefined : identityKeyOfEntry(e);
}

/** 帧对齐置信度（纯）：当前帧身份键在旧帧的命中率。空当前帧 → 1（无元素
 * 即无歧义）；空旧帧 → 0（当前帧全是新身份）。无身份行的表按 1 计（与
 * diff 的空投影回退语义一致——身份不可知时置信度不添乱）。 */
export function frameIdentityConfidence(previous: ObserveTable, current: ObserveTable): number {
  let total = 0;
  let hit = 0;
  const before = new Set<string>();
  for (const l of previous.elementLines) {
    const k = observeIdentityKey(l);
    if (k !== undefined) before.add(k);
  }
  for (const l of current.elementLines) {
    const k = observeIdentityKey(l);
    if (k === undefined) continue;
    total += 1;
    if (before.has(k)) hit += 1;
  }
  return total === 0 ? 1 : hit / total;
}

/** 当前帧可对齐身份数（置信门的最小规模守卫用）。 */
export function countIdentityElements(table: ObserveTable): number {
  let n = 0;
  for (const l of table.elementLines) if (observeIdentityKey(l) !== undefined) n += 1;
  return n;
}

/** 稳定 ID 解析置信度（纯）：候选数 → 1/N。唯一=1（直达）；撞名 N=1/N
 * （多候选歧义）；0 候选=0（无匹配本就不解析，置信度不背锅）。 */
export function stableIdConfidence(candidates: number): number {
  if (candidates <= 0) return 0;
  return 1 / candidates;
}

/** 回退全量观察的标注行（reason 码 + 置信度值 + 双阈值 + 自判指引）——
 * diff 站点（中间带/下阈都回退全量）与动作站点中间带（拒执行+附全量表）
 * 共用。 */
export function renderIdentityFallbackNote(confidence: number, t: IdentityThresholds = DEFAULT_IDENTITY_THRESHOLDS): string {
  const c = confidence.toFixed(2);
  return `[identity-low-confidence] 元素身份匹配置信度 ${c}（低于高阈 ${t.high}；双阈 high≥${t.high} / low<${t.low}）——reason: identity-low-confidence；已自动回退全量观察，请以完整元素表自行核对目标，用精确 [eN] 编号重发动作。`;
}
