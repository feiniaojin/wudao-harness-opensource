# pi feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/pi` (read-only). Monorepo: `packages/{coding-agent, agent, ai, tui, telemetry, protocol, server, client, session-backends/sqlite-node, evals}`.

## Highlights — the most distinctive features

- **Self-extensible minimal core** — workflow features (permissions, subagents, plan mode, MCP, todos) are deliberately excluded from core and shipped as TypeScript extensions loaded live via jiti; stated design principle in `packages/coding-agent/docs/usage.md:304-310`.
- **Session-as-tree** — every session is a JSONL tree (`id`/`parentId`); `/tree` UI jumps to any prior point and continues there, with optional branch summarization on switch. `docs/sessions.md:69-139`, `src/core/session-manager.ts`.
- **Steering queues** — messages typed while the agent works go to a steering queue (delivered between tool batches) or follow-up queue (delivered at idle), with `all`/`one-at-a-time` drain modes. `packages/agent/src/agent.ts:116-127,231`, `packages/coding-agent/src/core/agent-session.ts:1347-1546`.
- **Compaction engine** — token-threshold auto-compaction with turn-boundary cut rules, split-turn dual summaries, structured summary format (Goal/Constraints/Progress/Done/Key Decisions/Next Steps/Critical Context), cumulative read/modified file tracking, prompt-cache-write disabled for summary calls. `docs/compaction.md`, `src/core/compaction/compaction.ts`.
- **One unified multi-provider LLM API** — 25+ providers incl. subscription OAuth (Claude Pro/Max, Codex, Copilot), cross-provider handoffs preserving thinking blocks, 7-level thinking control, image input+generation, faux provider for tests. `packages/ai/README.md`, `packages/ai/src/providers/`.
- **Deep extension event bus** — ~40 event types across lifecycle: intercept input, mutate context, block tool calls, rewrite provider payloads, cancel compaction/tree ops. `docs/extensions.md:273-940`, `src/core/event-bus.ts`.
- **Project trust** — `.pi/` settings/extensions/skills load only after an interactive trust decision (`~/.pi/agent/trust.json`), with a pre-trust `project_trust` extension event. `docs/usage.md:119-131`, `src/core/trust-manager.ts`.
- **Next-gen AgentHarness (spec-first)** — a fully specified rewrite: lanes, an explicit operation state machine ("program counter"), write-once entries + register namespaces, checkpoint/restore crash recovery, and pluggable storage backends. `packages/agent/docs/harness.md` (2941 lines), `packages/agent/src/harness/agent-harness.ts`.
- **Client/server architecture** — experimental `pi server`/`pi client` over length-prefixed CBOR (Unix socket/WebSocket) with session leases (exclusive/shared), authoritative snapshots, and conformance-test kits for transports. `packages/server/README.md`, `packages/client/README.md`, `src/cli/experimental/commands/`.
- **pi-tui library** — differential-rendering TUI with kitty/iTerm2 inline images, emacs-style kill ring, undo stack, word navigation, LaTeX symbol rendering, fuzzy pickers, widget slots. `packages/tui/src/` (`terminal-image.ts`, `kill-ring.ts`, `undo-stack.ts`, `latex.ts`, `fuzzy.ts`).
- **Evals on the real harness** — vitest-evals adapter that runs an actual AgentSession in isolated temp dirs and attaches native session JSONL artifacts. `packages/evals/src/pi-harness.ts`, `packages/evals/README.md`.
- **Vendor-neutral telemetry** — explicit callback-based span/context contract with typed schemas and conformance tests, no exporter lock-in. `packages/telemetry/README.md`, `packages/agent/docs/telemetry-schema.md`.

## Feature catalog

### Agent loop (packages/agent + coding-agent/src/core)

- **Event-stream agent loop** — `agentLoop()`/`agentLoopContinue()` return an `EventStream<AgentEvent, AgentMessage[]>`; loop works with `AgentMessage` internally and converts to provider `Message[]` only at the LLM boundary. `packages/agent/src/agent-loop.ts:31-150`.
- **Sequential vs parallel tool execution** — per-run `ToolExecutionMode`: parallel prepares calls sequentially then runs allowed tools concurrently, emitting results in completion order but artifacts in source order. `packages/agent/src/types.ts:31-40`.
- **Blocking before-tool hook** — `beforeToolCall` may return `{ block: true, reason }`, which becomes an error tool result; this is the sanctioned interception point for permission gates. `packages/agent/src/types.ts:53+`.
- **Auto-retry with abort** — failed turns auto-retry per settings, cancellable via `abortRetry()`. `src/core/agent-session.ts:2862-2893`, RPC events `auto_retry_start/end` in `docs/rpc.md:1086`.
- **Provider payload interception** — `before_provider_headers`, `before_provider_request` (replace payload), `after_provider_response` (status+headers before stream consume). `docs/extensions.md:528+`.
- **Proxy stream fn** — swap the LLM call for a server-routed proxy stream with bandwidth-minimized deltas for client/server deployments. `packages/agent/src/proxy.ts:1-45`.

Design note: the loop is a small pure function over an immutable-ish context plus an event sink — no framework, easy to embed.

### Session persistence + resume

- **JSONL tree session files** — entries (`SessionHeader`, messages, `ModelChangeEntry`, `ThinkingLevelChangeEntry`, `CompactionEntry`, `BranchSummaryEntry`, `CustomEntry`, `LabelEntry`, `SessionInfoEntry`) each with `id`/`parentId`; active leaf = current position. `docs/session-format.md:187-306`, `src/core/session-manager.ts`.
- **Resume/continue/fork/clone** — `pi -c/-r/--session/--fork`; `/fork` spawns a new file from an earlier user message; `/clone` duplicates the active branch; picker supports search, sort, named filter, rename, delete via `trash` CLI. `docs/sessions.md:37-50,118-127`.
- **`/tree` navigator** — fold/unfold branch segments, per-node labels with timestamps, five filter modes (default/no-tools/user-only/labeled-only/all), select-to-rebranch behavior. `docs/sessions.md:87-117`, `src/modes/interactive/components/tree-selector.ts` (1427 lines).
- **Branch summarization** — on branch switch, optionally summarize the abandoned branch (ancestor walk, token-budgeted newest-first) and attach at the new position. `docs/compaction.md:148-214`, `src/core/compaction/branch-summarization.ts`.
- **Session search** — `SessionSearch` async-iterable contract over committed entries; scanning backend for JSONL, SQLite FTS backend with trigger-synced index and lazy one-time rebuild. `packages/agent/docs/search.md`, `packages/agent/src/search/scanning.ts`, `packages/session-backends/sqlite-node/README.md`.
- **Next-gen harness sessions** — AgentHarness with lanes (independent session/operation tracks), transactions, usage ledger, and "write-once entries + registers" storage model; recovery classifies crash positions and resumes or rolls back. `packages/agent/docs/harness.md:247-1528`, `src/harness/session/`.
- **Export/share** — `/export` HTML (vendored marked+highlight) or JSONL, `/import`, `/share` private GitHub gist with rendered HTML link; HF dataset publishing via external tool. `src/core/export-html/`, `docs/usage.md:134-140`.

Design note: tree-shaped storage makes "rewind and try another path" a first-class primitive rather than an afterthought; `retainedTail` on compaction entries lets context rebuild skip pre-compaction history.

### Context management

- **Auto-compaction** — triggers at `contextTokens > contextWindow - reserveTokens` (default 16384); walks back to `keepRecentTokens` (default 20k); never cuts between a tool call and its result; handles single oversized turns via split-turn dual summaries; iterative (previous summary passed in). `docs/compaction.md:27-117`, `src/core/compaction/compaction.ts`.
- **Extension-owned compaction** — `session_before_compact` can cancel or supply a custom summary; `fromHook`/`details` fields persist extension data; `session_before_tree` same for branch summaries. `docs/compaction.md:271-395`.
- **Context files** — `AGENTS.md`/`CLAUDE.md` layered global→parents→cwd with `AGENTS.override.md` substitution; `SYSTEM.md`/`APPEND_SYSTEM.md` replace or append the system prompt. `docs/usage.md:98-117`.
- **Skills (progressive disclosure)** — Agent Skills standard (agentskills.io): names+descriptions always in prompt as XML, full SKILL.md loaded on demand via read tool; `/skill:name` commands; can point at `~/.claude/skills` etc. `docs/skills.md`, `src/core/skills.ts`.
- **Prompt templates** — markdown files with argument hints, expandable as slash commands. `docs/prompt-templates.md`, `src/core/prompt-templates.ts`.

### Tools

- **Built-in set** — `read, bash, edit, write, grep, find, ls`; CLI allow/exclude lists (`--tools`, `-xt`, `-nbt`, `-nt`); extensions can override built-ins by name. `docs/usage.md:207-216`, `src/core/tools/`.
- **Edit tool** — multi-edit `oldText/newText` with uniqueness constraints, CRLF/BOM normalization, computed diff + unified patch generation, rendered diff view, serialized file-mutation queue. `src/core/tools/edit.ts`, `edit-diff.ts`, `file-mutation-queue.ts`.
- **Bash tool** — no default timeout (explicit opt-in), pluggable `BashOperations` for remote/SSH execution, process-tree kill, byte+line output truncation with `fullOutputPath` spill file, `PI_SESSION_ID`/`PI_MODEL` etc. env injection. `src/core/tools/bash.ts:36-199`, `output-accumulator.ts`, `truncate.ts`.
- **Custom tools from extensions** — `pi.registerTool` with typebox schemas, custom call/result renderers, dynamic tool loading, remote execution. `docs/extensions.md:1347-1398,1893-2480`.
- **Image normalization** — tool-produced images auto-resized to provider limits once, at history entry. `src/utils/tool-result-images.ts`.
- **User shell** — `!command` sends output to model, `!!command` hides it; shell path + command prefix configurable (alias support). `docs/usage.md:27-28`, `src/core/agent-session.ts:2896+` (`executeBash` with `excludeFromContext`).

### Permissions & trust

- **No built-in permission system (explicit design choice)** — containerize instead: Gondolin micro-VM routing, plain Docker, or OpenShell policy sandbox. Root `README.md`, `docs/containerization.md`, `docs/security.md`.
- **Permission as extension** — `permission-gate.ts`, `confirm-destructive.ts`, `protected-paths.ts` examples implement approval UX on top of the `tool_call` block hook. `src/../examples/extensions/permission-gate.ts` et al.
- **Project trust** — interactive gate before loading `.pi/` settings/extensions/skills; `defaultProjectTrust: ask|always|never`; `--approve`/`-na`; pre-trust `project_trust` event limited to user/global extensions. `docs/usage.md:119-131`, `src/core/trust-manager.ts`, `src/core/project-trust.ts`.

### TUI (packages/tui + modes/interactive)

- **Dual layout modes** — `regular` (main screen, terminal scrollback) vs experimental `fullscreen` (alt-screen, fixed bottom bar with queued messages/status/editor/footer, mouse-scrollable viewport). `docs/usage.md:253-255`, `src/modes/interactive/interactive-mode.ts:372-934`, `tui/src/tui-alt-screen.ts`.
- **Editor** — `@` fuzzy file references, Tab path completion, Shift+Enter multiline, Ctrl+G external editor, Ctrl+V image paste/drag-drop, history with kill ring + undo stack + word navigation. `docs/usage.md:18-31`, `tui/src/{kill-ring,undo-stack,word-navigation,autocomplete}.ts`.
- **Inline images** — kitty and iTerm2 graphics protocols with capability detection and placement management. `tui/src/terminal-image.ts:6,87-101`.
- **Model UI** — fuzzy model selector (Ctrl+L), Ctrl+P cycling scoped via `/scoped-models` (reorderable), `provider/model:thinking` shorthand, thinking-level cycling (Shift+Tab) and collapse (Ctrl+T). `docs/usage.md:184-192`, `components/{model-selector,scoped-models-selector,thinking-selector}.ts`.
- **Rich message rendering** — markdown, Mermaid diagrams, LaTeX symbol substitution, syntax-highlighted code, collapsible tool output (Ctrl+O), visual truncation, diff views for edits. `components/{markdown-transform,mermaid,visual-truncate,diff,tool-execution}.ts`, `tui/src/latex.ts`.
- **Footer/status** — cwd, session name, git branch (via HEAD file watcher incl. worktrees), token/cache stats, cost, model; extension widgets above/below editor, custom footers, animated working indicators, terminal title. `src/core/footer-data-provider.ts:10-30`, `docs/extensions.md:2565-2665`.
- **Keybindings** — full JSON remap of every action incl. editor cursor/kill-ring, session picker, tree filters; shipped Emacs and Vim presets. `docs/keybindings.md:193-236`, `src/core/keybindings.ts`, `tui/src/keybindings.ts`.
- **Themes** — built-in + custom theme files, live switching, macOS system-theme sync example. `docs/themes.md`, `examples/extensions/mac-system-theme.ts`.
- **Alt-screen search** — search within fullscreen transcript. `tui/src/alt-screen-search.ts`.

### Extensibility

- **Live TypeScript extensions** — jiti loader with `virtualModules` so extensions can import pi's own packages (bundled into the binary) without installing anything; `/reload` re-loads extensions/skills/prompts/themes/keybindings at runtime. `src/core/extensions/loader.ts:1-60,498-510`, `docs/usage.md:57`.
- **Extension API surface** — `pi.on/registerTool/registerCommand/registerShortcut/registerFlag/registerProvider/registerMessageRenderer/registerMarkdownTransformer/sendMessage/appendEntry/setLabel/exec/setModel/setActiveTools...`; ExtensionContext with `compact()`, `navigateTree()`, `fork()`, `newSession()`, `switchSession()`, `getContextUsage()`. `docs/extensions.md:1341-1860,942-1130`.
- **~80 example extensions** — subagents (separate `pi` processes, streaming, parallel fan-out, per-agent usage), plan-mode, todo, sandbox, gondolin, interactive shell, git checkpoint/merge-resolve, structured output, notify, ssh, doom/snake/space-invaders overlays. `packages/coding-agent/examples/extensions/` (+ `subagent/README.md`).
- **Pi packages** — bundle extensions+skills+prompts+themes via `pi` manifest in package.json; install from npm/git/path with pinned git refs; `pi install/remove/update/config` lifecycle. `docs/packages.md`, `src/core/package-manager.ts`, `src/core/pi-manifest.ts`.
- **Custom providers** — `pi.registerProvider` for arbitrary APIs + OAuth flows (examples: Anthropic-style, GitLab Duo). `docs/extensions.md:1718-1859`, `examples/extensions/custom-provider-*`.
- **llama.cpp integration** — `/llama` downloads, loads, and unloads local models behind a local router. `docs/llama-cpp.md`, `src/extensions/llama/`.
- **Slash commands** — built-ins (`/model /settings /resume /tree /fork /clone /compact /export /share /reload /hotkeys...`) plus extension commands, `/skill:name`, and prompt-template expansion in one completion UI. `docs/usage.md:33-60`, `src/core/slash-commands.ts`.

### Programmatic surfaces

- **SDK** — embed full AgentSession in Node apps. `docs/sdk.md` (1214 lines), `src/core/sdk.ts`.
- **RPC mode** — stdio JSONL protocol: prompt, queue control, model/thinking changes, compaction, retry, bash, session ops, plus a full extension-UI bridge (selectors/inputs rendered host-side for headless clients). `docs/rpc.md:39-1353`, `src/modes/rpc/`.
- **JSON event mode + print mode** — structured event stream / one-shot `-p` with piped-stdin merge. `docs/json.md`, `src/modes/{json-event,print-mode}.ts`.
- **pi server / pi client (experimental)** — CBOR-over-Unix/WebSocket with session leases (exclusive/shared), snapshot subscriptions, wire/DTO isolation with compile-time field manifests, transport conformance test kit. `packages/{server,client,protocol}/README.md`, `src/cli/experimental/`.
- **Cross-provider handoffs** — switch model mid-session; thinking blocks converted to `<thinking>` text when crossing providers; context serialization for persistence. `packages/ai/README.md` (TOC), `packages/ai/src/types.ts`.

### Observability & evals

- **Telemetry contracts** — explicit `TelemetryContext`/`TelemetrySpan` callbacks, typed serializable schemas, in-memory reference adapter, no global state; wire into OTel/Sentry yourself. `packages/telemetry/README.md`, `packages/agent/src/harness/telemetry.ts`.
- **Usage/cost accounting** — footer and `/session` totals include assistant responses, tool-reported usage, and summarization usage; cache stats and provider attribution tracked separately. `docs/usage.md:14`, `src/core/{cache-stats,usage-totals,provider-attribution}.ts`.
- **Evals** — `createPiCodingAgentHarness` binds a real AgentSession per `describeEval`; runs in temp project/agent dirs; `runs.jsonl` + session JSONL artifacts. `packages/evals/src/pi-harness.ts`, `packages/evals/README.md`.
- **Model catalog freshness** — generated baseline catalog merged with remote refresh (pi.dev) every ~4h; `pi update --models`. `src/core/remote-catalog-provider.ts:1-15`, `packages/ai/src/models.generated.ts`.

## Patterns worth copying

- **EventStream with terminal predicate** — a tiny push/end async stream where the closing event carries the final value (`agent-loop.ts:145-150`); makes the whole loop awaitable and iterable at once.
- **QueueMode for mid-run delivery** — encoding steering semantics as `all | one-at-a-time` drain policy rather than ad-hoc flags (`packages/agent/src/types.ts:42-50`).
- **Tree entries with `id`/`parentId`** — fork/clone/tree/summarize all become graph queries over one append-only file; compaction stores `retainedTail` so rebuilds never walk dead history (`docs/session-format.md:189-306`).
- **jiti + virtualModules** — ship a stable import surface to plugins from within a compiled binary; no plugin install step (`extensions/loader.ts:26-60`).
- **Tools contribute their own prompt snippets** — `bashToolSystemPromptContribution = { snippet, guidelines }` lets a tool (built-in or extension) own its system-prompt lines; the prompt is assembled from tool selections (`tools/bash.ts:44-47`, `core/system-prompt.ts`).
- **`PI_*` env contract** — session/model metadata exposed to every bash invocation, and scrubbed between runs (`tools/bash.ts:172-199`).
- **Pluggable operations interfaces** — `BashOperations`, `StreamFn`, `SessionSearch` are narrow typed seams; every remote/test/sandbox variant is just another implementation (`tools/bash.ts:60-84`, `agent/src/types.ts:17-32`).
- **TaggedError with payload** — typed error classes carrying structured data (`LaneBusy`, `MissingIdentities`, ... `agent-harness.ts:23-45`) instead of string parsing.
- **Write-once entries + register namespaces** — the harness storage model: immutable facts in entries, mutable pointers in small transactional registers, giving crash-safe replay without journal GC (`docs/harness.md:111-139,608-618`).
- **Async-iterable search with AbortSignal** — early results, caller-side debounce, cancellation as the only concession to UI needs (`docs/search.md`).
- **Stdout takeover guard** — a module that saves/restores raw `process.stdout.write` so the TUI can coexist with extension/child raw output (`core/output-guard.ts`).
- **Clone-on-push UndoStack and kill ring** — generic, dependency-free editor ergonomics worth lifting wholesale (`tui/src/undo-stack.ts`, `kill-ring.ts`).
- **Spec-as-doc** — `harness.md` is a 2941-line implementation specification with worked crash examples written alongside the code; excellent porting reference.

---END FILE CONTENT---

Note for the parent agent: please write the block above (between the FILE CONTENT markers) to `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/docs/research/2026-08-28-night-porting/pi-inventory.md`.
