// @vitest-environment jsdom
// 2026-12-10 会话流四修 Task3 — 长消息气泡尾部常显动作链（展开 · 复制 ·
// 开新线）。真机抱怨：长消息气泡只显首行，无展开/复制/改后重发入口。本测
// 钉 DOM 契约：展开仅在含换行（=被省略）时出现、展开态全文再点收起；复制
// 复用 ContextMenu.copyToClipboard 的新返回值（成功「已复制」/失败「⚠️ 剪贴
// 板不可用」回执）；既有 ⑂ fork 手势迁入动作链为「开新线」（onForkTurn 语义
// 零改动）；机械轮（[ 开头）无 fork——不断言三件全在。短消息无展开但复制/
// 开新线仍常显（不依赖悬停）。DOM harness 范式抄 provider-draft-probe。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { HistoryList } from "../src/components/HistoryList.js";
import { SimpleHistoryList } from "../src/components/SimpleMode.js";
import type { HistoryEntry } from "../src/protocol.js";
// 评审修复（Critical）级联钉需要真实 sheet 级联——jsdom 的 getComputedStyle
// 按 CSSOM 顺序解析已加载 sheet（decl() 只读首条声明，证不了谁赢）。
import "../src/styles.css";
import "../src/tokens.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(el);
  });
  return container;
};
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = "";
});

/** The action chain's own buttons（.bub-act），by exact label. */
const actBtn = (c: HTMLElement, label: string): HTMLButtonElement | undefined =>
  Array.from(c.querySelectorAll<HTMLButtonElement>("button.bub-act")).find((b) => b.textContent === label);

const writeText = vi.fn(async (_text: string) => {});
const setClipboard = (value: unknown): void => {
  Object.defineProperty(navigator, "clipboard", { value, configurable: true });
};
beforeEach(() => {
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  setClipboard({ writeText });
});

const LONG: HistoryEntry[] = [
  { kind: "user", text: "第一行内容\n第二行内容" },
  { kind: "assistant", text: "答" },
];

describe("Task3 — 气泡尾部常显动作链", () => {
  it("长文本：气泡收起态只显首行；「展开」点击后全文在场，再点「收起」回单行", () => {
    const c = mount(<HistoryList history={LONG} notify={() => {}} onForkTurn={() => {}} />);
    const bub = c.querySelector<HTMLElement>(".msg-user .bub");
    expect(bub?.textContent).toBe("第一行内容 …"); // firstLine 截断带 … 标记
    expect(bub?.textContent).not.toContain("第二行内容");
    expect(actBtn(c, "展开")).toBeDefined();

    act(() => {
      actBtn(c, "展开")?.click();
    });
    expect(c.querySelector(".msg-user .bub")?.textContent).toContain("第二行内容");
    expect(c.querySelector(".msg-user .bub")?.hasAttribute("data-open")).toBe(true);

    act(() => {
      actBtn(c, "收起")?.click();
    });
    const collapsed = c.querySelector(".msg-user .bub");
    expect(collapsed?.textContent).toBe("第一行内容 …");
    expect(collapsed?.hasAttribute("data-open")).toBe(false);
  });

  it("复制：成功 → 全文入剪贴板 + 「已复制」ok 回执；失败 → 「剪贴板不可用」warn 回执（144 P1 后语气走 variant 参数）", async () => {
    const notify = vi.fn();
    const c = mount(<HistoryList history={LONG} notify={notify} onForkTurn={() => {}} />);
    await act(async () => {
      actBtn(c, "复制")?.click();
    });
    expect(writeText).toHaveBeenCalledWith("第一行内容\n第二行内容");
    // 弧 T5 用户裁定 12-17 会话流主题色：成功回执显式 ok 变体——「已复制」
    // 走绿 tint 带（00-base T5 块）；失败仍 warn 琥珀。
    expect(notify).toHaveBeenCalledWith("已复制", "ok");

    notify.mockClear();
    writeText.mockRejectedValue(new Error("denied"));
    await act(async () => {
      actBtn(c, "复制")?.click();
    });
    expect(notify).toHaveBeenCalledWith("剪贴板不可用", "warn");
  });

  it("剪贴板整体缺失（旧 webview）→ 同款 warn 回执，不抛错", async () => {
    setClipboard(undefined);
    const notify = vi.fn();
    const c = mount(<HistoryList history={LONG} notify={notify} onForkTurn={() => {}} />);
    await act(async () => {
      actBtn(c, "复制")?.click();
    });
    expect(notify).toHaveBeenCalledWith("剪贴板不可用", "warn");
  });

  it("短消息：无「展开」，「复制」「开新线」仍常显；「开新线」走 onForkTurn(n)", () => {
    const onForkTurn = vi.fn();
    const c = mount(
      <HistoryList history={[{ kind: "user", text: "短" }, { kind: "assistant", text: "答" }]} notify={() => {}} onForkTurn={onForkTurn} />,
    );
    expect(actBtn(c, "展开")).toBeUndefined();
    expect(actBtn(c, "复制")).toBeDefined();
    expect(actBtn(c, "开新线")).toBeDefined();
    act(() => {
      actBtn(c, "开新线")?.click();
    });
    expect(onForkTurn).toHaveBeenCalledWith(1); // 1 = 最近一条用户轮（editTargetAt 序）
  });

  it("机械轮（[ 开头）无「开新线」；正常用户轮有（fork 为 null 不 offered）", () => {
    const c = mount(
      <HistoryList
        history={[{ kind: "user", text: "正常问" }, { kind: "user", text: "[系统注记] machinery" }]}
        notify={() => {}}
        onForkTurn={() => {}}
      />,
    );
    const rows = Array.from(c.querySelectorAll<HTMLElement>(".msg-user"));
    expect(rows.length).toBe(2);
    const normal = rows[0] as HTMLElement;
    const machinery = rows[1] as HTMLElement;
    expect(actBtn(normal, "开新线")).toBeDefined();
    expect(actBtn(machinery, "开新线")).toBeUndefined();
  });

  it("评审修复（Critical）级联钉：.bub-act 不带 .ctl 的 28px 描边胶囊——computed 值为准", () => {
    const c = mount(<HistoryList history={LONG} notify={() => {}} onForkTurn={() => {}} />);
    const btn = c.querySelector<HTMLElement>(".bub-act");
    expect(btn).not.toBeNull();
    expect(btn?.className).not.toContain("ctl"); // 挂了 .ctl 级联必输（40-settings 后加载）
    const s = getComputedStyle(btn as HTMLElement);
    // .ctl 的几何/描边全被压掉才是「常显静默 caption 无边框」：jsdom 按
    // CSSOM 级联解析这些非 var() 长属性——源码文本断言证不了级联胜负。
    // （border 简写 jsdom 的 computed 长属性不展开——退到声明值钉。）
    expect(s.padding).toBe("0px");
    expect(s.height).not.toBe("28px");
    expect(s.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // 声明面钉（cssstyle 不展开 border/background 简写长属性，cssText 序列化）：
    // .bub-act 自带无边框无底色的完整声明——再叠加 className 无 ctl，
    // 28px 描边胶囊的唯一来源（.ctl 规则命中）已不可能。
    const bubActRules = [...document.styleSheets]
      .flatMap((sheet) => [...(sheet as CSSStyleSheet).cssRules])
      .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule && rule.selectorText.includes(".bub-act"));
    expect(bubActRules.length).toBeGreaterThan(0);
    for (const rule of bubActRules) {
      if (rule.selectorText === ".bub-act") {
        expect(rule.style.cssText).toContain("border: none");
        expect(rule.style.cssText).toContain("background: none");
        expect(rule.style.cssText).toContain("padding: 0;");
      }
    }
  });

  it("评审修复（Minor）：三动作全空（短文本 + 无 notify + 无 fork）→ .bub-acts 整行不渲染", () => {
    const c = mount(<HistoryList history={[{ kind: "user", text: "短" }]} />);
    expect(c.querySelector(".msg-user .bub")).not.toBeNull();
    expect(c.querySelector(".msg-user .bub-acts")).toBeNull();
  });

  it("评审修复（Important）：simple 面（SimpleHistoryList）接线 notify——「复制」「展开」在场，「开新线」仍缺席（W5 隔离钉）", async () => {
    const notify = vi.fn();
    const c = mount(
      <SimpleHistoryList
        history={[{ kind: "user", text: "第一行\n第二行" }, { kind: "assistant", text: "答" }]}
        onSubmit={() => {}}
        notify={notify}
      />,
    );
    expect(c.querySelector(".msg-user .bub")?.textContent).toBe("第一行 …");
    expect(actBtn(c, "展开")).toBeDefined();
    expect(actBtn(c, "开新线")).toBeUndefined();
    act(() => {
      actBtn(c, "展开")?.click();
    });
    expect(c.querySelector(".msg-user .bub")?.textContent).toContain("第二行");
    await act(async () => {
      actBtn(c, "复制")?.click();
    });
    expect(notify).toHaveBeenCalledWith("已复制", "ok"); // 弧 T5：成功回执 ok 变体
  });
});
