# opencode feature inventory (2026-08-28)

Repo shape: Bun/Effect-TS monorepo (~40 packages). `packages/core` is the Effect-based domain core (config, session event store, filesystem, permissions SQL); `packages/opencode` is the runnable host (LSP, tools, session loop, HTTP server, CLI); `packages/tui`, `packages/llm`, `packages/plugin`, `packages/client`, `packages/sdk/js`, `packages/sdk-next`, plus web/desktop/enterprise apps. All paths below are relative to repo root.

## Highlights

- **LSP-first code intelligence, not grep-only**: 38 built-in LSP server definitions (Deno, TypeScript, gopls, rust-analyzer, clangd, pyright, ZLS, ElixirLS, JDTLS, KotlinLS, HLS, Nixd...) in `packages/opencode/src/lsp/server.ts`; a first-class `lsp` agent tool with 9 operations (definition, references, hover, doc/workspace symbols, implementation, call hierarchy in/out) in `packages/opencode/src/tool/lsp.ts` + `packages/opencode/src/tool/lsp.txt`.
- **Diagnostics-in-the-loop**: every `edit`/`write`/`apply_patch` re-fetches LSP diagnostics and appends "LSP errors detected, please fix" blocks to the tool output, turning file edits into a self-correcting loop (`packages/opencode/src/tool/edit.ts:198-206`, `packages/opencode/src/tool/write.ts:76-95`, `packages/opencode/src/tool/apply_patch.ts`).
- **Tree-sitter shell parsing for permissions**: shell commands are parsed with WASM tree-sitter (bash + PowerShell grammars) to extract file/dir arguments and derive "human-understandable" permission patterns via a generated command-arity dictionary (`packages/opencode/src/tool/shell.ts:263-413`, `packages/opencode/src/permission/arity.ts`).
- **Purpose-built LLM SDK with automatic prompt-cache breakpoints**: own protocol implementations for anthropic-messages, Gemini, OpenAI chat/responses, Bedrock converse, openai-compatible, plus an `auto` cache policy that places cache breakpoints at tools/system/latest-user-message (`packages/llm/src/protocols/`, `packages/llm/src/cache-policy.ts`).
- **Model-specific system prompts**: prompt selection per model family (beast for GPT-4/o1/o3, gemini, anthropic, codex, kimi, trinity, meta/Muse, default) (`packages/opencode/src/session/system.ts:27-50`, `packages/opencode/src/session/prompt/*.txt`).
- **Session-as-a-server**: local HTTP server with generated OpenAPI, WebSocket event stream, sync-fence incremental event sync, mDNS LAN discovery, and generated TS/Effect clients (`packages/opencode/src/server/server.ts`, `packages/opencode/src/server/routes/instance/httpapi/`, `packages/opencode/src/server/shared/fence.ts`, `packages/opencode/src/server/mdns.ts`, `packages/client/src/`).
- **Markdown-frontmatter agents and TS custom tools** dogfooded in-repo: `.opencode/agent/triage.md` (frontmatter tools allowlist + prompt body), `.opencode/tool/github-triage.ts` (tool written with `tool()` from `@opencode-ai/plugin`), loaded by `packages/opencode/src/config/agent.ts` and `packages/opencode/src/tool/registry.ts`.
- **Codemode**: a confined interpreter (own stdlib: string, collections, promise, url...) that lets the model orchestrate MCP tools with a script instead of one call at a time (`packages/codemode/src/interpreter/`, `packages/codemode/src/stdlib/`, exposed via `packages/opencode/src/tool/code-mode.ts`).
- **ACP adapter**: opencode can run as an Agent Client Protocol agent inside editors (Zed et al.) with permission passthrough (`packages/opencode/src/acp/service.ts`, `packages/opencode/src/cli/cmd/acp.ts`).
- **Git-snapshot revert**: per-message worktree snapshots via git; revert/unrevert any assistant message and restore files from a snapshot hash (`packages/opencode/src/snapshot/index.ts`, `packages/opencode/src/session/revert.ts`).

## Feature catalog

### Agent loop & session
- Agent loop as a streaming processor returning `compact | stop | continue`, with a doom-loop threshold of 3 repeated failures (`packages/opencode/src/session/processor.ts:30,43`).
- Retry with retry-after/retry-after-ms header awareness, exponential backoff, jitter, 5 max retries (`packages/opencode/src/session/retry.ts:26-31,47-61`).
- Built-in agents: `build` (primary), `plan` (edit denied except plan markdown files), `general` and `explore` subagents (explore is read-only: grep/glob/read/bash/webfetch), hidden `title`/`summary`/`compaction` agents (`packages/opencode/src/agent/agent.ts:145-260`).
- Plan-mode orchestration: synthetic reminder parts injected when entering plan or switching plan→build (`packages/opencode/src/session/reminders.ts`, `packages/opencode/src/session/prompt/plan.txt`, `build-switch.txt`).
- Subagent tool with background mode ("you will be notified when it completes, do not poll") and `task_id` session resume (`packages/opencode/src/tool/task.ts:27-47`).
- Session fork, revert/unrevert, busy-guard (`BusyError`), per-message diff summaries and token/cost accounting (`packages/opencode/src/session/session.ts:338,407,425,447-459`).
- Structured-output mode that forces a final `StructuredOutput` tool call (`packages/opencode/src/session/prompt.ts:74-82`).
- Instructions discovery: global + project `AGENTS.md`, opt-in `CLAUDE.md`, URL instructions; first ancestor project match wins (`packages/opencode/src/session/instruction.ts:61-66,122,158`).

### LSP integration
- LSP service with per-root client pooling, in-flight spawn dedupe, broken-server circuit breaker, and extension-based server routing (`packages/opencode/src/lsp/lsp.ts:104-320`).
- Config-driven LSP disable/override per project, including experimental server swaps (pyright vs ty) (`packages/opencode/src/lsp/lsp.ts:95-101`, `packages/core/src/config/lsp.ts`, `packages/core/src/v1/config/lsp.ts`).
- `touchFile` didSave/diagnostic sync used before reading diagnostics (`packages/opencode/src/lsp/lsp.ts:122`, `packages/opencode/src/lsp/client.ts`).
- LSP status surfaced in TUI sidebar and over the server API (`packages/tui/src/feature-plugins/sidebar/lsp.tsx`, `packages/opencode/src/lsp/lsp.ts:125-131`).

### Tools
- Tool registry merging builtins, plugin tools, config-declared tools, and `.opencode/tool/*.ts` custom tools; converts Effect Schema / zod / JSON-schema params (`packages/opencode/src/tool/registry.ts`).
- Shell tool: tree-sitter AST scan → external-directory prompts for cd/out-of-project file ops + bash-pattern permission ask (`packages/opencode/src/tool/shell.ts:263-286,625-626`).
- grep/glob backed by a bundled ripgrep binary adapter with record-size and submatch caps (`packages/opencode/src/tool/grep.ts`, `packages/core/src/ripgrep.ts`, `packages/core/src/ripgrep/binary.ts`).
- `apply_patch` tool for whole-patch edits with diagnostics feedback (`packages/opencode/src/tool/apply_patch.ts`).
- webfetch with turndown HTML→markdown and content negotiation (`packages/opencode/src/tool/webfetch.ts:5,55-63`), plus websearch and an MCP-backed websearch fallback (`packages/opencode/src/tool/websearch.ts`, `mcp-websearch.ts`).
- question tool (agent→user clarification), todo/todowrite, skill tool, plan enter/exit tools (`packages/opencode/src/tool/question.ts`, `todo.ts`, `skill.ts`, `plan.ts`).
- Output truncation service and per-tool output budgeting (`packages/opencode/src/tool/truncate.ts`, `truncation-dir.ts`).
- Tool descriptions maintained as co-located `.txt` prompt files (`packages/opencode/src/tool/*.txt`).

### Context management / compaction
- Overflow detection against model input limit minus a reserved output buffer (default 20k) (`packages/opencode/src/session/overflow.ts:6-36`).
- Auto-compaction with PRUNE_MINIMUM=20k / PRUNE_PROTECT=40k protected recent tail, protected tools (`skill`), and a 2k–15k preserve-recent window (`packages/opencode/src/session/compaction.ts:24-30`).
- Compaction serialization clears old tool results ("Old tool result content cleared") and truncates outputs at 2k chars (`packages/opencode/src/session/compaction.ts:32-67`).
- Compaction prompt builder shared with core (`packages/core/src/session/compaction.ts:160`).
- Context epochs: durable per-session context snapshots persisted in SQLite for resume-after-restart (`packages/core/src/session/context-epoch.ts`).
- SystemContext: typed, independently refreshable privileged context sources with explicit `unavailable` semantics (`packages/core/src/system-context/index.ts`).

### Sessions & persistence
- Dual persistence: legacy JSON-file storage with git-backed history (`packages/opencode/src/storage/storage.ts`) and v2 SQLite event-sourced store with drizzle migrations (`packages/core/src/database/`, `packages/core/src/session/sql.ts`, `schema.gen.ts`).
- Event projector rebuilding session/message/part tables from the event log (`packages/core/src/session/projector.ts`).
- v1→v2 data migration (`packages/core/src/data-migration.sql.ts`, `packages/core/src/v1/config/migrate.ts`) and `opencode db` CLI for querying storage (`packages/opencode/src/cli/cmd/db.ts`).
- Session sharing to a public web URL (`packages/opencode/src/share/session.ts`, `share-next.ts`; `session.ts setShare`).
- Worktree management as a service, registering worktree dirs as project sandboxes (`packages/opencode/src/worktree/index.ts:228`, `packages/core/src/project/project.ts:417`).
- Session export/import commands (`packages/opencode/src/cli/cmd/export.ts`, `import.ts`).

### Permissions & sandboxing
- Wildcard rulesets evaluated with `findLast` precedence; default action `ask`; deny short-circuits with a report of matching rules (`packages/opencode/src/permission/index.ts:37-43,68-76`).
- Pending permission requests as Deferreds keyed by ID and published as events; "always" answers become session rules; rejecting one request rejects all pending for that session (`packages/opencode/src/permission/index.ts:87-140`).
- Bash arity dictionary mapping commands to permission-friendly prefixes (`npm run dev --flag` → `npm run dev`) (`packages/opencode/src/permission/arity.ts:23-163`).
- `external_directory` permission for any file op outside the project/worktree (`packages/opencode/src/tool/external-directory.ts`, `packages/opencode/src/tool/shell.ts:264-281`).
- Subagent permission derivation: inherit parent denies + external_directory rules, deny `task`/`todowrite` unless explicitly granted (`packages/opencode/src/agent/subagent-permissions.ts:10-28`).
- Persisted permission decisions in SQLite (`packages/core/src/permission/saved.ts`, `sql.ts`).
- Platform-aware protected-path lists (macOS Documents/Mail/Messages, Windows profile dirs) excluded from scanning (`packages/core/src/filesystem/protected.ts`).
- HTTP server basic-auth via env (`packages/opencode/src/server/auth.ts`).

### TUI
- Built on OpenTUI + Solid with virtualization; feature-plugin architecture for home/sidebar/system UI (`packages/tui/package.json:55-57`, `packages/tui/src/feature-plugins/builtins.ts`).
- Full keymap layer: which-key, leader keys, timed leader, command palette, user-configurable keybinds (`packages/tui/src/keymap.tsx`, `packages/tui/src/config/keybind.ts`, `packages/tui/src/feature-plugins/system/which-key.tsx`, `component/command-palette.tsx`).
- Sidebar tabs for files, LSP status, MCP servers, todos (`packages/tui/src/feature-plugins/sidebar/{files,lsp,mcp,todo}.tsx`).
- Message timeline dialog and "fork session from timeline point" (`packages/tui/src/routes/session/dialog-timeline.tsx`, `dialog-fork-from-timeline.tsx`).
- Subagent inspection UI and background-task footers (`packages/tui/src/routes/session/subagent-footer.tsx`, `dialog-subagent.tsx`).
- Diff viewer with file tree (`packages/tui/src/feature-plugins/system/diff-viewer*.tsx`).
- Attention system: focus/blur detection, terminal notifications, configurable sound packs for question/permission/error/done events (`packages/tui/src/attention.ts`, `audio.ts`).
- Frecency-scored prompt history persisted to `frecency.jsonl` (`packages/tui/src/prompt/frecency.tsx:42-69`).
- External editor integration incl. Zed-specific handling, clipboard, themes + custom `.opencode/themes` (`packages/tui/src/editor.ts`, `editor-zed.ts`, `clipboard.ts`, `theme/index.ts`, `.opencode/themes/mytheme.json`).
- Session stash, move-session, rename/delete dialogs, debug and status dialogs (`packages/tui/src/component/dialog-stash.tsx`, `dialog-move-session.tsx`, `dialog-debug.tsx`, `dialog-status.tsx`).

### Server/client architecture
- Effect HttpApi with grouped routes (session, config, event, file, mcp, permission, pty, question, query, sync, tui, workspace) and middleware (auth, compression, CORS, error, fence, proxy, workspace routing) (`packages/opencode/src/server/routes/instance/httpapi/groups/`, `middleware/`).
- WebSocket event streaming with per-instance tracker (`packages/opencode/src/server/routes/instance/httpapi/websocket-tracker.ts`).
- Sync fence: `x-opencode-sync` header with per-aggregate sequence numbers from an event-sequence table for cheap incremental resync (`packages/opencode/src/server/shared/fence.ts`).
- mDNS advertising for LAN discovery; port fallback preferring 4096 (`packages/opencode/src/server/mdns.ts`, `server.ts:118-122`).
- Generated clients: fetch + Effect clients (`packages/client/src/`), published JS SDK (`packages/sdk/js/src/client.ts`), `sdk-next` composing client+core+server (`packages/sdk-next`); OpenAPI export (`packages/opencode/src/server/server.ts:83-86`).
- Remote PTY sessions over the API with ticket validation (`packages/opencode/src/server/groups` → `routes/instance/httpapi/groups/pty.ts`, `server/shared/pty-ticket.ts`).
- IDE extension auto-install for VSCode/Cursor/Windsurf/VSCodium/Insiders (`packages/opencode/src/ide/index.ts:6-11,31-38`).
- Companion web/desktop/session-ui apps sharing components (`packages/web`, `packages/desktop`, `packages/session-ui`, `packages/ui`).

### Plugins/extensions
- Hook surface covering `chat.message`, `chat.params`, `chat.headers`, `permission.ask`, `tool.execute.before/after`, `tool.definition`, `experimental.chat.messages.transform`, `experimental.chat.system.transform`, `event`, `config`, plus provider `auth`/`models` loaders (`packages/plugin/src/index.ts:211-334`).
- Plugin loading from npm, local paths, and git specifiers with option pass-through and id resolution (`packages/opencode/src/plugin/loader.ts`, `shared.ts`, `packages/plugin/src/index.ts:71`).
- A dozen built-in auth plugins (Codex, GitHub Copilot, Modal, GitLab, Poe, Cloudflare Workers/AI Gateway, Azure, DigitalOcean, Snowflake Cortex, xAI, Cerebras) (`packages/opencode/src/plugin/index.ts:74-90`).
- TUI-side plugin API for attention/sound/theme extension (`packages/tui/src/plugin`, `@opencode-ai/plugin/tui` imports in `packages/tui/src/attention.ts`).
- Repo dogfooding: `.opencode/plugin`, `.opencode/command/*.md` (commit, changelog, learn, rmslop...), `.opencode/skills` (`.opencode/skills/effect`).

### Config
- Hierarchical JSONC config (global → project), env expansion, deep merge with array concat for `instructions`, `$schema` auto-seeded into the default global config (`packages/opencode/src/config/config.ts:39-50,139-258`).
- Agents/modes defined as markdown with YAML frontmatter; name derived from path (`packages/opencode/src/config/agent.ts:12-53`).
- Commands as markdown templates with `$ARGUMENTS`/`$1..$n` substitution and hint extraction; built-in `init` and `review` templates (`packages/opencode/src/command/index.ts:31-52`, `template/`).
- Managed config pushed from the control plane (`packages/opencode/src/config/managed.ts`).
- Skills discovered from SKILL.md files across global/project dirs, per-agent availability (`packages/opencode/src/skill/index.ts:97-103`, `discovery.ts`).
- Config file watching for hot reload (`packages/core/src/config/watcher.ts`).

### Providers
- models.dev catalog as the model metadata source with flock-guarded local caching and staleness tiers (`packages/core/src/models-dev.ts:30-45`).
- Own protocol layer: anthropic-messages, gemini, openai-chat, openai-responses, bedrock-converse, openai-compatible (`packages/llm/src/protocols/`), plus provider adapters incl. Bedrock, Azure, GitHub Copilot, OpenRouter, Cloudflare, xAI (`packages/llm/src/providers/`).
- Provider transform layer: per-model message normalization, temperature/topP/topK, JSON-schema adjustment, maxOutputTokens clamp (32k default), reasoning variants (`packages/opencode/src/provider/transform.ts:466-1654`).
- Auth types: oauth, api key, well-known; OAuth callback server (`packages/opencode/src/auth/index.ts:14-36`, `packages/opencode/src/mcp/oauth-callback.ts`).
- SSE read-timeout wrapping around provider streams (`packages/opencode/src/provider/provider.ts:23-45`).
- Plugin-defined custom providers/models (`packages/plugin/src/index.ts:216`), fuzzysort model matching (`packages/opencode/src/provider/provider.ts:5`).

### Observability
- OTLP logs/traces/metrics via `@effect/opentelemetry` keyed by run ID, channel, client (`packages/core/src/observability/otlp.ts:42-70`).
- Structured file logging to the global log dir with per-run IDs (`packages/core/src/observability/logging.ts:49-56`).
- Effect spans across the request path (`packages/opencode/src/session/llm.ts:346` functionId `session.llm`).
- Debug CLI, heap snapshots, HTTP recorder for provider traffic replay (`packages/opencode/src/cli/cmd/debug`, `packages/opencode/src/cli/heap.ts`, `packages/http-recorder`).
- LLM routing client with transport/framing for the opencode gateway (`packages/llm/src/route/`, `packages/llm/src/route/client.ts`).

## Patterns worth copying

- **Diagnostics-in-tool-output**: append LSP errors to edit/write results so the model self-corrects without an extra verify step (`packages/opencode/src/tool/edit.ts:198-206`).
- **Command-arity normalization for permissions**: LLM-friendly permission prompts derived from parsed command prefixes, not raw strings (`packages/opencode/src/permission/arity.ts` + `packages/opencode/src/tool/shell.ts:23`).
- **Deferred-based permission asks as events**: tool execution suspends on a Deferred while the request is published on the event bus, letting any client (TUI, web, ACP) answer (`packages/opencode/src/permission/index.ts:87-121`).
- **Auto prompt-cache policy**: declarative `cache: "auto"` that injects breakpoints at tools/system/latest-user-message before per-protocol body building (`packages/llm/src/cache-policy.ts`).
- **Per-model system prompt registry**: swap the entire base prompt by model family, kept as plain `.txt` files (`packages/opencode/src/session/system.ts:27-50`).
- **Markdown-frontmatter agent/tool/command definitions**: zero-boilerplate extensibility where the prompt is the file body and config is frontmatter (`packages/opencode/src/config/agent.ts`, `.opencode/agent/triage.md`, `.opencode/tool/github-triage.ts`).
- **Sync fence for event resync**: clients send last-seen per-aggregate sequence numbers; server replies with only changed aggregates (`packages/opencode/src/server/shared/fence.ts`).
- **Protected-tail compaction**: compaction preserves a token-budgeted recent window and clears only old tool outputs, never recent turns (`packages/opencode/src/session/compaction.ts:24-30`).
- **Broken-server circuit breaker**: LSP servers that fail spawn once are skipped for the session root instead of retried per request (`packages/opencode/src/lsp/lsp.ts:186-262`).
- **Subagent permission derivation**: children inherit only parent denies plus directory rules, and get dangerous tools denied by default (`packages/opencode/src/agent/subagent-permissions.ts`).
- **Git-snapshot message revert**: track worktree state per message; revert restores via stored patch hashes (`packages/opencode/src/snapshot/index.ts`, `packages/opencode/src/session/revert.ts`).
- **Effect service + InstanceState scoping**: per-directory service state with finalizers for clean multi-workspace servers (`packages/opencode/src/effect/instance-state.ts` usage in `packages/opencode/src/lsp/lsp.ts:139-171`).
