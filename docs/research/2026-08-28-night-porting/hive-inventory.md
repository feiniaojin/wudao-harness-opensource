# hive feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/hive` (read-only). Python 3.11 runtime ("OpenHive", uv workspace): `core/framework/` (agent_loop, host, tracker, sentinel, skills, tools, pipeline, server), `tools/` (MCP tool servers), `examples/templates/` (11 business-agent templates). ~1080 Python files.

## Highlights — the most distinctive features

- **One loop controls many loops (colony runtime)** — a single `AgentLoop` primitive is both the Queen and every worker; no graph, no edges, no data buffers. `core/framework/host/colony_runtime.py:296`, `docs/architecture/README.md:5-7`.
- **Fire-and-forget clone fan-out (`run_worker`)** — one tool call admits N tasks; up to `max_concurrent_workers` (default 4) run while the rest queue; finished workers' results return to the Queen as `[WORKER_REPORT]` user turns via `SUBAGENT_REPORT` events, so fan-out never blocks the parent loop. `core/framework/tools/queen_lifecycle_tools.py:1337-1410`, `colony_runtime.py:2015,2110`, `docs/architecture/README.md:83-94`.
- **Worker clone contract with grace wind-down** — workers are exact clones with a tighter budget: 3 work + 1 grace iteration restricted to `{report_to_parent, tracker_upsert, task_update}`; per-turn budget 30 (soft checkpoints 30/60, hard 90) plus a lifetime cap of 200 tool calls so a worker can never fan out unboundedly; disk format IS the runtime identity (`worker.json`). `core/framework/agents/queen/worker_definition.py:43-77,79-217,283-342`.
- **Shared SQLite tracker blackboard** — one `tracker.db` per colony: Queen owns schema (`tracker_sql` DDL) and declares worker-writable columns (`tracker_register_writable`); workers `tracker_upsert` rows; Queen validates progress with SELECT-only `tracker_query`; tools without a `ColonyBinding` refuse rather than synthesize a path. `core/framework/tools/tracker_tools.py:105,857-889`, `docs/architecture/README.md:98-107`.
- **Reminder hub (engineered attention)** — `ReminderHub` consults registered `ReminderSource`s at lifecycle points (`SESSION_START`, `POST_TOOL_USE`, `TOOL_BUDGET_CHECKPOINT`, `PRE_/POST_COMPACT`, `STOP`) and temporal points (`IDLE_TICK` background ticker, `STREAM_STALLED`), with placement control (user-message vs tool-result tail) and energize policy. Shipped sources re-surface in-flight workers when the user re-engages (`active_workers_reminder`), snapshot tracker tables and the live fleet at budget checkpoints, and nudge parallelization after a pilot. `core/framework/agent_loop/reminders.py:48-70,352-550`, `agent_loop/{active_workers_reminder,colony_parallel_nudge,colony_worker_snapshot_reminder,idle_nudge,tool_skill_reminders,tracker_snapshot_reminder}.py`.
- **Judge-gated termination with in-context reflexion** — three-level judge: L0 short-circuits (mark_complete, pending tools), L1 custom `JudgeProtocol` (ACCEPT/RETRY/ESCALATE with feedback), L2 implicit (output-key check + optional `success_criteria` LLM quality gate); RETRY feedback is injected as a `[Judge feedback]` user message so the agent self-corrects within the session. `core/framework/agent_loop/internals/judge_pipeline.py:42-145` (levels at :60-64).
- **Park/resume with typed park reasons** — every park site declares a `ParkReason` (ASK_USER, CREDENTIAL_FORM, COLONY_SUGGESTION, TURN_DONE, AWAITING_QUEEN, USER_STOPPED, COLD_INTERRUPTED, LLM_ERROR, EMPTY_RESPONSES, DOOM_LOOP) collapsed into `is_external_wait` / `is_silent_park` / `is_broken` views; cursor persists to disk (injection queue, trigger queue, pause checks all restorable). `core/framework/agent_loop/reminders.py:113-179`, `agent_loop/internals/cursor_persistence.py:49,140,186,291,326`.
- **Sentinel — out-of-band human-in-the-loop** — when a colony queen parks before its goal is done, a cheap one-shot LLM classifier (grounded in goal, open tasks, last message, pending questions, recent tool errors) decides `continue` (push through spurious permission-seeking) vs `needs_human` (escalate over account-bound Slack/Telegram; loop parks, human reply resumes it). `core/framework/sentinel/classifier.py:1-24,218`, `sentinel/manager.py:85,186`, `sentinel/__init__.py:1-9`.
- **Queen Memory v2 + reflection + recall** — scoped markdown memory files (`~/.hive/memories/{global,colonies/<name>,agents/queens/<name>}`, cap 200 files / 4KB each) written by a cooldown-gated reflection agent (short per-turn, long interval, shutdown reflection) and selected per turn by an LLM recall selector that sees only the user query — no vector store. `core/framework/agents/queen/queen_memory_v2.py:1-40`, `reflection_agent.py:600,717,787,831,922`, `recall_selector.py:1-14,38-54`.
- **Playbook convergence spine** — deterministic runner owning no durable state (tracker is truth, so re-running resumes by construction): converge loop, per-lane concurrency semaphores + start-rate gates (`rate_per_min`, reserve-then-sleep so pacing and parallelism compose), retry/backoff, and a `DeadLetter` store with no silent drops. `core/framework/host/playbook/runner.py:1-17,66,78-95,162-174`.
- **Adaptive colony tool budget (censored-sample statistics)** — successful workers define the norm; budget_limited, pinned, and zero-call reports are excluded as censored observations; shrinks use median/p90 with a dispersion guard, raises only via a max-guard on actually-observed successes (monotone, cannot oscillate); in-flight workers are clamped at iteration boundaries. `core/framework/host/colony_runtime.py:926-1048`.
- **Eager/searchable tool tiering (`search_tools`)** — a small eager toolset ships full schemas; the searchable tier appears as one-line manifest entries loaded on demand via a `search_tools` tool; eager list is memoized and byte-identical turn-to-turn for prompt-cache warmth, promotion order persisted for resume. `core/framework/tools/tool_tiers.py:1-46`.

## Feature catalog

### Colony runtime & fan-out

- **ColonyRuntime** — replaces AgentHost + ExecutionManager; owns worker spawn/admission, triggers (cron/interval/webhook), event bus, timers, tool allowlists. `core/framework/host/colony_runtime.py:296`.
- **Admission queue** — `_enqueue_or_admit_worker` honors `max_concurrent_workers`; queued workers start as peers terminate; Queen sees `running_now`/`queued`/`batch_remaining`. `colony_runtime.py:852,1080`, `docs/architecture/README.md:91`.
- **Soft-then-hard timeouts** — `timeout` (default 600s) injects a "report now" nudge into each running worker; derived hard cutoff `max(4x soft, soft+600)` capped 3600s force-stops stragglers with a grace warning. `queen_lifecycle_tools.py:1342-1349,1196-1203`, `colony_runtime.py:2613`.
- **Worker resume** — `resume_worker_ids` re-spawns stopped/timed-out workers from their saved conversation with optional queen `guidance`. `queen_lifecycle_tools.py:1356-1410`, `colony_runtime.py:1852`.
- **Persistent overseer** — `start_overseer` runs a long-lived worker separate from the batch pool. `colony_runtime.py:2272`.
- **Worker monitoring tools** — live fleet inspection for the queen. `core/framework/tools/worker_monitoring_tools.py`.
- **Maturation arc** — Independent (queen does the work) → pilot → fork colony (explicit user confirmation, ends interactive chat) → fan-out mode; `suggest_colony` proposes scaling up. `docs/architecture/README.md:125-132`.
- **Colony portability & scheduling** — export/import a colony as a tarball (`POST /api/colonies/import`); cron triggers fire directly into the owning queen's session. `docs/architecture/README.md:64-68`, `core/framework/server/routes_colonies.py`, `host/triggers.py:32,62,93,155`.

Design note: the Queen is not an orchestrator sitting above workers — she is the same loop with a bigger budget; every harness feature (compaction, park, judges, reminders) is inherited by workers for free.

### Coordination substrates

- **Tracker blackboard** — DDL by queen, writable-column registration, upsert by workers, SELECT-only reads by queen; "what's done / what's left" is always a fresh SQL query, never in-memory state. `tools/tracker_tools.py:857-889`.
- **Task plan** — file-backed durable `task_create/task_update/task_list` that survives session reload; colonies ship template task lists. `core/framework/tasks/`, `docs/architecture/README.md:108-110`.
- **Event bus** — `SUBAGENT_REPORT` carries worker results home; `CLIENT_*` events stream the transcript to the UI; per-stream scoped bus view. `host/event_bus.py`, `colony_runtime.py:261`.
- **Reminder hub** — see Highlights; framework manages model attention across a long high-fan-out session. `agent_loop/reminders.py:352`.
- **Playbook lanes/rate gates** — see Highlights. `host/playbook/runner.py:78-95,162-174`.

Design note: coordination replaced graph edges with four substrates (fan-out tool, tracker, plan, reminders) — no shared data buffer, no message passing between workers.

### Loop reliability

- **Judge pipeline** — see Highlights. `agent_loop/internals/judge_pipeline.py:42-145`.
- **Park/resume cursor** — see Highlights; `COLD_INTERRUPTED` covers a queen parked mid-turn when the runtime died. `internals/cursor_persistence.py:49,140`.
- **Stall/doom detection** — TTFT/inter-event watchdog plus n-gram Jaccard similarity over consecutive responses (all pairs must be similar; one dissimilar response resets). `internals/stall_detector.py:14,35`, `agent_loop/stream_stall.py`.
- **Structure-preserving compaction + pointer/spillover** — every tool result saved to numbered files; conversation keeps pointers; `load_data(filename, offset, limit)` dereferences on demand (never re-spilled); freeform prose spills to `conversation_N.md`; system prompt lists spillover files each turn. `docs/architecture/README.md:152-184`, `agent_loop/internals/compaction.py`.
- **Pre-flight cost guard** — pipeline stage rejects requests whose `estimated_cost` exceeds `max_cost_per_request`. `core/framework/pipeline/stages/cost_guard.py:9-32`.
- **Self-healing JSONL event log** — an append-only log file that reopens itself once on failed write (load-bearing after a real incident where events were silently dropped for a session). `host/event_log.py:15-19,34`.

Design note: reliability lives in the one primitive every agent shares, so a worker gets crash-safe park, compaction, and doom-loop detection without any per-agent wiring.

### Queens, personas & memory

- **13 YAML-backed queen personas** — sales, growth, legal, finance, talent, technology, operations, product strategy, brand & design, content, market research, outbound, lead-gen; traits/background/triggers injected into the system prompt. `core/framework/agents/queen/queen_defaults/*.yaml`, `docs/architecture/README.md:134-136`.
- **CEO-style LLM router** — at session start a lightweight classifier picks the best-matching queen for the request, with a deterministic fallback. `queen_profiles.py:554,585`.
- **Queen Memory v2 / reflection / recall** — see Highlights. `queen_memory_v2.py`, `reflection_agent.py:831,922`, `recall_selector.py`.
- **Tool-gated skill pre-activation** — tool-name prefixes (browser_, terminal_, chart_) auto-inject the matching foundation skill's full body when the tool family is present, sidestepping progressive disclosure for foundational skills while site-specific skills stay catalog-only. `core/framework/skills/tool_gating.py:1-45`.

Design note: queens are identities (persona + scoped memory + learned skills) that persist across sessions, not interchangeable orchestrators.

### Human oversight (Sentinel)

- **Nudge-vs-escalate classifier** — hard blockers decided before the LLM; the classifier only sees the ambiguous middle. `sentinel/classifier.py:1-24,218`.
- **SentinelManager** — per-colony autopilot over Slack/Telegram listeners; escalation queue; suppresses escalation when a UI is attached; local resume cancels pending escalations. `sentinel/manager.py:85,186,195,199`.
- **Cron/webhook triggers with missed-trigger catch-up** — computes missed cron/interval ticks since last fire for long absences. `host/triggers.py:93,155`, `host/webhook_server.py`.

Design note: escalation is out-of-band (chat channel + park), not a node in a graph — the loop parks, a human reply is injected, the loop resumes.

### Tools & skills

- **Eager/searchable tool tiering** — see Highlights; shared verbatim between queen registration and a worker synthetic tool via a small provider protocol. `tools/tool_tiers.py:1-46`.
- **Synthetic tools** — framework-owned `set_output`, `ask_user`, `escalate`, `delegate`, `report_to_parent` built as pure factories; includes malformed-`ask_user` self-healing for XML-ish model families. `agent_loop/internals/synthetic_tools.py:1-10,27`.
- **Tool/skill name-only reminders** — `tool_skill_reminders` lists the available surface by name with load-on-demand instructions instead of baking schemas into the static prompt. `agent_loop/tool_skill_reminders.py`.
- **Tool servers** — standalone MCP servers for files, terminal (rg/glob), charts, memory, browser; README advertises 102 MCP tools. `tools/{files_server,terminal_tools_server,chart_tools_server,memory_tools_server,mcp_server}.py`, `README.md:32`.
- **Browser use** — browser tools per worker with browser reaping on stop. `tools/browser_tools.py`, `colony_runtime.py:2589`.

### Observability

- **Three-level runtime logs** — per-run directories, no shared mutable index; L1 summary (once, at end), L2 details JSONL (per node), L3 tool logs JSONL (per step) for crash-resilient append-on-write. `core/framework/tracker/runtime_log_store.py:1-27`.
- **Content-addressed LLM debug logging** — opt-in JSONL of every LLM turn: `session_header` carries system prompt/tools once; each `turn` records `message_hashes` + hash→body `new_messages` deltas so the reader reassembles full message arrays even after mid-session pruning. `core/framework/tracker/llm_debug_logger.py:1-25`.
- **Timeline viewer** — local web UI over those logs: click any event and inspect the raw request payload sent at that moment (system prompt, full tool schemas, full messages). `scripts/llm_timeline_viewer.py:1-18`.
- **Decision tracker / runtime logger** — structured runtime log schemas. `core/framework/tracker/{decision_tracker,runtime_logger,runtime_log_schemas}.py`.

Design note: debugging an agent means replaying the exact bytes the model saw; content-addressed deltas make that affordable for long sessions.

### Server & product surface

- **FastAPI server** — routes for sessions, tasks, colonies, colony tools/workers, queen tools, credentials, MCP; streamtoken refresh; cloud sync hooks. `core/framework/server/routes_*.py`, `core/framework/cloud_sync_hooks.py`.
- **Multi-entry-point agents** — same agent reachable from chat, cron, webhook. `docs/architecture/multi-entry-point-agents.md`.
- **Business agent templates** — 11 ready templates (deep research, competitive intel, SDR, email inbox, job hunter, vulnerability assessment, local business extractor, twitter news, tech news reporter, meeting scheduler, email reply). `examples/templates/`.

Design note: the colony directory (`colonies/<name>/` with worker.json, tracker.db, plan) is the unit of deployment, portability, and scheduling.

## Patterns worth copying

- **Reports-as-turns** — worker results delivered as user-turn events into the parent's own loop; no shared call stack between parent and children (`docs/architecture/README.md:89-94`).
- **Grace iteration** — a guaranteed wrap-up turn with a restricted toolset so a budget-exhausted worker always reports instead of dying silently (`worker_definition.py:51-56`).
- **Binding-or-refuse** — shared-state tools require an explicit binding object and refuse rather than deriving paths, preventing split-brain state (`tools/tracker_tools.py:105`).
- **Censored-sample budget adaptation** — exclude framework-cut workers from the norm; raise only on observed maxima; monotone floors (`colony_runtime.py:926-1048`).
- **ParkReason taxonomy with view properties** — one enum plus `is_external_wait`/`is_silent_park`/`is_broken` collapses a dozen call sites into three branches (`reminders.py:113-179`).
- **Memoized eager tool list** — return the same list object until something changes so provider prompt caches stay warm (`tools/tool_tiers.py:36-38`).
- **Reserve-then-sleep rate gates** — reserve a slot under a lock, sleep outside it; start-rate and concurrency compose (`playbook/runner.py:78-95`).
- **Content-addressed turn logging** — hash-delta transcripts survive mid-session pruning and enable exact-request replay (`tracker/llm_debug_logger.py:1-25`).
