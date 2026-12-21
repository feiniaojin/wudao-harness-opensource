// @vitest-environment jsdom
// 用户报障 12-19（chip 随会话根刷新）→ 用户裁定 12-19（chip 直读 status）。
// 报障形：resume 打开后引擎已把根重放进 agentWorkspaceRoot 并随状态帧镜像
// （DriverStatus.agentRoot），但 agentRoot 显示值只在连接建立（agentRootStatus
// 读）与排队切换落定时写——帧到了没人看，chip 停在旧工作区。一修是帧盯哨
// useEffect 回写 state；本弧收口为**渲染期直接派生**：返回值
// agentRoot = 非空 status.agentRoot ?? localAgentRoot（占位镜像），chip 与
// SSE 帧同拍，零 useEffect 二次 dispatch。本文件钉：
//   §1 hook 级：status 帧 agentRoot 变化 → **单次渲染**即新值（无 effect
//      中转的二次 dispatch）；status=null（连接前/断连）回落占位镜像；缺场/
//      空串静默（老服务端零变化）；panelRoot/bootRoot 不被帧触碰。
//   §2 App 级（buddy 壳）：resume 重放形的状态帧（agentRoot=会话 Y 的根）
//      → StatusBar 工作区锚（basename 标签 + 全路径 hover）立即跟新根——
//      不是等到重连。无记录老会话的兜底（帧 agentRoot=bootRoot 值）同缝。
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../src/components/App.js";
import { WudaoClient } from "../src/protocol.js";
import type { DriverStatus, UiClient } from "../src/protocol.js";
import { useWorkspaceRoots } from "../src/use-workspace-roots.js";
import type { SessionRow } from "../src/protocol.js";
import { authOk, fakeServer } from "./mock-ws.js";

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
const rerender = (el: React.ReactElement): void => {
  act(() => {
    root?.render(el);
  });
};
const flush = async (): Promise<void> => {
  await act(async () => {});
};

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1");
  window.localStorage.removeItem("wudao.recap.v1");
  window.localStorage.removeItem("wudao.archive.v1");
  document.title = "";
});

// --- §1 hook 级：agentRoot 镜像跟随状态帧 --------------------------------

/** 只实现 useWorkspaceRoots 触碰面的结构 stub（op 一律不应被本测触发——
 *  帧路径是纯被动消费，零新 op）。 */
const stubClient = (roots: { panelRoot: string; agentRoot: string; bootRoot?: string }): UiClient =>
  ({
    agentRootStatus: () => Promise.resolve({ panelRoot: roots.panelRoot, agentRoot: roots.agentRoot, bootRoot: roots.bootRoot, aligned: true }),
    panelRootSet: () => Promise.reject(new Error("not used")),
    contextRootSet: () => Promise.reject(new Error("not used")),
    agentRootSwitch: () => Promise.reject(new Error("not used")),
  }) as unknown as UiClient;

const baseStatus = (over: Record<string, unknown> = {}): DriverStatus =>
  ({
    live: { reasoning: "", answer: "", busyTools: [] },
    busy: false,
    queued: [],
    boardProgress: null,
    ctxTokens: null,
    mode: "workspace",
    cachePercent: null,
    bg: { active: 0, spawned: 0 },
    pendingPermission: null,
    planBoard: null,
    sessionId: "wudao-test-0001",
    sidecar: null,
    ...over,
  }) as DriverStatus;

interface ProbeProps {
  readonly client: UiClient;
  readonly connection: string;
  readonly status: DriverStatus | null;
}

let hookFace: ReturnType<typeof useWorkspaceRoots> | null = null;
/** 每次渲染 pass 记录当时的 agentRoot 显示值——「单次渲染即新值」钉的判据
 *  （effect 回写形实现会先渲染一次旧值、setState 再补一次新值）。 */
let renderRoots: string[] = [];
function Probe(props: ProbeProps): React.JSX.Element {
  hookFace = useWorkspaceRoots({
    client: props.client,
    notify: () => {},
    connection: props.connection,
    status: props.status,
    mainBusy: false, viewAgentRoot: undefined, viewSid: null,
    onRootSwitched: () => {},
  });
  renderRoots.push(hookFace.agentRoot);
  return <div data-agent-root={hookFace.agentRoot} data-panel-root={hookFace.panelRoot} data-boot-root={hookFace.bootRoot} />;
}

describe("§1 use-workspace-roots — agentRoot 显示值直接派生自 status 帧", () => {
  it("连接期 agentRootStatus 读先解析占位镜像（帧缺场/断连时的回落源）", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/workspace", bootRoot: "/ws/workspace" });
    mount(<Probe client={client} connection="connected" status={baseStatus()} />);
    await flush();
    expect(hookFace?.agentRoot).toBe("/ws/workspace");
  });

  it("用户裁定 12-19：status prop 变化 → 单次渲染即新值（零 effect 中转 dispatch）", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/workspace", bootRoot: "/ws/workspace" });
    const container = mount(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/workspace" })} />);
    await flush();
    renderRoots.length = 0; // 计数基线：连接期读已落定，此后只数本帧的渲染
    rerender(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/mengshuling-pro" })} />);
    // 同拍断言：本次 status 变化恰好触发一次渲染，且该次渲染里就是新根——
    // 「帧 → useEffect → setState」的旧实现会是 [旧值, 新值] 两次。
    expect(renderRoots).toEqual(["/ws/mengshuling-pro"]);
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/mengshuling-pro");
  });

  it("status=null（连接前/断连）回落占位镜像；连接期读是它的落定点", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/workspace", bootRoot: "/ws/workspace" });
    // 连接前：status=null、占位镜像空（连接期 effect 也未跑）。
    const container = mount(<Probe client={client} connection="connecting" status={null} />);
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("");
    // 连接建立（帧仍缺场）：连接期读落定占位镜像，显示值回落到它。
    rerender(<Probe client={client} connection="connected" status={null} />);
    await flush();
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/workspace");
  });

  it("12-19 报障：resume 形状态帧 agentRoot 变化 → 镜像立即跟新根（不等重连）", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/workspace", bootRoot: "/ws/workspace" });
    const container = mount(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/workspace" })} />);
    await flush();
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/workspace");
    // 引擎 resume 重放会话 Y（根=/ws/mengshuling-pro）后的状态帧。
    rerender(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/mengshuling-pro" })} />);
    await flush();
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/mengshuling-pro");
  });

  it("无记录老会话兜底同缝：帧 agentRoot=bootRoot 值 → 镜像回默认空间", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/some-b", bootRoot: "/ws/boot-home" });
    const container = mount(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/some-b" })} />);
    await flush();
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/some-b");
    rerender(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/boot-home" })} />);
    await flush();
    expect(container.querySelector("div")?.getAttribute("data-agent-root")).toBe("/ws/boot-home");
  });

  it("缺场/空串静默（老服务端零变化）；帧不触碰 panelRoot/bootRoot", async () => {
    const client = stubClient({ panelRoot: "/ws/workspace", agentRoot: "/ws/workspace", bootRoot: "/ws/boot-home" });
    const container = mount(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/workspace" })} />);
    await flush();
    const div = container.querySelector("div") as HTMLElement;
    // 缺场（老 server）：镜像保持。
    rerender(<Probe client={client} connection="connected" status={baseStatus()} />);
    await flush();
    expect(div.getAttribute("data-agent-root")).toBe("/ws/workspace");
    // 空串同静默。
    rerender(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "" })} />);
    await flush();
    expect(div.getAttribute("data-agent-root")).toBe("/ws/workspace");
    // 帧只跟 agent 根：panelRoot（未 touched，保持连接期读值）与 bootRoot 不动。
    rerender(<Probe client={client} connection="connected" status={baseStatus({ agentRoot: "/ws/other" })} />);
    await flush();
    expect(div.getAttribute("data-agent-root")).toBe("/ws/other");
    expect(div.getAttribute("data-panel-root")).toBe("/ws/workspace");
    expect(div.getAttribute("data-boot-root")).toBe("/ws/boot-home");
  });
});

// --- §2 App 级：buddy 壳 StatusBar 工作区锚跟帧 ----------------------------

interface Harness {
  container: HTMLElement;
  client: WudaoClient;
  server: ReturnType<typeof fakeServer>;
}

function mountedApp(): Harness {
  const server = fakeServer();
  const client = new WudaoClient({
    url: "ws://127.0.0.1:1",
    token: "t",
    wsFactory: () => server.spawn(),
    reconnect: false,
  });
  const container = mount(<App client={client} />);
  act(() => {
    client.connect();
    server.socket.serverOpen();
  });
  return { container, client, server };
}

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

type OpFrame = { id: number; op: { op: string; [k: string]: unknown } };
const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

async function replySettings(h: Harness): Promise<void> {
  await act(async () => {
    const op = opFrames(h).find((o) => o.op.op === "settingsStatus");
    h.server.socket.serverSend({
      t: "result",
      id: op?.id,
      ok: { settings: { memoryEnabled: true, uiDefaultMode: "buddy" } },
    });
  });
}

async function replyAllSessions(h: Harness, rows: readonly SessionRow[], answered: Set<number>): Promise<void> {
  await act(async () => {
    for (const op of opFrames(h).filter((o) => o.op.op === "sessions" && !answered.has(o.id))) {
      answered.add(op.id);
      h.server.socket.serverSend({ t: "result", id: op.id, ok: rows });
    }
  });
}

async function pushState(h: Harness, over: Record<string, unknown> = {}): Promise<void> {
  await act(async () => {
    h.server.socket.serverSend({
      t: "state",
      state: {
        live: { reasoning: "", answer: "", busyTools: [] },
        busy: false,
        queued: [],
        boardProgress: null,
        ctxTokens: null,
        mode: "workspace",
        cachePercent: null,
        bg: { active: 0, spawned: 0 },
        pendingPermission: null,
        planBoard: null,
        sessionId: "wudao-test-0001",
        sidecar: null,
        ...over,
      },
    });
  });
}

const row = (over: Partial<SessionRow> & { id: string }): SessionRow => ({
  mtime: new Date(Date.now() - 5 * 60_000).toISOString(),
  messages: 2,
  firstUser: "",
  model: "deepseek-chat",
  ...over,
});

async function buddyApp(rows: readonly SessionRow[]): Promise<{ h: Harness; answered: Set<number> }> {
  const h = mountedApp();
  const answered = new Set<number>();
  await act(async () => {
    authOk(h.server.socket);
  });
  await replySettings(h);
  await replyAllSessions(h, rows, answered);
  await wait(150);
  return { h, answered };
}

/** buddy 壳 StatusBar 的工作区锚段（basename 标签 + 全路径 title）。 */
const workspaceAnchor = (c: HTMLElement): HTMLSpanElement | null =>
  c.querySelector<HTMLSpanElement>(".statusline span[title] span.mono")?.parentElement ?? null;

describe("§2 App（buddy 壳）— StatusBar 工作区锚随状态帧 agentRoot", () => {
  it("12-19 报障：resume 会话 Y 的重放帧 → 锚立即显示新根（非等到重连）", async () => {
    const { h } = await buddyApp([row({ id: "s-x", name: "会话X" })]);
    // 连接期 agentRootStatus 未应答（本测不给）→ 镜像空、锚缺席——帧是唯一源。
    expect(workspaceAnchor(h.container)).toBeNull();
    // 会话 X 在 workspace：首帧（含 resume X 后的镜像）。
    await pushState(h, { agentRoot: "/ws/workspace" });
    const anchor = workspaceAnchor(h.container);
    expect(anchor).not.toBeNull();
    expect(anchor?.querySelector(".mono")?.textContent).toBe("workspace");
    expect(anchor?.getAttribute("title")).toBe("/ws/workspace");
    // 侧栏打开会话 Y（mengshuling-pro）：引擎 resume 重放 + emit 状态帧。
    await pushState(h, { agentRoot: "/ws/mengshuling-pro" });
    const next = workspaceAnchor(h.container);
    expect(next?.querySelector(".mono")?.textContent).toBe("mengshuling-pro");
    expect(next?.getAttribute("title")).toBe("/ws/mengshuling-pro");
    act(() => {
      h.client.close();
    });
  });
});