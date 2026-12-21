// 三文件存储 §1.2（spec 2026-12-11-session-three-file-store-design）：当前上
// 下文文件 `<id>.ctx.jsonl` —— 模型可见窗口的物化视图。全量日志 `<id>.jsonl`
// 仍是唯一事实源（append-only，永不重写）；ctx 是可丢弃视图：窗口内追加、
// 压缩后整份重建（tmp + fsync + rename 原子替换）。崩溃一致性走 §3.2 的
// 对账算法（reconcileCtx），不是跨文件原子。
//
// 自包含纪律：对账的事实源是 ctx 首行 header 自己的 fullLogBytes +
// ctxLastEntryId（meta sidecar 是平行工作流，本模块不读它）。
//
// 行格式契约：消息行与全量日志同一序列化器（`JSON.stringify(message)` +
// "\n"，见 store.ts 的 appendEntry）——两份文件的行按 entry id 互相定位，
// 这是 reconcileCtx 能工作的前提。
import { readFile, writeFile, rename, appendFile, stat, mkdir, open, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { AgentMessage } from "../types.js";
import { isValidAgentMessage } from "./validate.js";
import { messageEntryId } from "../compaction/compaction.js";
import { SUMMARY_MARKER } from "../compaction/compaction-markers.js";
import { dropOrphanToolResults } from "../compaction/compaction-tier2-static.js";

/** ctx 文件首行的 header 载荷（spec §2.1）。systemPrompt 是压缩发生那一刻
 *  state.systemPrompt 的字节快照——resume 逐字节复现（前缀缓存纪律 M24：
 *  重建系统提示会让前缀在第 0 字节分叉）。 */
export interface CtxHeader {
  readonly v: 1;
  readonly systemPrompt: string;
  /** 该边界开启的窗口序号（压缩事件携带；缺省 = 无窗口概念）。 */
  readonly windowIndex?: number;
  readonly createdAt: string;
  /** 重建完成时全量日志的 stat().size —— 对账基准（§3.2 第 3 步）。 */
  readonly fullLogBytes: number;
  /** 重建时窗口最后一条消息的 entry id（messageEntryId）。 */
  readonly ctxLastEntryId: string;
}

export interface CtxFileContents {
  readonly header: CtxHeader;
  readonly messages: AgentMessage[];
}

export function ctxFilePath(sessionsDir: string, id: string): string {
  return join(sessionsDir, `${id}.ctx.jsonl`);
}

export function fullLogPath(sessionsDir: string, id: string): string {
  return join(sessionsDir, `${id}.jsonl`);
}

/** 最后一条 summary marker + 其后消息（未压缩会话原样返回副本）。这是
 *  Step 1 的 `applyLatestSummaryWindow` 的本地等价物——形状逐字对齐（spec
 *  §4.1：resume 的 live 上下文 = 最后一条摘要 + 其后消息），以便控制器合并
 *  时内存版与物化版语义一致。 */
export function latestSummaryWindow(messages: readonly AgentMessage[]): AgentMessage[] {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m !== undefined && m.role === "user" && m.content.startsWith(SUMMARY_MARKER)) {
      // 2026-12-21 孤儿 tool_result 丢弃（与 applyLatestSummaryWindow 同纪律
      // ——ctx 物化与内存投影两侧同一洗法，形状逐字对齐的另一半）。
      return dropOrphanToolResults(messages.slice(i));
    }
  }
  return [...messages];
}

function isCtxHeaderLine(parsed: unknown): parsed is { type: "ctx_header"; data: CtxHeader } {
  if (typeof parsed !== "object" || parsed === null) return false;
  const line = parsed as Record<string, unknown>;
  if (line["type"] !== "ctx_header") return false;
  const data = line["data"];
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  return (
    d["v"] === 1 &&
    typeof d["systemPrompt"] === "string" &&
    typeof d["createdAt"] === "string" &&
    typeof d["fullLogBytes"] === "number" &&
    typeof d["ctxLastEntryId"] === "string"
  );
}

function ctxLine(header: CtxHeader): string {
  const data: Record<string, unknown> = {
    v: 1,
    systemPrompt: header.systemPrompt,
    ...(header.windowIndex !== undefined ? { windowIndex: header.windowIndex } : {}),
    createdAt: header.createdAt,
    fullLogBytes: header.fullLogBytes,
    ctxLastEntryId: header.ctxLastEntryId,
  };
  return `${JSON.stringify({ type: "ctx_header", data })}\n`;
}

/** 整份重建（spec §2.2）：tmp 文件写在同一目录（rename 不跨卷），fsync 后
 *  rename 原子替换。读者永远看到完整的一份——要么旧窗口，要么新窗口。 */
export async function writeCtxFile(sessionsDir: string, id: string, header: CtxHeader, messages: readonly AgentMessage[]): Promise<void> {
  const file = ctxFilePath(sessionsDir, id);
  await mkdir(sessionsDir, { recursive: true });
  const body = ctxLine(header) + messages.map((m) => `${JSON.stringify(m)}\n`).join("");
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  const fh = await open(tmp, "w");
  try {
    await fh.writeFile(body, "utf8");
    await fh.sync();
  } catch (e) {
    await fh.close().catch(() => {});
    await unlink(tmp).catch(() => {}); // never leave the tmp behind on failure
    throw e;
  }
  await fh.close();
  await rename(tmp, file);
}

/** 窗口内追加（spec §2.2）：ctx 缺失时静默跳过（回退路径下 ctx 在下次压缩
 *  时重建）。失败向上抛——调用方决定是否吞掉（ctx 是可重建视图，写失败不
 *  该炸主路径）。 */
export async function appendCtxEntries(sessionsDir: string, id: string, entries: readonly AgentMessage[]): Promise<void> {
  if (entries.length === 0) return;
  const file = ctxFilePath(sessionsDir, id);
  try {
    await stat(file);
  } catch {
    return; // no ctx yet — uncompacted session, legacy path
  }
  await appendFile(file, entries.map((m) => `${JSON.stringify(m)}\n`).join(""), "utf8");
}

/** 读 ctx（spec §2.3/§3.2 第 2 步）：缺失/读失败/首行不是合法 ctx_header/
 *  任何消息行损坏 → undefined（绝不 throw——resume 的回退路径靠它沉默让路）。 */
export async function readCtxFile(sessionsDir: string, id: string): Promise<CtxFileContents | undefined> {
  let text: string;
  try {
    text = await readFile(ctxFilePath(sessionsDir, id), "utf8");
  } catch {
    return undefined;
  }
  const lines = text.split("\n");
  if (lines.length < 1 || lines[0]?.trim() === "") return undefined;
  let headerParsed: unknown;
  try {
    headerParsed = JSON.parse(lines[0]!);
  } catch {
    return undefined;
  }
  if (!isCtxHeaderLine(headerParsed)) return undefined;
  const messages: AgentMessage[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return undefined; // corrupt line — ctx is rebuildable, fall back
    }
    if (!isValidAgentMessage(parsed)) return undefined;
    messages.push(parsed);
  }
  return { header: headerParsed.data, messages };
}

/** §3.2 对账的判定结果。
 *  - ok：ctx 可信（或已补齐尾部），messages 就是 live 上下文。
 *  - stale-window：全量日志比 ctx 新，且缺失尾部里含新的 summary marker
 *    （崩溃 C：摘要落了全量、ctx 未重建）——尾部补齐语义不再成立（旧窗口
 *    里被折掉的原文不能拼回新摘要前面），调用方走全量路径重建。
 *  - unavailable：ctx 缺失/损坏/entryId 定位失败/全量日志比记录的还旧——
 *    调用方走全量路径。 */
export type CtxReconcileResult =
  | { readonly kind: "ok"; readonly header: CtxHeader; readonly messages: AgentMessage[]; readonly healedTail: readonly AgentMessage[]; /** The full log's stat().size AS OBSERVED BY THIS RECONCILE — the accounting baseline the returned messages are consistent with (the stat happens BEFORE the log read, so any later append leaves actual > observed: always the SAFE direction for the next reconcile). Callers healing the ctx file back must record THIS value, not a fresh stat — a fresh stat can count a message the ctx body lacks (recorded > covered = silent loss on the next resume). */ readonly observedFullLogBytes: number }
  | { readonly kind: "stale-window" }
  | { readonly kind: "unavailable" };

/** §3.2 对账算法。stat(fullLog).size 与 ctx header 的 fullLogBytes 对账；
 *  全量日志更新时从 ctxLastEntryId 的最后一次出现起取尾部消息（返回缺失
 *  尾部，调用方合并）。共享 entry id 是定位前提——两份文件同一序列化器。 */
export async function reconcileCtx(sessionsDir: string, id: string): Promise<CtxReconcileResult> {
  const read = await readCtxFile(sessionsDir, id);
  if (read === undefined) return { kind: "unavailable" };
  let fullSize: number;
  try {
    fullSize = (await stat(fullLogPath(sessionsDir, id))).size;
  } catch {
    return { kind: "unavailable" };
  }
  if (fullSize < read.header.fullLogBytes) {
    // 全量日志比记录的还旧（截断/换卷）——ctx 的事实声明失效。
    return { kind: "unavailable" };
  }
  if (fullSize === read.header.fullLogBytes) {
    return { kind: "ok", header: read.header, messages: read.messages, healedTail: [], observedFullLogBytes: fullSize };
  }
  // 全量日志更新：追加未同步（崩溃 A）或新边界已落（崩溃 C）。从
  // ctxLastEntryId 的最后一次出现起扫全量日志，收集其后的消息行。
  let text: string;
  try {
    text = await readFile(fullLogPath(sessionsDir, id), "utf8");
  } catch {
    return { kind: "unavailable" };
  }
  const lines = text.split("\n");
  let anchor = -1;
  // NOTE (entry-id caliber): messageEntryId is role|content-length|fnv — two
  // SHORT identical-content messages of the same role collide (e.g. two
  // "ok" assistant replies). We scan for the LAST occurrence precisely
  // because of that: the last line whose id matches is the ctx tip in file
  // order, and taking everything after it errs toward REPLAYING a message
  // (detectable, repairOrphanedToolCalls-shaped) rather than dropping one.
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue; // torn/corrupt line — not the anchor
    }
    if (isValidAgentMessage(parsed) && messageEntryId(parsed) === read.header.ctxLastEntryId) {
      anchor = i;
      break;
    }
  }
  if (anchor === -1) return { kind: "unavailable" }; // 定位失败 → 全量路径
  const tail: AgentMessage[] = [];
  let sawMarker = false;
  for (let i = anchor + 1; i < lines.length; i += 1) {
    const trimmed = (lines[i] ?? "").trim();
    if (trimmed === "") continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue; // torn tail of the full log — skip, the store's heal owns it
    }
    if (!isValidAgentMessage(parsed)) continue; // boundary/model-state entries
    if (parsed.role === "user" && parsed.content.startsWith(SUMMARY_MARKER)) sawMarker = true;
    tail.push(parsed);
  }
  if (sawMarker) return { kind: "stale-window" };
  return { kind: "ok", header: read.header, messages: [...read.messages, ...tail], healedTail: tail, observedFullLogBytes: fullSize };
}
