# ADR 0002: Zero-dependency core, mechanisms only — policy supplied from outside

Date: 2026-08-14 (M0), tightened 2026-08-17 (M41) · Status: accepted · Sources: CLAUDE.md §3.1, M41 spec §1

## Context

Core must be embeddable, testable without network, and provider-agnostic.
Until M41 it still carried deployment opinions as hidden defaults — the
registry's concurrency 3, live-cap 16, child budget 20, grace whitelist
`["todo_write"]` — so a deployer's operating points were invisible and
unpinnable.

## Decision

`@wudao-org/core` has zero runtime dependencies and knows exactly one port
(`ModelClient`). It keeps mechanisms and protocol constants (marker strings,
wire shapes) — never deployment values: every operating point a deployer could
reasonably choose differently is a required constructor parameter. The CLI
supplies values from a single source (`cli/kernel-policy.ts`), pinned by
tests. The mechanism/policy inventory in docs/ARCHITECTURE.md is the standing
audit; a new hardcoded deployer-opinion in core is a regression against it.

## Consequences

- Embedding or re-deploying core (different concurrency, budgets, whitelists)
  is a constructor call, not a fork; zero behavior change is provable because
  the values moved, not the semantics.
- Policy changes are one file, one review, one test — and visible in diffs.
- Embedders must state their values; there is no silent default to inherit.
- The line between policy and mechanism *calibration* (fuse bounds, compaction
  thresholds, tool caps) is judgment; each entry is dispositioned in the
  inventory table rather than re-litigated ad hoc.
