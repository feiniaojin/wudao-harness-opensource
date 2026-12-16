// ResumePicker — the /resume selector, the web mirror of the TUI's numbered
// notice-list pick (app.tsx's resumePicker state): rows from the sessions
// op, click (or 1..N) loads via the resume op, which replays the session as
// a history reset. Cancel returns to the input.
// ui-review-r2 I5: the cancel affordances are REAL — Escape and a scrim
// click close (the old button label promised an Esc it never wired).
//
// 144 P3 §1（会话列表双形收敛）：行内容并轨 session-vocab 单一词源——
// 标题走三梯（name → firstUser 16 字 → id8 兜底）、时间走相对时间梯
// （含「昨天」档；旧 ISO formatMtime 退役）、空态/组头与侧栏同控件同
// class（.tree-empty「暂无会话」/ .sb-g 四分组）。弹框刻意保留的差异面：
// rank 序号 + 1..N 键约 + 消息计数（数字拣选契约）；搜索是就地过滤
// （侧栏的搜索行是启动器，交给 📋 的服务端全文——两形同一「搜索会话…」
// 词，形态各异其职）。数字键在过滤后按**可见序**寻址（rank 是可见行
// 的序，不是数据序）。
// 144 P4 §4（P3 遗留补裁）：预览行补齐——密度证据（两_sibling 会话面
// 皆两行：侧栏 .sb-i 主行+预览、📋 的 .session-item 两行；P4 密度分层后
// /resume 服务阅读面，单行是密度孤例）+ 功能证据（就地过滤本就匹配
// sessionPreview——命中的词此前不可见，「过滤了但看不出为何」）。
import { useRef, useState } from "react";
import type { SessionRow } from "../protocol.js";
import { useFocusTrap } from "../use-focus-trap.js";
import { IconSearch } from "./icons.js";
import { SessionGroupHead, SessionListEmpty, groupedRowTime, relativeTime, sessionGroup, sessionPreview, sessionTitle, sessionTitleTip } from "./session-vocab.js";

export function ResumePicker({ rows, onPick, onCancel, intent = "resume" }: {
  rows: readonly SessionRow[];
  onPick: (id: string) => void;
  onCancel: () => void;
  /** 小精灵会话弧 — 选择器的两种意图（OPTIONAL，缺省 resume=既有行为字节
   *  同形）："resume"=恢复选中的会话；"followup"=追问流（选中的会话被
   *  fork 成副本继续问，原对话不动）。只影响标题/说明文案——拣选语义由
   *  App 接的 onPick 决定（选择器保持哑组件，回调进回调出）。 */
  intent?: "resume" | "followup";
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // 144 P3 §1: the in-place filter — 就地过滤（标题/预览不区分大小写的
  // 子串）；空查询=全量分组视图，非空=扁平命中视图（组头退场——过滤的
  // 结果跨组穿插时分组头反而是噪声）。
  const [q, setQ] = useState("");
  // UI-5 INFO-2 + 145 下弧 focus trap：/resume 触发位（输入框）捕获/还焦；
  // 初始焦点钉层卡（信息层=层首；行拣选走 1..N 键约，过滤框在 Tab 序内），
  // Tab 困层。
  useFocusTrap(ref, { initialFocus: "container" });
  const query = q.trim().toLowerCase();
  const filtered = query === ""
    ? rows
    : rows.filter((r) => `${sessionTitle(r)}\n${sessionPreview(r)}\n${r.name ?? ""}\n${r.firstUser}`.toLowerCase().includes(query));
  // 分组视图只在未过滤时渲染（连续段逻辑同侧栏——mtime-desc 序下标签
  // 变更才开新组；未排序的调用方照原序分组，行为与旧版一致）。start=该组
  // 首行的**可见序**起点——rank 与 1..N 键同走「可见行序」（跨组连续，
  // 不是组内重启），键约与眼见一致。
  const groups: { label: string; rows: SessionRow[]; start: number }[] = [];
  if (query === "") {
    let n = 0;
    for (const r of filtered) {
      const label = sessionGroup(r.mtime);
      const last = groups[groups.length - 1];
      if (last !== undefined && last.label === label) last.rows.push(r);
      else groups.push({ label, rows: [r], start: n });
      n += 1;
    }
  }
  return (
    <div
      className="scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel(); // the scrim, not the modal
      }}
    >
      <div className="modal-card pop-in" role="dialog" aria-label="恢复会话" ref={ref} tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
            return;
          }
          // 过滤框持键时数字不拣选（打字是查询，不是选择；Esc 仍冒泡关闭）。
          if ((e.target as HTMLElement).tagName === "INPUT") return;
          if (!/^[1-9]$/.test(e.key)) return;
          const row = filtered[Number(e.key) - 1];
          if (row !== undefined) {
            e.preventDefault();
            onPick(row.id);
          }
        }}
      >
        <h3>{intent === "followup" ? "选择要追问的会话" : "选择要恢复的会话"}</h3>
        {/* tokfinish §7 (批1 review M2 单行歧义): the weak scope note — data
            source read before writing it. The sessions op (agent-driver's
            sessions()) lists <workspaceRoot>/.wudao/sessions filtered to
            sessions whose recorded workspace_root matches THIS worktree
            (M58 §C#7 — the same filter the TUI picker and --list-sessions
            default to), so a session remembered from ANOTHER workspace is
            not missing/broken — it is out of this list's scope by design.
            小精灵会话弧：followup 意图换追问语（选中后开副本继续问，原对话
            不动——收益向文案）。 */}
        <div className="muted">{intent === "followup" ? "选中后开一份副本继续问，原对话保持不变" : "仅列出记录在当前工作区的会话"}</div>
        {/* 144 P3 §1: the shared search word —— 「搜索会话…」与侧栏 .sb-search
            同词（形态差异：就地过滤输入 vs 启动器行）。.ctl=标准表单控件基座。 */}
        <div className="picker-search">
          <IconSearch size={11} />
          <input
            className="ctl"
            type="text"
            placeholder="搜索会话…"
            aria-label="搜索会话"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <div className="picker">
          {filtered.length === 0 ? (
            rows.length === 0 ? <SessionListEmpty /> : (
              <div className="tree-empty" role="status">没有匹配的会话</div>
            )
          ) : query !== "" ? (
            filtered.map((r, i) => (
              <button key={r.id} type="button" className="pickrow" title={sessionTitleTip(r)} onClick={() => onPick(r.id)}>
                <span className="pick-main">
                  <span className="rank">{`${i + 1})`}</span>
                  <span className="pick-title">{sessionTitle(r)}</span>
                  <span className="meta">{`${r.messages} 条消息`}</span>
                  <span className="meta">{relativeTime(r.mtime)}</span>
                </span>
                <span className="pick-preview">{sessionPreview(r)}</span>
              </button>
            ))
          ) : (
            groups.map((g) => (
              <div key={g.label} className="picker-group">
                <SessionGroupHead label={g.label} />
                {g.rows.map((r, i) => (
                  <button key={r.id} type="button" className="pickrow" title={sessionTitleTip(r)} onClick={() => onPick(r.id)}>
                    <span className="pick-main">
                      <span className="rank">{`${g.start + i + 1})`}</span>
                      <span className="pick-title">{sessionTitle(r)}</span>
                      <span className="meta">{`${r.messages} 条消息`}</span>
                      {/* 146 弧 D（时间语义去重）：分组行走 groupedRowTime
                          （今天组 HH:mm / 非今天组不显——天语义归组头）；上方
                          搜索平铺无组头，relativeTime 照旧。 */}
                      <span className="meta">{groupedRowTime(r.mtime)}</span>
                    </span>
                    <span className="pick-preview">{sessionPreview(r)}</span>
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
        <div className="btnrow">
          <button type="button" className="wudao" onClick={onCancel}>取消 (Esc)</button>
        </div>
      </div>
    </div>
  );
}
