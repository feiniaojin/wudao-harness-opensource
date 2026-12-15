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
//
// 146 真机走查弧 A（问题 2+3）：本组件多两个透传面——
//   · summaryBar：欢迎面的可折叠系统状态摘要条（BootSummaryBar），渲染在
//     输入卡正上方（贴输入框——问题 5 的构图收束）；SimpleMode 只在会话
//     为空时装配，非空面零渲染。
//   · controlsMore + sideAskArmed 受控对：工具行收敛（toolbarCompact）后
//     次级控件收进「⋯ 更多」弹出（ComposerMore——SimpleMode 装配，经
//     controlsPrefix 槽入列）；「顺便问」的 armed 态由 SimpleMode 持有，
//     本组件纯透传给 InputBox 的受控对（submit 路由与弹出 toggle 同源）。
import type { DriverStatus, Mode } from "../protocol.js";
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
  /** 146 走查弧 A（问题 3）：模型/思考强度/权限档/工作区/顺便问全部收进
   *  「⋯ 更多」弹出（ComposerMore——SimpleMode 装配后经 controlsMore 传入；
   *  本组件不再向 InputBox 内联线程化模型/强度 props——行内只留附件+发送）。 */
  /** 146 走查弧 A（问题 2+5）：欢迎面摘要条（BootSummaryBar）——渲染在
   *  输入卡正上方（.simple-composer 首位）；缺席零渲染。 */
  readonly summaryBar?: React.ReactNode;
  /** 146 走查弧 A（问题 3）：「⋯ 更多」弹出（ComposerMore）——经
   *  controlsPrefix 槽入工具行（附件之后）；缺席零渲染。 */
  readonly controlsMore?: React.ReactNode;
  /** 146 走查弧 A：「顺便问」armed 态受控对（InputBox 的受控对纯透传——
   *  SimpleMode 持有，ComposerMore 的 toggle 与 submit 路由同源）。 */
  readonly sideAskArmed?: boolean;
  readonly onSideAskArmedChange?: (armed: boolean) => void;
  /** ω99-316 (/btw 侧问): the「顺便问」chip's submit lane (InputBox's prop,
   *  forwarded the same way; busy/idle the side lane bypasses 排队/注入
   *  routing). Absent keeps the composer byte-identical. */
  readonly onSideAsk?: (text: string) => void;
  /** doc-138 — the App-held submitted-prompt history (InputBox's controlled
   *  pair, forwarded so the App-level holder survives this composer's
   *  remounts). */
  readonly history?: InputHistory;
  readonly onHistoryChange?: (h: InputHistory) => void;
}): React.JSX.Element {
  const { busy, mode, commands, connected, ctx, onSubmit, onSideAsk, onInterrupt, onCycleMode, onShield, onDraftApplied, draft, history, onHistoryChange, onBufferChange, onImagesChange, imageSeed, onImageSeedApplied, onFilesChange, fileSeed, onFileSeedApplied, summaryBar, controlsMore, sideAskArmed, onSideAskArmedChange } = props;
  return (
    <div className="simple-composer">
      {summaryBar}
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
        toolbarCompact={true}
        controlsPrefix={controlsMore}
        controlsSuffix={<ContextMeter ctx={ctx} />}
        onDraftApplied={onDraftApplied}
        onBufferChange={onBufferChange}
        onImagesChange={onImagesChange}
        onImageSeedApplied={onImageSeedApplied}
        onFilesChange={onFilesChange}
        onFileSeedApplied={onFileSeedApplied}
        {...(sideAskArmed !== undefined ? { sideAskArmed } : {})}
        {...(onSideAskArmedChange !== undefined ? { onSideAskArmedChange } : {})}
        {...(imageSeed !== undefined ? { imageSeed } : {})}
        {...(fileSeed !== undefined ? { fileSeed } : {})}
        {...(draft !== undefined ? { draft } : {})}
        {...(history !== undefined ? { history, ...(onHistoryChange !== undefined ? { onHistoryChange } : {}) } : {})}
      />
    </div>
  );
}
