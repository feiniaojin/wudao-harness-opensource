// M-Within/M-Remember P6 Plan6 T3 —— /journal 日记命令（companion 安静整理的
// 产物可读面）。设计出自 docs/superpowers/plans/2026-11-18-companion-surface-plan.md
// Task 3；日记行的产生面是 companion-runtime 的安静时段整理（睡眠蒸馏——
// 念头按主题合并、超阈值的组落 journal.jsonl），本命令只做读面。
//
// 语法（prefix-neighbor 纪律沿 /wish /pulse；"/journalx" 保持普通 prompt）：
//   /journal        → 近 7 日日记条目列表（日期/主题/合并数/重要度，1 基序号）
//   /journal <n>    → 第 n 篇全文（headline 是主行；序号即列表展示序）
//
// 纪律（沿 commands/*.ts 命令面范式）：
// - **只读零写入**：只调 store.journal.list（Pick 类型面只暴露 journal 读面——
//   append/rewrite 在类型上不可见）；不触发 tick、不改 mode、不写任何文件
//   （journal.jsonl 尚不存在 → 空回执，连目录都不创建）。
// - **无门读面**：与 /wish 列表同判——off 门挡的是背景观察者（生产者摄取，
//   「记录≠激活」），人主动来读已落盘的日记永远如实呈现（读不产生痕迹）。
// - 时间不入模块：nowMs 全由调用方注入（窗判定用 UTC 日，逐字节可重放）。
// - 坏输入 typed discriminated result（不 throw——命令面渲染回执文本）；磁盘行
//   防御解析（asWishCard 同款最小契约，不合约跳过不炸）。
// - 文案红线：面向用户的输出写收益不写实现术语（pulse_thought/蒸馏参数/
//   importanceThreshold 类词汇不出现在回执）。



import { companionPort } from "../ports/companion-port.js";
import type { CompanionJournalRow } from "../ports/companion-port.js";
/** 列表窗：近 7 日（计划钦定——日记是长期记忆的读面，比愿望卡的 3 日窗宽，
 *  但不做全量：无界清单只堆噪音，更早的日记留给后续翻页面）。 */
export const JOURNAL_LIST_WINDOW_DAYS = 7;

const DAY_MS = 86_400_000;

const JOURNAL_USAGE =
  "用法：/journal —— 近 7 日日记 · /journal <序号> —— 看该篇全文";

/** /journal 的解析三态（bare 列表 / 序号全文 / 坏参的用法回执）。序号 1 基、
 *  纯正整数（0/负数/小数/非数字/多词均非本命令语法 → usage）。 */
export type JournalCommand =
  | { readonly kind: "list" }
  | { readonly kind: "entry"; readonly n: number }
  | { readonly kind: "usage"; readonly message: string };

export function parseJournalCommand(args: string): JournalCommand {
  const trimmed = args.trim();
  if (trimmed === "") return { kind: "list" };
  if (/^[1-9]\d*$/.test(trimmed)) return { kind: "entry", n: Number(trimmed) };
  return { kind: "usage", message: JOURNAL_USAGE };
}

/** journal 行的防御视图（最小契约逐字段；不合约 → null 跳过不炸——磁盘行/
 *  手工行的诚实收窄，asWishCard 同款纪律）。 */
function asJournalRow(raw: CompanionJournalRow): CompanionJournalRow | null {
  if (
    typeof raw?.dayUtc !== "string" ||
    typeof raw.topic !== "string" ||
    typeof raw.merged !== "number" ||
    !Number.isFinite(raw.merged) ||
    typeof raw.headline !== "string" ||
    typeof raw.importance !== "number" ||
    !Number.isFinite(raw.importance)
  ) {
    return null;
  }
  return raw;
}

/** 窗内条目（展示序）：近 7 日（含当日——dayUtc ≥ 当日往前第 6 天的 UTC 日），
 *  按 dayUtc 降序稳定排序（新日在前；同日内保留落盘序——夜间蒸馏已按重要度
 *  定序，命令面不再二次改写）。dayUtc 是 YYYY-MM-DD，字符串序=日历序。 */
export function collectJournalEntries(
  rows: readonly CompanionJournalRow[],
  nowMs: number,
): readonly CompanionJournalRow[] {
  const lo = companionPort().utcDay(nowMs - (JOURNAL_LIST_WINDOW_DAYS - 1) * DAY_MS);
  const out: CompanionJournalRow[] = [];
  for (const raw of rows) {
    const row = asJournalRow(raw);
    if (row === null) continue;
    if (row.dayUtc < lo) continue; // 窗外
    out.push(row);
  }
  out.sort((a, b) => (a.dayUtc < b.dayUtc ? 1 : a.dayUtc > b.dayUtc ? -1 : 0));
  return out;
}

/** 空列表回执：教人日记从哪来（安静时段整理是唯一产生面——如实、写收益）。 */
export function formatJournalList(entries: readonly CompanionJournalRow[]): string {
  if (entries.length === 0) {
    return "它还没有日记——安静时段过后第一次整理会写下第一篇。";
  }
  const lines = [`📔 近 ${JOURNAL_LIST_WINDOW_DAYS} 日日记（${entries.length} 篇）：`];
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    lines.push(
      `  ${i + 1}. ${e.dayUtc} · ${e.topic} · 合并 ${e.merged} 条 · 重要度 ${e.importance.toFixed(2)}`,
    );
  }
  lines.push("看某篇全文：/journal <序号>");
  return lines.join("\n");
}

/** 第 n 篇全文（headline 是主行）。越界 → 友好回执（列表在场时报总数并指回
 *  列表；空列表回到空回执——没有可指的序号）。 */
export function formatJournalEntry(entries: readonly CompanionJournalRow[], n: number): string {
  const idx = n - 1;
  if (idx < 0 || idx >= entries.length) {
    return entries.length > 0
      ? `没有第 ${n} 篇——近 ${JOURNAL_LIST_WINDOW_DAYS} 日共 ${entries.length} 篇（/journal 看列表）。`
      : "它还没有日记——安静时段过后第一次整理会写下第一篇。";
  }
  const e = entries[idx]!;
  return [
    `📔 日记 ${e.dayUtc} · ${e.topic}`,
    `  合并 ${e.merged} 条 · 重要度 ${e.importance.toFixed(2)}`,
    `  ${e.headline}`,
  ].join("\n");
}

/** runJournalCommand 的依赖面：只暴露 journal 读面（只读零写入的类型级保证——
 *  store 的 append/rewrite/events/thoughts 在此形状上不可见）。 */
export interface JournalStoreFace {
  readonly journal: {
    list(): Promise<readonly CompanionJournalRow[]>;
  };
}

/** /journal 命令面（repl/driver 分发调用）：解析→列表或全文→回执文本（不
 *  throw；底层 store 异常由调用方回执，本函数只渲染 typed result）。usage
 *  路径不读盘。 */
export async function runJournalCommand(args: {
  readonly store: JournalStoreFace;
  readonly args: string;
  readonly nowMs: number;
}): Promise<string> {
  const parsed = parseJournalCommand(args.args);
  if (parsed.kind === "usage") return parsed.message;
  const entries = collectJournalEntries(await args.store.journal.list(), args.nowMs);
  if (parsed.kind === "list") return formatJournalList(entries);
  return formatJournalEntry(entries, parsed.n);
}
