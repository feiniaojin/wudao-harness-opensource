// App — the wudao ui shell (full M43-B surface). Composition only; every
// rule lives in the mirror modules (protocol client, input machine, slash
// helpers, frontend-commands router). Layout: header, reconnect banner,
// conversation column (history + local notes + plan review + live area,
// tail-followed), the input area (steering-capable), the status bar, and
// the modal layer (permission ask, /resume picker, /clear confirm).
// 145 下弧③（三壳拆分）：App 回装配编排位——三面各归其壳（SimpleShell/
// BuddyShell/AdvancedShell），动作族/连接期接线/notify 缝/三投影/换面滚动
// 保序五族外提 use-app-*；共享 state 全留本层经 props 线程化（行为零变，
// DOM 逐字节同形——纯搬家纪律）。
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import type { SessionRow, SettingsStatus, UiClient } from "../protocol.js";
import { useUi } from "../use-ui.js";
// 多 driver 并发弧 C — 车道视图层（视图派生/按会话分键的视图状态/侧栏徽标
// 集/点击三路决策）+ 两个外提钩子（行数抵扣，行为零变）。
import { useLaneView, useSessionViews } from "../use-lane-view.js";
// P5 T5.3 外提：composer 草稿泊车族（App.tsx 瘦身弧，纯搬家）。
import { useComposerDrafts } from "../use-composer-drafts.js";
// P5 T5.3 外提：工作区双根族（App.tsx 瘦身弧，纯搬家）。
import { useWorkspaceRoots } from "../use-workspace-roots.js";
// P5 T5.3 续（F2）外提：IDE 面板几何族（App.tsx 瘦身弧，纯搬家）。
import { usePanelLayout } from "../use-panel-layout.js";
// P5 T5.3 续（F2）外提：模型/持久化小族（App.tsx 瘦身弧，纯搬家）。
import { useModelDefaults } from "../use-model-defaults.js";
// P5 T5.3 外提：泊车队列 + /btw 旁问族（App.tsx 瘦身弧，纯搬家）。
import { useSideLane } from "../use-side-lane.js";
import type { SlashCommandInfo } from "../slash.js";
// 145 下弧③：简洁面壳（simple 位外提——SimpleMode 的 props 线程化随迁）。
import { SimpleShell } from "./SimpleShell.js";
// 145 下弧③：Buddy 面壳（buddy 位外提——双栏 grid 与折叠纽随迁）。
import { BuddyShell } from "./BuddyShell.js";
// P5 T5.3 续（F2）外提：连接早退卡（App.tsx 瘦身弧，纯搬家）。
import { ConnectScreen } from "./ConnectScreen.js";
// P5 T5.3 续（F2）外提：共享会话列（App.tsx 瘦身弧，纯搬家）。
import { ChatColumn } from "./ChatColumn.js";
// P5 T5.3 续（F2）外提：高级模式三栏面（App.tsx 瘦身弧，纯搬家）。
import { AdvancedShell } from "./AdvancedShell.js";
// P5 T5.3 续（F2）外提：弹框/覆盖层层（App.tsx 瘦身弧，纯搬家）。
import { AppModals } from "./AppModals.js";
import { ShortcutsHelp, useShortcutsHelpKey } from "./ShortcutsHelp.js";
// 144 P4 §1 外提（App.tsx 行数抵扣，DOM 逐字节随迁）：无 Key 只读横幅 +
// 重连中次级条 + 重连放弃琥珀带。
import { AppBanners } from "./AppBanners.js";
// 144 P3 §2/§3 — 主面 toast 反馈层（与设置页共享 .app-toast 面）+ warn
// 失败族的「下一步」分类器。
import { ToastStack, nextStepFor, useToastStack } from "./ToastStack.js";
// P5 T5.3 续（F2）外提：顶栏（App.tsx 瘦身弧，纯搬家）。
import { TopBar } from "./TopBar.js";
import { Dashboard } from "./Dashboard.js";
// M79b §3: the history-image source — the deep, memoized HistoryItem tree
// resolves attachment refs through this context instead of threaded props.
import { AttachmentSource } from "./AttachmentImages.js";
import { usePointerInputMode } from "../use-pointer-input-mode.js";
// doc-138 — the App-held submitted-prompt history (the InputBox controlled
// pair's data side + the connect-time project-history seed's merge rule).
import { createInputHistory, type InputHistory } from "../input-state.js";
// 145 下弧③（三壳拆分）七族外提：notify 缝/连接期接线/三投影/动作族/
// 换面滚动保序/会话面装配/窗口 chrome（纯搬家，行为零变）。
import { useAppNotify } from "../use-app-notify.js";
import { useAppBoot } from "../use-app-boot.js";
import { useAppProjections } from "../use-app-projections.js";
import { useAppActions } from "../use-app-actions.js";
import { useFaceSwapScroll } from "../use-face-swap-scroll.js";
import { useAppSessionFace } from "../use-app-session-face.js";
import { useAppChrome } from "../use-app-chrome.js";
// ω99-312 (#456 second reopen): track the input context ourselves — the
// pointer stamp gates the focus ring off; any keydown restores it. See
// use-pointer-input-mode.ts for why both engine-side fixes (0.3.83's
// :not(:focus-visible), 0.3.86's deferred refocus) could not outwait
// WebKit's :focus-visible heuristic.
// 145 下弧③：设置页覆盖面/状态行面外提（纯搬家，行为零变——App 的两个
// 渲染面随三壳拆分一并外提，DOM 逐字节同形）。
import { AppSettingsFace } from "./AppSettingsFace.js";
import { AppStatusBar } from "./AppStatusBar.js";
import {
  LocalNote,
  nextComposerTip,
} from "./app-consts.js";
export { nextComposerTip, pathCharsWithHits, MAX_LOCAL_NOTICES, appendNotice, mergeLocalNotes, FileSearch } from "./app-consts.js";
export { SessionPicker } from "./app-panels.js";
import { NewChatConfirm } from "./app-panels.js";
export { NewChatConfirm };
export type { LocalNote } from "./app-consts.js";


// —— App 模块级常量/小函数族外提（re-export 门面 + 内部使用导入）——
export function App({ client }: { client: UiClient }): React.JSX.Element {
  const snap = useUi(client);
  const status = snap.status;
  // 多 driver 并发弧 C —— busy 从全局改 per-lane：主车道视图=既有 busy（老
  // server 恒此路，字节不变），副车道视图读 lanes 快照位。主车道自身的门
  //（收尾通知/settle 盯梢/parked 队列）用 mainBusy 不随视角漂移；视图状态按
  // 会话分键（A 车道的回执绝不落进 B 车道，recon §G1）。
  // 0.5.11 报障修（Buddy 模式切模型不生效）：撤「v1 边界——chips 读写主车
  // 道」。用户在副车道会话里聊天（提交带 sid），切换却打主驱动：切换落错
  // 车道、glm-code 配额报障复现。现在模型/强度 chips、/rename、/effort 全
  // 部跟视图车道读写；副车道快照无 model 块（老 server）时显示回落主车道
  //（旧显示），但提交寻址仍跟视图车道。
  const { view, setViewLane } = useLaneView(snap);
  // 2026-12-20 运行中切换会话弧：会话面字段一律走 view 源（use-lane-view
  // 的「看谁读谁」派生——车道视图读 lanes[sid] 直通字段，12-19 chip bug 的
  // 结构性关死；主车道视图与旧值逐字节等价）。
  const viewModel = view.model;
  const viewedSessionId = view.sessionId;
  const views = useSessionViews();
  const viewSlot = views.slot(view.key);
  const busy = view.busy;
  const mainBusy = status?.busy ?? false;
  const viewingMain = view.viewingMain;

  // The slash-command registry (the menu + /help data) — fetched from the
  // driver on every (re)connect (skills may have loaded since last time).
  const [commands, setCommands] = useState<readonly SlashCommandInfo[]>([]);
  // Ephemeral view-local notices (help text, mode receipts, feedback) —
  // they never enter the server history and a replay drops them. Each rides
  // a cursor (the history length at append) so the merge interleaves it at
  // its occurrence position instead of pinning it below later messages.
  // 弧 C：按会话分键（useSessionViews）——旧单数组 retired。
  const localNotes = viewSlot.notes;
  const [resumeRows, setResumeRows] = useState<readonly SessionRow[] | null>(null);
  /* 小精灵会话弧 — 选择器意图：resume（/resume 命令的既有面）| followup
   *（空态「从历史会话提问」的追问面——拣选走 fork 流）。同一份 rows/挂载
   * 点，两套文案两套 onPick 路由。 */
  const [resumeIntent, setResumeIntent] = useState<"resume" | "followup">("resume");
  const [clearPending, setClearPending] = useState(false);
  // M53 §1: an armed /edit — the driver's branch point is set; the original
  // text sits in the input for editing (nonce keys the buffer replacement).
  // 2026-12-20 隔离裁定（只有设置是全局的）：editDraft 是按会话组装态——armed
  // 时盖当前会话 key 印，只喂给同 key 的视图（A 的「改这段」草稿不串 B）。
  const viewKeyRef = useRef("");
  viewKeyRef.current = view.key;
  const [editDraftRaw, setEditDraftRaw] = useState<{ readonly text: string; readonly nonce: number; readonly key: string } | null>(null);
  const setEditDraft = useCallback((v: SetStateAction<{ readonly text: string; readonly nonce: number } | null>): void => {
    const k = viewKeyRef.current;
    setEditDraftRaw((prev) => {
      const cur = prev !== null && prev.key === k ? { text: prev.text, nonce: prev.nonce } : null;
      const val = typeof v === "function" ? (v as (p: { readonly text: string; readonly nonce: number } | null) => { readonly text: string; readonly nonce: number } | null)(cur) : v;
      return val === null ? null : { ...val, key: k };
    });
  }, []);
  const editDraft = editDraftRaw !== null && editDraftRaw.key === view.key && view.key !== ""
    ? { text: editDraftRaw.text, nonce: editDraftRaw.nonce }
    : null;
  // M63 §B: the settings page — a full-area view swap (chat + input hide;
  // header/banner/status bar stay).
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 145 下弧①：？ 键快捷键帮助层（三面共用；输入焦点/组合期/已有弹层时
  // 不触发，Esc/遮罩关闭——守卫纪律见 ShortcutsHelp.tsx）。
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openShortcuts = useCallback((): void => setShortcutsOpen(true), []);
  useShortcutsHelpKey(openShortcuts);
  // 139 — 探针仪表盘整页开关（settings-page 同款覆盖面）。
  const [dashboardOpen, setDashboardOpen] = useState(false);
  // M63 §C: the first-run wizard's gate — resolved ONCE from settingsStatus
  // (readiness join; a ready matrix never shows the wizard). "checking" until
  // the reply lands; a gate failure never blocks the app.
  const [wizardGate, setWizardGate] = useState<"checking" | "show" | "done">("checking");
  const [gateStatus, setGateStatus] = useState<SettingsStatus | null>(null);
  // M63 §D: the 简洁/高级 shell choice. Absent preference = ADVANCED — the
  // ui.defaultMode key is only written by an explicit pick or the first-run
  // wizard's completion, so existing users never flip to 简洁模式 unbidden.
  // M65-space §1: the topbar pill is gone — the settings page's 偏好 switch
  // is the only writer, so every settingsStatus reply re-applies the stored
  // preference (the next open picks it up).
  // M78-buddy §4: the pick is tri+1 — "buddy" (the two-panel 会话列表+对话
  // shell, spec §1) joins simple/advanced; null still resolves advanced.
  const [uiMode, setUiMode] = useState<"simple" | "buddy" | "advanced">("advanced");
  // R6 quickwin: this session's composer tip — picked ONCE per App mount
  // (the module cursor), stable for the session's every re-render.
  const [composerTip] = useState(nextComposerTip);
  // Final-review F5: once the theme button (IconTheme) is clicked in THIS tab, a (re)connecting
  // settingsStatus reply stops re-applying the persisted theme, so a flip
  // inside the first-fetch window survives the stale reply that was already
  // on the wire.
  const themeTouched = useRef(false);
  // ui-review-r4 I2: the accent twin of that guard — once a LOCAL accent pick
  // lands (the settings page's 外观 chips; set through onAccentPicked), a
  // stale settingsStatus reply must not stomp it back to the persisted
  // value. Same lifecycle as themeTouched: armed on the first local change,
  // never cleared.
  const accentTouched = useRef(false);
  const chatRef = useRef<HTMLDivElement>(null);
  // M75-ux3 §10: the + new-chat button's pending confirm.
  const [newChatPending, setNewChatPending] = useState(false);
  // M76-ux2 §3: the 📋 session picker 的行集/回收站行集在 use-session-panels.ts
  //（会话管理族——P5 T5.3 续外提）。
  // ω99-216: the changes panel's open flag (the chip's count comes from the
  // memoized aggregate below — no separate state, the chip IS the aggregate).
  const [changesOpen, setChangesOpen] = useState(false);
  // (ω99-219 #3 续) the computer-actions panel's open flag（计数同走聚合 memo）。
  const [computerOpen, setComputerOpen] = useState(false);
  // ω99-317（P5 T5.3 外提）——schedSessions（activeName 那一趟 sessions 读顺手
  // 存的全量行——会话名 join 用，零新增读节拍）随会话管理族外提
  // use-session-panels.ts。
  // M78-buddy §1: the Buddy sidebar's collapse flag 在 use-panel-layout.ts
  //（布局持久化族——savedLayout 单读缝）。

  // 144 P3 §2（反馈即时性）：带显式 variant 的调用另走主面 toast 栈
  //（.app-toasts——设置页 iter4 语义推广到主面；warn=失败/拒绝、ok=完成
  // 确认，info 不上屏——持久 note 语义零变，toast 是加法层）。
  const { toasts: appToasts, push: pushToast, dismiss: dismissToast, clear: clearToasts } = useToastStack();
  // 145 下弧③：notify 缝 + 视图代换清栈效应外提 use-app-notify.ts（纯搬家，
  // 行为零变——viewRef/viewsRef 两 ref 随族迁出）。
  const notify = useAppNotify({ client, view, views, pushToast, clearToasts });

  // P5 T5.3 续（F2）外提：IDE 面板几何族在 use-panel-layout.ts——tabs 标签带
  //（开/关/满逐出/drop 缝/Ctrl+W·Tab·1..9 短路）/三栏折叠/双栏宽度（拖·键盘·
  // 双击复位）/审查专注进出快照/布局持久化（v1 单键）/<900px/<700px 折叠效应/
  // Ctrl+P 调色板与 Ctrl+B/\\ 和弦（Cmd+, 开设置经 setSettingsOpen 缝回——
  // settingsOpen 是整页换壳位，归 App 所有）——解构名与渲染面原名一致，行为
  // 零变；treeRefresh 外部 bump（agent 写盯哨/重连重取）走 bumpTreeRefresh 缝、
  // 工作区根切换清空走 resetTabs 缝（onRootSwitched 同款回调缝范式）。
  const panelLayout = usePanelLayout({ notify, uiMode, setSettingsOpen });
  //（布局族的高级面消费（tabs 标签带/三栏折叠/宽度手势/FileTree 接线）随
  //   AdvancedShell 外提——App 只解构仍在本体消费的面：审查专注钮（topbar）、
  //   Ctrl+P 调色板（挂载）、buddy 折叠（buddy 分支）、mention 缝（ChatColumn
  //   挂载）、resetTabs（onRootSwitched）、bumpTreeRefresh（盯哨）、
  //   setLeftCollapsed（菜单 toggle-left）。）
  const {
    onHistoryOpenFile, resetTabs, setLeftCollapsed,
    reviewFocus, toggleReviewFocus, bumpTreeRefresh,
    mentionArm, onMentionApplied,
    searchOpen, setSearchOpen, getAllKnownPaths, onOpenPath,
    buddyCollapsed, setBuddyCollapsed,
  } = panelLayout;

  //（ω99-150 重命名/ω99-279 删除/ω99-283 恢复 三 op 车道 + sessionsEpoch 重读纪
  //   元 + ω99-255 sessionName 盯哨 + M85-final pet 刷新监听——随会话管理族外提
  //   use-session-panels.ts，行为零变。）

  // doc-138 — the submitted-prompt history lives HERE (not inside InputBox):
  // an ask/modal takeover, a session switch, or a mode swap each REMOUNTS the
  // composer, and a fresh mount reset the in-memory history every time (the
  // TUI's "held HERE not inside TextInput so it survives unmounts" precedent,
  // tui/app.tsx). Seeded from the server's project history at (re)connect —
  // the SAME <WUDAO_GLOBAL_HOME>/history.jsonl every web submit now appends
  // into server-side — so a reopened session recalls its earlier prompts.
  // mergeLoadedHistory merges UNDER whatever this mount already holds (a
  // submit that raced the fetch wins; a mid-recall pointer is never yanked).
  //（seed 效应随连接期接线族外提 use-app-boot.ts；状态本尊留此、声明在
  //   boot 钩子之前——setter 缝线程化进族。）
  // inputHistory 全局是 doc-138 的**产品特性**（项目级 prompt 历史：连接时
  // 从 promptHistory op 注入、跨会话共享——审计备注：合法全局面，非病灶）。
  const [inputHistory, setInputHistory] = useState<InputHistory>(createInputHistory);

  // 145 下弧③：连接期接线族外提 use-app-boot.ts（纯搬家，行为零变）——
  // slash 命令表拉取/出厂主题章/settingsStatus 双门（向导门 + 壳解析 + 主题
  // 三态重应用）/refreshGateStatus 就地重读缝/输入历史 seed/主题翻转钮。状态
  // 本尊留本层，经 setter 缝回写；效应声明序随原位（首上 wire 的 op[0] 恒为
  // listSlashCommands 的测试缝）。
  const { refreshGateStatus, onToggleTheme } = useAppBoot({
    client, connection: snap.connection, notify,
    setCommands, setGateStatus, setWizardGate, setUiMode, setInputHistory, themeTouched, accentTouched,
  });

  // P5 T5.3 续（F2）外提：模型/持久化小族在 use-model-defaults.ts——pickModel
  //（同 provider /model、跨 provider /provider——命令构造与提交随视图车道）+
  //「设为默认」双 footer（model.defaultModel 全局档 / providerEffortSavePayload
  // 的 FULL-echo 注册表绑定）+「最近使用」store 的快照驱动写点——解构名与
  // 渲染面原名一致，行为零变。
  const modelDefaults = useModelDefaults({
    client, notify, view, viewModel, gateStatus, refreshGateStatus,
  });


  // P5 T5.3 续（F2）外提：会话管理族在 use-session-panels.ts——📋 弹框行集/
  // 回收站行集 + sessionsEpoch 重读纪元（rename/delete/restore/sessionName 变化/
  // pet 刷新五触发者）+ activeName/heroRows/schedSessions 同一趟 sessions 读
  //（255 W2「零多余重读」钉）+ 选中/追问/空态双入口/清空/新对话六动作——解构名
  // 与渲染面原名一致，行为零变。缝：resumeRows/resumeIntent 状态留 App
  //（inputHidden 与 /resume 命令面），经 setResumeRows/setResumeIntent 回写；
  // heroLatest（sessionVM 派生，声明序在后的引用环）经 heroLatestRef latest-ref
  // 缝（dropTabRef idiom）；onFollowUp 的泊车草稿 seed 经 followUpSeedRef 缝
  //（useComposerDrafts 声明序在后——same latest-ref reason）。
  const heroLatestRef = useRef<{ readonly id: string } | null>(null);
  const followUpSeedRef = useRef<() => void>(() => {});
  // 145 下弧③：会话面装配族外提 use-app-session-face.ts（纯搬家，行为零变）
  // ——useSessionPanels/useSchedulesFace/useBranchFace/两聚合/useRecap/
  // useRecoveryBanner/useAwaitingSessions/useAgentModified/epochWatch 九族的
  // App 侧装配面；效应声明序随原位逐一保序（projections 纯 memo 无效应，
  // 声明序在族后安全）。heroLatestRef/followUpSeedRef 两 latest-ref 缝由本层
  // 创建、穿入两钩（projections/drafts 声明序在后的引用环）。
  const sessionFace = useAppSessionFace({
    client, notify, status, lanes: snap.lanes, connection: snap.connection,
    view, views, viewingMain, viewedSessionId, busy, setViewLane,
    setResumeRows, setResumeIntent, setEditDraft, bumpTreeRefresh,
    slot: viewSlot, mainHistoryEpoch: snap.historyEpoch, heroLatestRef, followUpSeedRef,
  });
  const {
    sessionPanelsFace,
    schedRows, schedulesOpen, setSchedulesOpen, onSchedToggle, onSchedRemove, onSchedRun,
    branchFace, changesAgg, computerAgg, recap, recoveryLine, recoveryMorning,
    awaiting, agentModifiedFace, onClearAgentModified,
  } = sessionFace;
  //（弹框层的会话面消费（开合读位/回收站行集/删恢复/清空路径）随 AppModals
  //   外提——App 只解构仍在本体消费的面：拣选器开缝（topbar/buddy）、行集
  //   （sessionVM）、activeName/heroRows/schedSessions、重命名/选中/追问/
  //   空态双入口/新对话（侧栏与 ChatColumn 挂载）。）
  const {
    setSessionPickerOpen, sessionRows,
    activeName, heroRows, schedSessions,
    onPickSession, onResumeLatest, onAskFromHistory,
  } = sessionPanelsFace;
  const { armFromTurn, onTurnTook } = branchFace;
  const awaitingNames = awaiting.names;

  //（ω99-218「最近使用」store 的读初始化 + 快照驱动写点效应——随模型/
  //   持久化小族外提 use-model-defaults.ts，行为零变。）

  // 145 下弧③：三投影族外提 use-app-projections.ts（纯搬家，行为零变）——
  // history 合并（localNotes 按光标交错）/composerVM/sessionVM 五派生 +
  // heroLatestRef 回填/runningEditPaths identity-ref。
  const { history, composerVM, sessionVM, heroLatest, runningEditPaths } = useAppProjections({
    view, localNotes, status, viewModel, activeName, sessionRows, heroRows, viewingMain, lanes: snap.lanes, heroLatestRef,
  });
  const sessionTitle = sessionVM.title;
  const toolsUsed = sessionVM.toolsUsed;
  const busySessionIds = sessionVM.busySessionIds;

  // ui-review-r2 I1: the parked-draft seed. The input area hides when an
  // ask / the resume picker / the clear confirm / the settings page takes
  // the surface (and every mode swap replaces the composer COMPONENT); on
  // each such transition the parked buffer (draftRef) re-arms through the
  // SAME draft seam /edit uses, so the text the user was typing survives
  // the interruption. TUI parity: a confirmed /clear does NOT drop the
  // parked draft — only a real submit ever consumes the buffer.
  const inputHidden = settingsOpen || view.pendingPermission !== null || resumeRows !== null || clearPending;
  // P5 T5.3 外提：草稿泊车族（buffer/图片轨/文件轨镜像 + 三对 seed 缝 +
  // 截图 mint + 本重武装效应）在 use-composer-drafts.ts——解构名与渲染面
  // 原名一致，行为零变。
  const drafts = useComposerDrafts({ notify, inputHidden, uiMode, sessionId: view.sessionId });
  const { draftRef, setSeedDraft } = drafts;

  // latest-ref 缝的回填（use-session-panels 的 onFollowUp 经此 seed 泊车草稿
  //——useComposerDrafts 声明序在 hook 后，dropTabRef idiom，行为零变）。
  followUpSeedRef.current = (): void => {
    setSeedDraft((cur) => ({ text: draftRef.current, nonce: (cur?.nonce ?? 0) + 1 }));
  };

  //（M74-ide §3 <900px/<700px 折叠效应 + ui-review-r3 P2 布局持久化 + 双栏拖宽/
  //   键盘微调/双击复位 + tabs 开/关/逐出/drop 缝 + Ctrl+W·Tab·1..9 + Ctrl+P/B/\\
  //   和弦——均随 IDE 面板几何族外提 use-panel-layout.ts，行为零变。）

  // 145 下弧③：换面滚动保序族外提 use-face-swap-scroll.ts（纯搬家，行为零
  // 变）——scrollSeed/滚动位镜像/共享列的 seamed 滚动包装/armFaceSwap/简洁
  // 面滚动位报告缝（reportScroll）。chatRef 本尊留此（ChatColumn 挂载位）。
  const { scrollSeed, onChatScroll, jumpToBottom, showJumpBottom, armFaceSwap, reportScroll } = useFaceSwapScroll({ chatRef });

  // ω99-312 (#456 second reopen): track the input context ourselves — the
  // pointer stamp gates the focus ring off; any keydown restores it. See
  // use-pointer-input-mode.ts for why both engine-side fixes (0.3.83's
  // :not(:focus-visible), 0.3.86's deferred refocus) could not outwait
  // WebKit's :focus-visible heuristic.
  usePointerInputMode();

  // 145 下弧③：动作族外提 use-app-actions.ts（纯搬家，行为零变）——onSubmit
  //（前端命令路由 + 纯文本/图片/文件三提交面 + 失败 rearm 种子缝）与十个薄
  // op handler。钩子位随原声明序（在 useSideLane 之前——旁问族消费 onSubmit
  // 的缝不变）。
  const actions = useAppActions({
    client, notify, commands, busy, resumeRows, composerVM, view,
    armFromTurn, onTurnTook,
    setResumeRows, setResumeIntent, setClearPending, setEditDraft, setSeedDraft,
  });
  const { onSubmit, onInterrupt, onErrorAction, onRecallSteer, onSteerNow, onDetachTool, onAnswerPermission, onAnswerAskUser, onShield, onPrefill, onDraftApplied, onCycleMode } = actions;

  // 会话流四修 Task6（spec §3.4 统一拍板）：本地泊车队列（原 P5 T5.3 外提的
  // App 缝——APP 级存活 + 一轮 idle 冲一条）整族退役。busy 提交直通
  // onSubmit——驱动侧服务端排队（Task4）持有消息，⏳ 气泡（Task5，史尾）
  // 是它唯一的展示面。

  // P5 T5.3 外提：/btw 旁问族（本地气泡 + 一键转正）在 use-side-lane.ts 的
  // useSideLane——解构名与渲染面原名一致，行为零变（弧 C：问正在看的会话）。
  const sideLane = useSideLane({ client, notify, sessionId: view.sessionId ?? undefined, onSubmit });

  // P5 T5.3 外提：工作区双根族（panelRoot/agentRoot/bootRoot 镜像 + 连接期
  // agentRootStatus 读 + settle 盯哨 + 切换/保持两答）在 use-workspace-roots.ts
  // ——解构名与渲染面原名一致，行为零变；旧根连带清理经 onRootSwitched 缝回。
  const workspaceRoots = useWorkspaceRoots({
    client,
    notify,
    connection: snap.connection,
    status,
    mainBusy,
    viewAgentRoot: view.agentRoot,
    viewSid: view.sid,
    onRootSwitched: useCallback((): void => {
      resetTabs(); // viewer tabs + the Ctrl+P index name OLD-root-relative paths
      onClearAgentModified(); // M76-ux2 §1: the marks name old-root paths
    }, [resetTabs, onClearAgentModified]),
  });
  const { agentRoot } = workspaceRoots;

  // 145 下弧③：窗口 chrome 接线族外提 use-app-chrome.ts（纯搬家，行为零变）
  // ——document.title 静态章/agent-finish 通知装配位/菜单栏 wudao:menu-action
  // 事件桥（title → finish-notify → menu 原序相邻保序）。
  useAppChrome({
    mainBusy, sessionId: status?.sessionId ?? null,
    setNewChatPending, setSettingsOpen, setLeftCollapsed, onToggleTheme,
  });

  // T9 墨线: the run badge — the session's footprint as StatusBar reads it
  // (the same DriverStatus snapshot; ctx is the signal that gates the whole
  // segment, its omission convention included: no ctx reading → no badge, a
  // null node — never an empty span). The tools figure is the DISTINCT tool
  // names the session has used (a repeated read_file is still one tool).
  // ω99-298 (I7): the badge no longer repeats the ctx tail — the statusline's
  // seg-ctx is the strictly richer single home (window + ⚠ + hover breakdown);
  // ctx stays as the badge's liveness GATE, not its content.
  const tbRun =
    status !== null && status.ctxTokens !== null && status.ctxTokens.used !== null ? (
      <>
        <span className="ok">✓</span>
        {` ${toolsUsed} tools`}
      </>
    ) : null;

  //（多 driver 弧 C 的 onPickSession 三路视图切换 + 小精灵会话弧的 onFollowUp/
  //   空态双入口（onResumeLatest/onAskFromHistory）+ ui-review-r2 C1 的统一
  //   performClear + ω99-276 的 onNewChat 直通——随会话管理族外提
  //   use-session-panels.ts，行为零变。）


  // M79b §3: the history-image resolve source — memoized on the two inputs
  // the generation guard cares about (client identity, session id); a status
  // frame that changes neither keeps the identity, so memoized rows bail.
  // Declared BEFORE the disconnect early-return below (hook count must not
  // depend on the connection state).
  // 弧 C：分键到正在看的会话（车道历史也是按会话成像）。
  const attachmentSource = useMemo(
    () => ({ client, sessionId: view.sessionId ?? "" }),
    [client, view.sessionId],
  );

  // P5 T5.3 续（F2）外提：连接早退卡在 ConnectScreen.tsx（纯搬家，行为零变
  //——statecover A4 的 token 语言重设计面原样，props 线程化 state/lastClose）。
  // 146 弧 B：onReconnect 线程化既有重连缝（client.reconnect()——gave-up
  // 横幅重连钮的同一条路），auth-failed 的主钮「重新连接」由此进。
  if (snap.connection !== "connected" && snap.connection !== "reconnecting" && snap.connection !== "gave-up") {
    return <ConnectScreen state={snap.connection} lastClose={snap.lastClose} onReconnect={() => client.reconnect()} />;
  }

  const ask = view.pendingPermission;
  const connected = snap.connection === "connected";

  // M78-buddy §3: the conversation column — the advanced shell's chat cell,
  // extracted so the Buddy 模式 right panel renders the SAME stack (spec §3:
  // HistoryList + InputBox; the IDE panels are what buddy drops, not the
  // chat). One element, two render sites, never both mounted at once.
  const chatColumn = (
    <ChatColumn
      client={client} notify={notify} status={status} view={view}
      gateStatus={gateStatus} viewModel={viewModel} composerVM={composerVM}
      recap={recap} history={history} awaitingNames={awaitingNames}
      heroLatest={heroLatest} runningEditPaths={runningEditPaths}
      branchFace={branchFace}
      drafts={drafts}
      jump={{ onScroll: onChatScroll, jump: jumpToBottom, show: showJumpBottom }}
      roots={workspaceRoots}
      sideLane={sideLane}
      modelDefaults={modelDefaults}
      chatRef={chatRef} busy={busy} onSubmit={onSubmit} onInterrupt={onInterrupt}
      onShield={onShield} onCycleMode={onCycleMode} onDraftApplied={onDraftApplied}
      onMentionApplied={onMentionApplied} onHistoryOpenFile={onHistoryOpenFile}
      onErrorAction={onErrorAction} onRecallSteer={onRecallSteer} onSteerNow={onSteerNow} onDetachTool={onDetachTool}
      onPickSession={onPickSession} onResumeLatest={onResumeLatest} onAskFromHistory={onAskFromHistory}
      recoveryMorning={recoveryMorning} recoveryLine={recoveryLine} commands={commands}
      connected={connected} composerTip={composerTip} uiMode={uiMode} editDraft={editDraft}
      mentionArm={mentionArm} resumeRows={resumeRows} clearPending={clearPending}
      refreshGateStatus={refreshGateStatus}
      inputHistory={inputHistory} onInputHistory={setInputHistory}
    />
  );

  return (
    <AttachmentSource.Provider value={attachmentSource}>
    {/* 144 P4 §3（密度分层）：根属性声明本面密度档——简洁/Buddy=舒展
        档（阅读面：控件 32/顶栏 38/侧栏行 36/正文行高 1.85），advanced
        =IDE 档（缺省 token 值，不覆写）。token 消费点零改动换档。 */}
    <div className="app" data-density={uiMode === "advanced" ? "ide" : "roomy"}>
      {/* P5 T5.3 续（F2）外提：T9 墨线的 34px 顶栏在 TopBar.tsx——纯搬家，行为
          零变（会话名/运行徽章/入口钮族/窗口拖拽面；props 线程化）。 */}
      <TopBar
        sessionTitle={sessionTitle} tbRun={tbRun} uiMode={uiMode} busy={busy}
        notify={notify} view={view} setNewChatPending={setNewChatPending}
        changesAgg={changesAgg} setChangesOpen={setChangesOpen}
        computerAgg={computerAgg} setComputerOpen={setComputerOpen}
        schedRows={schedRows} setSchedulesOpen={setSchedulesOpen}
        setSessionPickerOpen={setSessionPickerOpen}
        reviewFocus={reviewFocus} toggleReviewFocus={toggleReviewFocus}
        onToggleTheme={onToggleTheme} setDashboardOpen={setDashboardOpen}
        setSettingsOpen={setSettingsOpen}
      />
      {/* 144 P4 §1 外提：无 Key 只读横幅 + 断线重连/放弃双横幅在
          AppBanners.tsx（DOM 逐字节随迁，行为零变）。 */}
      <AppBanners
        wizardGate={wizardGate}
        gateStatus={gateStatus}
        setWizardGate={setWizardGate}
        connection={snap.connection}
        lastClose={snap.lastClose}
        reconnectAttempt={snap.reconnectAttempt}
        client={client}
      />
      {/* 139 — 探针仪表盘：整页覆盖（settings 同位；关页即停探针流）。 */}
      {dashboardOpen ? (
        <Dashboard client={client} status={status} connected={connected} onClose={() => setDashboardOpen(false)} />
      ) : null}
      {settingsOpen ? (
        // 145 下弧③：设置页覆盖面外提 AppSettingsFace.tsx（纯搬家，行为零变
        // ——SettingsPage 的 props 线程化 + 关页重读/就地换面/accent 卫兵三
        // inline 缝随迁，JSX 逐字节同形）。
        <AppSettingsFace
          client={client}
          status={status}
          pendingAsk={ask !== null}
          setSettingsOpen={setSettingsOpen}
          gateStatus={gateStatus}
          setGateStatus={setGateStatus}
          refreshGateStatus={refreshGateStatus}
          armFaceSwap={armFaceSwap}
          setUiMode={setUiMode}
          notify={notify}
          accentTouched={accentTouched}
        />
      ) : uiMode === "simple" ? (
        // 145 下弧③：简洁面壳外提 SimpleShell.tsx（纯搬家，行为零变——
        // SimpleMode 的 props 线程化 + simpleStatus 车道视图派生随迁；
        // JSX 逐字节同形）。
        <SimpleShell
          client={client} status={status} view={view} history={history}
          connected={connected} commands={commands}
          actions={actions} notify={notify} drafts={drafts} editDraft={editDraft}
          sideLane={sideLane} modelDefaults={modelDefaults} roots={workspaceRoots}
          composerVM={composerVM} viewModel={viewModel} gateStatus={gateStatus}
          refreshGateStatus={refreshGateStatus}
          inputHistory={inputHistory} setInputHistory={setInputHistory}
          onHistoryOpenFile={onHistoryOpenFile}
          armFaceSwap={armFaceSwap} setUiMode={setUiMode}
          scrollSeed={scrollSeed} onScrollReport={reportScroll}
        />
      ) : uiMode === "buddy" ? (
        // 145 下弧③：Buddy 面壳外提 BuddyShell.tsx（纯搬家，行为零变——
        // 260px 会话列表 + 1fr 对话的双栏 grid、折叠纽、开搜索 busy 门随迁；
        // JSX 逐字节同形）。
        <BuddyShell
          client={client} view={view} busy={busy} notify={notify}
          sessionPanels={sessionPanelsFace} awaiting={awaiting}
          busySessionIds={busySessionIds}
          buddyCollapsed={buddyCollapsed} setBuddyCollapsed={setBuddyCollapsed}
          chatColumn={chatColumn}
        />
      ) : (
        <AdvancedShell
          client={client}
          wizardGate={wizardGate}
          view={view}
          layout={panelLayout}
          roots={workspaceRoots}
          modified={agentModifiedFace}
          onPrefill={onPrefill}
          chatColumn={chatColumn}
        />
      )}
      {/* 145 下弧③：状态行面外提 AppStatusBar.tsx（纯搬家，行为零变——
          TOPBAR_CHROME.statusBar 条件入面矩阵与 ω99-224 buddy 变体的工作区
          信任锚随迁，DOM 逐字节同形）。 */}
      <AppStatusBar
        client={client}
        status={status}
        connected={connected}
        uiMode={uiMode}
        sessionName={activeName}
        agentRoot={agentRoot}
      />
      {/* ui-review-r2 P3: the ONE polite live region — the latest notice +
          the turn phase, so streaming phase changes and notify() receipts
          reach screen readers (visually hidden; the visual surfaces stay
          where they are). */}
      <div className="sr-only" aria-live="polite" role="status">
        {`${busy ? "生成中…" : "空闲"}${
          localNotes.length > 0 ? ` · ${(localNotes[localNotes.length - 1] as LocalNote).text}` : ""
        }`}
      </div>
      {/* P5 T5.3 续（F2）外提：弹框/覆盖层层（palette/📋 拣选器/三聚合面板/
          resume 拣选器/双确认/首跑向导）在 AppModals.tsx——纯搬家，行为零变。 */}
      <AppModals
        client={client} notify={notify} status={status} view={view}
        gateStatus={gateStatus} refreshGateStatus={refreshGateStatus}
        sessionPanels={sessionPanelsFace}
        schedules={{ rows: schedRows, open: schedulesOpen, setOpen: setSchedulesOpen, onToggle: onSchedToggle, onRemove: onSchedRemove, onRun: onSchedRun }}
        schedSessions={schedSessions}
        searchOpen={searchOpen} setSearchOpen={setSearchOpen}
        getAllKnownPaths={getAllKnownPaths} onOpenPath={onOpenPath}
        changesOpen={changesOpen} setChangesOpen={setChangesOpen} changesAgg={changesAgg}
        computerOpen={computerOpen} setComputerOpen={setComputerOpen} computerAgg={computerAgg}
        resumeRows={resumeRows} setResumeRows={setResumeRows}
        resumeIntent={resumeIntent} setResumeIntent={setResumeIntent}
        clearPending={clearPending} setClearPending={setClearPending}
        newChatPending={newChatPending} setNewChatPending={setNewChatPending}
        wizardGate={wizardGate} setWizardGate={setWizardGate}
      />
      {/* 145 下弧①：？ 键快捷键帮助层——AppModals 之后同层挂载（同
          var(--z-modal) 档，后渲染者盖上）；内容=shortcut-registry 单一
          数据源。 */}
      {shortcutsOpen ? <ShortcutsHelp onClose={() => setShortcutsOpen(false)} /> : null}
      {/* 144 P3 §2 — the main-surface toast stack：三面共享（挂 AppModals
          之后同层），warn 失败族带「下一步」行（§3）。info 不上屏——持久
          note 是对话流语义，toast 只接瞬态操作反馈。 */}
      <ToastStack toasts={appToasts} dismiss={dismissToast} hintFor={nextStepFor} />
    </div>
    </AttachmentSource.Provider>
  );
}
