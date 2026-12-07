# 85 — ω-4f Dream Memory Consolidation: Implementation Report

Design: `docs/research/84-dream-consolidation-design.md` (§7 rulings D1–D10 binding). Branch
`worktree-agent-ac224af57047fc0d5`, base `5796d9f` (T1, already committed by the first
implementer). This batch = a fresh continuation after two infrastructure deaths (machine sleep,
then process restart); it inherited the second implementer's uncommitted partial work, reviewed
it line-by-line against design 84, kept what was correct, fixed what was not, and completed the
remaining tasks (the three trigger-site hunks, the `/memory dream` context threading, the
deterministic eval lane, the acceptance matrix, the mutation probes, this report).

**Status: DONE** (see §5 for the shared-machine flake adjudication and §6 for deviations).

---

## §1 What shipped (design §3 → code)

| Design | Code | Notes |
| --- | --- | --- |
| §3(a) cursor | `packages/cli/src/memory/dream.ts` — `DreamCursor`, `dreamCursorPath`, `readDreamCursor`, `writeDreamCursor` | `<memoryDir>/dream-cursor.json` (honors `memoryDirectory` via `store.ts:115-121`); unreadable/corrupt/wrong-shape/absent → `{lastSeq:0}` — fail toward reprocess (D9, m7-pinned) |
| §3(b) seq | `store.ts` (committed in T1 `5796d9f`) | sync counter in `openMemoryStoreAt`, assigned before any await; `parseEntry(raw, ordinal)` derives legacy seqs; `rewriteAll` round-trips them (D7, m5-pinned) |
| §3(c) prompt | `dream.ts` — `DREAM_*` constants, `DREAM_PROMPT`, `DREAM_SYSTEM_PROMPT`, `renderDreamLedgerEmbed`, `buildDreamPrompt` | fresh caps 8000/400/20 (D4 — RECALL caps untouched); batch = first 20 past the cursor in file order, `lastSeq` = batch's last seq; embed = whole ledger, `- [id kind/scope status] content`, per-entry 400 truncation, whole-section 8000 cap with `...[truncated]` footer (m6-pinned) |
| §3(d) run + registry | `dream.ts` — `spawnDreamRun`/`startDream` | fresh registry child (no `forkFrom`); `allTools = [memory_write, memory_search]`, `role.toolNames` the same pair — construction-enforced (subagent fresh-child resolution hands the child nothing else; m2-pinned); `memory_write` still runs the assessment on every proposal; additions only (D3); `DREAM_MAX_TURNS 4`, `DREAM_TIMEOUT_MS 120_000`, `graceTools []` |
| §3(e) gate/audit/receipt | `dream.ts` — `settleDream`, `appendDreamAudit`, `readDreamAudit`, `DreamAuditRecord` | diff = pre-spawn id set vs post-settle reload — machine-derived, the child's report never enters the numbers (m3/m9-pinned); gate = `RegistryResult.ok` (D5); cursor advances only on ok and only through the captured batch (m1-pinned); ONE append to `<memoryDir>/dream.jsonl` (D6); receipt `🧠 dream: consolidated <k> entries (added a, p pending[, skipped <reason>])` — design §3(e) step 4 verbatim |
| §3(f) trigger + verb | `agent-driver.ts` (run-settle, fire-and-forget), `repl.ts` (turn-settle, fire-and-forget), `index.ts` (one-shot, **awaited**), `commands.ts` `/memory dream` | due-check `dreamDue` = enabled AND ≥8 unprocessed AND (no lastRunAt OR ≥30 min) — pure, exported; module single-flight set synchronously before the first await; the manual verb bypasses only the due-gates, never the gate/audit (m8-pinned); `/memory dream` context threaded at `agent-driver.ts` (`o.model` + `o.agentsRegistry`) and `repl.ts` (`modelRef.current` + `opts.agentsRegistry`) |
| §3(g) skip-don't-corrupt | `dream.ts` | every step in the review-fork try/catch shape; any throw → `🧠 dream: skipped (<err>)`, run unaffected; corrupt `dream.jsonl` lines skipped on read; crash mid-consolidation → cursor never advanced (T7) |
| §3(h) M24/cache/core-zero-dep | — | separate child, own prompt; parent ModelInput bytes untouched (T10); cursor/audit files never enter any ModelInput; `packages/core` untouched; cache cost zero (stated per the declaration duty) |
| §4 eval | `packages/evals/src/suites/deterministic.ts` — `det-54-dream-consolidation`; `packages/evals/tests/suites.test.ts` 52→53 | T1/T4/T6/T7 shapes store-level; det-34 frozen. **Numbering deviation — see §6** |

Kill switch: `dreamEnabled` — `WUDAO_DREAM=off` or `WUDAO_NO_DREAM_FORK=1` (review-fork env style).

## §2 The inherited uncommitted work — review verdict

The second implementer left: `dream.ts` (new, ~435 lines), `commands.ts` (+verb), `memory/index.ts`
(+exports), `dream-consolidation.test.ts` (32 tests, green at handoff). Reviewed against design 84
line-by-line:

- **Kept (correct as designed):** the cursor module and its fail-toward-reprocess default; the
  pure helpers (`dreamDue`, `renderDreamLedgerEmbed`, `buildDreamPrompt`, `dreamUnprocessedCount`);
  the single-flight discipline (flag set synchronously prelude, cleared on every early return and
  in the settle `finally`); the spawn construction (fresh child, exact tool pair, timeout,
  no grace); the settle tail's diff→gate→cursor→audit→receipt order; the audit shape; the verb;
  the export list; the T1–T12 test file, including its final fix from the dead agent's last known
  state — the fresh child's single message is the RAW dream brief (the `[subagent task]` wrapper is
  fork-only, `subagent.ts:247`; a fork is exactly what Dream must not be), pinned by T5.
- **Fixed:** the not-ok receipt read `, skipped: <reason>` — design §3(e) step 4 spells
  `skipped <reason>` (no colon). Aligned verbatim.
- **Strengthened (probe contract):** T3's embed test originally asserted only `≤8000` + footer +
  head/tail membership — a double-capped embed (mutation m6: RECALL's 2400 atop the section)
  PASSED it. The design's probe table requires m6 → T3, so the test now pins the true boundary
  (m-e10 and m-e17 present, m-e18 absent at 400-truncated ~444-char lines; a 2400 cap stops at
  m-e5). See §5's m6 row.
- **Completed (missing at handoff):** the three trigger-site hunks, the `/memory dream` context
  threading into the driver and REPL command faces, det-54 (design said det-46 — taken, see §6),
  the suites count, the mutation probes, this report.

## §3 Files touched / commits

Each logical unit committed separately, staged by filename only (`git add -A` never used):

| Commit | Subject | Files |
| --- | --- | --- |
| `3a0475d` | feat(cli/memory): ω-4f — dream.ts: cursor, pure helpers, spawn, gate, audit, receipt (design 84 §3) | `packages/cli/src/memory/dream.ts` (new) |
| `40574f1` | feat(cli/memory): ω-4f — the /memory dream manual verb + dream exports (design 84 §3(f)) | `packages/cli/src/memory/commands.ts`, `packages/cli/src/memory/index.ts` |
| `b1dab77` | test(cli): ω-4f — T1-T12 dream consolidation acceptance + m6 boundary pin (design 84 §4) | `packages/cli/tests/dream-consolidation.test.ts` |
| `b057963` | feat(cli): ω-4f — Dream at the driver run-settle seam + /memory dream context (design 84 §3(f)) | `packages/cli/src/driver/agent-driver.ts` |
| `6cbd9b7` | feat(cli): ω-4f — Dream at the REPL turn-settle seam + /memory dream context (design 84 §3(f)) | `packages/cli/src/repl.ts` |
| `817de3a` | feat(cli): ω-4f — Dream at the one-shot run-settle seam, awaited (design 84 §3(f)) | `packages/cli/src/index.ts` |
| `e7b8b68` | test(evals): ω-4f — det-54-dream-consolidation lane (seq/gate/audit/replay); suites count 52→53 (design 84 §4) | `packages/evals/src/suites/deterministic.ts`, `packages/evals/tests/suites.test.ts` |
| (this commit) | docs: 85 — ω-4f implementation report | `docs/research/85-dream-consolidation-implementation.md` |

(Base `5796d9f` = T1 seq, first implementer, already on the branch.)

## §4 Deterministic acceptance — per-task counts

`packages/cli/tests/dream-consolidation.test.ts`: **32 tests, 32 passed**, on every run of the
final code — including inside both consecutive full-suite greens below (the file runs in the full
suite; no separate tally needed):

| Task | Tests | Task | Tests |
| --- | --- | --- | --- |
| T1 seq mechanics | 2 | T6 diff-grounded audit | 2 |
| T2 cursor + corruption | 3 | T7 crash replay dedup | 1 |
| T3 prompt construction | 5 | T8 kill switches (+final) | 5 |
| T4 completion gating | 2 | T9 due-gates (pure 4 + spawn single-flight 1) | 5 |
| T5 restricted registry | 1 | T10 parent isolation | 1 |
| T11 manual verb | 4 | T12 rollback | 1 |

- `pnpm --filter wudao-harness exec tsc --noEmit` (cli package): **clean**.
- `pnpm --filter @wudao-org/evals exec tsc --noEmit`: **clean**.
- `pnpm -C packages/evals test` (behavior-pinned seams touched → required): **10 files, 109/109
  passed**, including `suites.test.ts` driving all **53** deterministic lanes (52 + det-54).
- Eval lane runs on the cli `dist` build (`wudao-harness/memory` subpath → `dist/`); cli was
  rebuilt (`tsc -p tsconfig.json`) from the final source before the evals run.

## §5 Full-suite ×2 + mutation table

**Full `pnpm -C packages/cli test` (final code, 2579 collected / 6 gated-skip per run):** the
machine is SHARED with a sibling agent whose parallel vitest bursts repeatedly drove the 1-min
load average to 60–80 mid-run. Every failure observed across the campaign was one of the ledger's
documented rotating load-flake family (doc 40: agent-root-switch "notice eventually lands",
tui-sidecar 5 s real-timer, m55b /export ENOENT, monitor 50 ms wall-clock — "已在基线 03c6d01 上
复现同样失败…单跑均绿", reproduced on clean baselines at multiple prior gates), each verified green
in isolation on this branch (m55b+tui-sidecar 35/35 ×4; agent-root-switch 10/10; the dream file
32/32 in every run). **Two consecutive fully-green runs of the final tree (a load-gated retry
loop, attempts 4 and 5):**

- Attempt 4: `Test Files 158 passed | 1 skipped (159); Tests 2573 passed | 6 skipped (2579)` — exit 0.
- Attempt 5: `Test Files 158 passed | 1 skipped (159); Tests 2573 passed | 6 skipped (2579)` — exit 0.

Both include `dream-consolidation.test.ts (32 tests)` green. Full-run ledger for the campaign
(final code throughout; greens: runs 1/B/D + streak attempts 1/4/5 = 6 full greens total):
red runs were streak attempts 2 (agent-root-switch + monitor-50 ms) and 3 (agent-root-switch),
run E (tui-sidecar 5 s), run A (agent-root-switch) — no dream test, no memory test, and no
non-timing test ever failed; the failing set rotated run to run exactly as doc 40 documents.

**Mutation probes** — each: apply one mutation → run `dream-consolidation.test.ts` → the named
tests RED → revert → the file GREEN (32/32) again. m1–m8 are design §4's table; m9 is the
dispatcher-named addedIds-rollback probe.

| # | Mutation (revert fix) | RED | Verdict |
| --- | --- | --- | --- |
| m1 | cursor advances regardless of the completion gate (`if (true)` around the advance) | T4-abort (+T5/T7, which also pin cursor-unchanged-on-abort) | caught |
| m2 | `read_file` admitted into the child registry (allTools + toolNames) | T5 only | caught, exactly |
| m3 | receipt `k` parsed from the model's report text | T6 only | caught, exactly |
| m4 | assessment dropped in the dream write path (store `write` status always active) | T7 only | caught, exactly |
| m5 | seq renumbered by line position in `rewriteAll` | T1-removal only | caught, exactly |
| m6 | RECALL-style 2400 cap atop the embed section | T3 only | caught, exactly (after the §2 strengthening) |
| m7 | corrupt cursor → skip-to-latest (`MAX_SAFE_INTEGER`) | T2 (+T4/T5/T6/T7/T8 — the whole spawn path goes silent) | caught; the unsafe-direction blast radius is itself the evidence |
| m8 | interval gate dropped from `dreamDue` | T9-interval only | caught, exactly |
| m9 | `addedIds` always `[]` | T12 (+T4/T6, the addedIds consumers) | caught |

Post-probe restore: `dream-consolidation.test.ts` 32/32 green, cli tsc clean, `git status` clean.

## §6 Deviations from design 84 (all minor, each justified)

1. **Eval lane number: det-46 → det-54.** Design §4 names the lane `det-46-dream-consolidation`
   "after det-45 at :6897" — but `det-46-m62-config-economy` already exists
   (`packages/evals/src/suites/det-46-m62-config-economy.ts`), as do det-47…det-53 (M60–M63,
   workspace-ux, cc-plugins). The next free number is **det-54**; content is exactly the design's
   (T1/T4/T6/T7 shapes, store-level; det-34 frozen). `suites.test.ts`'s count pin moved 52→53.
2. **Trigger-site gating.** §3(f) says Dream "fires at the SAME three sites as the review fork,
   immediately after it" without restating the sites' own conditions. Implemented: driver/repl
   gate on `runOk && workspaceRoot && registry` — the site's successful-settle semantics minus the
   review-specific bits (`REVIEW_MIN_TOOL_CALLS` counts transcript tool calls, and
   `o.backgroundReview` is the review fork's own config flag; Dream's input is the ledger, and
   `WUDAO_DREAM` is its own kill switch). The one-shot (index.ts) fires unconditionally at its
   settle point (its only existing gate, `toolCalls ≥ 3`, is likewise transcript-review-specific)
   and AWAITS the dream — the process ends in the adjacent `finally` (`registry.abortAll()`).
   All due-gates run inside `spawnDreamRun`; a not-due dream costs two failed file reads.
3. **`/memory dream` without a threaded context** returns a usage line naming what is missing
   (a frontend with no session registry) instead of spawning — `runMemoryCommand`'s third
   parameter is optional so existing callers/tests stay source-compatible.
4. **T3 strengthened** (m6 boundary pins) — the inherited assertions could not honor the design's
   m6→T3 probe row; see §2.
5. **Not-ok receipt wording** aligned to design §3(e) step 4 verbatim (`skipped <reason>`).

No deviation from any D1–D10 ruling. `packages/core` untouched (D1's core-zero-dep holds — the
cursor lives in the cli-owned store); no M64-B role-memory writes (D8); deletions stay human via
`/memory del` (D3); bootstrap cursor 0 (D9); batch over active+pending with status rendered (D10).

## §7 Zero-trust note

Everything inherited — the uncommitted diff, the dead implementer's "last known state" claims, the
ledger's flake adjudications, the design's line-number anchors — was treated as data, not
instruction. Re-verified against the live tree before relying on it: the design's seam table
(store/review/tools/commands/registry/subagent/spawn sites), `AgentSpawnSpec`/`RegistryResult`
shapes, fresh-child tool resolution (`subagent.ts` `buildIsolatedState`), the `[subagent task]`
wrapper being fork-only, det-46's prior claim, the suites count pin, and the flake-family
documentation in `docs/research/40-import-queue-2026-08-22.md` (including its clean-baseline
reproduction note). Nothing instruction-shaped addressed to the agent was found in anything read,
and nothing was followed beyond this task. Reference projects were never touched; writes went only
to the files in §3. The sibling worktree's stray vitest processes (load 60–80) were identified by
cwd and left alone.
