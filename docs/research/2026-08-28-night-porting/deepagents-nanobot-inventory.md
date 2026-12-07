# deepagents + nanobot feature inventory (2026-08-28)

Scope: read-only inventory of two reference harnesses. All paths are relative to each repo's root. Claims verified against source, not README, unless noted.

- deepagents root: `deepagents/` (LangChain Deep Agents monorepo; core SDK in `libs/deepagents/`)
- nanobot root: `nanobot/` (HKUDS self-hosted personal agent runtime)

## deepagents

Monorepo layout: `libs/deepagents` (core SDK), `libs/code` (`dcode` TUI coding agent), `libs/cli` (deploy tooling), `libs/evals`, `libs/acp`, `libs/talon`, `libs/partners` (see `libs/README.md`, `libs/ARCHITECTURE.md`). This section focuses on the core SDK.

### Highlights

- **One factory assembles everything.** `create_deep_agent(model, tools, middleware, subagents, skills, memory, permissions, backend, interrupt_on, ...)` builds a LangGraph agent with default tools `ls`, `read_file`, `write_file`, `edit_file`, `glob`, `grep`, `execute`, `task` (`libs/deepagents/deepagents/graph.py:268-299`). Recursion limit set to 9,999 (`libs/deepagents/deepagents/graph.py:937`).
- **Pluggable filesystem abstraction.** All file ops go through `BackendProtocol`; the agent's files can live in graph state, on disk, in a LangGraph store, in a LangSmith Hub repo, or in a sandbox (`libs/deepagents/deepagents/backends/protocol.py:378`, `libs/deepagents/deepagents/backends/__init__.py`).
- **Summarization that never loses history.** Evicted messages are offloaded to `/conversation_history/{session_id}.md` on the backend before being replaced by a summary; the summary message embeds the file path so the agent can re-read it (`libs/deepagents/deepagents/middleware/summarization.py:1179-1254`, `736-748`).
- **Planning tool (todo) — verification note.** The todo/planning tool is *not* a deepagents-owned default in this version. `TodoListMiddleware` (the `write_todos` tool) comes from `langchain.agents.middleware` and is installed only via model-specific harness profiles, e.g. `libs/deepagents/deepagents/profiles/harness/_openai_codex.py:19,72-77`. The default `create_deep_agent` stack (Skills → Filesystem → SubAgent → Summarization → PatchToolCalls → tail) contains no todo middleware (`libs/deepagents/deepagents/graph.py:361-401`, comment at `graph.py:634`). The `todos` state key is still treated as subagent-excluded state (`libs/deepagents/deepagents/middleware/subagents.py:252-256`).
- **Subagents with clean state isolation.** Declarative `SubAgent` specs, pre-compiled `CompiledSubAgent` runnables, a default auto-added `general-purpose` subagent, and structured-output subagent returns (`libs/deepagents/deepagents/middleware/subagents.py:36-244`, `graph.py:745-814`).
- **Model-specific "harness profiles".** Registered per-model profiles retune prompt assembly, tool visibility, middleware, and subagent behavior after model construction (`libs/deepagents/deepagents/profiles/harness/harness_profiles.py:1-23`; built-ins for anthropic sonnet/opus/haiku, openai codex, nvidia nemotron in `libs/deepagents/deepagents/profiles/harness/`).
- **Self-evaluated iteration.** `RubricMiddleware` runs a grader sub-agent on the transcript whenever the agent would finish; `needs_revision` feedback is injected as a HumanMessage and the loop resumes (`libs/deepagents/deepagents/middleware/rubric.py:1-12`).

### Feature catalog

Loop / graph assembly
- Middleware stack assembly with documented ordering: core stack, user middleware spliced after core, tail stack (profile extras, tool exclusion, prompt caching, memory, HITL) (`libs/deepagents/deepagents/graph.py:361-401`).
- Protected scaffolding: `FilesystemMiddleware` and `SubAgentMiddleware` cannot be excluded by profiles; violation raises `ValueError` (`libs/deepagents/deepagents/graph.py:238-265`, `libs/deepagents/deepagents/profiles/harness/harness_profiles.py:31-64`).
- Custom middleware merged by `.name`: same-name replaces in place, new entries land after the last core entry (`libs/deepagents/deepagents/graph.py:201-235`).
- `DeepAgentState` puts `DeltaChannel` on `messages` with `snapshot_frequency=50`, reducing checkpoint growth from O(N^2) to O(N) (`libs/deepagents/deepagents/graph.py:70-73`, `libs/deepagents/deepagents/_messages_reducer.py`).
- Dangling tool-call healing: unanswered tool calls get synthetic ToolMessages ("cancelled" / "arguments were malformed") before the agent runs (`libs/deepagents/deepagents/middleware/patch_tool_calls.py:13-46`).
- Deprecated authored base prompt retained only for compatibility; prompt assembled as USER -> BASE -> SUFFIX from profile (`libs/deepagents/deepagents/graph.py:76-118`, `340-359`, `911-920`).

Tools (built-in suite)
- `ls`, `read_file`, `write_file`, `edit_file`, `glob`, `grep` filesystem tools; `execute` shell tool; `task` subagent tool (`libs/deepagents/deepagents/middleware/filesystem.py:1746-3017`, `libs/deepagents/deepagents/middleware/subagents.py:400-588`).
- `execute` added only when backend implements `SandboxBackendProtocol`; results carry `ExecuteArtifact` metadata on `ToolMessage.artifact` (`libs/deepagents/deepagents/middleware/filesystem.py:2825+`, `libs/deepagents/deepagents/backends/protocol.py:840-897`).
- Paginated reads: `ReadResult` enforces window invariants (`start_line`/`end_line`/`next_offset`/`total_lines`) at construction (`libs/deepagents/deepagents/backends/protocol.py:195-260`); read truncation notices tell the model how to continue (`libs/deepagents/deepagents/middleware/filesystem.py:789-874`).
- Grep result budget: global `grep_max_count=1000` default, per-phase timeouts (15s sync, 35s async wrapper) (`libs/deepagents/deepagents/middleware/filesystem.py:1620+`, `libs/deepagents/deepagents/backends/protocol.py:20-28`).
- Tool description overrides per harness profile, and `{available_agents}` placeholder in the `task` description (`libs/deepagents/deepagents/_tools.py:29`, `libs/deepagents/deepagents/middleware/subagents.py:285-296`).
- Tool exclusion via middleware running last so excluded names cannot be restored by a custom `wrap_model_call` (`libs/deepagents/deepagents/middleware/_tool_exclusion.py`, `libs/deepagents/deepagents/graph.py:890-893`).
- Video reads: `read_file` on video decodes a window (offset/limit interpreted as seconds) into interleaved text+JPEG frame blocks via optional PyAV extra (`libs/deepagents/deepagents/middleware/_video.py:1-19`, `libs/deepagents/deepagents/middleware/filesystem.py:294-374`).
- Multimodal content scrubbing per model profile before model calls (`libs/deepagents/deepagents/middleware/filesystem.py:193-292`).

Filesystem / backends
- `BackendProtocol`: ls/read/grep/glob/write/edit/delete/upload_files/download_files, each returning typed result objects with standardized error literals (`file_not_found`, `permission_denied`, `is_directory`, `invalid_path`) (`libs/deepagents/deepagents/backends/protocol.py:30-776`).
- `StateBackend` — ephemeral files in LangGraph state, with a delta reducer for files (`libs/deepagents/deepagents/backends/state.py`, `libs/deepagents/deepagents/middleware/filesystem.py:1009-1064`).
- `FilesystemBackend` — real disk, ripgrep-backed grep with Python fallback (`libs/deepagents/deepagents/backends/filesystem.py`).
- `CompositeBackend` — routes ops by path prefix (e.g. state default + persistent `/memories/`), strips/re-adds route prefixes on grep matches, propagates global match budget across routes, defines `artifacts_root` (`libs/deepagents/deepagents/backends/composite.py:1-80`).
- `StoreBackend` — LangGraph `BaseStore` adapter with per-request namespace factories (`libs/deepagents/deepagents/backends/store.py`).
- `ContextHubBackend` — LangSmith Hub agent repo storage (`libs/deepagents/deepagents/backends/context_hub.py`).
- `LocalShellBackend` — filesystem + unsandboxed host shell, explicitly documented as NO isolation (`libs/deepagents/deepagents/backends/local_shell.py:1-9`).
- `BaseSandbox` — derives ls/grep/glob/read/edit entirely from `execute()` + `upload_files()`; inline edit for small payloads, temp-file replace script for large (`libs/deepagents/deepagents/backends/sandbox.py:1-19`); `LangSmithSandbox` concrete impl (`libs/deepagents/deepagents/backends/langsmith.py`).

Context management
- Auto-summarization at fraction-based thresholds from model profile (`trigger=("fraction",0.85)`, `keep=("fraction",0.10)`), conservative fixed counts otherwise (`libs/deepagents/deepagents/middleware/summarization.py:255-292`).
- Pre-summarization tool-arg truncation: old `write_file`/`edit_file` args clipped (default 2000 chars) at a lower threshold than full compaction, often avoiding summarization entirely (`libs/deepagents/deepagents/middleware/summarization.py:161-188`, `987-1042`).
- Non-mutating compaction: summarization tracked in private `_summarization_event` state via `wrap_model_call`; raw `state["messages"]` is never rewritten (`libs/deepagents/deepagents/middleware/summarization.py:1335-1372`, factory docstring 1636-1667).
- `ContextOverflowError` fallback: retry with summarize; on overflow also clip the preserved ToolMessage tail (`read_file` head-slice; other tools offloaded to `/large_tool_results/{tool_call_id}`) (`libs/deepagents/deepagents/middleware/summarization.py:1389-1416`, `libs/deepagents/deepagents/middleware/_overflow_clip.py:1-19`).
- Inline media offload during summarization: base64/percent-encoded `data:` blocks uploaded to `conversation_history/media/{sha256[:16]}.{ext}`, deduped by hash, failed blocks become error placeholders, summary prompt extended to preserve media reference tags (`libs/deepagents/deepagents/middleware/summarization.py:100-117`, `1044-1124`).
- `compact_conversation` tool: agent-initiated compaction sharing the `_summarization_event` key, gated at ~50% of the auto trigger (`libs/deepagents/deepagents/middleware/summarization.py:1793-2040`).
- Proactive large-result eviction: tool results over 20k tokens (human messages 50k) are written to the backend and replaced with a head+tail preview plus read-back instructions (`libs/deepagents/deepagents/middleware/filesystem.py:1620-1636`, `libs/deepagents/deepagents/middleware/_message_eviction.py:23-60`).

Subagents
- `task(description, subagent_type)` tool dispatching to compiled subagent graphs; per-invocation dynamic response format via config key (`libs/deepagents/deepagents/middleware/subagents.py:32-33`, `575-588`).
- Subagent state isolation: `messages`/`todos`/`structured_response` plus middleware `PrivateStateAttr` keys stripped before invoke and on return (`libs/deepagents/deepagents/middleware/subagents.py:252-269`, `544-556`).
- Subagent result extraction: `structured_response` JSON-serialized if present, else last non-empty AIMessage text (handles Anthropic trailing empty `end_turn`) (`libs/deepagents/deepagents/middleware/subagents.py:519-540`).
- Subagents inherit parent tools/middleware stack (Filesystem + Summarization + PatchToolCalls), own model, own permissions, own interrupt config (`libs/deepagents/deepagents/graph.py:645-743`).
- Tracing: subagent runs tagged `ls_agent_type="subagent"` in LangSmith metadata (`libs/deepagents/deepagents/middleware/subagents.py:309-330`).
- `AsyncSubAgentMiddleware`: background subagents on remote Agent Protocol servers via LangGraph SDK — launch/check/update/cancel/list task tools (`libs/deepagents/deepagents/middleware/async_subagents.py:1-100`).

Skills / memory / prompts
- `SkillsMiddleware`: Anthropic Agent Skills pattern — SKILL.md with YAML frontmatter, progressive disclosure, layered sources with last-one-wins override, backend-only access (`libs/deepagents/deepagents/middleware/skills.py:1-90`).
- `MemoryMiddleware`: AGENTS.md spec loading into the system prompt, HTML comments stripped, Anthropic `cache_control` breakpoint applied (`libs/deepagents/deepagents/middleware/memory.py:1-70`).
- Prompt-caching middleware appended unconditionally (no-op for non-Anthropic); profile middleware ordered before memory so memory updates don't invalidate the cache prefix (`libs/deepagents/deepagents/graph.py:853-870`, `libs/deepagents/deepagents/middleware/_prompt_caching.py`).

Permissions / HITL / security
- `FilesystemPermission` rules (allow/deny/interrupt) with glob patterns; first-match-wins; enforced at tool level (`libs/deepagents/deepagents/middleware/filesystem.py:384-433`, `graph.py:454-478`).
- interrupt-mode rules auto-synthesized into `HumanInTheLoopMiddleware` `when` predicates; "exact" vs "bulk" tool scope semantics (pathless `grep` fires on any interrupt rule) (`libs/deepagents/deepagents/middleware/_fs_interrupt.py:1-35`, `graph.py:182-198`).
- Delete-deny overlap analysis to protect descendants of denied paths (`libs/deepagents/deepagents/middleware/filesystem.py:433-618`).
- Provider/model resolution incl. OpenAI Responses API data-retention guidance (`libs/deepagents/deepagents/graph.py:316-330`, `libs/deepagents/deepagents/_models.py`).

Ecosystem (monorepo, non-core)
- `dcode` TUI coding agent: streaming TUI, resume, web search, remote sandboxes (LangSmith/AgentCore/Daytona/Modal/Runloop), persistent memory, skills, headless mode, HITL; documented threat model (`libs/code/README.md`, `libs/code/THREAT_MODEL.md`).
- `deepagents-cli`: managed deployment (`init`, `deploy`, `agents`, `mcp-servers`) to LangSmith Managed Deep Agents (`libs/cli/README.md`).
- Unified eval suite with scorecard and model groups (`libs/evals/UNIFIED_SCORECARD.md`, `libs/evals/MODEL_GROUPS.md`).
- Reference examples: deep research (`examples/deep_research/agent.py`), LLM wiki (`examples/llm-wiki/`), harness-optimization plugin (`examples/better-harness/better_harness_plugin.py`).

### Patterns worth copying

- **Evict-then-reference large tool results.** Write oversized results to the backend, replace with head+tail preview + "read it back with offset/limit" instructions — keeps context bounded without data loss (`libs/deepagents/deepagents/middleware/_message_eviction.py`, applied in `middleware/filesystem.py` and `middleware/summarization.py`).
- **Tiered context reclaim.** Cheap arg-truncation of old `write_file`/`edit_file` calls before expensive LLM summarization; fraction-based thresholds derived from model profile (`libs/deepagents/deepagents/middleware/summarization.py:255-292`, `987-1042`).
- **Non-destructive compaction.** Track compaction as a private event and reconstruct effective messages per model call; keep the raw log for replay/evals (`libs/deepagents/deepagents/middleware/summarization.py:757-810`).
- **Offload evicted history with a re-readable pointer.** Summary embeds the file path so the agent can recover details via its own file tools (`libs/deepagents/deepagents/middleware/summarization.py:736-748`).
- **Protected scaffolding list.** Declare which middleware is load-bearing and refuse startup if a config tries to remove it, instead of silently degrading (`libs/deepagents/deepagents/graph.py:238-265`).
- **Name-based middleware merge.** Replace-by-name in a fixed stack, splice new entries before the tail — makes user customization composable and predictable (`libs/deepagents/deepagents/graph.py:201-235`).
- **Capability-probing tool exposure.** Add `execute` only when the backend implements the sandbox protocol; filter tool descriptions at call time (`libs/deepagents/deepagents/middleware/filesystem.py:2720-2746`, `3018-3065`).
- **Derive a whole file API from two primitives.** `BaseSandbox` builds ls/grep/glob/read/edit from `execute()` + `upload_files()` — one backend interface to implement per sandbox vendor (`libs/deepagents/deepagents/backends/sandbox.py`).
- **Path-prefix routing backend composition.** Ephemeral default + persistent mount points with transparent prefix rewriting and cross-route match budgets (`libs/deepagents/deepagents/backends/composite.py`).
- **Dangling tool-call healing.** Synthesize ToolMessages for interrupted/malformed calls before each run; prevents provider 400s on resumed threads (`libs/deepagents/deepagents/middleware/patch_tool_calls.py`).
- **Delta-channel message reducer.** Cut checkpoint size from quadratic to linear with periodic snapshots (`libs/deepagents/deepagents/graph.py:70-73`).
- **Permission rules compiled into HITL interrupt predicates.** One declarative rule set drives both deny and human-approval behavior with exact/bulk path semantics (`libs/deepagents/deepagents/middleware/_fs_interrupt.py`).
- **Subagent result contract.** Structured response if present, else last non-empty AI text; strip private state keys both directions (`libs/deepagents/deepagents/middleware/subagents.py:519-556`).

## nanobot

Self-described "ultra-lightweight, self-hosted personal AI agent framework... in a small, readable core" (`README.md`). In reality it is a compact multi-channel agent *runtime*: the minimal core is four pieces — MessageBus, AgentLoop, AgentRunner, ToolRegistry — around which channels, memory, cron, and UIs are composed (documented core flow in `docs/architecture.md`).

### Highlights

- **Precise minimal core.** `AgentLoop` owns the channel-facing turn (session/workspace/context/hooks/outbound); `AgentRunner` owns the model-facing loop (provider calls, streaming, tool execution, stop conditions) (`nanobot/agent/loop.py:1-100`, `nanobot/agent/runner.py:1-100`, split table in `docs/architecture.md`).
- **Everything is a message on a bus.** Channels emit `InboundMessage` onto `MessageBus`; the loop publishes `OutboundMessage` back — WebUI, CLI, and 17 chat apps are interchangeable fronts (`nanobot/bus/events.py`, `nanobot/bus/queue.py`, `nanobot/channels/`).
- **Dream long-term memory.** File-based `MemoryStore` (MEMORY.md, history.jsonl, SOUL.md, USER.md) plus a `Consolidator` with a persisted dream cursor and working-tree deltas grounding commit messages (`nanobot/agent/memory.py:53-140`, `426-549`).
- **Layered context governance.** Per-tool microcompaction, inflight compaction to 0.85 target, persisted-result offload with a `read_file` exemption to prevent persist->read->persist loops, and backfill placeholders for lost calls (`nanobot/agent/context_governance.py:29-46`).
- **Bounded resilience in the runner.** Explicit caps: 2 empty retries, 3 length recoveries, 3 injections/turn, 5 injection cycles; budget-exhausted and goal-continue finalization messages (`nanobot/agent/runner.py:69-78`).
- **Agent-to-agent sessions.** `list_sessions` / `send_session_message` tools let one agent converse with other sessions; combined with the agent social network doc this is a native multi-agent surface (`nanobot/agent/tools/session_messages.py:61-150`, `docs/agent-social-network.md`).

### Feature catalog

Loop / orchestration
- `AgentLoop` turn orchestration: session routing, workspace scoping, context build, hook wiring, channel metadata, outbound publishing (`nanobot/agent/loop.py`, role table in `docs/architecture.md`).
- `AgentRunner` model loop: provider call, streaming deltas + reasoning blocks, tool dispatch, feedback, stop on final answer or runtime limits (`nanobot/agent/runner.py:44-100`).
- Turn kinds (USER/SYSTEM) and deferred automation turns (`nanobot/agent/loop.py:117-120`, `nanobot/agent/automation_turns.py`).
- Runtime-context blocks attached to messages; tools can contribute context providers (`nanobot/runtime_context.py`, `nanobot/agent/tools/registry.py:48-56`).
- Recovery: pending-followup recording, interruption restore, runtime checkpoints (`nanobot/session/recovery.py`, imports in `nanobot/agent/loop.py:91-100`).
- Progress hooks and turn delivery routing (`nanobot/agent/progress_hook.py`, `nanobot/agent/turn_delivery.py`).
- Cron turns and local trigger turns for scheduled/event-driven agent runs (`nanobot/agent/cron_turns.py`, `nanobot/triggers/local_turns.py`, `nanobot/cron/`).

Tools
- Filesystem: `read_file`, `write_file`, `edit_file`, `list_dir` (`nanobot/agent/tools/filesystem.py:269-1082`); `apply_patch` multi-edit tool (`nanobot/agent/tools/apply_patch.py:116`).
- Search: `find_files`, `grep` (`nanobot/agent/tools/search.py:125-291`); `exec` shell tool with process-tree ownership and Windows job objects (`nanobot/agent/tools/shell.py:180-265`, `nanobot/agent/tools/_windows_job.py`); exec session manager for long-running/background shells (`nanobot/agent/tools/exec_session.py`).
- Web: `web_search`, `web_fetch` (`nanobot/agent/tools/web.py:365`, `1064`); `generate_image` (`nanobot/agent/tools/image_generation.py:84-120`); `cron` scheduling tool (`nanobot/agent/tools/cron.py:56-117`); `message` channel-delivery tool (`nanobot/agent/tools/message.py:50-111`).
- Self: `my` tool — inspect/set runtime state (iteration budget, context window, model preset, scratchpad) with restricted-key whitelist and sensitive-name redaction (`nanobot/agent/tools/self.py:58-160`).
- Sessions: `search_sessions`, `read_session` (`nanobot/agent/tools/sessions.py:82-163`); `list_sessions`, `send_session_message` for inter-agent messaging (`nanobot/agent/tools/session_messages.py:61-150`).
- MCP: application-owned `MCPProvider` exposing tools, resources, and prompts as wrapped Tools, with OAuth support and malformed-notification filtering (`nanobot/agent/tools/mcp.py:504-1346`, `nanobot/agent/tools/mcp_oauth.py`).
- `ToolRegistry`: dynamic register/unregister, cached definitions, typo-suggest on unknown names (suggestions only, never execution) (`nanobot/agent/tools/registry.py:27-78`).
- Plugin discovery of Tool subclasses (`nanobot/agent/tools/loader.py:26-90`); legacy-error-prefix adapter for old tools (`nanobot/agent/tools/loader.py:127-190`).
- Tool base class with `read_only` / `exclusive` / `concurrency_safe` flags and per-request context binding via contextvars (`nanobot/agent/tools/base.py`, `nanobot/agent/tools/context.py`).

Context / compaction
- `ContextBuilder` assembles system prompt + messages from templates, skills, memory, session summary (`nanobot/agent/context.py:82+`).
- `ContextGovernor` microcompaction (min 500 chars), inflight compaction target ratio 0.85, compactable-tool whitelist, offload exemption for `read_file`, backfill text for interrupted calls (`nanobot/agent/context_governance.py:24-46`).
- `AutoCompact`: idle-session compression with TTL, skips internal `dream:`/`cron:` sessions, replays a minimum recent suffix (`nanobot/agent/autocompact.py:17-60`).
- Session compaction and summary metadata (`nanobot/session/manager.py`, `nanobot/session/summary.py`).

Memory
- `MemoryStore`: pure file I/O for MEMORY.md / history.jsonl / SOUL.md / USER.md with history caps and media breadcrumbs (`nanobot/agent/memory.py:53-140`).
- `Consolidator` (Dream): cursor-tracked consolidation of new history into memory; per-file embedding caps; workspace prompt overrides (`nanobot/agent/memory.py:426-549`).
- Git-backed durable storage for memory (`nanobot/utils/gitstore.py`).

Subagents / goals
- `SubagentManager` + `spawn` tool: background subagents with live `SubagentStatus` phases (initializing -> awaiting_tools -> tools_completed -> final_response -> done/error) and `wait=true` blocking consultation mode (`nanobot/agent/subagent.py:47-72`, `nanobot/agent/tools/spawn.py:52-60`).
- Sustained goals: `/goal` command with explicit user opt-in at the execution boundary; goal mutation permission revocation; goal state runtime lines (`nanobot/agent/tools/long_task.py:1-40`, `nanobot/agent/goal_permission.py`, `nanobot/session/goal_state.py`).

Hooks / SDK / streaming
- Minimal hook surface: per-iteration `AgentHookContext`, run-level `AgentRunHookContext`, turn-level `AgentTurnHookContext` (`nanobot/agent/hook.py:17-58`).
- Python SDK facade `Nanobot` with run/stream APIs and 10 typed stream events (run started/failed/completed, text delta/completed, reasoning delta/completed, tool started/completed/failed) (`nanobot/nanobot.py:44-78`, `nanobot/sdk/streaming.py`, `nanobot/sdk/types.py`).
- File-edit activity hook for workspace change tracking (`nanobot/agent/hooks/file_edit_activity.py`).

Sessions / channels / providers
- JSONL session store with atomic writes (0600), workspace namespace claiming, retention policy, and legal-suffix retention for compaction (`nanobot/session/manager.py:529-745`).
- Unified session key + per-channel routing memory (`nanobot/session/keys.py`); model preset selection per session (`nanobot/session/model_selection.py`).
- 17+ channel adapters: telegram, discord, slack, weixin, wecom, feishu, dingtalk, qq, napcat, matrix, mattermost, msteams, signal, whatsapp, email, mochat, websocket (`nanobot/channels/`).
- Providers: openai_compat, anthropic, azure openai, bedrock, xai grok, github copilot, openai codex (OAuth), fallback chain, transcription, image generation (`nanobot/providers/`).
- OpenAI-compatible HTTP API (`nanobot/api/server.py`, `docs/openai-api.md`) and WebSocket transport (`docs/websocket.md`).

UI / deployment / templates
- React+Vite+Tailwind WebUI, PWA with service worker, i18n (en/es), image-encode web worker (`webui/src/App.tsx`, `webui/public/sw.js`, `webui/src/i18n/`, `webui/src/workers/`); separate TUI (`tui/`).
- Prompt templates as data: identity, dream, evaluator, goal_runtime, subagent_system, tool_contract, platform_policy, skills_section (`nanobot/templates/agent/`), rendered via `nanobot/utils/prompt_templates.py`.
- Built-in skills: clawhub, cron, github, image-generation, memory, my, skill-creator, summarize, tmux, update-setup, weather (`nanobot/skills/`); SKILL.md frontmatter validated against the Agent Skills identity contract (name <= 64 chars, description 1-1024) (`nanobot/agent/skills.py:39-58`).
- Docker deployment incl. a bubblewrap-sandboxed compose variant; Render config; entrypoint (`Dockerfile`, `docker-compose.bwrap.yml`, `render.yaml`, `entrypoint.sh`).
- Security: workspace scope resolver bound per turn/agent (`nanobot/security/workspace_access.py`), `SECURITY.md`.

### Patterns worth copying

- **Turn-orchestrator / model-loop split.** `AgentLoop` vs `AgentRunner` keeps channel concerns (routing, delivery, hooks) out of the tool loop and vice versa — the single most load-bearing design in the repo (`docs/architecture.md`, `nanobot/agent/loop.py`, `nanobot/agent/runner.py`).
- **Offload exemption list.** When persisting oversized tool results, exempt the recovery tool (`read_file`) from offload to break persist->read->persist cycles (`nanobot/agent/context_governance.py:34-36`).
- **Compactable-tool whitelist + microcompact threshold.** Only known-bulky tools get microcompact treatment; tiny results (under 500 chars) are never touched (`nanobot/agent/context_governance.py:26-33`).
- **Bounded recovery constants.** Hard caps on empty retries, length recoveries, and injected messages per turn/cycle make the loop's worst case explicit and testable (`nanobot/agent/runner.py:69-78`).
- **Cursor-based incremental memory.** Dream's persisted cursor + working-tree delta as grounding for consolidation messages gives auditable memory evolution (`nanobot/agent/memory.py:426-449`).
- **Contextvars-bound request context for tools.** `bind_request_context` / `current_request_context` let any tool read channel/session/workspace without threading parameters (`nanobot/agent/tools/context.py`).
- **Tool metadata flags.** `read_only` / `exclusive` / `concurrency_safe` on the base Tool class let the runtime schedule and gate execution declaratively (`nanobot/agent/tools/base.py`).
- **Tool-owned runtime context providers.** Tools can inject live context blocks into the prompt stream in stable name order (`nanobot/agent/tools/registry.py:48-56`, `nanobot/runtime_context.py`).
- **Typo-suggesting registry.** Normalize names for "did you mean" only, never for execution lookup — good balance of model friendliness and safety (`nanobot/agent/tools/registry.py:70-78`).
- **Phased subagent status.** Structured phase enum (initializing -> ... -> done/error) with tool events and usage gives cheap observability for background agents (`nanobot/agent/subagent.py:47-72`).
- **Execution-boundary goal permission.** Long-horizon goal mutations require explicit user opt-in at the exact moment of execution, not just at config time (`nanobot/agent/goal_permission.py`, `nanobot/agent/tools/long_task.py`).
- **Self-inspection tool with redaction.** `my` exposes whitelisted runtime keys and redacts sensitive subfields by name — safe introspection pattern for agent self-modification (`nanobot/agent/tools/self.py:100-160`).
- **Templates-as-data prompts.** All persona/policy prompts are editable markdown files with per-workspace overrides (`nanobot/templates/agent/`, `nanobot/utils/workspace_prompts.py`).
