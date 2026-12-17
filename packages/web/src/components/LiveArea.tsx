// LiveArea — the streaming surface under the history, the web mirror of the
// TUI's LiveArea + the M43-B reasoning-collapse upgrade: live reasoning is a
// <details> whose summary always shows the head-of-thought (last line), so
// long thoughts collapse by default and expand on click while still
// streaming. 2026-08-26 spec §3.2: the answer streams MARKDOWN inside the
// same AssistantReply card the history commits (StreamingMarkdown — a web
// deviation from the TUI's plain-text live answer), riding BELOW the panel
// as the turn's conclusion. (会话流四修 Task6: the steering queue's ⏳ lines
// retired here — the ⏳ bubble at the history tail is the queue's ONE face.)
//
// 墨线 T10 (spec §5): the tool flow is a TIMELINE PANEL, not loose lines —
// .panel > .panel-head(.panel-title 工具流 + .panel-count `N 项`) +
// .panel-list. 工具卡弧 Task 5: the busy tools ride the UNIFIED run card
// (RunToolCallCard — the same .toolcard shell the history commits, run 态),
// hairline-separated by the list's adjacent-sibling rule (Linear issue-list
// language, 非卡片堆): the card chrome yields to the list seams via one
// scoped strip in styles.css, never a forked copy.
//
// 墨线 T11 (T5 寄存项, controller r1) → 会话流四修 Task8: the working glyph
// is the sparkle breathing star — the same 统一工作符号 the history cards use,
// so both surfaces share ONE waiting glyph.
import React from "react";
import type { HistoryEntry, LiveBusyTool, LiveState } from "../protocol.js";
import { StreamingMarkdown } from "../markdown.js";
import { RunToolCallCard, busyToolHasCard } from "./ToolCallCard.js";
import { AssistantReply } from "./AssistantReply.js";
import { Icon } from "./Icon.js";
import { IconChevronDown } from "./icons.js";

export function Spinner(): React.JSX.Element {
  return <Icon name="sparkle" size={13} className="breathe" />;
}

export function ReasoningBlock({ text, streaming = false, defaultOpen = false }: { text: string; streaming?: boolean; readonly defaultOpen?: boolean }): React.JSX.Element | null {
  if (text.trim() === "") return null; // spec §1 渲染门：空白思考（含存量 " " 脏数据）不渲染
  // 0.3.8（用户反馈：think 过程要展示）：思考中自动展开、正文一开始自动
  // 收起——用户点过 summary 后以用户为准，程序不再插手。正文增长时块内
  // tail-follow（近底 40px 才粘底，骑上去看前文就松手——与 use-jump-bottom
  // 同语义）。
  const detailsRef = React.useRef<HTMLDetailsElement>(null);
  const bodyRef = React.useRef<HTMLDivElement>(null);
  const [userToggled, setUserToggled] = React.useState(false);
  // 产品原则（10-27 用户令）：LLM 返回的任何内容都要展示。流式思考自动
  // 展开；历史回放（streaming 恒 false）经 defaultOpen 也默认展开——折叠
  // 态只属于用户主动收起（userToggled 之后尊重选择）。
  React.useEffect(() => {
    if (userToggled || detailsRef.current === null) return;
    detailsRef.current.open = streaming ? true : defaultOpen;
  }, [streaming, defaultOpen, userToggled]);
  React.useEffect(() => {
    const el = bodyRef.current;
    if (el !== null && el.scrollTop + el.clientHeight >= el.scrollHeight - 40) {
      el.scrollTop = el.scrollHeight;
    }
  }, [text]);
  return (
    <details className="reasoning" data-streaming={streaming} ref={detailsRef}>
      <summary onClick={() => setUserToggled(true)} className={streaming ? "sweep-line" : undefined}>
        {/* 0.3.81 精修: 流式摘要去掉 ▌ 伪光标——真光标只属于正在打字的回答
            （.live-answer .caret，会闪）；思考阶段的动效信号已由状态行/状态栏
            承担，这里再放一个不闪的 ▌ 是第二根"假指针"。 */}
        {streaming ? "思考中" : `思考过程 · ${text.length} 字`}
        {/* 用户裁定 12-18 全局禁文本三角字形：自绘 ▸/▾ ::before 退役 →
            下 chevron 图标（展开态 CSS 翻转 180°——方向语义随行保真）。 */}
        <span className="caret" aria-hidden={true}><IconChevronDown size={11} /></span>
      </summary>
      <div className="body" ref={bodyRef}>{text}</div>
    </details>
  );
}

/** UI-3 C4 + 2026-08-26 §3.2: the streaming answer with its typing cursor —
 *  ONE component for both faces (the advanced surface and the simple
 *  turnlive), so the card + ▌ land identically wherever an answer streams.
 *  The text renders through StreamingMarkdown inside AssistantReply — the
 *  SAME card the history commits when the turn closes, so the live→final
 *  swap changes nothing visually. The cursor is aria-hidden: it decorates
 *  "still typing", it never reads as content. */
export function LiveAnswer({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <div className="live-answer">
      <AssistantReply>
        <StreamingMarkdown source={text} />
        <span className="caret" aria-hidden={true}>▌</span>
      </AssistantReply>
    </div>
  );
}

export function LiveArea({ live, history, onDetachTool }: { live: LiveState; history: readonly HistoryEntry[]; onDetachTool?: (callId: string) => void }): React.JSX.Element {
  // The panel counts the TOOL events (the busyTools list) — reasoning and
  // answer ride the same timeline but are not tools. (会话流四修 Task6: the
  // steering queue's ⏳ lines retired — the ⏳ bubble at the history tail is
  // the queue's ONE face; the queue no longer opens this panel either.)
  const events = live.busyTools;
  // #451（0.3.81 用户反馈：凌乱感）: the panel renders ONLY when it has
  // content — a pure-thinking or pure-answering turn (no tools, no reasoning
  // block) must not show a ghost 「工具流 0 项」box: the reasoning block and
  // the streaming answer carry those phases alone.
  const hasContent = events.length > 0 || live.reasoning.trim() !== "";
  return (
    <>
      {hasContent ? (
      <div className="panel">
        <div className="panel-head">
          <span className="panel-title">工具流</span>
          {/* ω99-160: 计数词中文化——与同行中文标题「工具流」一致；结构零动。
              工具卡弧 Task 5：计数=busyTools 总数，不随 dedup 缩——dedup 是
              渲染防线（同一次写不画两遍 ◐），不是「少了一件事」。 */}
          <span className="panel-count">{`${events.length} 项`}</span>
        </div>
        <div className="panel-list">
          {/* 挂载点 trim 门（spec §1，评审 C1）：blank 永不挂载——组件体首行的
              early return 在 hooks 之前，若 blank 先挂载（0 hook）而真内容重渲染
              （3 hook），hook 形状在挂载间翻转，Rules-of-Hooks 只欠一个触发面。
              这里从源头掐断；组件体内那道 early return 退为历史/持久化路径的
              纵深防御。 */}
          {live.reasoning.trim() !== "" ? <ReasoningBlock text={live.reasoning} streaming={live.thinking ?? false} defaultOpen={true} /> : null}
          {/* 工具卡弧 Task 5：busy 行换统一 run 卡（RunToolCallCard），并把
              busyToolHasCard dedup 自简洁面推广到高级面——edit 在
              tool_call_started 即落史卡（card ◐ + busy 行 ◐ 的双渲染防线），
              write_file 命中同 path edit 条目同理；计数照报总数（上方
              panel-count）。T5 评审修：map 的索引取自过滤前的原数组——
              dedup 掉前面的行时，幸存卡的键不再平移（不无谓重挂）。 */}
          {events.map((t, i) =>
            busyToolHasCard(t, history) ? null : (
              <RunToolCallCard key={`${t.name}:${t.summary}:${i}`} tool={t} onDetach={onDetachTool} />
            ),
          )}
        </div>
      </div>
      ) : null}
      {/* 2026-08-26 §3.2: the answer is the turn's CONCLUSION — it rides
          below the timeline panel in the same card the history will commit
          (the .panel-list keeps tools/reasoning/steering only). */}
      {live.answer !== "" ? <LiveAnswer text={live.answer} /> : null}
    </>
  );
}
