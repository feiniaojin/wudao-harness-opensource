// @vitest-environment jsdom
// P0-3 用户裁定 12-18（工作区=会话配置）—— chip 选目录 = **纯上下文切换**：
// panelRootSet（文件面板）+ contextRootSet（上下文根：列表过滤根+新会话默认
// 根）。137 时代的「一次点击两个根一起动」（直发 agentRootSwitch）退役——
// 有会话打开时它会隐式改写会话的绑定根，裁定禁止。新链路：
//   - movedSessionRoot=false（有会话打开——乙）：会话根不动，「会话跟随」确
//     认卡武装；卡的「切换」答 = agentRootSwitch（显式改绑通道：append
//     agent_root + 移活根，原语义保留），「保持」答 = 关卡。
//   - movedSessionRoot=true（空对话/boot-adopt 形）：活根随上下文落定，零卡。
// 旧的 switchWorkspace 流程维持退役：任何分支都不出线。
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WudaoClient } from "../src/protocol.js";
import { App } from "../src/components/App.js";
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
const flush = async (): Promise<void> => {
  await act(async () => {});
};
const click = (el: Element | null | undefined): void => {
  act(() => {
    el?.dispatchEvent(new Event("click", { bubbles: true }));
  });
};

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1"); // ui-review-r3 P2: reset the persisted layout between tests
});

const ROOT = "/w/wudao-harness";
const PICK = "/w/proj-b";

interface Harness {
  container: HTMLElement;
  server: FakeServer;
  answered: Set<number>;
}

function mountedApp(): Harness {
  const server = fakeServer();
  const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
  const container = mount(<App client={client} />);
  act(() => {
    client.connect();
    server.socket.serverOpen();
  });
  return { container, server, answered: new Set() };
}

type OpFrame = { id: number; op: { op: string; add?: string; path?: string } };

const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

/** What drain() answers the scriptable ops with. */
interface Script {
  /** The contextRootSet reply's movedSessionRoot（有会话打开=false 缺省）。 */
  readonly moved?: boolean;
  /** The agentRootSwitch reply（确认卡的「切换」答；default: the idle land）。 */
  readonly switchResult?: { applied: boolean; queued: boolean };
}

/** Answer pending ops: settingsStatus (advanced shell), fileTree (empty),
 *  recentWorkspaces (the scripted list), agentRootStatus, panelRootSet (echo
 *  the path), contextRootSet (scripted moved), agentRootSwitch (scripted),
 *  everything else a bare ok. */
async function drain(h: Harness, script: Script = {}, recents: readonly { path: string; lastUsed: string }[] = []): Promise<void> {
  await act(async () => {
    for (const f of opFrames(h)) {
      if (h.answered.has(f.id)) continue;
      h.answered.add(f.id);
      let ok: unknown = [];
      if (f.op.op === "settingsStatus") {
        ok = {
          providers: [],
          credentials: { path: "/root/.wudao/credentials.json", keyCount: 0 },
          settings: { memoryEnabled: false, uiDefaultMode: null, wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
          current: { provider: "deepseek", model: "deepseek-chat" },
          envKey: false,
          readiness: false,
          efforts: [],
        };
      } else if (f.op.op === "fileTree") {
        ok = { entries: [] };
      } else if (f.op.op === "recentWorkspaces") {
        ok = { workspaces: f.op.add !== undefined ? [{ path: f.op.add, lastUsed: "now" }, ...recents] : recents };
      } else if (f.op.op === "agentRootStatus") {
        ok = { panelRoot: ROOT, agentRoot: ROOT, aligned: true };
      } else if (f.op.op === "panelRootSet") {
        ok = { root: f.op.path };
      } else if (f.op.op === "contextRootSet") {
        ok = { contextRoot: f.op.path, movedSessionRoot: script.moved ?? false };
      } else if (f.op.op === "agentRootSwitch") {
        ok = script.switchResult ?? { applied: true, queued: false };
      }
      h.server.socket.serverSend({ t: "result", id: f.id, ok });
    }
  });
}

/** A full state frame with overrides (the finish-notify harness shape) — a
 *  busy:true / busy:false pair drives the run lifecycle under test. */
function sendState(h: Harness, overrides: Record<string, unknown>): void {
  act(() => {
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
        ...overrides,
      },
    });
  });
}

async function connectedApp(script: Script = {}, recents: readonly { path: string; lastUsed: string }[] = []): Promise<Harness> {
  const h = mountedApp();
  await act(async () => {
    authOk(h.server.socket);
  });
  await drain(h, script, recents);
  await drain(h, script, recents); // the tree mounts behind the settingsStatus reply
  return h;
}

/** Pick PICK through the tree-top switcher (the recents dropdown). */
async function pickOther(h: Harness, script: Script = {}): Promise<void> {
  click(h.container.querySelector(".ws-switcher"));
  await drain(h, script, [{ path: PICK, lastUsed: "t" }]); // the open-time recents fetch
  click(h.container.querySelector(".ws-menu .ws-item"));
  // P0-3 的链是两跳（panelRootSet 回执后才发 contextRootSet）——逐轮排空，
  // 直到没有新帧（每轮 act 内解析上一轮回执触发的下一跳）。
  for (let i = 0; i < 4 && opFrames(h).some((f) => !h.answered.has(f.id)); i += 1) {
    await drain(h, script);
  }
}

const card = (h: Harness): Element | null => h.container.querySelector(".approval.agent-root");

/** 147 弧 E（receipts 重录）→ 12-18：高级面欢迎态普通通知收进系统通
 *  知行组（简洁面 146 弧 A 同款语义，行组直读）——「通知在场」的断言
 *  面从史区胶囊改为行组文本。 */
const noticeText = (h: Harness): string => {
  return h.container.querySelector(".sysnotes")?.textContent ?? "";
};

describe("P0-3 — chip 纯上下文切换 + 会话跟随确认卡（agentRootSwitch=显式改绑）", () => {
  it("idle pick（有会话打开）→ panelRootSet 与 contextRootSet 先后出线、同路径；agentRootSwitch 不出线；确认卡武装；上下文回执在场", async () => {
    const h = await connectedApp({}, [{ path: PICK, lastUsed: "t" }]);
    expect(card(h)).toBeNull(); // pick 前：无卡
    await pickOther(h);
    const panel = opFrames(h).find((f) => f.op.op === "panelRootSet");
    const ctx = opFrames(h).find((f) => f.op.op === "contextRootSet");
    expect(panel?.op.path).toBe(PICK);
    expect(ctx?.op.path).toBe(PICK); // 同一路径——上下文根（列表/新会话默认根）
    // 会话根未被隐式改写：确认卡路径的 agentRootSwitch 未被 pick 直发。
    expect(opFrames(h).some((f) => f.op.op === "agentRootSwitch")).toBe(false);
    expect(card(h)).not.toBeNull(); // 「会话跟随」确认卡武装（乙：当前对话保持打开）
    expect(noticeText(h)).toContain("工作区上下文已切换");
    expect(noticeText(h)).toContain("当前会话仍在原工作区运行");
    // 旧流程维持退役。
    expect(opFrames(h).some((f) => f.op.op === "switchWorkspace")).toBe(false);
  });

  it("卡的「会话跟随切换」答 → agentRootSwitch 出线（显式改绑通道）；applied → 卡收起", async () => {
    const h = await connectedApp({}, [{ path: PICK, lastUsed: "t" }]);
    await pickOther(h);
    expect(card(h)).not.toBeNull();
    click(h.container.querySelector(".approval.agent-root .btns .allow"));
    for (let i = 0; i < 3 && opFrames(h).some((f) => !h.answered.has(f.id)); i += 1) {
      await drain(h);
    }
    const agent = opFrames(h).find((f) => f.op.op === "agentRootSwitch");
    expect(agent?.op.path).toBe(PICK); // 显式改绑：append agent_root + 移活根（driver 侧）
    expect(card(h)).toBeNull(); // applied → 卡收起
  });

  it("卡的「会话留在原工作区」答 → agentRootSwitch 永不出线；保持回执在场", async () => {
    const h = await connectedApp({}, [{ path: PICK, lastUsed: "t" }]);
    await pickOther(h);
    expect(card(h)).not.toBeNull();
    click(h.container.querySelector(".approval.agent-root .btns .deny"));
    await flush();
    expect(opFrames(h).some((f) => f.op.op === "agentRootSwitch")).toBe(false);
    expect(card(h)).toBeNull();
    expect(noticeText(h)).toContain("当前会话仍在这个工作区运行");
    expect(noticeText(h)).toContain("列表与新会话已按新上下文");
  });

  it("空对话 pick（movedSessionRoot=true，boot-adopt 等价）→ 活根随上下文落定，零确认卡", async () => {
    const h = await connectedApp({ moved: true }, [{ path: PICK, lastUsed: "t" }]);
    await pickOther(h, { moved: true });
    expect(opFrames(h).some((f) => f.op.op === "contextRootSet" && f.op.path === PICK)).toBe(true);
    expect(opFrames(h).some((f) => f.op.op === "agentRootSwitch")).toBe(false); // 无会话可改绑，活根已在 contextRootSet 内落定
    expect(card(h)).toBeNull(); // 两根本就一起动——零卡
    expect(noticeText(h)).toContain("工作区已切换");
    expect(noticeText(h)).not.toContain("确认卡");
  });

  it("busy pick → 上下文立即落（busy-safe），卡武装；卡的「切换」答 busy 排队（queued 卡态，轮界落地）", async () => {
    const h = await connectedApp();
    sendState(h, { busy: true });
    await flush();
    await pickOther(h, { switchResult: { applied: false, queued: true } });
    expect(opFrames(h).some((f) => f.op.op === "contextRootSet" && f.op.path === PICK)).toBe(true); // 纯上下文 busy-safe，立即生效
    expect(card(h)).not.toBeNull(); // 会话跟随待确认
    click(h.container.querySelector(".approval.agent-root .btns .allow"));
    for (let i = 0; i < 3 && opFrames(h).some((f) => !h.answered.has(f.id)); i += 1) {
      await drain(h, { switchResult: { applied: false, queued: true } });
    }
    expect(opFrames(h).some((f) => f.op.op === "agentRootSwitch" && f.op.path === PICK)).toBe(true);
    expect(card(h)).not.toBeNull(); // queued 卡态：等待收束缝
    expect(card(h)?.textContent).toContain("已排队");
    expect(opFrames(h).some((f) => f.op.op === "switchWorkspace")).toBe(false);
  });

  it("contextRootSet 失败 → 面板已切的失败通知（不静默），无卡可答", async () => {
    const h = await connectedApp();
    click(h.container.querySelector(".ws-switcher"));
    await drain(h, {}, [{ path: PICK, lastUsed: "t" }]);
    click(h.container.querySelector(".ws-menu .ws-item"));
    // panelRootSet 正常回，contextRootSet 以 driver 的类型化错误拒绝。
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        for (const f of opFrames(h)) {
          if (h.answered.has(f.id)) continue;
          h.answered.add(f.id);
          if (f.op.op === "contextRootSet") {
            h.server.socket.serverSend({ t: "result", id: f.id, err: "no such directory: /w/proj-b" });
          } else {
            const ok = f.op.op === "panelRootSet" ? { root: f.op.path } : [];
            h.server.socket.serverSend({ t: "result", id: f.id, ok });
          }
        }
      });
    }
    await flush();
    expect(card(h)).toBeNull();
    const text = noticeText(h); // 一次展开（helper 是 toggle，二次调用会收起）
    expect(text).toContain("工作区上下文切换失败");
    expect(text).toContain("文件面板已切到 /w/proj-b");
  });

  it("panelRootSet 失败 → 原失败通知，contextRootSet 不出线", async () => {
    const h = await connectedApp();
    click(h.container.querySelector(".ws-switcher"));
    await drain(h, {}, [{ path: PICK, lastUsed: "t" }]);
    click(h.container.querySelector(".ws-menu .ws-item"));
    for (let round = 0; round < 4; round += 1) {
      await act(async () => {
        for (const f of opFrames(h)) {
          if (h.answered.has(f.id)) continue;
          h.answered.add(f.id);
          if (f.op.op === "panelRootSet") {
            h.server.socket.serverSend({ t: "result", id: f.id, err: "no such directory: /w/proj-b" });
          } else {
            h.server.socket.serverSend({ t: "result", id: f.id, ok: [] });
          }
        }
      });
    }
    await flush();
    expect(opFrames(h).some((f) => f.op.op === "contextRootSet")).toBe(false);
    expect(noticeText(h)).toContain("切换失败");
  });
});
