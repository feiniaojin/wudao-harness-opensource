# wudao-harness M7 — Cache-Friendly Context Compaction (v1: microcompact) Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. `- [ ]` checkboxes.

**Goal:** Keep long sessions under the context window **without** busting the KV/prompt cache every turn. v1 = deterministic, frozen, idempotent **microcompaction** of old, large tool results.

**The cache analysis that drives this design** (see the ai-agent-book Ch2 analysis in the repo discussion): the provider (DeepSeek) caches the longest **byte-identical prefix** across requests. Any change mid-history busts the cache from that point. So:
- **Static prefix (sys + tool defs) never changes** → always cached (already true). ✅
- **Sliding-window/truncation is banned** (busts cache AND drops tool results → model loops).
- **Microcompaction replaces an old tool result's content with a deterministic, frozen stub.** Because the stub is a pure function of the original content, it is **reproducible**: on `--resume` the same stub bytes are recomputed from the persisted original → the prefix stays byte-identical → cache still hits. The cost is **one cold turn** per compaction; the stub is idempotent (never re-stubbed), so the cache re-warms and stays warm.
- **Tier-2 (LLM summary) is deliberately deferred**: an LLM-generated summary is non-deterministic → not reproducible → would re-bust on resume unless persisted with a "do not re-summarize" marker (more machinery). v1 ships the deterministic tier only.

**Tech Stack:** TypeScript, Node 24, pnpm, vitest. ESM, strict, NodeNext.

## Global Constraints

- `"type":"module"`, strict TS, `NodeNext`, `noUncheckedIndexedAccess`, `isolatedModules`. Relative imports/re-exports use `.js`; type-only imports use `import type`.
- `@wudao-org/core` stays ZERO-runtime-dep, imports no provider.
- Compaction must be **deterministic + idempotent** (same input → same output; stubbing an already-stubbed message is a no-op). Never throw.
- Never drop a `tool_call` without its `tool` result or vice versa (preserve pairing).
- Each task green + committed (Conventional Commits). Work ONLY inside `wudao-harness/`.

---

## File Structure

```
packages/core/src/
├── compaction.ts        NEW — estimateTokens + microcompact (+ MicrocompactOptions, COMPACTION_STUB_PREFIX)
├── loop.ts              MODIFY — LoopOptions.compaction; trigger before each model call; emit "compacted" event
└── index.ts             MODIFY — export estimateTokens, microcompact, MicrocompactOptions
packages/core/tests/
└── compaction.test.ts   NEW — estimateTokens; microcompact (stub old+large, keep recent, idempotent, preserve pairing)
packages/cli/src/index.ts MODIFY — pass compaction config (WUDAO_CONTEXT_WINDOW env, defaults); render "compacted" event
```

---

## Task 1: `compaction.ts` — estimate + microcompact

**Files:** Create `packages/core/src/compaction.ts`; Create `packages/core/tests/compaction.test.ts`.

- [ ] **Step 1: failing test `tests/compaction.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { estimateTokens, microcompact, COMPACTION_STUB_PREFIX } from "../src/compaction.js";
import type { AgentMessage } from "../src/types.js";

describe("estimateTokens", () => {
  it("is roughly chars/4 including tool schemas", () => {
    const tools = [{ name: "t", description: "abcd", parameters: { type: "object", properties: {} } }];
    const n = estimateTokens("sys", tools, [{ role: "user", content: "hi" }]);
    expect(n).toBeGreaterThan(0);
  });
  it("grows with message content", () => {
    const small = estimateTokens("s", [], [{ role: "user", content: "a" }]);
    const big = estimateTokens("s", [], [{ role: "user", content: "a".repeat(4000) }]);
    expect(big).toBeGreaterThan(small);
  });
});

describe("microcompact", () => {
  const big = "x".repeat(2000);
  const base: AgentMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "read_file", arguments: { path: "a" } }] },
    { role: "tool", toolCallId: "c0", name: "read_file", content: big },
  ];

  it("stubs an old, large tool result", () => {
    const out = microcompact(base, { keepRecent: 0, minChars: 1000 });
    const r = out[2];
    expect(r?.role).toBe("tool");
    if (r.role === "tool") {
      expect(r.content.startsWith(COMPACTION_STUB_PREFIX)).toBe(true);
      expect(r.content.length).toBeLessThan(big.length);
      expect(r.toolCallId).toBe("c0"); // pairing preserved
    }
  });

  it("keeps recent messages verbatim (within keepRecent)", () => {
    const out = microcompact(base, { keepRecent: 1, minChars: 1000 });
    expect(out[2]).toBe(base[2]); // the tool result is the last message → within keepRecent → untouched
  });

  it("does not stub small results", () => {
    const small: AgentMessage[] = [
      { role: "user", content: "go" },
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "t", arguments: {} }] },
      { role: "tool", toolCallId: "c1", name: "t", content: "tiny" },
    ];
    const out = microcompact(small, { keepRecent: 0, minChars: 1000 });
    expect(out[2]).toEqual(small[2]);
  });

  it("is idempotent (re-stubbing is a no-op)", () => {
    const once = microcompact(base, { keepRecent: 0, minChars: 1000 });
    const twice = microcompact(once, { keepRecent: 0, minChars: 1000 });
    expect(twice).toEqual(once);
  });

  it("preserves the matching tool_call (pairing intact)", () => {
    const out = microcompact(base, { keepRecent: 0, minChars: 1000 });
    const call = out[1];
    expect(call?.role).toBe("assistant");
    if (call.role === "assistant") expect(call.toolCalls?.[0]?.id).toBe("c0");
  });
});
```

- [ ] **Step 2: run → fails (module missing).**

- [ ] **Step 3: implement `src/compaction.ts`**

```ts
import type { AgentMessage, ToolResultMessage } from "./types.js";
import type { ModelToolDefinition } from "./tool.js";

export const COMPACTION_STUB_PREFIX = "[compacted";

export interface MicrocompactOptions {
  /** Don't stub the last N messages (the active working set). Default 6. */
  readonly keepRecent?: number;
  /** Only stub tool results longer than this many chars. Default 1000. */
  readonly minChars?: number;
}

/** Rough token estimate (~4 chars/token) for the full request payload. */
export function estimateTokens(
  systemPrompt: string,
  tools: readonly ModelToolDefinition[],
  messages: readonly AgentMessage[],
): number {
  const toolChars = tools.reduce((n, t) => n + JSON.stringify(t).length, 0);
  const msgChars = messages.reduce((n, m) => n + messageCharLength(m), 0);
  return Math.ceil((systemPrompt.length + toolChars + msgChars) / 4);
}

function messageCharLength(m: AgentMessage): number {
  let n = m.content.length;
  if (m.role === "assistant") {
    if (m.toolCalls) for (const tc of m.toolCalls) n += JSON.stringify(tc.arguments).length;
  } else if (m.role === "tool") {
    n += m.name.length;
  }
  return n;
}

/**
 * Replace OLD, LARGE tool_result content with a deterministic, frozen stub.
 * Pure + idempotent (already-stubbed results are skipped) + pairing-preserving.
 * Determinism is what keeps the prefix byte-identical across runs (and across --resume),
 * so the provider's prefix cache keeps hitting after the one cold post-compaction turn.
 */
export function microcompact(messages: readonly AgentMessage[], options: MicrocompactOptions = {}): AgentMessage[] {
  const keepRecent = options.keepRecent ?? 6;
  const minChars = options.minChars ?? 1000;
  const cutoff = messages.length - keepRecent; // indices < cutoff are candidates
  return messages.map((m, i) => {
    if (i >= cutoff) return m;
    if (m.role !== "tool") return m;
    if (m.content.length <= minChars) return m;
    if (m.content.startsWith(COMPACTION_STUB_PREFIX)) return m; // idempotent
    return stubResult(m);
  });
}

function stubResult(m: ToolResultMessage): ToolResultMessage {
  const preview = m.content.replace(/\s+/g, " ").trim().slice(0, 100);
  return { ...m, content: `${COMPACTION_STUB_PREFIX} tool_result ${m.toolCallId}: ${preview}…]` };
}
```

- [ ] **Step 4: run → passes.** `pnpm --filter @wudao-org/core exec tsc --noEmit` clean.

- [ ] **Step 5: commit** `feat(core): cache-friendly microcompaction (estimateTokens + microcompact) (M7)`.

---

## Task 2: Loop integration — trigger + `compacted` event

**Files:** Modify `packages/core/src/loop.ts`; Modify `packages/core/src/index.ts` (barrel); Add a case to `packages/core/tests/loop.test.ts`.

**Interfaces:**
- `LoopOptions` gains `compaction?: { contextWindowTokens?: number; reserveTokens?: number; keepRecent?: number; minChars?: number }` (defaults: 64000 / 16384 / 6 / 1000).
- New `LoopEvent` variant: `{ type: "compacted"; turn: number }`.
- Exports added: `estimateTokens`, `microcompact`, `MicrocompactOptions`.

- [ ] **Step 1: modify `loop.ts`**
  - Import: `import { estimateTokens, microcompact } from "./compaction.js";`
  - Extend `LoopOptions` with the `compaction` field above.
  - Add the `compacted` variant to the `LoopEvent` union.
  - In the per-turn body, BEFORE the model call (after you compute the tool definitions, before `generate`/`stream`), insert:
  ```ts
  if (options.compaction) {
    const cw = options.compaction.contextWindowTokens ?? 64000;
    const reserve = options.compaction.reserveTokens ?? 16384;
    const toolDefs = state.tools.map(toModelToolDefinition);
    const before = estimateTokens(state.systemPrompt, toolDefs, state.messages);
    if (before > cw - reserve) {
      const compacted = microcompact(state.messages, options.compaction);
      const after = estimateTokens(state.systemPrompt, toolDefs, compacted);
      // Only apply + log when microcompact actually shrank the context. If it can't
      // (no large old tool results left — the Tier-2 case), don't re-log every turn;
      // the request may still be long and surface as a provider error.
      if (after < before) {
        state.messages = compacted;
        yield { type: "compacted", turn };
      }
    }
  }
  ```
  (If the existing code already computes `toolDefs` for the model input, reuse it rather than recomputing — just hoist it above this block.)

- [ ] **Step 2: barrel `src/index.ts`** — add:
  ```ts
  export { estimateTokens, microcompact, COMPACTION_STUB_PREFIX } from "./compaction.js";
  export type { MicrocompactOptions } from "./compaction.js";
  ```

- [ ] **Step 3: add a loop test** (forces compaction with a tiny window):
  ```ts
  it("microcompacts large old tool results when over the token threshold", async () => {
    const big = "x".repeat(2000);
    const model = createScriptedModel([
      { role: "assistant", content: "done" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [
        { role: "user", content: "go" },
        { role: "assistant", content: "", toolCalls: [{ id: "c0", name: "read_file", arguments: { path: "big" } }] },
        { role: "tool", toolCallId: "c0", name: "read_file", content: big },
      ],
      tools: [],
      status: "idle" as const,
    };
    const { events } = await drain(runAgentLoop(state, model, { maxTurns: 3, compaction: { contextWindowTokens: 200, reserveTokens: 0, keepRecent: 0 } }));
    expect(events.some((e) => e.type === "compacted")).toBe(true);
    const stubbed = state.messages.find((m) => m.role === "tool" && m.toolCallId === "c0");
    expect(stubbed?.content.startsWith("[compacted")).toBe(true);
    expect(stubbed?.content.length).toBeLessThan(big.length);
  });
  ```

- [ ] **Step 4: run core tests (+1) + tsc clean.**

- [ ] **Step 5: commit** `feat(core): loop triggers microcompaction before the model call (M7)`.

---

## Task 3: CLI — compaction config + render the `compacted` event

**Files:** Modify `packages/cli/src/index.ts`.

- [ ] **Step 1:** In `runReal`, build compaction options from env (with sane defaults) and pass to `runAgentLoop`:
  ```ts
  const contextWindowTokens = Number(process.env.WUDAO_CONTEXT_WINDOW ?? "64000") || 64000;
  // ... in the runAgentLoop options, add:
  compaction: { contextWindowTokens, reserveTokens: 16384 },
  ```
- [ ] **Step 2:** In the event loop, render the new event (at `info`+):
  ```ts
  } else if (event.type === "compacted" && ge("info")) {
    process.stdout.write(`♻️ compacted context\n`);
  }
  ```
- [ ] **Step 3:** `pnpm build && pnpm test` from root green; `pnpm --filter @wudao/cli exec tsc --noEmit` clean.
- [ ] **Step 4:** commit `feat(cli): wire compaction config (WUDAO_CONTEXT_WINDOW) + render compacted event (M7)`.

---

## Self-Review

**1. Spec coverage:** estimate + microcompact + tests (T1); loop trigger + compacted event + test (T2); CLI config + render (T3). ✓
**2. Placeholder scan:** all code blocks complete; every run step has expected output. ✓
**3. Type consistency:** `AgentMessage`/`ToolResultMessage` from types.ts; `ModelToolDefinition` from tool.ts; `LoopOptions.compaction` shape used identically in loop + CLI; `compacted` LoopEvent variant consistent. ✓

**Cache-correctness checklist (the whole point):**
- Stub is a pure function of original content → reproducible across runs/resume → prefix byte-identical → cache re-hits after one cold turn.
- Idempotent → a stub is never re-stubbed → no repeat bust.
- Pairing preserved (tool_call + stubbed result stay together) → no lost-result loops.
- Static prefix (sys + tools) untouched → always cached.
- No sliding window / truncation.

**Explicitly out of scope (v1.1):** Tier-2 LLM summarization of message spans (needs a "frozen summary + do-not-resummarize marker" persisted to the transcript to stay cache-stable, since LLM output isn't reproducible).
