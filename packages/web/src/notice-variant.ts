// 通知变体制（DESIGN-SYSTEM §6.4 / Phase 2 ①）——语义（警示/成功/陈述）由
// 通知**变体**承担（语义色 + 前导 SVG 细线字形），不由文案位图 emoji 承担。
//
// 为什么曾有**渲染面识别**：notify 的单一 string 形态是贯穿 views/notes/
// 回执管线的线格式（omega99-202/204 等源钉测试锁死了
// `` notify(`⚠️ X 失败：${…}`) `` 的前缀+插值形），前缀本身就是变体信号——
// 它在运行时随文本流到渲染面，在这里被剥离并翻译成变体。
//
// 144 P1（2026-12-16 ⚠️ 前缀清退）：**显式 variant 参数路线已落地**——notify
// 及其管线（LocalNote/appendNotice/stampNote/mergeLocalNotes → StampedNotice）
// 携带可选 variant，渲染面优先读它。源码调用点不再写 ⚠️/✅/ℹ️ 前缀（新代码
// 禁令自此成为全量事实）；本模块的前缀识别**退为兜底**，只服务两类外部来源：
// 引擎/运行时拼串（如 attachments 之外的 server 错误串）与历史持久化文本。

/** 三态变体：warn=警示（琥珀）、ok=成功回执（绿）、info=陈述（中性，缺省）。 */
export type NoticeVariant = "info" | "ok" | "warn";

/** 144 P4 §4（P3 遗留裁定）——纯拒绝族（「运行中无法…」）降 toast-only：
 * 拒绝是「什么都没发生」的瞬态守卫反馈，不是会话事实，不进持久转录
 * （判据见弧报告 §5）。transient=true 走 toast 单通道；完成/失败回执
 * （已删除会话、submit 失败……）仍是双呈现——它们是会话里发生过的事。 */
export interface NotifyOptions {
  readonly transient?: boolean;
}

/** notify 的规范签名（宽参函数对窄参 prop 类型结构兼容——消费面按需收窄）。 */
export type NotifyFn = (text: string, variant?: NoticeVariant, opts?: NotifyOptions) => void;

/** 识别结果：变体 + 剥离前缀后的正文。 */
export interface ClassifiedNotice {
  readonly variant: NoticeVariant;
  readonly text: string;
}

// 前缀字形 → 变体。⚠(U+26A0)/ℹ(U+2139) 可带可不带变体选择符 U+FE0F（源码
// 里两种写法都出现过）；前缀后的分隔空白一并剥掉（居中胶囊不留半空格）。
// ⚠→warn、✅(U+2705)→ok、ℹ→info（=缺省态，仅剥字形）。
const PREFIX_TO_VARIANT: ReadonlyArray<readonly [NoticeVariant, RegExp]> = [
  ["warn", /^⚠️?\s*/u],
  ["ok", /^✅\s*/u],
  ["info", /^ℹ️?\s*/u],
];

/**
 * 纯函数：识别并剥离通知文本的前导 emoji 前缀。
 * 纯文本（无前缀）原样返回、变体 info；⚠️ 出现在句中（非前导）不动。
 */
export function classifyNotice(text: string): ClassifiedNotice {
  for (const [variant, prefix] of PREFIX_TO_VARIANT) {
    if (prefix.test(text)) return { variant, text: text.replace(prefix, "") };
  }
  return { variant: "info", text };
}
