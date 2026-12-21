// 145 下弧③（App 三壳拆分，纯搬家）：简洁面壳自 App.tsx 外提——App 的
// uiMode 三岔 simple 位原样迁出（simpleStatus 车道视图派生 + SimpleMode 的
// props 线程化 + 面内三个 inline 缝：onOpenFile 换面开门/onScrollReport
// 滚动位报告/onPickEffort 强度档），行为零变。Props 走「hook 结果整传 +
// 组件内解构」：actions/drafts/sideLane/modelDefaults/roots 五个整对象 +
// 独标量缝——App 的同名变量原样喂入，JSX 逐字节同形（145 M5/蓝图 P3-5）。
import type { Dispatch, SetStateAction } from "react";
import { useCallback } from "react";
import type { DriverStatus, HistoryEntry, SettingsStatus, SlashCommandInfo, UiClient } from "../protocol.js";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import type { LaneView } from "../use-lane-view.js";
import type { useAppActions } from "../use-app-actions.js";
import type { useComposerDrafts } from "../use-composer-drafts.js";
import type { useSideLane } from "../use-side-lane.js";
import type { useModelDefaults } from "../use-model-defaults.js";
import type { useWorkspaceRoots } from "../use-workspace-roots.js";
import type { ChatScrollSeed } from "../use-jump-bottom.js";
import type { InputHistory } from "../input-state.js";
import type { NotifyFn } from "../notice-variant.js";
import { SimpleMode } from "./SimpleMode.js";
import { providerCardLabel } from "./app-panels.js";
// 148 弧 F：强度回执的档名双显词源（app-consts 单一词源）。
import { effortTierLabel } from "./app-consts.js";

export type AppUiMode = "simple" | "buddy" | "advanced";

/** The 简洁面壳 — the App-held simple branch（自 App.tsx 外提，行为零变）。 */
export function SimpleShell(props: {
  readonly client: UiClient;
  readonly status: DriverStatus | null;
  readonly view: LaneView;
  readonly history: readonly HistoryEntry[];
  readonly connected: boolean;
  readonly commands: readonly SlashCommandInfo[];
  readonly actions: ReturnType<typeof useAppActions>;
  readonly notify: NotifyFn;
  readonly drafts: ReturnType<typeof useComposerDrafts>;
  readonly editDraft: { readonly text: string; readonly nonce: number } | null;
  readonly sideLane: ReturnType<typeof useSideLane>;
  readonly modelDefaults: ReturnType<typeof useModelDefaults>;
  readonly roots: ReturnType<typeof useWorkspaceRoots>;
  readonly composerVM: ComposerView;
  readonly viewModel: DriverStatus["model"] | undefined;
  readonly gateStatus: SettingsStatus | null;
  readonly refreshGateStatus: () => void;
  readonly inputHistory: InputHistory;
  readonly setInputHistory: Dispatch<SetStateAction<InputHistory>>;
  readonly onHistoryOpenFile: (path: string) => void;
  readonly armFaceSwap: () => void;
  readonly setUiMode: Dispatch<SetStateAction<AppUiMode>>;
  readonly scrollSeed: ChatScrollSeed | null;
  readonly onScrollReport: (top: number) => void;
}): React.JSX.Element {
  const { client, status, view, history, connected, commands, actions, notify, drafts, editDraft, sideLane, modelDefaults, roots, composerVM, viewModel, gateStatus, refreshGateStatus, inputHistory, setInputHistory, onHistoryOpenFile, armFaceSwap, setUiMode, scrollSeed, onScrollReport } = props;
  const { onSubmit, onInterrupt, onCycleMode, onAnswerPermission, onRecallSteer, onSteerNow, onDetachTool, onAnswerAskUser, onShield, onDraftApplied } = actions;
  const { onBufferChange, onImagesChange, onImageSeedApplied, onFilesChange, onFileSeedApplied, seedDraft, setSeedDraft, draftRef, imageSeed, fileSeed } = drafts;
  const { sideQas, askSideQuestion, promoteSideQa } = sideLane;
  const { pickModel, persistModelDefault, recentModels, persistEffortProviderDefault } = modelDefaults;
  const { panelRoot, bootRoot, switchPanelRoot, onOpenOtherWorkspace, rootCard, onAgentRootSwitch, onAgentRootKeep } = roots;

  // 弧 C — 简洁模式的车道视图：live/planBoard/queued 是主车道内容，车道视图
  // 下掩空；busy 换车道位；pendingPermission 保留（停靠审批处处可答）。
  const viewingMain = view.viewingMain;
  const simpleStatus =
    viewingMain || status === null
      ? status
      : { ...status, busy: view.busy, planBoard: null, queued: [], live: { reasoning: "", answer: "", busyTools: [] } };

  // M63 §D: the novice projection — same snapshot, same submit path,
  // single-column layout with its own widgets (SimpleMode owns the
  // composition; the permission ask is answered in-place there, not by
  // the modal).
  // 144 P4 §1（模式切换去重载）：scrollSeed/滚动位镜像报告穿层进
  // 简洁面——与共享列同一镜像，换面时 armFaceSwap 读到它的现值。
  // 146 弧 C（复走查 1）：摘要条 [去信任] 的行动入口——预填 /trust 进输入框
  // （既有 seedDraft 缝，/edit 同路；用户可见可改再发送——信任是重大动作，
  // 预填不代发）。泊车草稿非空时不覆盖，改 toast 指路。
  const onTrustAction = useCallback((): void => {
    if (draftRef.current.trim() !== "") {
      notify("输入框有未发送的内容，未替你填入——清空后点「去信任」，或直接输入 /trust", "info");
      return;
    }
    setSeedDraft((cur) => ({ text: "/trust", nonce: (cur?.nonce ?? 0) + 1 }));
  }, [draftRef, notify, setSeedDraft]);
  return (
    <SimpleMode
      status={simpleStatus}
      history={history}
      connected={connected}
      commands={commands}
      onSubmit={onSubmit}
      scrollSeed={scrollSeed}
      onScrollReport={onScrollReport}
      // 工具卡弧 Task 6: the unified card's onOpenFile seam — the SAME
      // onHistoryOpenFile line ChatColumn's advanced assembly rides (the
      // App's stable open-tab callback; fv-chip / edit diff path chip →
      // 文件 tab).
      // 终审 M：极简面无 IDE 壳，chip 的文件 tab 无处落——切回高级面再开
      // tab（承诺兑现），toast 说明跳转。（外提注：壳挂载即 uiMode==="simple"
      //——App 侧的同名卫兵在本位恒真，随迁去壳。）
      onOpenFile={(path: string): void => {
        armFaceSwap(); // 144 P4 §1：就地换面同款滚动位保序
        setUiMode("advanced");
        notify(`已切换到高级模式打开 ${path}`);
        onHistoryOpenFile(path);
      }}
      onSideAsk={askSideQuestion}
      view={view}
      sideQas={sideQas}
      onPromoteSideQa={promoteSideQa}
      onInterrupt={onInterrupt}
      onCycleMode={onCycleMode}
      onAnswerPermission={onAnswerPermission}
      onRecallSteer={onRecallSteer}
      onDetachTool={onDetachTool}
      pendingAsk={status?.pendingAskUser ?? null}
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
            notify(`强度 → ${effortTierLabel(level)} — 下一轮生效`); // 148 弧 F：档名双显人话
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
      onTrustAction={onTrustAction}
      inputHistory={inputHistory} onInputHistory={setInputHistory}
      {...(editDraft !== null ? { draft: editDraft } : seedDraft !== null ? { draft: seedDraft } : {})}
      {...(imageSeed !== null ? { imageSeed } : {})}
      {...(fileSeed !== null ? { fileSeed } : {})}
    />
  );
}
