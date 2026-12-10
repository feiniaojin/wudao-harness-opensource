// @vitest-environment jsdom
// 2026-12-03 §1 — 弹框自适应。jsdom 不能算布局：结构钉（尾在滚动区外）+
// decl() 声明值钉（尺寸/overflow/滚动条）。参考既有 decl 夹具（css-test-utils）。
import { describe, it, expect } from "vitest";
import "../src/styles.css";
import "../src/tokens.css";
import { decl } from "./css-test-utils.js";

describe("§1 弹框自适应（decl 钉）", () => {
  it(".modal-card.pvd：高度帽 + 宽度 clamp + 溢出只发生在表单体", () => {
    expect(decl(".modal-card.pvd", "max-height")).toBe("calc(100dvh - 2 * var(--sp-6))");
    expect(decl(".modal-card.pvd", "width")).toContain("clamp(360px");
    expect(decl(".pvd-body", "overflow-y")).toBe("auto");
    expect(decl(".pvd-body", "min-height")).toBe("0px");
  });
  it("滚动条零轨（2026-12-10 真机反馈：弹窗出滚动条非常难看）", () => {
    expect(decl(".pvd-body::-webkit-scrollbar", "width")).toBe("0");
    expect(decl(".pvd-body", "scrollbar-width")).toBe("none");
    // 家族级：所有 .modal-card 弹窗同样零轨
    expect(decl(".modal-card", "scrollbar-width")).toBe("none");
  });
  it("页面滚动锁：scrim 开启期间 .set-body 停滚", () => {
    expect(decl("body.pvd-open .set-body", "overflow")).toBe("hidden");
  });
});
