# Config layering: how CC and dsh split GLOBAL vs PROJECT — and what wudao should do

Research date: 2026-08-17. Sources (read-only): `claude-code-sourcemap/restored-src/src/` (real CC),
`deepseek-harness/packages/` (dsh). All paths below are relative to those roots unless absolute.

---

## 1. Claude Code (real source)

### 1.1 Tier list + precedence

Settings sources, low → high (`utils/settings/constants.ts:7-22`, `SETTING_SOURCES`; comment:
"Order matters - later sources override earlier ones"):

| # | Source | Path | Writable? |
|---|--------|------|-----------|
| 0 | plugin settings base | contributed by installed plugins, allowlisted keys only (`utils/settings/settings.ts:657-667`) | no |
| 1 | `userSettings` (global) | `~/.claude/settings.json` (`settings.ts:239-242,264-272,278-282`) | yes |
| 2 | `projectSettings` (shared, checked in) | `<proj>/.claude/settings.json` (`settings.ts:298-307`) | yes |
| 3 | `localSettings` (gitignored) | `<proj>/.claude/settings.local.json` (`settings.ts:305`); auto-added to `.gitignore` on write (`settings.ts:508-513`) | yes |
| 4 | `flagSettings` | `--settings <file>` + SDK inline (`settings.ts:352-365`) | no |
| 5 | `policySettings` (enterprise/managed) | `/etc/claude-code/managed-settings.json` (linux), `/Library/Application Support/ClaudeCode` (macOS), `C:\Program Files\ClaudeCode` (win) (`utils/settings/managedPath.ts:11-27`) + `managed-settings.d/*.json` drop-ins | no |

UI save targets are only `local | project | user` (`constants.ts:191-195` `SOURCES`);
policy/flag are read-only (`constants.ts:180-185`).

**Policy tier has internal precedence, first-source-wins** (not merged): remote managed > MDM
(HKLM/plist) > managed-settings.json + drop-ins > HKCU (`settings.ts:319-345, 375-407, 675-739`).
Drop-ins themselves merge: base file first, then alphabetical, later wins — the systemd convention
(`settings.ts:63-70, 91-121`). The *winning* policy source then merges over the user/project chain.

### 1.2 Which domains are layerable

One **shared schema** (`SettingsSchema`, `utils/settings/types.ts:255-1073`) validates *every* tier —
the same keys are legal in global and project files. Layerable domains (all tiers):

- **permissions** (`permissions.allow/deny/ask/defaultMode/additionalDirectories`, `types.ts:42-85,372-374`)
- **hooks** (`types.ts:435-437`; 12 event names listed `settings.ts:594-608`)
- **env** (`types.ts:333-335`)
- **model** / **effortLevel** / **alwaysThinkingEnabled** (`types.ts:375-378,703-711,696-702`)
- **plugins** (`enabledPlugins` `types.ts:559-567`), **statusLine** (`types.ts:550-557`)
- **sandbox**, **outputStyle**, **language**, spinner, attribution, etc.

Domain-specific tier restrictions (the interesting part):

| Key | Restriction | Citation |
|-----|-------------|----------|
| `skipDangerousModePermissionPrompt`, auto-mode opt-ins | **projectSettings excluded** — "a malicious project could otherwise auto-bypass the dialog (RCE risk)" | `settings.ts:877-889, 913-928` |
| `autoMode` allow/soft_deny rules | projectSettings excluded, same RCE rationale | `settings.ts:930-982` |
| `autoMemoryDirectory` | "Ignored if set in projectSettings … for security" | `types.ts:944-949` |
| `availableModels`, `modelOverrides` | "Typically set in managed settings" (enterprise) | `types.ts:379-398` |
| `allowedMcpServers`/`deniedMcpServers` | enterprise allow/denylist | `types.ts:417-434` |
| `strictKnownMarketplaces`, `blockedMarketplaces` | "policy settings only" | `types.ts:601-622` |
| `sshConfigs`, `pluginTrustMessage` | "Typically/Only … managed settings" | `types.ts:1013-1052,1062-1070` |
| `allowManagedHooksOnly` / `allowManagedPermissionRulesOnly` / `allowManagedMcpServersOnly` / `strictPluginOnlyCustomization` | managed-settings-only kill switches | `types.ts:471-548` |
| `extraKnownMarketplaces` | "Typically used in repository .claude/settings.json" (project-typical, team distribution) | `types.ts:568-600` |

`/config` splits its writable keys between **'global'** (app-state in `.claude.json`: theme,
editorMode, verbose, autoCompactEnabled, teammateMode… ) and **'settings'** (settings.json: model,
permissions.defaultMode, language…): `tools/ConfigTool/supportedSettings.ts:15-27,29-186`.

### 1.3 Merge semantics

`loadSettingsFromDisk` (`settings.ts:645-796`): sources merged in priority order with lodash
`mergeWith` + `settingsMergeCustomizer` (`settings.ts:529-547`):

- **Deep merge** for objects (lodash default recursion).
- **Arrays: concat + dedup** (`uniq([...target, ...source])`, `settings.ts:529-531`) — so
  `permissions.allow`, hook lists, env entries from ALL tiers accumulate.
- Deletion on write uses explicit `undefined` (mergeWith customizer, `settings.ts:483-486`).
- On **writes** (`updateSettingsForSource`, `settings.ts:473-495`) arrays **replace, not concat** —
  "the responsibility on the caller to compute the desired final state."
- One bad permission rule doesn't nuke the file (`filterInvalidPermissionRules`,
  `settings.ts:217`); invalid file → errors surfaced, file skipped (`settings.ts:221-226`).
- Per-source and per-file parse caches; session cache; invalidation on internal write
  (`settings.ts:182-199,856-868`).

### 1.4 The global state file — `~/.claude.json`

Separate from settings: `utils/config.ts:183-268` `GlobalConfig` holds **state, not policy**:
oauthAccount/userID, numStartups, theme, tipsHistory, onboarding flags, iTerm/IDE setup tracking,
deprecated env/apiKeyHelper — plus **user-scope `mcpServers`** (`config.ts:207`) and a
**`projects` map keyed by absolute cwd** (`config.ts:188`). Each `ProjectConfig`
(`config.ts:76-136`) holds per-directory runtime facts: trust-dialog accepted
(`hasTrustDialogAccepted`), `allowedTools`, local-scope `mcpServers`, last session id/costs,
`enabledMcpjsonServers`, onboarding counters. Read: `config.projects[absolutePath]`
(`config.ts:1614`). I.e. CC keeps *project-scoped state inside the global file, keyed by path* —
not in the project dir.

### 1.5 Per-domain layering outside settings.json

- **MCP** (`services/mcp/config.ts:888-1003,1231-1238`): scopes `plugin < user < local` with
  `project` = `.mcp.json` walked root→cwd (closer file wins, `config.ts:922-950`); user scope =
  `.claude.json:mcpServers` (`config.ts:962-978`); local scope = `projects[cwd].mcpServers`
  (`config.ts:979-995`); enterprise = `managed-mcp.json` (`config.ts:996-1003`). Merge is
  **per-server-name replacement** (`Object.assign`, `config.ts:1232-1238`) then policy filter.
- **Markdown dirs (agents/commands/skills)** (`utils/markdownConfigLoader.ts:297-378`): managed
  `$MANAGED/.claude/<subdir>` > user `~/.claude/<subdir>` > project dirs walked cwd→git-root
  (`.claude/<subdir>` each level, stops at git root so parents can't leak in, `:234-289`); inode
  dedup for symlinked files (`:380-414`). Same-named agents: group order built-in < plugin < user <
  project < flag < managed, later `Map.set` wins (`tools/AgentTool/loadAgentsDir.ts:193-221`);
  overridden agents stay visible with `overriddenBy` (`agentDisplay.ts:35-68`).
- **Keybindings**: **global only** — `~/.claude/keybindings.json`
  (`keybindings/loadUserBindings.ts:4-9,115-117`); defaults + user appended, user entries override
  by key (`:196-197`); hot-reload via watcher. No project tier.
- **CLAUDE.md memory** (`utils/claudemd.ts:4-16`): managed (`/etc/claude-code/CLAUDE.md`) >
  user (`~/.claude/CLAUDE.md`, "private global instructions for all projects") > project
  (`CLAUDE.md`, `.claude/CLAUDE.md`, `.claude/rules/*.md`, walked to fs root; closer to cwd =
  loaded later = higher priority). Excludable via `claudeMdExcludes` (`types.ts:1053-1061`).

### 1.6 What CC does NOT globalize

- Nothing in the settings schema is hard project-only, but **trust-sensitive booleans ignore
  projectSettings** (§1.2 table) and enterprise keys only take effect from the policy tier.
- Project trust decisions, per-project onboarding, local MCP scope → live in `.claude.json`
  per-path sections, never in a project file the repo could forge.
- Sessions/transcripts: global `~/.claude/projects/<sanitized-cwd>/` (not examined in depth here).

---

## 2. deepseek-harness (dsh)

### 2.1 One harness home, user data only

`resolveDshHome` (`packages/util/home-paths/src/index.ts:12-18,61-91`): precedence
explicit-config > `$DSH_HOME` > `~/.dsh`; "The harness keeps all user data under one root."

### 2.2 Settings: single global user document, NO project tier

- One YAML/JSON document `~/.dsh/settings.yaml` (`packages/settings/settings-file/src/index.ts:22-27,56`),
  structured as **namespace sections** (one per registered plugin namespace).
- Resolution per namespace: **schema defaults → composition `base` (cordis.yml entry config) →
  user section** (`docs/subsystems/settings.md:5,63`; `packages/settings/settings/src/index.ts`).
  "Composition config stays in `cordis.yml` — a namespace carries only the user-editable subset."
- **There is no project-scoped settings file.** Project influence exists only through
  composition (app/launcher-level cordis.yml + profiles), not the user-settings seam.
- Write semantics: `update()` = sparse patch merged into the user layer only (never `base`);
  `replace()` = wholesale section (reset path; absent keys re-inherit base/defaults)
  (`docs/subsystems/settings.md:63,85-93`). Writes are comment-preserving leaf-level diffs on the
  YAML tree (`settings-file/src/index.ts:81-92,347-358`), atomic + cross-process file lock + hot
  reload watcher, 0600 perms (`:214-229`).
- Secrets: separate document `~/.dsh/.credentials.yaml` with enforced owner-only mode
  (`packages/credentials/credentials-local/src/index.ts:52-56,81,118`).

### 2.3 Skills: project beats user

`packages/skill/skill-filesystem/src/index.ts:36-40,246-258` — root ranks (lower wins on duplicate
names, `packages/skill/skill/src/index.ts:75-76`):

```
100 project  <projectRoot>/.dsh/skills
200 project  <projectRoot>/.agents/skills
300 custom   configured dirs
400 user     ~/.dsh/skills          (skipSystem)
500 user     ~/.agents/skills
600 bundled  shipped with the harness
```

### 2.4 Instructions (their WUDAO.md analog): global baseline + project + local overlay

`packages/context/agent-instructions/src/config.ts:12-13` — candidates `AGENTS.md`/`CLAUDE.md`
plus local overlays `AGENTS.local.md`/`CLAUDE.local.md`; user-global file is
`$DSH_HOME/AGENTS.md` (`src/render.ts:89-98`, `USER_GLOBAL_FILE`). Ordered **broadest → most
specific**; "more specific instructions take precedence" (`render.ts:153`); project root found by
walking up with root markers (`config.ts:21-22,41`; `skill-filesystem/src/index.ts:937-944`).

### 2.5 Profiles / composition layering (global)

`packages/boot/app-boot/src/profile.ts:5-13,35-38`: a profile is `$DSH_HOME/profiles/<name>` with
`package.json` (ordered `bundles` list) + `cordis.patch.yml`. Composition = bundle patches in
`dsh.profile.bundles` order → profile's own patch → launcher `--patch` layers. All global; nothing
project-scoped.

### 2.6 What dsh does NOT globalize (and does not project-ize)

- **No project settings file at all** — settings are user-global only; project coupling enters via
  skills/instructions directories and launcher composition.
- Runtime data (sessions, attachments `~/.dsh/attachments/v1`, anonymous identity id) lives under
  the harness home, not the project.

---

## 3. Where wudao-harness is today

- Project-only: `.wudao/settings.json` (top-level keys `hooks`, `longTask`, `permissions`,
  `writeVerify`, `longOutput` — `packages/cli/src/hooks-config.ts:84`), `.wudao/mcp.json`
  (`packages/cli/src/mcp/config.ts:22`), `.wudao/keybindings.json`
  (`packages/cli/src/slash-commands.ts:167`), plus dirs `agents/ skills/ plugins/ extensions/`
  and runtime data (`sessions/`, `memory.jsonl`, `plan.md`, `evals/`).
- Global: **only** `~/.wudao/WUDAO.md` (`packages/cli/src/project-context.ts:59`) — user-global
  baseline loaded FIRST (least specific), then the `.git`-bounded ancestor chain, most specific
  last (`project-context.ts:7-24`; static per session, prefix-cache safe).
- Settings writes are already protected: `.wudao/settings.json` + `.wudao/mcp.json` are
  PROTECTED_SETTINGS_FILES against self-escalation (`packages/cli/src/permission.ts:103-110`).

## 4. Recommendation — the global layer for wudao

Adopt CC's shape (dsh's single-global-document model doesn't fit us: we already have a rich
project tier and team-shared repos are a stated product goal).

### 4.1 Files under `~/.wudao/`

```
~/.wudao/
├── WUDAO.md          # existing user-global context (unchanged, loads first / least specific)
├── settings.json     # NEW: user tier, SAME schema as .wudao/settings.json
├── mcp.json          # NEW: user-tier MCP servers
├── keybindings.json  # NEW: user-tier keybindings
├── agents/           # NEW: user-tier agents (markdown/json, same format as project)
└── skills/           # NEW: user-tier skills (same SKILL.md format)
```

Optional later, only when a feature needs it: `~/.wudao/state.json` for genuinely global state
(onboarding flags, anonymous id — CC `.claude.json` / dsh identity precedent). Do NOT create a
`.claude.json`-style per-project-state grab-bag: our sessions/state already live in the project
`.wudao/` dir, which is the cleaner half of CC's design.

### 4.2 Precedence + merge semantics (deterministic, one canonical serializer)

Resolution order, low → high: **defaults < `~/.wudao/` (user) < `.wudao/` (project)**.
(`settings.local.json` and a managed/policy tier can be added later without reshaping this —
CC's ordering shows they slot in cleanly.)

- **settings.json**: deep-merge objects; **arrays concat + dedup** across tiers (CC
  `settingsMergeCustomizer`, `settings.ts:529-547`) so `permissions.allow/deny` accumulate and
  hooks from both tiers run (union, global first, project second). Scalars: project wins.
  Validate each file independently with the shared schema; a bad file warns and is skipped, never
  poisons the merged result (CC `settings.ts:217-226`).
- **mcp.json**: **per-server-name replacement, no field merge** — project server wins over a
  global server with the same name (CC `config.ts:1231-1238`). Global servers load once at
  startup, static per session (prompt/MCP tail stays byte-stable within a session — M26 invariant).
- **keybindings.json**: per-key override, defaults < global < project (CC precedent: user entries
  appended after defaults override by key).
- **agents/ skills/**: load both tiers; **same name → project wins**; keep the loser visible with
  an `overriddenBy: "project"|"user"` annotation in `/agents` `/skills` listings (CC
  `agentDisplay.ts:35-68`; dsh rank model `skill-filesystem/src/index.ts:36-40`).
- Hot-reload: keep today's behavior — settings hooks/permissions hot-reload at turn boundaries;
  anything feeding prompt bytes (WUDAO.md, skills manifest) stays frozen per session.

### 4.3 Domains that stay PROJECT-only (or trusted-tier-only)

1. **Permission-mode escalation keys** (anything like bypass/dangerous-mode acceptance,
   auto-mode opt-in): read **only from `~/.wudao/settings.json`**, ignore them in project files —
   CC's exact RCE rationale (`settings.ts:877-889`). Keep PROTECTED_SETTINGS_FILES semantics.
2. **`extensions/` and `plugins/`**: stay project-only for now — they are code execution
   (M39 trust model). CC globalizes plugin *enablement* via marketplaces with trust gates;
   revisit only together with a trust gate, not as plain dir loading.
3. **Runtime/state data**: `sessions/`, `memory.jsonl`, `plan.md`, `evals/` stay in the project
   `.wudao/`; nothing global.
4. **Credentials/keys**: if ever needed, a separate owner-only `~/.wudao/.credentials.yaml`
   (dsh precedent, 0600 enforced) — never inside settings.json, never project-scoped.
5. **`writeVerify` / `longTask` gates**: layerable like the rest of settings (they are behavior
   prefs, not trust boundaries) — but their *enforcement* stays in the kernel policy layer, so a
   project file can tighten, never weaken, what the global tier set for safety-relevant sub-flags
   (deny-style union semantics from the array-concat rule give this for free on rule lists).
