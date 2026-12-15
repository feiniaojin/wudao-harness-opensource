// @vitest-environment jsdom
// 145 下弧① — ？ 键快捷键帮助层。四钉面：
//   A. shortcutHelpArmed 纯函数（IME/输入焦点/修饰键纪律）；
//   B. 帮助层本体（? 唤起 · Esc/遮罩关闭 · 焦点归还 · 弹层在场不抢键）；
//   C. 键位表 ↔ shortcut-registry 单一数据源对账（改键必须同步表——本
//      测试与 ShortcutsHelp 读同一导出；盘点口径另由 D 背书）+ 密度两档
//      渲染（结构无档位分叉 + 尺寸全 var() token，换档纯 CSS）；
//   D. use-panel-layout 键位门控（IDE 和弦只在高级面注册；Cmd+, 三面
//      通用——注册表「通用/高级面」分组的诚实性背书）。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { App } from "../src/components/App.js";
import { ShortcutsHelp, shortcutHelpArmed, useShortcutsHelpKey } from "../src/components/ShortcutsHelp.js";
import { SHORTCUT_SECTIONS } from "../src/components/shortcut-registry.js";
import { usePanelLayout } from "../src/use-panel-layout.js";
import { WudaoClient } from "../src/protocol.js";
import { authOk, fakeServer } from "./mock-ws.js";
import { decl } from "./css-test-utils.js";
import "../src/styles.css";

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
const unmountLast = (): void => {
  act(() => {
    root?.unmount();
  });
  root = null;
};
/** A GLOBAL key — the window-level listeners this arc wires. */
const press = (k: string, mods: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean; code?: string; isComposing?: boolean; keyCode?: number } = {}): void => {
  act(() => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
  });
};
/** A key ON AN ELEMENT — bubbles to window carrying the element as target. */
const keyOn = (el: Element, ev: KeyboardEventInit): void => {
  act(() => {
    el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...ev }));
  });
};

afterEach(() => {
  unmountLast();
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1");
});

// ---------------------------------------------------------------------------
// A — the arm predicate（纯函数，ω99-151 同族的 A 层直测）。
// ---------------------------------------------------------------------------
describe("A — shortcutHelpArmed", () => {
  const body = { target: document.body };
  it("裸 ？ 唤起；修饰键组合不唤起（Ctrl/Cmd/Alt+? 是别家的键）", () => {
    expect(shortcutHelpArmed({ ...body, key: "?" })).toBe(true);
    expect(shortcutHelpArmed({ ...body, key: "?", ctrlKey: true })).toBe(false);
    expect(shortcutHelpArmed({ ...body, key: "?", metaKey: true })).toBe(false);
    expect(shortcutHelpArmed({ ...body, key: "?", altKey: true })).toBe(false);
  });
  it("非 ？ 不唤起；code 兜底覆盖非 US 布局的 Shift+/", () => {
    expect(shortcutHelpArmed({ ...body, key: "/" })).toBe(false);
    expect(shortcutHelpArmed({ ...body, key: "/", shiftKey: false })).toBe(false);
    expect(shortcutHelpArmed({ ...body, key: "¿", shiftKey: true, code: "Slash" })).toBe(true);
  });
  it("IME 纪律：组合期（isComposing / keyCode 229）让位", () => {
    expect(shortcutHelpArmed({ ...body, key: "?", isComposing: true })).toBe(false);
    expect(shortcutHelpArmed({ ...body, key: "?", keyCode: 229 })).toBe(false);
  });
  it("输入焦点在输入框不触发（INPUT / TEXTAREA / contentEditable）", () => {
    const input = document.createElement("input");
    const ta = document.createElement("textarea");
    const ce = document.createElement("div");
    // jsdom 不反射 isContentEditable——测试侧手工模拟浏览器的反射值。
    Object.defineProperty(ce, "isContentEditable", { value: true });
    for (const t of [input, ta, ce]) {
      expect(shortcutHelpArmed({ target: t, key: "?" })).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// B — the help layer（? 唤起 · Esc/遮罩关闭 · 焦点归还 · 弹层不抢键）。
// ---------------------------------------------------------------------------
function HelpProbe(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  useShortcutsHelpKey(() => setOpen(true));
  return open ? <ShortcutsHelp onClose={() => setOpen(false)} /> : <span data-state="closed" />;
}

describe("B — ? 唤起 / Esc 关闭", () => {
  it("全局 ？ 唤起面板，焦点落卡，Esc 关闭并把焦点还给触发元素", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const c = mount(<HelpProbe />);
    expect(c.querySelector("[data-state=\"closed\"]")).not.toBeNull();
    press("?");
    const card = c.querySelector<HTMLElement>(".sc-help");
    expect(card).not.toBeNull();
    expect(card?.getAttribute("role")).toBe("dialog");
    expect(card?.getAttribute("aria-label")).toBe("快捷键");
    expect(document.activeElement).toBe(card); // 卡抢到焦点（键盘环法）
    press("Escape");
    expect(c.querySelector(".sc-help")).toBeNull();
    expect(document.activeElement).toBe(trigger); // ui-review-r1 I1：关出还焦
  });
  it("点遮罩关闭；点面板本体不关", () => {
    const onClose = vi.fn();
    const c = mount(<ShortcutsHelp onClose={onClose} />);
    const scrim = c.querySelector<HTMLElement>(".scrim")!;
    act(() => {
      scrim.click(); // target === currentTarget（遮罩自身）
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    act(() => {
      c.querySelector(".sc-act")?.dispatchEvent(new Event("click", { bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1); // 面板内点击不冒充遮罩
  });
  it("输入焦点时不触发：？ 落在输入框里是打字，不是唤起", () => {
    const c = mount(
      <>
        <input data-t="in" />
        <HelpProbe />
      </>,
    );
    const input = c.querySelector<HTMLInputElement>("[data-t=\"in\"]")!;
    keyOn(input, { key: "?" });
    expect(c.querySelector(".sc-help")).toBeNull();
    keyOn(input, { key: "?", isComposing: true });
    expect(c.querySelector(".sc-help")).toBeNull();
  });
  it("已有弹层在场不抢键（InputBox Esc 守卫同一份选择器清单）", () => {
    const c = mount(<HelpProbe />);
    const alien = document.createElement("div");
    alien.className = "search-scrim";
    document.body.appendChild(alien);
    press("?");
    expect(c.querySelector(".sc-help")).toBeNull();
    alien.remove();
    press("?");
    expect(c.querySelector(".sc-help")).not.toBeNull();
    // 帮助层开着时（自身即 .scrim）？ 不重复唤起——Esc 才是关。
    press("?");
    expect(c.querySelectorAll(".sc-help")).toHaveLength(1);
  });
  it("Esc 的 defaultPrevented 让路：页面级 Esc 已消费的不二次关", () => {
    const onClose = vi.fn();
    mount(<ShortcutsHelp onClose={onClose} />);
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    // 模拟设置页页根先 preventDefault 过的 Esc（defaultPrevented=true）。
    act(() => {
      const ev = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      ev.preventDefault();
      window.dispatchEvent(ev);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// C — 表 ↔ 注册表单一数据源对账 + 密度两档渲染。
// ---------------------------------------------------------------------------
describe("C — 键位表 = shortcut-registry（单一事实源）", () => {
  it("每个分组一条不少一条不多：keys/action/note 逐字段对账", () => {
    const c = mount(<ShortcutsHelp onClose={vi.fn()} />);
    const groups = [...c.querySelectorAll<HTMLElement>(".sc-group")];
    expect(groups.map((g) => g.getAttribute("aria-label"))).toEqual(SHORTCUT_SECTIONS.map((s) => s.title));
    const total = SHORTCUT_SECTIONS.reduce((n, s) => n + s.entries.length, 0);
    expect(c.querySelectorAll(".sc-row")).toHaveLength(total);
    for (const sec of SHORTCUT_SECTIONS) {
      const g = c.querySelector(`.sc-group[aria-label="${sec.title}"]`)!;
      const rows = [...g.querySelectorAll(".sc-row")];
      expect(rows.map((r) => r.querySelector(".sc-kbd")?.textContent)).toEqual(sec.entries.map((e) => e.keys));
      expect(rows.map((r) => r.querySelector(".sc-act")?.textContent)).toEqual(sec.entries.map((e) => e.action));
      expect(rows.map((r) => (r.querySelector(".sc-note")?.textContent ?? null))).toEqual(sec.entries.map((e) => e.note ?? null));
    }
  });
  it("诚实性抽钉：? 在通用组；Ctrl+P 只出现在高级面组（简洁/Buddy 面该和弦已入睡眠）", () => {
    const general = SHORTCUT_SECTIONS.find((s) => s.id === "general")!;
    expect(general.entries.some((e) => e.keys === "?")).toBe(true);
    expect(general.entries.some((e) => e.keys.includes("Ctrl+P"))).toBe(false);
    for (const s of SHORTCUT_SECTIONS.filter((x) => x.id !== "ide")) {
      expect(s.entries.some((e) => e.keys.includes("Ctrl+P"))).toBe(false);
    }
    expect(SHORTCUT_SECTIONS.find((s) => s.id === "ide")!.entries.some((e) => e.keys === "Ctrl+P")).toBe(true);
    const composer = SHORTCUT_SECTIONS.find((s) => s.id === "composer")!;
    expect(composer.entries.some((e) => e.keys === "Enter")).toBe(true);
  });
  it("密度两档渲染：结构无档位分叉，尺寸声明全 var() token（换档纯 CSS——144 P4 §3 纪律）", () => {
    const ide = mount(
      <div className="app" data-density="ide">
        <ShortcutsHelp onClose={vi.fn()} />
      </div>,
    );
    const rowsIde = ide.querySelectorAll(".sc-row").length;
    unmountLast();
    document.body.innerHTML = "";
    const roomy = mount(
      <div className="app" data-density="roomy">
        <ShortcutsHelp onClose={vi.fn()} />
      </div>,
    );
    expect(roomy.querySelectorAll(".sc-row")).toHaveLength(rowsIde); // 两档同构
    // token 消费钉（jsdom 不解元素级 var() 级联——按声明值钉，既有纪律）。
    expect(decl(".sc-kbd", "font-size")).toBe("var(--fs-caption)");
    expect(decl(".sc-act", "font-size")).toBe("var(--fs-ui)");
    expect(decl(".sc-groups", "gap")).toBe("var(--sp-3)");
    expect(decl(".sc-row", "column-gap")).toBe("var(--sp-3)");
  });
  it("样式骑弹层家族：卡 = .modal-card.pop-in 同节点，遮罩走家族 .scrim", () => {
    const c = mount(<ShortcutsHelp onClose={vi.fn()} />);
    const card = c.querySelector<HTMLElement>(".sc-help")!;
    expect(card.classList.contains("modal-card")).toBe(true);
    expect(card.classList.contains("pop-in")).toBe(true);
    expect(c.querySelector(".scrim")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// D — use-panel-layout 键位门控（「通用 / 高级面」分组口径的行为背书）。
// ---------------------------------------------------------------------------
function LayoutProbe({ uiMode }: { readonly uiMode: "simple" | "buddy" | "advanced" }): React.JSX.Element {
  const [settingsOpened, setSettingsOpened] = useState(false);
  const layout = usePanelLayout({ notify: () => {}, uiMode, setSettingsOpen: setSettingsOpened });
  return (
    <div
      data-search={String(layout.searchOpen)}
      data-settings={String(settingsOpened)}
      data-tabs={layout.tabs.length}
      data-left-collapsed={String(layout.leftCollapsed)}
    >
      <button type="button" data-act="open-tab" onClick={() => layout.openTab("a.ts", false)} />
    </div>
  );
}

describe("D — IDE 和弦门控（145 下弧①诚实收口）", () => {
  /** mount 返回的是容器 div——探针根（带 dataset 的那层）是 firstElementChild。 */
  const probe = (uiMode: "simple" | "buddy" | "advanced"): HTMLElement => {
    const c = mount(<LayoutProbe uiMode={uiMode} />);
    return c.firstElementChild as HTMLElement;
  };
  it("高级面：Ctrl+P 开调色板，Ctrl+W 关已开标签", () => {
    const c = probe("advanced");
    expect(c.dataset.search).toBe("false");
    press("p", { ctrlKey: true });
    expect(c.dataset.search).toBe("true");
    act(() => {
      c.querySelector<HTMLButtonElement>("[data-act=\"open-tab\"]")!.click();
    });
    expect(c.dataset.tabs).toBe("1");
    press("w", { ctrlKey: true });
    expect(c.dataset.tabs).toBe("0");
  });
  it("简洁面：IDE 和弦全部睡眠（Ctrl+P/Ctrl+B/Ctrl+W 不可见面不再做功）", () => {
    const c = probe("simple");
    press("p", { ctrlKey: true });
    expect(c.dataset.search).toBe("false");
    press("b", { ctrlKey: true });
    expect(c.dataset.leftCollapsed).toBe("false");
    act(() => {
      c.querySelector<HTMLButtonElement>("[data-act=\"open-tab\"]")!.click();
    });
    press("w", { ctrlKey: true });
    press("Tab", { ctrlKey: true });
    expect(c.dataset.tabs).toBe("1");
  });
  it("设置和弦三面通用：Cmd+, 在简洁面照常开设置", () => {
    const c = probe("simple");
    press(",", { metaKey: true });
    expect(c.dataset.settings).toBe("true");
  });
});

// ---------------------------------------------------------------------------
// E — 真实 App 壳上的接线钉（? 唤起 / Esc 关闭 / 输入焦点不触发）。
// ---------------------------------------------------------------------------
async function connectedAdvancedApp(): Promise<HTMLElement> {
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
  await act(async () => {
    authOk(server.socket);
  });
  await act(async () => {
    for (const f of server.clientFrames()) {
      if (typeof f === "object" && f !== null && "op" in f && "id" in f) {
        const frame = f as { id: number; op: { op: string } };
        if (frame.op.op === "settingsStatus") {
          server.socket.serverSend({
            t: "result",
            id: frame.id,
            ok: {
              providers: [],
              credentials: { path: "/root/.wudao/credentials.json", keyCount: 0 },
              settings: {
                memoryEnabled: false,
                uiDefaultMode: "advanced",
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
          server.socket.serverSend({ t: "result", id: frame.id, ok: [] });
        }
      }
    }
  });
  return container;
}

describe("E — App 壳接线", () => {
  it("高级壳上 ？ 唤起帮助层、Esc 关闭；输入框持焦时 ？ 是打字", async () => {
    const c = await connectedAdvancedApp();
    expect(c.querySelector(".app")).not.toBeNull();
    press("?");
    expect(c.querySelector(".sc-help")).not.toBeNull();
    // 帮助层在场时，composer 的运行中断 Esc 有弹层让位（ui-review-r2 P6
    // 的选择器清单含 .scrim）——本弧直接骑同一词汇。
    press("Escape");
    expect(c.querySelector(".sc-help")).toBeNull();
    const ta = c.querySelector<HTMLTextAreaElement>("textarea");
    expect(ta).not.toBeNull();
    keyOn(ta!, { key: "?" });
    expect(c.querySelector(".sc-help")).toBeNull();
  });
});
