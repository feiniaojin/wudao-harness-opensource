import { describe, expect, it } from "vitest";
import {
  calibrateMessages,
  totalCalibrated,
  usageAnchoredRequestTokens,
  type UsageAnchor,
} from "../src/compaction/usage-calibration.js";
import type { AgentMessage } from "../src/types.js";

// Kimi Code r7 Item 1 —— usage 锚定的逐消息 token 校准。估算器（CJK 加权字符
// 估算）在长会话里漂移会复利；provider 回报的真实 usage 是唯一免费的高频
// 真值。这些测试钉住校准的三个主张：
//   ① 锚点处精确：锚点区段的累计值恰等于回报值；
//   ② 锚点间按比例分摊：区段增量按 base 估计比例摊到中间消息；
//   ③ 锚点之后/之前保持 base（无锚约束），累计曲线单调不减。

/** n 条纯 ASCII user 消息，每条恰好 base=100 token（400 字符 / 4）。 */
const ascii = (n: number): AgentMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: "user" as const, content: String(i).padStart(2, "0") + "x".repeat(398) }));

const baseOf = (n: number): number => 100 * n;

describe("calibrateMessages — usage 锚定校准", () => {
  it("无锚点 → 全部消息保持 base 估计（恒等变换）", () => {
    const msgs = ascii(6);
    const est = calibrateMessages(msgs, []);
    expect(est.map((e) => e.calibratedTokens)).toEqual(msgs.map(() => baseOf(1)));
    expect(est.every((e) => !e.anchored)).toBe(true);
    expect(totalCalibrated(est)).toBe(baseOf(6));
  });

  it("单个锚点：锚点累计恰等于回报值，锚点消息吃精确残差", () => {
    const msgs = ascii(8);
    // 前 4 条 base 合计 400；provider 报 500（估算漂移 +25%）
    const anchors: UsageAnchor[] = [{ messageIndex: 3, reportedTokens: 500 }];
    const est = calibrateMessages(msgs, anchors);
    // ① 锚点前（index < 3，首个锚点之前无下界约束）保持 base
    expect(est[0]?.calibratedTokens).toBe(100);
    expect(est[1]?.calibratedTokens).toBe(100);
    expect(est[2]?.calibratedTokens).toBe(100);
    // ② 锚点消息吃残差：500 - 300 = 200（> base 100，向上校准）
    expect(est[3]?.calibratedTokens).toBe(200);
    expect(est[3]?.anchored).toBe(true);
    // ③ 锚点之后保持 base
    expect(est[4]?.calibratedTokens).toBe(100);
    // 锚点区段累计恰等于回报值
    expect(totalCalibrated(est.slice(0, 4))).toBe(500);
  });

  it("两个锚点：中间消息按 base 比例分摊增量，末锚累计精确", () => {
    const msgs = ascii(12);
    const anchors: UsageAnchor[] = [
      { messageIndex: 2, reportedTokens: 250 }, // base 300 → 回报 250（低报：锚不拉低曲线，见下一测试）
      { messageIndex: 8, reportedTokens: 1000 }, // 锚 2 → 锚 8 区段：1000 - 曲线[2]
    ];
    const est = calibrateMessages(msgs, anchors);
    // 首锚 = max(base 300, 250) = 300（低报不拉低——过高估算是压缩阈值的安全方向）
    expect(totalCalibrated(est.slice(0, 3))).toBe(300);
    // 末锚累计恰等于回报值 1000（浮点比例摊派 + 锚点吃残差 ⇒ 区段和精确）
    expect(totalCalibrated(est.slice(0, 9))).toBeCloseTo(1000, 6);
    // 区段 (2..8] 增量 = 1000 - 300 = 700，6 条消息按 base 比例（各 100/600）
    // 摊派 → 中间 5 条各 ≈ 700*(100/600)，锚点消息吃残差
    const segment = est.slice(3, 9);
    expect(segment.slice(0, 5).every((e) => Math.abs(e.calibratedTokens - (700 * 100) / 600) < 1e-9)).toBe(true);
    expect(est[8]?.anchored).toBe(true);
    expect(segment.reduce((n, e) => n + e.calibratedTokens, 0)).toBeCloseTo(700, 9);
    // 锚点之后保持 base
    expect(est[9]?.calibratedTokens).toBe(100);
    expect(est[11]?.calibratedTokens).toBe(100);
  });

  it("锚点单调钳制：后锚低报不回拉曲线（Kimi L1016-1020 的单调钳制）", () => {
    const msgs = ascii(6);
    const anchors: UsageAnchor[] = [
      { messageIndex: 1, reportedTokens: 400 },
      { messageIndex: 4, reportedTokens: 300 }, // 回报回退——必须钳到 ≥ 400
    ];
    const est = calibrateMessages(msgs, anchors);
    let cum = 0;
    let prev = 0;
    for (const e of est) {
      cum += e.calibratedTokens;
      expect(cum).toBeGreaterThanOrEqual(prev); // 累计曲线单调不减
      prev = cum;
    }
    // 第二锚点被钳到 400：区段 (1..4] 增量为 0
    expect(totalCalibrated(est.slice(0, 5))).toBe(400);
  });

  it("锚点排序无关 + 越界/非法锚点被丢弃（防御）", () => {
    const msgs = ascii(4);
    const est = calibrateMessages(msgs, [
      { messageIndex: 9, reportedTokens: 999 }, // 越界
      { messageIndex: -1, reportedTokens: 999 }, // 负索引
      { messageIndex: 2, reportedTokens: 260 },
      { messageIndex: 1, reportedTokens: 150 }, // 乱序传入
    ]);
    // 有效锚：idx1=150（< base 200 → 钳到 base 200，低报不拉低），idx2=260
    expect(totalCalibrated(est.slice(0, 2))).toBe(200);
    expect(totalCalibrated(est.slice(0, 3))).toBe(260);
    expect(est.length).toBe(4);
  });

  it("空消息列表 → 空估计数组", () => {
    expect(calibrateMessages([], [{ messageIndex: 0, reportedTokens: 10 }])).toEqual([]);
    expect(totalCalibrated([])).toBe(0);
  });

  it("零内容区段（全空消息）的锚增量全部落在锚点消息上", () => {
    const msgs: AgentMessage[] = [
      { role: "user", content: "" },
      { role: "user", content: "" },
      { role: "user", content: "" },
    ];
    const est = calibrateMessages(msgs, [{ messageIndex: 2, reportedTokens: 90 }]);
    expect(est[0]?.calibratedTokens).toBe(0);
    expect(est[1]?.calibratedTokens).toBe(0);
    expect(est[2]?.calibratedTokens).toBe(90);
  });
});

describe("usageAnchoredRequestTokens — 锚定请求总量", () => {
  it("无锚 → base 估计原样返回", () => {
    expect(usageAnchoredRequestTokens(ascii(5), undefined, 500, 1200)).toBe(1200);
  });

  it("锚定总量 = 末锚回报 + 开销 + 锚后 base 估计，与 base 取 max（Kimi L284）", () => {
    const msgs = ascii(10);
    const anchor: UsageAnchor = { messageIndex: 6, reportedTokens: 800 };
    // 锚定 = 800 + 500(开销) + 3×100(锚后) = 1600 > base 1200 → 取 1600
    expect(usageAnchoredRequestTokens(msgs, anchor, 500, 1200)).toBe(1600);
    // base 更大时取 base（过高估算安全方向的镜像：绝不低估）
    expect(usageAnchoredRequestTokens(msgs, anchor, 500, 9999)).toBe(9999);
  });

  it("越界锚 → 回退 base（防御）", () => {
    expect(usageAnchoredRequestTokens(ascii(3), { messageIndex: 99, reportedTokens: 800 }, 0, 777)).toBe(777);
  });
});
