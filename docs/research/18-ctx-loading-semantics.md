# Project-context instruction loading — reference harness research (for M54 alignment)

> Question: EXACTLY how do the reference harnesses load project-context instruction files
> (CLAUDE.md / AGENTS.md)? How does our root-only + alphabetical M54 loader compare, and
> what should we change?
> Date: 2026-08-17. All paths relative to `/Users/qinyujie/xdev/github/wudao-harness-project/`.
> Sources with file:line evidence: `claude-code-sourcemap` (real CC), `deepseek-harness` (dsh),
> `claude-code` (CCB). `learn-claude-code` checked and ruled out (see §4). No Codex repo
> in the workspace (see §5).

---

## 1. Real Claude Code (`claude-code-sourcemap/restored-src/src/`)

Core loader: `utils/claudemd.ts` (1479 lines). Injection: `context.ts` + `utils/api.ts` + `query.ts`.
Lazy subdir path: `utils/attachments.ts` + `tools/FileReadTool/FileReadTool.ts`.

### 1.1 WHICH files

Documented tier order in the module header, `utils/claudemd.ts:2-10`:

1. **Managed** — `/etc/claude-code/CLAUDE.md` + `.claude/rules/*.md` (enterprise policy; loaded first, always) — `claudemd.ts:804-823`, `getMemoryPath('Managed')` in `utils/config.ts:1791-1800`.
2. **User** — `~/.claude/CLAUDE.md` + `~/.claude/rules/*.md` — `claudemd.ts:826-847`.
3. **Project** — per walked directory: `CLAUDE.md`, `.claude/CLAUDE.md`, and **all** `.md` under `.claude/rules/` (recursive, subdirs included) — `claudemd.ts:886-919`.
4. **Local** — `CLAUDE.local.md` (gitignored private overlay) — `claudemd.ts:922-933`.

Plus, conditionally: `--add-dir` directories (env-gated `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD`, default off) — `claudemd.ts:940-977`; auto-memory `MEMORY.md` and team-memory entrypoints — `claudemd.ts:980-1007`. **No AGENTS.md support anywhere in the loader.**

Precedence is positional, not selective: *all* existing files load and concatenate; "Files are loaded in reverse order of priority, i.e. the latest files are highest priority with the model paying more attention to them" — `claudemd.ts:9-10`.

### 1.2 WHERE

- **Upward walk to the filesystem root**: from `getOriginalCwd()` up via `dirname` until `parse(currentDir).root`, collecting every directory — `claudemd.ts:850-857`; then processed **root → cwd** via `dirs.reverse()` — `claudemd.ts:877-878`. So parent files come FIRST (broadest), cwd files LAST (most specific, highest priority). "Files closer to the current directory have higher priority (loaded later)" — `claudemd.ts:15`.
- Per directory the probe order is `CLAUDE.md` → `.claude/CLAUDE.md` → `.claude/rules/*.md` → `CLAUDE.local.md` (`claudemd.ts:887-933`).
- Worktree de-dup: when cwd is a nested worktree inside the main repo, checked-in (Project) files from dirs above the worktree but inside the main repo are skipped so content isn't loaded twice — `claudemd.ts:859-884`.
- **Subdirectories below cwd: lazy, on file access.** The Read tool records every successfully read file into `context.nestedMemoryAttachmentTriggers` — `tools/FileReadTool/FileReadTool.ts:848, 870, 1038`. On the next turn, `getNestedMemoryAttachmentsForFile` — `utils/attachments.ts:1792-1862` — walks the directories **between cwd and the touched file** and loads, per directory: `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, unconditional `.claude/rules/*.md`, plus **conditional rules** whose YAML-frontmatter `paths:` globs match the touched file (`processConditionedMdRules`, `claudemd.ts:1354-1397`). These are injected as **attachments appended to the conversation**, not into the system prompt. One-shot per file path per conversation (path-set dedup).
- User-global and managed tiers come from the home/policy dirs, not the walk.

### 1.3 HOW combined

- `getClaudeMds` — `claudemd.ts:1153-1195` — renders each file as:
  `Contents of <absolute path> (<description>):\n\n<content>`, descriptions like "(project instructions, checked into the codebase)" / "(user's private global instructions for all projects)" — `claudemd.ts:1168-1185`. Joined with `\n\n` and prefixed by `MEMORY_INSTRUCTION_PROMPT`: "Codebase and user instructions are shown below. Be sure to adhere... IMPORTANT: These instructions OVERRIDE any default behavior and you MUST follow them exactly as written" — `claudemd.ts:89-90`.
- **Injection point is the message stream, not the system prompt.** `getUserContext` (memoized) produces `{ claudeMd, currentDate }` — `context.ts:155-189`. `prependUserContext` — `utils/api.ts:449-474` — wraps it as `<system-reminder>...# claudeMd\n<...>\n# currentDate\n<...></system-reminder>` in an `isMeta` user message placed **before the first real user message**; applied on every model call at `query.ts:660`.
- **@include imports**: `@path`, `@./rel`, `@~/home`, `@/abs`; parsed from leaf text nodes only (skips code blocks/spans); `MAX_INCLUDE_DEPTH = 5`; text-file extensions only (allowlist of ~130 extensions); circular refs prevented; external includes (outside cwd) require per-project approval — `claudemd.ts:18-26, 96-227, 451-535, 537, 618-685, 798-801, 1404-1430`.
- **Size**: `MAX_MEMORY_CHARACTER_COUNT = 40000` chars per file — `claudemd.ts:92` — is **advisory**: `getLargeMemoryFiles` (`claudemd.ts:1132-1134`) only feeds a `/doctor` warning — `utils/doctorContextWarnings.ts:39-62` ("Large CLAUDE.md file detected..."). CLAUDE.md content is never truncated (only the auto-memory MEMORY.md entrypoint is line/byte truncated — `claudemd.ts:381-385`).
- Exclusion setting `claudeMdExcludes` can drop specific files by glob — `claudemd.ts:540-573`.

### 1.4 WHEN loaded

- **Once per conversation, memoized**: `getMemoryFiles` is `memoize(...)` — `claudemd.ts:790`; `getUserContext` is memoized with the comment "This context is prepended to each conversation, and cached for the duration of the conversation" — `context.ts:113-115, 152-155`.
- Cache is cleared only at discrete events: managed-settings sync push (`services/settingsSync/index.ts:575`), worktree enter/exit (`tools/EnterWorktreeTool/EnterWorktreeTool.ts:101`, `tools/ExitWorktreeTool/ExitWorktreeTool.ts:144`, `setup.ts:280`), session restore (`utils/sessionRestore.ts:363, 387`), `/clear` (`commands/clear/caches.ts:84`), and **post-compact** with load reason `'compact'` (`services/compact/postCompactCleanup.ts` + `claudemd.ts:1088-1130`). There is **no mtime watcher on CLAUDE.md** (the `watchFile` in `utils/config.ts:991-1031` watches settings files for cross-instance sync).
- Lazy subdir loads happen per Read-tool touch, at the following turn boundary (`attachments.ts:2167-2194` consumes and clears the trigger set).
- An `InstructionsLoaded` hook (fire-and-forget audit) fires per file with reasons `session_start | compact | include | nested_traversal | path_glob_match` — `claudemd.ts:1042-1071`, `attachments.ts:1753-1770`.

### 1.5 KV-cache discipline

- CLAUDE.md bytes never enter the system prompt, so the cached system-prompt prefix is immune to instruction-file churn; the claudeMd reminder is message[0] and `getUserContext` is memoized → byte-stable across turns (`context.ts:155`, `api.ts:449-474`, `query.ts:660`).
- Subdir/lazy loads are **append-only attachments** in later messages — the prefix is never rewritten.
- The only mid-conversation reload (post-compact) happens at the compact boundary, where the cache is already cold by design, and it re-primes the fresh prefix (`claudemd.ts:1088-1108`).

---

## 2. deepseek-harness (`deepseek-harness/packages/context/agent-instructions/`)

Files: `src/config.ts`, `src/files.ts`, `src/render.ts`, `src/index.ts` (plugin), `src/state.ts`.

### 2.1 WHICH files

- Per directory: **both** `AGENTS.md` AND `CLAUDE.md` load when both exist (`DEFAULT_INSTRUCTION_FILE_CANDIDATES = ['AGENTS.md', 'CLAUDE.md']` — `config.ts:12`); local overlays `AGENTS.local.md` / `CLAUDE.local.md` load after the base files in the same directory (`config.ts:13`, `files.ts:301-307`).
- Per-directory **trimmed-content dedup**: later candidates whose trimmed content duplicates an earlier sibling in the same directory collapse (keeps earliest; symlinked identical files collapse too) — `files.ts:359-384`.
- User-global: a **single** `$DSH_HOME`/`~/.dsh/AGENTS.md` (`USER_GLOBAL_FILE = 'AGENTS.md'` — `render.ts:98`; discovered first, before any project file — `files.ts:280-296`). No managed/enterprise tier.

### 2.2 WHERE

- **Walk up from cwd to the project root, not the filesystem root.** `findProjectRoot` walks upward to the first directory containing a root marker, default `['.git']`, and **falls back to cwd when no marker exists** — `config.ts:11`, `files.ts:168-191`.
- The chain is loaded **root → cwd** ("ordered from broadest to most specific") — `ancestorChain` `files.ts:193-212`, discovery order `files.ts:298-307`: user-global first, then each directory root→cwd, candidates then local overlays per directory.
- **Subdirectories below cwd: lazy, on file-touch tools.** `FILE_TOUCH_TOOL_NAMES = new Set(['read', 'write', 'edit'])` — `index.ts:70`; `tools/result` hook records touched paths — `index.ts:350-366`; `descendantDirsBetween(root, touchedPath)` returns the dirs strictly between cwd and the touched file — `files.ts:219-227`. Loaded as "Additional instructions from: <path>" scoped messages ("These instructions apply to work under `<dir>`...") — `render.ts:148-157`.

### 2.3 HOW combined

- Rendered inside a `<system-reminder>` frame baked into a **user message** (not the system prompt) — `render.ts:10-11, 227-243`.
- Intro states precedence explicitly: "More specific instructions take precedence over broader ones. They do not override system, developer, or direct user instructions." — `render.ts:12-14`.
- Per file: `Instructions from: <project-relative displayPath>\n\n<content>` — `render.ts:85-87`.
- **Hard byte budgets**: `maxSourceBytes` default **1 MiB per file** — over the cap the file is ignored entirely (`config.ts:14`, `files.ts:327-357`); `maxBytes` caps the **rendered set** with precedence-aware eviction: drop broadest files first (`files.slice(start)` loop), then binary-search-truncate only the most-specific file, then degrade to a notice-only marker that names what was omitted/truncated — `render.ts:275-332, 215-225`. A UTF-8-safe truncation backs out of split code points — `render.ts:69-79`.
- No @include/@file syntax.

### 2.4 WHEN loaded / hot reload

- Plugin composes in `agent/pre-step` (before each agent step) — `index.ts:322-348`. The **baseline loads once per session** and is kept while its identity (cwd + projectRoot + config) is unchanged — `workspaceBaselineIdentity` `config.ts:69-82`, `index.ts:126-129, 135-186`.
- **Per-step reconciliation = hot reload via append.** Every step, loaded scopes are re-probed by provider stat `version`; changed files are re-read and rendered as NEW append-only messages — `set`: "Additional instructions from:", `replace`: "Updated instructions from: ... Use the following content instead of the previously loaded instructions", `remove`: "Instructions removed: ..." — `render.ts:171-184`, `state.ts:246+`, `index.ts:187-210`. The original baseline message is never rewritten; a full baseline replacement (identity change) is announced with "This complete workspace instruction baseline replaces all earlier workspace instruction baselines" — `render.ts:15-18`.
- File-touch projections are queued and flushed at `step/end` / `turn/end` boundaries — `index.ts:305-320`.

### 2.5 KV-cache discipline

- Baseline is one durable user message; all subsequent changes are appended messages — the request history stays append-only, so the provider prefix is never invalidated by instruction edits (deltas ride at the tail).
- Budget eviction is deterministic on a stable ordering (broadest→most specific), so re-renders are reproducible.

---

## 3. CCB `claude-code` (fork)

`claude-code/src/utils/claudemd.ts` is a **near-verbatim copy** of the real-CC loader — `diff` against the sourcemap version shows only one hunk: `isMemoryFilePath` path normalization for `.claude/rules/` detection (CCB normalizes backslashes; real CC uses `sep`-joined check). All tiers, walk-to-root order, @include, 40k advisory cap, lazy nested loading, and message-stream injection are identical. `getMemoryPath` confirms the same tier paths — `claude-code/src/utils/config.ts:1791-1800`. CCB's only `AGENTS.md` use is an unrelated "autonomy authority" feature (`src/utils/autonomyAuthority.ts:16`), not instruction loading. **Treat CCB as +1 vote for real-CC semantics, not an independent design.**

## 4. `learn-claude-code` — ruled out

Its memory stage (`s09_memory/`) documents a teaching **auto-memory** system — `.memory/MEMORY.md` index plus per-record files, recall via a lightweight model call selecting ≤5 records (`s09_memory/README.md:36-77`) — i.e. the analog of CC's AutoMem/memdir, NOT the CLAUDE.md project-instruction loader. It contains no description of CC's instruction-file discovery rules. Not a source for this question.

## 5. Codex — no repo, note only

There is no Codex repository in the workspace; `learn-claude-code` never mentions Codex, and the awesome lists reference AGENTS.md only as an open spec ("Open format for repository-local instructions that coding agents can follow" — `awesome-agent-harness/README.md:220`) without loader details. The locally available Codex-style precedent is **deepseek-harness itself** (AGENTS.md-primary with CLAUDE.md compat, user-global `~/.dsh/AGENTS.md`, git-root-bounded walk, lazy subdirs on file touch). External knowledge (no in-repo evidence): OpenAI Codex documents AGENTS.md at the repo root (found via git), `~/.codex/AGENTS.md` as user-global, and subdirectory AGENTS.md merged lazily when files in that subtree are touched — dsh mirrors this closely, which is why dsh is the right proxy. Recommendation below therefore rests on CC + dsh evidence only.

---

## 6. Comparison vs our M54

Our loader: `wudao-harness/packages/cli/src/project-context.ts` (discovery + memoization), injected in `packages/cli/src/prompt.ts:84-100` as a static tail section `# Project context` after Environment, before MCP/skills.

| Dimension | Real CC | deepseek-harness | CCB | wudao M54 |
| --- | --- | --- | --- | --- |
| Files | CLAUDE.md, .claude/CLAUDE.md, .claude/rules/*.md, CLAUDE.local.md (+managed/user/global tiers) | AGENTS.md + CLAUDE.md (+ .local overlays), ~/.dsh/AGENTS.md | = real CC | WUDAO.md, AGENTS.md, CLAUDE.md (+ agents.md lowercase) |
| Parent dirs | walk cwd → **fs root**, load root→cwd | walk cwd → **project root** (.git marker; fallback cwd), load root→cwd | = real CC | **none (root only)** |
| User-global | ~/.claude/CLAUDE.md + rules/ | ~/.dsh/AGENTS.md (single file) | = real CC | **none** |
| Enterprise tier | /etc/claude-code (Managed) | none | = real CC | none |
| Subdirs below cwd | lazy on Read, appended attachments + glob-conditional rules | lazy on read/write/edit, appended scoped messages | = real CC | **none** |
| Order semantics | broadest→most specific, **later = higher priority**; all files concat | broadest→most specific, "more specific takes precedence"; per-dir content dedup | = real CC | alphabetical (AGENTS→CLAUDE→WUDAO), all concat |
| Injection point | first user message (`<system-reminder>`, isMeta), NOT system prompt | user message (`<system-reminder>`), NOT system prompt | = real CC | **system-prompt tail section** |
| Imports | @path/@./@~/@/, depth 5, text-only, external gated | none | = real CC | none |
| Size limits | 40k chars/file advisory (doctor warning), no truncation | 1 MiB/file hard ignore + rendered-set byte budget with broadest-first eviction + truncation notices | = real CC | 64 KB/file hard truncate + warning |
| When | once per conversation (memoized); reload only at discrete events (compact/clear/worktree/settings-sync); lazy per Read | baseline once per session by identity; **per-step stat-version reconciliation appending set/replace/remove deltas**; lazy per touch | = real CC | once at startup (memoized), **never reloads** |
| KV discipline | prompt prefix never contains CLAUDE.md; reminder is message[0]; lazy loads append-only; reload only at compact boundary | baseline = one durable message; changes appended; history append-only | = real CC | static tail, session-stable by construction (no reload path at all) |

Where M54 already matches: single load point, memoized, no mid-session byte drift, hard per-file cap (stricter than CC), no-files → byte-identical prompt.

Where M54 diverges from BOTH references: (1) no parent-directory walk; (2) no user-global baseline; (3) no lazy subdir load on file touch; (4) no .local overlay; (5) injection into the system prompt rather than the message stream (cache-equivalent given our no-reload stance, but it forecloses CC/dsh-style append-only hot reload); (6) alphabetical order is within-directory only in refs — across directories both refs order by specificity with the most specific LAST.

## 7. RECOMMENDATION (opinionated, evidence-based)

**Adopt dsh-flavored reference semantics in four cheap steps now; defer one bigger one.** Do NOT copy CC wholesale — CC's walk-to-filesystem-root is the riskiest part (it will happily load a stray CLAUDE.md from every ancestor, including `$HOME`; both injection surface and cache weight grow with directory depth), and dsh deliberately bounded the same walk at the project root.

1. **Add a `.git`-bounded upward walk** (dsh semantics, `files.ts:176-191`): from workspaceRoot walk up to the first directory containing `.git`; no marker → treat cwd as root. Load the chain **root → cwd** so the most specific file lands LAST (matches CC `claudemd.ts:877-878` and dsh's broadest→most-specific contract). This fixes monorepo launches from `packages/x` without inheriting CC's fs-root exposure. Keep per-directory candidate list exactly as today (WUDAO/AGENTS/CLAUDE + agents.md).
2. **Add the user-global baseline first**: `~/.wudao/WUDAO.md` (CC tier 2 / dsh `$DSH_HOME/AGENTS.md` precedent), concatenated before all project files. One file, no rules dir — keep it minimal.
3. **Keep alphabetical within a directory, add dsh's per-directory content dedup** (`files.ts:368-384`): skip a candidate whose trimmed content equals an earlier sibling's in the same directory (kills the AGENTS.md-symlinked-to-CLAUDE.md double-load, which dsh hit in practice — its own repo symlinks CLAUDE.md→AGENTS.md).
4. **Add a rendered-set budget** on top of the 64 KB per-file cap (e.g. 128 KB total for the section) with dsh's eviction order: drop broadest first, truncate the most specific last, and emit a one-line `[... N files omitted: a.md, b.md ...]` notice (`render.ts:289-331`). Cheap, deterministic, protects the prefix from pathological repos.
5. **(Phase 2, highest value of the deferred items) lazy subdir load on Read** in the CC/dsh style: when the Read tool touches a path under a not-yet-loaded subdirectory that has its own AGENTS/CLAUDE/WUDAO file, append a scoped `<system-reminder>`-style message after the tool result ("Instructions from packages/foo/AGENTS.md — apply to work under packages/foo"), deduped per directory per session, never rewriting history. This requires no change to the system-prompt tail and is fully append-only, so KV discipline holds.
6. **Keep**: system-prompt tail placement (equivalent cache safety to the refs' message-stream placement given no hot reload; simpler for `/context` accounting), no @include expansion (both refs pay real complexity for it; defer until asked), `.claude/CLAUDE.md` exclusion (CC's `.claude/rules/` cascade can be revisited if CC-compat ever demands it), no mid-session reload (if reload is ever wanted, copy dsh's append-only `Updated instructions from:` delta messages — never rewrite the section).

Net spec delta for M54 revision: discovery = user-global + git-root-bounded chain root→cwd; ordering = global first, then alphabetical within each directory, directories broadest→most specific; budget = 64 KB/file + 128 KB/section with broadest-first eviction; everything else unchanged.
