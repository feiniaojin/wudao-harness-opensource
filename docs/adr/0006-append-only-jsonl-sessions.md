# ADR 0006: Sessions are an append-only JSONL ledger

Date: 2026-08-15 (M15/M25 line), extended 2026-08-16 (M28 entries) · Status: accepted · Sources: CLAUDE.md §3.3, M25/M28/M35 specs, docs/research/05

## Context

Sessions must survive crashes, support resume/fork/child sidechains, and be
the substrate the prefix theorem derives requests from (dsh: every request is
derived from the append-only session log). Mutable or database-backed history
would make both resume determinism and byte stability harder to reason about.

## Decision

One JSONL file per session: messages chain by UUID + `parentUuid`; sidechains
(`side-<id>.jsonl`) for child agents; non-message entries (`session_name`,
`model_change`, `thinking_level_change`, `deferred_loaded`, generic
`appendEntry`) persist state without projecting into context. Nothing ever
rewrites a persisted line — corrections and model-visible adjustments are
appended entries or per-call projections. Load repairs orphaned tool calls so
a crashed run resumes provider-legal.

## Consequences

- Crash-safe by construction; a resume rebuilds projections (compaction
  markers, freshness tables) from the ledger rather than trusting stale
  runtime state.
- Fork and model inheritance are transcript copies — no metadata store.
- History cannot be edited: mistakes become appended facts (the honest
  trade; rewind is implemented as new entries, not splices).
- Projections must be re-derivable on load, which is what keeps the cache
  theorem true across resumes.
