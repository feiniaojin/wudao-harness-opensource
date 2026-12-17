// @vitest-environment jsdom
// 用户需求 12-17 全部会话出口 — 侧栏「空间|全部」范围切换的 web 面钉：
//   1. 切换在场：.sb-scope 组两个 text toggle，默认「空间」on（P0 默认语义
//      不动——本弧只加出口）；
//   2. 请求参数：默认 sessions() 无参；切「全部」→ { scope: "all" }；切回
//      「空间」→ 无参（UI 本地态，不落盘不进 server 状态，只换请求参数）；
//   3. 行可读性：「全部」态行尾带工作区名后缀（basename(ownerRoot) caption
//      灰字）；「空间」态不显；无 ownerRoot 的行（旧 server/无记录）不显。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { SessionRow } from "../src/protocol.js";
import { SessionSidebar, workspaceSuffix } from "../src/components/SessionSidebar.js";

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
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

/** A sessions-op client double — records every call's scope opts. */
const scopeClient = (rows: readonly SessionRow[]): { sessions: ReturnType<typeof vi.fn> } => ({
  sessions: vi.fn(() => Promise.resolve(rows)),
});

const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
  mtime: new Date(Date.now() - 5 * 60_000).toISOString(),
  messages: 2,
  firstUser: "",
  model: "deepseek-v4-flash",
  ...over,
});

function mountSidebar(over: Partial<Parameters<typeof SessionSidebar>[0]> = {}): HTMLElement {
  const props: Parameters<typeof SessionSidebar>[0] = {
    client: scopeClient([]),
    activeSessionId: null,
    onResume: () => {},
    onNewChat: () => {},
    onOpenSearch: () => {},
    ...over,
  };
  return mount(<SessionSidebar {...props} />);
}

describe("侧栏「空间|全部」范围切换（用户需求 12-17 全部会话出口）", () => {
  it("切换在场：.sb-scope 组（aria-label 会话列表范围）两个 text toggle；默认「空间」on、「全部」off", async () => {
    const c = mountSidebar();
    await act(async () => {});
    const group = c.querySelector(".sb-scope");
    expect(group).not.toBeNull();
    expect(group?.getAttribute("role")).toBe("group");
    expect(group?.getAttribute("aria-label")).toBe("会话列表范围");
    const btns = [...c.querySelectorAll(".sb-scope-b")] as HTMLButtonElement[];
    expect(btns.map((b) => b.textContent)).toEqual(["空间", "全部"]);
    expect(btns[0]?.classList.contains("on")).toBe(true);
    expect(btns[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(btns[1]?.classList.contains("on")).toBe(false);
    expect(btns[1]?.getAttribute("aria-pressed")).toBe("false");
  });

  it("请求参数：默认无参（P0 语义的字节同形）；点「全部」→ { scope: \"all\" }；切回「空间」→ 无参", async () => {
    const client = scopeClient([
      row({ id: "current-0001", name: "当前空间会话" }),
      row({ id: "cross-000002", name: "别的空间会话", ownerRoot: "/ws/buddy" }),
    ]);
    const c = mountSidebar({ client });
    await act(async () => {});
    expect(client.sessions).toHaveBeenCalledTimes(1);
    expect(client.sessions).toHaveBeenCalledWith(undefined);

    const btns = [...c.querySelectorAll(".sb-scope-b")] as HTMLButtonElement[];
    await act(async () => {
      btns[1]!.click(); // 「全部」
    });
    await act(async () => {});
    expect(client.sessions).toHaveBeenLastCalledWith({ scope: "all" });
    // 态位翻转：全部 on、空间 off
    expect(btns[0]!.classList.contains("on")).toBe(false);
    expect(btns[1]!.classList.contains("on")).toBe(true);

    await act(async () => {
      btns[0]!.click(); // 切回「空间」
    });
    await act(async () => {});
    expect(client.sessions).toHaveBeenLastCalledWith(undefined);
    expect(btns[0]!.classList.contains("on")).toBe(true);
    expect(btns[1]!.classList.contains("on")).toBe(false);
  });

  it("「全部」态行尾带工作区名后缀（basename 灰字）；「空间」态不显；无 ownerRoot 的行不显", async () => {
    const client = scopeClient([
      row({ id: "current-0001", name: "当前空间会话" }), // 无 ownerRoot（当前空间的行本就无后缀需求）
      row({ id: "cross-000002", name: "别的空间会话", ownerRoot: "/Users/me/ws/buddy" }),
      row({ id: "legacy-000003", name: "无记录会话" }), // 全部态但无 ownerRoot
    ]);
    const c = mountSidebar({ client });
    await act(async () => {});

    // 「空间」态：即使行带 ownerRoot 也不显后缀（后缀是「全部」态的语言）。
    expect(c.querySelectorAll(".sb-space")).toHaveLength(0);

    const btns = [...c.querySelectorAll(".sb-scope-b")] as HTMLButtonElement[];
    await act(async () => {
      btns[1]!.click(); // 「全部」
    });
    await act(async () => {});
    const spaces = [...c.querySelectorAll(".sb-space")] as HTMLElement[];
    expect(spaces).toHaveLength(1); // 只有带 ownerRoot 的行
    expect(spaces[0]?.textContent).toBe("buddy"); // basename，不是全路径
    expect(spaces[0]?.getAttribute("title")).toBe("/Users/me/ws/buddy"); // 悬停给全路径
    // 行本体仍渲染三个会话（「全部」全显）
    expect(c.querySelectorAll(".sb-i")).toHaveLength(3);
  });
});

describe("workspaceSuffix 纯函数", () => {
  it("basename 派生：unix/win 分隔与尾段斜杠都吃；undefined/空串 → undefined", () => {
    expect(workspaceSuffix("/Users/me/ws/buddy")).toBe("buddy");
    expect(workspaceSuffix("C:\\work\\spaces\\buddy")).toBe("buddy");
    expect(workspaceSuffix("/ws/buddy/")).toBe("buddy");
    expect(workspaceSuffix("/")).toBeUndefined();
    expect(workspaceSuffix("")).toBeUndefined();
    expect(workspaceSuffix(undefined)).toBeUndefined();
  });
});
