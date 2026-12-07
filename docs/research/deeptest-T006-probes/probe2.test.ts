// T006 audit probe PART 2 — parallel / failureGap / sub-workflow / recovery
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadJournal, openJournal, workflowIdentity } from "../dist/workflow/journal.js";
import { runScriptWorkflow } from "../dist/workflow/engine.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "t006-p2-"));
  writeFileSync(join(root, "note.txt"), "x");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  delete (globalThis as { __drift?: string }).__drift;
  delete (globalThis as { __childDrift?: string }).__childDrift;
});

function scriptedModel(script: ReadonlyArray<{ role: "assistant"; content: string }>) {
  let i = 0;
  return {
    get calls() { return i; },
    client: {
      async generate(): Promise<{ role: "assistant"; content: string }> {
        const next = script[i++];
        if (!next) throw new Error(`scripted model exhausted at call ${i}`);
        return next;
      },
    },
  };
}
const say = (c: string): { role: "assistant"; content: string } => ({ role: "assistant", content: c });
function baseOpts(model: unknown, p: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return { workspaceRoot: root, model, journal: openJournal(p), workflowName: "probe2", ...over };
}
const path = (tag: string): string => join(root, `wf-${tag}.jsonl`);

const DRIFT_SCRIPT = "const a = await task('topic ' + globalThis.__drift); return a.text;";

// ============================================================================
// PART 1b — parallel out-of-order append + seq alignment
// ============================================================================
// Two parallel tasks with the SAME prompt (so same key) but different seqs.
// loadJournal re-sorts by seq — must yield entries in seq order regardless
// of completion order. Resume replay must match each seq to its own entry.
describe("P1b parallel out-of-order seq alignment", () => {
  it("parallel same-prompt tasks: loadJournal re-sorts by seq; resume finds right entry per slot", async () => {
    const p = path("p1b");
    // Two parallel tasks with same prompt but distinct labels — same key.
    const SCRIPT = `
      const r = await parallel([
        () => task('p1', { label: 'A' }),
        () => task('p1', { label: 'B' }),
      ], { limit: 2 });
      return r.results.map(x => x.ok ? x.text : 'FAIL');
    `;
    // For scripted model: first response is for A (seq=0), second is for B (seq=1).
    // But order in journal will be determined by completion order — if B happens
    // to complete first (Promise scheduling), B's task-finished is written first.
    const m1 = scriptedModel([say("A-result"), say("B-result")]);
    const r1 = await runScriptWorkflow(SCRIPT, baseOpts(m1.client, p) as never);
    expect(r1.ok).toBe(true);
    expect(r1.returnValue).toEqual(["A-result", "B-result"]);
    const tasks = loadJournal(p).tasks;
    expect(tasks.length).toBe(2);
    // Both have same key (same prompt, same opts responseSchema, same allowTools).
    // But DIFFERENT seqs — loadJournal should preserve seq order.
    expect(tasks[0]!.seq).toBe(0);
    expect(tasks[1]!.seq).toBe(1);

    // Now resume. The keys are identical (same prompt + opts), so this is the
    // trickiest scenario: 2 entries with same key but seq 0 and seq 1. The
    // cursor walks replay[0] (seq=0) for call #1, replay[1] (seq=1) for #2.
    // If seq alignment broke, we'd see replay hit for call #2 referring to
    // seq=0 entry — that would be a BUG.
    const m2 = scriptedModel([]); // ZERO model calls expected
    const r2 = await runScriptWorkflow(SCRIPT, baseOpts(m2.client, p, { resumeTasks: tasks }) as never);
    expect(r2.ok).toBe(true);
    expect(r2.tasksReplayed).toBe(2);
    expect(r2.returnValue).toEqual(["A-result", "B-result"]);
    expect(m2.calls).toBe(0); // CRITICAL — proves replay found right entry per slot
  });
});

// ============================================================================
// PART 1c — sub-workflow identity propagation
// ============================================================================
describe("P1c sub-workflow identity", () => {
  it("parent run carries identity; child script writes tasks to PARENT's journal", async () => {
    const p = path("p1c");
    // Parent: calls workflow('child.js', { drift: ... }) which itself reads globalThis.__childDrift
    const parentScript = `
      const c = await workflow('child', { marker: 'CHILD' });
      return c;
    `;
    // Child script: reads globalThis.__childDrift (drift source) and calls task().
    const childScript = `
      const x = globalThis.__childDrift || 'no-drift';
      const a = await task('child-task ' + x);
      return a.text;
    `;
    writeFileSync(join(root, "child.js"), childScript);

    (globalThis as { __childDrift?: string }).__childDrift = "first";
    const m1 = scriptedModel([say("CHILD-OUTPUT-A")]);
    const idParent = workflowIdentity(parentScript, undefined);
    const r1 = await runScriptWorkflow(parentScript, baseOpts(m1.client, p, { identity: idParent }) as never);
    expect(r1.ok).toBe(true);
    expect(r1.returnValue).toBe("CHILD-OUTPUT-A");

    // The child wrote a task-finished record to the PARENT'S journal under
    // the parent's seq counter. Confirm the parent's journal contains the
    // child's task record (no separate child journal).
    const loaded = loadJournal(p);
    expect(loaded.tasks.length).toBe(1);
    expect(loaded.tasks[0]!.seq).toBe(0);
    // CRITICAL: loaded.identity should be the PARENT's identity (parent wrote
    // run-started). The child's script text is NOT in the identity — child
    // shares parent's identity. This means a drift in the CHILD script
    // surfaces as parent-identity purity violation, not as a "child script
    // edited" — silent overflow of identity scope.
    expect(loaded.identity?.scriptHash).toBe(idParent.scriptHash);
    // Resume: identity === resumeIdentity, but __childDrift changed.
    // Drift at seq=0 → purity THROWS (parent identity arms purity).
    (globalThis as { __childDrift?: string }).__childDrift = "second";
    const m2 = scriptedModel([say("CHILD-OUTPUT-B")]);
    const r2 = await runScriptWorkflow(
      parentScript,
      baseOpts(m2.client, p, { identity: idParent, resumeIdentity: idParent, resumeTasks: loaded.tasks }) as never,
    );
    expect(r2.ok).toBe(false);
    expect(r2.failure?.category).toBe("purity-violation");
    // The error message points to call #1 (parent's seq) — it does NOT name
    // the child script as the source of nondeterminism.
    expect(r2.failure?.message).toContain("call #1");
    expect(r2.failure?.message).not.toContain("child");
  });
});

// ============================================================================
// PART 2 — failureGap escape from purity check
// ============================================================================
// failureGap = entry.seq > seq → runTask skips the drift branch entirely
// and just re-runs the task, cursor stays put. If a drift happens to land
// at a position where the journal has a "hole" (previous task failed), the
// purity check BYPASSES — purity violation goes undetected.
describe("P2 failureGap escape from purity check", () => {
  it("GAP-MATCHING: 1-task script; seq=0 hits failureGap → re-runs without purity check; result ok", async () => {
    const p = path("p2-gap");
    // 1-task script: DRIFT_SCRIPT. The script only makes ONE task() call (seq=0).
    // Manually craft a journal: seq=1 finished (key matching what the script
    // generates), seq=0 missing. The run sees failureGap at seq=0 → re-runs.
    const idObj = workflowIdentity(DRIFT_SCRIPT, undefined);
    const expectedKey = await import("../dist/workflow/journal.js").then((m) =>
      m.taskKey("topic now", undefined),
    );
    const j = openJournal(p);
    await j.append({
      type: "run-started", runId: "wf-gap", workflow: "p2-gap", startedAt: "t",
      scriptHash: idObj.scriptHash, argsHash: idObj.argsHash,
    });
    await j.append({ type: "task-started", seq: 1, key: expectedKey, label: "T1" });
    await j.append({
      type: "task-finished", seq: 1, key: expectedKey, prompt: "topic now",
      ok: true, text: "T1",
      toolsUsed: [], cost: { promptTokens: 1, completionTokens: 1 }, endedAt: "t",
    });

    const loaded = loadJournal(p);
    expect(loaded.identity).toBeDefined();
    expect(loaded.tasks.length).toBe(1);

    // Resume: drift="now" → seq=0 sees entry=seq=1 (gap) → re-run.
    // (No seq=1 call happens — the script only has one task().)
    (globalThis as { __drift?: string }).__drift = "now";
    const SCRIPT = DRIFT_SCRIPT;
    const id = workflowIdentity(SCRIPT, undefined);
    const m = scriptedModel([say("ANS-A")]);
    const r = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m.client, p, {
        identity: id, resumeIdentity: loaded.identity, resumeTasks: loaded.tasks,
      }) as never,
    );
    // CONFIRMED FINDING:
    //   seq=0: entry=cache seq=1, entry.seq=1 > seq=0 → failureGap → re-run (NO purity check).
    //   (No seq=1 call — the script only has one task.)
    const dump = {
      tasksReplayed: r.tasksReplayed,
      tasksTotal: r.tasksTotal,
      mCalls: m.calls,
      ok: r.ok,
      failure: r.failure,
      journal: loadJournal(p).records,
    };
    try {
      writeFileSync("/private/tmp/m11-deeptest-T006/probes/audit-dumps/gap-matching.json", JSON.stringify(dump, null, 2));
    } catch { /* best-effort */ }

    expect(r.ok).toBe(true);
    expect(r.failure?.category).not.toBe("purity-violation");
    expect(r.tasksTotal).toBe(1); // only 1 task in this script
    expect(r.tasksReplayed).toBe(0); // seq=0 re-ran (failureGap), seq=1 was never called
    expect(m.calls).toBe(1);
  });

  it("GAP-AND-DRIFT: 2-task script; seq=0 hits failureGap (drift silently bypasses), seq=1 also drifts → purity fires at seq=1", async () => {
    const p = path("p2-gap-drift");
    // 2-task script: seq=0 + seq=1.
    const SCRIPT = `
      const a = await task('seq0 ' + globalThis.__drift);
      const b = await task('seq1 ' + globalThis.__drift);
      return [a.text, b.text];
    `;
    const idObj = workflowIdentity(SCRIPT, undefined);
    // Pre-compute keys
    const KEY_S1_DRIFTED = await import("../dist/workflow/journal.js").then((m) =>
      m.taskKey("seq1 original", undefined),
    );
    const j = openJournal(p);
    await j.append({
      type: "run-started", runId: "wf-gap-drift", workflow: "p2-gap-drift", startedAt: "t",
      scriptHash: idObj.scriptHash, argsHash: idObj.argsHash,
    });
    // seq=0: missing (gap)
    await j.append({ type: "task-started", seq: 1, key: KEY_S1_DRIFTED, label: "T1" });
    await j.append({
      type: "task-finished", seq: 1, key: KEY_S1_DRIFTED, prompt: "seq1 original",
      ok: true, text: "T1",
      toolsUsed: [], cost: { promptTokens: 1, completionTokens: 1 }, endedAt: "t",
    });

    const loaded = loadJournal(p);
    (globalThis as { __drift?: string }).__drift = "now"; // script's prompt becomes "seq0 now" / "seq1 now"

    const id = workflowIdentity(SCRIPT, undefined);
    const m = scriptedModel([say("ANS-A"), say("ANS-B")]);
    const r = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m.client, p, {
        identity: id, resumeIdentity: loaded.identity, resumeTasks: loaded.tasks,
      }) as never,
    );
    // FINDING: at seq=0, failureGap (entry.seq=1 > 0) → re-run, NO purity check.
    // After seq=0, cursor STILL 0 (failureGap didn't increment).
    // At seq=1: entry=cached seq=1, seq=1 === seq=1 (no gap), key drift → PURITY THROWS.
    // Net effect: 1 model call (seq=0 fresh) — then purity error at seq=1.
    const dump = {
      tasksReplayed: r.tasksReplayed,
      tasksTotal: r.tasksTotal,
      mCalls: m.calls,
      ok: r.ok,
      failure: r.failure,
    };
    try {
      writeFileSync("/private/tmp/m11-deeptest-T006/probes/audit-dumps/gap-and-drift.json", JSON.stringify(dump, null, 2));
    } catch { /* best-effort */ }
    expect(r.ok).toBe(false);
    expect(r.failure?.category).toBe("purity-violation");
    expect(m.calls).toBe(1); // seq=0 fresh (no purity); seq=1 throws purity without making model call
  });

  it("GAP-OF-MANY: drift at seq=1 between two cached seqs — does purity fire at the gap?", async () => {
    // To test the gap-of-many case, the cached keys MUST match what the
    // script generates for the same prompts. Use deterministic prompts.
    const p = path("p2-gap-mid");
    const SCRIPT = `
      const a = await task('seq0-stable');
      const b = await task('seq1-drift');  // gap — not in journal
      const c = await task('seq2-stable');
      return [a.text, b.text, c.text];
    `;
    const idObj = workflowIdentity(SCRIPT, undefined);
    // Pre-compute keys
    const KEY_S0 = await import("../dist/workflow/journal.js").then(m => m.taskKey("seq0-stable", undefined));
    const KEY_S2 = await import("../dist/workflow/journal.js").then(m => m.taskKey("seq2-stable", undefined));
    const j = openJournal(p);
    await j.append({
      type: "run-started", runId: "wf-gapmid", workflow: "p2-gapmid", startedAt: "t",
      scriptHash: idObj.scriptHash, argsHash: idObj.argsHash,
    });
    await j.append({ type: "task-started", seq: 0, key: KEY_S0, label: "T0" });
    await j.append({
      type: "task-finished", seq: 0, key: KEY_S0, prompt: "seq0-stable", ok: true, text: "T0",
      toolsUsed: [], cost: { promptTokens: 1, completionTokens: 1 }, endedAt: "t",
    });
    await j.append({ type: "task-started", seq: 2, key: KEY_S2, label: "T2" });
    await j.append({
      type: "task-finished", seq: 2, key: KEY_S2, prompt: "seq2-stable", ok: true, text: "T2",
      toolsUsed: [], cost: { promptTokens: 1, completionTokens: 1 }, endedAt: "t",
    });

    const loaded = loadJournal(p);
    expect(loaded.tasks.length).toBe(2);

    const id = workflowIdentity(SCRIPT, undefined);
    const m = scriptedModel([say("SEQ1-FRESH")]);
    const r = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m.client, p, {
        identity: id, resumeIdentity: loaded.identity, resumeTasks: loaded.tasks,
      }) as never,
    );
    // Confirm: seq=0 and seq=2 hit replay, seq=1 re-runs (gap).
    expect(r.ok).toBe(true);
    expect(r.failure?.category).not.toBe("purity-violation");
    expect(m.calls).toBe(1); // only seq=1 fresh
    expect(r.tasksReplayed).toBe(2);
  });
});

// ============================================================================
// PART 2b — staleErrors schema-bypass: does staleErrors path also bypass purity?
// ============================================================================
// When the cached entry's `data` fails the CURRENT responseSchema, the engine
// skips replay and falls through to "drift" branch. But entry.key === current.key
// (same prompt, same opts), so it's not a real key drift. Does purity throw?
// Engine code: entry.key === key is TRUE → replay branch hit (staleErrors check)
// → if staleErrors.length > 0, falls through. Falls through to next block
// (entry !== undefined && !failureGap) — and since entry.key === key, the
// drift check fails (key match). So NO purity throw. staleErrors effectively
// forces a fresh re-run without a purity check.
describe("P2b staleErrors path: schema-data validation", () => {
  it("BASELINE: same identity, same opts including responseSchema, cached data VALID → replay hits", async () => {
    const SCHEMA = { type: "object" as const, required: ["n"] };
    const SCRIPT = `const a = await task('hello', { responseSchema: ${JSON.stringify(SCHEMA)} }); return a.text;`;
    const id = workflowIdentity(SCRIPT, undefined);
    const p = path("p2b-baseline");
    const m1 = scriptedModel([say('{"n":1}')]);
    await runScriptWorkflow(SCRIPT, baseOpts(m1.client, p, { identity: id }) as never);
    const tasks = loadJournal(p).tasks;
    expect(tasks[0]?.data).toEqual({ n: 1 });

    const m2 = scriptedModel([]);
    const r = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: tasks }) as never,
    );
    expect(r.ok).toBe(true);
    expect(r.tasksReplayed).toBe(1);
    expect(m2.calls).toBe(0);
  });

  it("STALE: cached data INVALID against current responseSchema → PURITY THROWS (audit finding — NOT the design intent)", async () => {
    // Step 1: Run with responseSchema {required:['n']}, valid data.
    // Step 2: Hand-craft a journal where the cached data is invalid
    //         against the schema.
    // Step 3: Resume with same script (same opts, same responseSchema).
    //         → taskKey matches → replay branch → staleErrors check fires →
    //         staleErrors.length > 0 → falls through drift branch →
    //         entry.key === current.key BUT entry !== undefined && !failureGap
    //         → purityArmed throws WorkflowPurityError.
    //
    // This is an AUDIT FINDING: a schema-stale cached entry causes a PURITY
    // violation, even though the keys match. The user gets a confusing error
    // ("workflow is nondeterministic past the tripwire") when the actual cause
    // is a schema change. The expected design intent (per the doc comment) is
    // that stale data should trigger a fresh re-run, NOT a purity throw.
    const SCHEMA = { type: "object" as const, required: ["n"] };
    const SCRIPT = `const a = await task('hello', { responseSchema: ${JSON.stringify(SCHEMA)} }); return a.text;`;
    const id = workflowIdentity(SCRIPT, undefined);
    const p = path("p2b-stale");
    const m1 = scriptedModel([say('{"n":1}')]);
    await runScriptWorkflow(SCRIPT, baseOpts(m1.client, p, { identity: id }) as never);

    // Hand-edit: change cached data so it no longer satisfies schema
    const lines = readFileSync(p, "utf8").split("\n");
    const edited = lines.map((line) => {
      if (!line.trim()) return line;
      try {
        const r = JSON.parse(line);
        if (r.type === "task-finished") {
          r.data = { wrong_field: 99 };
        }
        return JSON.stringify(r);
      } catch {
        return line;
      }
    });
    writeFileSync(p, edited.join("\n"));
    const tasks = loadJournal(p).tasks;
    expect(tasks[0]?.data).toEqual({ wrong_field: 99 });

    const m2 = scriptedModel([say("```json\n{\"n\":42}\n```")]);
    const r = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: tasks }) as never,
    );
    // Dump for audit
    try {
      writeFileSync("/private/tmp/m11-deeptest-T006/probes/audit-dumps/stale.json", JSON.stringify({
        tasksReplayed: r.tasksReplayed,
        tasksTotal: r.tasksTotal,
        mCalls: m2.calls,
        ok: r.ok,
        failure: r.failure,
        returnValue: r.returnValue,
        note: "staleErrors path falls through to drift branch; purityArmed throws even when keys match",
      }, null, 2));
    } catch { /* best-effort */ }

    // AUDIT FINDING: purity throws despite keys matching.
    // The journal shows "journal ebf7268fa701…, now ebf7268fa701…" — both
    // hashes are identical (truncated) — but the drift branch still throws
    // because entry !== undefined && !failureGap.
    expect(r.ok).toBe(false);
    expect(r.failure?.category).toBe("purity-violation");
    expect(m2.calls).toBe(0); // never made a model call — pure integrity check
  });
});

// ============================================================================
// PART 3 — hash edge: same-args across canonicalization stages
// ============================================================================
describe("P3 hash robustness", () => {
  it("nested arrays preserve order (no sort)", () => {
    const a = workflowIdentity("x", { xs: [1, 2, 3] }).argsHash;
    const b = workflowIdentity("x", { xs: [3, 2, 1] }).argsHash;
    expect(a).not.toBe(b); // design: array order is meaningful
  });

  it("object key with dot-collision under sort: { 'a.b': 1, a: { b: 2 } } collide or not?", () => {
    // After sortValue → JSON.stringify → both are valid object representations
    // that don't actually collide at the JSON level. Just confirm both hash
    // without error.
    const a = workflowIdentity("x", { "a.b": 1, a: { b: 2 } });
    const b = workflowIdentity("x", { a: { b: 2 }, "a.b": 1 });
    expect(a.argsHash).toBe(b.argsHash); // key-sorted canonicalizes both to same
  });

  it("MIXED-CASE keys sort by lowercase? No — Object.keys default sort is locale-lex", () => {
    const a = workflowIdentity("x", { Z: 1, a: 2 }).argsHash;
    const b = workflowIdentity("x", { a: 2, Z: 1 }).argsHash;
    expect(a.argsHash).toBe(b.argsHash); // both sort to {Z:1, a:2}
  });

  it("NULL PROTOTYPE objects — are they JSON-stringified correctly?", () => {
    const x = Object.create(null);
    x.a = 1; x.b = 2;
    const hash = workflowIdentity("x", x).argsHash;
    const plain = workflowIdentity("x", { a: 1, b: 2 }).argsHash;
    expect(hash).toBe(plain); // Object.keys works on null proto too
  });

  it("PROTOTYPE-MUTATED objects (with toJSON) — toJSON IS invoked by JSON.stringify", () => {
    const x = { a: 1 };
    (x as { toJSON: () => unknown }).toJSON = () => ({ b: 2 });
    const hash = workflowIdentity("x", x).argsHash;
    const expected = workflowIdentity("x", { b: 2 }).argsHash;
    expect(hash).toBe(expected); // toJSON TRUMPS the recursive sortValue — value is replaced
  });

  it("PROXY objects — sortValue sees the proxy, JSON.stringify unwraps it", () => {
    const target = { a: 1, b: 2 };
    const p = new Proxy(target, {});
    const hash = workflowIdentity("x", p).argsHash;
    expect(hash).toBe(workflowIdentity("x", { a: 1, b: 2 }).argsHash);
  });

  it("args containing `__proto__` — sortValue / JSON.stringify normalize it", () => {
    // { __proto__: { polluted: true } } is JSON.stringify-ed as plain key,
    // NOT prototype-polluting the result (JSON.stringify is safe).
    const a = workflowIdentity("x", JSON.parse('{"__proto__":{"polluted":true}}'));
    expect(a.argsHash).toBeTruthy();
  });

  it("two PROPERLY-DETERMINISTIC scripts with different whitespace have different scriptHash", () => {
    // Tiny formatting change → scriptHash changes → identity mismatch → drift
    // path. Confirm: any byte change propagates to identity.
    const a = workflowIdentity("const a = await task('x'); return a.text;").scriptHash;
    const b = workflowIdentity("const a = await task( 'x' ); return a.text;").scriptHash;
    expect(a).not.toBe(b);
  });
});

// ============================================================================
// PART 4 — recovery after purity-violation: deadlock or solvable?
// ============================================================================
describe("P4 recovery semantics after purity-violation", () => {
  it("after purity-violation, journal NOT truncated → --resume reuses same tasks → DEADLOCK on unchanged drift", async () => {
    const p = path("p4");
    (globalThis as { __drift?: string }).__drift = "alpha";
    const m1 = scriptedModel([say("a1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    const r1 = await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }) as never);
    expect(r1.ok).toBe(true);
    const tasks = loadJournal(p).tasks;

    // First resume: drift triggers purity (run fails, journal NOT truncated)
    (globalThis as { __drift?: string }).__drift = "beta";
    const m2 = scriptedModel([say("b2")]);
    const r2 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: tasks }) as never,
    );
    expect(r2.ok).toBe(false);
    expect(r2.failure?.category).toBe("purity-violation");
    const tasksAfterPurity = loadJournal(p).tasks;
    // CRITICAL: the original task is STILL there — journal not truncated
    expect(tasksAfterPurity.length).toBe(tasks.length);

    // Second resume (user retries without fixing anything): drift source
    // still active → same purity violation. This is the deadlock.
    (globalThis as { __drift?: string }).__drift = "gamma";
    const m3 = scriptedModel([say("c3")]);
    const r3 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m3.client, p, { identity: id, resumeIdentity: id, resumeTasks: loadJournal(p).tasks }) as never,
    );
    expect(r3.ok).toBe(false);
    expect(r3.failure?.category).toBe("purity-violation");
    // The journal now has 3 run-finished records: r1 (success), r2 (purity), r3 (purity)
    const finished = loadJournal(p).records.filter((r) => r.type === "run-finished");
    expect(finished.length).toBe(3);
    const failures = finished
      .map((r) => (r.type === "run-finished" ? r.failure : undefined))
      .filter((f): f is { category: string; message: string } => f !== undefined);
    expect(failures.filter((f) => f.category === "purity-violation").length).toBe(2);
  });

  it("FIX the drift (revert global state to original) → resume succeeds (lock can be broken)", async () => {
    const p = path("p4-fix");
    (globalThis as { __drift?: string }).__drift = "alpha";
    const m1 = scriptedModel([say("a1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }) as never);

    // Trip purity with beta
    (globalThis as { __drift?: string }).__drift = "beta";
    const m2 = scriptedModel([say("b2")]);
    const r2 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: loadJournal(p).tasks }) as never,
    );
    expect(r2.ok).toBe(false);

    // Now RESTORE __drift to "alpha" (the value the original run saw).
    // taskKey depends on 'topic ' + globalThis.__drift → key matches → replay hit.
    (globalThis as { __drift?: string }).__drift = "alpha";
    const m3 = scriptedModel([]);
    const r3 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m3.client, p, { identity: id, resumeIdentity: id, resumeTasks: loadJournal(p).tasks }) as never,
    );
    expect(r3.ok).toBe(true);
    expect(r3.tasksReplayed).toBe(1);
    expect(m3.calls).toBe(0); // zero model calls — replay hit
  });

  it("DEADLOCK-RECOVERY: user can manually purge journal to escape — but state.json also needs purge", async () => {
    const p = path("p4-manual");
    (globalThis as { __drift?: string }).__drift = "alpha";
    const m1 = scriptedModel([say("a1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }) as never);

    // Trip purity
    (globalThis as { __drift?: string }).__drift = "beta";
    const m2 = scriptedModel([say("b2")]);
    const r2 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: loadJournal(p).tasks }) as never,
    );
    expect(r2.ok).toBe(false);

    // User attempts to "start fresh" by passing resumeTasks:[] explicitly.
    // Does this disarm purity? Yes — per condition C in P2.
    (globalThis as { __drift?: string }).__drift = "fresh";
    const m3 = scriptedModel([say("c3")]);
    const r3 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m3.client, p, { identity: id, resumeIdentity: id, resumeTasks: [] }) as never,
    );
    // purityArmed = false (empty resumeTasks) → drift truncates (nothing to truncate).
    // Script runs fresh, no replay.
    expect(r3.ok).toBe(true);
    expect(r3.failure?.category).not.toBe("purity-violation");
    // The previous run's journal entries (run-started, task-finished, run-finished)
    // are still there — empty resumeTasks means cursor=0 and shared.replay=[],
    // so no truncation happens. The fresh run adds a new task-finished.
    // Total: original (1) + new fresh run (1) = 2.
    expect(loadJournal(p).records.filter((r) => r.type === "task-finished").length).toBe(2);
  });
});
