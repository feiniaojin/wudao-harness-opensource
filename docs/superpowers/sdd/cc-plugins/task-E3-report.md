# Task E3 Report — README「Plugins & marketplace」+ B1 quote tokenizer + C2 tabpanel a11y

**Status: DONE** · Commit: `198cd96ebdccdea2c25f905aee036f48138918eb` on `feat/cc-plugins`

## Tests run + results

| Command | Result |
| --- | --- |
| `cd packages/cli && pnpm exec vitest run tests/plugin-cli.test.ts` | **44/44 passed** (4 new tokenizer cases + 1 new behavioral case inside the new describe; suite was 39 before) |
| `cd packages/cli && pnpm exec tsc --noEmit` | clean (exit 0) |
| `cd packages/cli && pnpm exec vitest run tests/plugins.test.ts` | **54/54 passed** (regression check — imports `pluginMain` from the changed file) |
| `cd packages/web && pnpm exec vitest run` | **540/540 passed, 39 files** (incl. the 2 new a11y cases + untouched settings-page/plugin-tab suites) |
| `cd packages/web && pnpm exec tsc --noEmit` | clean (exit 0) |

TDD order was followed for both code changes: failing test first (red verified — the tokenizer behavioral failure showed the literal quotes reaching the engine: `cannot parse marketplace source ""/var/…/mar ket""`; the a11y failure showed tabs with no `id`/`aria-controls` and zero `role="tabpanel"`), then implementation, then green.

## What was done

### Step 1 — B1 minor: quote-aware slash tokenizer (`packages/cli`)

- `packages/cli/src/commands/plugins-command.ts`: added exported pure function `tokenizeArgs` (the brief's implementation, verbatim) with a doc comment pinning the rules (quotes group; quoted whitespace never splits; `""`/`''` → one empty token; unclosed quote runs to end-of-line, shell-lenient; empty/whitespace-only input → `[]`). `runPluginSlashCommand` line 417's `opts.args.trim() === "" ? [] : opts.args.trim().split(/\s+/)` replaced by `tokenizeArgs(opts.args)` — the function subsumes the old trim semantics exactly. CLI face untouched (argv arrives pre-tokenized from the process).
- `packages/cli/tests/plugin-cli.test.ts`: new describe `tokenizeArgs — quote-aware slash tokenization` — 3 pure-function cases (quoted `file:///a b/c` → one token with both quote styles / unquoted → splits; `''`/`""` → `[""]`, unclosed `'abc` → `["abc"]`, unclosed mid-args; `""`/`"   "` → `[]`, CJK `安装 alpha@m` unchanged, tab+space mix) + 1 behavioral case: `/plugin marketplace add "<market dir whose name contains a space>"` → engine succeeds and `marketplaces.json` records the bare path (registry `source` equals the path, quotes gone).

### Step 2 — C2 minor: SettingsPage tabpanel a11y (`packages/web`)

- `packages/web/src/components/SettingsPage.tsx`: both tab buttons gained `id="settings-tab-{general,plugins}"` + `aria-controls="settings-panel-{general,plugins}"`; the conditional panel branches are now real `role="tabpanel"` containers with `id="settings-panel-{key}"` + `aria-labelledby="settings-tab-{key}"` (the general branch's `<>…</>` fragment became the panel div; the plugins branch wraps `PluginTab`). Only the ACTIVE panel mounts — the 插件 tab's lazy-mount/no-wire-traffic design is unchanged. Keyboard left/right switching did not exist and was NOT added (per the brief's scope guard). Comment above the tab bar updated to describe the completed ARIA contract.
- `packages/web/src/styles.css`: one new rule `.settings-tabpanel { display: flex; flex-direction: column; gap: .8rem; }`. **Reason (deviation — file not in the brief's list):** the general tab's sections previously got their .8rem vertical rhythm from `.settings-page`'s flex `gap`; wrapping them one level deeper in a plain div would have silently deleted that spacing. The rule restores the exact rhythm; no other CSS touched.
- `packages/web/tests/settings-tabpanel-a11y.test.tsx` (new): two cases over the repo's real test idiom — (1) 常规 on load: both tabs carry `settings-tab-*` ids and `settings-panel-*` aria-controls, the selected tab's panel is live, every live tabpanel's aria-labelledby resolves to a real tab whose aria-controls points back at it (two-way agreement); general panel present, plugins panel absent (lazy). (2) After switching to 插件 (lists answered): same wiring with the plugins panel live and the general panel swapped out.

### Step 3 — README `## Plugins & marketplace`

Inserted immediately before `## Security & trust` (brief's ~674 anchor was exact in the current file; new section now spans lines 674–693, 21 lines — well inside the ~60-line budget). Contents per the brief: one intro paragraph defining a market (`.claude-plugin/marketplace.json`, CC format verbatim; add → `git clone --depth 1` / recursive copy under `~/.wudao/marketplaces/<name>/`; install → user/project scope copy); the three-entry command table (REPL `/plugin` incl. the busy guard on `uninstall`/`marketplace remove` and quoted-arg support · CLI `wudao plugin` with the full subcommand face, `--json` single object, exit 0/1/2 · desktop web 插件 tab with 市场/发现/已装 and the 「升级 wudao 后可用」 degradation); the verbatim superpowers install block (`obra/superpowers-marketplace` → `superpowers@superpowers-marketplace` → in-session `/superpowers:<skill>` + SessionStart bootstrap comment); and a 5-sentence trust paragraph (hooks as the command-execution seam, skill `!cmd` origin tiering, market = discovery-only / clone-or-copy / no code executes / no tarball, read `marketplace.json` + `hooks/hooks.json` + `.mcp.json` before install, trust gates + deny-first permission pipeline unaffected) pointing at `## Security & trust`. No screenshots, no other sections touched.

### Step 3b — the two stale §Extensibility spots

1. Plugin-asset table hooks row (was line 478): rewritten to current post-E1 behavior — full canonical surface (all 21 `on*` events), CC spellings (`SessionStart`/`UserPromptSubmit`/`Stop`/…) mapped via `HOOK_EVENT_MAP` with `onTeammateIdle` named as the no-CC-spelling wudao-only event, and CC group-level `matcher` now stamped onto every entry and effective (own-over-group for flat entries). Table-row shape kept.
2. Trust paragraph (was line 483): "No marketplace is fetched — plugins arrive by clone/commit" replaced with the discovery-layer statement (market lists entries + records source; install still git-clone/local-dir copy; no marketplace code executes, no tarball pulled) with a link to the new section. Paragraph shape kept, `det-26` pin retained.

## Files touched (all staged by name; nothing else staged)

- `README.md`
- `packages/cli/src/commands/plugins-command.ts`
- `packages/cli/tests/plugin-cli.test.ts`
- `packages/web/src/components/SettingsPage.tsx`
- `packages/web/src/styles.css` (deviation, justified above)
- `packages/web/tests/settings-tabpanel-a11y.test.tsx` (new)

Commit: `198cd96` — `feat(docs+cli+web): README 插件与市场节 + B1 引号 tokenizer + C2 tabpanel a11y` (subject-only, matching the repo's commit style).

## Deviations from the brief

1. **README section language.** The brief asked for 中文 content "与 README 现有文风一致" — but the README contains zero Chinese prose (verified: no Chinese sentence punctuation anywhere; Chinese appears only as verbatim UI strings inside English sentences). A fully Chinese section would violate the consistency clause and make the Step 3b rewrites (an English table row / English paragraph) incoherent. Written in English prose matching the README idiom, with the Chinese UI strings quoted verbatim (「插件」tab、「升级 wudao 后可用」、「⚠️ 运行中无法 …（任务进行中）」), exactly as the existing README quotes such strings.
2. **`packages/web/src/styles.css` touched** (not in the brief's file list) — one rule to preserve the general tab's section spacing after the tabpanel wrapper; no visual change intended.
3. **Web test idiom.** The brief said "用 render+screen"; `@testing-library` is not a dependency of `@wudao-org/web` and no existing test uses it — the actual settings/plugin-tab test shape is `createRoot` + `act` + `querySelector`. Followed the real repo idiom (adding a dev dependency was clearly out of scope).
4. **Keyboard tab switching not added** — none existed; the brief explicitly said not to expand scope.

## Not in scope / left alone

- `packages/evals/src/suites/det-52-cc-plugins.ts` carries unrelated working-tree modifications from another lane — observed in `git status`, deliberately left unstaged and uncommitted.
- Hooks files (`hooks-config.ts` / `plugins.ts`) untouched, per the task boundaries.
- 真装验收 (real marketplace add → install → SessionStart/skill invocation/compact re-injection) is the controller's, not this task's.
