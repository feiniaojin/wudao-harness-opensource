# claude-code feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/claude-code` (read-only) — "claude-code-best / CCB" v2.8.4, a reverse-engineered + extended Claude Code reproduction. Bun monorepo: `packages/` (workflow-engine, @ant/model-provider, @ant/ink, builtin-tools, mcp-client, acp-link, remote-control-server, cloud-artifacts…) + app code in `src/`. Root `CLAUDE.md` documents 65+ build feature flags.

## Highlights — the most distinctive features

- **Deterministic workflow scripts with journal replay** — the Workflow tool runs a plain-JS script (`agent()`/`parallel()`/`pipeline()`/`phase()`/`workflow()`) compiled as an `AsyncFunction` body; every `agent()` call is keyed by sha256(prompt+canonical-params) and journaled to JSONL, so a killed/failed run resumes by replaying cached results and diverging live from the first mismatch. `packages/workflow-engine/src/engine/script.ts:189-229`, `engine/journal.ts:8-21`, `engine/hooks.ts:87-114`.
- **Ports-and-adapters isolation of the engine** — the engine package has zero core dependencies: `AgentRunner`, `TaskRegistrar`, `JournalStore`, `ProgressEmitter`, `PermissionGate`, `Logger`, `HostFactory` are injected ports; the host bundle (toolUseContext/canUseTool) is passed as an opaque Symbol-keyed handle the package never inspects. `packages/workflow-engine/src/ports.ts:14-37,53-96,136-149`.
- **Non-determinism sandbox for replayability** — `Date.now()`/`new Date()` and `Math.random()` are shimmed to throw inside scripts ("pass timestamps via args"), `import`/dynamic `import()` and stray `export` are rejected with precise guidance. `packages/workflow-engine/src/engine/script.ts:106-143,165-187`.
- **Prompt-cache-aware context eviction ladder** — four eviction layers ordered by cache damage: (1) time-based microcompact clears old tool results only when the >60min gap means the server cache TTL expired anyway; (2) `cache_edits` blocks tell Claude 4.x servers to delete tool results by id without rewriting the prefix; (3) api-side `clear_tool_uses_20250919` strategy; (4) full compaction last. `src/services/compact/timeBasedMCConfig.ts:1-16`, `cachedMicrocompact.ts:11-36`, `apiMicrocompact.ts:16-46`.
- **Snip projection (model-view filtering without history mutation)** — `/force-snip` inserts `snip_boundary` system markers recording `removedUuids`; disk history stays intact while `projectSnippedView()` filters the model-facing array, with an automatic nudge prompt past 30 messages. `src/services/compact/snipCompact.ts:12-33`, `snipProjection.ts:28-58`.
- **Deferred tools with TF-IDF semantic discovery** — only ~38 CORE_TOOLS are in context; the rest (60+ builtins, MCP tools) are discoverable via `SearchExtraToolsTool` using a TF-IDF index over name(×3.0)/searchHint(×2.5)/description(×1.0) with CJK bigram matching, then executed via `ExecuteExtraTool`/`SyntheticOutput`. `src/constants/tools.ts:53-70`, `src/services/searchExtraTools/toolIndex.ts:10-40`.
- **Goal steering loop** — `/goal` sets a persistent objective; an idle-driven hook auto-enqueues continuation turns wrapped in `<goal-steering>` XML with token budget status, completion/blocked audit rules, a 3-consecutive-blocked abort, 150-turn cap, and pause/resume/clear subcommands. `src/services/goal/goalState.ts:15-16`, `src/services/goal/prompts.ts:7-43`, `src/hooks/useGoalContinuation.ts:1-46`.
- **Prompt-cache break forensics** — every request hashes system blocks, cache_control scope/TTL, tool names + per-tool schemas, betas, model, and diffs against the previous request on break, writing a unified `.diff` artifact plus telemetry (BQ-measured: 77% of breaks are tool-schema changes). `src/services/api/promptCacheBreakDetection.ts:23-60`.
- **Multi-provider stream adapters to one internal format** — OpenAI/Grok/Gemini (incl. DeepSeek `reasoning_content`→thinking blocks, deferred finish_reason, usage emitted in post-loop `message_delta` so trailing usage chunks count) are adapted into Anthropic `BetaRawMessageStreamEvent`, so all downstream code sees one protocol. `packages/@ant/model-provider/src/shared/openaiStreamAdapter.ts:5-90`, `src/index.ts:10-73`.
- **LLM permission classifier (auto mode)** — side-query classifier evaluates transcript + tool calls against allow/deny/ask prompt descriptions with cached decisions and a circuit-breaker state; bypass-permissions is intentionally ungated but auto-mode can self-disable. `src/utils/permissions/yoloClassifier.ts:52-70`, `bypassPermissionsKillswitch.ts:14-33`.
- **Pipe IPC multi-instance control** — one machine's main instance becomes master over subs via UDS (+TCP LAN beacon): prompt relay, permission forwarding (`usePipePermissionForward`), mute sync, heartbeats with dead-slave cleanup, `/pipes` picker. `src/hooks/usePipeIpc.ts:1-55`, `usePipeRouter.ts`.
- **Background dream-time memory consolidation** — `/dream` fires as a forked cache-safe subagent when a cheapest-first gate passes (time since last consolidation → new-session count → cross-process lock), rewriting the memory directory in the background. `src/services/autoDream/autoDream.ts:1-40`.
- **Inline-script persist loop for workflow iteration** — an inline Workflow script is auto-persisted to `<runs>/<runId>/script.js` so the model can edit and resubmit via `scriptPath` + `resumeFromRunId` without resending the script. `packages/workflow-engine/src/tool/persistInline.ts:22-38`, `tool/WorkflowTool.ts:124-136`.

## Feature catalog

### Workflow engine (packages/workflow-engine + src/workflow)

- **Script model** — script = body of `new AsyncFunction('agent','parallel','pipeline','phase','log','workflow','args','budget','Date','Math', body)`; `export const meta = {name, description, whenToUse, phases}` extracted by brace-matched scan + parameter-less `Function` eval that rejects any identifier reference. `engine/script.ts:28-104,145-229`.
- **agent() execution path** — schema compiled up front (config error ≠ transient failure); journal hit returns cached result (re-validated against schema); else acquire semaphore → re-check budget inside critical section → honor pending skip action → resolve adapter from registry → run with onProgress + per-agent AbortController registration → one automatic retry on dead/throw (abort never retried) → append journal entry `{key, seq, result}`. `engine/hooks.ts:59-263`.
- **Result taxonomy** — `ok | skipped | dead` where `dead` carries a `reason` (`no-structured-output | invalid-structured-output | runagent-threw | worktree-failed | unknown`) + detail for log aggregation; `parallel`/`pipeline` swallow item errors to `null` (with warn log) but rethrow `WorkflowAbortedError` so a kill is never persisted as success. `src/types.ts:43-82`, `engine/hooks.ts:265-320`.
- **Structured output at the engine boundary** — Ajv-compiled (WeakMap-cached) JSON Schema validation on every adapter result; invalid → `dead(invalid-structured-output)`. `engine/structuredOutput.ts:5-44`, `engine/hooks.ts:352-370`.
- **Budget + concurrency** — `Budget` charges only ok output tokens, `assertCanSpend()` under the semaphore; `Semaphore` transfers permits directly to waiters and removes aborted waiters without consuming permits; caps: default concurrency 3 (prompt enforces asking the user to raise it), hard cap 16, 1000 agents/run, 4096 items/call. `engine/budget.ts`, `engine/concurrency.ts:10-73`, `src/constants.ts:28-42`, `tool/WorkflowTool.ts:46`.
- **Sub-workflows** — `workflow(name|scriptPath)` shares the parent's semaphore/budget/journal/agentIdSeq, depth capped at 1. `engine/runWorkflow.ts:82-101`, `engine/hooks.ts:334-343`.
- **Multi-backend agent adapters** — `AgentAdapterRegistry` routes by agentType / model prefix / custom predicate to adapters declaring capabilities (structuredOutput/tools/stream); `claudeCodeBackend` delegates to the real core `runAgent` with live-session tool pool, per-agent worktree isolation (fail-closed: worktree creation failure → `dead(worktree-failed)`, never silent shared-cwd), AsyncLocalStorage cwd override, and signal→AbortController bridging so kill reaches in-flight fetches. `src/agentAdapter.ts:58-165`, `src/workflow/backends/claudeCodeBackend.ts:58-143,168-280`.
- **Robust JSON extraction** — structured output parsed from fenced blocks first, then brace-balanced `{...}` scan (string-literal/escape aware), objects only, no syntax repair by design. `src/workflow/backends/claudeCodeBackend.ts:58-143`.
- **Host service + UI** — process-singleton `WorkflowService` (launch/kill/killAgent/shutdown/listRuns/getRunAsync), state.json run persistence hydrated 20-at-a-time, completion notifications; `/workflows` three-region panel (tabs / phase sidebar / agent list) with Tab/arrow focus, `x` kill, `r` resume, auto-exit on terminal transition, live agent_progress (token/tool counts). `src/workflow/service.ts:19-77`, `src/workflow/panel/WorkflowsPanel.tsx:18-72`.
- **Safety guards** — `scriptPath` resolve + `containsPath` containment check, workflow-name sanitization with a second `containsPath` guard in the resolver, args defensively un-stringified. `tool/WorkflowTool.ts:215-261`, `engine/namedWorkflows.ts:17-36`.

Design note: orchestration determinism is bought with three cheap mechanisms — content-addressed call keys, an append-only journal read in call order, and sandboxes around the only two nondeterministic globals; everything else (backends, storage, UI) is a port, so the same engine runs in tests with mock adapters unchanged.

### Model provider (@ant/model-provider + src/services/api)

- **DI hooks instead of imports** — `ModelProviderHooks` (logEvent, reportCost, getFeatureFlag, addNotification, OAuth info…) and `ClientFactories` are registered by the app at init; the package never imports app code. `packages/@ant/model-provider/src/hooks/types.ts:10-48`, `client/index.ts:10-27`.
- **OpenAI-family conversion suite** — messages, tools, toolChoice, usage normalization (`prompt−cached−cacheWrite → input`, cached→cache_read, cacheWrite→cache_creation) plus the stream adapter; shared by OpenAI and Grok providers. `src/shared/openai*.ts`, `src/index.ts:57-73`.
- **Gemini adapter** — messages/tools/toolChoice conversion + `adaptGeminiStreamToAnthropic` + thought-signature field handling. `src/providers/gemini/*`, `src/index.ts:26-40`.
- **ChatGPT OAuth + Responses API** — 361-line ChatGPT auth flow and a 506-line Responses-API stream adapter layered under the same Anthropic event surface. `src/services/api/openai/chatgptAuth.ts`, `responsesAdapter.ts`.
- **Provider registry with compat matrix** — `~/.claude/providers.json` (zod-validated: id/kind/baseUrl/apiKeyEnv/defaultModel/compatRule) where compatRule ∈ {cerebras, groq, deepseek, strict-openai, permissive} selects a CompatProfile; `/provider use` computes pure env-var exports without mutating process.env. `src/services/providerRegistry/types.ts:7-57`, `switcher.ts:33-60`.
- **Provider usage/balance store** — quota-header buckets and balance per provider with a subscribe/snapshot store for statusline. `src/services/providerUsage/store.ts:10-40`.
- **sideQuery** — parallel non-main-loop LLM calls (classifier, goal audit, summarizers) routed through the same multi-provider stack with Langfuse tracing wrappers. `src/utils/sideQuery.ts:1-60`.

Design note: one internal wire format + per-provider adapters at the SDK-event level (not the SDK-client level) means every downstream feature — cache accounting, thinking blocks, tool_use pairing — works identically on every provider.

### Context management & compaction (src/services/compact)

- **Auto-compact thresholds** — effective window = model window (optionally clamped by env) minus 20k reserved summary output (p99.99 measured); 13k autocompact buffer, 15k/turn tool-result growth estimate, and a consecutive-failure circuit breaker for irrecoverable `prompt_too_long`. `autoCompact.ts:47-99`.
- **API-round grouping** — compaction groups at assistant-message-id boundaries (one group per API round), valid even for single-user-turn SDK/eval sessions; dangling tool_use after truncation is repaired downstream at API time rather than pinning the boundary gate shut. `grouping.ts:26-63`.
- **microCompact** — client-side clearing of old read/search/shell tool results to `[Old tool result content cleared]` with an 8-tool allowlist, image-size cap, and time-based triggering config. `microCompact.ts:40-61`.
- **cachedMicrocompact** — for Claude 4.x: register tool_use ids, at 10 accumulated / keep-5 recent emit `cache_edits` blocks pinned to user-message positions so deletion happens server-side without prefix rewrite. `cachedMicrocompact.ts:11-70`.
- **apiMicrocompact** — request-level `context_edit` strategies (`clear_tool_uses_20250919`, trigger 180k input, target keep-last-40k) letting the API evict. `apiMicrocompact.ts:16-46`.
- **Session-memory compaction + post-compact cleanup** — separate compaction path for local memory stores and cleanup pass after compact. `sessionMemoryCompact.ts`, `postCompactCleanup.ts`.
- **Reactive compact + warning state** — threshold warnings with suppression state. `reactiveCompact.ts`, `compactWarningState.ts`.

Design note: order every context-shrinking strategy by prompt-cache damage and only accept a prefix rewrite when the cache is already dead (TTL expired) or the alternative is a hard failure.

### Permissions (src/utils/permissions + components/permissions)

- **Layered pipeline** — 1507-line `permissions.ts` evaluates deny/ask/allow rules, tool-owned `checkPermissions`, acceptEdits fast paths, sandbox eligibility, and safety-check asks in sequence. `permissions.ts:1131-1172`.
- **Rule model & persistence** — `PermissionUpdate` extract/apply/persist with destination support and read-rule suggestions; bash prompt: rules (classifier-produced natural-language command descriptions). `PermissionUpdate.ts:30-349`, `bashClassifier.ts:3-36`.
- **Auto-mode transcript classifier** — LLM side-query over the transcript with allow/deny prompt descriptions, last-request caching in bootstrap state, ant/internal vs external prompt templates, growthbook-gated. `yoloClassifier.ts:52-70`.
- **Shadowed-rule detection, dangerous patterns, explainer** — detect rules shadowed by broader ones; `dangerousPatterns.ts`; `permissionExplainer.ts` powers `PermissionDecisionDebugInfo` UI. `shadowedRuleDetection.ts`, `src/components/permissions/PermissionDecisionDebugInfo.tsx`.
- **Per-tool permission UIs** — ~20 specialized request components (Bash, FileEdit, WebFetch, Sandbox, ComputerUse, Workflow permission request, worker badges). `src/workflow/WorkflowPermissionRequest.tsx`, `src/components/permissions/`.

Design note: permissions are a pipeline of independent decision sources (rules → tool checks → classifier → sandbox eligibility) each returning allow/ask/deny with an explainable reason, which is what makes the debug-info UI and the classifier composable rather than competing.

### Agent loop, tools & sessions

- **60 builtin tools in @claude-code-best/builtin-tools** — incl. Task* suite, Enter/ExitPlanModeV2 + VerifyPlanExecution, Team*, Cron*, Enter/ExitWorktree, LSP, Sleep, SendMessage, Skill, LocalMemoryRecall, VaultHttpFetch; assembled in `src/tools.ts` with feature flags. `CLAUDE.md` Tool System section, `src/constants/tools.ts`.
- **Subagent guardrails** — `ALL_AGENT_DISALLOWED_TOOLS` blocks workflow recursion, plan tools, AskUserQuestion, and keeps local-memory/vault tools main-thread-only via a two-layer gate. `src/constants/tools.ts:53-70`.
- **Background sessions & daemon** — `--bg` fast path and `ps/logs/attach/kill` mapped to a daemon supervisor with worker registry. `src/entrypoints/cli.tsx:265-292`, `src/daemon/`.
- **Cron scheduling + template jobs** — CronCreate/Delete/List tools; `new/list/reply` template job commands. `packages/builtin-tools/.../ScheduleCronTool/`, `src/jobs/templates.ts`.
- **Worktree isolation for agents** — `createAgentWorktree`/`hasWorktreeChanges`/`removeAgentWorktree` + stale-worktree cleanup regex contract. `src/utils/worktree.ts` (used at `claudeCodeBackend.ts:168-216`).
- **Skills system** — bundled skills, `.claude/skills` loading, MCP-sourced skills, TF-IDF skill search with query extraction shared by tool prefetch. `src/skills/`, `src/services/skillSearch/`.
- **Channels** — MCP servers push external messages (Feishu/Slack/Discord/WeChat) into the session via allowlist + permission checks. `src/services/mcp/channelAllowlist.ts`, `channelNotification.ts`.

Design note: a tool count that outgrows the context window is solved by making discovery itself a tool — index the catalog (TF-IDF), expose search + execute, and gate sensitive tools out of subagents by name at assembly time.

### Memory

- **memdir memory system** — memory scan, age classification, relevance search, shape telemetry, team-memory paths/prompts. `src/memdir/`.
- **autoDream consolidation** — forked cache-safe subagent rewrites memories behind a time/count/lock gate. `src/services/autoDream/autoDream.ts:1-40`.
- **Multi-store local SessionMemory** — `~/.claude/local-memory/<store>/<key>.md` markdown KV with atomic rename writes, plus session-memory compaction. `src/services/SessionMemory/multiStore.ts:1-24`.
- **extractMemories + awaySummary** — post-turn memory extraction; summarize what happened while the user was away. `src/services/extractMemories/`, `src/services/awaySummary.ts`.

Design note: treat memory as a periodically re-consolidated artifact (background subagent + lock) rather than an append-only log, so recall quality stays flat as history grows.

### CLI / TUI / integrations

- **Forked Ink framework** — `packages/@ant/ink` with legacy-console full-redraw fallback for pre-ConPTY Windows. `packages/@ant/ink/src/core/legacyConsole.ts`.
- **Effort panel & ultracode** — effort levels wiring the workflow playbook injection. `src/components/EffortPanel/`, `src/utils/effort.ts`.
- **ACP protocol support** — AcpAgent + bridge + acp-link WebSocket proxy for Zed/Cursor, with a unified `createAcpCanUseTool` permission pipeline and plan visualization. `src/services/acp/`, `packages/acp-link/`.
- **Remote control server + artifacts hosting** — self-hosted web control panel (React 19 + Radix) and an independent Cloudflare Worker + R2 service that publishes HTML artifacts to 7d/30d expiring public URLs. `packages/remote-control-server/`, `packages/cloud-artifacts/`.
- **Voice mode** — push-to-talk STT (incl. doubao) with keyword wake. `src/services/voice*.ts`.
- **Poor mode** — disables memory extraction / prompt suggestions / verification agents to cut parallel requests. `src/commands/poor/poorMode.ts`.
- **Langfuse observability** — traces, child spans, LLM observations, dataset conversion built into query + sideQuery paths. `src/services/langfuse/`.

Design note: every external surface (IDE protocol, browser, phone, chat apps) is bridged as just another client of the same query + permission pipeline, so no feature fork occurs at the core.
