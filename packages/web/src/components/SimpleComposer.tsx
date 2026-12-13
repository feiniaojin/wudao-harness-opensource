// SimpleComposer — M63 §D: the 简洁模式 input area around the shared
// InputBox. 会话流四修 Task6（spec §3.4 统一拍板）: the busy-send 发送档
// chips and the parked chips are RETIRED — a busy submit
// rides the submit seam straight to the driver, whose server-side queue
// (Task4) holds it and whose ⏳ bubble (Task5, the history tail) is the
// queue's ONE face. M64-visual §2: the permanent shield row is GONE — the
// three-shield permission selector (research 35 #4, B's component) rides the
// composer card's toolbar row through InputBox's controlsPrefix; the context
// ring keeps its controlsSuffix slot beside the send button.
// inkline Task 7 (spec §2): ContextMeter renders the inline `.ctx` there.
import type { DriverStatus, Mode } from "../protocol.js";
import type { RecentModel } from "../recent-models-store.js";
import type { SlashCommandInfo } from "../slash.js";
import type { ComposerImageDraft, ComposerFileDraft, SubmitWithImages } from "../attachments.js";
import type { InputHistory } from "../input-state.js";
import { InputBox } from "./InputBox.js";
import { ContextMeter } from "./ContextMeter.js";
import type { ShieldMode } from "./ShieldSelector.js";

export function SimpleComposer(props: {
  readonly busy: boolean;
  readonly mode: Mode;
  readonly commands: readonly SlashCommandInfo[];
  readonly connected: boolean;
  readonly ctx: DriverStatus["ctxTokens"];
  /** The widened submit seam (SimpleMode threads App's onSubmit through —
   *  busy submits go DIRECT; the driver's queue or refusal owns the rest). */
  readonly onSubmit: SubmitWithImages;
  readonly onInterrupt: () => void;
  readonly onCycleMode: () => void;
  readonly onShield: (mode: ShieldMode) => void;
  /** Clears the armed draft once the composer applied it. */
  readonly onDraftApplied: () => void;
  readonly draft?: { readonly text: string; readonly nonce: number };
  /** ui-review-r2 I1/I4: the buffer-report seam (InputBox's prop, forwarded
   *  so the simple shell's composer feeds the same App-held ref). */
  readonly onBufferChange?: (text: string) => void;
  /** M79b: the image-rail park seam (InputBox's props, forwarded the same
   *  way — staged images survive an ask takeover in BOTH shells). */
  readonly onImagesChange?: (drafts: readonly ComposerImageDraft[]) => void;
  readonly imageSeed?: { readonly drafts: readonly ComposerImageDraft[]; readonly nonce: number };
  readonly onImageSeedApplied?: () => void;
  /** ω99-55: the file-rail park seam (the image seam's discipline). */
  readonly onFilesChange?: (drafts: readonly ComposerFileDraft[]) => void;
  readonly fileSeed?: { readonly drafts: readonly ComposerFileDraft[]; readonly nonce: number };
  readonly onFileSeedApplied?: () => void;
  /** 输入框下方模型/强度 chips（spec 2026-08-28 §2.6）：纯透传给 InputBox。
   *  onPickModel 携带 (model, provider)——同端点走 /model、跨端点走 /provider。 */
  readonly modelLabel?: string | null;
  readonly modelProvider?: string;
  readonly modelChoices?: readonly { readonly provider: string; readonly model: string; readonly source: string }[] | null;
  /** (ω99-218 #3 续) 最近使用对，纯透传给 InputBox 的 ModelSelector（零喂
   *  = 旧行为）。 */
  readonly modelRecent?: readonly RecentModel[] | null;
  readonly onPickModel?: (model: string, provider: string) => void;
  readonly onPersistModelDefault?: () => void;
  readonly effort?: string | null;
  readonly efforts?: readonly string[];
  readonly onPickEffort?: (level: string) => void;
  /** 推理档 chip 的持久化脚 (S5)：EffortSelector 的 {provider} footer——同
   *  effort 款纯透传给 InputBox（ω99-234: 语言三件 prop 退役——迁设置页）。 */
  readonly effortProviderLabel?: string;
  readonly onPersistEffortDefault?: () => void;
  /** 极简工作空间切换（spec §3.1）：InputBox 的 LEAD 槽透传——SimpleMode
   *  塞 WorkspaceChip 进来（📎 左边首位）。 */
  readonly controlsLead?: React.ReactNode;
  /** ω99-316 (/btw 侧问): the「顺便问」chip's submit lane (InputBox's prop,
   *  forwarded the same way — busy/idle the side lane bypasses 排队/注入
   *  routing). Absent keeps the composer byte-identical. */
  readonly onSideAsk?: (text: string) => void;
  /** doc-138 — the App-held submitted-prompt history (InputBox's controlled
   *  pair, forwarded so the App-level holder survives this composer's
   *  remounts). */
  readonly history?: InputHistory;
  readonly onHistoryChange?: (h: InputHistory) => void;
}): React.JSX.Element {
  const { busy, mode, commands, connected, ctx, onSubmit, onSideAsk, onInterrupt, onCycleMode, onShield, onDraftApplied, draft, history, onHistoryChange, onBufferChange, onImagesChange, imageSeed, onImageSeedApplied, onFilesChange, fileSeed, onFileSeedApplied, modelLabel, modelProvider, modelChoices, modelRecent, onPickModel, onPersistModelDefault, effort, efforts, onPickEffort, effortProviderLabel, onPersistEffortDefault, controlsLead } = props;
  return (
    <div className="simple-composer">
      <InputBox
        busy={busy}
        mode={mode}
        commands={commands}
        connected={connected}
        onSubmit={onSubmit}
        onSideAsk={onSideAsk}
        onInterrupt={onInterrupt}
        onShield={onShield}
        onCycleMode={onCycleMode}
        idlePlaceholder="用大白话描述你想构建什么"
        // Task6: the busy placeholder keeps the queue semantics (Task4's
        // busy-submit default) — the lane toggle that used to live here
        // retired with the local parked queue.
        busyPlaceholder="排队发送 —— 当前任务结束后处理"
        controlsLead={controlsLead}
        controlsSuffix={<ContextMeter ctx={ctx} />}
        onDraftApplied={onDraftApplied}
        onBufferChange={onBufferChange}
        onImagesChange={onImagesChange}
        onImageSeedApplied={onImageSeedApplied}
        onFilesChange={onFilesChange}
        onFileSeedApplied={onFileSeedApplied}
        modelLabel={modelLabel}
        modelProvider={modelProvider}
        modelChoices={modelChoices}
        modelRecent={modelRecent}
        onPickModel={onPickModel}
        onPersistModelDefault={onPersistModelDefault}
        effort={effort}
        efforts={efforts}
        onPickEffort={onPickEffort}
        {...(effortProviderLabel !== undefined ? { effortProviderLabel } : {})}
        {...(onPersistEffortDefault !== undefined ? { onPersistEffortDefault } : {})}
        {...(imageSeed !== undefined ? { imageSeed } : {})}
        {...(fileSeed !== undefined ? { fileSeed } : {})}
        {...(draft !== undefined ? { draft } : {})}
        {...(history !== undefined ? { history, ...(onHistoryChange !== undefined ? { onHistoryChange } : {}) } : {})}
      />
    </div>
  );
}
