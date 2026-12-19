// @vitest-environment jsdom
// 用户终裁 12-18 回合总结卡 v5a 粗环（白卡柔影 + 64px 双色环 + 耗时清单 +
// 行尾百分比）的钉套件——终形参照 /tmp/turncard-v5.html 的 v5a 段（取代
// v4a 白卡+绿钩+分段条）。四面：
//   ① 解析纯函数（src/turn-summary.ts）5 形：标准形 / 缺工具段 / 无次数
//      （含「(3次)」紧形）/ h 形+尾缀容忍 / 失败族（含段畸形）；
//   ② DOM：卡结构（环/头行/清单）、弧 dasharray/dashoffset 占比钉、环心
//      空无一物、百分比列与弧同口径、次数纯文字无胶囊、缺段退化（单弧/
//      省略）、解析失败回退纯文本行；
//   ③ CSSOM：白卡（surface/radius-md/elev-2/无 border-top）、环色档
//      （底=accent-weak / 模型=accent / 工具=ok、浅=accent 通道洗）、
//      旧 v4a 条/钩族退役、次数无底无框；
//   ④ 负向钉：`· 16.0s` 思考行（.reply-meta）与 event 事件行是独立元素，
//      零变化。
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { HistoryList } from "../src/components/HistoryList.js";
import { parseTurnStats } from "../src/turn-summary.js";
import type { HistoryEntry } from "../src/protocol.js";
import { resetMarkdownCache } from "../src/markdown.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  resetMarkdownCache();
});
afterEach(unmount);

const notice = (text: string): HistoryEntry => ({ kind: "notice", text });

describe("① 解析纯函数 parseTurnStats（5 形）", () => {
  it("标准形：总/模型/工具/次数全解析，ms 供占比、*Text 原文供显示", () => {
    expect(parseTurnStats("耗时 24m43s · 模型 12m07s · 工具 10m51s (61 次)")).toEqual({
      totalMs: 1_483_000,
      totalText: "24m43s",
      modelMs: 727_000,
      modelText: "12m07s",
      toolMs: 651_000,
      toolText: "10m51s",
      toolCount: 61,
    });
  });
  it("缺工具段（脚本模型/纯问答的 omit 族）：模型在、工具与次数缺席", () => {
    expect(parseTurnStats("耗时 2.8s · 模型 2.6s")).toEqual({
      totalMs: 2_800,
      totalText: "2.8s",
      modelMs: 2_600,
      modelText: "2.6s",
    });
  });
  it("无次数 + 「(3次)」紧形：次数间距两容；`<1s` 记 0ms 保原文", () => {
    expect(parseTurnStats("耗时 3m07s · 模型 1m01s · 工具 2m06s")).toEqual({
      totalMs: 187_000,
      totalText: "3m07s",
      modelMs: 61_000,
      modelText: "1m01s",
      toolMs: 126_000,
      toolText: "2m06s",
    });
    expect(parseTurnStats("耗时 1.5s · 工具 1.0s (3次)")).toEqual({
      totalMs: 1_500,
      totalText: "1.5s",
      toolMs: 1_000,
      toolText: "1.0s",
      toolCount: 3,
    });
    expect(parseTurnStats("耗时 <1s")).toEqual({ totalMs: 0, totalText: "<1s" });
  });
  it("h 形 + 尾缀段（断流重连/缓存债）不参与解析、不影响成卡", () => {
    expect(
      parseTurnStats("耗时 1h04m · 模型 34m12s · 工具 29m51s (120 次) · 断流重连 2 次 · 缓存债 ~3.2k"),
    ).toEqual({
      totalMs: 3_840_000,
      totalText: "1h04m",
      modelMs: 2_052_000,
      modelText: "34m12s",
      toolMs: 1_791_000,
      toolText: "29m51s",
      toolCount: 120,
    });
  });
  it("失败族 → null（回退纯文本行）：前缀不成 / 总段畸形 / 在场段畸形 / 非回执", () => {
    expect(parseTurnStats("已恢复 ui-audit · 9 条消息")).toBeNull();
    expect(parseTurnStats("")).toBeNull();
    expect(parseTurnStats("耗时 也许吧")).toBeNull();
    expect(parseTurnStats("耗时 12x3s · 模型 1s")).toBeNull();
    expect(parseTurnStats("耗时 1s · 模型 一瞬")).toBeNull();
  });
});

describe("② DOM：双色环 + 耗时清单（v5a）", () => {
  it("标准形：双色环（弧长=占比）+ 「本回合 耗时 X」头行 + 两行清单（次数纯文字 + 行尾百分比）", () => {
    const c = mount(
      <HistoryList
        history={[
          { kind: "assistant", text: "改完了。" },
          notice("耗时 24m43s · 模型 12m07s · 工具 10m51s (61 次)"),
        ]}
      />,
    );
    const card = c.querySelector('.tsum[data-receipt="stats"]');
    expect(card).not.toBeNull();
    // 环：viewBox 88、r 34、stroke 16px 加粗、fill none；底环常驻，环心空无一物。
    const svg = card?.querySelector(".tsum-ring svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 88 88");
    const bg = card?.querySelector(".tsum-ring-bg");
    expect(bg?.getAttribute("r")).toBe("34");
    expect(bg?.getAttribute("stroke-width")).toBe("16");
    expect(bg?.getAttribute("fill")).toBe("none");
    expect(card?.querySelector(".tsum-ring")?.textContent).toBe(""); // 环心空无一物
    // 弧长：模型 727000/1378000 = 52.8% → 53%（弧 0.53×2π×34=113.2），工具补差 47%（100.4）；
    // 工具弧 offset=-模型弧长（接尾）。
    const m = card?.querySelector(".tsum-ring-m");
    const t = card?.querySelector(".tsum-ring-t");
    expect(m?.getAttribute("stroke-dasharray")).toBe("113.2 213.6");
    expect(m?.getAttribute("stroke-dashoffset")).toBeNull();
    expect(t?.getAttribute("stroke-dasharray")).toBe("100.4 213.6");
    expect(t?.getAttribute("stroke-dashoffset")).toBe("-113.2");
    // 头行不变。
    expect(card?.querySelector(".tsum-title")?.textContent).toBe("本回合");
    expect(card?.querySelector(".tsum-total")?.textContent).toBe("耗时 24m43s");
    // 清单两行：色点/名称/mono 时长/次数纯文字/行尾百分比（与弧同口径）。
    const rows = [...(card?.querySelectorAll(".tsum-li") ?? [])];
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector(".tsum-nm")?.textContent).toBe("模型");
    expect(rows[0]?.querySelector(".tsum-dur")?.textContent).toBe("12m07s");
    expect(rows[0]?.querySelector(".tsum-pct")?.textContent).toBe("53%");
    expect(rows[0]?.querySelector(".tsum-count")).toBeNull();
    expect(rows[1]?.querySelector(".tsum-nm")?.textContent).toBe("工具");
    expect(rows[1]?.querySelector(".tsum-dur")?.textContent).toBe("10m51s");
    expect(rows[1]?.querySelector(".tsum-pct")?.textContent).toBe("47%");
    const count = rows[1]?.querySelector(".tsum-count");
    expect(count?.tagName).toBe("SPAN");
    expect(count?.textContent).toBe("61 次");
    expect(count?.getAttribute("class")).toBe("tsum-count"); // 无胶囊类
    // v4a 绿钩/分段条已退役（零残留）。
    expect(card?.querySelector(".tsum-done")).toBeNull();
    expect(card?.querySelector(".tsum-bar")).toBeNull();
    expect(card?.querySelector(".tsum-seg")).toBeNull();
  });
  it("缺工具段：单弧整环（模型 100%）、清单只剩模型行", () => {
    const c = mount(<HistoryList history={[notice("耗时 2.8s · 模型 2.6s")]} />);
    const card = c.querySelector(".tsum");
    expect(card?.querySelector(".tsum-ring-m")?.getAttribute("stroke-dasharray")).toBe("213.6 213.6");
    expect(card?.querySelector(".tsum-ring-t")).toBeNull();
    const rows = [...(card?.querySelectorAll(".tsum-li") ?? [])];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector(".tsum-nm")?.textContent).toBe("模型");
    expect(rows[0]?.querySelector(".tsum-pct")?.textContent).toBe("100%");
    expect(card?.querySelector(".tsum-count")).toBeNull();
  });
  it("仅工具段（模型缺席）：工具弧整环、offset 0、工具行 100% 带次数", () => {
    const c = mount(<HistoryList history={[notice("耗时 1.5s · 工具 1.0s (3次)")]} />);
    const card = c.querySelector(".tsum");
    expect(card?.querySelector(".tsum-ring-m")).toBeNull();
    const t = card?.querySelector(".tsum-ring-t");
    expect(t?.getAttribute("stroke-dasharray")).toBe("213.6 213.6");
    expect(t?.getAttribute("stroke-dashoffset")).toBe("0.0");
    const rows = [...(card?.querySelectorAll(".tsum-li") ?? [])];
    expect(rows).toHaveLength(1);
    expect(rows[0]?.querySelector(".tsum-nm")?.textContent).toBe("工具");
    expect(rows[0]?.querySelector(".tsum-count")?.textContent).toBe("3 次");
    expect(rows[0]?.querySelector(".tsum-pct")?.textContent).toBe("100%");
  });
  it("两段皆无（<1s / 纯文本计量）：弧与清单整体省略，只留底环 + 头行", () => {
    const c = mount(<HistoryList history={[notice("耗时 <1s")]} />);
    const card = c.querySelector(".tsum");
    expect(card?.querySelector(".tsum-total")?.textContent).toBe("耗时 <1s");
    expect(card?.querySelector(".tsum-ring-bg")).not.toBeNull();
    expect(card?.querySelector(".tsum-ring-m")).toBeNull();
    expect(card?.querySelector(".tsum-ring-t")).toBeNull();
    expect(card?.querySelector(".tsum-li")).toBeNull();
  });
  it("解析失败回退纯文本行（零形变）：不渲染卡，原文照旧可读", () => {
    const c = mount(<HistoryList history={[notice("耗时 也许吧 · 模型 未知")]} />);
    expect(c.querySelector(".tsum")).toBeNull();
    const line = c.querySelector('.entry-notice[data-receipt="stats"]');
    expect(line?.textContent).toContain("耗时 也许吧 · 模型 未知");
  });
});

describe("③ CSSOM：白卡 + 粗环语言", () => {
  it("卡=与工具产物卡同构：surface 底 + radius-md + elev-2 柔影；无 border-top（elev 消费面 border:0 律）", () => {
    expect(decl(".tsum", "background")).toBe("var(--surface)");
    expect(decl(".tsum", "border-radius")).toBe("var(--radius-md)");
    expect(decl(".tsum", "box-shadow")).toBe("var(--elev-2)");
    expect(() => decl(".tsum", "border-top")).toThrow();
  });
  it("64px 双色环：rotate(-90) 起 12 点；底=accent-weak / 模型=accent / 工具=ok（浅=accent 通道洗）", () => {
    expect(decl(".tsum-ring", "width")).toBe("64px");
    expect(decl(".tsum-ring", "height")).toBe("64px");
    expect(decl(".tsum-ring svg", "transform")).toBe("rotate(-90deg)");
    expect(decl(".tsum-ring-bg", "stroke")).toBe("var(--accent-weak)");
    expect(decl(".tsum-ring-m", "stroke")).toBe("var(--accent)");
    expect(decl(".tsum-ring-t", "stroke")).toBe("var(--ok)");
    expect(decl('[data-theme="light"] .tsum-ring-t', "stroke")).toContain("var(--accent-rgb)");
  });
  it("头行计时 mono 主绿加重（不变）+ 清单色点同色族", () => {
    expect(decl(".tsum-top .tsum-total", "font-family")).toBe("var(--mono)");
    expect(decl(".tsum-top .tsum-total", "font-weight")).toBe("var(--fw-strong)");
    expect(decl(".tsum-top .tsum-total", "color")).toBe("var(--accent)");
    expect(decl(".tsum-sw-m", "background")).toBe("var(--accent)");
    expect(decl(".tsum-sw-t", "background")).toBe("var(--ok)");
    expect(decl('[data-theme="light"] .tsum-sw-t', "background")).toContain("var(--accent-rgb)");
  });
  it("行尾百分比：mono 灰字靠右（margin-left auto）；次数纯文字无底无框（text-2）", () => {
    expect(decl(".tsum-pct", "margin-left")).toBe("auto");
    expect(decl(".tsum-pct", "font-family")).toBe("var(--mono)");
    expect(decl(".tsum-pct", "color")).toBe("var(--text-3)");
    expect(() => decl(".tsum-count", "background")).toThrow();
    expect(() => decl(".tsum-count", "border-radius")).toThrow();
    expect(decl(".tsum-count", "color")).toBe("var(--text-2)");
    expect(decl(".tsum-count", "font-family")).toBe("var(--mono)");
  });
  it("v4a 旧族退役：绿钩/分段条规则不在 sheet（decl 对无规则选择器抛错即钉）", () => {
    expect(() => decl(".tsum-done", "width")).toThrow();
    expect(() => decl(".tsum-seg", "height")).toThrow();
    expect(() => decl(".tsum-bar", "gap")).toThrow();
    expect(() => decl(".tsum-legend", "gap")).toThrow();
  });
});

describe("④ 负向钉：思考行与 event 行是独立元素，零变化", () => {
  it("`· 16.0s` 思考行（.reply-meta）原样在场——在 reply-card 内、不在卡内、文案不变", () => {
    const c = mount(
      <HistoryList
        history={[
          { kind: "assistant", text: "改完了。", durationMs: 16_000 },
          notice("耗时 31.7s · 模型 6.9s · 工具 24.8s (3 次)"),
        ]}
      />,
    );
    const meta = c.querySelector(".reply-card .reply-meta");
    expect(meta?.textContent).toBe("· 16.0s");
    expect(meta?.closest(".tsum")).toBeNull(); // 卡不吃思考行
    const card = c.querySelector(".tsum");
    expect(card?.textContent).not.toContain("16.0s");
    expect(card?.querySelector(".reply-meta")).toBeNull();
  });
  it("event 事件行原样在场（居中安静行，不升卡不进卡）", () => {
    const c = mount(<HistoryList history={[notice("↪ 已恢复 ui-audit · 9 条消息")]} />);
    expect(c.querySelector(".tsum")).toBeNull();
    const event = c.querySelector('.entry-notice[data-receipt="event"] .notice-bub');
    expect(event?.textContent).toBe("↪ 已恢复 ui-audit · 9 条消息");
  });
});
