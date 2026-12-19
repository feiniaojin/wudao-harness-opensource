// M25 §A1: resumeEntries — the AgentMessage[] → HistoryEntry[] projection for
// a resumed session. The resumed view is an INDEX, not a replay: a divider
// heads the list, each tool call lands one row carrying its REAL input
// summary (12-17 用户报障：折叠计数句「N 个工具」退役，入参槽=真实参数),
// and marker/system messages the loop injected for itself drop out. Pure:
// same messages + session id → same entries, so the persisted history fully
// determines the restored view.
import { parseTodoBoard } from "@wudao-org/core";
import type { AgentMessage, SessionEntry, ToolCall, ToolResultMessage } from "@wudao-org/core";
import { summarizeToolCall, truncate } from "../services/log.js";
import { SKILL_CATALOG_DELTA_MARKER, SKILL_CATALOG_ENTRY_MARKER } from "../services/skill-catalog.js";
import type { HistoryEntry } from "./agent-driver.js";

/** Folded-turn result preview cap (spec: last result, first 80 chars). */
const RESUME_PREVIEW_CHARS = 80;

/** ω99-320: run_stats_receipt `softIdleWarns` 的读侧帽——每条软警告至少
 * 对应一个 ≥ softMs 的静默 gap（设置页最小合法值 1s 量级），1e6 条需要
 * 十一天以上的连续静默；超出即畸形写者载荷（弃字段不弃行，idleReconnects
 * 同形纪律）。 */
const SOFT_IDLE_WARNS_RECEIPT_CAP = 1_000_000;

// User-role messages the machinery speaks to itself with — never a human turn.
// Gate injections ([system note: …]), the tier-2 summary marker
// ([compacted summary] …), and the board restored as a user message after
// compaction ([todo board …](restored)) all skip the resumed view.
function isMarkerUserMessage(content: string): boolean {
  return (
    content.startsWith("[system note:") ||
    content.startsWith("[compacted summary]") ||
    content.startsWith("[todo board") ||
    // 品牌弧补丁（用户令「重开会话多出 language/reasoning 块」）：M47/夜移012
    // 的瞬态指令块是 model-facing（进 state.messages 保前缀字节），历史面
    // 重建时按标记滤除——与 system note 同族。
    content.startsWith("[language:") ||
    content.startsWith("[reasoning-language:") ||
    // 用户报障 12-18（skill_catalog 条目泄漏）：141 #2 的技能目录
    // entry/delta 帧是持久 user-turn 提醒，此前曾在重开视图中整块直出
    //（[skill_catalog entry] + skill-catalog-state JSON + <available_skills>
    // 清单）。它们必须留在 state.messages（announcedSkillCatalog 依靠这两种
    // 帧在**模型面**重建已宣告态——resume 载入链原样保留，本投影只管可见
    // 历史）；视图投影按标记滤除，与 language/reasoning 块同族。旧会话已落
    // 盘的帧同样在此滤掉（append-only——盘上字节不动）。
    content.startsWith(SKILL_CATALOG_ENTRY_MARKER) ||
    content.startsWith(SKILL_CATALOG_DELTA_MARKER) ||
    // Plan8.6 —— 伴侣轮的注入指令是模型的工作指令，不是人对它说的话（用户令
    // 09-11「念头不应该输出给我」）。它必须留在 state.messages 里（下一拍
    // 的模型输入需要它），但历史面投影必须滤掉——否则重启后宠物窗会把念头
    // 分析重新渲染成「用户提问」。前缀与 tools.ts COMPANION_DIRECTIVE_PREFIX
    // 同字面（模板即协议，改模板须同步三处：directive.ts / tools.ts / 此处）。
    content.startsWith(COMPANION_DIRECTIVE_MARKER)
  );
}

/** companion 注入文本的固定前缀（tools.ts COMPANION_DIRECTIVE_PREFIX 的孪生
 *  字面——避免 tui 层反向 import 整个工具装配模块）。 */
const COMPANION_DIRECTIVE_MARKER = "[脉搏·显化]";

/** Plan8.6 —— 伴侣轮产出判定：该 assistant 消息是否属于某条 directive 起的轮
 *  （指令 user 行之后、下一条 user 行之前）。静默档的产出只在账本里，不该在
 *  对话面复活；说出档的产出是 [脉搏] 行首文本（剥标记后落 assistant 行）。 */
function companionSpokenText(content: string): string | null {
  const marker = "[脉搏]";
  if (!content.startsWith(marker)) return null;
  const body = content.slice(marker.length).trim();
  return body === "" ? null : body;
}

/** Fold one tool turn (an assistant toolCalls message + its consecutive tool
 *  results). A standalone todo_write turn keeps the board entry (the existing
 *  checklist renderer); every other call lands its OWN row whose summary is
 *  the call's REAL input — summarizeToolCall, the same summarizer the live
 *  path rides (shell → 命令全文、read_file → path)，paired with its matched
 *  result（toolCallId 精确配对，缺席退位序）。
 *  用户报障 12-17（工具卡入参展示错误）：本层曾把整轮折成一条
 *  「N 个工具」+ 名单的计数句——摘要句进了工具卡的入参槽（实见「1 个
 *  工具」+shell 名），真实参数不可见。「N 个工具」的组头计数语言归渲染
 *  面的折叠组头（web ToolGroup 的 `✓ name ×N`），本层只产真实入参。 */
function toolTurnEntries(calls: readonly ToolCall[], results: readonly ToolResultMessage[]): HistoryEntry[] {
  const last = results[results.length - 1];
  if (calls.length === 1 && last !== undefined) {
    const board = parseTodoBoard(last.content);
    if (board) return [{ kind: "board", done: board.done, total: board.total, lines: board.lines }];
  }
  return calls.map((c, i) => {
    const matched = results.find((r) => r.toolCallId === c.id) ?? results[i];
    return {
      kind: "tool" as const,
      name: c.name,
      summary: summarizeToolCall(c.name, c.arguments),
      ...(matched ? { resultPreview: matched.content } : {}), // 审计完整性：resume 重建带全文（显示层披露）
      ...(matched?.isError === true ? { isError: true } : {}), // 失败如实失败（live 卡 ✕，恢复视图不说谎）
    };
  });
}

/** The resume projection's build state: the view entries plus, per entry, the
 *  1-based file index of the FIRST message it absorbed (the divider precedes
 *  every message → 0). Receipt anchors (118) interleave between entries by
 *  this key: an anchor at message-count N rides after the last entry whose
 *  range starts at ≤ N and before any entry that starts later — i.e. under
 *  the turn that was on screen when the receipt was written, never inside a
 *  LATER turn. A tool turn's folded entry records the index of its opening
 *  assistant toolCalls message (the flush timing must not leak into the
 *  anchor math). */
interface ResumeProjection {
  readonly entries: HistoryEntry[];
  readonly entryStarts: readonly number[];
}

function buildResumeProjection(messages: readonly AgentMessage[], sessionId: string): ResumeProjection {
  if (messages.length === 0) return { entries: [], entryStarts: [] };
  const out: HistoryEntry[] = [
    { kind: "divider", text: `已恢复 ${sessionId.slice(0, 8)} · ${messages.length} 条消息` }, // ω99-172: #5（divider——投影视图专用，不进 JSONL、不模型可见，见弧报告）
  ];
  const starts: number[] = [0];

  // A tool turn accumulates here: the assistant's toolCalls + every consecutive
  // tool result, flushed into ONE entry when the turn ends.
  let calls: ToolCall[] | null = null;
  // Plan8.6 —— 当前是否处在某条伴侣注入指令起的轮内（user 行即复位/置位）。
  let inCompanionTurn = false;
  let results: ToolResultMessage[] = [];
  let foldStart = 0; // 1-based index of the fold's opening assistant message
  const flush = (): void => {
    if (calls) {
      // 用户报障 12-17：每调用一条视图条目；锚定位号统一取轮的开场
      // assistant 消息（整轮共享一个吸收起点——收据按文件序仍落整轮之后）。
      for (const e of toolTurnEntries(calls, results)) {
        out.push(e);
        starts.push(foldStart);
      }
    }
    calls = null;
    results = [];
  };

  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    const msgIndex = i + 1; // 1-based file position
    if (m.role === "tool") {
      // An orphan result (its call predates the loaded span) folds into nothing.
      if (calls) results.push(m);
      continue;
    }
    flush();
    if (m.role === "user") {
      // Plan8.6 —— 进入/离开伴侣轮：指令行本身不投影（见 isMarkerUserMessage），
      // 但其后的产出要按档位处理——静默档丢弃，说出档剥标记后成行。下一行
      // user（真人的话）复位。
      inCompanionTurn = isMarkerUserMessage(m.content) && m.content.startsWith(COMPANION_DIRECTIVE_MARKER);
      // M79b: image refs survive the projection — the resumed view re-renders
      // a turn's images from the durable pointers (bytes never enter the log).
      // ω99-55: file blocks ride along the same way (content-addressed
      // pointers; the view renders name+size chips from them).
      if (!isMarkerUserMessage(m.content)) {
        out.push({ kind: "user", text: m.content, ...(m.images !== undefined && m.images.length > 0 ? { images: m.images } : {}), ...(m.files !== undefined && m.files.length > 0 ? { files: m.files } : {}) });
        starts.push(msgIndex);
      }
      continue;
    }
    if (m.toolCalls && m.toolCalls.length > 0) {
      calls = [...m.toolCalls];
      results = [];
      foldStart = msgIndex;
    } else {
      // reasoning 从 AgentMessage 带到 HistoryEntry：JSONL 里存了（0.3.8 起
      // 就 append-only 落盘），但这里曾整字段丢弃——用户点开历史会话只剩
      // 正文，像是模型没思考过。同字段同形状透传，UI 的 ReasoningBlock 有
      // 值即渲染（HistoryList.tsx:115 的既有判据）。
      const spoken = inCompanionTurn ? companionSpokenText(m.content) : null;
      if (inCompanionTurn && spoken === null) {
        // 静默档的内心产出：账本有、对话面没有（与 run 内落行同一契约）。
      } else out.push({
        kind: "assistant",
        text: spoken ?? m.content,
        // 说出档的推理也随行（speak 的决策依据对用户可见无害——真人的轮本来就带
        // 推理；静默档整行本就不落，走不到这里）。
        ...(m.reasoning !== undefined && m.reasoning !== "" ? { reasoning: m.reasoning } : {}),
      });
      starts.push(msgIndex);
    }
  }
  flush();
  return { entries: out, entryStarts: starts };
}

/** Project resumed session messages into initial TUI history entries. */
export function resumeEntries(messages: readonly AgentMessage[], sessionId: string): HistoryEntry[] {
  return buildResumeProjection(messages, sessionId).entries;
}

// 118 报障修复（回合收据堆底）：resume 的交错读侧——收据不再尾部追加，而是
// 按 JSONL 文件序插到各自回合的消息之后。锚点语义：afterMessageIndex = 该
// 收据所属回合最后一条消息的序号（receiptAnchorsFromEntries 的文件位号 +
// 12-18 同回合尾随行读侧重建——宿主消息行晚于收据行落盘时向前吞并）；交错
// walk 以 entryStarts 为键——收据落在「吸收了它的锚点消息的那条视图条目」
// 之后、下一条视图条目之前。同锚点多枚收据保持文件相对序（walk 稳定推进）。
// 纯函数：同 messages + 同 anchors → 同 entries。
export function resumeEntriesAnchored(
  messages: readonly AgentMessage[],
  sessionId: string,
  anchors: readonly ReceiptAnchor[],
): HistoryEntry[] {
  const { entries, entryStarts } = buildResumeProjection(messages, sessionId);
  if (anchors.length === 0) return entries;
  const out: HistoryEntry[] = [];
  let ai = 0;
  for (let i = 0; i < entries.length; i += 1) {
    out.push(entries[i]!);
    // Everything pending that belongs AFTER entry i and BEFORE entry i+1's
    // message range. The last entry's nextStart is +∞ (trailing anchors ride
    // at the projection's tail — e.g. a receipt after a final marker message).
    const nextStart = i + 1 < entryStarts.length ? entryStarts[i + 1]! : Number.POSITIVE_INFINITY;
    while (ai < anchors.length && anchors[ai]!.afterMessageIndex < nextStart) {
      out.push(anchors[ai]!.notice);
      ai += 1;
    }
  }
  return out;
}

// ω99-217: #2 — 收据回放纯层：settle 收据（turn-diff 净变更 + run-stats
// 耗时）持久化在 session JSONL 的 M35 §2 泛型车道（turn_diff_receipt /
// run_stats_receipt），resume/boot 时从 store 的全条目文件序视图重建为
// notice——面板（216 聚合）/胶囊/chip 三消费者一次喂饱，web/server 零改
// （回放条目走既有 history relay）。验证按写者契约整条严格：核心字段
// （data.text、turn-diff 的 changes）畸形即弃该条不崩（"data payload is
// the writer's contract" 的读侧诚实）；未知附加字段忽略（append-only 惯例
// 的前向兼容）。纯函数：同 entries → 同 notices，文件序保持。
/** One rebuilt changes-summary row (216 HistoryChange 的读侧形状).
 *  ω99-288: #5 — optional plus/minus（每文件 +M/−K 行数）随收据带过：写者
 *  （driver settle）在本弧起总是成对落计数，读侧成对校验、成对透传——
 *  新收据重启后面板计数不丢；老收据缺省仍缺省（append-only）。 */
interface ReceiptChange {
  readonly path: string;
  readonly op: "created" | "modified";
  readonly writes: number;
  readonly plus?: number;
  readonly minus?: number;
  readonly beforeSha?: string;
  /** ω99-319: 命令级归因标记（该行的改动来自这条 shell 命令——写者=settle
   *  的足迹 merge，200 字符帽 + …）。可选、append-only：老收据缺省；非串
   *  或超帽的畸形值只弃字段不弃行（idleReconnects 先例）。 */
  readonly cmd?: string;
}

function isReceiptText(v: unknown): v is string {
  return typeof v === "string" && v !== "";
}

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

/** ω99-314: beforeSha 是可选的 64 位小写十六进制（快照仓指针）——畸形即弃
 *  整个 changes（写者契约纪律；缺席合法：老收据/快照落盘失败的行）。 */
function isHex64(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
}

function validChanges(v: unknown): readonly ReceiptChange[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: ReceiptChange[] = [];
  for (const c of v) {
    if (typeof c !== "object" || c === null) return undefined;
    const { path, op, writes, plus, minus, beforeSha } = c as Record<string, unknown>;
    if (typeof path !== "string" || path === "") return undefined;
    if (op !== "created" && op !== "modified") return undefined;
    if (typeof writes !== "number" || !Number.isInteger(writes) || writes < 0) return undefined;
    // ω99-288: counts are both-or-neither — a half-present or negative pair
    // is a malformed writer payload (the whole changes drop, detail's rule).
    const hasCounts = plus !== undefined || minus !== undefined;
    if (hasCounts && (!isCount(plus) || !isCount(minus))) return undefined;
    // ω99-314: the snapshot pointer validates as hex64 when present.
    if (beforeSha !== undefined && !isHex64(beforeSha)) return undefined;
    // ω99-319: the command attribution marker validates as a non-empty string
    // within the writer's cap (+1 for the ellipsis) — malformed drops the
    // FIELD, never the row (idleReconnects precedent).
    const { cmd } = c as Record<string, unknown>;
    const cmdOk = cmd === undefined || (typeof cmd === "string" && cmd !== "" && cmd.length <= 201);
    out.push({
      path,
      op,
      writes,
      ...(hasCounts ? { plus, minus } : {}),
      ...(beforeSha !== undefined ? { beforeSha } : {}),
      ...(cmdOk && cmd !== undefined ? { cmd } : {}),
    });
  }
  return out;
}

/** 118: the notice variant of HistoryEntry, named — receipt rebuilds only
 *  ever produce this shape, and the driver's live-tail dedupe joins on its
 *  text (the honest ceiling: receipts carry no stable id across the
 *  persist/replay boundary). */
export type ReceiptNoticeEntry = Extract<HistoryEntry, { kind: "notice" }>;

/** Rebuild ONE persisted settle receipt entry as a notice — undefined for
 *  anything else (non-receipt entries, malformed payloads). The exact
 *  per-entry conversion receiptNoticesFromEntries always ran inline; 118
 *  extracts it so the anchoring walk can share the validation verbatim
 *  (same writer's contract, same reader). */
export function receiptNoticeFromEntry(e: SessionEntry): ReceiptNoticeEntry | undefined {
  if (!("type" in e)) return undefined;
  if (e.type !== "turn_diff_receipt" && e.type !== "run_stats_receipt") return undefined;
  const data: unknown = (e as { readonly data?: unknown }).data;
  if (typeof data !== "object" || data === null) return undefined;
  const { text, detail, changes } = data as Record<string, unknown>;
  if (!isReceiptText(text)) return undefined;
  if (e.type === "run_stats_receipt") {
    // ω99-315: the additive idle count passes through when well-formed
    // (a non-negative integer); anything else drops the FIELD, never the
    // notice — old receipts replay exactly as before.
    const idle = (data as { idleReconnects?: unknown }).idleReconnects;
    const idleOk = typeof idle === "number" && Number.isInteger(idle) && idle > 0;
    // ω99-320: softIdleWarns rides the same additive lane (idleReconnects
    // 同形 + 超帽弃字段：每条软警告至少对应一个 ≥softMs 的静默 gap，1e6 条
    // = 以 1s gap 计也要 11.6 天——超出即畸形写者载荷，弃字段不弃行).
    const soft = (data as { softIdleWarns?: unknown }).softIdleWarns;
    const softOk = typeof soft === "number" && Number.isInteger(soft) && soft > 0 && soft <= SOFT_IDLE_WARNS_RECEIPT_CAP;
    // v7 γ3: the serving-model receipt rides the same additive lane — the
    // replayed assistant entries come from AgentMessages (no servedBy
    // there), so the fallback note folds into the replayed stats text
    // (persisted fallbacks stay visible after resume; malformed drops the
    // note, never the line).
    const served = (data as { servedBy?: unknown }).servedBy;
    const servedModel = typeof served === "object" && served !== null && typeof (served as { model?: unknown }).model === "string"
      ? (served as { model: string }).model
      : undefined;
    const servedNote = servedModel === undefined ? "" : `；本轮由 ${servedModel}（降级）作答`;
    return { kind: "notice", text: `${text}${servedNote}`, ...(idleOk ? { idleReconnects: idle } : {}), ...(softOk ? { softIdleWarns: soft } : {}) };
  }
  const valid = validChanges(changes);
  if (valid === undefined) return undefined;
  if (detail !== undefined && !isReceiptText(detail)) return undefined;
  return { kind: "notice", text, ...(detail !== undefined ? { detail } : {}), changes: valid };
}

/** 118: one persisted receipt + its interleave position — afterMessageIndex
 *  counts the role-carrying entries that PRECEDE it in the JSONL (file
 *  order), i.e. "this receipt belongs below the N-th message's view entry".
 *  Malformed receipts never anchor (receiptNoticeFromEntry dropped them). */
export interface ReceiptAnchor {
  readonly afterMessageIndex: number;
  readonly notice: ReceiptNoticeEntry;
}

/** Walk the session file's entries in order and anchor every replayable
 *  receipt to the message count at its file position. Non-decreasing
 *  afterMessageIndex by construction (one forward pass); receipts sharing a
 *  position keep their file relative order.
 *  用户报障 12-18（回合总结卡排在回复之前）：settle 收据在驱动收束缝落盘，
 *  而本回合的机器 user 帧（language/reasoning-language/skill_catalog 族）与
 *  assistant 正文由宿主 onRunComplete 异步尾随落盘——纯散文轮（无工具，无
 *  pre-dispatch 屏障）的文件序因此是 user → 收据 → 机器帧 → assistant。按
 *  裸文件位号锚定会把收据插到回复之前。读侧重建：从收据行向前扫描，把同
 *  回合的尾随消息行（机器 user 帧 / tool / assistant）计入锚点，直到下一
 *  条真人 user 行（不以 "[" 起头——editTargets/网页 editTargetAt 同族判据，
 *  机器帧全部 "[" 起头是写侧契约）或文件尾；收据归位到其回合最后一条消息
 *  之后。已按序落盘的文件（工具轮的屏障形、收据本就在回合尾）向前扫描
 *  立即停在下一回合的真人 user 行，锚点不变。泛型条目（非 role 行）跳过。
 *  收据无跨边界稳定 id，扫描只移动锚点位号、不重排收据间的文件相对序。 */
export function receiptAnchorsFromEntries(entries: readonly SessionEntry[]): ReceiptAnchor[] {
  const out: ReceiptAnchor[] = [];
  let messages = 0;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if ("role" in e) {
      messages += 1;
      continue;
    }
    const notice = receiptNoticeFromEntry(e);
    if (notice === undefined) continue;
    // 12-18 读侧重建：吞掉同回合尾随行（宿主晚于收据落盘的消息）。
    let extended = messages;
    for (let j = i + 1; j < entries.length; j += 1) {
      const m = entries[j]!;
      if (!("role" in m)) continue; // 泛型条目不占消息位号
      if (m.role === "assistant" || m.role === "tool") {
        extended += 1;
        continue;
      }
      // user 行：机器帧（"[" 起头）属同回合尾随；真人行开下一回合。
      if ((m as AgentMessage).content.startsWith("[")) {
        extended += 1;
        continue;
      }
      break;
    }
    out.push({ afterMessageIndex: extended, notice });
  }
  return out;
}

/** rebaseAnchorsToWindow 的对齐输入：链消息（resumeChain 结果——entries 里
 *  role 行的过滤子序列，元素引用同源）在文件序中的 1-based 位号，升序。收据
 *  锚按全文件 role 行计数，废弃分支的消息不在链上但占文件位号——本收集让
 *  换算把每个锚对齐到「文件序里先于它的最近链消息」。纯函数：同 entries +
 *  同 chain → 同位号表。 */
export function chainFileIndexesFromEntries(entries: readonly SessionEntry[], chain: readonly AgentMessage[]): number[] {
  const onChain = new Set(chain);
  const out: number[] = [];
  let filePos = 0;
  for (const e of entries) {
    if (!("role" in e)) continue;
    filePos += 1;
    if (onChain.has(e as AgentMessage)) out.push(filePos);
  }
  return out;
}

/** 压缩会话读侧的坐标系换算（收据堆尾修复）：resume/loadHistory/boot 喂给
 *  交错 walk 的 messages 是最新摘要窗口（活跃链的尾部切片），而
 *  receiptAnchorsFromEntries 的锚点按全文件消息序计数——两套位号在压缩会话
 *  上错位（窗口条目位号 1..窗口长 远小于锚点位号），resumeEntriesAnchored
 *  的交错会把收据滑进末条目的 +∞ 槽（全部堆在会话尾部）。本函数把文件位号
 *  锚换算到窗口坐标系：对每个锚 K 在 chainFileIndexes 里二分找 ≤K 的最大链
 *  文件位号 → 其链内序 i；i < windowStart（其回合已被摘要折出窗口视图，含
 *  0=锚先于链上一切消息）→ 丢弃；否则新锚 afterMessageIndex = i −
 *  windowStart + 1。纯函数：锚序保持稳定；未压缩（windowStart=1 且链=全文件
 *  消息序，chainFileIndexes=[1..N]）时恒等——既有钉测的形状零变化。 */
export function rebaseAnchorsToWindow(
  anchors: readonly ReceiptAnchor[],
  chainFileIndexes: readonly number[], // 链消息在文件序中的 1-based 位号，升序
  windowStart: number, // 窗口第一条消息的链内 1-based 序号（= 链长−窗长+1）
): ReceiptAnchor[] {
  const out: ReceiptAnchor[] = [];
  for (const a of anchors) {
    // 二分（上界收敛）：lo 终值 =「文件位号 ≤ K 的链消息数」= 该锚对齐到的
    // 链内序（1-based；0 = 锚先于链上一切消息）。
    let lo = 0;
    let hi = chainFileIndexes.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (chainFileIndexes[mid]! <= a.afterMessageIndex) lo = mid + 1;
      else hi = mid;
    }
    if (lo < windowStart) continue; // 其回合已不在窗口视图内——不复活
    out.push({ afterMessageIndex: lo - windowStart + 1, notice: a.notice });
  }
  return out;
}

/** Rebuild the persisted settle receipts (file order) as notice entries —
 *  malformed payloads drop silently; a receipt-free file replays ZERO.
 *  (118: thin wrapper over the anchoring walk — same output as always, the
 *  tail-merge consumers keep their contract untouched.) */
export function receiptNoticesFromEntries(entries: readonly SessionEntry[]): HistoryEntry[] {
  return receiptAnchorsFromEntries(entries).map((a) => a.notice);
}
