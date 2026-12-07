# M13 Ink TUI — Design Spec

> Date: 2026-08-14. Status: autonomous (standing directive). Replaces the readline REPL as the default interactive frontend when stdin/stdout are a TTY.

## Vision

A Claude-Code-class terminal experience for wudao: streamed output with rendered markdown + syntax-highlighted code, inline colored diffs for edits, multi-line input, in-TUI permission prompts, session persistence, and interrupt — built on **Ink 7 + React 19** (deps confined to `packages/cli`; core stays zero-dep).

## Entry & fallback

- `wudao` / `pnpm start` with NO prompt arg and **TTY** stdin+stdout → **TUI**.
- `--no-tui` → the existing readline REPL (kept as fallback; unchanged behavior).
- No prompt arg and NOT a TTY → friendly error suggesting `--no-tui` or a prompt arg.
- One-shot `wudao "<prompt>"` behavior is unchanged (no Ink involvement).
- `--continue` / `--resume <id>` work with the TUI (loaded history renders as collapsed transcript entries).

## Architecture

New module tree in `packages/cli/src/tui/`, all React components Ink-rendered:

```
tui/
├── app.tsx          <WudaoApp>: owns loop lifecycle, event→state mapping, layout
├── history.tsx      <Static> block renderers: user echo, final assistant (rendered markdown),
│                    tool call records (name + arg summary + ok/err), error/interrupt notices
├── live.tsx         dynamic bottom area: reasoning (dim) → streaming answer → spinner(s)
├── markdown.tsx     minimal markdown → Ink <Text> tree: fenced code blocks (cli-highlight),
│                    headings (bold), inline code, bold, lists, blockquotes; plain paragraphs
├── diff.tsx         edit input (old_string/new_string) → colored unified-style hunk
├── input.tsx        multi-line input: Enter submits; "\" + Enter inserts a newline;
│                    renders a `›` prompt with continuation lines indented
├── permission.tsx   🔑 allow <tool>: <summary>? [y/N] inline prompt (y/n/Enter=deny/Esc=deny)
└── useAgent.ts      hook wrapping runAgentLoop: event stream → React state; abort via
                     generator .return(); exposes submit(text), interrupt()
```

**Rendering pipeline (streaming):** deltas accumulate into a plain-text live buffer (cheap re-renders). On turn completion the final assistant message moves into `<Static>` **rendered through the markdown component** — highlighting happens once per completed message, never per delta.

**Diff rendering:** on `tool_call_started` for `edit`, the TUI reads `input.old_string`/`input.new_string` and renders `-` lines (red) / `+` lines (green) with the file path header — immediately visible before/during execution. `write_file` shows the path + a highlighted preview of `input.content` (first N=15 lines + "… k more lines"); diffing against existing file content is out of scope (parked).

**Multi-line input:** the input component keeps `lines: string[]`. Enter on a line ending with `\` pops the backslash and appends an empty continuation line; bare Enter joins lines with `\n` and submits. `/exit` `/clear` `/help` commands keep working (parsed per whole input; `/help` documents the `\`+Enter rule). Up/Down arrows move the cursor between lines (v1: only when input is multi-line).

**Interrupt:** Esc or Ctrl+C while a generation is in flight → `useAgent.interrupt()` (calls the generator's `.return()`), prints `⚠️ interrupted` into history, keeps the session usable. Ctrl+C at the idle prompt exits (second Ctrl+C if a confirm is showing — v1: exit immediately).

**Permission:** the TUI's `canUseTool` ask path renders the inline permission component and resolves a promise with the user's choice. `--auto`/`--read-only` never show it. Non-TTY deny (M12 rule) can't occur inside the TUI by construction.

**Sessions:** the TUI persists every completed run via the existing session store + `selectMessagesToPersist` + summary-marker handling — the readline REPL's in-memory-only gap is closed here. Header line: `wudao vX · model · mode · session <id>`.

**Error isolation:** a thrown turn renders `⚠️ error: …` into history and pushes the M12 synthetic assistant `(error: …)` message; the input stays usable.

## Dependencies (cli only)

`ink@^7`, `react@^19`, `ink-testing-library@^4` (dev), `cli-highlight@^2`. Core/providers untouched.

## Testing

- Pure components (`markdown`, `diff`, `input` reducer, `permission`) unit-tested with `ink-testing-library` `lastFrame()` assertions (ANSI stripped where convenient) + reducer tests.
- `useAgent` + `app` integration: scripted model (existing `createScriptedModel`) drives a full read→answer turn; assert history contains the rendered answer and the tool record.
- Live smoke against DeepSeek (manual, recorded in report): streamed poem, edit diff colors, multi-line input, interrupt, resume.

## Out of scope (parked)

Steering/follow-up queue mid-generation; incremental markdown parse during streaming; `write_file` diff vs existing content; bracketed paste; scrollback pager; themes; mouse support; model switcher.
