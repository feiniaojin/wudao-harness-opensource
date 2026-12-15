// ToastStack — 144 P3 §2（反馈即时性）：toast 栈从设置页推广为主面的轻量
// 反馈层，两处共用同一组件/同一类面（.app-toasts/.app-toast）。设置页
// （iter4 起 .settings-toasts 的既有语义：4000ms 自隐、点击关闭、≤3 条、
// 变体语义色 + 前导细线字形）与主面（App 壳层，三面共享——审计 144 §1.3-2
// 「主会话面的操作回执没有自己的浮层语言」的收口）。克制动画：toast-in
// 一档（dur-med + 单一 ease，transform/opacity 两属性——pet.css:12-15 的
// GPU 友好契约），reduced-motion 由 00-base 全局塌缩块灭灯。
//
// 主面接线（App.notify）：notify 恒戳持久 note（对话流内的回执语义零变），
// **带显式 variant 的调用**（warn=失败/拒绝、ok=破坏性操作的完成确认）另
// 走本栈的瞬态浮层——info（模式/状态陈述）不上屏，克制。
//
// §3（错误恢复路径）：warn toast 的正文后接「下一步」——hintFor 纯函数
// （nextStepFor）按文本家族给指路（Key→设置、连接/网络→检查网络、其余
// 失败→重试+设置指路），拒绝类（「运行中无法…」）无失败词不给假指引。
import { useCallback, useEffect, useRef, useState } from "react";
import { classifyNotice, type NoticeVariant } from "../notice-variant.js";
import { Icon } from "./Icon.js";
import { IconCheck } from "./icons.js";

/** One transient notice — {id, text, variant?}（SettingsToast 同形，升为共享）。 */
export interface AppToast {
  readonly id: number;
  readonly text: string;
  readonly variant?: NoticeVariant;
  /** 144 P4 §4（拒绝族 toast-only 的随迁语义）：连续同文同变体折叠计数
   *  （「text ×N」——ui-review-r3 I7 的 fold 律在 toast 层的对应物；缺省
   *  =1，直构 toast 的既有形不变）。 */
  readonly count?: number;
}

const TOAST_LIFE_MS = 4000;
const TOAST_MAX = 3;

/** The shared stack machinery: push/dismiss/clear + auto-dismiss timers +
 *  the ≤3 cap（SettingsPage iter4 语义原样外提，unmount 清全部计时器）。
 *  clear：视图代换收口——切会话/清空轮转后，旧视图的瞬态回执不悬到新视图
 *  （持久 note 的 epoch 过滤同款语义，toast 侧由 App 的 view.key effect 调）。 */
export function useToastStack(): {
  readonly toasts: readonly AppToast[];
  readonly push: (text: string, variant?: NoticeVariant) => void;
  readonly dismiss: (id: number) => void;
  readonly clear: () => void;
} {
  const [toasts, setToasts] = useState<readonly AppToast[]>([]);
  const seq = useRef(0);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const dismiss = useCallback((id: number): void => {
    const t = timers.current.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      timers.current.delete(id);
    }
    setToasts((rows) => rows.filter((r) => r.id !== id));
  }, []);
  const clear = useCallback((): void => {
    for (const t of timers.current.values()) clearTimeout(t);
    timers.current.clear();
    setToasts([]);
  }, []);
  const push = useCallback((text: string, variant?: NoticeVariant): void => {
    const id = ++seq.current;
    setToasts((rows) => {
      // 144 P4 §4：连续同文同变体折叠（I7 的 fold 律随拒绝族迁入）——复用
      // 首条的生命时钟（折叠是同一次反馈的重申，不另起 4s）。
      const last = rows[rows.length - 1];
      if (last !== undefined && last.text === text && last.variant === variant) {
        return [...rows.slice(0, -1), { id: last.id, text, variant, count: (last.count ?? 1) + 1 }];
      }
      return [...rows, { id, text, variant }].slice(-TOAST_MAX);
    });
    timers.current.set(
      id,
      setTimeout(() => {
        timers.current.delete(id);
        setToasts((rows) => rows.filter((r) => r.id !== id));
      }, TOAST_LIFE_MS),
    );
  }, []);
  // every live timer dies with the stack — a pending auto-dismiss must never
  // fire after unmount (the setState-after-unmount leak).
  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
    };
  }, []);
  return { toasts, push, dismiss, clear };
}

/** §3: the warn-family next-step classifier（纯函数——测试与渲染面共享一表）。
 *  只给**失败家族**指路：Key/鉴权→设置；连接/网络→检查网络；其余带失败词
 *  →重试+设置指路。拒绝类（「运行中无法…」）与陈述类无失败词 → null
 *  （不造假指引——指引必须可行动）。 */
export function nextStepFor(text: string): string | null {
  if (/\b40[13]\b|unauthorized|api[ -]?key|invalid key|密钥|鉴权|认证/i.test(text)) {
    return "打开右上角「设置」，检查供应商的 Key 与端点后重试";
  }
  if (/timeout|timed out|econn|enotfound|network|fetch failed|断开|连接|网络/i.test(text)) {
    return "检查网络后重试；若持续失败，从「设置」检查模型服务";
  }
  if (/失败|错误/.test(text)) {
    return "可稍后重试；若继续失败，请检查网络或到「设置」检查配置";
  }
  return null;
}

/** The shared toast presentation layer. `hintFor`（OPTIONAL——主面接
 *  nextStepFor，warn 的下一步行；设置页不接：其回执自带语境）。 */
export function ToastStack({ toasts, dismiss, hintFor }: {
  readonly toasts: readonly AppToast[];
  readonly dismiss: (id: number) => void;
  readonly hintFor?: (text: string) => string | null;
}): React.JSX.Element | null {
  if (toasts.length === 0) return null;
  return (
    <div className="app-toasts" role="status" aria-live="polite">
      {toasts.map((t) => {
        // P1/P2 通知变体制：显式 variant 优先，classifyNotice 兜底（运行时
        // 外部串）。warn=琥珀 + triangle-alert、ok=绿 + IconCheck、info 中性。
        const notice = t.variant !== undefined ? { variant: t.variant, text: t.text } : classifyNotice(t.text);
        const hint = notice.variant === "warn" && hintFor !== undefined ? hintFor(notice.text) : null;
        return (
          <div key={t.id} className="app-toast" data-variant={notice.variant}>
            {notice.variant === "warn" ? <Icon name="triangle-alert" size={11} /> : notice.variant === "ok" ? <IconCheck size={11} className="ic" /> : null}
            <div className="app-toast-body">
              <span className="app-toast-text">{notice.text}{(t.count ?? 1) > 1 ? ` ×${t.count}` : ""}</span>
              {hint !== null ? <span className="app-toast-hint">下一步：{hint}</span> : null}
            </div>
            <button type="button" className="app-toast-close" aria-label="关闭" onClick={() => dismiss(t.id)}>
              ×
            </button>
          </div>
        );
      })}
    </div>
  );
}
