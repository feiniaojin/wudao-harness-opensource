# Task A3 Report — rescanExtensions 热重扫缝（+ A2 复审搭车修复）

Status: **complete** (review fix round 1 applied). Commits: see `git log` (piggyback fix round; feat round `feat(cli): rescanExtensions——…`; review fix round 1). Tests: `packages/cli/tests/rescan.test.ts` 15/15, marketplace piggyback tests in-file green, app/use-agent/permission suites green; full workspace suite green.

## Review fix round 1 (SPEC ✅ / QUALITY ❌ → addressed)

1. **[MEDIUM] TUI re-render clobber (app.tsx useAgent opts)** — the opts still fed `skills: props.skills ?? []` (boot list) while the sink landed fresh skills via `replaceExtensions`; `useAgent` calls `driver.setOptions(opts)` on EVERY render, so the first post-swap render clobbered `o.skills` back to boot — the menu showed the new skill (React-side `extLive`) but driver `/skill:<new>` failed with the stale listing. Fixed: the opts now feed the LIVE overlay local (`skills,`). Test (`tests/app.test.tsx`): render → install a new skill → `rescanExtensions()` → type `/skill:beta hi` → the model receives the `<skill name="beta">` envelope. Verified to FAIL on the reverted one-liner (the regression is pinned, not just covered).
2. **[LOW] REPL permission layer froze the boot hook (repl.ts)** — `withPermissionRequestHook(live.hooks?.onPermissionRequest, …)` captured the hook argument ONCE, so a rescan's swapped `onPermissionRequest` never reached the REPL permission layer until restart (runTurn hooks were already live — a partial swap). Fixed with `livePermissionRequestHook(getHook, …)` (new, in `permission.ts` beside the layer it wraps): rebuilds the inner `withPermissionRequestHook` layer only when the hook REFERENCE changes — one field read per decision, and the layer stays exactly as absent/present as before (no hook → `classify ?? staticDecide`, byte-identical). Tests (`tests/rescan.test.ts`): a swapped hook drives the very next decision (spy; the boot hook never fires again), and the no-hook layer stays a pure passthrough. The TUI needs no equivalent (its gate is a `useMemo` keyed on `liveHooks` + the `setOptions` refresh).
3. **[INFO·folded] test + doc** — the cache-invariant tests now ALSO pin the stripped prompt against the canonical `buildSystemPrompt(ws, false, [])` no-skills baseline (a systematic strip error would cancel out in strip-vs-strip alone); documented below that boot `loadHooksSettings` warnings now route through the boot `warn` sink (`mcpWarn`: `⚠️ msg` on stderr) instead of hooks-config's bare `msg` default — cosmetic prefix change on malformed hook-settings warnings, no behavior change.

## What was built

### 1. `packages/cli/src/extension-state.ts` (new) — the re-entrant assembly + rescan

- `buildExtensionState(cwd, argv, opts?) → Promise<ExtensionState>`: the boot extension assembly extracted VERBATIM from index.ts's main() — `loadPlugins` (project+user scope+`--plugin`, enabledPlugins filter inside) → `collectPluginCommands`/`collectPluginAgents` → `loadHooksSettings` + `mergeHooksSettings` + `buildConfiguredHooks` + `composeAgentHooks` → `fileChangeTargets` → `loadSkills` + `appendPluginSkills` + `applySkillVisibility` + `loadSkillOverrides` → `mergeMcpConfigs(loadMcpConfig(cwd), plugins)`. Byte-parity with the pre-A3 inline code is the contract (same loaders, same order); `opts` carries the injection seams (`env` for tests, `warn`/`hookWarn`, `extensionsHooks`, `hookRuntime`).
- `ExtensionState` = `{plugins, pluginCommands, pluginAgents, hooksSettings, hooks, fileWatchTargets, skills, mcpConfig, counts}`; `counts = {skills, plugins, hooks}` (hooks = total hook commands across `CANONICAL_HOOK_EVENTS` in the MERGED settings — `countHookCommands`, now exported from plugins.ts so a widened event set moves both the list and the count).
- `rescanExtensions(): Promise<{skills, plugins, hooks}>` — re-runs the SAME build (boot cwd/argv/seams stored by `initExtensionRuntime`), swaps the module box, and fans the fresh state out to every registered sink with **observer isolation** (a throwing sink never blocks the others). Uninitialized (a headless `wudao plugin` process) → builds fresh counts, fires nothing.
- `registerExtensionSwapSink(sink) → unregister`, `getExtensionState()`, `resetExtensionRuntime()` (test seam).
- Extensions (`.wudao/extensions/*.mjs`) are CODE and are **not rescanned** — re-import would double-register state; their boot `hooks` object rides every rebuild (`attachBootExtensions` at boot; `opts.extensionsHooks` from rescan).

### 2. Cache invariant (THE assertion)

The rescan may move ONLY the trailing `<available_skills>` manifest of the system prompt. Skills ride the absolute tail of `buildSystemPrompt`; every prompt rebuild goes through `buildSystemPrompt(root, <session-static hasMcpTools>, fresh.skills)`. `packages/core/src/state.ts` gained `replaceSystemPrompt(state, next)` — the ONE sanctioned rewrite of the (still-`readonly`) `AgentState.systemPrompt`, documenting the tail-only/turn-boundary contract; the field stays readonly everywhere else so nothing else can shift prompt bytes mid-session. Pinned by tests: prompt-before/after rescan with the tail stripped are **byte-equal**, the tail grows/shrinks by exactly the changed skill lines, and `promptAfter.startsWith(prefix)`.

### 3. Driver seam — `agent-driver.ts`

- `AgentDriver.replaceExtensions(ext: DriverExtensionSwap)` with `{skills?, pluginCommands?, pluginAgents?, hooks?, systemPrompt?}`. Idle → applied immediately (option slots merged + `replaceSystemPrompt`). **Busy → parked** (successive parks merge, later fields win) and landed at **run settle** — the same turn-boundary discipline as a queued `/model` switch; the in-flight run keeps its prompt/hook bytes, and a settle notice lands in history.
- Why a setter at all: `setOptions` swaps `o` wholesale but the loop reads **state.systemPrompt**, which `opts.systemPrompt` only seeds at creation — the TUI's per-render `setOptions` could never land a new prompt. This is the finding that made the explicit setter necessary (the brief anticipated exactly this fork).

### 4. Frontend wiring (sinks registered at startup, unregistered at teardown)

- **REPL** (`repl.ts`): the frozen `skills`/`opts.pluginCommands`/`opts.hooks` locals became one mutable `live` box read at every site (loop options, gates, /skill: + plugin-command routing, /help listing, status counts, compaction hooks, the loop controller), `slashCommands` rebuilt on swap, and the prompt rewritten via `replaceSystemPrompt`. The REPL is sequential — a rescan can only land between turns.
- **TUI** (`tui/app.tsx`): an `extLive` React-state overlay (props stay the fallback) re-derives the slash menu, routing parse, `systemPrompt` memo and the useAgent opts; the same sink also calls `driver.replaceExtensions` for the state-side prompt. The sink's session-static facts (workspaceRoot/hasMcpTools/hasReadTool) are captured once — the invariant depends on them never shifting.
- **ui/Slack** (`driver/session-engine.ts`): sink → `driverBox.current?.replaceExtensions(...)`; unregistered in `close()`.
- `index.ts`: boot now calls `buildExtensionState` → `loadExtensions` (needs the plugin command names) → `attachBootExtensions` → `initExtensionRuntime`; `loadMcpToolsFor` reads the live `getExtensionState()?.mcpConfig` (pre-A3 merge kept as the never-live fallback).

### 5. MCP hot-swap scope (deliberate boundary)

A rescan hot-swaps the merged MCP **config** (a plugin's `.mcp.json` server joins `mcpConfig` immediately — asserted in tests) and the hooks fire-runtime, but it does NOT respawn MCP tool sets mid-session: spawned tools live in the tool array, and a tool-list change shifts the tool-schema prefix (the exact cache break the harness elsewhere treats as a one-time declared event, cf. defer/load_tools). Plugin MCP servers take effect on restart or the next `loadMcpToolsFor` consumer. Flagged for B1's notice copy.

## A2-review piggybacks (separate focused commit)

1. **rootless project uninstall no longer guesses** — `pluginUninstall` on a project record without `root` now mirrors the remove-cascade: warn + keep the record + delete nothing (the old `match.root ?? deps.workspaceRoot ?? process.cwd()` chain could `rm` a same-named dir in a different workspace). Test: rootless record + decoy dir in another workspace → warn names the plugin + "root", record intact, decoy untouched.
2. **project roots are realpath-normalized** — `pluginInstall` records `normalizeWorkspaceRoot(ws)` (realpath with raw fallback); discovery's filter compares through `sameWorkspaceRoot` (both sides normalized). A symlinked workspace (or macOS `/var` vs `/private/var`) no longer splits one workspace in two and fails OPEN the enabledPlugins filter. Tests: install via a symlinked alias records the real path and is discoverable through BOTH spellings; a disable set through one spelling filters through the other. The pre-existing `root: ws.dir` assertion was updated to `realpathSync(ws.dir)` accordingly.

## Tests (deterministic; tmpdirs; no network)

`tests/rescan.test.ts` (15): assembly shape + determinism; boot→rescan no-change counts; new-skill rescan (tail +1 line, prefix byte-equal AND equal to the canonical no-skills baseline, new name only in the tail); skill removal (tail −1, prefix byte-equal); hooks+mcp hot-swap at state level; sink isolation; unregister + uninitialized-rescan; driver idle swap (o + state prompt + next run reads new hooks — the run's `onRunStop` fires B, not A); busy parking (in-flight run keeps the old prompt, swap lands at settle); successive parked swaps merge; symlinked-workspace consistency; the two `livePermissionRequestHook` cases (review round 1). Plus the TUI re-render survival test in `tests/app.test.tsx`.

## Decisions worth flagging

- **`replaceSystemPrompt` in core** rather than widening `AgentState.systemPrompt` to mutable — keeps the readonly invariant for every other writer; the sanctioned seam carries the contract in its doc.
- **Parked swaps apply unconditionally at settle (even inactive drivers)**, with the history notice gated on `active` — a StrictMode remount or unmount can never strand a swap.
- **Headless `rescanExtensions()` returns real counts** (fresh build from process cwd, no sinks) so B1's `/plugin`/CLI receipt works in the subcommand process where no session was booted.
- **countHookCommands exported** (was private) — one implementation over `CANONICAL_HOOK_EVENTS`, shared by `formatPluginList` and the rescan count.
- **Boot warn routing (cosmetic)**: the extracted assembly threads the boot `warn` sink into `loadHooksSettings` — malformed hook-settings warnings at boot now print with the shared `⚠️ ` prefix (previously hooks-config's bare default). Same stream, same visibility, no behavior change.

Not done (on purpose, per plan): B1's `/plugin` slash+CLI entry points (they call `rescanExtensions()` after installs), C1/C2 web ops+tab, D/E batches.
