# M15 AbortSignal 全链路 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single AbortSignal travels from the UI (Esc/Ctrl+C) through the loop into provider fetches and tool executions — abort settles in milliseconds even when a network request or tool is hung; aborted runs leave consistent session state.

**Architecture:** Additive optional `signal` on `ModelInput` and `LoopOptions`; loop checks at every await boundary and races tool execution; providers pass the signal to `fetch` and normalize `AbortError`; TUI/REPL switch from `gen.return()`-only to `AbortController.abort()` (+ keep gen.return as belt-and-braces).

**Tech Stack:** unchanged (TS strict/ESM, pnpm, vitest; no new deps).

## Global Constraints

- Existing 250 tests stay green; `createScriptedModel` unchanged (signal is optional everywhere — absent signal = today's behavior).
- `Terminal.reason === "aborted"` already exists in core types — USE it, don't add new states.
- TS strict `noUncheckedIndexedAccess`; `import type`; no new deps; abort errors must NOT be swallowed into "completed" terminals.
- Commit discipline: stage ONLY explicitly listed files — NEVER `git add -A` (untracked personal files in repo root).
- Abort semantics (binding): abort during a model call → the call rejects with AbortError → loop catches ONLY AbortError-name errors → returns `{reason:"aborted"}` immediately (no further turns, no partial assistant message pushed to state.messages). Abort between turns/tools → checked before the next model call / before the next tool batch; same terminal. Tool race-abort → that tool's result is `{content:"[aborted]", isError:false}` recorded ONLY if the run continues (when the loop is also aborting, skip recording entirely and return aborted).

---

### Task 1 (core): signal plumbing through the loop + tools

**Files:**
- Modify: `packages/core/src/model-client.ts` (ModelInput), `packages/core/src/loop.ts`
- Test: extend `packages/core/tests/loop.test.ts`

**Interfaces (produces):**
- `ModelInput` gains `readonly signal?: AbortSignal`.
- `LoopOptions` gains `signal?: AbortSignal`.

**Steps:**
- [ ] TDD 1: model call aborted → `aborted` terminal. Scripted model whose `generate` awaits a never-resolving promise that rejects on `signal.abort` (`new Promise((_,rej) => sig.addEventListener("abort", () => rej(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }))))`). Drive `runAgentLoop` with `{signal}`; abort after a tick; drain; assert Terminal `{reason:"aborted"}` and `state.messages` ends with the user message (no assistant appended).
- [ ] TDD 2: abort between tool batches. Scripted model: turn 1 returns a tool call; the tool's execute hangs until abort… NO — tool race: execute never resolves; signal aborts mid-tool. Assert terminal aborted arrives promptly (`< 100ms` after abort) and the hung tool's result was NOT appended.
- [ ] TDD 3: no-signal regression — the whole existing loop suite passes untouched.
- [ ] Implement: `ModelInput.signal?`; in loop.ts — check `options.signal?.aborted` at loop top / before each model call (return aborted terminal); pass signal into the ModelInput built for `generate`/`stream`; wrap the model-call await in a try/catch that maps `err.name === "AbortError"` → return aborted terminal (rethrow everything else); tool batch: `const aborted = new Promise<never>(...)` raced against each execution via `Promise.race`, listener removed after the batch; before recording results check `signal.aborted` → return aborted terminal without appending.
- [ ] `pnpm --filter ./packages/core test` + `exec tsc --noEmit` green. Commit: `feat(core): AbortSignal plumbing — aborted terminal from model-call and tool-boundary aborts`.

---

### Task 2 (providers): fetch signal + AbortError normalization

**Files:**
- Modify: `packages/providers/src/openai-compatible.ts`
- Test: extend `packages/providers/tests/openai-compatible.test.ts`

**Steps:**
- [ ] TDD: injectable `fetch` (options.fetch already exists) returning a promise that rejects on `signal.abort` with `name:"AbortError"`; call `generate(input with signal)`, abort after a tick; assert rejection with `AbortError` name (NOT wrapped into "provider request failed"). Same for `stream` (abort mid-SSE iteration → generator throws AbortError).
- [ ] Implement: `toOpenAIRequest` unchanged; the fetch call sites pass `signal: input.signal` in the RequestInit; keep error wrapping but rethrow untouched when `err.name === "AbortError"`.
- [ ] Tests green + tsc. Commit: `feat(providers): honor ModelInput.signal in fetch; AbortError passes through unwrapped`.

---

### Task 3 (cli): wire AbortController in TUI/REPL + session consistency + parked label fix

**Files:**
- Modify: `packages/cli/src/tui/use-agent.ts`, `packages/cli/src/tui/app.tsx`, `packages/cli/src/repl.ts`
- Test: extend `packages/cli/tests/use-agent.test.tsx`, `repl.test.ts` (parse-level if that's its pattern — check; behavioral tests go in use-agent)

**Steps:**
- [ ] useAgent: create `AbortController` per run (`abortRef`); pass `signal` via loop options; `interrupt()` → `abortRef.current?.abort()` THEN `void activeGen?.return()` (belt-and-braces). Loop-throw path: when the terminal/throw is an abort (Terminal aborted or AbortError), push synthetic assistant `"(interrupted)"` onto state.messages (alternation stays legal; M12/M14 rule) + notice entry — replaces the current interrupt bookkeeping where applicable. Follow-up queue: unchanged (auto-runs next after an aborted run).
- [ ] app.tsx: Esc / Ctrl+C while busy → `interrupt()` (unchanged key routing; now it actually settles).
- [ ] repl.ts: SIGINT handler calls the same abort path (replace pure `gen.return()`).
- [ ] NOTE: the M14 parked `run_command` signal-label fix moved to M21 (sandbox owns run-command.ts in the parallel branch layout — avoids a merge conflict).
- [ ] TDD: use-agent test — hung scripted model call (never-resolving generate that rejects on abort), `interrupt()`, assert notice + prompt back within a tick; queue continues after abort (existing test may already cover — extend if semantics changed).
- [ ] Full `pnpm build && pnpm test` green. Commit: `feat(cli): Esc/SIGINT abort via AbortController; interrupted-run session consistency; run_command signal label`.

---

### Task 4: README + live smoke + final review

- [ ] README: Interactive TUI section — Esc now interrupts instantly even when the network hangs; architecture note (single AbortSignal end-to-end).
- [ ] Live smoke (pty driver as in M13/M14): start TUI, prompt something long, Esc mid-stream → prompt back; then a prompt + Esc during a slow tool (e.g. "run `sleep 30`" approved) → prompt back fast; session still usable; `--continue` recalls.
- [ ] Commit `docs: M15 abort — README note`. Whole-branch review → merge.

---

## Final review gate
`pnpm build && pnpm test` green (250+); whole-branch opus review vs master-spec §M15; then finishing-a-development-branch.
