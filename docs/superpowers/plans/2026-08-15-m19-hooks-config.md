# M19 Hooks 配置化 — Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD; commit per task; a whole-branch review follows. Master spec: `docs/superpowers/specs/2026-08-15-m15-m22-master-spec.md` §M19.

**Goal:** `.wudao/settings.json` `hooks` 节 → 命令式 AgentHooks;用户不改代码即可拦截/改写。

**Binding decisions:**
- New `packages/cli/src/hooks-config.ts`:
  - Schema: `{"hooks": {"onPromptSubmit": [{"command": "...", "timeoutMs?": 10000}], "onRunStop": [ ... ]}}`. (onRunStart/onPreCompact/onPostCompact are observability-only → v1 skips them in config; scope tight.)
  - Loader: read `.wudao/settings.json` (workspace root); missing/empty → `{}`; malformed JSON → warning + `{}` (never fatal). Only the two hook events above are recognized; unknown keys → warning listing them.
  - Bridge: `buildConfiguredHooks(cfg, logger): AgentHooks | undefined` — for each event, run each command with the event payload as JSON on stdin (`execFile`-style, no shell, cwd=workspaceRoot, scrubbed env — reuse the run_command env-scrub pattern), collect per plan semantics:
    - `onPromptSubmit`: first hook with non-empty trimmed stdout → REWRITE prompt to that stdout (subsequent hooks receive the rewritten prompt); exit ≠ 0 → block: `{block: true, reason: stderr-first-line | "blocked by hook"}` (skip remaining hooks).
    - `onRunStop`: exit ≠ 0 → `{block: true, reason: stderr-first-line}`; all zero → "allow".
    - Timeout (`timeoutMs`, default 10_000) → kill, treat as allow/original + `⚠️ hook '<cmd>' timed out` warning (never block on timeout).
    - Any spawn error (ENOENT etc.) → warning + treat as allow/original (config convenience beats fail-closed here because hooks are user-authored extensions, not security boundaries — document this in README).
- Wire into: one-shot path, REPL, and TUI (`packages/cli/src/index.ts` + `tui/app.tsx` via useAgent's hook seam — check how AgentHooks currently flows; if the CLI paths don't pass hooks today, thread `LoopOptions.hooks` through from the loaded config).
- Ship two documented examples in `docs/hooks-examples.md` (or README section): a profanity/prompt-log hook and a "tests not run — keep going" stop hook (`git diff --quiet || echo "uncommitted changes"` style).

**Tasks:**
1. Loader + bridge TDD (`packages/cli/tests/hooks-config.test.ts`): missing/malformed/unknown-keys; rewrite chain (two hooks, second sees rewritten); block via exit code; timeout → allow+warning; ENOENT → allow+warning. Use tiny fixture shell scripts (`tests/fixtures/*.sh`). Commit `feat(cli): settings.json hooks loader + command bridge`.
2. CLI wiring: pass built hooks into all three entry paths (one-shot/REPL/TUI) — thread `hooks` through `runReal`/`runRepl`/`useAgent`→loop options; TDD: a scripted-model cli-level test where an onRunStop hook forces one continuation (state.messages gains the reason user message); ensure hooks absent → zero behavior change. Commit `feat(cli): configured hooks run in all entry paths`.
3. README + examples + live smoke: document schema/semantics/examples/security note; live smoke: settings.json with a prompt-uppercase hook — one-shot prompt arrives uppercased at the model (verify via --debug transcript). Commit `docs: M19 hooks config`.

**Constraints:** TS strict/ESM, `import type`, no new deps; existing tests stay green; stage only listed files, NEVER `git add -A` (personal untracked files in repo root).
