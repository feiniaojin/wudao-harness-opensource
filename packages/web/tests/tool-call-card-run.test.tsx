// @vitest-environment jsdom
// 工具卡弧 Task 3 — RunToolCallCard（run 态）的 DOM 契约：sparkle 工作符 +
// 工具名 + 入参行（空 → (无参数摘要)）；流式 tail 的末 3 非空行进出参行、
// 无 tail 无出参行；gating → 右缘 .dur 位『检查中』；转入后台钮需 callId +
// handler 双在场。busyToolHasCard 自 SimpleMode 剪切迁入（Task 5 两面共用，
// 本文件只钉行为不迁调用面）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { RunToolCallCard, busyToolHasCard } from "../src/components/ToolCallCard.js";

vi.mock("../src/tauri-invoke.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/tauri-invoke.js")>();
  // Promise<unknown>（unknown 已吞并 null——no-redundant-type-constituents 洁净形）。
  return { ...actual, tauriInvokeCommand: vi.fn(async (): Promise<unknown> => null) };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => { root?.render(el); });
  return container;
};
afterEach(() => {
  act(() => { root?.unmount(); });
  root = null; document.body.innerHTML = ""; vi.clearAllMocks();
});

describe("工具卡弧 — run 态", () => {
  it("sparkle + 名字 + 入参行；tail 末 3 非空行进出参行；无 tail 无出参行", () => {
    const c = mount(<RunToolCallCard tool={{ name: "shell", summary: "make test", tail: "a\n\nb\nc\nd\ne" }} />);
    expect(c.querySelector(".toolcard")!.getAttribute("data-status")).toBe("run");
    expect(c.querySelector(".head .name")?.textContent).toBe("shell");
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("make test");
    expect(c.querySelector(".tc-out .tc-text")?.textContent).toBe("c\nd\ne");
    const c2 = mount(<RunToolCallCard tool={{ name: "grep", summary: "foo" }} />);
    expect(c2.querySelector(".tc-out")).toBeNull();
  });
  it("gating → 检查中；detach 需 callId+handler；入参空 → (无参数摘要)", () => {
    const detaches: string[] = [];
    const c = mount(<RunToolCallCard tool={{ name: "shell", summary: "", gating: true, callId: "c1" }} onDetach={(id) => { detaches.push(id); }} />);
    expect(c.querySelector(".head .dur.gating")?.textContent).toContain("检查中");
    act(() => { (c.querySelector(".head .detach") as HTMLElement).click(); });
    expect(detaches).toEqual(["c1"]);
    expect(c.querySelector(".tc-in .tc-val")?.textContent).toBe("(无参数摘要)");
    const c2 = mount(<RunToolCallCard tool={{ name: "shell", summary: "x", callId: "c2" }} />);
    expect(c2.querySelector(".head .detach")).toBeNull(); // 无 handler 不渲染
  });
  it("busyToolHasCard：edit 恒真；write_file 命中同 path 的 edit 条目", () => {
    expect(busyToolHasCard({ name: "edit", summary: "a" }, [])).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "a.ts" }, [{ kind: "edit", path: "a.ts", oldString: "", newString: "" }])).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "b.ts" }, [{ kind: "edit", path: "a.ts", oldString: "", newString: "" }])).toBe(false);
  });
});
