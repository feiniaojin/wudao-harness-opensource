# Agent Note: Prefix-cache byte stability is an architectural invariant

Status: implemented

## Problem

Domestic reasoning models (DeepSeek, GLM, Qwen, Wudao) price long agent runs
almost entirely through the prompt prefix: a cache hit costs a fraction of a
cache miss, and a run that re-sends its whole history cold every turn pays
multiples. The prefix cache only hits when request N is a byte-level prefix
of request N+1 — any reordering, reformatting, or mid-prefix mutation
silently re-prices the entire conversation. A runtime that treats this as an
optimization detail discovers the problem late, as a cost line, with no
structural point to fix it at.

## Decision

Cache hits are an **architecture invariant** (M24), not a tuning outcome:
[ADR 0004](../../../docs/adr/0004-kv-cache-architectural-invariant.md) owns
the full statement. The runtime guarantees it structurally — one canonical
serializer (`serializePrompt`, fixed key order, stable header) so that
request N is a byte prefix of request N+1 except at priced, announced
changes; the system prompt is computed once per run with dynamic content at
the absolute tail; the tools array grows at most once per run; history is
append-only; compaction's summary call
[replays the warm prefix](../feature/2026-08-15-warm-replay-compaction-summaries.md)
instead of evading it.

The invariant is pinned by deterministic gates, not convention:
[det-06](../../../packages/evals/src/suites/deterministic.ts) asserts serialized byte-prefix
continuity across tool, plain, and compaction turns; det-15 (skills shift
tail bytes only), det-16 (format shapes), and det-26 (zero-plugin prompt) pin
the specific surfaces that would otherwise drift; the live cache-hit gate
(det-12) asserts ≥80% hit from turn 3 on a real tool-chain session. Usage is
measured, not assumed: the provider reports
`prompt_cache_hit_tokens`/`cached_tokens` (mutually-exclusive merge), the
loop emits a `usage` event, and the TUI shows `cache N%` per session.

Any feature that would rewrite history or shift mid-prefix bytes must declare
its cache cost and its compensation in the same change (the PR template's
Cache-impact / Cache-guard checkboxes,
[CONTRIBUTING.md](../../../CONTRIBUTING.md)).

## Alternatives considered

**Enforcement by companion machinery (the deepseek-harness route).** Their
pluginized substrate cannot structurally guarantee byte stability, so a
runtime companion rebuilds every request from the session log and diffs it,
an e2e gate demands positive cache-read tokens, and per-package READMEs must
carry a "KV Cache effect" section
([research/05](../../../docs/research/05-kv-cache-integration.md)). That is
what retrofitting looks like: eternal vigilance instead of structure. We
paid kernel attention up front instead — see the
[trust-laddered kernel note](2026-08-16-trust-laddered-hybrid-kernel.md).

**Explicit `cache_control` breakpoints (Anthropic-style).** OpenAI-compatible
endpoints have no such semantics; DeepSeek-family caching is automatic
prefix matching, which is exactly why the *bytes* must be the invariant (M24
spec, 边界与不做).

**A softer goal — "high hit rate" without byte pins.** Hit rate is an
outcome; without byte-prefix assertions a passing rate can hide per-turn
regressions that only show up on long real sessions. The deterministic det-06
byte pin makes the property testable without a key.

**Reasoning replay for cache continuity.** Replaying historical
`reasoning_content` would extend the shared prefix but violates the
reasoning-model contract (non-tool turns do not replay reasoning); the M24
validation kept reasoning out of replay and documented the trade.

## Consequences

- Cache economics are measurable and regressions are loud: usage split
  hit/miss, per-session `cache N%`, and live gates that fail CI.
- Every feature that would shift bytes pays a design tax up front — tail
  placement, stable ordering, grows-once rules. That tax is the point.
- The serializer is single and canonical; a second serialization path
  anywhere is a defect, because byte-prefix assertions only mean something
  against one definition of the bytes.
- Fork-mode subagents share the parent's warm prefix rather than starting
  cold, which only works because the prefix is stable enough to share.
