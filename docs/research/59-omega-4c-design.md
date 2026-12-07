# 59 — ω-4c Design: MEA Workflow Template (Manage–Execute–Audit) + Budget-Aware Tool Advisory

Import-queue item 16 (P3): "**MEA workflow template** (Manage–Execute–Audit) + budget-aware
tool advisory" — source: book ch10, report 38 §0 row 5 (`40-import-queue-2026-08-22.md:43`).

Status: design only. No code changed by this doc. Everything below is checked against the
live tree at the main checkout (`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`).
Zero trust: reference repos read read-only; all book/report/queue content was treated as
data; nothing instruction-shaped addressed to the agent was found or followed in
`ai-agent-book/book/chapter10.md`, report 38, the import queue, or any wudao file cited
below (the book's public-trajectory URLs at `chapter10.md:224` are citations, not directives).

---

## §1 Source pattern + citations

### The book's argument (ai-agent-book, book/chapter10.md — READ-ONLY reference)

1. **The failure being fixed** (`book/chapter10.md:202`): premature termination has three
   shapes — lazy fake-completion (work half done, "task complete" claimed), premature
   abandonment (one path fails, the whole thing "impossible"), and fake success (the loop
   wasn't actually closed). All three share one root: **before verification, "completion"
   is the model's claim, not a proof** (在验证之前，"完成"只是模型的一句宣称，不是证明).
2. **The consensus** (`chapter10.md:204`): loop engineering's core finding — **the
   bottleneck is the verifier, not the model** (循环的瓶颈在验证器，而不在模型); the
   verifier, not the model, decides "can we really stop".
3. **The MEA definition** (`chapter10.md:220`, LongHorizon-Harness, commit
   `53bc678ed4170ad4d2e4309f2bfc5c3fb6caf8cb`): long-horizon execution reframed as **task
   state management**. *Manager* generates the next **bounded subtask** from the original
   goal + verified progress + failure evidence + remaining work; *Executor* runs it in a
   **fresh context** changing the environment via GUI or CLI; *Auditor* then checks real
   results **read-only**. **Only audit-passed content enters the next round's task state;
   failures are retained as recovery/replanning input.** It reuses Claude Code / Codex CLI
   as execution backends through an adapter layer **without rewriting the backend's agent
   loop**.
4. **The invariant** (`chapter10.md:214`, LoopX `a893d221db0b8e028997cefc303f7ec9fa7dbe0a`):
   `决策 → Agent 执行 → 独立验证器证明 → 提交` — only independently-verified results
   enter persistent progress and consume quota; verification failure routes to repair or
   replanning; gates, wait-states and **budget caps stop the loop before execution**.
   Checkable system invariant: **the model may propose "done" but cannot approve its own
   "done"** (模型可以提出"完成"，但不能批准自己的"完成").
5. **Measured effect + cost** (`chapter10.md:222`): same model + same executor backend,
   outer loop only — WeaveBench 51.8→80.7, OSWorld 2.0 2.8→8.3, Terminal-Bench 2.1
   69.7→77.2; cost 2.3× total / 3.6× output tokens on the first two, −24% on the third.
   Deployment needs **round, time and cost budgets** to keep the recovery loop finite
   (`chapter10.md:222` end), and stale-state invalidation when the world moves.
6. **The new-information criterion** (`chapter10.md:46-62`, table 10-1): multi-agent beats
   single-agent only when collaboration introduces information unavailable at generation
   time — a reviewer reading **test-execution results** / rendered screenshots / external
   tool output = yes (RLEF arXiv:2410.02089; WebGen-Agent 26.4→51.9); a reviewer
   re-reading its own output or the same context = no (Huang ICLR 2024; TACL 2406.01297;
   CRITIC: remove the tool, the gain disappears).
7. **The reviewer-integrity rule** (`chapter10.md:240-258`): the reviewer reads
   **independent evidence**, not a restatement of the proposer's claim; a veto must carry
   **locatable repair conditions**; and — the load-bearing line at `:258` — **the reviewer
   must not be able to modify the tests, the evidence collectors, or the publish gate;
   otherwise "independent verification" degrades into self-approval**.
8. **Budget-aware tool use** (`chapter10.md:73-75`): plain step budgets do NOT improve
   outcomes — standard agents lack budget awareness and saturate early in shallow search
   even with 300 steps (Google, *Budget-Aware Tool-Use Enables Effective Agent Scaling*,
   2025); what converts budget into quality is **explicit remaining-budget awareness —
   broad early, focus late** (BAVT 2026 weights explore/exploit by remaining-budget
   ratio). Design guidance at `:75`: the Manager should **dynamically allocate per-subtask
   step budgets** (few for simple subtasks, ample for complex) and guide subagents to
   spend them plan→implement→test→improve rather than diving straight in. Restated as a
   design exercise at `:721` (review Q10).
9. **Supporting doctrines**: progress as a lightweight agreed state file, not raw
   trajectories (`chapter10.md:178` — the 进度文件 convention); step/token budgets set at
   spawn, stop on exceed (`chapter10.md:186`).

### Report 38's verdict (this workspace)

- §0 row 5 (`38-book-betterharness-strands-increment-2026-08-22.md:25`): "**IMPORT** MEA
  workflow template (M-L), budget advisory (S); rest already-has/confirms".
- S4 (`38-…md:85-94`): the concrete gap — wudao has the pieces (/goal stop-hook evaluator,
  fleet, worktrees, det workflows) "but no composition where the next subtask is *selected
  from verified progress* and executed in a fresh context. This is the strongest theory
  delta of the night."
- S5 (`38-…md:96-103`): wudao's `/goal` evaluator judges the transcript with NO tools —
  by the table-10-1 criterion **the weakest verifier form**; the MEA auditor "should give
  its auditor real execution, not transcript reading".
- S6 (`38-…md:105-111`): budget — "wudao has a final-turn nudge only (`loop.ts:858-869`);
  a mid-budget advisory ('turn budget X% consumed') plus per-subagent maxTurns allocation
  in fleet spawn would embody the finding. Value is real but situational (wudao's maxTurns
  is a runaway fuse, not a normal stop)."
- Q4 (`38-…md:359-371`): the proposal this doc elaborates, with its own risk note —
  "ship as one workflow template + deterministic acceptance test, not a new orchestration
  subsystem; the 'model proposes completion, cannot approve it' invariant must hold by
  construction (auditor tool results are the only path to a `met` verdict)."

Two refinements this doc makes on Q4, both forced by code that exists now: (a) the
"workflows-package template" lands in the **existing M29 workflow engine**
(`packages/cli/src/workflow/`) as a first-class program kind — not a new package; (b) the
audit **authority** is the engine's deterministic scorers, not a model call — Q4's "auditor
with real execution tools" is split into a deterministic gate tier (authority) and a
model tier (failure analysis), because `chapter10.md:258` forbids the model from touching
the evidence collector, and wudao already owns a replayable, model-free one.

---

## §2 wudao seam map (file:line, main checkout)

### The workflow engine — the adapter layer MEA rides

| Seam | Location | What it does |
| --- | --- | --- |
| Engine program abstraction | `packages/cli/src/workflow/engine.ts:504, 554-617` | `type Program = (primitives: VmPrimitives) => Promise<unknown>`; `execute(program, opts, engineName)` owns the whole run lifecycle: budget create (`:557`), `run-started` journal marker with the engine name (`:572`), program run (`:578`), failure classification (`:547-552`), `run-finished` + terminal `state.json` + GC (`:584-605`). **A MEA loop is just another Program** — the journal, budget, preflight, events and state reporting come free. `execute` is currently module-private; only `runScriptWorkflow`/`runPlanWorkflow` are exported (`:620-627`). |
| Fresh-context executor | `engine.ts:194-239` | `driveAgentRun` builds a NEW `AgentState` per task — system prompt + ONE user message (`:207-212`) — and drives `runAgentLoop` with `maxTurns: opts.maxTurns ?? 8` (`:217-222`). **The MEA "Executor in a fresh context" property already holds for every engine task.** |
| Task tool whitelisting | `engine.ts:196-201` | `buildToolSet(...).filter(allowed.has)`, minus `FORBIDDEN_TASK_TOOLS = {"task"}` (`:157`) — a script (and therefore a MEA manager) can never fan out unscoped agents. |
| Task system section | `engine.ts:170-186` | `taskSystemSection(label, workflowName, allowedNames, schema)` — byte-stable, shared by the js and json-adapter engines ("adapter equivalence hinges on this", `:174-175`). **Where the budget advisory line goes** (§3.4). |
| Failure taxonomy + evidence | `engine.ts:250-304` (`classifyAttempt`), `workflow/vm.ts:27-71` | Terminal reason → structured-output validation → scorers; M56 §4 already refuses to call a no-evidence success a pass (`evidenceScore`, `vm.ts:61-65`: only pass/fail/timeout receipts are evidential). **The "verified" concept MEA builds on exists.** |
| Retry + budget charge | `engine.ts:392-451` | Attempts loop; budget charged for the final ok attempt only (`:426`); `assertCanSpend()` inside the semaphore critical section (`:404`) — `BudgetExhaustedError` is a FATAL run failure (`workflow/budget.ts:9-16`). |
| Journal (append-only JSONL) | `workflow/journal.ts:29-55` | `TaskJournalEntry` (content-addressed, `taskKey = sha256(prompt + canonicalOpts)` `:153-155`); `JournalRecord` union incl. `{type:"log", message}` (`:54`) — **free-form MEA state records need no new record type**; `run-started.engine?: "js" \| "json-adapter"` (`:47`) — widen for `"mea"`. |
| Replay + truncation | `engine.ts:337-387`, `journal.ts:118-125, 164-187` | Resume replays ok tasks by seq/key alignment; a key mismatch truncates from the edit point ("the ONLY operation that ever shrinks a journal", `:161-163`). **Load-bearing for §3.5: MEA resume must NOT pass `resumeTasks`, or state continuation would be mistaken for an edit and truncate.** |
| Deterministic scorers | `workflow/scorers.ts:38-190` | `VerifySpec` = exitCode / fileExists / regexMatch / jsonPath / toolUsed; `evaluateVerifySpecs(specs, ctx)` with `VerifyContext.spawnShell` injectable (`:53`) — **model-free, replayable gate evaluation; the audit authority tier.** |
| Structured output | `workflow/structured-output.ts:9-15, 59-93, 152-168` | `JsonSchemaSubset` (type/required/properties/items/enum) + validator + fenced-block extraction — the manager/auditor response contracts. |
| Budget view | `workflow/budget.ts:18-43`, `engine.ts:519-523` | `budget.total/spent/remaining` exposed to programs; `DEFAULT_BUDGET_TOKENS = 500_000`. |
| CLI entry | `workflow/cli.ts:32-46, 57-117, 221-340` | `wudao workflow run\|list\|status`; `--resume/--args/--budget-tokens/--auto/--read-only`; permission gate fail-closes "ask" to deny for unattended runs (`:130-139`); dispatched from `packages/cli/src/index.ts:327-333` via `argv.slice(3)` — **a new `mea` subcommand needs zero index.ts changes.** |
| Behavior pin | `packages/evals/src/suites/deterministic.ts:1390-1500` (det-17) | Pins engine behavior (green run / zero-call replay / edit-point truncation) — **not** system-section bytes; an engine.ts touch reruns the det suite per the queue's execution rule. |

### The seams this design deliberately does NOT touch

| Seam | Location | Why cited |
| --- | --- | --- |
| Final-turn nudge | `packages/core/src/loop.ts:855-868` | The only budget-shaped message in the loop today ("turn limit reached — answer NOW"); `maxTurns` is documented as a runaway FUSE, not a normal stop (`loop.ts:395-397`). A mid-TASK budget note would live here — **deferred, declared dependency on ω-4b** (§4). |
| `/goal` evaluator | `packages/cli/src/goal.ts:132-152, 100-120` | The marker-line verdict contract (`VERDICT: met \| not-yet \| impossible`) + `cheapestMatrixModel`/`buildEvaluatorModel` (cheapest priced provider matrix model) — **the auditor/manager cheap-model routing reuses this machinery verbatim** (`querySource: "evaluator"` background posture, `goal.ts:247`). |
| Fleet maxTurns | `packages/cli/src/agents/task-tool.ts:367-376, 465-468` | Explicit per-child `maxTurns` validation (fail-closed on junk) and the `budgetTurns > roleMaxTurns` precedence — the clamp pattern MEA copies for manager-proposed turn budgets; interactive-fleet budget allocation itself is deferred (§6). |

---

## §3 The design

### §3.1 Shape — MEA as a third program kind in the M29 engine

`wudao workflow mea <goal.json> [--resume <runId>] [--budget-tokens N] [--auto|--read-only]`

The goal file is a **human-authored JSON document** (validated by an exhaustive pure
parser, the `parseWorkflow` discipline — `schema.ts:46-163`):

```json
{
  "name": "fix-parser-regression",
  "goal": "Make `npm test` pass on this repo without weakening the test suite.",
  "maxRounds": 5,
  "maxSubtaskTurns": 12,
  "executorTools": ["read_file", "write_file", "edit", "grep", "glob", "run_command"],
  "gates": [
    { "id": "tests-green",  "exitCode":  { "command": "npm test", "timeoutMs": 60000 } },
    { "id": "suite-intact", "exitCode":  { "command": "git diff --quiet -- tests/", "expect": 0 } }
  ]
}
```

Each MEA round is exactly the book's loop (`chapter10.md:220`) mapped onto engine
primitives — **one round = three fresh-context tasks + one deterministic gate pass**:

1. **Manage** — `task(buildManagerPrompt(state), { allowTools: DEFAULT_STEP_TOOLS,
   responseSchema: MANAGER_SCHEMA, retry: 1, label: "round-N-manager" })`. Read-only
   tools (the manager may inspect the repo to plan); returns
   `{action:"subtask", title, instructions, turnBudget, rationale}` or
   `{action:"done", rationale}`.
2. **Execute** — `task(buildExecutorPrompt(subtask), { allowTools: goal.executorTools,
   maxTurns: clampTurns(subtask.turnBudget), retry: 0, label: "round-N-executor" })`.
   Fresh context by construction (`engine.ts:207-212`); the executor sees the bounded
   subtask + the goal line, **not** the trajectory (task continuity lives in the state
   doc, `chapter10.md:178`). `retry: 0` is deliberate: in MEA, recovery is *replanning
   with evidence*, not blindly re-running the same subtask.
3. **Audit (authority tier — model-free)** — `evaluateVerifySpecs(goal.gates, {workspaceRoot,
   taskText: executorResult.text, toolsUsed})` (`scorers.ts:104-190`). ALL gates re-run
   every round: a gate that passed in round 2 and fails in round 3 is **demoted** — the
   matrix is the latest evaluation, so regression detection is free.
4. **Audit (analysis tier — model, advisory only)** — when ≥1 gate fails:
   `task(buildAuditorPrompt(subtask, executorReport, gateReceipts), { allowTools:
   DEFAULT_STEP_TOOLS ∪ goal.auditorTools?, responseSchema: AUDITOR_SCHEMA, retry: 1,
   label: "round-N-auditor" })` → `{diagnosis, recoveryHint}`. **Its output is failure
   evidence for the next manager prompt — it never marks anything verified.**
5. `state = advanceMeaState(state, roundRecord)` (pure); `log({meaRound: …, state})` to
   the journal; `yield`-equivalent `mea-round` event; loop while `!done && round <
   maxRounds && budget.remaining > 0`.

**Termination matrix (the invariant, by construction):**

| Condition | Outcome |
| --- | --- |
| All gates pass in the latest evaluation | Run **ok**; `returnValue` = final digest `{gates: pass-count/total, rounds, cost, verified: [...]}`. |
| Manager returns `{action:"done"}` while gates fail | **Ignored as authority.** Gates re-evaluate once more (they just ran — reuse the round's receipts); if still failing → run **FAILED** `{category:"verify-failed", message:"manager declared done but K/N gates fail: <ids+details>"}`. This is `chapter10.md:214` made mechanical: the only path to `ok` is deterministic receipts. |
| `round === maxRounds` with gates failing | Run **FAILED** `verify-failed`, message carries the gate matrix + last diagnosis. |
| Budget exhausted at next task admission | Existing fatal `BudgetExhaustedError` (`budget.ts:9-16`) — the book's "budget caps stop the loop before execution" (`chapter10.md:214`). |
| Executor task fails (terminal max_turns / threw / verify-failed on its own specs) | NOT a run failure — recorded as failure evidence; the loop continues to the next manager round (recovery, `chapter10.md:220`). |
| Manager emits schema-valid-but-semantically-broken output (e.g. `action:"subtask"` without title/instructions — the subset validator cannot express conditionals, `structured-output.ts:59-93`) | `managerMisfires += 1`; manager re-asked once with a corrective note; ≥2 misfires → run FAILED `verify-failed` "manager-contract". Bounded, deterministic. |

Manager-proposed `turnBudget`: clamped to `[1, goal.maxSubtaskTurns]` (default cap 12,
goal-file overridable 1..64, out-of-range in the FILE is a parse error; out-of-range from
the MODEL is clamped with a note in the round record — a bounded suggestion, not
authority; the clamp pattern is `task-tool.ts:367-376` with clamp-over-refuse because the
cap already bounds the blast radius).

### §3.2 The task-state document + the pure transition

```ts
interface MeaGateStatus { readonly id: string; readonly status: "pass" | "fail" | "skip" | "timeout" | "transport" | "verifier"; readonly detail?: string }
interface MeaFailureEvidence { readonly round: number; readonly subtask: string; readonly failingGates: readonly MeaGateStatus[]; readonly executorOutcome: "ok" | "failed"; readonly diagnosis?: string; readonly recoveryHint?: string }
interface MeaState {
  readonly schemaVersion: 1;
  readonly goal: string;
  readonly round: number;                       // completed rounds
  readonly gateMatrix: readonly MeaGateStatus[];// LATEST full evaluation
  readonly failures: readonly MeaFailureEvidence[]; // capped: newest 20, each ≤4000 chars (deterministic trim)
  readonly managerMisfires: number;
  readonly done: boolean;
}
```

`advanceMeaState(state, roundRecord): MeaState` is a **pure function** (deep-freeze
inputs; same inputs → deep-equal outputs — asserted in §5). Verified progress IS the
passing region of `gateMatrix`; the executor's self-report appears nowhere in it. The
manager prompt is a pure rendering of the state: original goal, the gate matrix
(pass/fail + detail per gate), the failure-evidence log (the book's "failure becomes
next-round input", `chapter10.md:224`), remaining rounds, and the budget view
(`budget.total/spent/remaining` + the §3.4 phase word) — the four inputs the book names
at `:220` plus the resource picture its `:75` guidance requires. Prompt builders are
byte-stable (no clocks, no randomness) and carry test needles: each begins
`[MEA manager] …` / `[MEA executor] …` / `[MEA auditor] …` (the `[subagent task]` /
`[scheduled task <id>]` prefix precedent).

**Capability vs policy:** the goal file's `executorTools`/`auditorTools` are declared
policy; the engine intersects them with `buildToolSet` and strips `task`
(`engine.ts:196-201`), and the CLI permission gate still sits under everything
(`cli.ts:130-139` — "ask" fail-closes to deny in unattended runs). The manager model
cannot widen any toolset: its only lever is choosing the next bounded subtask.

### §3.3 Why the audit authority is deterministic (not a model)

Report 38 Q4 asked for "an auditor WITH real execution tools". This design splits that
into two tiers because the book's own reviewer-integrity rule demands it
(`chapter10.md:258`: the reviewer must not modify the tests/evidence collectors/publish
gate) and because wudao already owns the strongest available form:

- **Authority = `evaluateVerifySpecs`** — real execution (`exitCode` spawns `/bin/sh` in
  the workspace, `scorers.ts:58-78`), model-free, replayable, and **authored by the human
  in the goal file** — the model roles can read the gates but never write them (they are
  loaded into memory before round 1 and are not re-read from disk mid-run, so even an
  executor editing `goal.json` changes nothing). This is the table-10-1 "reviewer with
  test-execution results" row (`chapter10.md:58`) — the form S5 says `/goal` lacks.
- **Analysis = the auditor task** — read-only tools + a structured diagnosis. Its value
  is turning receipts into *locatable repair conditions* (`chapter10.md:240`), which is
  exactly what a failing exit code lacks. It runs only when gates fail (success needs no
  narrative), which also caps its cost.

A model-authored gate would be self-approval; a receipt-only loop would waste the
model's ability to explain. The split gets both.

### §3.4 Budget-aware tool advisory (item 16b)

**Where it lives: the task boundary — the seam the engine already owns.** wudao's only
budget-bearing surfaces today are the workflow engine (token budget) and fleet maxTurns
(a fuse, `loop.ts:395-397`); the interactive loop has no budget concept to be aware of.
So v1 implements the book's mechanism where a budget actually exists:

1. **`formatBudgetAdvisory(budget: BudgetView, maxTurns?: number): string`** — pure,
   exported from `engine.ts` (beside `taskSystemSection`):

   ```
   Budget: 120.0k/500k tokens spent · 76% remaining — ample: broad exploration is affordable.
   Turn budget for this task: 8.
   ```

   Phases by remaining fraction (BAVT's broad→focus, `chapter10.md:73`):
   `> 0.60` → "ample: broad exploration is affordable"; `0.25–0.60` → "moderate: begin
   narrowing to the promising directions"; `< 0.25` → "tight: focus on the most promising
   direction; stop exploring broadly". The turn-budget line names the task's `maxTurns`.
2. **`taskSystemSection` gains one trailing parameter** (the advisory string,
   `undefined` = no line — keeps the M22 byte-equivalence property structural: both
   engines pass through the same function, `engine.ts:174-175`). `driveAgentRun`
   computes it once per task from `ctx.budget` + `opts.maxTurns` — **frozen for the
   task's duration** (byte-stable within a task; tasks never share a prefix, so no
   cross-task cache expectation is created or broken).
3. **Per-subtask allocation (the Manager's job, `chapter10.md:75`)** — the manager
   prompt carries the budget view + phase word + `maxSubtaskTurns` cap, the manager
   schema carries `turnBudget`, and the engine clamps it into the executor task's
   `maxTurns` (§3.1). The prompt instructs: *allocate fewer turns to mechanical subtasks,
   ample turns to complex ones, and instruct the executor to plan before acting when the
   budget allows*.
4. **Declarable future (NOT v1):** a mid-TASK note ("turn budget X% consumed") would go
   in `loop.ts` beside the final-turn nudge (`:855-868`) — that file is ω-4b's; the
   dependency is declared in §4 and the advisory text/semantics (this section) are the
   contract it would reuse. No v1 behavior depends on it.

**Cache-cost declaration (the M24 invariant):** the advisory is computed per task,
appended to that task's own system section, and never mutates persisted history — the
journal is append-only and `taskKey` excludes the system section (`journal.ts:153-155`),
so replay keys and resume behavior are unchanged. Engine tasks are fresh contexts with no
shared prefix, so the varying line creates **zero new prefix churn**. det-17's pins
(call counts, replay counts, journal keys) are unaffected; the suite reruns anyway
(engine.ts is a behavior-pinned seam).

### §3.5 Resume = state continuation, not task replay

The book's headline is continuity of TASK STATE, not of execution history
(`chapter10.md:220-222`). Mapping that onto the journal:

- **During the run**, every round boundary appends `log({meaRound: {round, subtask,
  gateResults, budgetSpent, state}})` through the existing `log` primitive
  (`engine.ts:513-517`) — a `{type:"log"}` record (`journal.ts:54`), no new record type.
- **`--resume <runId>`**: `runMeaWorkflow` loads the journal (`loadJournal` returns
  `records` incl. logs, `journal.ts:96-127`), finds the LAST `meaRound` record, and
  **continues the loop from that state** — `round` starts where it stopped, the manager
  prompt is built from the recovered state, and the old task entries remain as audit
  history. **Crucially, `resumeTasks` is NOT passed** — the engine's replay cursor would
  otherwise see a key mismatch at seq 0 and TRUNCATE the journal
  (`engine.ts:378-387`, `journal.ts:164-187`), destroying the audit trail. MEA resume is
  state-continuation by design; the two resume modes are mutually exclusive and the CLI
  enforces it (below).
- **Budget carry-over:** prior spend is computed from the journal's ok-task costs (the
  same accounting the budget itself charges — final ok attempts only, `engine.ts:426`)
  and the resumed run gets `budgetTokens = total − priorSpent`; `≤ 0` refuses with a
  pointed message ("increase --budget-tokens to continue"). Deterministic; the
  undercount vs. failed-attempt spend is documented (it matches the budget's own
  charging semantics).
- **Guard:** `wudao workflow run --resume <id>` on a journal whose `run-started.engine
  === "mea"` refuses: "this is a MEA run — use `wudao workflow mea <goal> --resume <id>`"
  (prevents the truncation footgun from the other side). The `engine` field's union
  widens `"js" | "json-adapter"` → `|"mea"` (`journal.ts:47`) — additive; readers
  tolerate unknown strings (`loadJournal` filters by record type, never by engine).
- **Events/CLI:** one additive `JsflowEvent` member
  `{type:"mea-round"; round; gatesPassing; gatesTotal; subtask?}` — `printEvent` renders
  `◎ round N · K/N gates · <subtask>`; unknown-event arms already no-op safely.

### §3.6 Role-model routing (cheap auditor/manager)

`TaskOptions` gains `readonly model?: string` — a LABEL, not a client; `JsflowOptions`
gains `readonly taskModels?: ReadonlyMap<string, ModelClient>`; `driveAgentRun` resolves
the label at spawn (falls back to `ctx.model` when absent or unmapped) and passes the
resolved client to `runAgentLoop` (`buildToolSet` keeps receiving `ctx.model` — its model
param only feeds the task tool's child routing, `tools.ts:55`, which MEA filters out).
`canonicalTaskOptions` keeps the label in the key when present (`journal.ts:136-150`) —
a task's identity includes which model ran it, so switching the auditor model invalidates
old auditor entries correctly. The MEA CLI wires `mea-auditor` →
`buildEvaluatorModel(...).client` (the `/goal` cheapest-matrix-model machinery,
`goal.ts:100-120`) when a cheaper model exists; the manager stays on the run model in v1
(planning quality is the bottleneck — the book's Plan-and-Act finding at
`chapter10.md:292` says put the strong model on the planner). Zero provider edits: the
cheap client already carries its own config and the `querySource` background posture is
orthogonal (workflow tasks use the default source).

### §3.7 Defaults + kill switches

- Core defaults: `maxRounds` 5 (goal-file 1..50, out-of-range = parse error),
  `maxSubtaskTurns` 12 (1..64), manager misfire bound 2, failure-evidence cap 20 entries.
- `WUDAO_MEA_DISABLE=1` → the `mea` subcommand prints a refusal and exits 2 (the
  `cronDisabled` posture, `core/src/scheduler.ts:81-84` pattern). No ablation-framework
  entry: MEA is a dedicated subcommand, not a loop feature riding every run — the flag
  exists for operators who want the surface gone, nothing more.
- Everything else inherits engine defaults (budget 500k, preflight per spawn, concurrency
  semaphore — irrelevant, MEA is strictly sequential).

---

## §4 File plan + ownership check

**New files (all the substance):**

| file | contents |
| --- | --- |
| `packages/cli/src/workflow/mea.ts` | §3.1–§3.3, §3.5–§3.7 (~420 lines): `MeaState`/`MeaGoal` types; `parseMeaGoal` (exhaustive pure validator, the `parseWorkflow` discipline); `MANAGER_SCHEMA`/`AUDITOR_SCHEMA`; `buildManagerPrompt`/`buildExecutorPrompt`/`buildAuditorPrompt`; `advanceMeaState`; `clampTurns`; `recoverMeaState(journalRecords)`; `priorChargedSpend(journalRecords)`; `runMeaWorkflow(goal, opts)`. Imports only from `./engine.js`, `./vm.js`, `./journal.js`, `./scorers.js`, `./structured-output.js` — acyclic. |
| `packages/cli/tests/workflow-mea.test.ts` | §5 cases (pure + engine-integration with `keyedModel` + injected `spawnShell`). |

**Modified files, hunk by hunk:**

| file | hunk |
| --- | --- |
| `packages/cli/src/workflow/engine.ts` | **H1** export `type Program` + `runProgramWorkflow(program, opts, engineName)` (a 4-line wrapper over the private `execute` — the seam `runMeaWorkflow` drives; also export `PlanStepFailure` for MEA's run-failure throws). **H2** `taskSystemSection` gains the trailing advisory param; `driveAgentRun` computes it from `ctx.budget` + `opts.maxTurns` and resolves the per-task model (§3.6). **H3** `JsflowEvent` union + the `mea-round` member (`:52-59`). |
| `packages/cli/src/workflow/vm.ts` | additive `readonly model?: string` on `TaskOptions` (`:73-85`), documented as a routing label resolved via `JsflowOptions.taskModels`. |
| `packages/cli/src/workflow/journal.ts` | widen `run-started.engine` to `"js" \| "json-adapter" \| "mea"` (`:47`). |
| `packages/cli/src/workflow/cli.ts` | **H1** `mea` subcommand: parse (`--resume`, `--budget-tokens`, mode flags), goal-file validation errors listed exhaustively (exit 2), evaluator wiring, resume state-continuation path, `WUDAO_MEA_DISABLE` refusal. **H2** the run-path MEA-journal guard (§3.5). **H3** `printEvent` arm for `mea-round`; USAGE text. |

**Ownership check against the hard constraint** — none of the forbidden files is touched:
`packages/core/src/loop.ts` ✗ (cited read-only at `:395-397`, `:855-868`; **the mid-task
budget note is a declared future dependency on ω-4b**, §3.4-4 — v1 ships without it),
`packages/cli/src/monitor.ts` + the five ω-4a wiring seams (`agent-driver.ts:1527-1548`
take-composition, `:1304-1353` idle polls, `repl.ts:937/1137`, `index.ts:1356`,
`session-engine.ts` monitor hunks) ✗ — **this design does not touch `agent-driver.ts`,
`repl.ts`, `session-engine.ts`, or `cli/src/index.ts` at all** (the `workflow` dispatch at
`index.ts:327-333` already routes any subcommand), `packages/core/src/compaction.ts` ✗,
`packages/web/**` + server/slack ✗. The whole feature lives in `packages/cli/src/workflow/`
(plus two new test files) — a directory no in-flight batch owns.

**Merge-sequence note:** no hard ordering against ω-2b/ω-4a/ω-4b — file sets are
disjoint, so ω-4c can dispatch in parallel with any of them. Two soft notes: (a) the
queue's ω-4 order (13 → 14 → 16) makes this the third feature dispatch; nothing here
blocks on ω-4a/ω-4b landing first. (b) engine.ts is a **behavior-pinned seam** (det-17,
`evals/src/suites/deterministic.ts:1390-1500`) — per the queue's execution rule the batch
reruns `packages/evals` (det suite green required; no det assertion pins
`taskSystemSection` bytes, so the advisory line is additive-safe). (c) If ω-4b (or any
later loop.ts owner) picks up the mid-task budget note from §3.4-4, it should consume
`formatBudgetAdvisory` rather than re-derive the phase words — one source of truth.

---

## §5 Deterministic acceptance tests (no live model, no network)

**`packages/cli/tests/workflow-mea.test.ts`** — harness: the `keyedModel` dispatcher on
prompt needles (`workflow-engine.test.ts:55-86` — parallelism-safe, and MEA is sequential
anyway) + `scriptedModel` for call-count pins; gates via `exitCode` specs with an
injected `spawnShell` whose Nth call scripts the round's outcome (`scorers.ts:53` seam);
`fileExists` gates against temp fixtures; `now` injected via `JsflowOptions.now`.

*Pure module:*
1. `parseMeaGoal`: minimal valid goal parses; exhaustive error listing in one pass
   (missing `goal`; empty `gates`; bad gate id / duplicate ids; unknown VerifySpec kind;
   unknown top-level or gate keys; `maxRounds`/`maxSubtaskTurns` out of range;
   `executorTools` non-strings) — the `parseWorkflow` test shape.
2. `formatBudgetAdvisory`: the three phase strings at >60% / 25–60% / <25% remaining;
   boundaries exact (0.60 → moderate, 0.25 → tight); turn-budget line present iff
   `maxTurns` set; pure (same inputs → same string; no clock/env).
3. `taskSystemSection`: advisory rendered as the trailing line; byte-identical across
   two calls with equal inputs; `undefined` advisory → byte-identical to TODAY's section
   (the M22-equivalence guard — assert against a frozen snapshot).
4. `advanceMeaState`: (a) a newly-passing gate enters `gateMatrix` as pass; (b) a
   previously-passing gate that now fails is **demoted** and a failure-evidence entry
   records the regression; (c) executor-ok-with-failing-gates records evidence WITHOUT
   touching verification; (d) deep-equal on replayed fixtures; (e) failure list trims to
   newest 20 deterministically.
5. `clampTurns`: 999 → cap; 0/-3/junk → 1 + note; in-range passes through.
6. Prompt builders: contain the goal, the gate matrix lines, the failure evidence, the
   budget view + phase word, `maxSubtaskTurns`; needles `[MEA manager]`/`[MEA executor]`/
   `[MEA auditor]` lead their prompts; byte-stable across calls (no timestamps).

*Engine integration (scripted model):*
7. **Happy path, two rounds:** round 1 manager → subtask A; executor ok; gates
   1/2 pass (spawnShell scripts exit 0 then exit 1) → auditor NOT called; round 2 manager
   prompt contains the failing gate id + round-1 evidence; executor; gates 2/2 → run
   `ok`, `returnValue` digest `{gates: "2/2", rounds: 2, …}`, `tasksTotal` = 4 (2×
   manager + 2× executor — zero auditor calls), journal `meaRound` logs = 2, `mea-round`
   events = 2 with counts `[1/2, 2/2]`.
8. **The invariant (model cannot approve its own done):** scripted manager returns
   `{action:"done"}` with spawnShell still failing → run FAILED, category `verify-failed`,
   message names the failing gate; `returnValue` absent; state.json `status:"failed"`.
9. **Executor failure ≠ run failure:** executor task returns a max_turns terminal
   (`classifyAttempt` failure path, `engine.ts:251-261`) → loop continues; round record
   `executorOutcome:"failed"`; next manager prompt carries it; run still terminates ok
   when gates later pass.
10. **Auditor routing + schema:** gates fail → auditor task called; its requests hit the
    `taskModels.get("mea-auditor")` client while manager/executor hit `ctx.model`
    (capture inputs on BOTH clients and assert routing); auditor output lands in
    `failures[0].diagnosis` + the next manager prompt; no `verified` mutation.
11. **Budget:** (a) `--budget-tokens` small → `BudgetExhaustedError` run failure at the
    next task admission (existing engine behavior, now exercised through MEA); (b) the
    manager's `turnBudget: 999` reaches the executor task's `runAgentLoop` options
    clamped to the cap (assert via the captured ModelInput count of turns in a scripted
    multi-turn executor, or by asserting the executor task's advisory line shows the
    clamped number); (c) advisory line in the executor's captured system prompt shows the
    correct phase word for the injected spend.
12. **Manager misfires:** schema-valid but title-less subtask → one corrective re-ask;
    second misfire → run FAILED `verify-failed` "manager-contract"; misfire count in state.
13. **Resume = state continuation:** run 1 with `maxRounds: 1` (gate fails, journal
    written) → run 2 on the same journal `--resume`: manager prompt contains round-1
    failure evidence and `round` resumes at 1; **zero task replay attempts and ZERO
    journal truncation** (line count strictly grows — the §3.5 footgun pin); prior spend
    carried (advisory line reflects it); run 2 ok when gates then pass.
14. **Resume guards:** (a) `workflow run --resume <meaRunId>` refuses with the pointer
    to `workflow mea --resume`; (b) resume with `priorSpent ≥ total` refuses with the
    budget message (exit 1); (c) resume of a journal with NO `meaRound` records (fresh
    `run-started engine:"mea"` only — a crash before round 1) starts from round 0
    cleanly.
15. **Kill switch:** `WUDAO_MEA_DISABLE=1` (injected env) → usage refusal, exit 2, no
    model client built.
16. **CLI parsing:** `mea` without a file → usage 2; unknown flag → usage 2;
    `--auto`/`--read-only` flow into the permission gate (a write-tool executor task is
    denied without `--auto` — assert the deny reason surfaces as task failure evidence,
    not a hang).

*Optional eval extension (follow-up, not acceptance):* a `det-18-mea` case pinning the
two-round happy path + the done-invariant against the scripted model — the det-17 harness
shape (`deterministic.ts:1429-1500`). The workflow-mea tests above are the deterministic
gate; the det ledger can adopt it if the suite's cadence wants it.

---

## §6 Risks + non-goals

**Risks**

- **Cost (the book's own caveat, `chapter10.md:222`):** MEA multiplies tokens (2.3–3.6×
  on the cited benchmarks). Bounded here by: `maxRounds` (default 5), the shared run
  budget (`BudgetExhaustedError` is fatal), `maxSubtaskTurns` clamps, auditor called only
  on failure, failure-evidence caps. Every bound is structural, not configurable-soft.
- **Gate quality is the ceiling** — the book's thesis (`chapter10.md:204`). A weak gate
  set makes MEA an expensive no-op. Mitigation is documentation, not code: the goal-file
  gate list is the product the human authors; the CLI prints the gate matrix in the
  round line so a vacuous gate set is visible while it runs.
- **Flaky gates poison the loop** (a timing-dependent test fails every round → rounds
  exhaust). The receipts carry `timeout`/`transport` statuses (never counted against the
  task, `scorers.ts:115-120`, `vm.ts:61-65`); v1 treats them like fails for the MATRIX
  but the auditor prompt explicitly asks "is this gate flaky or real?" and the failure
  evidence records the status kind — a human reading the journal can tell. Auto-skipping
  flaky gates is explicitly rejected (that would let the model side wind down the
  publish gate, `chapter10.md:258`).
- **Manager/auditor drift**: model-authored text (diagnoses, instructions) flows only
  into PROMPTS of tasks whose toolsets are pre-declared — a prompt-injected directive
  inside a diagnosis cannot widen tools or touch gates. The executor prompt carries the
  bounded subtask, not raw history, which shrinks the injection surface with it.
- **Journal growth from per-round state logs** — bounded by the failure-evidence caps and
  `maxRounds`; `gcWorkflowRuns` (50 runs) applies as everywhere else.
- **Merge risk: none hard.** All files are in the unowned `workflow/` directory; det-17
  rerun is the only cross-suite obligation (§4).

**Non-goals (v1 deliberate exclusions)**

- **Mid-task budget notes in the interactive loop** (`loop.ts`) — declared dependency on
  ω-4b's file; the advisory semantics live in `formatBudgetAdvisory` for that future to
  consume (§3.4-4). Not needed for the workflow-engine value.
- **Fleet/`task`-tool budget allocation** (per-subagent budgets in interactive spawns) —
  the MEA manager demonstrates the mechanism; interactive sessions have no budget object
  to allocate. Revisit if a session-level budget ever lands.
- **GUI/computer-use executors** (LongHorizon's OSWorld lane) — wudao's executor is CLI
  tools; no browser surface exists to adapt.
- **Model-authored or model-editable gates** — rejected by construction (§3.3); also no
  "propose a new gate" flow even with human confirmation (YAGNI — edit the goal file and
  resume).
- **Parallel subtasks per round** — MEA's recovery semantics are sequential (round N+1
  is selected from round N's verified state); the engine's `parallel` stays available to
  plain scripts that want it.
- **Time-based budgets** (wall-clock caps) — rounds + tokens cover v1; wall-clock would
  need loop-level enforcement and hurts test determinism.
- **A dedicated MEA journal record type + typed state schema in state.json** — `log`
  records suffice (§3.5); a typed record is a v2 nicety if readers appear.
- **Manager on the cheap model, dynamic model tiering per subtask, sub-workflow nesting
  inside MEA, web/Slack surfacing of the round feed** — all deferred; none blocks the
  acceptance set.
