// ω-1b — the loop-level generic large-result guard (goose
// crates/goose/src/agents/large_response_handler.rs:5-14, digest 98a). M46
// gave shell its own head/tail + spill shaping (200 lines / 10KB), but
// every OTHER tool's oversized string result — web_fetch pages, grep floods,
// custom/MCP tools — still entered context whole. This module is the LOOP's
// uniform backstop: over looser generic thresholds (1000 lines / 50KB,
// exported below) any string result is shaped head/tail around an omission
// marker with the FULL text spilled for read_file paging — reusing the M46
// primitives verbatim (shapeLongOutput / omissionMarker / guidance) so the
// two guards share one output dialect.
//
// The spill rides the M24 seam exactly as shell.ts and web-fetch.ts
// wire it (.wudao/spill/<session>/, sha256 content-hash name, mkdir -p +
// sync write, best-effort): a failed write means NO shaping — the raw result
// passes through (M46's fail-open fallback doctrine). The sync-fs closure is
// deliberately a sibling copy rather than a refactor of those tools' private
// ones — each module stays self-confined and this change stays additive.
//
// read_file is exempt by M24's standing clause ("read_file 不限长"): it IS
// the paging primitive every other spill points at — shaping its results
// would hide the very bytes the model spills things to go read. Exemptions
// are a tool-NAME list so the loop can check before calling in (the pure
// function below never sees the name).
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { needsLongOutputShaping, shapeLongOutput, textLineCount, LONG_OUTPUT_GUIDANCE, type LongOutputConfig } from "./long-output.js";
import { shortenJsonResult, compactJsonText } from "./json-shorten.js";
import { truncateSafe, truncateTailSafe } from "../text-truncate.js";

/** Tools whose results are never generically shaped. M24's read_file clause
 *  is the entire list today; self-shaping tools (shell M46, the
 *  monitor payload shaper) sit far under these thresholds, so the backstop
 *  never double-shapes in practice. */
export const UNSHAPED_TOOLS: readonly string[] = ["read_file"];

/** The generic (deliberately loose) thresholds + shaping window: 5× M46's
 *  line threshold, 5× its byte threshold — a generous "this no longer belongs
 *  inline" line, not a tight budget. */
export const DEFAULT_GENERIC_RESULT_CONFIG: LongOutputConfig = {
  lineThreshold: 1_000,
  byteThreshold: 50_000,
  headLines: 100,
  tailLines: 100,
};

/** What the loop injects. `spillDir` absent → shaping OFF entirely (the M46
 *  config-absent kill-switch pattern: no injected session spill directory,
 *  no generic backstop — behavior is byte-identical to pre-ω-1b). */
export interface GenericResultShaping {
  readonly spillDir?: string;
  readonly config?: LongOutputConfig;
}

/** Spill the FULL raw text (shell.ts's exact seam: recursive mkdir,
 *  sha256-16 content-hash name so identical results share one file, sync
 *  write; any failure → undefined = fail-open). */
function spillTo(dir: string, raw: string): string | undefined {
  try {
    mkdirSync(dir, { recursive: true });
    const name = `${createHash("sha256").update(raw).digest("hex").slice(0, 16)}.txt`;
    const path = join(dir, name);
    writeFileSync(path, raw, "utf8");
    return path;
  } catch {
    return undefined;
  }
}

/** Shape one tool result string. undefined = pass the raw through unchanged
 *  (under threshold, no spillDir injected, spill write failed, or nothing
 *  omittable at line granularity — shapeLongOutput's own bounds). The loop
 *  applies this to STRING results only; structured payloads are not this
 *  guard's business and pass through untouched.
 *
 *  调研引入弧 R2（MiniMax Code r3 §1.4）：JSON 形结果（object/array 根、
 *  可解析）先走 json-shorten 的结构化阶梯——骨架（键名/数组形状）inline
 *  保留、只缩长字符串，head/tail 降为兜底（解析失败 / 骨架本身超预算）。
 *  FULL 原文的 spill 照旧发生在阶梯之前——骨架 inline + 全文落盘，模型两
 *  者兼得。行数车道（byte 未超、行数超）的 pretty JSON 用紧凑重渲染就够
 *  （压完单行，零切割）。标记走既有省略方言 + 一行 `json-shortened:
 *  <phase>` 溯源。 */
export function shapeGenericToolResult(
  raw: string,
  shaping: GenericResultShaping = {},
): { shaped: string } | undefined {
  if (shaping.spillDir === undefined) return undefined;
  const config = shaping.config ?? DEFAULT_GENERIC_RESULT_CONFIG;
  if (!needsLongOutputShaping(raw, config)) return undefined;
  const spillPath = spillTo(shaping.spillDir, raw);
  if (spillPath === undefined) return undefined;
  const json = shapeJsonSkeleton(raw, config, spillPath);
  if (json !== undefined) return { shaped: json };
  const shaped = shapeLongOutput({ raw, config, spillPath });
  return shaped === undefined ? undefined : { shaped };
}

/** JSON 阶梯的 inline 面骨架 + 既有方言的省略/指引/溯源行。undefined =
 *  不是 JSON（或兜底更合适）→ 调用方走 legacy head/tail。 */
function shapeJsonSkeleton(raw: string, config: LongOutputConfig, spillPath: string): string | undefined {
  const lead = /^\s*/u.exec(raw)?.[0] ?? "";
  const first = raw[lead.length];
  if (first !== "{" && first !== "[") return undefined;
  // 尾部三行（省略方言 + 指引 + json-shortened 溯源）要占掉的预算。前两
  // 行按实测长度计；json-shortened 行按上界估计（计数四联 + 最热 path 的
  // 最长形态，200 足够——过估只让骨架略瘦，永不超发；+80 的旧启发式在长
  // path/大计数下会欠留，骨架 + 尾注挤过 byteThreshold）。
  const receiptLines = [
    `... [JSON 已结构化缩短,完整原始结果已保存至 ${spillPath}] ...`,
    LONG_OUTPUT_GUIDANCE,
  ];
  const overhead = receiptLines.join("\n").length + JSON_SHORTENED_LINE_RESERVE;
  // 骨架预算夹在 byteThreshold 内：刻意配小的阈值（< 回执开销）不再被下
  // 限顶穿（旧 Math.max(LIMIT_FLOOR, …) 会让预算超过阈值本身）。下限
  // MIN_SKELETON_BUDGET（64）只保阶梯在极小阈值下仍有试渲染空间——试不
  // 下的输入自然落 head → legacy head/tail，行为单调。
  const skeletonBudget = Math.min(
    config.byteThreshold,
    Math.max(MIN_SKELETON_BUDGET, config.byteThreshold - overhead),
  );
  const out = shortenJsonResult(raw, skeletonBudget);
  if (out.report.mode === "structured") {
    return `${out.text}\n${receiptLines.join("\n")}\n${jsonShortenedLine(out.report)}`;
  }
  // 行数车道（原文本就装得下 byte 预算，阶梯判 none）：紧凑重渲染即单行，
  // 零切割零损失——比 head/tail 砍行保真得多。
  if (out.report.mode === "none") {
    const compact = compactJsonText(raw);
    if (compact !== undefined && compact.length + overhead <= config.byteThreshold) {
      return `${compact}\n${receiptLines.join("\n")}\njson-shortened: compact（仅紧凑化,未切割）`;
    }
    return undefined;
  }
  // mode head（解析失败/骨架超预算）→ 调用方的 legacy head/tail。
  return undefined;
}

/** `json-shortened: <phase>` 溯源行（r3 §1.4 verdict 指定的标记面）。 */
function jsonShortenedLine(report: ReturnType<typeof shortenJsonResult>["report"]): string {
  const counts: string[] = [];
  if (report.cutStrings > 0) counts.push(`切 ${report.cutStrings} 串/${report.cutChars} 字符`);
  if (report.omittedItems > 0) counts.push(`省 ${report.omittedItems} 数组项`);
  if (report.omittedKeys > 0) counts.push(`省 ${report.omittedKeys} 键`);
  if (report.collapsedValues > 0) counts.push(`折叠 ${report.collapsedValues} 深层值`);
  if (report.embeddedJson > 0) counts.push(`内嵌 JSON ×${report.embeddedJson}`);
  const top = report.cutStringPaths[0] !== undefined ? ` · 最热路径 ${report.cutStringPaths[0].path} ×${report.cutStringPaths[0].count}` : "";
  return `json-shortened: ${report.phase}（${counts.join(";") || "无切割"}${top}）`;
}

/** json-shortened 溯源行的上界估计（计数四联 + 最热 path 最长形态）。 */
const JSON_SHORTENED_LINE_RESERVE = 200;
/** 极小 byteThreshold 下骨架预算的地板（阶梯试渲染的最小有意义空间）。 */
const MIN_SKELETON_BUDGET = 64;

// ---------------------------------------------------------------------------
// D13（调研 139 §D13，opencode a735823acab4 同形）—— 失败输出的同限额车道。
// 问题：isError 产出口（工具异常文本 / hook 拒绝 reason / 权限拒绝 reason）
// 此前要么绕过本 seam（gate 拒绝在构造位点直接作答），要么只吃到成功车道
// 的 spill 形态（多行才切、单行巨串 fail-open 透传、失败文本还会被落盘）。
// 失败文本的价值多在头尾——头部错误类型、尾部最近帧——中段截断即可。故终
// 端形态与成功路径刻意不同形：**截断 + 头尾保留 + 注明原长，不落盘**（失败
// 输出多为瞬态文本，spill 价值低）。阈值与成功车道共用（needsLongOutputShaping
// 同门同限）；行粒度切不动时（单行巨串 / 头尾行本身超预算）降级到字节粒度
// 头尾切（113-A4 原语，代理对安全），注记计入帽内——输出长度恒 ≤ byteThreshold。
// ---------------------------------------------------------------------------

/** 截断注记（成功车道的「省略+落盘」方言的失败车道对应物）。 */
function failureTruncationNote(originalUnits: number): string {
  return `... [失败输出截断(原 ${originalUnits} 字节)] ...`;
}

/** Bound one FAILURE text (isError content / hook reason / denial reason)
 *  by the SAME thresholds the success lane uses. undefined = under both
 *  thresholds (the caller passes the raw through verbatim — normal-length
 *  failure output is never touched). Over threshold: head + note + tail,
 *  truncated in place, never spilled; total length ≤ byteThreshold. */
export function boundFailureText(
  raw: string,
  config?: LongOutputConfig,
): string | undefined {
  const c = config ?? DEFAULT_GENERIC_RESULT_CONFIG;
  if (!needsLongOutputShaping(raw, c)) return undefined;
  const note = failureTruncationNote(raw.length);
  // Line mode: the middle is omittable at line granularity AND the kept
  // head/tail lines fit the byte budget (mirrors shapeLongOutput's window,
  // minus the spill — the note replaces the omission marker).
  const lines = raw.split("\n");
  const total = textLineCount(lines);
  const omitted = total - c.headLines - c.tailLines;
  if (omitted > 0) {
    const head = lines.slice(0, c.headLines).join("\n");
    const tail = lines.slice(total - c.tailLines, total).join("\n");
    if (head.length + tail.length + note.length + 2 <= c.byteThreshold) {
      return `${head}\n${note}\n${tail}`;
    }
  }
  // Byte mode: single giant line (line granularity has nothing to cut — the
  // success lane fail-opens here; failures must not), or head/tail lines
  // alone over budget. Surrogate-safe cuts; the note + two separators are
  // budgeted INSIDE the cap so the result is hard-bounded.
  const room = Math.max(0, c.byteThreshold - note.length - 2);
  const headBudget = Math.floor(room / 2);
  const tailBudget = room - headBudget;
  return `${truncateSafe(raw, headBudget)}\n${note}\n${truncateTailSafe(raw, tailBudget)}`;
}
