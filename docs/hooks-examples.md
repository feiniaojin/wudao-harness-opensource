# Hooks configuration (`.wudao/settings.json`)

Users can intercept and rewrite agent behavior **without writing TypeScript**: a
`hooks` section in `.wudao/settings.json` maps lifecycle events to shell
commands. Configured hooks run in **all three entry paths** — one-shot
(`wudao "<prompt>"`), the readline REPL (`--no-tui`), and the Ink TUI.

## Schema

```json
{
  "hooks": {
    "onPromptSubmit": [ { "command": "...", "timeoutMs": 10000 } ],
    "onRunStop":     [ { "command": "...", "timeoutMs": 10000 } ]
  }
}
```

- `command` (required): names **one executable + literal arguments** (quote-aware
  tokenization, e.g. `tr 'a-z' 'A-Z'`). There is **no shell**: `||`, `&&`,
  pipes, `$VAR`, and redirects are passed as literal arguments — wrap logic in a
  small script file instead (see examples below).
- `timeoutMs` (optional, default `10000`): the hook is killed at the deadline.

Only `onPromptSubmit` and `onRunStop` are configurable in v1 (the gate hooks).
`onRunStart` / `onPreCompact` / `onPostCompact` are observability-only and
skipped in config — unknown event names and unknown top-level keys produce a
warning and are ignored. A missing, empty, or malformed `settings.json` never
fails the run: you get a warning and no hooks.

## Semantics

Commands run `execFile`-style (no shell) with `cwd` = workspace root and a
**scrubbed environment** (credential-shaped variables — `*API_KEY`,
`*ACCESS_KEY`, `*TOKEN`, `*SECRET`, `*PASSWORD`, `*CREDENTIALS`, `WUDAO_*`,
`OPENAI_*` — are removed, same policy as the `shell` tool).

- **`onPromptSubmit`** — stdin receives the **raw prompt text** (so trivial
  filters like `tr 'a-z' 'A-Z'` work). Hooks run in order; each one receives the
  prompt as (possibly) rewritten by its predecessor:
  - exit `0` with **non-empty trimmed stdout** → the prompt is rewritten to that
    stdout (subsequent hooks see the rewritten value);
  - exit `0` with empty stdout → the prompt passes through unchanged;
  - exit **non-zero** → the prompt is **blocked** with reason = first line of
    stderr (or `"blocked by hook"`); remaining hooks are skipped.
- **`onRunStop`** — stdin receives a JSON summary
  `{"event":"onRunStop","messageCount":N,"lastAssistant":"..."}`. Runs when the
  model produces an answer with no tool calls:
  - any hook exiting **non-zero** → the stop is **blocked** (the agent gets a
    `[stop blocked] <reason>` user message and continues for another turn);
  - all hooks exiting `0` → the stop is allowed.
- **Timeout or spawn failure (ENOENT …)** → warning (`⚠️ hook '<cmd>' timed
  out` / `failed to start`), the hook is skipped, the run continues. Hooks are
  user-authored conveniences, **not security boundaries** — config convenience
  beats fail-closed here, so a broken hook can never wedge your run.

## Examples

Put helper scripts somewhere in the workspace (e.g. `.wudao/hooks/`), make them
executable (`chmod +x`), and reference them from `settings.json`.

### Prompt log (audit every prompt, never change it)

`.wudao/hooks/log-prompt.sh`:
```sh
#!/bin/sh
# stdin = the prompt; append it to an audit log and print nothing
# (empty stdout → the prompt passes through unchanged)
cat >> .wudao/prompt-log.txt
```

```json
{ "hooks": { "onPromptSubmit": [ { "command": ".wudao/hooks/log-prompt.sh" } ] } }
```

### Profanity / banned-topic guard (block the prompt)

`.wudao/hooks/profanity-guard.sh`:
```sh
#!/bin/sh
PROMPT="$(cat)"
if printf '%s' "$PROMPT" | grep -qiE 'badword1|badword2'; then
  echo "prompt contains disallowed words" >&2
  exit 1
fi
# no stdout → prompt unchanged
```

```json
{ "hooks": { "onPromptSubmit": [ { "command": ".wudao/hooks/profanity-guard.sh" } ] } }
```

### Uppercase rewrite (chain demo / sanity smoke)

```json
{ "hooks": { "onPromptSubmit": [ { "command": "tr 'a-z' 'A-Z'" } ] } }
```

The model receives the uppercased prompt (`hello world` → `HELLO WORLD`).

### "Tests not run — keep going" stop hook

Blocks the first stop when the workspace is dirty, forcing the agent to keep
working (it receives `[stop blocked] uncommitted changes …` and continues).

`.wudao/hooks/stop-uncommitted.sh`:
```sh
#!/bin/sh
# stdin = {"event":"onRunStop",...} JSON summary (ignored here)
if ! git diff --quiet; then
  echo "uncommitted changes in the workspace — keep going" >&2
  exit 1
fi
```

```json
{ "hooks": { "onRunStop": [ { "command": ".wudao/hooks/stop-uncommitted.sh", "timeoutMs": 5000 } ] } }
```

## Security note

Hook commands execute with your user privileges in the workspace root. The env
is scrubbed but the scripts themselves are arbitrary code — treat
`.wudao/settings.json` and `.wudao/hooks/` like any other repo code: review them
before running `wudao` in a cloned workspace. Hooks are a **convenience /
policy-light** extension point, not a sandbox: a malicious settings file is game
over the same way a malicious `package.json` script is.
