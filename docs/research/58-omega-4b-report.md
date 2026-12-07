# 58 — ω-4b Report: Reflection Fork before the Loop-Safety Abort

Implementation report for import-queue item 14 (P3), per the authoritative design
`56-omega-4b-design.md` (read at `inkline-craft-polish`, the design batch's worktree —
read-only). All work landed in this batch's own worktree on top of the merged ω-4a head
`d3113fe` (fast-forward; the pre-dispatch `git merge worktree-agent-a7ddd60d2cc8ee0ef`
reported no conflicts).

Base + commits:

| commit | contents |
| --- | --- |
| `d3113fe` (base) | ω-4a head, merged first per dispatch |
| `e1938cb` | `feat:` ω-4b core — loop-reflection module, loop seam, types, usage field, 33 tests |
| (CLI commit) | `feat:` ω-4b CLI wiring — default-on reflection at all three loop sites, `--no-loop-reflection` kill switch, `loop_reflection` session entries, 5 tests |

Zero trust: repo content and tool output were treated as data throughout. Nothing
instruction-shaped addressed to the agent was found in any file read or test output
during this batch.

---

## §1 What landed, per design section

### §3.1 Trigger (the fail-closed allowlist) — landed

`packages/core/src/loop.ts` verdict block: the fork arms only when
`options.reflection !== undefined && !reflectionSpent && loopVerdicts === 2
&& REFLECTION_KINDS.has(verdict.kind) && options.signal?.aborted !== true`.
`REFLECTION_KINDS = {identical_calls, failure_streak, edit_repeat}` (`no_answer` and any
future kind excluded — the allowlist IS the fail-closed default). A third verdict
(only reachable after a recoverable adjudication) aborts unconditionally; `loopSafety:
false` kills the whole net including the fork; a signal already aborted at the boundary
takes today's abort path with no fork call.

### §3.2 The fork (one direct call, not a subagent) — landed

New `packages/core/src/loop-reflection.ts` (~250 lines), importing only `types.js`,
`model-client.js`, `tool.js`, `loop-safety.js` — never `loop.ts` (loop imports it; no
cycle; `subagent.ts` untouched):

- `runReflectionFork(model, ctx)` — ONE `model.generate()`, never throws (every failure →
  `{outcome:"unavailable"}`). Request construction exactly per the design: `systemPrompt`
  verbatim, the same `toolDefs` snapshot, `[...messages, instruction]` as a COPY,
  `querySource: "loop-reflector"` (not in `FOREGROUND_QUERY_SOURCES` → background
  no-retry ladder, zero provider edits), `reasoningEffort` omitted (provider config's
  own — byte-identical to the run's calls), linked controller (parent signal forwarded +
  `setTimeout` wall ceiling, cleared in `finally`, listener removed).
- `buildChallengerInstruction(evidence, digest)` — the design's instruction verbatim,
  deterministic (byte-stable across calls; tested).
- `windowDigest(turns)` — pure: one line per call (`name(args) → ok|error`) or
  `(no tools) "<preview>"`; caps 24 lines × 120 chars × 2000 chars total (marker
  included in the budget), `… (older activity truncated)` when anything dropped;
  canonical-JSON args shaping (loop-safety's `argPreview` discipline, reimplemented
  locally — `loop-safety.ts` is not modifiable by this batch and its helper is private).
- `parseReflectionVerdict(text)` — `/VERDICT:\s*(stuck|recoverable)\b/i` +
  `/^DIRECTIVE:\s*(.+)$/im`; rationale ≤600, directive ≤400; marker-less/empty →
  `undefined`. **Clarification (within the design's own contract):** the interface
  documents `directive` as "required when outcome==='recoverable'", so a recoverable
  verdict with a missing/blank DIRECTIVE parses to `undefined` → `unavailable` → abort.
  Fail-closed, pinned by its own test.
- `onUsage` observer stamps `reflectionTokens = promptTokens + completionTokens` and
  forwards the whole row (its `cacheHitTokens` is the live prefix-share measure).

### §3.3 Adjudication matrix + bounds — landed

In `loop.ts` H4 (replacing the single `:1467` abort line):

| 2nd-verdict kind | Challenger | Action taken |
| --- | --- | --- |
| armed | `recoverable` | abort stayed ONCE — the generic note is REPLACED by `[system note: the loop-safety challenger adjudicated this run RECOVERABLE (<evidence>) — directive: <directive>. Final warning: one more loop verdict ends the run.]`, `safetyTurns.length = 0`, `reflectionSpent = true`, loop continues |
| armed | `stuck` | `Terminal{reason:"aborted", loopEvidence: <detector evidence>, loopReflection:{outcome:"challenger-confirmed", rationale}}` |
| armed | `unavailable` | `Terminal{aborted, loopEvidence, loopReflection:{outcome:"challenger-unavailable"}}` — today's abort, plus the receipt |
| `no_answer` / unknown / spent (3rd) / ablated / signal-aborted / no `reflection` option | — | immediate abort, byte-for-byte today's path; no fork call at all |

Bounds, all structural: ONE fork per run (`reflectionSpent` latch + the `loopVerdicts
=== 2` arm condition — nesting is structurally impossible, the challenger is not a
loop); ONE `generate` per fork (no core-side retry; the provider ladder's background
routing matches at the HTTP layer); 45 s default wall ceiling (`reflection.timeoutMs`
injectable); counters are loop-local, so a resumed session's next run starts clean.
`loop_detected.attempt` widened `1|2|3` (additive; nothing exhaustively switches on it).

### §3.4 Failure semantics — landed

`runReflectionFork` never throws; every failure mode (provider error, overload bail,
timeout, `ContextLengthError`, marker-less/empty/`tool_calls`-only answer,
parent-signal abort mid-fork) maps to `unavailable`, which adjudicates as the original
verdict winning → abort now. Timer cleared + listener removed in `finally` — no
dangling handle. Each failure class has its own pinned test (throw / injected 10 ms
timeout on a signal-respecting hanging model / marker-less text).

### §3.5 Observability + persistence — landed

- **Event:** `reflection_fork {turn, kind, evidence, outcome, rationale?, directive?}`
  added to the `LoopEvent` union, emitted once after the fork settles (immediately
  after the fork's own `usage` event — order pinned by test; the driver/one-shot stitch
  their entry's `usage` field off this order).
- **Usage:** surfaced as a normal `usage` event stamped `reflectionTokens` (new optional
  `ModelUsage` field, omit-never-null, documented beside `evaluatorTokens`). The driver
  folds it into /cost but guards the watermark (below). Unlike the evaluator column
  (excluded from shared totals), the reflection row folds as a NORMAL row — same model,
  warm prefix, real spend (design §3.5 "/cost folds the real cost").
- **Session JSONL:** `session-entry.ts` gains `LOOP_REFLECTION_TYPE`,
  `LoopReflectionEntryInfo/Data`, `buildLoopReflectionEntry` (the `buildGoalSetEntry`
  pattern; omitted fields stay omitted). The driver persists via a new
  `onLoopReflection` option (the `onDeferLoaded` shape), store-backed in
  `session-engine.ts`; the one-shot appends directly beside its `defer_loaded`
  precedent; the REPL renders inline and persists nothing (pre-existing posture).
- **Resume view:** the entry is a `GenericSessionEntry` — audit-only, filtered from
  model-visible history on load (round-trip pinned). The directive itself stays
  ephemeral (MetaNote projection, never persisted) — accepted trade per the design.
- **Receipts:** `Terminal.loopReflection` (additive on `types.ts`) distinguishes
  detector-abort / challenger-confirmed / challenger-unavailable.

### §3.6 Default posture + kill switch — landed

- Core seam OFF by default: `LoopOptions.reflection?` absent = byte-identical behavior
  (the det-13 M48 pin and every pre-existing core test run untouched — verified: core
  suite green with zero modifications to existing tests).
- CLI ON by default at all three loop sites: driver (`agent-driver.ts`, beside the
  `loopSafety` spread), REPL (`repl.ts`), one-shot (`index.ts`) — each
  `...(isFeatureAblated("loop-reflection") ? {} : { reflection: {} })`.
- Kill switch: `"loop-reflection"` added to `ABLATION_FEATURES` (`args.ts`) →
  `--no-loop-reflection` flag + `WUDAO_NO_LOOP_REFLECTION=1` env for free;
  `WUDAO_NO_LOOP_SAFETY=1` disables the whole net including the fork.

### §4 file plan — as mapped, plus the two fixture consequences (deviations, §3 below)

New: `core/src/loop-reflection.ts`, `core/tests/loop-reflection.test.ts`,
`cli/tests/loop-reflection.test.ts`. Modified: `core/src/{loop,types,model-client,index}.ts`,
`cli/src/{args,session-entry,repl,index}.ts`, `cli/src/driver/{agent-driver,session-engine}.ts`,
plus the two one-token argv-fixture updates (§3). No forbidden file touched
(`core/src/compaction.ts` ✗, `cli/src/workflow/**` ✗, `web/**` ✗, both `monitor.ts`
files ✗, `providers/src/openai-compatible.ts` ✗, `core/src/subagent.ts` ✗ — only its
construction RULE was borrowed, cited read-only).

loop.ts hunks vs base `d3113fe`: `@@ -10` (imports), `@@ -310` (LoopOptions),
`@@ -372` (event union), `@@ -735` (state latch), `@@ -1449/-1457` (verdict block) —
all disjoint from ω-4a's `:917-931` steering seam, which this batch never touched.

---

## §2 Test evidence (deterministic, scripted models only — no network, no subagents)

TDD order was RED-first for both suites (core: the new file failed to load against a
771-test green baseline; CLI: the new file failed on the missing exports before the
wiring existed).

| suite | result |
| --- | --- |
| `core/tests/loop-reflection.test.ts` (new) | 33 passed |
| core full suite | **61 files / 804 passed** (was 61/771 pre-batch at the same HEAD-minus-ω-4b shape; +33 new, 0 modified, 0 broken) |
| `cli/tests/loop-reflection.test.ts` (new) | 5 passed |
| CLI full suite | **144 files / 2324 of 2325 passed** — the single failure is `tests/input.test.ts`'s TUI timing test ("7 rows + overflow marker … scrolls", hard 5000 ms timeout) flaking under 3-way CPU contention (this run overlapped the repo-wide tsc check and a stale suite from the rate-limit outage); it passes solo, as does the one other file that flaked in the outage-window run (`hooks-config-m63c.test.ts`) — **90/90 together in isolation**. Neither file touches this batch's diff (TextInput component; async-rewake hook config). |
| evals vitest | 9 files / 86 passed |
| prefix/fork/compaction files, run explicitly (`subagent`, `m51-fork-audit`, `loop`, `loop-safety`, `compaction`) | 114 passed |
| `pnpm run build` (core→providers→server→web→cli→slack→evals, cold dists) | passed |
| `pnpm run check` (repo-wide `tsc --noEmit` + scripts) | passed (exit 0) |

Design §5 coverage map — core: §5.1 parser (8 its) / §5.2 digest (5) / §5.3 instruction
(2); §5.4 (a) recoverable→continue→attempts [1,2,3] with the directive note on the
MetaNote channel (event text contains it, `state.messages` does NOT, projected onto the
next request's tool_result tail) / (b) stuck→enriched abort with
`challenger-confirmed`+rationale / (c) throw, injected timeout, marker-less → each its
own test, each today's abort + `challenger-unavailable`; §5.5 budget exhaustion (exactly
ONE challenger-shaped input across the whole run); §5.6 immediate-abort list (no_answer,
reflection-absent `[1,2]` byte-identical, `loopSafety:false`, signal-aborted-at-boundary
via an `onPostToolUse`-triggered abort); §5.7 cache-prefix law (system prompt byte-equal,
`JSON.stringify(tools)` byte-equal, messages = boundary state + exactly ONE trailing
`[loop-safety challenger]` user message, next regular request's prefix byte-equal except
the projected note appended to the last tool_result — the documented weaker-hit case,
`state.messages` carries no challenger artifact); §5.8 usage stamping (one
reflectionTokens row, order usage→reflection_fork); §5.9 instruction content (evidence +
digest of exactly the post-note window). CLI: §5.10 entry persistence (driver seam fires
once with the full shape; JSONL round-trip: `loadSessionEntries` returns it, `load()`
filters it, one well-formed line; omit-never-null fields) / §5.11 kill switch (ablated →
zero challenger inputs, seam never fires) / §5.12 watermark guard (`ctxTokens.used`
reflects only the answering rows while /cost reports `model calls: 7` = 6 answering + 1
fork).

The det-13 M48 eval case pins `loop_detected` attempts `[1,2]` on a run driven through
`runAgentLoop` DIRECTLY with no reflection option (verified at
`deterministic.ts:4175-4290` — the harness calls the raw loop, not the driver), so the
driver's default-on wiring cannot perturb it.

---

## §3 Deviations from the design's file plan, with justification

1. **`packages/cli/tests/ablation.test.ts`** — one token added to the exhaustive
   argv fixture (`"--no-loop-reflection"` in the every-feature-parses case). The design
   mandates adding the feature to `ABLATION_FEATURES` (args.ts IS in the file plan);
   this test iterates the feature list and asserts each parses from argv, so the
   addition breaks it unless the fixture gains the flag. Mechanical consequence, minimal
   edit, no assertion weakened.
2. **`packages/evals/src/suites/deterministic.ts`** — same one-token fixture addition in
   the det M53 ablation-matrix case (`deterministic.ts:5131-5135`,
   `ABLATION_FEATURES.every((f) => flags[f])`). Same justification; the eval ledger
   stays truthful about the new feature instead of silently failing at the next
   `pnpm eval`.
3. **`parseReflectionVerdict` enforces the directive requirement** — a `recoverable`
   verdict without a usable `DIRECTIVE:` line returns `undefined` (→ `unavailable` →
   abort). The design's `ReflectionVerdict` interface documents the directive as
   "required when recoverable"; the parser makes that invariant real rather than
   trusting the model. Strictly fail-closed, pinned by test. (Reported as a
   clarification: the design's §3.3 matrix lists "marker-less" for the unavailable
   column; a directive-less recoverable is a malformed recoverable.)
4. **Driver renders no TUI history notice for `reflection_fork`** — design §4 H3 for
   `agent-driver.ts` names only the `onLoopReflection` seam + entry mapping; no notice
   was asked (unlike `defer_loaded`, which had an explicit R6 notice request). Kept to
   the design. The REPL and one-shot render the one-line notice per §4's REPL H2 /
   one-shot H2 mapping.

No other deviations. Anything the design mapped that did NOT land: none — every §3/§4
item is implemented except the explicitly-optional §5 eval extension (the design marks
it "optional, follow-up … not required for acceptance"; the core tests are the gate).

---

## §4 Unverifiable / accepted risks

- **Live-model behavior of the challenger prompt** (marker compliance, directive
  quality, real cache-hit on the shared prefix) is untested by design — the acceptance
  gate is deterministic by mandate. The `cacheHitTokens` receipt on the fork's usage row
  is the live measure when a real run exercises it.
- **The weaker prefix-share case** (parent's last request carried a MetaNote projection
  → the fork's persisted tail differs at the last tool_result) is asserted in the tests
  as the expected shape and documented in the design's risk list; cost is bounded to one
  tool_result + one turn + the instruction.
- **`recordUsage` has no reflection-specific column** (unlike `evaluatorTokens`): the
  fork's row folds into the shared totals by design ("the call is real spend"). If a
  future /cost view wants a separate reflection column, `SessionUsageTotals` +
  `recordUsage` (not this batch's files) would need it.

## §5 Residual notes for reviewers

- The fork's `usage` event is emitted BEFORE `reflection_fork` (receipt then verdict);
  the driver/one-shot stitch their entry's `usage` field off a stash filled by that
  event. The order is pinned by a core test; if core ever reorders, the entry loses
  only its optional `usage` field (never the adjudication).
- `reflection: {}` at the CLI sites means the default 45 s timeout; no other knob
  exists by design (non-goal: config surface).
