// App — the wudao ui shell (full M43-B surface). Composition only; every
// rule lives in the mirror modules (protocol client, input machine, slash
// helpers, frontend-commands router). Layout: header, reconnect banner,
// conversation column (history + local notes + plan review + live area,
// tail-followed), the input area (steering-capable), the status bar, and
// the modal layer (permission ask, /resume picker, /clear confirm).
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { HistoryEntry, SessionRow, SessionSearchHit, SettingsStatus, UiClient, ImageAttachmentRefWire, FileBlockWire } from "../protocol.js";
// 弧 δ — the busy-row detach op handler (module-level).
import { makeDetachHandler } from "../detach-op.js";
// M64-visual §4: the theme/accent channel — applyTheme/readTheme (Task 1) +
// the accent twin; the ui.theme/ui.accent settings keys persist the pick.
import { applyAccent, applyTheme, readAccent, readTheme, type ThemeName } from "../theme.js";
// 144 P4 §1：matrixReady 随横幅族外提 AppBanners（此间只留向导门判定）。
import { wizardShouldShow } from "../wizard.js";
import { useUi } from "../use-ui.js";
// 多 driver 并发弧 C — 车道视图层（视图派生/按会话分键的视图状态/侧栏徽标
// 集/点击三路决策）+ 两个外提钩子（行数抵扣，行为零变）。
import { useLaneView, useSessionViews } from "../use-lane-view.js";
// ω99-317（P5 T5.3 外提）：定时任务面板状态族（App.tsx 瘦身弧，纯搬家）。
import { useSchedulesFace } from "../use-schedules.js";
// P5 T5.3 外提：composer 草稿泊车族（App.tsx 瘦身弧，纯搬家）。
import { useComposerDrafts } from "../use-composer-drafts.js";
// P5 T5.3 外提：岔开/分支面（App.tsx 瘦身弧，纯搬家）。
import { useBranchFace } from "../use-branch-face.js";
// P5 T5.3 外提：工作区双根族（App.tsx 瘦身弧，纯搬家）。
import { useWorkspaceRoots } from "../use-workspace-roots.js";
// P5 T5.3 续（F2）外提：IDE 面板几何族（App.tsx 瘦身弧，纯搬家）。
import { usePanelLayout } from "../use-panel-layout.js";
// P5 T5.3 续（F2）外提：会话管理族（App.tsx 瘦身弧，纯搬家）。
import { useSessionPanels } from "../use-session-panels.js";
// P5 T5.3 续（F2）外提：模型/持久化小族（App.tsx 瘦身弧，纯搬家）。
import { useModelDefaults } from "../use-model-defaults.js";
// P5 T5.3 续（F2）外提：agent-modified 盯哨族（App.tsx 瘦身弧，纯搬家）。
import { useAgentModified } from "../use-agent-modified.js";
// P5 T5.3 外提：泊车队列 + /btw 旁问族（App.tsx 瘦身弧，纯搬家）。
import { useSideLane } from "../use-side-lane.js";
// P5 T5.3 接线：会话面五派生收敛 engine/viewmodel 投影器（客户端本地投影）。
import { projectComposerView, projectSessionView } from "@wudao-org/engine/viewmodel";
import { useFinishNotify } from "../use-finish-notify.js";
import { useAwaitingSessions } from "../use-awaiting-sessions.js";
// ω99-213: #4 — the away-recap trigger + banner card (chat-top, no modal).
import { useRecap } from "../use-recap.js";
// ω99-242: #10 — the recovered session's reconciliation line (chat-top under
// the recap banner): 已验证完成 X / 待续 Y，counted server-side, zero fabrication.
import { useRecoveryBanner } from "./RecoveryBanner.js";
// (ω99-218 #4 续) the model selector's 「最近使用」 per-viewer store——state
// 与快照驱动写点随模型/持久化小族外提 use-model-defaults.ts。
import type { SlashCommandInfo } from "../slash.js";
import { formatSlashHelp } from "../slash.js";
import { parseFrontendCommand } from "../frontend-commands.js";
import { buildPathIndexAsync, searchPathIndex, type AsyncPathIndexBuild } from "../file-fuzzy.js";
// ω99-260: the boot pending-memory card (the review gate's desktop handle).
import { StatusBar } from "./StatusBar.js";
// ω99-316 (/btw 侧问): the「顺便问」lane — marked bubbles above the composer
// (never part of the transcript's run structure) + the promote formatter.
// workspace-ux B3: the agent-root confirm card (a pick's follow-up ask).
// M63 §B: the settings page (provider cards / credentials / preferences).
import { SettingsPage } from "./SettingsPage.js";
// M63 §C: the first-run wizard (full-viewport takeover when nothing is ready).
// M63 §D: the 简洁模式 shell — same driver state, novice projection.
import { SimpleMode } from "./SimpleMode.js";
// P5 T5.3 续（F2）外提：连接早退卡（App.tsx 瘦身弧，纯搬家）。
import { ConnectScreen } from "./ConnectScreen.js";
// P5 T5.3 续（F2）外提：共享会话列（App.tsx 瘦身弧，纯搬家）。
import { ChatColumn } from "./ChatColumn.js";
// P5 T5.3 续（F2）外提：高级模式三栏面（App.tsx 瘦身弧，纯搬家）。
import { AdvancedShell } from "./AdvancedShell.js";
// P5 T5.3 续（F2）外提：弹框/覆盖层层（App.tsx 瘦身弧，纯搬家）。
import { AppModals } from "./AppModals.js";
// 144 P4 §1 外提（App.tsx 行数抵扣，DOM 逐字节随迁）：无 Key 只读横幅 +
// 重连中次级条 + 重连放弃琥珀带。
import { AppBanners } from "./AppBanners.js";
// 144 P3 §2/§3 — 主面 toast 反馈层（与设置页共享 .app-toast 面）+ warn
// 失败族的「下一步」分类器。
import { ToastStack, nextStepFor, useToastStack } from "./ToastStack.js";
// P5 T5.3 续（F2）外提：顶栏（App.tsx 瘦身弧，纯搬家）。
import { TopBar, TOPBAR_CHROME } from "./TopBar.js";
import { Dashboard } from "./Dashboard.js";
import type { ShieldMode } from "./ShieldSelector.js";
// M74-ide §3: the advanced shell's data panels — the lazy file tree (left)
// and the read-only viewer (center). The structural FileOpsClient port means
// the UiClient satisfies both with zero adapter code.
// M78-buddy §2: the Buddy 模式 left panel — the sessions op's rows as a
// switchable conversation list (structural SessionsClient port).
// ω99-178: #1 — 弹框行改吃侧栏的可读标题三函数（name → firstUser 16 字梯
// → id8 兜底）与日期分组，两处历史入口同一套词表。
// （ω99-251 的点名标题梯子 import 已随 use-awaiting-sessions 外提。）
import { SessionSidebar, sessionTitle as sessionRowTitle, sessionTitleTip, sessionGroup } from "./SessionSidebar.js";
// ω99-216: #4 — 会话改动面板：携带 changes 轻摘要的净变更收据聚成一处
// 总览（chip 计数=去重文件数、点击开 overlay 面板）。聚合纯函数与组件同
// 住 ChangesPanel（面板是纯展示层）。数据只在 UI 历史里——与模型上下文
// 无关，M24 前缀缓存零影响。
import { aggregateSessionChanges } from "./ChangesPanel.js";
// ω99-219: #3 — 电脑操作回望面板：电脑操作工具的 tool 条目聚成会话级回望
// （chip 计数=总步数、点击开 overlay 面板）。聚合纯函数与组件同住
// ComputerActionsPanel（面板是纯展示层）。数据源是消息面 tool 条目
// （resume 重建即回）——只读渲染，与模型上下文无关，M24 零影响。
import { aggregateComputerActions } from "./ComputerActionsPanel.js";
// ω99-317 — 定时任务管理面板：「定时 N」chip 的行快照聚成看/停/试跑闭环
// （0.3.89 发了 313 调度引擎，本弧补管理面）。聚合纯函数与组件同住
// SchedulesPanel（面板是纯展示层——动作 op 与回执在 App 缝）。数据源是
// .wudao 调度存储的读面 op——只读渲染，与模型上下文无关。
import { schedulesPanelModel } from "./SchedulesPanel.js";
// ui-review-r1: I1 focus return, I5 the shared empty hero, P3 the topbar /
// tab-strip icon glyphs.
import { useFocusReturn } from "../use-focus-return.js";
// M79b §3: the history-image source — the deep, memoized HistoryItem tree
// resolves attachment refs through this context instead of threaded props.
import { AttachmentSource } from "./AttachmentImages.js";
import type { ComposerImageDraft, ComposerImageInput, ComposerFileDraft, ComposerFileInput } from "../attachments.js";
// r5 P4: the attachmentSend failure notices' Chinese admission mapping.
import { attachmentSendErrorText, fileSendErrorText } from "../attachments.js";
// ui-review-r2 P5: the formerly-dead glyphs find their slots — IconPlus (the
// + new-chat), IconClose (the tab ×), IconFileText (a file tab's glyph,
// IconFolder's twin for dir tabs).
// workspace-ux A2: the ONE seam for desktop-plugin calls (directory dialog /
// finish notification / window drag) — no caller hand-rolls a `__TAURI__`
// optional-chain again; an absent or throwing bridge reads as null/false.
// M85-final I-1 — 小精灵归档轮换的会话列表刷新信号（pet 刷新监听随会话
// 管理族外提 use-session-panels.ts；常量住 pet-frame.ts——wire contract 之家）。
// ω99-151: IME 组合期键盘守卫的 A 层（纯函数）——两个 picker 的 onKeyDown
// 顶置接线（组合确认=误开文件/误切会话）。
import { imeEnd, imeStart, imeSwallows, type ImeGuardState } from "./ime-guard.js";
import { useJumpBottom, type ChatScrollSeed } from "../use-jump-bottom.js";
import { usePointerInputMode } from "../use-pointer-input-mode.js";
// doc-138 — the App-held submitted-prompt history (the InputBox controlled
// pair's data side + the connect-time project-history seed's merge rule).
import { createInputHistory, mergeLoadedHistory, type InputHistory } from "../input-state.js";

import {
  BUDDY_SIDE_W,
  COMPOSER_TIPS,
  FALLBACK_FRONTEND_NOTE,
  LocalNote,
  MAX_LOCAL_NOTICES,
  NOTICE_FOLD_RE,
  SEARCH_MATCHED_CAP,
  SEARCH_RESULTS_CAP,
  appendNotice,
  composerTipCursor,
  mergeLocalNotes,
  modeReceipt,
  nextComposerTip,
  pathCharsWithHits,
  pathName,
} from "./app-consts.js";
import {
  SESSION_PICKER_CAP,
  SessionConfirmActions,
  SessionDelButton,
  SessionPicker,
  highlightSnippet,
  providerCardLabel,
  relTime,
  searchHitRow,
  sessionPreview,
} from "./app-panels.js";
export { nextComposerTip, pathCharsWithHits, MAX_LOCAL_NOTICES, appendNotice, mergeLocalNotes, FileSearch } from "./app-consts.js";
export { SessionPicker } from "./app-panels.js";
import { NewChatConfirm } from "./app-panels.js";
import type { NoticeVariant, NotifyOptions } from "../notice-variant.js";
export { NewChatConfirm };
export type { LocalNote } from "./app-consts.js";


// —— App 模块级常量/小函数族外提（re-export 门面 + 内部使用导入）——
export function App({ client }: { client: UiClient }): React.JSX.Element {
  const snap = useUi(client);
  const status = snap.status;
  // 多 driver 并发弧 C —— busy 从全局改 per-lane：主车道视图=既有 busy（老
  // server 恒此路，字节不变），副车道视图读 lanes 快照位。主车道自身的门
  // （收尾通知/settle 盯梢/parked 队列）用 mainBusy 不随视角漂移；视图状态按
  // 会话分键（A 车道的回执绝不落进 B 车道，recon §G1）。
  // 0.5.11 报障修（Buddy 模式切模型不生效）：撤「v1 边界——chips 读写主车
  // 道」。用户在副车道会话里聊天（提交带 sid），切换却打主驱动：切换落错
  // 车道、glm-code 配额报障复现。现在模型/强度 chips、/rename、/effort 全
  // 部跟视图车道读写；副车道快照无 model 块（老 server）时显示回落主车道
  // （旧显示），但提交寻址仍跟视图车道。
  const { view, setViewLane } = useLaneView(snap);
  const laneView = view.sid !== null ? snap.lanes?.[view.sid] : undefined;
  const viewModel = view.sid !== null ? (laneView?.model ?? status?.model) : status?.model;
  const viewedSessionId = view.sid !== null ? (laneView?.sessionId ?? null) : (status?.sessionId ?? null);
  const views = useSessionViews();
  const viewSlot = views.slot(view.key);
  const busy = view.busy;
  const mainBusy = status?.busy ?? false;
  const viewingMain = view.viewingMain;
  const viewRef = useRef(view); // notify 保持 [client] 稳定的 ref 对（view/views 每渲染重建）
  viewRef.current = view;
  const viewsRef = useRef(views);
  viewsRef.current = views;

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
   * （空态「从历史会话提问」的追问面——拣选走 fork 流）。同一份 rows/挂载
   * 点，两套文案两套 onPick 路由。 */
  const [resumeIntent, setResumeIntent] = useState<"resume" | "followup">("resume");
  const [clearPending, setClearPending] = useState(false);
  // M53 §1: an armed /edit — the driver's branch point is set; the original
  // text sits in the input for editing (nonce keys the buffer replacement).
  const [editDraft, setEditDraft] = useState<{ readonly text: string; readonly nonce: number } | null>(null);
  // M63 §B: the settings page — a full-area view swap (chat + input hide;
  // header/banner/status bar stay).
  const [settingsOpen, setSettingsOpen] = useState(false);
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

  // 0.3.4 反馈: the cursor rides the CLIENT's live snapshot (not a render-
  // time ref) — notify must stamp where/when the notice landed EVEN WHEN
  // CALLED IN THE SAME TICK as a view replacement: performClear's fresh
  // receipt calls clearView() (epoch bump) and then notify(); a render-time
  // ref would still hold the PRE-bump epoch and the receipt would die in the
  // generation-wipe effect below. client is referentially stable for the
  // App's lifetime, so [client] deps keep notify as stable as [] was.
  // 144 P1（⚠️ 前缀清退）：notify 增显式 variant 参数（notice-variant.ts
  // 预告的路线）——警示/成功语气不再写进文案位图前缀，调用点直接声明；
  // classifyNotice 识别层退为兜底（引擎侧运行时拼串等外部来源仍可带前缀）。
  // 144 P3 §2（反馈即时性）：带显式 variant 的调用另走主面 toast 栈
  //（.app-toasts——设置页 iter4 语义推广到主面；warn=失败/拒绝、ok=完成
  // 确认，info 不上屏——持久 note 语义零变，toast 是加法层）。
  const { toasts: appToasts, push: pushToast, dismiss: dismissToast, clear: clearToasts } = useToastStack();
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

  useEffect(() => {
    if (snap.connection !== "connected") return;
    let cancelled = false;
    client
      .listSlashCommands()
      .then((rows) => {
        if (!cancelled) setCommands(rows);
      })
      .catch(() => { /* the menu simply stays empty; submits still work */ });
    return () => {
      cancelled = true;
    };
  }, [client, snap.connection]);

  // M64-visual §4: the factory theme is DARK — stamp it at mount (main.tsx
  // does the same at first paint); a runtime toggle from a previous mount
  // stays (readTheme resolves the live attribute). The accent's factory
  // default is green (spec §1).
  useEffect(() => {
    applyTheme(readTheme());
    applyAccent(readAccent());
  }, []);

  // M63 §C+§D: one settingsStatus fetch feeds BOTH the wizard gate (resolved
  // once per mount — a ready matrix never re-checks, so the wizard cannot pop
  // back up mid-session) and the 简洁/高级 shell resolution (every
  // reconnect). Declared AFTER the slash-commands effect so the first op on
  // the wire stays listSlashCommands (the tests' op[0] seam);
  // a failure keeps the advanced default and closes the gate (enhancement,
  // not a blocker).
  useEffect(() => {
    if (snap.connection !== "connected") return;
    let cancelled = false;
    client
      .settingsStatus()
      .then((s) => {
        if (cancelled) return;
        setGateStatus(s);
        setWizardGate((gate) =>
          gate === "checking"
            ? wizardShouldShow({ providers: s.providers, wizardCompletedVersion: s.settings.wizardCompletedVersion })
              ? "show"
              : "done"
            : gate,
        );
        setUiMode(s.settings.uiDefaultMode ?? "advanced");
        // M64-visual §4: the theme/accent tri-state — null resolves the
        // factory dark/green; an explicit value wins. The theme toggle PERSISTS
        // every flip, so a reconnect reply cannot stomp a live choice (only
        // a failed write reverts, below). F5: a flip BEFORE this reply lands
        // (themeTouched) skips the re-apply entirely — the click owns the
        // session, exactly like the uiMode guard above it. ui-review-r4 I2:
        // the accent pick gets the same guard (accentTouched) — it ran
        // unconditionally, so a blue pick raced by a stale reply reverted to
        // green.
        if (!themeTouched.current) applyTheme(s.settings.uiTheme ?? "dark");
        if (!accentTouched.current) applyAccent(s.settings.uiAccent ?? "green");
      })
      .catch(() => {
        if (!cancelled) {
          setWizardGate((gate) => (gate === "checking" ? "done" : gate));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, snap.connection]);

  const refreshGateStatus = useCallback((): void => {
    client
      .settingsStatus()
      .then((s) => {
        setGateStatus(s);
        // 144 P4 §1（模式切换去重载）：uiMode 的重应用不再只住挂载/重连效应
        // ——向导完成（ui.defaultMode=simple 的落盘点）也走本缝，壳随读到的
        // 持久真值就地翻面，不再「下次打开才生效」（审计 144 根因 1 的残留
        // 半口）。回执先落盘后重读，读到的一定是刚写的值——chip 流同值幂等。
        setUiMode(s.settings.uiDefaultMode ?? "advanced");
      })
      .catch(() => { /* the banner decision keeps the last known matrix */ });
  }, [client]);

  // doc-138 — the submitted-prompt history lives HERE (not inside InputBox):
  // an ask/modal takeover, a session switch, or a mode swap each REMOUNTS the
  // composer, and a fresh mount reset the in-memory history every time (the
  // TUI's "held HERE not inside TextInput so it survives unmounts" precedent,
  // tui/app.tsx). Seeded from the server's project history at (re)connect —
  // the SAME <WUDAO_GLOBAL_HOME>/history.jsonl every web submit now appends
  // into server-side — so a reopened session recalls its earlier prompts.
  // mergeLoadedHistory merges UNDER whatever this mount already holds (a
  // submit that raced the fetch wins; a mid-recall pointer is never yanked).
  const [inputHistory, setInputHistory] = useState<InputHistory>(createInputHistory);
  useEffect(() => {
    if (snap.connection !== "connected") return;
    let cancelled = false;
    client
      .promptHistory()
      .then((texts) => {
        if (!cancelled && texts.length > 0) setInputHistory((cur) => mergeLoadedHistory(cur, texts));
      })
      .catch(() => { /* an old server / a failed read: recall stays session-local */ });
    return () => {
      cancelled = true;
    };
  }, [client, snap.connection]);

  // P5 T5.3 续（F2）外提：模型/持久化小族在 use-model-defaults.ts——pickModel
  //（同 provider /model、跨 provider /provider——命令构造与提交随视图车道）+
  //「设为默认」双 footer（model.defaultModel 全局档 / providerEffortSavePayload
  // 的 FULL-echo 注册表绑定）+「最近使用」store 的快照驱动写点——解构名与
  // 渲染面原名一致，行为零变。
  const { pickModel, persistModelDefault, persistEffortProviderDefault, recentModels } = useModelDefaults({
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
  const sessionPanelsFace = useSessionPanels({
    client, notify, status,
    lanes: snap.lanes,
    connection: snap.connection,
    view, views, viewingMain, viewedSessionId, busy, setViewLane,
    setResumeRows, setResumeIntent, heroLatestRef, followUpSeedRef,
  });
  //（弹框层的会话面消费（开合读位/回收站行集/删恢复/清空路径）随 AppModals
  //   外提——App 只解构仍在本体消费的面：拣选器开缝（topbar/buddy）、行集
  //   （sessionVM）、sessionsEpoch（侧栏）、activeName/heroRows/schedSessions、
  //   重命名/选中/追问/空态双入口/新对话（侧栏与 ChatColumn 挂载）。）
  const {
    setSessionPickerOpen, sessionRows, sessionsEpoch,
    activeName, heroRows, schedSessions,
    onRenameSession,
    onPickSession, onFollowUp, onResumeLatest, onAskFromHistory, onNewChat,
  } = sessionPanelsFace;

  // ω99-317（P5 T5.3 外提）——「定时 N」chip/管理面板的行快照 + 三动作收
  // 悦在 useSchedulesFace（纯搬家，行为零变）；解构名与渲染面原名一致。
  const { rows: schedRows, open: schedulesOpen, setOpen: setSchedulesOpen, onToggle: onSchedToggle, onRemove: onSchedRemove, onRun: onSchedRun } = useSchedulesFace(client, notify, status?.sessionId, sessionsEpoch);

  // M72 §3: the history merge is memoized so streaming status frames (which
  // change neither snap.history nor localNotes) keep ONE identity down both
  // shells — HistoryList's grouping transform and its memoized rows bail
  // instead of rebuilding per delta. 0.3.4 反馈（切模式通知钉底）: localNotes
  // interleave at their cursor instead of concatenating at the end — a notice
  // renders where it happened, like a message.
  // ω99-276（续，标记见上）③ — 合并时刻先按视图代滤一遍：reset 帧与代清效
  // 应之间恰有一帧渲染（effect 在 commit 后才跑），不过滤的话旧代回执会在新
  // 会话转录尾部闪现一帧。状态修剪归下方 epoch 效应，这里保证「永远不渲染」。
  const history = useMemo(
    () => mergeLocalNotes(view.history, localNotes.filter((n) => n.epoch === view.historyEpoch)),
    [view.history, localNotes, view.historyEpoch],
  );

  // P5 T5.3 续（F2）接线：输入框 chips（权限档显示词/循环下一档 + 模型块三
  // 面）收敛进 engine/viewmodel 的 projectComposerView（客户端本地投影——
  // spec §5 定谳；档位词汇与 protocol-core 的 modeLabel/cycleMode 是 twin
  // 纪律的逐字对齐，此处换投影器调用面，行为零变）。model 入参=App 先解好
  // 的视图车道模型块（0.5.11 的「车道 ?? 主车道」回落——投影器缺省回落
  // status.model 是主车道视图的常态路径，双保险同值）。
  const composerVM = useMemo(
    () => projectComposerView(status ?? {}, viewModel),
    [status, viewModel],
  );

  // P5 T5.3 接线：会话面五派生（标题梯/tools 徽标/在飞编辑集/车道 busy 集/
  // heroLatest）收敛进 engine/viewmodel 的 projectSessionView（客户端本地投
  // 影——spec §5 定谳）。runningEditPaths 保 identity-ref 纪律：busyTools 是
  // 每帧新数组，Set 身份逐帧换会击穿 memoized 行——内容等值时保上一身份
  //（forkBadgeKeys 的 prop-for-memoized-list 同款 idiom）。
  const sessionVM = useMemo(
    () => projectSessionView({ status, history, activeName, sessionRows, heroRows, viewingMain }, snap.lanes),
    [status, history, activeName, sessionRows, heroRows, viewingMain, snap.lanes],
  );
  const sessionTitle = sessionVM.title;
  const toolsUsed = sessionVM.toolsUsed;
  const busySessionIds = sessionVM.busySessionIds;
  const heroLatest = sessionVM.heroLatest;
  // latest-ref 缝的回填（use-session-panels 的 onResumeLatest 经此读现值——
  // sessionVM 声明序在 hook 后的引用环，dropTabRef idiom，行为零变）。
  heroLatestRef.current = heroLatest;
  const runningEditPathsRef = useRef<ReadonlySet<string> | null>(null);
  const runningEditPaths: ReadonlySet<string> = useMemo(() => {
    const paths = sessionVM.runningEditPaths;
    const prev = runningEditPathsRef.current;
    if (prev !== null && prev.size === paths.size && [...paths].every((p) => prev.has(p))) return prev;
    runningEditPathsRef.current = paths;
    return paths;
  }, [sessionVM.runningEditPaths]);

  // P5 T5.3 外提：岔开/分支面（armed 横幅/⑂ 徽标/echo 效应/分支 chip 节拍/
  // arm 缝两门）在 use-branch-face.ts——解构名与渲染面原名一致，行为零变
  //（armFromTurn 经 onForkTurn 稳定缝；editDraft seed 由回调缝回填）。
  const { armedEdit, branchRefresh, forkBadgeKeys, forkEchoText, armFromTurn, onForkTurn, cancelArmedEdit, onTurnTook } = useBranchFace({
    client,
    notify,
    views,
    view,
    slot: viewSlot,
    armTextIntoComposer: useCallback((text: string): void => {
      setEditDraft((cur) => ({ text, nonce: (cur?.nonce ?? 0) + 1 }));
    }, []),
  });

  // ω99-216: the session-changes aggregate — pure fold over the WIRE history
  // (localNotes never carry changes), memoized on the same identity contract
  // as the merge above: streaming status frames rebuild nothing. fileCount>0
  // is the chip's render gate (zero-changes history renders NO chip — the
  // append-only red line: history without the field is byte-identical).
  const changesAgg = useMemo(() => aggregateSessionChanges(view.history), [view.history]);

  // (ω99-219 #3 续) the computer-actions aggregate — same identity contract as
  // the changes memo above (WIRE history, streaming frames rebuild nothing).
  // totalSteps>0 is the chip's render gate: a history without computer-tool
  // entries renders NO chip (读写会话顶栏字节不变——append-only 红线)。
  const computerAgg = useMemo(() => aggregateComputerActions(view.history), [view.history]);

  // 4 — 回来摘要：per-viewer lastSeen（localStorage）+ visibilitychange
  // 双阈触发（≥10 分钟 且 ≥3 条新消息）→ recap op → 顶部横幅卡。读 WIRE 历史
  // （view.history——与 driver getHistory 索引一致，弧 C：被看车道；合并视图里的 localNotes 会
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
  const { line: recoveryLine, morning: recoveryMorning, awaiting: awaitingIds } = useRecoveryBanner(client, status?.sessionId, snap.historyEpoch);

  // ω99-251/254 — 全局发现性三件套（徽标集 / 欢迎面点名联表 / 系统级通知）
  // 外提为 useAwaitingSessions（多 driver 弧 C 的行数抵扣，行为零变）。
  const awaiting = useAwaitingSessions(client, awaitingIds);
  const awaitingNames = awaiting.names;
  const awaitingSet = awaiting.set;

  //（ω99-218「最近使用」store 的读初始化 + 快照驱动写点效应——随模型/
  //   持久化小族外提 use-model-defaults.ts，行为零变。）


  // P5 T5.3 续（F2）外提：agent-modified 盯哨族在 use-agent-modified.ts——RAW
  // 历史的新 write_file/edit_file 盯哨（epoch 守卫重放重播种）+ 改动路径集合 +
  // 两清缝（手动 ⟳ / 工作区切换）——解构名与渲染面原名一致，行为零变；
  // treeRefresh bump 经 bumpTreeRefresh 回调缝回。
  //（盯哨的 FileTree 消费面（modifiedPaths/modifiedKey/onManualRefresh）随
  //   AdvancedShell 外提——App 只解构 onClearAgentModified（onRootSwitched 的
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

  // ui-review-r2 I1: the parked-draft seed. The input area hides when an
  // ask / the resume picker / the clear confirm / the settings page takes
  // the surface (and every mode swap replaces the composer COMPONENT); on
  // each such transition the parked buffer (draftRef) re-arms through the
  // SAME draft seam /edit uses, so the text the user was typing survives
  // the interruption. TUI parity: a confirmed /clear does NOT drop the
  // parked draft — only a real submit ever consumes the buffer.
  const inputHidden = settingsOpen || (status?.pendingPermission ?? null) !== null || resumeRows !== null || clearPending;
  // P5 T5.3 外提：草稿泊车族（buffer/图片轨/文件轨镜像 + 三对 seed 缝 +
  // 截图 mint + 本重武装效应）在 use-composer-drafts.ts——解构名与渲染面
  // 原名一致，行为零变。
  const { draftRef, onBufferChange, onImagesChange, onFilesChange, imageSeed, fileSeed, onImageSeedApplied, onFileSeedApplied, seedDraft, setSeedDraft } = useComposerDrafts({ notify, inputHidden, uiMode, sessionId: view.sessionId });

  // latest-ref 缝的回填（use-session-panels 的 onFollowUp 经此 seed 泊车草稿
  //——useComposerDrafts 声明序在 hook 后，dropTabRef idiom，行为零变）。
  followUpSeedRef.current = (): void => {
    setSeedDraft((cur) => ({ text: draftRef.current, nonce: (cur?.nonce ?? 0) + 1 }));
  };

  //（M74-ide §3 <900px/<700px 折叠效应 + ui-review-r3 P2 布局持久化 + 双栏拖宽/
  //   键盘微调/双击复位 + tabs 开/关/逐出/drop 缝 + Ctrl+W·Tab·1..9 + Ctrl+P/B/\\
  //   和弦——均随 IDE 面板几何族外提 use-panel-layout.ts，行为零变。）

  //（M74-ide §3 + M75-ux2 §3 的 tree→app 接线（activeTab/openTab/closeTab/
  //   closeActiveTab/onTreeSelect/onTabReadFailed/onHistoryOpenFile/onAtMention/
  //   onMentionApplied）与 M75-ux3 §6 的调色板缝（onKnownPaths/
  //   getAllKnownPaths/onOpenPath）——均随 IDE 面板几何族外提 use-panel-layout.ts，
  //   行为零变。）

  //（M75-ux2 §3 的 tab 手势（Ctrl+W/Tab/1..9）与 M75-ux3 §13 的全局和弦
  //   （Ctrl+P/Cmd+,/Ctrl+B/Ctrl+Shift+\）——均随 IDE 面板几何族外提
  //   use-panel-layout.ts，行为零变。）

  // M74-ide §3 (spec §1): pointer-driven width resize + M76-ux2 §5 双击复位 +
  //   ui-review-r3 I3 键盘微调（beginPanelDrag/resetPanelWidth/nudgePanelWidth）
  //   ——均随 IDE 面板几何族外提 use-panel-layout.ts，行为零变。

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

  // ω99-312 (#456 second reopen): track the input context ourselves — the
  // pointer stamp gates the focus ring off; any keydown restores it. See
  // use-pointer-input-mode.ts for why both engine-side fixes (0.3.83's
  // :not(:focus-visible), 0.3.86's deferred refocus) could not outwait
  // WebKit's :focus-visible heuristic.
  usePointerInputMode();

  const onSubmit = useCallback(
    (text: string, images?: readonly ComposerImageInput[], files?: readonly ComposerFileInput[]): void | boolean | Promise<boolean> => {
      const hasImages = images !== undefined && images.length > 0;
      const hasFiles = files !== undefined && files.length > 0;
      if (resumeRows !== null) setResumeRows(null);
      const cmd = parseFrontendCommand(text);
      // M79b: a bare empty line stays the historical noop, but an image-only
      // turn (empty text + drafts) still sends — it rides as an empty-text
      // pass below. ω99-55: a file-only turn arms the same way.
      if (cmd.kind === "noop" && !hasImages && !hasFiles) return;
      const pass = cmd.kind === "pass" ? cmd : { kind: "pass" as const, text: "" };
      // M79b: the frontend-owned commands (exit/clear/help/resume/edit) take
      // no images — refuse BEFORE any upload, fail loud, keep the composer's
      // rail (false = the draft lease stays with the caller). Driver-routed
      // commands ride the pass below; the driver's own routing decides there.
      // ω99-55: files follow the same law.
      if ((hasImages || hasFiles) && cmd.kind !== "pass" && cmd.kind !== "noop") {
        notify(`${text.trim().split(/\s+/)[0] ?? "该命令"} 是界面命令，不支持附加图片或文件——未发送`, "warn"); /* 144 P1：标点归一 */
        return false;
      }
      if (cmd.kind === "exit") {
        client.close();
        return;
      }
      if (cmd.kind === "help") {
        notify(formatSlashHelp(commands, { mode: composerVM.mode.label }));
        return;
      }
      if (cmd.kind === "clear") {
        if (busy) {
          notify("运行中无法清空对话（任务进行中）", "warn", { transient: true }); /* 144 P1：slash 术语出清 */
          return;
        }
        setClearPending(true);
        return;
      }
      if (cmd.kind === "resume") {
        if (busy && !view.capable) {
          // r5 P1: the busy-refusal family is Chinese (r4 P2's /clear twin).
          // 弧 C：车道化 server 上开列表不再被 busy 拦（列表的拣选取走车道
          // 路由）；老 server 保留原门，字节不变。
          notify("运行中无法恢复会话（任务进行中）", "warn", { transient: true });
          return;
        }
        void client
          .sessions()
          .then((rows) => {
            if (rows.length === 0) {
              notify("暂无可恢复的会话"); /* 144 P1：单句说明去括号壳 */
              return;
            }
            setResumeIntent("resume"); // 小精灵会话弧：/resume 命令面恒为恢复意图（followup 是空态入口专属）
            setResumeRows(rows);
          })
          .catch((e: unknown) => notify(`恢复会话失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-202: #2（144 P1 词面随文案规整更新）
        return;
      }
      // M53 §1: /edit <n> — arm the branch in the driver; the returned text
      // lands in the input for editing (resubmitting branches). ω99-258: ONE
      // arm seam, two doors — the hover 岔开 and the command share
      // armFromTurn, so both raise the armed banner.
      if (cmd.kind === "edit") {
        if (busy) {
          notify("运行中无法编辑上一条（任务进行中）", "warn", { transient: true });
          return;
        }
        armFromTurn(cmd.n);
        return;
      }
      // pass: the driver's routing seam owns it (/plan, /skill:…, /rewind,
      // plan review, @-mentions); the outcome word drives our follow-up.
      setEditDraft(null);
      if (!hasImages && !hasFiles) {
        // ui-review-r4 I1: the composer clears its buffer BEFORE this call
        // (the synchronous text-only handshake), so a FAILED send used to
        // silently destroy the composed text — the rejection only fired a
        // notice. On the failure paths the text re-arms through the seed
        // seam (nonce-bumped, so it lands even though the composer already
        // cleared): a REJECTED op (socket drop mid-flight → failPending, or
        // any server error) and a "notice"/"noop" outcome (the driver
        // refused it — run in flight, empty line — and already said why; the
        // image lease below keeps its drafts on exactly the same outcomes).
        // "started"/"steered" took the turn — cleared stays cleared.
        const rearm = (): void => {
          setSeedDraft((cur) => ({ text: pass.text, nonce: (cur?.nonce ?? 0) + 1 }));
        };
        void client
          .submit(pass.text, view.sid === null ? undefined : { sid: view.sid }) // 弧 C：车道视图的提交进对应车道
          .then((outcome) => {
            if (outcome === "frontend") notify(FALLBACK_FRONTEND_NOTE);
            else if (outcome === "notice" || outcome === "noop") rearm();
            else onTurnTook(pass.text); // ω99-258: started/steered — an armed submit became the branch turn
          })
          .catch((e: unknown) => {
            notify(`submit 失败：${e instanceof Error ? e.message : String(e)}`, "warn"); // ω99-202: #4
            rearm();
          });
        return;
      }
      // M79b: the image path — save the batch first (fail-closed admission in
      // the driver's store), then ride the returned refs on the submit
      // envelope's images field. Success (the run took the turn: started /
      // steered) releases the composer's drafts; notice/noop keep them — the
      // driver's own notice (refused command, run in flight) already said why
      // and the user resubmits once it clears. ω99-55: the file lane saves
      // through fileSave first, then both lanes ride the one submit envelope.
      return (async (): Promise<boolean> => {
        let imageBlocks: readonly { kind: "image"; ref: ImageAttachmentRefWire }[] | undefined;
        let fileBlocks: readonly FileBlockWire[] | undefined;
        try {
          imageBlocks = hasImages ? (await client.attachmentSave(images!)).map((ref) => ({ kind: "image" as const, ref })) : undefined;
        } catch (e: unknown) {
          // r5 P4: the store's admission failures (TOO_MANY_IMAGES /
          // IMAGES_TOO_LARGE) map to Chinese with the code in parens; every
          // other error passes through verbatim.
          notify(`图片发送失败：${attachmentSendErrorText(e instanceof Error ? e.message : String(e))}`, "warn");
          return false;
        }
        try {
          fileBlocks = hasFiles ? await client.fileSave(files!) : undefined;
        } catch (e: unknown) {
          notify(`文件发送失败：${fileSendErrorText(e instanceof Error ? e.message : String(e))}`, "warn");
          return false;
        }
        try {
          const outcome = await client.submit(pass.text, {
            ...(imageBlocks !== undefined && imageBlocks.length > 0 ? { images: imageBlocks } : {}),
            ...(fileBlocks !== undefined && fileBlocks.length > 0 ? { files: fileBlocks } : {}),
            ...(view.sid !== null ? { sid: view.sid } : {}), // 弧 C：车道视图的提交进对应车道
          });
          if (outcome === "frontend") notify(FALLBACK_FRONTEND_NOTE);
          const took = outcome === "started" || outcome === "steered";
          if (took) onTurnTook(pass.text); // ω99-258: the armed-submit branch turn rode this envelope too
          return took;
        } catch (e: unknown) {
          notify(`submit 失败：${e instanceof Error ? e.message : String(e)}`, "warn"); // ω99-202: #5
          return false;
        }
      })();
    },
    [client, commands, busy, notify, resumeRows, composerVM, armFromTurn, onTurnTook, view.capable, view.sid],
  );

  const onInterrupt = useCallback((): void => {
    // 弧 C：车道视图打断对应车道（缺省=主车道，现有行为）。
    client.interrupt(view.sid === null ? undefined : view.sid).catch(() => { /* the banner/notice paths own failures */ });
  }, [client, view.sid]);

  // statecover B1: the advanced/buddy error entries' recovery lane rides the
  // SAME submit seam the composer uses — no new channel. The wrapper's
  // identity is STABLE (latest-ref, the dropTabRef idiom) so the memoized
  // HistoryItem rows (entry + this prop) still bail on streaming frames;
  // the behavior stays current through the ref.
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;
  const onErrorAction = useCallback((text: string): void => {
    onSubmitRef.current(text);
  }, []);

  // 会话流四修 Task6（spec §3.4 统一拍板）：本地泊车队列（原 P5 T5.3 外提的
  // App 缝——APP 级存活 + 一轮 idle 冲一条）整族退役。busy 提交直通
  // onSubmit——驱动侧服务端排队（Task4）持有消息，⏳ 气泡（Task5，史尾）
  // 是它唯一的展示面。

  // P5 T5.3 外提：/btw 旁问族（本地气泡 + 一键转正）在 use-side-lane.ts 的
  // useSideLane——解构名与渲染面原名一致，行为零变（弧 C：问正在看的会话）。
  const { sideQas, askSideQuestion, promoteSideQa } = useSideLane({ client, notify, sessionId: view.sessionId ?? undefined, onSubmit });

  // M63 §D: the simple approval card's buttons land here (same op the modal
  // uses — the two skins share one path). The PROMISE is the caller's lock:
  // resolved-true marks the ask answered; a rejection leaves the card
  // answerable (review LOW — the flag may no longer be set before the op
  // settles).
  const onAnswerPermission = useCallback((allow: boolean): Promise<boolean> => {
    return client.answerPermission(allow);
  }, [client]);

  // 借鉴弧 α2 — the queued steer's recall (the ⏳ line's ↩ button; a false
  // reply means the entry was already consumed — the frame refreshes and the
  // line is simply gone, no error toast: the outcome the user wanted).
  const onRecallSteer = useCallback((index: number, text: string): void => {
    void client.recallSteer(index, text).catch(() => { /* socket dropped — the frame will tell */ });
  }, [client]);
  // 会话流四修 Task 5（spec §3）— the queued bubble's 「立即发送」：Task4 的
  // 按条抢占 op（CAS 命中 → preempt + true；miss → false）。回包驱动 UI：
  // false（消息已被 drain/撤销）→ 通知一句，气泡由 queued 快照自然收敛
  // （一帧隙容忍，spec §3.2）；老 server 的类型化拒绝回包（sendOp 的 err
  // reject）同样走通知——绝不静默 no-op（detachToolCall 先例）。
  const onSteerNow = useCallback((index: number, text: string): void => {
    client
      .steerNow(index, text)
      .then((ok) => {
        if (!ok) notify("该消息已在处理或已撤销");
      })
      .catch((e: unknown) => notify(`立即发送失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [client, notify]);
  const onDetachTool = useCallback(makeDetachHandler(client, notify), [client, notify]);
  // 借鉴弧 α1 — the simple face's ask card threading (the advanced column
  // renders its own above).
  const onAnswerAskUser = useCallback((answer?: string): Promise<boolean> => {
    return client.answerAskUser(answer);
  }, [client]);

  // M63 §D: the shield selector by the composer — the tier labels are the
  // novice wording for the runtime permission mode. 0.3.13 (task 214): both
  // mode paths (shield pick + shift+tab cycle) speak ONE receipt voice in
  // the user's directional framing — workspace is the DEFAULT tier, ask
  // the downgrade, auto the upgrade — and the workspace line names the
  // sensitive classes that still confirm (命令/网络/MCP).
  const onShield = useCallback((mode: ShieldMode): void => {
    client
      .setMode(mode)
      .then(() => notify(`权限档 → ${modeReceipt(mode)}`))
      .catch((e: unknown) => notify(`权限档切换失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [client, notify]);

  // M63 §D: the /edit draft seam. ω99-167: the hero chips are gone (user
  // order) — the FileViewer「改这段」chip is the remaining producer.
  const onPrefill = useCallback((text: string): void => {
    setEditDraft((cur) => ({ text, nonce: (cur?.nonce ?? 0) + 1 }));
  }, []);

  // Review NIT: the armed draft clears once a composer has APPLIED it —
  // otherwise any later composer remount (mode swap, ask takeover resolve)
  // would restore the stale text into a fresh buffer. ui-review-r2 I1: the
  // parked-draft seed clears with it (the same applied-once discipline).
  const onDraftApplied = useCallback((): void => {
    setEditDraft(null);
    setSeedDraft(null);
  }, []);

  const onCycleMode = useCallback((): void => {
    const next = composerVM.mode.next;
    client
      .setMode(next)
      .then(() => notify(`权限档 → ${modeReceipt(next)}`))
      .catch((e: unknown) => notify(`setMode 失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-202: #6
  }, [client, notify, composerVM]);

  // P5 T5.3 外提：工作区双根族（panelRoot/agentRoot/bootRoot 镜像 + 连接期
  // agentRootStatus 读 + settle 盯哨 + 切换/保持两答）在 use-workspace-roots.ts
  // ——解构名与渲染面原名一致，行为零变；旧根连带清理经 onRootSwitched 缝回。
  const workspaceRoots = useWorkspaceRoots({
    client,
    notify,
    connection: snap.connection,
    status,
    mainBusy,
    onRootSwitched: useCallback((): void => {
      resetTabs(); // viewer tabs + the Ctrl+P index name OLD-root-relative paths
      onClearAgentModified(); // M76-ux2 §1: the marks name old-root paths
    }, [resetTabs, onClearAgentModified]),
  });
  const { panelRoot, agentRoot, bootRoot, rootCard, switchPanelRoot, onOpenOtherWorkspace, onAgentRootSwitch, onAgentRootKeep } = workspaceRoots;

  // M65-space §1: the window title is the static 悟道 mark — the native bar
  // (desktop shell) and the browser tab both read document.title.
  useEffect(() => {
    document.title = "悟道Harness";
  }, [status?.sessionId]);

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

  // M76-ux2 §4: the agent-finish notification（外提 use-finish-notify，行为零变；弧 C 行数抵扣）。
  useFinishNotify(mainBusy, status?.sessionId ?? null);

  // M64-visual §4: the theme topbar button — optimistic flip persisted through
  // the ui.theme allowlist; a failed write reverts (the flip and its
  // persistence are one gesture).
  const onToggleTheme = useCallback((): void => {
    themeTouched.current = true; // F5: the reply still in flight must not stomp this flip
    const prev = readTheme();
    const next: ThemeName = prev === "dark" ? "light" : "dark";
    applyTheme(next);
    void client
      .settingsSet("ui.theme", next)
      .then(() => notify(`主题 → ${next === "dark" ? "暗色" : "浅色"}`))
      .catch((e: unknown) => {
        applyTheme(prev);
        notify(`主题切换未保存：${e instanceof Error ? e.message : String(e)}`, "warn");
      });
  }, [client, notify]);

  // M76-ux2 §7 — the menu bar's web-side plumbing. The native menu itself
  // is Rust-side (tauri::menu — tauri.conf has NO menu key in v2; the conf
  // only flips macOSPrivateApi for the bar area); a menu item's click
  // arrives as a "wudao:menu-action" DOM CustomEvent (detail = the action
  // id) — the bridge the Rust side / @tauri-apps/api listen() dispatches
  // onto. Each action routes onto an EXISTING seam: the + confirm, the settings
  // page, the Ctrl+B collapse, the theme toggle. Unknown ids no-op (the menu
  // grows Rust-side without a web change).
  useEffect(() => {
    const onMenuAction = (e: Event): void => {
      const action = (e as CustomEvent<string>).detail;
      if (action === "new-chat") setNewChatPending(true);
      else if (action === "settings") setSettingsOpen(true);
      else if (action === "toggle-left") setLeftCollapsed((v) => !v);
      else if (action === "toggle-theme") onToggleTheme();
    };
    window.addEventListener("wudao:menu-action", onMenuAction);
    return () => window.removeEventListener("wudao:menu-action", onMenuAction);
  }, [onToggleTheme]);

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

  // 弧 C — 简洁模式的车道视图：live/planBoard/queued 是主车道内容，车道视图
  // 下掩空；busy 换车道位；pendingPermission 保留（停靠审批处处可答）。
  const simpleStatus =
    viewingMain || status === null
      ? status
      : { ...status, busy: view.busy, planBoard: null, queued: [], live: { reasoning: "", answer: "", busyTools: [] } };

  // P5 T5.3 续（F2）外提：连接早退卡在 ConnectScreen.tsx（纯搬家，行为零变
  //——statecover A4 的 token 语言重设计面原样，props 线程化 state/lastClose）。
  if (snap.connection !== "connected" && snap.connection !== "reconnecting" && snap.connection !== "gave-up") {
    return <ConnectScreen state={snap.connection} lastClose={snap.lastClose} />;
  }

  const ask = status?.pendingPermission ?? null;
  // 借鉴弧 α1 — the parked ask_user clarification card (null on old servers).
  const pendingAsk = status?.pendingAskUser ?? null;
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
      branchFace={{ armedEdit, branchRefresh, forkBadgeKeys, forkEchoText, armFromTurn, onForkTurn, cancelArmedEdit, onTurnTook }}
      drafts={{ draftRef, onBufferChange, onImagesChange, onImageSeedApplied, onFilesChange, onFileSeedApplied, seedDraft, setSeedDraft, imageSeed, fileSeed }}
      jump={{ onScroll: onChatScroll, jump: jumpToBottom, show: showJumpBottom }}
      roots={{ panelRoot, agentRoot, bootRoot, rootCard, switchPanelRoot, onOpenOtherWorkspace, onAgentRootSwitch, onAgentRootKeep }}
      sideLane={{ sideQas, askSideQuestion, promoteSideQa }}
      modelDefaults={{ pickModel, persistModelDefault, persistEffortProviderDefault, recentModels }}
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
        <SettingsPage
          client={client}
          status={status}
          // final-review F1: the same ask state that mounts the inline
          // .permission-card — the settings page replaces that column, so a
          // parked ask needs the page's own persistent banner naming it.
          pendingAsk={ask !== null}
          onClose={() => {
            setSettingsOpen(false);
            // The settings page is the other surface where a key can land —
            // refresh the banner's matrix when it closes.
            refreshGateStatus();
          }}
          // ui-review-r2 I8: the 偏好 mode chips flip the LIVE shell the
          // moment the write lands. 144 P4 §1（模式切换去重载）：回执的
          // 「重载后完全生效」退役——换面已是就地的（草稿/滚动位/输入历史
          // 各有保序通道），文案不再教用户重载（审计 144 根因 1 的化石句）。
          // armFaceSwap 与 setUiMode 同拍：旧面滚动位在重渲染前一拍入 seed。
          onModeApplied={(mode) => {
            armFaceSwap();
            setUiMode(mode);
            notify(`已切换到${mode === "simple" ? "简洁模式" : mode === "buddy" ? "Buddy 模式" : "高级模式"}`);
          }}
          // ui-review-r4 I2: the local pick arms the stale-reply guard.
          onAccentPicked={() => {
            accentTouched.current = true;
          }}
          // ω99-234: #2 — the re-homed 语言 chip's value feed（迁移的挂载位
          // 搬家：composer 两挂载点停传三 props，设置页独苗收
          // gateStatus.language；旧服务端 null → 段隐藏）。The WRITE lane
          // lives inside the 偏好 tab (its settingsSet rides the page's
          // toasts — the App notify renders in the chat column this page
          // replaces, the receipt would be invisible).
          language={gateStatus?.language ?? null}
          // PR#6：页内写操作重读到的 settingsStatus 直接回写 gateStatus——
          // 语言默认值/供应商矩阵不必关页重开才跟上真值（社区贡献语义）。
          onSettingsChanged={setGateStatus}
        />
      ) : uiMode === "simple" ? (
        // M63 §D: the novice projection — same snapshot, same submit path,
        // single-column layout with its own widgets (SimpleMode owns the
        // composition; the permission ask is answered in-place there, not by
        // the modal).
        // single-column layout with its own widgets (SimpleMode owns the
        // 144 P4 §1（模式切换去重载）：scrollSeed/滚动位镜像报告穿层进
        // 简洁面——与共享列同一镜像，换面时 armFaceSwap 读到它的现值。
        <SimpleMode
          status={simpleStatus}
          history={history}
          connected={connected}
          commands={commands}
          onSubmit={onSubmit}
          scrollSeed={scrollSeed}
          onScrollReport={(top: number): void => {
            chatScrollMirror.current = top;
          }}
          // 工具卡弧 Task 6: the unified card's onOpenFile seam — the SAME
          // onHistoryOpenFile line ChatColumn's advanced assembly rides (the
          // App's stable open-tab callback; fv-chip / edit diff path chip →
          // 文件 tab).
          // 终审 M：极简面无 IDE 壳，chip 的文件 tab 无处落——切回高级面再开
          // tab（承诺兑现），toast 说明跳转。
          onOpenFile={(path: string): void => {
            if (uiMode === "simple") {
              armFaceSwap(); // 144 P4 §1：就地换面同款滚动位保序
              setUiMode("advanced");
              notify(`已切换到高级模式打开 ${path}`);
            }
            onHistoryOpenFile(path);
          }}
          onSideAsk={askSideQuestion}
          sideQas={sideQas}
          onPromoteSideQa={promoteSideQa}
          onInterrupt={onInterrupt}
          onCycleMode={onCycleMode}
          onAnswerPermission={onAnswerPermission}
          onRecallSteer={onRecallSteer}
          onDetachTool={onDetachTool}
          pendingAsk={pendingAsk}
          onAnswerAskUser={onAnswerAskUser}
          onShield={onShield}
          notify={notify}
          onSteerNow={onSteerNow}
          onDraftApplied={onDraftApplied}
          onBufferChange={onBufferChange}
          onImagesChange={onImagesChange}
          onImageSeedApplied={onImageSeedApplied}
          onFilesChange={onFilesChange}
          onFileSeedApplied={onFileSeedApplied}
          // 输入框下方模型/强度 chips（spec 2026-08-28 §2.6）：简洁线同款
          // 五连 prop（SimpleMode→SimpleComposer→InputBox 穿层）。
          modelLabel={composerVM.model?.label ?? null}
          modelProvider={composerVM.model?.provider}
          modelChoices={composerVM.model?.choices}
          modelRecent={recentModels}
          onPickModel={pickModel}
          onPersistModelDefault={persistModelDefault}
          effort={viewModel?.effort ?? gateStatus?.current?.effort ?? null}
          efforts={gateStatus != null ? [...(gateStatus.efforts ?? [])] : undefined}
          onPickEffort={(level) => {
            void client
              .submit(`/effort ${level}`, view.sid === null ? undefined : { sid: view.sid })
              .then(() => {
                notify(`effort → ${level} — 下一轮生效`);
                refreshGateStatus();
              })
              .catch((e: unknown) => notify(`/effort 失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-202: #9
          }}
          effortProviderLabel={providerCardLabel(gateStatus, viewModel?.provider)}
          onPersistEffortDefault={persistEffortProviderDefault}
          workspaceRoot={panelRoot}
          bootRoot={bootRoot !== "" ? bootRoot : undefined}
          onSwitchWorkspace={switchPanelRoot}
          onOpenOtherWorkspace={onOpenOtherWorkspace}
          rootCard={rootCard}
          onAgentRootSwitch={onAgentRootSwitch}
          onAgentRootKeep={onAgentRootKeep}
          fileOpsClient={client}
          inputHistory={inputHistory} onInputHistory={setInputHistory}
          {...(editDraft !== null ? { draft: editDraft } : seedDraft !== null ? { draft: seedDraft } : {})}
          {...(imageSeed !== null ? { imageSeed } : {})}
          {...(fileSeed !== null ? { fileSeed } : {})}
        />
      ) : uiMode === "buddy" ? (
        // M78-buddy §1 (spec §1): the Buddy 模式 two-panel grid — 260px
        // session sidebar / 1fr conversation, no IDE panels. The collapse
        // toggle rides the grid like the IDE's (◂ collapses to 0px, ▸ brings
        // it back; <700px starts collapsed). The right cell is the SAME
        // chat column the advanced shell renders (chatColumn above); the
        // StatusBar below stays (buddy keeps it — spec §3, unlike simple).
        <div
          className="buddy"
          style={{ "--buddy-w": buddyCollapsed ? "0px" : `${BUDDY_SIDE_W}px` } as React.CSSProperties}
        >
          <div className="buddy-cell buddy-left">
            {buddyCollapsed ? null : (
              <SessionSidebar
                client={client}
                activeSessionId={view.sessionId}
                onResume={onPickSession}
                onNewChat={onNewChat}
                /* M85 §3：onOpenSettings 随 sb-f 底部行一并退役——右上已有
                   配置入口（用户令：这行不需要）。 */
                /* T8 墨线 §3: the search row rides the topbar 📋 button's EXACT
                   lane (data flow frozen). 弧 C：车道化 server 上开列表不再被
                   busy 拦（拣选取走车道路由）；老 server 字节不变。 */
                onOpenSearch={() => {
                  if (busy && !view.capable) {
                    notify("运行中无法 切换会话（任务进行中）", "warn", { transient: true });
                    return;
                  }
                  setSessionPickerOpen(true);
                }}
                /* ω99-150: 行内重命名两参 — the ✎ 的 /rename 车道 + 重取 bump。 */
                onRenameSession={onRenameSession}
                sessionsEpoch={sessionsEpoch}
                /* ω99-251: 等待授权会话 id 集（recoveryStatus 轮询派生）——行挂
                   「等你授权」徽标，点击=既有 resume 通路。 */
                awaitingIds={awaitingSet}
                /* 弧 C — 「运行中」徽标集（主车道 busy 会话 + busy 副车道的会
                   话）；undefined=老 server → 面隐藏，字节不变。 */
                busySessionIds={busySessionIds}
                /* 小精灵会话弧 — 行内「追问」：fork 该会话进副本继续问（原会话
                   不动），与行点击的「恢复」并存。 */
                onFollowUp={onFollowUp}
                /* ω99-147: the five model props are gone with the footer's
                   ModelSelector — 模型切换归输入框下的 chips（双入口去重）. */
              />
            )}
          </div>
          <div className="buddy-cell buddy-main">{chatColumn}</div>
          <button
            type="button"
            className="ide-toggle buddy-toggle"
            aria-label={buddyCollapsed ? "展开会话列表" : "折叠会话列表"}
            title={buddyCollapsed ? "展开会话列表" : "折叠会话列表"}
            onClick={() => setBuddyCollapsed((v) => !v)}
          >
            {buddyCollapsed ? "▸" : "◂"}
          </button>
        </div>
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
      {/* M65-space §2: the statusline is ADVANCED-only — the simple shell's
          window ends at the composer wrap (12px bottom inset); the driver
          state it carried stays reachable through the composer's context
          ring. M78-buddy §3: the Buddy shell KEEPS it (spec §3 — the
          two-panel layout is a power surface, not the novice projection).
          144 P4 §2：条件入面矩阵（TOPBAR_CHROME.statusBar——审计 144
          §1.4-2 点名的第三处手工条件）。 */}
      {TOPBAR_CHROME[uiMode].statusBar ? (
        <StatusBar
          status={status}
          ctxInfo={() => client.ctxInfo()}
          stale={!connected}
          sessionName={activeName ?? undefined} /* ω99-156: the named-session head */
          /* ω99-224: #2 — the buddy variant's props: the view-state flag +
             the workspace trust anchor. workspaceName/Path read the AGENT
             root's B3 mirror (never the file panel's view root — a pick can
             move the panel independently of where the agent works); the
             basename is the glance, the full path is the hover. Advanced
             (buddy=false) renders byte-identically — the props ride unused. */
          buddy={uiMode === "buddy"}
          workspaceName={agentRoot !== "" ? pathName(agentRoot) : undefined}
          workspacePath={agentRoot !== "" ? agentRoot : undefined}
        />
      ) : null}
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
      {/* 144 P3 §2 — the main-surface toast stack：三面共享（挂 AppModals
          之后同层），warn 失败族带「下一步」行（§3）。info 不上屏——持久
          note 是对话流语义，toast 只接瞬态操作反馈。 */}
      <ToastStack toasts={appToasts} dismiss={dismissToast} hintFor={nextStepFor} />
    </div>
    </AttachmentSource.Provider>
  );
}

/** M75-ux3 §10 — the new-chat confirm: the ClearConfirm idiom (single-shot,
 *  Esc cancels) with the round's 确认/取消 wording — the caller owns what a
 *  确认 actually does (ui-review-r2 C1: both the + button and the typed
 *  /clear now ride App's performClear — one path).
 *  ui-review-r1 I7: Enter takes the SAFE path, like ClearConfirm — the old
 *  确认-autofocus made a bare Enter immediately destroy the conversation
 *  (and no autoFocus at all now: the modal's own focus effect wins anyway,
 *  so the dialog keeps focus and the modal-level keys own the semantics). */
