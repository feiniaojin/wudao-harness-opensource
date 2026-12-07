# wudao-harness M4 Tier-2 — LLM Summary Compaction Plan

> Spec: `docs/superpowers/specs/2026-08-14-m4-tier2-compaction-design.md`

**Goal:** When microcompact (M7) can't get under the token threshold (text-heavy history), summarize the oldest span via an LLM call into ONE frozen, persisted `[compacted summary]` message — cache-safe across resumes.

## Global Constraints

- `"type":"module"`, strict TS, NodeNext, `noUncheckedIndexedAccess`, `isolatedModules`. `.js` imports, type-only `import type`.
- `@wudao-org/core` zero-runtime-dep, imports no provider. Conventional Commits. Work ONLY inside `wudao-harness/`.

---

## Task 1: core `compaction.ts` — summarizeSpan + tier2Compact + applySummaryMarkers

**Files:** Modify `packages/core/src/compaction.ts`; Modify `packages/core/src/index.ts`; Modify `packages/core/tests/compaction.test.ts`.

- [ ] **Step 1: add to `src/compaction.ts`**

```ts
import type { ModelClient } from "./model-client.js";
import type { AgentMessage } from "./types.js";

export const SUMMARY_MARKER = "[compacted summary]";

export interface Tier2Options {
  readonly keepRecent?: number; // default 6
}

/** Ask the model to summarize a span of messages into a short text. */
export async function summarizeSpan(messages: readonly AgentMessage[], model: ModelClient): Promise<string> {
  const transcript = messages
    .map((m) => `${m.role}: ${m.content}`)
    .join("\n")
    .slice(0, 24000); // cap the summarizer input
  const response = await model.generate({
    systemPrompt: "You are a summarizer. Produce a concise summary (max 300 words) preserving key facts, decisions, file paths, and open tasks.",
    messages: [{ role: "user", content: `Summarize this conversation history for continuation:\n\n${transcript}` }],
    tools: [],
  });
  return response.content.trim() || "(empty summary)";
}

/** Replace the compactable span with one frozen summary message. Returns null if nothing to compact. */
export async function tier2Compact(
  messages: readonly AgentMessage[],
  model: ModelClient,
  options: Tier2Options = {},
): Promise<{ messages: AgentMessage[]; summaryMessage: AgentMessage } | null> {
  const keepRecent = options.keepRecent ?? 6;
  const cutoff = messages.length - keepRecent;
  if (cutoff <= 0) return null;
  const span = messages.slice(0, cutoff);
  const compactable = span.some((m) => !m.content.startsWith(SUMMARY_MARKER));
  if (!compactable) return null;
  const summary = await summarizeSpan(span, model);
  const summaryMessage: AgentMessage = { role: "user", content: `${SUMMARY_MARKER} ${summary}` };
  return { messages: [summaryMessage, ...messages.slice(cutoff)], summaryMessage };
}

/** Pure: on load, reset history at each summary marker (append-only-friendly checkpoint). */
export function applySummaryMarkers(messages: readonly AgentMessage[]): AgentMessage[] {
  let out: AgentMessage[] = [];
  for (const m of messages) {
    if (m.content.startsWith(SUMMARY_MARKER)) out = [m];
    else out.push(m);
  }
  return out;
}
```
(Keep ALL existing M7 code in the file unchanged — these are additions. Adjust imports as needed: `AgentMessage` may already be imported.)

- [ ] **Step 2: barrel** — add `SUMMARY_MARKER`, `summarizeSpan`, `tier2Compact`, `applySummaryMarkers`, and `Tier2Options` to the existing compaction exports.

- [ ] **Step 3: tests (add to `tests/compaction.test.ts`)**

```ts
import { summarizeSpan, tier2Compact, applySummaryMarkers, SUMMARY_MARKER } from "../src/compaction.js";
import { createScriptedModel } from "../src/model-client.js";

describe("tier2Compact", () => {
  const big = "x".repeat(2000);
  const base: AgentMessage[] = [
    { role: "user", content: "task 1 " + big },
    { role: "assistant", content: "answer 1 " + big },
    { role: "user", content: "task 2" },
  ];
  it("summarizes the old span into one frozen message, keeps recent", async () => {
    const model = createScriptedModel([{ role: "assistant", content: "SUMMARY-TEXT" }]);
    const result = await tier2Compact(base, model, { keepRecent: 1 });
    expect(result).not.toBeNull();
    expect(result!.messages[0]?.content).toBe(`${SUMMARY_MARKER} SUMMARY-TEXT`);
    expect(result!.messages[1]?.content).toBe("task 2");
    expect(result!.messages).toHaveLength(2);
    expect(result!.summaryMessage.content).toContain("SUMMARY-TEXT");
  });
  it("returns null when nothing compactable (all summarized)", async () => {
    const model = createScriptedModel([]);
    const all: AgentMessage[] = [{ role: "user", content: `${SUMMARY_MARKER} old` }, { role: "user", content: "new" }];
    expect(await tier2Compact(all, model, { keepRecent: 1 })).toBeNull();
  });
  it("returns null when everything is within keepRecent", async () => {
    const model = createScriptedModel([]);
    expect(await tier2Compact([{ role: "user", content: "only" }], model, { keepRecent: 6 })).toBeNull();
  });
});

describe("applySummaryMarkers", () => {
  it("resets history at a marker", () => {
    const msgs: AgentMessage[] = [
      { role: "user", content: "old1" },
      { role: "assistant", content: "old2" },
      { role: "user", content: `${SUMMARY_MARKER} s1` },
      { role: "user", content: "new1" },
    ];
    expect(applySummaryMarkers(msgs).map((m) => m.content)).toEqual([`${SUMMARY_MARKER} s1`, "new1"]);
  });
  it("chains: a later marker supersedes", () => {
    const msgs: AgentMessage[] = [
      { role: "user", content: "old" },
      { role: "user", content: `${SUMMARY_MARKER} s1` },
      { role: "user", content: "mid" },
      { role: "user", content: `${SUMMARY_MARKER} s2` },
      { role: "user", content: "new" },
    ];
    expect(applySummaryMarkers(msgs).map((m) => m.content)).toEqual([`${SUMMARY_MARKER} s2`, "new"]);
  });
  it("no markers → unchanged", () => {
    const msgs: AgentMessage[] = [{ role: "user", content: "a" }, { role: "assistant", content: "b" }];
    expect(applySummaryMarkers(msgs)).toEqual(msgs);
  });
});
```

- [ ] **Step 4:** run → pass; tsc clean; commit `feat(core): tier-2 LLM summary compaction (summarizeSpan/tier2Compact/applySummaryMarkers) (M4)`.

---

## Task 2: loop — tier-2 trigger + event carries the summary message

**Files:** Modify `packages/core/src/loop.ts`; add a case to `packages/core/tests/loop.test.ts`.

- [ ] **Step 1:** in the loop's existing compaction block, after the microcompact branch (`if (after < before) {...}`), add an `else` that runs tier-2 when still over:

```ts
if (options.compaction) {
  const cw = options.compaction.contextWindowTokens ?? 64000;
  const reserve = options.compaction.reserveTokens ?? 16384;
  const toolDefs = state.tools.map(toModelToolDefinition);
  const before = estimateTokens(state.systemPrompt, toolDefs, state.messages);
  if (before > cw - reserve) {
    const compacted = microcompact(state.messages, options.compaction);
    const after = estimateTokens(state.systemPrompt, toolDefs, compacted);
    if (after < before) {
      state.messages = compacted;
      yield { type: "compacted", turn };
    } else {
      // microcompact exhausted → tier-2 LLM summary
      const t2 = await tier2Compact(state.messages, model, { keepRecent: options.compaction.keepRecent ?? 6 });
      if (t2) {
        state.messages = t2.messages;
        yield { type: "compacted", turn, summaryMessage: t2.summaryMessage };
      }
    }
  }
}
```
Import `tier2Compact` from `./compaction.js`. Extend the `compacted` LoopEvent variant to `{ type: "compacted"; turn: number; summaryMessage?: AgentMessage }` (additive — import `AgentMessage` type if not already).

- [ ] **Step 2: loop test** — force tier-2 (tiny window + text-heavy history, no tool results so microcompact can't shrink):

```ts
it("falls back to tier-2 LLM summary when microcompact can't shrink", async () => {
  const big = "y".repeat(1500);
  const model = createScriptedModel([
    { role: "assistant", content: "T2-SUMMARY" },          // consumed by tier2Compact's summarizer call
    { role: "assistant", content: "final answer" },        // the real turn response
  ]);
  const state = {
    systemPrompt: "s",
    messages: [
      { role: "user", content: big },
      { role: "assistant", content: big },
      { role: "user", content: "go" },
    ],
    tools: [],
    status: "idle" as const,
  };
  const { events } = await drain(runAgentLoop(state, model, { maxTurns: 2, compaction: { contextWindowTokens: 300, reserveTokens: 0, keepRecent: 1 } }));
  const compacted = events.find((e) => e.type === "compacted") as Extract<LoopEvent, { type: "compacted" }> | undefined;
  expect(compacted?.summaryMessage?.content).toContain("T2-SUMMARY");
  expect(state.messages[0]?.content).toContain("T2-SUMMARY");
});
```

- [ ] **Step 3:** run → pass; tsc clean; commit `feat(core): loop tier-2 fallback + compacted event carries summary (M4)`.

---

## Task 3: CLI — persist the marker + apply on load + render

**Files:** Modify `packages/cli/src/index.ts` (both runReal and repl.ts paths — do the same in both, or in shared code if a seam exists).

- [ ] **Step 1:**
  - Import `applySummaryMarkers`, `SUMMARY_MARKER`, and `type AgentMessage` from `@wudao-org/core`.
  - Where history is loaded (the `--resume`/`--continue` path and the REPL's buildTools-adjacent state setup), wrap: `history = applySummaryMarkers(await store.load(sessionId))`.
  - In the event loop (both one-shot and REPL), handle the tier-2 signal: on `event.type === "compacted"`, if `event.summaryMessage`, `await store.append(sessionId, event.summaryMessage)` (persist the frozen marker immediately), then print `♻️ compacted context (summarized)` instead of the plain line when a summaryMessage is present.

- [ ] **Step 2:** `pnpm build && pnpm test` green; tsc clean.
- [ ] **Step 3:** commit `feat(cli): persist tier-2 summary markers + apply on load (M4)`.

---

## Self-Review

1. Spec coverage: summarizeSpan/tier2Compact/applySummaryMarkers (T1); loop trigger + event (T2); CLI persist + apply (T3). ✓
2. Cache-safety: summary persisted once via the marker append; `applySummaryMarkers` reproduces identical bytes on load → prefix stable. ✓
3. No placeholders; types consistent (`AgentMessage` round-trips; event variant additive). ✓
