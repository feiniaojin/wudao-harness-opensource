# wudao-harness M3+Reasoning — Hooks + Reasoning Display Plan

> Spec: `docs/superpowers/specs/2026-08-14-m3-hooks-and-reasoning-design.md`

**Goal:** (A) lifecycle hooks (`AgentHooks` on LoopOptions: onRunStart/onRunStop/onPromptSubmit/onPreCompact/onPostCompact); (B) surface DeepSeek's `reasoning_content` end-to-end (AssistantMessage.reasoning + reasoning_delta stream/loop events + dim CLI rendering).

## Global Constraints

- `"type":"module"`, strict TS, NodeNext, `noUncheckedIndexedAccess`, `isolatedModules`. `.js` imports, type-only `import type`.
- `@wudao-org/core` zero-runtime-dep, imports no provider. Conventional Commits. Work ONLY inside `wudao-harness/`.
- Hooks must never crash the loop (try/catch each call; observer hooks degrade silently; onRunStop/onPromptSubmit throws → "allow"/original).
- `reasoning` never sent back to the provider.

---

## Task 1: Core — AgentHooks + loop integration + tests

**Files:** Modify `packages/core/src/loop.ts`; Modify `packages/core/src/index.ts`; Modify `packages/core/tests/loop.test.ts`.

- [ ] **Step 1: types + integration in `loop.ts`**

```ts
import type { AgentState } from "./state.js";
import type { AgentMessage } from "./types.js";

export interface AgentHooks {
  onRunStart?(state: AgentState): void | Promise<void>;
  onRunStop?(state: AgentState): "allow" | { block: true; reason: string } | Promise<"allow" | { block: true; reason: string }>;
  onPromptSubmit?(prompt: string): string | { block: true; reason: string } | Promise<string | { block: true; reason: string }>;
  onPreCompact?(messages: readonly AgentMessage[]): void | Promise<void>;
  onPostCompact?(messages: readonly AgentMessage[]): void | Promise<void>;
}
```
Add `hooks?: AgentHooks` to `LoopOptions`. In `runAgentLoop`:

1. At the very start (before the turn loop): `await safeCall(() => options.hooks?.onRunStart?.(state));`
2. onPromptSubmit — the loop receives the conversation via `state.messages`; the LAST user message is the current prompt. BEFORE the first model call, apply it once:
```ts
// Prompt gate: rewrite or block the current prompt (the trailing user message).
{
  const last = state.messages.at(-1);
  if (last?.role === "user") {
    let decision: string | { block: true; reason: string } = last.content;
    try { decision = (await options.hooks?.onPromptSubmit?.(last.content)) ?? last.content; } catch { decision = last.content; }
    if (typeof decision === "string" && decision !== last.content) {
      state.messages[state.messages.length - 1] = { role: "user", content: decision };
    } else if (typeof decision === "object" && decision.block) {
      state.messages[state.messages.length - 1] = { role: "user", content: `[prompt blocked] ${decision.reason}` };
    }
  }
}
```
3. Compaction hooks: inside the existing compaction block, call `onPreCompact(state.messages)` before microcompact/tier2 and `onPostCompact(state.messages)` after a compaction applied (both wrapped in try/catch ignore).
4. Stop hook — where the loop currently does `if (toolCalls.length === 0) return { reason: "completed", finalMessage: assistant };`, change to:
```ts
if (toolCalls.length === 0) {
  let stopDecision: "allow" | { block: true; reason: string } = "allow";
  try { stopDecision = (await options.hooks?.onRunStop?.(state)) ?? "allow"; } catch { stopDecision = "allow"; }
  if (typeof stopDecision === "object" && stopDecision.block && turn + 1 < maxTurns) {
    state.messages.push({ role: "user", content: `[stop blocked] ${stopDecision.reason}` });
    continue;
  }
  return { reason: "completed", finalMessage: assistant };
}
```
5. Helper:
```ts
async function safeCall(fn: () => unknown): Promise<void> {
  try { await fn(); } catch { /* observer hooks must not crash the loop */ }
}
```
Note: the stop-block `continue` needs the loop structured as `for (let turn = 0; turn < maxTurns; turn += 1)` — `continue` increments turn, correct. The prompt gate must NOT re-fire on the stop-block continuation — it only runs once before the loop body's first iteration (place it before the `for` statement).

- [ ] **Step 2: barrel** — `export type { AgentHooks } from "./loop.js";`

- [ ] **Step 3: tests (add to loop.test.ts)**

```ts
it("hooks: onRunStart fires; onPromptSubmit rewrites the prompt", async () => {
  const events: string[] = [];
  const model = createScriptedModel([{ role: "assistant", content: "ok" }]);
  const state = { systemPrompt: "s", messages: [{ role: "user", content: "original" }], tools: [], status: "idle" as const };
  await drain(runAgentLoop(state, model, { maxTurns: 3, hooks: {
    onRunStart: () => { events.push("start"); },
    onPromptSubmit: (p) => { events.push(`prompt:${p}`); return "rewritten"; },
  } }));
  expect(events).toContain("start");
  expect(events).toContain("prompt:original");
  expect(state.messages[0]?.content).toBe("rewritten");
});

it("hooks: onRunStop block forces continuation, then allow completes", async () => {
  const model = createScriptedModel([
    { role: "assistant", content: "first" },
    { role: "assistant", content: "second" },
  ]);
  const state = { systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [], status: "idle" as const };
  let calls = 0;
  const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 5, hooks: {
    onRunStop: () => { calls += 1; return calls === 1 ? { block: true, reason: "not done" } : "allow"; },
  } }));
  expect(calls).toBe(2);
  expect(terminal.reason).toBe("completed");
  expect(terminal.finalMessage?.content).toBe("second");
  // the blocked stop injected a user message
  expect(state.messages.some((m) => m.role === "user" && m.content.includes("[stop blocked]"))).toBe(true);
});

it("hooks: a throwing hook does not crash the loop", async () => {
  const model = createScriptedModel([{ role: "assistant", content: "ok" }]);
  const state = { systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [], status: "idle" as const };
  const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 3, hooks: {
    onRunStart: () => { throw new Error("boom"); },
    onRunStop: () => { throw new Error("boom2"); },
  } }));
  expect(terminal.reason).toBe("completed");
});
```

- [ ] **Step 4:** run → pass; tsc clean; commit `feat(core): lifecycle hooks (onRunStart/onRunStop/onPromptSubmit/onPreCompact/onPostCompact) (M3)`.

---

## Task 2: Core+Provider — surface reasoning_content

**Files:** Modify `packages/core/src/types.ts`, `src/model-client.ts`, `src/loop.ts`, `src/index.ts`; Modify `packages/providers/src/openai-compatible.ts`; tests in both packages.

- [ ] **Step 1: core types.**
  - `types.ts`: `AssistantMessage` gains `readonly reasoning?: string`.
  - `model-client.ts`: `ModelStreamEvent` gains `| { type: "reasoning_delta"; text: string }`.
  - `loop.ts`: `LoopEvent` gains `| { type: "reasoning_delta"; turn: number; text: string }`. In the stream path, forward: `if (ev.type === "reasoning_delta") yield { type: "reasoning_delta", turn, text: ev.text };`
  - barrel: no new exports needed (types already exported).

- [ ] **Step 2: provider.** In `generate`: `reasoning: message.reasoning_content` on the returned AssistantMessage (ChatCompletionResponse.message already types `reasoning_content?: string`). In `stream`: accumulate `let reasoning = "";` — on `delta.reasoning_content`: `reasoning += delta.reasoning_content; yield { type: "reasoning_delta", text: delta.reasoning_content };` — and include `reasoning: reasoning || undefined` on the final done message. (toOpenAIMessage unchanged — reasoning never sent back.)

- [ ] **Step 3: tests.**
  - Provider generate: mock response includes `reasoning_content: "thinking..."` → `msg.reasoning === "thinking..."`.
  - Provider stream: SSE chunks with `delta.reasoning_content` → reasoning_delta events collected + done.message.reasoning accumulated.
  - Core loop: streaming model yields a reasoning_delta before text → loop event `reasoning_delta` present with the text.

- [ ] **Step 4:** run all → pass; tsc clean; commit `feat: surface reasoning_content end-to-end (reasoning_delta events + AssistantMessage.reasoning)`.

---

## Task 3: CLI — render reasoning (dim)

**Files:** Modify `packages/cli/src/index.ts` and `packages/cli/src/repl.ts`.

- [ ] In both event loops, handle the new event BEFORE assistant_delta:
```ts
if (event.type === "reasoning_delta") {
  if (ge("info")) process.stdout.write(`\x1b[2m${event.text}\x1b[0m`);
}
```
(dim ANSI; no newline — thinking flows inline, dimmed, before the answer).
- [ ] `pnpm build && pnpm test` green; tsc clean; commit `feat(cli): render reasoning deltas dimmed`.

---

## Self-Review

1. Coverage: 5 hooks + loop semantics (rewrite/block/stop-block/throw-safe) + tests (T1); reasoning end-to-end types/provider/loop + tests (T2); dim CLI render (T3). ✓
2. Hooks throw-safe; stop-block bounded by maxTurns; prompt gate runs once (not on stop-block continuation). ✓
3. reasoning never serialized back to the provider. ✓
