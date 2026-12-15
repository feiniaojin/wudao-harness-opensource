// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——composer 草稿泊车族：App 侧的
// buffer/图片轨/文件轨镜像（ref-not-state 纪律）、三对 seed/park 缝、
// 截图快问的草稿 mint、以及隐藏/复挂/换壳/换会话时的草稿重武装效应。
// 行为与注释随迁零变；语义见原注（M79b I1 parity / ω99-55 / ω99-116 P1 /
// ui-review-r2 I1 / 弧 C 分键）。
import { useCallback, useEffect, useRef, useState } from "react";
import { admitFiles, createDraft, releaseDraft } from "./attachments.js";
import type { ComposerFileDraft, ComposerImageDraft } from "./attachments.js";
import { WUDAO_SCREENSHOT_EVENT, screenshotFileFromPayload } from "./screenshot-ask.js";
import { tauriListenEvent } from "./tauri-invoke.js";
import type { NoticeVariant } from "./notice-variant.js";

export interface ComposerDraftsInput {
  readonly notify: (text: string, variant?: NoticeVariant) => void;
  /** 输入面被 ask/picker/confirm/settings 遮蔽（App 处算好传入）。 */
  readonly inputHidden: boolean;
  readonly uiMode: "simple" | "buddy" | "advanced";
  /** 正在看的会话（弧 C 分键：A 会话的草稿绝不落进 B 会话的 composer）。 */
  readonly sessionId: string | null;
}

/** composer 草稿泊车族的 App 缝（P5 T5.3 自 App.tsx 外提，行为零变）。 */
export function useComposerDrafts(input: ComposerDraftsInput) {
  const { notify, inputHidden, uiMode, sessionId } = input;
  // ui-review-r2 I1: the composer buffer's App-side mirror. A REF, not
  // state — the buffer changes per keystroke and none of that churn may
  // re-render the shell; readers: the parked-draft seed below (restore after
  // an ask/modal unmount) and the workspace-switch guard (an unsent draft
  // must not silently die with the page).
  const draftRef = useRef("");
  const onBufferChange = useCallback((text: string): void => {
    draftRef.current = text;
  }, []);
  // M79b (I1 parity): the image rail's App-side mirror — same ref-not-state
  // discipline. The composer parks its drafts here on unmount; the seed below
  // re-arms them into the next mount (staged images survive an ask takeover).
  // Ownership: while parked here, the blob URLs stay LIVE (the composer
  // skipped its revoke); a session-switch drop (below) releases them.
  const parkedImagesRef = useRef<readonly ComposerImageDraft[]>([]);
  const onImagesChange = useCallback((drafts: readonly ComposerImageDraft[]) => {
    parkedImagesRef.current = drafts;
  }, []);
  const [imageSeed, setImageSeed] = useState<{ readonly drafts: readonly ComposerImageDraft[]; readonly nonce: number } | null>(null);
  const onImageSeedApplied = useCallback((): void => {
    setImageSeed(null);
  }, []);
  // ω99-55: the file rail's park/seed pair (the image seam's discipline; no
  // blob URLs to release — the drafts are plain File holders).
  const parkedFilesRef = useRef<readonly ComposerFileDraft[]>([]);
  const onFilesChange = useCallback((drafts: readonly ComposerFileDraft[]) => {
    parkedFilesRef.current = drafts;
  }, []);
  const [fileSeed, setFileSeed] = useState<{ readonly drafts: readonly ComposerFileDraft[]; readonly nonce: number } | null>(null);
  const onFileSeedApplied = useCallback((): void => {
    setFileSeed(null);
  }, []);
  // I1: the seed armed on a hidden→visible composer transition. The
  // composers unmount whenever an ask / the resume picker / the clear
  // confirm / the settings page / a mode swap takes the input area, and the
  // draft lived in their local state — a permission ask popping mid-typing
  // ate the text. The remount re-arms the parked buffer through the SAME
  // draft seam /edit uses.
  const [seedDraft, setSeedDraft] = useState<{ readonly text: string; readonly nonce: number } | null>(null);

  // ω99-116 (P1): 截图快问 — the ⌥⌘S capture arrives as {data,mediaType}
  // on the Tauri event bus (Rust stays silent on Esc; the strict guard is
  // the second line of defense). Mint it into the composer's image rail
  // through the SAME parked-rail seam an ask/modal unmount uses
  // (imageSeed): the screenshot is a deletable DRAFT — 用户看得见、可删、
  // 配一句话发送。不抢焦点（110 划词同哲学——用户在哪就在哪，图在 rail
  // 里等下次聚焦）；截了不发=不存盘——mint 只造 blob-URL 草稿，
  // attachmentSave 是 submit-only（M79b 构造性语义）。镜像先行：即使
  // composer 未挂（ask/modal 占位），merged 也先进 parkedImagesRef，
  // 重挂时经 seed 双路径收敛到同一份。
  useEffect(() => {
    let dead = false;
    let off: (() => void) | null = null;
    void tauriListenEvent(WUDAO_SCREENSHOT_EVENT, (p) => {
      const file = screenshotFileFromPayload(p);
      if (file === null) return; // Esc 取消/畸形载荷——零草稿零报错
      const { accepted, notice } = admitFiles([file], parkedImagesRef.current);
      if (notice !== null) notify(notice, "warn"); /* 144 P1：拒收串无前缀后 warn 走显式参数 */
      if (accepted.length === 0) return;
      const merged = [...parkedImagesRef.current, ...accepted.map((f) => createDraft(f))];
      parkedImagesRef.current = merged;
      setImageSeed((cur) => ({ drafts: merged, nonce: (cur?.nonce ?? 0) + 1 }));
    }).then((unlisten) => {
      if (dead) unlisten?.();
      else off = unlisten;
    });
    return () => {
      dead = true;
      off?.();
    };
  }, [notify]);

  // ui-review-r2 I1: the parked-draft seed. The input area hides when an
  // ask / the resume picker / the clear confirm / the settings page takes the
  // surface (and every mode swap replaces the composer COMPONENT); on each
  // such transition the parked buffer (draftRef) re-arms through the SAME
  // draft seam /edit uses, so the text the user was typing survives the
  // interruption. TUI parity: a confirmed /clear does NOT drop the parked
  // draft — only a real submit ever consumes the buffer.
  const inputStateRef = useRef<{ hidden: boolean; mode: "simple" | "buddy" | "advanced"; session: string | null }>({ hidden: false, mode: "advanced", session: null });
  useEffect(() => {
    const prev = inputStateRef.current;
    const unhide = prev.hidden && !inputHidden;
    const swap = prev.mode !== uiMode;
    // 弧 C：分键到「正在看的会话」——A 会话的草稿不落进 B 会话的 composer。
    const sessionSwitched = prev.session !== sessionId;
    // r2-review MINOR: a parked draft must not ride a session SWITCH — text
    // typed against session A stays out of session B's fresh composer. The
    // /clear non-drop (TUI parity) is unchanged: same session, buffer kept.
    if (unhide && sessionSwitched) {
      draftRef.current = "";
      // M79b: staged images follow the same rule — and unlike text they hold
      // resources, so the drop RELEASES them (the parked URLs stay live only
      // while they can still be re-armed).
      for (const d of parkedImagesRef.current) releaseDraft(d);
      parkedImagesRef.current = [];
      // ω99-55: staged files drop the same way (no URLs to release).
      parkedFilesRef.current = [];
    } else {
      if ((unhide || swap) && draftRef.current.trim() !== "") {
        setSeedDraft((cur) => ({ text: draftRef.current, nonce: (cur?.nonce ?? 0) + 1 }));
      }
      // M79b: the parked rail re-arms through the same transition.
      if ((unhide || swap) && parkedImagesRef.current.length > 0) {
        setImageSeed((cur) => ({ drafts: parkedImagesRef.current, nonce: (cur?.nonce ?? 0) + 1 }));
      }
      // ω99-55: the file rail re-arms alongside.
      if ((unhide || swap) && parkedFilesRef.current.length > 0) {
        setFileSeed((cur) => ({ drafts: parkedFilesRef.current, nonce: (cur?.nonce ?? 0) + 1 }));
      }
    }
    inputStateRef.current = { hidden: inputHidden, mode: uiMode, session: sessionId };
  }, [inputHidden, uiMode, sessionId]);

  return {
    draftRef,
    onBufferChange,
    onImagesChange,
    onFilesChange,
    imageSeed,
    fileSeed,
    onImageSeedApplied,
    onFileSeedApplied,
    seedDraft,
    setSeedDraft,
  };
}
