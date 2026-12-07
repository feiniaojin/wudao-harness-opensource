# Task E2 report — det-52 CC 插件兼容夹具 eval

**Status: DONE.** Branch `feat/cc-plugins`, suite `det-52-cc-plugins` registered and green.

## What landed

- `packages/evals/src/suites/det-52-cc-plugins.ts` — the new deterministic suite (one `EvalDefinition`, ~90 assertions across 7 evidence sections).
- `packages/evals/src/suites/deterministic.ts` — `det52Eval` imported + appended to `deterministicSuites`.
- `packages/evals/tests/suites.test.ts` — count 51 → 52, trailing comment extended with `det-52-cc-plugins`.
- `packages/cli/package.json` — four new export entries (`./marketplace`, `./repl`, `./extension-state`, `./slash-commands`). Precedent: det-44's eval commit did exactly this for the M58 modules ("cli package.json exports the four M58 modules the suite imports"). The evals package can only reach cli code through the exports map; these four seams had no entries. Metadata-only change — no dist rebuild needed, no behavior touched.

## Coverage, numbered to the brief's requirement areas

1. **Marketplace lifecycle.** A fixture MARKET is a real git repo (fixed committer dates, branch-name-proof init) cloned over `file://` — the same hermetic clone lane the cli tests use, zero network. Full cycle: `marketplaceAdd` (name from manifest, file:// source stored verbatim, description rides) → `marketplaceList` (one registry line; entries discovered via `readMarketplaceFile`: `cc-superset=./plugins/cc-superset` …) → `pluginInstall` in BOTH scopes (cc-superset → project `.wudao/plugins/`, dyn-user → user `<home>/plugins/`, dyn-proj → project; rows pinned as `id|scope|on/off|version`, entry version 2.1.0 beating manifest 1.4.2, manifest fallback 3.0.0, `-` when neither) + the install dry-run preview (`{skills:2,commands:1,agents:0,hooks:6,mcp:0}`) → `pluginEnable(false/true)` (row flips, discovery hides/shows the plugin, `enabledPlugins` key appears then DELETES on re-enable) → `pluginUninstall` (row + dir gone) → `marketplaceUpdate` after an upstream v2 commit (marker pulls v2 bytes, description advances, `addedAt` stable) → `marketplaceRemove` (cascade uninstalls both remaining scopes' dirs + records, clears the disable keys, market dir + registry line gone, discovery back to zero plugins and only the workspace skill).
2. **Frontmatter superset matrix.** Plugin skill `cc-matrix` uses `when_to_use` (the snake spelling), `argument-hint`, `user-invocable: false`, and `- item` block lists for `allowed-tools`/`arguments`; every field surfaces on the `LoadedSkill` (`whenToUse`/`argumentHint`/`userInvocable`/`allowedTools`/`argumentsDecl`), tagged `plugin: cc-superset`, `pluginScope: project`, `origin: plugin`, and the manifest line is byte-pinned with `use when:` merged into the description dash-line. A `paths: ["**/*.ts"]`-gated skill drops out of `gateSkillsForPath` for `docs/readme.md`, stays for `src/main.ts`, and remains `findSkill`-invocable while gated out.
3. **Substitutions + injections.** `$ARGUMENTS`/`$0` on a plugin command (`buildPluginCommandMessage`, exact envelope bytes); `$ARGUMENTS`/`$1`/declared `$topic`/`$details`/missing `$9`/`\$`-escape on a skill (`buildSubstitutedSkillMessage`, exact envelope bytes, `!`cmd`` kept literal); then the trust tiers through `buildExpandedSkillMessage` — the user-scope plugin's `!`cmd`` runs with NO gate consulted and its marker file proves real execution; the project-scope plugin's injection is refused by a deny decision ("skill injection denied: det52 policy refusal", marker absent), fails closed with no gate ("no permission gate available"), and runs once the gate allows (marker present). Marker files are written under the temp workspace, so "ran" vs "refused" is behavioral, not string-matching.
4. **Three slash forms.** `parseReplCommand` against the really-loaded skill list: `/ws-skill hello world` → `{kind:"skill",name:"ws-skill",args:"hello world"}` with `findNonPluginSkill` origin `project`; `/cc-superset:cc-matrix with args` → the namespaced plugin skill with `plugin`/`pluginScope` labels; `/skill:ws-skill legacy tail` → the legacy alias; `/deploy alpha beta` still routes to `pluginCommand`. Origin labels also pinned through `listSlashCommands` (`(workspace)` / `(plugin: cc-superset)`). Negatives: bare `/cc-matrix` (a plugin skill without namespace) is a plain prompt; a namespaced miss is a plain prompt.
5. **Hooks mapping.** A `hooks/hooks.json` in pure CC names — `SessionStart` (group matcher `"startup|resume"`), `UserPromptSubmit`, `Stop`, `PreToolUse` (`"Write|Edit"`), `PostToolUse`, `SubagentStop` — compiles through the real loader onto the canonical `on*` faces with matchers preserved (exact JSON pins). `HOOK_EVENT_MAP` pinned for the two CC renames + the minus-on rule + canonical self-map; `TeammateIdle` compiles NOTHING (faces null), is absent from the map, and the loader warns — the E1/E1-fix exclusion (70bfa4f) is regression-pinned from three angles.
6. **Cache assertion (A3).** `buildExtensionState` boots a live runtime with only the workspace skill; a REAL `pluginInstall` (project scope) lands; `rescanExtensions` swaps the fresh state and the swap sink receives it (1 sink call, 1 plugin). The system prompt minus the trailing `<available_skills>` tail is **byte-identical** before/after; the post-rescan prompt is exactly the old prompt plus tail bytes; the manifest grows by exactly the two new skills.
7. **Object-source entries (E1b).** A localDir market whose entries use CC object sources: `{source:"url",url:file://…}` and `{source:"git",url,ref:"stable"}` normalize into the string grammar AND install for real over file:// (the git-ref entry provably clones the `stable` branch — marker bytes `stable\n`, not `main\n`); `{source:"github",owner,repo}` normalizes to `example/det52-gh`; `{source:"local"}` is dropped + counted (`skipped: 1`). The user scope is stamped on the installed skills, and removing the object market cascades its installs too.

## Design choices

- **One suite, one story** (not 7 micro-suites): the lifecycle IS the fixture — §6's rescan installs cc-superset, §1 continues with the other two installs, §2-§5 read the really-loaded surface, then the lifecycle closes over the same market. State flows through phases exactly like a user session would.
- **Hermetic git, not mocks**: market add/update and the object-source installs ride the REAL `git clone --depth 1` / `pull --ff-only` paths over `file://` (the cli tests' own trick); `deps.env` isolates `WUDAO_GLOBAL_HOME` per run without touching `process.env`.
- **Assertions on exact bytes** wherever the contract is bytes (envelopes, manifest lines, hook faces, registry rows) — string pins, not `.toContain` smoke.
- **Module-global hygiene**: `resetExtensionRuntime()` before and in `finally`; the extension runtime box never leaks into other suites (runner is sequential).

## Verification

- `tests/suites.test.ts`: **51 → 52 suites**, all pass; wall time ~33s before and after (det-52 adds ≲2s, within noise of the whole-file run).
- Full evals package `pnpm test`: **9 files / 86 tests green** (~35s).
- `pnpm build` (tsc, strict + noUncheckedIndexedAccess) on the evals package: clean.
- **Mutation check** (evidence the suite bites): patched the built `dist/plugins.js` CC rename `UserPromptSubmit → UserPromptSubmitx`, re-ran — det-52 failed in three independent sections (§1 install preview hooks count, §5 face + map pin, §6 rescan hooks count); restored dist, re-ran green.
- Two earlier RED iterations were expectation bugs on my side (plugin discovery order is project-root-then-user; the command body envelope keeps its trailing newline), fixed against observed behavior — no product changes were needed. The suite is purely additive.

## Gaps (and why)

- **`{source:"github"}` entries are pinned at normalization only** (`example/det52-gh` string); installing one would clone from github.com — not hermetic. The install mechanics it would exercise are identical to the url/git lanes, which ARE installed for real over file://.
- **`loadPluginHooks` is exercised through `loadPlugins`** (it is module-private); `HOOK_EVENT_MAP` is pinned directly. No seam is reimplemented in the suite.
- **Hooks are compiled, not fired** — the commands land on canonical faces with matchers intact; firing semantics belong to the hooks engine suites (det-49 family).
- **The cache invariant is asserted at the frontend contract** (`buildSystemPrompt(root, false, fresh.skills)`, the documented rebuild rule) rather than through a live driver render; the driver-level swap pin lives in `packages/cli/tests/rescan.test.ts` (cited, not duplicated).
- `packages/cli/package.json` gained four export entries. That is technically outside the brief's file list, but it follows the repo's own eval-commit precedent (det-44) and is the only way the evals package can import these seams.

## Zero-trust note

No prompt-injection-style instructions addressed to the agent were found in any file read during this task; everything was ordinary code/docs/test content.
