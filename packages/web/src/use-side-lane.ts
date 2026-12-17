// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——ω99-316 的 /btw 旁问族
// （sideQas：客户端本地气泡——旁答永不进史，换会话即清）。行为与注释随迁
// 零变。（会话流四修 Task6：原同文件的本地泊车队列 App 缝随本地排队整族
// 退役——busy 提交直通驱动侧服务端排队，⏳ 气泡是唯一展示面。）
import { useCallback, useEffect, useState } from "react";
import type { UiClient } from "./protocol.js";
import { formatSidePromoteMessage, type SideQa } from "./components/SideQaLane.js";
import type { NoticeVariant } from "./notice-variant.js";

export interface SideLaneInput {
  readonly client: UiClient;
  readonly notify: (text: string, variant?: NoticeVariant) => void;
  /** 正在看的会话（op 自带 sessionId——车道视图下问该车道的会话，不串主车道）。 */
  readonly sessionId: string | undefined;
  /** App 侧传入的 onSubmit 实返回 void|boolean|Promise<boolean>（draft lease）——
   * 缝声明放宽为 unknown 收返回值（调用点弃值），消除 void 缝的误报。 */
  readonly onSubmit: (text: string) => unknown;
}

/** /btw 旁问族的 App 缝（P5 T5.3 外提，行为零变）。 */
export function useSideLane(input: SideLaneInput) {
  const { client, notify, sessionId, onSubmit } = input;
  // ω99-316 (/btw 侧问): the「顺便问」lane's bubbles — client-local ONLY
  // (the side answer never enters history/JSONL by contract; a reload or
  // session switch clears them naturally, and the explicit reset below
  // keeps a stale session's bubbles from riding a switch).
  const [sideQas, setSideQas] = useState<SideQa[]>([]);
  useEffect(() => {
    setSideQas([]);
  }, [sessionId]);
  const askSideQuestion = useCallback(
    (text: string): void => {
      if (sessionId === undefined || sessionId === "") {
        notify("旁问需要已连接的会话", "warn");
        return;
      }
      const id = `sq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      void client
        .sideQuestion(sessionId, text)
        .then((r) => {
          setSideQas((qas) => [...qas, { id, question: text, answer: r.answer, rounds: r.rounds }]);
        })
        .catch((e: unknown) => {
          // Old server / session mismatch / model failure — the err lands
          // in the bubble itself (the lane's own surface, not the global
          // notify stream: the question stays visible with its failure).
          setSideQas((qas) => [
            ...qas,
            { id, question: text, answer: `旁问失败：${e instanceof Error ? e.message : String(e)}`, rounds: 0 }, /* 144 P1：SideQaLane 直渲染纯文本（不经变体面），去前缀即净 */
          ]);
        });
    },
    [client, sessionId, notify],
  );
  // ω99-316 超越点 1（一键转正）: the bubble's「转入主线」formats the Q/A pair
  // as ONE message and rides the EXISTING submit lane (busy → the driver's
  // steering queue; idle → direct send — zero new protocol; the bubble then
  // leaves the lane: its content has a durable home in the transcript).
  const promoteSideQa = useCallback(
    (qa: SideQa): void => {
      setSideQas((qas) => qas.filter((x) => x.id !== qa.id));
      onSubmit(formatSidePromoteMessage(qa));
    },
    [onSubmit],
  );
  return { sideQas, askSideQuestion, promoteSideQa };
}
