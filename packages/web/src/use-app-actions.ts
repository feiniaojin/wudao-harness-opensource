// 145 下弧③（App 三壳拆分，纯搬家）：App 的动作族自 App.tsx 外提——
// onSubmit（前端命令路由 + 纯文本/图片/文件三提交面 + 失败 rearm 种子缝）
// 与十个薄 op handler（打断/错误行重发/召回/立即发送/脱离/权限两答/
// 档位切换/预填/草稿落地）。纯回调无效应，钩子位随原声明序（在
// useSideLane 之前——旁问族消费 onSubmit 的缝不变）；行为与注释零变。
import { useCallback, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { ImageAttachmentRefWire, FileBlockWire, SessionRow, UiClient } from "./protocol.js";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import type { LaneView } from "./use-lane-view.js";
import type { SlashCommandInfo } from "./slash.js";
import { formatSlashHelp } from "./slash.js";
import { parseFrontendCommand } from "./frontend-commands.js";
import { makeDetachHandler } from "./detach-op.js";
import type { NotifyFn } from "./notice-variant.js";
import type { ComposerImageInput, ComposerFileInput } from "./attachments.js";
import { attachmentSendErrorText, fileSendErrorText } from "./attachments.js";
import type { ShieldMode } from "./components/ShieldSelector.js";
import { FALLBACK_FRONTEND_NOTE, modeReceipt } from "./components/app-consts.js";

export interface AppActionsInput {
  readonly client: UiClient;
  readonly notify: NotifyFn;
  readonly commands: readonly SlashCommandInfo[];
  readonly busy: boolean;
  readonly resumeRows: readonly SessionRow[] | null;
  readonly composerVM: ComposerView;
  readonly view: LaneView;
  readonly armFromTurn: (n: number) => void;
  readonly onTurnTook: (text: string) => void;
  readonly setResumeRows: Dispatch<SetStateAction<readonly SessionRow[] | null>>;
  readonly setResumeIntent: Dispatch<SetStateAction<"resume" | "followup">>;
  readonly setClearPending: Dispatch<SetStateAction<boolean>>;
  readonly setEditDraft: Dispatch<SetStateAction<{ readonly text: string; readonly nonce: number } | null>>;
  readonly setSeedDraft: Dispatch<SetStateAction<{ readonly text: string; readonly nonce: number } | null>>;
}

/** App 的动作族（自 App.tsx 外提，行为零变）。 */
export function useAppActions(input: AppActionsInput) {
  const { client, notify, commands, busy, resumeRows, composerVM, view, armFromTurn, onTurnTook, setResumeRows, setResumeIntent, setClearPending, setEditDraft, setSeedDraft } = input;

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
          imageBlocks = hasImages ? (await client.attachmentSave(images)).map((ref) => ({ kind: "image" as const, ref })) : undefined;
        } catch (e: unknown) {
          // r5 P4: the store's admission failures (TOO_MANY_IMAGES /
          // IMAGES_TOO_LARGE) map to Chinese with the code in parens; every
          // other error passes through verbatim.
          notify(`图片发送失败：${attachmentSendErrorText(e instanceof Error ? e.message : String(e))}`, "warn");
          return false;
        }
        try {
          fileBlocks = hasFiles ? await client.fileSave(files) : undefined;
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
    // void：onSubmit 可能返回 Promise（draft lease），此处显式弃值不悬挂。
    void onSubmitRef.current(text);
  }, []);

  // M63 §D: the simple approval card's buttons land here (same op the modal
  // uses — the two skins share one path). The PROMISE is the caller's lock:
  // resolved-true marks the ask answered; a rejection leaves the card
  // answerable (review LOW — the flag may no longer be set before the op
  // settles).
  const onAnswerPermission = useCallback((allow: boolean): Promise<boolean> => {
    // 2026-12-20 运行中切换会话弧：车道视图应答车道自己的权限卡（T2 的 sid 面）。
    return client.answerPermission(allow, undefined, undefined, view.sid === null ? undefined : view.sid);
  }, [client, view.sid]);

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
      .setMode(mode, view.sid === null ? undefined : view.sid) // 2026-12-20：车道视图切该车道的护盾
      .then(() => notify(`权限档 → ${modeReceipt(mode)}`))
      .catch((e: unknown) => notify(`权限档切换失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [client, notify, view.sid]);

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

  return { onSubmit, onInterrupt, onErrorAction, onAnswerPermission, onRecallSteer, onSteerNow, onDetachTool, onAnswerAskUser, onShield, onPrefill, onDraftApplied, onCycleMode };
}
