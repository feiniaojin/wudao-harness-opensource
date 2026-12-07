# M10 Interactive REPL — Design Spec

> Date: 2026-08-14. Status: approved (user said "go").

## What

When the user runs `pnpm start` (no prompt arg), the CLI enters an **interactive read-eval-print loop**: the user types a prompt, the agent streams its response, the user types another — all within the same session, continuously. Like Claude Code's REPL.

One-shot mode (`pnpm start "prompt"`) is unchanged.

## Key decisions

1. **Zero new deps**: uses Node's built-in `readline/promises`. No Ink/React (too heavy for v1; a polished TUI is v2).
2. **Continuous session**: each prompt appends to the same session; `--resume`/`--continue` preloads history. Compaction + streaming + permissions all work per-prompt.
3. **Slash commands**: `/exit` (or Ctrl+D) quits; `/clear` starts a fresh session; `/help` lists commands.
4. **Prompt indicator**: `wudao> `.
5. **Streaming**: same as one-shot (tokens stream live; tool calls logged at info).
6. **`parseReplCommand`**: pure, testable function that classifies a line (`prompt` / `exit` / `clear` / `help` / `noop`).

## Interfaces

- `ReplCommand = { kind: "prompt"; text: string } | { kind: "exit" } | { kind: "clear" } | { kind: "help" } | { kind: "noop" }`.
- `parseReplCommand(line: string): ReplCommand` — pure.
- `runRepl(options): Promise<void>` — the loop. Options: `{ model; config; store; sessionId; history; level; workspaceRoot; tools; canUseTool; loopOptions }`. (Mirrors the one-shot path's setup; runs the loop per prompt.)

## Deferred (v2)

- Ink/React TUI with scrollback, syntax highlighting, inline diffs.
- Multi-line input (Shift+Enter).
- `/compact`, `/model`, `/agents` commands.
- Command history (up-arrow).
