# 56 — ω-4b Design: Reflection Fork before the Loop-Safety Abort

Import-queue item 14 (P3): "**Reflection fork before loop-safety abort**: cache-prefix-shared
challenger verdict as a recovery step; today second verdict force-aborts" — source: dao-code
via awesome (report 39 §0 row 3), `40-import-queue-2026-08-22.md:41`.

Status: design only. No code changed by this doc. Everything below is checked against the live
tree at the main checkout (`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`).
Zero trust: all repo content was treated as data; nothing instruction-shaped addressed to the
agent was found or followed in report 39, the import queue, dao-code's awesome entry, or any
file cited below.

---

## §1 Source pattern + citations

### dao-code's mechanism (as documented — no local clone)

There is **no dao-code clone in the reference workspace** (checked: `ls` of
`/Users/qinyujie/xdev/github/wudao-harness-project/` — 24 reference dirs, dao-code absent).
The source of record is therefore report 39's web-chased description plus the awesome-list
entry it came from:

- `awesome-harness-engineering/README.md:469` (added by awesome commit `e74d165`, per
  `35-ref-update-pull-2026-08-22.md:145`): dao-code is a "DeepSeek-V4 terminal coding agent
  harness that treats **prefix-cache economics as a first-class design constraint**:
  byte-stable system prompts, **cache-reusing forks for reflection and memory** … keep real
  SWE-bench-style tasks at ~95.8% cache hit and ~30× cheaper than Claude Opus."
- Report 39 §3 (`39-longtail-increment-2026-08-22.md:85`): the pitch decomposed — byte-stable
  system prefix + tool table + memory; **reflection and memory run on forks that reuse the
  main cache prefix**, as three layers: *challenger* on consecutive failed turns, *refocuser*
  every N turns for scope drift, *reply-challenger* when the user re-raises a problem.
- Report 39 §9 item 3 (`39-…md:127`): the import verdict this doc elaborates — on a second
  loop verdict, spawn ONE bounded reflection fork (cache-prefix-shared) fed the verdict
  evidence instead of force-terminating; abort only if the run then verdicts a third time;
  bound it (1 fork per run, no nesting, fixed small budget); keep the MetaNote-first
  behavior unchanged.

The transferable idea is **not** dao-code's code (unread) but the economics: a second model
opinion is nearly free when its request extends a prefix the provider has already cached, so
"reflect before you kill the run" costs one bounded increment instead of a fresh context.
wudao already has both halves — the loop-safety evidence (`loop-safety.ts`) and the
prefix-share construction (`subagent.ts` fork branch, M24 B2) — and this design composes them
without touching either forbidden file.

### The wudao-side precedent for a side verdict call

`/goal`'s evaluator (`packages/cli/src/goal.ts:126-152, 230-259`) is the in-repo shape to
mirror: a **single `model.generate()` side call** with a strict marker-line output contract
(`VERDICT: met | not-yet | impossible`, `parseGoalVerdict` `:144-152`), `querySource:
"evaluator"` so the provider retry ladder treats it as background (`goal.ts:247`,
`providers/src/openai-compatible.ts:822,834-835` — any source not in
`FOREGROUND_QUERY_SOURCES = {"agent"}` bails fast on overload), usage stamped onto its own
receipt column (`evaluatorTokens`, `goal.ts:248-251`, `model-client.ts:42-46`), and total
failure tolerance — the catch returns `undefined` and "evaluator failure never wedges the
run" (`goal.ts:255-256`). The reflection fork is the same pattern relocated to the loop's
turn boundary, with the one crucial difference that it **shares the run's prefix** instead of
packing a digest (the /goal evaluator cannot share — it runs on a different, cheaper model;
see §6).

---

## §2 wudao seam map (file:line, main checkout)

### The loop-safety net — where the abort lives today

| Seam | Location | What it does |
| --- | --- | --- |
| Pure detectors | `packages/core/src/loop-safety.ts:274-281` | `detectLoop(turns)` → at most one `LoopVerdict {kind, evidence}`; kinds `identical_calls` / `failure_streak` / `edit_repeat` / `no_answer` (`:23`), most-specific-first ordering. Header contract `:14-21`: verdict 1 → ONE MetaNote; verdict 2 → forced `Terminal{reason:"aborted"}`. |
| Loop state | `packages/core/src/loop.ts:730-738` | `safetyOn` (`options.loopSafety !== false`, the M53 §5 `--no-loop-safety` ablation), `safetyTurns: LoopSafetyTurn[]`, `loopVerdicts` counter, `pendingSafetyNotes: string[]`. |
| **The abort site** | `loop.ts:1448-1475` | At the turn boundary (after `turn_finished` `:1444`, after the tool batch): pushes the turn record, runs `detectLoop`, emits `loop_detected` with `attempt: 1 \| 2` (`:1460-1466`), and **`if (loopVerdicts >= 2) return { reason: "aborted", loopEvidence: verdict.evidence }` (`:1467`)** — the single line this design replaces. Verdict 1 queues the generic note (`:1468`) and resets `safetyTurns` (`:1472`) — "the note resets the game." |
| Event union | `loop.ts:373-376` | `{ type: "loop_detected"; turn; kind; evidence; attempt: 1 \| 2 }`. |
| Terminal | `packages/core/src/types.ts:86-104` | `loopEvidence?: string` (`:93`) — "present only on a loop-safety forced abort (the run's second loop verdict)." |
| MetaNote delivery | `loop.ts:944-993` | `pendingSafetyNotes` rides the SAME projection channel as queued notes (`:952`): drained before the next model call, appended into the last tool_result tail as `<system_note>…</system_note>` — **projection-only, never persisted** (asserted at `tests/loop-safety.test.ts:337-346`). |

### The prefix-share construction — why a second call is nearly free

| Seam | Location | What it does |
| --- | --- | --- |
| Model input build | `loop.ts:1008-1034` | `buildModelInput(messages)` — `{systemPrompt, messages, tools: toolDefs, signal, onUsage, onTerminalRepair}`. `toolDefs = defer.requestDefs()` (`:874`) is the byte-stable tools segment. |
| Fork precedent | `packages/core/src/subagent.ts:236-248` | The M24 B2 shareContext fork: child state = parent `systemPrompt` + `trimUnansweredToolCalls(parent.messages)` (`:62-70`) + one trailing `[subagent task] …` user message, parent's FULL tool array kept byte-identical ("dropping ANY tool would break the byte-level prefix sharing that is the fork's entire purpose", `:35-38`). The comment at `:238-239` states the economics: "shared prefix = everything the parent paid for; the child pays only its own increment." |
| Cache invariant | workspace `CLAUDE.md` §3.3 (M24) + `docs/research/24-prompt-caching-parity.md:17` ("fork 继承完整前缀→首轮命中父代缓存") | Append-only history, deterministic serialization, suffix minimization; a challenger request that is `parent's last request + strict suffix` hits the warm prefix and pays only the increment. |
| Background-call routing | `providers/src/openai-compatible.ts:822, 834-835` (READ-ONLY — ω-2a owns this file) | `FOREGROUND_QUERY_SOURCES = new Set(["agent"])`; any other `ModelInput.querySource` string gets no-retry-on-overload. **A new source name needs zero provider edits** — `querySource` is threaded from `ModelInput` (`openai-compatible.ts:143,650-653`). |
| Reasoning replay contract | `types.ts:50-55` | `AssistantMessage.reasoning` replay is the M47 per-provider config (`never` default \| `toolCallTurns` \| `always`). |
| Timeout precedent in core | `packages/core/src/tools/web-fetch.ts:339`, `web-search.ts:176` | `setTimeout(() => controller.abort(), timeoutMs)` + `finally` clear — core tools already own timers; the "no timers" doctrine (`scheduler.ts:1-5`) is scheduler-specific (caller-owned ticking), not a core-wide ban. |

### Wiring + persistence surfaces the design rides

| Seam | Location | What it does |
| --- | --- | --- |
| Driver loop wiring | `packages/cli/src/driver/agent-driver.ts:1586-1630` | `runAgentLoop(state, o.model, {…})`; the ablation spread sits at `:1589-1590`. |
| REPL loop wiring | `packages/cli/src/repl.ts:894-941` | Same shape; ablation at `:898`; REPL renders events inline (`:945-950`); **REPL does not persist session entries** (`repl.ts:1668`). |
| One-shot loop wiring | `packages/cli/src/index.ts:1312` | `-p` path; ablation comment at `:1315`; persists messages (`:1521`) and summary entries (`:1429`). |
| Usage fold | `agent-driver.ts:1732-1739` | `case "usage"`: sets `lastPromptTokens`, refreshes ctx watermark, `recordUsage` into /cost totals. |
| Generic JSONL entries | `packages/core/src/session/store.ts:45-53` | `GenericSessionEntry {type, data}` rides the append-only JSONL; filtered from model-visible history on load. CLI builders: `packages/cli/src/session-entry.ts` (`appendSessionEntry` `:134-138`; precedents `buildGoalSetEntry` `:26-31`, `buildDeferredLoadedEntry` `:56-60`, `buildCompactBoundaryEntry` `:80+`). |
| Driver persistence callbacks | `packages/cli/src/driver/session-engine.ts:529-550` | `onRunComplete` (messages), `onCompacted`, `onCompactBoundary`, `onDeferLoaded` → store appends. |
| Ablation framework | `packages/cli/src/args.ts:200-210, 245-272` | `ABLATION_FEATURES` list; adding a name yields the `--no-<feature>` flag + `WUDAO_NO_<FEATURE>` env for free (`ablationEnvVar` `:255-257`, `isFeatureAblated` `:270-272`). |
| Deterministic eval pin | `packages/evals/src/suites/deterministic.ts:4175-4290` | det-13's M48 case pins `loop_detected` attempts `[1,2]` (`:4278`) and the aborted terminal's `loopEvidence` (`:4287`) on a **no-reflection** run — unchanged by this design (reflection defaults OFF at the core seam). |
| Prefix-law test harness | `packages/cli/tests/m61-cron.test.ts:333-378` | The byte-equality assertion shape: system + tools `JSON.stringify`-equal, message list strictly appended. |
| Scripted-model loop harness | `packages/core/tests/loop-safety.test.ts:286-316` | `recordingModel` (captures every `ModelInput`) + `drain(gen)`; the M48 integration cases `:318-398`. |

---

## §3 The design

### §3.1 Trigger — exactly which failures arm the fork (fail-closed allowlist)

The fork arms at **exactly one point**: the second-verdict abort site (`loop.ts:1467`),
replacing the unconditional `return` with an adjudication. All conditions must hold:

1. `safetyOn === true` (the existing `--no-loop-safety` ablation kills the whole net,
   reflection included — no separate interaction).
2. `loopVerdicts === 2` exactly (the current abort moment). A **third** verdict
   (`loopVerdicts === 3`, only possible after a recoverable adjudication) aborts
   unconditionally — the fork is spent, no second chance, no recursion.
3. `verdict.kind ∈ REFLECTION_KINDS = { identical_calls, failure_streak, edit_repeat }`.
4. `options.reflection` present (absent = disabled; see §3.6 default posture).
5. `!options.signal?.aborted` — a run the user is already killing never pays for a verdict.

**Immediate-abort list (fail-closed):** `no_answer`, any future/unknown detector kind, the
spent-fork third verdict, `loopSafety:false`, signal-aborted, and every fork *failure* mode
(§3.4). Rationale for excluding `no_answer`: its evidence shape is three paraphrased
no-tool answers that survived the first MetaNote — the mismatch is between gate/hook
configuration and model capability, which a course-correction note addressed to the model
cannot repair, and the lane is already independently bounded (`STOP_BLOCK_CAP`,
`loop.ts:399-402`; gate `maxInsists`, `loop.ts:303`). The three armed kinds share a
different shape: a concrete failing *action* whose replacement a directive can name
("read the file before editing — the old_string no longer matches because …"). The
allowlist — not a blocklist — is the fail-closed default: a kind the design has not
adjudicated aborts exactly as today.

### §3.2 The fork — a direct second call, not a subagent

**Decision: ONE direct `model.generate()` call through the existing `ModelClient` port.**
The challenger is a verdict, not a worker:

- **No loop, structurally.** A single call cannot recurse, cannot nest, cannot re-execute
  the stuck tool call. `runSubagent(forkFrom)` (`subagent.ts:236-248`) would give the child
  the full tool array and a real agent loop — a child that re-issues the very call the
  detector flagged is the failure mode we are recovering from, and the budget would need a
  turn fuse + grace machinery to stay bounded. One call is the tightest possible bound.
- **No new module cycle.** `subagent.ts` imports `runAgentLoop` from `loop.ts`
  (`subagent.ts:7`); loop-side use of `runSubagent` would create a loop↔subagent import
  cycle. The new module (below) imports only `types.ts` + `model-client.ts` — acyclic.
- **No sidechain needed.** A one-call verdict has no transcript worth resuming; the /goal
  evaluator precedent persists *outcomes* (JSONL entries), not evaluator transcripts — same
  posture here (§3.5). This also sidesteps the `session` ⊥ `forkFrom` exclusivity
  (`subagent.ts:184-186`).
- The prefix-share economics do **not** require the subagent path: they require only that
  the request be `parent's context + strict suffix`, which the direct construction gives
  (below). What is borrowed from the fork branch is its *construction rule*
  (byte-identical system prompt + full tool array + one trailing user message,
  `subagent.ts:240-247`).

**New pure module `packages/core/src/loop-reflection.ts`** (no imports from `loop.ts`):

```ts
export interface ReflectionVerdict {
  readonly outcome: "recoverable" | "stuck" | "unavailable";
  readonly rationale?: string;   // ≤600 chars, from the challenger's answer
  readonly directive?: string;   // ≤400 chars, required when outcome==="recoverable"
}
export interface ReflectionOptions { readonly timeoutMs?: number }  // default 45_000
export const REFLECTION_KINDS: ReadonlySet<LoopKind>;
export function buildChallengerInstruction(evidence: string, digest: string): string;
export function windowDigest(turns: readonly LoopSafetyTurn[]): string;  // pure, capped
export function parseReflectionVerdict(text: string): ReflectionVerdict | undefined;
export async function runReflectionFork(model, ctx: {
  readonly systemPrompt: string; readonly messages: readonly AgentMessage[];
  readonly tools: readonly ModelToolDefinition[];
  readonly evidence: string; readonly digest: string;
  readonly signal?: AbortSignal; readonly timeoutMs: number;
  readonly onUsage?: (u: ModelUsage) => void;
}): Promise<ReflectionVerdict>;  // NEVER throws — every failure maps to "unavailable"
```

**Request construction (the cache law):**

- `systemPrompt`: `state.systemPrompt` verbatim — the system prefix is never touched
  (byte-stability is the whole point; the instruction must NOT ride the system prompt).
- `tools`: the same `toolDefs` snapshot the loop's requests carry (`defer.requestDefs()`).
  Keeping the full table preserves the serialized prefix; the challenger *may* answer with
  `tool_calls` — they are parsed never, executed never (single `generate`, no follow-up).
- `messages`: `[...state.messages, { role: "user", content: instruction }]` — a **copy**;
  `state.messages` is never mutated by the fork (asserted in §5). At the verdict boundary
  the transcript ends with the just-landed tool results (`loop.ts:1444` precedes `:1448`),
  so no `trimUnansweredToolCalls` handling is needed (that guard exists because forks spawn
  from *inside* a tool call, `subagent.ts:58-61`; this site is between turns).
- `querySource: "loop-reflector"` — not in `FOREGROUND_QUERY_SOURCES` (`openai-compatible.ts:822`),
  so the provider ladder fails fast on overload instead of retrying (fail-closed, §3.4) —
  **zero provider edits**.
- `reasoningEffort`: **omitted** — absent means the provider config's own effort
  (`model-client.ts:78-81`), byte-identical to the run's own calls.
- `signal`: a hand-rolled linked controller — parent `options.signal` forwarded, plus
  `setTimeout(() => ctl.abort(), timeoutMs)` cleared in `finally` (the `web-fetch.ts:339`
  precedent). Default `timeoutMs = 45_000`: generous for reasoning-model first tokens, hard
  ceiling against hangs. Injectable for tests.
- `onUsage`: observer that stamps `reflectionTokens = promptTokens + completionTokens`
  onto the row (new optional `ModelUsage` field, mirroring `evaluatorTokens`
  `model-client.ts:42-46`) and forwards it — the row's `cacheHitTokens` is also the
  live-measured validation of the prefix-share economics.

**The instruction (deterministic, user-role suffix; the prompt seam):**

```
[loop-safety challenger] The harness's loop detector has fired its SECOND verdict on this run:
  <evidence — the detector's evidence string>
Recent activity (newest last):
  <windowDigest of the CURRENT safetyTurns — the post-note turns that re-formed the pattern>
You are the challenger in a fail-safe adjudication: one more verdict aborts this run. Judge
independently — using the full conversation above — whether the run is genuinely stuck (no
realistic change of approach remains) or recoverable (a concrete different next action
plausibly breaks the pattern). Answer with exactly one verdict line first, then at most 3 lines:
VERDICT: stuck — the run cannot realistically recover; abort it
VERDICT: recoverable — a concrete different approach exists
DIRECTIVE: <one imperative sentence to the run's agent, naming the different approach> (required when recoverable)
Do not propose new work beyond escaping the loop. Do not judge style — judge recoverability.
```

`windowDigest` is pure over `LoopSafetyTurn[]`: per turn, one line per call
(`name(argPreview) → ok|error`) or `(no tools) "<preview>"` for answer turns; capped at the
newest 24 lines × 120 chars each, 2000 chars total, with a `… (older activity truncated)`
marker — the same shaping discipline as `argPreview` (`loop-safety.ts:97-100`) and
`transcriptDigest` (`goal.ts:154-173`). Because the fork *shares* the prefix, no transcript
digest is needed beyond the activity window — unlike /goal, the whole conversation is
already in context at zero marginal cache cost.

**Output contract + parser** (mirror of `parseGoalVerdict`, `goal.ts:144-152`):
`/VERDICT:\s*(stuck|recoverable)\b/i` on the content; `DIRECTIVE:` extracted with
`/^DIRECTIVE:\s*(.+)$/im`; rationale = the ≤3 following lines, capped 600 chars; directive
capped 400 chars. No verdict marker / empty content / `tool_calls`-only answer → `undefined`
→ adjudicated as `unavailable` (§3.4). **Confidence is deliberately omitted** from the
contract — adjudication is binary and the budget (§3.3) already bounds the cost of a wrong
"recoverable"; a confidence field would gate nothing (recorded in §6).

**reasoning_content treatment:** the challenger's `AssistantMessage.reasoning`
(`types.ts:50-55`) is captured by the port and then **dropped** — never replayed (the M47
replay contract only matters for history that continues with tool turns; a one-shot verdict
call has no successor), never persisted, never evented. Thinking-block preservation is a
property of *history*; a discarded side call has none.

### §3.3 Adjudication — the full matrix and its bounds

| Detector (2nd verdict) | Challenger | Action |
| --- | --- | --- |
| armed kind | `recoverable` | **Abort stayed once.** The generic safety note is REPLACED by the directive note: `[system note: the loop-safety challenger adjudicated this run RECOVERABLE (<evidence>) — directive: <directive>. Final warning: one more loop verdict ends the run.]` pushed onto `pendingSafetyNotes`; `safetyTurns.length = 0` (the note resets the game, exactly the verdict-1 semantics `loop.ts:1469-1472`); `reflectionSpent = true`; the loop continues to the next turn. |
| armed kind | `stuck` | **Enriched abort.** `Terminal{reason:"aborted", loopEvidence: <detector evidence>, loopReflection: {outcome:"challenger-confirmed", rationale}}` — the detector's evidence stays authoritative (fail-closed: the deterministic signal names the failure; the challenger only confirms and explains). |
| armed kind | `unavailable` (error/timeout/marker-less/overflow) | **Abort exactly as today** — `Terminal{reason:"aborted", loopEvidence}`, `loopReflection: {outcome:"challenger-unavailable"}`. This IS the original verdict winning. |
| `no_answer` / unknown kind / spent fork (3rd verdict) / ablated / signal-aborted | — | Immediate abort, byte-for-byte today's path (no fork call is made at all). |

`loop_detected` on a post-fork third verdict carries `attempt: 3` (union widened `1 | 2` →
`1 | 2 | 3`, `loop.ts:376` — additive; nothing exhaustively switches on it: the CLI renders
`loop_detected` nowhere today, and det-13's `[1,2]` pin runs without the reflection option).

**Bounds (all structural, not configurably soft):**

- **ONE fork per run.** `reflectionSpent` latches; combined with the `loopVerdicts === 2`
  arm condition, a run can fork at most once and can never fork from inside a fork (the
  challenger is not a loop — there is nothing to nest).
- **ONE model call per fork** — `generate` is called once; no retry at the core seam (the
  provider ladder's background no-retry routing makes the HTTP layer match).
- **45 s wall ceiling** (default; `reflection.timeoutMs`) — cleared timer in `finally`; no
  path holds the turn boundary hostage.
- **≤1 fork per session per run-instance**: the counters are loop-local (`loop.ts:730-738`
  block), so a resumed session's next run starts with `loopVerdicts = 0` and a fresh (but
  still single) fork budget — per-run semantics, matching every other loop-safety counter.

### §3.4 Failure semantics — fail toward the existing abort

`runReflectionFork` **never throws**. Every failure maps to `unavailable`, which adjudicates
as "original verdict stands → abort now":

- provider/network error, `BackgroundOverloadError`, HTTP 429/5xx after the ladder bails;
- timeout (the linked controller fires → provider aborts → error);
- context overflow (`ContextLengthError` duck type, `model-client.ts:108-120`) — a nearly
  full window makes the challenger unaffordable; abort unchanged rather than compacting for
  a side call;
- marker-less, empty, or `tool_calls`-only answer;
- **parent signal aborted mid-fork** — caught by the same catch-all, then the loop's next
  statement is the plain `{reason:"aborted"}` return (no evidence), preserving user-abort
  semantics: the fork's `finally` clears the timer, so no dangling handle outlives the run.

The catch-all is the /goal posture verbatim ("evaluator failure never wedges the run",
`goal.ts:255-256`) with the polarity inverted to fail-closed: /goal's failure must not
block a *stop*; the reflection's failure must not block an *abort*. **No new hang paths**
(single call + hard timeout + no retries), and no new throw paths out of the verdict block.

### §3.5 Observability + persistence

- **Event:** one new `LoopEvent` member, emitted once, after the fork settles:
  `{ type: "reflection_fork"; turn; kind: LoopKind; evidence; outcome: "recoverable" | "stuck" | "unavailable"; rationale?; directive? }`
  — additive to the union (`loop.ts:344-393`). Front-ends that don't know it ignore it
  (the driver's switch has a default arm; the REPL's `if/else if` chain skips unknown
  types — verified `repl.ts:945-950`).
- **Usage:** the fork's row is surfaced as a normal `usage` event stamped
  `reflectionTokens` (new optional `ModelUsage` field — omit-never-null discipline,
  `model-client.ts:13-25`), so /cost folds the real cost (the call is real spend) while
  the driver's ctx-watermark update skips it (one-line guard at `agent-driver.ts:1732-1739`:
  a side verdict's prompt size must not move the occupancy watermark or clear the
  post-compaction unknown). The row's `cacheHitTokens` is the live prefix-share
  measurement (89% hit today; the challenger should ride ≈ the same prefix).
- **Session JSONL (append-only):** the driver and the one-shot map the event to a generic
  entry via a new builder in `cli/src/session-entry.ts`:
  `{ type: "loop_reflection", data: { kind, evidence, outcome, rationale?, directive?, turn, usage? } }`
  — the `buildGoalSetEntry`/`buildDeferredLoadedEntry` pattern (`session-entry.ts:26-60`),
  appended through the existing `onDeferLoaded`-style callback plumbing
  (`session-engine.ts:548-550`, `index.ts` one-shot equivalent). The REPL renders the
  event inline but persists nothing (`repl.ts:1668` — pre-existing posture).
- **Resume view:** `loop_reflection` entries are `GenericSessionEntry` lines — audit-only,
  filtered from the model-visible history on load (`store.ts:45-53`). A resumed session
  sees the adjudication in the transcript audit (and any future `/cost`-style reader), and
  its next run's loop-safety state starts clean. The **directive itself is deliberately
  ephemeral**: it rides the MetaNote projection channel (`loop.ts:944-993`), which never
  touches persisted history — the M24 projection-channel rule. A crash after a recoverable
  adjudication loses the directive text; the entry's `directive` field preserves it for the
  human audit. Accepted trade, same as every other safety note today.
- **Receipts:** the aborted `Terminal` carries `loopReflection` (additive field on
  `types.ts:88-104`) so `/goal`-style `onRunEnd` consumers and evals can distinguish
  detector-abort / challenger-confirmed / challenger-unavailable without re-parsing events.

### §3.6 Default posture + kill switch

- **Core seam: OFF by default.** `LoopOptions.reflection?: { timeoutMs?: number }` —
  absent = disabled = byte-identical behavior. Every existing core test, the det-13 eval
  (`deterministic.ts:4175-4290`), embedders, and the ablation comparisons keep today's
  semantics untouched; the feature is opt-in at the wiring layer only.
- **CLI wiring: ON by default** at all three loop sites (driver `agent-driver.ts:1586`,
  REPL `repl.ts:894`, one-shot `index.ts:1312`), mirroring how loop-safety itself is
  wired-on (`:1589-1590`, `:898`, `:1315`).
- **Kill switch for free:** add `"loop-reflection"` to `ABLATION_FEATURES`
  (`args.ts:200-210`) → `--no-loop-reflection` flag + `WUDAO_NO_LOOP_REFLECTION=1` env,
  same plumbing as `--no-loop-safety` (`args.ts:245-272`). `WUDAO_NO_LOOP_SAFETY=1`
  already disables the whole net including reflection.

---

## §4 File plan + ownership check

**New files (all the substance):**

| file | contents |
| --- | --- |
| `packages/core/src/loop-reflection.ts` | §3.2 pure module (~180 lines): types, `REFLECTION_KINDS`, instruction builder, `windowDigest`, parser, `runReflectionFork` with linked-timeout + never-throws semantics. Imports only `types.js`, `model-client.js`, `loop-safety.js` (types). |
| `packages/core/tests/loop-reflection.test.ts` | §5 core cases (pure + loop integration). |
| `packages/cli/tests/loop-reflection.test.ts` | §5 wiring cases (entry persistence, kill switch). |

**Modified files, hunk by hunk:**

| file | hunk |
| --- | --- |
| `packages/core/src/loop.ts` | **H1** (`~:312`, beside `loopSafety`): add `readonly reflection?: ReflectionOptions` to `LoopOptions` + the type import. **H2** (`:373-376`): widen `loop_detected.attempt` to `1 \| 2 \| 3`; add the `reflection_fork` member after it. **H3** (`:738`): `let reflectionSpent = false;` beside `loopVerdicts`. **H4** (`:1456-1474`): replace the single line `:1467` with the §3.3 adjudication block (~30 lines: arm check → `await runReflectionFork` → `yield reflection_fork` → recoverable/stuck/unavailable branches) + the `reflectionSpent` latch in the recoverable branch. The verdict-1 path (`:1468-1472`) is untouched. |
| `packages/core/src/types.ts` | additive `readonly loopReflection?: { outcome: "challenger-confirmed" \| "challenger-unavailable"; rationale?: string }` on `Terminal` (`:88-104`). |
| `packages/core/src/model-client.ts` | additive `readonly reflectionTokens?: number` on `ModelUsage` (`:26-59`), documented beside `evaluatorTokens`. |
| `packages/core/src/index.ts` | re-export the reflection module. |
| `packages/cli/src/args.ts` | add `"loop-reflection"` to `ABLATION_FEATURES` (`:200-210`). |
| `packages/cli/src/driver/agent-driver.ts` | **H1** (`:1589-1590` region): `...(isFeatureAblated("loop-reflection") ? {} : { reflection: {} })` in the loop options. **H2** (`:1732-1739`): the usage guard — `recordUsage` always; watermark/`lastPromptTokens` only when `ev.usage.reflectionTokens === undefined`. **H3**: an `onLoopReflection` option + event→`appendSessionEntry` mapping (the `onDeferLoaded` shape). |
| `packages/cli/src/driver/session-engine.ts` | pass the store-backed `onLoopReflection` callback (beside `:548-550`). |
| `packages/cli/src/repl.ts` | **H1** (`:898` region): the same ablation-aware `reflection` spread. **H2** (`~:950`): render `reflection_fork` as a one-line notice (no persistence — `:1668`). |
| `packages/cli/src/index.ts` | **H1** (`:1315` region): the same `reflection` spread. **H2**: event→`buildLoopReflectionEntry` + `store.appendEntry` (the `:1429` summary precedent). |
| `packages/cli/src/session-entry.ts` | `LOOP_REFLECTION_TYPE` + `LoopReflectionData` + `buildLoopReflectionEntry` (the `buildGoalSetEntry` pattern, `:26-31`). |

**Ownership check against the hard constraint** — none of the forbidden files is touched:
`core/src/compaction.ts` ✗, `core/src/subagent.ts` ✗ (**the design deliberately does not
call `runSubagent`** — §3.2; only its construction *rule* is borrowed, cited read-only),
`cli/src/cron.ts` ✗, `providers/src/openai-compatible.ts` ✗ (the `querySource` mechanism is
cited, not modified — a new source string needs no provider change),
`web/src/protocol.ts` + `server/**` ✗, web components/styles/tests ✗.

**Merge-sequence note (the ω-4a collision):** ω-4a edits the steering-drain region
(`loop.ts:917-931`) and the driver/REPL/one-shot `take()` compositions; this design's
loop.ts hunks sit at `:312`, `:376`, `:738`, `:1456-1474` — **disjoint line ranges, same
file**. Recommendation: land **ω-4a before ω-4b**; H4 is the only behavioral hunk and is
confined to the verdict block, so a rebase is mechanical. The driver/REPL/one-shot wiring
hunks here sit beside (not inside) the `take()` compositions ω-4a appends to; keep each a
self-contained spread. No seam inside a forbidden file is required — the whole feature
expresses through `LoopOptions` + `LoopEvent` + `ModelInput`, which is exactly why it is
cheap to merge.

---

## §5 Deterministic acceptance tests (no live model)

**`packages/core/tests/loop-reflection.test.ts`** — reuses the `recordingModel` + `drain`
harness (`loop-safety.test.ts:286-316`); the scripted model's response script positions the
challenger call deterministically (it is the Nth `generate`, interleaved after the verdict-2
turn):

*Pure module:*
1. `parseReflectionVerdict`: `stuck` / `recoverable` markers parse; `DIRECTIVE:` extracted
   when present; rationale ≤600 and directive ≤400 caps applied; marker-less /
   empty / `tool_calls`-only content → `undefined`.
2. `windowDigest`: call lines and answer lines shaped correctly; 24-line / 120-char /
   2000-char caps with the truncation marker; pure over the same turn fixtures.
3. `buildChallengerInstruction`: contains the evidence verbatim, the digest, both VERDICT
   lines and the DIRECTIVE rule; no timestamps (byte-stable across calls).

*Loop integration (scripted model):*
4. **Verdict combinations:** (a) 2nd verdict (armed kind) + challenger `recoverable` → run
   continues, the directive note rides the MetaNote channel (`meta_note` event text contains
   the directive; `state.messages` does NOT — the `loop-safety.test.ts:337-346` assertion
   ported), `safetyTurns` reset, and a 3rd verdict → `Terminal.aborted` with
   `loop_detected` attempts `[1,2,3]`. (b) challenger `stuck` → abort at the 2nd verdict,
   `loopEvidence` = detector evidence, `loopReflection.outcome === "challenger-confirmed"`,
   rationale carried. (c) challenger throws / times out (small injected `timeoutMs`) /
   returns marker-less text → abort identical to today's, `outcome ===
   "challenger-unavailable"`, and the timer cleared (no dangling handle — the vitest worker
   exits).
5. **Budget exhaustion:** after a recoverable adjudication, a further re-formed loop runs
   NO second fork (assert `model.calls` count — exactly one challenger-shaped input) and
   aborts.
6. **Immediate-abort list:** `no_answer` 2nd verdict → abort with zero fork calls;
   `reflection` option absent → attempts `[1,2]`, abort (the det-13 pin, byte-identical
   behavior); `loopSafety:false` → no verdicts, no fork; signal already aborted at the
   boundary → plain aborted, no fork.
7. **Cache-prefix assertion** (the m61-cron `:360-371` law, applied to the fork): the
   challenger's captured `ModelInput` has `systemPrompt` byte-equal and
   `JSON.stringify(tools)` byte-equal to the run's other calls; its `messages` =
   `JSON.stringify(state.messages-at-verdict)` + exactly ONE trailing user message (role
   `user`, content starting `[loop-safety challenger]`); after the run, `state.messages`
   contains no challenger artifact (fork is read-only over state) and the NEXT regular
   request's prefix is unaffected by the fork.
8. **Usage stamping:** a scripted model that fires `onUsage` on the fork call → one `usage`
   event with `reflectionTokens` set and the row's own numbers (never folded into the
   answering model's anchor semantics — asserted by field presence only at core level).
9. **Instruction content:** the fork input's trailing message embeds the verdict evidence
   and the digest of exactly the post-note window (fixture-driven).

**`packages/cli/tests/loop-reflection.test.ts`** (driver-level, scripted model):

10. a `reflection_fork` event during a driver run appends exactly one
    `{type:"loop_reflection", data:{…}}` line to the session JSONL (shape: kind, evidence,
    outcome, rationale?, directive?, turn, usage?) — the `onDeferLoaded` persistence
    harness; a resumed load filters it from the model-visible messages but
    `loadSessionEntries` returns it.
11. kill switch: `WUDAO_NO_LOOP_REFLECTION=1` (via `isFeatureAblated` env injection) →
    second verdict aborts with no challenger call and no entry.
12. the driver's ctx watermark does not move on a reflection usage row
    (`reflectionTokens` guard) while /cost totals do include it.

*Eval extension (optional, follow-up):* one det-suite case pinning the full matrix
(recoverable→3rd-verdict abort with attempts `[1,2,3]`; challenger-stuck enriched terminal)
against the scripted model — the `deterministic.ts:4175-4290` harness shape. Not required
for acceptance (the core tests are the deterministic gate); listed so the det ledger can
adopt it if the suite's cadence wants it.

---

## §6 Risks + non-goals

**Risks**

- **A wrong "recoverable" delays the abort by ≤ one loop-reform cycle.** The 3rd verdict
  aborts unconditionally, so the worst case is bounded: one fork call + the turns it takes
  the pattern to re-fire (window ≤6 turns, `loop-safety.ts:47`). That is the deliberate
  cost asymmetry: a lost run is worth one bounded retry.
- **The directive is model-authored text injected as a system note.** It rides the
  MetaNote projection (model-visible, never persisted) and is content, not authority: no
  permission, no tool, no policy reads it. The instruction caps it at one imperative
  sentence; the note is prefixed as a system note exactly like today's generic one. The
  challenger sees the full (already model-visible) conversation — no privilege boundary is
  crossed that the run's own model hasn't already crossed.
- **Prefix-share is weaker when notes were projected.** If the parent's last request
  carried a MetaNote projection, the provider cached a tool_result tail WITH the note; the
  challenger sends the persisted (note-less) tail, so the hit stops at the last
  tool_result's start. Miss is bounded to one tool_result + one turn + the instruction —
  still cheap; documented, and the usage row measures it live.
- **Token spend on a doomed run.** One call, no ladder retries, 45 s ceiling, once per
  run; the `cacheHitTokens` receipt makes the actual cost auditable.
- **Merge friction with ω-4a** — same file (`loop.ts`), disjoint regions; sequenced
  ω-4a → ω-4b with H4 confined to the verdict block (§4).

**Non-goals (v1 deliberate exclusions)**

- **dao-code's other two reflection layers** — *refocuser* (periodic scope-drift check) and
  *reply-challenger* (user re-raises a problem) — are separate imports if ever wanted; this
  design is only the loop-safety recovery step.
- **A tool-using reflection subagent** (`runSubagent` fork) — rejected in §3.2 (cycle,
  re-execution risk, budget machinery); a diagnostic child that re-runs the failing call is
  a different feature with different safety analysis.
- **Confidence scores, weighted adjudication, challenger voting** — binary verdict + hard
  bounds; a confidence field would gate nothing (§3.2).
- **Persisting the challenger transcript / resumable sidechain** — one call has no
  transcript worth resuming; outcomes persist, transcripts don't (the /goal posture).
- **Reflection on verdict 1** — the MetaNote-first behavior is unchanged by explicit
  instruction (r39 §9.3); the fork exists solely to adjudicate the would-be abort.
- **Config surface (settings.json keys, per-kind toggles)** — one option (`timeoutMs`), one
  env kill switch, one ablation flag; nothing else to tune.
- **Reasoning replay for the challenger** — N/A by construction (§3.2); the M47 contract is
  untouched.
