# 69 — ω-5a Implementation Report (items 20 / 19 / 23 / 18)

Worktree `agent-a045ae1fd2ed2294c`, branched from main @ `1620b54`. Requirements source:
`docs/research/67-omega-5-design.md` §2 (I20/I19/I23/I18) + §3 ownership + §5 risks; controller
adjudications Q1 (I19 wrapper-side mint/advance) and Q2 (I23 v1 = non-blocking once-per-session
notice, cli-side DeepSeek-only window table) applied as designed.

Status: **DONE** (see Verification). Four commits, one per item, in the mandated order
20 → 19 → 23 → 18. Zero model-visible production bytes changed in any item (I19's id is pinned
never to enter `ModelInput`; I23's notice is history-only; I20 is a side channel; I18 is
evals-only).

Hard-boundary compliance: none of `packages/core/src/{compaction,loop,model-client,tool,types,
session/store}.ts`, `packages/providers/src/{openai-compatible,config}.ts`,
`packages/cli/src/index.ts`, `packages/cli/src/tools.ts`, `core/src/authz-evidence.ts`, or the
`agent-driver.ts` :3424-3432 submitCore region was touched. `agent-driver.ts` changes are
confined to the options type + the top of `startRun` (the consult + one history notice +
one module-level boolean). Every commit stages files by name; no `git add -A` was used.

---

## I20 — MCP frame-trace env var (commit `feat(telemetry): ω-5a-I20 …`)

**落点**

- `packages/cli/src/mcp/trace.ts` (new) — `McpFrameRecord`, `TraceMode`, `parseTraceEnv`,
  `capTraceBody`/`capTraceDetail` (2048/200), the `TraceFsPath` injection seam. Zero deps.
- `packages/cli/src/mcp/json-rpc.ts` — `JsonRpcClientOptions.trace?: (r) => void` (the
  `onStderr:24` precedent; absent → `parseTraceEnv(process.env.WUDAO_MCP_TRACE)`). Hook points:
  constructor (spawn lifecycle record; env read ONCE), `write` (request + notification frames,
  `bytes` = UTF-8 length of the JSON payload, body capped), `request`'s timeout path
  (lifecycle `timeout: <method> did not respond within <ms>ms`), `handleLine` (response frame
  with `latencyMs` = pending-entry send→settle; a JSON-RPC error response ALSO emits a
  lifecycle record naming the code), `die` (one lifecycle record per death cause — exit,
  spawn error, close, abort).
- `packages/cli/src/commands/mcp-status.ts` — one line: `(trace: <mode>)` readout.
- Tests: `packages/cli/tests/mcp-trace.test.ts` (new, 7 tests — parse pins) +
  `mcp-json-rpc.test.ts` extended (5 tests — round-trip frames, notify, timeout, crash, off-
  by-default).

**关键决策**

- **Redaction lives in the SINK, not the emitter.** Records may carry a capped `body`; the
  header-mode sink produced by `parseTraceEnv` strips the field before serializing. The
  injected `trace` option (tests) sees raw records; header-mode output (stderr/file) never
  writes params/result bytes — pinned both ways.
- **Fail-closed on unknown tokens**: `WUDAO_MCP_TRACE=banana` → undefined (off) — an
  unrecognized value must not silently record frames anywhere. (The design lists unset/""/path/
  stderr forms; unknown-token behavior was unspecified.)
- File sinks append synchronously (`appendFileSync`, injectable via `fsPath`) — a crashed or
  hung client still leaves every frame on disk, which is the facility's point.
- `bytes` counts the JSON payload without the newline (documented on the field).

**与设计的偏差**

- The design's `dir` union shows `" lifecycle"` (leading space) — normalized to `"lifecycle"`
  (clearly a typo artifact; nothing external consumes the literal; both tests and the
  readout use the normalized form).
- A bare `"full"` token is accepted as full/stderr (the design lists `":full"` and
  `"full@<path>"` only); harmless superset in the explicit-opt-in direction.
- The error-response path emits BOTH the `←` frame record and a lifecycle record (the design
  names `:217-218` as lifecycle; the frame record is additive).

**测试证据** — `mcp-trace.test.ts` 7/7, `mcp-json-rpc.test.ts` 14/14 (9 pre-existing + 5 new),
mcp-status consumer regression `m55b-commands.test.ts` 27/27 (uses `toContain`, unaffected).

---

## I19 — `context_window_id` telemetry (commit `feat(telemetry): ω-5a-I19 …`)

**落点**

- `packages/cli/src/cache.ts` — `ContextWindowInfo`, `ContextWindowFirstCall`, `WindowAdvance`;
  wrapper state `windowId` (`randomUUID()` per wrapper instance — Q1), `windowBase`
  (the serialization the current window opened with), `callCount`. `observe` advances when
  `firstDivergentLine(windowBase, serialized) > 0` — the same signal `detectCacheBreak` reads;
  append-only growth (`-1`) never advances; a divergence at line 0 (inside the system line)
  does not advance either, mirroring `detectCacheBreak`'s `line <= 0` convention. `onUsage`
  widens to `(usage, cumulative, window)` (additive 3rd arg; existing 2-arg callbacks compile
  unchanged — all production call sites are 2-arg today).
- `packages/cli/src/session-entry.ts` — `CONTEXT_WINDOW_TYPE`, `ContextWindowData`,
  `buildContextWindowEntry` (omit-never-null; generic `{type,data}` entry, no store change).
- `packages/cli/src/driver/session-engine.ts` — ONE `appendWindowEntry` callback, passed as
  `onWindowAdvance` at BOTH wrapper constructions (the `:218` primary and the `/provider`
  rebuild's `build`), the same fire-and-forget `appendSessionEntry` shape as
  `onCompactBoundary`.
- Test: `packages/cli/tests/cache-window.test.ts` (new, 5 tests).

**关键决策**

- **`windowBase` instead of raw `prevSerialized` for the advance comparison.** A request that
  reports multiple usage rows would otherwise re-detect the same divergence per row and
  advance twice; the base is updated on every observed row, which is behavior-identical to
  the `prevSerialized` signal in the one-row-per-request case and idempotent otherwise.
- **The advance fires only on divergence-based advances; the initial mint is silent** (no
  predecessor `from` exists — acceptance 1 pins "no advance" across append-only calls). The
  `advancedFrom?` optionality in `ContextWindowData` is schema robustness.
- `call` = the wrapper's 1-based usage-row ordinal (monotonic across windows); `atCall` on an
  advance is the ordinal of the divergent row.

**与设计的偏差**

- **`WindowAdvance` gains an optional `firstCall` field.** The design's `WindowAdvance` shape
  cannot carry the first usage row, yet acceptance (3) requires the advance receipt's
  `firstCall` to carry "the row the wrapper observed next", and acceptance (4) requires
  exactly one entry per advance. The only ways to reconcile were (a) extend `WindowAdvance`
  additively (chosen — the row is in scope in `observe` when the advance fires), or (b) split
  the JSONL write across `onWindowAdvance` + a latch on the next widened `onUsage`. (a) keeps
  one callback = one entry; it is additive and optionality-preserving, so the pinned interface
  remains source-compatible.
- The `onWindowAdvance` doc comment in the design says "minted or advanced"; implementation
  fires on advances only (see the decision above — the acceptance pins this reading).

**测试证据** — `cache-window.test.ts` 5/5: (1) three append-only requests → one id, calls
[1,2,3], zero advances; (2) compaction-shaped rewrite → one advance, `from ≠ to`,
`atCall 3`, `divergedAt "message:assistant"`, subsequent growth stable on the new id; (3)
`firstCall` carries the divergent row incl. upstream `coldTurnExpected`/`cacheBreakAttribution`;
(4) session-engine-shaped callback over a fake store → exactly one entry per advance, deep-equal
pinned against `CONTEXT_WINDOW_TYPE`; (5) reservation — every captured `ModelInput` scanned,
no window id string appears. Pre-existing `cache.test.ts` 15/15 (the widened `onUsage` is
backward compatible).

---

## I23 — cold-cache pre-send warning (commit `feat(telemetry): ω-5a-I23 …`)

**落点**

- `packages/cli/src/cold-cache.ts` (new) — `ColdCacheReason`, `ColdCachePolicy`,
  `COLD_CACHE_POLICIES`, `coldCacheIdentity` (sha256-16 of baseURL+model+effort),
  `ColdCacheCheckpoint`, `ColdCachePrediction`, `predictColdCache` (pure), `ColdCacheMonitor`
  (`noteUsage`/`preSend`/`consumeWarning`/`reset`).
- `packages/cli/src/cache.ts` — ONE option (`coldCache: { identity: string | (() => string);
  noteUsage(identity, promptTokens) }`) + ONE call in `observe` (per usage row; a function
  identity is re-resolved per row so `/provider` switches are followed).
- `packages/cli/src/driver/agent-driver.ts` — options field `coldCache?.preSend(historyLength)`
  (identity pre-bound by the owner — the driver never knows the provider config); the top of
  `startRun` consults it BEFORE the user message is pushed and appends
  `❄️ cache may be cold (<reason>) — ~<reprocessTokens> tokens re-processed (<confidence>)`
  (exact design format) as a `kind:"notice"` history entry.
- `packages/cli/src/driver/session-engine.ts` — owns ONE `ColdCacheMonitor` (policy from the
  BOOT provider, `unknown` → silent), feeds it from BOTH wrapper constructions, and hands the
  driver `preSend: (h) => monitor.preSend(coldCacheIdentity(liveConfig), h)`.
- `packages/cli/src/args.ts` — `"cold-cache-warning"` appended to `ABLATION_FEATURES`
  (`--no-cold-cache-warning` / `WUDAO_NO_COLD_CACHE_WARNING`).
- Tests: `packages/cli/tests/cold-cache.test.ts` (new, 12 tests) + `ablation.test.ts` fixture
  updated for the new flag.

**关键决策**

- **Rule order (pinned)**: no checkpoint → undefined → malformed/zero-time checkpoint →
  `age_unknown` → identity mismatch → `identity_changed` → age vs window (maximum →
  `expired`, minimum → `may-be-cold`) → unknown policy → undefined. Malformed beats
  identity (the 8d2298ff5 "never phrased as a model change" pin).
- **No-checkpoint-with-adopted-history is silent too.** The design's rule table defines only
  "no checkpoint + no adopted history"; a resumed session has no measured size or age, and
  warning on every resume would erode trust (§5). `historyLength` therefore distinguishes the
  documented fresh-session case; both no-checkpoint paths return undefined in v1.
- **DeepSeek window = 3 days, `maximum`.** DeepSeek's docs: "Once the cache is no longer in
  use, it will be automatically cleared, usually within a few hours to a few days"
  (api-docs.deepseek.com/guides/kv_cache, checked 2026-08-22) — a documented RANGE, so the
  definitely-expired bound is its top. GLM/Qwen absent (undocumented → silent). Table pinned
  DeepSeek-only by test.
- **The mute is realized at the driver** (a `coldCacheWarned` boolean): the design's wiring
  hands raw `monitor.preSend` to the driver options, so a stubbed `preSend` that always
  returns a fixture (acceptance 5) can only be muted driver-side. `consumeWarning`/`reset`
  still exist on the monitor as the exported embedder-facing mute and are unit-pinned; the
  CLI path uses the driver flag. The consult runs on EVERY `startRun`; only the notice is
  one-shot.
- Classifier n/a here, but the same conservatism as I18: bare `5\d{2}` numbers in a message do
  NOT classify as provider — see I18 below.

**与设计的偏差**

- `ColdCacheMonitor.reset()` is not in the design's interface block but is named by
  acceptance (3) ("returns undefined until `reset`") — added.
- The monitor's policy is constructor-fixed (boot provider). A mid-session `/provider` switch
  keeps the boot policy; the switch is still caught by `identity_changed` (checked before the
  window rules, needs no docs). Documented in code.
- The one-shot path (`cli/src/index.ts`) is NOT wired — per design; also a hard-boundary
  file, untouched.

**测试证据** — `cold-cache.test.ts` 12/12: rule table (incl. the malformed-never-identity pin
and maximum/minimum confidence split), silent cases, monitor latest-checkpoint +
consume-once-until-reset + unknown-default, wrapper feed (string and function identity, once
per row), driver notice exactly-once with exact text + consult-runs-every-startRun pin
(`seenLengths[0]=0`, `>0` on the second), undefined → no notice, kill switch silences.
`ablation.test.ts` 10/10 and `args.test.ts` with the appended feature.

---

## I18 — live-eval multi-trial / failure classification / receipts (commit
`feat(telemetry): ω-5a-I18 …`)

**落点**

- `packages/evals/src/runner.ts` — `EvalFailureClass` + `classifyEvalFailure` (pure,
  conservative); `EvalResult` gains required `trial` + `failureClass` (iff fail);
  `RunEvalOptions` gains `trial` and `receipts: { outRoot }`; on fail (or `WUDAO_EVAL_KEEP=1`)
  `runEval` calls `preserveReceipt` + `pruneReceipts(outRoot, 20)` INSIDE the `finally`,
  before the `rm`, wrapped so a receipt failure never changes the eval's outcome.
  `runAllEvals` threads the trial through.
- `packages/evals/src/receipts.ts` (new) — `EvalReceipt` (design shape), `buildReceipt`
  (duck-typed over result fields + live evidence: `terminal.reason`, `tool_call_started`
  names, `usage` events), `preserveReceipt` (rename with EXDEV copy fallback, fs-safe ISO
  dir name, `receipt.json` inside), `pruneReceipts` (mtime order, returns removed count),
  `DEFAULT_RECEIPT_KEEP = 20`.
- `packages/evals/src/stats.ts` — `EvalRunStat.infraExcluded`; `isInfraFailure` exported;
  `aggregateRuns` scores only non-infra rows, uniformity (NON-DETERMINISTIC) ignores infra
  rows, `sampleError` prefers a scored failure, and the overall line drops runs with zero
  scored rows instead of feeding them a fake 0 (a provider-flake-only run contributes no
  observation — otherwise infra noise would drag the overall mean down, defeating the
  exclusion).
- `packages/evals/src/report.ts` — `ReportJson.results[]` rows gain `trial` +
  `failureClass?`; `formatStatsSection` prints `infra-excluded N` beside `passes/runs` when
  N > 0.
- `packages/evals/src/compare.ts` (new) — `compareReports` (pair by `(name, trial)` via a
  per-suite `Map<trial, row>`, drop infra rows on EITHER side counting them, pass=1/fail=0)
  + `formatCompare` (per-suite line + verdict; `TIE — one-trial tie does not establish
  improvement`; improvement/regression only when the CI excludes 0; `no-pairs` for
  unpaired suites).
- `packages/evals/src/index.ts` — `--compare <a.json> <b.json>` subcommand (reads both,
  prints the block, exit 0 — observational like `--workloop`; unreadable file → stderr +
  exit 1); the run loop threads `trial: r+1` and enables receipts at
  `.wudao/evals/receipts`.
- Tests: `runner.test.ts` extended (classify pins, failure-class paths, timeout, receipts
  on fail / keep on env, buildReceipt duck-typing, prune), new `compare.test.ts` (8),
  `stats.test.ts` infra case, `report.test.ts` schema pins.

**关键决策**

- **Classifier vocabulary is deliberately tight on 5xx**: a numeric `status` property
  (401/403/429/500-599) or message text with transport context ("status code 500", "5xx")
  classifies provider; a bare `5\d{2}` in a message does NOT ("expected 500 items" must stay
  harness). The design's conservative direction is "infra noise scores as a real failure,
  never the reverse" — loose number matching would violate it. Pinned by the
  `"expected 500 items but got 3"` fixture.
- **Pairing uses a per-suite `Map<trial, row>`**, not a string-keyed flat map — eval names
  may contain spaces (`"weird/name with spaces"` exists in fixtures) and a `name + " " +
  trial` join key would collide across suites.
- **`buildReceipt` receives one merged object** (raw evidence spread UNDER the result
  fields — result wins on collision): the pinned signature is
  `buildReceipt(name, trial, evidence)`, so the runner folds result + evidence before the
  call. `toolCalls`/`usage` are always present (empty arrays when no events — honest
  empties); optional fields are omitted, never fabricated.
- Receipt dirs are named `<fs-safe-iso>-<sanitized-name>-t<trial>` (colons/dots → dashes):
  `<iso>` verbatim would put `:` in paths (legal but hostile across filesystems/tools).

**与设计的偏差**

- `packages/evals/src/suites/deterministic.ts` was touched (NOT in §3's item-18 file list):
  the required `trial` field broke four `EvalResult` literals in the det-53 statistics
  self-pin (:4629-4634) and det-39's ablation fixture needed `--no-cold-cache-warning`
  appended (it pins "every feature parses"). Both are mechanical fixture updates forced by
  type-driven schema changes from items 18/23; no suite semantics changed. Flagging here
  because the ownership table did not list the file.
- The `--compare` exit code and stdout are pinned at the pure layer (`formatCompare` exact
  lines + the handler's `return 0`); no spawn-level CLI test was added (no precedent in the
  evals test suite for spawning `dist/index.js`).
- `usage` rows in receipts number turns as `usage.length + 1` (order of `usage` events), not
  the loop's turn counter — the events carry no turn field; documented as "in order".

**测试证据** — evals package `vitest run`: 108 tests / 10 files green (was 86 tests before
the batch; +22 new: runner +12, compare +8, stats +1, report +1 — plus fixture updates).
`classifyEvalFailure` pinned on the exact timeout prefix, `ENOTFOUND`, a 429 with `status`,
`ContextLengthError` (name-based and message-based), and `TypeError` → harness. `runEval`
timeout case uses `timeoutMs: 50` against a never-settling promise and still fails the run.
Receipts: failing eval → dir moved (tmp gone), `receipt.json` deep-equal pinned; passing →
nothing; `WUDAO_EVAL_KEEP=1` → kept; `pruneReceipts(keep:2)` over 5 mtime-stamped dirs →
returns 3, the 2 newest survive. `--compare`: exact stdout blocks for improvement
(`CI95 [1, 1]`), the one-trial TIE line, the infra-excluded drop (`pairs 1 infra-excluded 1`),
regression direction, and the no-pairs line. `aggregateRuns`: 1 pass + 1 provider-fail + 1
assertion-fail → `passes 1, runs 2, infraExcluded 1`, passRate 0.5 over the scored runs, and
a provider flake in a det suite does NOT flag NON-DETERMINISTIC.

---

## Verification

- `pnpm --filter wudao-harness build` (the cli package's actual name — the task brief's
  `@wudao/cli` filter matches no project) — exit 0, zero TS errors.
- `pnpm -r build` — exit 0, zero TS errors (all 9 workspace projects).
- `pnpm --filter @wudao-org/evals test` — see the final line below.
- Standing rule — the eval-suite rerun (`node dist/index.js` from `packages/evals`, the
  `pnpm eval` script): **57 passed, 0 failed, 0 skipped, exit 0** (53 deterministic + 4 live;
  the live suites ran because a key resolves from the environment). One earlier standalone
  run showed `det-47-m60-slack` / `det-48-m61-scheduling-goal` failing on timing-sensitive
  assertions (steer-prompt JSONL polling; evaluator-column) while the machine was still
  draining a just-finished full `pnpm -r test`; both went green on the immediate rerun and in
  the in-process `suites.test.ts` (which runs every deterministic suite) both before and
  after. Recorded as load flakes, not regressions — the batch changes no core/provider bytes
  and `git diff 1620b54 -- packages/core packages/providers` is empty.
- Full `pnpm -r test`: first run red only in 4 `packages/core` subprocess-budget tests
  (`node --check` 500ms caps under full parallel load — diagnostics-seam ×1, write-verify ×2,
  shell-snapshot ×1); all pass in isolation, zero core/provider diffs since base. Final run
  recorded below.

FINAL RESULTS (2026-08-22, this worktree):

- `pnpm --filter wudao-harness build` → exit 0, zero TS errors.
- `pnpm -r build` → exit 0, zero TS errors (9 workspace projects).
- `pnpm -r test` → every package green except ONE `packages/core` subprocess-budget test
  (`write-verify > py_compile lane`) that timed out while a PARALLEL WORKTREE's test burst
  shared the machine (verified: concurrent foreign `vitest run` processes; that worktree's own
  `/tmp` log shows ITS evals suite flaking the same way — det-51, baseline code). Core is
  byte-identical to base here; the serial rerun of the full core package immediately after:
  **859/859 passed**. The same flake family (500ms `node --check`/`py_compile` caps) explains
  the four core flakes in the first full run and the two standalone eval-suite flakes — all
  green whenever the machine drains.
- `pnpm --filter @wudao-org/evals test` → **108/108 tests, 10/10 files, exit 0** (86 pre-existing
  + 22 new; ran green even under the concurrent load).
- Standing-rule eval-suite rerun → **57 passed / 0 failed / 0 skipped, exit 0** (53 det + 4
  live). Receipts verified live: the earlier flaked run left exactly two receipt dirs
  (`<iso>-<name>-t1`), each with `receipt.json` carrying
  `failureClass: "assertion"`, the assertion text, metrics (`jsonlUserEntries: 1`), and empty
  `toolCalls`/`usage` — the facility's first real artifacts.

## 修复轮（审查 I1/M2/M6 — APPROVED 0C/1I/7M 后的修复提交）

One commit on top of the six above; TDD (each pin confirmed red against the unfixed tree
first).

**I1 [Important] — provider-switch window receipt (the comment/report claimed it, the code
didn't do it).** The `/provider` `build()` constructs a fresh `createCacheTrackingModel` — a new
silent mint, `windowBase: undefined` — so the old wrapper's id died without a JSONL receipt.
Fix per review (a): `CacheTrackingOptions.mintedFrom?: string` (the predecessor wrapper's id,
handed by the construction site) + `CacheTrackingModel.currentWindowId(): string` (the live id
the site reads). `session-engine.ts`'s `build()` now passes the outgoing wrapper's id; the
replacement wrapper's FIRST observed row fires one synthetic advance
(`{from: mintedFrom, to: <new id>, atCall: 1, firstCall: <that row>}`) — `advancedFrom` lands in
the `context_window` entry (schema already optional). Decision: **`divergedAt` is ABSENT on a
synthetic advance** (no divergent line exists — `WindowAdvance.divergedAt` widened to optional;
`buildContextWindowEntry` already omits it) rather than fabricating a cause string. Resume (new
process, nothing to hand) stays silent — out of scope per the review. Chained switches
(deepseek→glm→deepseek) chain correctly: each `build()` reads the CURRENT wrapper's id.
Pins: exactly one advance on the first row (none on later rows), `from`/`to` correct, and the
session-engine-shaped fake-store write lands exactly ONE entry with `advancedFrom` and NO
`divergedAt` key (`cache-window.test.ts` +2).

**M2 [Minor] — traceFrame sink guard.** A throwing file sink (`appendFileSync` EACCES/ENOSPC)
escaped through `handleLine`/`write` as an uncaught exception — a debug facility could kill the
transport. `traceFrame` now try/catches every record: swallowed, at most ONE stderr note
(`mcp trace: record dropped (…) — tracing continues best-effort`), tracing continues
best-effort. Pin: an always-throwing sink (constructor spawn record included) → requests still
settle, client stays usable, ≤1 `mcp trace` stderr note captured via a `process.stderr.write`
spy (`mcp-json-rpc.test.ts` +1; confirmed red/crash pre-fix).

**M6 [Minor] — 4xx bare-number alignment.** `/\b(?:401|403|429)\b/` had the same
content-collision risk as the 5xx lane ("expected 429 items" → provider). Merged into the
transport-context lane: `/\b(?:status(\s+code)?|http|error(\s+code)?)\s*[: ]\s*(401|403|429|5\d{2})\b/i`
(+ the bare `5xx` token). The `status`-property path is unchanged (shape, not vocabulary).
Pins: "expected 429 items but got 3" → harness (was provider — the red), "HTTP 429" /
"status code 403" / "error code 401" → provider (`runner.test.ts` adjusted +1).

**Fix-round verification**: `cache-window` + `mcp-json-rpc` 22/22; `m63-provider-switch` +
`cache` + `cold-cache` 61/61 (the switch machinery's new `currentWindowId()` read is exercised
end-to-end by m63); `pnpm --filter @wudao-org/evals test` **109/109** (108 + 1 new block); both
packages `tsc` clean.



All repo content and tool output were treated as data. Nothing instruction-shaped was found
in anything read during this batch. The one anomaly worth recording: the design doc's
`McpFrameRecord.dir` union contains `" lifecycle"` with a leading space — treated as a typo
artifact of the doc, not an instruction, and normalized (see I20 deviations).
