# Agent Note: Trust-Laddered Hybrid Kernel over a full-plugin microkernel

Status: implemented

## Problem

An extensible harness needs plugins, skills, MCP servers, and workflow
scripts without letting extension code silently break the invariants the
runtime exists to guarantee — above all
[prefix-cache byte stability](2026-08-15-prefix-cache-byte-stability-invariant.md).
The two inheritable designs both dodge the problem: a flat extension API
(pi: ~40 events, registries for everything, no built-in permission model)
delegates the whole trust decision to install time, and a full-plugin
microkernel ("everything is a plugin", Cordis-style) makes invariants
something the plugin substrate must be made to honor, by convention and
test, forever. We needed the extension surface without either escape hatch.

## Decision

The architecture is a **Trust-Laddered Hybrid Kernel** (M41, named and
consolidated from M27–M40): *hybrid* because correctness invariants live
inside a zero-dependency `@wudao-org/core` kernel while deployment policy lives
at the edge; *trust-laddered* because everything extensible is sorted into
four rungs by what the installer must trust —

1. declarative data (settings, role profiles, keybindings, MCP config);
2. prompt-visible content (skills, plugin assets);
3. out-of-process programs (config hooks, MCP servers);
4. in-process code (`.wudao/extensions/*.mjs`, workflow scripts).

Every rung routes through the same gates — the permission pipeline,
fail-closed validation, isolation and timeouts. Raising a surface's rung
requires an architecture decision record
([ADR 0003](../../../docs/adr/0003-trust-laddered-extension-rungs.md)).
The kernel is *pure mechanism*: M41 audited `packages/core/src` and hoisted
every policy default (grace-tool list, child-turn budget, concurrency cap)
into [packages/cli/src/kernel-policy.ts](../../../packages/cli/src/kernel-policy.ts),
the single place deployment opinions live. The full statement, the
mechanism/policy inventory table, and the honest comparison live in
[docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md).

## Alternatives considered

**Full-plugin microkernel (vendored Cordis, deepseek-harness's shape).**
Real and works, but invariants become external machinery: their prefix-cache
guarantees had to be *added back* as a runtime companion that rebuilds and
diffs every request, plus e2e gates and institutional README rules
([research/05](../../../docs/research/05-kv-cache-integration.md)). We chose
the other cost — kernel changes when a *new* cross-cutting invariant appears
— because our invariants are exactly the kind plugins are worst at honoring
([research/07](../../../docs/research/07-pi-extensibility.md) for the flat
variant of the same argument).

**Flat extension API (pi-style).** Maximum ecosystem freedom, but with ~40
events, no permission layer, and unsandboxed in-process extensions, every
install is an act of blind trust; incompatible with the trust ladder's
reason for existing.

**Splitting the CLI into a separate "policy engine" package.** Considered
and rejected in the M41 spec (收益/扰动比不划算 — the benefit-to-upheaval
ratio doesn't justify it): policy already has exactly one home at the edge;
a package boundary would add versioning surface without removing opinion.

**Keeping policy defaults in the kernel.** Pre-M41 reality: cheaper day one,
but every deployment disagreement becomes a core patch, and "zero-dependency
kernel" quietly stops meaning anything. The audit moved them out with zero
behavior change.

## Consequences

- Invariants are native, not enforced by companions: nothing outside the
  kernel can reorder request bytes by being poorly behaved.
- Extension authors get a real ladder with per-rung capability/risk
  documentation instead of one flat trust decision.
- New cross-cutting invariants cost kernel surgery — the accepted price, and
  the reason the kernel stays small and mechanism-only.
- The four-package layering and the four rungs are now load-bearing
  vocabulary; docs and reviews can rely on them by name.
