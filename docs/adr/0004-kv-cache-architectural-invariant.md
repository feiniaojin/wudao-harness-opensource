# ADR 0004: Prefix-cache byte stability is an architectural invariant

Date: 2026-08-15 (M24) · Status: accepted · Sources: docs/research/04–05, M24 spec

## Context

The deepseek-harness study (research/05) showed prefix-cache hit rate is the
dominant cost lever for long agent runs — and that a runtime which does not
structurally guarantee byte stability ends up retrofitting it: runtime
companions that rebuild and diff every request, e2e gates demanding positive
cache-read tokens, institutional README rules.

## Decision

Make the theorem structural instead: one canonical serializer
(`serializePrompt` — fixed key order, stable header); request N is a byte
prefix of request N+1 except at priced, announced changes. The system prompt
is computed once per run with dynamic content at the absolute tail; the tools
array grows at most once per run (`load_tools`); history is append-only;
compaction's summary call replays the warm prefix instead of evading it.
Pinned by byte-prefix assertions (det-06) and a positive cache-hit gate.

## Consequences

- Cache economics are measurable (usage split hit/miss, `cache N%` in the TUI)
  and regressions are loud, not silent.
- Every feature that would shift bytes pays a design tax up front: tail
  placement, stable ordering, "grows once" rules. That tax is the point.
- Without the pins the invariant would erode silently — det-06/15/16/26 are
  load-bearing (see ADR 0008).
