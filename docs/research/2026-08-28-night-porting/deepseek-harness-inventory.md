# deepseek-harness feature inventory (2026-08-28)

Reference: `/Users/qinyujie/xdev/github/wudao-harness-project/deepseek-harness` (paths below are relative to that root).
Product name: DeepSeek Harness (`dsh`), by DeepSeek AI. TS monorepo on vendored Cordis ("everything is a plugin"). Primary surface is a Web GUI (`dsh web`) plus a headless one-shot profile; CLI (`apps/cli`) is a profile launcher. Docs: `README.md`, `AGENTS.md`, `docs/architecture.md`.

## Highlights — the most distinctive features

1. **Reasoning-first DeepSeek adapter** — `reasoning_content` deltas streamed as first-class `reasoning` blocks (empty first delta does not open a block), CoT passback to the wire on every reasoning-carrying turn, `thinking`+`reasoning_effort` (`off/low/high/max`) resolution, and disjoint cache-read/reasoning token accounting. `packages/llm/llm-deepseek/src/{adapter,translate,serialize}.ts`
2. **"Model-visible ⟺ logged"** — the append-only `SessionEvent` log is the single source of truth; every model request is derived from it (`deriveMessages`), raw `assistant/chunk` events are retained for replay/UI fidelity, and a runtime invariant asserts the equivalence. `packages/core/session/src/{index,surface}.ts`, `docs/architecture.md`
3. **Prefix-cache stability disciplines** — `request/header` epochs (`initial`/`resume`/`change`) are logged only when canonically different; runtime-context snapshots are *replacement* surface nodes, not appends; compaction replays system prompt + tools + shadowed messages verbatim so summarization reuses the provider's warm prefix cache. `packages/core/agent-loop/src/agent.ts:477-489`, `packages/core/agent-loop/src/runtime-context.ts`, `packages/compaction/compaction-basic`
4. **Durable steering inbox** — `next-turn` vs `next-step` inbox targets; `send/steer/followup/inject`; every queue mutation is a normalized `agent/inbox/spliced` session event, so pending steering survives process restart. `packages/core/agent/src/inbox.ts`, `packages/core/agent-loop/src/agent.ts:113-132`
5. **Capability seams** — every subsystem (shell, fs, subprocess, terminal, lsp, web, compaction, spill, subagent, sandbox, workflow, code-runtime…) is split into Service Definition / Service Provider / Consumer, so one provider swap (local → E2B) moves entire tool families. `docs/glossary.md`, `packages/*/README.md`
6. **Code Mode** — the model writes an async TS (or Python) program against a generated tool SDK via one `run_code` tool; nested tool sub-dispatches are logged for reconstruction while only the curated outer result enters model history. `packages/core/tools/src/code-mode.ts`, `packages/code-runtime/code-runtime`
7. **Self-referential runtime modification** — `cordis_inspect/define/run/stop/undefine`: the agent reads the live Cordis registry (generated API catalog) and mounts model-written plugins, host half in a vm sandbox plus an optional browser-UI half. `packages/extensions/tool-cordis/README.md`
8. **Interrupted-stream finalization** — a cancelled stream commits its delivered text/reasoning prefix as an `interrupted` assistant message; aborted tool batches record synthetic error results so replay stays valid. `packages/core/agent-loop/src/agent.ts:354-371`, `packages/core/agent-loop/src/tool-calls.ts`
9. **Continuable subagents + cross-product delegation** — one `ctx.subagents` seam with providers: in-process spawn/fork, dsh-SDK subprocess, ACP, official Claude Code SDK, Codex; continuable children with durable followup/interrupt authority and cold resume. `packages/subagent/*`
10. **Compaction subsystem** — token-meter pressure + provider-overflow recovery, tool-call/result balanced cut boundaries, model-free tool-result pruner, `<compacted-summary>` framing, retry/shrink validation, and a `/compact` command. `packages/compaction/*`
11. **Hook compatibility bridges** — runs a user's existing Claude Code or Codex `hooks.json` on the harness's typed interception points, with a shared wire-protocol library, most-restrictive merge, and durable `hook/*` audit events. `packages/hooks/*`
12. **Snapshot-replay evals** — every model/user-visible behavior change must add a *keyless* snapshot through a real runnable example (ACP/headless transcript replay); `pnpm run test:snapshot` replays against recorded transcripts without an API key. `docs/testing.md`, `AGENTS.md`

## Feature catalog

### Reasoning-model adaptations
- **reasoning_content streaming** — SSE `delta.reasoning_content` opens a `reasoning` block before text (thinking interleaves first); block-end/usage/finish deferred to `[DONE]`; a `stop` finish with zero blocks becomes `EMPTY_RESPONSE`. `packages/llm/llm-deepseek/src/translate.ts:86-185`. *Steal: the "empty first reasoning delta must not open a block" and EMPTY_RESPONSE-on-empty-completion rules.*
- **CoT passback (thinking-block retention/replay)** — assistant history serializes `reasoning_content` back on every reasoning-carrying turn, not just tool-call turns, so gateways can recover the thinking signature; documented against the official thinking-mode guide. `packages/llm/llm-deepseek/src/serialize.ts:198-232`. *Steal: the rationale comment — passback everywhere because "a tool-call-free turn carries nowhere else" to carry it.*
- **reasoning_effort / thinking resolution** — harness effort `off|low|high|max` maps to `thinking:{type:disabled|enabled}` + `reasoning_effort`; deployments with thinking disabled expose an Off-only effort list; `purpose:'session-title'` forces thinking off. `packages/llm/llm-deepseek/src/serialize.ts:69-97`, `adapter.ts:163-175,399-417`.
- **adapterDefaults markers** — the resolved call header marks `reasoningEffort: true` / `maxTokens: true` when the value came from the adapter, so later plugin proposals strip adapter-owned defaults before proposing. `packages/core/session/src/request-header.ts`, `packages/core/agent-loop/src/agent.ts:54-61`. *Steal: distinguishes "user chose" from "adapter defaulted" without a second config channel.*
- **Disjoint token accounting** — DeepSeek `prompt_tokens` includes cache hits; the adapter subtracts to produce disjoint input/cache-read/output/reasoning buckets. `packages/llm/llm-deepseek/src/translate.ts:46-62`.
- **Wire-compat micro-rules** — text-less assistant turns send `""` never `null` (a null bricks every later turn); empty tool output sends `(no output)`. `packages/llm/llm-deepseek/src/serialize.ts:213-231,261-268`.
- **max-tokens keep/drop rule** — a shared decision drops tool-call blocks that cannot be safely executed after truncation, and prunes the replay envelope in step so emitted blocks and replay metadata cannot disagree. `packages/llm/llm/src/assembler.ts:129-158`.
- **replayState envelopes** — assistant messages carry adapter-private lossless replay data; exposed to a target adapter only when it owns both historical and target providers. `docs/subsystems/llm-streaming.md`, `packages/llm/llm/src/message.ts`.
- **Chunk-row batching** — adjacent text/reasoning/tool-call chunk events collapse into one storage row per kind; members are never joined ("token boundaries are data"). `packages/core/session/src/chunk-rows.ts`.
- **Stream idle watchdog** — one fused abort signal covers fetch + body reads; idle timeout maps to `TIMEOUT`, caller abort to `ABORTED`. `packages/llm/llm-deepseek/src/adapter.ts:433-509`.
- **Retry as durable events** — retries open fresh numbered turns over the same durable history; each scheduled retry logs `llm/retry` + `llm/retry-started` events (UI renders `∞` for always-mode). `packages/llm/llm-retry/README.md`.
- **Attribution headers** — `x-deepseek-harness-user-id`, `-session-id`, `-compact: 1` request headers without touching the model-visible body. `packages/llm/llm-deepseek/src/adapter.ts:520-532`.
- **Vision via Files API offload** — request images resolve to reusable DeepSeek file ids with quota/expiry policy; stale-file 400s invalidate mappings and retry once, then fall back to base64; deterministic offload quanta bound request bytes. `packages/llm/llm-deepseek/src/{adapter,file-store,serialize}.ts`.

### Agent loop & steering
- **Turn/step model** — a step is one model request + its tools; a turn is zero-or-more steps; `turn/*`, `step/*`, `user/message`, `assistant/*`, `tool/*` are durable; `agent/pre-step`, `agent/request`, `llm/stream`, `tools/{pre-execute,execute,post-execute}` are waterfalls (must call `next()`); `agent/turn-stopping` is serial. `packages/core/agent-loop/src/agent.ts`, `docs/architecture.md#turn-flow`.
- **steer / followup / inject** — `steer()` lands input at the next step boundary (wakes), `followup()` queues for the next turn (wakes), `inject()` adds context without waking; waking input that cannot join an aborted activity is reclassified to next-turn. `packages/core/agent-loop/src/agent.ts:113-132`. *Steal: three verbs, one inbox, explicit wake semantics.*
- **Durable inbox splices** — pending input is itself event-sourced (`agent/inbox/spliced` with normalized start/deleteCount/inserted), validated against duplicate identities; replay-once projection. `packages/core/agent/src/inbox.ts`.
- **pre-step gate** — `agent/pre-step` listeners may rewrite the claimed batch or reject it; a rejected/empty first claim still closes a durable turn that spent no model call. `packages/core/agent-loop/src/agent.ts:225-330`.
- **Parallel tool scheduling** — exclusive calls form barriers; parallel calls use a bounded rolling pool, reclassified before start; dispatch overlaps while policy/results stay model-ordered; abort records synthetic results for unstarted calls. `packages/core/agent-loop/src/tool-calls.ts`.
- **Phases & maintenance** — idle/maintenance/running phases; `runMaintenance()` runs compaction-style jobs between turns with wake latching. `packages/core/agent-loop/src/agent.ts:38-223`.
- **Loop-hygiene guard** — advisory repeat-call reminder: counts consecutive identical calls (deep-key canonicalized args) and injects escalating reminders at thresholds; excluded tools are transparent to the chain. `packages/guard/repeat-tool-reminder/README.md`.
- **Tool-call timeout policy** — zero-config `tools/execute` wrapper arming `ToolDefinition.timeoutMs` as a cooperative deadline, returning structured `TOOL_TIMEOUT`. `packages/guard/timeout-policy/README.md`.

### Session persistence, resume, fork
- **Event-sourced persistence seam** — persisted unit IS the `SessionEvent`; backends: JSONL and SQLite (monotonic `SCHEMA_VERSION`); `SessionHeader` carries non-replayable metadata (cwd, lineage, seed boundary, delegation depth). `packages/session/session-persistence{,-jsonl,-sqlite}/README.md`.
- **Crash recovery** — a cold load preserves an interrupted final turn and durably closes it with synthetic `tool/result`/`step/end?`/`turn/end {interrupted}` events; only a torn tail fragment is dropped; unknown event types from newer builds refuse the log unless marked `ignorable`. `packages/session/session-persistence/README.md` (`load`).
- **Fork + resume lineage** — `ctx.sessions.fork(source, boundary?, childSessionId?)`; `session/end-seed` marks the durable fork boundary; resumed sessions pin permission knobs at creation rather than re-reading user defaults. `packages/core/session/src/index.ts`, `packages/interaction/permission-presets/README.md`.
- **Checkpoint policy** — lazy `llm/stream` + `tools/execute` wrappers: a model request or tool body runs only after its recorded call events are durable; cancel-during-flush yields `ABORTED_BEFORE_DISPATCH`. `packages/session/session-checkpoint-policy/README.md`.
- **Session projections** — replayable projection units (plan, permissions, tokenUsage, contextPressure…) served to host consumers and pushed to clients; projection cache. `packages/session/session-projection{,-cache}/README.md`.
- **LLM session titles** — title providers (all-prompts / first-prompt / LLM) log the exact dispatchable request (`session/title-llm-request`, `purpose:'session-title'` → thinking disabled). `packages/session/session-title*/README.md`.
- **Session export** — `/export` slash command + header button streaming a ZIP (log, descendants, attachments) via host endpoint. `packages/session-query/session-log-export/README.md`.
- **Session query** — trusted reads, lineage, event relationships, semantic filtering, SQLite full-text search; exposed to the model as a tool. `packages/session-query/{session-query,tool-session-query}/README.md`.

### Context management
- **Compaction engine seam** — `compactIfNeeded` (pressure/overflow triggers), `compactNow` (manual), `compactRegion` (forced span); range is a surface-position span, not a seq interval. `packages/compaction/compaction/README.md`.
- **Basic backend policy** — routed threshold/retain ratios per model, oldest-whole-unit retention with balanced tool cuts, shrink validation with retries, overflow recovery gated on `surface.replaceGeneration` advance, one-shot `llm.stream()` summarization that replays the conversation prefix to reuse the KV cache. `packages/compaction/compaction-basic/README.md`. *Steal: "summarize with the same system prompt + tools + messages so the prefix cache stays warm".*
- **Tool-result pruner** — model-free rewriting of over-budget tool results to bounded head/marker/tail via surface replacement, original event retained. `packages/compaction/compaction-tool-result-pruner/README.md`.
- **Tool-result spill** — oversized final tool output spills to session-scoped files with an opaque branded locator + retrieval hint. `packages/spill/*`.
- **Surface shadowing** — model-visible surface supports `surfaceOp: append | replace(start,end)`; replacements shadow ranges for the model while append-origin events remain the human transcript source. `packages/core/session/src/surface.ts`.
- **Runtime-context snapshots** — dynamic context (approval policy, permission mode…) renders as sourced user messages; unchanged snapshots are not re-emitted; a snapshot whose source was compacted away is explicitly cleared. `packages/core/agent-loop/src/runtime-context.ts`.
- **AGENTS.md loader** — hierarchical workspace instruction chain ($DSH_HOME → project root → cwd) with byte-identical candidate collapse (CLAUDE.md duplicating AGENTS.md renders once), `<system-reminder>` framing, and post-tool-call revalidation/diffing of loaded scopes. `packages/context/agent-instructions/README.md`.
- **Time context** — durable per-step zoned time bound to the browser's request-local zone. `packages/context/time-context/README.md`. **tmux context** — pane identity verified via tty comparison (defends inherited `$TMUX_PANE`). `packages/context/tmux-context/README.md`.
- **Token meter** — replay-aware per-session fold pricing the full request envelope (system prompt, tools, routing, steering) with a fixed heuristic anchored to provider usage when envelopes match. `packages/llm/token-meter/README.md`.

### Tools & capabilities
- **Tool registry + guarded pipeline** — `defineTool` with unified parameter/value schema DSL, typed args, frozen canonical JSON values, `presentationMeta` for replayable card data; pipeline `tools/pre-execute` (allow/deny/ask) → `guard()` (monotonic deny) → `tools/execute` (wrap) → `tools/post-execute` (replace/block) → `tools/result`. `packages/core/tools/README.md`, `docs/cookbook/adding-a-tool.md`.
- **Render intent as design** — every tool declares `generic`/`terminal`/`diff`/`locations` presentation up front; presenters are pure functions of args. `AGENTS.md`, `docs/cookbook/adding-a-tool.md`.
- **Code Mode** (see Highlights) — plus per-language schema flavors kept in one table with SDK renderers so a TS schema can never ship beside a Python SDK. `packages/core/tools/src/code-mode.ts`.
- **Tool presentation row** — presets select `native` / `code` / `both`; under `code`, direct calls to other tools resolve to `UNKNOWN_TOOL`, keeping announced and callable surfaces identical. `packages/core/agent-tool-presentation/README.md`.
- **Filesystem stack** — 4-layer seam (tool / observation policy with read-before-edit + version guards / contract / provider); `fs-sandbox`, `fs-e2b` as alternate providers. `packages/fs/fs/README.md`.
- **Shell stack** — request/spec split (`resolve(request): Spec` explicit defaulting), local + sandboxed executors, background via `ctx.jobs`; pwsh twin on Windows. `packages/shell/*`.
- **Persistent terminals** — owner-scoped PTY sessions, one live send per session, quiescence-fenced disposal. `packages/terminal/terminal/README.md`.
- **LSP tool** — exactly four semantic ops (definition/references/implementation/hover), no JSON-RPC escape hatch. `packages/lsp/lsp/README.md`.
- **Web tools** — search + fetch seam with pluggable providers (Exa, Perplexity, plain HTTP fetch). `packages/web/web/README.md`.
- **Skills** — provider registry layered over scopes (host/preset), model-invocable vs user-invocable flags, filesystem provider + catalog/loader tools. `packages/skill/*`.
- **todo_write** — whole-list replace per call, `todo/write` snapshot events, deployment-chosen parallel-in-progress policy. `packages/todo/tool-todo/README.md`.
- **Background jobs** — generic `ctx.jobs` runtime: ids, owner isolation, reads, cancellation, notices; `job_*` control tools. `packages/jobs/*`.

### Permissions & sandbox
- **Approval seam** — one-shot `allowed-once/rejected/cancelled/unavailable`; missing answerers fail closed; paired `approval/asked`/`approval/decided` audit events; model sees only the tool outcome plus a cache-safe policy snapshot. `packages/interaction/user-approval/README.md`.
- **Permission presets** — named bundles of sandbox mode + approval policy (`workspace-write`+`ask`, `danger-full-access`+`never`); per-session pinning; `custom` is derived-only. `packages/interaction/permission-presets/README.md`.
- **Process confinement seam** — `ctx.sandbox.confine(argv, policy)` returns wrapped argv; backends: bwrap (Linux), Landlock via a native node addon (`native/`), Seatbelt (macOS), Windows ACL restricted token; policy rides the call so two consumers can confine differently at once; fail-closed `SANDBOX_UNAVAILABLE`. `packages/sandbox/*`.
- **ask_user_question** — structured multi-question tool with options, multi-select, `(Recommended)` convention, and `plan-review` presentation intent (UIs may special-case; answer shape identical). `packages/interaction/{tool-ask-user,user-questions}/README.md`.
- **E2B execution world** — fs + subprocess adapters over one shared remote sandbox handle. `packages/e2b/*`.

### Extensibility
- **Everything is a plugin** — Cordis tree composed at boot from profile bundles; `dsh --profile X --dump-config` prints the bootable tree; any row replaceable by a patch layer. `docs/architecture.md`, `packages/boot/app-boot`.
- **Hooks bridges** (see Highlights) — `packages/hooks/*`; durable `hook/invoked`/`hook/result` records, detached-run quiescence drain.
- **Agent presets** — per-session composition from preset `agent.cordis.yml` directories; standing mounts shared across sessions via scope parent chains; personas as shadowable prompt rows (`complete: true` replaces the whole system prompt). `packages/preset/{agent-presets,persona}/README.md`.
- **MCP client** — one plugin instance per server; tools surface as `mcp__<server>__<tool>` on `ctx.tools`. `packages/mcp/mcp-client/README.md`.
- **System prompt assembly** — ordered sections with order bands (−100 identity, 0 persona, 100–199 tool guidance), prompt variables with strict `{{…}}` interpolation that fails loud, explicit `toolOrder` with `<unlisted-tools>` rest entry. `packages/core/system-prompt/README.md`.
- **Typed extension events** — declaration-merged `SessionEventMap` (required-on-read; `ignorable: true` for forward compat) and merge-extensible unions. `AGENTS.md`.
- **Typert** — build-time type-graph generator/loader/runtime registry powering the remote RPC gateway. `packages/typert/*`.

### Subagents & orchestration
- **Subagent seam** (see Highlights) — one-shot `start`, `startContinuable`, `followup`, `interrupt` (durable human-parent or live-ancestor authority), `reportFrom`, tree drains, `listDescendants` without loading children. `packages/subagent/subagent/README.md`.
- **Delegation tool** — `subagent` tool with `run_in_background`, `backgroundMode: one-shot|continuable`, `maxDepth` caps, per-child persona/toolFilter/model. `packages/subagent/tool-subagent/README.md`.
- **Cross-product providers** — `subagent-claude-code` (official Agent SDK, strict result validation), `subagent-codex`, `subagent-acp`, `subagent-dsh-sdk`. `packages/subagent/*`.
- **Workflow engine** — model-written orchestration scripts fan out subagents in a worker-thread engine; `WorkflowRun` never rejects; observe-only events. `packages/workflow/workflow/README.md`.
- **Ralph tool** — fixed fresh-agent loop over the workflow engine: immutable objective, structured handoffs (continue/complete/blocked), workspace-as-memory. `packages/workflow/tool-ralph/README.md`.
- **Agent Teams (experimental)** — Lead/teammate roster, durable peer mailbox, shared task DAG in the Lead session log. `packages/experimental/agent-team/README.md`.
- **Goal domain** — event-sourced same-session objective with compare-and-set revisions, armed activation that is deliberately process-local (resume never auto-continues). `packages/goal/goal/README.md`. *Steal: persistence ≠ activation.*
- **Schedule** — durable reminder tools (`after/at/every`) folded strictly from the session log; timers are disposable projections. `packages/schedule/schedule/README.md`.

### UI / UX (Web GUI)
- ~30 `ui-*` client plugins: conversation, tool call trees with keyed per-tool renderers, workflow-run replay, subagent navigation, background-jobs header, goal/plan surfaces, model selection, permission switcher, settings (general/models/plugins + host Loader inventory), theme, `@file`/`@session` reference completions, skill suggestions, message feedback, user-question cards, agent-preset authoring. `packages/client/README.md`.
- **Slash commands** — plugin-registered lowercase commands dispatched without a model turn; `command/run`/`command/done` log-only lifecycle with `sourceEventSeq` linking richer domain events; image-attachment declarations; unknown slash input rejected rather than prompted. `packages/interaction/commands/README.md`. Shipped: `/compact`, `/plan [message]|off`, `/permissionPresets`, `/export`, `/feedback`.
- **Plan mode** — logged `plan/mode` state, queued mid-turn selections, `exit_plan_mode` with user approval via the question seam, `/plan <msg>` steers the next step. `packages/plan/plan-mode/README.md`.
- **Directory pickers** (native + browse fallback), attachments in composer, HMR for client plugins, i18n locale layer. `packages/host/directory-picker*`, `packages/client/{hmr,locale}`.

### Observability, evals, SDKs
- **Session telemetry seam + OTel backend** — FULL / FEEDBACK_ONLY (replay-redact on feedback events) / local modes; anonymous id file. `packages/session/session-telemetry{,-otel}/README.md`.
- **Per-package runtime invariants** — every package owns an `./invariant` companion that independently folds the log and rejects malformed event relationships. `packages/runtime-diagnostics/invariants`, `packages/AGENTS.md`.
- **Snapshot-replay evals** (see Highlights) — `docs/testing.md`, `vitest.snapshot.config.ts`; e2e self-skips without `DEEPSEEK_API_KEY`.
- **JSON-RPC SDK (TS + Python)** — out-of-process runtime protocol, server plugin, Python client over stdio with bundled runtime binaries. `packages/sdk/*`, `python/README.md`.
- **ACP server** — automation-only Agent Client Protocol over stdio; machine one-shot permission answers. `packages/acp/acp/README.md`.
- **Feedback** — immutable session-level `feedback/record` events + editable per-message sidecar notes. `packages/feedback/*`.
- **Anonymous identity** — random UUID in `$DSH_HOME/.anonymous-user-id`, shared by telemetry/headers. `packages/identity/anonymous-user-id`.

### Other
- **Credentials/authorization seams** — credential *references* (never literal keys in config) resolved per request from env-over-`.env`; endpoint and secret frozen per operation so they can never come from different config generations. `packages/credentials/*`, `packages/llm/llm-deepseek/src/adapter.ts:64-127`. *Steal: "a request can never pair one generation's URL with another generation's secret".*
- **Settings/files/storage/workspace/attachments** — user-settings seam + file provider; non-session storage hub (JSON/SQLite + domain form); durable content-addressed image attachments with normalization. `packages/{settings,storage,workspace,attachment}/*`.
- **Profiles/bundles** — `dsh-base` / `dsh-web-app` / `dsh-headless` patch layers; platform-gated rows via `!!js` in cordis.yml. `packages/bundle/base/README.md`.
- **Bilingual docs discipline** — every README has zh twin + i18n yaml; "Model Experience" (what the model sees / token effect / KV-cache effect) and "Known Limitations" sections are mechanically gated. `docs/AGENTS.md`, `packages/README.md`.

## Patterns worth copying

- **Capability seam tri-role**: Service Definition (types+events only) / Provider / Consumer as three packages; "one role alone is not a seam". Keeps provider swaps total and dependency direction clean.
- **Epoch headers with canonical equality**: log config snapshots only when `headerEquals` fails; fold from any log prefix to reconstruct the exact header any request ran under.
- **adapterDefaults markers** (`true` = adapter-owned) so downstream proposals don't re-pin defaults as if user-chosen.
- **surfaceOp append/replace shadowing**: one log serves both the model-visible surface (replacements shadow ranges → stable prefix) and the human transcript (append-origin events), without a second store.
- **Inbox-as-event-sourced-splices**: pending input is durable, replayable, and cancellable with the same rigor as history.
- **"Explicit resolve(request): Spec" defaulting**: defaults live in one named resolution step at the owning implementation, never hidden `??` inside `run()`.
- **Model Experience README sections**: every package documents what the model sees, token cost, and KV-cache effect — keeps cache thinking front-and-center at design time.
- **Fail-loud everything**: config keys, tool orders, prompt variables, preset tables all throw at load; unknown future events refuse the log rather than silently dropping.
- **Per-package `./invariant` companions**: each package ships an independent fold asserting its owned event relationships — a self-checking event schema.
- **Keyless snapshot gate per PR**: behavior changes must add runnable-example transcripts that replay without API keys; "fix fixtures, not normalizers".
- **Deterministic bounded degradation**: image offload quanta, head/marker/tail pruning, `argumentsPreviewChars` caps — every shrink is idempotent (second pass emits nothing).
- **Agent Notes** (`.agents/notes/`): every non-trivial change ships a decision record; archived notes are frozen; postmortems live in `docs/postmortem/`.
- **Interrupted-stream containment**: aborted streams finalize their prefix and synthesize skipped tool results — cancellation never corrupts replay.
- **Quiescence-as-disposer**: hooks' detached-run drain, terminal disposal awaits process trees, PTY close awaits backends — "dispose must reach quiescence" as a repo-wide defensive pattern (`docs/defensive-patterns.md`).
