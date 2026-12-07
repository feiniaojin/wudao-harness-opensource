# Slash-Command Parity Inventory (authoritative)

Date: 2026-08-17. Sources (all read-only, under `/Users/qinyujie/xdev/github/wudao-harness-project/`):

- **CC** = real Claude Code, `claude-code-sourcemap/restored-src/src/` — registry: `src/commands.ts:258-346` (`COMMANDS()`), internal-only list at `commands.ts:225-254`.
- **CCB** = `claude-code/src/` (fork + extensions; superset of CC) — registry `src/commands.ts`, extras noted separately.
- **pi** = `pi/packages/coding-agent/src/core/slash-commands.ts:19-42` (`BUILTIN_SLASH_COMMANDS`); implementations in `src/modes/interactive/interactive-mode.ts`.
- **dsh** = `deepseek-harness/` — no fixed builtin list; commands are plugin-registered through `ctx.commands.register` (registry: `packages/interaction/commands/src/index.ts`). All 6 registration sites enumerated below.
- **wudao** = `wudao-harness/packages/cli/src/slash-commands.ts:24-40` (`BUILTIN_COMMANDS`) + CLI subcommands `packages/cli/src/index.ts:199-217` (`workflow` / `plugin` / `perms`).

Effort scale: **S** ≤ 1 day on existing architecture; **M** 1–3 days or new UI surface; **L** new subsystem.

---

## 1. Full reference command lists

### 1.1 CC (external-build built-ins, `commands.ts:258-346`)

| Command | What it does | Evidence (CC path prefix `restored-src/src/commands/`) |
| --- | --- | --- |
| `/add-dir` | Add a new working directory to the session | `add-dir/index.ts:5-6` |
| `/agents` | Manage subagent configurations (create/edit agent .md) | `agents/index.ts:5-6` |
| `/branch` | Create a branch of the conversation at this point | `branch/index.ts:6,9` |
| `/btw` | Ask a quick side question without interrupting the main run | `btw/index.ts:5-7` |
| `/chrome` | Claude-in-Chrome (Beta) settings | `chrome/index.ts` |
| `/clear` | Clear conversation history and free up context | `clear/index.ts:12-13` |
| `/color` | Set the prompt bar color for this session | `color/index.ts` |
| `/compact` | Clear history but keep a summary; optional summarization instructions | `compact/index.ts:6-8` |
| `/config` | Open the config panel (settings TUI) | `config/index.ts:6-7` |
| `/copy` | Copy Claude's last response to clipboard (`/copy N` for Nth-latest) | `copy/index.ts:9-11` |
| `/context` | Visualize current context usage as a colored grid | `context/index.ts:5-6` |
| `/cost` | Show total cost and duration of the current session | `cost/index.ts:10-11` |
| `/desktop` | Continue the current session in Claude Desktop | `desktop/index.ts` |
| `/diff` | View uncommitted changes and per-turn diffs | `diff/index.ts:5-6` |
| `/doctor` | Diagnose and verify installation and settings | `doctor/index.ts:5-6` |
| `/effort` | Set effort level for model usage `[low\|medium\|high\|max\|auto]` | `effort/index.ts:6-8` |
| `/exit` | Exit the REPL | `exit/index.ts` |
| `/export` | Export the conversation to a file or clipboard | `export/index.ts:5-6` |
| `/fast` | Toggle fast mode (cheaper model only) | `fast/index.ts:10-12` |
| `/feedback` | Submit feedback about Claude Code | `feedback/index.ts:9-10` |
| `/files` | List all files currently in context | `files/index.ts` |
| `/heapdump` | Dump the JS heap to ~/Desktop (debug) | `heapdump/index.ts` |
| `/help` | Show help and available commands | `help/index.ts` |
| `/hooks` | View hook configurations for tool events | `hooks/index.ts:5-6` |
| `/ide` | Manage IDE integrations and show status | `ide/index.ts:5-6` |
| `/init` | Initialize a new CLAUDE.md with codebase docs (guided multi-phase prompt) | `init.ts:228` (prompt body from `:93`) |
| `/keybindings` | Open or create the keybindings config file | `keybindings/index.ts:5-6` |
| `/login` / `/logout` | Anthropic account auth | `login/index.ts:8-9`, `logout/index.ts` |
| `/install-github-app`, `/install-slack-app` | Cloud app installs | `install-github-app/index.ts`, `install-slack-app/index.ts` |
| `/mcp` | Manage MCP servers | `mcp/index.ts:5-6` |
| `/memory` | Edit Claude memory files (opens CLAUDE.md/memory editor) | `memory/index.ts:5-6` |
| `/mobile` | QR code for the mobile app | `mobile/index.ts` |
| `/model` | Set the AI model (shows current; opens picker) | `model/index.ts:7-9` |
| `/output-style` | Deprecated → use /config | `output-style/index.ts:5-6` |
| `/permissions` | Manage allow & deny tool permission rules (interactive view/edit) | `permissions/index.ts:5-7` |
| `/plan` | Enable plan mode or view the current session plan | `plan/index.ts:5-6` |
| `/plugin` | Manage plugins | `plugin/index.tsx` |
| `/pr_comments` | Get comments from a GitHub pull request | `pr_comments/index.ts:4-5` |
| `/privacy-settings` | View and update privacy settings | `privacy-settings/index.ts:6-7` |
| `/release-notes` | View release notes / changelog | `release-notes/index.ts:4-5` |
| `/reload-plugins` | Activate pending plugin changes without restart | `reload-plugins/index.ts` |
| `/rename` | Rename the current conversation | `rename/index.ts:5-6` |
| `/resume` | Resume a previous conversation | `resume/index.ts:5-6` |
| `/review` (+`ultrareview`) | Review a pull request | `review.ts:35` (desc `:6`) |
| `/rewind` | Restore code and/or conversation to a previous point (alias `checkpoint`) | `rewind/index.ts:4-5` |
| `/sandbox` | Toggle sandboxing for bash | `sandbox-toggle/index.ts:6-8` |
| `/security-review` | Security review of pending changes on the branch | `security-review.ts:8` |
| `/session` | Show remote session URL + QR | `session/index.ts:6-8` |
| `/skills` | List available skills | `skills/index.ts:5-6` |
| `/stats` | Usage statistics and activity | `stats/index.ts:5-6` |
| `/status` | Version, model, account, API connectivity, tool statuses | `status/index.ts:5-7` |
| `/statusline` | Set up / customize the status line | `statusline.tsx` (`statusline.ts:185` import) |
| `/tasks` | List and manage background tasks | `tasks/index.ts:5-7` |
| `/terminal-setup` | Enable Shift+Enter / keybinding install for the terminal | `terminalSetup/index.ts:14-15` |
| `/theme` | Change the theme | `theme/index.ts:5-6` |
| `/thinkback`, `/thinkback-play` | Year-in-review / replay (promo) | `thinkback/index.ts`, `thinkback-play/index.ts` |
| `/usage` | Show plan usage limits | `usage/index.ts:5-6` |
| `/vim` | Toggle Vim/Normal editing | `vim/index.ts:4-5` |
| `/extra-usage`, `/rate-limit-options`, `/upgrade`, `/passes` | Subscription/limit flows | `extra-usage/index.ts`, `rate-limit-options/index.ts`, `upgrade/index.ts`, `passes/index.ts` |

Internal-only (`commands.ts:225-254`, ant/dogfood): `backfill-sessions`, `break-cache`, `bughunter`, `commit`, `commit-push-pr`, `ctx_viz`, `good-claude`, `issue`, `init-verifiers`, `force-snip`, `mock-limits`, `bridge-kick`, `version`, `ultraplan`, `subscribe-pr`, `reset-limits`, `onboarding`, `share`, `summary`, `teleport`, `ant-trace`, `perf-issue`, `env`, `oauth-refresh`, `debug-tool-call`, `agents-platform`, `autofix-pr`. Feature-gated: `webCmd`, `forkCmd`, `buddy`, `proactive`, `brief`, `assistant`, `bridge`, `remoteControlServer`, `voice`, `peers`, `workflows`, `torch`.

Note: CC has **no `/todos`** and **no `/bug`** in this snapshot — todos are the TodoWrite tool (surfaced in statusline), and the bug-report equivalent is `/feedback`.

### 1.2 pi built-ins (`pi/packages/coding-agent/src/core/slash-commands.ts:19-42`)

| Command | What it does | Evidence |
| --- | --- | --- |
| `/settings` | Open settings menu | `slash-commands.ts:20` |
| `/model` | Select model (opens selector UI), arg `<provider/model>` | `:21` |
| `/scoped-models` | Enable/disable models for Ctrl+P cycling | `:22` |
| `/export` | Export session (HTML default, or .jsonl path) | `:23` |
| `/import` | Import and resume a session from JSONL | `:24` |
| `/share` | Share session as a secret GitHub gist | `:25` |
| `/copy` | Copy last agent message to clipboard | `:26` |
| `/name` | Set session display name | `:27` |
| `/session` | Show session info and stats | `:28` |
| `/changelog` | Show changelog entries | `:29` |
| `/hotkeys` | Show all keyboard shortcuts | `:30` |
| `/fork` | Create a new fork from a previous user message | `:31` |
| `/clone` | Duplicate the current session at the current position | `:32` |
| `/tree` | Navigate session tree (switch branches) | `:33` |
| `/trust` | Save project trust decision for future sessions | `:34` |
| `/login` / `/logout` | Configure / remove provider authentication | `:35-36` |
| `/new` | Start a new session | `:37` |
| `/compact` | Manually compact the session context | `:38` |
| `/resume` | Resume a different session | `:39` |
| `/reload` | Reload keybindings, extensions, skills, prompts, themes, context files | `:40` |
| `/quit` | Quit | `:41` |

(Plus user extensions/skills/prompts, which appear as slash commands with `source: extension|prompt|skill` — `slash-commands.ts:4`.)

### 1.3 dsh (plugin-registered; registry `packages/interaction/commands/src/index.ts`)

| Command | What it does | Evidence |
| --- | --- | --- |
| `/plan` | Enter or leave plan mode, hint `[off\|message]` | `packages/plan/plan-mode/src/index.ts:270-273` |
| `/compact` | Compact older conversation history | `packages/compaction/command-compact/src/index.ts:100-103` |
| `/feedback` | Record feedback about this session, hint `<text>` | `packages/feedback/command-feedback/src/index.ts:101-106` |
| `/export` | Download this session log as a ZIP archive (web UI) | `packages/session-query/session-log-export/src/index.ts:19-23` |
| `/permission` | Switch permission preset (sandbox mode + approval policy), hint `<preset>` | `packages/interaction/permission-presets/src/index.ts:258-261` |
| `/goal` | Set or view the goal for a long-running task, hint `[<objective>\|clear\|edit\|pause\|resume]` | `packages/goal/command-goal/src/index.ts:164-168` |

### 1.4 CCB extras beyond CC (`claude-code/src/commands/`)

| Command | What it does | Evidence |
| --- | --- | --- |
| `/goal` | Set/view a persistent goal that drives auto-continuation across turns | `goal/index.ts:5-6` |
| `/recap` | Generate a one-line session recap now | `recap/index.ts:66-67` |
| `/mode` | Switch interaction mode (default/gentle/sharp/workhorse/token-saver/super-ai) | `mode/index.ts:5-6` |
| `/provider` | Switch API provider (anthropic/openai/gemini/grok/bedrock/vertex/foundry) | `provider.ts:166-167` |
| `/tui` | Toggle flicker-free TUI mode (on/off/status) | `tui/index.ts:156-157` |
| `/monitor` | Start a background shell monitor (Shift+Down to view) | `monitor.ts:22-23` |
| `/lang` | Set display language (en/zh/auto) | `lang/index.ts:5-6` |
| `/local-memory` | Manage local memory stores (~/.claude/local-memory, no API key) | `local-memory/index.tsx:5-7` |
| `/local-vault` / `/vault` / `/memory-stores` | Local encrypted secrets / remote vault / remote cross-device memory | `local-vault/index.tsx:5`, `vault/index.tsx`, `memory-stores/index.ts` |
| `/daemon` | Manage background sessions and daemon | `daemon/index.ts:6-7` |
| `/coordinator` | Toggle coordinator (multi-worker) mode | `coordinator.ts:18-19` |
| `/history` / `/send` / `/attach` / `/detach` / `/peers` / `/pipes` / `/pipe-status` / `/claim-main` | Multi-instance pipe/sub-CLI control | respective `src/commands/<name>/` |
| `/artifacts` | List HTML artifacts uploaded to cloud-artifacts | `artifacts/index.ts:5-6` |
| `/job` | Manage template jobs | `job/index.ts` |
| `/schedule` (triggers) | Cloud cron triggers (subscription) | `schedule/index.ts` |
| `/skill-learning` / `/skill-search` / `/skill-store` | Skill observe/evolve, auto-matching toggle, marketplace | respective dirs |
| `/web-tools` | Configure web search and web fetch backends | `web-tools/index.ts` |
| `/workflows` | Deterministic workflow scripts (feature-gated) | `workflows/` |

---

## 2. wudao-harness current state (what we HAVE)

From `packages/cli/src/slash-commands.ts:24-40` and `packages/cli/src/index.ts:199-217`:

| Ours | Reference equivalents | Note |
| --- | --- | --- |
| `/exit` (`/quit` alias) | CC `/exit`, pi `/quit` | parity |
| `/clear` | CC `/clear`, pi `/new` | ours = fresh session; pi's `/new` ≈ same |
| `/help` (`/?` alias) | CC `/help`, pi `/hotkeys` | parity |
| `/resume` | CC `/resume`, pi `/resume` | parity (10 most recent) |
| `/plan` | CC `/plan`, dsh `/plan` | parity |
| `/rewind` | CC `/rewind` (alias checkpoint) | ours = file-change list/undo; CC also rewinds conversation |
| `/compact` | CC `/compact`, pi `/compact`, dsh `/compact` | parity |
| `/context` | CC `/context` | ours = token occupancy report; CC = colored grid (same job) |
| `/skill:<name>` + bare list | CC `/skills`, pi skills-as-commands | ours inlines skills as commands — parity-plus |
| `/memory list\|del\|ok` | CC `/memory` | **partial**: ours manages a memory store; CC edits memory files |
| `/search <query>` | — (CC has no session search command) | ours is ahead here |
| plugin/extension commands | CC `/plugin` + plugin commands | we load plugin/extension commands dynamically |
| `wdh perms lint` | CC `/permissions` | **partial**: lint-only, no interactive view/edit |
| `wdh plugin list` | CC `/plugin` | **partial**: list-only |
| `wdh workflow run\|list` | CCB `/workflows` | parity (as CLI subcommand) |
| M53 in flight: `/edit` `/tree` `/switch` `/statusline --json` | pi `/fork`+`/tree`, CC `/statusline` | spec `docs/superpowers/specs/2026-08-17-m53-ux-contracts.md` |

---

## 3. (a) MISSING — every reference command we lack

Ranked by value in a coding-agent user's daily flow. "Evidence" cites at least one harness per row; full lists in §1.

| # | Command | What it does (per-harness evidence) | Effort |
| --- | --- | --- | --- |
| 1 | `/model` + `/effort` | CC `model/index.ts:7` set model mid-session (picker, shows current); CC `effort/index.ts:6` `[low\|medium\|high\|max\|auto]`; pi `slash-commands.ts:21` selector UI; CCB `provider.ts:166` provider switch. For us: swap ModelClient mid-run + set `reasoning_effort` (already a must-have param per design) | **M** |
| 2 | `/init` | CC `init.ts:228` — guided multi-phase bootstrap of CLAUDE.md/AGENTS.md from codebase analysis (phases incl. preference queue of hooks/skills/notes). Only CC has it; highest-leverage onboarding command | **M** |
| 3 | `/status` | CC `status/index.ts:5` — version, model, account/provider, API connectivity, tool statuses in one screen | **S** |
| 4 | `/cost` | CC `cost/index.ts:10` — total cost + duration of session; needs per-turn usage aggregation + per-provider price table (domestic models: also show tokens) | **S–M** |
| 5 | `/permissions` (interactive) | CC `permissions/index.ts:5` — view/edit allow & deny rules in a UI; dsh `permission-presets/src/index.ts:258` — switch preset (sandbox mode + approval policy); pi `slash-commands.ts:34` `/trust` saves project trust. Ours is lint-only | **M** |
| 6 | `/export` | CC `export/index.ts:5` — conversation → file/clipboard; pi `slash-commands.ts:23` — HTML/JSONL; dsh `session-log-export/src/index.ts:19` — ZIP. We already have JSONL sessions; need a renderer | **S–M** |
| 7 | `/memory` edit | CC `memory/index.ts:5` — edit memory files (CLAUDE.md et al.). Extend our `/memory` beyond store list/del to open/edit project + user context files | **S** |
| 8 | `/doctor` | CC `doctor/index.ts:5` — diagnose installation/settings. For us: node version, provider reachability, key presence, cache dir writability, settings parse, JSONL integrity | **M** |
| 9 | `/diff` | CC `diff/index.ts:5` — uncommitted changes + per-turn diffs. Builds on our rewind journal | **S** |
| 10 | `/review` + `/security-review` | CC `review.ts:35` (PR review), `security-review.ts:8` (pending changes). Both are prompt-type commands — cheap over existing loop | **S** each |
| 11 | `/rename` (session name) | CC `rename/index.ts:5`; pi `slash-commands.ts:27` `/name`. Feeds our `/resume` picker and `/search` ranking | **S** |
| 12 | `/agents` | CC `agents/index.ts:5` — manage subagent configurations (create/edit agent markdown). We have M9 subagents but no management surface | **M** |
| 13 | `/mcp` | CC `mcp/index.ts:5` — manage MCP servers (list/status/add/reset). Depends on MCP milestone (M11 bucket) | **S–M** once MCP exists |
| 14 | `/config` | CC `config/index.ts:6` — config panel; pi `slash-commands.ts:20` `/settings` menu. Minimal viable: open settings in `$EDITOR` + print effective config | **S** (editor) / **M** (panel) |
| 15 | `/add-dir` | CC `add-dir/index.ts:5` — add a working directory mid-session; our workspace-boundary machinery already exists | **S–M** |
| 16 | `/release-notes` | CC `release-notes/index.ts:4`; pi `slash-commands.ts:29` `/changelog`. Render our CHANGELOG | **S** |
| 17 | `/tasks` (background tasks) | CC `tasks/index.ts:5` — list/manage background tasks. (CC's "todos" are the TodoWrite tool, not a command; surface todos via statusline — already M53) | **M** |
| 18 | `/new` (distinct session file) | pi `slash-commands.ts:37`. Ours `/clear` covers the UX; a true new-session-file variant is a small delta | **S** |
| 19 | `/reload` | pi `slash-commands.ts:40` — reload keybindings/extensions/skills/themes/context files without restart | **S–M** |
| 20 | `/keybindings` / `/hotkeys` | CC `keybindings/index.ts:5` (open/create bindings file); pi `slash-commands.ts:30` (show shortcuts) | **S** |
| 21 | `/trust` | pi `slash-commands.ts:34` — persist project trust decision (feeds our workspace trust gate) | **S** |
| 22 | `/login` / `/logout` (API keys) | pi `slash-commands.ts:35-36` per-provider auth; CC's is account-based (cloud). For us: guided API-key entry per domestic provider | **S–M** |
| 23 | `/recap` | CCB `recap/index.ts:66` — one-line session recap (title generation) | **S** |
| 24 | `/goal` | dsh `command-goal/src/index.ts:164` (set/view/clear/pause/resume long-running goal); CCB `goal/index.ts:5` (drives auto-continuation). Aligns with our goal-gate work (research doc 14) | **M** |
| 25 | `/stats` | CC `stats/index.ts:5` — usage statistics/activity across sessions (from our JSONL) | **M** |
| 26 | `/copy` | CC `copy/index.ts:9`; pi `slash-commands.ts:26` — copy last response to clipboard | **S** |
| 27 | `/fork` / `/clone` | pi `slash-commands.ts:31-32`; CC `branch/index.ts:6`. M53 `/edit`+`/tree`+`/switch` covers most; fork-at-message and clone-current are deltas | **S–M** after M53 |
| 28 | `/btw` | CC `btw/index.ts:5` — side question without interrupting the main run (our steering queue is the substrate) | **M** |
| 29 | `/mode` | CCB `mode/index.ts:5` — interaction mode switch (maps to our permission modes + verbosity) | **M** |
| 30 | `/vim`, `/theme`, `/color` | CC `vim/index.ts:4`, `theme/index.ts:5`, `color/index.ts` — TUI cosmetics | **S** each, low value |
| 31 | `/terminal-setup` | CC `terminalSetup/index.ts:14` — Shift+Enter keybinding install | **S**, low value |
| 32 | `/feedback` | CC `feedback/index.ts:9`; dsh `command-feedback/src/index.ts:101` (writes structured feedback record — the local part is portable) | **S** |
| 33 | `/session-info` | pi `slash-commands.ts:28` — session id/model/entry stats | **S** |
| 34 | `/import` | pi `slash-commands.ts:24` — resume from an exported JSONL | **S** (we have JSONL + resume already) |
| 35 | `/files` | CC `files/index.ts` — list files currently in context | **S** |
| 36 | `/hooks` | CC `hooks/index.ts:5` — view hook configurations | **S** |
| 37 | `/sandbox` | CC `sandbox-toggle/index.ts:6` — toggle bash sandboxing | **M**, depends on sandbox milestone |
| 38 | `/lang` | CCB `lang/index.ts:5` — display language | **S**, low value |
| 39 | `/changelog`→ same as `/release-notes`; `/monitor` (CCB `monitor.ts:22` background shell monitor) → overlaps `/tasks` | — | — |
| 40 | `/pr_comments` | CC `pr_comments/index.ts:4` — GitHub PR comments; needs `gh`/network | **M**, network-dependent |

## 4. (b) HAVE (parity or ahead)

`/exit` `/quit` `/clear` `/help` `/resume` `/plan` `/rewind` `/compact` `/context` `/skill:<name>` `/search` (ahead — no reference has CJK session search as a command) `/memory` (partial) `wdh perms lint` (partial) `wdh plugin list` (partial) `wdh workflow run|list` + plugin/extension command loading. M53 in flight: `/edit` `/tree` `/switch` `/statusline --json`.

## 5. (c) N/A for us (cloud/account/first-party-only)

`/login`+`/logout` in their CC form (Anthropic account; ours would be API-key setup, listed as missing #22), `/install-github-app`, `/install-slack-app`, `/desktop`, `/mobile`, `/session` (QR/remote URL), `/upgrade`, `/usage` (plan limits), `/extra-usage`, `/rate-limit-options`, `/passes`, `/privacy-settings`, `/stats`-as-plan-metrics (local variant listed #25), `/chrome`, `/ide` (no IDE integration), `/thinkback` `/thinkback-play` `/stickers` (promo), `/share` (pi gist — needs GitHub), `/teleport`, `/oauth-refresh`, `/env`, `/heapdump`, `/onboarding`, `/bug` (does not exist in any of the four sources; CC's equivalent is `/feedback`), `/todos` (not a command in CC — TodoWrite tool + statusline; our statusline M53 covers surfacing).

---

## 6. Ranked missing list (top 15, by daily-flow value)

1. **`/model` + `/effort`** — mid-session model + reasoning-effort switch (CC model:7/effort:6, pi:21). Daily, multiple times.
2. **`/init`** — guided CLAUDE.md/AGENTS.md bootstrap from codebase scan (CC init.ts:228). First command every new repo runs.
3. **`/status`** — version/model/provider/connectivity/tool-status one-pager (CC status:5).
4. **`/cost`** — session cost + duration + token totals (CC cost:10).
5. **`/permissions` interactive** — view/edit allow/deny rules + preset switch, beyond our lint (CC permissions:5, dsh permission-presets:258).
6. **`/export`** — render session to markdown/HTML/file (CC export:5, pi:23, dsh session-log-export:19).
7. **`/memory` edit** — open/edit project + user context files, not just store list/del (CC memory:5).
8. **`/doctor`** — env/provider/keys/cache/JSONL health check (CC doctor:5).
9. **`/diff`** — uncommitted + per-turn diffs over our rewind journal (CC diff:5).
10. **`/review` (+`/security-review`)** — PR/pending-change review as prompt commands (CC review.ts:35, security-review.ts:8). Cheapest high-value adds.
11. **`/rename`** — name sessions; feeds `/resume` and `/search` (CC rename:5, pi /name:27).
12. **`/agents`** — manage subagent definitions (CC agents:5).
13. **`/mcp`** — MCP server status/management (CC mcp:5) — gate on MCP milestone.
14. **`/config`** — effective-settings view + edit (CC config:6, pi /settings:20).
15. **`/add-dir`** — add working directory mid-session (CC add-dir:5).

Just-missed: `/release-notes`, `/tasks`(background), `/recap`, `/goal`, `/reload`, `/keybindings`.
