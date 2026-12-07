# M4 Tier-2 Compaction (LLM Summary) — Design Spec

> Date: 2026-08-14. Status: approved (user said "go"). Extends M7 (Tier-1 microcompact).

## Problem

M7 microcompact only stubs old large **tool results**. A text-heavy conversation (long assistant answers, many small messages) can still exceed the window with nothing for microcompact to shrink. Today that surfaces as a provider error.

## Design

**Tier-2 = LLM summarization of the oldest message span, with a persisted frozen summary.**

Trigger: after microcompact runs, if the estimate is still over `contextWindow − reserve`.

Mechanics:
1. Find the compactable span: messages before the `keepRecent` window, excluding already-summarized messages (content starting with the summary marker) and already-stubbed tool results.
2. Call `model.generate()` ONCE with a summarization prompt over that span → summary text. (Same ModelClient; consumes one model call.)
3. Replace the span with ONE user-role message: `[compacted summary] <summary text>`. This message is the **frozen summary** — persisted to the session, never regenerated.
4. The loop emits `compacted` (new field `summaryMessage?`) so the CLI can persist the marker.
5. The CLI, on a tier-2 `compacted` event, appends the summary message to the session store **immediately** (append-only friendly).
6. On session load, `applySummaryMarkers(messages)` scans and **resets history at each marker**: everything before a `[compacted summary]` message is dropped, the marker message is kept. Multiple markers chain naturally (each supersedes the prior history).

## Why this is cache-safe

- The summary is produced once and **persisted**; it is never regenerated (LLM output isn't reproducible, so we don't try). On `--resume`, `applySummaryMarkers` reproduces the exact same byte sequence from the stored marker → prefix byte-stable → the provider prefix cache re-warms.
- Cost: one cold turn at each compaction (unavoidable when the prefix changes), then stable.
- Static prefix (sys + tools) never changes → always cached.

## Interfaces

- `SUMMARY_MARKER = "[compacted summary]"`.
- `summarizeSpan(messages, model): Promise<string>` — builds the summarization prompt, calls generate, returns summary text.
- `tier2Compact(messages, model, options): Promise<{ messages: AgentMessage[]; summaryMessage: AgentMessage } | null>` — null when there's nothing compactable (span empty / all already summarized).
- `applySummaryMarkers(messages): AgentMessage[]` — pure; resets history at each marker.
- `compacted` LoopEvent gains `summaryMessage?: AgentMessage` (tier-2 only).

## Out of scope

- Summarizing tool-call/result pairs separately (they're summarized in-place as part of the span; pairing lost in the summary is acceptable — the summary replaces the whole span).
- Bounded summary length enforcement (prompt asks for ≤300 words; trust the model for v1).
