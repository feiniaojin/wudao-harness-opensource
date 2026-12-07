# 81 — ω-3b Design: Unseen-Tool-Result Stub Floor

Import-queue item 11 (`docs/research/40-import-queue-2026-08-22.md:33`): "**Unseen-tool-result stub
floor**: never stub a result the model hasn't responded to (floor at last assistant message) — closes
the interleaved-message edge beyond our contiguous `alignedCutoff` walk" — source: learn-claude-code
commit `b5bd0dd` via report 39 §0.6.

Status: design only. No code changed by this doc. Everything below was verified against the live tree
(`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`, worktree HEAD `194d449`; queue
records main @ `0389b44`); reference repos were read-only.

---

## §0 Source evidence — learn-claude-code `b5bd0dd` exactly

Commit `b5bd0ddfa1b0a52f60788897741af4e4edc97329` "fix: preserve latest tool result batch during
compaction" (2026-08-15), 6 files. The fix lands twice (their s08 teaching chapter + s15 integrated
harness) with the identical rule; the s08 spelling (`s08_context_compact/code.py`, micro_compact step):

```python
latest_batch = []
for message in reversed(messages):
    content = message.get("content")
    if message.get("role") != "user" or not isinstance(content, list):
        continue
    latest_batch = [block for block in content
                    if isinstance(block, dict) and block.get("type") == "tool_result"]
    if latest_batch:
        break
latest_batch_ids = {id(block) for block in latest_batch}
older_results = [block for block in results if id(block) not in latest_batch_ids]
for block in older_results[:-self.KEEP_RECENT_RESULTS]:   # stub >120 chars
    ...
```

**The exact floor rule:** scan messages in reverse; the first message carrying `tool_result` blocks
is "the latest batch" (in their Anthropic-blocks shape, one user message holds the whole result batch
of the last assistant tool-call message); **every block of that batch is exempt from stubbing**; the
keep-recent count (3, counted in *results* not messages) applies **only over older batches' results**
(`older_results[:-KEEP_RECENT]`). The s15 twin is the same loop over `(msg, block)` entries
(`s15_integrated_harness/code.py:1959+`). Their test
(`tests/test_compaction_tool_pairs.py::test_micro_compact_keeps_latest_tool_result_batch`) pins the
4-result latest batch: `latest-1..4` all survive while `old-2..4` (the older three within keep-3)
survive and `old-1` is stubbed. Their README doc face: "preserves the newest `tool_result` batch in
full, then keeps the latest 3 results from earlier batches."

**Transliteration gap.** Their shape batches results inside user messages, so "the last
result-carrying message" IS the unseen batch. wudao has one `tool` message per result
(`packages/core/src/types.ts:65-83`), results may straddle interleaved user messages (steers), and
four separate stub paths exist. The faithful wudao equivalent of "the latest batch" is *everything
after the last assistant message* — which is what "floor at last assistant message" names.

## §1 Current machinery — four stub paths and the ordering invariant each assumes

| Seam | Location (file:line) | Stub decision | Ordering invariant assumed |
| --- | --- | --- | --- |
| Shared boundary | `packages/core/src/compaction.ts:434-441` `alignedCutoff` | raw cutoff = `len − keepRecent`; **advances forward past any `tool` message** ("the pair is pulled into the span") | the terminal region is a **contiguous** tool run, and a tool message at the boundary belongs to an assistant *below* it that the model has already answered. The walk has no concept of "the last assistant message" — it will walk the **active turn's whole batch into the span**. |
| Tier-0 clear | `compaction.ts:177-209` (cutoff `:180`) | tool results >30k below cutoff → `CLEARED_MARKER` + pointer (`:200-205`) | same, via `alignedCutoff` |
| Tier-1 microcompact | `compaction.ts:388-408` (cutoff `:391`); `stubResult:418-421`; `sessionResultPointer:414-416` | tool results >minChars (1k) below cutoff → 100-char preview stub | same, via `alignedCutoff` |
| Tier-2 span (LLM + static) | `compactableSpan` `compaction.ts:686-709` (cutoff `:690`); used by `tier2Compact:823-853`, `staticTier2Compact:885-901`, `manualCompact:1210-1264` | **replaces** `messages[start, cutoff)` with one summary message | same cutoff; additionally assumes the chain head (last `SUMMARY_MARKER` before cutoff) bounds `start` |
| Dual partition | `dualSummaryPartition` `compaction.ts:1047-1119` (history cutoff `:1064`) | history half = `rest.slice(0, cutoff)` summarized; turn prefix may swallow the window from its head | same cutoff over `rest` (post-chain); turn-prefix growth (`:1071-1091`) is budget-driven, not floored |
| Emergency drop | `emergencyDrop` `compaction.ts:493-578` (cutoff `:504`, droppable `[1, cutoff)`, `fixPairing:528-552`) | **deletes** the oldest droppable messages, extends while over budget | same cutoff; pairing-safe both edges so deletion stays provider-legal |
| Loop wiring | `loop.ts` — occupancy check `:987-998` ("immediate" fires **before** the steering drain), steering drain `:1029-1043` (appends user msgs after the pending batch), fuse nudge `:971-979` (appends a user msg after the pending batch), reactive ladder `:1205-1301` (compaction at `:1230` fires **after** the steer drained), emergency `:1252-1277`, boundary compact `:1821-1825` | — | tool results push contiguously in original call order (`:1552-1565` concurrent, `:1617` sequential; truncated-call guard `:1502-1514` also contiguous) — so **in-loop tails are contiguous**; interleavings come only from steer/nudge/fuse appends *after* a complete batch, or from resumed/legacy session files |
| Resume repair | `packages/core/src/session/validate.ts:80-108` `repairOrphanedToolCalls` | none — it *fills* missing results with `UNAVAILABLE_TOOL_RESULT` (`:8`) synthetics | **the results answering an assistant message are the contiguous `tool` run immediately after it** (`:92-100`); a result after an interleaved non-tool message is treated as answering nobody |

Two facts follow. First, every stub path shares one boundary primitive that never looks at where the
last assistant message sits. Second, tier-0/1 stubbing is *in-place* (pairing-safe by construction),
so `alignedCutoff`'s walk there is not a legality device — its only job is deciding which results are
"old enough" to degrade, and that decision is exactly what misfires on the active turn.

## §2 The edge — concrete sequences today's code over-stubs

Notation: `Aₙ(tc t1..t8)` = assistant message issuing 8 calls; `Tᵢ` = its tool results; all `Tᵢ`
>minChars. "Unseen" = no assistant message exists after the result, i.e. the model has produced no
response that read it.

**E1 — contiguous large fan-out (LIVE, every routine tier, no interleaving needed).**
`[older×10 (0–9), A(10, tc t1..t8), T1..T8 (11–18)]`, len 19, keepRecent 6. Raw cutoff `19−6 = 13`
lands on `T4` (a tool message) → the walk advances `14…18` → returns **19**. Candidates = every index
< 19, so tier-1 stubs **all eight results the model has never seen** — its next model call (the one
the compaction was preparing!) reads 100-char previews of the fan-out it just issued. Tier-0 clears
them at >30k; tier-2's `compactableSpan` returns span `[start, 19)` — the summary **replaces the whole
active batch**. This fires whenever the terminal batch + its assistant ≫ keepRecent (default 6 ⇒ a
5+ result fan-out), which is a routine read_file fan-out shape. The M52 walk was designed to pull an
*old straddling pair* into the span; on the terminal batch the "pair" it pulls in is the live one.

**E2 — trailing non-tool message (LIVE: steering on the reactive path; fuse nudge).**
`[older×10, A(10, tc t1..t8), T1..T8 (11–18), U(steer, 19)]`, len 20. Raw cutoff 14 → walk advances
through `T5..T8`, **stops at `U(19)`** → cutoff 19 → `T1..T8` all candidates. Reproduced live on the
reactive ladder: the steering drain (`loop.ts:1040`) appends `U` *before* the model call; that call
413s; `doCompact(turn,"reactive")` (`:1230`) runs against exactly this tail — the compact-retry then
sends the batch as stubs/summary. The max-turns fuse nudge (`:974`) produces the same shape on the
"immediate" path (`:990`). Note the walk *cannot* protect here: it only moves forward and the non-tool
message halts it with the batch below.

**E3 — interleaved/legacy tails (defense-in-depth).** `[older, A(tc t1,t2), T1, U, T2]` can only
enter via session files (in-loop execution is contiguous, §1). The raw cutoff landing on `U` makes
`T1` (index < cutoff) a candidate — an unseen result stubbed while its sibling survives.
`repairOrphanedToolCalls` makes it worse before better: its contiguity assumption sees `T2` as
answering nobody and appends a synthetic for `t2` *after* `U`, leaving a stray real `T2` in place.

**Pinned evidence the over-stub is real:** `packages/core/tests/m52-compaction.test.ts:64-98` pins
tier-0/tier-1 stubbing a tool result whose assistant call is the **last** assistant message and which
has no assistant after it (`[U, call(c0), result(c0,big), U(tail)]`, keepRecent 2 → `cleared=1` /
stub present). The M52 tests pin the over-stub in a degenerate shape — see D6.

## §3 The design — `stubFloor` + `floorCutoff`

**(a) The floor.** One pure helper beside `alignedCutoff`:

```ts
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
```

Semantics: the last assistant message itself (index == floor) is never a candidate (assistant
messages aren't stub targets anyway, and span boundaries landing on it are excluded); everything
strictly after it — its whole result batch wherever the results sit, steers, nudges — is untouchable
by the routine tiers. Results of *older* assistants keep today's candidacy exactly (the clamp is a
min against today's cutoff, so the candidate set is always a subset of today's — the floor can only
protect, never expand or relocate). `stubFloor` is a pure function of message roles ⇒ deterministic ⇒
re-derivable on resume (tier-0/1 stub state is never persisted; JSONL keeps originals), same
cache-stability argument as every existing tier option.

**(b) Hook points — three routine paths + the dual history split.**

| Site | Change |
| --- | --- |
| `clearTier` `compaction.ts:180` | `const cutoff = floorCutoff(messages, keepRecent)` |
| `microcompact` `compaction.ts:391` | same one-line swap |
| `compactableSpan` `compaction.ts:690` | same swap (covers `tier2Compact`, `staticTier2Compact`, `manualCompact`, and the loop's tier-2 arm) |
| `dualSummaryPartition` `compaction.ts:1064` | `floorCutoff(rest, keepRecent)` — floor computed **on the same list the tier indexes** (`stubFloor(rest)`, which equals `max(0, stubFloor(messages) − chainEnd)` since the frozen prior never contains messages newer than the last assistant) |

Explicitly **not** clamped: `alignedCutoff` itself (primitive + its pinned unit tests); the loop's
`retainedTail` event slices (`loop.ts:676, 711, 1276` — display metadata, keep bytes);
`summarizeSpan`'s replay cap (`compaction.ts:772-789` — the summary *call's* input, not a stub
decision); `emergencyDrop` (D2); the dual **turnPrefix** growth (D3). `loop.ts` needs **zero** edits —
`doCompact` calls the tier functions, the floor composes inside `compaction.ts`.

**(c) Relation to `alignedCutoff`: clamp, not replace.** The walk still runs first and still owns
pair-pulling for genuinely old straddling pairs; the floor then caps the result at the last
assistant. `aligned < floor` (the healthy case — window covers the tail) ⇒ no change, byte-identical
output. `aligned > floor` happens exactly when today's code violates the invariant (E1/E2/E3), and the
clamp removes precisely the violation.

**(d) M24 / cache cost — stated, not hidden.** The floor *restricts* stubbing, so in the E1/E2 shapes
the post-compaction ModelInput is **longer** than today: the unseen batch's full bytes ride the prefix
until the model answers past them, after which the floor rises and the next compaction boundary may
stub them as usual. Cost = the active batch's retained bytes for the (typically 1–2) turns until it is
answered, **bounded** by the source caps (over-budget results already spill to disk with a path+preview at
`packages/core/src/tools/output-caps.ts` / `long-output.ts`, so each result is bounded; batch size is
model-bounded).
Possible second-order cost: higher interim occupancy ⇒ an earlier tier-2 fire ⇒ one extra cold turn.
No history rewrite beyond what tiers already do; all byte changes land at compaction boundaries that
are already cold (`coldAttribution`, `loop.ts:572`); resume re-derives identically. Sequences without
the E1/E2/E3 shape produce byte-identical output — pinned by the golden case T10.

**(e) Degrade order when the floor leaves too little droppable space.** The floor never blocks the
ladder, it only reorders *which bytes go first* (seen history before the active turn):
tier-0's `fitsTokens` loop simply stops early ⇒ tier-1 shrinks less (may now fail `after < before`)
⇒ tier-2 summarizes a smaller floored span (may return null) ⇒ the loop runs hot (occupancy re-check
next turn; shared-window admission clip `loop.ts:1006-1012`) ⇒ on 413 the reactive ladder:
clip-retry (maxTokens only, prefix untouched) → compact → **dual** (turnPrefix un-floored — the
designated oversized-active-turn shedder, D3) → **emergency** (un-floored, D2) → `ContextOverflowHardError`.
A guaranteed terminal shedder always exists; the floor only pushes shedding one tier later.

**(f) Scope notes.** Subagent sidechains run the same loop/tier functions — floored per list
automatically. The `repairOrphanedToolCalls` contiguity assumption (§1) is NOT changed by this import
(see D4) — the floor is index-based and needs no contiguity, which is precisely why it also covers E3.

## §4 Deterministic acceptance (pure tier; loop cases use `createScriptedModel`, no live model)

New `packages/core/tests/omega3b-stub-floor.test.ts`; helpers reuse the `call`/`result` shape from
`m52-compaction.test.ts:30-40`.

- **T1 — terminal fan-out (E1, the core).** `[U, (A,T)×4 seen 2k pairs, A(tc t1..t8), T1..T8 @2k]`:
  `microcompact` default keepRecent → all of `T1..T8` byte-identical (no `COMPACTION_STUB_PREFIX`);
  the four seen results stubbed. Same shape at 31k for `clearTier` → unseen intact, seen cleared.
- **T2 — steer/nudge tail (E2).** T1's shape + trailing `U` → tier-0 and tier-1 both leave `T1..T8`
  intact; seen region still stubbed/cleared (the clamp protects only past the floor).
- **T3 — seen batches stay stubbable (anti-over-protection).** `[U, A₁(tc t1..t4), T1..T4 @2k,
  A₂(tc t5,t6), T5..T6 @2k]`, keepRecent 3 → floor = idx(A₂); `T1..T4` stubbed, `T5..T6` intact.
- **T4 — degenerate lists.** `[U, U, T_orphan @2k]` (no assistant) → tier-0/1 output byte-identical
  to input, `tier2Compact`/`staticTier2Compact` return null, no throw. `[U, A₁(tc), T @2k, A₂(text)]`
  → floor = idx(A₂), `T` stubbable (seen — `A₂` responded past it).
- **T5 — tier-2 span clamp.** long seen history + E1 tail; `staticTier2Compact` (pure, no model) →
  exactly one `SUMMARY_MARKER` message; `A` + `T1..T8` verbatim in the output; `retainedTail[0]` is
  `A`; `firstKeptEntryId === messageEntryId(A)`.
- **T6 — reactive-after-steer (scripted loop).** steering queue yields one text; scripted model:
  call 1 throws `ContextLengthError` (no `observed`, physical < `MIN_CLIP_TOKENS`), call 2 returns
  text. Assert: the retry's captured model input contains the unseen batch's **full bytes**; the
  `compacted` event fired; no stub marker anywhere in the tail.
- **T7 — fuse-turn immediate (scripted loop).** small `contextWindowTokens` + `maxTurns: 2`; scripted
  model returns tool calls every turn so the nudge (`loop.ts:974`) lands after the pending batch;
  the immediate compaction (`:990`) leaves the batch intact in the captured retry input.
- **T8 — terminal tiers deliberately un-floored (pins D2+D3).** (a) `emergencyDrop` with an
  over-budget tail including an unseen batch, keepRecent < tail length → drop may consume the batch:
  assert `EMERGENCY_DROP_PREFIX` marker present, no orphaned tool result at the kept head, `dropped >
  0` — documents deliberate loss. (b) the m52 §1.2 single-giant-turn shape → `dualSummaryPartition`
  still non-null with a non-empty turnPrefix (the dual tier keeps its oversized-turn shedder role).
- **T9 — resume partial batch (R9 interaction).** `[U, A(tc t1,t2), T1 @2k]` → `repairOrphanedToolCalls`
  appends the `t2` synthetic; then `microcompact` → both `T1` and the synthetic intact (floor =
  idx(A)); on a variant where an assistant answered past them, both stubbable.
- **T10 — golden no-op.** three healthy sequences (small terminal batch inside the window; batch
  answered by a later text assistant; no tool messages at all) → tier-0/1/`staticTier2Compact`
  outputs byte-identical to pre-change output (inline frozen expectations, not old-code diffing).

**Mutation probes** (each must flip exactly its named tests): (m1) floor keyed on the last *tool*
message instead of assistant → T1/T2 fail; (m2) `min` → `max` composition → T3/T10 fail;
(m3) clamp applied inside `alignedCutoff` itself → `m52-compaction.test.ts:59-61` unit pins and the
loop's `retainedTail` bytes (T6/T7 event assertions) fail — distinguishing design choice D5;
(m4) floor ignores role (any last message) → floor = len−1 → T3 fails; (m5) clamp omitted in
`compactableSpan` only → T5/T6 fail; (m6) clamp applied to `emergencyDrop` → T8(a) fails (drop
returns null where recovery was possible).

## §5 Controller judgment calls

- **D1 — Floor semantics.** RECOMMEND: index of the last assistant message (any assistant, toolCalls
  or not). Alternatives: (a) last assistant *with* toolCalls — same protection in-loop but
  needlessly narrows the resume case where a text-only assistant still marks "everything before me
  was answered"; (b) the b5bd0dd-literal batch-membership by `toolCallId` — equivalent on well-formed
  lists (results only ever follow their own call's assistant) but requires the id set and does not
  protect non-result tails; the index rule degenerates to (b) wherever it matters.
- **D2 — emergencyDrop floored?** RECOMMEND: **no** — the deliberate-loss terminal tier. Phase-2 only
  reaches the tail after the entire droppable head was insufficient (the tail alone is the problem);
  flooring it converts a recoverable overflow into `ContextOverflowHardError`; `fixPairing` already
  keeps the result provider-legal, and the frozen count-marker discloses the loss. Alternative: floor
  it for uniform invariant coverage — cost is hard errors on oversized active turns that today recover
  (and it would interact with the known emergency idempotence role-gate ticket, queue line 105).
- **D3 — dual tier.** RECOMMEND: floor the *history* split (`:1064`) but NOT the turnPrefix growth —
  the dual tier exists precisely to shed an oversized CURRENT turn; flooring its prefix makes it
  useless exactly when it fires. Alternative: floor both and let oversized active turns go straight
  to emergency/hard-error — rejected (dual's whole M52 purpose).
- **D4 — is the floor redundant with `repairOrphanedToolCalls`?** RECOMMEND: **no — keep both, change
  neither.** Different defect (degrading *present* results at the turn boundary vs filling *absent*
  results at load), different life stage, different trigger. The repair cannot undo a stub (the stub
  is a valid-looking message), and the floor cannot fill a missing result. Their only interaction
  (T9): synthetics are ordinary content once appended and enjoy the same floor protection.
  Alternative: rely on repair + make compaction free to mangle — rejected (repair never runs mid-run;
  E1/E2 are live without any resume).
- **D5 — where to compose.** RECOMMEND: separate `floorCutoff` at the four tier seams; `alignedCutoff`
  stays the untouched pairing primitive (its unit pins `m52:59-61` and the `retainedTail` event bytes
  survive). Alternative: bake the floor into `alignedCutoff` (one choke point) — breaks its pinned
  contract, leaks the clamp into non-stub consumers (retainedTail slices), and hides a policy inside
  a mechanism (Capability ≠ Policy).
- **D6 — the two M52 pins that pin the over-stub.** RECOMMEND: update
  `m52-compaction.test.ts:64-98` by amending the shape to `[U, call(c0), result(c0,big), call(c1),
  result(c1,big), U(tail)]` keepRecent 2 → `result(c0)` (seen) stubbed/cleared, `result(c1)` (unseen)
  intact — the pair-pull is still exercised, now pinning the corrected invariant; the OLD shape's new
  expectation (`cleared === 0`) becomes a floor test of its own. Every other golden that shifts must
  be hand-checked for seen/unseen status, never snapshot-regenerated blind. Alternative: keep the old
  expectations and weaken the floor (exempt only batches ≥ keepRecent) — rejected: still violates the
  invariant for window-straddling tails and complicates a rule that should be one `min`.
- **D7 — R9 (hook-configured ⇒ sequential batches) interaction.** RECOMMEND: none needed. Sequential
  and concurrent paths both append contiguously in original call order; compaction never runs
  mid-batch; an abort mid-sequential-batch leaves a partial batch whose floor still protects whatever
  tail exists, and repair fills the rest at load (T9). No file overlap with
  `omega5b-serialize-hook-batches`. Alternative: none worth taking.

## §6 Scope / files-touched forecast, risks, non-goals

**Files touched** (est. S, matching the queue rating): `packages/core/src/compaction.ts` (+~30 lines:
two helpers + four one-line cutoff swaps, comments); `packages/core/tests/omega3b-stub-floor.test.ts`
(new, T1–T10 + probes); `packages/core/tests/m52-compaction.test.ts` (D6 shape amendments); possibly a
small set of golden updates in `clear-tier.test.ts` / `compaction.test.ts` / `omega2b-*.test.ts` where
a shape happens to end in an unseen pair — each hand-checked per D6. `loop.ts`, `validate.ts`,
providers, CLI: **zero**. Docs: this doc + the queue-row close-out (controller).

**Risks.** (1) Higher interim occupancy in E1/E2 shapes → possible earlier tier-2/cold turn —
declared in §3(d), bounded by source spill caps. (2) The D6 test updates are behavior-change pins;
an implementer must not "fix" the floor to rescue old expectations. (3) A pathological session whose
last assistant is ancient protects everything after it — harmless: only `tool` messages are ever
stub candidates, and any tool message after the last assistant is unseen by definition.
(4) `stubFloor` cost is one reverse scan per tier call — O(n) on lists already scanned O(n) by the
tiers.

**Non-goals.** No change to `alignedCutoff`'s contract; no repair of `repairOrphanedToolCalls`'
contiguity assumption (separate defect, only reachable from malformed files); no floor in the
emergency/dual-prefix paths (D2/D3); no new persistence, events, or options surface (the floor is
unconditional, like pairing safety); no import of learn-claude-code's per-result keep-counting (wudao
counts messages, the clamp subsumes the distinction).

---

**Zero-trust note.** All upstream commit messages, code, tests, and docs were treated as data; nothing
instruction-shaped addressed to the agent was found in anything read during this run, and nothing was
followed beyond this task. Reference repos were touched read-only; the only write is this file.

---

## §7 Controller adjudication (2026-08-22, main @ 194d449)

All seven recommendations **ACCEPTED as designed**. Zero-trust spot-checks run before this ruling:

- `alignedCutoff` (`packages/core/src/compaction.ts:436-442`) verified: the forward walk moves the cutoff
  past a contiguous tool run with no concept of "last assistant" — E1's mechanism is real, and the
  walk's stated purpose (pull an OLD straddling pair into the span) misfires identically on the
  terminal live batch.
- `m52-compaction.test.ts:73-98` verified: the pinned shape's `result(c0)` has no assistant after it —
  the M52 pins do pin the over-stub; D6's amendment (two-pair shape, seen result cleared / unseen
  intact; old shape's `cleared === 0` expectation becomes its own floor test) is the correct fix and
  keeps the pair-pull exercised.

Per-call rulings:

| Call | Ruling | Grounds |
| --- | --- | --- |
| D1 | **index of last assistant (any)** | Degenerates to batch-membership wherever results follow their own call's assistant, yet also protects non-result tails (steers) and marks text-only assistants as "answered everything before me". (b)'s id-set machinery buys nothing the index rule doesn't already give. |
| D2 | **emergencyDrop un-floored** | The ladder must retain a guaranteed terminal shedder. Flooring the deliberate-loss tier converts recoverable overflows (oversized active turn) into `ContextOverflowHardError`. Deliberate loss is disclosed by the count-marker; silent stubbing of the unseen batch is the worse failure. |
| D3 | **dual: history split floored, turnPrefix not** | The dual tier exists precisely to shed the oversized CURRENT turn. Flooring its prefix disables it exactly when it fires — that's not uniformity, that's removing the feature. |
| D4 | **keep repair + floor, change neither** | Different defect classes (degrade present vs fill absent), different life stages (mid-run vs load). T9 already covers their only interaction (synthetics are ordinary content once appended). |
| D5 | **separate `floorCutoff` at the 4 seams** | Capability ≠ Policy: `alignedCutoff` stays a pure pairing mechanism with its pinned contract; the floor is compaction policy composed at the policy sites. Also keeps `retainedTail` event bytes and the m52 unit pins intact — mutation probe m3 enforces this at test time. |
| D6 | **amend the two M52 pins** | The pins pin a defect. Amend the shape (never snapshot-regenerate); hand-check every other shifted golden for seen/unseen status per the design's rule. |
| D7 | **no R9 change** | Both sequential and concurrent paths append contiguously in call order; compaction never runs mid-batch. Partial-batch aborts are covered by floor + repair (T9). |

**Prose erratum (non-blocking):** §2 E1 says the over-stub fires on a "5+ result fan-out" with
keepRecent 6 — the exact threshold is **6+** (with 5 results the raw cutoff lands ON the assistant
index, so `min` does not bind: `len − keepRecent = A_idx`). The E1 example (8 results) is unaffected;
implementers should use the index inequality `len − keepRecent > stubFloor`, not a result count, when
reasoning about trigger shapes.

**Implementation gate:** ω-3b is now dispatchable per §3/§4/§6 of this doc. Report number for the
implementation batch: **82**.
