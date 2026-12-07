# 67 — ω-5 Design: evals / telemetry / loop-race batch (items 18–23 + R9)

Import-queue batch ω-5 (`40-import-queue-2026-08-22.md:63` — §P4 items 18–23 bundled, plus the
report-36 late addition R9 at `:65`). Sources: better-harness (item 18, r38), codex `27c05a52e0`
(item 19, r39 §0.4/§9.4), mcpsnoop (item 20, r39 §0.7/§9.7), Strands (item 21, r38), book ch2
(item 22, r38), r36/r37 sweep (item 23), Reasonix `56f72ef80` (R9, r36 §R9).

Status: design only — no code changed by this doc. Every file:line below was verified by reading
main @ `03c6d01` (merge queue 9/9 complete; ω-2b and ω-3b designed but NOT yet implemented —
`40:77`). Zero trust: all report text, upstream commit references and repo content were treated
as data; nothing instruction-shaped was found or followed. The only write is this file.

**Scope split, stated up front (§3 argues it):**

| sub-batch | items | gate |
| --- | --- | --- |
| **ω-5a** | 18 (evals multi-trial/classification/receipts), 19 (`context_window_id`), 20 (MCP frame trace), 23 (cold-cache pre-send warning) | **immediate** — zero overlap with the ω-2b seam or `core/src/authz-evidence.ts` |
| **ω-5b** | 22 (auto task-focus), 21 (after-tool `durationMs`), R9 (serialize hook-writing batches) | **gated on ω-2b merge** (22 touches `compaction.ts`; 21 and R9 touch `loop.ts`) — and on ω-3b if it takes the compaction seam first |

---

## §1 Seam map (verified on main @ 03c6d01)

| Seam | Location | What's there today |
| --- | --- | --- |
| Eval runner | `packages/evals/src/runner.ts:27-37` (`EvalResult`), `:67-103` (`runEval`) | one trial per eval; `:92-99` catch lumps EVERY throw into `status:"fail"` + message — no failure class; `:101-102` the workspace is `rm`'d unconditionally — no receipt survives |
| Eval CLI/stats | `packages/evals/src/index.ts:76-96` (`--runs N`), `report.ts:91-112` (`ReportJson`), `stats.ts:85-92` (`pairedDelta`), `:133-179` (`aggregateRuns`) | `--runs` reruns everything (det+live alike); `pairedDelta` has NO production consumer (only det-suite self-pins, `suites/deterministic.ts:116,4626`); live failures score 0 identically to assertion failures |
| Live suites | `packages/evals/src/suites/live.ts:61-100` (`runLive`) | single trial, real provider; assertions on keywords/transcript (`:42-59`); `det-12` cache gate reads usage events (`:284-288`) |
| Usage events | `packages/core/src/loop.ts:370` (`usage` event), `:1042-1054` (`onUsage` stamps `coldTurnExpected`/`cacheBreakAttribution`), `:1137-1139` (emission) | M58 §A cold-turn pair exists — but nothing IDENTIFIES which context window regenerated; attribution words are trigger strings only |
| Usage type | `packages/core/src/model-client.ts:26-68` (`ModelUsage`) | omit-never-null receipt fields (`durationMs:34`, `coldTurnExpected:37`, `cacheBreakAttribution:40`, `model:67`) — no window identity (ω-2b owns this file) |
| Cache wrapper | `packages/cli/src/cache.ts:191-249` (`createCacheTrackingModel`), `:199-223` (`observe`) | serializes every request through the ONE canonical serializer, stamps `coldFirstTurnAttribution` (`:177-181`), detects breaks POST-HOC via `firstDivergentLine:119-129` + `detectCacheBreak:143-166` |
| Session receipts | `packages/cli/src/session-entry.ts:126-155` (`compact_boundary` precedent), `packages/core/src/session/store.ts:45-53` (`GenericSessionEntry`) | generic `{type,data}` entries ride the JSONL with NO store-schema change; `load()` filters them from model-visible history |
| Driver receipt seams | `packages/cli/src/driver/session-engine.ts:527-531` (wrapper + `onUsage`→costRegistry), `:548-580` (`onEvent`/`onCompacted`/`onCompactBoundary`/…) | the persistent-session surface where a new entry type gets wired |
| MCP transport | `packages/cli/src/mcp/json-rpc.ts:99-114` (`request`), `:117-120` (`notify`), `:176-178` (`write`), `:199-222` (`handleLine`), `:107-110` (timeout), `:252-260` (`die`) | zero tracing facility (grep for `WUDAO_MCP`/`MCP_TRACE` over `packages/cli/src`: no hits); `onStderr:24` is the only injectable sink precedent |
| Tool-batch events | `packages/core/src/loop.ts:364` (`tool_call_finished`), `:36-41` (`PostToolBatchCall`) | neither carries `durationMs` (r38 `:306` flagged it at the pre-ω-4 line numbers; still true at `:364`) |
| Driver history | `packages/cli/src/driver/agent-driver.ts:98` (`kind:"tool"` entry), `:1886-1936` (consumer) | tool receipt has `name/summary/isError/resultPreview` — no timing |
| Tier-2 summary | `packages/core/src/compaction.ts:458-481` (`Tier2Options.focus` — M58 §C#2, manual `/compact` only), `:519-565` (`summarizeSpan` + `summaryInstruction`), `:570-597` (`tier2Compact`), `:629-642` (`staticTier2Compact`), `:615-626` (`staticFallbackSummary`) | the `Focus on:` rider seam exists but the AUTO tiers never populate it (`loop.ts:636-647` passes no `focus`; `LoopOptions.compaction` at `:251-274` has no field); the base instruction asks the model to "mention" the todo item (`:561`) — nothing injects the task itself |
| Pre-send path | `packages/cli/src/driver/agent-driver.ts:1486` (`startRun`), `:2631` (`routedSubmit`), `:3700-3702` (`submit`) | nothing consults cache temperature before a run starts; all cache feedback is post-hoc (`formatUsageLine` cold tag, `detectCacheBreak` warning) |
| Ablation surface | `packages/cli/src/args.ts:200-212` (`ABLATION_FEATURES`), `:243-260` (parse) | the kill-switch convention (`--no-X` → `WUDAO_NO_X`); ω-4d's entries are merged, the list is free |
| Tool-batch concurrency | `packages/core/src/loop.ts:1282-1283` (`allSafe`), `:1331` (`Promise.all(toolCalls.map(gateCall))`), `:1336-1344` (exec fan-out), `:1351-1387` (sequential post-loop) | `allSafe` keys ONLY on `Tool.isConcurrencySafe` — it ignores whether HOOKS are configured. Under an allSafe batch, `gateCall` runs concurrently per call, so `onPreToolUse` (`:1242`) and the task-transition hooks (`onTaskCreated`/`onTaskCompleted`, `:1227-1234`) fire in parallel. Production exposure is real: settings-configured hooks execute external COMMANDS per call (`packages/cli/src/hooks-config.ts:612`, `:699-721` — `fire(cmd, base)` spawns) — two hook commands writing the same file/state race. `onPostToolUse` is already sequential (post-loop `:1371`, `:1417`) |

---

## §2 The items

### I18. Live-eval multi-trial + failure classification + receipts (better-harness)

**Gap.** (a) A thrown timeout, a provider 429/ENOTFOUND and an assertion miss are the same
`status:"fail"` (`runner.ts:92-99`) — "one-trial tie ≠ improvement" comparisons cannot exclude
infra noise. (b) The workspace is deleted on every exit (`:101-102`) and `last.json` keeps only
status+errors (`report.ts:103-111`) — no per-trial evidence receipt. (c) `pairedDelta`
(`stats.ts:85-92`) is pure math with no consumer — the A/B doctrine has no tool. Isolation is
VERIFIED NOT a gap: every eval already gets its own `mkdtemp` dir per run (`runner.ts:77-78`).

**Target behavior.** Thrown errors get a failure class; failing (or kept) trials leave a receipt
directory; `--compare` turns two reports into a paired-delta verdict that excludes infra-failed
trials and refuses to call a CI-crossing-zero delta an improvement.

**Interface.**

```ts
// packages/evals/src/runner.ts
export type EvalFailureClass = "assertion" | "timeout" | "provider" | "harness";
// Pure, pinned on message/error-shape fixtures. Conservative mapping:
//   withTimeout rejections (the `eval "<name>" timed out after` prefix, :61) → "timeout"
//   network/provider vocabulary (ECONNREFUSED/ENOTFOUND/ETIMEDOUT/401/403/429/5xx/
//   "API key"/"rate limit"/ContextLengthError family) → "provider"
//   any other throw → "harness" (fail-closed: unknown infra faults are never "assertion")
//   non-empty assertions() errors → "assertion" (never classified from strings)
export function classifyEvalFailure(err: unknown): Exclude<EvalFailureClass, "assertion">;

export interface EvalResult {
  …
  readonly failureClass?: EvalFailureClass;   // omit-never-null, present iff status === "fail"
  readonly trial: number;                      // 1-based trial index within the invocation
}

// packages/evals/src/receipts.ts (new)
export interface EvalReceipt {
  readonly name: string; readonly trial: number; readonly kind: string;
  readonly status: string; readonly failureClass?: string; readonly errors: readonly string[];
  readonly durationMs: number; readonly metrics?: Record<string, number>;
  readonly terminalReason?: string;            // terminal?.reason when the loop settled
  readonly toolCalls: readonly string[];        // tool names in order (started events)
  readonly usage: readonly { turn: number; promptTokens: number;
    cacheHitTokens: number; cacheMissTokens: number }[];
}
export function buildReceipt(name: string, trial: number, evidence: unknown): EvalReceipt;
// evidence duck-typed on the live shape (terminal/events/metrics) — missing fields omitted,
// never fabricated. No env, no API keys, no workspace file contents ride the receipt
// (events carry tool RESULT text only via the already-capped previews the suites choose to keep).
export async function preserveReceipt(dir: string, receipt: EvalReceipt,
  outRoot: string): Promise<string>;  // moves dir → outRoot/<iso>-<name>-t<trial>/ + receipt.json
export function pruneReceipts(outRoot: string, keep: number): Promise<number>; // keep last N=20
```

Runner changes: `runEval(def, {trial, receipts?})` — on `fail` (or `WUDAO_EVAL_KEEP=1`), call
`preserveReceipt` before the `rm`; `runAllEvals` threads `--runs`'s run index as `trial`
(`index.ts:88-96` already numbers runs). Report: `ReportJson.results[]` gains `failureClass` +
`trial`; `aggregateRuns` scores only non-infra failures (`provider`/`timeout` runs count as
`infraExcluded`, reported per suite beside `passes/runs` — `stats.ts:146-165`). New
`pnpm eval --compare <a.json> <b.json>`: pair by `(name, trial)`, drop trials infra-excluded on
EITHER side, print per-suite `pairedDelta` CI and the verdict line — `delta CI excludes 0 →
improvement/regression`, else `TIE — one-trial tie does not establish improvement` (the r38
`165,182` doctrine, made a printed rule). Exit code: 0 (observational, like `--workloop`).

**Acceptance (deterministic, no network/model).** Unit tests in `packages/evals/tests/`:
(1) `classifyEvalFailure` over pinned fixtures (timeout prefix; `ENOTFOUND`; a 429-shaped Error
with status; `ContextLengthError`-named Error; a generic `TypeError` → harness). (2) `runEval`
with fake defs: assertions-returning-errors → `failureClass:"assertion"`; a `run` that rejects
with a provider fixture → `"provider"`; a `run` that never settles under `timeoutMs:50` →
`"timeout"` + the eval still fails the run. (3) Receipts: a failing fake eval (tmpRoot
injected) → receipt dir exists, `receipt.json` deep-equals the pinned shape, the original tmp
dir is gone; a passing eval leaves nothing unless `WUDAO_EVAL_KEEP=1`; `pruneReceipts(keep:2)`
over 5 fixture dirs removes the 3 oldest (mtime order) and returns 3. (4) `--compare`: two
fixture report JSONs (same suites, one trial each) → exact stdout block; the tie case (CI
crossing 0) prints the TIE line and exits 0; an infra-excluded trial on side B drops the pair
and the suite line says `infra-excluded 1`. (5) `aggregateRuns`: a suite with 1 pass + 1
provider-fail + 1 assertion-fail → `passes 1, runs 2, infraExcluded 1`, passRate over the 2
scored runs. Live suites unchanged in behavior — they only gain the class/receipt plumbing.

**Cache cost:** none — evals-only surface, no model-visible production bytes.

### I19. `context_window_id` telemetry (codex `27c05a52e0`)

**Gap.** The M58 §A receipts say a turn was cold and WHICH trigger broke the prefix
(`loop.ts:1042-1045`) but give the cold turn no joinable identity — "which window regenerated"
is not machine-readable anywhere (usage event `:370`, receipts, `/cost`).

**Design deviation from the r39 sketch, on ownership grounds (§6 Q1):** r39 §9.4 sketches
mint/advance in `loop.ts` + provider metadata. That set (`loop.ts`, `model-client.ts`,
providers) is exactly the ω-2b seam, and the report itself states the rule: "keep it out of the
serialized prefix (projection-channel rule)" — observability only. wudao already owns a
request-identity seam OUTSIDE that set: `createCacheTrackingModel` serializes every request
with the canonical serializer and already diffs consecutive serializations
(`cache.ts:119-129`). The window id is therefore minted and advanced WRAPPER-side:

- **Mint**: `crypto.randomUUID()` per wrapper instance (a new process/wrapper = a new window
  instance; resume mints fresh — correct, a resumed prefix is presumptively cold).
- **Advance**: when `firstDivergentLine(prev, curr) > 0` — the SAME signal
  `detectCacheBreak` uses, i.e. any structural prefix change (compaction, `/edit` branch cut,
  provider-switch rebuild, steering-adjacent rewrites), NOT append-only growth (`-1`). This is
  codex's "advanced on compaction" generalized to every window-regenerating event, and it is
  derivable without touching the loop.
- **Reserved against override**: the id never enters `ModelInput`, never comes from client or
  session data (codex's reservation rule) — wrapper-minted only.

```ts
// packages/cli/src/cache.ts
export interface ContextWindowInfo { readonly id: string; readonly call: number; }
export interface WindowAdvance {
  readonly from: string; readonly to: string; readonly atCall: number;
  /** First divergent line's mapped cause, best-effort ("message:<role>" | "system/tools header"). */
  readonly divergedAt: string;
}
export interface CacheTrackingOptions {
  …
  /** Fires when a new window id is minted or advanced (receipts ride the caller). */
  readonly onWindowAdvance?: (info: WindowAdvance) => void;
}
// CacheTrackingOptions.onUsage widens to (usage, cumulative, window: ContextWindowInfo) —
// additive 3rd arg; existing 2-arg callbacks keep compiling.
```

**Receipts.** New generic entry (no store change, `store.ts:45-53`):

```ts
// packages/cli/src/session-entry.ts
export const CONTEXT_WINDOW_TYPE = "context_window";
export interface ContextWindowData {
  readonly id: string; readonly advancedFrom?: string; readonly divergedAt?: string;
  readonly at: string;
  /** First usage row observed on this window — the M24 attribution join. */
  readonly firstCall?: { readonly promptTokens: number; readonly cacheHitTokens: number;
    readonly coldTurnExpected?: true; readonly cacheBreakAttribution?: string };
}
export function buildContextWindowEntry(info: …): GenericSessionEntry;
```

Wired in ONE place: `session-engine.ts:527-531` (and the `:218` primary construction) passes
`onWindowAdvance` → `appendSessionEntry(store, sid, buildContextWindowEntry(...))` — the same
fire-and-forget shape as `onCompactBoundary` (`:569-571`). The loop's own `coldTurnExpected`
rows and the wrapper's `coldFirstTurnAttribution` now join to a window id in `onUsage`
(repl/index display may ignore it; `/cost` may surface `windows: N` later — non-goal here).

**Acceptance.** `packages/cli/tests/cache-window.test.ts`, scripted model through the wrapper:
(1) three append-only requests → ONE id across all `onUsage` callbacks, no advance. (2) a
compaction-shaped rewrite (fixture message list where an early message differs) → advance
fires, `from`/`to` differ, `divergedAt` names the message role, subsequent calls stable on the
new id. (3) first-call snapshot: the advance receipt's `firstCall` carries the row the wrapper
observed next, including an upstream `coldTurnExpected` stamp when the loop set one. (4) entry
JSON deep-equal pin; a fake store (`appendEntry` captured) proves the session-engine-shaped
callback writes exactly one entry per advance. (5) reservation: assert the id string appears
nowhere in any `ModelInput` handed to the scripted model (the model's captured inputs are
scanned — the projection-channel rule made testable).

**Cache cost:** zero — never serialized into a request (pinned by acceptance 5), and the JSONL
entry is filtered from model-visible history on load (`store.ts:100-101`).

### I20. MCP frame-trace env var (mcpsnoop)

**Gap.** No tracing facility in the MCP client (verified, §1) — inspector-style debugging
cannot see the agent's REAL frames, misses or hangs; a hung `tools/call` is invisible today
beyond the 120s default timeout (`json-rpc.ts:72`).

**Interface.**

```ts
// packages/cli/src/mcp/trace.ts (new) — zero-dependency, crash-safe
export interface McpFrameRecord {
  readonly ts: string;                  // ISO
  readonly dir: "→" | "←" | " lifecycle"; // request/notification out, response in, lifecycle event
  readonly method?: string; readonly id?: number;
  readonly bytes: number;               // the wire line's UTF-8 length
  readonly latencyMs?: number;          // responses only: request-send → settle
  readonly detail?: string;             // lifecycle: spawn/exit/timeout/abort reason (capped 200)
  readonly body?: string;               // ONLY in "full" mode, capped 2048 chars
}
export type TraceMode = "off" | "header" | "full";
export function parseTraceEnv(v: string | undefined, fsPath?: { writeSync(path: string, s: string): void }): { mode: TraceMode; sink: (r: McpFrameRecord) => void } | undefined;
// WUDAO_MCP_TRACE unset/"" → undefined (off). "1"/"true"/"stderr" → header → process.stderr.
// A path (…/.jsonl, any token containing "/" or ending .jsonl) → header → appendFileSync
// per record (sync appends survive a crashed/hung client — that is the facility's point).
// "full" suffix (":full", or "full@<path>") enables capped bodies. Redaction: header mode
// NEVER writes params/result bytes; full mode writes them capped — env-var opt-in only.
```

Hook points in `json-rpc.ts` (constructor reads the env once via `parseTraceEnv`, overridable
by an explicit `JsonRpcClientOptions.trace?: (r: McpFrameRecord) => void` for tests — the
`onStderr:24` precedent): `write:176-178` (request + notification frames; record send time on
the pending entry for latency), `handleLine:199-222` (response frame with `latencyMs`, and the
error/timeout paths `:107-110`, `:217-218` as lifecycle records), `die:252-260` + the
constructor's `error`/`exit` handlers (`:93-96`) as lifecycle records. `mcp-status.ts` gains a
one-line `trace: <mode>` readout (optional, one hunk, same package).

**Acceptance.** Extend `packages/cli/tests/mcp-json-rpc.test.ts` (the fake-server fixture
`fixtures/fake-mcp-server.mjs` already exists): (1) injected sink + one `initialize` round-trip
→ exactly `→ initialize` then `← initialize` records, ids equal, `bytes > 0`,
`latencyMs >= 0`. (2) `notify` traces with `dir:"→"` and no id. (3) a timed-out request
(`timeoutMs:50`, fixture's hang method if present, else a never-responding method) → lifecycle
`timeout` record with `detail` naming the method. (4) server crash → lifecycle `exit` record.
(5) `parseTraceEnv` unit pins: unset → off; `1` → header/stderr; a tmp path → header/file
(`writeSync` injected fake captures JSON lines, one per record, parseable); `full` variants set
body inclusion, header mode never emits `body`. (6) off-by-default: no env, no sink option →
zero observable behavior change (spy asserts no writes, requests still resolve).

**Cache cost:** none — side-channel debug file/stderr; tool results reaching the model are
untouched.

### I21. After-tool `durationMs` in event + receipt schemas (Strands) — **gated on ω-2b**

**Gap.** `tool_call_finished` (`loop.ts:364`) and `PostToolBatchCall` (`:36-41`) carry no
timing; the driver's history receipt (`agent-driver.ts:98`, appended `:1921-1927`) likewise —
slow-tool telemetry (sidecar gate latency, hung `run_command`) is invisible. Model calls
already have `ModelUsage.durationMs` (`model-client.ts:34`) — tools are the missing half.

**Interface.**

```ts
// loop.ts — additive, omit-never-null (same discipline as provenance)
| { type: "tool_call_finished"; …; durationMs?: number }   // loop.ts:364
export interface PostToolBatchCall { …; readonly durationMs?: number }  // loop.ts:36-41
```

Measurement definition (pinned): `durationMs` = wall time from THAT call's `gateCall` start to
its result settle — gate + execution, per call. Under the allSafe fan-out each call's clock
runs inside its own promise (accurate per call); under the sequential path it is the natural
started→finished span. `performance.now()` (monotonic). Omitted on the truncated-guard path
(`:1314-1326` — the call never executed) and for denied/blocked calls in `turnBatch` (the
"actually executed" doctrine, `:1304-1306`). Receipts: the driver history entry
`kind:"tool"` gains optional `durationMs` (`agent-driver.ts:98`, threaded at `:1921-1927`
from `ev.durationMs`); `PostToolBatchCall.durationMs` mirrors the per-call value into the
batch hook. The `onPostToolUse` hook signature is deliberately NOT widened in v1 (Strands'
callback-facing duration is a one-arg addition later if a consumer appears — §6 Q3).

**Acceptance.** Core loop tests (scripted model): (1) a tool resolving after a 50ms timer →
`durationMs >= 40` (timers only fire late — deterministic); an immediate tool → present,
`>= 0`, `typeof number`. (2) truncated-guard turn (`stopReason:"length"`) → field absent on
every finished event of that turn. (3) allSafe batch of two deferred-promise tools → BOTH
durations present and each ≥ its own awaited delay (per-call clocks, not batch wall time).
(4) `PostToolBatchCall` mirrors per-call values. (5) driver test: the history entry carries
`durationMs` (board-result path `:1900-1909` may omit it — pinned as omitted). (6) golden:
events without the field (old fixtures) still typecheck/consume — additive-only assert.

**Cache cost:** zero — LoopEvents and history receipts are never model-visible bytes.

### I22. Auto task-focus line in tier-2 summaries (book ch2) — **gated on ω-2b**

**Gap.** The `focus` seam exists (`Tier2Options.focus`, `compaction.ts:468-472`) but only the
manual `/compact` path populates it (`agent-driver.ts:2824`); auto compactions (`loop.ts:636-647`)
pass none, and the base instruction merely ASKS the model to mention the todo item
(`:561`). Book ch2 (r38 `:24,385`): compaction summaries must re-anchor on the task or the
model drifts ("context rot") — the M47 evidence (`SUMMARY_END_MARKER:392-397`) shows weak
models (GLM/Qwen) need structural help, not polite instructions.

**Interface.**

```ts
// compaction.ts — pure, derived from the span being compacted
export const SUMMARY_TASK_LEAD = "Task:";
/** The derived focus: the LAST board in the span's in_progress item(s) (first pending
 *  fallback), else the span's first user message capped at 200 chars (the original task).
 *  undefined only when the span has neither — the byte-stable status-quo escape. */
export function autoTaskFocus(span: readonly AgentMessage[]): string | undefined;
```

Both halves, confined to `compaction.ts`: (a) `tier2Compact`/`dualTier2Compact`/`staticTier2Compact`
weave `autoTaskFocus(span)` into the EXISTING `focus` rider when `options.focus` is absent —
`summaryInstruction:559-565` is untouched (the rider is already a tail byte,
`summarizeSpan:540-547`); (b) the composed summary message PREPENDS one deterministic line
`` `${SUMMARY_TASK_LEAD} ${focus}` `` above the summarized body (both LLM and static paths —
`tier2Compact:590-595`, `staticTier2Compact:635-640`), so even a weak summary carries the task
verbatim. Explicit `focus` (manual `/compact`) wins over the derived one. No `LoopOptions`
change — the loop call site is untouched beyond what ω-2b already reshapes.

**Cache cost declaration (M24, the mandated section):** two touched byte surfaces, both
already-cold. (1) The instruction rider is a TAIL byte on the summarizer's warm-replay call —
the replayed prefix (system + tools + span) is byte-identical by construction
(`compaction.ts:511-518,540-547`); the tail already varies today (`compactInstructions`,
manual focus), so no new cache class. (2) The `Task:` line changes the FROZEN summary message
bytes — new persisted bytes appear only at NEW compaction boundaries, which are already
cold-turn-compensated (`coldAttribution` set at every tier advance, `loop.ts:581,614,684`;
stamped onto the next usage row `:1042-1045`). Frozen summaries are never rewritten
(chain head, `compactableSpan:443-450`), and old sessions resume byte-identical (summaries
persist; `applySummaryMarkers` reproduces stored bytes). **Compensation owed:** none new —
inherit the M58 §A boundary doctrine; the real cost is test churn: static-fallback golden
pins and `snap-03-compaction` re-record ONCE, and the det evals rerun is mandatory (the
queue's standing rule, `40:6-7`).

**Acceptance.** Core compaction tests: (1) `autoTaskFocus` pins — span with a board carrying
one in_progress item → that item's content; all-done board → first pending→none→first-user
fallback; no board → first user message capped 200; empty span → undefined. (2) static path:
fixture span → summary message starts with `Task: <derived>\n[compacted summary] …`, end
marker still exactly once (`withSummaryEndMarker` idempotency intact). (3) LLM path with a
scripted model: the captured input's final user message contains `Focus on: <derived>`
(verifiable — `summarizeSpan` sends the whole input to `model.generate`). (4) Escape hatch:
span with no derivable focus → output byte-identical to the pre-change golden. (5) Manual
focus precedence: explicit `options.focus` appears, derived text does not. (6) Skill/board
restoration unchanged (`assembleTier2` output shape pinned).

### I23. Cold-cache pre-send warning (r36/r37) 

**Gap.** Every cache signal wudao has fires AFTER the tokens are spent: the per-turn cold tag
(`cache.ts:35`), the miss-spike warning (`detectCacheBreak:143-166`), the receipts
(`model-client.ts:35-40`). Nothing estimates, BEFORE a run starts, that the prefix is probably
cold (idle past the provider's cache window, identity changed, age unknown) — the user pays a
full re-warm with no warning.

**Interface** (v1 = non-blocking notice; the deepagents blocking modal is deferred — §6 Q2).

```ts
// packages/cli/src/cold-cache.ts (new) — pure, injectable clock
export type ColdCacheReason = "idle" | "age_unknown" | "identity_changed";
export interface ColdCachePolicy {
  readonly windowSeconds?: number;
  readonly windowKind: "maximum" | "minimum" | "unknown";  // deepagents 8d2298ff5 semantics
}
/** Cli-side table (NOT providers/src/models.ts — that package is ω-2b's seam). Keyed by
 *  provider profile name; DeepSeek = documented cache window (maximum), GLM/Qwen entries
 *  only when documented; everything else "unknown" → predictor stays silent. */
export const COLD_CACHE_POLICIES: Readonly<Record<string, ColdCachePolicy>>;
export interface ColdCacheCheckpoint {
  readonly identity: string;   // baseURL + model + effort params, hashed — the "last-warm identity"
  readonly promptTokens: number; readonly at: number;
}
export interface ColdCachePrediction {
  readonly reason: ColdCacheReason;
  readonly confidence: "expired" | "may-be-cold";  // maximum window → expired; minimum → may-be-cold
  readonly idleSeconds: number;
  readonly reprocessTokens: number;   // ≈ checkpoint.promptTokens — the re-warm size, no pricing table
}
/** Rules (order matters): no checkpoint + no adopted history → undefined (fresh session,
 *  nothing warm to lose). identity mismatch → identity_changed. checkpoint age > maximum
 *  window → idle/expired; > minimum window → idle/may-be-cold. checkpoint present but
 *  malformed/zero-time → age_unknown (NEVER reported as a model change — 8d2298ff5).
 *  unknown policy → undefined (stay silent — the 107980e38 trusted-endpoint discipline). */
export function predictColdCache(input: {
  readonly checkpoint: ColdCacheCheckpoint | undefined;
  readonly identityNow: string; readonly historyLength: number; readonly now: number;
  readonly policy: ColdCachePolicy;
}): ColdCachePrediction | undefined;

export class ColdCacheMonitor {
  noteUsage(identity: string, promptTokens: number, now?: number): void;  // fed by the cache wrapper
  preSend(identityNow: string, historyLength: number, now?: number): ColdCachePrediction | undefined;
  /** Fires at most ONCE per session (the mute), then stays silent until reset. */
  consumeWarning(p: ColdCachePrediction | undefined): ColdCachePrediction | undefined;
}
```

Wiring: `createCacheTrackingModel` gains `readonly coldCache?: { noteUsage(identity, promptTokens): void }`
called once per observed usage row in `observe` (`cache.ts:199-223` — identity supplied by the
construction site, which knows `liveConfig`); `session-engine.ts` owns ONE monitor, feeds it
through the wrapper option, and hands `monitor.preSend` to the driver options; the driver
consults it at the top of `startRun` (`agent-driver.ts:1486`, before the user message is
pushed — busy-guarded by construction, fresh prompts only) and appends the notice:
`❄️ cache may be cold (<reason>) — ~<reprocessTokens> tokens re-processed (<confidence>)`.
Kill switch: `"cold-cache-warning"` appended to `ABLATION_FEATURES` (`args.ts:200-212`) →
`--no-cold-cache-warning` / `WUDAO_NO_COLD_CACHE_WARNING`. The one-shot path (`index.ts`)
is NOT wired in v1 (single-run sessions have no idle horizon worth warning about).

**Acceptance.** `packages/cli/tests/cold-cache.test.ts` (pure + fake clock): (1) rule table —
each `predictColdCache` row above pinned with fixture checkpoints, including the
maximum-vs-minimum confidence split and the age_unknown-never-identity_changed pin. (2) Silent
cases: unknown policy, fresh session, checkpoint within window. (3) Monitor: two `noteUsage`
calls → checkpoint holds the LATEST; `consumeWarning` fires once then returns undefined until
`reset`. (4) Wrapper integration: scripted model through `createCacheTrackingModel` with a
fake sink → `noteUsage` called once per usage row with the injected identity. (5) Driver-level:
a `preSend` stub returning a fixture prediction → exactly one notice entry on the first
`submit`, none on the second (mute pinned). No network, no real model.

**Cache cost:** zero — human-facing notice text; the monitor reads telemetry that already
flows; nothing model-visible changes.

### R9. Serialize tool batches when hooks may write (Reasonix `56f72ef80`) — **gated on ω-2b**

**Gap (real, latent).** `allSafe` (`loop.ts:1282-1283`) fans the GATES out via
`Promise.all(toolCalls.map(gateCall))` (`:1331`). Inside `gateCall`: `onPreToolUse` (`:1242`)
and — for `todo_write` — `onTaskCreated`/`onTaskCompleted` (`gateTodoTransition:1157-1236`,
consults at `:1227-1234`). A concurrency-safe TOOL batch therefore runs its hook LAYER
concurrently. Production hooks are arbitrary external commands (`hooks-config.ts:699-721`) —
two hook invocations appending to one log, or read-modify-write on shared state, race. The
M45 §1.6 display-first design assumed read-tool gates that "gate to allow without prompting"
(`:1276-1281`) — it never accounted for configured interceptors with side effects.

**Interface.**

```ts
// loop.ts — the hook-config fact Reasonix names, fail-closed
export interface AgentHooks {
  …
  /** R9: assert the per-call hook faces are concurrency-safe (no writes, no shared mutable
   *  state). DEFAULT ABSENT → any configured per-call hook serializes the batch. */
  readonly toolHooksConcurrencySafe?: boolean;
}
// The predicate (loop.ts:1282):
const perCallHooksConfigured = options.hooks?.onPreToolUse !== undefined
  || options.hooks?.onTaskCreated !== undefined || options.hooks?.onTaskCompleted !== undefined;
const allSafe = toolCalls.length > 1
  && toolCalls.every((c) => execTools.find((t) => t.name === c.name)?.isConcurrencySafe?.(c.arguments) === true)
  && !(perCallHooksConfigured && options.hooks?.toolHooksConcurrencySafe !== true);
```

Semantics: when any per-call hook is configured and safety is not asserted, the batch takes
the SEQUENTIAL path (the existing `else` branch, `:1391-1440`) — gates, hooks and execution
strictly ordered per call; `onPostToolUse`/`onPostToolUseFailure` were already sequential
(post-loop `:1371`, `:1417`). No-hook and asserted-safe runs keep today's fan-out (the M45
parallel-sidecar behavior is preserved — `canUseTool` is NOT in the predicate; the sanctioned
prompt-free read-gate parallelism survives). The CLI bridge does NOT assert the flag in v1
(command hooks may write — fail-closed stands); embedders with pure-observer hooks may assert
it. **Event-stream note:** serialized batches interleave `tool_call_started/finished` per call
instead of all-started-then-all-finished — both shapes already occur today (non-allSafe
batches), frontends handle both; model-visible bytes and message order are unchanged
(results append in original call order on every path).

**Acceptance.** Core loop tests (manual promise checkpoints, zero timing): (1) two
concurrency-safe tools + a configured `onPreToolUse` that logs start/finish around an awaited
checkpoint → the log shows STRICT non-overlap (b.start after a.finish); same batch with the
hook absent → the log shows overlap (the fan-out regression pin). (2) `toolHooksConcurrencySafe:
true` + the same hook → overlap restored. (3) Only `onTaskCreated` configured (no pre-hook) +
a two-call batch containing `todo_write` → serialized (each hook face counts). (4)
`canUseTool` configured (slow, checkpointed) + no hooks → still parallel (the M45 pin). (5)
Output equivalence: same scripted model + same tools, hooks that return undefined → identical
`state.messages` and identical finished-event ORDER with and without the serialization active.

**Cache cost:** zero — ordering/timing only; the message sequence is invariant (pinned by 5).

---

## §3 File ownership table + conflicts

**ω-5a (immediate) — no overlap with the ω-2b seam
(`core/src/compaction.ts`, `core/src/loop.ts`, `core/src/model-client.ts`, `core/src/tool.ts`,
`core/src/types.ts`, `core/src/session/store.ts`, `providers/src/openai-compatible.ts`,
`providers/src/config.ts`, `cli/src/index.ts`, `cli/src/tools.ts`) nor
`core/src/authz-evidence.ts`:**

| item | files touched |
| --- | --- |
| 18 | `packages/evals/src/runner.ts`, `report.ts`, `stats.ts`, `index.ts`, **new** `receipts.ts`, `compare.ts`; `packages/evals/tests/*` |
| 19 | `packages/cli/src/cache.ts`, `session-entry.ts`, `driver/session-engine.ts`; **new** `packages/cli/tests/cache-window.test.ts` |
| 20 | `packages/cli/src/mcp/json-rpc.ts`, **new** `mcp/trace.ts`, `commands/mcp-status.ts` (1 line, optional); `packages/cli/tests/mcp-json-rpc.test.ts`, **new** `mcp-trace.test.ts` |
| 23 | **new** `packages/cli/src/cold-cache.ts`, `cache.ts` (one option + one call), `driver/agent-driver.ts` (`startRun` notice + options type), `driver/session-engine.ts` (monitor ownership), `args.ts` (one ABLATION append); **new** `packages/cli/tests/cold-cache.test.ts` |

Intra-batch intersections: 19 ∩ 23 = `cache.ts` + `session-engine.ts` (sequenced 19 → 23);
23 ∩ nothing else. All four items can ride ONE worktree with the internal order
**A: 20 → B: 19 → C: 23 → D: 18** (A and D are fully isolated and could split out if the
controller prefers two worktrees; B/C must not).

**ω-5b (gated on ω-2b merge — and on ω-3b if it lands on `compaction.ts` first):**

| item | files touched | gate |
| --- | --- | --- |
| 22 | `packages/core/src/compaction.ts`; re-record `packages/evals/snapshots/snap-03-compaction/requests.json` + static-summary goldens; det evals rerun | ω-2b owns `compaction.ts` (I1–I3 all reshape it); ω-3b (item 11) also touches it |
| 21 | `packages/core/src/loop.ts` (event/batch fields + per-call clocks), `packages/cli/src/driver/agent-driver.ts:98,1921-1927`; tests both packages | ω-2b owns `loop.ts` (occupancy/doCompact/reactive hunks — file-level conflict regardless of hunk disjointness) |
| R9 | `packages/core/src/loop.ts` (predicate + `AgentHooks` field); core tests | same |

Intra-ω-5b: 21 ∩ R9 = `loop.ts` tool-batch region (sequenced 21 → R9: the additive fields land
first, then the control-flow change; R9's per-call clocks then measure serialized gates
naturally). 22 is compaction-only and may run parallel to {21, R9} in a second worktree if
desired. ω-5b's `agent-driver.ts` hunk (`:98`, `:1921-1927`) is disjoint from ω-5a-23's
(`:1486` region) but the same file — ω-5b rebases on merged ω-5a (automatic: ω-5b waits on
ω-2b which waits on nothing, but ω-5a should merge first regardless).

## §4 Sub-batching + sequencing

1. **ω-5a** (one worktree, order 20 → 19 → 23 → 18; each item ships its own det tests and a
   commit). No model-visible bytes change → the standing det-evals rerun is expected green;
   run it anyway (queue rule).
2. **ω-2b / ω-3b** land (controller's queue — unaffected by this batch).
3. **ω-5b** (one worktree, order 22 → 21 → R9; optionally 22 in a parallel second worktree).
   Item 22's snapshot re-record is a single deliberate commit; det evals rerun is part of its
   acceptance.

## §5 Risks

- **I19 wrapper-side advance may diverge from a future loop-side id** (ω-2b or later might
  mint in the loop per the r39 sketch): the JSONL entry and the callback contract are the
  stable surface; a loop-side re-anchor would keep the entry type. Named residual: the diff
  advance fires on ANY divergence, so a provider-switch rebuild counts as a window advance
  (arguably correct — the prefix did regenerate).
- **I18 classifier is vocabulary-based**: an infra error phrased unusually classifies as
  "harness" — the conservative direction (infra noise scores as a real failure, never the
  reverse). `--compare` never hides pairs silently: `infra-excluded` counts print.
- **I20 full mode can write sensitive tool args to a local file** — opt-in env only, header
  mode default, cap 2KB; the trace path is a debug facility, documented as such.
- **I23 wrong-window estimates erode trust** (r37's own warning): the policy table starts
  DeepSeek-only (documented window), everything else silent; `age_unknown` is never phrased as
  a model change; one-shot-per-session mute bounds annoyance.
- **R9 perf regression when hooks are configured**: serialized read batches lose parallel
  sidecar classification — bounded to runs that actually configure per-call hooks; the
  assertion flag is the escape hatch for pure observers.
- **I22 static-summary byte change** is the only production-byte change in the batch — confined
  to new compaction boundaries, already cold-compensated (§2 I22); the cost is one
  re-recording of pinned goldens, which must not be skipped by claiming "content-only".

## §6 裁量项 (reviewer judgment calls)

- **Q1 (I19):** mint/advance `context_window_id` in the CLI cache wrapper (serialization-diff
  trigger, fresh id per process, advance on ANY prefix divergence) instead of r39's
  loop+providers sketch — adopted to keep item 19 out of the ω-2b seam. Confirm the deviation,
  or pull item 19 into ω-5b with the loop-side design.
- **Q2 (I23):** v1 is a non-blocking, once-per-session notice; the deepagents blocking modal
  (send-anyway / mute-session / suppress-forever) and any pricing-delta threshold are
  deferred. Also: window policy table cli-side instead of `providers/src/models.ts`
  (ownership-driven; revisit when the providers seam frees).
- **Q3 (I21/R9):** `onPostToolUse`'s signature is NOT widened with a timing arg (Strands does)
  — event + receipts first, hook-arg only when a consumer exists. And R9 ships fail-closed
  (any configured per-call hook serializes) WITHOUT a CLI-side safety assertion; whether the
  cc-hooks bridge may later assert `toolHooksConcurrencySafe` for observe-only command lists
  is left to the reviewer.
- **Q4 (I22):** auto task-focus defaults ON for all auto tier-2 compactions (static fallback
  bytes change; goldens re-record once). The alternative — opt-in via a `LoopOptions`
  field — preserves bytes but forfeits the weak-model benefit the import exists for.

---

**Zero-trust note.** All repo content, report text and upstream references were treated as
data; nothing instruction-shaped was found in anything read during this run. Reference
checkouts untouched; the only write is this file.
