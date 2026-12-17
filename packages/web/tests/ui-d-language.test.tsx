// @vitest-environment jsdom
// 2026-12-10 UI 专业重设计 Task3 批1 —— 对话主面 D 语言钉。D 模板（计划
// Global Constraints）是唯一视觉事实源；值经令牌表达（Task1 的门律：字号
// 零 px 字面量、radius 走 --radius-* 档、间距 4px 网格），选择器按落地
// 类名同步（brief Step 1 注）：.bub/.msg-sig/.md-para/.reasoning/.toolcard/
// .notice-bub/.composer .send。
import { afterEach, describe, expect, it } from "vitest";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

afterEach(() => {
  delete document.documentElement.dataset.theme;
});

const prop = (name: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

describe("Task3 批1 —— D 语言·用户右侧轻气泡", () => {
  it("surface-2 轻底 + text-2（accent 淡染底 --bubble-user-bg 退役）", () => {
    expect(decl(".msg-user .bub", "background")).toBe("var(--surface-2)");
    expect(decl(".msg-user .bub", "color")).toBe("var(--text-2)");
  });
  it("气泡语义档回复合角（尾角落回对话侧，D 模板钦定；弧 T1 升官网「气泡 20」档）", () => {
    expect(decl(".msg-user .bub", "border-radius")).toBe("var(--radius-bubble)");
    expect(prop("--radius-bubble")).toBe("20px 20px 4px 20px");
  });
});

describe("Task3 批1 —— D 语言·助手无框叙述", () => {
  it("署名行（.who 语言）：caption 档 + accent + 字距", () => {
    expect(decl(".msg-sig", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".msg-sig", "color")).toBe("var(--accent)");
    expect(decl(".msg-sig", "letter-spacing")).toBe(".03em");
  });
  it("正文段（p 的落地形态 .md-para）：段距 sp-2、text-1、1.6 行高", () => {
    expect(decl(".reply-card .md-para", "margin-bottom")).toBe("var(--sp-2)");
    expect(decl(".reply-card .md-para", "color")).toBe("var(--text-1)");
    expect(decl(".reply-card .md-para", "line-height")).toBe("1.6");
  });
});

describe("Task3 批1 —— D 语言·思考带（微底色圆角带，无线条，默认收拢）", () => {
  it("容器：surface 微底 + 圆角 + text-3", () => {
    expect(decl("details.reasoning", "background")).toBe("var(--surface)");
    expect(decl("details.reasoning", "border-radius")).toBe("var(--radius-md)");
    expect(decl("details.reasoning", "color")).toBe("var(--text-3)");
  });
  it("正文：ui 档 + 收拢帽（2.6em）；border-left 零声明（线条退役）", () => {
    expect(decl("details.reasoning .body", "font-size")).toBe("var(--fs-ui)");
    expect(decl("details.reasoning .body", "max-height")).toBe("2.6em");
    expect(() => decl("details.reasoning .body", "border-left")).toThrow();
  });
  it("弧 T5：思考块左缘 accent 一笔——2px 细线（通道 .35 弱形，planboard 同配比）", () => {
    expect(decl("details.reasoning", "box-shadow")).toBe("inset 2px 0 0 rgb(var(--accent-rgb) / .35)");
  });
});

describe("Task3 批1 —— D 语言·工具终端卡", () => {
  it("头行（.top 语言）：mono + surface-2 底 + 下缘发丝线", () => {
    expect(decl(".toolcard .head", "font-family")).toBe("var(--mono)");
    expect(decl(".toolcard .head", "background")).toBe("var(--surface-2)");
    expect(decl(".toolcard .head", "border-bottom")).toBe("1px solid var(--hair-1)");
  });
  it("头行右缘伴（.dur）：右缘（margin-left:auto）+ caption 档（工具卡弧 T7：旧 .mark 状态角退役，右缘伴钉随迁 .dur）", () => {
    expect(decl(".toolcard .head .dur", "margin-left")).toBe("auto");
    expect(decl(".toolcard .head .dur", "font-size")).toBe("var(--fs-caption)");
  });
  it("卡身：满列宽（真机裁定 2026-12-10：88% 帽退役，右侧空隙过大）", () => {
    expect(decl(".toolcard", "max-width")).toBe("100%");
  });
});

describe("Task3 批1 —— D 语言·系统消息居中细线行", () => {
  it("::before/::after 各 1px 发丝线（flex:1 撑开）", () => {
    expect(decl(".notice-bub::before", "height")).toBe("1px");
    expect(decl(".notice-bub::before", "background")).toBe("var(--hair-1)");
    expect(decl(".notice-bub::after", "flex")).toBe("1");
  });
  it("基态：caption 档 + text-3（胶囊底/内边距/圆角退役，见删除清单）", () => {
    expect(decl(".notice-bub", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".notice-bub", "color")).toBe("var(--text-3)");
  });
  // 细线行只属于「孤立单条」的会话级消息（真机裁定 2026-12-10 后的分工：
  // 单条 = 细线行；连续 ≥2 条 = 组级安静胶囊，见下个 describe）。
});

// 真机裁定 2026-12-10（用户反馈：workspace not trusted / 推理配置 / 工作目录
// 切换等连续通知每行左右发丝线 → 2N 条线花脸）：连续运行时通知收敛为**组级
// 一个安静胶囊**——surface-2 底、radius-md、无描边、caption 档 text-3、
// 居中、行距 sp-1、padding sp-1/sp-3。组内单行复用 .notice-bub 但发丝线
// 退役；同文折叠组头（.noticegroup > .grp-head）随判归入胶囊族。
describe("真机裁定 2026-12-10 —— 连续通知收敛为组级安静胶囊", () => {
  it(".notice-cluster：surface-2 底 + radius-md + 行距 sp-1 + 内边距 sp-1/sp-3", () => {
    expect(decl(".notice-cluster", "background")).toBe("var(--surface-2)");
    expect(decl(".notice-cluster", "border-radius")).toBe("var(--radius-md)");
    expect(decl(".notice-cluster", "gap")).toBe("var(--sp-1)");
    expect(decl(".notice-cluster", "padding")).toBe("var(--sp-1) var(--sp-3)");
  });
  it("胶囊内单行发丝线退役（content:none——一组一个视觉单位，不是一行两线）", () => {
    expect(decl(".notice-cluster .notice-bub::before", "content")).toBe("none");
    expect(decl(".notice-cluster .notice-bub::after", "content")).toBe("none");
  });
  it("同文折叠组头随判归入胶囊族：surface-2 底 + radius-md + 发丝线退役", () => {
    expect(decl(".noticegroup > .grp-head", "background")).toBe("var(--surface-2)");
    expect(decl(".noticegroup > .grp-head", "border-radius")).toBe("var(--radius-md)");
    expect(() => decl(".noticegroup > .grp-head::before", "content")).toThrow();
  });
  it("Task7 拍板折入：多行通知（/context 报告块）随胶囊收敛——独立成块带 surface-2 底", () => {
    expect(decl(".notice-bub[data-multiline]", "background")).toBe("var(--surface-2)");
    expect(decl(".notice-bub[data-multiline]", "border-radius")).toBe("var(--radius-md)");
  });
});

describe("Task3 批1 —— D 语言·发送钮（右下角主题色箭头图标钮）", () => {
  it("accent 底 + accent-ink + margin-left:auto + 30px 方圆", () => {
    expect(decl(".composer .send", "background")).toBe("var(--accent)");
    expect(decl(".composer .send", "color")).toBe("var(--accent-ink)");
    expect(decl(".composer .send", "margin-left")).toBe("auto");
    expect(decl(".composer .send", "width")).toBe("30px");
    expect(decl(".composer .send", "height")).toBe("30px");
  });
  it("顶光投影退役（D 模板无 box-shadow）", () => {
    expect(() => decl(".composer .send", "box-shadow")).toThrow();
  });
});
