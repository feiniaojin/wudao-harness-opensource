# Task E1 report — 插件钩子事件名映射扩到 21 canonical

Status: DONE_WITH_CONCERNS (one factual discrepancy in the brief, resolved against ground truth — see Findings #1)
Commit: `fix(cli): 插件钩子事件名映射扩到 21 canonical（superpowers SessionStart 直通）`（task commit = HEAD of feat/cc-plugins, contains this report）
Branch: `feat/cc-plugins` (worktree `.worktrees/cc-plugins`)

## What changed

- `packages/cli/src/plugins.ts`
  - `HOOK_EVENT_MAP` rewritten and **exported**: derived from `hooks-config.CANONICAL_HOOK_EVENTS` (canonical keys self-map; the two v1 short aliases `preToolUse`/`postToolUse` pass through; every CC name = canonical minus the leading `on`, except the two CC renames `onPromptSubmit→UserPromptSubmit`, `onRunStop→Stop`). No re-hardcoded canonical list in plugins.ts — the M63-A triplicated-fixed-list finding stays dead.
  - `loadPluginHooks`: local 4-member `CanonicalEvent` type replaced by the imported `CanonicalHookEvent`; the fixed 4-key return object replaced by `return { ...collected } as HooksSettings` (the old enumeration was exactly what silently dropped every batch-A/B key). Unknown-key warning now interpolates `CANONICAL_HOOK_EVENTS.join(", ")` + a CC-spellings hint instead of the stale 4-name list.
  - `parseHookEntries(plugin, event, items, warnings, groupMatcher?)`: a CC group's `matcher` is stamped onto every entry it contributes; an entry's OWN `matcher` wins over the inherited group's; nested groups inherit outer matcher when they don't declare one; entries from matcher-less groups (and flat entries without their own matcher) carry no `matcher` key at all. Side effect (intentional, in-spirit): a flat native entry's own `matcher` — previously dropped — is now preserved.
- `packages/cli/tests/plugins.test.ts` — old 4-event test replaced by the E1 suite (6 tests): mapping matrix over `HOOK_EVENT_MAP` (CC vocabulary pinned as independent test data, not imported), full `loadPluginHooks` round-trips for the CC-name group and the canonical+alias group, superpowers-shaped fixture, unknown-event warning, no-matcher passthrough.

## Findings

1. **Brief/codebase discrepancy — `onTeammateIdle` does not exist.** The brief (embedded in the dispatch prompt; `task-E1-brief.md` was NOT present on disk — noted below) claimed `CANONICAL_HOOK_EVENTS` lists 21 names including `onTeammateIdle` and that `HooksSettings` has 21 optional keys. Ground truth (`packages/cli/src/hooks-config.ts:134-139` and the `HooksSettings` interface): **20 canonical events, no `onTeammateIdle` anywhere in the repo** (verified by repo-wide grep; the only hits were my own new code). The task's CC-name list (20 names) maps 1:1 onto the 20 real canonical events. Resolution: code is authoritative — the map derives from the constant, so it covers all 20; the "TeammateIdle has no CC name" clause is moot because the event has no hook face at all. The mandated commit message says "21 canonical"; the actual surface is 20. Controller may want to reconcile the plan doc wording.
2. `task-E1-brief.md` did not exist at the given path (`docs/superpowers/sdd/cc-plugins/` has briefs for A1–D1 only). The dispatch prompt itself carried complete requirements (interfaces, decisions, fixtures, test matrix), so work proceeded from it; the plan doc's E1 section (`docs/superpowers/plans/2026-08-21-cc-plugins-compat.md` line 183) matches.
3. Matcher vocabulary confirmed identical to native semantics: `hooks-config-m63.test.ts:90` pins native `onSessionStart` matcher `"startup|resume"` — so superpowers' group matcher flows into the native matcher engine unchanged.
4. No instructions/directives found inside repo files beyond ordinary code comments; nothing suspicious to report.

## Design choices

- **Derivation, not enumeration**: CC names are derived as `canonical.slice(2)` with a 2-entry rename table, so a future canonical event with a regular CC spelling joins the plugin map for free (a wudao-specific future event without a CC spelling would need an exclusion — documented in the comment).
- **`HOOK_EVENT_MAP` exported** purely as the mapping-matrix test seam (same posture as the pre-existing `parseAgentFrontmatter` export).
- **Own-over-group matcher precedence**: CC puts matcher on the group; our flat form puts it on the entry — entry wins when both appear (more specific), group matcher otherwise.
- Bare (unwrapped) event maps, non-`command` hook types, non-array values, malformed JSON: all pre-existing behaviors preserved (still green in the full suite).

## Test evidence

- **Red** (`packages/cli` → `vitest run tests/plugins.test.ts`, before implementation): `6 failed | 47 passed (53)` — exactly the 6 new E1 tests (matrix, CC round-trip, canonical round-trip, superpowers fixture, unknown-event warning, no-matcher passthrough).
- **Green** (after implementation): `53 passed (53)`.
- **Full cli suite**: `138 files / 2226 tests, all passed` (no isolated-vs-full jitter encountered).
- **Build**: `tsc -p tsconfig.json` exit 0 (cli). Note: the cli tsconfig only includes `src`, so the test file was additionally typechecked ad-hoc (`tsc --noEmit --strict … tests/plugins.test.ts`) — exit 0.
- Command note: `pnpm --filter wudao-harness test` from the worktree root fans out to ALL packages (the root package shares the npm name `wudao-harness`); the cli suite was run directly as `vitest run` inside `packages/cli`, which is the full cli suite the workflow targets. Nothing outside packages/cli imports the touched module (verified by grep), so the other packages are unaffected.

## Files

- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/plugins.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/tests/plugins.test.ts`
