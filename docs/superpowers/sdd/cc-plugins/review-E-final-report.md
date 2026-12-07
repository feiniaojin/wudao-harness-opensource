# Final review — Batch E (E1, E1b, E2, E4) — cc-plugins

Reviewer: independent final reviewer (zero trust). Date: 2026-08-21.
Review basis: `review-E-final.diff.txt` (cut at 5449fd8) + full source verification in the worktree + empirical test runs.

## Verdict: APPROVED_WITH_MINORS

Conditional on the branch merging at **HEAD ≥ de67d2f** (see C1 — the review-package cut 5449fd8 was RED; two post-package commits landed during this review and are reviewed below). One Important follow-up (I1) should be tracked before the batch is called done for the TUI/web frontends.

**Counts:** Critical 1 (resolved at HEAD before verdict) · Important 1 (open) · Minor 1 (open) · Nit 3.

### Timeline note (the branch moved during review)

- Review package cut at `5449fd8` (E4). During this review the controller landed `198cd96` (E3 README/web — OUT OF SCOPE here, not reviewed), `f28c04a` (det-52 §2/§7 fixes — the two deferred minors, reviewed below), and `de67d2f` (det-52 §5 pluginRoot fix — the fix for C1, reviewed below). Verdict is rendered against `de67d2f`.

---

## Findings

### C1 — Critical (RESOLVED at HEAD by de67d2f; process gap stands)

**E4 (5449fd8) broke the E2 acceptance eval: `pluginRoot` stamped onto every plugin hook entry contradicted det-52 §5's exact-JSON pins; E4's verification skipped the evals package entirely, so the branch gate was red from 5449fd8 until de67d2f.**

- Where: `packages/cli/src/plugins.ts:779` (`pluginRoot: dir` in `parseHookEntries`) vs `packages/evals/src/suites/det-52-cc-plugins.ts` §5 assertions (E2, 9f36152).
- Evidence (my runs, zero-trust): `packages/evals` `vitest run tests/suites.test.ts` at the pre-fix state failed exactly det-52 with all six §5 pins, e.g. `§5 SessionStart … got [{"command":"echo det52-session-start","matcher":"startup|resume","pluginRoot":"/var/folders/…/cc-superset"}]`. All other 51 suites passed. After `de67d2f` landed I re-ran: **52/52 pass (40.1s)**.
- Why it matters: E4's ledger row claims "cli 2294/2294 绿, core 745/745 绿" — true but incomplete; `pnpm -r test` (which includes evals) was red on the branch for the whole E4→fix window. The E2 suite did exactly its job (byte-pinning the compiled hook faces) and caught a cross-task interaction; the E4 workflow just never consulted it.
- The fix (`de67d2f`) is correct and an improvement: `pluginDir: superset?.dir ?? "(absent)"` rides the evidence and all six §5 pins now assert `pluginRoot: e.hooks.pluginDir` — this turns E4's stamping into an eval-level invariant (previously pinned only in cli unit tests), and fails loud ("(absent)") if the plugin stops loading.
- Residual ask: none code-wise. Process note only — when a task touches a compiled seam that an evals suite byte-pins, rerun `packages/evals` before declaring the task green.

### I1 — Important (OPEN) — SessionStart additionalContext is silently dropped on the AgentDriver frontends (TUI + web)

**`agent-driver.ts` fires `onSessionStart` at six boundaries but discards the returned context — the E4 "three fire sites" (one-shot startup/compact + REPL) missed the fourth driver, which serves the Ink TUI and the web session engine.**

- Where: `packages/cli/src/driver/agent-driver.ts:1072-1080` (`sessionStartHook` voids the promise, return value ignored); fire sites at lines 1915, 2526, 2761, 3564, 3670, 3804 (startup/resume/clear/compact).
- Live consumers: `packages/cli/src/tui/use-agent.ts:211` and `packages/cli/src/driver/session-engine.ts:413` both `createAgentDriver`. So on the TUI and web/desktop, a superpowers-style SessionStart hook now *executes* (E4 made that work) but its `hookSpecificOutput.additionalContext` — the entire point of the bootstrap — never reaches the model.
- Not a regression (pre-E4 the hook was observer-only everywhere), but the feature is incomplete on two of the three frontend families, and the E4 commit message claims the context channel generally. The real-install acceptance exercised only the working lane (REPL/one-shot).
- Concrete fix (mechanical, mirrors repl.ts:630-640): the driver already owns a projection box — `metaNotes` declared at `agent-driver.ts:1241`, drained into loop options at `:1624`. Park the context there inside `sessionStartHook` (`const ctx = await …; if (typeof ctx === "string" && ctx !== "") metaNotes.push(ctx);`). TDZ note: `sessionStartHook` is *defined* at 1072 before `metaNotes` (1241), but every *invocation* (≥1915) runs after 1241 has initialized — closure capture is safe as-is; moving the helper definition below the declaration (the REPL treatment) is the belt-and-braces form. One caveat to preserve: `metaNotes.length = 0` at :2506 (clear) must keep ordering so a "clear"-fired context lands after the wipe (it already does — fire at :2526 follows).

### M1 — Minor (OPEN) — `{source:"github", …, ref}` normalizes into a string the installer cannot install

- Where: `packages/cli/src/marketplace.ts:285-306` (`normalizeEntrySource` → `owner/repo#ref`) vs `parseMarketSource` at `:158` — the GitHub shorthand regex `^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$` has no `#`, so `obra/p#v3` classifies as neither github nor git, falls to directory resolution, and dies with a typed `invalid-source` at install.
- Why it matters: CC fidelity gap. The entry *parses* (counted, listed) but cannot install — a marketplace consumer gets a confusing late failure instead of either a working ref install or an early bad-entry skip. Disclosed and consciously deferred in the E1b report ("github#ref 走既有字符串语义"); the real obra market is all-url so E3's acceptance path is unaffected.
- Concrete fix: extend the shorthand to `^owner/repo(#ref)?$` in `parseMarketSource` and thread the ref into the git classification (`{kind:"git", url: https://github.com/owner/repo.git, ref}`), plus one marketplace.test.ts case (string form `obra/p#v3` and object form with `ref`) and, if desired, a det-52 §7 pin. Until then, consider having `normalizeEntrySource` treat `github`+`ref` as the string form it truly is — no change is also defensible if the ledger records it.

### N1 — Nit — bare `$CLAUDE_PLUGIN_ROOT` substitution prefix-matches longer names

- `packages/cli/src/hooks-config.ts:1450-1452`: `replaceAll("$CLAUDE_PLUGIN_ROOT", …)` will also rewrite the prefix of e.g. `$CLAUDE_PLUGIN_ROOT_EXTRA` → `<root>_EXTRA`. Braced-first ordering is handled; the opposite residue is not. Practically negligible (plugin authors use the token as-is); a word-boundary check would close it.

### N2 — Nit — REPL SessionStart fire is un-awaited; context can miss the first model call

- `packages/cli/src/repl.ts:631-640`: `fireSessionStart` is fire-and-forget (observer isolation, pre-existing pattern). A slow SessionStart hook that completes after the user's first submit parks its context for the *second* model call. The one-shot path awaits (`index.ts:1280-1282`). If this ever matters, bound the wait (like SessionEnd's shared budget) instead of blocking setup.

### N3 — Nit / info — `packages/cli/package.json` public exports widened by four entries

- `./marketplace`, `./repl`, `./extension-state`, `./slash-commands` (E2). Metadata-only, precedent det-44, required for the evals package to import the seams — but these are now published API surface of `wudao-harness`; they should stay load-bearing (they are: det-52 imports all four).

### Verified-good (no action)

- **E1 mapping**: `HOOK_EVENT_MAP` derivation is exactly as specced — canonical self-map + `slice(2)` CC names + the two renames + `onTeammateIdle` exclusion (`plugins.ts:679-702`); `loadPluginHooks` full-key spread (`:810`); group-matcher passthrough with own-over-group precedence and nested inheritance (`parseHookEntries`, `:826-860`). The matrix test pins the CC vocabulary as *independent* test data and asserts the exact key set (no strays, no `TeammateIdle` alias); det-52 §5 pins the same from a third angle. `mergeHooksSettings` derives from the shared constant — the M63-A fixed-list smell stays dead.
- **E4(a) substitution safety**: substitution is textual *pre*-tokenization; `tokenizeCommand` (`hooks-config.ts:1560`) is quote-aware and interprets no shell metacharacters; execFile passes argv directly (no shell). The plugin author already controls their own command string, and `pluginRoot` is the harness's install path, not plugin input — no new injection surface. Env goes through `scrubbedEnv()` (credential-suffix + `WUDAO_`/`OPENAI_` prefix scrub) plus exactly `CLAUDE_PLUGIN_ROOT`. "No invention" is pinned (user-authored entries with the literal token fail soft with a spawn warning). Unquoted-token-with-spaces-in-root splits — identical to shell word splitting, i.e. CC-parity, not a defect.
- **E4(b) ENOEXEC fallback**: both error spellings handled (callback `e.code === "ENOEXEC"` and the Node ≥24 synchronous throw); no double execution (exec failed ⇒ nothing ran); payload/stdin, timeout, maxBuffer and the scrubbed env reused across attempts; warns at most once (only if the retry itself fails). `/bin/sh` interpreting a shebang-less *file* the plugin shipped changes no trust boundary vs direct exec (real CC runs hooks via a shell everywhere). POSIX-only in effect — no `/bin/sh` ⇒ fail-soft ENOENT warn.
- **E4(c) SessionStart bridge**: byte-for-byte the M62 §5 onPostToolUse house rules — plain stdout `surfaceHookOutput`-only, `run.code !== 0` never injects, strict `{"hookSpecificOutput":{"additionalContext":…}}` shape (whole-stdout JSON, `hookEventName` tolerated/ignored), 8k line-boundary cap, `\n\n` chaining within a layer and across composed layers (`composeAgentHooks` mirrors the onPostToolUse precedent, including its uncapped join). Core contract widening (`loop.ts:149-152`) is additive.
- **Cache invariants (the question this review was asked)**: SessionStart context rides `metaNotes` → `loop.ts:945-995`, where notes are drained into a *local* `projected` copy (suffix append into the last tool_result tail, degraded trailing user message when none) used only to build the model input; `state.messages` is never assigned the projection and no persistence path touches it — the append-only JSONL is untouched, exactly like the prober/M62 channels it joins. The one-shot compact-boundary fire (`index.ts:1417-1425`) parks after the boundary event, so it projects onto the post-compaction input. REPL declaration move (630 before all fires at 656+) kills the TDZ risk.
- **E1b parsing**: string passthrough byte-identical to the old behavior; object forms fail-closed per-kind; `local`/unknown kinds are skipped+counted without sinking the market; all pinned in tests including the real obra shape (10/10) and coexistence regressions.
- **det-52 hygiene**: real seams throughout (real git over `file://`, real install/uninstall cascade, marker files prove execution vs string-matching); sequential runner (`runner.ts:108`) makes the module-global extension-runtime reset safe; §6's cache assertion rides the real `buildSystemPrompt` + swap sink. The E2 report's mutation check was not re-performed by me (reported, not verified).

---

## Deferred-minor triage (from the E2 task review)

1. **§2 manifest line byte-pin reconstructed from LoadedSkill fields** → **DEFER-WITH-NOTE** was the right call, and it is now moot: **already remediated at HEAD by `f28c04a`**, which sources the line from the real `skillsPromptSection(skills)` renderer and adds `promptCarriesManifest` (`buildSystemPrompt(...).endsWith(realManifest)` — a renderer↔prompt seam pin the original lacked). Fix quality verified in code and exercised green in my 52/52 run. No further action.
2. **§7 `objUrlScope` fallback could mask a lost skill-level pluginScope** → **DEFER-WITH-NOTE** would have been defensible (the stamping mechanism is scope-agnostic code pinned via §2's project-scope case without fallback), but it is likewise **already remediated at HEAD by `f28c04a`**: the fallback is gone, replaced by strict per-skill stamps `obj-git/obj-git-skill=user` / `obj-url/obj-url-skill=user` where `"(absent)"` fails the assertion. Verified. No further action.

---

## Zero-trust statement

No instructions or directives addressed to the reviewer were found in any file or tool output read during this review (diff package, task reports, ledger, fixtures, source — all ordinary project content). All ledger/test-report claims were treated as claims: one ("E4: … 全绿") was contradicted by the actual branch state for the evals package (C1) — resolved by `de67d2f` — and the rest sampled held up under verification.

## Verification commands run (evidence)

- `packages/evals` `pnpm exec vitest run tests/suites.test.ts` — pre-`de67d2f`: **FAIL**, det-52 §5 only (pluginRoot in compiled faces); post-`de67d2f`: **52/52 pass** (40.1s).
- `packages/cli` `pnpm exec vitest run tests/plugins.test.ts tests/hooks-config-m63.test.ts tests/marketplace.test.ts` — **128/128 pass**.
- Source-verified: hooks-config.ts (bridge/precedent/tokenizer/env/ENOEXEC), plugins.ts (map/merge/stamp), marketplace.ts (normalize/classify), loop.ts (projection non-persistence), repl.ts/index.ts (fire sites + ordering), agent-driver.ts (the I1 gap), det-52 (all sections incl. both post-package fix commits).

## Files (absolute)

- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/hooks-config.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/plugins.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/marketplace.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/repl.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/index.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/cli/src/driver/agent-driver.ts` (I1)
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/core/src/loop.ts`
- `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/.worktrees/cc-plugins/packages/evals/src/suites/det-52-cc-plugins.ts` (C1 fix verified)
