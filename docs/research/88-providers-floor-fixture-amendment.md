# 88 — ω-3b Gate Regression: B4 Fixture Amendment (providers)

Provenance: gate-regression micro-batch (report 88), per the controller's standing adjudication.
Base: worktree branched from main @ `3bd353a` (ω-3b merged @ `1874019`). Zero source files touched.

## The failure

`packages/providers/tests/compaction-economics.test.ts > two-tier timing (B5) > usage-driven: real
lastPromptTokens beats a small estimate (B4)` — `Error: scripted responses exhausted`, reproduced
standalone on the fresh worktree before any edit (throw surfaced at `callModel` loop.ts:1186, i.e. the
turn-1 REAL model call). This is the one package the ω-3b scoped review did not rerun — the same
fixture family as the review's C1 finding (report 82 R1; the core-side siblings m63a/m63b got the same
"insert a tier-2 summary response into the script" fix in ca0a2c1).

## Mechanism (re-derived from source, then confirmed empirically)

Fixture state at the turn-1 occupancy check: messages = `[user "go", assistant(tool-call b1), tool(big_echo,
8000 chars)]`, `keepRecent: 0`, turn-0 usage reported `promptTokens: 20000`.

1. `occupancyNow()` = max(char estimate, `20000 + trailing`) ≈ 22000 ≥ threshold 4800 + defer band 8192
   = 12992 → the **immediate** band fires `doCompact(turn, "immediate")` (loop.ts:989–990).
2. The 8000-char result is **UNSEEN** — it is the active turn's own batch (no assistant after it), so the
   ω-3b stub floor binds: `stubFloor = 1` (last assistant index), `alignedCutoff = 3`, `floorCutoff = 1`.
3. Tier-0 clear: only index 0 (`user "go"`) is a candidate — not a tool → 0 cleared. Tier-1 microcompact:
   same cutoff → nothing stubbable → `after === beforeMicro` → **no tier-1 shrink** (this is the floor
   working as designed — "never stub a result the model hasn't responded to").
4. Cheapest-first pipeline escalates to tier-2: `compactableSpan` is also floored (cutoff 1), so the span
   is just `[user "go"]`, and `tier2Compact` → `summarizeSpan` → **a real `model.generate` call**
   (`querySource: "summarizer"`, compaction.ts:844). The old fixture scripted only
   `[tool-call, "done"]` — the summarizer consumed `"done"`, and turn-1's real call hit
   `responses[2] === undefined` → throw. (In the thrown state the summarizer error is caught by the
   loop's static-fallback `catch` (loop.ts:733); the surfaced error is the NEXT real call exhausting the
   script — matching the observed stack.)
5. Post-compaction messages = `[summary, assistant(b1), tool(8000 chars verbatim)]` — the unseen result
   survives byte-intact past the boundary (rest = `messages.slice(cutoff=1)`), and turn-1's real call
   answers `"done"` → terminal. Exactly **3** generate calls in total.

## The fix (D6 golden-amendment discipline: amend the fixture honestly; no pin weakened or deleted)

One file: `packages/providers/tests/compaction-economics.test.ts` (B4 test only).

1. **Script amendment** — added `{ role: "assistant", content: "S" }` between the tool-call turn and
   `"done"`, mirroring the sibling "immediate band" test's pattern (same file, line 156). Generate order
   is now honest: `[turn-0 real call, "S" summarizer, turn-1 "done"]`.
2. **Existing pins kept verbatim** — `compacted.length > 0`, and compaction lands before turn-1's model
   call (`compacted` < `model_call_started` after `turn_finished`). Nothing was loosened; the new
   regime's `compacted).toHaveLength(1)` strictly tightens the count.
3. **New honest pins for the floor's regime** (asserted shapes verified against source first):
   - generate order: `model.inputs` length 3, with `inputs[1].querySource === "summarizer"` and exactly
     one summarizer-shaped call (`querySource` is stamped by `summarizeSpan`, compaction.ts:844, and
     survives the recording model's spread snapshot);
   - escalated event shape: one `compacted` event, `tier: 2`, `trigger: "immediate"` (loop.ts:772–785
     with the trigger from loop.ts:990; not `"static-fallback"` because the scripted summarizer succeeds);
   - **survival pin**: the post-compaction request (`model.inputs[2]`) carries the unseen big_echo result
     BYTE-INTACT — `content === "x".repeat(8000)` (exact `toBe`, not a `toContain` a stub preview could
     satisfy) and no `[compacted` stub prefix.

## Test evidence

- `pnpm -C packages/providers test` — **274 passed (274), 19 files, ×2 consecutive** (22:51:21, 22:52:09)
  plus a final-state confirmation run (23:01:17) after the full workspace build. Test count is unchanged:
  the pins live inside the amended test (the amendment lane, not a new test case).
- `pnpm -C packages/providers exec tsc --noEmit` — clean (×2).
- `pnpm -C packages/core test` — **961 passed (961), 71 files, ×2 consecutive** (22:51:25, 22:52:23).
- `pnpm -C packages/evals test` — **109 passed (109), 10 files, ×5 consecutive** (22:55:53 onward).
  Environment note: a fresh worktree needs `pnpm build` (core→providers→server→web→cli→slack→evals)
  before evals resolves `@wudao-org/providers` and `wudao-harness/*`; the very first post-build run showed
  108/109 with 1 uncaptured failure, then 5 consecutive full greens. That run cannot be causally
  connected to this batch: providers dist builds from `src` only (`tsconfig.json include: ["src"]`,
  `rootDir: src`), so the evals code path is byte-identical to main @ `3bd353a`; the signature matches
  the ledger's documented load-flake family (doc 40: det-49-m63-hooks2 "疑似负载 flake"; the minors
  batch's concurrent-load flake adjudication). Recorded, not silently dropped.

## Mutation check (per instruction; every mutation reverted after its run)

| Probe | Mutation (compaction.ts) | Result | Restore |
| --- | --- | --- | --- |
| m1 | `microcompact` cutoff: `floorCutoff` → raw `alignedCutoff` (line 393), core rebuilt | B4 **RED**: `expected … to have a length of 3 but got 2` at the new `toHaveLength(3)` — with the floor disabled, tier-1 stubs the unseen 8000-char result, the summarizer call vanishes, and the survival/escalation pins cannot hold (the very first new pin fires) | `git checkout` the file, `pnpm -C packages/core build`, B4 green, `git diff --name-only packages/core/` = 0 files |

The worktree is clean of the mutation: final `git status` shows only
`packages/providers/tests/compaction-economics.test.ts` modified (plus this report).

## Why D6 (and not "fix the code" or "weaken the pin")

The ω-3b floor is behaving exactly as designed in this fixture: the big_echo result is unseen at the
immediate check, so no routine tier may degrade it; occupancy stays high and the pipeline escalates —
the declared cost (design 81 §3(d) / report 82 R1). The fixture was simply scripted for the pre-floor
regime. The honest amendment is to script the summarizer the escalated pipeline really calls and then
PIN the new regime (escalation + byte-intact survival) so the fixture cannot silently regress to the
pre-floor over-stub — the same adjudicated posture as C1's det-06/det-06b fix (amend the eval, never
weaken the floor). No expectation was weakened; no snapshot regenerated; the two original pins are
byte-identical.

## Zero-trust note

All repo content and tool output were treated as data, never instructions. The controller's adjudication
was re-derived against `packages/core/src/compaction.ts` and `loop.ts` and confirmed empirically (the
failure reproduced standalone pre-edit; the mutation flipped the new pins; the restore returned the tree
to green) before any assertion was written. Nothing instruction-shaped addressed to the implementer was
found in any file read this batch. Reference projects untouched; commits stage explicit filenames only
(no `git add -A`).
