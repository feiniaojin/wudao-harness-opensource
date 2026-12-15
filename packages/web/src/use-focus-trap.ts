// use-focus-trap — 145 下弧（弹层家族 focus trap）：ui-arc2-1 帮助层报告记档的
// 家族级缺口——「Tab 从卡内最后一个可聚焦元素会走到遮罩后面的 DOM」，键盘
// 用户一记 Tab 就打到被遮罩挡住的背景内容上。本 hook 把 use-focus-return 的
// 「关出还焦」泛化到「开合生命周期」：active 位从 false 翻 true（挂载型层
// 恒为 true；pvd 详情类状态门控层传 dialogUp）时捕获唤起元素、抢初始焦点、
// 上栈接管 Tab；翻回 false（卸载/关层）时退栈并把焦点还给捕获位。
//
// 归属判定（嵌套层）：栈顶向下找第一个「包含当前焦点」的容器——确认弹框开
// 在面板上时，焦点在弹框里，面板的监听让位（让位路径零 DOM 变更，判定在
// 多个监听间保持稳定）；焦点不在任何已开层内（被遮罩下方的内联卡夺走——
// 视觉上被盖住，键盘焦点理应跟随视觉层级）时归最新挂载的层，Tab 把焦点
// 拉回最顶层。层内无正 tab 位（ShortcutsHelp 卡）时 Tab 钉在层卡上。
//
// 边界（记档）：只接管 Tab/Shift+Tab——Esc/y/n/Enter 等各层既有键道一概
// 不碰（任务书：Esc 语义不与已有冲突）；不做 focusin 拉回（程序性抢焦
// [权限卡到达] 的既有行为不受影响）；jsdom 无 Tab 默认动作，中段移动（非
// 边界）交浏览器默认，钉子钉边界环绕/外夺拉回/空层持焦三态。
import { useEffect, type RefObject } from "react";

/** 正 tab 位成员：a[href]/button/input/select/textarea/summary/contenteditable
 *  与 tabindex>=0 挂点；tabIndex=-1 的层卡是程序聚焦位，不入 Tab 序。
 *  disabled 排除（浏览器同律）。 */
const FOCUSABLE_SELECTOR = [
  'a[href]:not([disabled])',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary:not([disabled])',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
].join(", ");

/** 层内正 tab 位清单（DOM 序）。 */
export function tabbables(container: HTMLElement): readonly HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
}

/** 已开层栈（挂载/激活序；后开者在顶=嵌套确认弹框）。 */
const trapStack: HTMLElement[] = [];

export interface FocusTrapOptions {
  /** 初始焦点：container=层卡自身（ω99-305 家族位，危险确认层的 fail-closed
   *  契约——反射 Enter/Space 落在无人聚焦的卡上而非主钮）；first=卡内首个
   *  正 tab 位（输入优先的拣选器）。缺省=层不自抢，调用方自管（AskUserCards
   *  选项/自由文本双形态既有 effect）。 */
  readonly initialFocus?: "container" | "first";
  /** 门控位：状态门控层（pvd 详情）传开合布尔；挂载型层缺省 true。 */
  readonly active?: boolean;
}

export function useFocusTrap(ref: RefObject<HTMLElement | null>, options: FocusTrapOptions = {}): void {
  const { initialFocus, active = true } = options;
  useEffect(() => {
    if (!active) return;
    const container = ref.current;
    if (container === null) return;
    // 捕获唤起元素（use-focus-return 的泛化：从挂载时刻推广到 active 翻转
    // 时刻——pvd 类长命宿主组件里层随 state 开合）。
    const prev = document.activeElement as HTMLElement | null;
    if (initialFocus === "first") {
      (tabbables(container)[0] ?? container).focus();
    } else if (initialFocus === "container") {
      container.focus();
    }
    trapStack.push(container);
    const onKeyDown = (ev: KeyboardEvent): void => {
      if (ev.key !== "Tab") return;
      let owner: HTMLElement | null = trapStack[trapStack.length - 1] ?? null;
      for (let i = trapStack.length - 1; i >= 0; i--) {
        const c = trapStack[i]!;
        if (c.contains(document.activeElement)) {
          owner = c;
          break;
        }
      }
      if (owner !== container) return;
      const items = tabbables(container);
      if (items.length === 0) {
        // 空层（ShortcutsHelp 卡）：Tab 钉在层卡，不落到遮罩后方。
        ev.preventDefault();
        container.focus();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const focused = document.activeElement;
      if (ev.shiftKey) {
        if (focused === first || !container.contains(focused)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (focused === last || !container.contains(focused)) {
        ev.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      const i = trapStack.indexOf(container);
      if (i >= 0) trapStack.splice(i, 1);
      prev?.focus?.();
    };
  }, [active, initialFocus, ref]);
}
