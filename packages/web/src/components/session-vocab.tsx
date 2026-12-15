// session-vocab — 144 P3 §1（会话列表双形收敛）：SessionSidebar（buddy 侧栏）
// 与 ResumePicker（/resume 弹框）此前是两个物种——标题梯子/时间格式/预览/
// 分组词表各自实现（审计 144 §1.2-5「双形」证据）。本模块是两形（连同 📋
// SessionPicker）的**单一词源**：纯函数从 SessionSidebar 迁入（行为原样），
// SessionSidebar/app-panels 以 re-export 保持既有 import 面零改。
//
// 收敛裁定（差异面刻意保留，见 /tmp/ui-p3-report.md §1）：
//   共享 —— 标题三梯（name → firstUser 16 字 → id8）、相对时间梯（含「昨天」
//           档）、预览（firstUser 截 40、空档「（空会话）」——M2 既定改名，
//           侧栏旧「(新会话)」退役）、日期四分组词、空态（.tree-empty +
//           「暂无会话」）、组头（.sb-g）、搜索词（「搜索会话…」）。
//   差异 —— 行密度与皮（.sb-i 单行 32px vs .pickrow mono 行 vs 📋 两行
//           .session-item）；弹框独有 rank/1..N 键与消息计数；侧栏独有
//           归档/未读/等待授权/运行中/定时标记与行内重命名；侧栏搜索是
//           启动器（交给 📋 的服务端全文），弹框搜索是就地过滤。
import type { SessionRow } from "../protocol.js";

/** Spec §2: at most 50 rows in the sidebar list. */
export const MAX_SESSION_ROWS = 50;

/** Spec §2: the preview truncates at 40 chars (+ the ellipsis). */
export const PREVIEW_CAP = 40;

/* ω99-150: the rename pre-flight bound — the SAME 48 as cli's
   SESSION_NAME_MAX_CHARS (packages/cli/src/commands/rename.ts). Web
   hardcodes the value (the cli package is import-frozen across the package
   seam); the two stay in lockstep via this cross-pointer comment. */
export const SESSION_NAME_MAX_CHARS = 48;

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Spec §2: the relative time — 刚刚 / N分钟前 / N小时前 / 昨天 / N天前,
 *  then the plain date once a week out. An unparseable mtime renders ""
 *  (the row keeps its title/preview; the time cell just stays empty).
 *  144 P3：picker 旧 relTime（无「昨天」档、30 天走 N天前）退役并轨本梯。 */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const ago = now - t;
  if (ago < MINUTE) return "刚刚";
  if (ago < HOUR) return `${Math.floor(ago / MINUTE)}分钟前`;
  if (ago < DAY) return `${Math.floor(ago / HOUR)}小时前`;
  if (ago < 2 * DAY) return "昨天";
  if (ago < 7 * DAY) return `${Math.floor(ago / DAY)}天前`;
  return new Date(t).toISOString().slice(0, 10);
}

/** The first user message's first line, whitespace-collapsed and trimmed —
 *  the middle tier of the title ladder below (a blank line folds away). */
// ω99-147: 会话可读标题——id8 是不可读的兜底，不是默认。
function firstUserLine(r: SessionRow): string {
  return ((r.firstUser.split("\n")[0] ?? "").replace(/\s+/g, " ")).trim();
}

/** The row's title, three tiers (ω99-147): the session name → the first
 *  user message's first line capped at 16 chars (+…) → the id's first 8
 *  chars (the same id8 shorthand the statusbar and the pickers use —
 *  now the double-empty fallback, not the default). */
export function sessionTitle(r: SessionRow): string {
  // ω99-235: #8 — the pet lane's row short-circuits the whole ladder — the
  // badge name 小精灵 replaces the title display (pet.jsonl never carries a
  // name entry; the display layer owns the fixed name).
  if (r.lane === "pet") return "小精灵";
  const name = (r.name ?? "").trim();
  if (name !== "") return name;
  const line = firstUserLine(r);
  if (line !== "") {
    const chars = Array.from(line);
    return chars.length > 16 ? `${chars.slice(0, 16).join("")}…` : line;
  }
  return r.id.slice(0, 8);
}

/** The row's tooltip: the FULL first line (whitespace-collapsed, capped at
 *  120 chars +…) — the 16-char cap above clips only the visible row text,
 *  the hover carries the sentence the user actually wrote. */
// ω99-147: tooltip 用完整首行（截 120），悬停可读回被截断的部分。
export function sessionTitleTip(r: SessionRow): string {
  const name = (r.name ?? "").trim();
  if (name !== "") return name;
  const line = firstUserLine(r);
  if (line !== "") {
    const chars = Array.from(line);
    return chars.length > 120 ? `${chars.slice(0, 120).join("")}…` : line;
  }
  return r.id.slice(0, 8);
}

/** The row's preview: the first user message capped at 40 chars (the
 *  sessions op carries no last-message digest — firstUser is the stand-in).
 *  144 P3 收敛：picker 旧实现（name 优先、截 50、空档「(空会话)」）并轨——
 *  name 已是标题梯第一档，预览再显 name 是复读；预览=用户当时说了什么。
 *  空档按 M2 既定改名「（空会话）」（全角括注，144 P1/P3 census 规约）。 */
export function sessionPreview(r: SessionRow): string {
  const text = r.firstUser.trim();
  if (text === "") return "（空会话）";
  return text.length > PREVIEW_CAP ? `${text.slice(0, PREVIEW_CAP)}…` : text;
}

/** ω99-215: the unread diff — 「N 新」= the row's CURRENT messages minus
 *  the viewer's mark (the count last SEEN here). A missing mark reads 0
 *  (first sight = already read). Negative (a session that shrank) clamps
 *  to 0 — never a nonsense badge. */
export function unreadCount(r: SessionRow, marks: Readonly<Record<string, number>>): number {
  const m = marks[r.id];
  if (m === undefined) return 0;
  const d = r.messages - m;
  return d > 0 ? d : 0;
}

/** T8 墨线 §3: the date bucket a row groups under — relativeTime's ladder
 *  collapsed to four steps (今天/昨天/7 天内/更早). An unparseable mtime
 *  lands in 更早 (its relative time renders "", the row keeps its title). */
export function sessionGroup(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  const ago = Number.isNaN(t) ? Infinity : now - t;
  if (ago < DAY) return "今天";
  if (ago < 2 * DAY) return "昨天";
  if (ago < 7 * DAY) return "7 天内";
  return "更早";
}

/** 144 P3 §1: the shared empty state — the tree-empty idiom (FileTree/
 *  sidebar 先例) rendered by BOTH the sidebar and the /resume picker:
 *  same control, same class, same word. */
export function SessionListEmpty({ text = "暂无会话" }: { readonly text?: string }): React.JSX.Element {
  return <div className="tree-empty" role="status">{text}</div>;
}

/** 144 P3 §1: the shared date-group head — .sb-g 的词表与类名两形同持
 *  （📋 弹框走 .session-pg 镜像，ω99-178 既定——词同源，皮各自域）。 */
export function SessionGroupHead({ label }: { readonly label: string }): React.JSX.Element {
  return <div className="sb-g" role="presentation">{label}</div>;
}
