// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——岔开/分支面（ω99-258 面三/面四）：
// armed 横幅态 + ⑂ 徽标集 + echo 落地效应 + 分支 chip 的重取节拍 + 一个
// arm 缝两门（悬停「从这里岔开」与 /edit <n>）。行为与注释随迁零变；
// 语义见原注（弧 C 按会话分键 / retire-wipe 代清 / echo 免序锚定）。
import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryEntry, UiClient } from "./protocol.js";
import { historyKey } from "./components/HistoryList.js";
import type { NotifyFn } from "./notice-variant.js";

/** use-lane-view 的视图状态面（结构引用，避免环 import——只取本族用到的）。 */
export interface BranchViewsSeam {
  setArmedEdit(key: string, v: { readonly n: number } | null): void;
  setForkBadges(key: string, v: ReadonlySet<string>): void;
  setForkEcho(key: string, v: string | null): void;
  /** 代换清理（ω99-276 ③ 的 localNotes wipe——App 的 views 面）。 */
  filterNotes(key: string, keep: (n: { readonly epoch?: number }) => boolean): void;
}

export interface BranchFaceInput {
  readonly client: UiClient;
  readonly notify: NotifyFn;
  readonly views: BranchViewsSeam;
  /** useLaneView 的当值视图（key/sid/history/historyEpoch/viewingMain/busy）。 */
  readonly view: {
    readonly key: string;
    readonly sid: string | null;
    readonly history: readonly HistoryEntry[];
    readonly historyEpoch: number;
    readonly viewingMain: boolean;
    readonly busy: boolean;
  };
  /** 分键槽（armed/forkBadges/forkEcho 的当值）。 */
  readonly slot: {
    readonly armedEdit: { readonly n: number } | null;
    readonly forkBadges: ReadonlySet<string>;
    readonly forkEcho: string | null;
  };
  /** /edit 的原文落回输入框（App 的 editDraft seed 缝）。 */
  readonly armTextIntoComposer: (text: string) => void;
}

/** 岔开/分支面的 App 缝（P5 T5.3 自 App.tsx 外提，行为零变）。 */
export function useBranchFace(input: BranchFaceInput) {
  const { client, notify, views, view, slot, armTextIntoComposer } = input;

  /** The armed /edit — the branch point the NEXT plain submit forks from.
   *  弧 C：按会话分键（viewSlot）——视图切换不串台，回来仍在。 */
  const armedEdit = slot.armedEdit;
  /** The branch bar's refetch clock (mount + fork-landed + history reset). */
  const [branchRefresh, setBranchRefresh] = useState(0);
  /** historyKeys of turns that entered on a branch (the ⑂ badge source).
   *  弧 C：同按会话分键（B 车道的行键绝不 badge 到 A 车道的转录上）。 */
  const forkBadgeKeys = slot.forkBadges;
  /** null = idle; otherwise the armed submit's TEXT — the badge lands on the
   *  last user turn once it carries this text (order-immune: the server's
   *  echo append and the submit op's reply race, and either may land first;
   *  keying by the PRE-submit last-user anchor loses that race). */
  const forkEchoText = slot.forkEcho;
  // Stale-closure guards for the submit seam (the onSubmitRef idiom).
  const armedEditRef = useRef<{ readonly n: number } | null>(null);
  armedEditRef.current = armedEdit;

  // A history REPLACEMENT (clear/resume/branch switch — reset:true bumps the
  // VIEWED lane's epoch) retires the armed banner (a wholesale swap disarms
  // the driver server-side), drops the badges (a replaced history re-keys rows
  // positionally — stale keys could misbadge an unrelated turn), and pokes
  // the branch bar's snapshot. It does NOT drop forkEchoText: the branch
  // flow's own cut lands as a reset BEFORE the echo turn appends.
  // 弧 C：同键同代才退役（视图切换≠换代，各键 armed 各自留存）。
  const retireGenRef = useRef<{ key: string; epoch: number } | null>(null);
  useEffect(() => {
    const prev = retireGenRef.current;
    if (prev !== null && prev.key === view.key && prev.epoch !== view.historyEpoch) {
      views.setArmedEdit(view.key, null);
      views.setForkBadges(view.key, new Set());
      setBranchRefresh((v) => v + 1);
    }
    retireGenRef.current = { key: view.key, epoch: view.historyEpoch };
  }, [view.key, view.historyEpoch, views]);

  /* ω99-276 ③ — 系统消息的代换清理：historyEpoch 一跳 = 视图整体换代
     （resume 切会话 / clear 开新会话 / 重连重放都是 reset:true 重放）。旧代
     的 localNotes 在新会话的转录里是串台的杂物。清到只剩当前代：与重放
     同批落地的回执不受影响。弧 C：同键同代才清（分键的另一面）。
     （本效应操作 localNotes 归 views 面——App 保留 filterNotes 调用权，
     此处经 seam 透出换代信号由 App 的 views.filterNotes 执行；为保纯搬家
     的行为等价，filterNotes 也入 seam。） */
  const wipeGenRef = useRef<{ key: string; epoch: number } | null>(null);
  useEffect(() => {
    const prev = wipeGenRef.current;
    if (prev !== null && prev.key === view.key && prev.epoch !== view.historyEpoch) {
      views.filterNotes(view.key, (n) => n.epoch === view.historyEpoch);
    }
    wipeGenRef.current = { key: view.key, epoch: view.historyEpoch };
  }, [view.key, view.historyEpoch, input]);

  // The branch turn's echo: badge the LAST user turn once its text is the
  // armed submit's (the echo turn; the old same-text turn it forked from is
  // never last once the echo lands — and before it lands, the last user turn
  // is the old text, so the wait is exact).
  useEffect(() => {
    if (forkEchoText === null) return;
    for (let i = view.history.length - 1; i >= 0; i -= 1) {
      const e = view.history[i];
      if (e === undefined || e.kind !== "user") continue;
      if (e.text !== forkEchoText) return; // the echo has not landed yet
      const key = historyKey(e, i);
      views.setForkBadges(view.key, forkBadgeKeys.has(key) ? forkBadgeKeys : new Set([...forkBadgeKeys, key]));
      views.setForkEcho(view.key, null);
      return;
    }
  }, [view.history, forkEchoText, view.key, views, forkBadgeKeys]);

  /** The one arm seam, two doors (the hover 「从这里岔开」 and /edit <n>): arm
   *  the branch, land the original text back. 弧 C：分支面 v1 仅主车道（edit
   *  op 无 sid 路由——车道视图下诚实拒答）。 */
  const armFromTurn = useCallback(
    (n: number): void => {
      if (!view.viewingMain) {
        notify("岔开仅支持主车道（当前在副车道视图）", "warn");
        return;
      }
      if (view.busy) {
        notify("运行中无法岔开（任务进行中）", "warn", { transient: true });
        return;
      }
      void client
        .edit(n)
        .then((text) => {
          if (text === null) {
            notify(`无法从第 ${n} 轮岔开——没有这条消息`);
            return;
          }
          armTextIntoComposer(text);
          views.setArmedEdit(view.key, { n });
        })
        .catch((e: unknown) => notify(`岔开失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
    },
    [view.viewingMain, view.busy, view.key, client, notify, armTextIntoComposer, views],
  );
  // Stable seam for the memoized HistoryItem rows (the onErrorAction idiom).
  const armFromTurnRef = useRef(armFromTurn);
  armFromTurnRef.current = armFromTurn;
  const onForkTurn = useCallback((n: number): void => {
    armFromTurnRef.current(n);
  }, []);

  /** The banner's 取消 — void the arm server-side (edit n:0); an old server's
   *  refusal keeps the banner up honestly (the arm survives, the next submit
   *  WOULD fork — better a standing banner than a silent surprise). */
  const cancelArmedEdit = useCallback((): void => {
    const armed = armedEditRef.current;
    void client
      .disarmEdit()
      .then(() => {
        views.setArmedEdit(view.key, null);
      })
      .catch((e: unknown) => {
        notify(`解除岔开失败：${e instanceof Error ? e.message : String(e)}——下次发送仍将${armed !== null ? `从第 ${armed.n} 轮` : ""}开分支`, "warn");
      });
  }, [client, notify, view.key, views]);

  /** A submit took the turn — an armed submit just became the branch turn:
   *  retire the banner, arm the echo badge (keyed by the submitted TEXT —
   *  order-immune against the echo append), and poke the chip's snapshot. */
  const onTurnTook = useCallback((text: string): void => {
    if (armedEditRef.current === null) return;
    armedEditRef.current = null;
    views.setArmedEdit(view.key, null);
    views.setForkEcho(view.key, text);
    setBranchRefresh((v) => v + 1); // the chip's N/M moved to the new line
  }, [view.key, views]);

  return { armedEdit, branchRefresh, forkBadgeKeys, forkEchoText, armFromTurn, onForkTurn, cancelArmedEdit, onTurnTook };
}
