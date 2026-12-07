# Agent Note: Warm-replay compaction summaries

Status: implemented

## Problem

Context compaction needs a summary of the span it removes, and the obvious
implementation — build a short standalone request ("summarize this
conversation: …") — sends the summarizer in cold: a fresh prefix the provider
has never cached, priced at full miss tokens, on top of the tokens the run
is about to spend re-warming its own post-compaction context. Compaction is
triggered precisely when the session is longest, so the naive summary call
is maximally expensive exactly when the run can least afford it.

## Decision

The tier-2 summary call is a **byte-level warm replay** (M24 §4,
[packages/core/src/compaction.ts](../../../packages/core/src/compaction.ts)):
`summarizeSpan` does not construct an independent request. It replays the
parent conversation's system prompt, its full tool definitions, and the
messages of the span being compacted — byte-identical to the prefix the
provider already has cached — and appends the summarize instruction as a
single trailing user message. The span being summarized is a prefix of the
last real request, so the summary call's input is a byte prefix of that
request: the summarizer reads the whole context at near-zero marginal prompt
cost, because almost every token is a cache hit.

The surrounding compaction economics keep the replay honest: the trigger
threshold is 0.8 × context window (not window minus a fixed reserve), fired
off real usage when the run has one (`max(estimate, lastPromptTokens)`), and
timed at turn boundaries — "approaching" trips wait for the turn to end
rather than wasting the current turn's suffix; only hard overflow compacts
immediately. The summary input cap truncates at the replay *tail*, never the
head, so the prefix property survives truncation. The post-compaction turn
is annotated `cold turn expected` so the
[attribution machinery](../architecture/2026-08-15-prefix-cache-byte-stability-invariant.md)
doesn't cry wolf about the one break compaction is allowed to cause.

## Alternatives considered

**A standalone short summary request (the obvious implementation).** Simple,
and pays a full cold prefix every compaction. Rejected once the prefix
theorem existed: the bytes were already warm; not reusing them is a pure
waste the invariant makes visible.

**Map-reduce chunked summarization.** Bounded per-call cost, but chunking
reorders and repackages content, breaks the byte-prefix property of every
chunk boundary, and loses cross-chunk coherence for dialogue-style tool
history.

**No summary at all — hard truncation of the oldest messages.** Cheapest and
fully prefix-stable, but silently discards task state the model still needs;
M24's requirement was that compaction *preserve* working context, not merely
shrink it.

**Replaying through the main loop instead of a dedicated summary call.**
Would entangle summarization with tool availability and loop state; the
summary is a read-only projection, and keeping it a separate ModelInput
construction keeps the loop's turn accounting clean.

## Consequences

- Compaction's marginal prompt cost is dominated by cache hits, so the
  threshold can be data-driven (real usage) without a cost explosion.
- The summary call's shape is pinned by tests asserting its input is a byte
  prefix of the parent request — a second, colder construction would fail
  them.
- The 24k summary input cap truncates the tail only; very long spans
  summarize their most recent portion, which is the correct bias for agent
  transcripts anyway.
- Every future compaction tier must state how it treats the warm prefix;
  evading the replay is a priced decision, not an implementation detail.
