# hermes-agent feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/hermes-agent` (read-only). Nous Research's "self-improving" Python agent: `agent/` runtime (loop, compaction, delegation, review forks), `gateway/` multi-platform messaging daemon, `cron/` scheduler, `tools/` (~180 tool modules), `hermes_cli/`, `plugins/`, `ui-tui/`+`tui_gateway/` (React/Ink TUI), `acp_adapter/`, SQLite state (`hermes_state*.py`), evals/datagen (`batch_runner.py`, `trajectory_compressor.py`).

## Highlights — the most distinctive features

- **Programmatic Tool Calling (PTC)** — the model writes a Python script that calls Hermes tools via RPC; a generated `hermes_tools.py` stub routes calls over a local Unix-domain socket, or over request/response *files* for remote backends (Docker/SSH/Modal/Daytona), so multi-step pipelines collapse into one turn and intermediate tool results never enter the context window. `tools/code_execution_tool.py:1-24`.
- **Multi-credential pool with status-aware failover** — persistent per-provider pool of API keys (`PooledCredential`) that rotates on exhaustion with a cooldown state machine keyed by HTTP status (short 401 cooldown, transient-vs-billing 403 discrimination, sole-key fast recovery, provider `reset_at` override). `agent/credential_pool.py:1`, `:194`, `:318-360`, `:650` (`class CredentialPool`).
- **Self-improvement loop: background review + curator + skill ledger** — after each turn a forked `AIAgent` replays the snapshot with a memory/skill-only tool whitelist and writes improvements (`agent/background_review.py:1-13`); an inactivity-triggered curator auto-transitions skill lifecycle (stale → archive, never delete) and can pin/consolidate/patch (`agent/curator.py:1-19`, lifecycle walk `:306`); every mutation by any actor is append-logged to a JSONL ledger with sha256 content-addressed blobs and single-edit rollback (`tools/skill_ledger.py:1-16`), with a ContextVar distinguishing agent-created vs user-owned skills (`tools/skill_provenance.py:1-10`).
- **Turn-end verification guard + project verify recipes** — policy-only module turns a passive edit ledger into a bounded follow-up when the model tries to finish right after editing code without fresh evidence, suppressing nudges for prose-only extensions (`agent/verification_stop.py:1-7`, `:22-46`); recipe detection infers bootstrap/build/test/start commands per ecosystem, boots the app, probes an HTTP readiness loop, then tears down (`agent/verify/recipes.py:1-18`, `agent/verify/runner.py:1-11`, user-editable `.hermes/environment.json` at `agent/verify/environment.py:1-8`).
- **Mixture-of-Agents turns** — `/moa` marks one turn MoA-enabled; reference models fan out in parallel via the auxiliary client (`_run_references_parallel`), outputs pass a PII privacy filter (email/phone patterns deliberately separate from the central secret redactor) before being rendered or injected into the aggregator prompt. `agent/moa_loop.py:1-45`, `:480`, `:795`.
- **Cron with consent-first suggestions and typed blueprints** — one job engine (`cron/jobs.py`, tick loop `cron/scheduler.py:1-10`); *suggestions* from catalog/skill-blueprints/usage-analysis/integrations never auto-create jobs, acceptance is explicit, dismissals latch by stable `dedup_key` (`cron/suggestions.py:1-24`); blueprints are one slot-schema rendered as a GUI form, a pre-filled slash command, or an agent seed prompt (`cron/blueprint_catalog.py:1-16`).
- **Gateway durability layer** — durable delivery-obligation ledger around every final response (pending/attempting/delivered checkpoints, dead-process sweep, honest at-least-once with a visible "recovered" marker, `gateway/delivery_ledger.py:1-30`); per-session turn lease serializing [load → run → flush] against routing-key aliasing with generation-scoped release (`gateway/turn_lease.py:1-24`); restart-loop circuit breaker (`gateway/restart_loop_guard.py:1-16`); notify-once stall policy off a shared activity contract (`gateway/session_stall.py:1-14`).
- **Pluggable memory providers + auxiliary-client router** — nine bundled memory backends (mem0, Honcho, supermemory, hindsight, holographic, byterover, openviking, retaindb) discovered from four sources with bundled-wins precedence (`plugins/memory/__init__.py:1-27`), each declaring a config schema generically rendered by desktop/API (`plugins/memory/config_schema.py:1-5`); one resolution chain (main model → OpenRouter free-only guard → Portal → custom endpoint → …) serves all side-task LLM calls so they never touch the main prompt cache (`agent/auxiliary_client.py:1-22`).
- **Pluggable context engines** — compaction is an ABC (`should_compress`/`compress`/optional tools like `lcm_grep`) replaceable via config `context.engine` or `plugins/context_engine/`, defaulting to the built-in compressor. `agent/context_engine.py:1-20`.
- **Seven execution backends behind one terminal tool** — local, Docker, SSH, Singularity, Modal, Daytona, Vercel Sandbox (`tools/terminal_tool.py:1-20`, `tools/environments/`), with a process registry giving background tasks output buffering, blocking wait, kill, and JSON-checkpoint crash recovery (`tools/process_registry.py:1-12`).
- **SQLite state store with CJK-aware FTS5** — WAL-mode SessionDB with session-source tagging and compression-lineage `parent_session_id` chains (`hermes_state.py:1-16`, `class SessionDB` at `:3594`); FTS5 + trigram search mixins (`hermes_state_search.py:1-9`, `hermes_state_common.py:326-330`) plus a native `fts5_cjk` tokenizer (unicode61 + CJK bigrams, Lucene CJKAnalyzer semantics) so 1–2 char Chinese/Japanese/Korean queries stop falling through to LIKE scans. `native/fts5_cjk/README.md:1-8`.
- **Research/eval pipeline** — parallel batch runner with checkpointed resume and per-run tool-usage stats (`batch_runner.py:1-11`); trajectory compressor that protects first/last turns and replaces only the needed middle span with one summary message to fit training token budgets (`trajectory_compressor.py:1-15`); probability-weighted toolset distributions for datagen (`toolset_distributions.py:1-10`).

## Feature catalog

### Agent loop, guards, budgets

- **Extracted conversation loop** — the ~3,900-line `run_conversation` body (model call, tool dispatch, retries, fallbacks, compression, post-turn hooks) lives in its own module and patches through a `_ra()` forwarder. `agent/conversation_loop.py:1-15`.
- **ESTOP sentinel** — `hermes pause` writes `$HERMES_HOME/ESTOP`; cron, kanban dispatcher, and new gateway turns all check it with a single `os.stat`; pause-new-work only, in-flight turns never killed, corrupt file still counts as engaged (fail-safe). `agent/estop.py:1-19`.
- **Iteration budgets** — thread-safe consume/refund counter per agent instance; parent cap 500, each subagent cap 50. `agent/iteration_budget.py:1-20`.
- **Repetition guard** — detects repetition-dominated fragments (60+ char verbatim repeats covering a majority) *before* the truncated-response "continue" nudge is stitched, aborting with a user-facing error instead of a 31-message flood. `agent/repetition_guard.py:1-17`.
- **Reasoning-summary boundary repair** — reconstructs part boundaries for providers that stream reasoning as per-summary-part deltas without `summary_index`. `agent/reasoning_summaries.py:1-16`.
- **Per-thread interrupt signaling** — thread-scoped interrupt registry so interrupting one session never kills another session's tools in the multi-agent gateway process; tools just call `is_interrupted()`. `tools/interrupt.py:1-17`.
- **DaemonThreadPoolExecutor** — daemon workers that skip `_threads_queues` registration so one wedged worker can never block interpreter exit. `tools/daemon_pool.py:1-18`.
- **Turn summary line** — pure observer over `tool.completed` events tallyies "edited 2 files +18 -3 · ran 3 commands · 12.4s". `agent/turn_summary.py:1-20`.

Design note: every guard is a small policy-only module with an explicit incident number in its docstring; the loop stays in one place and guards compose around it as pure checks.

### Context, compaction, prompt cache

- **Context-engine ABC** — see Highlights; engines own compression decisions, may expose their own tools, and get usage data via `update_from_response()`. `agent/context_engine.py:1-20`.
- **Builder-declared cache boundaries** — skill/webhook/cron builders register the exact byte where their static scaffold ends so the cache planner splits the breakpoint there instead of heuristically re-parsing markers out of message text. `agent/prompt_cache_boundary.py:1-12`.
- **Rotation-stable cache scope** — `prompt_cache_key` derives from the root of the compression lineage (physical session ids rotate mid-conversation), deliberately a different resolver than the attribution root. `agent/prompt_cache_scope.py:1-16`.
- **Live context breakdown** — estimates the next request's composition (system tiers, tool schemas, history) with the same char/4 heuristic as compression thresholds so UI numbers match decisions. `agent/context_breakdown.py:1-8`.

Design note: the two cache modules encode a hard rule worth copying — cache identity is *logical* (lineage root), never physical (current session id), and the two resolvers must never be "deduplicated".

### Tools, execution, security

- **Toolset composition** — named toolsets with dependency-aware resolution, custom toolsets, plugin/registry aliases; `TOOLSETS` registry at `toolsets.py:107`, resolution at `:769`. Schema-surface control for subagents via `bundle_non_core_tools` (`:728`).
- **Terminal backends + process registry** — see Highlights; background work always runs *through* the environment interface, never on the host unless `TERMINAL_ENV=local`. `tools/terminal_tool.py:1-20`, `tools/process_registry.py:1-12`, `tools/environments/{docker,ssh,modal,daytona,singularity,vercel_sandbox}.py`.
- **Checkpoint manager** — transparent per-turn snapshots into one shared shadow-git store (objects deduped across projects), invisible to the LLM, with rollback. `tools/checkpoint_manager.py:1-24`.
- **OSV malware gate for MCP packages** — before `npx/uvx` launches an MCP server, queries OSV for MAL-* advisories (CVEs ignored), fail-open on network error. `tools/osv_check.py:1-9`.
- **Tirith pre-exec scanner** — external binary verdict (0/1/2 = allow/block/warn) on command content threats (homograph URLs, pipe-to-interpreter, terminal injection); auto-installs with SHA-256 + optional cosign provenance. `tools/tirith_security.py:1-10`.
- **Shadow-git worktree isolation for subagents** — opt-in per-child git worktree off the parent's HEAD so parallel children never contend. `tools/subagent_worktree.py:1-18`.

Design note: security checks are externalized processes with exit-code contracts and fail-open/fail-closed choices documented per check — no in-process policy rewriting.

### Delegation and multi-agent

- **Async delegation registry** — `delegate_task(background=true)` returns a handle immediately; completions land on the shared `process_registry.completion_queue` and are forged as *new idle turns* (never spliced mid-turn), preserving role alternation and the prompt cache. `tools/async_delegation.py:1-25`.
- **Plugin-safe subagent lifecycle API** — immutable contracts (not `AIAgent` objects) for plugins supervising child sessions. `agent/subagent_lifecycle.py:1-8`.
- **Kanban kernel + swarm topology** — dispatcher spawns workers from a SQLite kanban board (`gateway/kanban_watchers.py:29-61`, auto-decompose caps per tick); swarm helper writes a plan → parallel specialists → verifier → synthesizer graph into existing kanban rows with JSON comments as the blackboard — no second scheduler. `hermes_cli/kanban_swarm.py:1-14`; model-facing kanban tools justified in `tools/kanban_tools.py:1-24`.
- **Persistent goals loop** — a goal persists in `state_meta`; after each turn an auxiliary-model judge asks "satisfied?", continuations are plain appended user messages (no prompt mutation), judge failures fail-open, real user messages preempt. `hermes_cli/goals.py:1-16`.
- **Self-paced `/loop`** — recurring in-session wakeups; fixed-interval or self-paced mode whose backoff is driven by a *local digest comparison* of the agent's replies (zero extra LLM cost), `LOOP_COMPLETE` self-termination. `hermes_cli/loops.py:1-18`.

Design note: every cross-agent channel funnels through the completion-queue rail or the kanban DB — there is exactly one drain loop and one task store, and both CLI and gateway inherit them.

### Gateway (messaging platform daemon)

- **Platforms** — Telegram/Discord/Slack/WhatsApp/Signal/Email plus Weixin, QQ, Yuanbao, BlueBubbles, MS Graph webhooks (`gateway/platforms/`); a generic `RelayAdapter` fronts any connector via a `CapabilityDescriptor` handshake so the gateway has zero per-platform code (`gateway/relay/adapter.py:1-16`).
- **Durability layer** — delivery ledger, turn lease, restart-loop guard, stall policy (see Highlights); plus scale-to-zero: gateway self-suspends the Fly machine only after an idle predicate and a dormant quiesce, closing the mid-job suspend race (`gateway/scale_to_zero.py:1-24`).
- **Pairing codes** — OWASP/NIST-grounded DM pairing: 8-char unambiguous alphabet, 1h expiry, per-platform pending caps, rate limit, lockout, 0600 files, codes never logged. `gateway/pairing.py:1-15`.
- **Session mirroring** — outbound sends append a delivery-mirror record to the target session transcript so the receiving agent has context; works from CLI, cron, and gateway. `gateway/mirror.py:1-9`.

Design note: the gateway treats "a final response that was generated but not ACK-delivered" as a first-class durable obligation with explicit ambiguity semantics — the pattern generalizes to any UI backend.

### Persistence, search, insights

- **SessionDB** — WAL SQLite, session source tagging, compression-triggered session splitting via `parent_session_id` chains; listing/export/import split into mixins. `hermes_state.py:1-16` (`:3594`), `hermes_state_portability.py:1-9`.
- **FTS5 + trigram + CJK search** — `hermes_state_search.py:1-9`, `hermes_state_common.py:326-330`, `native/fts5_cjk/README.md:1-8`.
- **Insights engine** — 30-day token/cost/tool/platform breakdowns over the state DB with per-model price estimation. `agent/insights.py:1-14`.
- **Aux-accounting / billing views** — `agent/aux_accounting.py`, `agent/billing_*.py`, `agent/credits_tracker.py`.

### Surfaces

- **React+Ink TUI over JSON-RPC** — TypeScript owns the screen, Python owns sessions/tools/model calls; newline-delimited JSON-RPC over stdio with stderr captured to a ring buffer, never written to the terminal. `ui-tui/README.md:1-26`, `tui_gateway/server.py`.
- **ACP adapter** — Agent Client Protocol server (Zed/editor embedding) with its own permissions and edit-approval mapping. `acp_adapter/` (`server.py`, `permissions.py`, `edit_approval.py`).
- **Contextual onboarding hints** — one-time hints at behavior forks (message-while-running, first long tool), tracked in config, never a blocking questionnaire. `agent/onboarding.py:1-9`.
- **Token-free reaction detection** — regex/lexicon "vibe" detection (<3, "good bot") shared by CLI pet, TUI heart, desktop hearts via one callback. `agent/reactions.py:1-10`.

### Research tooling

- **Batch runner / trajectory compressor / toolset distributions** — see Highlights. `batch_runner.py:1-11`, `trajectory_compressor.py:1-15`, `toolset_distributions.py:1-10`, `datagen-config-examples/`.

Design note: training-data generation is a first-class CLI surface in the same repo as the agent, sharing toolsets and trajectory formats — eval and datagen are the same machinery.

## Patterns worth copying

- **Cooldown table keyed by HTTP status with sole-key override** (`credential_pool.py:318-360`) — failover policy as data, not code paths.
- **Completion-events-as-new-idle-turns** (`async_delegation.py:12-25`) — background results re-enter through the normal input path; alternation and cache stay legal for free.
- **Ledger-is-telemetry-never-a-gate** (`skill_ledger.py:16-18`) — audit writes can never block the mutation they describe; one deliberate exception documented.
- **Fail-safe sentinel file** (`estop.py`) — one `os.stat` check, corrupt file still engages the pause.
- **Suppress-the-nudge lists** (`verification_stop.py:22-46`) — an explicit extension allowlist keeps verification guards from pestering on prose edits.
- **Bundled-wins plugin precedence for security-relevant lookups** (`plugins/memory/__init__.py:9-16`) — reverse of the usual later-source-wins, and documented as a breaking change to alter.
- **Local-digest change detection for loops** (`loops.py:12-18`) — self-paced polling with zero marginal LLM cost.
- **Capability-descriptor handshake** (`relay/adapter.py:1-16`) — one generic adapter fronts N platforms; per-platform knowledge lives entirely on the connector side.
- **CJK bigram FTS5 tokenizer** (`native/fts5_cjk/`) — tiny C extension, external-content index, tool rows excluded; the whole fix for short-CJK-query recall.
