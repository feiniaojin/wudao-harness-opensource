# M12 Parked-Minors Hardening — Design Spec

> Date: 2026-08-14. Status: autonomous (standing directive "继续开发和完善"). Sweeps the actionable "parked (Minor/Important)" findings from every SDD ledger. 12 fixes, 5 tasks.

## A. Security

### A1. run_command env-scrub generalization (M2/M8 parked)
Today only `WUDAO_API_KEY` / `OPENAI_API_KEY` are scrubbed. Generalize: delete every child-env var whose name
- starts with `WUDAO_` or `OPENAI_`, or
- ends with one of `API_KEY`, `TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIALS` (case-insensitive).

Keep everything else (PATH, HOME, …) so commands keep working. Note (documented limitation, unchanged): the model can still `cat .env` — file-level protection is out of scope for v1.

### A2. write_file new-file symlink escape (M2 parked, Important)
`resolveWorkspacePath` realpaths the **candidate**, but a not-yet-existing file under a **symlinked intermediate directory** skips the guard entirely (candidate doesn't exist → lexical check only… which passes since the symlink name is inside the root). Fix: walk the candidate's path components from the workspace root downward; `realpath` each **existing** prefix and verify containment at each step. A symlink component resolving outside the root → `{ok:false, error:"path escapes workspace (symlink?): …"}`. Final non-existent tail components join onto the last verified real prefix.

### A3. Non-interactive approval must not hang (M8 parked)
One-shot CLI `askApprove` and the REPL `canUseTool` ask-path: when `stdin.isTTY !== true`, print `🔑 non-interactive input — denying ${toolName}` and return deny (fail-closed). No hang on EOF.

## B. Session integrity

### B1. Message-shape validation on load (M5 parked)
`createJsonlSessionStore.load` today `JSON.parse`s and unchecked-casts each line. Add exported `isValidAgentMessage(m: unknown): boolean` in core (role ∈ {user, assistant, tool}; `content` is a string; assistant may carry `toolCalls?: {id, name, input}[]`; tool messages carry `toolCallId: string`). `load` skips lines failing validation (same as corrupt JSON today).

### B2. Orphaned tool_call repair on resume (M4 parked edge)
A tool result produced AND microcompact-stubbed within the same run is persisted nowhere → on `--resume` an assistant `toolCalls` entry can lack its `tool` result, which the OpenAI wire format rejects. Add exported `repairOrphanedToolCalls(messages: AgentMessage[]): AgentMessage[]` in core: walk the list; for each assistant message with `toolCalls`, any call whose id has no following `tool` message (id match) gets a synthetic tool message injected immediately after the assistant message: `{role:"tool", toolCallId: id, content:"[session resumed: previous tool result unavailable]"}`. Idempotent. The CLI calls it on every session load (one-shot and resume paths).

### B3. Summary-marker false positive (M4 parked)
`selectMessagesToPersist`'s `content.startsWith(SUMMARY_MARKER)` / `COMPACTION_STUB_PREFIX` checks also match an assistant message that merely quotes the marker. Tighten both to `role === "user"` messages (markers are always persisted as user-role messages).

## C. CLI polish

### C1. REPL SIGINT + header (M10 parked)
- At REPL start print a header: `wudao v0.1.0 · model: <config.model> · mode: <auto|read-only|ask> · /help for commands`.
- SIGINT during an in-flight turn: the handler calls `gen.return()` on the loop generator, ending the `for await` cleanly; print `⚠️ interrupted`. SIGINT at the prompt (no turn in flight) exits the REPL.
- On a thrown turn, push a synthetic assistant message `"(error: <message>)"` so the history never contains two consecutive user messages.

### C2. `--log-level=` equals form (logging parked)
`parseLogLevel` accepts `--log-level=error|info|debug` (same precedence as the space form); `stripLogFlags` drops `--log-level=*` and `--resume=*` forms too.

### C3. Misc core polish
- `matchesType`: a `number` parameter now also requires `Number.isFinite(value)` (rejects NaN/Infinity).
- `grep` tool sorts matches (path asc, then line asc) so output is deterministic across readdir order.

## Out of scope
REPL session persistence (in-memory only today) — folded into the upcoming Ink-TUI milestone. `.env` file-read protection, sandboxing, streaming cosmetic issues, 24k-cap mid-line slicing.
