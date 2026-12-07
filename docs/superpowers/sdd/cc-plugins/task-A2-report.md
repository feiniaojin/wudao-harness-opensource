# Task A2 Report — 安装引擎（install/uninstall/enable/disable + 作用域发现）

Status: **complete**. Commit: see `git log` (feat(cli): 插件安装引擎…). Tests: `packages/cli/tests/marketplace.test.ts` + `packages/cli/tests/plugins.test.ts` — 87/87 in the two A2 files, 107/107 with settings-layer, full cli suite 1989/1990 (the 1 failure is a CONCURRENT task's in-flight `src/index.ts` edit — `hookTranscriptRoot` used but undeclared; proven not ours: with `index.ts` restored to HEAD the test passes and `tsc` reports zero errors outside `index.ts`).

## What was built

### 1. `packages/cli/src/marketplace.ts` — the install engine (brief-pinned signatures)

- `InstallDetail {skills, commands, agents, hooks, mcp}` — the 「将安装」 preview counts, produced by dry-running the REAL loader (`inspectPluginDir`, see below). No code execution; the loader only reads files.
- `pluginInstall(name, market, scope: "user"|"project", deps) → {dir, detail}`:
  - Order is the contract: everything that can fail without side effects (market registered → entry exists → `isSafeName(name)` → not already installed → dest not an orphan dir → source classification) runs BEFORE any write; the loader dry-run precedes the copy; a mid-install failure `rm`s the partial dest; the registry is appended only after the tree is fully in place.
  - Copy into `<globalHome>/plugins/<name>/` (user) or `<workspace>/.wudao/plugins/<name>/` (project) via **A1's copier** (`copyTree` — symlink-skipping, byte-identical).
  - Entry sources: git locations (`owner/repo`, URL with `#ref`) **clone** exactly like a market add (`cloneRepo`, refactored out of `gitClone` so plugin clones don't create the marketplaces dir); every other form is a path resolved against the MARKET ROOT — relative sources must stay inside it (`../` escapes → typed `invalid-source`), absolute paths honored. Same-shaped precedence rule as A1's review INFO: `foo/bar` stays a GitHub shorthand; local needs `./` or absolute.
  - Registry record: `{name, market, scope}` + `version` (entry's declared version, else the plugin manifest's own) + `commit` (the installed tree's HEAD when it is a git clone, else the market's HEAD; plain copies carry none) + `root` (the ABSOLUTE workspace path, project-scope records only).
  - New typed codes: `invalid-plugin` (source dir not a loadable plugin), `ambiguous` (bare name matches several markets); existing `not-found`/`already-exists`/`invalid-name`/`invalid-source`/`registry` reused. One install per `(name, market)` — a second scope for the same id is `already-exists` (a `greet@m1` user + `greet@m2` project pair is legal; the ids differ).
- `pluginUninstall(id)`: `name@market` exact, or a bare name that must hit exactly one record (`ambiguous` lists the candidates otherwise). Removes the scope dir (project records locate their workspace through `record.root`, falling back to `deps.workspaceRoot` — never a blind cwd guess), drops the record, and **clears the id's enabledPlugins key**.
- `pluginEnable(id, on)`: writes `enabledPlugins["<name>@<market>"] = false` into GLOBAL settings (via `readGlobalSettings`/`saveGlobalSettings`); re-enabling DELETES the key (absent = default = installed-is-enabled), so the settings file stays minimal. Non-boolean junk values in the (machine-managed) map are replaced, not trusted.
- `pluginListInstalled(deps)`: registry rows + enable state; `deps.adhocPaths` (the session's `--plugin` mounts) surface as `{scope: "adhoc", market: "adhoc", enabled: true}` rows.
- Registry hygiene: `readInstalledRegistry` is STRICT (machine-written file — corrupt → typed `registry` error, writes never guess), `writeInstalledRegistry` is tmp+rename atomic. The one deliberate asymmetry stays: `marketplaceRemove`'s cascade reads tolerantly (corrupt → warn, remove nothing — deleting plugins is exactly the guess it refuses).
- **A1's leftovers, done**: the remove cascade now uninstalls BOTH scopes (project records via their `root`; a project record without one is warned + kept), dedupes names (one name in two scopes = one plugin to the user), and clears every removed id's enabledPlugins key.

### 2. `packages/cli/src/plugins.ts` — discovery + filter

- `loadPlugins(ws, extraPaths, warn, deps?)` — `deps.env` isolates the global home in tests. Discovery order: `.wudao/plugins/*` (project) → **`<globalHome>/plugins/*` (user, new — AFTER the project root, so project shadows user)** → `--plugin` mounts. `installed.json` (a file in the user root) is never treated as a plugin.
- enabledPlugins filter: settings keys are ids (`name@market`), discovery knows dir-name+root — the install registry bridges them. A project record counts only for the workspace in its `root` (one workspace's disable never leaks into another). Hand-placed dirs without a record are never filtered; `--plugin` mounts are never filtered (explicit). Disabled plugins vanish silently — the disable IS the intent.
- Read-path tolerance mirror: a corrupt `installed.json` in DISCOVERY warns once and filters nothing (vs. the engine's strict typed error) — writes guess nothing, reads break nothing.
- `inspectPluginDir(dir, ws)` exported: dry-run the loader over a dir → `{name, detail, version?, warnings}` (this is the brief's "loadPluginDir 解析" reuse — the loader's own parse, counts only).
- `countHookCommands` now iterates `CANONICAL_HOOK_EVENTS` (the shared constant) instead of the fixed 4-event list, so E1's 21-event widening needs no fix here.
- `pluginMain` deps gained `env` (tests isolated; production default unchanged).

### 3. `packages/cli/src/settings-layer.ts` — one new export

- `readGlobalSettingsSync(env)` — the sync mirror of `readGlobalSettings` for sync discovery; `readGlobalSettings` now delegates to it (ONE implementation of the tolerant global-tier read; `saveGlobalSettings` untouched). File touched beyond the brief's list because the anchor named these functions and the load path is synchronous — a private sync read inside plugins.ts would have duplicated the tier's parse semantics in the wrong module.

## Tests (deterministic; tmpdirs; no network — git fixtures ride file://)

`marketplace.test.ts` (+~380 lines): install(user) full cycle (copy bytes, record shape, detail counts 2/1/1/2/1, one list row, loadPlugins discovers the user root, market source untouched); version fallback entry→manifest; symlink skip; git-sourced entry clones + pins the plugin repo's HEAD; typed failures (unknown market/plugin, unsafe name, escape/missing source, not-a-plugin, re-install/orphan dest, corrupt registry on install/uninstall/enable/list); project scope (dest + `root` record + project-root discovery); disable→gone / enable→back (settings key lifecycle); uninstall clears dir+record+key; bare-name ambiguity + `@market` disambiguation; adhoc rows; cascade removes both scopes + settings keys; project-record-without-root warned+kept.

`plugins.test.ts` (+~120 lines; all legacy calls pinned to an isolated `WUDAO_GLOBAL_HOME` via a `load()` wrapper since discovery now reads the real global home): user root after project root, duplicate name project-wins+warn; `installed.json` file skipped; user/project disable filtering incl. cross-workspace isolation; adhoc mounts never filtered; hand-placed dirs never filtered; corrupt registry warns once + no filtering; malformed settings non-fatal.

A1-review INFO folded in: `parseMarketSource("foo/bar")` stays `github` even when `./foo/bar` exists under cwd (chdir'd fixture, macOS realpath handled); `./foo/bar` and absolute paths are the local forms.

## Decisions worth flagging

- **`root` on project records** — the brief pinned `{name, market, scope}`; A1 left project-scope cascade to A2. Without the workspace path recorded, uninstall/cascade either guess from cwd (wrong-workspace deletion risk) or can't act. Recorded at install, read at uninstall/cascade.
- **Git-location plugin sources clone** (not just market-relative copies) — the design's live acceptance (`superpowers@superpowers-marketplace`) needs it: that market's entries point at git repos. Cloned installs keep `.git` (consistent with markets) and pin their own HEAD as `commit`.
- **`installed.json` strict for writes/list, tolerant-in-discovery, warn-and-skip in cascade** — three postures, each the safe one for its operation.
- **Concurrent-worktree note**: a `hookTranscriptRoot` edit in `src/index.ts` (not this task's file) appeared mid-session and breaks `pnpm build`/one e2e test until its owner lands the declaration. Nothing in A2 touches `index.ts`; verification used HEAD `index.ts` (see Status).

Not done (on purpose, per plan): CLI/slash subcommands (B1), web ops (C1), rescan seam (A3), README.
