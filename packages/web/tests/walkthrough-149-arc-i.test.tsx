// 149 真机走查弧 I — 弧 G/H 落地后的 ui-shots 无头 Chromium 复走
// （900px/1387px 两档）修批，两处确认视觉瑕疵的确定性钉：
//   ① 发送钮贴输入卡右缘过紧（两档同见）：.composer-right 右缘内收一档
//      sp-1——30px accent 实底钮的光学质量压过 24px 描边 chip，内收后
//      钮到卡右缘留白 16px（12px 卡 padding + 4px 内收），与左缘 12px
//      起步观感平衡。红线：.composer 卡 padding 本体不动（工具行对齐）。
//   ② 高级面欢迎态：空标签条的「+」孤立居中——它是「首个标签将落此」的
//      占位，改靠条起点（.tab 同款左内距 sp-3，与首标签图标同光学位）；
//      条右端归 tabbar-collapse（margin-left:auto 既有）。
// 另含弧 H 审查两行清账的语义改述（walkthrough-146-arc-a ⑤ 标题 /
// ChatColumn 车道 busy 注释——其钉在各自文件，本套件只管本弧两改面）。
// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { decl } from "./css-test-utils.js";
import "../src/styles.css";
import "../src/tokens.css";

describe("149 走查弧 I · 发送钮右缘留白（CSS）", () => {
  it("① .composer-right 右缘内收一档：margin-right sp-1，钮到卡右缘留白 ≥8px", () => {
    expect(decl(".composer-right", "margin-right")).toBe("var(--sp-1)");
    // 右组语义位保持：右推 + 组内 gap sp-2（suffix 与发送钮的间距分配）。
    expect(decl(".composer-right", "margin-left")).toBe("auto");
    expect(decl(".composer-right", "gap")).toBe("var(--sp-2)");
  });

  it("① 红线：卡 padding 本体不动（sp-2/sp-3/sp-2）——工具行对齐不受内收牵连", () => {
    expect(decl(".composer", "padding")).toBe("var(--sp-2) var(--sp-3) var(--sp-2)");
    // 发送钮本体零改（146 弧 A ② 的形状/色族钉另有归属，此处只钉本弧未动它）。
    expect(decl(".composer .send", "width")).toBe("30px");
  });
});

describe("149 走查弧 I · 空标签条「+」靠条起点（CSS）", () => {
  it("② tab-empty 从居中改靠起点：flex-start + 左内距 sp-3", () => {
    expect(decl(".tabbar .tab-empty", "justify-content")).toBe("flex-start");
    expect(decl(".tabbar .tab-empty", "padding-left")).toBe("var(--sp-3)");
    // 占位语义保持：仍占满空条（flex:1），不与右端 collapse 抢位。
    expect(decl(".tabbar .tab-empty", "flex")).toBe("1");
  });

  it("② 光学对齐来源：+ 的起点 = .tab 的左内距 sp-3（首标签图标同位）", () => {
    expect(decl(".tabbar .tab", "padding")).toBe("0 var(--sp-2) 0 var(--sp-3)");
  });
});
