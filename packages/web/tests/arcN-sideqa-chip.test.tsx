// @vitest-environment jsdom
// 弧 N —— 工具行「顺便问」chip 收缩分配修正。修前证据 /tmp/arcn/before/
// n.png（1100px buddy 浅色真机走查）：弧 L 把 .chip.sideqa 挂 flex:0 100
// auto + min-width:0 当泄压阀后，行内任何轻微溢出都先把三字整词压成「顺…」
// ——舒适宽度下就已不可读。三字文案没有省略号语义（不同于模型名/根名长串），
// 塌词比溢出更不可读。修法 = sideqa flex:none 恒自然宽整词，溢出压力全归
// 工作区 chip（.ws-chip-wrap 保持 shrink 100——title 全路径 + 长名省略号
// 是正确泄压阀）；弧 L 收缩链其余环节（.pop-model 6.75rem 底线最后缩 /
// 工具行 nowrap）零触碰。真机前后并列见 /tmp/arcn/before/n.png 与
// /tmp/arcn/after/n.png（1100px 整词复显）+ n2.png（760px 窄列零溢出、
// 工作区 chip 吸收压力）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, decl, unmount } from "./css-test-utils.js";
import { InputBox } from "../src/components/InputBox.js";
import "../src/styles.css";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(unmount);

describe("弧 N —— sideqa 收缩分配修正（flex:none 恒整词）", () => {
  it("CSSOM：.chip.sideqa flex:none——不参与行内收缩分配，恒自然宽（min-width:0 泄压口随收缩语义退役）", () => {
    expect(decl(".composer-tools .chip.sideqa", "flex")).toBe("none");
  });

  it("CSSOM：弧 L/G 收缩链不动——泄压阀唯一化到工作区 chip，模型名可读底线仍最后缩，工具行 nowrap", () => {
    expect(decl(".composer-tools .ws-chip-wrap", "flex")).toBe("0 100 auto");
    // 弧 O 随迁：泄压阀底线从 0 改 26px 皮腔（buddy 唯一入口不消失——钉随迁
    // 本套，细则见 arcO-ws-chip-bellows）。
    expect(decl(".composer-tools .ws-chip-wrap", "min-width")).toBe("26px");
    expect(decl(".composer-tools .pop-model", "min-width")).toBe("6.75rem");
    expect(decl(".composer-tools .chip.model", "width")).toBe("11rem");
    expect(decl(".composer-tools", "flex-wrap")).toBe("nowrap");
  });

  it("DOM：顺便问整词挂 chip-label（三字完整、无截断文本），chip 面零变化", () => {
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
    // 旁路双态入口面不动（ω99-316 契约随检）。
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(chip.title).toContain("不打断主任务");
  });
});
