// 145 下弧①（快捷键帮助层）—— ？ 键唤出的全局键位表面板。
//
// 形状：走全站唯一弹层词汇 .scrim > .modal-card.pop-in（ω99-301 家族，
// z 走 var(--z-modal)），内容渲染 shortcut-registry.ts 的单一数据源——
// 帮助层不自带任何键位文案，改表即改面。? 的全局监听（useShortcutsHelpKey）
// 与 InputBox 的 Esc 守卫同一套纪律：输入焦点在输入框（含 IME 组合）不
// 触发、已有弹层开着不抢键；Esc / 点遮罩关闭，关出焦点经 useFocusTrap
// （useFocusReturn 的泛化）归还触发元素。密度档零自有 CSS——尺寸全部 var(--*) token，简洁/Buddy
// 舒展档与 IDE 档同一张表自动换档（144 P4 §3 的既定纪律）。
import React, { useEffect, useRef } from "react";
import { useFocusTrap } from "../use-focus-trap.js";
import { SHORTCUT_SECTIONS } from "./shortcut-registry.js";

/** ？ 键唤起的守卫判定（A 层纯函数，测试直驱）：裸 ？（无修饰键）才唤起；
 *  输入焦点在输入框 / 组合期（IME 纪律，ω99-151 同族）让位；target 为
 *  window 直发事件（无元素焦点信息）时视同无输入焦点——真浏览器里 ?
 *  冒泡到 window 时 target 即聚焦元素。 */
export function shortcutHelpArmed(ev: {
  readonly key: string;
  readonly code?: string;
  readonly shiftKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
  readonly isComposing?: boolean;
  readonly keyCode?: number;
  readonly target: EventTarget | null;
}): boolean {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  // Shift+/（US 布局 key="?"）；code 兜底非 US 布局（Shift+Slash 产出的
  // 布局变体字符同样算 ？ 的手势）。
  if (ev.key !== "?" && !(ev.shiftKey === true && ev.code === "Slash")) return false;
  if (ev.isComposing === true || ev.keyCode === 229) return false;
  const t = ev.target;
  if (t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return false;
  return true;
}

/** App 接线：window 级 ？ 监听（挂 App 生命周期，三面共用）。已有弹层
 *  开着时不抢键——选择器与 InputBox 的 Esc 守卫同一份清单（.menu /
 *  .ctx-backdrop / .search-scrim / .ws-backdrop / .modal / .scrim），
 *  帮助层自身即 .scrim，开着时 ？ 不再重复唤起（Esc 负责"关闭"语义）。 */
export function useShortcutsHelpKey(open: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!shortcutHelpArmed(e)) return;
      if (document.querySelector(".menu, .ctx-backdrop, .search-scrim, .ws-backdrop, .modal, .scrim") !== null) return;
      e.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}

export function ShortcutsHelp({ onClose }: {
  readonly onClose: () => void;
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // 145 下弧 focus trap：捕获 ？ 触发位、初始焦点钉层卡（信息层=层首；卡内
  // 无正 tab 位，Tab 由 trap 钉在卡上不落遮罩后方）、关出还焦。
  useFocusTrap(ref, { initialFocus: "container" });
  // Esc 在 window 收（ContextMenu 同款：焦点落在面板内任意处都可关），
  // defaultPrevented 让路——设置页等页面级 Esc 先处理过的不二次消费。
  useEffect(() => {
    const onKey = (ev: KeyboardEvent): void => {
      if (ev.defaultPrevented) return;
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div
      className="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose(); // 遮罩本身，非面板
      }}
    >
      <div
        className="modal-card pop-in sc-help"
        role="dialog"
        aria-label="快捷键"
        ref={ref}
        tabIndex={-1}
      >
        <h3>快捷键</h3>
        <div className="sc-groups">
          {SHORTCUT_SECTIONS.map((sec) => (
            <section key={sec.id} className="sc-group" aria-label={sec.title}>
              <div className="sc-group-title">{sec.title}</div>
              {sec.entries.map((en) => (
                <div key={en.keys} className="sc-row">
                  <span className="sc-kbd">{en.keys}</span>
                  <span className="sc-act">{en.action}</span>
                  {en.note !== undefined ? <span className="sc-note">{en.note}</span> : null}
                </div>
              ))}
            </section>
          ))}
        </div>
        <div className="sc-foot">Esc 关闭</div>
      </div>
    </div>
  );
}
