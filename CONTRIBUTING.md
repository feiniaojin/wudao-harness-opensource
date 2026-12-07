# Contributing to wudao-harness

Thanks for helping build the harness. This repo's core value is a set of
**behavioral invariants** — most of them about request bytes and cache hits —
so a contribution is not "code that works" but "code that works AND says how
it touched the invariants".

## Setup

```bash
pnpm install          # pnpm 11.x, Node ≥ 22.6 (gate scripts use type stripping)
pnpm build            # tsc, all packages in dependency order
pnpm test             # vitest across packages (no network, no API key)
pnpm eval             # deterministic evals always run; live evals need .env
pnpm check            # tsc --noEmit across packages (+ scripts/)
pnpm run verify-agent-notes             # Agent Notes format gate (M73)
pnpm run verify-archived-agent-notes    # frozen-archive seal proof (M73)
```

Commits: keep them small and in the established style (`feat(scope): …`,
`fix: …`, `test: …`, `docs: …`). Stage explicit paths — never `git add -A`.

## The cache gates (required on every PR)

Prompt-cache hit rate is an **architectural invariant** here (M24), not a
nice-to-have: domestic reasoning models pay full price for a cold prefix.
Three questions must be answered in the PR description — the
[PR template](.github/PULL_REQUEST_TEMPLATE.md) carries the checkboxes, and a
best-effort CI job checks they were filled in. Mark a box `- [x]` when done,
or write `N/A` with a one-line reason on the same line when it genuinely does
not apply.

1. **Cache-impact** — does this change alter the bytes of any request the
   harness sends (system prompt, tool definitions, message serialization,
   request-body key order)? If yes: say what moved and why the move is
   append-only (or acknowledge the cold-prefix cost and the compensation —
   re-warm replay, turn-boundary timing).
2. **Cache-guard** — which existing pins cover the change? The byte-level
   guarantees live in `det-06-prefix-stability` (byte-prefix growth across
   tool turns), `det-12-cache-hit-gate` (≥80% hit rate from call 3 on, live),
   and the unit tests around `serializePrompt` (the ONE canonical serializer).
   A change that moves request bytes must either keep these green or extend
   them deliberately.
3. **System-prompt-review** — system-prompt bytes are the most expensive
   prefix segment: changes must be **append-only at the tail** (memoized
   sections, stable order). Never insert into the middle of the prompt; never
   make a section recompute per turn without a documented cache-breaking
   reason.

Background: [CLAUDE.md §3.3](CLAUDE.md) states the invariants;
[docs/research/05-kv-cache-integration.md](docs/research/05-kv-cache-integration.md)
is the full analysis.

## Agent Notes (required on every non-trivial PR)

Every non-trivial change adds or updates at least one
[Agent Note](.agents/notes/README.md) in the same PR — the *why* and *what it
beat*, which code and specs cannot carry. Purely mechanical edits are exempt.
Notes live under `.agents/notes/{proposed,implemented,rejected}/{class}/` and
follow one [enforced format](.agents/notes/README.md#the-file-format)
(`pnpm run verify-agent-notes` gates it in CI); adding a note requires
classifying the supersession of any active note covering the same decision.
Archived notes are cryptographically frozen — see
[.agents/notes/archived/README.md](.agents/notes/archived/README.md) and the
[agent-notes-curation](.claude/skills/agent-notes-curation/SKILL.md) skill
before pruning.

## Reasoning-model rules (reasoning_content)

`AssistantMessage.reasoning` is captured end-to-end. Whether it is replayed
back to the provider is the `reasoningReplay` contract
(`never` | `toolCallTurns` | `always`, default `never`,
env `WUDAO_REASONING_REPLAY`). If your change touches request assembly, keep
the default path byte-identical and pin both states when you add a new one.

## Tests and evals

- New behavior gets a deterministic pin (unit test and/or a `det-*` eval) —
  the live suites are for model-adjacent behavior only and skip without a key.
- `pnpm build && pnpm test && pnpm eval` must be green before you push.
- Deterministic evals run in CI; anything that needs a real key is skipped
  there — never make a deterministic suite depend on network.

## Workspace rules

- Reference projects (outside this repo) are read-only.
- Add features at the existing seams (driver, tool set, providers matrix);
  avoid new top-level concepts without a spec note in
  `docs/superpowers/specs/`.

## File size discipline (2026-09-14)

**Target ~500 lines per source file; hard cap 1000.** The rule is enforced
mechanically by `packages/cli/tests/file-size-discipline.test.ts` (runs in the
release gate), not by reviewer vigilance:

- Any `src/` file (`.ts` / `.tsx` / `.css` / `.rs`) over 1000 lines that is
  NOT in the test's whitelist fails the gate — new files get zero grace.
- Whitelisted legacy files are capped at their recorded line counts: they may
  only shrink. Growing one requires explicitly bumping its cap with a written
  reason in the arc record — the friction is deliberate, it pushes toward the
  split.
- A whitelist entry whose file dropped to ≤1000 lines (or was split away)
  must be removed in the same arc — stale entries fail the "hygiene"
  assertion.

Exemptions are annotated in the whitelist itself: `deterministic.ts` (evals
registry data table — its own campaign item) and `main.rs` (frozen zone —
geometry-touching changes need a dedicated commit + user eyeball check).

When you touch one of the big legacy files and it grows, the expected move is
to extract a cohesive piece into its own module (re-export façades keep
import sites stable — see `md-lex` / pet-split precedents), not to bump the
cap. Splits must be pure moves: no logic changes, focused battery green,
`tsc` clean; cross-cutting splits re-run the full gate.
