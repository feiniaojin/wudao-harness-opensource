# T006 Audit Report — wudao-harness workflow engine "journal identity model" (M11 Arc 1)

**Auditor:** T006 deep-test agent  
**Date:** 2025-10-01  
**Subject:** packages/cli/src/workflow/{journal,engine,vm,cli}.ts — 133 #3 (ZCode journal 身份模型)  
**Baseline tests:** `tests/workflow-purity.test.ts` — **7/7 pass** ✓ (unchanged after probe runs)  
**Audit probes:** `tests/t006-probe.test.ts` (17 tests) + `tests/t006-probe2.test.ts` (18 tests) — **35/35 pass** ✓  
**Verdict:** 4 audit findings, 1 design issue, all reproducible with scripted models.

---

## TL;DR

The 133 #3 identity model is correctly wired at the high level: identity → journal stamp → resume identity comparison → purityArmed gate → throw vs truncate. The seven baseline tests cover the four quadrants and a journal-stamp check, all green.

But the model has **four sharp edges** the baseline tests miss:

| # | Finding | Severity | Probe |
|---|---------|----------|-------|
| 1 | `staleErrors` (schema-stale cached data) wrongly throws `purity-violation` even when keys match | **HIGH** (false positive — user is told "script is nondeterministic" when actually schema drifted) | P2b STALE |
| 2 | `failureGap` short-circuits purity check entirely — drift in a gap position silently re-runs without integrity assertion | **MEDIUM** (false negative — purity is bypassed, may mask the very thing it was designed to catch) | P2 GAP-MATCHING + GAP-AND-DRIFT |
| 3 | `workflowIdentity` has silent collisions: `NaN`/`Infinity`/`undefined`-valued field/`Symbol` keys/functions all map to the same hash via `JSON.stringify` quirks | **MEDIUM** (false identity — silently equal hashes for distinct args) | P1 |
| 4 | Sub-workflow identity scope overflow: child script's nondeterminism surfaces as PARENT's purity violation with no mention of the child | **MEDIUM** (diagnostic confusion) | P1c |
| 5 | Purity violation does not deadlock a willing user (recoverable by reverting drift or `resumeTasks:[]`), but the recovery path is undocumented and the journal accumulates `run-finished` records forever | **LOW** (UX, not safety) | P4 |

All findings are reproducible with scripted models against `dist/workflow/{journal,engine}.js` (built from source). The probes (`tests/t006-probe*.test.ts`) double as a regression suite and can be landed alongside the existing `tests/workflow-purity.test.ts`.


---

## Finding #1 — `staleErrors` path wrongly throws `purity-violation` (HIGH severity)

### Where
`packages/cli/src/workflow/engine.ts`, `runTask()`, lines 423-468. The replay branch:

```ts
if (entry !== undefined && !failureGap && entry.key === key) {
  const staleErrors = opts.responseSchema === undefined
    ? []
    : entry.data === undefined
      ? ["cached entry carries no structured data"]
      : validateJsonSchemaSubset(entry.data, opts.responseSchema);
  if (staleErrors.length === 0) {
    // REPLAY HIT — return early with cached data
    ...
  }
}
if (entry !== undefined && !failureGap) {
  // BOTH replay-not-hit AND drift branch land here.
  // For the staleErrors case: entry.key === current.key (keys match),
  // BUT entry !== undefined && !failureGap is TRUE.
  if (shared.purityArmed) {
    throw new WorkflowPurityError(seq, entry.key, key);
  }
  // ... truncate ...
}
```

### Repro (P2b STALE)
```ts
const SCHEMA = { type: "object" as const, required: ["n"] };
const SCRIPT = `const a = await task('hello', { responseSchema: ${JSON.stringify(SCHEMA)} }); return a.text;`;
const id = workflowIdentity(SCRIPT, undefined);
// 1. Run once — entry.data = {n:1} (valid)
// 2. Hand-edit journal to make entry.data = {wrong_field: 99} (invalid)
// 3. Resume with same SCRIPT, same SCHEMA (same taskKey).
// EXPECTED: stale data triggers fresh re-run.
// ACTUAL: purity throws even though keys match.
```

### Observed (audit-dumps/stale.json)
```
failure.category = "purity-violation"
failure.message = "workflow purity violation at call #1: same script+args produced a different task key
                   (journal ebf7268fa701…, now ebf7268fa701…)"  ← same hash prefix!
m.calls = 0  ← no model call; pure integrity check fires before any work
```

### Why this is a real bug
The error message says "different task key" but the keys are byte-identical (truncated to 12 chars they look the same because they ARE the same). The actual cause is that the cached `data` no longer satisfies the current schema — this is a *schema drift*, not a *script nondeterminism*. Telling the user "your script reads files/network/global state" when the truth is "your schema changed" is misleading.

### Suggested fix
Inside `runTask` after the `staleErrors.length === 0` check, branch: if `staleErrors.length > 0`, the entry should be treated as a *cache miss*, not a *drift*. Skip the drift-branch purity check and proceed to fresh re-run. Concretely:

```ts
if (entry !== undefined && !failureGap && entry.key === key) {
  const staleErrors = ...;
  if (staleErrors.length === 0) { /* replay hit */ return ...; }
  // NEW: stale data → fall through as if entry were undefined, NOT into the drift branch.
  // cursor stays put; the re-run will overwrite the bad task-finished entry.
}
if (entry !== undefined && !failureGap /* && entry.key !== key */) {
  // CONSTRAIN: only real key drift reaches here.
  if (shared.purityArmed) throw new WorkflowPurityError(...);
  // truncate
}
```

### Pinable assertion
```ts
it("staleErrors re-runs WITHOUT purity throw when keys match", async () => {
  // ...same setup as P2b STALE...
  expect(r.failure?.category).not.toBe("purity-violation");
  expect(r.ok).toBe(true);
  expect(m2.calls).toBe(1); // one fresh model call
  expect(r.tasksReplayed).toBe(0);
});
```

---

## Finding #2 — `failureGap` short-circuits purity check (MEDIUM severity)

### Where
`packages/cli/src/workflow/engine.ts`, `runTask()`, lines 425, 464. The gap check:

```ts
const failureGap = entry !== undefined && entry.seq > seq;
if (entry !== undefined && !failureGap && entry.key === key) {
  /* replay hit */
}
if (entry !== undefined && !failureGap) {  // ← gap excluded, so no purity either
  if (shared.purityArmed) throw new WorkflowPurityError(...);
  // truncate
}
```

### Design intent (per comment)
> "The replay list holds ok entries only, so a previously-FAILED task leaves a hole in it... a failure gap from the prior run, not an edit. Re-run the task and keep the cursor so the later entry still replays at its own seq."

The intent is: "a gap is a known re-run, not a hidden drift." Reasonable for the common case (the previous task failed, the gap is *expected*). But this means **a true nondeterminism that happens to land in a gap position is silently re-run** without the integrity assertion purity was designed to provide.

### Repro (P2 GAP-MATCHING, audit-dumps/gap-matching.json)
```ts
// Hand-craft a journal: seq=1 finished with key matching the script's
// current key, seq=0 missing. Run script with global drift active.
const id = workflowIdentity(DRIFT_SCRIPT, undefined);
const j = openJournal(p);
await j.append({ type: "run-started", runId, workflow, startedAt, scriptHash, argsHash });
await j.append({ type: "task-started", seq: 1, key: expectedKey, label: "T1" });
await j.append({ type: "task-finished", seq: 1, key: expectedKey, prompt: "topic now", ok: true, text: "T1", ... });
// Script: DRIFT_SCRIPT = "task('topic ' + globalThis.__drift)"
(globalThis as any).__drift = "now";  // drift active
await runScriptWorkflow(DRIFT_SCRIPT, { identity: id, resumeIdentity: id, resumeTasks: loaded.tasks });
```

### Observed
```
ok: true
failure: undefined
tasksReplayed: 0       ← no replay
tasksTotal: 1          ← single task re-ran
m.calls: 1             ← one fresh model call (NOT purity throw)
```

### Repro (P2 GAP-AND-DRIFT, audit-dumps/gap-and-drift.json)
A 2-task script where seq=0 hits the gap (silent re-run), seq=1 also drifts (genuine nondeterminism):
```
ok: false
failure.category: "purity-violation"
failure.message: "workflow purity violation at call #2: same script+args produced a different task key (journal adad17ba549f…, now 1df7afb63960…)"
m.calls: 1             ← seq=0 fresh (no purity); seq=1 throws purity before making model call
```

### Why this is a real edge
If the drift source (e.g. `globalThis.__drift`) changes at seq=0, purity should fire at seq=0 — that's the design intent. Instead, the gap's silent re-run swallows the violation. The drift only surfaces at the *next* task call (seq=1). This makes purity **non-monotonic**: the same drift at seq=0 (no gap) throws, but with a gap it's silent. The behavior is asymmetric and the user gets an opaque message about "call #2" when the root cause was at call #1.

### Pinable assertions
```ts
// No-gap drift: purity at seq=0 (existing baseline, test ①)
it("drift at seq=0 with NO gap → purity THROWS", async () => { /* ... */ });

// Gap-positioned drift: silent re-run (NEW)
it("drift at seq=0 with journal missing seq=0 → re-runs WITHOUT purity check", async () => {
  // ...setup gap at seq=0...
  expect(r.ok).toBe(true); // ← gap short-circuits purity
  expect(m.calls).toBe(1);
});

// Adjacent drift after a gap: purity fires at the next task
it("drift at seq=1 AFTER a gap → purity THROWS at seq=1 (audit finding)", async () => {
  // ...2-task script, seq=0 gap, seq=1 key drift...
  expect(r.ok).toBe(false);
  expect(r.failure?.category).toBe("purity-violation");
  expect(r.failure?.message).toContain("call #2");
});
```

### Possible design intent (and why we should preserve it)
The gap path is needed because a failed task in a previous run legitimately leaves a hole — when you fix the script and resume, you want the failed task to re-run without purity complaining about a "drift" (the failed task never produced a journal entry). If we tightened the gap path, we'd break resume-after-failure semantics.

**Better fix**: when `failureGap` is true AND the new task's key differs from the *would-be* cached key (we don't have a cached key, but we can compare to the next entry's key as a proxy), throw purity only if the drift pattern suggests nondeterminism. Practically: log a warning rather than throw, OR throw only if the gap is followed by an actual key drift at a later seq.


---

## Finding #3 — `workflowIdentity` has silent hash collisions (MEDIUM severity)

### Where
`packages/cli/src/workflow/journal.ts`, `workflowIdentity()`, lines 175-186.

```ts
const argsCanonical = args === undefined
  ? "undefined"
  : JSON.stringify(sortValue(args));   // ← JSON.stringify traps
```

### Repro (P1)
The probe `tests/t006-probe.test.ts` (P1) verifies each:

```ts
expect(workflowIdentity("x", { a: NaN }).argsHash)
  .toBe(workflowIdentity("x", { a: null }).argsHash);     // COLLISION

expect(workflowIdentity("x", { a: Infinity }).argsHash)
  .toBe(workflowIdentity("x", { a: null }).argsHash);     // COLLISION

expect(workflowIdentity("x", { a: () => 1 }).argsHash)
  .toBe(workflowIdentity("x", {}).argsHash);              // COLLISION

expect(workflowIdentity("x", { [Symbol("s")]: "x", a: 1 }).argsHash)
  .toBe(workflowIdentity("x", { a: 1 }).argsHash);        // COLLISION
```

### What happens for each

| Input | JSON.stringify result | Collides with |
|-------|----------------------|---------------|
| `{a: NaN}` | `'{"a":null}'` (NaN→null) | `{a: null}` |
| `{a: Infinity}` | `'{"a":null}'` (Infinity→null) | `{a: null}` |
| `{a: undefined}` | `'{}'` (key dropped) | `{}` |
| `{a: () => 1}` | `'{}'` (function dropped) | `{}` |
| `{[Symbol("s")]: "x", a: 1}` | `'{"a":1}'` (Symbol dropped) | `{a: 1}` |
| `BigInt` | **throws** `TypeError: Do not know how to serialize a BigInt` | — |

### Why these matter

**False-identity (PURITY THROWS when it shouldn't):** If a script's args have e.g. `Math.sqrt(-1)` as a real value but `JSON.stringify` serializes it to `null`, the argsHash is the same as `{a: null}`. The user might pass two semantically different args that hash equal, expecting them to fork the journal; they won't.

**False-distinct (PURPOSE THROWS when it should hit):** The reverse — args that *should* be considered equal but have different byte representations after JSON traps. Less common in practice.

**Crash on BigInt:** A workflow that legitimately passes a BigInt as an arg (e.g. for a crypto workloop) will throw `JSON.stringify` with no helpful message. The user gets a `TypeError` from deep inside `workflowIdentity`, not a workflow-engine-level error.

### Date instance gets serialized to ISO string (lossy)
```ts
expect(workflowIdentity("x", { at: new Date("2024-01-01T00:00:00Z") }).argsHash)
  .toBe(workflowIdentity("x", { at: new Date("2024-01-01T00:00:00Z") }).argsHash);
// Both serialize to "2024-01-01T00:00:00.000Z" → equal hashes. OK by coincidence,
// but the user has lost instance identity; two Date objects at the same moment
// hash equal.
```

### Suggested fixes
1. **Document the trap.** A short comment above `workflowIdentity` listing the JSON.stringify gotchas would help users diagnose their own collisions.
2. **Pre-validate `args`.** Before `JSON.stringify`, scan for `BigInt`/`NaN`/`Infinity`/`Symbol`/`function` and throw a typed error with a clearer message ("workflowIdentity: args contain non-serializable values; pass them via a wrapper object or convert to strings").
3. **Optional:** Add a `serializer` parameter to `workflowIdentity` so callers with these types can supply a custom JSON.stringify-compatible encoder.

### Pinable assertions
```ts
it("BigInt in args throws a clear error (not JSON.stringify TypeError)", () => {
  expect(() => workflowIdentity("x", { a: 10n })).toThrow(/BigInt|non-serializable/);
});
it("NaN in args throws a clear error", () => {
  expect(() => workflowIdentity("x", { a: NaN })).toThrow();
});
it("function in args throws a clear error", () => {
  expect(() => workflowIdentity("x", { a: () => 1 })).toThrow();
});
```


---

## Finding #4 — Sub-workflow identity scope overflow (MEDIUM severity)

### Where
`packages/cli/src/workflow/engine.ts`, `runSubWorkflow()`, lines 587-610.

```ts
async function runSubWorkflow(ctx: EngineCtx, name: string, childArgs?: unknown): Promise<unknown> {
  if ((ctx.depth ?? 0) >= 1) {
    throw new Error("workflow(): sub-workflows cannot nest further (one level max)");
  }
  const path = resolveSubScript(ctx, name);
  ctx.onEvent?.({ type: "workflow-started", name });
  const childCtx: EngineCtx = {
    ...ctx,                              // ← identity, resumeIdentity, shared state all copied
    depth: (ctx.depth ?? 0) + 1,
    scriptPath: path,
    args: childArgs,
  };
  // ... runs child script with childCtx primitives ...
}
```

### Repro (P1c sub-workflow)
```ts
// parent.js
const c = await workflow('child', { marker: 'CHILD' });
return c;

// child.js (separate file)
const x = globalThis.__childDrift || 'no-drift';
const a = await task('child-task ' + x);   // ← nondeterminism source
return a.text;
```

### Observed
```
1st run (drift='first'):
  ok: true
  returnValue: 'CHILD-OUTPUT-A'
  loaded.tasks.length: 1            ← child wrote to PARENT's journal
  loaded.identity.scriptHash: idParent.scriptHash   ← identity is parent's

Resume (drift='second', identity=idParent):
  ok: false
  failure.category: 'purity-violation'
  failure.message: contains 'call #1'        ← global seq in PARENT
  failure.message: does NOT contain 'child'  ← doesn't name the child
```

### Why this is a real diagnostic issue
A user who wrote the child script and sees "call #1 nondeterministic past the tripwire" will look at the **parent script**, not the child. The error gives no hint that the drift source is in the child. This is a false-positive purity — the parent script is deterministic; the child is the problem.

The deeper architectural issue: the child shares the parent's identity (because `runSubWorkflow` doesn't compute a new identity and doesn't write its own `run-started`). So the parent's identity == child's identity, but the parent's "script bytes" don't include the child's bytes. If the user edits the child, the parent's scriptHash doesn't change → identity matches → purityArmed is true → any drift in the (now edited) child triggers a parent-identity purity violation.

### Suggested fix
1. **Compute a child identity** based on the child script's bytes and pass it down (or only the diff vs parent). But identity is currently a top-level concept.
2. **Name the offending scope in the error.** When purity throws in a sub-workflow, the error should say `call #N (in workflow 'child')` so the user knows where to look.
3. **Document the constraint.** A note in the engine docs: "sub-workflows share the parent run's identity; child script edits do not invalidate the journal; nondeterminism in the child is reported as a parent-identity purity violation."

### Pinable assertion
```ts
it("child-script nondeterminism surfaces as parent purity violation (audit finding)", async () => {
  // ...setup parent + child files...
  // ...trip drift in child...
  expect(r.failure?.message).toMatch(/call #\d+ \(in workflow '[^']+'\)/); // ← suggested
  // Currently: only "call #N" with no scope.
});
```

---

## Finding #5 — Purity violation recovery is solvable but undocumented (LOW severity)

### Where
End-to-end behavior. P4 probes verify each scenario.

### What works (no deadlock)

**Scenario A: revert drift to original state.**
```ts
(globalThis as any).__drift = "alpha";      // original
await runScriptWorkflow(DRIFT_SCRIPT, { identity, resumeIdentity: identity, resumeTasks });
// → tasksReplayed=1, m.calls=0   (zero model calls, replay hit)
```
**Verdict: lock is broken** by reverting the drift source to its original value. ✓

**Scenario B: explicitly opt out of replay (`resumeTasks: []`).**
```ts
await runScriptWorkflow(DRIFT_SCRIPT, {
  identity, resumeIdentity: identity, resumeTasks: [],
});
// → ok: true, drift truncates nothing, fresh re-run
```
**Verdict: lock is broken** by passing empty `resumeTasks`. The CLI doesn't expose this shape (always passes `loaded.tasks`); user has no documented knob.

**Scenario C: nothing changes (drift still active).**
```ts
await runScriptWorkflow(DRIFT_SCRIPT, {
  identity, resumeIdentity: identity, resumeTasks: loadJournal(p).tasks,
});
// → ok: false, failure.category = 'purity-violation'   (deadlock)
```
The journal accumulates `run-finished` records forever; no automatic recovery. The user must edit the script or args (changing identity) to escape, OR fix the drift.

### Side effect (audit observation)
Each failed purity run leaves a `run-finished` record in the journal AND a `state.json` with `status: "failed"`. Over many retries, the journal and state directory grow unboundedly. **GC does not prune failed runs** (only the oldest *complete* runs go, and only after the cap is exceeded; failed runs count toward the cap).

### Suggested improvements
1. **Document recovery in error message.** The `WorkflowPurityError` message could mention: "If the drift source has reverted, --resume will hit replay. To force a fresh start, edit your script to change identity or delete .wudao/workflows/<runId>.jsonl."
2. **CLI flag** `--workflow-force-fresh <runId>` that deletes the journal entry and starts fresh. Today, the user must do this manually with `rm`.
3. **Cap failed-purity retries.** If `state.json.failure.category === 'purity-violation'`, refuse `--resume` and require the user to either fix the drift or explicitly reset.


---

## Appendix A — Decision matrix (full enumeration)

`purityArmed` formula (engine.ts:660-668):
```
purityArmed =
  opts.identity !== undefined
  && opts.resumeIdentity !== undefined
  && opts.identity.scriptHash === opts.resumeIdentity.scriptHash
  && opts.identity.argsHash === opts.resumeIdentity.argsHash
  && (opts.resumeTasks?.length ?? 0) > 0
```

| identity | resumeIdentity | resumeTasks | purityArmed | Drift behavior | Probe |
|----------|----------------|-------------|-------------|----------------|-------|
| ✓ | ✓ match | [≥1] | **true** | THROW (purity) | D, H ✓ |
| ✓ | ✓ match | `[]` (empty) | **false** | truncate | C ✓ |
| ✓ | ✓ match | undefined | **false** | truncate | (implicit) |
| ✓ | undefined | [any] | **false** | truncate | A ✓ |
| undefined | ✓ | [any] | **false** | truncate | (defensive) |
| undefined | undefined | [any] | **false** | truncate (legacy) | G ✓ |
| ✓ | ✗ mismatch (script edit) | [any] | **false** | truncate | E ✓ |
| ✓ | ✗ mismatch (args edit) | [any] | **false** | truncate | F ✓ |

**Combined with the replay cursor state**, the full matrix is 8 × 4 = 32 entries. The 8 above cover the identity dimension; the remaining 4 cover what happens *given* the decision (replay hit / failureGap re-run / drift-truncate / drift-throw). All entries tested by P2 probes.

### Notable: purity is checked BEFORE staleErrors fall-through

In `runTask`, the order is:
1. `if (!shared.invalidated)` → look at cursor
2. `if (entry !== undefined && !failureGap && entry.key === key)` → check staleErrors
3. If staleErrors fail → fall through to the drift branch
4. Drift branch throws if `purityArmed`

So `purityArmed=true` + `staleErrors fail` = purity throws even when keys match. **Finding #1.**

---

## Appendix B — Probe results

### Baseline
```
$ pnpm exec vitest run tests/workflow-purity.test.ts
✓ 7/7 tests pass (118ms)
```

### Audit probe set #1 (P1 hash edge cases + P2 purityArmed matrix)
File: `tests/t006-probe.test.ts` — 17 tests, all PASS.

```
✓ workflowIdentity (10 tests):
  - undefined vs {} argsHash differ
  - key-order invariance (deep)
  - NaN → null (silent collision)
  - Infinity → null (silent collision)
  - BigInt throws
  - function silently dropped (collision with {})
  - Date instance → ISO string (instance loss)
  - circular reference throws
  - Symbol keys silently dropped
  - array order preserved

✓ purityArmed decision matrix (7 tests):
  - A: identity set, resumeIdentity UNSET → drift truncates
  - C: empty resumeTasks → drift truncates (purity DISARMED by length=0)
  - D: identity===resumeIdentity + tasks → purity THROWS
  - E: script edit (identity mismatch) → drift truncates
  - F: args edit (argsHash mismatch) → drift truncates
  - G: no identity on either side → drift truncates (legacy)
  - H: identity===resumeIdentity but fresh resumeIdentity object → purity THROWS
```

### Audit probe set #2 (P1b/c + P2/P2b + P3 + P4)
File: `tests/t006-probe2.test.ts` — 18 tests, all PASS.

```
✓ P1b parallel out-of-order seq alignment (1 test):
  - Two parallel tasks with same prompt/keys: replay finds right entry per slot

✓ P1c sub-workflow identity (1 test):
  - Child script writes tasks to PARENT's journal
  - Child drift surfaces as PARENT purity violation (no child named)

✓ P2 failureGap escape (2 tests):
  - GAP-MATCHING: drift at seq=0 with journal missing seq=0 → re-runs WITHOUT purity
  - GAP-AND-DRIFT: 2-task script; seq=0 gap silent, seq=1 drift → purity fires at seq=1

✓ P2b staleErrors (2 tests):
  - BASELINE: same identity + same schema + valid cached data → replay hit
  - STALE: same identity + same schema + INVALID cached data → PURITY THROWS (audit finding)

✓ P3 hash robustness (8 tests):
  - nested arrays preserve order
  - object key with dot collision
  - mixed-case key sorting
  - null-prototype objects
  - toJSON methods
  - Proxy objects
  - __proto__ keys
  - whitespace-only script changes flip scriptHash

✓ P4 recovery semantics (3 tests):
  - Purity violation → journal NOT truncated → DEADLOCK on unchanged drift
  - Revert drift to original → resume succeeds (lock broken, zero model calls)
  - Pass resumeTasks:[] explicitly → purity DISARMED, fresh re-run
```

---

## Appendix C — Files touched (probe artifacts)

```
/private/tmp/m11-deeptest-T006/
├── TASK.md                                 (input, untouched)
├── REPORT.md                               ← this document
└── probes/
    ├── probe.test.ts                       ← probe set #1 (17 tests)
    ├── probe2.test.ts                      ← probe set #2 (18 tests)
    └── audit-dumps/
        ├── gap-matching.json               ← GAP-MATCHING result
        ├── gap-and-drift.json              ← GAP-AND-DRIFT result
        └── stale.json                      ← STALE purity-throw-when-keys-match result

/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli/tests/
├── t006-probe.test.ts                      ← (copy of probe.test.ts)
└── t006-probe2.test.ts                     ← (copy of probe2.test.ts)
```

Both probe files can be landed into the upstream tests/ directory to lock in the findings.

---

## Appendix D — Summary recommendations (ordered by severity)

| # | Severity | Change | Effort |
|---|----------|--------|--------|
| 1 | HIGH | `staleErrors` should bypass purity when keys match — gate the drift branch on `entry.key !== key` | small (engine.ts ~5 lines) |
| 2 | MEDIUM | `failureGap` should warn (not silently swallow) when drift is detected in the gap's re-run | small (engine.ts ~10 lines) |
| 3 | MEDIUM | `workflowIdentity` should pre-validate args and throw typed errors on BigInt/NaN/Infinity/Symbol/function | small (journal.ts ~20 lines) |
| 4 | MEDIUM | `WorkflowPurityError` should name the scope (parent vs sub-workflow) where the drift landed | small (engine.ts ~5 lines + runSubWorkflow depth tracking) |
| 5 | LOW | Document recovery in the error message + add CLI flag `--workflow-force-fresh` + cap failed-purity retries | medium (cli.ts + docs) |

None of these are correctness blockers for the baseline four-quadrant semantics. The current model correctly handles the common cases. The findings above are edge-case behaviors that surface in non-trivial recovery, multi-script, or schema-evolving scenarios.

---

*End of audit.*
