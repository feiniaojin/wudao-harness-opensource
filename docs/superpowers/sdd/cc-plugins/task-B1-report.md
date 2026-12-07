# Task B1 Report — `/plugin` 斜杠 + `wudao plugin` CLI 全子命令（同引擎，--json）

Status: **complete** (no review round yet). Commit: `feat(cli): /plugin 斜杠与 wudao plugin CLI 全子命令（同引擎，--json）`. Tests: `packages/cli/tests/plugin-cli.test.ts` **40/40**; adjacent suites green (plugins/repl/slash-commands/marketplace/rescan/driver/app/tui-ux/ui/input); full `packages/cli` suite **136 files / 2112 tests green**; `pnpm test` monorepo green; `tsc --noEmit` clean; live CLI smoke through `dist/index.js` verified every subcommand end-to-end.

## What was built

### 1. `packages/cli/src/commands/plugins-command.ts` (new) — one grammar, two faces

- **`parsePluginArgs(argv)`** — the shared grammar parser (CLI argv without the leading `plugin`, or slash args tokenized on whitespace): `list · install <name>@<market> [--scope user|project] · uninstall|enable|disable <name>[@<market>] · marketplace add <source> [--name <name>] · marketplace list · marketplace update [<name>] · marketplace remove <name>`. Flags may appear anywhere; `--scope=`/`--name=` both spellings; unknown flag / misplaced flag (`--scope` off install, `--name` off add) / wrong arity → typed usage reason. `marketplace add` joins the rest of the line as the source so a local path with spaces survives both faces.
- **`pluginMain(argv, deps)` → `Promise<number>`** — the CLI face: exit **0** ok · **1** engine failure · **2** usage; `--json` prints one JSON object (`{error:{code,message}}` for failures, `{…,rescan}` receipts for mutating successes); `--help`/`-h` prints usage exit 0. Now async (the engine is).
- **`runPluginSlashCommand({args, cwd, env?, rescan?, busy?}) → Promise<string>`** — the slash face for the driver/REPL notice channels: Chinese notices, the busy guard, never throws. `--json` inside slash args is accepted and ignored (no JSON consumer on a notice channel; documented).
- **Ops through the engine** (`marketplace.ts`, no reimplementation): `list` = `pluginListInstalled` + `loadPlugins` (registry view + discovery view, both sections); install/uninstall/enable/disable = the A2 engine verbatim; marketplace add/list/update/remove = the A1 engine verbatim; bare `marketplace update` = every registered market (per-line ⚠️ on failures, exit 1 if any failed, partial success preserved).
- **Notices 中文**: `✅ 已安装 x@m（user 作用域）→ <dir>` + `将映射：技能 N · 命令 N · agents N · hooks N · MCP N` + rescan receipt `已热重扫：技能 N · 插件 N · hooks N`; `已卸载` / `已启用` / `已停用`（停用注明「从当前映射隐藏，登记保留」）/ `市场已添加：m（源 s）— N 个插件可安装` / `市场清单：` / `市场已更新` / `市场已移除：m` + `连带卸载：x、y`. Engine warnings ride every receipt as `⚠️` lines; failures return `⚠️ <engine message>` (typed code in `--json`).

### 2. The folded requirements

- **A3's deferred copy note** — the install notice adds `插件的 MCP 服务器在重启后生效（热重扫只换合并配置，不换已生成的工具集）` **only when the plugin declares MCP servers** (`detail.mcp > 0`; a plugin without servers gets no noise). Tests pin both directions.
- **Busy guard** — `uninstall` and `marketplace remove` (the cascade deletes plugin dirs a run's hooks may be executing from) refuse while a run is in flight with the exact family text `⚠️ 运行中无法 /plugin uninstall（任务进行中）` / `⚠️ 运行中无法 /plugin marketplace remove（任务进行中）`, **before any engine call** (asserted: registry and dirs untouched). `install`/`enable`/`disable`/`list` are busy-safe config-only ops and proceed mid-run (asserted). The guard lives in the runner (not the frontends) so the rule exists once; the CLI face never passes `busy` (headless has no run).
- **rescan on install-class success** — every op that changes what discovery would map (install / uninstall / enable / disable / marketplace remove's cascade) awaits `rescanExtensions()` and prints the fresh counts; `marketplace add`/`update` never do (no discovery input moves — spy-asserted 0 calls). A rescan failure is isolated: the op already succeeded, so the receipt degrades to `⚠️ 热重扫失败：…（安装已生效；重启后完全一致）` and never fails the exit code. The `rescan` seam is injectable; tests (and only tests) never read the developer's real global home through it.

### 3. Routing

- **`repl.ts`** — `ReplCommand` gains `{kind:"plugin", args}`; `parseReplCommand` parses `/plugin` / `/plugin <args>` (`/pluginx` and `/plugins` stay prompts); the loop calls the runner with `busy: activeGen !== null`. The A3 swap sink already hot-swaps this REPL's surfaces after the rescan.
- **`agent-driver.ts`** — `case "plugin"` in `routedSubmit` (after `case "agents"`): fire-and-notice through the runner with `cwd: o.workspaceRoot ?? process.cwd()` and the live `busy`. Because routing runs before the steering queue, config-only `/plugin` ops execute even mid-run — matching the immediate-command family's behavior for read-only ops.
- **TUI needs no change** — non-intercepted kinds fall through to `a.submit(text)` (app.tsx's final line), which lands in `routedSubmit`.
- **`slash-commands.ts`** — the builtin `/plugin` entry (menu + `/help`, rendered from the same table).
- **`plugins.ts`** — `"plugin"` joins `BUILTIN_COMMAND_NAMES` (defense in depth: a plugin shipping `commands/plugin.md` is warned + skipped; `parseReplCommand`'s guard also wins).
- **`index.ts`** — the `wudao plugin` dispatch awaits the now-async `pluginMain`.

## The one deliberate deviation from the brief (and why)

The brief said to grow `pluginMain` **inside `plugins.ts`**. It moved instead to `commands/plugins-command.ts` (the repo's command-face pattern; `commands/` is where every other slash/CLI command face lives). Reason: `marketplace.ts` (the engine) and `extension-state.ts` (the rescan seam) **both import `plugins.ts`** — `inspectPluginDir`/`loadPlugins`/`normalizeWorkspaceRoot`. Growing engine subcommands inside `plugins.ts` would close a `plugins ⇄ marketplace` import cycle, and this repo's import graph is verifiably acyclic (Tarjan over `packages/cli/src`: **0 SCCs** before and after this change; A1 even wrote the "plugins.ts never imports its own importer" note for exactly this reason). The move keeps that law intact; `plugins.ts` carries a pointer comment where `pluginMain` used to live, and its `list`-era tests moved with the import (`plugins.test.ts` — same assertions, `await`ed).

## Tests — `packages/cli/tests/plugin-cli.test.ts` (40)

All deterministic, tmpdirs + `WUDAO_GLOBAL_HOME` isolation, local-dir market fixtures (the copier path — no git child process, no network):

- **usage (6)**: bare / unknown subcommand / `list extra` / `install` without `@` / bad `--scope` / unknown flag + `--help` exit 0 — exit codes 2/0 + reason + usage text.
- **marketplace (9)**: add (registry materialized, `N 个插件可安装`), `add --json` shape, unparseable source → 1 + ⚠️, missing source → 2, list text + `--json` array, empty state, update named / bare / unknown, remove unregisters, **add never rescans (spy 0)**.
- **install/uninstall/enable/disable (10)**: default user scope (dir + registry record + notice counts + rescan spy 1), **MCP-restart line present for a plugin with MCP servers and absent without**, project scope (workspace dir + `root` = realpath — the A2 normalization), `install --json` `{id, scope, dir, detail, rescan}` exact, duplicate/unknown-market/unknown-plugin → 1, uninstall (dir + record gone, rescan), disable→`list --json` `enabled:false`→enable round-trip, unknown id → 1, **marketplace remove cascades both installs + rescan**.
- **list (2)**: empty home (`{installed:[], loaded:[]}` + both empty-state lines); after install both sections show it, and disable keeps the registry row while the loaded view empties (the enabledPlugins filter).
- **slash face (8)**: bare → usage notice; `list` (+`--json` degrades to text); `marketplace add <本地夹具>`; `install x@m --scope user` receipt (中文 + rescan spy + restart note); no-MCP plugin gets no restart note; **busy refusals exact-text for both dir-deleting ops with engine-untouched assertions**; busy-safe install/list/enable/disable proceed (spy 2); engine failures → ⚠️ never throws.
- **routing (5)**: `parseReplCommand` arm (+ `/pluginx`//`plugins` stay prompts, builtin wins over a registered plugin command of the same name, `isBuiltinCommandName("plugin")`); `listSlashCommands` builtin entry; **driver-level** — mid-run `/plugin marketplace remove` and `/plugin uninstall` land the refusal notices in history; idle `/plugin` → usage notice and `/plugin list` → inventory notice.

Also updated: `plugins.test.ts` (import moved + 6 calls awaited — the old `list`-era assertions all still pass unchanged), `slash-commands.test.ts` (the pinned builtin name list gains `plugin`).

## Live verification (beyond the suite)

Built `packages/cli` and drove `node dist/index.js plugin …` through an isolated home: bare usage exit 2 → `marketplace add` (count in notice) → `marketplace list --json` → `install` (receipt with rescan counts) → `list` (both sections, aligned columns) → `disable` + `list --json` (`enabled:false`, `loaded:[]`) → `uninstall` → `marketplace remove`. All exit codes and notices as specified.

## Decisions worth flagging

- **`uninstall` receipt honesty**: a rootless project record makes the engine warn + delete nothing (A2's stance); the notice claims `（目录与登记已删除）` **only when the engine had nothing to warn about** — the ⚠️ lines carry the nuance instead of a false ✅.
- **Bare `marketplace update` = all markets, partial-success preserving** (one bad market gets a per-line ⚠️, exit 1, the others' updates still reported). The engine API is per-name; the loop is 8 lines.
- **`marketplace add` count** comes from re-reading the just-materialized market (`readMarketplaceFile`), so the notice's `N 个插件可安装` is the same reader install will use; a failed count read silently drops the count (never fails the add).
- **`list` shows both views** — the registry (ids/scopes/enable state — what install/uninstall/enable/disable operate on) AND the loaded mapping (what discovery actually projects, warnings included). A disabled plugin staying visible as a registry row while vanishing from the loaded view is the enable/disable round-trip made observable; pinned by tests.
- **Slash `--json` accepted-and-ignored** rather than rejected: the grammar is shared; the rendering choice belongs to the face. A script wanting JSON has the CLI.

Not done (on purpose, per plan): C1 server op group + C2 web tab (they call `marketplace.ts` directly, not this module), D/E batches.
