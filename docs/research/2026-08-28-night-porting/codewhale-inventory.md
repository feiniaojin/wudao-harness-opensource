# codewhale feature inventory (2026-08-28)

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/CodeWhale` (read-only). Rust workspace ("Codewhale", grew out of deepseek-tui): `crates/{cli, config, core, agent, tui, workflow, workflow-js, lane, mcp, execpolicy, secrets, state, protocol, app-server, hooks, telemetry, tools, paths, release, command-contract, build-support}` plus `web/`, `integrations/` (chat bridges), `extensions/vscode`, `telemetry-ingest/` (Cloudflare Worker), `workflows/`, `fleets/`. TUI crate alone is ~815k lines of Rust.

## Highlights — the most distinctive features

- **Fleet roster: identity is not authority** — a public roster member carries only id/name, semantic role, provider/model pin (or inherited route), and roster state; trust, filesystem/network reach, secrets, approvals, sandbox, and tools are Runtime policy applied *after* selection. If the selected member cannot run inside the effective envelope, launch fails closed instead of choosing somebody else. `docs/FLEET.md:44-60,745-771`.
- **Deterministic natural-language member selection** — a caller may name `member:<id>`, `name:<name>`, `role:<scout>`, an exact model id/display name, or `route:<provider>/<model>`; unqualified exact ids win; every other match must identify exactly one member or it is an ambiguity error naming the candidates — never first-match. `docs/FLEET.md:62-78`.
- **Transitive authority clamping ("delegation moves work, never authority")** — eight role postures (worker/scout/planner/reviewer/builder/verifier/consultant/custom) with write/network/shell columns; `ChildAuthority::clamp` intersects every field with the narrower side, deny-lists union, so read-only stays read-only through any delegation chain — a scout's builder child lands read-only with mutating tools denied; pinned by a dedicated test. `docs/SUBAGENTS.md:65-101`, `crates/tui/src/fleet/exact.rs`.
- **Durable fleet ledger with leases, heartbeats, restart recovery** — `.codewhale/fleet.jsonl` ledger; `fleet resume <run-id>` replays it, reconciles in-flight leases whose worker stopped heartbeating (retry within task budget, else fail and escalate per alert policy), and is idempotent-safe after manager exit or laptop sleep. `docs/FLEET.md:33-39,615-636`.
- **Scorer/verifier receipts with failure-source taxonomy** — workers write bounded artifact files and ledger only refs (kind, path, checksum, MIME, size); receipts record `pass/fail/partial/skip/timeout` and failed receipts classify source as `transport`, `task`, or `verifier`; deterministic built-in scorers are `exit_code`, `file_exists`, `regex_match`, `json_path`; plus review receipts (`codewhale review --write-receipt/--check-receipt`) with a diff fingerprint as a local pre-push gate. `docs/FLEET.md:454-463`, `docs/RECEIPTS.md:36-61`.
- **Shared control-plane descriptor contract** — every `(domain, verb)` pair has one typed `OperationDescriptor` (id like `fleet.interrupt`, read-vs-write authority, persistence scope, exact target, idempotent/unsafe retry, surfaces, backend availability) shared byte-identically across slash command, CLI, and hotbar; writes can be fenced `@<lifecycle-seq>`; every invocation returns a `ControlReceipt`; `Known<T>` typed unknowns render `<not_recorded>` instead of blanks; all strings pass `sanitize_line` redaction. `docs/COMMAND_CONTROL_PLANE.md:29-51,74-122`, `crates/lane/src/control.rs:1-44`.
- **Reasoning Router** — a saved reusable *service* (`routers/<name>.toml`), never a Fleet member and never dispatchable: it may choose only the reasoning tier for an already-frozen worker route; its own calls are capped at `off`/`low` and higher values are rejected at parse time rather than silently clamped; receipts record requested vs actually-sent tier per route normalizer. `crates/workflow/src/reasoning_router.rs:1-40`, `docs/FLEET.md:281-327`.
- **Compile-only Workflow JS** — `.workflow.js`/`.ts` source is a JSON-compatible declaration lowered to a typed `WorkflowSpec`; the compiler rejects `import/require/fetch/process/eval/async/await` and file IO; the running VM has no filesystem, shell, network, env, imports, clock, or randomness — only `task/parallel/pipeline/phase/log/budget/args` host calls; real work happens in sub-agents/Fleet under normal policy. `docs/WORKFLOW_AUTHORING.md:21-37,93-98`, `docs/AUTOMATIC_WORKFLOWS.md:112-116`.
- **Per-child worktree isolation + declared write authority** — `worktree: true` creates a fresh git worktree/branch (`codex/agent-<name>-<id>` under `.codewhale-worktrees/`); isolation is not write authority: a writer must also declare `write_authority` plus repo-relative `write_roots`/`exact_files`/`coordination_contracts`, and active overlapping shared claims fail before mutation while isolated worktrees proceed in parallel. `docs/SUBAGENTS.md:175-196`, `docs/AUTOMATIC_WORKFLOWS.md:59-66`.
- **Context forking with prefix-cache byte-identity** — `fork_context: true` keeps the parent prefill/prompt prefix byte-identical, appends a structured `<codewhale:fork_state>` snapshot (including the parent's To-do via `todo_write`), then role instructions and task at the tail — preserving provider prefix-cache reuse while giving the child continuation context; the list is sent once at spawn, never re-sent. `docs/SUBAGENTS.md:121-149`.
- **Typed fleet alerts with env-name-only secrets** — alerting is off by default; routes match typed event classes (`stale`, `restart_exhausted`, `needs_human`, `budget_exceeded`, `verifier_failed`, `run_completed`); adapter config stores environment variable names, never values; ledger entries store only audit labels; `fleet alert-dry-run` prints a redacted payload without sending. `docs/FLEET.md:546-611`.
- **Native FTS5 memory with `#` composer prefix** — opt-in Markdown store (`global/` + per-repo `workspace/<hash-of-git-origin>/`) with a rebuildable SQLite FTS5 index; three capture paths: `# ` composer line (intercepted, no turn fires), `/memory native …` commands, and an auto-approved `remember` tool; injected block is bounded (32 entries / 12k chars) and wrapped as untrusted user data. `docs/MEMORY.md:8-17,40-63,66-93,129-153`.

## Feature catalog

### Fleet & delegation

- **Roster files** — `fleets/<name>.toml` (schema `fleet`, revision 2) freezes each member's id, role, provider, model into the durable run before a Workflow starts; models cannot replace identity at runtime. `docs/FLEET.md:247-302`.
- **`/fleet setup` wizard** — progressive one-choice-at-a-time authoring (role → model from any configured provider → destination: project `.codewhale/agents/<role>.toml` vs personal → review); header always shows the exact file to be written; optional model-assisted drafting (`m`) behind an explicit preview-before-save gate. `docs/FLEET.md:109-196`.
- **Task specs** — typed JSON/TOML with instructions, worker role/capabilities, workspace roots, input_files, budget, timeout, retry_policy, expected_artifacts, scorer, tags. `docs/FLEET.md:415-463`.
- **Depth budget** — children inherit the full agent surface including `agent` itself; `agent` is filtered out only when depth is spent (default 3, hard ceiling opt-in 8). `docs/SUBAGENTS.md:28-36`.
- **Delegation briefs** — structured parent brief (`QUESTION/SCOPE/ALREADY_KNOWN/EFFORT/STOP_CONDITION/OUTPUT`) plus `dependencies`/`acceptance` arrays instead of loose paragraphs. `docs/SUBAGENTS.md:198-241`.
- **Detached children** — cancelling the parent turn stops the parent wait path but does not kill already-opened child runs; exhausted retry budget returns a checkpoint + continuation handle. `docs/SUBAGENTS.md:19-26,38-39`.
- **Manager-agent runbook + skill** — classify worker failure (transient/task/verifier/needs-human), choose one typed action, draft escalations rather than sending; mirrored as the bundled `fleet-manager` skill. `docs/FLEET.md:638-697`.

Design note: Fleet answers exactly two questions — who is in the roster and which member did this request name — and refuses to become a policy engine.

### Durable runs & control plane

- **Ledger + status surfaces** — `fleet status/inspect/logs/artifacts/interrupt/restart/resume/stop` CLI and `/fleet` slash commands over one ledger; same-verb parity on both surfaces. `docs/FLEET.md:80-107,613-636`.
- **SSH host adapters** — local child processes (stdin closed, bounded logs, minimal inherited env) or explicit SSH workers (`BatchMode=yes`, env via `SendEnv`, secret-like env names rejected from allowlists); host choice is Runtime placement, not identity. `docs/FLEET.md:699-743`.
- **Control-plane contract** — see Highlights; includes read-only availability probing so a status verb never creates a ledger as a side effect. `docs/COMMAND_CONTROL_PLANE.md:53-66`, `crates/lane/src/control.rs`.
- **Lane crate** — lanes are one running Workflow instance each, with their own registry and worktree support; a Lane is re-created, not restarted (verb table says so). `crates/lane/src/{registry,runtime,worktree}.rs`, `docs/COMMAND_CONTROL_PLANE.md:43-51`.
- **Runtime receipts (protocol note)** — planned read-only turn export with event-sequence lineage, tool-call/result matching, side-effect boundary counts, and explicit `claim_ceiling`; conservative builder rules. `docs/RECEIPTS.md:81-157`.

### Workflow orchestration

- **Node vocabulary** — `agent`, `branch`, `sequence`, `reduce`, `teacher_review`, `loop_until`, `cond`, `expand` over typed IR; agent nodes may select a named Fleet profile. `docs/WORKFLOW_AUTHORING.md:65-90`.
- **Population limits** — 1,000 workers per run, 16 live at once (rest queue on the concurrency gate), IR nesting ≤5, bounded loops (`max_iterations`) and bounded `expand` (`max_children` + template); limits distinguish population from instantaneous concurrency. `docs/FLEET.md:382-398`, `docs/WORKFLOW_AUTHORING.md:116-140`.
- **Soft-auto workflows** — ordinary messages can trigger Workflow for broad/staged work; tells the user first; `request_user_input` modal for 1-2 decisive facts; read-only plans may auto-start while writes surface an approval card (goal, children, capabilities, budget). `docs/AUTOMATIC_WORKFLOWS.md:17-57`.
- **Review-first launch & free control** — `/workflow <objective>` proposes without executing; `/workflow confirm` launches the reviewed draft; `/workflow status|cancel` answered from the journal with zero model turns; `/workflows` dashboard with run rows, detail pane, cancel key. `docs/AUTOMATIC_WORKFLOWS.md:74-99`.
- **Experimental search** — provider-neutral `WorkflowSearchSpec` freezes objective, baseline, requested/resolved model, evidence, evaluator hash, gates, scoring, budgets, write scope, rounds before candidate admission; best-of-N starter generates 2-16 independent worktree candidates with cache-stable shared instructions and read-only review. `docs/WORKFLOW_AUTHORING.md:142-150`, `crates/workflow/src/experimental_search.rs`, `workflows/operate_best_of_n.workflow.js`.
- **Workflow replay** — `crates/workflow/src/replay.rs`; checked-in examples include parallel scout, staged fix, read audit, best-of-N, stopship. `workflows/*.workflow.js`, `fleets/stopship.toml`.

Design note: Workflow owns order, Fleet owns who, Runtime owns authority — a workflow script can select and monitor Fleet members but is never a second executor.

### Modes, permissions & sandbox

- **Three TUI modes × three postures** — Plan/Work/Operate (Tab) with Ask/Auto-Review/Full Access (Shift-Tab); Plan centrally refuses mutation/shell at the runtime level while tool names stay visible; Operate prefers background workers but changes scheduling emphasis, not authority. `docs/MODES.md:3-52`.
- **OS sandbox with honest reporting** — macOS Seatbelt via runtime probe, opt-in Linux bubblewrap (`--unshare-all`, ro-binds, writable roots) — CodeWhale reports `macos-seatbelt`, `linux-bwrap`, or `none`; source-only sandbox modules are explicitly not advertised. `docs/SANDBOX.md:13-20`.
- **Execpolicy crate** — approval modes, bash arity checks, shell expansion analysis in a dedicated crate. `crates/execpolicy/src/{approval_mode,bash_arity,shell_expand}.rs`.
- **Secrets crate** — OS keyring-backed account sessions shared by CLI/TUI/Runtime (`codewhale-cloud` service), file store as automatic fallback. `crates/secrets/src/account.rs:1-30`.
- **Authorization order** — documented exact policy stack: approval mode, repository law, managed policy, sandbox, trust. `docs/AUTHORIZATION_ORDER.md`.

### Context & memory

- **KV-cache prefix contract** — the system prompt + tool catalog are a session-pinned cache prefix; any new context contributor must state its KV effect (frozen prefix vs append-only history); never splice a volatile fact into the prefix. `AGENTS.md` ("Current contracts"), `docs/CACHE.md`.
- **Native memory** — see Highlights. `docs/MEMORY.md`, `crates/tui/src/native_memory.rs`.
- **`/preview-request`** — typed, redacted manifest of the request the next turn *would* send (never sends); sections are exact-or-typed-absent with reasons (`auto-route-unresolved-until-next-prompt`, `mcp-state-not-snapshottable`, `runtime-transforms-before-send`, ...); `base-prompt` is a human-only disclosure mode. `docs/PREVIEW_REQUEST.md:1-70`.
- **Single turn loop guard** — exactly one turn loop (`Engine::run_turn`) with a test that fails if a second is added. `AGENTS.md`, `crates/core/tests/single_turn_loop.rs`.

### Model routing

- **Per-turn auto routing** — `--model auto` chooses a concrete model + thinking level per turn; not a TUI mode. `docs/MODEL_LAB.md:25-26`.
- **Fin fast path** — the thinking-off flash model is reserved for routing, summaries, cheap checks, child calls, wakeup verification, binary-completion checks. `docs/MODEL_LAB.md:27-30`.
- **Model Lab roadmap** — open-model workbench (discovery, evals, routing, serving, export); implemented pieces marked honestly, planned pieces labeled roadmap. `docs/MODEL_LAB.md`.

### Surfaces & integrations

- **Local web client** — `codewhale web` serves a dependency-free embedded browser client over the Runtime API; loopback-only, cannot disable auth; one-time short-lived bootstrap capability exchanged for an HttpOnly session cookie. `docs/WEB.md:1-50`.
- **Voice charter, Blue Stage, glyphs** — a written instrument-like voice ("saved/reloaded/verified/failed only when that event happened"); default visual grammar; semantic glyph registry with ASCII fallbacks. `docs/VOICE.md`.
- **Motion contract** — central motion policy (Full/Reduced/Still); provider SSE deltas are input, never animation timing; a `StreamDisplayClock` coalesces; includes an honesty note that catch-up is staged, not live. `docs/MOTION_CONTRACT.md`.
- **Hooks** — TUI lifecycle shell hooks with env-var context + JSON stdin, three of which can steer what happens next; explicit scope table of which surfaces fire them. `docs/HOOKS.md:21-33`, `crates/hooks/`.
- **Chat bridges & editor** — telegram, feishu, wecom, weixin bridges on bridge-core; VS Code extension. `integrations/`, `extensions/vscode/`.
- **App-server** — Runtime API plus a provider-neutral `/v1/chat/completions` pass-through (chat-completions-wire providers only, streaming rejected). `crates/app-server/src/chat_completions.rs:1-10`.
- **Telemetry** — typed local telemetry plus an optional Cloudflare Worker ingest (`telemetry-ingest/`). `docs/TELEMETRY.md`, `telemetry-ingest/`.
- **Plugins & skills** — plugin bundles with Claude-plugin compatibility; skills doc + registry. `docs/PLUGINS.md`, `docs/PLUGIN_BUNDLES.md`, `docs/CLAUDE_PLUGIN_COMPAT.md`, `docs/SKILLS.md`.

Design note: every operator-visible claim is receipt-driven — "no surface advertises what it cannot do" and typed unknowns beat plausible defaults everywhere.

## Patterns worth copying

- **Identity selects, policy clamps, fail closed** — member resolution considers only identity fields; authority is applied after and may only narrow (`docs/FLEET.md:745-771`).
- **Fenced writes** — `@<lifecycle-seq>` on control verbs turns lost-update races into typed `conflict` receipts (`docs/COMMAND_CONTROL_PLANE.md:74-84`).
- **`Known<T>` unknowns** — `not_recorded` / `not_applicable` / `redacted` instead of blank or guessed values in every DTO (`docs/COMMAND_CONTROL_PLANE.md:96-109`).
- **Parse-time rejection over silent clamping** — a Router asking for `high` errors rather than quietly running `off` (`crates/workflow/src/reasoning_router.rs:19-24`).
- **Compile-only scripting** — familiar syntax as a declaration format lowered to validated IR, never a second execution runtime (`docs/WORKFLOW_AUTHORING.md:93-98`).
- **Checksummed artifact refs** — workers write bounded files, the ledger stores only kind/path/checksum/MIME/size (`docs/FLEET.md:454-458`).
- **Env-name-only adapter config** — alert/webhook configs name environment variables; values resolve at send time and ledger entries keep audit labels only (`docs/FLEET.md:559-563`).
- **Sectioned request previews** — a dry-run manifest that is exact where it can be and typed-absent where production would diverge (`docs/PREVIEW_REQUEST.md:50-70`).
