// @vitest-environment jsdom
// 用户需求 12-17 全部会话出口 → P0-3 追加裁定 12-18（第三条：**列表恒全
// 量**）——「空间|全部」范围切换退役。钉反转为缺席面：
//   1. 切换缺席：.sb-scope 组不再渲染（无 scope state、无切换）；
//   2. 请求参数：sessions() 恒无参（engine 缺省已改全量；无 scope 变换）；
//   3. 行可读性：工作区名后缀（basename(ownerRoot) caption 灰字）**恒在
//      场**——全部展示时它是区分归属的唯一线索；无 ownerRoot 的行（旧
//      server/无记录）不显。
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

/** A sessions-op client double — records every call's opts. */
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

describe("P0-3 第三条：侧栏列表恒全量（「空间|全部」toggle 退役）", () => {
  it("切换缺席：.sb-scope 组不渲染（无 scope state、无切换按钮）", async () => {
    const c = mountSidebar();
    await act(async () => {});
    expect(c.querySelector(".sb-scope")).toBeNull();
    expect(c.querySelectorAll(".sb-scope-b")).toHaveLength(0);
  });

  it("请求参数：sessions() 恒无参（engine 缺省已改全量；无任何 scope 变换）", async () => {
    const client = scopeClient([
      row({ id: "current-0001", name: "当前空间会话" }),
      row({ id: "cross-000002", name: "别的空间会话", ownerRoot: "/ws/buddy" }),
    ]);
    mountSidebar({ client });
    await act(async () => {});
    expect(client.sessions).toHaveBeenCalledTimes(1);
    expect(client.sessions.mock.calls[0]).toEqual([]); // 零参调用（非 {scope} 变换）
  });

  it("行尾工作区名后缀恒在场（basename 灰字，title=全路径）；无 ownerRoot 的行不显", async () => {
    const client = scopeClient([
      row({ id: "current-0001", name: "当前空间会话" }), // 无 ownerRoot
      row({ id: "cross-000002", name: "别的空间会话", ownerRoot: "/Users/me/ws/buddy" }),
      row({ id: "legacy-000003", name: "无记录会话" }), // 无 ownerRoot
    ]);
    const c = mountSidebar({ client });
    await act(async () => {});
    const spaces = [...c.querySelectorAll(".sb-space")] as HTMLElement[];
    expect(spaces).toHaveLength(1); // 只有带 ownerRoot 的行
    expect(spaces[0]?.textContent).toBe("buddy"); // basename，不是全路径
    expect(spaces[0]?.getAttribute("title")).toBe("/Users/me/ws/buddy"); // 悬停给全路径
    // 行本体仍渲染三个会话（恒全显）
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
