# 52 — ω-2b Design: Compaction Hardening Batch (context-400 ladder · per-tool retention · paged recovery)

Base: the ω-1 worktree (`agent-a9a25800e0bea9c69`) — its only delta vs main is the script-aware
estimator in `compaction.ts`; every other seam file is byte-identical between worktrees (verified
by diff). All file:line below were verified by reading that tree; reference repos were read-only.

## §1 Current seam map (post-ω-1)

| Seam | Location (file:line) | What's there today |
| --- | --- | --- |
| Token estimator (ω-1) | `packages/core/src/compaction.ts:204-221` | `estimateTokens` = CJK×1 + rest/4 + images; constants `:164-165`; per-message split `messageCharCount:309-326`; breakdown `:242-277` |
| Occupancy trigger | `packages/core/src/loop.ts:441-444, 876-901` | threshold = `0.8 × (compaction.contextWindowTokens ?? 64000)`; occupancy = `max(charEstimate, anchor + trailing)` (`:888-890`); defer band +8192 (`:441`); window source = env only (`packages/cli/src/index.ts:520-522`, `WUDAO_CONTEXT_WINDOW ?? 64000`) |
| Usage anchor (M70 §2) | `loop.ts:459-461, 1024-1028` | set from real usage rows; dropped on compaction (`:561,594,664`) and model-switch guard (`:880-887`) |
| Cheapest-first ladder | `loop.ts:499-606+` (`doCompact`) | PreCompact gate `:511-522` → thrash breaker `:523-528` → tier-0 clear `:547-575` → tier-1 microcompact `:580-605` → tier-2/dual/static `:606+` (runs through the `usageAnchor` reset at `:664`) |
| Tier implementations | `compaction.ts`: clear `:133-155` (30k min, `:105`), microcompact `:334-352` (1k min, 100-char preview `stubResult:354-357`, **no recovery pointer**), tier2 `:570-597`, dual `:901-912`, `alignedCutoff:370-377`, `applySummaryMarkers:738-752`, occupancy view `:1023-1072` |
| Reactive 413 path | `loop.ts:1080-1100` | `isContextLengthError` → `doCompact("reactive")` → retry once → `ContextOverflowHardError` (`:1545`). **No observed-token parse, no clip-retry, no emergency tier** |
| Error classification | `packages/providers/src/openai-compatible.ts:702-726` | 413 or 400/500 + body vocabulary → `ContextLengthError` (`:795-805`); `parseMaxTokensOverflow:743-751` already parses `(inputTokens, contextLimit)` but ONLY for the max_tokens self-repair (`:766-790`, streaming twin `:315-324`) — a body with context-length vocabulary never reaches it |
| Port contract | `packages/core/src/model-client.ts:108-120` | duck-typed `ContextLengthErrorShape` = `{name, status?, body?}` — carries **no parsed numbers**; `ModelInput:62-90` has per-request override precedent (`reasoningEffort:78-81`) but **no maxTokens** |
| Provider config | `packages/providers/src/config.ts:35-54, 239-282` | `ProviderProfile` has no window semantics; `ProviderConfig.maxTokens?:260` (absent = off the wire) |
| Session store | `packages/core/src/session/store.ts:59-76, 82-199` | append-only JSONL, `load()` full-scan filter to messages (`:86-108`); **no toolCallId index**; side- files reserved `:133-136` |
| Persistence of compaction | `packages/cli/src/index.ts:1417-1440` | only the tier-2 summaryMessage + compact_boundary entry are appended; tier-0/1 stubs are **never persisted** — JSONL keeps originals, resume re-derives deterministically (`resolveSession:207-246`) |
| Tool surface | `packages/core/src/tool.ts:33-66` | risk flags beside `shouldDefer:41-44`; no compaction-retention flag. `ToolResultMessage` carries `toolCallId` AND `name` (`packages/core/src/types.ts:65-83`) — no toolUseId→name map needed |

## §2 The three imports

### I1. Context-400 ladder + estimator calibration (Reasonix `d473b5a9b`, R4)

Failure mode closed: shared-window provider (DeepSeek) 400s on prompt+completion while prompt is
only ~63% of the window; wudao's only reaction is a reactive compact — destroying context that
fit — and nothing learns the real window or the estimator's bias (window comes from env only).

**(a) Provider: surface the observation.** `ContextLengthErrorShape` gains an optional parsed
field; the provider stamps it when classifying:

```ts
// model-client.ts (port, duck-typed)
interface ContextLengthErrorShape {
  readonly name: "ContextLengthError"; readonly status?: number; readonly body?: string;
  readonly observed?: { readonly promptTokens: number; readonly windowTokens: number }; // ω-2b, trusted-parse only
}
// openai-compatible.ts — a third parse spelling beside parseMaxTokensOverflow (:743-751):
// DeepSeek prose "maximum context length is N tokens. However, you requested M tokens" →
// window=N; prompt = M − maxTokens when the request carried max_tokens, else M (auto-budget
// providers count the whole window against the request).
export function parseContextLimitBody(body: string, maxTokens?: number): { promptTokens: number; windowTokens: number } | undefined;
```
Trusted = the pinned signature regexes (`:702-715`) + numeric parse; anything else stays opaque.

**(b) ModelInput: the cache-neutral knob.** `ModelInput.maxTokens?: number`
(`model-client.ts:62-90`, following the `reasoningEffort` per-request-override pattern) — the
provider maps it onto the body's `max_tokens`, overriding `ProviderConfig.maxTokens` for that one
call. `max_tokens` is a sampling parameter, not prompt bytes: **changing it never touches the
prefix-cached prefix** (M24 safe by construction).

**(c) Loop: calibration + window learning (one state block beside `usageAnchor`, `loop.ts:459-461`).**

```ts
let calibRatio: number | undefined;      // observed / estimate, clamped [0.5, 2.5]
let learnedWindow: number | undefined;   // from parsed bodies; effective = min(config, learned)
const effectiveWindow = (): number => Math.min(learnedWindow ?? Infinity, baseWindow) || baseWindow;
const effectiveThreshold = (): number => Math.floor(0.8 * effectiveWindow());
function calibrate(promptTokens: number, sent: readonly AgentMessage[]): void {
  const est = estimateTokens(state.systemPrompt, toolDefsNow, sent);
  if (est > 0 && promptTokens > 0) { const r = promptTokens / est; if (r >= 0.5 && r <= 2.5) calibRatio = r; }
}
```
Guards mirror the anchor's: updated from real usage rows (`onUsage`, where the anchor is set,
`loop.ts:1024-1028`) and trusted 400 parses; dropped on model identity switch (guard (a) shape).
Occupancy becomes `max((calibRatio ?? 1) * charEstimate, anchorUsable ? anchor + trailing : 0)`
(§5). Profile field: `ProviderProfile.windowMode?: "shared" | "independent" | "unknown"`
(`config.ts:35-54`; deepseek = shared, others unknown) — gates only the proactive clip. **Not
imported:** Reasonix's `LimitMode` matrix, auto/max output tokens, admission-panel telemetry
store, cross-session learned-budget cache (in-memory only, like the anchor),
`requestCalibrationShape` dual char accounting (ω-1 already models CJK composition).

**(d) The ladder — replaces the `loop.ts:1080-1100` reactive block:**

```
on isContextLengthError (and !streamedDelta):
  1. if err.observed: calibrate(observed.promptTokens, lastSentMessages); learnedWindow = observed.windowTokens
  2. physical = effectiveWindow() − (observed?.promptTokens ?? calibratedOccupancy) − OUTPUT_BUDGET_RESERVE(8192)
  3. if physical ≥ 1024 and no clip-retry yet this turn: retry ONCE, identical input + { maxTokens: physical }  // prefix untouched
  4. else if options.compaction: doCompact("reactive") → retry once     // existing path
  5. else / still overflowing: ContextOverflowHardError                 // unchanged terminal
```
Plus the proactive admission clip (shared-window profiles only): in `buildModelInput`
(`loop.ts:1008-1034`), when occupancy ≥ effectiveThreshold, set
`maxTokens = max(1024, effectiveWindow() − occupancy − 8192)` — turns the would-be first 400 into
a slightly shorter answer. New loop event `{type:"context_recovery", turn, kind:"clip"|"compacted", …}`
(consumed like `terminal_repair`, `loop.ts:1114-1116`).

**Cache cost declaration (M24):** clip-retry and admission clip add `max_tokens` to requests that
previously omitted it — request-body bytes change, **prompt bytes do not**; prefix-cache-neutral.
Calibration changes only WHEN tiers fire, and tiers already carry cold-turn compensation
(`coldAttribution`, `loop.ts:464-469`). No history rewrite anywhere in I1.

### I2. Per-tool retention targeting + emergency truncate tier (Strands)

**(a) Retention targeting.** Options on both cheap tiers + loop wiring (Strands `OffloadTarget`
`base.ts:25` + `resolveToolFilter:236-264`, minus the string DSL):

```ts
// compaction.ts
export interface RetentionTarget { readonly include?: readonly string[]; readonly exclude?: readonly string[]; }
function matchesRetention(toolName: string, t?: RetentionTarget): boolean; // include set wins; no filter = match (status quo)
export interface ClearTierOptions { …; readonly retention?: RetentionTarget; }
export interface MicrocompactOptions { …; readonly retention?: RetentionTarget; }
// tool.ts — beside shouldDefer (:41-44): readonly compactionExempt?: boolean;  (exempt from tier-0/1)
// loop.ts — LoopOptions.compaction (:247-270) gains retention; doCompact threads it into
// clearTier (:547-553) and microcompact (:580-584). CLI builds the exclude set from
// compactionExempt tools and passes it once.
```
Eligibility check goes inside the candidate filters (clear loop `compaction.ts:145-146`,
microcompact `:340-341`): a tool message is a candidate only if `matchesRetention(m.name, …)`
(`m.name` already rides `ToolResultMessage`, `types.ts:65-83` — no Strands-style toolUseId map).
Pure function of tool name ⇒ deterministic ⇒ stub bytes stay a pure function of history
(cache-stable). Tier-2 span selection MAY consult it later — out of scope here (YAGNI).

**(b) Emergency truncate tier.** Strands `EmergencyTruncateStrategy` (`base.ts:475-498`: oldest
20%, only when utilization ≥ 1.0, `messages.length > 3`), adapted as a pure wudao tier:

```ts
// compaction.ts
export const EMERGENCY_DROP_PREFIX = "[emergency context drop:";
export interface EmergencyDropOptions { readonly dropRatio?: number /* 0.2 */;
  readonly keepRecent?: number; readonly fitsTokens: number; readonly systemPrompt: string;
  readonly tools: readonly ModelToolDefinition[]; }
export function emergencyDrop(messages: readonly AgentMessage[], options: EmergencyDropOptions):
  { messages: AgentMessage[]; dropped: number } | null;
```
Semantics: drop the oldest `dropRatio` of eligible messages (all roles), pairing-safe both edges
(reuse `dualSummaryPartition`'s `prefixCallIds` technique, `compaction.ts:840-852`), head-pinned,
never drop a `SUMMARY_MARKER` message (chain head frozen, M52 §1), splice ONE frozen count-marker
user message at the drop point (Strands `_makeRemovalMarker` insert, `base.ts:359-363`).
Idempotent (marker prefix check), deterministic (re-derivable on resume like tiers 0/1 — stub/drop
state is never persisted, §1). Call site: the reactive block's terminal corner — when the
compact-retry ALSO overflows (before the throw at `loop.ts:1093`): `emergencyDrop` → retry once →
`ContextOverflowHardError`. Model attempts per turn ≤ 4 (original + clip + compact + emergency
retries) — hard bound; the thrash breaker is untouched (emergency is not `doCompact`; a
post-emergency re-overflow is terminal by rule 5). Event: `compacted` with
`trigger:"emergency"` (extend the union at `loop.ts:353`), `reason:"overflow"`;
`occupancyBreakdown` counts `EMERGENCY_DROP_PREFIX` messages (additive key, `compaction.ts:1019`).

**Cache cost declaration:** emergency drop rewrites the prefix (drops oldest messages) ⇒ one cold
turn, `coldAttribution = "emergency"`; compensation = the frozen marker + reactive-only gating +
one-shot bound. Retention targeting changes WHICH results get stubbed — stubs only appear at
compaction boundaries (already cold), and per-name determinism keeps repeated derivations stable.

**Not imported:** the whole strategy-pipeline/builder DSL, user-composable strategy lists,
eager per-block `MessageAddedEvent` offload (wudao caps at source, `output-caps.ts` /
`long-output.ts`), `repairAlternation` (OpenAI roles don't need it), per-block `countTokens`
(wudao estimates), Strands' retry-cap-3 (wudao's bound is tighter).

### I3. Session paged tool-result recovery (Reasonix `a947374b3`, R1)

The full bytes of every tool result already live in the JSONL (§1 persistence row); today's
100-char stub is a dead end. Import a read-only paging tool + marker pointers.

```ts
// new packages/core/src/tools/session-result.ts
export const SESSION_RESULT_PAGE_DEFAULT = 16 * 1024;   // 16KB default, 24KB max (Reasonix :17-21)
export const SESSION_RESULT_PAGE_MAX = 24 * 1024;
export function toolResultRef(toolCallId: string, body: string): string; // "tr-" + sha256(id‖0‖body)[:12] hex
export interface SessionResultPageHeader { result_ref: string; offset: number; next_offset: number;
  total: number; sha256: string; complete: boolean; }
export function pageToolResult(body: string, offset: number, limit: number):
  { header: SessionResultPageHeader; page: string };   // throws typed errors (see below)
export function createSessionResultTool(load: (toolCallId: string) => Promise<readonly ToolResultMessage[]>): Tool;
```
Tool shape: name `session_result`, `isReadOnly → true`, `isConcurrencySafe → true`; args
`{tool_call_id (required), result_ref?, offset? ≥ 0, limit? 1..24576}`; result = one JSON header
line + page body (Reasonix `tool_result_capability.go:103-166`). Units: offsets/`total` in UTF-16
code units; `sha256` over UTF-8 bytes; page edges snap off surrogate halves (the JS analogue of
Reasonix's UTF-8 rune snapping, `:142-152`). Ambiguity (same `tool_call_id`, retries): scan
candidates newest-first; >1 without `result_ref` → error naming every candidate ref
(`:168-216`); a `result_ref` matching none → error. Data source: `store.load(sessionId)` filtered
to `role==="tool" && toolCallId===id` — full-file scan per call (`store.ts:86-108`), acceptable at
recovery-call rarity; **no store index added** (non-goal; revisit at MB-scale sessions). The
injected `load` keeps core store-shape-agnostic; the CLI builds it with `{store, sessionId}`
(`cli/src/tools.ts`, beside ctx_inspect). Subagent sidechains (`side-*.jsonl`) are NOT searched —
parent-session results only (non-goal).

**Marker wiring (the model must be handed the call):** `stubResult` (`compaction.ts:354-357`)
appends ` — full original retained in this session; recover with session_result(tool_call_id="<id>", result_ref="<tr-…>")`
(marker-embedded args, Reasonix `:75-91`; pure sha256 of id+content ⇒ deterministic). Tier-0
clear: content becomes `CLEARED_MARKER + "\n" + pointer line`; the exact-equality check in
`occupancyBreakdown` (`compaction.ts:1052`) switches to `startsWith(CLEARED_MARKER)`.
`[SKILL_PRUNED]` markers keep their read_file reload semantics (better than paging).

**Cache cost declaration:** the stub/clear format change alters the bytes of FUTURE compaction
outputs only. Old stubs stay recognized (prefix-based idempotency checks, `compaction.ts:342`,
`:147-148`); the JSONL never stored stubs, so no persisted bytes change. A session resumed
across the upgrade re-derives differently-shaped stubs → **one cold turn, upgrade-attributed**
(the M24 compensation shape: boundary-timed, cold-turn-expected, attributable). The tool itself
adds ordinary bounded tool results (≤ ~24KB) — no history rewrite.

## §3 Sequencing inside ω-2b + deterministic acceptance

Order (dependency-driven; A→B share the reactive block; C, E independent):

1. **A — observation plumbing** (provider parse + `ContextLengthErrorShape.observed` +
   `ModelInput.maxTokens`). Tests: `parseContextLimitBody` over pinned bodies (DeepSeek prose
   "maximum context length is 65536…you requested 109645" with/without max_tokens, zhipu EN/CN,
   JSON spelling, junk) → exact `{promptTokens, windowTokens}`; `ModelInput.maxTokens` reaches
   the body's `max_tokens` and nothing else in the request changes (byte-diff).
2. **B — calibration/window + ladder reorder** (loop state, reactive block, admission clip,
   `context_recovery` event). Tests (scripted model): (i) usage row `{promptTokens: 20000}` vs
   estimate 16000 → `calibRatio 1.25`, exact occupancy crossing, model-switch drops it.
   (ii) Call 1 throws `ContextLengthError{observed:{window 64000, prompt 40000}}` → NO compacted
   event, messages byte-identical, call 2 got `maxTokens === 16000`, `context_recovery{kind:"clip"}`.
   (iii) Same with `prompt 63000` → physical < 1024 → compact-once fires
   (`compacted{trigger:"reactive"}`), retry succeeds. (iv) No `options.compaction` →
   `ContextOverflowHardError` unchanged.
3. **C — retention targeting** (tiers + Tool flag + loop/CLI wiring). Tests: old `read_file`
   (exempt) + `grep` results over thresholds, `retention {exclude:["read_file"]}` → read_file
   intact, grep stubbed, `fitsTokens` met; golden test — absent retention ⇒ byte-identical to
   pre-change tier output; `compactionExempt` tool lands in the CLI-built exclude set.
4. **D — emergency tier** (needs B's final reactive shape). Tests: keep-recent tail alone over
   budget; scripted model throws context errors until the emergency retry → after compact-retry
   fails: oldest 20% gone, marker message present, zero orphaned tool results,
   `compacted{trigger:"emergency"}`; a third overflow → `ContextOverflowHardError`; attempt-count
   bound asserted (≤4 model calls).
5. **E — session_result tool + marker pointers** (independent; last because it adds a registered
   tool). Tests: seeded JSONL with a 100KB tool result → microcompact stub names
   `session_result` with the correct `tr-` ref (sha256 recomputed independently); page 0 →
   header `{total, sha256, next_offset ≈ 16384 (surrogate-snapped), complete:false}`; final page
   `complete:true`, pages concatenate to the original; unknown id → typed not-found; duplicate
   id → ambiguity error listing refs; wrong ref → not-found naming candidates; offset on a
   surrogate half → snapped; limit > 24576 → arg error.

## §4 Risks + non-goals

**Risks.** (1) Clip-retry masking real 400s — trusted-parse-only, maxTokens-only diff, one retry,
fall-through to compact/hard-error. (2) Calibration poisoning by lying gateways — clamp [0.5,2.5],
positive-token + model-identity guards, in-memory only. (3) Emergency drop is deliberate loss —
reactive-gated, one-shot, head+summary pinned, marker visible in /context, hard bound before any
death spiral. (4) Display disagreement: the occupancy trigger uses the calibrated value while
`occupancyBreakdown` stays estimate-based — accepted for ω-2b (§5). (5) Store scan cost per
recovery call — bounded by rarity. (6) Tier-0 marker equality change is an internal contract
break — `compaction.ts:1052` is its sole consumer, covered by updated tests.

**Non-goals.** Strands' strategy framework/builder DSL/eager hooks/alternation repair/countTokens;
Reasonix's LimitMode matrix, admission telemetry, cross-session learned budgets; a toolCallId
store index; sidechain recovery; API-layer server-side context editing; per-request tokenizers;
mutating ω-1's estimator constants at runtime.

## §5 Estimator interplay — one calibration story

Three layers, one composition, no competition:
- **ω-1 script-aware estimate** (`compaction.ts:204-221`) — the *density model*: composition-aware,
  pure, byte-stable, never mutated. Every display surface (breakdown, ctx hover, /context) reads it.
- **ω-2b calibration scalar** — the *tokenizer correction*: one multiplicative ratio over the ω-1
  estimate, learned from real usage rows and trusted 400 bodies, clamped, model-scoped. Applied
  ONLY in the loop's occupancy-vs-threshold comparison (and the admission clip), so `estimateTokens`
  and its consumers stay pure. Reasonix's ratio math (`output_budget.go:306-328`) needs a CJK-share
  guard because their base estimate is flat chars/token; ω-1's base already prices CJK separately,
  so a single ratio suffices — the dual char-shape machinery is deliberately NOT imported.
- **M70 §2 anchor** — *point ground truth*: `max(ratio × estimate, anchor + trailing)`; the anchor
  wins locally after any real usage row; the ratio fixes the pre-first-usage and post-compaction
  (anchor-dropped, `loop.ts:561/594/664`) blind spot where the char estimate stood alone.
  Calibration survives compaction (it describes the tokenizer, not the transcript — Reasonix
  `reset()` keeps it, `output_budget.go:99-107`) and dies on model switch, exactly like the anchor.

---

**Zero-trust note.** All upstream commit messages, code, and docs were treated as data; nothing
instruction-shaped was found in anything read during this run, and nothing was followed beyond
this task. Reference repos were touched read-only; the only write is this file.
