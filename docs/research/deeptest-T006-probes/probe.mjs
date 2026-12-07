// T006 audit probe harness. Uses the BUILT dist to exercise the journal/engine
// purity logic without spinning up a model provider — pure-data, scripted.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  journalFilePath,
  loadJournal,
  openJournal,
  workflowIdentity,
  taskKey,
  truncateTaskJournal,
} from "../dist/workflow/journal.js";
import { runScriptWorkflow, WorkflowPurityError } from "../dist/workflow/engine.js";
import { compileScript } from "../dist/workflow/vm.js";

let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "t006-probe-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const path = (tag) => join(root, "wf.jsonl");
const ok = (content) => ({ role: "assistant", content });

function scriptedModel(script) {
  let i = 0;
  return {
    get calls() { return i; },
    client: {
      async generate() {
        const next = script[i++];
        if (!next) throw new Error("scripted model exhausted");
        return next;
      },
    },
  };
}

const baseOpts = (model, p, over = {}) => ({
  workspaceRoot: root,
  model,
  journal: openJournal(p),
  workflowName: "probe",
  ...over,
});

// ============================================================================
// PART 1 — workflowIdentity hashing edge cases
// ============================================================================
describe("P1 workflowIdentity edge cases", () => {
  it("undefined vs {} argsHash must differ (covered by test, verify)", () => {
    expect(workflowIdentity("x", undefined).argsHash).not.toBe(workflowIdentity("x", {}).argsHash);
  });

  it("KEY ORDER INVARIANCE — deep key reorder must hash equal", () => {
    const a = workflowIdentity("x", { a: 1, b: { c: 2, d: 3 }, e: [4, 5] });
    const b = workflowIdentity("x", { e: [4, 5], b: { d: 3, c: 2 }, a: 1 });
    expect(a.argsHash).toBe(b.argsHash);
  });

  it("NULL vs UNDEFINED — JSON.stringify drops keys with undefined values; null key present", () => {
    const withNull = workflowIdentity("x", { a: null });
    const withUndef = workflowIdentity("x", { a: undefined });
    // After sortValue → JSON.stringify → null serializes to null, undefined
    // gets STRIPPED by JSON.stringify (the key disappears) — different bytes.
    expect(withNull.argsHash).not.toBe(withUndef.argsHash);
  });

  it("NaN serializes to null — JSON.stringify(NaN) === 'null' is a TRAP", () => {
    const withNan = workflowIdentity("x", { a: NaN });
    const withNull = workflowIdentity("x", { a: null });
    expect(withNan.argsHash).toBe(withNull.argsHash); // COLLISION — both → null
  });

  it("Infinity serializes to null — same NaN trap", () => {
    const withInf = workflowIdentity("x", { a: Infinity });
    const withNull = workflowIdentity("x", { a: null });
    expect(withInf.argsHash).toBe(withNull.argsHash);
  });

  it("BigInt THROWS JSON.stringify — calling workflowIdentity with BigInt should throw", () => {
    expect(() => workflowIdentity("x", { a: 10n })).toThrow();
  });

  it("FUNCTION dropped by JSON.stringify — silent collision with {}", () => {
    const withFn = workflowIdentity("x", { a: () => 1 });
    const empty = workflowIdentity("x", {});
    expect(withFn.argsHash).toBe(empty.argsHash); // functions vanish
  });

  it("Date instance — JSON.stringify gives ISO string (object identity lost)", () => {
    const d1 = new Date("2024-01-01T00:00:00Z");
    const d2 = new Date("2024-01-01T00:00:00Z");
    const a = workflowIdentity("x", { at: d1 });
    const b = workflowIdentity("x", { at: d2 });
    expect(a.argsHash).toBe(b.argsHash); // both serialize to ISO
  });

  it("CIRCULAR reference throws JSON.stringify — workflowIdentity propagates", () => {
    const circ = { a: 1 };
    circ.self = circ;
    expect(() => workflowIdentity("x", circ)).toThrow();
  });

  it("Symbol keys are dropped by Object.keys — silent semantic loss", () => {
    const withSym = { [Symbol("s")]: "x", a: 1 };
    const noSym = { a: 1 };
    expect(workflowIdentity("x", withSym).argsHash).toBe(workflowIdentity("x", noSym).argsHash);
  });
});

// ============================================================================
// PART 2 — purityArmed decision matrix (no model calls beyond scripted)
// ============================================================================
// DRIFT_SCRIPT reads globalThis.__drift — global state outside the tripwire
const DRIFT_SCRIPT = "const a = await task('topic ' + globalThis.__drift); return a.text;";
const STABLE_SCRIPT = "const a = await task('hello'); return a.text;";

describe("P2 purityArmed decision matrix", () => {
  // A: identity set, resumeIdentity undefined → purityArmed=false → drift truncates
  it("A: identity set, resumeIdentity undefined → drift truncates (not purity)", async () => {
    const p = path("A");
    globalThis.__drift = "alpha";
    const m1 = scriptedModel([ok("a1"), ok("b1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    const r1 = await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }));
    expect(r1.ok).toBe(true);
    const tasks = loadJournal(p).tasks;

    // resume: NO resumeIdentity → purityArmed=false → should truncate not throw
    globalThis.__drift = "beta";
    const m2 = scriptedModel([ok("b2")]);
    const r2 = await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m2.client, p, { identity: id, resumeTasks: tasks }));
    // Expectation: drift truncates the seq=0 entry, seq=0 re-runs with new key, ok overall
    expect(r2.ok).toBe(true);
    expect(r2.failure?.category).not.toBe("purity-violation");
    // After truncation, the prior run's task record was deleted
    expect(loadJournal(p).tasks.length).toBe(1); // seq=0 re-ran
  });

  // C: identity === resumeIdentity, resumeTasks EMPTY [] → purityArmed=false
  // The condition is (opts.resumeTasks?.length ?? 0) > 0
  it("C: identity===resumeIdentity, resumeTasks:[] → drift truncates (purity DISARMED by length=0)", async () => {
    const p = path("C");
    globalThis.__drift = "alpha";
    const m1 = scriptedModel([ok("a1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }));

    globalThis.__drift = "beta";
    const m2 = scriptedModel([ok("b2")]);
    const r2 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: [] }),
    );
    // If the user passes empty resumeTasks, purity is disarmed — drift truncates
    // This is the "acknowledge-no-replay" shape: caller explicitly opted out of replay.
    expect(r2.ok).toBe(true);
    expect(r2.failure?.category).not.toBe("purity-violation");
  });

  // D: identity === resumeIdentity, resumeTasks non-empty → purityArmed=true → drift THROWS
  it("D: identity===resumeIdentity, resumeTasks=[1] → drift THROWS purity (baseline)", async () => {
    const p = path("D");
    globalThis.__drift = "alpha";
    const m1 = scriptedModel([ok("a1")]);
    const id = workflowIdentity(DRIFT_SCRIPT, undefined);
    await runScriptWorkflow(DRIFT_SCRIPT, baseOpts(m1.client, p, { identity: id }));
    const tasks = loadJournal(p).tasks;

    globalThis.__drift = "beta";
    const m2 = scriptedModel([ok("b2")]);
    const r2 = await runScriptWorkflow(
      DRIFT_SCRIPT,
      baseOpts(m2.client, p, { identity: id, resumeIdentity: id, resumeTasks: tasks }),
    );
    expect(r2.ok).toBe(false);
    expect(r2.failure?.category).toBe("purity-violation");
    expect(r2.failure?.message).toContain("call #1");
  });

  // E: script identity mismatch (script edited) → purityArmed=false → drift truncates
  it("E: script edited (identity mismatch) → drift truncates (not purity)", async () => {
    const p = path("E");
    const m1 = scriptedModel([ok("a1"), ok("b1")]);
    const idV1 = workflowIdentity("const a = await task('first');\nconst b = await task('second');\nreturn [a.text, b.text];", undefined);
    await runScriptWorkflow(
      "const a = await task('first');\nconst b = await task('second');\nreturn [a.text, b.text];",
      baseOpts(m1.client, p, { identity: idV1 }),
    );
    const tasks = loadJournal(p).tasks;

    const scriptV2 = "const a = await task('first');\nconst b = await task('SECOND-EDITED');\nreturn [a.text, b.text];";
    const idV2 = workflowIdentity(scriptV2, undefined);
    const m2 = scriptedModel([ok("b2")]);
    const r2 = await runScriptWorkflow(scriptV2, baseOpts(m2.client, p, { identity: idV2, resumeIdentity: idV1, resumeTasks: tasks }));
    expect(r2.ok).toBe(true);
    expect(r2.failure?.category).not.toBe("purity-violation");
    expect(r2.tasksReplayed).toBe(1); // seq=0 ('first') replayed, seq=1 ('SECOND-EDITED') re-ran
  });

  // F: argsHash mismatch (args edited) → purityArmed=false → drift truncates
  it("F: args edited (argsHash mismatch) → drift truncates (not purity)", async () => {
    const p = path("F");
    const SCRIPT = "const a = await task('x', { label: globalThis.__label }); return a.text;";
    globalThis.__label = "A";
    const m1 = scriptedModel([ok("a1")]);
    const idA = workflowIdentity(SCRIPT, { label: "A" });
    await runScriptWorkflow(SCRIPT, baseOpts(m1.client, p, { identity: idA, args: { label: "A" } }));
    const tasks = loadJournal(p).tasks;

    globalThis.__label = "B";
    const m2 = scriptedModel([ok("b2")]);
    const idB = workflowIdentity(SCRIPT, { label: "B" });
    const r2 = await runScriptWorkflow(
      SCRIPT,
      baseOpts(m2.client, p, { identity: idB, resumeIdentity: idA, resumeTasks: tasks, args: { label: "B" } }),
    );
    expect(r2.ok).toBe(true);
    expect(r2.failure?.category).not.toBe("purity-violation");
  });

  // G: identity undefined, resumeIdentity undefined, resumeTasks non-empty → purityArmed=false (legacy path)
  it("G: NO identity on either side (legacy call shape) → drift truncates (fail-open)", async () => {
    const p = path("G");
    const m1 = scriptedModel([ok("a1")]);
    await runScriptWorkflow("const a = await task('first');\nreturn a.text;", baseOpts(m1.client, p));
    const tasks = loadJournal(p).tasks;

    const m2 = scriptedModel([ok("a2")]);
    const r2 = await runScriptWorkflow(
      "const a = await task('EDITED');\nreturn a.text;",
      baseOpts(m2.client, p, { resumeTasks: tasks }),
    );
    expect(r2.ok).toBe(true);
    expect(r2.failure?.category).not.toBe("purity-violation");
  });
});
