// 调研 141 #3（MiMo a2ad358a #2888 S2.3，压缩终档可执行寻回锚）——
// emergencyDrop 终档的确定性兜底摘要。
//
// 【问题】tier-3 emergencyDrop 是 deliberate-loss 终档：摘要调用自身也
// overflow 时的最后手段。现状是裸丢弃——count-marker 只告知丢了多少，模型
// 对被丢区间的内容、身份、涉及文件一无所知。MiMo 形状：终档时持久化一份
// 最小兜底摘要（内嵌 history-around + message_id 锚 + 确定性文件清单）继续
// 轮次。我方按 141 #3 任务书落成纯函数块，附在 count-marker 后面。
//
// 【形状】（全部纯函数确定性——零模型调用，否则兜底自身又触发压缩循环，
// 违反单次守卫的防死亡螺旋设计）：
//   · 首尾窗口投影：头 headKeep（6）条 + 尾 tailKeep（drop 的 keepRecent）
//     条的 role + 截断内容（条内帽 entryCap=200 字，surrogate-safe）；
//   · 每条带 messageEntryId（既有身份体系——与 compact 边界指纹同口径，
//     ledger 台账可对上）；
//   · 确定性文件清单：复用夜移 030 的 extractFileOps（write_file/edit →
//     modified，read_file → read，去重、modified 优先），合计帽 fileCap=30，
//     超限从最旧端砍并诚实记数；
//   · 整块帽 blockCap=8KB——超了砍中间留首尾（尾窗最老条先走、头窗最新条
//     次之、文件清单末位垫后），绝不因兜底块自身超预算（这正是它存在的
//     意义：终档必须 fit）。
//
// 【可执行寻回】块的尾行给出可执行指引：投影预览的关键词走 search_history
// （scope "all" 扫全台账——被丢消息从未落盘丢失，marker 本身按前缀排除于
// 持久化），工具输出走 session_result(tool_call_id)；方括号 id 是台账口径
// 的入口指纹。read_session（123-2 缝）是同一台账面的跨会话读通道。
//
// 【再推导不变量】本块是 (messages, options) 的纯函数——同输入两跑字节
// 相等、深拷贝值语义相等、冷恢复重推导逐字节重建（139/137 Top4 家族钉的
// 正是这条；marker 仍以 EMERGENCY_DROP_PREFIX 开头 ⇒ 持久化排除、幂等解除
// 检查、occupancy 计数全部原语义不动）。
import type { AgentMessage } from "../types.js";
import { truncateSafe } from "../text-truncate.js";
import { messageEntryId } from "./compaction-markers.js";
import { extractFileOps } from "./compaction-riders.js";

/** Head window size (the task's N=6 — small, the arc's origin). */
export const EMERGENCY_ANCHOR_HEAD_KEEP = 6;
/** Per-entry preview cap (chars, surrogate-safe). */
export const EMERGENCY_ANCHOR_ENTRY_CAP = 200;
/** Combined file-list cap (夜移 030 台账复用；任务书帽 30). */
export const EMERGENCY_ANCHOR_FILE_CAP = 30;
/** Whole-block cap (chars) — the salvage block must never itself overflow. */
export const EMERGENCY_ANCHOR_BLOCK_CAP = 8_192;

/** Anchor block knobs (all optional; frozen defaults above). */
export interface EmergencyAnchorOptions {
  /** Head window size. Default 6. */
  readonly headKeep?: number;
  /** Tail window size. Default 6 (emergencyDrop passes its keepRecent). */
  readonly tailKeep?: number;
  /** Per-entry preview cap (chars). Default 200. */
  readonly entryCap?: number;
  /** Combined file-list cap. Default 30. */
  readonly fileCap?: number;
  /** Whole-block cap (chars). Default 8192. */
  readonly blockCap?: number;
}

/** One projected window entry (index + the source message). */
interface WindowEntry {
  readonly index: number;
  readonly message: AgentMessage;
}

/** The collapsed, capped preview of one message's content. "…" marks a cut
 * (the stubResult convention — a clipped span is never mistaken for a full
 * one) and rides INSIDE the cap. Empty bodies render as "(no text)". Pure. */
function previewOf(m: AgentMessage, cap: number): string {
  const collapsed = m.content.replace(/\s+/g, " ").trim();
  if (collapsed === "") return "(no text)";
  if (collapsed.length <= cap) return collapsed;
  return `${truncateSafe(collapsed, cap - 1)}…`;
}

/** The role/carrier label of one entry line. Pure. */
function carrierOf(m: AgentMessage): string {
  if (m.role === "tool") return `tool(${m.name} ${m.toolCallId})`;
  return m.role;
}

/** One frozen projection line: `#<idx> [<entryId>] <carrier>: <preview>`.
 * An assistant's tool calls ride as a trailing `[calls: …]` suffix (they are
 * the session_result handles); when the body is empty the calls ARE the
 * body — no "(no text)" noise next to real payload. Pure. */
function entryLine(e: WindowEntry, entryCap: number): string {
  const m = e.message;
  const calls = m.role === "assistant" && m.toolCalls !== undefined && m.toolCalls.length > 0
    ? ` [calls: ${m.toolCalls.map((c) => `${c.name} ${c.id}`).join(", ")}]`
    : "";
  const body = m.content.replace(/\s+/g, " ").trim();
  const preview = body === "" ? calls.trim() : `${previewOf(m, entryCap)}${calls}`;
  return `  #${e.index} [${messageEntryId(m)}] ${carrierOf(m)}: ${preview}`;
}

/** The deduped, capped file list. extractFileOps gives recency order with
 * modified/read split and cross-kind dedupe; the combined 帽 drops from the
 * oldest end (reads first — a modified file is the working set) and reports
 * the shed count for the honest header. Pure. */
function cappedFiles(
  messages: readonly AgentMessage[],
  cap: number,
): { files: string[]; omitted: number } {
  const ops = extractFileOps(messages);
  const combined = [...ops.modified, ...ops.read];
  const omitted = Math.max(0, combined.length - cap);
  // Drop from the oldest end: reads go first (front of the read list is the
  // oldest read), then the oldest modified.
  if (omitted === 0) return { files: combined, omitted: 0 };
  const dropFromRead = Math.min(omitted, ops.read.length);
  const dropFromModified = omitted - dropFromRead;
  const kept = [
    ...ops.modified.slice(dropFromModified),
    ...ops.read.slice(dropFromRead),
  ];
  return { files: kept, omitted };
}

/** Render the block from the current windows/files. Pure. */
function render(
  head: readonly WindowEntry[],
  tail: readonly WindowEntry[],
  total: number,
  headKeep: number,
  tailKeep: number,
  files: readonly string[],
  fileOmitted: number,
  entryCap: number,
): string {
  const lines: string[] = [
    "[emergency salvage — deterministic fallback summary of the full conversation; every original message remains recoverable from the session ledger]",
  ];
  lines.push(
    head.length === headKeep
      ? `head (first ${head.length} of ${total}):`
      : `head (first ${headKeep} of ${total}, ${headKeep - head.length} middle entries shed to fit the salvage cap):`,
  );
  for (const e of head) lines.push(entryLine(e, entryCap));
  lines.push(
    tail.length === tailKeep
      ? `tail (last ${tail.length} of ${total}):`
      : `tail (last ${tailKeep} of ${total}, ${tailKeep - tail.length} middle entries shed to fit the salvage cap):`,
  );
  for (const e of tail) lines.push(entryLine(e, entryCap));
  if (files.length > 0 || fileOmitted > 0) {
    const shown = files.length;
    lines.push(
      fileOmitted > 0
        ? `files-touched (${shown} of ${shown + fileOmitted}, oldest omitted):`
        : `files-touched (${shown}):`,
    );
    for (const f of files) lines.push(`  ${f}`);
  }
  lines.push(
    "recover: pull exact originals back with search_history (keywords from the previews, scope \"all\") or session_result(tool_call_id) for tool outputs; the bracketed ids are ledger entry fingerprints",
  );
  return lines.join("\n");
}

/**
 * The deterministic salvage block appended to the emergency-drop marker
 * (调研 141 #3). Pure function of (messages, options) — zero model calls,
 * zero IO, zero clocks: the same input renders byte-identical bytes across
 * runs, deep copies, and cold-resume re-derivation. Whole-block capped at
 * blockCap by shedding the MIDDLE first (tail window's oldest entries, then
 * head window's newest, then the file list's tail) — the outermost entries
 * (task head, latest tail) always survive.
 */
export function emergencyAnchorBlock(
  messages: readonly AgentMessage[],
  options: EmergencyAnchorOptions = {},
): string {
  const headKeep = Math.max(1, options.headKeep ?? EMERGENCY_ANCHOR_HEAD_KEEP);
  const tailKeep = Math.max(1, options.tailKeep ?? EMERGENCY_ANCHOR_HEAD_KEEP);
  const entryCap = Math.max(1, options.entryCap ?? EMERGENCY_ANCHOR_ENTRY_CAP);
  const fileCap = Math.max(0, options.fileCap ?? EMERGENCY_ANCHOR_FILE_CAP);
  const blockCap = options.blockCap ?? EMERGENCY_ANCHOR_BLOCK_CAP;
  const total = messages.length;

  // Windows: head [0, headKeep), tail [max(headKeep, total-tailKeep), total).
  // The max() dedupes overlap (a short conversation projects each message
  // at most once — head wins the front, tail takes the remainder).
  const head: WindowEntry[] = messages.slice(0, headKeep).map((message, index) => ({ index, message }));
  const tailStart = Math.max(headKeep, total - tailKeep);
  const tail: WindowEntry[] =
    tailStart < total
      ? messages.slice(tailStart).map((message, i) => ({ index: tailStart + i, message }))
      : [];

  const { files, omitted } = cappedFiles(messages, fileCap);

  // 砍中间留首尾: while over cap, shed from the middle junctions outward —
  // the tail window's OLDEST entry (closest to the dropped middle) goes
  // first, then the head window's NEWEST, then the file list's end. Both
  // windows keep at least one entry (their outer edge); the headers declare
  // every shed.
  const fits = (): boolean => render(head, tail, total, headKeep, tailKeep, files, omitted, entryCap).length <= blockCap;
  while (!fits()) {
    if (tail.length > 1) tail.shift();
    else if (head.length > 1) head.pop();
    else if (files.length > 0) files.pop();
    else break;
  }
  let out = render(head, tail, total, headKeep, tailKeep, files, omitted, entryCap);
  // Belt-and-braces (pathological only — a single entry/line larger than the
  // cap with windows already minimal): an honest hard truncate. Determinism
  // holds (pure truncateSafe + a frozen suffix); the block NEVER exceeds cap.
  if (out.length > blockCap) {
    out = `${truncateSafe(out, Math.max(0, blockCap - 3))}…]`;
  }
  return out;
}
