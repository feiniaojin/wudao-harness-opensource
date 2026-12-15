// 145 下弧③（App 三壳拆分，纯搬家）：App 的 notify 缝自 App.tsx 外提——
// viewRef/viewsRef 两 ref 只为 notify 的 [client] 稳定依赖存在（view/views
// 每渲染重建），随族迁出；视图代换清栈效应（144 P3 §2 的 toast 侧收口）同
// 族随迁。行为与注释零变；App 在 useToastStack 之后原位调用本钩子。
import { useCallback, useEffect, useRef } from "react";
import type { UiClient } from "./protocol.js";
import type { LaneView, SessionViews } from "./use-lane-view.js";
import type { NoticeVariant, NotifyFn, NotifyOptions } from "./notice-variant.js";

export interface AppNotifyInput {
  readonly client: UiClient;
  readonly view: LaneView;
  readonly views: SessionViews;
  readonly pushToast: (text: string, variant: NoticeVariant) => void;
  readonly clearToasts: () => void;
}

/** App 的持久 note + toast 双通道 notify（自 App.tsx 外提，行为零变）。 */
export function useAppNotify(input: AppNotifyInput): NotifyFn {
  const { client, view, views, pushToast, clearToasts } = input;
  // 0.3.4 反馈: the cursor rides the CLIENT's live snapshot (not a render-
  // time ref) — notify must stamp where/when the notice landed EVEN WHEN
  // CALLED IN THE SAME TICK as a view replacement: performClear's fresh
  // receipt calls clearView() (epoch bump) and then notify(); a render-time
  // ref would still hold the PRE-bump epoch and the receipt would die in
  // the generation-wipe effect below. client is referentially stable for the
  // App's lifetime, so [client] deps keep notify as stable as [] was.
  //（viewRef/viewsRef：notify 保持 [client] 稳定的 ref 对——view/views 每渲
  //  染重建，ref 在渲染期直写现值。）
  const viewRef = useRef(view);
  viewRef.current = view;
  const viewsRef = useRef(views);
  viewsRef.current = views;

  // 144 P1（⚠️ 前缀清退）：notify 增显式 variant 参数（notice-variant.ts
  // 预告的路线）——警示/成功语气不再写进文案位图前缀，调用点直接声明；
  // classifyNotice 识别层退为兜底（引擎侧运行时拼串等外部来源仍可带前缀）。
  // 144 P3 §2（反馈即时性）：带显式 variant 的调用另走主面 toast 栈
  //（.app-toasts——设置页 iter4 语义推广到主面；warn=失败/拒绝、ok=完成
  // 确认，info 不上屏——持久 note 语义零变，toast 是加法层）。
  const notify = useCallback((text: string, variant?: NoticeVariant, opts?: NotifyOptions): void => {
    // ui-review-r3 I7: consecutive duplicates fold (×N) and the list caps at
    // 50 — an unattended loop no longer stacks the same row forever.
    // ω99-276（续，标记见上）③: the stamp is (length, epoch) — the note's
    // cursor AND its view generation (cleared on the next generation wipe).
    // 弧 C：戳在「正在看的车道」的视图代上（副车道=lanes[sid] 现值），绝不跨车道。
    // 144 P4 §4（P3 遗留裁定）：transient=纯拒绝族（运行中无法…）降
    // toast-only——「什么都没发生」的守卫反馈不进持久转录（toast 栈带
    // role=status 补位 SR 通告）。
    if (opts?.transient !== true) {
      const live = client.getSnapshot();
      const v = viewRef.current;
      const lane = v.sid !== null ? live.lanes?.[v.sid] : undefined;
      viewsRef.current.stampNote(
        v.key,
        text,
        lane !== undefined ? lane.history.length : live.history.length,
        lane !== undefined ? lane.historyEpoch : live.historyEpoch,
        variant,
      );
    }
    if (variant !== undefined) pushToast(text, variant);
  }, [client, pushToast]);

  // 144 P3 §2（续）：视图代换清栈——切会话/车道后，旧视图的瞬态回执不悬到
  // 新视图（持久 note 的 epoch 过滤同款语义，toast 侧的收口）。轮转出的
  // 新回执在 key 变化之后 push，不受影响。
  useEffect(() => {
    clearToasts();
  }, [view.key, clearToasts]);

  return notify;
}
