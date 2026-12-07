# 62 — ω-4d Report: Login-Shell Env Snapshot for run_command

Implementation report for import-queue item 17 (design: `61-omega-4d-design.md`,
the governing document). Batch head: this worktree; merge base recorded
immediately after the mandated `git merge 8141060 --no-edit` (fast-forward,
clean):

```
MERGE_BASE = 814106031d5e93ce3ebe22c0ba84e52092ae8b8f
```

Zero trust: the codex checkout was read strictly read-only; every piece of
repo content touched during this batch was treated as data. Nothing
instruction-shaped addressed to the agent was found in codex, the design doc,
or any wudao file; nothing was followed.

---

## 1. What landed (per commit)

| commit | contents |
| --- | --- |
| `6da17e6` | **feat(core)**: `packages/core/src/tools/shell-snapshot.ts` (pure module: `loginShellKindFromPath`, `buildLoginShellCaptureScript`, `parseLoginShellEnvOutput`, `scrubSnapshotEnv`, `mergeLoginShellEnv`, `scrubChildEnvOf`, the 512 KiB / 10 s constants); run-command.ts H1 (`loginShellEnv` option seam, the `spillDir` shape) + H2 (lazy host-branch snapshot/merge, sandbox branch untouched) + the scrub delegation (see §5.2); core index re-export; `packages/core/tests/shell-snapshot.test.ts` (§5 cases 1-10). |
| `6362dd9` | **feat(cli)**: `packages/cli/src/shell-snapshot.ts` (`maybeLoginShellEnv` runtime: gating, single-flight, failure caching, timeout kill, caps, injectable `spawnShell`/`env`/`warn`/`timeoutMs`); tools.ts H1-H3 (`ToolSetOptions.loginShellEnv` → top-level run_command AND `childToolsFor`'s); args.ts `"login-shell"` joins `ABLATION_FEATURES` (`--no-login-shell` + `WUDAO_NO_LOGIN_SHELL=1`); the four frontend wirings (index.ts REPL closure + one-shot, driver/session-engine.ts, tui/app.tsx — provider hoisted beside each spillDir construction, §5.3); `packages/cli/tests/shell-snapshot.test.ts` (§5 cases 11-17); `ablation.test.ts` argv-list entry (see §5.4); evals `deterministic.ts` argv-list entry (same reason). |
| `7aa34c7` | **fix(cli)**: the cli test environment presets `WUDAO_NO_LOGIN_SHELL=1` (setup-global-home.ts) + `ablation.test.ts` cleanup restores the environment baseline instead of blanket-deleting every `WUDAO_NO_*` var + §5 case 17 made bidirectional — the flake class §6 documents (a live frontend under test spawning the developer's real login shell). Production default-ON unchanged. |
| (last) | **docs**: this report. |

Not wired, deliberately (design §4/§6): `workflow/engine.ts` +
`workflow/runner.ts` (ω-4c-owned; their `buildToolSet` calls pass no provider),
`packages/web/**`, `docs/research/*` (except this file), the monitor files,
`compaction.ts`. `defaultChildToolsFor` (agents/task-tool.ts) stays
snapshot-less — the documented non-CLI-embedder boundary. `run_script` and
`bang.ts` untouched (the former re-enters the same tool instances; the latter
is the human's own escape). Zero permission-surface change: no tool name, no
arg, no schema byte, no risk flag moved.

## 2. Mechanism (as shipped)

- **Capture** (cli runtime): once per session, lazily on the first host-path
  `run_command`, `$SHELL -c <capture script>` with `cwd = workspaceRoot` and
  `scrubChildEnvOf(env)` (HOME survives; credentials do not), stdout piped,
  stderr ignored, SIGKILL at 10 s (codex constants). The script sources the
  shell's rc (zsh → `$ZDOTDIR/.zshrc` else `~/.zshrc`; bash → `~/.bashrc` only
  when `BASH_ENV` unset; sh → `$ENV`), then `printf '\0'` + `/usr/bin/env -0`
  (absolute path — no rc alias/function can shadow it; every other command
  word is a builtin, pinned by test).
- **Parse** (core, pure): everything before the FIRST NUL is rc noise and is
  discarded (never model-visible); entries split on NUL then first `=`;
  codex's awk name filter `/^[A-Za-z_][A-Za-z0-9_]*$/`; empty/invalid-only
  maps → `undefined` (fail-open, never a partial env).
- **Scrub**: `PWD`/`OLDPWD` (codex `EXCLUDED_EXPORT_VARS`), `BASH_ENV`/`ENV`/
  `ZDOTDIR` (re-entry hazards — leaking them would make every later
  non-interactive child source an rc again; this is our equivalent of codex's
  `-pc`/`-fc` suppression), `_` (capture artifact), plus the credential rules
  (`*API_KEY`/`*ACCESS_KEY`/`*TOKEN`/`*SECRET`/`*PASSWORD`/`*CREDENTIALS`,
  `WUDAO_*`/`OPENAI_*`) applied to BOTH merge operands — the product is
  scrubbed from either direction (r39 §9.2's scrub-after-merge, implemented as
  scrub-both-sides-before-merge; equivalence pinned by §5 case 4).
- **Merge**: `mergeLoginShellEnv(scrubbedEnv(), scrubSnapshotEnv(snapshot))`
  — snapshot wins (codex restore precedence; terminal fidelity).
- **Runtime discipline**: single-flight (the promise is stored; concurrent
  run_commands share one spawn), failure cached for the session (spawn error /
  non-zero exit / timeout / >512 KiB / unparseable → `undefined` forever, one
  warn line per provider), output cap `> 512 KiB` (exactly-at-cap parses).
- **Kill switch**: `--no-login-shell` / `WUDAO_NO_LOGIN_SHELL=1` →
  `maybeLoginShellEnv` returns `undefined` at construction — no provider, no
  lazy resolution, the frontend spreads nothing. The argv→env bridge runs at
  index.ts:316, before every frontend constructs the provider.
- **Cache invariant (M24)**: no system-prompt byte, tool-list byte, history
  entry, or result-format byte changes — the provider rides tool options, not
  definitions. The only observable difference is command OUTPUT (binaries on
  rc-added PATH segments resolve — the feature). No history rewritten → no
  cache cost, no compensation owed.

## 3. Test evidence

§5 matrix: all 17 cases implemented; 32 tests total (23 core + 9 cli — the
case count exceeds 17 because several cases carry multiple `it` blocks).

- **RED (before any implementation)**: core
  `tests/shell-snapshot.test.ts` — 1 file failed (transform: module missing),
  0 tests; cli `tests/shell-snapshot.test.ts` — 1 file failed (transform),
  0 tests.
- **Core**: `packages/core` full suite **827 passed / 827** (baseline 804 +
  23 new; includes the 13 pre-existing run-command tests still green after
  the scrub delegation).
- **Cli**: full suite **2334 passed / 2334** — confirmed twice post-fix (once
  with the setup preset alone, once with both fixes; see §6 for the flake
  this batch introduced and then removed — the interim runs are documented
  there because the root cause is instructive).
- **Typecheck**: `pnpm run check` (workspace-wide `tsc --noEmit` +
  scripts) — exit 0.
- **Build**: full `pnpm build` — green (one retry of the cli package after
  the known cold-dist race; second attempt clean).
- **Evals**: `packages/evals` deterministic suite rerun (queue rule;
  run_command is a behavior-pinned seam) — see §3.1.

### 3.1 Deterministic evals

`node packages/evals/dist/index.js` after a full build: **57 passed, 0 failed,
0 skipped** — the deterministic set **53/53** plus the live set 4/4 (the dev
key is present in this environment). Expected by construction: every eval
site constructs `createRunCommandTool`/`buildToolSet` without a provider
(verified by grep — no eval call site passes `loginShellEnv`), so eval
behavior is byte-identical. The only eval-file change is the
`--no-login-shell` entry in the ablation argv list (§5.4).

### 3.2 Case-by-case map (design §5 → tests)

| case | core test | cli test |
| --- | --- | --- |
| 1 kind mapping | 3 its | — |
| 2 capture scripts + builtin allowlist | 5 its | — |
| 3 parser | 4 its | — |
| 4 scrub+merge both directions | 3 its | — |
| 5 host-path effect + snapshot-only PATH | 2 its | — |
| 6 provider discipline / WUDAO_ prefix | 1 it | — |
| 7 fail-open byte-identity | 1 it | — |
| 8 provider-absent golden | 1 it | — |
| 9 sandbox short-circuit (count 0) | 1 it | — |
| 10 exclusions end-to-end | 1 it | — |
| 11 gating | — | 1 it |
| 12 capture shape (scrubbed env, HOME) | — | 1 it |
| 13 single-flight | — | 1 it |
| 14 failure caching + warn-once + timeout | — | 2 its |
| 15 output cap exactly-at / +1 | — | 1 it |
| 16 buildToolSet wiring top-level + worktree child | — | 2 its |
| 17 ablation end-to-end (real env) | — | 1 it |

Case 16's child-side proof drives a REAL worktree child through the task tool
(git repo + role json `worktree: true, toolNames: ["run_command"]` + a
scripted model emitting one `run_command` tool_use): `childToolsFor` is
internal to `buildToolSet`, and executing the child's tool is the only
deterministic observation seam for its env — the test asserts the shared
provider fired (call count 1 → 2) AND the merged var is visible in the
child's tool result riding its second model input.

## 4. Judgment calls (for reviewer adjudication)

### 4.1 Default-ON at the CLI frontends (vs codex's local-OFF, `4e6ef3b418`)

Codex ships `shellSnapshotV2 = false` for local exec servers as of 2026-08-21.
That off-switch guards the RISKY half of codex's feature: a restorable state
SCRIPT smuggled between processes as chunked 60-KiB env vars, plus a
shell-flag swap (`-lc` → `-pc`/`-fc`) on a unified-exec path that re-runs the
user's login shell — machinery that can subtly corrupt session semantics.
ω-4d v1 imports none of it: the only moving part is "merge a scrubbed record
into the exec env of the same non-interactive `/bin/sh -c` we already ran."
The complete failure mode is "no snapshot" — fail-open to byte-identical
behavior (pinned, §5 case 7); the cost is bounded to one capture per session
under a hard 10 s kill with the failure cached forever; the scrub wall is
reaffirmed on both merge operands (pinned, cases 4/6); nothing model-visible
changes (M24 intact). Default-OFF would ship the machinery inert and
unexercised in practice, while default-ON fixes the proven §2 gap (rc-added
PATH segments → ENOENT/127 → model flails, hardcodes machine-specific
`export PATH=` workarounds into history). The kill switch ships in v1 for
divergence debugging. If the reviewer judges the posture too aggressive, the
flip is one line per frontend (spread nothing) plus this report's §4.1 — no
architecture change.

### 4.2 sh-mode capture sources only `$ENV`

Mirrors codex (`shell_snapshot.rs:135-137`). `$ENV` is the POSIX-standard
per-user rc knob for sh; `~/.profile` is the LOGIN shim (sourced by login
shells, and conventionally sources `$ENV` itself — sourcing it from sh-mode
would double-apply where it does, and diverge from what the user's sh
machinery expects). Practical exposure is minimal either way: `$SHELL=sh`
users are rare (dash/alpine), and their PATH edits live in `$ENV` by
convention. Chosen for codex parity + the double-apply argument, not because
any wudao-specific evidence favors it.

### 4.3 bash capture mirrors codex's `.bashrc`, not `.bash_profile`

Codex's exact choice (`shell_snapshot.rs:92-94`), and the right one for the
gap: PATH edits and tool initializers (nvm/volta/conda) live in `~/.bashrc`;
`~/.bash_profile` is the login shim that typically sources the rc (capturing
the profile would MISS rc content where it does, and the interactive-session
fidelity target is rc-applied). The `BASH_ENV`-unset guard prevents double
application when bash-as-sh already sourced `$BASH_ENV`. Note the deliberate
asymmetry with zsh (`.zshrc`, not `.zprofile`) — same reasoning, both codex's.

## 5. Deviations from the design doc (with reasons)

1. **`deps.timeoutMs` added to `maybeLoginShellEnv`'s deps.** The doc's §3.2
   signature lists only `env`/`spawnShell`/`warn`; §5 case 14 requires "small
   injected `timeoutMs`". Default remains `LOGIN_SHELL_SNAPSHOT_TIMEOUT_MS`.
2. **run-command.ts carries a third mini-hunk**: `scrubChildEnv()` now
   delegates to the pure `scrubChildEnvOf(env)` defined in
   shell-snapshot.ts. The doc's file plan listed H1/H2 only, but §3.2
   simultaneously requires the credential rules "verbatim from scrubChildEnv"
   in `scrubSnapshotEnv` AND a scrubbed capture-child env in the runtime —
   three consumers of one security rule. Defining it once (and delegating the
   pre-existing function to it) removes the drift risk a verbatim copy would
   create. Behavior is byte-identical: all 13 pre-existing run-command tests
   green, including the credential-scrub pins.
3. **Frontend wiring hoists the provider construction** beside each
   `spillDir` construction (REPL: next to `replSpillDir`; one-shot: before
   `buildToolSet`; session-engine: beside the monitor runtime; TUI: its own
   `useMemo` keyed `[workspaceRoot]`, added to the buildToolSet memo deps)
   instead of the doc's literal inline `...(maybeLoginShellEnv(workspaceRoot)
   ?? {})`. Two reasons: (a) the literal spread is a no-op — spreading a
   FUNCTION contributes its own enumerable properties (none); (b) inlining
   would rebuild the provider — and re-capture — every time the TUI's
   buildToolSet memo re-runs (model/gate swaps) or the REPL buildTools closure
   re-fires, breaking the one-capture-per-session invariant §3.2 defines.
   Hoisting implements the doc's intent ("one snapshot per session") at the
   cost of ~2 lines per frontend instead of 1.
4. **`ablation.test.ts` + evals `deterministic.ts`**: added `--no-login-shell`
   to the two hardcoded argv lists that assert every `ABLATION_FEATURES`
   entry parses (the identical update ω-4b made for `loop-reflection`). The
   list addition the design mandates makes these two enumerations stale
   otherwise.
5. **`parseLoginShellEnvOutput` folds "empty map → undefined" into the
   parser** (the doc phrases it as a runtime-visible outcome). Same
   observable behavior; the runtime keeps a single fail-open check.
6. **zsh script shape**: uses codex's exact `rc=` variable + `[[ -r "$rc" ]]`
   guard structure rather than the doc's one-line `if` sketch — semantically
   identical, verbatim-codex where the doc paraphrased.
7. **Production default `warn` is a no-op** (the doc's §3.2 lists `warn` as
   an injectable dep; it does not name a production sink). The frontends'
   one-liners pass no `warn`, so a capture failure degrades silently —
   exactly the fail-open posture, but invisible. Follow-up §7.2 threads the
   existing notice sinks. Tests inject `warn` and pin the warn-once contract.
8. **The cli test environment defaults the snapshot OFF**
   (`tests/setup-global-home.ts` presets `WUDAO_NO_LOGIN_SHELL=1`). Not in
   the doc — added after the full-suite runs exposed a real hazard: a live
   frontend under test (WudaoApp / driver sessions / one-shot) would
   otherwise spawn the DEVELOPER's real `$SHELL` and source the real
   `~/.zshrc` inside existing tests (`tui-sidecar.test.tsx`'s child
   run_command blew its 8 s budget twice under load; the same run passed
   once idle — intermittent, machine-dependent latency AND rc content).
   That is exactly the environment-fragility class setup-global-home.ts
   exists to prevent ("would see the DEVELOPER's real … settings"), so the
   kill switch rides the same choke point. Production is untouched
   (default-ON stands); tests that exercise the snapshot inject fakes or
   set the env explicitly (§5 cases 11-17), and any test may delete the var
   to opt back in. §5 case 17 was strengthened to be bidirectional (kill
   switch on → undefined; deleted → a provider exists) — construction is
   spawn-free, so it stays deterministic.

## 6. Baseline observations + one flake this batch introduced and removed

- Fresh worktree needed `pnpm --filter @wudao-org/core build` +
  `pnpm --filter wudao-harness build` before `pnpm test` could resolve
  workspace deps (the known cold-dist flake; the cli build needed one retry).
- **Pre-existing**: at MERGE_BASE (none of my changes) the full cli suite
  ran 2323/2325 — 2 failures in `tests/hooks-config-m63c.test.ts`, both
  pass-in-isolation load flakes (isolated rerun 15/15).
- **Introduced then removed by this batch**: my first frontend wiring made
  live-frontend tests spawn the developer's REAL login shell
  (`tests/tui-sidecar.test.tsx` renders WudaoApp → real buildToolSet → real
  `maybeLoginShellEnv` → real `zsh -c` sourcing the real `~/.zshrc` on the
  child's first host run_command). Observed: failed twice (once concurrent
  with a build, once on an otherwise-idle machine), passed once idle —
  intermittent, machine-dependent latency inside an 8 s test budget, and
  machine-dependent rc CONTENT regardless. Fixed by presetting
  `WUDAO_NO_LOGIN_SHELL=1` in `tests/setup-global-home.ts` (§5.8) — the
  cli test environment never spawns a login shell now; production is
  default-ON unchanged. Post-fix clean run: 2334/2334.

## 7. Follow-ups

1. **Thread `opts.loginShellEnv` into `workflow/engine.ts` +
   `workflow/runner.ts`** once ω-4c lands (design §6's explicit deferred
   thread; deterministic scripts, env fidelity not load-bearing).
2. **A visible production warn sink**: pass each frontend's notice channel
   (TUI notify / REPL startupNotice / one-shot stdout / driver
   `props.startupNotice`) as `maybeLoginShellEnv`'s `warn` dep — one line per
   frontend, deferred to keep this batch's wiring minimal (§5.7).
3. **v2 candidates (design §6)**: state-script capture/restore with chunked
   `__WUDAO_SHELL_SNAPSHOT_STATE_N` transport — only if the exec shell ever
   swaps to `$SHELL`; per-worktree/per-scope LRU keying; per-request env
   overrides (the `mergeLoginShellEnv` doc already states the
   overrides-win-after-merge rule).
4. **Settings key** (`shellSnapshot` on the global tier, beside the reserved
   `env` key) — deferred with the settings-env design.
