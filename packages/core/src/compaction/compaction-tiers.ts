// 拆分运动 C：从 compaction.ts 原样外提的免费层域
//（tier-0 clear、tier-1 microcompact、M52 §1 配对安全边界、ω-3b 桩下限、
// ω-2b (I2-b) 紧急截断层）。依赖方向：tiers → markers/estimation/text-truncate
//（text-truncate 为 113-A4 引入的零依赖叶子，无环）。
import type { AgentMessage, ToolResultMessage } from "../types.js";
import type { ModelToolDefinition } from "../tools/tool.js";
import { truncateSafe } from "../text-truncate.js";
import { toolResultRef } from "../tools/session-result.js";
import {
  CLEARED_MARKER,
  CLEAR_TIER_MIN_CHARS,
  COMPACTION_STUB_PREFIX,
  EMERGENCY_DROP_PREFIX,
  SKILL_PRUNED_PREFIX,
  SUMMARY_MARKER,
  formatSkillPrunedMarker,
  matchesRetention,
  type MicrocompactOptions,
  type RetentionTarget,
  type SkillReadMap,
} from "./compaction-markers.js";
import { estimateTokens } from "./compaction-estimation.js";
import { emergencyAnchorBlock } from "./emergency-anchor.js";
import { warmSuffixBoundary, type WarmPrefixCacheState } from "./warm-prefix-guard.js";

// ---------------------------------------------------------------------------
// Tier 0: clear (M34 §3) — the FREE tier that runs before microcompact.
//
// Oldest tool results past keepRecent whose content exceeds 30k chars are
// replaced with the frozen "[Old tool result content cleared]" marker: no
// summary, no LLM call, fully deterministic (pure oldest-largest — the
// selective-retention policy is deliberately out of scope). Pairing-safe by
// construction: the message (and its toolCallId) stays, only the content
// shrinks, so an assistant tool_call never loses its result. When clearing
// alone brings the occupancy back under the threshold, the dearer tiers
// never fire.
// ---------------------------------------------------------------------------

export interface ClearTierOptions {
  /** Don't clear the last N messages (the active working set). Default 6
   *  (mirrors microcompact's keepRecent). */
  readonly keepRecent?: number;
  /** Only clear tool results longer than this many chars. Default 30_000 —
   *  deliberately independent of microcompact's minChars: tier 0 targets the
   *  huge results whose content is worthless once old, tier 1 the merely
   *  large ones worth a stub preview. */
  readonly minChars?: number;
  /** Occupancy budget (tokens): clearing stops as soon as the estimate fits
   *  (the cheapest tier wins). Absent → every eligible result is cleared. */
  readonly fitsTokens?: number;
  /** Estimate inputs (system prompt + tool defs) — only needed for fitsTokens. */
  readonly systemPrompt?: string;
  readonly tools?: readonly ModelToolDefinition[];
  /** M48 §3: known skill reads — a cleared skill-read result becomes the
   *  canonical [SKILL_PRUNED: …] marker instead of the bare cleared marker. */
  readonly skillReads?: SkillReadMap;
  /** ω-2b (I2-a): per-tool retention — only matching tools' results are
   *  cleared (see matchesRetention). Absent = every tool (status quo). */
  readonly retention?: RetentionTarget;
  /** Omp 调研 r7（cacheWarmSuffixTokens）：warm-prefix 受害者守卫——给了则在清除前过滤掉命中窗口
   *  （最近 hitTokens 个 token）内的候选。未设 = 历史行为。咨询性：全拦 ⇒
   *  cleared=0（宁可不压，不破缓存——退给更贵层级或下一轮再判）。 */
  readonly cacheState?: WarmPrefixCacheState;
}

export interface ClearTierResult {
  readonly messages: AgentMessage[];
  /** How many tool results were cleared. */
  readonly cleared: number;
}

export function clearTier(messages: readonly AgentMessage[], options: ClearTierOptions = {}): ClearTierResult {
  const keepRecent = options.keepRecent ?? 6;
  const minChars = options.minChars === undefined ? CLEAR_TIER_MIN_CHARS : options.minChars;
  // ω-3b: floored — an unseen result (no assistant after it) is never cleared.
  const cutoff = floorCutoff(messages, keepRecent); // indices < cutoff are candidates
  // Omp 调研 r7（cacheWarmSuffixTokens）: the warm-prefix victim guard — candidates inside the
  // cache-hit window (indices >= warmBoundary) are cache-hot and skipped.
  const warmBoundary = options.cacheState === undefined
    ? Number.POSITIVE_INFINITY
    : warmSuffixBoundary(messages, Math.max(0, Math.floor(options.cacheState.hitTokens)));
  const out = [...messages];
  let cleared = 0;
  // 2026-12-02 perf（真机取证：4.8MB 的 pet 会话在 tier-0 清除时把事件循环
  // 磨死 30+ 分钟，server 全 op 无响应——设置页「读取中…」正是它的症状）：
  // 预算检查原来在**每一轮迭代**都对全量历史做一次 estimateTokens（O(n²)）。
  // 估算值只在真的清掉一条后才会变，所以「初始一次 + 每次清除后一次」与
  // 原语义等价——预算不可能在两次清除之间变可行，中途断点只是白算。
  const fitsBudget = (): boolean =>
    options.fitsTokens !== undefined &&
    estimateTokens(options.systemPrompt ?? "", options.tools ?? [], out) <= options.fitsTokens;
  if (fitsBudget()) return { messages: out, cleared: 0 };
  for (let i = 0; i < cutoff; i++) {
    const m = out[i];
    if (m === undefined || m.role !== "tool" || m.content.length <= minChars) continue;
    // Omp 调研 r7（cacheWarmSuffixTokens）: cache-hot victims are off-limits (deleting a segment the
    // prefix cache is currently hitting costs a full cold miss — worse than
    // not compacting this round).
    if (i >= warmBoundary) continue;
    // ω-2b (I2-a): retention-ineligible tools' results are never cleared.
    if (!matchesRetention(m.name, options.retention)) continue;
    // Already-cleared markers and microcompact stubs are far below minChars,
    // so the length filter alone keeps this idempotent. M48 §3: a cleared
    // skill read degrades to the reload marker, not the bare cleared marker.
    const skillRead = options.skillReads?.get(m.toolCallId);
    // ω-2b (I3): the cleared marker carries the recovery pointer on a second
    // line — the original bytes stay recoverable through session_result (a
    // skill read keeps its reload marker: read_file is the better recovery).
    out[i] = {
      ...m,
      content: skillRead !== undefined
        ? formatSkillPrunedMarker(skillRead.name, skillRead.path)
        : `${CLEARED_MARKER}\n${sessionResultPointer(m)}`,
    };
    cleared += 1;
    // Stop the moment the budget fits — clearing past it would discard
    // content the context can still afford to keep.
    if (fitsBudget()) break;
  }
  return { messages: out, cleared };
}

/**
 * Replace OLD, LARGE tool_result content with a deterministic, frozen stub.
 * Pure + idempotent (already-stubbed results are skipped) + pairing-preserving.
 * Determinism is what keeps the prefix byte-identical across runs (and across --resume),
 * so the provider's prefix cache keeps hitting after the one cold post-compaction turn.
 */
export function microcompact(messages: readonly AgentMessage[], options: MicrocompactOptions = {}): AgentMessage[] {
  const keepRecent = options.keepRecent ?? 6;
  const minChars = options.minChars ?? 1000;
  // ω-3b: floored — an unseen result (no assistant after it) is never stubbed.
  const cutoff = floorCutoff(messages, keepRecent); // indices < cutoff are candidates
  // KV 缓存弧：头部冻结——index < headKeep 的不桩化（保前缀）。桩化是**原地**
  // 换内容（tool 消息仍在原位），配对天然安全，无需 tier-2 那种轮边界对齐。
  const headKeep = Math.max(0, options.headKeep ?? 0);
  // Omp 调研 r7（cacheWarmSuffixTokens）: the warm-prefix victim guard — cache-hot messages
  // (indices >= warmBoundary) stay byte-identical; older candidates stub.
  const warmBoundary = options.cacheState === undefined
    ? Number.POSITIVE_INFINITY
    : warmSuffixBoundary(messages, Math.max(0, Math.floor(options.cacheState.hitTokens)));
  return messages.map((m, i) => {
    if (i >= cutoff) return m;
    if (i < headKeep) return m;
    if (i >= warmBoundary) return m;
    if (m.role !== "tool") return m;
    // ω-2b (I2-a): retention-ineligible tools' results are never stubbed.
    if (!matchesRetention(m.name, options.retention)) return m;
    if (m.content.length <= minChars) return m;
    if (m.content.startsWith(COMPACTION_STUB_PREFIX) || m.content.startsWith(SKILL_PRUNED_PREFIX)) return m; // idempotent
    // M48 §3: a pruned skill read degrades to the reload marker — the model
    // keeps a pointer to what it lost instead of a preview of prose it can no
    // longer follow.
    const skillRead = options.skillReads?.get(m.toolCallId);
    if (skillRead !== undefined) {
      return { ...m, content: formatSkillPrunedMarker(skillRead.name, skillRead.path) };
    }
    return stubResult(m);
  });
}

// ω-2b (I3): the canonical recovery pointer every stub/clear carries — the
// model is HANDED the session_result call (marker-embedded args). Pure
// sha256 of id+content ⇒ deterministic ⇒ the stub bytes stay a pure function
// of history (cache-stable across runs and resume).
function sessionResultPointer(m: ToolResultMessage): string {
  return `full original retained in this session; recover with session_result(tool_call_id="${m.toolCallId}", result_ref="${toolResultRef(m.toolCallId, m.content)}")`;
}

function stubResult(m: ToolResultMessage): ToolResultMessage {
  // 113-A4: the stub preview is PERSISTED bytes (resume re-derives it) — the
  // surrogate-safe cap keeps stub bytes a pure function of history; only
  // surrogate-straddling inputs change bytes vs. the old cap (declared
  // behavior fix: the old bytes were a lone-surrogate mojibake bug).
  const preview = truncateSafe(m.content.replace(/\s+/g, " ").trim(), 100);
  return { ...m, content: `${COMPACTION_STUB_PREFIX} tool_result ${m.toolCallId}: ${preview}…] — ${sessionResultPointer(m)}` };
}

// ---------------------------------------------------------------------------
// M52 §1 — the shared pairing-safe cutoff. The keep-recent boundary NEVER
// starts on a tool result: if the message at the raw cutoff is a `tool`
// message, its assistant tool_call already fell on the span side, so the pair
// is pulled into the span together ("never cut at a tool result"). Tier 2 has
// always done this; tier 0 (clear) and tier 1 (microcompact) now align to the
// SAME boundary, so all three tiers agree on what "old" means for a pair
// straddling the window edge.
// ---------------------------------------------------------------------------

/** The pairing-safe span/kept boundary for a keep-recent window. */
export function alignedCutoff(messages: readonly AgentMessage[], keepRecent: number): number {
  let cutoff = messages.length - keepRecent;
  if (cutoff <= 0) return Math.max(cutoff, 0);
  while (cutoff < messages.length && messages[cutoff]?.role === "tool") {
    cutoff += 1;
  }
  return cutoff;
}

// ---------------------------------------------------------------------------
// ω-3b — the unseen-tool-result stub floor. The M52 walk above pulls a
// straddling pair into the span, but on the ACTIVE turn's own batch that same
// walk stubs/clears/summarizes results the model has never responded to (its
// next call — the one compaction is preparing — would read previews of the
// fan-out it just issued). The floor: nothing after the LAST assistant
// message may be degraded by the routine tiers (learn-a reference harness b5bd0dd:
// "preserve the latest tool result batch during compaction", translated from
// their batch-inside-user-message shape to wudao's one-result-per-message
// shape via the index rule). emergencyDrop and the dual turnPrefix growth
// stay UN-floored by design (the deliberate-loss terminal tier / the
// oversized-current-turn shedder — design 81 §5 D2/D3).
// ---------------------------------------------------------------------------

/** ω-3b: the stub FLOOR — the index of the last assistant message. No
 *  message at an index > floor may be stubbed/cleared/summarized by the
 *  routine compaction tiers: everything after the last assistant is either
 *  its own tool results (never yet answered by the model) or user input.
 *  0 when no assistant exists (nothing is ever stubbable). Pure. */
export function stubFloor(messages: readonly AgentMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === "assistant") return i;
  }
  return 0;
}

/** ω-3b: the routine-tier boundary — the M52 pairing-safe cutoff CLAMPED by
 *  the stub floor. `alignedCutoff` itself is untouched (still the pairing
 *  primitive its unit tests pin). The clamp only ever removes candidates. */
export function floorCutoff(messages: readonly AgentMessage[], keepRecent: number): number {
  return Math.min(alignedCutoff(messages, keepRecent), stubFloor(messages));
}

// ---------------------------------------------------------------------------
// ω-2b (I2-b) — the emergency truncate tier (Strands EmergencyTruncateStrategy,
// adapted as a pure wudao tier). It fires ONLY from the reactive ladder's
// terminal corner — when the compact-retry ALSO overflows, before the hard
// error — and never walks the ordinary tier pipeline:
//   · drops the oldest `dropRatio` (default 20%) of the DROPPABLE head (all
//     roles), then keeps extending while the estimate still exceeds
//     fitsTokens — deliberate loss, bounded by the keep-recent window;
//   · head-pinned: message 0 and every SUMMARY_MARKER message stay (the
//     M52 §1 chain head is frozen; covered prefixes MAY go — the marker
//     below makes the loss visible);
//   · pairing-safe at BOTH edges with dualSummaryPartition's technique
//     (a dropped assistant tool_call swallows its results; the kept region
//     never starts with an orphaned result);
//   · splices ONE frozen count-marker user message at the drop point
//     (Strands' _makeRemovalMarker insert); 调研 141 #3 (MiMo a2ad358a) — the
//     marker now ALSO carries the deterministic salvage block (head/tail
//     projection + messageEntryId anchors + the 030 file list) so the
//     deliberate-loss terminal tier leaves an executable recovery trail
//     instead of a bare count;
//   · idempotent (an existing emergency marker ⇒ null) and deterministic —
//     never persisted, re-derived on resume exactly like tier-0/1 stubs;
//   · null when there is nothing to drop, the list is trivially small
//     (≤3 messages, Strands' guard), or even the maximal safe drop leaves
//     the keep-recent tail alone over budget (nothing emergency can do).
// ---------------------------------------------------------------------------

export interface EmergencyDropOptions {
  /** Fraction of the conversation (by count) to drop from the head. Default 0.2. */
  readonly dropRatio?: number;
  /** The keep-recent window that must survive verbatim. Default 6. */
  readonly keepRecent?: number;
  /** The token budget the result should fit (the ladder's window minus
   *  reserve); the drop extends while the estimate exceeds it. */
  readonly fitsTokens: number;
  readonly systemPrompt: string;
  readonly tools: readonly ModelToolDefinition[];
}

/** The frozen count-marker spliced at the drop point, now carrying the
 * 调研 141 #3 salvage block: the count line keeps its verbatim shape (the
 * prefix drives idempotence + persist-exclusion + occupancy counting), the
 * deterministic anchor block (head/tail projection + entry ids + file list,
 * pure function of the ORIGINAL messages — computed once, independent of the
 * drop boundary) rides from the second line on. Pure. */
function emergencyDropMarker(dropped: number, salvage: string): AgentMessage {
  return {
    role: "user",
    content: `${EMERGENCY_DROP_PREFIX} ${dropped} oldest messages were removed to fit the context window — the full history remains in the session file]\n${salvage}`,
  };
}

/** True for a message the emergency tier must never drop. */
const emergencyPinned = (m: AgentMessage | undefined): boolean =>
  m !== undefined && m.role === "user" && m.content.startsWith(SUMMARY_MARKER);

export function emergencyDrop(
  messages: readonly AgentMessage[],
  options: EmergencyDropOptions,
): { messages: AgentMessage[]; dropped: number } | null {
  // Idempotence: one emergency drop per derivation (the ladder's one-shot
  // bound; a resumed run re-derives from the never-persisted originals).
  if (messages.some((m) => m.role === "user" && m.content.startsWith(EMERGENCY_DROP_PREFIX))) return null;
  // Strands' guard: a trivially small conversation has nothing to shed.
  if (messages.length <= 3) return null;
  const keepRecent = options.keepRecent ?? 6;
  const dropRatio = options.dropRatio ?? 0.2;
  const cutoff = alignedCutoff(messages, keepRecent);
  // 2026-12-25 goal-drift 弧（用户裁定：开头消息可压）：index 0 的头钉退役——
  // droppable region 从 [0, cutoff) 起（summary marker 仍 pinned，链纪律不变）。
  if (cutoff <= 1) return null;
  const desired = Math.max(1, Math.ceil(dropRatio * messages.length));
  // 调研 141 #3: the salvage block — computed ONCE from the ORIGINAL messages
  // (constant across drop-boundary iterations: no per-iteration growth, no
  // feedback into the budget loop) and bounded by its own 8KB cap, so it can
  // never re-trigger the overflow it exists to survive.
  const salvage = emergencyAnchorBlock(messages, { tailKeep: keepRecent });

  // Build the result for a drop boundary at `end` (exclusive): head + the
  // pinned summary markers inside the dropped region + the count-marker +
  // the kept tail. Pinned markers keep their relative order.
  const build = (end: number): { out: AgentMessage[]; dropped: number } => {
    const pinned: AgentMessage[] = [];
    let dropped = 0;
    for (let i = 0; i < end; i += 1) {
      const m = messages[i];
      if (m === undefined) continue;
      if (emergencyPinned(m)) pinned.push(m);
      else dropped += 1;
    }
    return { out: [...pinned, emergencyDropMarker(dropped, salvage), ...messages.slice(end)], dropped };
  };
  // Pairing safety, dualSummaryPartition's technique applied to a head drop:
  // (B) a dropped region may not END on an assistant tool_call whose results
  //     were kept — the results ride with their call;
  // (A) the kept region may not START with an orphaned tool result whose
  //     call was dropped — it rides with its call too.
  const fixPairing = (end: number): number => {
    let e = end;
    while (e > 1 && e < cutoff) {
      const last = messages[e - 1];
      if (last !== undefined && last.role === "assistant" && last.toolCalls && last.toolCalls.length > 0) {
        e += 1;
        continue;
      }
      break;
    }
    const droppedCallIds = new Set<string>();
    for (let i = 1; i < e; i += 1) {
      const m = messages[i];
      if (m !== undefined && m.role === "assistant" && m.toolCalls) for (const tc of m.toolCalls) droppedCallIds.add(tc.id);
    }
    while (e < cutoff) {
      const head = messages[e];
      if (head !== undefined && head.role === "tool" && droppedCallIds.has(head.toolCallId)) {
        e += 1;
        continue;
      }
      break;
    }
    return e;
  };

  let end = 1;
  let dropped = 0;
  // Phase 1: the oldest `desired` droppable messages.
  while (end < cutoff && dropped < desired) {
    const m = messages[end];
    if (m !== undefined && !emergencyPinned(m)) dropped += 1;
    end += 1;
  }
  // Phase 2: extend while the budget still does not fit (deliberate loss,
  // bounded by the keep-recent window).
  for (;;) {
    end = fixPairing(end);
    const built = build(end);
    if (estimateTokens(options.systemPrompt, options.tools, built.out) <= options.fitsTokens) break;
    if (end >= cutoff) {
      // Even the maximal safe drop cannot fit — the tail alone is over
      // budget; the hard error is the honest answer.
      return null;
    }
    end += 1;
  }
  const built = build(end);
  if (built.dropped === 0) return null;
  return { messages: built.out, dropped: built.dropped };
}
