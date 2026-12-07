# M3 Lifecycle Hooks + Reasoning Display — Design Spec

> Date: 2026-08-14. Status: approved (user said "1、2 … go"). Two features, one milestone.

## Feature A — M3 Lifecycle Hooks

The loop already has one interceptor (`canUseTool`, the permission gate) and one observation channel (`LoopEvent` stream). **Hooks are the interception layer** — user-supplied callbacks that can observe AND modify/block at lifecycle points.

### Hook points (v1)

```ts
export interface AgentHooks {
  /** Run started. May mutate state (e.g. inject context). */
  onRunStart?(state: AgentState): void | Promise<void>;
  /** Run about to finish with a final answer. Return {block, reason} to force continuation. */
  onRunStop?(state: AgentState): "allow" | { block: true; reason: string } | Promise<"allow" | { block: true; reason: string }>;
  /** A prompt was submitted. Return a string to REWRITE it; {block} to reject it. */
  onPromptSubmit?(prompt: string): string | { block: true; reason: string } | Promise<string | { block: true; reason: string }>;
  /** Before/after compaction (either tier). */
  onPreCompact?(messages: readonly AgentMessage[]): void | Promise<void>;
  onPostCompact?(messages: readonly AgentMessage[]): void | Promise<void>;
}
```

`LoopOptions` gains `hooks?: AgentHooks`. Semantics:
- **onRunStop block** (the Claude Code "Stop hook" pattern): when the model produces a final answer but the hook blocks, the loop injects the `reason` as a user message and CONTINUES (bounded by maxTurns) — the model gets another chance to finish properly.
- **onPromptSubmit**: rewrite (sanitize/inject) or block a prompt before it enters the conversation.
- All hooks are awaited; a THROWING hook must not crash the loop (fail-open for observers: catch, log via the existing error isolation; for onRunStop/onPromptSubmit a throw degrades to "allow"/original prompt).
- `canUseTool` remains the tool gate (unchanged) — hooks are the general lifecycle layer.

### What this enables
External integrations without forking the loop: auto-context-injection (onRunStart), quality gates (onRunStop: "tests not run — keep going"), prompt hygiene (onPromptSubmit), compaction telemetry (pre/post).

## Feature B — Reasoning Display

DeepSeek-class models return `reasoning_content` (the thinking) alongside `content`. Today the provider accepts but drops it. Surface it:

1. **Core types (additive):** `AssistantMessage.reasoning?: string`; `ModelStreamEvent` gains `{ type: "reasoning_delta"; text: string }`; `LoopEvent` gains `{ type: "reasoning_delta"; turn: number; text: string }`.
2. **Provider:** non-streaming — `message.reasoning_content` → `assistant.reasoning`. Streaming — `delta.reasoning_content` chunks → `reasoning_delta` yields + accumulate into the final `done` message's `reasoning`.
3. **CLI:** render `reasoning_delta` distinctly — dim ANSI (`\x1b[2m…\x1b[0m`) so thinking is visible but visually secondary to the answer. Renders at info+ (this IS the feature; not hidden behind debug).
4. **Cache/protocol note:** `reasoning` is NEVER sent back to the provider (toOpenAIMessage ignores it) — matches the DeepSeek guidance (reasoning is per-response; replaying it is optional and we omit it).

## Out of scope (deferred)
- Hook registration from files/config (hooks are a library API for now; CLI does not consume them yet).
- reasoning replay on tool-call turns; per-turn reasoning budgets.
- Colored/multi-line thinking blocks (plain dim text v1).
