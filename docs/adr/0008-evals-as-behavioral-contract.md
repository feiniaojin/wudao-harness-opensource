# ADR 0008: Evals are the behavioral contract layer

Date: 2026-08-15 (M15–M22 det suites), reaffirmed every milestone · Status: accepted · Sources: M12/M15–M22/M41 specs, ARCHITECTURE.md invariants

## Context

Unit tests pin internals; the harness's real contract is end-to-end behavior:
which bytes leave the process, which events fire, what receipts the model
sees. Refactors that claim "zero behavior change" (M41's policy hoist is the
model case) need an oracle that observes behavior, not implementation.

## Decision

`@wudao-org/evals` deterministic suites: scripted models + real tools + temp
dirs, zero network, zero cost — each pins one behavioral surface (prefix
theorem det-06, skills tail det-15, format shapes det-16, zero-plugin prompt
det-26, defer loading, plugins, extension API, plan/rewind/git…). Live suites
smoke the same paths against a real provider. Every milestone lands with its
det suite; refactors must keep them byte-identical.

## Consequences

- "Zero behavior change" is a checkable claim: the M41 hoist moved policy
  values while det suites stayed green, and the moved values got their own
  pins at the new source.
- Documentation claims (cache theorem, prompt stability) are executable.
- Scripted models can drift from real providers — live suites cover the gap
  at the cost of network dependence; determinism lives in the det layer.
- Eval maintenance is part of feature work, not an afterthought: a feature
  without a det suite is unfinished by convention.
