// @vitest-environment jsdom
// P0 二修 12-18 曾在此钉「切根（状态帧 agentRoot 变化）→ sessionsEpoch bump
// → 侧栏重读」。P0-3 追加裁定 12-18（第三条：**列表恒全量**）后该触发者整
// 段退役——列表不再按任何根过滤，contextRoot/agentRoot 的跨帧变化与列表内
// 容无关，重取是纯噪音。本文件把钉**反转**：根变化（上下文根/会话绑定根）
// 恒零多余重读（255 W2 纪律的缺席面）。
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../src/components/App.js";
import { WudaoClient } from "../src/protocol.js";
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

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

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

type OpFrame = { id: number; op: { op: string; [k: string]: unknown } };
const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

const sessionsOpCount = (h: Harness): number => opFrames(h).filter((o) => o.op.op === "sessions").length;

async function replyAllSessions(h: Harness, rows: readonly SessionRow[], answered: Set<number>): Promise<void> {
  await act(async () => {
    for (const op of opFrames(h).filter((o) => o.op.op === "sessions" && !answered.has(o.id))) {
      answered.add(op.id);
      h.server.socket.serverSend({ t: "result", id: op.id, ok: rows });
    }
  });
}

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

describe("P0-3 第三条（列表恒全量）— 根变化零多余重读（钉反转）", () => {
  it("contextRoot / agentRoot 跨帧变化（含值变+缺场）恒零 sessionsEpoch bump——列表与根无关", async () => {
    const { h } = await buddyApp([row({ id: "s-any-1", name: "某个会话" })]);
    const fetchesBefore = sessionsOpCount(h);
    // 首帧（armed 只记录）：安静。
    await pushState(h);
    await wait(80);
    expect(sessionsOpCount(h)).toBe(fetchesBefore);
    // 切上下文落地帧（contextRootSet emit 的状态帧）——列表恒全量，零重取。
    await pushState(h, { contextRoot: "/ws/project-a" });
    await pushState(h, { contextRoot: "/ws/project-a", agentRoot: "/ws/project-a" });
    await wait(150);
    expect(sessionsOpCount(h)).toBe(fetchesBefore);
    // 再切（contextRoot 变 B；agentRoot 回 A——resume 形）：同样零重取。
    await pushState(h, { contextRoot: "/ws/project-b", agentRoot: "/ws/project-a" });
    await pushState(h, { contextRoot: "/ws/project-b" });
    await wait(150);
    expect(sessionsOpCount(h)).toBe(fetchesBefore);
    act(() => {
      h.client.close();
    });
  });
});
