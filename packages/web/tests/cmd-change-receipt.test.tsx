// 用户报障 12-18（方案C）：命令改动回执原位展开——摘要直出（无文件名平铺）、
// 展开见前10+其余M、展开全部有滚动帽、收起回摘要；非本族 notice 零沾染。
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { HistoryList } from "../src/components/HistoryList.js";
import { decl } from "./css-test-utils.js";
import type { HistoryEntry } from "../src/protocol.js";
import "../src/styles.css";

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
  root = null;
  document.body.innerHTML = "";
});
const click = (el: Element | null): void => {
  act(() => { el?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
};

const files = Array.from({ length: 12 }, (_, i) => ({ path: `d/file-${i}.txt`, op: "modified" as const, writes: 1 }));
const receipt: HistoryEntry = { kind: "notice", text: "命令改动 12 文件 · d 12", changes: files };

describe("命令改动回执（方案C）", () => {
  it("默认摘要行：文本直出，零文件名平铺，带「展开」", () => {
    const c = mount(<HistoryList history={[receipt]} />);
    const row = c.querySelector(".cmd-receipt");
    expect(row?.textContent).toContain("命令改动 12 文件");
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(0);
    expect(row?.querySelector(".cmd-toggle")?.textContent).toBe("展开");
  });
  it("展开：前 10 文件 + 「其余 2 个文件」+ 展开全部；再展开全部见 12 行滚动帽；收起回摘要", () => {
    const c = mount(<HistoryList history={[receipt]} />);
    click(c.querySelector(".cmd-toggle"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(10);
    expect(c.textContent).toContain("其余 2 个文件");
    click(c.querySelector(".cmd-all"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(12);
    click(c.querySelector(".cmd-toggle"));
    expect(c.querySelectorAll(".cmd-file")).toHaveLength(0);
    expect(c.querySelector(".cmd-receipt")).not.toBeNull();
  });
  it("非本族 notice（stats/event/系统消息）零沾染——无 cmd-* 类", () => {
    const c = mount(<HistoryList history={[
      { kind: "notice", text: "耗时 2.8s · 模型 2.6s" },
      { kind: "notice", text: "↪ 已恢复 demo · 9 条消息" },
    ]} />);
    expect(c.querySelector(".cmd-receipt")).toBeNull();
    // stats 升 12-18 回合总结卡（.tsum，无 notice-bub）；event 仍是安静行。
    // 两形都无 cmd-* 沾染（本钉只证族隔离，stats 卡细节见 turn-summary-card）。
    expect(c.querySelector(".tsum")).not.toBeNull();
    expect(c.querySelectorAll(".notice-bub").length).toBeGreaterThanOrEqual(1);
  });
  it("旧史平铺形（带「：」）不误入——照旧 NoticeBubble 渲染", () => {
    const c = mount(<HistoryList history={[{ kind: "notice", text: "命令改动 3 文件：a/1.txt · a/2.txt · b/3.txt", changes: files.slice(0, 3) }]} />);
    expect(c.querySelector(".cmd-receipt")).toBeNull();
    expect(c.querySelector(".notice-bub")).not.toBeNull();
  });
  it("CSSOM：展开全部清单滚动帽 240px + overflow auto；摘要行浅灰底无边框", () => {
    expect(decl(".cmd-files-full", "max-height")).toBe("240px");
    expect(decl(".cmd-files-full", "overflow-y")).toBe("auto");
    expect(decl(".cmd-receipt", "background")).toBe("var(--surface-2)");
    expect(decl(".cmd-receipt", "border")).toBe("0px");
  });
});
