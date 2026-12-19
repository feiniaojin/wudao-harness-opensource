// turn-summary.ts — 用户裁定 12-18 回合总结卡（v5a 终形）的解析纯函数（零依赖）。
// stats 回执文本（engine formatRunStats 的产物，「耗时 X · 模型 Y · 工具 Z
// (N 次)」族）→ 卡的结构化数据；engine 侧文本构造零改动（卡是渲染层的
// 形变，见 docs/superpowers/specs/2026-12-18-turn-summary-card-design.md）。
//
// 宽松度契约（对着 formatRunStats 的 omit 族定的，宁容勿严）：
//   · 模型段可整段缺席（llmMs===null 的脚本模型/未知网关回合）；
//   · 工具段可整段缺席（0 次工具调用的纯问答）；
//   · 次数可缺席（防御形——engine 现行总在工具段后带 (N 次)）；
//   · 时长四形全收（engine formatMs 同源）：`<1s`（记 0ms，显示仍用原文）、
//     `2.8s`、`3m07s`、`1h04m`；「(61 次)」与「(3次)」两种间距都容；
//   · 尾缀段（断流重连/等待较久/缓存债）不参与解析、不影响成卡。
// 失败契约：「耗时」前缀不成、或总段时长不成形、或在场段时长畸形 → 整体
// null（调用方回退旧纯文本行，零形变——不拿半张卡冒充）。

/** 一条回合计量的解析结果。ms 数只供分段占比计算；显示一律用 *Text 原文
 * （formatMs 四形里 `<1s` 无 ms 可言，ms 往返会丢形——原文才是唯一诚实源）。 */
export interface TurnStats {
  readonly totalMs: number;
  readonly totalText: string;
  readonly modelMs?: number;
  readonly modelText?: string;
  readonly toolMs?: number;
  readonly toolText?: string;
  readonly toolCount?: number;
}

/** formatMs 的四形 → ms；`<1s` 记 0（亚秒回合的分段全为 0，条自然省略，
 * 头行仍如实显示原文）。非法形 → null。纯函数。 */
function durToMs(tok: string): number | null {
  if (tok === "<1s") return 0;
  const m = tok.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/);
  if (m === null) return null;
  const h = m[1] !== undefined ? Number(m[1]) : 0;
  const min = m[2] !== undefined ? Number(m[2]) : 0;
  const sec = m[3] !== undefined ? Number(m[3]) : 0;
  if (h === 0 && min === 0 && sec === 0) return null;
  return Math.round(((h * 60 + min) * 60 + sec) * 1000);
}

/** 「标签 + 单 token 时长」的取词（engine 用 ` · ` 连接，\S+ 恰取一个时长
 * token；畸形 token 由 durToMs 拦下整体失败）。 */
const segToken = (text: string, label: string): string | undefined =>
  text.match(new RegExp(`${label}\\s+(\\S+)`))?.[1];

/** stats 回执文本 → TurnStats；不成形 → null。纯函数（弧外提可测文件）。 */
export function parseTurnStats(text: string): TurnStats | null {
  const t = text.trim();
  const totalText = t.match(/^耗时\s+(\S+)/)?.[1];
  if (totalText === undefined) return null;
  const totalMs = durToMs(totalText);
  if (totalMs === null) return null;
  // 段在场但时长畸形（非 formatMs 四形）→ 整体失败回退，不静默丢段。
  const modelText = segToken(t, "模型");
  const toolText = segToken(t, "工具");
  const modelMs = modelText !== undefined ? durToMs(modelText) : undefined;
  const toolMs = toolText !== undefined ? durToMs(toolText) : undefined;
  if (modelMs === null) return null;
  if (toolMs === null) return null;
  const toolCount = t.match(/\((\d+)\s*次\)/)?.[1];
  return {
    totalMs,
    totalText,
    ...(modelMs !== undefined ? { modelMs, modelText: modelText! } : {}),
    ...(toolMs !== undefined ? { toolMs, toolText: toolText! } : {}),
    ...(toolCount !== undefined ? { toolCount: Number(toolCount) } : {}),
  };
}
