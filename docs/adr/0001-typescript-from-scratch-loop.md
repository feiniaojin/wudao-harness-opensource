# ADR 0001: TypeScript, and the loop written from scratch

Date: 2026-08-14 (M0) · Status: accepted · Sources: CLAUDE.md §7, docs/research/02–03

## Context

The project's goal is a production agent harness whose internals we actually
understand — plus a target model class (CN reasoning models) whose economics
(byte-stable prefixes, streamed `reasoning_content`) live below any SDK's
abstraction. The reference corpus (real Claude Code, claude-code, pi,
open-harness, deepseek-harness) is overwhelmingly TypeScript.

## Decision

TypeScript / Node, ESM, strict, pnpm-workspace monorepo. No Vercel AI SDK, no
Strands, no agent framework: `runAgentLoop` is a hand-written async generator
over mutable state, and providers sit behind one port we define.

## Consequences

- Types double as the harness contract (Tool, LoopEvent, Terminal, ModelClient);
  the four-element definition stays checkable in code, not prose.
- We own request bytes end-to-end — the prefix-cache theorem (ADR 0004) needs
  an owning serializer, which an SDK would not give us.
- We also own the unglamorous parts: SSE parsing, retry ladders, effort
  normalization (ADR 0005), and every integration an SDK would have shipped.
- Fewer references in other languages; the DNA study (research/03) is the
  portable layer, not the code.
