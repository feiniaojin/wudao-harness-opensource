// @vitest-environment jsdom
// 工具卡弧 Task 5 — LiveArea 时间线面板的 run 卡化：panel-list 的 busy 行
// 换 RunToolCallCard（同一 .toolcard run 壳，两面一个等待符），并把
// busyToolHasCard dedup 推广到高级面（edit 先落卡 / write_file 命中同 path
// edit 条目 → 不双渲染）；panel-count 语义钉死：计数 = busyTools 总数，
// 不随 dedup 缩。mount/头部惯例照抄 tests/tool-call-card-run.test.tsx。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { HistoryEntry } from "../src/protocol.js";
import { LiveArea } from "../src/components/LiveArea.js";

vi.mock("../src/tauri-invoke.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/tauri-invoke.js")>();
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

describe("工具卡弧 — LiveArea run 卡", () => {
  it("busy 工具渲染 RunToolCallCard；已在史中落卡的 write 不双渲染", () => {
    const live = { reasoning: "", answer: "", busyTools: [
      { name: "shell", summary: "make", callId: "c1" },
      { name: "write_file", summary: "src/a.ts" },
    ] };
    const history: readonly HistoryEntry[] = [{ kind: "edit", path: "src/a.ts", oldString: "", newString: "" }];
    const c = mount(<LiveArea live={live} history={history} />);
    expect(c.querySelectorAll(".toolcard[data-status='run']")).toHaveLength(1);
    expect(c.querySelector(".panel-title")?.textContent).toBe("工具流");
    expect(c.querySelector(".panel-count")?.textContent).toBe("2 项"); // 计数=busy 总数，不随 dedup 缩
    // 幸存的那张卡是 shell：sparkle 工作符 + 常驻入参行。
    expect(c.querySelector(".toolcard .head .name")?.textContent).toBe("shell");
    expect(c.querySelector(".toolcard .tc-in .tc-val")?.textContent).toBe("make");
  });

  it("dedup 推广高级面：edit 的 busy 行恒被史中落卡吸收；新文件的 write 行保留", () => {
    const live = { reasoning: "", answer: "", busyTools: [
      { name: "edit", summary: "src/anywhere.ts" },
      { name: "write_file", summary: "src/brand-new.ts" },
    ] };
    const c = mount(<LiveArea live={live} history={[]} />);
    expect(c.querySelectorAll(".toolcard[data-status='run']")).toHaveLength(1);
    expect(c.querySelector(".toolcard .head .name")?.textContent).toBe("write_file");
    expect(c.querySelector(".panel-count")?.textContent).toBe("2 项");
  });

  it("onDetachTool 线程进 run 卡（callId+handler 双在场才有转入后台钮）；tail 进出参行", () => {
    const detaches: string[] = [];
    const live = { reasoning: "", answer: "", busyTools: [
      { name: "shell", summary: "make", callId: "c1", tail: "PASS a\nFAIL b\n" },
      { name: "shell", summary: "legacy" }, // 老 server 无 callId：行字节不变
    ] };
    const c = mount(<LiveArea live={live} history={[]} onDetachTool={(id) => { detaches.push(id); }} />);
    expect(c.querySelectorAll(".toolcard .head .detach")).toHaveLength(1);
    act(() => { (c.querySelector(".toolcard .head .detach") as HTMLElement).click(); });
    expect(detaches).toEqual(["c1"]);
    expect(c.querySelector(".toolcard .tc-out .tc-text")?.textContent).toBe("PASS a\nFAIL b");
  });
});
