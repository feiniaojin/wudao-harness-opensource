// receipt-shape.ts — 墨玉 §D4 的回执识别（纯函数，零依赖）：哪些系统通知是
// 「机器回执」（耗时统计、会话恢复）——它们走安静 meta 行（caption/text-3、
// 无底无边），不是满宽 surface-2 小卡。0.5.x 真机会话里每回合一张
// 「耗时 12.4s · 模型 8.1s · 工具 4.3s (2 次)」满宽卡，是「回执当卡片」的
// 典型：一屏三张，正文反被压。
//
// 边界：只认本产品自己写出的回执句式（前缀固定、可枚举）；模型输出/用户
// 输入永不进这里（通知面本来就只承载 harness 的内部状态）。宁窄勿宽：
// 误判成回执的通知只是失去卡片框（信息仍在），误判不足只是少降噪。
// 恢复回执由服务端落历史（agent-driver：「↩ 已恢复 <会话>——这一轮开始前
// 它是这个样子」），带一个箭头字形前缀——识别前先剥掉（↩/↪ 两版都用过）。
// 148 走查弧 F（九件之 3 收尾）：web 侧恢复车道的回执族并入枚举（「已恢复，
// 回到列表可继续」/「已存在同名会话」/「回收站里已没有…」/「恢复失败：」
// ——use-session-panels 的 notify 句式）。动因：摘要条折叠加到 buddy 后，
// 空会话上的动作回执会被折进「N 条动态」（即时反馈闭环是保持项——回执
// 必须可见）；ChatColumn/HistoryList 的折叠门据此豁免回执形。
//
// 弧 L B（走查三件之 2）——回执分两形，各有各的安静语言：
//   "stats"  耗时统计（「耗时 … · 模型 … · 工具 … (N 次)」，run 落定的
//            settle 收据）→ 回合收尾的 reply-meta 细线行（hair-1 上缘 +
//            caption text-3，116 弧 B「回合分隔=留白+时间戳细线」同款）。
//   "event"  恢复/动作回执（↩/↪ 已恢复、恢复车道 notify 族）→ 自己的
//            事件行（居中安静行——恢复是发生过的「事件」，不是本回合的
//            计量；绝不与耗时统计同卡）。
export function isReceiptNotice(text: string): boolean {
  return receiptKind(text) !== null;
}

/** 弧 L B：回执的形别。null = 不是回执（普通通知，各自成行/照旧折叠）。 */
export function receiptKind(text: string): "stats" | "event" | null {
  const t = text.trimStart().replace(/^[↩↪]\s*/, "");
  if (t.startsWith("耗时 ")) return "stats";
  if (
    t.startsWith("已恢复") ||
    t.startsWith("已存在同名会话") ||
    t.startsWith("回收站里已没有") ||
    t.startsWith("恢复失败：")
  ) {
    return "event";
  }
  return null;
}
