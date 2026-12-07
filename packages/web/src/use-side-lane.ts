// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——泊车队列 + /btw 旁问两族：
// M63 §D 的 parked（APP 级存活——简洁壳/设置页/断线早退都不卸载它；一轮
// idle 只冲一条）与 ω99-316 的 sideQas（客户端本地气泡——旁答永不进史，
// 换会话即清）。行为与注释随迁零变。
import { useCallback, useEffect, useRef, useState } from "react";
import type { UiClient } from "./protocol.js";
import { formatSidePromoteMessage, type SideQa } from "./components/SideQaLane.js";

export interface ParkedQueueInput {
  readonly connection: string;
  /** 主车道 busy（flush 门读主车道位——弧 C：不随视角漂移）。 */
  readonly mainBusy: boolean;
  /** true = 看主车道（车道视图下不冲——冲了会把主视图的话发进副车道）。 */
  readonly viewingMain: boolean;
  readonly onSubmit: (text: string) => void;
}

/** 泊车队列（「排队 · 下一轮处理」）的 App 缝（P5 T5.3 外提，行为零变）。 */
export function useParkedQueue(input: ParkedQueueInput) {
  const { connection, mainBusy, viewingMain, onSubmit } = input;
  const [parked, setParked] = useState<readonly string[]>([]);
  const flushedThisIdleRef = useRef(false);
  const onPark = useCallback((text: string): void => {
    setParked((p) => [...p, text]);
  }, []);
  const onDropParked = useCallback((index: number): void => {
    setParked((p) => p.filter((_, i) => i !== index));
  }, []);
  useEffect(() => {
    if (connection !== "connected") return;
    if (mainBusy) {
      flushedThisIdleRef.current = false;
      return;
    }
    if (!viewingMain) return; // 弧 C：parked 是主视图的队列——车道视图下不冲
    if (parked.length === 0 || flushedThisIdleRef.current) return;
    const next = parked[0];
    if (next === undefined) return;
    flushedThisIdleRef.current = true;
    setParked((p) => p.slice(1));
    onSubmit(next);
  }, [connection, mainBusy, viewingMain, parked, onSubmit]);
  return { parked, onPark, onDropParked };
}

export interface SideLaneInput {
  readonly client: UiClient;
  readonly notify: (text: string) => void;
  /** 正在看的会话（op 自带 sessionId——车道视图下问该车道的会话，不串主车道）。 */
  readonly sessionId: string | undefined;
  readonly onSubmit: (text: string) => void;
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
        notify("⚠️ 旁问需要已连接的会话");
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
            { id, question: text, answer: `⚠️ 旁问失败：${e instanceof Error ? e.message : String(e)}`, rounds: 0 },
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
