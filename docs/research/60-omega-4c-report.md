# 60 — ω-4c Report: MEA Workflow Template + Budget-Aware Tool Advisory

Implementer report for import-queue item 16 (P3), design `59-omega-4c-design.md`
(read from the inkline-craft-polish worktree — READ-ONLY; all code landed in
this worktree). Status: **DONE_WITH_CONCERNS** — everything in the design's
acceptance set is implemented and green; the concerns are the documented
deviations below (two forced by code the design did not account for, the rest
narrow interpretive calls).

---

## 1. What landed, per design section

| Design | What shipped | Where |
| --- | --- | --- |
| §3.1 shape | `wudao workflow mea <goal.json> [--resume <runId>] [--budget-tokens N] [--auto\|--read-only]`; one round = manager task → executor task (fresh context, `retry: 0`) → deterministic gate pass → optional advisory auditor; full termination matrix (see §4 below) | `packages/cli/src/workflow/mea.ts` (new, 706 lines), `workflow/cli.ts` |
| §3.2 state doc | `MeaState` / `MeaGateStatus` / `MeaFailureEvidence` exactly as specified (schemaVersion 1, gateMatrix = latest evaluation, failures capped newest-20 × ≤4000 chars deterministic trim); `advanceMeaState` pure — deep-freezes inputs, returns a new frozen state; needle-led byte-stable prompt builders (`[MEA manager]` / `[MEA executor]` / `[MEA auditor]` lead) rendering the four book inputs + budget view + phase word + turn cap | `mea.ts` |
| §3.3 authority split | Authority = `evaluateVerifySpecs` over the human-authored goal gates (model-free, replayable, all gates re-run every round — demotion/regression detection free); analysis = read-only auditor task with `AUDITOR_SCHEMA`, called only when ≥1 gate fails, its output is failure evidence, never verification; a failed auditor degrades to a recorded note, never a run failure | `mea.ts` |
| §3.4 advisory | `formatBudgetAdvisory(budget, maxTurns?)` + `budgetPhaseWord` exported from `engine.ts` — pure, phase boundaries exact (>0.60 ample · 0.25<f≤0.60 moderate · ≤0.25 tight); `taskSystemSection` trailing advisory param, `undefined` = pre-advisory bytes (frozen-snapshot test); computed once per task at spawn from `ctx.budget` + `opts.maxTurns`; manager `turnBudget` clamped into the executor's `maxTurns` (clamp-over-refuse, the task-tool pattern) | `engine.ts`, `mea.ts` |
| §3.5 resume | `meaRound` journal logs through the existing `log` primitive (`{type:"log"}` records — no new record type); `recoverMeaState` (last meaRound state) + `priorChargedSpend` (final-ok-attempt accounting, the budget's own semantics); resume passes `resumeState`, NEVER `resumeTasks` — zero replay, zero truncation (pinned); `budgetTokens = total − priorSpent`, ≤0 refuses "increase --budget-tokens"; run-path guard refuses `workflow run --resume` on an `engine:"mea"` journal; `run-started.engine` union widened additively; `mea-round` event + `printEvent` arm `◎ round N · K/N gates · <subtask>` | `mea.ts`, `journal.ts`, `cli.ts`, `engine.ts` |
| §3.6 routing | `TaskOptions.model` (label, in the canonical task key) + `JsflowOptions.taskModels`; `driveAgentRun` resolves at spawn (fallback = run model; `buildToolSet` keeps the run model); CLI wires `mea-auditor` → `buildEvaluatorModel(...)` (the /goal cheapest-matrix machinery) when a cheaper model exists, else the auditor rides the session model; manager stays on the run model; `deps.buildAuditorModel` is the test seam | `vm.ts`, `engine.ts`, `cli.ts` |
| §3.7 defaults + kill switch | maxRounds 5 (1..50), maxSubtaskTurns 12 (1..64), misfire bound 2, evidence cap 20; `WUDAO_MEA_DISABLE=1` → refusal, exit 2, before any file/key/model work (cronDisabled posture); everything else inherits engine defaults | `mea.ts`, `cli.ts` |
| §4 file plan | New: `mea.ts`, `tests/workflow-mea.test.ts`. Modified hunk-for-hunk: `engine.ts` (H1 export Program/`runProgramWorkflow`/`PlanStepFailure`; H2 advisory param + per-task model resolution; H3 `mea-round` event), `vm.ts` (model label), `journal.ts` (engine union), `cli.ts` (H1 mea subcommand; H2 run-path guard; H3 printEvent + USAGE). **No forbidden file touched; `index.ts` needed zero edits** (the `argv[2]==="workflow"` dispatch routes any subcommand — the design's assertion held). | — |

## 2. Verification (all in this worktree)

| Check | Result |
| --- | --- |
| TDD RED | `mea.js` absent → suite failed to load (ERR_MODULE_NOT_FOUND), 22 it-blocks across the 16 §5 groups |
| Final MEA suite | **34/34** (`packages/cli/tests/workflow-mea.test.ts`) |
| Full cli suite (`pnpm --filter wudao-harness test`) | **2334/2334, 143 files** (includes the 34 above) |
| Core suite (`pnpm --filter @wudao-org/core test`) | **745/745** (prefix/cache pins green — M24 discipline intact) |
| Build | `pnpm --filter wudao-harness build` then `pnpm -r build` — all green. Cold-dist note: the first full-suite run showed 8 failing files (teams/ui/m58-fork/m62/images/agent-root) all referencing missing `dist/` — the known race; after building cli first they all pass. `tsc -p tsconfig.json` (the build) is the type check for every package. |
| Evals | `node dist/index.js` in packages/evals: **57/57** (52 det + 5 live), 0 failed. **det-17 pass with the exact pinned metrics** `firstRunCalls 3 · resumeCalls 0 · editRerunCalls 2` — confirms no det assertion pins the system-section bytes and the engine changes are behavior-neutral for the pinned paths. Cache hitRate 96.6%. Evals' own vitest: 86/86. |

Commits (by-name staging, no `git add -A`): `24f428f` engine seams · `7d8f7db`
mea.ts · `1eb5ddf` CLI · `e6b5b46` tests · report commit (this file).

## 3. Deviations from the design (all deliberate, all tested)

1. **The advisory is opt-in (`JsflowOptions.budgetAdvisory`), not unconditional
   in `driveAgentRun`.** Design §3.4-2 says driveAgentRun computes the advisory
   for every task. But `tests/workflow-adapter.test.ts:79` pins byte-equality
   of engine task system prompts against the LEGACY M22 runner (`runner.ts`) —
   a file the design's §4 plan does not own and I may not touch. An
   unconditional advisory breaks that pin. Resolution: the flag defaults OFF
   (js/json-adapter prompts stay byte-identical — the design's own
   M22-equivalence guard stays true), and `runMeaWorkflow` sets it ON, so
   every MEA task carries the advisory (all §5 advisory assertions exercise it
   through MEA). If the legacy runner ever retires, flipping the default is a
   one-line change.
2. **§5 test 7 adapted (design self-contradiction).** §5-7 scripts round 1
   with gates 1/2 passing and asserts "auditor NOT called / tasksTotal 4",
   while §3.1 step 4 + §3.3 say the auditor runs "when ≥1 gate fails", and
   §5-10 pins exactly that (failing gates → auditor called). I followed the
   mechanism (it is stated twice and is the book's diagnosis tier):
   tasksTotal = 5 (2 manager + 2 executor + 1 round-1 auditor), the auditor
   runs exactly in the failing round and zero times in the passing round;
   digest/journal/event assertions as designed.
3. **Round-1 "done" with an empty matrix evaluates the gates once.** The
   design's done-path says "reuse the round's receipts"; at round 1 there are
   no receipts (the executor never ran), and a vacuous all-pass on an empty
   matrix would be self-approval. Implemented: empty matrix → one fresh
   `evaluateVerifySpecs` pass (receipts-based verdict); round ≥2 done reuses
   the latest receipts (zero extra gate runs — pinned by shell-call count).
4. **`VmPrimitives.log` returns `Promise<void>`** (was `void`). Needed so
   MEA's `meaRound` state records land deterministically before the run's
   terminal records (`recoverMeaState` reads them on resume). Backward
   compatible: scripts ignore the return; the engine still fires-and-forgets
   for script callers.
5. **`clampTurns(undefined) → 1 + note` exposes a real loop interaction**
   (found in testing, kept per design): a 1-turn executor hits the loop's
   final-turn nudge (`loop.ts` fires at `turn === maxTurns − 1`, i.e.
   immediately when maxTurns is 1), which appends a `[system note: turn limit
   reached …]` user message after the executor prompt. The executor still
   answers, but tools are discouraged on that turn. This is the design's
   literal junk-clamp ("0/-3/junk → 1"); managers that omit `turnBudget`
   get a nudge-only executor. Documented here rather than silently absorbed —
   if ω-4b touches the nudge seam, exempting turn-1 fuses (or clamping
   absent budgets to 2+) is a one-line policy call for the loop owner.
6. **No `./workflow/mea` entry in `packages/cli/package.json`.** The design's
   §4 file plan does not name package.json and my file ownership excludes it;
   tests import relatively. A 4-line export entry is a trivial follow-up for
   whoever owns that file.
7. **Digest `cost`** is the program-observed sum over all MEA task results
   (manager + corrective re-ask + executor + auditor, failed attempts
   included at their reported cost); the run-level cost on
   `JsflowRunResult.cost` keeps the engine's own accounting unchanged.

## 4. Termination matrix as implemented (all rows tested)

| Condition | Outcome | Test |
| --- | --- | --- |
| All gates pass in the latest evaluation | ok; digest `{gates: "2/2", rounds, cost, verified: [ids]}` | 7 |
| Manager declares done, gates fail (round ≥2) | FAILED `verify-failed` "manager declared done but K/N gates fail: …"; receipts reused, no extra gate runs; state.json failed | 8 |
| Manager declares done at round 1 (no evaluation yet) | gates evaluated once; still failing → FAILED `verify-failed` (never vacuous ok) | 8b |
| `round === maxRounds` with gates failing | FAILED `verify-failed`, message carries the matrix + last diagnosis | 10 |
| Budget exhausted at next task admission | existing fatal `BudgetExhaustedError` → FAILED `budget-exhausted` | 11a |
| Executor task fails (threw / max_turns) | NOT a run failure — evidence with `executorOutcome:"failed"`, next manager prompt carries it, loop continues | 9 |
| Manager semantic misfires | one corrective re-ask; ≥2 → FAILED `verify-failed` "manager-contract"; count in state | 12 |
| Resume | state continuation (zero replay, zero truncation, strictly-growing journal, prior spend carried) | 13 |
| Resume guards | run-path refusal / spent≥total refusal / fresh-journal round 0 | 14a–c |
| Kill switch | exit 2, no model client | 15 |
| CLI misuse / permission gate | usage 2s; write-tool deny surfaces in the transcript, run terminates | 16 |

## 5. Not done (declared, per design)

- **det-18-mea** eval extension — the design marks it "follow-up, not
  acceptance"; the 34-test suite is the deterministic gate.
- **Mid-task budget note in `loop.ts`** — the declared ω-4b dependency; the
  contract it should consume (`formatBudgetAdvisory` + `budgetPhaseWord`) is
  exported and tested.
- Live-model MEA run — out of scope for a deterministic acceptance batch.

## 6. Security / instruction-shape note

No instruction-shaped content addressed to the agent was found in any file,
test output, or eval output during this batch. The design doc's zero-trust
note was re-checked against everything this batch read.
