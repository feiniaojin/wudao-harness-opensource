// session-vocab — 144 P3 §1（会话列表双形收敛）：SessionSidebar（buddy 侧栏）
// 与 ResumePicker（/resume 弹框）此前是两个物种——标题梯子/时间格式/预览/
// 分组词表各自实现（审计 144 §1.2-5「双形」证据）。本模块是两形（连同 📋
// SessionPicker）的**单一词源**：纯函数从 SessionSidebar 迁入（行为原样），
// SessionSidebar/app-panels 以 re-export 保持既有 import 面零改。
//
// 收敛裁定（差异面刻意保留，见 /tmp/ui-p3-report.md §1）：
//   共享 —— 标题三梯（name → firstUser 16 字（问候级换「短会话 · 时间」，
//           146 弧 C）→ 「新对话」），相对时间梯（含「昨天」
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

/** 146 走查弧 C（复走查 5）— 双空回退词就「新对话」。弧 B 的「新对话 · 01a2」
 *  弱标识后缀退役：同分钟空会话去重（dedupeEmptySessions，id 前 4 位桶）
 *  已够区分，哈希后缀对用户是零信息噪声。记档：去重键仍是 id 前 4 位
 *  （≠渲染词），跨桶（不同分钟）的多条空会话各显一行「新对话」——若后续
 *  走查发现该场景需要区分，再议区分形（弱标识只回退档，不回主显示）。 */
function newChatLabel(_r: SessionRow): string {
  return "新对话";
}

/** 146 弧 C（复走查 6）— 问候级首句判据：码点 <4 或命中问候词表（不区分
 *  大小写）。记档裁定：极短首句（「你好」「hi」「在吗」）无主题信息量，
 *  两条同词会话在侧栏复读（走查「你好」×2）——时间语义命名比原文更有区分
 *  度；副作用是 <4 码点的指令性短句（「修一下」）也会换形，若后续走查发现
 *  误伤再收窄到纯词表档。 */
const GREETING_LINE_WORDS: ReadonlySet<string> = new Set([
  "你好", "您好", "嗨", "哈喽", "哈罗", "在吗", "在么",
  "hi", "hello", "hey", "yo", "test", "测试",
]);

function isGreetingLine(line: string): boolean {
  if (Array.from(line).length < 4) return true;
  return GREETING_LINE_WORDS.has(line.toLowerCase());
}

/** The row's title, three tiers (ω99-147): the session name → the first
 *  user message's first line capped at 16 chars (+…) → 「新对话」
 *  (146 弧 B：第三档换「新对话」词形；弧 C：去弱标识后缀)。146 弧 C
 *  （复走查 6）：问候级首句（isGreetingLine）在中间档内换「短会话 ·
 *  <相对时间>」——mtime 不可解析时退「短会话」。 */
export function sessionTitle(r: SessionRow, now: number = Date.now()): string {
  // ω99-235: #8 — the pet lane's row short-circuits the whole ladder — the
  // badge name 小精灵 replaces the title display (pet.jsonl never carries a
  // name entry; the display layer owns the fixed name).
  if (r.lane === "pet") return "小精灵";
  const name = (r.name ?? "").trim();
  if (name !== "") return name;
  const line = firstUserLine(r);
  if (line !== "") {
    if (isGreetingLine(line)) {
      const rel = relativeTime(r.mtime, now);
      return rel === "" ? "短会话" : `短会话 · ${rel}`;
    }
    const chars = Array.from(line);
    return chars.length > 16 ? `${chars.slice(0, 16).join("")}…` : line;
  }
  return newChatLabel(r);
}

/** The row's tooltip: the FULL first line (whitespace-collapsed, capped at
 *  120 chars +…) — the 16-char cap above clips only the visible row text,
 *  the hover carries the sentence the user actually wrote. 146 弧 C：问候级
 *  行的 tooltip 回看原句（主文本已是时间语义名，「你好」二字悬停可达）。 */
// ω99-147: tooltip 用完整首行（截 120），悬停可读回被截断的部分。
export function sessionTitleTip(r: SessionRow): string {
  const name = (r.name ?? "").trim();
  if (name !== "") return name;
  const line = firstUserLine(r);
  if (line !== "") {
    const chars = Array.from(line);
    return chars.length > 120 ? `${chars.slice(0, 120).join("")}…` : line;
  }
  return newChatLabel(r); // 146 弧 C：第三档随主梯去后缀（title 与主文本同词）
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

/** T8 墨线 §3: the date bucket a row groups under —— 用户报障 12-17（截屏
 *  实见）修订：桶界从「滚动 24h 窗」改为**本地日历日**。旧界（ago < DAY =
 *  今天）把「昨天 22:55」在白天视口里归进今天组，行内 HH:mm 钟点成了未来
 *  时间（实屏 15:37 见 22:55——文件 mtime 无辜，是桶界错）。日历界：同一
 *  本地日 = 今天、前一本地日 = 昨天、7 个本地日内 = 7 天内、其余 = 更早。
 *  未来 mtime（时钟漂移）与今天同桶（同旧界），钟点如实显。DST 侧：两零点
 *  差至多偏 ±1h，由 round 吸收，dayDiff 恒为整数日。不可解析 mtime 落更早
 *  （行保留标题，时间单元格空）。 */
export function sessionGroup(iso: string, now: number = Date.now()): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "更早";
  const days = Math.round((startOfLocalDay(now) - startOfLocalDay(t)) / DAY);
  if (days <= 0) return "今天";
  if (days === 1) return "昨天";
  if (days <= 7) return "7 天内";
  return "更早";
}

/** 本地零点（日历日的锚）——setHours(0,0,0,0) 即本地时区的午夜。 */
function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 146 走查弧 D（终审记档二：时间语义去重）——分组行的行内时间单元格。
 *  分区头（今天/昨天/7 天内/更早）已承担天语义，行内再写「昨天/2 天前」
 *  是语义复读；今天组显 HH:mm 钟点（组头管天、行管点），非今天组不显
 *  （天语义全归组头）。只用于带日期分区头的渲染语境；未分组语境（归档
 *  箱平铺/搜索结果平铺——那边 relativeTime 是唯一时间信号）不适用照旧。
 *  不可解析 mtime → ""（relativeTime 同款诚实降级）。 */
export function groupedRowTime(iso: string, now: number = Date.now()): string {
  if (sessionGroup(iso, now) !== "今天") return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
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

// ---------------------------------------------------------------------------
// 146 走查弧 B（问题 1 重复半）— 空会话去重显示
// ---------------------------------------------------------------------------

/** 取证结论（真机 ~/.wudao-desktop/workspace/.wudao/sessions，2026-12-14）：
 *  走查看到的 `01a2729f` 两次 = 两条**真实存在**的空会话文件
 *  （01a2729f-1125… 与 01a2729f-ccc3…，各 0 条消息、无 name/firstUser，
 *  创建相隔 48 秒）——非渲染 bug、非键冲突、非双源合并。裸 id8 兜底把
 *  两条不同会话显示成同一个词：UUIDv7 的毫秒时间戳住在前 12 个 hex 里，
 *  前 8 位 ≈ 65 秒一跳的桶——同一分钟内建的空会话必然同词。数据面裁决：
 *  空会话（零内容）不值得逐条占行；同弱标识只显最新一条（active 例外
 *  ——正在看的会话行永不隐去，否则选中态悬空）。 */

/** 146 弧 B — 「空会话」判据：name 与 firstUser 双空（标题梯落到第三档
 *  「新对话」的行）。messages 计数不参与——侧栏的行本就没有以此
 *  区分的语义（meta 行也是零消息但已被双空捕获）。 */
export function isEmptySessionRow(r: SessionRow): boolean {
  return (r.name ?? "").trim() === "" && r.firstUser.trim() === "";
}

/** 146 弧 B — 空会话去重显示：同一弱标识（id 前 4 位 = 创建分钟桶；146
 *  弧 C 后不再是渲染词形，纯去重键）的空会话只保留一条（activeId 命中的
 *  那条优先保留——正在看的会话行永不隐去）；非空行（name/firstUser 任一
 *  在场）原样直通——两条都叫「修 bug」的真实会话绝不能并成一条。pet 行
 *  直通（小精灵固定词形，且租约互斥本就单行）。输入应已按 mtime 降序排好
 *  （SessionSidebar 的既有 defensive sort）——同组保留「第一条=最新」。 */
export function dedupeEmptySessions(
  rows: readonly SessionRow[],
  activeId?: string | null,
): readonly SessionRow[] {
  const out: SessionRow[] = [];
  const seen = new Map<string, SessionRow>(); // 弱标识 → 已保留的那条（out 内定位用）
  for (const r of rows) {
    if (r.lane === "pet" || !isEmptySessionRow(r)) {
      out.push(r);
      continue;
    }
    const key = r.id.slice(0, 4);
    const kept = seen.get(key);
    if (kept === undefined) {
      seen.set(key, r);
      out.push(r);
      continue;
    }
    // 重复：active 的那条换上来（kept 出列），否则丢弃 r。
    if (activeId !== undefined && activeId !== null && activeId !== "" && r.id === activeId) {
      const i = out.indexOf(kept);
      if (i >= 0) out.splice(i, 1);
      seen.set(key, r);
      out.push(r);
    }
  }
  return out;
}
