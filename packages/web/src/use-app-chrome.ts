// 145 下弧③（App 三壳拆分，纯搬家）：App 的窗口 chrome 接线族自 App.tsx
// 外提——document.title 静态章/agent-finish 通知（use-finish-notify 的装配
// 位）/菜单栏 wudao:menu-action 事件桥（M76-ux2 §7）。效应声明序随原位
//（title → finish-notify → menu，三者原序相邻）；行为与注释零变。
import { useEffect } from "react";
import type { Dispatch, SetStateAction } from "react";
import { useFinishNotify } from "./use-finish-notify.js";

export interface AppChromeInput {
  /** 主车道 busy（finish 通知的盯哨位——不随视角漂移）。 */
  readonly mainBusy: boolean;
  /** 主车道会话 id（title 章/finish 通知的键）。 */
  readonly sessionId: string | null;
  readonly setNewChatPending: Dispatch<SetStateAction<boolean>>;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
  readonly setLeftCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly onToggleTheme: () => void;
}

/** App 的窗口 chrome 接线族（自 App.tsx 外提，行为零变）。 */
export function useAppChrome(input: AppChromeInput): void {
  const { mainBusy, sessionId, setNewChatPending, setSettingsOpen, setLeftCollapsed, onToggleTheme } = input;

  // M65-space §1: the window title is the static 悟道 mark — the native bar
  // (desktop shell) and the browser tab both read document.title.
  useEffect(() => {
    document.title = "悟道Harness";
  }, [sessionId]);

  // M76-ux2 §4: the agent-finish notification（外提 use-finish-notify，行为零变；弧 C 行数抵扣）。
  useFinishNotify(mainBusy, sessionId);

  // M76-ux2 §7 — the menu bar's web-side plumbing. The native menu itself
  // is Rust-side (tauri::menu — tauri.conf has NO menu key in v2; the conf
  // only flips macOSPrivateApi for the bar area); a menu item's click
  // arrives as a "wudao:menu-action" DOM CustomEvent (detail = the action
  // id) — the bridge the Rust side / @tauri-apps/api listen() dispatches
  // onto. Each action routes onto an EXISTING seam: the + confirm, the settings
  // page, the Ctrl+B collapse, the theme toggle. Unknown ids no-op (the menu
  // grows Rust-side without a web change).
  useEffect(() => {
    const onMenuAction = (e: Event): void => {
      const action = (e as CustomEvent<string>).detail;
      if (action === "new-chat") setNewChatPending(true);
      else if (action === "settings") setSettingsOpen(true);
      else if (action === "toggle-left") setLeftCollapsed((v) => !v);
      else if (action === "toggle-theme") onToggleTheme();
    };
    window.addEventListener("wudao:menu-action", onMenuAction);
    return () => window.removeEventListener("wudao:menu-action", onMenuAction);
  }, [setNewChatPending, setSettingsOpen, setLeftCollapsed, onToggleTheme]);
}
