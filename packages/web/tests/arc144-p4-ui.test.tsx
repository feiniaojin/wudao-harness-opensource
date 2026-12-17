// @vitest-environment jsdom
// arc144-p4 — UI 蓝图 P4（终段）四件的确定性验收（docs/research/
// 144-ui-audit-blueprint.md §3 P4 + 审计根因 1）：
//   ① 模式切换去重载——换面就地带状态保序（草稿/滚动位/输入历史）；
//      「重载后完全生效」化石句退役；换面入场动效（face-in）在场；
//      refreshGateStatus 读到的持久真值就地翻面（向导完成路径）。
//   ② 顶栏 chrome 声明式面矩阵（TOPBAR_CHROME 单一事实源，三面按钮集断言）。
//   ③ 密度分层（--ctl-h/--topbar-h/--sb-row-h 双档 token + data-density 根属性）。
//   ④ ProviderDetail 拆分保帽 + P3 遗留（拒绝族 toast-only / ResumePicker
//      预览行）——见各自 describe。
// 同套件纪律：手搓 createRoot + 原生 DOM 查询（无 testing-library）；
// CSSOM 断言走 css-test-utils 的 decl（jsdom 不解 var()，token 派生按声明钉）。
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import "../src/styles.css";
import "../src/tokens.css";
import { App } from "../src/components/App.js";
import { TOPBAR_CHROME } from "../src/components/TopBar.js";
import { WudaoClient } from "../src/protocol.js";
import { authOk, fakeServer } from "./mock-ws.js";
import type { FakeServer } from "./mock-ws.js";
import { decl } from "./css-test-utils.js";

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
const click = (el: Element | null | undefined): void => {
  act(() => {
    el?.dispatchEvent(new Event("click", { bubbles: true }));
  });
};
/** Type into a controlled textarea the way a browser does (native setter +
 *  the input event — React's onChange ignores a bare .value assignment). */
function type(el: HTMLTextAreaElement | HTMLInputElement, text: string): void {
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

type OpFrame = { id: number; op: Record<string, unknown> };

const opFrames = (h: Harness): OpFrame[] =>
  h.server
    .clientFrames()
    .filter((f): f is OpFrame => typeof f === "object" && f !== null && "op" in f && "id" in f);

/** The settingsStatus reply shape the chips flow needs (advanced default). */
const settingsStatusOk = (uiDefaultMode: string | null): unknown => ({
  providers: [],
  credentials: { path: "/c", keyCount: 0 },
  settings: { memoryEnabled: true, uiDefaultMode, wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
  current: { provider: "deepseek", model: "m" },
  envKey: false,
  readiness: true,
  efforts: [],
});

/** Answer pending ops like ui-review-r2's drain (settingsStatus/fileTree/…). */
async function drain(h: Harness): Promise<void> {
  await act(async () => {
    for (const f of opFrames(h)) {
      if (h.answered.has(f.id)) continue;
      h.answered.add(f.id);
      let ok: unknown = [];
      if (f.op.op === "settingsStatus") ok = settingsStatusOk(null);
      else if (f.op.op === "fileTree") ok = { entries: [] };
      else if (f.op.op === "recentWorkspaces") ok = { workspaces: [] };
      else if (f.op.op === "agentRootStatus") ok = { panelRoot: "/w/root", agentRoot: "/w/root", aligned: true };
      h.server.socket.serverSend({ t: "result", id: f.id, ok });
    }
  });
}

async function connectedApp(): Promise<Harness> {
  const h = mountedApp();
  await act(async () => {
    authOk(h.server.socket);
  });
  await drain(h);
  await drain(h); // the tree mounts behind the settingsStatus reply
  return h;
}

/** Reply to the LAST unanswered op of a name with `ok`. */
const reply = async (h: Harness, opName: string, ok: unknown): Promise<void> => {
  await act(async () => {
    const op = [...opFrames(h)].reverse().find((o) => o.op.op === opName && !h.answered.has(o.id));
    if (op !== undefined) {
      h.answered.add(op.id);
      h.server.socket.serverSend({ t: "result", id: op.id, ok });
    }
  });
};

const srcOf = (rel: string): string =>
  readFileSync(join(fileURLToPath(import.meta.url), `../../src/${rel}`), "utf8");

/** Drive the 偏好 chip lane: open 设置 → 偏好 tab → click the mode chip →
 *  land the settingsSet reply. The settings page stays open (the historical
 *  I8 flow) — closeSettings=true walks the close button too. */
async function pickMode(h: Harness, mode: "simple" | "buddy" | "advanced", closeSettings = true): Promise<void> {
  click(h.container.querySelector(".topbar button[aria-label='设置']"));
  await reply(h, "settingsStatus", settingsStatusOk(null));
  click(h.container.querySelector("button[data-settings-tab='preferences']"));
  click([...h.container.querySelectorAll("button[data-default-mode]")].find((b) => b.getAttribute("data-default-mode") === mode));
  await reply(h, "settingsSet", { key: "ui.defaultMode", saved: true });
  if (closeSettings) click(h.container.querySelector(".settings-head button"));
}

// ---------------------------------------------------------------------------
// ① 模式切换去重载 — state preservation across the in-place face swap.
// ---------------------------------------------------------------------------
describe("144 P4 ① — 模式切换去重载：就地换面 + 状态保序", () => {
  it("advanced → simple：草稿/滚动位/输入历史三保序（jsdom 下切 uiMode 断言留存）", async () => {
    const h = await connectedApp();
    await act(async () => {
      h.server.socket.serverSend({ t: "history", entries: [{ kind: "user", text: "第一条" }, { kind: "assistant", text: "回话" }], reset: false });
    });
    // 输入历史：提交一条（started 收下）——App 持有，换面后 ↑ 召回。
    const ta = h.container.querySelector("textarea.wudao-input") as HTMLTextAreaElement;
    type(ta, "提交过的句子");
    await act(async () => {
      ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await reply(h, "submit", "started");
    // 草稿：再打半句（不提交）。
    type(ta, "没发完的半句");
    // 滚动位：真实用户路径——设 scrollTop 并派发 scroll 事件（镜像走事件更新）。
    const chat = h.container.querySelector(".chat") as HTMLElement;
    act(() => {
      chat.scrollTop = 300;
      chat.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    await pickMode(h, "simple");
    // 换面落地：简洁壳在场，高级 composer 的壳退场。
    expect(h.container.querySelector(".simple")).not.toBeNull();
    expect(h.container.querySelector(".ide")).toBeNull();
    // ① 草稿保序：泊车 seed 重挂进简洁 composer。
    const simpleTa = h.container.querySelector(".simple textarea.wudao-input") as HTMLTextAreaElement;
    expect(simpleTa.value).toBe("没发完的半句");
    // ② 滚动位保序：seed 复原到换面前的阅读位置。
    expect((h.container.querySelector(".simple .chat") as HTMLElement).scrollTop).toBe(300);
    // ③ 输入历史保序：↑ 召回上一条提交。
    await act(async () => {
      simpleTa.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    });
    expect(simpleTa.value).toBe("提交过的句子");
  });

  it("simple → advanced：反向换面同款保序（简洁面经 onScrollReport 报镜像）", async () => {
    const h = await connectedApp();
    await pickMode(h, "simple");
    await act(async () => {
      h.server.socket.serverSend({ t: "history", entries: [{ kind: "user", text: "简洁里的对话" }], reset: false });
    });
    const ta = h.container.querySelector(".simple textarea.wudao-input") as HTMLTextAreaElement;
    type(ta, "简洁面的草稿");
    const chat = h.container.querySelector(".simple .chat") as HTMLElement;
    act(() => {
      chat.scrollTop = 180;
      chat.dispatchEvent(new Event("scroll", { bubbles: false }));
    });
    await pickMode(h, "advanced");
    expect(h.container.querySelector(".ide")).not.toBeNull();
    expect((h.container.querySelector(".ide .chat") as HTMLElement).scrollTop).toBe(180);
    expect((h.container.querySelector(".ide textarea.wudao-input") as HTMLTextAreaElement).value).toBe("简洁面的草稿");
  });

  it("「重载后完全生效」化石句全仓退役；模式切换路径零 location.reload", async () => {
    // 源钉（注释剥离后）：不再有教用户重载的代码串（审计 144 根因 1 的
    // 最强单一证据；历史注释允许引用退役句——钉的是用户面）。
    const codeOf = (rel: string): string =>
      srcOf(rel).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const f of ["components/App.tsx", "components/PreferencesTab.tsx"]) {
      expect(codeOf(f), f).not.toContain("重载后完全生效");
    }
    // 蓝图 P3 验收 (b) 的 P4 收口：模式切换路径无 location.reload——
    // ConnectScreen 的「刷新页面重连」是连接恢复面（唯一合法残留）。
    expect(srcOf("components/App.tsx")).not.toMatch(/location\.reload/);
    expect(srcOf("components/PreferencesTab.tsx")).not.toMatch(/location\.reload/);
    expect(srcOf("components/ConnectScreen.tsx")).toMatch(/location\.reload/);
  });

  it("refreshGateStatus 读到持久真值就地翻面（向导完成路径不再等重开）", async () => {
    const h = await connectedApp();
    expect(h.container.querySelector(".ide")).not.toBeNull();
    // 开再关设置页 → onClose 发出的 settingsStatus 读回 buddy —— 壳就地翻。
    click(h.container.querySelector(".topbar button[aria-label='设置']"));
    await reply(h, "settingsStatus", settingsStatusOk(null));
    click(h.container.querySelector(".settings-head button"));
    await reply(h, "settingsStatus", settingsStatusOk("buddy"));
    expect(h.container.querySelector(".buddy")).not.toBeNull();
  });

  it("换面入场动效 face-in：三壳根挂载即入场（P1 动效语言——transform/opacity、dur-med、单一 ease）", () => {
    expect(decl(".simple", "animation")).toBe("face-in var(--dur-med) var(--ease)");
    expect(decl(".buddy", "animation")).toBe("face-in var(--dur-med) var(--ease)");
    expect(decl(".ide", "animation")).toBe("face-in var(--dur-med) var(--ease)");
    // reduced-motion 全局塌缩块持有（既有单块——animation-duration 归 .01ms）。
    const css = srcOf("styles/80-provider.css");
    expect(css).toMatch(/animation-duration:\s*\.01ms\s*!important/);
  });
});

// ---------------------------------------------------------------------------
// ② 顶栏 chrome 声明式面矩阵（TOPBAR_CHROME 单一事实源）。
// ---------------------------------------------------------------------------
describe("144 P4 ② — 顶栏声明式 chrome（面矩阵）", () => {
  /** The face-scoped topbar buttons present on a live mount (the all-face
   *  family — changes/computer/sched chips gated by data, theme/dashboard/
   *  settings — is asserted once in the advanced mount below). */
  const faceButtons = (c: HTMLElement): Record<string, boolean> => ({
    runBadge: c.querySelector(".topbar .tb-run") !== null,
    newChat: c.querySelector(".topbar .new-chat") !== null,
    sessionPicker: c.querySelector(".topbar .icobtn.sessions") !== null,
    reviewFocus: [...(c.querySelectorAll(".topbar .icobtn") ?? [])].some((b) => b.getAttribute("aria-label") === "审查专注"),
    statusBar: c.querySelector(".statusline") !== null,
  });

  it("矩阵本体：三面 chrome 集显式声明（零隐式分歧——表即契约）", () => {
    expect(Object.keys(TOPBAR_CHROME).sort()).toEqual(["advanced", "buddy", "simple"]);
    // 审计点名的三处差异全部在表：run 徽章（新手面无）、buddy 的双钮退位、
    // 审查专注 advanced-only、状态栏简洁面无。
    expect(TOPBAR_CHROME.simple).toEqual({ runBadge: false, newChat: true, sessionPicker: true, reviewFocus: false, statusBar: false });
    expect(TOPBAR_CHROME.buddy).toEqual({ runBadge: true, newChat: false, sessionPicker: false, reviewFocus: false, statusBar: true });
    expect(TOPBAR_CHROME.advanced).toEqual({ runBadge: true, newChat: true, sessionPicker: true, reviewFocus: true, statusBar: true });
  });

  it("活挂载按面断言：advanced 面的按钮集=矩阵声明的集（含全勤族）", async () => {
    const h = await connectedApp();
    // ctx 在场 → run 徽章渲染（tbRun 非 null 门）。
    await act(async () => {
      h.server.socket.serverSend({
        t: "state",
        state: { live: { reasoning: "", answer: "", busyTools: [] }, busy: false, queued: [], planBoard: null, boardProgress: null, ctxTokens: { used: 100, window: 8192 }, mode: "workspace", cachePercent: null, bg: { active: 0, spawned: 0 }, pendingPermission: null, sessionId: "s-1", sidecar: null },
      });
    });
    const live = faceButtons(h.container);
    expect(live).toEqual({ ...TOPBAR_CHROME.advanced });
    // 全勤族在场（无面际差异——不在表内是刻意的）。
    expect(h.container.querySelector(".topbar button[aria-label='切换主题']")).not.toBeNull();
    expect(h.container.querySelector(".topbar button[aria-label='用量监控']")).not.toBeNull(); // 146 弧 C：监控钮可达名写实际内容
    expect(h.container.querySelector(".topbar button[aria-label='设置']")).not.toBeNull();
  });

  it("活挂载按面断言：simple/buddy 面的按钮集=矩阵声明的集（换面后即时跟随）", async () => {
    const h = await connectedApp();
    await act(async () => {
      h.server.socket.serverSend({
        t: "state",
        state: { live: { reasoning: "", answer: "", busyTools: [] }, busy: false, queued: [], planBoard: null, boardProgress: null, ctxTokens: { used: 100, window: 8192 }, mode: "workspace", cachePercent: null, bg: { active: 0, spawned: 0 }, pendingPermission: null, sessionId: "s-1", sidecar: null },
      });
    });
    await pickMode(h, "simple", false); // 保持设置页开着也行——壳已翻；关页走干净断言
    click(h.container.querySelector(".settings-head button"));
    expect(faceButtons(h.container)).toEqual({ ...TOPBAR_CHROME.simple });
    await pickMode(h, "buddy");
    expect(faceButtons(h.container)).toEqual({ ...TOPBAR_CHROME.buddy });
  });

  it("渲染门源钉：TopBar 的面际条件全走 chrome.*（散写 uiMode 比较=回潮面）", () => {
    const src = srcOf("components/TopBar.tsx");
    expect(src).toMatch(/const chrome = TOPBAR_CHROME\[uiMode\]/);
    expect(src).toMatch(/chrome\.runBadge && tbRun/);
    expect(src).toMatch(/chrome\.newChat \?/);
    expect(src).toMatch(/chrome\.sessionPicker \?/);
    expect(src).toMatch(/chrome\.reviewFocus \?/);
    // App 的状态栏分支同源（审计 §1.4-2 点名的第三处）。
    //（145 下弧③：随三壳拆分随源迁 AppStatusBar.tsx——钉随源迁移，语义不变。）
    expect(srcOf("components/AppStatusBar.tsx")).toMatch(/TOPBAR_CHROME\[uiMode\]\.statusBar/);
  });
});

// ---------------------------------------------------------------------------
// ③ 密度分层（--ctl-h/--topbar-h/--sb-row-h 双档 token + data-density 根属性）。
// ---------------------------------------------------------------------------
describe("144 P4 ③ — 密度分层：IDE 档无差别压制退役", () => {
  const px = (v: string): number => Number.parseFloat(v);

  it("双档 token：舒展档控件/顶栏/侧栏行各放大一档（蓝图 P4-1 的 32 档）", () => {
    // 声明值钉（jsdom 不解元素级 var() 级联——css-test-utils 纪律）。
    expect(decl(":root", "--ctl-h")).toBe("28px");
    expect(decl(":root", "--topbar-h")).toBe("34px");
    expect(decl(":root", "--sb-row-h")).toBe("32px");
    expect(decl('.app[data-density="roomy"]', "--ctl-h")).toBe("32px");
    expect(decl('.app[data-density="roomy"]', "--topbar-h")).toBe("38px");
    expect(decl('.app[data-density="roomy"]', "--sb-row-h")).toBe("36px");
    expect(decl('.app[data-density="roomy"]', "--lh-body")).toBe("1.85");
    // 蓝图验收 (b) 的 token 面：简洁面控件计算高度 ≥ advanced 同族 +4px。
    expect(px(decl('.app[data-density="roomy"]', "--ctl-h"))).toBeGreaterThanOrEqual(px(decl(":root", "--ctl-h")) + 4);
    expect(px(decl('.app[data-density="roomy"]', "--topbar-h"))).toBeGreaterThanOrEqual(px(decl(":root", "--topbar-h")) + 4);
    expect(px(decl('.app[data-density="roomy"]', "--sb-row-h"))).toBeGreaterThanOrEqual(px(decl(":root", "--sb-row-h")) + 4);
  });

  it("消费点单一 CSS：同族控件两档由 var() 消费（不造第二套规则）", () => {
    expect(decl(".ctl", "height")).toBe("var(--ctl-h)");
    expect(decl(".segctl-opt", "height")).toBe("var(--ctl-h)");
    expect(decl(".topbar", "height")).toBe("var(--topbar-h)");
    expect(decl(".sb-i", "height")).toBe("var(--sb-row-h)");
    // 单一规则钉：舒展档不写第二份 .ctl/.topbar 规则（只有 token 覆写块）。
    const densityScoped = [...document.styleSheets].some(() => true); // sheets mounted by imports above
    expect(densityScoped).toBe(true);
    const css = srcOf("tokens.css");
    expect(css.match(/\.app\[data-density="roomy"\]/g)?.length).toBe(1);
    expect(srcOf("styles/40-settings.css")).not.toMatch(/data-density/);
    expect(srcOf("styles/00-base.css")).not.toMatch(/data-density/);
  });

  it("活挂载根属性：三面各自声明密度档（advanced=ide，simple/buddy=roomy）", async () => {
    const h = await connectedApp();
    const app = (): Element => h.container.querySelector(".app") as Element;
    expect(app().getAttribute("data-density")).toBe("ide");
    await pickMode(h, "simple");
    expect(app().getAttribute("data-density")).toBe("roomy");
    await pickMode(h, "buddy");
    expect(app().getAttribute("data-density")).toBe("roomy");
    await pickMode(h, "advanced");
    expect(app().getAttribute("data-density")).toBe("ide");
  });
});

// ---------------------------------------------------------------------------
// ④ ProviderDetail 拆分保帽 + P3 遗留两小件（toast-only 拒绝族 / 预览行）。
// ---------------------------------------------------------------------------
describe("144 P4 ④ — ProviderDetail 拆分保帽（P2 遗留 998/1000 险位）", () => {
  it("行数回到安全余量：主文件 ≤850（硬帽 1000 前 150 行缓冲；外提件同受帽辖）", () => {
    const count = (rel: string): number => srcOf(rel).split("\n").length;
    expect(count("components/ProviderDetail.tsx")).toBeLessThanOrEqual(850);
    expect(count("components/provider-detail-form.tsx")).toBeLessThanOrEqual(1000);
  });

  it("DOM 字节保真钉：字段基元渲染 .detail-field + .detail-field-label（provider-tab 170 钉的锚不漂）", () => {
    const form = srcOf("components/provider-detail-form.tsx");
    expect(form).toMatch(/className=\{`detail-field\$\{className !== undefined \? ` \$\{className\}` : ""\}`\}/);
    expect(form).toContain('<span className="detail-field-label">{label}</span>');
    // 模型段的行渲染随段外提（主文件不再自带 .model-row JSX）。弧 G ④：
    // 「当前」徽标退役后行类不再有 live 条件——正钉随源演进为静态类名。
    expect(srcOf("components/ProviderDetail.tsx")).not.toContain("className={`model-row");
    expect(form).toContain('className="model-row"');
    expect(form).not.toContain('" live"');
  });
});

describe("144 P4 ④ — P3 遗留：拒绝族 toast-only（判据见弧报告 §5）", () => {
  it("纯拒绝（运行中无法…）单通道：toast 在场、持久转录零行", async () => {
    const h = await connectedApp();
    await act(async () => {
      h.server.socket.serverSend({
        t: "state",
        state: { live: { reasoning: "", answer: "", busyTools: [] }, busy: true, queued: [], planBoard: null, boardProgress: null, ctxTokens: null, mode: "workspace", cachePercent: null, bg: { active: 0, spawned: 0 }, pendingPermission: null, sessionId: "s-1", sidecar: null },
      });
    });
    click(h.container.querySelector(".topbar .new-chat"));
    const toast = h.container.querySelector(".app-toast");
    expect(toast?.textContent).toContain("运行中无法清空对话（任务进行中）");
    // 拒绝不是会话事实——持久转录（.notice-bub 家族）零行。
    const notes = [...h.container.querySelectorAll(".notice-bub")].map((n) => n.textContent);
    expect(notes.some((t) => (t ?? "").includes("运行中无法"))).toBe(false);
  });

  it("完成/失败回执仍双呈现（非拒绝族不降级）：主题保存失败=note+toast 同文", async () => {
    const h = await connectedApp();
    click(h.container.querySelector(".topbar button[aria-label='切换主题']"));
    await act(async () => {
      const op = [...opFrames(h)].reverse().find((o) => o.op.op === "settingsSet" && !h.answered.has(o.id));
      if (op !== undefined) {
        h.answered.add(op.id);
        h.server.socket.serverSend({ t: "result", id: op.id, err: "disk full" });
      }
    });
    expect(h.container.querySelector(".app-toast")?.textContent).toContain("主题切换未保存");
    // 147 弧 E（receipts 重录）：高级面欢迎态通知进摘要条（note 面=展开后
    // 的明细行）；toast 双呈现的判据不变。
    click(h.container.querySelector(".bootbar-head"));
    expect(h.container.querySelector(".bootbar-detail")?.textContent).toContain("主题切换未保存");
  });
});

describe("144 P4 ④ — P3 遗留：ResumePicker 预览行补齐（密度证据裁定=补）", () => {
  it("行升两行：主行（rank/标题/计数/时间）+ 预览行（sessionPreview 同词源）", async () => {
    const { ResumePicker } = await import("../src/components/ResumePicker.js");
    const rows = [
      { id: "a-1", name: undefined, firstUser: "帮我修登录页的跳转 bug", mtime: new Date(Date.now() - 60_000).toISOString(), messages: 3, model: "m" },
      { id: "b-2", name: undefined, firstUser: "", mtime: new Date().toISOString(), messages: 1, model: "" },
    ];
    const c = mount(<ResumePicker rows={rows} onPick={() => {}} onCancel={() => {}} />);
    const row = c.querySelectorAll(".pickrow")[0] as HTMLElement;
    expect(row.querySelector(".pick-main .rank")?.textContent).toBe("1)");
    expect(row.querySelector(".pick-main .pick-title")?.textContent).toContain("帮我修登录页");
    expect(row.querySelector(".pick-preview")?.textContent).toBe("帮我修登录页的跳转 bug");
    // 空档预览=共享词源的「（空会话）」（侧栏同词）。
    expect(c.querySelectorAll(".pickrow")[1]?.querySelector(".pick-preview")?.textContent).toBe("（空会话）");
    // 功能证据钉：就地过滤匹配 sessionPreview——命中的词在行上可见。
    const input = c.querySelector(".picker-search input") as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "跳转");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const hits = c.querySelectorAll(".pickrow");
    expect(hits).toHaveLength(1);
    expect(hits[0]?.querySelector(".pick-preview")?.textContent).toContain("跳转");
  });

  it("CSS 两行形钉：.pickrow 列向 + .pick-main 行向 + .pick-preview caption 档省略", () => {
    expect(decl(".pickrow", "flex-direction")).toBe("column");
    expect(decl(".pickrow .pick-main", "display")).toBe("flex");
    expect(decl(".pickrow .pick-preview", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".pickrow .pick-preview", "text-overflow")).toBe("ellipsis");
  });
});
