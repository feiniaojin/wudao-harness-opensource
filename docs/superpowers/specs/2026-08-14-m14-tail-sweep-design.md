# M14 Tail Sweep — Design Spec

> Date: 2026-08-14. Status: autonomous (user: "你把小尾巴都处理完，我再体验"). Clears every remaining parked minor worth fixing across all SDD ledgers.

## Scope (grouped)

### A. Boundary
- **A1 read_file workspace confinement**: `createReadFileTool` gains optional `{ workspaceRoot }`; when provided, the path goes through `resolveWorkspacePath` (same containment as write_file/edit — symlink guards included); escape → error result. CLI passes `workspaceRoot` everywhere it builds tools (one-shot, REPL, TUI, subagents inherit). Without the option (core library/tests) behavior is unchanged — capability vs policy stays with the caller. `.env` inside the workspace remains readable (documented v1 limitation, unchanged).
- TOCTOU between resolve and write: inherent to non-sandboxed v1 — stays documented, not fixed here.

### B. Core polish
- **B1 compacted event magnitude**: `compacted` LoopEvent gains `beforeTokens`/`afterTokens` (estimateTokens already computed in loop.ts); TUI notice renders `♻️ compacted context (12.3k → 4.5k tokens)`.
- **B2 run_command error labels**: `killed` → `[timeout after Ns]`; `ENOENT`-ish spawn failure → clearer message. Cosmetic label only.
- **B3 glob description hint**: mention `**/` matches recursively in the tool description (helps the model).
- **B4 session store mkdir cache**: create the root dir once per store instance, not per append.
- **B5 24k summarizer cap line boundary**: when slicing span text at 24000 chars, back off to the last newline (never slice mid-line).

### C. CLI flag parsing
- **C1 `--log-level` eating a following flag**: if the token after `--log-level` is missing or starts with `--`, ignore (fall through to env/default) instead of treating `--auto` as the level. Same for the value position of `--resume`.
- **C2 stripLogFlags/argValue symmetry**: `stripLogFlags` and the argv scans handle the same forms (`--resume <v>`, `--resume=<v>`); add `--resume` single-dash `-resume` tolerance in the same scan (documented quirk-absorb).

### D. TUI
- **D1 paste/multi-line chunk handling** (input-state.ts): a key `input` containing `\n` splits into lines appended to the buffer (paste works); other control chars are filtered per-char instead of dropping the whole chunk.
- **D2 useAgent unmount cleanup**: mounted-ref guard — on unmount, stop the in-flight generator, ignore later setstates.
- **D3 follow-up queue (steering-lite)**: `submit()` while busy enqueues the text (rendered as dim `⏳ queued: <first line>` in the live area); when the current run completes, the next queued prompt auto-submits. `clear()` also clears the queue. Esc-interrupt ends only the current run (queue continues).
- **D4 fire-and-forget `.catch`**: session-append IIFEs in app.tsx append an error notice on failure instead of unhandled rejection.
- **D5 write_file existing-file diff**: on `tool_call_started` for `write_file`, if the target file exists the TUI reads it and renders `DiffView` (old content → new content); if it doesn't exist, keeps the current "new file" preview. Reading is best-effort (failure → fall back to preview).
- **D6 cosmetics**: dead ternary in input.tsx; redundant fence clause in markdown.tsx parseBlocks; unused React import in markdown.test.tsx; double blank line after `⚠️ interrupted`; notifyRef render-phase write moved into an effect.

### E. Docs
- **E1 README**: known-limitations section updated (read_file now workspace-confined in the CLI; `.env` readability note stays), plus a one-line changelog note that no-arg non-TTY now exits with guidance instead of starting the readline REPL.

## Out of scope
True mid-generation steering (injection into the running loop), sandboxing/TOCTOU, scrollback pager, mouse support.
