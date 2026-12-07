# 71 — F1 Follow-ups Micro-Batch: ω-4c M1-M5 + ω-4d M1/M3

Implementer report for the F1 micro-batch (7 review minors from the ω-4c and
ω-4d batches). Base: main @ `2a8d16c`, this worktree. Minors' original
wording: queue-40's ω-4c / ω-4d DONE paragraphs; batch reports 60 and 62.

Status: **DONE** — all 7 minors were live (none "already-fixed"), each landed
as its own commit with by-name staging. 2 behavior fixes (M1, M2), 1 dead-code
deletion (M4), 3 test-only minors (ω-4c M3, M5; ω-4d M1), 1 docs errata
(ω-4d M3).

Zero trust: nothing instruction-shaped addressed to the agent was found in
any file, test output, or report read during this batch; nothing was
followed.

---

## 1. ω-4c M1 — `mea --resume` journal-kind check

**Finding.** One direction of the guard existed: the run path refuses
`workflow run --resume` on an `engine:"mea"` journal (report 60 §3.5, test
14a). The mirror direction was missing: `runMeaCommand`'s resume block
loaded ANY journal, recovered MEA state (none → `undefined`), counted the
prior spend, and ran — so `mea --resume <jsRunId>` silently started a FRESH
MEA run inside another run's journal, charging that run's task spend
against this run's budget.

**Change** (`packages/cli/src/workflow/cli.ts`, resume block): refuse when
the journal's `run-started.engine !== "mea"` — covers `js`,
`json-adapter`, AND legacy engine-less journals (the field is optional in
the record union). Exit 1 with the pointer
``runId "X" is not a MEA journal (engine: …) — use `wudao workflow run <file> --resume X` (task replay)``
(mirroring the run path's message shape). Placed after the empty-journal
check and before state recovery — a bad kind fails before any key/model
work, same as the run path's guard.

**TDD.** Test 14d (red first: without the guard the run proceeded to model
construction, so the `buildModel: () => throw` spy rejected the promise —
the test failed at `expect(code).toBe(1)`, cli.ts:335 in the trace). Green
after: exit 1, message contains "not a MEA journal" + the run-path pointer;
both variants pinned (engine `"js"` and engine-less).

## 2. ω-4c M2 — `MeaRunOptions` drops `resumeTasks`

**Finding.** The grep first (as mandated): `resumeTasks` consumers are the
ENGINE's replay cursor (`engine.ts:78` definition, `engine.ts:629`
`replay:`) fed by the run path and js-engine tests/evals — nothing on the
MEA path builds it. But the field was not merely unused: `MeaRunOptions
extends JsflowOptions` INHERITED it, and `runMeaWorkflow`'s
`const { resumeState, ...engineOpts } = opts` spread passed it through to
`runProgramWorkflow` — a direct caller COULD arm replay, and a key
mismatch would truncate the audit journal (exactly the §3.5 footgun test
13 pins against the CLI path). "Useless" understated it; it was
reachable-and-forbidden.

**Change** (`packages/cli/src/workflow/mea.ts`): `MeaRunOptions extends
Omit<JsflowOptions, "resumeTasks">` (type-level absence) AND the runtime
strip in `runMeaWorkflow` — `resumeTasks` is destructured out of a widened
view (`as MeaRunOptions & { resumeTasks?: unknown }`) so it never reaches
`engineOpts`. A `delete` was tried first and rejected: `tsc` keeps the
property on the rest-object's type after delete (unknown is not assignable
to `TaskJournalEntry[]`), failing the build typecheck; the destructure
removes it from both value and type.

**TDD.** Test 14a-0 (red first at exactly the intended assertion): seeds a
mea journal with one ok task entry (`key: "stale-key"`, seq 0), force-passes
it as `resumeTasks` (cast — post-fix the literal would be an excess
property), and asserts zero replay / zero `journal-truncated` / fresh model
calls. Pre-fix the stale entry armed the cursor, mismatched at seq 0, and
fired `journal-truncated`; post-fix 36/36 green.

## 3. ω-4c M3 — max_turns variant untested

**Finding.** Design §5-9 specified the executor-failure row via "a max_turns
terminal (`classifyAttempt` failure path)"; the shipped test 9 covered only
the thrown-model variant (`new Error("provider blew up")`).

**Change.** Test-only (no code path was broken — the gap was coverage).
Test 9b scripts an executor that returns a `read_file` tool call for BOTH
the executor-prompt needle AND the loop's final-turn nudge needle
(`[system note: turn limit reached` — loop.ts:891), so it deterministically
disobeys the nudge and caps out.

**Evidence.** Pins the whole chain: exactly 2 model generates inside the
executor task (turnBudget 2 enforced), the journal's `task-failed` record
for `round-1-executor` carries `category: "task-threw"` with message
containing `terminal "max_turns"` (classifyAttempt's rendering, engine.ts),
`executorOutcome: "failed"` in the round state, the round-2 manager prompt
carries "executor failed", and the run still terminates ok 2/2. A model
throw would produce a different message, so the assertion is
self-discriminating.

## 4. ω-4c M4 — dead partial→skip arm

**Finding.** `evaluateGates` mapped `r.status === "partial" ? "skip" :
r.status`. `VerifyStatus` (vm.ts:50) includes `"partial"`, but
`evaluateVerifySpecs` never emits it — the statuses it produces are
pass/fail/skip/timeout/transport/verifier; `"partial"` exists for the TASK
evidence layer (0.5-partials). Dead arm, confirmed by reading every
`receipts.push` in scorers.ts.

**Change** (`packages/cli/src/workflow/mea.ts`): deleted the conditional;
statuses pass through verbatim with a narrowing cast (`as
MeaGateStatusKind`) whose soundness the comment argues (the cast only drops
the unreachable member).

**Test.** Dead code cannot have a red test — an unreachable branch is
behavior-neutral by definition. Test 9c pins the surviving behavior
instead: a shell-free goal whose single `jsonPath` gate sees an executor
with no structured output lands in the matrix as
`{ id: "jp", status: "skip", detail: "no structured output to inspect" }`
straight from the scorer, counts as not-passing (maxRounds failure names
`jp (skip: …)`). Verified green both before and after the deletion.

## 5. ω-4c M5 — §5-9 fileExists gate shell-free

**Finding.** The minor's premise needed one correction recorded here: the
fileExists SCORER was already shell-free (scorers.ts uses `existsSync`
since M29; nothing in `workflow/**` shells out for existence). What was
actually missing: the MEA suite never exercised the kind at all — every
gate rode `exitCode` + the injected `scriptedShell`, while the design §5
harness line promised "`fileExists` gates against temp fixtures". The fix
therefore lands in the TEST: make §5-9's file-existence half a real
`fileExists` gate evaluated by Node fs.

**Change.** Test 9 rewritten: gate-b is now `fileExists: { path:
"made.txt" }`; the round-1 executor still dies of the thrown error (fs
observes the file absent → fail, detail `made.txt`); the round-2 executor
is a real two-turn seqModel — a `write_file` tool call that creates
`made.txt`, then the final answer (goal carries `executorTools:
["write_file"]`; engine-level canUseTool defaults to allow-all). The pass
is a genuine fs observation (`existsSync(join(root, "made.txt"))` pinned),
and `shell.calls` is pinned to exactly `["check a", "check a"]` — gate-b
never touches the shell. All of test 9's original assertions (executor
failure ≠ run failure, evidence, next-manager prompt, ok termination) are
kept.

## 6. ω-4d M1 — pin the no-real-shell test invariant

**Finding.** The cli test environment's guarantee (no test spawns the
developer's real login shell) rested entirely on
`tests/setup-global-home.ts` presetting `WUDAO_NO_LOGIN_SHELL=1` (report
62 §5.8), with no explicit assertion anywhere — review M1: "preset is the
only guard; one-line assert".

**Change** (`packages/cli/tests/shell-snapshot.test.ts`, case 17's
describe): a dedicated `it` asserting `process.env.WUDAO_NO_LOGIN_SHELL`
is `"1"`. A broken, renamed, or re-ordered setup file now fails loudly in
this suite instead of silently reverting every live-frontend test to
machine-dependent rc content and latency (the flake class report 62 §6
documents). Test-only; green (a red here would itself be the finding).

## 7. ω-4d M3 — doc 61 §4 wiring-line errata

**Finding.** Design 61 §4's file-plan row for `packages/cli/src/index.ts`
sketched the wiring as the literal inline
`...(maybeLoginShellEnv(workspaceRoot) ?? { })` spread. Report 62 §5.3 (and
the reviewer's ruling: "a NECESSARY fix of a design-doc no-op") had shown
that sketch is a no-op — spreading a FUNCTION contributes no properties —
and inlining would rebuild and re-capture the provider on every memo /
closure re-fire, breaking one-capture-per-session.

**Change** (`docs/research/61-omega-4d-design.md`): the index.ts row now
describes the hoisted-provider wiring (hoist `const loginShellEnv =
maybeLoginShellEnv(workspaceRoot)` beside the `spillDir` construction,
thread into `buildToolSet`) and carries the errata note citing 62 §5.3;
the two "same one-liner" sibling rows (session-engine.ts, app.tsx) follow
the corrected shape; the merge-sequence sentence's "single-line additive
spreads" is aligned to "small additive hunks". Docs-only.

---

## 8. Verification

| check | result |
| --- | --- |
| Baseline (pre-batch) | MEA 34/34 + cli shell-snapshot 9/9 |
| Per-item TDD | M1 red at `expect(code).toBe(1)` (guard absent → model built); M2 red at the `journal-truncated` pin; M3/M5/ω-4d-M1 are test-only minors (no red exists — no code change); M4 dead-code (red impossible; pin green both sides) |
| MEA suite | 38/38 (34 + 14d + 14a-0 + 9b + 9c) |
| cli shell-snapshot | 10/10 |
| Typecheck | `tsc -p tsconfig.json --noEmit` (packages/cli) exit 0 |
| Build | `pnpm --filter wudao-harness build` green |
| Full cli suite | `vitest run` in packages/cli (the scoped form of the mandated gate; see §9 name note): **2383/2388 passed, 147 files** — total = the queue-40 baseline 2383 + this batch's 5 net-new tests. The 5 failures (`m63-provider-switch`, `m61-goal`, `app`, `tui-ux`, `tui-sidecar`) are non-adjacent live-frontend/driver files sharing no import or seam with this diff, and **all five files pass in isolated rerun (84/84)** — the documented load-flake families (62 §6; queue-40) under the three sibling parallel batches sharing this machine. This batch's files passed inside the full run itself (MEA 38/38, shell-snapshot 10/10). |
| Scope | diff touches exactly: `workflow/cli.ts`, `workflow/mea.ts`, `tests/workflow-mea.test.ts`, `tests/shell-snapshot.test.ts`, `docs/research/61-*.md` — inside the mandated boundary; core/, repl/index/tools/args/cache/driver, evals/, mcp untouched |
| Evals (packages/evals, cross-suite sanity — outside the batch's mandate) | `det-47-m60-slack`'s steer assertion ("the JSONL must carry the steered prompt") failed 3× early in the session, then passed 2× at this exact HEAD in a controlled base/head A/B (see §9) — adjudicated a load/timing flake: the eval reads the session JSONL right after the busy flag clears while the steered entry's append is still in flight; the machine carries three sibling parallel batches. `tests/suites.test.ts` final state at HEAD: **passed**. |
| Final state | post-A/B restore: build at HEAD, workflow-mea 38/38 + shell-snapshot 10/10 re-confirmed (48/48) |

Commits (by-name staging, no `git add -A`; base `2a8d16c`):

```
1bff3c1 fix(workflow): mea --resume refuses non-MEA journals by kind (ω-4c M1)
7b5351f fix(workflow): drop resumeTasks from MeaRunOptions (ω-4c M2)
cef35a7 test(workflow): MEA executor max_turns variant — design §5-9's terminal path (ω-4c M3)
60c28b1 refactor(workflow): delete the dead partial→skip arm in evaluateGates (ω-4c M4)
51df7d3 test(workflow): §5-9 fileExists gate is shell-free — Node fs against the temp fixture (ω-4c M5)
cdc4e87 test(cli): pin the no-real-shell test invariant — the WUDAO_NO_LOGIN_SHELL preset (ω-4d M1)
89b22b3 docs: 61 §4 wiring-line errata — the inline provider spread is a no-op (ω-4d M3)
```

## 9. Notes / deviations

- **ω-4d M2 (warn sinks) was NOT in this batch's list** — queue-40 assigns
  it to the next wiring commit; untouched here.
- **Task-instruction name drift**: the dispatch said
  `pnpm --filter @wudao/cli`; the cli package's real name is
  `wudao-harness` (the @wudao scope holds core/providers/server/web/…).
  Used the real name throughout.
- **I1 (clampTurns→1 vs the loop's final-turn nudge)** remains routed to
  the ω-4b loop owner per queue-40; this batch's 9b test documents the
  nudge's existence (the executor's second turn sees the note) without
  changing that policy.
- Fresh-worktree boot: needed explicit ordered builds
  (core → providers → server → cli) before tests resolved — the known
  cold-dist race; one root-level `pnpm --filter wudao-harness build` without
  the dependency chain fails on missing `@wudao-org/server` types.
- **Session restart**: a process restart interrupted the first full-suite
  verification pass; everything was re-verified from scratch afterwards
  (build → full cli suite → isolated reruns), all as recorded in §8.
- **`pnpm --filter wudao-harness test` fan-out**: that filter matches the
  ROOT package too, whose test script recursively runs every package's
  suite — under the current sibling load this produced an unrelated
  packages/web failure. The scoped gate (`vitest run` in packages/cli) is
  what §8 records; the fan-out behavior is worth knowing when comparing
  numbers across reports.
- **det-47-m60-slack investigation (why §8's evals row is trustworthy).**
  The steer assertion failed 3× early (2× full evals package, 1× single
  file) at this HEAD, while a single-file run at base `2a8d16c` passed —
  an alarming base/head split taken at face value. A controlled A/B
  (revert ONLY this batch's two source files → rebuild → run; restore →
  rebuild → run, twice per side, back-to-back) settled it: **base 3/3
  PASS, head 2/3 PASS** (one head leg failed with the identical message).
  A deterministic source regression cannot pass and fail at the same
  source; the failure is a timing race in the eval — it reads the session
  JSONL immediately after `busy` clears, while the steered entry's append
  (`loop.ts:943-957` drain → driver persist) can still be in flight;
  sibling-batch load widens the window. Mechanistic corroboration: my two
  files are not in det-47's import closure at all (driver/permission
  import no workflow module), and neither edit has module-level effects.
  **Flag for the eval owner**: `det47Wait` covers run-end but not
  JSONL-settled; a wait for the steered entry (not just non-empty file)
  would de-flake it. Not fixed here — outside this batch's boundary
  (evals + driver are sibling-owned).
