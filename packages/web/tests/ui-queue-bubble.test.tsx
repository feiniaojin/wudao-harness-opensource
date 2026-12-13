// @vitest-environment jsdom
// 2026-12-10 会话流四修 Task5（spec §3）— ⏳ 排队气泡 + 立即/撤销接线。
// busy 提交缺省排队（Task4 驱动侧）之后，排队消息是用户消息的「未送达态」：
// 渲染为主聊天列（HistoryList）尾部的 ⏳ 用户气泡，尾部动作链挂
// 「立即发送」（steerNow，Task4 的按条抢占 op）与「撤销」（既有 recallSteer）。
// 本测钉 DOM 契约 + App 接线两层：
//   ① 组件层——两条 queued → 尾部两枚 .msg-user[data-queued] 气泡（⏳ 角标 +
//      首行截断同用户气泡语言），各带「立即发送 · 撤销」；点击以 (index, text)
//      复合寻址回调；queued 快照清空 → 气泡消失（快照驱动收敛）。
//   ② App 层——点击「立即发送」发出 steerNow op；false 回包（CAS miss）→
//      通知「该消息已在处理或已撤销」；老 server 类型化拒绝回包（err 字符串）
//      → 通知呈现（不静默）；点击「撤销」发出 recallSteer op。
//   ③ Task6 防复活钉——本地排队退役（spec §3.4 统一拍板）：源码零
//      useParkedQueue / SendLane / lane chips / parked chips / LiveArea .steer
//      行 / SimpleTurnStatus queue-line；⏳ 气泡是排队的唯一展示面（两面同）。
// DOM harness 范式抄 provider-draft-probe / ui-bubble-actions（Task3）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import React from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { HistoryList } from "../src/components/HistoryList.js";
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
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1");
});

/** The queued bubble's own action buttons（.bub-act），by exact label. */
const qBtn = (scope: Element, label: string): HTMLButtonElement | undefined =>
  Array.from(scope.querySelectorAll<HTMLButtonElement>("button.bub-act")).find((b) => b.textContent === label);

const qBubbles = (c: HTMLElement): NodeListOf<Element> => c.querySelectorAll(".msg-user[data-queued]");

// ---------------------------------------------------------------------------
// ① 组件层 — HistoryList 尾部的 ⏳ 排队气泡
// ---------------------------------------------------------------------------

describe("Task5 — 排队气泡（组件层）", () => {
  it("两条 queued → 尾部两枚 ⏳ 气泡，各带 ⏳ 角标 + 立即发送 · 撤销；长文首行截断", () => {
    const onSteerNow = vi.fn();
    const onRecallSteer = vi.fn();
    const c = mount(
      <HistoryList
        history={[{ kind: "user", text: "已送出的上一条" }]}
        queued={["第一条排队\n还有第二行", "第二条排队"]}
        onSteerNow={onSteerNow}
        onRecallSteer={onRecallSteer}
      />,
    );
    const bubbles = qBubbles(c);
    expect(bubbles.length).toBe(2);
    // ⏳ 状态角标在场（caption 档 text-3 的排队中标签）
    expect(bubbles[0]!.querySelector(".bub-qtag")?.textContent).toContain("排队中");
    // 气泡正文复用用户气泡语言：firstLine 截断 + … 标记
    expect(bubbles[0]!.querySelector(".bub")?.textContent).toBe("第一条排队 …");
    expect(bubbles[1]!.querySelector(".bub")?.textContent).toBe("第二条排队");
    // 每枚气泡各带两动作
    for (const b of bubbles) {
      expect(qBtn(b, "立即发送")).toBeDefined();
      expect(qBtn(b, "撤销")).toBeDefined();
    }
    // 排队气泡渲染在主聊天列尾部（已送出的用户气泡之后）
    expect(c.querySelector(".msg-user:not([data-queued]) .bub")?.textContent).toContain("已送出的上一条");
  });

  it("点击以 (index, text) 复合寻址回调：撤销 → onRecallSteer；立即发送 → onSteerNow", () => {
    const onSteerNow = vi.fn();
    const onRecallSteer = vi.fn();
    const c = mount(
      <HistoryList history={[]} queued={["第一条排队", "第二条排队"]} onSteerNow={onSteerNow} onRecallSteer={onRecallSteer} />,
    );
    const bubbles = qBubbles(c);
    act(() => {
      qBtn(bubbles[0]!, "撤销")?.click();
    });
    expect(onRecallSteer).toHaveBeenCalledWith(0, "第一条排队");
    act(() => {
      qBtn(bubbles[1]!, "立即发送")?.click();
    });
    expect(onSteerNow).toHaveBeenCalledWith(1, "第二条排队");
  });

  it("快照驱动收敛：queued 清空 → 气泡消失（drain/撤销后由状态帧自然移除）", () => {
    const el = (
      <HistoryList history={[]} queued={["等一轮"]} onSteerNow={() => {}} onRecallSteer={() => {}} />
    );
    const c = mount(el);
    expect(qBubbles(c).length).toBe(1);
    act(() => {
      root?.render({ ...el, props: { ...el.props, queued: [] } } as React.ReactElement);
    });
    expect(qBubbles(c).length).toBe(0);
  });

  it("回调缺席 → 气泡仍在、动作链收口（零崩溃；tag 永在）", () => {
    const c = mount(<HistoryList history={[]} queued={["只看"]} />);
    const bubbles = qBubbles(c);
    expect(bubbles.length).toBe(1);
    expect(bubbles[0]!.querySelector(".bub-qtag")).not.toBeNull();
    expect(bubbles[0]!.querySelector("button")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ② App 层 — steerNow 接线 + 回包驱动通知
// ---------------------------------------------------------------------------

interface Harness {
  container: HTMLElement;
  client: WudaoClient;
  server: FakeServer;
  answered: Set<number>;
}

type OpFrame = { id: number; op: { op: string; index?: number; text?: string } };

const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

const BASE_STATE = {
  live: { reasoning: "", answer: "", busyTools: [] },
  busy: true,
  queued: ["先看这个", "然后再说"],
  boardProgress: null,
  ctxTokens: null,
  mode: "workspace",
  cachePercent: null,
  bg: { active: 0, spawned: 0 },
  pendingPermission: null,
  planBoard: null,
  sessionId: "wudao-test-0001",
  sidecar: null,
};

async function connectedApp(): Promise<Harness> {
  const server = fakeServer();
  const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
  const container = mount(<App client={client} />);
  act(() => {
    client.connect();
    server.socket.serverOpen();
  });
  const answered = new Set<number>();
  const h: Harness = { container, client, server, answered };
  await act(async () => {
    authOk(server.socket, BASE_STATE);
  });
  await act(async () => {
    for (const f of opFrames(h)) {
      if (answered.has(f.id)) continue;
      answered.add(f.id);
      if (f.op.op === "settingsStatus") {
        server.socket.serverSend({
          t: "result",
          id: f.id,
          ok: {
            providers: [],
            credentials: { path: "/root/.wudao/credentials.json", keyCount: 0 },
            settings: { memoryEnabled: false, uiDefaultMode: null, wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
            current: { provider: "deepseek", model: "deepseek-chat" },
            envKey: false,
            readiness: false,
            efforts: [],
          },
        });
      } else {
        server.socket.serverSend({ t: "result", id: f.id, ok: [] });
      }
    }
  });
  return h;
}

describe("Task5 — steerNow 接线（App 层）", () => {
  it("busy + queued 两条状态帧 → 聊天列尾部两枚 ⏳ 气泡；点「立即发送」发出 steerNow op，false 回包 → 通知", async () => {
    const h = await connectedApp();
    expect(qBubbles(h.container).length).toBe(2);

    const btn = qBtn(qBubbles(h.container)[0]!, "立即发送");
    expect(btn).toBeDefined();
    await act(async () => {
      btn!.click();
    });
    const op = opFrames(h).find((o) => o.op.op === "steerNow");
    expect(op).toBeDefined();
    expect(op!.op).toMatchObject({ op: "steerNow", index: 0, text: "先看这个" });

    // CAS miss（消息已被 drain/撤销）→ 通知，不静默
    await act(async () => {
      h.server.socket.serverSend({ t: "result", id: op!.id, ok: false });
    });
    expect(h.container.textContent).toContain("该消息已在处理或已撤销");
  });

  it("老 server 类型化拒绝回包（err 字符串）→ 通知呈现拒绝文案（不静默 no-op）", async () => {
    const h = await connectedApp();
    await act(async () => {
      qBtn(qBubbles(h.container)[1]!, "立即发送")?.click();
    });
    const op = opFrames(h).find((o) => o.op.op === "steerNow");
    expect(op).toBeDefined();
    await act(async () => {
      h.server.socket.serverSend({ t: "result", id: op!.id, err: "steerNow not supported by this driver" });
    });
    expect(h.container.textContent).toContain("steerNow not supported by this driver");
  });

  it("点「撤销」发出 recallSteer op（既有 CAS 缝，动作链迁入气泡）", async () => {
    const h = await connectedApp();
    await act(async () => {
      qBtn(qBubbles(h.container)[0]!, "撤销")?.click();
    });
    const op = opFrames(h).find((o) => o.op.op === "recallSteer");
    expect(op).toBeDefined();
    expect(op!.op).toMatchObject({ op: "recallSteer", index: 0, text: "先看这个" });
  });
});

// ---------------------------------------------------------------------------
// ③ Task6 防复活钉 — 本地排队退役（源码零残留，spec §3.4 统一拍板）
//    Task4/5 落地服务端排队后，web 的本地泊车队列（useParkedQueue + parked
//    chips + SendLane lane chips + LiveArea .steer 行 + SimpleTurnStatus
//    queue-lines）整族退役：一条排队消息同屏只显一次——⏳ 气泡。
// ---------------------------------------------------------------------------

const srcOf = (rel: string): string => readFileSync(join(process.cwd(), "src", rel), "utf8");

describe("Task6 — 本地排队退役（防复活钉）", () => {
  it("源码零 useParkedQueue（App 挂接 + use-side-lane 导出整族退役）", () => {
    expect(srcOf("use-side-lane.ts")).not.toContain("ParkedQueue");
    expect(srcOf("components/App.tsx")).not.toContain("ParkedQueue");
    expect(srcOf("components/App.tsx")).not.toContain("onPark");
    expect(srcOf("components/App.tsx")).not.toContain("onDropParked");
  });

  it("源码零 SendLane / lane chips / parked chips（SimpleMode+SimpleComposer 直通 onSubmit）", () => {
    for (const f of ["components/SimpleMode.tsx", "components/SimpleComposer.tsx"]) {
      expect(srcOf(f)).not.toContain("SendLane");
      expect(srcOf(f)).not.toContain("lane-toggle");
      expect(srcOf(f)).not.toContain("parked-chip");
      expect(srcOf(f)).not.toContain("submitRouted");
      expect(srcOf(f)).not.toContain("注入当前轮");
    }
  });

  it("LiveArea 零 .steer 注入行；SimpleTurnStatus 零 queue-line（⏳ 气泡是唯一展示面）", () => {
    expect(srcOf("components/LiveArea.tsx")).not.toContain('"steer"');
    expect(srcOf("components/LiveArea.tsx")).not.toContain("将在下一步前注入");
    expect(srcOf("components/LiveArea.tsx")).not.toContain("onRecall");
    expect(srcOf("components/SimpleTurnStatus.tsx")).not.toContain("queue-line");
    expect(srcOf("components/SimpleTurnStatus.tsx")).not.toContain("将在下一步前注入");
    expect(srcOf("components/SimpleTurnStatus.tsx")).not.toContain("queued");
  });

  it("css 零退役面规则（lane-toggle/parked-chip/queue-line/steer/recall）", () => {
    const css =
      srcOf("styles/40-settings.css") + srcOf("styles/30-activity.css");
    for (const sel of ["lane-toggle", "parked-row", "parked-chip", "queue-line", ".steer", ".recall"]) {
      expect(css).not.toContain(sel);
    }
  });
});
