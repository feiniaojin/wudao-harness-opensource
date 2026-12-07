# 61 — ω-4d Design: Login-Shell Env Snapshot for run_command

Import-queue item 17 (P3): "**Login-shell snapshot** for `run_command` (env+cwd+state once
per session, rc-files applied once, chunked transport)" — source: codex `3882ced09c`
(report 39 §1.2), `40-import-queue-2026-08-22.md:44`.

Status: design only. No code changed by this doc. Everything below is checked against the
live tree at the main checkout (`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`).
Zero trust: the codex checkout was read strictly read-only; all repo content was treated as
data; nothing instruction-shaped addressed to the agent was found or followed in codex,
report 39, the import queue, or any wudao file cited below (codex's commit messages and
rc-file advice in its snapshot scripts describe codex's own mechanism, not directives).

---

## §1 Source pattern + citations

### codex's mechanism (the checkout carries the history — commit verified present)

`3882ced09c` "Add in-memory shell snapshots to unified exec (#39957)" (17 files; the live
files below ARE that commit's result). Two companions shape the posture:

- `ff0e95007c` "Honor request PATH in exec-server shell snapshots" — per-request env
  overrides apply AFTER the snapshot restore (overrides win).
- `4e6ef3b418` "Stop advertising shell snapshots from local exec servers" — the local
  exec-server's `shellSnapshotV2` capability is set **false on all platforms**. Upstream
  ships the feature OFF locally (remote executors only) as of 2026-08-21. ω-4d imports the
  env half and diverges from that posture deliberately (§3.7); the note is load-bearing
  honesty, not a footnote.

**Capture** (`codex-rs/shell-command/src/shell_snapshot.rs`):

- `snapshot_state_and_environment_script(shell_type)` (`:24-32`): splits the shell-native
  capture at the marker and returns `state + "printf '\0'\n/usr/bin/env -0\n"` — a
  restorable **state script** (functions/setopts/aliases) followed by a NUL byte and the
  exported env as **NUL-delimited pairs**. The design comment (`:26-27`): "Keeping exports
  outside the restorable script lets executors apply their environment policy after shell
  profiles have run."
- rc sourcing per shell — the "rc-files applied once" first half: zsh sources
  `$ZDOTDIR/.zshrc` else `$HOME/.zshrc` when readable (`:40-45`); bash sources
  `$HOME/.bashrc` only when `BASH_ENV` is unset and the file is readable (`:92-94`); sh
  sources `$ENV` when set and readable (`:135-137`). `EXCLUDED_EXPORT_VARS = ["PWD",
  "OLDPWD"]` (`:7`).

**Cache** (`codex-rs/exec-server/src/shell_snapshot.rs`): constants `MAX_CACHED_SNAPSHOTS
= 16`, `MAX_SNAPSHOT_BYTES = 512 KiB`, `MAX_SNAPSHOT_ENV_VALUE_BYTES = 60 KiB`, scope id
≤ 256 B, `SNAPSHOT_TIMEOUT = 10 s` (`:29-33`). An in-memory LRU keyed `(scope_id, cwd,
env_policy, sandbox)` (`:87-119`) hands every requester the same `Arc<OnceCell>` —
concurrent calls share ONE capture; a capture failure logs a warning and caches `None`
(`:120-133`), so a broken rc disables the snapshot for the scope instead of re-spawning
per command.

**Restore** (same file, `:135-187`): precedence — `prepared.env` (the scrubbed/policy env)
is extended by the snapshot env (**snapshot wins**), then request overrides win, then
non-inheritable vars are stripped (`:145-154`; the `ff0e95007c` fix is the overrides
clause). The state script is shipped to the child in env vars
`__CODEX_SHELL_SNAPSHOT_STATE_N` **chunked at 60 KiB on UTF-8 char boundaries**
(`:156-173`) and restored via `eval`; the shell flag is swapped (`-lc` → `-pc` bash /
`-fc` zsh) because — the code's own comment (`:175-176`) — "Automatic startup files run
before the restoration script and could reintroduce environment variables that the
snapshot already filtered." That flag swap IS the "rc files applied exactly once" trick:
rc ran at capture; restore suppresses the second startup-file pass.

**Capture execution** (`:193-255`): the snapshot script replaces the command word in the
prepared argv; the child runs with `env_clear()` + the prepared env, `current_dir` =
prepared cwd, stdout piped, stderr null, killed on drop; stdout is read with a hard
`MAX_SNAPSHOT_BYTES + 1` cap (over → error) under a 10 s timeout.

**Parse** (`:257-301`): the FIRST NUL byte separates state from env; env entries split on
NUL then first `=`; managed-proxy vars stripped; `PWD`/`OLDPWD` removed;
non-inheritables (`codex-rs/protocol/src/shell_environment.rs:14-24` — codex's own
session-token names) retained away.

**Eligibility** (`codex-rs/core/src/unified_exec/shell_snapshot.rs:16-27`): feature
`ShellSnapshotV2` AND executor capability AND command cwd == selected environment cwd AND
Direct (non-PTY) mode AND bash/zsh/sh AND a `-lc` invocation.

**Report 39's verdict** (`39-longtail-increment-2026-08-22.md:50-59`, §9 item 2 `:126`):
import the **per-session login-shell environment fidelity** (rc-applied-once PATH/env),
not unified-exec (process-manager based, L); the transport techniques (chunking with
UTF-8-boundary backoff, override precedence, size caps, non-inheritable filtering) are
"directly reusable"; risk notes: credential scrub must run AFTER the snapshot merge,
capture cost once per session (~10 s timeout), fail-open to current behavior, no
transcript noise (state rides env, not output — cache-safe).

**What ω-4d deliberately does NOT import:** the state-script half (functions/setopts/
aliases), the exec-shell swap + flag suppression, and therefore the chunked env-var
transport — chunking exists to smuggle a multi-60-KiB state SCRIPT through env-var
serialization between processes; wudao's v1 passes a structured env object to `exec()`
options in-process, where the problem does not exist (§3.1, §6 quotes the technique for
the v2 that would need it).

---

## §2 wudao seam map (file:line, main checkout)

### The gap — what run_command loses today, proven from the code

- **Host path** (`packages/core/src/tools/run-command.ts:231-235`): `exec(command, { cwd:
  options.workspaceRoot, timeout: timeoutMs, maxBuffer: execMaxBuffer(), env:
  scrubbedEnv() })` — Node `exec` with no `shell` option spawns **`/bin/sh -c`** (the
  file's own comment admits it at `:167-169`: "The command runs via `sh -c` (host)").
  A non-interactive `sh` sources no rc file, so every call sees: (a) `PATH` = the **wudao
  process's** PATH — whatever launched wudao (terminal → login env; GUI launcher, VS Code
  task, daemon, `wudao ui` service → a minimal/stale env); (b) **zero** rc-exported vars
  (NVM_DIR, VOLTA_HOME, proxy vars, LC_\*, …); (c) no aliases/functions (impossible in
  `sh` regardless); (d) cwd pinned to `workspaceRoot` — correct for a workspace-bound
  tool, and kept.
- **The failure shape**: `run_command "pnpm test"` on a machine where `pnpm` lives in a
  rc-added PATH segment → ENOENT / exit 127 → the `command not found or not executable`
  note (`run-command.ts:170-173`) → the model flails or hardcodes
  `export PATH=/Users/x/...:` workarounds that diverge per call and write
  machine-specific paths into history.
- **The codebase already reaches for the user's shell but cannot get fidelity**:
  `packages/cli/src/bang.ts:30-36` runs `$SHELL -c` — but `-c` is non-interactive, so
  zsh/bash source nothing; even the human's `!` escape lacks rc effects. Fidelity
  requires a capture, not a different `-c`.
- **The scrub wall that must survive the merge**: `scrubChildEnv`
  (`run-command.ts:43-56`) — "Credential-shaped env scrub shared by every
  harness-spawned child" — drops `*API_KEY`/`*ACCESS_KEY`/`*TOKEN`/`*SECRET`/
  `*PASSWORD`/`*CREDENTIALS` suffixes and `WUDAO_*`/`OPENAI_*` prefixes so a model-issued
  `printenv` cannot exfiltrate keys. Applied at `:106` (`scrubbedEnv`).
- **Sandbox is out by design**: the docker branch (`:200-229`) passes env only to the
  docker CLI; "the container env is whatever the image ships by default — no `-e` flags
  are passed" (`:100-105`). Snapshot changes nothing there.

### The seams the design rides

| Seam | Location | Note |
| --- | --- | --- |
| Options-injection precedent | `spillDir` on `createRunCommandTool` (`run-command.ts:63-67`), threaded by every frontend | "Core stays session-unaware; the cli injects the per-session directory" — the exact doctrine the provider follows. |
| Tool-set builder | `packages/cli/src/tools.ts:334-339` (top-level run_command), `:371-380` (`childToolsFor` worktree children at `:377`), `:221-223` (the `spillDir` option doc to mirror) | Shared by all frontends (`tools.ts:1-3`). |
| Frontend call sites | one-shot `packages/cli/src/index.ts:1198-1210` (spillDir `:1206`); REPL closure `index.ts:963-975` (spillDir `:970`); driver `packages/cli/src/driver/session-engine.ts:352-360` (spillDir `:357`); TUI `packages/cli/src/tui/app.tsx:852` | One spread line each. `workflow/engine.ts` + `workflow/runner.ts` also call `buildToolSet` — **ω-4c-owned files, deliberately excluded** (§4). |
| Default child factory | `packages/cli/src/agents/task-tool.ts:74-85` (`defaultChildToolsFor`, run_command at `:81`) | The non-CLI embedder fallback; stays snapshot-less (documented boundary). |
| run_script (PTC) | `run-script.ts:246-259` — child env = `scrubChildEnv()` + `WUDAO_PTC_*`, spawn at `:259` | Inner `call()` re-enters the SAME top-level tool instances (the toolPool handed in at `tools.ts:357-362`) → **zero changes**: the snapshot rides the tool closure. |
| Settings trust gate | `packages/cli/src/settings-layer.ts:60-90` — `PROJECT_FORBIDDEN_KEYS` includes `"env"` ("settings env applies to EVERY spawned process", `:76-77`) | Why no settings key is added, and why repo content cannot steer the capture (§3.5). |
| Ablation framework | `packages/cli/src/args.ts:200-210` (`ABLATION_FEATURES`), `:245-272` (parse/env bridge) | Adding a name yields `--no-<feature>` + `WUDAO_NO_<FEATURE>` for free. |
| Permission posture | `run-command.ts:185-198` (`isOpenWorld: () => true`, per-command `isDestructive`); pipeline order `packages/cli/src/permission.ts:63-73` | No new tool, no new arg, no schema byte changes → the 5-layer pipeline never observes the feature. |
| Eval pins | `packages/evals/src/suites/deterministic.ts:189, 850, 1738, 3110, 3308, 3524, 3836, 3863`; `live.ts:74, 169` — all construct `createRunCommandTool` DIRECTLY (no provider) | Default behavior byte-identical; queue rule still mandates a det rerun (§4). |

---

## §3 The design

### §3.1 Scope decision — env-only, and why that is the honest v1

| codex capability | ω-4d v1 | reason |
| --- | --- | --- |
| env captured once per session, rc-applied | **YES** | The proven gap (§2): PATH + rc exports. One capture, memoized, lazy. |
| rc-files applied exactly once | **YES, by construction** | Capture sources the rc once; every `run_command` stays non-interactive `sh -c`, which sources nothing — codex needs the `-pc`/`-fc` flag swap only because its exec re-runs the user's login shell; ours never did. |
| cwd capture | **NO** | wudao pins `cwd: workspaceRoot` (`run-command.ts:232`) — the correct contract for a workspace-bound tool; codex's cwd keying exists for its environment-selection model. |
| state script (functions/setopts/aliases) + restore | **NO (v2)** | wudao executes `/bin/sh`; restoring zsh functions into sh is meaningless. Getting them requires swapping the exec shell to `$SHELL` — a semantics change for every pinned behavior (classifier assumptions, sandbox coherence, cross-machine determinism). Not the gap. |
| chunked state transport | **NOT NEEDED** | Chunking solves env-var-serialized transport of a 60-KiB script between processes. v1 merges a structured object in-process. Quoted in §6 for the v2 that needs it. |
| LRU (16 entries / scope keying) | **NO** | One session = one user shell = one scope. A single memoized entry. |
| sandbox / remote executors | **NO** | Docker path unchanged by design (§2); no executor concept in wudao. |

### §3.2 The capture — CLI runtime, once per session, fail-open

**New pure module `packages/core/src/tools/shell-snapshot.ts`** (no spawn, no env reads):

```ts
export type LoginShellKind = "zsh" | "bash" | "sh";
export function loginShellKindFromPath(shellPath: string): LoginShellKind | undefined;
export function buildLoginShellCaptureScript(kind: LoginShellKind): string;
export function parseLoginShellEnvOutput(output: string): Readonly<Record<string, string>> | undefined;
export function scrubSnapshotEnv(snapshot: Readonly<Record<string, string>>): Readonly<Record<string, string>>;
export function mergeLoginShellEnv(base: NodeJS.ProcessEnv, scrubbed: Readonly<Record<string, string>>): NodeJS.ProcessEnv;
export const LOGIN_SHELL_SNAPSHOT_MAX_BYTES = 512 * 1024;   // codex :30
export const LOGIN_SHELL_SNAPSHOT_TIMEOUT_MS = 10_000;      // codex :33
```

- `loginShellKindFromPath`: basename mapping (`zsh`/`bash`/`sh`; versioned stems like
  `zsh-5.9` reduce to `zsh` — codex's `detect_shell_type` file-stem recursion,
  `codex-rs/shell-command/src/shell_detect.rs:27-49`). Anything else (fish, powershell,
  cmd) → `undefined` → the feature is absent, byte-identical behavior.
- `buildLoginShellCaptureScript` — codex's rc preambles, env half only:

  ```sh
  # zsh
  if [[ -n "$ZDOTDIR" ]]; then rc="$ZDOTDIR/.zshrc"; else rc="$HOME/.zshrc"; fi
  [[ -r "$rc" ]] && . "$rc"
  printf '\0'; /usr/bin/env -0
  # bash
  if [ -z "$BASH_ENV" ] && [ -r "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi
  printf '\0'; /usr/bin/env -0
  # sh
  if [ -n "$ENV" ] && [ -r "$ENV" ]; then . "$ENV"; fi
  printf '\0'; /usr/bin/env -0
  ```

  Hardening carried from codex's choices: the dump is invoked by **absolute path**
  `/usr/bin/env` (an rc-defined function or PATH shim cannot shadow it — codex
  `shell_snapshot.rs:31`), and the only other commands are shell builtins (`printf`,
  `[`, `.`). `env -0` unsupported (very old macOS) or `/usr/bin/env` absent → the command
  fails → non-zero exit → fail-open `undefined`. Note the parity choices, both codex's:
  bash captures `~/.bashrc` (where PATH edits live), not `.bash_profile`; zsh captures
  `.zshrc`, not `.zprofile`.
- `parseLoginShellEnvOutput(output)`: everything before the FIRST `\0` (rc-file stdout
  noise — motd, fortune) is discarded; after it, entries split on `\0`, then first `=`;
  names must match `/^[A-Za-z_][A-Za-z0-9_]*$/` (codex's awk name filter,
  `shell-command/src/shell_snapshot.rs:74-79`); empty tail dropped. No NUL present, or
  the bytes after it yield an empty map → `undefined` (fail-open, never a partial env).
- `scrubSnapshotEnv`: drops `PWD`, `OLDPWD` (codex `EXCLUDED_EXPORT_VARS` `:7` and
  `parse_snapshot` removals `:293-294` — stale cwd bookkeeping; the exec sets its own
  cwd), plus wudao-specific additions `BASH_ENV`, `ENV`, `ZDOTDIR` (interpreter
  **re-entry hazards**: leaking them into the child would make every subsequent non-
  interactive `sh -c` source a file again — the exact double-sourcing codex's flag swap
  exists to prevent), and `_` (a capture artifact naming `/usr/bin/env` itself). THEN the
  credential rules **verbatim from `scrubChildEnv`** (`run-command.ts:48-49`): suffix
  `/(API_KEY|ACCESS_KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS)$/i` and prefixes
  `/^(WUDAO_|OPENAI_)/` are dropped — a key exported in `.zshrc` is indistinguishable
  from one in the process env to a `printenv`-exfiltrating model, so the wall must cover
  both. **Scrub-after-merge ordering is the r39 §9.2 risk note; implementing it as
  scrub-both-sides-before-merge is equivalent and purer** (both operands are scrubbed, so
  the merge product is — asserted in §5 case 4).
- `mergeLoginShellEnv(base, scrubbed)`: `{ ...base, ...scrubbed }` — **snapshot wins**
  (codex precedence `:145-151`: the snapshot extends the prepared env). Terminal
  fidelity is the definition: where the launch env and the rc env differ, the rc env is
  what the user's terminal would have.
- Purity: module reads no `process.env`, spawns nothing, has no clock — testable with
  fixture NUL dumps only (§5).

**New runtime `packages/cli/src/shell-snapshot.ts`** (the only process-touching piece):

```ts
export function maybeLoginShellEnv(
  workspaceRoot: string,
  deps?: { env?: NodeJS.ProcessEnv; spawnShell?: SpawnShellFn; warn?: (l: string) => void },
): (() => Promise<Readonly<Record<string, string>> | undefined>) | undefined;
```

- Returns `undefined` (feature absent) when `isFeatureAblated("login-shell")` or
  `$SHELL` is unset/empty or `loginShellKindFromPath($SHELL)` is `undefined` — decided at
  construction, zero cost.
- Otherwise returns a memoized provider: first call spawns
  `spawn($SHELL, ["-c", buildLoginShellCaptureScript(kind)], { cwd: workspaceRoot, env:
  scrubChildEnv(), stdout: "pipe", stderr: "ignore" })` with a `LOGIN_SHELL_SNAPSHOT_TIMEOUT_MS`
  kill timer. The capture child starts from the scrubbed process env (codex
  `env_clear` + prepared env, `exec-server/src/shell_snapshot.rs:207-212`) — `HOME`
  survives the scrub, so `~/.zshrc` resolution works.
- **Single-flight + failure caching** (the `OnceCell` semantics, codex `:87-133`): the
  promise is stored, never re-run — concurrent `run_command`s share one spawn; a spawn
  error, non-zero exit, timeout, over-cap output (> 512 KiB) or unparseable output
  resolves `undefined` **and stays cached**, with one `warn` line. Worst case is 10 s
  once, then today's behavior forever — no retry storm, no per-command stall.
- `spawnShell` is injectable: every §5 CLI case runs against a fake, no real login
  shell, no rc files, deterministic.

### §3.3 Where it applies — run_command's host path, lazily

`createRunCommandTool` gains one optional seam (the `spillDir` shape, `run-command.ts:63-67`):

```ts
readonly loginShellEnv?: () => Promise<Readonly<Record<string, string>> | undefined>;
```

and the host branch (`run-command.ts:231-235`) becomes:

```ts
const snapshot = options.sandbox === undefined && options.loginShellEnv !== undefined
  ? await options.loginShellEnv()        // provider never throws; .catch(() => undefined) as belt-and-braces
  : undefined;
const env = snapshot !== undefined
  ? mergeLoginShellEnv(scrubbedEnv(), scrubSnapshotEnv(snapshot))
  : scrubbedEnv();
```

- **Sandbox short-circuit precedes the await** — with `sandbox` set the provider is
  never invoked (asserted: call count 0), and the docker argv is untouched.
- Provider absent (every eval site, every embedder, `defaultChildToolsFor`) → `env =
  scrubbedEnv()` — byte-identical to today.
- Lazy, not eager: a session that never runs a host command pays nothing; session start
  is never coupled to shell state.
- Threading: `buildToolSet` accepts `opts.loginShellEnv` and passes it to the top-level
  `createRunCommandTool` (`tools.ts:334-339`) AND to `childToolsFor`'s (`:377`) — the
  same session, same user, same shell, one shared capture. The frontends construct it
  via `maybeLoginShellEnv(workspaceRoot)` beside their `spillDir` lines (§4).
- `run_script` needs nothing: its inner `call()` routes through the same tool instances
  (`tools.ts:357-362`). `bang.ts` needs nothing: it is the human's own non-interactive
  escape (`M58 §C#12` trust class), not a model-facing fidelity surface.

### §3.4 Trust boundary + permission posture (the security note, made concrete)

- **Executing rc files is the point, and the trust boundary is the operator's own
  account.** The capture sources `$ZDOTDIR`/`$HOME` rc files of the user running wudao —
  the same code a terminal runs at shell start. Nothing model-reachable can steer WHICH
  shell or rc runs: `$SHELL`/`ZDOTDIR` come from the launching context (the wudao
  process env), and the project settings tier cannot inject env — `"env"` is in
  `PROJECT_FORBIDDEN_KEYS` precisely because "settings env applies to EVERY spawned
  process" (`settings-layer.ts:76-77`). No tool writes the wudao process env. A hostile
  `HOME` already owns the user's terminal; it is out of scope by construction.
- The capture child itself runs under `scrubChildEnv()` — rc files never see harness
  credentials the terminal wouldn't see.
- **rc output never reaches the model**: pre-NUL stdout is discarded by the parser and
  stderr is dropped — the snapshot is transport, not transcript (r39 §9.2:
  "no transcript noise … cache-safe").
- **The scrub wall survives**: credential-suffix/`WUDAO_*`/`OPENAI_*` vars exported by rc
  are dropped before merge, so a `printenv` sees exactly the class of vars it sees today.
  Residual unchanged from `run-command.ts:100-103`: file-level secrets (`.env` reads)
  remain the documented v1 limitation.
- **Fail-closed posture of the tool is untouched**: no new tool name, no new arg, no
  schema byte, no risk-flag change — `run_command` stays `isOpenWorld: true` +
  per-command `isDestructive` (`run-command.ts:191-192`), the 5-layer pipeline
  (`permission.ts:63-73`) runs identically, and snapshot failure degrades to today's
  env, never to a broader one.
- Kill switch: `"login-shell"` joins `ABLATION_FEATURES` (`args.ts:200-210`) →
  `--no-login-shell` + `WUDAO_NO_LOGIN_SHELL=1` for free.

### §3.5 Cache invariant (M24)

Zero model-visible bytes change: no system-prompt byte, no tool-list byte (the provider
rides options, not the definition), no history entry, no result-format change (the
`$ <command>` / `[exit N]` shaping at `run-command.ts:132-156` is untouched). The only
observable difference is command OUTPUT — binaries on rc-added PATH segments now
resolve, which is the feature. No history is rewritten, so no cache cost and no
compensation is owed; prefix assertions need no update (the det rerun in §4 is the
queue's standing rule for behavior-pinned seams, expected green by construction since
eval sites pass no provider).

### §3.6 Default posture

ON at the four CLI frontend seams (§4), gated by `maybeLoginShellEnv`'s own checks
(ablation / `$SHELL` / supported kind). Divergence from codex's local-off posture
(`4e6ef3b418`) is deliberate and argued: codex's off-switch guards its risky half —
state-script restore through chunked env vars and shell-flag swaps on a unified exec
path — while wudao v1's only failure mode is "no snapshot" (fail-open), the capture is
once per session under a hard 10 s bound, and the scrub wall is reaffirmed post-merge.
The kill switch ships in v1 for divergence debugging.

---

## §4 File plan + ownership check

**New files (all the substance):**

| file | contents |
| --- | --- |
| `packages/core/src/tools/shell-snapshot.ts` | §3.2 pure module: kind mapping, capture-script builders, NUL parser, `scrubSnapshotEnv`, `mergeLoginShellEnv`, the two constants (~160 lines). Imports nothing outside `node:util` types. |
| `packages/cli/src/shell-snapshot.ts` | §3.2 runtime: `maybeLoginShellEnv` provider (spawn, timeout kill, single-flight + failure cache, warn-once, injectable `spawnShell`/`env`/`warn`) (~110 lines). |
| `packages/core/tests/shell-snapshot.test.ts` | §5 core cases. |
| `packages/cli/tests/shell-snapshot.test.ts` | §5 runtime + wiring cases. |

**Modified files, hunk by hunk:**

| file | hunk |
| --- | --- |
| `packages/core/src/tools/run-command.ts` | **H1** options: `loginShellEnv?` beside `spillDir` (`:63-67`). **H2** host branch (`:231-235`): the §3.3 snapshot/merge block (~7 lines). Sandbox branch untouched. |
| `packages/core/src/index.ts` | re-export the shell-snapshot module (one line, beside the `run-command.js` export at `:53`). |
| `packages/cli/src/tools.ts` | **H1** `ToolSetOptions.loginShellEnv?` (beside `spillDir` `:221-223`). **H2** pass to top-level `createRunCommandTool` (`:334-339`). **H3** pass to `childToolsFor`'s (`:377`). |
| `packages/cli/src/index.ts` | one-shot `buildToolSet` (`:1206` region) + REPL closure (`:970` region): hoist the provider beside the `spillDir` construction — `const loginShellEnv = maybeLoginShellEnv(workspaceRoot)` — and thread `loginShellEnv` into `buildToolSet` when defined. **Errata (62 §5.3):** this row originally sketched the literal inline `...(maybeLoginShellEnv(workspaceRoot) ?? { })` — a no-op (spreading a FUNCTION contributes no properties) that would also rebuild — and re-capture — the provider on every memo/closure re-fire, breaking one-capture-per-session. The hoisted shape above is the correct wiring. |
| `packages/cli/src/driver/session-engine.ts` | same hoisted-provider wiring beside `:357` (see the index.ts errata). |
| `packages/cli/src/tui/app.tsx` | same hoisted-provider wiring beside the `:852` `buildToolSet` (its own `useMemo` keyed `[workspaceRoot]`, per the index.ts errata). |
| `packages/cli/src/args.ts` | append `"login-shell"` to `ABLATION_FEATURES` (`:200-210`). |

**Ownership check against the hard constraint** — none of the forbidden surfaces is
touched: `packages/cli/src/workflow/**` (ω-4c) ✗ — and note `workflow/engine.ts` +
`workflow/runner.ts` call `buildToolSet` and are **deliberately left unwired** (a
follow-up thread once ω-4c lands; workflow runs are deterministic scripts and their
env fidelity is not load-bearing); `loop.ts` + reflection module (ω-4b) ✗ — no loop file
at all; monitor files (ω-4a frozen: `core/src/tools/monitor.ts`, `cli/src/monitor.ts`,
their tests) ✗; `packages/core/src/compaction.ts` (ω-2b) ✗; `packages/web/**` (A-track
inkline) ✗. No seam inside a forbidden file is required — the whole feature expresses
through tool options and the exec env.

**Merge-sequence notes:** shared wiring files carry only small additive hunks beside
existing ones (a hoisted provider plus one options line per frontend — the §4 index.ts
errata): `tools.ts` (ω-4a's monitor wiring sits ~`:437-446` — disjoint),
`args.ts` (ω-4b appends `"loop-reflection"` to the same list literal — adjacent line,
trivial), `index.ts` (ω-4b's loop-option hunks sit at `:1312/:1315`; ω-2b plans
`:1417-1440` persistence hunks — disjoint from `:970`/`:1206`). Land ω-4d any time after
ω-1 merges; no ordering dependency on ω-4b/ω-4c beyond trivial rebase. **Queue rule
 honored: rerun `packages/evals` deterministic suite** (run_command is behavior-pinned;
 expected no-op — eval sites construct the tool without a provider).

---

## §5 Deterministic acceptance tests (no network, no real login shells)

Fixture vocabulary: `FIXTURE_DUMP` = a NUL-separated string (`rc noise line\n` +
`"\0"` + `K=V\0PATH=/snap/bin:/usr/bin:/bin\0PWD=/old\0FOO_API_KEY=x\0`), and a fake
`spawnShell` returning scripted `{stdout, code}` / errors / delays.

**`packages/core/tests/shell-snapshot.test.ts`** (pure module + tool integration with a
fixture provider):

1. `loginShellKindFromPath`: `/bin/zsh`, `/usr/local/bin/bash`, `/opt/zsh-5.9/bin/zsh-5.9`
   → kinds; `/usr/bin/fish`, `pwsh`, `cmd`, `""` → `undefined`.
2. `buildLoginShellCaptureScript`: zsh script sources `$ZDOTDIR/.zshrc` else
   `$HOME/.zshrc` behind a readability guard; bash sources `~/.bashrc` only when
   `BASH_ENV` is unset; sh sources `$ENV`; every variant invokes `/usr/bin/env -0` by
   absolute path and uses no non-builtin command word an rc alias could shadow
   (assert by tokenizing the script against a builtin allowlist).
3. `parseLoginShellEnvOutput(FIXTURE_DUMP)`: pre-NUL noise dropped; `PATH`,
   `FOO_API_KEY` parsed (parser does NOT scrub — separation of concerns); a value
   containing `=` split on the FIRST `=`; invalid names (`9bad`, `a-b`, empty)
   filtered; no NUL → `undefined`; NUL with nothing after → `undefined`.
4. `scrubSnapshotEnv` + `mergeLoginShellEnv` composition: from `FIXTURE_DUMP` the merged
   env over a scrubbed base has the rc `PATH` (snapshot wins), and contains NONE of
   `PWD`, `OLDPWD`, `BASH_ENV`, `ENV`, `ZDOTDIR`, `_`, `FOO_API_KEY`, `WUDAO_X`,
   `OPENAI_API_KEY` — asserted from BOTH directions (secret in snapshot / secret in
   base). `mergeLoginShellEnv(base, {})` deep-equals `base`.
5. Host-path effect, fixture provider: `run_command` with
   `loginShellEnv: () => Promise.resolve({ SNAP_TEST_VAL: "1", PATH: ... })` →
   `sh -c 'printf %s "$SNAP_TEST_VAL"'` (a real `/bin/sh`, deterministic, no rc —
   non-interactive sh sources nothing) outputs `1`; `command -v`-style PATH assertions
   use a temp-dir fake binary reachable only via the snapshot PATH.
6. Tool-level provider discipline: with a counting provider, ONE `execute` calls the
   provider at most once; a second `execute` calls it again (memoization is the
   PROVIDER's contract, case 13 — the tool stays stateless) but produces a
   byte-identical result for the same fixture, and a `WUDAO_SNAP_TEST`-named snapshot
   var (scrubbed prefix) never reaches the child — folding case 4's rule into the
   end-to-end path.
7. Fail-open: provider throws / resolves `undefined` → command runs with the base env
   (exit 0) and the result text is byte-identical to the provider-absent run of the same
   command.
8. Provider absent: `env` behavior golden-asserts against the pre-change tool
   (`printenv` output equal for the same fixture env), and the tool options type accepts
   omission (eval parity — `deterministic.ts` sites unchanged).
9. Sandbox short-circuit: `sandbox: { dockerPath: <fake docker script printing a
   version> }` + counting provider → provider call count 0, docker argv contains the
   user command verbatim, no snapshot artifact in argv.
10. Exclusions end-to-end: snapshot carrying `PWD`/`OLDPWD`/`BASH_ENV`/`ENV`/`ZDOTDIR`/
    `_` → `sh -c 'printenv PWD …'` shows none of the snapshot values for them.

**`packages/cli/tests/shell-snapshot.test.ts`** (runtime with injected fake spawn/env):

11. `maybeLoginShellEnv` gating: `WUDAO_NO_LOGIN_SHELL=1`, `$SHELL` unset, `$SHELL=""`,
    `$SHELL=/usr/bin/fish` → returns `undefined`, fake spawn count 0.
12. Capture shape: `$SHELL=/bin/zsh` → fake spawn saw `["-c", <zsh script>]`, `cwd` =
    workspaceRoot, env = scrubbed (a `FAKE_API_KEY` planted in the deps env is absent
    from the child env; `HOME` present).
13. Single-flight: two concurrent `provider()` calls → 1 spawn, both resolve the same
    parsed map.
14. Failure caching + warn-once: fake spawn errors / exits 3 / emits no NUL / returns
    600 KiB → `undefined`; a second call adds 0 spawns; exactly one warn line per
    provider instance; timeout path (small injected `timeoutMs` + a never-resolving
    fake) kills and resolves `undefined` with no dangling handle (vitest worker exits).
15. Output cap: stdout at exactly the cap parses; cap+1 → `undefined`.
16. Wiring: `buildToolSet({..., loginShellEnv: fakeProvider})` → the top-level
    `run_command` AND `childToolsFor(root)`'s `run_command` both resolve through it
    (execute both, assert provider observed 1 shared construction / the merged var is
    visible in both outputs); `loginShellEnv` absent → neither calls any provider.
17. Ablation end-to-end: `WUDAO_NO_LOGIN_SHELL=1` + the real (non-injected)
    `maybeLoginShellEnv` → `undefined`, so the frontend one-liner spreads nothing.

---

## §6 Risks + non-goals

**Risks**

- **rc execution cost/hang**: bounded to once per session, 10 s hard timeout, failure
  cached — worst case is 10 s once, then today's behavior permanently.
- **rc-carried secrets**: scrub-after-merge keeps the `printenv` wall; residual
  (file-level `.env` reads) is the pre-existing documented limitation.
- **Precedence surprise**: snapshot wins even when wudao was launched from a terminal
  (rc edited since launch → snapshot is the fresher truth — the fidelity definition);
  `--no-login-shell` is the divergence-debugging escape.
- **Chatty rc files**: pre-NUL noise counts toward the 512 KiB cap → fail-open to no
  snapshot; never a broken command, never model-visible bytes.
- **Upstream posture divergence** (codex local-off, `4e6ef3b418`): argued in §3.6; the
  risky half of codex's feature is exactly what v1 does not import.
- **Merge friction**: shared wiring files only, single-line spreads (§4).

**Non-goals (v1 deliberate exclusions)**

- **State-script capture/restore (functions, setopts, aliases) + exec-shell swap to
  `$SHELL`** with startup-file suppression (codex's `-lc`→`-pc`/`-fc`): the full "session
  behaves like the login shell" fidelity. v2 candidate; would need the **chunked
  transport** (`__WUDAO_SHELL_SNAPSHOT_STATE_N`, 60 KiB chunks on UTF-8 char
  boundaries, codex `exec-server/src/shell_snapshot.rs:156-173`) because the script
  rides env vars between processes, plus a re-check of the destructive classifier and
  sandbox coherence under a different shell's semantics.
- **cwd capture** — `workspaceRoot` stays pinned (the tool's contract).
- **LRU multi-scope cache (16 entries / scope-id / env-policy keying)** — one session,
  one scope; revisit only if per-worktree or per-sandbox scopes ever diverge.
- **Per-call env overrides** (`run_command` gains no args — codex's
  request-overrides-win clause has no request side to apply to yet; the rule is stated
  in `mergeLoginShellEnv`'s doc for the future seam).
- **Settings key / persistence across resume**: in-memory only; a resumed session
  re-captures lazily (fresh rc beats a stale snapshot); no JSONL entry (nothing in the
  snapshot is history). A settings `shellSnapshot` node could later ride the global tier
  beside the reserved `env` key — deferred with it.
- **`bang.ts` fidelity** (`$SHELL -c` non-interactive), **PowerShell/CMD/fish**,
  **Windows**, **remote executors**, and **workflow-engine wiring** (ω-4c-owned files;
  thread `opts.loginShellEnv` there in a follow-up once both batches land).
