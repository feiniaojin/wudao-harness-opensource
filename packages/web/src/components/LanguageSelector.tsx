// LanguageSelector — the 语言 chip (spec 2026-08-28 §5, the S5
// surface of the S3/S4 chains). EffortSelector's dropdown mechanics verbatim
// (.pop + .menu + .mi/.on, outside pointerdown closes refocus:false, Esc
// closes and refocuses), widened to the 双旋钮: TWO groups in one menu —
// 回答 (auto|on|off) and 思考 (auto|zh|en|off). A row click is a SESSION
// pick (the caller submits /language — next-turn effect, the S4 lane); each
// group's 设为默认 footer persists that knob's session-effective value to
// the global settings tier (settingsSet language.reply / language.reasoning —
// the S3 lane, a NEW session's boot fold).
// ω99-234: #4 — 复用宣言：the chip's home moved off the composer to the
// settings page's 偏好 tab (频率分层归位——低频偏好进设置页，composer 只留
// 高频旋钮)；the component body is reused VERBATIM (zero change) — in the
// settings mount both the rows and the footer write the caller's lane.
// 148 走查弧 F（九件之 7/8）——chip 词面重做：标签恒显当前值
// 「回答 · 思考」（旧 auto 档显泛词「语言」）；globe 图标与 .sel 描边
// 退役（⊕ 与 ▾ 叠用；第四套选中语法消失——选中语法收敛 selection token）。
import { useEffect, useRef, useState } from "react";
import type { LanguageKnob } from "../protocol.js";
import { IconChevronDown } from "./icons.js";

type ReplyMode = "auto" | "on" | "off";
type ReasoningMode = "auto" | "zh" | "en" | "off";

export interface LanguagePair {
  readonly reply: ReplyMode;
  readonly reasoning: ReasoningMode;
}

const REPLY_ROWS: readonly { readonly mode: ReplyMode; readonly label: string }[] = [
  { mode: "auto", label: "自动" },
  { mode: "on", label: "中文" },
  { mode: "off", label: "不限" },
];

const REASONING_ROWS: readonly { readonly mode: ReasoningMode; readonly label: string }[] = [
  { mode: "auto", label: "自动" },
  { mode: "zh", label: "中文" },
  { mode: "en", label: "英文" }, // 148 弧 F：EN → 英文（档名中文化，chip 当前值词面同源）
  { mode: "off", label: "不限" },
];

const replyLabel = (mode: ReplyMode): string => REPLY_ROWS.find((r) => r.mode === mode)?.label ?? "语言";

const reasoningLabel = (mode: ReasoningMode): string => REASONING_ROWS.find((r) => r.mode === mode)?.label ?? "自动";

export function LanguageSelector({
  value,
  disabled = false,
  onPick,
  onPersistDefault,
}: {
  /** The session-effective pair (gateStatus.language — the S4 fold). */
  readonly value: LanguagePair | null;
  readonly disabled?: boolean;
  /** A row click: the SESSION pick (the caller submits the /language line). */
  readonly onPick: (knob: LanguageKnob, mode: string) => void;
  /** A group footer: persist that knob's CURRENT session value as the
   *  default (the caller owns the settingsSet write; absent = no footers). */
  readonly onPersistDefault?: (knob: LanguageKnob) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const popRef = useRef<HTMLDivElement>(null);
  const chipRef = useRef<HTMLButtonElement>(null);

  const close = (refocus = true): void => {
    setOpen(false);
    // #456 reopen: focus() from INSIDE the click task reads as focus-visible
    // to WKWebView (its gesture-task heuristic) — the keyboard ring paints
    // outside the pill after every mouse pick, and the 0.3.83 :not() patch
    // can't reach this branch. Deferring one task past the gesture keeps
    // focus on the trigger without the ring — the same timing the modal
    // family's passive focus effects ride (the in-app discriminator). The
    // body guard keeps the late focus from stealing a target the user
    // already moved on to; Esc keeps its ring (keyboard feedback, correct).
    if (refocus) {
      setTimeout(() => {
        if (document.activeElement === document.body) chipRef.current?.focus();
      }, 0);
    }
  };

  // An outside pointerdown closes without committing.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event): void => {
      if (popRef.current !== null && !popRef.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  const v = value ?? { reply: "auto" as const, reasoning: "auto" as const };

  /* 148 走查弧 F（九件之 7/8）——chip 词面重做：标签**恒显当前值**
   *  `回答 · 思考`（走查实见：auto 档显泛词「语言」，用户看不出现在的
   *  值是什么）； globe 图标退役（13px 的球形 glyph 走查读作 ⊕，与 ▾
   *  叠用成两个记号）；`.sel` 描边态退役（值已在词面上，第四套选中
   *  语法随之消失——选中语法收敛到 selection token，148 问题 7）。 */

  return (
    <div
      className="pop"
      ref={popRef}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          close();
        }
      }}
    >
      <button
        type="button"
        ref={chipRef}
        className="chip lang"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`回答：${replyLabel(v.reply)} 思考：${reasoningLabel(v.reasoning)}——会话内切换，下一轮生效`}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {`${replyLabel(v.reply)} · ${reasoningLabel(v.reasoning)}`}
        {/* 用户裁定 12-18 全局禁文本三角字形：▾ 字符退役 → 下拉指示图标 */}
        <span className="caret" aria-hidden={true}><IconChevronDown size={11} /></span>
      </button>
      {open ? (
        <div className="menu lang-menu" role="menu" aria-label="语言">
          <div className="lang-head">{"回答"}</div>
          {REPLY_ROWS.map((r) => (
            <button
              key={r.mode}
              type="button"
              role="menuitemradio"
              aria-checked={r.mode === v.reply}
              className={`mi${r.mode === v.reply ? " on" : ""}`}
              data-knob="reply"
              data-mode={r.mode}
              onClick={() => {
                onPick("reply", r.mode);
                close();
              }}
            >
              <span className="mlabel">{r.label}</span>
            </button>
          ))}
          {onPersistDefault !== undefined ? (
            <button
              type="button"
              className="mf"
              data-persist="reply"
              title="把当前回答语言存为全局默认（新会话起步值）"
              onClick={() => {
                onPersistDefault("reply");
                close();
              }}
            >
              {"设为默认"}
            </button>
          ) : null}
          <div className="lang-head">{"思考"}</div>
          {REASONING_ROWS.map((r) => (
            <button
              key={r.mode}
              type="button"
              role="menuitemradio"
              aria-checked={r.mode === v.reasoning}
              className={`mi${r.mode === v.reasoning ? " on" : ""}`}
              data-knob="reasoning"
              data-mode={r.mode}
              onClick={() => {
                onPick("reasoning", r.mode);
                close();
              }}
            >
              <span className="mlabel">{r.label}</span>
            </button>
          ))}
          {onPersistDefault !== undefined ? (
            <button
              type="button"
              className="mf"
              data-persist="reasoning"
              title="把当前思考语言存为全局默认（新会话起步值）"
              onClick={() => {
                onPersistDefault("reasoning");
                close();
              }}
            >
              {"设为默认"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
