# ADR 0003: Four trust rungs instead of one flat extension API

Date: 2026-08-16 (M27/M36/M39/M40), consolidated 2026-08-17 (M41) · Status: accepted · Sources: docs/research/07, M35–M40 specs

## Context

We wanted pi's ecosystem wins (skills layout, keybindings, `appendEntry`) and
Claude Code plugin compatibility, plus real code extensions — but pi's flat
model (research/07: ~40 events, registries for everything, no built-in
permissions, in-process unsandboxed extensions) delegates the whole trust
decision to install time.

## Decision

Extensions are sorted into four rungs by what the installer must trust:
(1) declarative data — settings, role profiles, keybindings, MCP config;
(2) prompt-visible content — skills, plugin assets;
(3) out-of-process programs — config hooks, MCP servers;
(4) in-process code — `.wudao/extensions/*.mjs`, workflow scripts.
Every rung routes through the same gates: the permission pipeline, fail-closed
validation, isolation and timeouts. Raising a surface's rung requires an ADR.

## Consequences

- The trust trade is explicit per surface and documented where the user meets
  it (README trust notes for plugins, extensions, workflows).
- The common extension cases never need kernel changes — which is what keeps
  ADR 0002's kernel small and invariant-native.
- Rung 4 has no sandbox: the process boundary *is* the boundary (same posture
  as hooks); we say so rather than imply isolation.
- Four surfaces cost more documentation than one plugin API; the capability/
  risk matrix in ARCHITECTURE.md is that documentation.
