// 调研 143 #2（dsh diff.ts 同源 + pi view.ts 的变化预算面）—— 观察 diff
// 投影：连续 observe 只投影变化区（全量→diff），配合既有 [eN] ref 语义
//（lastObservation 仍整对覆写为新全量表——ref 解析/陈旧拒绝照旧；diff 只
// 改回执，不改状态）。
// 裁定：
//   · 身份=role+title+位置（@cx,cy）——dsh 的 frame 等价物；纯编号平移
//     （顶部插入使后续改号）不算变化（编号属当次快照，247 纪律）。
//   · 当前行用当前 index（+/~ 带新表 [eN]）；移除行不印旧编号。
//   · 变化超预算（字节封顶或占比过高）→ 回退全量（pi 变化预算纪律的简化
//     形）。
//   · 换 app/换窗口 → 全量（diff 只在同窗内成立）。
// 调研 143 #3 增量：identity 门（opt-in 第 4 参）——帧对齐置信度低于高阈
// 且当前帧身份数过最小规模守卫 → 回退全量并带 identityConfidence 值
//（调用侧附 identity-low-confidence 标注；读面永不拒绝——下阈的「拒动作」
// 在动作面，见 controls.ts）。
import { isEmptyObservation, observeRefEntry, type ObserveTable } from "./exec.js";
import { IDENTITY_CONFIDENCE_MIN_ELEMENTS, countIdentityElements, frameIdentityConfidence, identityKeyOfEntry } from "./identity.js";

/** diff 投影缺省字节预算（小于全量观察预算 24k——投影就该比全量小一档）。 */
export const OBSERVE_DIFF_MAX_BYTES = 8_000;
/** 变化行数绝对上限（超过 → 全量）。 */
export const OBSERVE_DIFF_MAX_LINES = 100;
/** 变化占比上限（变化行/较大表行数；仅当表 >20 行才启用——小表投影无意义）。 */
export const OBSERVE_DIFF_RATIO = 0.65;
/** 占比守卫的最小表规模。 */
export const OBSERVE_DIFF_RATIO_MIN_ROWS = 20;

/** 无变化标记（dsh "(no accessibility changes)" 的中文等价物）。 */
export const OBSERVE_DIFF_NO_CHANGE = "（元素表与上次观察一致——无变化）";

/** diff 投影结果：diff=投影文本；full=回退全量（调用侧保留原回执）；
 * identityConfidence ≠ undefined = 因身份置信度回退（143 #3——附实测值，
 * 调用侧给 identity-low-confidence 标注）。 */
export type ObservationDiff =
  | { readonly kind: "diff"; readonly text: string }
  | { readonly kind: "full"; readonly identityConfidence?: number };

interface ElementIdentity {
  readonly key: string;
  readonly line: string;
  /** 编号平移归一后的行（[eN] 换成占位符——只比内容）。 */
  readonly normalized: string;
}

/** 行 → 身份条目（identity.ts 的身份键单源 + 归一行）。 */
function identityOf(line: string): ElementIdentity | undefined {
  const e = observeRefEntry(line);
  if (e === undefined) return undefined;
  return { key: identityKeyOfEntry(e), line, normalized: line.replace(/\[(e[1-9][0-9]{0,4})\]/, "[e#]") };
}

/** 全量→全量元素 diff（纯）：身份对齐两帧，removed `-`/added `+`/changed
 * `~`（当前行用当前 index）；无变化 → NO_CHANGE 标记；身份置信度（opt-in）
 * /超预算/换窗 → full。identity 门先于变化预算——对齐不可信时变化计数无
 * 意义（pi identityLow 优先于 overBudget 的同序）。 */
export function projectObservationDiff(
  previous: ObserveTable,
  current: ObserveTable,
  maxBytes: number = OBSERVE_DIFF_MAX_BYTES,
  identity?: { readonly high: number },
): ObservationDiff {
  if (previous.app !== current.app || previous.window !== current.window) return { kind: "full" };
  if (isEmptyObservation(previous) || isEmptyObservation(current)) return { kind: "full" };
  const before = new Map<string, ElementIdentity>();
  for (const l of previous.elementLines) {
    const id = identityOf(l);
    if (id !== undefined) before.set(id.key, id);
  }
  const after = new Map<string, ElementIdentity>();
  for (const l of current.elementLines) {
    const id = identityOf(l);
    if (id !== undefined) after.set(id.key, id);
  }
  // 调研 143 #3 — 身份置信度门：对齐命中率低于高阈（且当前帧规模过守卫）
  // → diff 不可信，回退全量并附实测值（reason: identity-low-confidence）。
  if (identity !== undefined && countIdentityElements(current) > IDENTITY_CONFIDENCE_MIN_ELEMENTS) {
    const confidence = frameIdentityConfidence(previous, current);
    if (confidence < identity.high) return { kind: "full", identityConfidence: confidence };
  }
  const lines: string[] = [];
  for (const [key, id] of before) {
    if (!after.has(key)) lines.push(`- ${id.line.trim().replace(/^\[(e[1-9][0-9]{0,4})\]\s*/, "")}`);
  }
  for (const [key, id] of after) {
    const old = before.get(key);
    if (old === undefined) lines.push(`+ ${id.line.trim()}`);
    else if (old.normalized !== id.normalized) lines.push(`~ ${id.line.trim()}`);
  }
  if (lines.length === 0) return { kind: "diff", text: OBSERVE_DIFF_NO_CHANGE };
  // 变化预算：绝对行数 / 占比（大表）超限 → 全量（诚实回退，投影不该比
  // 全量更贵）。
  const rows = Math.max(before.size, after.size);
  if (lines.length > OBSERVE_DIFF_MAX_LINES
    || (rows > OBSERVE_DIFF_RATIO_MIN_ROWS && lines.length / rows > OBSERVE_DIFF_RATIO)) {
    return { kind: "full" };
  }
  const text = lines.join("\n");
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "full" };
  return { kind: "diff", text };
}

/** diff 投影回执（head 声明投影语义——未列出元素未变化、编号属新表、失效
 * ref 会得到重新观察指引——既有 stale-ref 出路的用户语）。 */
export function renderDiffReceipt(app: string, window: string, diffText: string): string {
  return [
    `已观察 ${app} 窗口「${window}」——与上次观察相比仅列出变化（+ 新增 / ~ 变化 / - 消失；未列出的元素未变化）。`,
    `ref 编号以本次观察为准；旧编号失效时工具会指引重新 screen_observe，也可用 @ax: 稳定 ID 直达。`,
    diffText,
  ].join("\n");
}
