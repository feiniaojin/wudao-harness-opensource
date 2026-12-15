// @vitest-environment jsdom
// 145 下弧（弹层家族 focus trap）——三层验收：
//
//  A. hook 单元钉（TrapProbe 夹具直驱 useFocusTrap）：Tab 环绕（末位→首位 /
//     Shift+Tab 首位→末位）、空层持焦、嵌套归属（内层 owns Tab、外层让位、
//     内层关出还焦回外层）、active=false 通透、关出还焦、初始焦点双策略。
//  B. 层级行为钉（真实组件挂载）：初始焦点钉（危险层=层卡 fail-closed、信
//     息层=层卡、拣选器=输入框）+ Tab 困层（tabbables 边界环绕 containment）
//     + 关出还焦；嵌套确认（改动面板的恢复确认/定时面板的删除确认/向导的
//     退出确认）各自钉「内层困 Tab、关出回外层」。
//  C. 源级 census（家族完备性）：LAYER 表=盘点清单单一事实源，每层的文件
//     必须挂 useFocusTrap 且 initialFocus 策略与表一致；非模态边界（Toast/
//     菜单/内联问答卡）钉「刻意不挂」——排除与覆盖同一张表记档。
//
// jsdom 无 Tab 默认动作（中段移动交浏览器），钉面=三态：边界环绕（prevent
// Default + 焦点落层内）、外夺拉回、空层持焦——这正是「Tab 循环困层内」的
// 可确定性投影。
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createElement, useRef, type ReactElement } from "react";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import type { SessionRow, SettingsStatus, UiClient } from "../src/protocol.js";
import { WudaoClient } from "../src/protocol.js";
import { tabbables, useFocusTrap } from "../src/use-focus-trap.js";
import { ClearConfirm } from "../src/components/ClearConfirm.js";
import { NewChatConfirm, SessionPicker } from "../src/components/app-panels.js";
import { FileSearch } from "../src/components/app-consts.js";
import { ShortcutsHelp } from "../src/components/ShortcutsHelp.js";
import { ResumePicker } from "../src/components/ResumePicker.js";
import { AskUserCards } from "../src/components/AskUserCards.js";
import { ChangesPanel, aggregateSessionChanges } from "../src/components/ChangesPanel.js";
import { ComputerActionsPanel, aggregateComputerActions } from "../src/components/ComputerActionsPanel.js";
import { SchedulesPanel, schedulesPanelModel } from "../src/components/SchedulesPanel.js";
import { Wizard } from "../src/components/Wizard.js";
import { SettingsPage } from "../src/components/SettingsPage.js";
import { Dashboard } from "../src/components/Dashboard.js";
import { ProviderTab } from "../src/components/ProviderTab.js";
import { authOk, fakeServer } from "./mock-ws.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLElement | null = null;
const mount = (el: ReactElement): HTMLElement => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(el);
  });
  return container;
};
/** Renders `next` into the SAME root — the conditional that drops the layer. */
const replace = (next: ReactElement): void => {
  act(() => {
    root?.render(next);
  });
};
/** A focused, still-attached trigger — what the layer must return to. */
function focusedTrigger(text = "trigger"): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.textContent = text;
  document.body.appendChild(btn);
  act(() => {
    btn.focus();
  });
  expect(document.activeElement).toBe(btn);
  return btn;
}
/** Cancelable Tab keydown on `el`; returns the event (defaultPrevented pin). */
function tabKeyDown(el: HTMLElement, shift = false): KeyboardEvent {
  const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true, shiftKey: shift });
  el.dispatchEvent(ev);
  return ev;
}
/** The layer's Tab cage: from the LAST tabbable, Tab stays inside; from the
 *  FIRST, Shift+Tab stays inside; both rides are prevented defaults. An empty
 *  layer holds focus on its container. */
function expectTrapHolds(layer: HTMLElement): void {
  const items = tabbables(layer);
  if (items.length === 0) {
    act(() => {
      layer.focus();
    });
    const ev = tabKeyDown(layer);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(layer);
    return;
  }
  const first = items[0] as HTMLElement;
  const last = items[items.length - 1] as HTMLElement;
  act(() => {
    last.focus();
  });
  let ev = tabKeyDown(last);
  expect(ev.defaultPrevented).toBe(true);
  expect(layer.contains(document.activeElement)).toBe(true);
  act(() => {
    first.focus();
  });
  ev = tabKeyDown(first, true);
  expect(ev.defaultPrevented).toBe(true);
  expect(layer.contains(document.activeElement)).toBe(true);
}

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container = null;
  document.body.innerHTML = "";
  window.localStorage.removeItem("wudao.ui.v1");
});

// ———————————————————— A. hook 单元（夹具直驱） ————————————————————

/** The minimal trap layer — N buttons inside a tabIndex=-1 container. */
function TrapProbe({ active = true, initialFocus, buttons }: {
  active?: boolean;
  initialFocus?: "container" | "first";
  buttons: number;
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, { active, initialFocus });
  return createElement(
    "div",
    { ref, tabIndex: -1, className: "probe" },
    Array.from({ length: buttons }, (_, i) => createElement("button", { key: i, type: "button" }, `b${i}`)),
  );
}

describe("A. useFocusTrap — 单元机制", () => {
  it("初始焦点双策略：container 钉层卡 / first 钉卡内首个正 tab 位", () => {
    mount(createElement(TrapProbe, { buttons: 2, initialFocus: "container" }));
    expect(document.activeElement?.classList.contains("probe")).toBe(true);
    replace(createElement(TrapProbe, { buttons: 2, initialFocus: "first" }));
    expect(document.activeElement?.textContent).toBe("b0");
  });

  it("Tab 末位环绕回首、Shift+Tab 首位环绕至末（preventDefault 钉）", () => {
    const c = mount(createElement(TrapProbe, { buttons: 3, initialFocus: "container" }));
    const layer = c.querySelector(".probe") as HTMLElement;
    const [b0, , b2] = tabbables(layer) as [HTMLElement, HTMLElement, HTMLElement];
    act(() => {
      (b2 as HTMLElement).focus();
    });
    let ev = tabKeyDown(b2);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(b0);
    act(() => {
      b0.focus();
    });
    ev = tabKeyDown(b0, true);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(b2);
  });

  it("空层（无正 tab 位）：Tab 钉在层卡上，不落遮罩后方", () => {
    const c = mount(createElement(TrapProbe, { buttons: 0, initialFocus: "container" }));
    const layer = c.querySelector(".probe") as HTMLElement;
    expect(document.activeElement).toBe(layer);
    const ev = tabKeyDown(layer);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(layer);
  });

  it("焦点被层外元素夺走（遮罩下方的内联卡）：Tab 拉回层内首/末位", () => {
    const c = mount(createElement(TrapProbe, { buttons: 2, initialFocus: "container" }));
    const layer = c.querySelector(".probe") as HTMLElement;
    const outsider = document.createElement("button");
    outsider.textContent = "under-scrim";
    document.body.appendChild(outsider);
    act(() => {
      outsider.focus();
    });
    let ev = tabKeyDown(outsider);
    expect(ev.defaultPrevented).toBe(true);
    expect(layer.contains(document.activeElement)).toBe(true);
    act(() => {
      outsider.focus();
    });
    ev = tabKeyDown(outsider, true);
    expect(ev.defaultPrevented).toBe(true);
    expect(layer.contains(document.activeElement)).toBe(true);
  });

  it("active=false 通透：Tab 不拦（inline 非模态边界——AskUserCards 同律）", () => {
    const c = mount(createElement(TrapProbe, { buttons: 1, active: false, initialFocus: "container" }));
    const b0 = tabbables(c.querySelector(".probe") as HTMLElement)[0] as HTMLElement;
    act(() => {
      b0.focus();
    });
    const ev = tabKeyDown(b0);
    expect(ev.defaultPrevented).toBe(false);
  });

  it("关出还焦：卸载把焦点还给捕获的唤起元素（useFocusReturn 泛化）", () => {
    const trigger = focusedTrigger();
    mount(createElement(TrapProbe, { buttons: 2, initialFocus: "container" }));
    expect(document.activeElement).not.toBe(trigger);
    replace(createElement("span", null));
    expect(document.activeElement).toBe(trigger);
  });

  it("嵌套归属：内层 owns Tab（外层让位）、内层关出还焦回外层内", () => {
    const c = mount(createElement(
      "div",
      null,
      createElement(TrapProbe, { key: "outer", buttons: 2, initialFocus: "container" }),
      createElement(TrapProbe, { key: "inner", buttons: 2, initialFocus: "container" }),
    ));
    const probes = c.querySelectorAll(".probe");
    const outer = probes[0] as HTMLElement;
    const inner = probes[1] as HTMLElement;
    const innerLast = tabbables(inner)[1] as HTMLElement;
    act(() => {
      innerLast.focus();
    });
    // 内层的 Tab 环绕在内层里（外层监听让位——不把焦点劫到外层）。
    const ev = tabKeyDown(innerLast);
    expect(ev.defaultPrevented).toBe(true);
    expect(inner.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(tabbables(inner)[0] as HTMLElement);
    // 内层卸载：还焦给内层开时捕获的焦点位（外层内）。
    replace(createElement(
      "div",
      null,
      createElement(TrapProbe, { key: "outer", buttons: 2, initialFocus: "container" }),
    ));
    expect(outer.contains(document.activeElement)).toBe(true);
    expectTrapHolds(outer);
  });
});

// ———————————————————— B. 层级行为（真实组件） ————————————————————

const row = (id: string): SessionRow => ({
  id, mtime: "2026-12-16T00:00:00Z", messages: 3, firstUser: `first ${id}`, model: "m", name: `会话 ${id}`,
});

describe("B1. 确认族（危险层 fail-closed：初始焦点=层卡，非主钮）", () => {
  it("ClearConfirm：卡持焦、无钮自聚（反射 Enter/Space 不清空）、Tab 困层、还焦", () => {
    const trigger = focusedTrigger("/clear");
    const c = mount(createElement(ClearConfirm, { onChoose: vi.fn() }));
    const card = c.querySelector(".modal-card") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
    expectTrapHolds(card);
    replace(createElement("span", null));
    expect(document.activeElement).toBe(trigger);
  });

  it("NewChatConfirm：同律（卡持焦 + Tab 困层）", () => {
    const c = mount(createElement(NewChatConfirm, { onChoose: vi.fn() }));
    const card = c.querySelector(".modal-card") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
  });

  it("ShortcutsHelp（空层）：卡持焦 + Tab 钉卡（信息层=层首）", () => {
    const c = mount(createElement(ShortcutsHelp, { onClose: vi.fn() }));
    const card = c.querySelector(".sc-help") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
  });
});

describe("B2. 拣选器族（initialFocus=first：输入框优先）", () => {
  it("FileSearch：搜索框持焦、Tab 困层（单 tab 位自环绕）、还焦", () => {
    const trigger = focusedTrigger("ctrl-p");
    const c = mount(createElement(FileSearch, {
      getAllKnownPaths: () => [], onOpenPath: vi.fn(), onClose: vi.fn(),
    }));
    const input = c.querySelector(".search-input") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expectTrapHolds(c.querySelector(".search-pop") as HTMLElement);
    replace(createElement("span", null));
    expect(document.activeElement).toBe(trigger);
  });

  it("SessionPicker：查询框持焦、Tab 困层", () => {
    const c = mount(createElement(SessionPicker, {
      rows: [row("s1"), row("s2")],
      onPick: vi.fn(),
      onClose: vi.fn(),
      onSearch: () => Promise.resolve([]),
    }));
    const input = c.querySelector(".session-q") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    expectTrapHolds(c.querySelector(".search-pop") as HTMLElement);
  });

  it("ResumePicker：层卡持焦（信息层=层首）、Tab 困层", () => {
    const c = mount(createElement(ResumePicker, {
      rows: [row("r1"), row("r2")], onPick: vi.fn(), onCancel: vi.fn(),
    }));
    const card = c.querySelector(".modal-card") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
  });
});

describe("B3. 聚合面板族 + 嵌套确认", () => {
  it("ChangesPanel：层卡持焦 + Tab 困层；恢复确认（嵌套）困 Tab、取消还焦回面板内", () => {
    const history = [{
      kind: "notice" as const,
      text: "receipt",
      changes: [{ path: "a.ts", op: "modified" as const, writes: 1, beforeSha: "sha-1" }],
    }];
    const c = mount(createElement(ChangesPanel, {
      agg: aggregateSessionChanges(history), onClose: vi.fn(), onRevert: vi.fn(),
    }));
    const card = c.querySelector(".changes-panel") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
    // 点行内「恢复到这里」（role=button 的 span）→ RevertConfirm 上场：嵌套
    // trap 持卡。
    const revertBtn = card.querySelector<HTMLElement>('[aria-label^="恢复 "]');
    if (revertBtn === null) throw new Error("revert button missing");
    act(() => {
      revertBtn.click();
    });
    const confirm = c.querySelector(".revert-confirm") as HTMLElement;
    expect(document.activeElement).toBe(confirm);
    expectTrapHolds(confirm);
    // 取消：确认卸载，焦点回面板（外层）——面板 Esc 句柄复活。
    const cancel = [...confirm.querySelectorAll("button")].find((b) => b.textContent?.includes("取消"));
    if (cancel === undefined) throw new Error("cancel button missing");
    act(() => {
      cancel.click();
    });
    expect(c.querySelector(".revert-confirm")).toBeNull();
    expect(card.contains(document.activeElement)).toBe(true);
  });

  it("ComputerActionsPanel：层卡持焦 + Tab 困层", () => {
    const c = mount(createElement(ComputerActionsPanel, { agg: aggregateComputerActions([]), onClose: vi.fn() }));
    const card = c.querySelector(".computer-panel") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
  });

  it("SchedulesPanel：层卡持焦 + Tab 困层；删除确认（嵌套）困 Tab、取消还焦回面板内", () => {
    const rows = schedulesPanelModel([{
      id: "sch-1", kind: "task" as const, prompt: "每天跑一次", trigger: "0 9 * * *",
      nextRunAt: null, enabled: true, paused: false,
      lastFiredAt: null, consecutiveFailures: 0, lastRun: null,
    }], []);
    const c = mount(createElement(SchedulesPanel, {
      rows, onClose: vi.fn(), onToggle: vi.fn(), onRemove: vi.fn(), onRun: vi.fn(),
    }));
    const card = c.querySelector(".schedules-panel") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
    const removeBtn = card.querySelector<HTMLButtonElement>('[data-act="remove"]');
    if (removeBtn === null) throw new Error("remove button missing");
    act(() => {
      removeBtn.click();
    });
    const confirm = c.querySelector(".remove-confirm") as HTMLElement;
    expect(document.activeElement).toBe(confirm);
    expectTrapHolds(confirm);
    const cancel = [...confirm.querySelectorAll("button")].find((b) => b.textContent?.includes("取消"));
    if (cancel === undefined) throw new Error("cancel button missing");
    act(() => {
      cancel.click();
    });
    expect(c.querySelector(".remove-confirm")).toBeNull();
    expect(card.contains(document.activeElement)).toBe(true);
  });
});

describe("B4. 整页覆盖面（向导 / 设置 / 仪表盘）", () => {
  function wizardClient(): UiClient {
    const server = fakeServer();
    const client = new WudaoClient({ url: "ws://127.0.0.1:1", token: "t", wsFactory: () => server.spawn(), reconnect: false });
    act(() => {
      client.connect();
      server.socket.serverOpen();
    });
    act(() => {
      authOk(server.socket);
    });
    return client;
  }
  const card = (provider: string): SettingsStatus["providers"][number] => ({
    provider, label: provider, status: provider === "deepseek" ? "ready" : "missing-key",
    keySource: provider === "deepseek" ? "credentials" : null,
    endpoint: provider === "wudao" ? null : `https://${provider}.example/v1`,
    defaultModel: "m-1", custom: false, models: [],
  });
  const NOT_READY: SettingsStatus = {
    providers: [card("deepseek"), card("glm")],
    credentials: { path: "/creds", keyCount: 1 },
    settings: { memoryEnabled: true, uiDefaultMode: "simple", wizardCompletedVersion: 0, uiTheme: null, uiAccent: null },
    current: { provider: "deepseek", model: "m-1" },
    envKey: false, readiness: false, efforts: ["low", "high"],
  };

  it("Wizard：覆盖层持焦 + Tab 困层；Esc 武装的退出确认（嵌套）持卡困 Tab、Esc 取消还焦回向导", () => {
    const c = mount(createElement(Wizard, {
      client: wizardClient(), status: null, settings: NOT_READY, onDone: vi.fn(),
    }));
    const overlay = c.querySelector(".wizard-overlay") as HTMLElement;
    expect(document.activeElement).toBe(overlay);
    expectTrapHolds(overlay);
    // Esc → 退出确认武装：嵌套 trap 持卡（此前焦点留在遮罩后方，确认卡的
    // Esc 句柄够不着——Esc 空转再武装）。
    act(() => {
      overlay.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    const confirm = c.querySelector(".wizard-confirm .modal-card") as HTMLElement;
    expect(confirm).not.toBeNull();
    expect(document.activeElement).toBe(confirm);
    expectTrapHolds(confirm);
    // 确认的 Esc = 取消（stopPropagation 不再武装）：还焦回向导内。
    act(() => {
      confirm.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(c.querySelector(".wizard-confirm")).toBeNull();
    expect(overlay.contains(document.activeElement)).toBe(true);
  });

  it("SettingsPage：页根持焦 + Tab 困页（pvd 开卡另钉于 B5）", async () => {
    const client = { settingsStatus: () => Promise.resolve(NOT_READY) } as unknown as UiClient;
    const c = mount(createElement(SettingsPage, { client, status: null, onClose: vi.fn() }));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
    const page = c.querySelector(".settings-page") as HTMLElement;
    expect(document.activeElement).toBe(page);
    expectTrapHolds(page);
  });

  it("Dashboard：页根持焦 + Tab 困页（整页覆盖此前零焦点治理——本弧补位）", () => {
    const client = {} as unknown as UiClient;
    const c = mount(createElement(Dashboard, { client, status: null, connected: false, onClose: vi.fn() }));
    const dash = c.querySelector(".dash") as HTMLElement;
    expect(document.activeElement).toBe(dash);
    expectTrapHolds(dash);
  });
});

describe("B5. 状态门控 pvd 弹框（ProviderTab：长命宿主内的开合 trap）", () => {
  it("开卡捕获行钮/持卡困 Tab；Esc 关卡还焦回行", async () => {
    const settings: SettingsStatus = {
      providers: [{
        provider: "deepseek", label: "DeepSeek", status: "ready", keySource: "credentials",
        endpoint: "https://deepseek.example/v1", defaultModel: "m-1", custom: false, models: [],
      }],
      credentials: { path: "/creds", keyCount: 1 },
      settings: { memoryEnabled: true, uiDefaultMode: "advanced", wizardCompletedVersion: 1, uiTheme: null, uiAccent: null },
      current: { provider: "deepseek", model: "m-1" },
      envKey: false, readiness: true, efforts: ["low", "high"],
    };
    const client = {
      settingsStatus: () => Promise.resolve(settings),
      personaList: () => Promise.resolve({ personas: [] }),
    } as unknown as UiClient;
    const c = mount(createElement(ProviderTab, {
      client, settings, status: null, notify: vi.fn(), refresh: vi.fn(),
    }));
    const rowEl = c.querySelector<HTMLElement>('.provider-row[data-provider="deepseek"]');
    if (rowEl === null) throw new Error("provider card missing");
    act(() => {
      rowEl.click();
    });
    const dlg = c.querySelector(".modal-card.pvd") as HTMLElement;
    expect(dlg).not.toBeNull();
    expect(document.activeElement).toBe(dlg);
    expectTrapHolds(dlg);
    // Esc 关卡：scrim 卸载（jsdom 的 div 点击不带焦——还焦目标=body，与真实
    // 浏览器鼠标开卡一致；键盘开卡场景由 persona/provider 既有 ω99-305 套
    // 件覆盖）。
    act(() => {
      dlg.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(c.querySelector(".scrim.pvd-overlay")).toBeNull();
  });
});

describe("B6. 非模态边界（刻意不困——与 ToastStack 同一裁定）", () => {
  it("AskUserCards inline 形态：Tab 通透（对话列活着，Tab 到对话是合法交互面）", () => {
    const c = mount(createElement(AskUserCards, {
      question: "q", options: [{ label: "a" }, { label: "b" }], onAnswer: vi.fn(), onDismiss: vi.fn(), inline: true,
    }));
    const card = c.querySelector(".ask-card") as HTMLElement;
    const last = tabbables(card).slice(-1)[0] as HTMLElement;
    act(() => {
      last.focus();
    });
    const ev = tabKeyDown(last);
    expect(ev.defaultPrevented).toBe(false);
  });

  it("AskUserCards 模态形态：卡持焦 + Tab 困层", () => {
    const c = mount(createElement(AskUserCards, {
      question: "q", options: [{ label: "a" }, { label: "b" }], onAnswer: vi.fn(), onDismiss: vi.fn(),
    }));
    const card = c.querySelector(".modal-card") as HTMLElement;
    expect(document.activeElement).toBe(card);
    expectTrapHolds(card);
  });
});

// ———————————————————— C. 源级 census（家族完备性单一事实源） ————————————————————

/** 盘点清单（145 下弧）：全部模态层 + 各自 trap 接线。新增模态层必须入表。 */
const LAYERS: readonly { readonly name: string; readonly file: string; readonly wiring: string; readonly count?: number }[] = [
  { name: "？ 帮助层", file: "ShortcutsHelp.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })' },
  { name: "清空确认", file: "ClearConfirm.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })' },
  { name: "新对话确认", file: "app-panels.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })' },
  { name: "会话拣选器（📋）", file: "app-panels.tsx", wiring: 'useFocusTrap(popRef, { initialFocus: "first" })' },
  { name: "文件搜索（Ctrl+P）", file: "app-consts.tsx", wiring: 'useFocusTrap(popRef, { initialFocus: "first" })' },
  { name: "恢复会话拣选器", file: "ResumePicker.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })' },
  { name: "会话改动面板", file: "ChangesPanel.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })', count: 3 },
  { name: "电脑操作面板", file: "ComputerActionsPanel.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })' },
  { name: "定时任务面板（+双确认）", file: "SchedulesPanel.tsx", wiring: 'useFocusTrap(ref, { initialFocus: "container" })', count: 3 },
  { name: "首跑向导（覆盖层）", file: "Wizard.tsx", wiring: 'useFocusTrap(overlayRef, { initialFocus: "container" })' },
  { name: "向导退出确认（嵌套）", file: "Wizard.tsx", wiring: "useFocusTrap(escConfirmRef, { active: escConfirm, initialFocus: \"container\" })" },
  { name: "设置页（整页覆盖）", file: "SettingsPage.tsx", wiring: 'useFocusTrap(pageRef, { initialFocus: "container" })' },
  { name: "探针仪表盘（整页覆盖）", file: "Dashboard.tsx", wiring: 'useFocusTrap(dashRef, { initialFocus: "container" })' },
  { name: "问答卡（模态形态；inline 门控）", file: "AskUserCards.tsx", wiring: "useFocusTrap(cardRef, { active: !inline })" },
  { name: "供应商详情弹框（pvd）", file: "ProviderTab.tsx", wiring: 'useFocusTrap(dialogRef, { active: dialogUp, initialFocus: "container" })' },
  { name: "人设详情弹框（pvd）", file: "PersonaPanel.tsx", wiring: "useFocusTrap(dialogRef, { active: detailOpen && dialog !== null, initialFocus: \"container\" })" },
];

/** 非模态边界（刻意不挂 trap，与盘点裁定同档记档）。 */
const NON_MODAL: readonly { readonly file: string; readonly why: string }[] = [
  { file: "ToastStack.tsx", why: "非模态自隐通知（任务书明示排除）" },
  { file: "PermissionModal.tsx", why: "settings-trial r7 起内联对话卡：无遮罩、对话列活着、composer 在场——Tab 到对话是合法交互面" },
  { file: "SimpleApprovalCard.tsx", why: "简洁面内联审批卡：接管输入位而非遮罩层，对话可见可滚" },
  { file: "ContextMenu.tsx", why: "指针锚定菜单：指针开面不抢焦（r1 I1 既有裁定），窗口级 Esc + 点外关闭" },
];

const srcDir = resolve(process.cwd(), "src/components");
const srcOf = (rel: string): string => readFileSync(`${srcDir}/${rel}`, "utf8");

describe("C. 家族 census — 每个模态层挂 trap、初始焦点策略与表一致", () => {
  it("盘点清单是全的（≥16 层条目 / ≥14 文件）", () => {
    expect(LAYERS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(LAYERS.map((l) => l.file)).size).toBeGreaterThanOrEqual(14);
  });

  it("每层接线在场（wiring 字面 + 次数）", () => {
    for (const l of LAYERS) {
      const src = srcOf(l.file);
      const n = src.split(l.wiring).length - 1;
      expect(n, `${l.name} (${l.file}) 应含 ${l.count ?? 1} 次 trap 接线，实得 ${n}`).toBe(l.count ?? 1);
    }
  });

  it("非模态边界刻意不挂（排除与覆盖同一张表记档）", () => {
    for (const n of NON_MODAL) {
      expect(srcOf(n.file), `${n.file}（${n.why}）不应挂 trap`).not.toContain("useFocusTrap(");
    }
  });

  it("模态层清册完备：.scrim 家族宿主文件全部挂 trap（防漏网新层）", () => {
    // 扫描全部组件：渲染 .scrim / .search-scrim / .wizard-overlay / .settings-page
    // 根的文件必须在 LAYERS 表内。PermissionModal（内联卡）与挂载编排位
    // （App/AppModals）是表外已知豁免。
    const files = readdirSync(srcDir).filter((f) => f.endsWith(".tsx"));
    const table = new Set(LAYERS.map((l) => l.file));
    const exempt = new Set(["App.tsx", "AppModals.tsx", "PermissionModal.tsx", "AskUserCards.tsx"]);
    const strays: string[] = [];
    for (const f of files) {
      const src = srcOf(f);
      if (!/className="(scrim|search-scrim|wizard-overlay|settings-page)/.test(src)) continue;
      if (exempt.has(f) || table.has(f)) continue;
      strays.push(f);
    }
    expect(strays, `未入盘点表的遮罩族文件（新模态层必须入 LAYERS 表）：${strays.join(", ")}`).toEqual([]);
  });
});
