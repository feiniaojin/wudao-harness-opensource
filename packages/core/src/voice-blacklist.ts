// 2026-12-03 §4.2（spec 2026-12-03-provider-modal-and-pet-speech-design）。
// 落点 supersession：原计划放 cli companion-spoken，但消费方有两个且跨包——
// cli 的 settle 降级（落史前的闸，Task 8 接线）与 server 的会话投影（史已
// 落盘仍要挡）——故落 core，一个拼写两张脸一致。纯函数、零 IO、时间不入模块。

/** 2026-12-03 §4.2 — 声音黑名单：说出档的确定性防线。
 *  fail-closed：命中 → 调用方降级为沉默（宁可不说话，不念日志）。
 *  词表纪律：宁可漏掉新造的黑话（few-shot 压概率），不可误杀正常话——
 *  模式一律结构化（第 N 拍 / v\d+ / memory:哈希），不拦裸单字。
 *  共享拼写：cli settle 降级与 server 会话投影共用这一个表。 */
const VOICE_BLACKLIST: readonly RegExp[] = [
  /落盘/,
  /第\s*\d+\s*拍/,
  /本拍/,
  /v\d+/,
  /memory:[0-9a-f]{4,}/,
  /出处\s*\d+\s*条/,
  /档位/,
  /水位/,
  /降频/,
  /低鸣/,
  /守夜/,
  /潮汐/,
  /梦账/,
  /票根/,
  /问候四档/,
  /自省报告/,
];

export function spokeNaturally(text: string): boolean {
  return !VOICE_BLACKLIST.some((re) => re.test(text));
}
