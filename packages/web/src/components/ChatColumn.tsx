// P5 T5.3 续（F2）外提：共享会话列（App.tsx 瘦身弧，纯搬家：chatColumn 的
// JSX 原样迁出，行为零变）。M78-buddy §3 — the conversation column — the
// advanced shell's chat cell, extracted so the Buddy 模式 right panel renders
// the SAME stack (spec §3: HistoryList + InputBox; the IDE panels are what
// buddy drops, not the chat). One element, two render sites (App 构造一次、
// buddy-main 与 ide-right 各渲染），never both mounted at once.
// Props 线程化走「hook 结果对象整传 + 组件内解构」：branchFace/drafts/jump/
// roots/sideLane/modelDefaults 六个整对象 + 独标量缝——App 的同名变量原样
// 喂入，JSX 逐字节同形。
import type { RefObject } from "react";
import type { HistoryEntry, DriverStatus, SettingsStatus, SlashCommandInfo, UiClient } from "../protocol.js";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import type { LaneView } from "../use-lane-view.js";
import type { useBranchFace } from "../use-branch-face.js";
import type { useComposerDrafts } from "../use-composer-drafts.js";
import type { useJumpBottom } from "../use-jump-bottom.js";
import type { useWorkspaceRoots } from "../use-workspace-roots.js";
import type { useSideLane } from "../use-side-lane.js";
import type { useModelDefaults } from "../use-model-defaults.js";
import type { useRecap } from "../use-recap.js";
import type { useAwaitingSessions } from "../use-awaiting-sessions.js";
import type { ShieldMode } from "./ShieldSelector.js";
import { BranchBar, ArmedBranchBanner } from "./BranchPanel.js";
import { RecapBanner } from "./RecapBanner.js";
import { RecoveryBanner, MorningBanner } from "./RecoveryBanner.js";
import { MemoryReviewCard } from "./MemoryReviewCard.js";
import { EmptyHero } from "./EmptyHero.js";
import { HistoryList } from "./HistoryList.js";
import { PlanReview } from "./PlanReview.js";
import { LiveArea } from "./LiveArea.js";
import { JumpBottomButton } from "../use-jump-bottom.jsx";
import { AgentRootCard } from "./AgentRootCard.js";
import { PermissionModal } from "./PermissionModal.js";
import { AskUserCards } from "./AskUserCards.js";
import { SideQaLane } from "./SideQaLane.js";
import { InputBox } from "./InputBox.js";
// 147 走查弧 E（问题 1）：高级面欢迎态复用 146 弧 A 的可折叠摘要条——史区
// 不再平铺工程原文通知（英文告警/绝对路径/MCP 全名）。
import { BootSummaryBar } from "./BootSummaryBar.js";
import type { InputHistory } from "../input-state.js";
import { WorkspaceChip } from "./WorkspaceChip.js";
import { isConversationEmpty } from "./SimpleMode.js";
// 148 弧 F（九件之 3 收尾）：摘要条折叠门的回执形豁免（receipt-shape 枚举）。
import { isReceiptNotice } from "../receipt-shape.js";
import { providerCardLabel } from "./app-panels.js";
import { effortTierLabel, pathName } from "./app-consts.js";
import type { ComposerImageInput, ComposerFileInput } from "../attachments.js";
import type { NoticeVariant } from "../notice-variant.js";

/** The shared conversation column (advanced's right cell = buddy's main cell). */
export function ChatColumn(props: {
  readonly client: UiClient;
  readonly notify: (text: string, variant?: NoticeVariant) => void;
  readonly status: DriverStatus | null;
  readonly view: LaneView;
  readonly gateStatus: SettingsStatus | null;
  readonly viewModel: DriverStatus["model"] | null | undefined;
  readonly composerVM: ComposerView;
  readonly recap: ReturnType<typeof useRecap>;
  readonly history: readonly HistoryEntry[];
  readonly awaitingNames: ReturnType<typeof useAwaitingSessions>["names"];
  readonly heroLatest: { readonly id: string } | null;
  readonly runningEditPaths: ReadonlySet<string>;
  readonly branchFace: ReturnType<typeof useBranchFace>;
  readonly drafts: ReturnType<typeof useComposerDrafts>;
  readonly jump: ReturnType<typeof useJumpBottom>;
  readonly roots: ReturnType<typeof useWorkspaceRoots>;
  readonly sideLane: ReturnType<typeof useSideLane>;
  readonly modelDefaults: ReturnType<typeof useModelDefaults>;
  readonly chatRef: RefObject<HTMLDivElement | null>;
  readonly busy: boolean;
  readonly onSubmit: (text: string, images?: readonly ComposerImageInput[], files?: readonly ComposerFileInput[]) => void | boolean | Promise<boolean>;
  readonly onInterrupt: () => void;
  readonly onShield: (mode: ShieldMode) => void;
  readonly onCycleMode: () => void;
  readonly onDraftApplied: () => void;
  readonly onMentionApplied: () => void;
  readonly onHistoryOpenFile: (path: string) => void;
  readonly onErrorAction: (text: string) => void;
  readonly onRecallSteer: (index: number, text: string) => void;
  /** 2026-12-10 会话流四修 Task5（spec §3）— the queued bubble's 立即发送
   *  (steerNow)；与 onRecallSteer 同位线程化进 HistoryList 尾部气泡. */
  readonly onSteerNow: (index: number, text: string) => void;
  readonly onDetachTool: (callId: string) => void;
  readonly onPickSession: (id: string) => void;
  readonly onResumeLatest: () => void;
  readonly onAskFromHistory: () => void;
  readonly recoveryMorning: string | null;
  readonly recoveryLine: string | null;
  readonly commands: readonly SlashCommandInfo[];
  readonly connected: boolean;
  readonly composerTip: string;
  readonly uiMode: "simple" | "buddy" | "advanced";
  readonly editDraft: { readonly text: string; readonly nonce: number } | null;
  readonly mentionArm: { readonly path: string; readonly nonce: number } | null;
  readonly resumeRows: readonly { readonly id: string }[] | null;
  readonly clearPending: boolean;
  readonly refreshGateStatus: () => void;
  /** doc-138 — the App-held submitted-prompt history (the InputBox
   *  controlled pair, threaded: the composer remounts on every ask/modal
   *  takeover; the App-level holder survives them). */
  readonly inputHistory: InputHistory;
  readonly onInputHistory: (h: InputHistory) => void;
}): React.JSX.Element {
  const {
    client, notify, status, view, gateStatus, viewModel, composerVM, recap, history,
    awaitingNames, heroLatest, runningEditPaths, branchFace, drafts, jump, roots, sideLane, modelDefaults,
    chatRef, busy, onSubmit, onInterrupt, onShield, onCycleMode, onDraftApplied,
    onMentionApplied, onHistoryOpenFile, onErrorAction, onRecallSteer, onSteerNow, onDetachTool,
    onPickSession, onResumeLatest, onAskFromHistory, recoveryMorning, recoveryLine,
    commands, connected, composerTip, uiMode, editDraft, mentionArm, resumeRows,
    clearPending, refreshGateStatus, inputHistory, onInputHistory,
  } = props;
  const { viewingMain } = view;
  const { onScroll: onChatScroll, jump: jumpToBottom, show: showJumpBottom } = jump;
  const { armedEdit, branchRefresh, forkBadgeKeys, onForkTurn, cancelArmedEdit } = branchFace;
  const { onBufferChange, onImagesChange, onImageSeedApplied, onFilesChange, onFileSeedApplied, seedDraft, imageSeed, fileSeed } = drafts;
  const { panelRoot, agentRoot, bootRoot, rootCard, switchPanelRoot, onOpenOtherWorkspace, onAgentRootSwitch, onAgentRootKeep } = roots;
  const onSwitchWorkspace = switchPanelRoot;
  const { sideQas, askSideQuestion, promoteSideQa } = sideLane;
  const { pickModel, persistModelDefault, persistEffortProviderDefault, recentModels } = modelDefaults;
  // A1 后续（12-20 老问题复发修）：ask/mode/live 一律走 view 源（车道视图
  // 显示该车道的卡/护盾/流——此前直读主车道 status，车道视图全显主值）。
  const ask = view.pendingPermission ?? null;
  const pendingAsk = status?.pendingAskUser ?? null;
  // 147 走查弧 E（问题 1）+ 148 走查弧 F（九件之 3/4/5）：高级面与 buddy
  // 面欢迎态的摘要条门——与 146 弧 A 简洁面同款语义（会话为空 + 普通 boot
  // 通知在场）。弧 E 只接高级面（147 走查对象）；弧 F 把 buddy 接上（148
  // 走查实见：buddy 欢迎态的系统通知仍以工程原文平铺史区——状态卡与信任
  // 警示混排灰卡首行；接线后工作目录行并入摘要条明细、warn 独立成色行）。
  // card:true 的注入卡是内容不是系统状态，照旧在史区渲染。
  const welcomeEmpty = isConversationEmpty(history);
  const bootNotices =
    (uiMode === "advanced" || uiMode === "buddy") && welcomeEmpty
      ? history
          .filter((e) => e.kind === "notice" && e.card !== true)
          // 148 弧 F（九件之 3 收尾）：回执形不入摘要条（动作回执留史区
          // 可见——即时反馈闭环保持项；HistoryList/SimpleHistoryList 的
          // 折叠门同款豁免，三面同律）。
          .filter((e) => !isReceiptNotice((e as { kind: "notice"; text: string }).text))
          .map((e) => (e as { kind: "notice"; text: string }).text)
      : [];
  const hidePlainNotices = (uiMode === "advanced" || uiMode === "buddy") && welcomeEmpty;
  return (
    <>
      <div className="chat" ref={chatRef} onScroll={onChatScroll}>
        {/* ω99-258: the branch line — 转录头 chip「第 N/M 条线」+ 叶表面板
            （主入口裁定：转录头——岔开点都在下面的转录里，入口俯瞰它）；无数据/
            单线/老 server → 零渲染（零噪音门）。弧 C：分支面 v1 仅主车道。 */}
        {viewingMain ? <BranchBar client={client} refreshTick={branchRefresh} /> : null}
        {/* The away-recap banner: chat-top, no modal, no
            interruption; null payload = not mounted (zero render). */}
        {recap.payload !== null ? (
          <RecapBanner payload={recap.payload} now={Date.now()} onClose={recap.onDismiss} />
        ) : null}
        {/* ω99-248: #10 — the permission-blocked session's morning waiting
            line (the 等你决定 face; the re-floated ask's own card answers
            it). Priority over the reconciliation line: the user should ACT,
            not read the ledger, while the session waits on them. */
        /* ω99-242 — the recovered session's morning receipt — one line.
            弧 C：两行都是主会话的对账面（recoveryStatus 按 status.sessionId
            取行）——车道视图下不渲染，防串列。 */}
        {viewingMain && recoveryMorning !== null ? <MorningBanner line={recoveryMorning} /> : null}
        {viewingMain && recoveryMorning === null && recoveryLine !== null ? <RecoveryBanner line={recoveryLine} /> : null}
        {/* ω99-260: #10 — the boot pending-memory review card (chat-top banner
            family's LAST slot, below the 权限晨间行/恢复行 — those are the
            session's action/fact rows; the memory card is a deferrable
            trust face with its own 稍后). Coexists with ArmedBranchBanner
            (which renders ABOVE the composer — action state lives with the
            composer it steers; this is informational chat-top). Zero
            pending / old server / dismissed → zero render. SimpleMode/pet
            车道零渲染（它们不挂这份共享 chatColumn）。 */}
        {/* ω99-268: #5 — the store-signature change signal rides the App's
            live status down to the card (the panel takes it through the
            SettingsPage status prop's own channel) — the memory faces'
            refetch trigger, zero new App-level fetch logic. */}
        <MemoryReviewCard client={client} memorySignature={status?.memorySignature} />
        {/* ui-review-r1 I5: the empty hero rides the SHARED column so a
            fresh advanced/buddy session no longer shows a blank chat —
            exactly one render site per mode (SimpleMode keeps its own copy:
            it renders its own column and never mounts this one). */}
        {/* ω99-211: #3 — Buddy 进门欢迎态实证钉注（功能零改）：buddy 右栏挂的
            就是这份共享 chatColumn（下方 buddy-main 渲染处），进门时 boot 会话
            未物化（cli 半 sessionFresh 落盘延迟）⇒ history 空 ⇒ EmptyHero 在场；
            左侧无「启动即选中」逻辑——激活纯由 activeSessionId===r.id 驱动，boot
            id 无行可匹配 ⇒ 零高亮。receipts：
            packages/web/tests/omega99-211-buddy-entry.test.tsx。 */}
        {/* ω99-251 — 欢迎面点名行：boot 后（history 空=欢迎面在场）有会话
            在等你授权 → 点名一行，点名字走既有选中通路（onPickSession 的 busy
            拒答/占用提示原样）。无等待时 EmptyHero 字节同形（空数组不渲染点名
            行——组件内零噪音门）。 */}
        {isConversationEmpty(history) ? (
          <EmptyHero
            awaiting={awaitingNames}
            onOpenSession={onPickSession}
            /* 小精灵会话弧 — 空态双入口：有可续会话才接线（无历史/读取失败 →
               双 prop 缺席，hero 字节同形——251 点名行同款零噪音门）。 */
            {...(heroLatest !== null ? { onResumeLatest, onAskFromHistory } : {})}
            /* 弧 T4（用户报障 12-17）→ 12-18 去卡片化：系统通知行组并入
               hero 构图（简洁面同律；onTrustAction 缝不接，行内退指路文案
               兜底）。 */
            {...(bootNotices.length > 0 ? { systemRow: <BootSummaryBar notices={bootNotices} /> } : {})}
          />
        ) : null}
        <HistoryList
          history={history}
          onAction={onErrorAction}
          onOpenFile={onHistoryOpenFile}
          /* ω99-258: the fork face — hover 岔开 (advanced/buddy 的共享列；SimpleMode
              与 pet 车道不挂此列，结构隔离零渲染) + 岔轮 ⑂ 徽标 (keys as a PROP —
              the memoized list re-renders on exactly the badge update). */
          onForkTurn={onForkTurn}
          /* 2026-12-10 会话流四修 Task3: the bubble chain's 复制 receipt
              channel (「已复制」/「⚠️ 剪贴板不可用」 rides the App notice). */
          notify={notify}
          forkBadgeKeys={forkBadgeKeys}
          /* 0.3.82: the shared EditCard's live in-flight flag — an
              IDENTITY-STABLE path set (content-equal frames keep the
              previous Set) so streaming frames re-render nothing unless the
              running-edit set itself changed. */
          runningEditPaths={runningEditPaths}
          /* 2026-12-10 会话流四修 Task5（spec §3）— ⏳ 排队气泡：queued 挂在
              DriverStatus（主车道位；副车道快照尚无该字段——车道视图暂无
              气泡，缝留待 lane snapshot 增字段），渲染于 HistoryList 尾部；
              立即发送/撤销动作链同住气泡（既有 ⏳ 行 Task6 退役）。 */
          queued={viewingMain ? status?.queued : undefined}
          onSteerNow={onSteerNow}
          onRecallSteer={onRecallSteer}
          /* 147 走查弧 E（问题 1）+ 148 弧 F：高级/buddy 面欢迎态普通通知去
             史区（可见性义务随摘要条迁走——简洁面 146 弧 A 同款门）；非空面
             零改。 */
          hidePlainNotices={hidePlainNotices}
        />
        {viewingMain && status?.planBoard != null ? (
          <PlanReview plan={status.planBoard} busy={busy} onSubmit={onSubmit} />
        ) : null}
        {/* 弧 C：LiveArea 是主车道的 live 面（副车道 v1 无 live 数据——车道
            busy 由发送主钮两态表达——busy 空输入=停止、非空=排队发送，
            弧 G ③ 后 interrupt chip 已退役）。工具卡弧 Task 5：history
            与 HistoryList 同源线程进来——LiveArea 的 busy 行 dedup
            （busyToolHasCard）要对着史判断「这次写是否已落卡」。 */}
        {busy && ask === null && view.live !== undefined ? (
          <LiveArea live={view.live} history={history} onDetachTool={onDetachTool} />
        ) : null}
      </div>
      <JumpBottomButton show={showJumpBottom} onJump={jumpToBottom} />
      {/* ω99-286（续，标记见上）— 断点续跑入口：恢复到「未完成」会话后，
          聊天区一条「继续跑上次没完成的任务」（armed-branch 同款行动横幅
          面——行动态与它引导的 composer 同住；旧 server 的行无 unfinished
          字段 → 永不 arm → 零渲染。SimpleMode/pet 车道不挂此列，零渲染）。 */}
      {/* ω99-289（续，标记见上）— 同一横幅槽一槽分语：errored 面（重启
          arm/live 错误卡同文案同发射口）「重试上次失败的任务」；unfinished
          面 286 文案逐字。旧 server 的行无两字段 → 两面都不渲染。 */}
      {/* 多 driver 并发（09-17 用户令）：断点续跑/失败重试横幅退役——任务在
          车道里继续跑，切回来看到的就是实时状态；真停了的会话用户自己发
          消息继续即可（横幅鸡肋且易误触）。 */}
      {/* ω99-258: the armed-branch banner — the branch point is picked, the
          original text is in the composer below; 取消 voids the arm. Action
          state belongs with the composer it steers (chat-top banners are
          informational; this one changes what the next send DOES). */}
      {armedEdit !== null ? <ArmedBranchBanner n={armedEdit.n} onCancel={cancelArmedEdit} /> : null}
      {/* workspace-ux B3: the agent-root confirm card — the permission-ask
          slot's form, ABOVE the composer and deliberately OUTSIDE its mount
          conditional: an ask / resume / clear takeover of the composer slot
          must never take the pending root decision with it. Dismissal is a
          decision (or a queued switch's settle), nothing else. */}
      {rootCard !== null ? (
        <AgentRootCard
          panelRoot={rootCard.panelRoot}
          agentRoot={rootCard.agentRoot}
          queued={rootCard.queued}
          onSwitch={onAgentRootSwitch}
          onKeep={onAgentRootKeep}
        />
      ) : null}
      {/* settings-trial r7: the permission ask renders INLINE — the
          agent-root card's slot sibling, ABOVE the composer (which already
          unmounts while the ask pends: the InputBox conditional below). No
          scrim, no root-level modal — the conversation stays visible and
          scrollable while the ask pends (this column is advanced + buddy's;
          SimpleMode keeps its own in-place approval card and never mounts
          this element). The answer lane is the old mount's, verbatim. */}
      {ask !== null ? (
        <PermissionModal
          ask={ask}
          onChoose={(answer) => {
            void client.answerPermission(answer.allow, answer.reason, answer.scope).catch(() => { /* parked ask resolved elsewhere */ });
          }}
        />
      ) : null}
      {/* 借鉴弧 α1（Codex 0.154 思想）— the parked ask_user clarification
          card: the permission card's slot sibling (a question, not a risk —
          accent-tinted, the AgentRootCard informational precedent). A chip
          pick or a typed answer resolves the tool and the run CONTINUES
          (nothing restarts); Esc/「让 agent 自行决定」dismissing resolves
          the tool as its decide-yourself error result. Permission asks
          outrank it when both somehow pend. */}
      {ask === null && pendingAsk !== null ? (
        <AskUserCards
          inline={true}
          question={pendingAsk.question}
          options={pendingAsk.options}
          onAnswer={(answer) => {
            void client.answerAskUser(answer).catch(() => { /* parked ask resolved elsewhere */ });
          }}
          onDismiss={() => {
            void client.answerAskUser().catch(() => { /* parked ask resolved elsewhere */ });
          }}
        />
      ) : null}
      {ask === null && resumeRows === null && !clearPending ? (
        // 工作区 chip（ω99-307 #457）：仅 buddy 模式挂 LEAD 槽。工作区切换
        // 此前只有两个家——极简 composer 的 WorkspaceChip 与高级模式 FileTree
        // 树顶切换器；buddy 丢 IDE 面板后三面皆无入口。高级面不传（树顶
        // 切换器是它唯一的家——ω99-298 单一交互家纪律），极简自有 SimpleMode
        // 的同款接线，byte 级不重不漏。onPick/onOpenOther 复用 App 级既有缝：
        // pick 只动文件面板根，AgentRootCard 在同一列内问 agent 是否跟随。
        <>
          {/* ω99-316 (/btw 侧问): the advanced column's side-QA lane —
              ABOVE the composer, OUTSIDE its mount semantics (an ask
              takeover keeps the bubbles; they are not composer state). */}
          <SideQaLane qas={sideQas} onPromote={promoteSideQa} />
          <InputBox
          busy={busy}
          mode={(["workspace", "ask", "auto", "plan"] as const).includes(view.mode as never) ? (view.mode as ShieldMode) : "workspace"}
          commands={commands}
          connected={connected}
          onSubmit={onSubmit}
          onInterrupt={onInterrupt}
          onShield={onShield}
          onCycleMode={onCycleMode}
          onDraftApplied={onDraftApplied}
          onMentionApplied={onMentionApplied}
          history={inputHistory}
          onHistoryChange={onInputHistory}
          onBufferChange={onBufferChange}
          onImagesChange={onImagesChange}
          onImageSeedApplied={onImageSeedApplied}
          onFilesChange={onFilesChange}
          onFileSeedApplied={onFileSeedApplied}
          idlePlaceholder={composerTip}
          slashChip={true}
          // 输入框下方模型/强度 chips（spec 2026-08-28 §2.6）：模型走现有
          // ModelPicker 弹窗；强度提交 /effort 并刷新 settings 快照让 chip
          // 标签跟上（gateStatus 是 connect 时拉的，不刷会滞后一轮）。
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
                notify(`强度 → ${effortTierLabel(level)} — 下一轮生效`); // 148 弧 F：档名双显人话
                refreshGateStatus();
              })
              .catch((e: unknown) => notify(`/effort 失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-202: #8
          }}
          effortProviderLabel={providerCardLabel(gateStatus, viewModel?.provider)}
          onPersistEffortDefault={persistEffortProviderDefault}
          {...(uiMode === "buddy"
            ? {
                controlsLead: (
                  <WorkspaceChip
                    client={client}
                    root={panelRoot}
                  bootRoot={bootRoot !== "" ? bootRoot : undefined}
                    connected={connected}
                    onPick={onSwitchWorkspace}
                    onOpenOther={onOpenOtherWorkspace}
                    labelName={agentRoot !== "" ? pathName(agentRoot) : undefined}
                    labelPath={agentRoot !== "" ? agentRoot : undefined}
                  />
                ),
              }
            : {})}
          {...(editDraft !== null ? { draft: editDraft } : seedDraft !== null ? { draft: seedDraft } : {})}
          {...(imageSeed !== null ? { imageSeed } : {})}
          {...(fileSeed !== null ? { fileSeed } : {})}
          {...(mentionArm !== null ? { mention: mentionArm } : {})}
          onSideAsk={askSideQuestion}
        />
        </>
      ) : null}
    </>
  );
}
