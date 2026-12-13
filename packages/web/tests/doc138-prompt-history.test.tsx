// @vitest-environment jsdom
// doc-138 根因 1 — 网页端提交框历史接线：
//   1. 连接时 App 发 promptHistory op，把项目级跨会话历史种进 ↑/↓ 回溯
//      （重开会话后能翻出此前提交的指令——验收：重开会话 → ↑ 逐条翻出）；
//   2. 历史提升到 App 层（受控对）：权限弹框接管输入区使 InputBox 卸载
//      重挂后，本会话已提交的指令仍然可 ↑ 回溯（TUI app.tsx:174
//      "held HERE not inside TextInput so it survives unmounts" 的同坑同解）。
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../src/components/App.js";
import { WudaoClient } from "../src/protocol.js";
import { authOk, fakeServer } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";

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
const key = (el: Element | null | undefined, k: string): void => {
  act(() => {
    el?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });
};
/** Type into a React-controlled textarea (the prototype-setter trick — a
 *  bare .value assignment is invisible to React's onChange). */
const type = (ta: HTMLTextAreaElement, text: string): void => {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(ta, text);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1");
});

interface Harness {
  container: HTMLElement;
  client: WudaoClient;
  server: FakeServer;
  answered: Set<number>;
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
  return { container, client, server, answered: new Set() };
}

type OpFrame = { id: number; op: { op: string; text?: string } };
const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

/** Answer every unanswered op; promptHistory replies the seeded history. */
async function drain(h: Harness, promptHistory: readonly string[]): Promise<void> {
  await act(async () => {
    for (const f of opFrames(h)) {
      if (h.answered.has(f.id)) continue;
      h.answered.add(f.id);
      if (f.op.op === "promptHistory") {
        h.server.socket.serverSend({ t: "result", id: f.id, ok: [...promptHistory] });
      } else if (f.op.op === "settingsStatus") {
        h.server.socket.serverSend({
          t: "result",
          id: f.id,
          ok: {
            providers: [],
            credentials: { path: "/root/.wudao/credentials.json", keyCount: 0 },
            settings: {
              memoryEnabled: false,
              uiDefaultMode: null,
              wizardCompletedVersion: 1,
              uiTheme: null,
              uiAccent: null,
            },
            current: { provider: "deepseek", model: "deepseek-chat" },
            envKey: false,
            readiness: false,
            efforts: [],
          },
        });
      } else {
        h.server.socket.serverSend({ t: "result", id: f.id, ok: [] });
      }
    }
  });
}

const baseStatus = (over: Record<string, unknown>): Record<string, unknown> => ({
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
  sessionId: "wudao-doc138-1",
  sidecar: null,
  ...over,
});

async function connectedApp(promptHistory: readonly string[]): Promise<Harness> {
  const h = mountedApp();
  await act(async () => {
    authOk(h.server.socket);
  });
  await drain(h, promptHistory);
  await drain(h, promptHistory);
  return h;
}

const composer = (h: Harness): HTMLTextAreaElement | null =>
  h.container.querySelector<HTMLTextAreaElement>("textarea.wudao-input");

describe("doc-138 根因 1 — web 提交框跨会话历史", () => {
  it("连接时注入项目历史：↑ 逐条翻出此前提交的指令（newest last → newest first）", async () => {
    const h = await connectedApp(["旧项目指令A", "旧项目指令B"]);
    const ta = composer(h);
    expect(ta).not.toBeNull();
    ta!.focus();
    expect(opFrames(h).some((f) => f.op.op === "promptHistory")).toBe(true);
    key(ta, "ArrowUp");
    expect(ta!.value).toBe("旧项目指令B");
    key(ta, "ArrowDown");
    expect(ta!.value).toBe("");
    key(ta, "ArrowUp");
    key(ta, "ArrowUp");
    expect(ta!.value).toBe("旧项目指令A");
  });

  it("受控提升：本会话提交 + 权限弹框接管重挂 InputBox 后，↑ 仍翻出本会话提交的指令", async () => {
    const h = await connectedApp(["旧项目指令A"]);
    const ta = composer(h);
    ta!.focus();
    type(ta!, "本会话新指令");
    key(ta, "Enter");
    // The submit op hit the wire (the server-side ledger's client half).
    expect(opFrames(h).filter((f) => f.op.op === "submit" && f.op.text === "本会话新指令").length).toBe(1);
    await drain(h, ["旧项目指令A"]);
    // The ask takeover unmounts the composer entirely…
    act(() => {
      h.server.socket.serverSend({ t: "state", state: baseStatus({ pendingPermission: { toolName: "write_file", summary: "写 a.ts", input: {} } }) });
    });
    expect(composer(h)).toBeNull();
    // …and resolving it remounts a FRESH InputBox (empty buffer, as always).
    act(() => {
      h.server.socket.serverSend({ t: "state", state: baseStatus({}) });
    });
    const reborn = composer(h);
    expect(reborn).not.toBeNull();
    expect(reborn!.value).toBe("");
    reborn!.focus();
    key(reborn, "ArrowUp");
    expect(reborn!.value).toBe("本会话新指令"); // App-held history survived
    key(reborn, "ArrowUp");
    expect(reborn!.value).toBe("旧项目指令A"); // the project seed still under it
  });
});
