# ADR 0005: The reasoning-format matrix is a first-class citizen

Date: 2026-08-16 (M28) · Status: accepted · Sources: CLAUDE.md §4, M28 spec, docs/research/05/07

## Context

The target models are CN reasoning models (wudao/deepseek/glm/qwen). Each
speaks thinking differently: request-side `reasoning_effort` vs
`enable_thinking` vs chat-template kwargs vs nested `reasoning` objects;
response-side `reasoning_content` / `reasoning` / `thinking`; per-format
traps (a `null` where `""` belongs permanently breaks later prefixes).

## Decision

Providers own a `ReasoningFormat` enum (one implementation per wire shape)
plus `thinkingLevelMap` and field sniffing — one place per endpoint instead
of scattered conditionals. `reasoning_content` streams as its own channel,
is stored on the assistant message per response, and is never replayed;
`reasoning_effort` is a request parameter surfaced in receipts
(`{requested, effective}`).

## Consequences

- A new endpoint is a new enum case plus tests, not SSE-parser surgery.
- Token accounting separates reasoning from answer text, so cost and budget
  reports are honest for thinking models.
- Thinking blocks survive in history (multi-step reasoning depends on them)
  while staying invisible to later requests — model-visible ≠ runtime-known.
- The matrix is a maintenance surface: every format ships pinned request/
  response-shape tests (det-16).
