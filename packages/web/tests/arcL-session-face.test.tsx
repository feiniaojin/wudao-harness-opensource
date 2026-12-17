// @vitest-environment jsdom
// 弧 L —— 种子会话真机走查实见的三个会话面缺陷的钉（走查证据 /tmp/arcl/
// conv.png：1387px 窗高级面，右列 ~26% 窗宽）：
//   A. 模型 chip 在窄列被 nowrap 工具行的 flex-shrink 压成 "dee…" →
//      .pop-model 的 min-width 可读底线一档 + 低频 chip shrink 优先级放
//      大先缩（顺便问一节弧 N 修正：改 flex:none 恒整词）；nowrap 语义
//      不动（弧 G ②）。
//   B. 回复尾 stats 两种视觉语言（一条裸文本、一条边框圆角卡且与
//      「↪ 已恢复 …」混同容器）→ stats=reply-meta 细线行（116 弧 B 语言）、
//      恢复事件独立事件行、回执不进 noticerun 胶囊。
//   C. 内联代码跨行断裂（token 拆两行成两个半盒）+ tok-str 绿字抢焦 →
//      nowrap + 色收敛 text-1（既有 mono 嵌面 surface-2 语言，不新增色）。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { groupToolRuns, HistoryList } from "../src/components/HistoryList.js";
import { InputBox } from "../src/components/InputBox.js";
import { Markdown } from "../src/markdown.js";
import { receiptKind, isReceiptNotice } from "../src/receipt-shape.js";
import type { HistoryEntry } from "../src/protocol.js";
import { resetMarkdownCache } from "../src/markdown.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  resetMarkdownCache();
});
afterEach(unmount);

const STATS = "耗时 31.7s · 模型 6.9s · 工具 24.8s (3 次)";
const EVENT = "↪ 已恢复 ui-audit · 9 条消息";
const notice = (text: string): HistoryEntry => ({ kind: "notice", text });

describe("弧 L A —— 模型 chip 可读底线（窄列先缩低频 chip）", () => {
  it("CSSOM：.pop-model 挂 min-width 6.75rem 可读底线（SF Mono @13px 实测 ~7.8px/字——74px 标签面保底 \"deepseek…\" 8 字 + 省略号，弧 M 复测修正初记 7px/字乐观估）", () => {
    expect(decl(".composer-tools .pop-model", "min-width")).toBe("6.75rem");
  });
  it("CSSOM：低频 chip 先缩——工作区 wrap shrink 因子 100（弧 N 起顺便问退役 shrink 改 flex:none 恒整词，钉随迁 arcN-sideqa-chip）；工具行 nowrap 不动（弧 G ②）", () => {
    expect(decl(".composer-tools .ws-chip-wrap", "flex")).toBe("0 100 auto");
    expect(decl(".composer-tools .chip.sideqa", "flex")).toBe("none");
    expect(decl(".composer-tools", "flex-wrap")).toBe("nowrap");
  });
  it("顺便问 label 落 .chip-label 可缩项（省略号三件套的挂点，textContent 不变）", () => {
    const c = mount(
      <InputBox
        busy={false}
        mode="workspace"
        commands={[]}
        connected={true}
        onSubmit={vi.fn()}
        onInterrupt={vi.fn()}
        onShield={vi.fn()}
        onCycleMode={vi.fn()}
        onSideAsk={vi.fn()}
      />,
    );
    const chip = c.querySelector<HTMLButtonElement>(".composer-tools .chip.sideqa")!;
    expect(chip.querySelector(".chip-label")?.textContent).toBe("顺便问");
    expect(chip.textContent).toBe("顺便问");
  });
});

describe("弧 L B —— 回执分形：stats=reply-meta 细线行；恢复事件独立事件行", () => {
  it("receiptKind：耗时=stats；恢复族（含 ↩/↪ 前缀与 notify 句式）=event；非回执 null", () => {
    expect(receiptKind(STATS)).toBe("stats");
    expect(receiptKind("耗时 2.8s · 模型 2.6s")).toBe("stats");
    expect(receiptKind(EVENT)).toBe("event");
    expect(receiptKind("↩ 已恢复 ui-audit——这一轮开始前它是这个样子")).toBe("event");
    expect(receiptKind("已恢复，回到列表可继续")).toBe("event");
    expect(receiptKind("已存在同名会话")).toBe("event");
    expect(receiptKind("⚠️ 保存失败：密钥格式不对")).toBeNull();
    expect(receiptKind("")).toBeNull();
    // isReceiptNotice 契约随迁（148 弧 F 的摘要条豁免门继续吃布尔形）。
    expect(isReceiptNotice(EVENT)).toBe(true);
    expect(isReceiptNotice("⚠️ 保存失败：密钥格式不对")).toBe(false);
  });
  it("groupToolRuns：回执不进 noticerun 胶囊——段边界处断段，各自成 entry 行", () => {
    // 走查实见的混合段：两条运行时通知夹一条回执 → 回执断段，前后不成卡。
    expect(
      groupToolRuns([notice("warn a"), notice(STATS), notice("warn b")]).map((r) => r.kind),
    ).toEqual(["entry", "entry", "entry"]);
    // 尾部场景：两条通知折胶囊；耗时 stats 与恢复 event 各自独立成行。
    expect(
      groupToolRuns([notice("warn a"), notice("warn b"), notice(STATS), notice(EVENT)]).map((r) => r.kind),
    ).toEqual(["noticerun", "entry", "entry"]);
    // 回执相邻也绝不互折（耗时统计与恢复事件不同卡）。
    expect(groupToolRuns([notice(STATS), notice(EVENT)]).every((r) => r.kind === "entry")).toBe(true);
    // 无回执的连续段折叠契约不动（真机裁定 2026-12-10）。
    expect(groupToolRuns([notice("a"), notice("b")]).map((r) => r.kind)).toEqual(["noticerun"]);
  });
  it("渲染：耗时走 data-receipt=\"stats\" 细线行、恢复走 \"event\" 事件行，无 notice-cluster", () => {
    const c = mount(
      <HistoryList
        history={[
          { kind: "assistant", text: "改完了。" },
          notice(STATS),
          notice(EVENT),
          notice("warn a"),
          notice("warn b"),
        ]}
      />,
    );
    expect(c.querySelectorAll(".notice-cluster")).toHaveLength(1); // 只折纯通知段（两条 warn）
    const stats = c.querySelector('.entry-notice[data-receipt="stats"]');
    expect(stats?.textContent).toContain("耗时 31.7s");
    expect(stats?.closest(".notice-cluster")).toBeNull(); // 绝不与恢复事件/通知同卡
    const event = c.querySelector('.entry-notice[data-receipt="event"]');
    expect(event?.textContent).toContain("已恢复 ui-audit");
    expect(event?.closest(".notice-cluster")).toBeNull();
    expect(c.querySelector(".notice-cluster")?.textContent).not.toContain("耗时");
    expect(c.querySelector(".notice-cluster")?.textContent).not.toContain("已恢复");
  });

  // 用户报障 12-17（横线太多）：stats 紧跟 reply 回合 → 挂 data-after-reply
  // （CSS 去上缘细线，不再 ·16.0s 上下双线）；跟在非 reply 之后则不挂。
  it("渲染：stats 紧跟 assistant 回合挂 data-after-reply；跟在 user 后不挂", () => {
    const after = mount(
      <HistoryList
        history={[
          { kind: "assistant", text: "改完了。" },
          notice(STATS),
        ]}
      />,
    );
    expect(after.querySelector('.entry-notice[data-receipt="stats"]')?.getAttribute("data-after-reply")).toBe("");
    const mid = mount(
      <HistoryList
        history={[
          { kind: "assistant", text: "改完了。" },
          notice(STATS),
          { kind: "user", text: "再看看" },
          notice(STATS),
        ]}
      />,
    );
    const rows = mid.querySelectorAll('.entry-notice[data-receipt="stats"]');
    expect(rows[0]?.getAttribute("data-after-reply")).toBe("");
    expect(rows[1]?.getAttribute("data-after-reply")).toBeNull();
  });

  it("CSSOM：data-after-reply 的 stats 行上缘细线退役（相邻 meta 族只留组顶一条）", () => {
    // css-test-utils 注：shorthand 在 CSSOM 不拆——border-top 钉整值。
    expect(decl('.entry-notice[data-after-reply] .notice-bub[data-receipt="stats"]', "border-top")).toBe("0");
    expect(decl('.notice-bub[data-receipt="stats"]', "border-top")).toContain("1px solid var(--hair-1)");
  });
  it("CSSOM：stats 形=reply-meta 细线行（hair-1 上缘 + 左起 + 发丝线退役）；容器侧衬退役与正文同宽", () => {
    expect(decl('.notice-bub[data-receipt="stats"]', "border-top")).toBe("1px solid var(--hair-1)");
    expect(decl('.notice-bub[data-receipt="stats"]', "display")).toBe("block");
    expect(decl('.notice-bub[data-receipt="stats"]', "text-align")).toBe("left");
    expect(decl('.notice-bub[data-receipt="stats"]', "padding")).toBe("var(--sp-2) 0 0");
    expect(decl('.notice-bub[data-receipt="stats"]::before', "content")).toBe("none");
    expect(decl('.notice-bub[data-receipt="stats"]::after', "content")).toBe("none");
    expect(decl('.entry-notice[data-receipt="stats"]', "padding")).toBe("0");
    // event 形保持居中安静行（墨玉 §D4 基形不动）。
    expect(decl(".notice-bub[data-receipt]", "align-self")).toBe("center");
    expect(decl(".notice-bub[data-receipt]", "background")).toBe("none");
  });
});

describe("弧 L C —— 内联代码不跨行 + 色收敛中性", () => {
  it("CSSOM：white-space 收敛 nowrap（token 不再拆两行）；色从 tok-str 收敛 text-1（mono 嵌面语言）", () => {
    expect(decl(".md code.inline", "white-space")).toBe("nowrap");
    expect(decl(".md code.inline", "color")).toBe("var(--text-1)");
    expect(decl(".md code.inline", "color")).not.toContain("tok-str");
    // 五件套 chip 的既有面不动（surface-2 底 + hair-1 边 + radius-sm）。
    expect(decl(".md code.inline", "background-color")).toBe("var(--surface-2)");
    expect(decl(".md code.inline", "border")).toBe("1px solid var(--hair-1)");
    expect(decl(".md code.inline", "border-radius")).toBe("var(--radius-sm)");
  });
  it("渲染：`--radius-xl: 20px` 是一个完整 code 元素（token 拆行发生在 code 外的空格）", () => {
    const c = mount(
      <Markdown source={"原因是有一条旧断言把 `--radius-xl: 20px` 写死了——它钉的是当时的值，不是规则本身。"} />,
    );
    const codes = [...c.querySelectorAll(".md code.inline")];
    expect(codes).toHaveLength(1);
    expect(codes[0]?.textContent).toBe("--radius-xl: 20px");
  });
});
