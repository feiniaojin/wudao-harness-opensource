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
export function isReceiptNotice(text: string): boolean {
  const t = text.trimStart().replace(/^[↩↪]\s*/, "");
  return t.startsWith("耗时 ") || t.startsWith("已恢复 ");
}
