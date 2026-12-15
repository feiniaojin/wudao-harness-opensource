// 145 下弧③（App 三壳拆分，纯搬家）：App 的换面滚动保序族自 App.tsx 外提
// ——scrollSeed/滚动位镜像/共享列的 seamed 滚动包装/armFaceSwap（144 P4 §1
// 模式切换去重载的三保序之一）。chatRef 由 App 创建并线程化进本钩子
//（ChatColumn 的挂载位仍在装配层）；行为与注释零变。
import { useCallback, useRef, useState } from "react";
import type { RefObject } from "react";
import { useJumpBottom, type ChatScrollSeed } from "./use-jump-bottom.js";

export interface FaceSwapScrollInput {
  /** 共享会话列的滚动容器 ref（App 创建、ChatColumn 挂载）。 */
  readonly chatRef: RefObject<HTMLDivElement | null>;
}

/** App 的换面滚动保序族（自 App.tsx 外提，行为零变）。 */
export function useFaceSwapScroll(input: FaceSwapScrollInput) {
  const { chatRef } = input;

  // M75-ux3 §9 (ui-review-r5 I3: the shared seam): the chat's scroll
  // telemetry — onScroll tracks the distance from the bottom; STRICTLY more
  // than JUMP_BOTTOM_PX floats the ↓ button below. State (not a render-time
  // read) because the button must react to the user's scrolling alone, with
  // no re-render in between. 0.3.4 反馈（会话上下晃）: tail-follow moved INTO
  // the seam (stickRef, scroll-event-driven) — the local render-time
  // `atBottom` read raced streaming ticks and wobbled; see use-jump-bottom.
  // 144 P4 §1（模式切换去重载）：换面滚动位保序——App 持镜像（三面的
  // scroll 事件都先报 scrollTop：共享列经此处的 seamed 包装、简洁面经
  // onScrollReport 穿层），armFaceSwap 在换面前一拍读「活节点优先、镜像
  // 兜底」（设置页占面时壳已卸载，只有镜像在场）；seed nonce 键控，草稿
  // seed 同律，入座后重算 stick 防 follow 回拽。
  const [scrollSeed, setScrollSeed] = useState<ChatScrollSeed | null>(null);
  const chatScrollMirror = useRef(0);
  const { onScroll: onChatScrollRaw, jump: jumpToBottom, show: showJumpBottom } = useJumpBottom(chatRef, scrollSeed);
  const onChatScroll = useCallback((): void => {
    const chat = chatRef.current;
    if (chat !== null) chatScrollMirror.current = chat.scrollTop;
    onChatScrollRaw();
  }, [onChatScrollRaw]);
  const armFaceSwap = useCallback((): void => {
    const live = chatRef.current;
    const top = live !== null && live !== undefined ? live.scrollTop : chatScrollMirror.current;
    setScrollSeed((cur) => ({ top, nonce: (cur?.nonce ?? 0) + 1 }));
  }, []);
  // 简洁面的滚动位报告缝（SimpleMode 的 onScrollReport 经 App 穿层进本
  // 钩子的镜像——与共享列同一镜像，换面时 armFaceSwap 读到它的现值）。
  const reportScroll = useCallback((top: number): void => {
    chatScrollMirror.current = top;
  }, []);

  return { scrollSeed, onChatScroll, jumpToBottom, showJumpBottom, armFaceSwap, reportScroll };
}
