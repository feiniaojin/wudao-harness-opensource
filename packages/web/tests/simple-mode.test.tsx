// @vitest-environment jsdom
// M63 §D — 简洁模式 suite. Slice 1: the 简洁/高级 shell resolution — the
// ui.defaultMode persistence contract (absent = advanced), the settingsStatus
// resolution, and the shell swap (M65-space §1: the topbar pill is gone;
// the settings page's 偏好 switch is the only writer). Slice 2: the
// approval card (three paths, takeover) and the recovery-instruction error
// card（工具卡弧 T7：旧活动卡的直挂块随卡退役——统一卡契约钉在
// tool-call-card*.test.tsx，本文件只留 DiffView 层与卡级状态派生钉）.
// Slice 3: the empty hero, the turn
// status clock, the context ring, and the busy-send direct path (Task6:
// 排队/注入 lanes 退役——busy 提交直通驱动侧服务端排队，⏳ 气泡唯一展示).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { WudaoClient } from "../src/protocol.js";
import type { HistoryEntry } from "../src/protocol.js";
import { App } from "../src/components/App.js";
import { SimpleApprovalCard, approvalCommandText } from "../src/components/SimpleApprovalCard.js";
import { SimpleErrorCard, recoveryFor } from "../src/components/SimpleErrorCard.js";
import { SimpleTurnStatus, turnPhaseOf } from "../src/components/SimpleTurnStatus.js";
import { ContextMeter } from "../src/components/ContextMeter.js";
// ω99-167: EmptyHero 直接挂载钉已迁 flow-visual（hero 零按钮防复活钉；
// ω99-203: 原同迁的 ask-row 套件随常用吩咐行整族退役）；本文件的 hero 钉
// 走 App 整挂（见 M63 §D slice 3 describe）。

import { isConversationEmpty, SimpleHistoryList } from "../src/components/SimpleMode.js";
// 工具卡弧 Task 3：busyToolHasCard 迁入 ToolCallCard 后自新家导入（原
// SimpleMode 导出位退役；行为钉不变）。工具卡弧 Task 7：isEditRunning/
// CARD_LINE_CAP 的 import 源随退役活动卡改直指 ToolCallCard。
import { busyToolHasCard, isEditRunning, ToolCallCard } from "../src/components/ToolCallCard.js";
import { DiffView } from "../src/components/DiffView.js";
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

function type(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  setter?.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1"); // ui-review-r3 P2: reset the persisted layout between tests
  vi.useRealTimers();
});

interface AppHarness {
  container: HTMLElement;
  client: WudaoClient;
  server: FakeServer;
}

function mountedApp(): AppHarness {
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

type OpFrame = { id: number; op: Record<string, unknown> };
const opFrames = (h: AppHarness): OpFrame[] =>
  h.server.clientFrames().filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f);

/** Reply to the app's settingsStatus fetch (op 2 on the wire, after
 *  listSlashCommands). */
async function replySettings(h: AppHarness, uiDefaultMode: "simple" | "advanced" | null): Promise<void> {
  await act(async () => {
    const op = opFrames(h).find((o) => o.op.op === "settingsStatus");
    h.server.socket.serverSend({
      t: "result",
      id: op?.id,
      ok: { settings: { memoryEnabled: true, uiDefaultMode } },
    });
  });
}

describe("M63 §D slice 1 — the 简洁/高级 shell resolution", () => {
  it("absent ui.defaultMode resolves to the ADVANCED shell (existing users never flip)", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, null);
    expect(h.container.querySelector("[data-mode='simple']")).toBeNull();
  });

  it("a persisted 简洁 preference resolves to the simple shell", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector("[data-mode='simple']")).not.toBeNull();
  });

  it("an unanswered settingsStatus (old server) keeps advanced; the toggle still works", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    expect(h.container.querySelector("[data-mode='simple']")).toBeNull();
  });

  // M65-space §1: the topbar pill is GONE — the settings page's 偏好 switch
  // (SettingsPage, ui.defaultMode) is the only writer. The topbar itself
  // carries no mode control.
  it("M65-space §1: no mode pill anywhere in the shell — the settings page owns the switch", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector(".mode-toggle")).toBeNull();
    // And the switch it replaced is reachable: ⚙ opens the settings page
    // (whose 偏好 tab holds the 简洁/高级 default — settings-split routes
    // through the tab; it is not the default panel).
    await act(async () => {
      (h.container.querySelector(".topbar button[aria-label='设置']") as HTMLButtonElement).click();
    });
    expect(h.container.querySelector(".settings-page")).not.toBeNull();
    await act(async () => {
      (h.container.querySelector("button[data-settings-tab='preferences']") as HTMLButtonElement).click();
    });
    expect(h.container.textContent).toContain("默认界面");
  });

  // M65-space §2: the statusline is ADVANCED-only — the simple shell's
  // window ends at the composer wrap (12px bottom inset); the driver state
  // it carried stays reachable through the composer's context ring.
  it("M65-space §2: the simple shell drops the statusline; advanced keeps it", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector(".statusline")).toBeNull();
    const adv = mountedApp();
    await act(async () => {
      authOk(adv.server.socket);
    });
    await replySettings(adv, null);
    expect(adv.container.querySelector(".statusline")).not.toBeNull();
  });

  it("the simple shell keeps the driver surface: history renders, submit still rides the submit op", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [{ kind: "user", text: "你好" }, { kind: "assistant", text: "在的" }]);
    });
    await replySettings(h, "simple");
    const text = h.container.textContent ?? "";
    expect(text).toContain("你好");
    expect(text).toContain("在的");
    const input = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "继续");
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(opFrames(h).some((o) => o.op.op === "submit" && o.op.text === "继续")).toBe(true);
  });
});

/** A full state frame the simple-mode suites can override piecemeal. */
function sendState(h: AppHarness, overrides: Record<string, unknown>): void {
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
}

// ---------------------------------------------------------------------------
// Slice 2 — activity cards（工具卡弧 T7 收口）：旧活动卡（32px 折叠行 +
// 类型化展开体 + err 首行尾注 + IN/OUT 兜底 + 动词表）随其组件文件退役
// 整族删除——统一卡 ToolCallCard 的等价契约（三行结构/8 行帽/err 纪律/
// #455 平衡折叠）钉在 tool-call-card.test.tsx；纯层 balancedDiffRows 钉在
// omega99-455-balanced-diff.test.ts。此处仅存 DiffView 层的中文化钉（与卡
// 无耦合）。
// ---------------------------------------------------------------------------
describe("M63 §D slice 2 — DiffView 层（活动卡退役后的存留钉）", () => {
  // ω99-295 (M7): 默认 gap 文案中文化 —— 「N unchanged lines」曾是中文
  // 界面里唯一的行内英文。均衡双侧标签（⋯ 再 ±N 行 ⋯）带 label 走覆盖
  // 分支，本钉只钉无 label 的默认分支：8 行改末行 → 7 条前缀 ctx →
  // keep=3 折叠 → gap count=1。
  it("ω99-295: DiffView's default gap marker renders in Chinese (⋯ N 行未变 ⋯)", () => {
    const oldText = Array.from({ length: 8 }, (_, i) => `line ${i + 1}`).join("\n");
    const c = mount(
      <DiffView path="src/c.ts" oldString={oldText} newString={oldText.replace("line 8", "changed")} />,
    );
    expect(c.textContent).toContain("⋯ 1 行未变 ⋯");
    expect(c.textContent).not.toContain("unchanged");
  });
});

// ---------------------------------------------------------------------------
// Slice 2 — the approval card (research 35 #1: input-area takeover, model
// justification as headline, buttons always reachable, three answer paths).
// ---------------------------------------------------------------------------
describe("M63 §D slice 2 — SimpleApprovalCard", () => {
  const ASK = {
    toolName: "shell",
    summary: "跑测试确认修复没有破坏其他用例",
    input: { command: "npm test -- src/a" },
  } as const;

  it("headline = the model's justification; the exact command renders muted in code, outside the actions row", () => {
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={() => {}} />);
    expect(c.querySelector(".approval .why")?.textContent).toContain("跑测试确认修复");
    const code = c.querySelector(".approval .cmd") as HTMLElement;
    expect(code.textContent).toContain("npm test -- src/a");
    // The buttons live OUTSIDE the command's scroll region.
    const actions = c.querySelector(".approval .btns") as HTMLElement;
    expect(actions.querySelector("button.deny")).not.toBeNull();
    expect(actions.querySelector("button.allow")).not.toBeNull();
    expect(code.contains(actions)).toBe(false);
  });

  it("the interactive paths: allow / deny clicks fire; busy (op in flight) stands down", async () => {
    const onChoose = vi.fn();
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={onChoose} />);
    await act(async () => {
      (c.querySelector(".approval .btns button.deny") as HTMLButtonElement).click();
    });
    expect(onChoose).toHaveBeenCalledWith({ allow: false });
    await act(async () => {
      (c.querySelector(".approval .btns button.allow") as HTMLButtonElement).click();
    });
    expect(onChoose).toHaveBeenCalledTimes(2); // the card itself is re-answerable
    const busy = mount(<SimpleApprovalCard ask={ASK} busy={true} onChoose={onChoose} />);
    const deny = busy.querySelector(".approval .btns button.deny") as HTMLButtonElement;
    const allow = busy.querySelector(".approval .btns button.allow") as HTMLButtonElement;
    expect(deny.disabled).toBe(true);
    expect(allow.disabled).toBe(true);
    await act(async () => {
      allow.click();
    });
    expect(onChoose).toHaveBeenCalledTimes(2); // busy stands down
    const onChoose2 = vi.fn();
    const c2 = mount(<SimpleApprovalCard ask={ASK} onChoose={onChoose2} />);
    await act(async () => {
      (c2.querySelector(".approval .btns button.allow") as HTMLButtonElement).click();
    });
    expect(onChoose2).toHaveBeenCalledWith({ allow: true });
  });

  it("approvalCommandText picks the command, then url/path/pattern/query, then compact JSON", () => {
    expect(approvalCommandText({ command: "rm -rf x" })).toBe("rm -rf x");
    expect(approvalCommandText({ url: "https://a.b/c" })).toBe("https://a.b/c");
    expect(approvalCommandText({ path: "src/a.ts" })).toBe("src/a.ts");
    expect(approvalCommandText({ pattern: "TODO" })).toBe("TODO");
    expect(approvalCommandText({ n: 3 })).toBe('{"n":3}');
    expect(approvalCommandText({})).toBe("{}");
    const long = approvalCommandText({ command: "x".repeat(500) });
    expect(long.length).toBeLessThanOrEqual(301);
    expect(long.endsWith("…")).toBe(true);
  });

  it("in the shell: the ask TAKES OVER the input area (no textarea, no modal); deny rides answerPermission", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, pendingPermission: ASK });
    });
    expect(h.container.querySelector(".approval")).not.toBeNull();
    expect(h.container.querySelector("textarea.wudao-input")).toBeNull(); // takeover
    expect(h.container.querySelector(".overlay")).toBeNull(); // no modal in simple mode
    await act(async () => {
      (h.container.querySelector(".approval .btns button.deny") as HTMLButtonElement).click();
    });
    const answerOp = opFrames(h).find((o) => o.op.op === "answerPermission");
    expect(answerOp?.op).toMatchObject({ allow: false });
    // The server takes the answer — only a RESOLVED op marks the ask
    // answered (review LOW).
    await act(async () => {
      h.server.socket.serverSend({ t: "result", id: answerOp?.id, ok: true });
    });
    // The ask clears: the composer returns and NO vanish notice (we answered).
    await act(async () => {
      sendState(h, { busy: false, pendingPermission: null });
    });
    expect(h.container.querySelector("textarea.wudao-input")).not.toBeNull();
    expect(h.container.textContent).not.toContain("权限请求已结束");
  });

  it("a vanished ask (resolved elsewhere — e.g. a future timeout→deny) surfaces an explicit receipt", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, pendingPermission: ASK });
    });
    await act(async () => {
      sendState(h, { busy: false, pendingPermission: null });
    });
    expect(h.container.textContent).toContain("权限请求已结束（未被允许）"); /* 144 P1 */
  });
});

// ---------------------------------------------------------------------------
// Slice 2 — the recovery-instruction error card (research 35 #8).
// ---------------------------------------------------------------------------
describe("M63 §D slice 2 — SimpleErrorCard + recoveryFor", () => {
  it("classifies recovery instructions", () => {
    expect(recoveryFor("回复被截断,finish_reason=length").action?.text).toBe("继续");
    expect(recoveryFor("Error 401 Unauthorized (invalid api key)").hint).toContain("Key");
    expect(recoveryFor("HTTP 429 rate limit exceeded").hint).toContain("频繁");
    expect(recoveryFor("fetch failed: network timeout").hint).toContain("网络");
    expect(recoveryFor("something odd happened").hint).toContain("重试");
  });

  it("renders the instruction inline; the actionable case submits its text", async () => {
    const onAction = vi.fn();
    const c = mount(<SimpleErrorCard text="回复被截断,只写了一半" onAction={onAction} />);
    expect(c.textContent).toContain("怎么办");
    expect(c.textContent).toContain("发送「继续」");
    await act(async () => {
      (c.querySelector(".err-recovery button") as HTMLButtonElement).click();
    });
    expect(onAction).toHaveBeenCalledWith("继续");
  });

  it("in the shell: an error entry renders the recovery card and the button rides the submit op", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [{ kind: "error", text: "回复被截断" }]);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector(".simple-error")).not.toBeNull();
    await act(async () => {
      (h.container.querySelector(".err-recovery button") as HTMLButtonElement).click();
    });
    expect(opFrames(h).some((o) => o.op.op === "submit" && o.op.text === "继续")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Slice 3 — the empty hero (research 35 #9) + composer identity.
// ---------------------------------------------------------------------------
describe("M63 §D slice 3 — EmptyHero", () => {
  it("notices/dividers alone still count as an empty conversation; any real turn flips it", () => {
    expect(isConversationEmpty([{ kind: "notice", text: "hi" }])).toBe(true);
    expect(isConversationEmpty([{ kind: "divider", text: "resumed" }])).toBe(true);
    expect(isConversationEmpty([{ kind: "user", text: "hi" }])).toBe(false);
    expect(isConversationEmpty([{ kind: "tool", name: "x", summary: "" }])).toBe(false);
  });

  it("the hero renders the welcome intro; NO preset chips ride the empty state (ω99-167)", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector(".hero h1")?.textContent).toContain("你好呀，我是悟道Harness");
    expect(h.container.querySelectorAll(".hero button").length).toBe(0); // 预设颗零复活（防复活钉）
    expect(h.container.querySelector(".hero")).not.toBeNull(); // still empty until submit
  });

  it("the composer element KEEPS ITS IDENTITY across the hero→session flip (no remount)", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    const input = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      h.server.socket.serverSend({
        t: "history",
        entries: [{ kind: "user", text: "第一条" }],
        reset: false,
      });
    });
    expect(h.container.querySelector(".hero")).toBeNull(); // hero flipped off
    const inputAfter = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    expect(inputAfter).toBe(input); // same DOM node — no remount, focus/draft survive
  });
});

// ---------------------------------------------------------------------------
// Slice 3 — the turn status (research 35 #6: stable label, clock only ≥15s;
// the queue lines retired by Task6 — the ⏳ bubble is the queue's only face).
// ---------------------------------------------------------------------------
describe("M63 §D slice 3 — SimpleTurnStatus", () => {
  const live = (over: Partial<{ reasoning: string; answer: string; busyTools: { name: string; summary: string }[] }>) => ({
    reasoning: "",
    answer: "",
    busyTools: [],
    ...over,
  });

  it("derives a stable phase per state shape", () => {
    expect(turnPhaseOf(live({ reasoning: "想" }))).toBe("thinking");
    expect(turnPhaseOf(live({ busyTools: [{ name: "x", summary: "" }] }))).toBe("tools");
    expect(turnPhaseOf(live({ answer: "部分回答" }))).toBe("answering");
    expect(turnPhaseOf(live({}))).toBe("working");
  });

  it("#451: ONE motion signal — the label spinner renders ONLY on thinking/working", () => {
    // thinking/working: nothing else moves, so the label carries its own glyph.
    for (const l of [live({ reasoning: "想" }), live({})]) {
      const c = mount(<SimpleTurnStatus busy={true} live={l} />);
      // DESIGN-SYSTEM P3：文字等待态的 ONE motion signal = label shimmer
      // （spinner 退役于文字行首；shimmer 的 label 就在唯一头行上）
      const label = c.querySelector(".turnstatus .ts-head .label");
      expect(label?.className).toContain("shimmer");
      expect(label?.closest(".ts-head")).not.toBeNull();
    }
    // tools: the run card's .st breathes (BusyToolRow 壳化后的 RunToolCallCard);
    // answering: the caret ▌ types —
    // the label must not stack a SECOND spinner on top of either (0.3.81
    // user report: 回答时两个转圈).
    for (const l of [live({ busyTools: [{ name: "x", summary: "" }] }), live({ answer: "部分回答" })]) {
      const c = mount(<SimpleTurnStatus busy={true} live={l} />);
      expect(c.querySelector(".turnstatus svg.breathe")).toBeNull();
      expect(c.querySelector(".ts-head .label")?.textContent).toContain("正在"); // the WHAT stays
      // ω99-298 (M13): the stop hint is retired — the composer's 停止 (Esc)
      // chip is the single stop affordance; the head row carries no echo.
      expect(c.querySelector(".ts-head .cancel-hint")).toBeNull();
    }
  });

  it("renders nothing while idle; while busy shows the label and NO clock before 15s (ω99-298: hint gone)", async () => {
    vi.useFakeTimers();
    const c = mount(<SimpleTurnStatus busy={false} live={live({ reasoning: "x" })} />);
    expect(c.querySelector(".turnstatus")).toBeNull();
    const c2 = mount(<SimpleTurnStatus busy={true} live={live({ reasoning: "x" })} />);
    expect(c2.textContent).toContain("正在思考");
    expect(c2.textContent).not.toContain("Esc"); // ω99-298 (M13): 停止说明只在输入框 chip
    expect(c2.querySelector(".clock")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(c2.querySelector(".clock")).toBeNull(); // 10s: still quiet
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    const clock = c2.querySelector(".clock") as HTMLElement;
    expect(clock.textContent).toMatch(/已进行 1[56] 秒/);
  });

  it("renders NOTHING per queued steer (Task6: the ⏳ bubble in the history tail is the queue's only face)", () => {
    const c = mount(<SimpleTurnStatus busy={true} live={live({})} />);
    expect(c.textContent).not.toContain("将在下一步前注入");
    expect(c.querySelector(".queue-line")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Slice 3 — the context ring beside send (click → legend).
// ---------------------------------------------------------------------------
describe("M63 §D slice 3 — ContextMeter", () => {
  it("renders nothing without ctx data; with data the click opens the legend", async () => {
    expect(mount(<ContextMeter ctx={null} />).querySelector(".ctx")).toBeNull();
    const c = mount(<ContextMeter ctx={{ used: 12345, window: 131072, nearLimit: false }} />);
    expect(c.querySelector("svg")).not.toBeNull();
    await act(async () => {
      (c.querySelector(".ctx-btn") as HTMLButtonElement).click();
    });
    const legend = c.querySelector(".ctxmeter-legend") as HTMLElement;
    expect(legend.textContent).toContain("已用 12.3k");
    expect(legend.textContent).toContain("窗口 131.1k");
    expect(legend.textContent).toContain("占比 9%");
    const warn = mount(<ContextMeter ctx={{ used: 120000, window: 131072, nearLimit: true }} />);
    await act(async () => {
      (warn.querySelector(".ctx-btn") as HTMLButtonElement).click();
    });
    expect(warn.querySelector(".ctxmeter-legend")?.textContent).toContain("接近上限");
  });

  it("sits in the simple composer's controls row (beside send) when ctx data flows", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, { ctxTokens: { used: 500, window: 1000, nearLimit: false } });
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector(".composer-right .ctx")).not.toBeNull();
  });

  // ui-review-r1 P8: the legend dismisses from OUTSIDE — a transparent fixed
  // click-away layer (the ws-menu/ctx-menu pattern) and Esc on window.
  it("the open legend closes on a backdrop click and on Esc", async () => {
    const c = mount(<ContextMeter ctx={{ used: 12345, window: 131072, nearLimit: false }} />);
    await act(async () => {
      (c.querySelector(".ctx-btn") as HTMLButtonElement).click();
    });
    expect(c.querySelector(".ctxmeter-legend")).not.toBeNull();
    const backdrop = c.querySelector(".ctxmeter-backdrop") as HTMLElement;
    expect(backdrop).not.toBeNull();
    await act(async () => {
      backdrop.dispatchEvent(new Event("click", { bubbles: true }));
    });
    expect(c.querySelector(".ctxmeter-legend")).toBeNull();

    await act(async () => {
      (c.querySelector(".ctx-btn") as HTMLButtonElement).click();
    });
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(c.querySelector(".ctxmeter-legend")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Slice 3 — the busy-send direct path (Task6: 排队/注入 lanes 退役) + the
// shield selector riding the input area (research 35 #4).
// ---------------------------------------------------------------------------
describe("M63 §D slice 3 — busy-send direct path + shield row", () => {
  const BUSY_LIVE = { live: { reasoning: "思考中", answer: "", busyTools: [] }, busy: true };

  it("Task6: busy submit goes DIRECT to the submit op (the driver's server-side queue); no local park", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { ...BUSY_LIVE, queued: [] });
    });
    const input = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "排队消息");
    });
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    // The op leaves immediately — no local parking, no lane chips, no chip row.
    expect(opFrames(h).some((o) => o.op.op === "submit" && o.op.text === "排队消息")).toBe(true);
    expect(h.container.querySelector(".lane-toggle")).toBeNull();
    expect(h.container.querySelector(".parked-chip")).toBeNull();
    // The busy placeholder keeps the queue semantics (Task4 default).
    expect(input.placeholder).toContain("排队发送");
  });

  it("Task6: the ⏳ queued bubbles ride the simple history tail (the queue's ONE face), wired to 立即发送 · 撤销", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { ...BUSY_LIVE, queued: ["先看这个", "然后再说"] });
    });
    const bubbles = h.container.querySelectorAll(".msg-user[data-queued]");
    expect(bubbles.length).toBe(2);
    expect(bubbles[0]!.querySelector(".bub")?.textContent).toContain("先看这个");
    // The action chain rides the client seam: 立即发送 → steerNow op.
    await act(async () => {
      (Array.from(bubbles[0]!.querySelectorAll("button.bub-act")).find((b) => b.textContent === "立即发送") as HTMLButtonElement).click();
    });
    expect(opFrames(h).some((o) => o.op.op === "steerNow" && o.op.index === 0)).toBe(true);
    // 撤销 → recallSteer op.
    await act(async () => {
      (Array.from(bubbles[1]!.querySelectorAll("button.bub-act")).find((b) => b.textContent === "撤销") as HTMLButtonElement).click();
    });
    expect(opFrames(h).some((o) => o.op.op === "recallSteer" && o.op.index === 1)).toBe(true);
    // The queue drains (snapshot) → the bubbles follow.
    await act(async () => {
      sendState(h, { busy: false, queued: [] });
    });
    expect(h.container.querySelectorAll(".msg-user[data-queued]").length).toBe(0);
  });

  it("the shield selector rides the composer toolbar; a tier pick rides setMode", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    // M64-visual §2: the permanent shield row is gone; the chip rides the
    // composer's toolbar row and opens the tier menu.
    expect(h.container.querySelector(".shield-row")).toBeNull();
    const chip = h.container.querySelector(".simple-composer .composer-tools .pop > button.chip") as HTMLButtonElement;
    expect(chip).not.toBeNull();
    await act(async () => {
      chip.click();
    });
    await act(async () => {
      (h.container.querySelector(".pop .mi[data-mode='workspace']") as HTMLButtonElement).click();
    });
    expect(opFrames(h).some((o) => o.op.op === "setMode" && o.op.mode === "workspace")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Slice 4 — DiffView word-level intra-line highlight (BOTH modes; research
// 35 #3): .wchg spans on an exactly-1-del+1-add hunk, row-level otherwise.
// ---------------------------------------------------------------------------
describe("M63 §D slice 4 — DiffView word-level highlight", () => {
  it("a 1-del+1-add hunk marks the changed words in both rows", () => {
    const c = mount(
      <DiffView path="src/a.ts" oldString={"const total = compute();"} newString={"const subtotal = compute();"} />,
    );
    const changed = [...c.querySelectorAll(".wchg")] as HTMLElement[];
    expect(changed.map((s) => s.textContent)).toEqual(["total", "subtotal"]);
    expect(c.querySelector(".del .wchg")).not.toBeNull();
    expect(c.querySelector(".add .wchg")).not.toBeNull();
    // The rows still read whole: spans concatenate to the full line.
    const del = c.querySelector(".diff .del") as HTMLElement;
    expect(del.textContent).toContain("- const total = compute();");
  });

  it("a multi-row hunk (2 del + 1 add) keeps row-level marking — no .wchg", () => {
    const c = mount(
      <DiffView path="src/a.ts" oldString={"a\nx\ny\nz"} newString={"a\nw\nz"} />,
    );
    expect(c.querySelector(".wchg")).toBeNull();
    expect(c.textContent).toContain("- x");
    expect(c.textContent).toContain("+ w");
  });

  it("flows through the unified card's diff body (工具卡弧 T7：挂载目标随迁)", () => {
    const c = mount(
      <ToolCallCard
        entry={{ kind: "edit", path: "src/a.ts", oldString: "  return x + 1;", newString: "  return y + 1;" }}
      />,
    );
    // 统一卡出参行默认展开——无需点击。
    expect(c.querySelectorAll(".wchg").length).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Review round — LOW: a rejected answer op keeps the ask answerable; NIT: an
// applied draft never re-arms on remount. (The MEDIUM parked-queue survival
// pin retired with the local queue itself — Task6: busy submits go straight
// to the driver's server-side queue; nothing local survives a remount.)
// ---------------------------------------------------------------------------
describe("M63 §D review round", () => {
  it("LOW: a REJECTED answer op keeps the ask answerable and surfaces a notice; the retry resolves", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, pendingPermission: { toolName: "shell", summary: "跑测试", input: { command: "npm t" } } });
    });
    const deny = () => h.container.querySelector(".approval .btns button.deny") as HTMLButtonElement;
    await act(async () => {
      deny().click();
    });
    // The op rejects (socket drop at click time).
    const op = opFrames(h).find((o) => o.op.op === "answerPermission");
    await act(async () => {
      h.server.socket.serverSend({ t: "result", id: op?.id, err: "not connected" });
    });
    expect(h.container.textContent).toContain("回答未送达");
    expect(deny().disabled).toBe(false); // re-answerable, not locked
    // The retry goes through.
    await act(async () => {
      deny().click();
    });
    const retry = opFrames(h).filter((o) => o.op.op === "answerPermission").pop();
    await act(async () => {
      h.server.socket.serverSend({ t: "result", id: retry?.id, ok: true });
    });
    await act(async () => {
      sendState(h, { busy: false, pendingPermission: null });
    });
    expect(h.container.querySelector("textarea.wudao-input")).not.toBeNull(); // composer back
    expect(h.container.textContent).not.toContain("权限请求已结束"); // answered — no vanish receipt
  });

  // The NIT's original pin (buffer wiped on remount) was superseded by
  // ui-review-r2 I1: the VISIBLE buffer now survives an ask/modal/settings
  // unmount (a permission ask popping mid-typing must not eat the text).
  // ω99-167: the hero chips (the old arm trigger) are RETIRED by user order —
  // this pin now fills the buffer by TYPING (the park/survival half); the
  // arm-consumption half (applies exactly once, no re-fire on remount, new
  // nonce re-arms) had moved to the ask-row suite and was retired with the
  // frequent-asks row (ω99-203: InputBox's draft prop arming itself is now
  // unpinned — same-arc disclosure in the ω99-203 report).
  it("NIT/I1: the LIVE buffer parks across a composer remount — typed text survives the settings swap", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    const input = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    await act(async () => {
      type(input, "用户补充的话");
    });
    // Remount the composer (settings swap): the typed buffer survives (I1).
    await act(async () => {
      // M64-visual §4: the 设置 entry is the topbar's ⚙ icon button now.
      (h.container.querySelector(".topbar button[aria-label='设置']") as HTMLButtonElement).click();
    });
    await act(async () => {
      (h.container.querySelector(".settings-head button") as HTMLButtonElement).click();
    });
    const fresh = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    expect(fresh.value).toBe("用户补充的话"); // the parked live buffer
  });
});

// ---------------------------------------------------------------------------
// ui-review-r5 I4 — SimpleHistoryList's rows ride the SAME stable composite
// key the advanced HistoryList gained in r2-P4 (historyKey): a bare index key
// let a history REPLACEMENT (resume/reconnect replay) inherit the previous
// rows' local state — an expanded activity card could land on whichever entry
// slid into its old position.
// ---------------------------------------------------------------------------
describe("ui-review-r5 I4 — SimpleHistoryList keys", () => {
  it("a replay with shifted entries keeps the fold state off the WRONG row (historyKey, the r2-P4 fix)", async () => {
    const preview = Array.from({ length: 12 }, (_, i) => `line-${i + 1}`).join("\n");
    const read: HistoryEntry = { kind: "tool", name: "read_file", summary: "src/a.ts", resultPreview: preview };
    const c = mount(<SimpleHistoryList history={[read]} onSubmit={() => {}} />);
    // 工具卡弧 T6：统一卡默认展开——收起它（头行点击），本地态=data-open false。
    await act(async () => {
      (c.querySelector(".toolcard > .head") as HTMLButtonElement).click();
    });
    expect(c.querySelector(".toolcard")?.getAttribute("data-open")).toBe("false");

    // The replay: a grep card lands at index 0; the read slides to index 1.
    // With a bare index key the CLOSED state would attach to the grep (index 0)
    // — historyKey re-derives both rows' own default (open) state.
    act(() => {
      root?.render(
        <SimpleHistoryList
          history={[{ kind: "tool", name: "grep", summary: "TODO", resultPreview: "found 2" }, read]}
          onSubmit={() => {}}
        />,
      );
    });
    const cards = [...c.querySelectorAll(".toolcard")] as HTMLElement[];
    expect(cards[0]?.querySelector(".head .name")?.textContent).toBe("grep");
    expect(cards[0]?.getAttribute("data-open")).toBe("true"); // the newcomer keeps the default fold
    expect(cards[1]?.getAttribute("data-open")).toBe("true"); // the read re-derived its own state at index 1
  });
});

// ---------------------------------------------------------------------------
// UI-3 — C1: the busy tools render in the 简洁面 too (mockup P1's running ◐
// card — the SAME BusyToolRow the advanced timeline rides, so "它在干什么"
// is visible while a tool runs, not only after it lands in history); C2: the
// approval card's focus/keyboard contract (PermissionModal's, fail-closed).
// ---------------------------------------------------------------------------
describe("UI-3 C1 — busy tool rows in the simple face", () => {
  it("while busy, each in-flight tool renders as a run card inside .turnlive (name + 常驻入参行 + ◐ sparkle + gating 尾)", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, {
        busy: true,
        live: {
          reasoning: "",
          answer: "",
          busyTools: [
            { name: "read_file", summary: "src/pages/Login.tsx", gating: false },
            { name: "shell", summary: "pnpm test -- Login", gating: true },
          ],
        },
      });
    });
    // 工具卡弧 T5+T6：BusyToolRow 收编为 RunToolCallCard，简洁面 turnlive
    // 直连渲染（与 settled 卡同 .toolcard 壳——两面一个等待符/一个卡面）。
    const cards = [...h.container.querySelectorAll(".turnlive .toolcard")] as HTMLElement[];
    expect(cards.length).toBe(2);
    expect(cards.map((c) => c.getAttribute("data-status"))).toEqual(["run", "run"]);
    const head = cards[0]?.querySelector(".head") as HTMLElement;
    expect(head.tagName).toBe("DIV"); // not a button — nothing to expand while busy
    expect(head.querySelector(".st svg.breathe")).not.toBeNull(); // sparkle 工作符
    expect(head.querySelector(".sr-only")?.textContent).toBe("进行中");
    expect(head.querySelector(".name")?.textContent).toBe("read_file");
    expect(cards[0]?.querySelector(".tc-in .tc-val")?.textContent).toBe("src/pages/Login.tsx");
    expect(cards[0]?.querySelector(".tc-out")).toBeNull(); // no tail yet — no 出参行
    // ω99-160: gating 尾随源中文化——钉的是 gating 尾在场，文案随源走
    // （右缘 .dur 位：盾牌 +『检查中』）。
    expect(cards[1]?.querySelector(".dur.gating")?.textContent).toContain("检查中");
  });

  it("the run cards vanish when the turn ends; the finished tool lands in history as the expandable card", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, {
        busy: true,
        live: { reasoning: "", answer: "", busyTools: [{ name: "read_file", summary: "src/a.ts" }] },
      });
    });
    expect(h.container.querySelectorAll(".turnlive .toolcard").length).toBe(1);
    await act(async () => {
      sendState(h, { busy: false, live: { reasoning: "", answer: "", busyTools: [] } });
      h.server.socket.serverSend({
        t: "history",
        entries: [{ kind: "tool", name: "read_file", summary: "src/a.ts", resultPreview: "ok" }],
        reset: false,
      });
    });
    expect(h.container.querySelector(".turnlive")).toBeNull(); // run over
    const done = h.container.querySelector(".toolcard[data-status='ok']") as HTMLElement;
    expect(done).not.toBeNull(); // ✓ — the completion flip is the history card
    expect(done.querySelector(".head")?.tagName).toBe("BUTTON"); // expandable again
  });

  it("C4 in the simple face: the streaming answer carries the ▌ caret; idle answers show none", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, live: { reasoning: "", answer: "修复进行中", busyTools: [] } });
    });
    const caret = h.container.querySelector(".turnlive .live-answer .caret") as HTMLElement;
    expect(caret?.textContent).toBe("▌");
    expect(caret?.getAttribute("aria-hidden")).toBe("true");
    await act(async () => {
      sendState(h, { busy: false, live: { reasoning: "", answer: "", busyTools: [] } });
    });
    expect(h.container.querySelector(".live-answer")).toBeNull(); // the turn closed — cursor gone with it
  });
});

describe("UI-3 C2 — the approval card's focus/keyboard contract", () => {
  const ASK = {
    toolName: "shell",
    summary: "跑测试确认修复",
    input: { command: "npm test -- src/a" },
  } as const;

  it("focus lands ON the card the moment it mounts (the composer it replaces is gone)", () => {
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={() => {}} />);
    const card = c.querySelector(".approval") as HTMLElement;
    expect(card.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(card);
  });

  it("keys: y allows, n denies; Esc AND Enter both deny (fail-closed on the reflex keys)", async () => {
    const onChoose = vi.fn();
    const c = mount(<SimpleApprovalCard ask={ASK} onChoose={onChoose} />);
    const card = c.querySelector(".approval") as HTMLElement;
    const key = async (k: string): Promise<void> => {
      await act(async () => {
        card.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
      });
    };
    await key("y");
    expect(onChoose).toHaveBeenCalledWith({ allow: true });
    await key("n");
    expect(onChoose).toHaveBeenCalledWith({ allow: false });
    await key("Escape");
    expect(onChoose).toHaveBeenLastCalledWith({ allow: false });
    await key("Enter");
    expect(onChoose).toHaveBeenLastCalledWith({ allow: false }); // Enter NEVER grants
    expect(onChoose).toHaveBeenCalledTimes(4); // the card itself stays re-answerable (single-flight is the parent's)
  });

  it("busy (answer op in flight): the keys stand down with the buttons", async () => {
    const onChoose = vi.fn();
    const c = mount(<SimpleApprovalCard ask={ASK} busy={true} onChoose={onChoose} />);
    const card = c.querySelector(".approval") as HTMLElement;
    await act(async () => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "y", bubbles: true, cancelable: true }));
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(onChoose).not.toHaveBeenCalled();
  });

  it("in the shell: the ask takeover focuses the card; Esc rides answerPermission as a DENY", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, pendingPermission: { toolName: "shell", summary: "跑测试", input: { command: "npm t" } } });
    });
    const card = h.container.querySelector(".approval") as HTMLElement;
    expect(document.activeElement).toBe(card); // not <body> — the novice never blind-Tabs
    await act(async () => {
      card.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    const answerOp = opFrames(h).find((o) => o.op.op === "answerPermission");
    expect(answerOp?.op).toMatchObject({ allow: false }); // fail-closed on the wire
  });
});

// (工具卡弧 T7：UI-3 C1 add-on——err 折叠尾的「· 点击查看」提示随旧活动卡
// 退役：统一卡 err 态的失败文本常驻出参行（.tc-out.err .tc-text），无折叠
// 尾注形态；err 可读性钉在 tool-call-card.test.tsx 的 err 纪律套件。)

// ---------------------------------------------------------------------------
// UI-5 C7-A — the running edit card is honest: a write still in flight
// renders ◐ (never a premature ✓), the simple face never shows the SAME
// running write twice (card + busy row), and the tool card's status rides
// the completed state, not the preview's presence.
// ---------------------------------------------------------------------------
describe("UI-5 C7-A — the edit card's running state", () => {
  const EDIT: HistoryEntry = { kind: "edit", path: "src/pages/Login.tsx", oldString: "const a = 1;", newString: "const a = 2;" };

  it("isEditRunning: matches edit AND write_file busy rows by exact path; rejects other paths/tools/empty", () => {
    expect(isEditRunning({ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }, [{ name: "edit", summary: "src/a.ts" }])).toBe(true);
    expect(isEditRunning({ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }, [{ name: "write_file", summary: "src/a.ts" }])).toBe(true);
    expect(isEditRunning({ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }, [{ name: "edit", summary: "src/other.ts" }])).toBe(false);
    expect(isEditRunning({ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }, [{ name: "read_file", summary: "src/a.ts" }])).toBe(false);
    expect(isEditRunning({ kind: "edit", path: "src/a.ts", oldString: "x", newString: "y" }, [])).toBe(false);
  });

  it("busyToolHasCard: edit always has its card; write_file only when an edit entry with the same path exists; others never", () => {
    const history: readonly HistoryEntry[] = [{ kind: "edit", path: "src/exist.ts", oldString: "a", newString: "b" }];
    expect(busyToolHasCard({ name: "edit", summary: "src/anything.ts" }, history)).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "src/exist.ts" }, history)).toBe(true);
    expect(busyToolHasCard({ name: "write_file", summary: "src/brand-new.ts" }, history)).toBe(false);
    expect(busyToolHasCard({ name: "read_file", summary: "src/exist.ts" }, history)).toBe(false);
    expect(busyToolHasCard({ name: "shell", summary: "pnpm t" }, history)).toBe(false);
  });

  it("in the shell: a flying edit card reads ◐ (data-status run + sparkle + sr-only 进行中) and its busy row is DEDUPED — one ◐ per write", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [EDIT]);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, live: { reasoning: "", answer: "", busyTools: [{ name: "edit", summary: "src/pages/Login.tsx" }] } });
    });
    // 工具卡弧 T6：edit 条目也是统一卡（.toolcard，无 data-kind）——run 态
    // 骑 data-status + sparkle 呼吸星。
    const card = h.container.querySelector(".toolcard[data-status='run']") as HTMLElement;
    expect(card).not.toBeNull(); // ◐, not a lying ✓
    expect(card.querySelector(".tc-in .tc-val")?.textContent).toBe("src/pages/Login.tsx");
    expect(card.querySelector(".head .st svg.breathe")).not.toBeNull();
    expect(card.querySelector(".head .sr-only")?.textContent).toBe("进行中");
    // The dedup: the busy row for the SAME write is gone from .turnlive —
    // the card IS the running surface. Only unrelated rows survive there.
    expect(h.container.querySelectorAll(".turnlive .toolcard").length).toBe(0);
  });

  it("write_file dedup discriminates: an overwrite (edit entry exists) loses its busy row; a new file keeps it", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [{ kind: "edit", path: "src/exist.ts", oldString: "old", newString: "new" }]);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, {
        busy: true,
        live: {
          reasoning: "",
          answer: "",
          busyTools: [
            { name: "write_file", summary: "src/exist.ts" }, // overwrite → has a card
            { name: "write_file", summary: "src/brand-new.ts" }, // new file → no card
            { name: "read_file", summary: "src/x.ts" }, // never carded while running
          ],
        },
      });
    });
    // The overwrite's diff card runs via the write_file busy row (the
    // predicate must include it — the scout's point). Scope to the history
    // entry (NOT .turnlive — the cardless run cards live there).
    const diff = h.container.querySelector(".entry .toolcard[data-status='run']") as HTMLElement;
    expect(diff).not.toBeNull();
    expect(diff.querySelector(".tc-in .tc-val")?.textContent).toBe("src/exist.ts");
    // .turnlive keeps exactly the two cardless run cards.
    const rows = [...h.container.querySelectorAll(".turnlive .toolcard .head .name")] as HTMLElement[];
    expect(rows.map((r) => r.textContent)).toEqual(["write_file", "read_file"]);
    expect(rows.some((r) => r.closest(".toolcard")?.textContent?.includes("src/exist.ts"))).toBe(false);
  });

  it("landing flips the card once: busyTools empties → ✓ (ok) + sr-only 完成; the sparkle is gone", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [EDIT]);
    });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, { busy: true, live: { reasoning: "", answer: "", busyTools: [{ name: "edit", summary: "src/pages/Login.tsx" }] } });
    });
    expect(h.container.querySelector(".toolcard[data-status='run']")).not.toBeNull();
    await act(async () => {
      sendState(h, { busy: false, live: { reasoning: "", answer: "", busyTools: [] } });
    });
    const card = h.container.querySelector(".toolcard[data-status='ok']") as HTMLElement;
    expect(card).not.toBeNull(); // ✓ — the honest flip
    expect(card.querySelector(".head .sr-only")?.textContent).toBe("完成");
    expect(card.querySelector(".head .st svg.breathe")).toBeNull(); // sparkle gone
    expect(card.querySelector(".head .st svg")).not.toBeNull(); // IconCheck ✓ glyph in place
  });

  it("card-level: running defaults to false — a bare unified-card edit stays settled ✓", () => {
    // 工具卡弧 T7：挂载目标随退役活动卡换统一卡。
    const c = mount(<ToolCallCard entry={EDIT} />);
    expect(c.querySelector(".toolcard")?.getAttribute("data-status")).toBe("ok");
  });

  it("status derivation: a completed-but-empty tool result is ✓ ok (no eternal spin) — the HistoryList M3 rule ported over", () => {
    const c = mount(
      <ToolCallCard entry={{ kind: "tool", name: "shell", summary: "true", resultPreview: "" }} />,
    );
    expect(c.querySelector(".toolcard")?.getAttribute("data-status")).toBe("ok");
    expect(c.querySelector(".toolcard .head .st svg.breathe")).toBeNull();
    expect((c.querySelector(".toolcard .head .sr-only") as HTMLElement).textContent).toBe("完成");
    // isError still reads ✕ err.
    const err = mount(
      <ToolCallCard entry={{ kind: "tool", name: "shell", summary: "x", isError: true, resultPreview: "boom" }} />,
    );
    expect(err.querySelector(".toolcard")?.getAttribute("data-status")).toBe("err");
  });
});

// ---------------------------------------------------------------------------
// ω99-63 — the busy tool row's live tail line: a streaming call's bounded
// tail (driver-side, ≤2000 chars) renders as ONE dim line under the row —
// the LAST non-empty line of the tail, truncated. Minimal visual change:
// no tail → no line (old rows byte-identical).
// ---------------------------------------------------------------------------
describe("ω99-63 — busy tool live tail line", () => {
  const TAIL_MULTI = "PASS src/a.test.ts\nFAIL src/b.test.ts\n  ● b suite › case 2 expects 3\n";
  const TAIL_LONG = "z".repeat(300);

  it("a run card with a tail renders the last-3-nonempty lines in 出参 (.tc-out .tc-text — 品牌弧补丁：执行过程可见)", async () => {
    const h = mountedApp();
    await act(async () => { authOk(h.server.socket); });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, {
        busy: true,
        live: {
          reasoning: "",
          answer: "",
          busyTools: [
            { name: "shell", summary: "pnpm test", gating: false, callId: "c1", tail: TAIL_MULTI },
            { name: "read_file", summary: "src/x.ts", gating: false, callId: "c2", tail: TAIL_LONG },
          ],
        },
      });
    });
    // 工具卡弧 T5+T6：tail 的末 3 非空行进统一 run 卡的出参行（RunToolCallCard
    // 的 .tc-out——BusyToolRow 的 .act-tail-line 形退役），无 tail 无行。
    const cards = [...h.container.querySelectorAll(".turnlive .toolcard")] as HTMLElement[];
    expect(cards.length).toBe(2);
    const out1 = cards[0]?.querySelector(".tc-out .tc-text") as HTMLElement;
    expect(out1).not.toBeNull();
    expect(out1.textContent).toBe("PASS src/a.test.ts\nFAIL src/b.test.ts\n  ● b suite › case 2 expects 3"); // 品牌弧补丁：最近 3 行
    const out2 = cards[1]?.querySelector(".tc-out .tc-text") as HTMLElement;
    expect(out2?.textContent).toBe(`${"z".repeat(300)}`); // 品牌弧补丁：全文不再截断（审计完整性）
    // The 出参行 sits INSIDE the run card, never in the head row.
    expect(cards[0]?.querySelector(".head .tc-out")).toBeNull();
  });

  it("a run card without a tail renders NO 出参行", async () => {
    const h = mountedApp();
    await act(async () => { authOk(h.server.socket); });
    await replySettings(h, "simple");
    await act(async () => {
      sendState(h, {
        busy: true,
        live: {
          reasoning: "",
          answer: "",
          busyTools: [{ name: "read_file", summary: "src/y.ts", gating: false }],
        },
      });
    });
    const cards = [...h.container.querySelectorAll(".turnlive .toolcard")] as HTMLElement[];
    expect(cards.length).toBe(1);
    expect(cards[0]?.querySelector(".tc-out")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 工具卡弧 Task 6 — 极简面切统一卡：SimpleHistoryList 的 tool/edit 分支渲染
// ToolCallCard（与高级面同组件同 DOM 契约），列表级 ComputerPermGuide 渲染
// 退役（卡内已收编）；SimpleMode 面新增 onOpenFile 透传，App 把
// onHistoryOpenFile 同源缝传入极简装配。两面同 DOM 的一致性验收（与
// HistoryList 的 outerHTML 对照）在 T7 集成任务（本车道 HistoryList 仍旧
// 渲染，该测试必然红——车道裁定移出）。
// ---------------------------------------------------------------------------
describe("工具卡弧 T6 — 极简面统一卡", () => {
  it("SimpleHistoryList 的 tool/edit 条目渲染统一 .toolcard（sr-only 状态词 + 常驻入参行）；旧 .act 卡退役", () => {
    const c = mount(
      <SimpleHistoryList
        history={[
          { kind: "tool", name: "read_file", summary: "src/a.ts", resultPreview: "hello" },
          { kind: "edit", path: "src/b.ts", oldString: "x", newString: "y" },
        ]}
        onSubmit={() => {}}
      />,
    );
    const cards = [...c.querySelectorAll(".toolcard")] as HTMLElement[];
    expect(cards.length).toBe(2);
    expect(c.querySelector(".act")).toBeNull(); // 旧活动卡自极简面退役
    expect(cards[0]?.querySelector(".head .name")?.textContent).toBe("read_file");
    expect(cards[0]?.querySelector(".head .sr-only")?.textContent).toBe("完成");
    expect(cards[0]?.querySelector(".tc-in .tc-label")?.textContent).toBe("入参");
    expect(cards[0]?.querySelector(".tc-in .tc-val")?.textContent).toBe("src/a.ts");
    // edit 条目：入参行 = path（统一卡 edit 分支）
    expect(cards[1]?.querySelector(".head .name")?.textContent).toBe("edit");
    expect(cards[1]?.querySelector(".tc-in .tc-val")?.textContent).toBe("src/b.ts");
  });

  it("onOpenFile 在场 → CHIP_TOOLS 入参行是 fv-chip 且点击走缝；缺席回落纯文本（零崩溃门）", async () => {
    const opens: string[] = [];
    const c = mount(
      <SimpleHistoryList
        history={[{ kind: "tool", name: "write_file", summary: "src/new.ts", resultPreview: "done" }]}
        onSubmit={() => {}}
        onOpenFile={(p) => { opens.push(p); }}
      />,
    );
    const chip = c.querySelector(".tc-in .fv-chip") as HTMLElement;
    expect(chip?.textContent).toBe("src/new.ts");
    await act(async () => { chip.click(); });
    expect(opens).toEqual(["src/new.ts"]);
    // 缺席：纯文本，无按钮（回调缺席零崩溃门）
    const bare = mount(
      <SimpleHistoryList
        history={[{ kind: "tool", name: "write_file", summary: "src/new.ts", resultPreview: "done" }]}
        onSubmit={() => {}}
      />,
    );
    expect(bare.querySelector(".tc-in .fv-chip")).toBeNull();
    expect(bare.querySelector(".tc-in .tc-val")?.textContent).toBe("src/new.ts");
  });

  it("ω99-212 收编：err 命中机器标记 → 引导卡在卡内唯一（.tc-out .perm-guide），列表级第二张退役；重试走 onSubmit", async () => {
    const onSubmit = vi.fn();
    const c = mount(
      <SimpleHistoryList
        history={[{
          kind: "tool",
          name: "computer.type",
          summary: "type",
          resultPreview: "computer.type: [wudao-perm:accessibility] 不允许辅助访问 (-1743)",
          isError: true,
        }]}
        onSubmit={onSubmit}
      />,
    );
    const guides = [...c.querySelectorAll(".perm-guide")] as HTMLElement[];
    expect(guides.length).toBe(1); // 卡内收编——列表级渲染退役
    expect(guides[0]?.closest(".tc-out")).not.toBeNull();
    await act(async () => { (guides[0]?.querySelector(".perm-retry") as HTMLElement).click(); });
    expect(onSubmit).toHaveBeenCalledWith("我已经开启了辅助功能权限，请再试一次刚才的电脑操作");
  });

  it("T6 接线：极简面装配把 onHistoryOpenFile 缝传入 SimpleMode——write_file 卡的入参行是 fv-chip", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [{ kind: "tool", name: "write_file", summary: "src/made.ts", resultPreview: "done" }]);
    });
    await replySettings(h, "simple");
    const chip = h.container.querySelector(".simple .toolcard .tc-in .fv-chip") as HTMLElement;
    expect(chip?.textContent).toBe("src/made.ts"); // 在场 = 缝到了（缺席渲染纯文本 .tc-val）
  });

  it("终审 M（F1）：极简面 chip 点击跳高级面开 tab——极简壳卸下、IDE 壳顶上、文件 tab 在场", async () => {
    const h = mountedApp();
    await act(async () => {
      authOk(h.server.socket, {}, [{ kind: "tool", name: "write_file", summary: "src/made.ts", resultPreview: "done" }]);
    });
    await replySettings(h, "simple");
    expect(h.container.querySelector("[data-mode='simple']")).not.toBeNull(); // 前置：确在极简面
    const chip = h.container.querySelector(".simple .toolcard .tc-in .fv-chip") as HTMLElement;
    await act(async () => { chip.click(); });
    // 极简壳卸下、高级面（IDE 三栏壳）顶上——极简面无 IDE 壳，chip 的
    // 文件 tab 无处落，跳高级面兑现「点开文件」的承诺。
    expect(h.container.querySelector("[data-mode='simple']")).toBeNull();
    expect(h.container.querySelector(".ide")).not.toBeNull();
    // 文件 tab 打开（onHistoryOpenFile 同缝）+ 跳转说明在场。
    expect(h.container.querySelector(".tabbar .tab[data-path='src/made.ts']")).not.toBeNull();
    expect(h.container.textContent).toContain("已切换到高级模式打开 src/made.ts");
  });
});
