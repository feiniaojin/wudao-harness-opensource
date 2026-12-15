// 调研 143 #3（pi-computer-use view.ts 的 identityConfidence 面，收敛后剩
// 余范围之一）—— 身份置信度双阈值：阈值常量单点、纯函数可注入阈值（改值
// 行为随之变的可测性）、帧对齐置信度、稳定 ID 多候选歧义、diff 投影的
// identity 门（高置信=diff 精确身份结果；中间带/下阈=回退全量+reason 码
// ——读面永不拒绝，下阈的「拒动作」在动作面，见 computer-identity-controls
// 测试）。纯单元零 IO。
import { describe, expect, it } from "vitest";
import type { ObserveTable } from "../src/computer/exec.js";
import { projectObservationDiff } from "../src/computer/diff.js";
import {
  DEFAULT_IDENTITY_THRESHOLDS,
  IDENTITY_CONFIDENCE_HIGH,
  IDENTITY_CONFIDENCE_LOW,
  IDENTITY_CONFIDENCE_MIN_ELEMENTS,
  frameIdentityConfidence,
  identityConfidenceBand,
  renderIdentityFallbackNote,
  stableIdConfidence,
} from "../src/computer/identity.js";

const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

/** 字面量表（纯单元用——身份计数完全可控：window 行也是身份元素，算术
 * 干净不掺默认夹具的隐含行）。 */
const table = (lines: readonly string[], o: { sha?: string } = {}): ObserveTable => ({
  app: "Safari",
  window: "w",
  elementLines: lines,
  nodes: Math.max(1, lines.length),
  truncated: false,
  sha256: o.sha ?? SHA_A,
});

/** n 个带位置身份的按钮（i 掺进 title 使身份互异）。 */
const buttons = (n: number, salt: string): readonly string[] =>
  Array.from({ length: n }, (_, i) => `  [e${i + 2}] AXButton "按钮${i}${salt}" @${i},${i}`);

describe("调研 143 #3 — 阈值常量单点", () => {
  it("缺省阈值即模块常量（0.9/0.5）——单点定义、无第二处字面量", () => {
    expect(IDENTITY_CONFIDENCE_HIGH).toBe(0.9);
    expect(IDENTITY_CONFIDENCE_LOW).toBe(0.5);
    expect(DEFAULT_IDENTITY_THRESHOLDS).toEqual({ high: IDENTITY_CONFIDENCE_HIGH, low: IDENTITY_CONFIDENCE_LOW });
  });

  it("band 划分跟随常量：≥high=high、[low,high)=middle、<low=low（边界含 low）", () => {
    expect(identityConfidenceBand(1)).toBe("high");
    expect(identityConfidenceBand(0.9)).toBe("high");
    expect(identityConfidenceBand(0.89)).toBe("middle");
    expect(identityConfidenceBand(0.5)).toBe("middle");
    expect(identityConfidenceBand(0.49)).toBe("low");
    expect(identityConfidenceBand(0)).toBe("low");
  });

  it("注入阈值 → 行为随之变（改常量等价的可测性：单点改动换档）", () => {
    const t = { high: 0.7, low: 0.3 };
    expect(identityConfidenceBand(0.75, t)).toBe("high"); // 缺省下是 middle
    expect(identityConfidenceBand(0.35, t)).toBe("middle"); // 缺省下是 low
    expect(identityConfidenceBand(0.25, t)).toBe("low");
  });

  it("pi 同值的最小表规模守卫常量在场（小表不启用置信门）", () => {
    expect(IDENTITY_CONFIDENCE_MIN_ELEMENTS).toBe(8);
  });
});

describe("调研 143 #3 — 置信度构造（缝无置信面 → 按结构构造）", () => {
  it("稳定 ID 多候选歧义：唯一=1、N 候选=1/N、零候选=0", () => {
    expect(stableIdConfidence(0)).toBe(0);
    expect(stableIdConfidence(1)).toBe(1);
    expect(stableIdConfidence(2)).toBe(0.5);
    expect(stableIdConfidence(3)).toBeCloseTo(1 / 3, 10);
  });

  it("帧对齐置信度：当前帧身份在旧帧的命中率（pi 公式换我方身份键）", () => {
    const prev = table(buttons(10, "a"));
    expect(frameIdentityConfidence(prev, table(buttons(10, "a"), { sha: SHA_B }))).toBe(1);
    expect(frameIdentityConfidence(prev, table([...buttons(7, "a"), ...buttons(3, "b")], { sha: SHA_B }))).toBeCloseTo(0.7, 10); // 10 命中 7
    expect(frameIdentityConfidence(prev, table([...buttons(2, "a"), ...buttons(8, "b")], { sha: SHA_B }))).toBeCloseTo(0.2, 10); // 10 命中 2
  });

  it("空当前帧（零身份行）→ 1（无元素即无歧义），空旧帧 → 0（全部是新身份）", () => {
    const prev = table(buttons(4, "a"));
    const empty = table([], { sha: SHA_B });
    expect(frameIdentityConfidence(prev, empty)).toBe(1);
    expect(frameIdentityConfidence(empty, prev)).toBe(0);
  });
});

describe("调研 143 #3 — diff 投影的 identity 门", () => {
  it("高置信（全命中）→ diff 形（精确身份结果，无回退）", () => {
    const prev = table(["[e1] AXWindow \"w\"", ...buttons(12, "a")]);
    const next = table(["[e1] AXWindow \"w\"", ...buttons(11, "a"), '  [e13] AXButton "新增" @99,99'], { sha: SHA_B });
    const r = projectObservationDiff(prev, next, 8_000, { high: IDENTITY_CONFIDENCE_HIGH });
    expect(r.kind).toBe("diff");
  });

  it("中间带（7/12≈0.58）→ 回退全量 + identityConfidence 值 + reason 码语义", () => {
    const prev = table(buttons(12, "a"));
    const next = table([...buttons(7, "a"), ...buttons(5, "b")], { sha: SHA_B });
    const r = projectObservationDiff(prev, next, 8_000, { high: IDENTITY_CONFIDENCE_HIGH });
    expect(r.kind).toBe("full");
    if (r.kind === "full") expect(r.identityConfidence).toBeCloseTo(7 / 12, 10);
  });

  it("下阈以下（2/12≈0.17）→ 读面同样回退全量（观察不拒绝——拒动作在动作面）", () => {
    const prev = table(buttons(12, "a"));
    const next = table([...buttons(2, "a"), ...buttons(10, "b")], { sha: SHA_B });
    const r = projectObservationDiff(prev, next, 8_000, { high: IDENTITY_CONFIDENCE_HIGH });
    expect(r.kind).toBe("full");
    if (r.kind === "full") expect(r.identityConfidence).toBeCloseTo(2 / 12, 10);
  });

  it("小表（身份数 ≤8）不启用置信门——低命中率仍走 diff（pi 最小规模守卫）", () => {
    const prev = table(buttons(6, "a"));
    const next = table([...buttons(1, "a"), ...buttons(5, "b")], { sha: SHA_B });
    const r = projectObservationDiff(prev, next, 8_000, { high: IDENTITY_CONFIDENCE_HIGH });
    expect(r.kind).toBe("diff");
  });

  it("identity 门缺席（143-2 语义）→ 低命中大表仍按变化预算判（不因身份回退）", () => {
    const prev = table(buttons(12, "a"));
    const next = table([...buttons(2, "a"), ...buttons(10, "b")], { sha: SHA_B });
    const r = projectObservationDiff(prev, next, 8_000);
    expect(r.kind).toBe("diff"); // 12 行变化 <100、rows 13≤20 占比守卫不启用
  });

  it("注入高阈 → 门随阈值移动（阈值单点改动的可测性）", () => {
    const prev = table(buttons(12, "a"));
    const next = table([...buttons(11, "a"), '  [e13] AXButton "新" @9,9'], { sha: SHA_B });
    expect(projectObservationDiff(prev, next, 8_000, { high: 0.99 }).kind).toBe("full"); // 0.92<0.99
    expect(projectObservationDiff(prev, next, 8_000, { high: 0.9 }).kind).toBe("diff"); // 0.92≥0.9
  });
});

describe("调研 143 #3 — 回退标注（reason 码）", () => {
  it("标注行带 identity-low-confidence 码 + 置信度值 + 双阈值", () => {
    const note = renderIdentityFallbackNote(7 / 12, DEFAULT_IDENTITY_THRESHOLDS);
    expect(note).toContain("identity-low-confidence");
    expect(note).toContain("0.58");
    expect(note).toContain("0.9");
    expect(note).toContain("0.5");
    expect(note).toContain("完整"); // 模型拿完整表自判的指引
  });
});
