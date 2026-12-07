# codex feature inventory (2026-08-28)

Source: /Users/qinyujie/xdev/github/wudao-harness-project/codex (OpenAI Codex CLI, Rust workspace `codex-rs/`, ~130 crates). All paths below relative to that repo root unless absolute. Docs in `docs/` mostly delegate to developers.openai.com; source is the real evidence.

## Highlights — the most distinctive features

- Turn-loop agent harness with a declarative tool registry/router and per-turn permission profiles — `codex-rs/core/src/session/turn.rs` (`run_turn`), `codex-rs/core/src/tools/registry.rs`, `codex-rs/core/src/tools/router.rs`.
- Tiered approval policy: `untrusted` / `on-request` / `granular(bools per prompt class)` / `never` — `codex-rs/protocol/src/protocol.rs:924` (`AskForApproval`, `GranularApprovalConfig`).
- execpolicy engine: a custom text policy language (prefix rules, network rules, prompt/ask/deny decisions) evaluated against every intercepted command, amendable at runtime — `codex-rs/execpolicy/src/` (parser.rs, policy.rs, rule.rs, amend.rs).
- Defense-in-depth OS sandboxing: macOS Seatbelt (.sbpl profiles), Linux seccomp+Landlock+bubblewrap supervisor, Windows restricted-token sandbox — `codex-rs/sandboxing/src/manager.rs:37` (`SandboxType`), `codex-rs/linux-sandbox/`, `codex-rs/windows-sandbox-rs/`.
- MITM network proxy with per-host network approval flows and managed allowlists — `codex-rs/network-proxy/src/` (mitm.rs, connect_policy.rs, credential_broker.rs).
- Guardian: a second LLM session that auto-decides on-request approvals, fail-closed — `codex-rs/core/src/guardian/mod.rs`.
- Rollout persistence: append-only JSONL session files with compression, reverse scanner, SQLite index/search, plus resume/fork/backtrack(undo) UX — `codex-rs/rollout/src/`, `codex-rs/tui/src/app_backtrack.rs`.
- Context compaction: local summarization + server-side "remote" compaction v1/v2, auto-compact token budget scopes — `codex-rs/core/src/compact*.rs`.
- Plan affordances both as a tool (`update_plan` checklist) and as a collaboration-mode template that changes agent behavior — `codex-rs/protocol/src/plan_tool.rs`, `codex-rs/collaboration-mode-templates/templates/plan.md`.
- apply_patch heredoc edit format with Lark grammar, streaming parser, and self-invoking standalone executable — `codex-rs/apply-patch/src/`, `codex-rs/core/src/tools/handlers/apply_patch.rs`.
- Sub-agent/multi-agent collaboration with TOML-defined roles, spawn-depth limits, and an agents dashboard — `codex-rs/core/src/agent/`, `codex-rs/core/src/tools/handlers/multi_agents.rs`.
- Extension/plugin ecosystem in-process: goals-with-steering, memories, skills, web search, hooks, image generation — `codex-rs/ext/` on `codex-rs/ext/extension-api/`.

## Feature catalog

### Agent loop & session

- **Turn loop**: `run_turn` drives model streaming -> event mapping -> tool dispatch -> next iteration; interruptible (Esc) with turn suspension. Evidence: `codex-rs/core/src/session/turn.rs:153`, `codex-rs/core/src/session/turn_suspension.rs`. Worth stealing: turn state machine is split into tiny modules (turn_context, step_context, world_state) rather than one god-file.
- **Thread manager / concurrent threads**: multiple sessions in one process, spawn depth limiting for subagents. Evidence: `codex-rs/core/src/thread_manager.rs`, `codex-rs/core/src/agent/registry.rs` (`exceeds_thread_spawn_depth_limit`). Design note: depth limit as a first-class registry concern prevents runaway agent trees.
- **Input queue & queued messages**: user can queue messages while a turn runs; status widget shows queued items. Evidence: `codex-rs/core/src/session/input_queue.rs`, `codex-rs/tui/src/status_indicator_widget.rs` (snapshot "renders_with_queued_messages").
- **Session queue via app-server**: queue messages to local or remote sessions. Evidence: `codex-rs/tui/src/session_queue_commands.rs`, `codex-rs/ext/queue/src/service.rs`.
- **Side conversations (`/side`, `/btw`)**: fork a side thread for tangential questions without polluting the main transcript; composer placeholder and footer change. Evidence: `codex-rs/tui/src/chatwidget/side.rs:1-20`, `slash_dispatch.rs:313`. UX worth stealing: "ask a side question, keep main thread clean".
- **Shell snapshots**: capture user shell env/functions for exec fidelity. Evidence: `codex-rs/core/src/shell_snapshot.rs`, `codex-rs/shell-command/`, `codex-rs/config/src/shell_environment_policy.rs`.
- **Time reminder injection**: periodically inject current time so the model doesn't drift. Evidence: `codex-rs/core/src/session/time_reminder.rs`, `codex-rs/core/src/context/current_time_reminder.rs`.

### Context management

- **Auto/manual compaction**: summarization with `SUMMARIZATION_PROMPT`, compaction phases/metadata, backoff, hooks pre/post compact. Evidence: `codex-rs/core/src/compact.rs`, `codex-rs/core/src/compact_token_budget.rs`, `codex-rs/core/src/state/` (`AutoCompactWindowIds`). Remote/server-side compaction variants: `compact_remote*.rs`. Auto-compact token limit scopes: `codex-rs/protocol/src/config_types.rs:49`.
- **Context fragments system**: every injected instruction is a typed `ContextualUserFragment` (plan hints, permissions instructions, model-switch notices, image-resize notices, turn-aborted notices...). Evidence: `codex-rs/core/src/context/` (~40 fragment files). Worth stealing: context injection as composable typed fragments instead of string concat.
- **Token budget tooling**: `get_context_remaining` tool and `new_context_window` tool expose/refresh context to the model itself. Evidence: `codex-rs/core/src/tools/handlers/get_context_remaining.rs`, `new_context_window.rs`, `codex-rs/core/src/context/token_budget_context.rs`.
- **AGENTS.md hierarchical discovery**: walk from project root to cwd concatenating AGENTS.md (configurable root markers + fallback filenames). Evidence: `codex-rs/core/src/agents_md.rs:1-10`, `agents_md_manager.rs`.
- **Mention syntax**: `@file`, skill and plugin mentions parsed in user input and round-tripped by a codec. Evidence: `codex-rs/core/src/mention_syntax.rs`, `codex-rs/tui/src/mention_codec.rs`.
- **Realtime (voice) conversation**: delegate turns to a realtime backend with truncated startup context. Evidence: `codex-rs/core/src/realtime_conversation.rs`, `realtime_context.rs`, `realtime_prompt.rs`.

### Tools

- **Tool registry/router**: tools registered with specs, namespaces, hosted (server-side) variants, dispatch tracing. Evidence: `codex-rs/core/src/tools/registry.rs`, `router.rs`, `hosted_spec.rs`, `tool_dispatch_trace.rs`.
- **Unified exec**: persistent process/shell sessions with `write_stdin` streaming, exec_command, plus a zsh-fork runtime. Evidence: `codex-rs/core/src/tools/handlers/unified_exec.rs`, `codex-rs/core/src/tools/runtimes/zsh_fork.rs`. Design note: one long-lived shell per session beats one-shot shell calls for env persistence.
- **apply_patch file edits**: heredoc `*** Update File` format, streaming parser, unified-diff generation for display, `verify_apply_patch_args`. Evidence: `codex-rs/apply-patch/src/lib.rs`, `codex-rs/core/src/tools/handlers/apply_patch.lark`, `apply_patch_spec.rs`.
- **update_plan (todo/checklist tool)**: step status Pending/InProgress/Completed with optional explanation. Evidence: `codex-rs/protocol/src/plan_tool.rs`, `codex-rs/core/src/tools/handlers/plan.rs`, rendered in TUI via `codex-rs/tui/src/chatwidget/plan_implementation.rs`.
- **view_image + image preparation**: image tool with resize notices and detail control. Evidence: `codex-rs/core/src/tools/handlers/view_image.rs`, `codex-rs/core/src/image_preparation.rs`.
- **tool_search**: dynamic tool discovery so huge MCP tool sets stay out of context. Evidence: `codex-rs/core/src/tools/handlers/tool_search.rs`, `codex-rs/tools/src/tool_search.rs`.
- **Code mode**: model writes JS executed in an isolated code-mode session (gRPC/WebSocket to code-mode-runtime; v8-poc crate) with execute/wait handlers. Evidence: `codex-rs/core/src/tools/code_mode/`, `codex-rs/code-mode/`, `codex-rs/code-mode-runtime/`, `codex-rs/v8-poc/`. Distinctive: deterministic orchestration via code instead of chained tool calls.
- **Request-user-input / elicitation / request_permissions tools**: structured ways for the model to ask the human. Evidence: `codex-rs/core/src/tools/handlers/request_user_input.rs`, `codex-rs/core/src/elicitation.rs`, `handlers/request_permissions.rs`.
- **Sleep, wait_for_environment, send_user_message_async, get_context_remaining**: small lifecycle tools. Evidence: `codex-rs/core/src/tools/handlers/` (sleep.rs, wait_for_environment.rs, send_user_message_async.rs).
- **Multi-agent collaboration tools**: spawn/manage subagents that inherit turn config (provider, approvals, sandbox, cwd) + role overlays. Evidence: `codex-rs/core/src/tools/handlers/multi_agents.rs:1-8`, `multi_agents_v2/`; builtin roles `codex-rs/core/src/agent/builtins/awaiter.toml` (+ explorer.toml placeholder). TUI dashboard: `codex-rs/tui/src/multi_agents.rs`, agents keymap `codex-rs/tui/src/keymap.rs` (AgentsKeymap: search/new/rename/stop/group).

### Approvals & sandboxing (policy engine)

- **Approval policies**: `UnlessTrusted` (untrusted projects), `OnRequest` (model decides, default), `Granular` (auto-reject per class: sandbox/rules/skill/request_permissions/mcp_elicitations), `Never`. Evidence: `codex-rs/protocol/src/protocol.rs:924-966`.
- **Sandbox modes**: `read-only` (default), `workspace-write`, `danger-full-access`. Evidence: `codex-rs/protocol/src/config_types.rs:104-114`.
- **Per-OS sandbox backends**: `SandboxType::{MacosSeatbelt, LinuxSeccomp, WindowsRestrictedToken}`; seatbelt base/network/preferences .sbpl templates; landlock; bwrap launcher with fd mounts. Evidence: `codex-rs/sandboxing/src/manager.rs:37-50`, `seatbelt*.sbpl`, `landlock.rs`, `codex-rs/linux-sandbox/src/` (launcher.rs, fd_mount.rs, proxy_lifecycle.rs).
- **execpolicy rule engine**: custom DSL parser -> rules (prefix patterns, network protocol rules), evaluation with match options, sandbox migration; `codex execpolicy check` CLI; runtime amendment persists "always allow this prefix". Evidence: `codex-rs/execpolicy/src/{parser,policy,rule,amend,execpolicycheck}.rs`; amendment type `codex-rs/protocol/src/approvals.rs:33` (`ExecPolicyAmendment`).
- **Network policy + proxy**: managed MITM proxy authorizes HTTP/HTTPS/SOCKS per host; network approval requests carry protocol+host context. Evidence: `codex-rs/network-proxy/src/{mitm,connect_policy,authorization_path,credential_broker}.rs`, `codex-rs/protocol/src/approvals.rs:62` (`NetworkApprovalProtocol`), `codex-rs/core/src/network_policy_decision.rs`.
- **Escalation flows**: sandboxed-exec failure -> approval -> re-exec with escalated permissions; additional permission profiles mergeable per turn. Evidence: `codex-rs/core/src/tools/approvals.rs`, `codex-rs/protocol/src/approvals.rs:19` (`EscalationPermissions`), `codex-rs/shell-escalation/`.
- **Guardian auto-approval**: compact transcript -> dedicated reviewer model -> strict JSON allow/deny; fails closed on timeout/error/malformed. Evidence: `codex-rs/core/src/guardian/mod.rs:1-12`, `review_session.rs`, `prompt.rs`.
- **Approval UX**: modal with approve / approve-for-session / approve-for-prefix / deny / decline / open-fullscreen. Evidence: `codex-rs/tui/src/keymap.rs` (ApprovalKeymap), snapshots `tui/src/snapshots/codex_tui__app__tests__patch_approval_pager_*.snap`.
- **Trust/onboarding**: untrusted-project gating, cwd trust prompt, managed/requirements config constraints (`allow_managed_hooks_only`). Evidence: `codex-rs/core/src/safety.rs`, `codex-rs/tui/src/cwd_prompt.rs`, `codex-rs/docs/config.md` (lifecycle hooks section), `codex-rs/config/src/auth_policy.rs`.
- **Windows sandbox levels + read grants**. Evidence: `codex-rs/core/src/windows_sandbox*.rs`, `codex-rs/config/src/` (WindowsSandboxLevel in config_types).
- **Process hardening**. Evidence: `codex-rs/process-hardening/`, `codex-rs/core/src/spawn.rs` (sandbox env-var plumbing).

### Session persistence, resume & history

- **Rollout JSONL recorder**: every item persisted for replay/inspection; compression, persistence metrics, rollout budget (max bytes), reference index, truncation. Evidence: `codex-rs/rollout/src/{recorder,compression,rollout_budget,rollout_reference_index,thread_rollout_truncation}.rs` (`core/src/thread_rollout_truncation.rs`).
- **SQLite state DB + session index/search**: list/sort/filter threads, reverse JSONL scanner for fast tail reads, maintenance. Evidence: `codex-rs/rollout/src/{state_db,session_index,search,reverse_jsonl_scanner,maintenance}.rs`.
- **Resume picker**: dense table, search/filter tabs, transcript preview overlay, named-session lookup, archive/unarchive. Evidence: `codex-rs/tui/src/resume_picker.rs`, `resume_picker_transcript_preview.rs`, `session_archive_commands.rs`, `named_session_lookup.rs`.
- **Backtrack (undo)**: Esc-primed transcript overlay; select any earlier user message and branch from there (source-preserving fork); invalidation on thread switch. Evidence: `codex-rs/tui/src/app_backtrack.rs:1-90`.
- **Fork / rename / new / archive / delete** session commands. Evidence: `SlashCommand` enum `codex-rs/tui/src/slash_command.rs` (New, Fork, Rename, Archive, Delete, Resume).
- **Turn diff tracking & /diff**: track files changed in a turn; render git diff on demand. Evidence: `codex-rs/core/src/turn_diff_tracker.rs`, `codex-rs/tui/src/get_git_diff.rs`.
- **Transcript export & copy**. Evidence: `codex-rs/tui/src/chatwidget/transcript_export.rs`, slash Copy/Export/Raw.

### Compaction & token accounting
(covered above; additionally)
- **Usage/token display**: per-turn cost worker, token usage widget, rate-limit surfacing. Evidence: `codex-rs/tui/src/token_usage.rs`, `chatwidget/usage.rs`, `rate_limits.rs`, `codex-rs/app-server/src/turn_cost_worker.rs`.

### TUI affordances

- **Slash command surface (60+)**: model, permissions, keymap, vim, sandbox elevation/read-dirs, memories, skills, hooks, review, plan, goal, agents, subagents, side/btw, compact, diff, mention, status, usage, theme, statusline, pets, mcp, apps, plugins, logout, feedback, rollout, ps, stop/clean, clear, personality... Evidence: `codex-rs/tui/src/slash_command.rs:12-90`. Worth stealing: enum order == popup presentation order (frequency-first, not alphabetical).
- **Customizable keymap with chords**: per-context keymaps (pager, list, approval, agents), user config in `codex-rs/config/src/tui_keymap.rs`, keymap picker with capture view + action menu + debug view. Evidence: `codex-rs/tui/src/keymap.rs`, `keymap_setup/`, snapshots `keymap_picker_*.snap`.
- **Vim mode** toggle. Evidence: `SlashCommand::Vim`, `codex-rs/tui/src/keymap/`.
- **Transcript overlay pager**: scrollback overlay with paginated history states, live tail, apply-patch scroll. Evidence: `codex-rs/tui/src/pager_overlay.rs` + snapshots.
- **Diff rendering**: syntax-highlighted, line-numbered, wrapping, apply-patch block rendering, vertical ellipsis between hunks — fully snapshot-tested. Evidence: `codex-rs/tui/src/diff_render.rs`, `diff_model.rs`, snapshots `diff_render__*.snap`.
- **Markdown streaming renderer**: streaming merge, tables, hyperlinks (OSC 8), halfwidth handling. Evidence: `codex-rs/tui/src/markdown_stream.rs`, `markdown_render/`, `terminal_hyperlinks.rs`.
- **Model picker + model migration prompts**: catalog refresh, migration nudges when models retire. Evidence: `codex-rs/tui/src/model_catalog.rs`, `model_migration.rs` + snapshots.
- **Permissions menu / granular toggles**. Evidence: `codex-rs/tui/src/chatwidget/permissions_menu.rs`, `permission_popups.rs`, `permission_shortcuts.rs`.
- **Notifications, themes, statusline, terminal title, clipboard, external editor**. Evidence: `codex-rs/tui/src/notifications/`, `theme_picker.rs`, `chatwidget/settings.rs`, `terminal_title.rs`, `clipboard_copy.rs`, `external_editor.rs`.
- **Startup draft & preflight**: draft composer before session ready, preflight checks, startup orchestration. Evidence: `codex-rs/tui/src/startup_draft.rs`, `startup_preflight.rs`, `startup_orchestration.rs`.
- **Inline visualizations & table detection** for rich tool output. Evidence: `codex-rs/tui/src/inline_visualization.rs`, `table_detect.rs`.
- **In-TUI update prompt/version check**. Evidence: `codex-rs/tui/src/update_prompt.rs`, `updates.rs`, `update_versions.rs`.
- **Pets easter egg** (`/pets`). Evidence: `codex-rs/tui/src/pets/`.
- **Ascii animation/loading frames**. Evidence: `codex-rs/tui/src/{ascii_animation,frames,shimmer}.rs`.

### Extensibility & ecosystem

- **Extension API + in-process extensions**: goal (with steering), memories, skills, web-search, image-generation, git-attribution, history-notes, guardian-v2, connectors, queue — all built on `codex-rs/ext/extension-api/`. Evidence: `codex-rs/ext/` directory. Worth stealing: first-party features implemented as extensions against a public API dogfoods the plugin surface.
- **Goal steering**: persistent `ThreadGoal`; continuation/budget-limit/objective-updated prompt templates re-inject to keep the agent on target. Evidence: `codex-rs/ext/goal/src/{steering,extension,runtime}.rs`, `templates/goals/*.md`, TUI `chatwidget/goal_menu.rs`, `goal_status.rs`.
- **Skills**: plugin/project skill roots, explicit mention + implicit invocation detection, skill dependency MCPs, analytics per invocation. Evidence: `codex-rs/core/src/skills.rs`, `codex-rs/skills/src/`, `codex-rs/ext/skills/`, `codex-rs/core/src/mcp_skill_dependencies.rs`.
- **Memories**: local backend + prompts + memory citation items; `/memories`. Evidence: `codex-rs/ext/memories/src/`, `codex-rs/memories/README.md`, `codex-rs/protocol/src/memory_citation.rs`.
- **Hooks**: lifecycle hooks (pre/post compact, tool use, session events) executed as shell commands or MCP calls; config rules, managed-hooks-only mode; startup hooks review UI. Evidence: `codex-rs/hooks/src/` (engine/{command_runner,mcp_runner,output_parser,discovery,dispatcher}.rs), `codex-rs/core/src/hook_runtime.rs`, `codex-rs/tui/src/startup_hooks_review.rs`.
- **MCP client**: multi-server config, prewarm/refresh, tool exposure filtering, MCP approvals + elicitation, resource tools, connectors-as-plugins. Evidence: `codex-rs/core/src/mcp.rs`, `session/mcp_{prewarm,refresh,runtime}.rs`, `tools/handlers/mcp.rs`, `mcp_resource.rs`, `codex-rs/rmcp-client/`.
- **Codex as MCP server**: expose the harness itself over MCP incl. approvals and patch-approval flows. Evidence: `codex-rs/mcp-server/src/` (codex_tool_runner.rs, exec_approval.rs, patch_approval.rs), doc `codex-rs/docs/codex_mcp_interface.md`.
- **Plugins & marketplace**: install/uninstall flows, plugin catalog UI, `request_plugin_install` tool, plugin-edit config ops. Evidence: `codex-rs/plugin/`, `codex-rs/core-plugins/`, `codex-rs/core/src/plugins/`, `codex-rs/config/src/{plugin_edit,marketplace_edit}.rs`, `codex-rs/tui/src/chatwidget/plugin_catalog.rs`.
- **Connectors**: external data connectors with snapshot sync and `@connector` mentions. Evidence: `codex-rs/connectors/`, `codex-rs/ext/connectors/`, `codex-rs/tui/src/chatwidget/connector_mentions.rs`.

### Config, auth & models

- **Layered config**: user/project/managed/requirements layers with merge, strict mode, fingerprints, overrides, diagnostics; profile v1 (`[profiles.x]`) and v2 (`$CODEX_HOME/<name>.config.toml`). Evidence: `codex-rs/config/src/{loader,merge,strict_config,fingerprint,overrides,profile_toml,config_layer_source}.rs`, `codex-rs/protocol/src/config_types.rs:116`.
- **Auth**: ChatGPT sign-in/API-key modes, keyring secret storage, workload identity, AWS Bedrock auth. Evidence: `codex-rs/login/`, `codex-rs/chatgpt/`, `codex-rs/keyring-store/`, `codex-rs/aws-auth/`, `codex-rs/workload-identity/`.
- **Model providers**: OpenAI plus Ollama/LM Studio/Bedrock provider crates; models-manager with catalog refresh worker; reasoning-effort control. Evidence: `codex-rs/{ollama,lmstudio,model-provider-info,models-manager}/`, `codex-rs/app-server/src/models_refresh_worker.rs`.
- **Computer use / browser use config** (experimental). Evidence: `codex-rs/config/src/{computer_use,browser_use}.rs`.
- **Secrets handling**. Evidence: `codex-rs/secrets/`.

### Surfaces beyond the TUI

- **Headless `codex exec`**: non-interactive runs; stdout = final message only, or `--json` JSONL events. Evidence: `codex-rs/exec/src/lib.rs:1-8`, `event_processor_with_jsonl_output.rs`.
- **App-server (JSON-RPC)**: powers IDE/desktop integrations; request processors, config-manager service, fs watch, skills watcher, fuzzy file search, transports (stdio/UDS). Evidence: `codex-rs/app-server/src/`, `codex-rs/app-server-{protocol,transport,client}/`, protocol doc `codex-rs/docs/protocol_v1.md`.
- **Cloud tasks**: create/monitor Codex cloud tasks from CLI with scrollable-diff TUI. Evidence: `codex-rs/cloud-tasks/`, `codex-rs/cloud-tasks-client/`.
- **Exec environments**: pluggable EnvironmentManager (local exec servers, capability discovery, connection state); `wait_for_environment` tool. Evidence: `codex-rs/exec-server/`, `codex-rs/core/src/environment_selection.rs`, `codex-rs/core/src/tools/handlers/wait_for_environment.rs`.
- **TS SDK + npm wrapper**. Evidence: `sdk/`, `codex-cli/` at repo root.
- **arg0 multi-call binary**: one executable dispatching codex/apply_patch/etc. by argv[0]. Evidence: `codex-rs/arg0/`, `apply-patch/src/standalone_executable.rs`.

### Observability

- **OTel traces/metrics/events**: OTLP provider, span targets, tool-result tracing, trace-context propagation, reloadable at runtime. Evidence: `codex-rs/otel/src/{otlp,provider,targets,tool_result,trace_context}.rs`, `codex-rs/app-server/src/otel_reloader.rs`.
- **Analytics events**: typed event capture + client (compaction, skill invocation, agent facts), sanitization. Evidence: `codex-rs/analytics/src/{events,analytics_capture,client,facts}.rs`.
- **Inference tracing in rollouts**: rollout-trace crate records per-request inference context. Evidence: `codex-rs/rollout-trace/`, used in `core/src/compact.rs`.
- **Response debug context & /debug-config**: dump effective config (sandbox modes, requirement sources, agents fields). Evidence: `codex-rs/response-debug-context/`, `codex-rs/tui/src/debug_config.rs` + snapshots.
- **Diagnostics crate + accepted-lines tracking**. Evidence: `codex-rs/diagnostics/`, `codex-rs/analytics/src/accepted_lines.rs`.

## Patterns worth copying

- **Turn state decomposed into context objects** (`TurnContext`, `StepContext`, `WorldState`) — `codex-rs/core/src/session/{turn_context,step_context,world_state}.rs`; keeps the loop testable and extension hooks explicit.
- **Context injection as typed fragments** (`ContextualUserFragment` impl per concern, `codex-rs/core/src/context/`) — composable, testable prompt assembly; each fragment file is self-documenting.
- **Fail-closed LLM gateways** (Guardian: timeout/error/malformed-JSON => deny) — `codex-rs/core/src/guardian/mod.rs:6`.
- **Enum-ordered slash commands as UX priority** ("DO NOT ALPHA-SORT! Enum order is presentation order") — `codex-rs/tui/src/slash_command.rs:13-14`.
- **Approval decisions as data**: `ExecPolicyAmendment`, `EscalationPermissions`, prefix-rules persist user intent ("allow prefix for session/project") — `codex-rs/protocol/src/approvals.rs`.
- **Snapshot-tested TUI rendering** (insta-style .snap files for diffs, pickers, overlays) — `codex-rs/tui/src/snapshots/`; makes a huge terminal UI refactorable.
- **First-party features as extensions** (goal/memories/skills/web-search built on the public extension API) — `codex-rs/ext/`.
- **Append-only JSONL + SQLite index hybrid** for session history (linear writes; indexed search/reverse-scan reads) — `codex-rs/rollout/src/`.
- **Self-invoking binary for the patch tool** (argv[0] dispatch + `__apply_patch__` arg) so the same patch engine is a library, a tool, and a CLI — `codex-rs/apply-patch/src/standalone_executable.rs`, `codex-rs/arg0/`.
- **Workspace crate-per-concern layout** (~130 focused crates: `execpolicy`, `rollout`, `apply-patch`, `sandboxing`...) with a thin `core` orchestrator — `codex-rs/Cargo.toml`.
- **Granular approval config as tri-state UX** (true=allow, false=auto-reject-don't-ask, absent=ask) — `GranularApprovalConfig`, `codex-rs/protocol/src/protocol.rs:955`.
- **Streaming heredoc patch parser** so apply-patch edits render live before completion — `codex-rs/apply-patch/src/streaming_parser.rs`.
