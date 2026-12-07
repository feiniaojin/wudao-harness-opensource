# ADR 0007: Stop gates live in the loop, not in hooks

Date: 2026-08-15 (M23) · Status: accepted · Sources: M23 spec, CLAUDE.md §3.1/§3.3

## Context

Long-task failure modes (early quit, post-compaction drift, turn-cap cliffs,
unverified changes) are structural: the harness's own stop conditions decide
them. M23 needed "cannot finish with open todos / unverified writes" to hold
regardless of frontend or configuration. Hooks are a fail-open convenience
layer — a throwing hook degrades to allow — which is the wrong substrate for
correctness.

## Decision

The todo/verify stop gates are loop-level seams: at the final-answer seam the
loop checks board state and write-then-verify discipline, injects a typed
`[system note]` user turn, and continues (bounded by `maxInsists`). Gate
events are part of the `LoopEvent` vocabulary; gate on/off is a run option.
Configured hooks keep observer/interceptor semantics and never carry
correctness.

## Consequences

- Gating survives every frontend, every hook config, every extension — it is
  the same loop or it does not run.
- Gate behavior is deterministic and eval-pinnable (scripted models exercise
  the insist/recover paths).
- "A hook that must not be skipped" is recognized as a design smell — such
  logic belongs in the loop or the permission pipeline.
- The gates themselves stay configurable per run (mechanism in the loop,
  policy at the options) — consistent with ADR 0002.
