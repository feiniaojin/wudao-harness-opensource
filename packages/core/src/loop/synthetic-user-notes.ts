// R1 评审修复项 2——「合成 user 注入」的单一拒收清单。
//
// 背景：buildMinimalQueryCandidate（compaction-candidates.ts，调研弧 R1 的
// hmin 地板）要挑「最新真实用户问题」，但 loop 会往 state.messages 里推**很
// 多** user 角色的合成注入（续跑/恢复/门控/预算注记）——它们不是用户输入。
// 旧判据只滤 internalContinuation/SUMMARY_MARKER/空白，这些注入全会被当成
// 「真实问题」选中。本模块是那份**唯一清单**：新增合成注入时只改这里，
// hmin 判据自动跟上（清单被 compaction 侧消费；loop 侧注入点保持不动——
// 四条冻结常量本就定义在 loop-synthetics，这里 import 复用，单一真值）。
//
// 依赖方向：本文件是叶子（仅 import loop-synthetics 的常量，后者零依赖），
// 永不 import loop.ts——compaction 域经 compaction-candidates 消费本文件，
// 不成环（loop-synthetics 头注的单向律同样适用于此）。
import {
  OUTPUT_LIMIT_NUDGE,
  EMPTY_FINAL_NUDGE,
  TURN_RECOVERY_NOTE,
  CONTENT_FILTER_GUIDANCE,
} from "./loop-synthetics.js";

/** 合成 user 注入的拒收前缀/全文。四条冻结常量逐字引用（单一真值——改文案
 *  只改 loop-synthetics）；内联注入按其稳定前缀收录（来源行号注记，新增
 *  注入点时同步本表）：
 *   · loop.ts:1715 `[prompt blocked] …`（prompt 门拒绝的替换消息）
 *   · loop.ts:4059 `[stop blocked] …`（stop-hook 拉回补课）
 *   · loop.ts:1871 `[context rule …]`（M62 门控上下文规则注入）
 *   · loop.ts:1822-1838 stop-gate 注入（plan/todo/verify 三形，均以
 *     "[system note: " 开头）与 subagent.ts:220 GRACE_NOTE 同前缀
 *   · loop.ts:2318 轮预算/检查点注记载荷（`<system_note>` 包裹）
 *   · loop.ts formatTimeReminderNote（`[current time: …]`，随注记通道落地） */
export const SYNTHETIC_USER_NOTE_PREFIXES: readonly string[] = [
  OUTPUT_LIMIT_NUDGE,
  EMPTY_FINAL_NUDGE,
  TURN_RECOVERY_NOTE,
  CONTENT_FILTER_GUIDANCE,
  "[prompt blocked] ",
  "[stop blocked] ",
  "[context rule ",
  "[system note: ",
  "<system_note>",
  "[current time: ",
];

/** Pure：content 是否命中合成 user 注入清单（前缀匹配——冻结常量全文命中，
 *  模板形按前缀命中）。真用户几乎不可能以这些注入前缀开头开问题。 */
export function isSyntheticUserNote(content: string): boolean {
  for (const p of SYNTHETIC_USER_NOTE_PREFIXES) {
    if (content.startsWith(p)) return true;
  }
  return false;
}
