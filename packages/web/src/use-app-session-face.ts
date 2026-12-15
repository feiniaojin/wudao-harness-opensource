// 145 下弧③（App 三壳拆分，纯搬家）：App 的会话面装配族自 App.tsx 外提
// ——useSessionPanels（📋 行集/重读纪元/六动作）+ useSchedulesFace（定时
// chip 三动作）+ useBranchFace（岔开/分支面）+ 两聚合 memo（changes/
// computer-actions）+ useRecap/useRecoveryBanner/useAwaitingSessions（回
// 来摘要/对账行/发现性三件套）+ useAgentModified（写盯哨）+ 重连重取
// epochWatch——九族的 App 侧装配面，效应声明序随原位逐一保序（纯 memo
// 无效应、可安全夹在序中）。行为与注释零变；heroLatestRef/followUpSeedRef
// 两 latest-ref 缝由 App 创建、经参数穿入（projections/drafts 声明序在后的
// 引用环——dropTabRef idiom）。
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { DriverStatus, LaneSnapshot, SessionRow, UiClient } from "./protocol.js";
import type { UiSnapshot } from "./protocol.js";
import type { LaneView, SessionViews, SessionViewSlot } from "./use-lane-view.js";
import { useSessionPanels } from "./use-session-panels.js";
import { useSchedulesFace } from "./use-schedules.js";
import { useBranchFace } from "./use-branch-face.js";
import { useRecap } from "./use-recap.js";
import { useRecoveryBanner } from "./components/RecoveryBanner.js";
import { useAwaitingSessions } from "./use-awaiting-sessions.js";
import { useAgentModified } from "./use-agent-modified.js";
import { aggregateSessionChanges } from "./components/ChangesPanel.js";
import { aggregateComputerActions } from "./components/ComputerActionsPanel.js";
import type { NotifyFn } from "./notice-variant.js";

export interface AppSessionFaceInput {
  readonly client: UiClient;
  readonly notify: NotifyFn;
  readonly status: DriverStatus | null;
  readonly lanes: Readonly<Record<string, LaneSnapshot>> | undefined;
  readonly connection: UiSnapshot["connection"];
  readonly view: LaneView;
  readonly views: SessionViews;
  readonly viewingMain: boolean;
  readonly viewedSessionId: string | null;
  readonly busy: boolean;
  readonly setViewLane: Dispatch<SetStateAction<string | null>>;
  readonly setResumeRows: Dispatch<SetStateAction<readonly SessionRow[] | null>>;
  readonly setResumeIntent: Dispatch<SetStateAction<"resume" | "followup">>;
  readonly setEditDraft: Dispatch<SetStateAction<{ readonly text: string; readonly nonce: number } | null>>;
  /** IDE 面板几何族的 treeRefresh bump 缝（epochWatch/盯哨经此回）。 */
  readonly bumpTreeRefresh: () => void;
  /** 分键槽（armed/forkBadges/forkEcho 的当值）。 */
  readonly slot: SessionViewSlot;
  /** 主车道 historyEpoch（useRecoveryBanner 的第三参读主车道代——非视图车道）。 */
  readonly mainHistoryEpoch: number;
  /** sessionVM 派生 heroLatest 的 latest-ref 缝（App 创建、projections 回填）。 */
  readonly heroLatestRef: { current: { readonly id: string } | null };
  /** 泊车草稿 seed 的 latest-ref 缝（App 创建、drafts 声明序在后）。 */
  readonly followUpSeedRef: { readonly current: () => void };
}

/** App 的会话面装配族（自 App.tsx 外提，行为零变）。 */
export function useAppSessionFace(input: AppSessionFaceInput) {
  const { client, notify, status, lanes, connection, view, views, viewingMain, viewedSessionId, busy, setViewLane, setResumeRows, setResumeIntent, setEditDraft, bumpTreeRefresh, slot, mainHistoryEpoch, heroLatestRef, followUpSeedRef } = input;

  // P5 T5.3 续（F2）外提：会话管理族在 use-session-panels.ts——📋 弹框行集/
  // 回收站行集 + sessionsEpoch 重读纪元（rename/delete/restore/sessionName 变化/
  // pet 刷新五触发者）+ activeName/heroRows/schedSessions 同一趟 sessions 读
  //（255 W2「零多余重读」钉）+ 选中/追问/空态双入口/清空/新对话六动作——解构名
  // 与渲染面原名一致，行为零变。缝：resumeRows/resumeIntent 状态留 App
  //（inputHidden 与 /resume 命令面），经 setResumeRows/setResumeIntent 回写；
  // heroLatest（sessionVM 派生，声明序在后的引用环）经 heroLatestRef latest-ref
  // 缝（dropTabRef idiom）；onFollowUp 的泊车草稿 seed 经 followUpSeedRef 缝
  //（useComposerDrafts 声明序在后——same latest-ref reason）。
  //（多 driver 弧 C 的 onPickSession 三路视图切换 + 小精灵会话弧的 onFollowUp/
  //   空态双入口（onResumeLatest/onAskFromHistory）+ ui-review-r2 C1 的统一
  //   performClear + ω99-276 的 onNewChat 直通——随会话管理族外提
  //   use-session-panels.ts，行为零变。）
  const sessionPanelsFace = useSessionPanels({
    client, notify, status,
    lanes,
    connection,
    view, views, viewingMain, viewedSessionId, busy, setViewLane,
    setResumeRows, setResumeIntent, heroLatestRef, followUpSeedRef,
  });

  // ω99-317（P5 T5.3 外提）——「定时 N」chip/管理面板的行快照 + 三动作收
  // 悦在 useSchedulesFace（纯搬家，行为零变）；解构名与渲染面原名一致。
  const { rows: schedRows, open: schedulesOpen, setOpen: setSchedulesOpen, onToggle: onSchedToggle, onRemove: onSchedRemove, onRun: onSchedRun } = useSchedulesFace(client, notify, status?.sessionId, sessionPanelsFace.sessionsEpoch);

  // P5 T5.3 外提：岔开/分支面（armed 横幅/⑂ 徽标/echo 效应/分支 chip 节拍/
  // arm 缝两门）在 use-branch-face.ts——解构名与渲染面原名一致，行为零变
  //（armFromTurn 经 onForkTurn 稳定缝；editDraft seed 由回调缝回填）。
  const branchFace = useBranchFace({
    client,
    notify,
    views,
    view,
    slot,
    armTextIntoComposer: useCallback((text: string): void => {
      setEditDraft((cur) => ({ text, nonce: (cur?.nonce ?? 0) + 1 }));
    }, []),
  });

  // ω99-216: the session-changes aggregate — pure fold over the WIRE history
  // (localNotes never carry changes), memoized on the same identity contract
  // as the merge in projections: streaming status frames rebuild nothing.
  // fileCount>0 is the chip's render gate (zero-changes history renders NO
  // chip — the append-only red line: history without the field is
  // byte-identical).
  const changesAgg = useMemo(() => aggregateSessionChanges(view.history), [view.history]);

  // (ω99-219 #3 续) the computer-actions aggregate — same identity contract as
  // the changes memo above (WIRE history, streaming frames rebuild nothing).
  // totalSteps>0 is the chip's render gate: a history without computer-tool
  // entries renders NO chip (读写会话顶栏字节不变——append-only 红线)。
  const computerAgg = useMemo(() => aggregateComputerActions(view.history), [view.history]);

  // 4 — 回来摘要：per-viewer lastSeen（localStorage）+ visibilitychange
  // 双阈触发（≥10 分钟 且 ≥3 条新消息）→ recap op → 顶部横幅卡。读 WIRE 历史
  //（view.history——与 driver getHistory 索引一致，弧 C：被看车道；合并视图里的 localNotes 会
  // 挪位 mark）。声明在 connect 早退之前（hook 数不随连接态变）。
  const recap = useRecap({
    client,
    sessionId: view.sessionId,
    history: view.history,
    historyEpoch: view.historyEpoch,
  });

  // ω99-242 — 被恢复会话的对账行：当前会话在 server 协调器有记录才渲染
  //（null = 零渲染；老 server 拒答也是安静的零）。X/Y 是结构化数据数出的。
  // ω99-248 — 同一 fetch 再导出晨间「等你决定」行（权限挂起证据在行上才
  // 有；见 RecoveryBanner.morningLineOf）。
  const { line: recoveryLine, morning: recoveryMorning, awaiting: awaitingIds } = useRecoveryBanner(client, status?.sessionId, mainHistoryEpoch);

  // ω99-251/254 — 全局发现性三件套（徽标集 / 欢迎面点名联表 / 系统级通知）
  // 外提为 useAwaitingSessions（多 driver 弧 C 的行数抵扣，行为零变）。
  const awaiting = useAwaitingSessions(client, awaitingIds);

  // P5 T5.3 续（F2）外提：agent-modified 盯哨族在 use-agent-modified.ts——RAW
  // 历史的新 write_file/edit_file 盯哨（epoch 守卫重放重播种）+ 改动路径集合 +
  // 两清缝（手动 ⟳ / 工作区切换）——解构名与渲染面原名一致，行为零变；
  // treeRefresh bump 经 bumpTreeRefresh 回调缝回。
  //（盯哨的 FileTree 消费面（modifiedPaths/modifiedKey/onManualRefresh）随
  //   AdvancedShell 外提——App 只消费 onClearAgentModified（onRootSwitched 的
  //   旧根连带清理）。）
  const agentModifiedFace = useAgentModified({ view, bumpTreeRefresh });
  const { onClearAgentModified } = agentModifiedFace;

  // ui-review-r4 I3: the panels' reconnect refetch. The commands list and
  // settingsStatus re-fetch on snap.connection, but the tree caches key on
  // refreshKey (write-tool watcher only) and the viewer on [client,path,isDir]
  // — after a gave-up→重连 the panels kept rendering STALE pre-drop content
  // while the banner implied recovery. A reconnect's re-auth lands a
  // reset:true replay, which bumps historyEpoch (protocol.ts — verified), so
  // epoch moves are the reconnect signal (they also cover /clear and resume,
  // where a refetch is equally right: the workspace may have moved on). The
  // FIRST epoch change is the mount's own auth replay — the tree mounts
  // behind the settingsStatus gate and fetches fresh anyway, so only changes
  // AFTER that first one bump the refresh key.
  const epochWatch = useRef<{ at: number; changes: number } | null>(null);
  useEffect(() => {
    const w = epochWatch.current ?? (epochWatch.current = { at: view.historyEpoch, changes: 0 });
    if (w.at === view.historyEpoch) return;
    w.at = view.historyEpoch;
    w.changes += 1;
    if (w.changes > 1) bumpTreeRefresh();
  }, [view.historyEpoch]);

  return {
    sessionPanelsFace, schedRows, schedulesOpen, setSchedulesOpen, onSchedToggle, onSchedRemove, onSchedRun,
    branchFace, changesAgg, computerAgg, recap, recoveryLine, recoveryMorning, awaiting, agentModifiedFace, onClearAgentModified,
  };
}
