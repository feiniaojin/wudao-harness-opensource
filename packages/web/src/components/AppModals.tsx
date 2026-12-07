// P5 T5.3 续（F2）外提：弹框/覆盖层层（App.tsx 瘦身弧，纯搬家：Ctrl+P 调色
// 板、📋 会话拣选器（含回收站）、改动/电脑操作/定时三聚合面板、resume 拣选
// 器、清空/新对话双确认、首跑向导——JSX 原样迁出，行为零变；内部相对次序
// 原样，App 渲染树在 StatusBar 与 sr-only live region 之后挂 <AppModals/>）。
// Props 走「hook 结果整传 + 组件内解构」：sessionPanels（use-session-panels
// 全量）/schedules（use-schedules-face 全量）两整对象——JSX 逐字节同形。
import type { Dispatch, SetStateAction } from "react";
import type { DriverStatus, SessionRow, SettingsStatus, UiClient } from "../protocol.js";
import type { LaneView } from "../use-lane-view.js";
import type { useSessionPanels } from "../use-session-panels.js";
import type { useSchedulesFace } from "../use-schedules.js";
import { FileSearch } from "./app-consts.js";
import { SessionPicker, NewChatConfirm } from "./app-panels.js";
import { ClearConfirm } from "./ClearConfirm.js";
import { ResumePicker } from "./ResumePicker.js";
import { Wizard } from "./Wizard.js";
import { ChangesPanel, aggregateSessionChanges } from "./ChangesPanel.js";
import { ComputerActionsPanel, aggregateComputerActions } from "./ComputerActionsPanel.js";
import { SchedulesPanel, schedulesPanelModel } from "./SchedulesPanel.js";

/** The app's modal/overlay layer（palette/picker/panels/confirm twins/wizard）. */
export function AppModals(props: {
  readonly client: UiClient;
  readonly notify: (text: string) => void;
  readonly status: DriverStatus | null;
  readonly view: LaneView;
  readonly gateStatus: SettingsStatus | null;
  readonly refreshGateStatus: () => void;
  readonly sessionPanels: ReturnType<typeof useSessionPanels>;
  readonly schedules: ReturnType<typeof useSchedulesFace>;
  readonly schedSessions: readonly SessionRow[] | null;
  readonly searchOpen: boolean;
  readonly setSearchOpen: Dispatch<SetStateAction<boolean>>;
  readonly getAllKnownPaths: () => readonly string[];
  readonly onOpenPath: (path: string) => void;
  readonly changesOpen: boolean;
  readonly setChangesOpen: Dispatch<SetStateAction<boolean>>;
  readonly changesAgg: ReturnType<typeof aggregateSessionChanges>;
  readonly computerOpen: boolean;
  readonly setComputerOpen: Dispatch<SetStateAction<boolean>>;
  readonly computerAgg: ReturnType<typeof aggregateComputerActions>;
  readonly resumeRows: readonly SessionRow[] | null;
  readonly setResumeRows: Dispatch<SetStateAction<readonly SessionRow[] | null>>;
  readonly resumeIntent: "resume" | "followup";
  readonly setResumeIntent: Dispatch<SetStateAction<"resume" | "followup">>;
  readonly clearPending: boolean;
  readonly setClearPending: Dispatch<SetStateAction<boolean>>;
  readonly newChatPending: boolean;
  readonly setNewChatPending: Dispatch<SetStateAction<boolean>>;
  readonly wizardGate: "checking" | "show" | "done";
  readonly setWizardGate: Dispatch<SetStateAction<"checking" | "show" | "done">>;
}): React.JSX.Element | null {
  const {
    client, notify, status, view, gateStatus, refreshGateStatus, sessionPanels,
    schedules, schedSessions, searchOpen, setSearchOpen, getAllKnownPaths, onOpenPath,
    changesOpen, setChangesOpen, changesAgg, computerOpen, setComputerOpen, computerAgg,
    resumeRows, setResumeRows, resumeIntent, setResumeIntent, clearPending,
    setClearPending, newChatPending, setNewChatPending, wizardGate, setWizardGate,
  } = props;
  const {
    sessionPickerOpen, setSessionPickerOpen, sessionRows, trashRows,
    onPickSession, onDeleteSession, onRestoreSession, onFollowUp, performClear,
  } = sessionPanels;
  const { rows: schedRows, open: schedulesOpen, setOpen: setSchedulesOpen, onToggle: onSchedToggle, onRemove: onSchedRemove, onRun: onSchedRun } = schedules;
  return (
    <>
  {/* M75-ux3 §6: the Ctrl+P palette — above every other layer except
   *  the wizard; shell-agnostic (a 简洁 user simply has an empty index
   *  until the round's later tasks bring the panels there). */}
  {searchOpen ? (
    <FileSearch getAllKnownPaths={getAllKnownPaths} onOpenPath={onOpenPath} onClose={() => setSearchOpen(false)} />
  ) : null}
  {/* M76-ux2 §3: the 📋 picker — the same layer as the Ctrl+P palette;
   *  a pick closes and rides the /resume picker's EXISTING onPickSession
   *  (client.resume + the not-found notice path). */}
  {sessionPickerOpen ? (
    <SessionPicker
      rows={sessionRows}
      onPick={(id) => {
        setSessionPickerOpen(false);
        onPickSession(id);
      }}
      onClose={() => setSessionPickerOpen(false)}
      onSearch={(q) => client.sessionSearch(q)}
      activeId={view.sessionId}
      onDelete={onDeleteSession}
      trashRows={trashRows}
      onRestore={onRestoreSession}
    />
  ) : null}
  {/* ω99-216: the changes panel — the chip's overlay（Esc/关闭收起；
   *  agg 是活引用——面板开着时新一轮收据落地下次渲染即进面板）。
   *  ω99-314: onRevert——面板内确认后发 fileRevert op，回执（成功/拒答
   *  皆然）走 notify 收据面；刷新随 history 通道自然过境（agg 是活引
   *  用）。 */}
  {changesOpen ? (
    <ChangesPanel
      agg={changesAgg}
      onClose={() => setChangesOpen(false)}
      onRevert={(path, sha) => {
        void client.fileRevert(path, sha).then(
          (r) => notify(r.message),
          (err) => notify(`恢复没成功：${err instanceof Error ? err.message : String(err)}`),
        );
      }}
    />
  ) : null}
  {/* (ω99-219 #3 续) the computer-actions panel — the chip's overlay
   *  （Esc/关闭收起；agg 是活引用——面板开着时新一步落下即进面板）。 */}
  {computerOpen ? <ComputerActionsPanel agg={computerAgg} onClose={() => setComputerOpen(false)} /> : null}
  {/* ω99-317: the schedules panel — the chip's overlay（Esc/关闭收起）。
   *  行模型经 schedulesPanelModel 聚合（状态徽标/下次/上次/会话名 join）；
   *  三动作 op 与回执走 App 缝（onToggle/onRemove/onRun——回执 notify +
   *  纪元重读，面板开着时行内状态即时翻新）。 */}
  {schedulesOpen && schedRows !== null ? (
    <SchedulesPanel
      rows={schedulesPanelModel(schedRows, schedSessions)}
      onClose={() => setSchedulesOpen(false)}
      onToggle={onSchedToggle}
      onRemove={onSchedRemove}
      onRun={onSchedRun}
    />
  ) : null}
  {/* M65-space: the mode toggle lives in the settings page (偏好段).
      ui-review-r2 I8: the live apply point EXISTS now — SettingsPage's
      onModeApplied flips uiMode on the write's success (the theme
      toggle's optimistic pattern, minus the optimism: the flip waits
      for the persisted reply). */}
  {resumeRows !== null ? (
    /* 小精灵会话弧 — 同一挂载点两套意图：resume（/resume 命令）走既有
       onPickSession；followup（空态「从历史会话提问」）走 onFollowUp 的
       fork 流（选中的会话开副本继续问）。取消复位意图（下次 /resume 面
       恒为恢复语）。 */
    <ResumePicker
      rows={resumeRows}
      intent={resumeIntent}
      onPick={resumeIntent === "followup" ? onFollowUp : onPickSession}
      onCancel={() => {
        setResumeRows(null);
        setResumeIntent("resume");
      }}
    />
  ) : null}
  {/* ui-review-r2 C1: both confirms ride the SAME performClear — the
      typed /clear and the + button are one path now. */}
  {clearPending ? (
    <ClearConfirm
      onChoose={(yes) => {
        setClearPending(false);
        if (yes) performClear();
        else notify("(已取消清空)");
      }}
    />
  ) : null}
  {/* M75-ux3 §10: the + button's confirm — a 确认 rides performClear
   *  (C1: the unified /clear path); failures surface as a notice, not a
   *  silent drop. */}
  {newChatPending ? (
    <NewChatConfirm
      onChoose={(yes) => {
        setNewChatPending(false);
        if (yes) performClear();
      }}
    />
  ) : null}
  {/* M63 §C: the first-run wizard — a full-viewport takeover above every
   *  other layer; mounted only when the gate said not-ready + unseen. */}
  {wizardGate === "show" && gateStatus !== null ? (
    <Wizard
      client={client}
      status={status}
      settings={gateStatus}
      onDone={() => {
        setWizardGate("done");
        refreshGateStatus();
      }}
    />
      ) : null}
    </>
  );
}
