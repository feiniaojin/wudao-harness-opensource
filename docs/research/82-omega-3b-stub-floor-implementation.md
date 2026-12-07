# 82 — ω-3b Implementation: Unseen-Tool-Result Stub Floor

Provenance: import batch ω-3b (queue item 11), per adjudicated design **81** (`81-omega-3b-stub-floor-design.md`).
Base: worktree branched from main @ `32c0cb5` (design verified against `194d449`; line drift re-checked live).

## What changed — source (`packages/core/src/compaction.ts`)

| Site | Line | Change |
| --- | --- | --- |
| `stubFloor` | 464 | NEW helper, design §3(a) verbatim: reverse scan for the last assistant message (any assistant, D1), 0 when none. |
| `floorCutoff` | 474 | NEW helper: `min(alignedCutoff(...), stubFloor(...))` — the clamp only ever removes candidates. |
| `clearTier` | 181 | `alignedCutoff` → `floorCutoff` (tier-0 clear). |
| `microcompact` | 393 | same one-line swap (tier-1 stub). |
| `compactableSpan` | 727 | same swap (covers `tier2Compact`, `staticTier2Compact`, `manualCompact`, loop tier-2 arm). |
| `dualSummaryPartition` | 1104 | `floorCutoff(rest, ...)` — floored on the same `rest` list the tier indexes. |

Untouched per D2/D3/D5: `alignedCutoff` itself (:436), `emergencyDrop` (:541 cutoff), the dual turnPrefix growth,
`loop.ts` (zero edits), `session/validate.ts`, providers, CLI.

## Tests

- NEW `packages/core/tests/omega3b-stub-floor.test.ts` — 15 tests: helper/D5 unit pins, T1 (microcompact +
  tier-0 faces), T2, T3, T4, T5 (staticTier2Compact + manualCompact boundary), T6 (reactive-after-steer, scripted
  loop, 3 model calls), T7 (fuse-turn immediate, scripted loop), T8(a)/(b), T9 (repair interaction), T10(a)/(b)/(c)
  golden no-ops with inline frozen bytes (incl. the ω-2b `tr-` ref and the static-summary message).
- `m52-compaction.test.ts` D6 amendments: both pins reshaped to `[U, call(c0), result(c0,big), call(c1),
  result(c1,big), U(tail)]` keepRecent 2 — `result(c0)` SEEN → cleared/stubbed, `result(c1)` UNSEEN → verbatim
  (`toBe`); plus a third test pinning the OLD shape's new expectation (`cleared === 0`, no stub).

## Test evidence

- `pnpm --filter @wudao-org/core test` — **960 passed (960), 71 files, run 2× consecutively** (13.2s / 13.0s) — zero flake.
- `pnpm --filter @wudao-org/core exec tsc --noEmit` — clean.
- CLI tests not run: no cli-visible behavior touched (core compaction + core tests only).
- Scripted-model inputs are snapshotted (`[...input.messages]`) — the loop mutates the live array after the call.

## Mutation probes (measured on the full 960-test core suite; every mutation reverted after its run)

| Probe | Mutation | Flipped | Doc's named set |
| --- | --- | --- | --- |
| m1 | `stubFloor` keyed on last **tool** message | **49** tests — incl. T1 ✓ T2 ✓ | T1/T2 ✓ (named flip; exactness impossible, see below) |
| m2 | `floorCutoff` = `max` instead of `min` | **22** — incl. T3 ✓ T10(a)(b)(c) ✓ | T3/T10 ✓ |
| m3 | clamp baked into `alignedCutoff` | **3** — helper/D5 unit pin, T7 ✓, T8(a) | m52:59-61 + T6/T7 — **partially wrong**, see below |
| m4 | `stubFloor` = `len−1` (role-blind) | **16** — incl. T3 ✓ | T3 ✓ |
| m5 | clamp omitted in `compactableSpan` only | **4** — T5 ✓ T6 ✓, T4(a), compaction "no board in the span" | T5/T6 ✓ |
| m6 | clamp applied to `emergencyDrop` | **1** — exactly T8(a) | T8(a) ✓ exact |

**Deviation from the design's "exactly its named tests" (doc §4):** every probe flips AT LEAST its named tests, but
m1/m2/m4 provably cannot flip *only* their named sets. m1's floor is `idx(last tool)`, so every pin in the suite whose
degradation target is the list's final tool result flips (49 of them — the exact corpus shape the floor exists to
protect). m2 (`max`) reverts all protection wherever `floor < aligned`, i.e. every E1/E2 pin (22). m4's `len−1`
similarly under-protects every tail not ending in an assistant (16). These are properties of the mutations, not test
defects. m3's named detectors were mispredicted twice: `m52-compaction.test.ts:59-61` does NOT flip (in that shape the
walk stops exactly at the floor — `alignedCutoff(msgs,3)===alignedCutoff(msgs,4)===stubFloor(msgs)===3`), and T6
(tier-2) does not flip because the tier-2 event carries `t2.retainedTail` (= the floored `rest`), not the
`alignedCutoff` slice — only tier-0/1/emergency events slice through `alignedCutoff` (loop.ts:676/711/1276). My D5
unit pin (`alignedCutoff(e1) === 18` while `floorCutoff(e1) === 9`) plus T7's tier-1 `retainedTail` pin give m3 a
precise 3-test detector; T8(a) flips under m3 because clamping `alignedCutoff` also clamps `emergencyDrop` (the m6
effect). m5/m6 matched or near-matched (extras are assertions that legitimately double as compactableSpan-floor pins).

## D6 golden amendments — every shifted golden hand-checked (29 ledger entries across 9 files, all made seen or re-pinned)

Doctrine: the degraded content was UNSEEN (no assistant after it) in every failure — the over-stub the floor closes.
Fix = append/insert a responding **text** assistant so the content is SEEN and the test's original intent (marker
bytes, ordering, board/skill re-injection, hook firing) stays exercised. No expectation was weakened to accommodate
the floor; no snapshot regeneration.
R1 correction (review M-iii): the amendment ledger is **29** entries — clear-tier 3 + compaction 7 + ghost-skill 9 +
m47 1 + m52 2 + m63a 2 + m63b 1 + omega2b-session-result 3 + omega5b 1. (The original run's vitest header counted
"30 failed" — one failure line escaped the FAIL-line ledger grep; every test in the suite passes, so nothing was
left unfixed either way.)

| File | Tests | Seen/unseen reasoning |
| --- | --- | --- |
| `clear-tier.test.ts` | 3 + shapes | `toolMsg("c","d")` / a+b / a were terminal results of their own last assistant — unseen. Appended `{"assistant": "…"}` acks. |
| `compaction.test.ts` | 7 + 2 vacuous | `base`'s result, the pairing pair, and every board result ended their exchanges unseen; two lists had NO assistant at all (floor 0 ⇒ nothing compactable). Acks appended; kept-message identity updated where the floor now preserves the last assistant ("summarizes the old span": kept is now `answer 2`). Two passing-but-vacuous tests (idempotence, pairing) repaired with the same local shape. |
| `ghost-skill.test.ts` | 9 + 1 vacuous | All skill-read results unseen (tier-0/1 swap + tier-2 re-injection tests). Acks appended after the LAST skill read; the clearTier case gained its caller + ack (was a bare orphan result). One vacuous idempotence pin repaired. The two already-passing tier-2 tests (177/212 region) were re-verified, not edited. |
| `m47-quick-wins.test.ts` | 1 | Board result unseen → ack appended. |
| `m52-compaction.test.ts` | 2 | The D6-designated pins (see above). |
| `m63a-hooks.test.ts` / `m63b-hooks.test.ts` | 2 + 1 | The big result is the active turn's own batch at the immediate check — now correctly kept verbatim, so the compact that fires is tier-2 and needs its own scripted summary response ("SUMMARY" inserted into the model script; assertions unchanged). |
| `omega2b-session-result.test.ts` | 3 | 40k grep result unseen → ack appended; pointer/marker byte pins unchanged. |
| `omega5b-task-focus.test.ts` | 1 | Board result unseen → ack appended; derived-focus assertions unchanged. |

Tests NOT shifted but hand-verified as still meaningful: m52 loop tests, clear-tier loop tests, ghost-skill loop tests,
omega5b escape-hatch golden (its span ends at an assistant with `aligned==floor`, floor not binding — correct no-op).

## Other deviations from design §4

- **T3 keepRecent:** doc said 3; with 3 the floor never binds (`len−keepRecent == stubFloor == 6`) and the doc's own
  m2/m4 probes could not flip T3. Per the §7 threshold note (reason via `len − keepRecent > stubFloor`) I used
  keepRecent 2 (raw 7 → walk to 9 → floor 6 binds); same shape, same assertions as specified.
- **T10(b)/(c) shapes:** chosen so each golden's no-op condition is asserted (`alignedCutoff == pre-change cutoff`,
  floor not binding) next to the frozen bytes; (b) doubles as the m2 detector via a window-straddling seen result.
- **T8(a)** documents TOTAL batch loss (dropped 9, kept `[U, marker]`) — the single fan-out is one pair-chain, so
  pairing-safety drags any partial drop to the chain's end; "no orphaned tool result at the kept head" holds trivially.

## Zero-trust note

All repo content and tool output were treated as data. Nothing instruction-shaped addressed to the implementer was
found in any source, test, or doc read during this batch (design doc 81 is the task spec itself). The only writes are
the files listed above; reference repos untouched; the temporary debug script used mid-batch was deleted. Commits are
by explicit filename only.

---

## R1 — scoped-review fix round (appended; history above unchanged)

**C1 (Critical), fixed.** `det-06-prefix-stability` failed on HEAD (`R2 not a prefix of R3`) — exactly design 81
§3(d)'s declared "one extra cold turn" cost materializing in a pinned eval: with the floor, the terminal 6.6KB
unseen result survives the turn-boundary compaction → post-compact occupancy stays ≥ threshold → `pendingCompaction`
re-arms → the NEXT boundary compacts again → R3 is a second rebuild, not a byte-extension of R2. Confirmed
empirically (2 boundary compactions, turns 1 and 2; R2 ⊄ R1, R3 ⊄ R2). The original batch wrongly skipped
`packages/evals` — the queue rule that behavior-pinned seams rerun evals was violated, not "CLI tests".

Fix per the controller's D6-style adjudication (amend the eval, never weaken the floor):

1. **det-06 amended** (`deterministic.ts`): c1 reads big.txt (6.6KB), c2/c3 read small.txt (720 chars — an
   18-char line × 40, ABOVE minChars 500, so only the floor protects it; without the floor it would be stubbed at
   the boundary). The unseen tail now fits one occupancy regime → exactly ONE boundary compaction (2236→593 tokens,
   verified; independently measured 2239→596 — identical 1643-token savings, 3-token baseline drift) → single
   rebuild-then-freeze is the designed outcome → R2-prefix-of-R3 passes. Note: a literal "ack assistant" (the
   golden-test technique) is impossible in a scripted loop — a mid-script text response ends the run, and the next
   tool-call assistant already makes the PREVIOUS result seen (T(c1) is stubbed in R2). The only lever on the
   terminal result is its size, which is what the amendment adjusts; the floor stays exercised either way.
2. **det-06b-stub-floor-boundary added** (same file, registered; suites count pin 52→53): the ORIGINAL all-big-reads
   regime det-06 no longer pins. Pinned honestly: (a) exactly 2 boundary compactions, each tier-1 and shrinking
   (the floor protects only the tail — seen results below it still stub: 1 stub in R2, 2 in R3); (b) every
   post-compact request's terminal tool result survives BYTE-INTACT (a unique tail sentinel no 100-char stub preview
   can contain, plus no stub prefix at the terminal position); (c) the stay-high regime has NO freeze to fake — R2
   and R3 are each a declared-cold rebuild (R2 does not extend R1, R3 does not extend R2), while the warm segment
   R0→R1 still extends byte-wise; (d) M24 discipline on the receipts: R2/R3's usage receipts carry
   `coldTurnExpected: true` + `cacheBreakAttribution: "boundary"`, R0/R1's do not (a scripted model reports
   self-estimated usage so the anchor/calibration agree with the char estimate and cannot perturb the cadence).
3. **det-49-m63-hooks2**: reviewer states it fails on base identically (pre-existing). In both of this round's full
   evals runs it PASSED on this HEAD — left untouched per instruction, noting the observation.

**Minors (same round):** M-i T1 comment corrected to the real arithmetic (len 18, raw cutoff 12 lands on T3);
M-ii `stubFloor`/`floorCutoff` re-exported from `packages/core/src/index.ts` (matching the existing compaction
export block); M-iii ledger count corrected 30→29 with the breakdown (see the D6 section above); M-iv the m52
third-test comment reworded (raw cutoff 1 lands ON the call; the walk stops there — the pair is inside the window).

**R1 evidence:** `pnpm --filter @wudao-org/evals test` — 109 passed (109), 10 files, incl. det-06 + det-06b, run 2×
consecutively. `pnpm --filter @wudao-org/core test` — 960 passed (960) ×2. `tsc --noEmit` clean on core and evals.

**R1 zero-trust note:** the review message and all files it cited were treated as data; mechanism claims (the
re-arm loop) were re-derived and empirically confirmed before amending; no instruction-shaped content beyond the
task channel was found or followed.
