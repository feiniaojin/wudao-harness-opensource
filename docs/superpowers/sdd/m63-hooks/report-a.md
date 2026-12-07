# M63 Hooks 2.0 — Batch A report

> Worktree `.worktrees/m64-hooks` (branch `feat/m64-hooks`, base `013c471`).
> Scope: spec §1 batch A — the 8 event-surface events. Batches B (6 more
> events + SessionEnd budget) and C (contract four + mcp_tool backend +
> skill/subagent positions + once/if/async) NOT implemented; seams kept open.
> Commits: `e611044` (core), `5266e17` (cli bridge), `bef721e` (cli wiring).
> **Fix round R1**: `b48ef7e` (merge main `0d1e711`), `529dcb4` (steering
> prompt-gate fix), `15e73b0` (clear-fire into `clearConversation()` + the ONE
> canonical event list).
> `pnpm build` green; `pnpm test` green: **3480 tests** (core 723 · cli 1887 ·
> web 437 · providers 246 · slack 68 · server 33 · evals 86). **51 new it()
> cases** (core 11 · bridge 22 · permission-layer 10 · driver 8).

## What landed (per event)

| Event | Firing point | Blocking semantics | Matcher |
| --- | --- | --- | --- |
| SessionStart | driver boundaries: creation (`sessionStartSource` opts, else derived from seed: history ⇒ `resume`, empty ⇒ `startup`; `--fork-session` threads `fork` through all frontends), `clearConversation()` — the M80 shared wipe, so BOTH the routed `/clear` (which rotates the id after the wipe) and direct `clear()` fire it exactly once (R1 fix), `resume()`/`loadHistory()`, manual `/compact` + the loop's `compacted` event (`compact`). One-shot fires once pre-run; REPL fires its own boundaries (it drives the loop directly). | none (observer) | startup/resume/clear/compact/fork |
| PreCompact | loop `doCompact` (always trigger `auto`) + driver/REPL manual `/compact` (trigger `manual`) | **defer**: `{"defer":true,"reason"}` or non-zero exit skips THIS compaction (re-arms next occupancy check); reactive tier exempt; timeout/throw ⇒ compact anyway; defer does NOT touch the thrash counters (a deferring hook must not look like a death spiral) | manual/auto |
| PostCompact | same sites, after the compact landed | none | manual/auto |
| UserPromptSubmit | existing `onPromptSubmit` seam, unchanged timing — and (R1 fix) the STEERING drain runs the same gate: a busy-run submission cannot bypass it. Block drops the steered text (never enters history) and surfaces on the `steered` event's `blockedReason` (the driver renders "steering blocked by prompt hook"); rewrite pushes the rewritten text | **block/blockReason**: stdout `{"block":true,"blockReason":…}` joins the exit-code path; plain stdout stays the M19 rewrite; raw prompt stays on stdin | none |
| PermissionRequest | `withPermissionRequestHook` (permission.ts) at the MANDATED position: **after deny rules, before sidecar checks** | JSON decision: `allow` skips sidecar AND human ask; `deny`+reason stops the pipeline (sidecar never runs); non-zero exit = deny (fail-closed policy engine); timeout/spawn error = no opinion (pipeline unchanged) | tool name |
| Notification | driver `askPermission` (kind `permission`), run settle (kind `idle`) | none | permission/idle |
| PostToolUseFailure | loop, after an EXECUTED call that errored (denied/blocked/truncated never fire it) | none | tool name |
| PostToolBatch | loop, after the turn's whole tool batch settled (executed calls only; ≥1 required), before rule notes/turn boundary | **continue**: `{"continue":false,reason}` ends the run at the batch boundary — `Terminal.postToolBatchStop: true`, finalMessage = the batch's assistant message, stop gates/onRunStop skipped (the hook already decided) | none |

## Key design decisions (batch B/C must know)

1. **The new CLI-level events live ON `AgentHooks`** (core `loop.ts`), not in a
   parallel surface. The loop never calls `onSessionStart`/`onNotification`/
   `onPermissionRequest` — the driver/pipeline do — but every frontend already
   threads ONE `AgentHooks` object, so wiring came free (TUI/REPL/one-shot/ui/
   web/slack all covered without new props per event). Batch B's Task/FileChanged/
   ConfigChange/SessionEnd should follow: add the method + fire site; compose in
   `composeAgentHooks` (already extended with the deny-first/batch short-circuit
   patterns B will need).
2. **PermissionRequest wraps OUTSIDE the sidecar layer** (`classify` continuation),
   not inside it — inside-wrap cannot make a hook `allow` skip the classifier
   (the sidecar would tighten the allow anyway). Fall-through re-runs the static
   layers inside the sidecar wrapper (pure; at most double evaluation) — asserted
   in tests as order `[static, hook, static, sidecar]`.
3. **The hook fires only when remaining pipeline work exists** (static `ask`, or
   auto-mode allow on a sidecar-gated tool). A plain allow with nothing behind it
   is already decided. Consequence: read tools in default mode never consult the
   hook (no per-read process spawn).
4. **Matcher engine is shared and declarative** (`compileHookMatcher` in
   hooks-config.ts): plain `[A-Za-z0-9_- ,|]` = exact/comma-pipe list; anything
   else = unanchored RegExp (user's own `^` still anchors); invalid RegExp warns
   once, never matches. Batch B events register config keys + a matcher VALUE per
   firing — no engine rework.
4b. **ONE canonical event-key list** (R1 fix): `CANONICAL_HOOK_EVENTS`
   (exported from hooks-config.ts) owns the enumeration; `KNOWN_EVENTS`
   derives from it (+ the two v1 aliases), `mergeHooksSettings` iterates it,
   and the pinned merge test builds its expectation FROM the constant — a
   batch-B/C key extends loader+merge+pin in one edit. (The plugin-merge copy
   had already silently stripped the batch-A keys once.)
5. **stdin payloads** carry only what batch A needs (`{event, source|trigger|kind|tool, …}`);
   the full §2 common-field set (prompt_id/transcript_path/permission_mode/
   effort/agent_id/agent_type) lands with batch C's contract four.
6. **mergeHooksSettings now merges EVERY canonical event key** — the old fixed
   four-key list would have silently stripped the new events on the real
   index.ts→frontend path (caught in review; pinned by a test).
7. **Zero-extra-await gates**: the driver/REPL manual-compact PreCompact gate
   adds no await when no hook is configured — det-44's manual-compact flow is
   timing-racy and one extra microtask flipped it (found by the eval suite,
   fixed, regression covered by the existing det-44 assertion).
8. **PostToolBatch blocking = run-stop-at-batch** (my interpretation of
   "可阻断(continue)" for a batch-level gate): the batch's results stand, the
   model is not called again. Alternative readings (inject-note-and-continue)
   are vacuous after a tool batch. Flagging for the spec owner in case batch B
   review disagrees.
8b. **RULING (R1 review, recorded)**: PostToolUseFailure DUAL-fires for an
   errored executed call — `onPostToolUse` still sees every executed call
   (M33's additionalContext-on-error contract), `onPostToolUseFailure` is the
   dedicated failure face on top. This STANDS per the review verdict
   (consistent with CC semantics); no code change.
9. **Notification kinds are `permission` | `idle`** in batch A. The "waiting for
   input" reading also covers ask_user in spirit, but ask_user's ask seam is
   frontend-owned (TUI `onAskUser`, Slack refusal tool) — batch B can add the
   `ask_user` kind at those seams without touching this layer.
10. **Plugin hooks (hooks.json)** still map only the 4 v1 CC event names; a
    plugin cannot contribute batch-A events yet. The merge now CARRIES them the
    moment the plugin loader maps the names (one table edit, batch B/C).

## Not done (correctly deferred)

- Batch B: TaskCreated/TaskCompleted, FileChanged (steering delivery),
  ConfigChange, InstructionsLoaded, SessionEnd (+1.5s shared budget), StopFailure.
- Batch-B seams flagged by the R1 review (fold into B's scope):
  - REPL/one-shot SessionStart("compact") on LOOP-AUTO compaction: the
    driver renders `compact_deferred` and fires "compact" via its event loop,
    but the REPL and one-shot (direct loop consumers) do not — mirror the
    driver there.
  - User-channel notice for SUBMIT-time blocked prompts: the loop-start gate
    replaces the prompt with `[prompt blocked] …` (model-visible); a
    user-facing notice event (the steering-block pattern) would surface it in
    the UI channel too.
  - An end-to-end ORDER test through a REAL gate (createPermissionGate or a
    driver session) asserting static → hook → sidecar with real command
    fixtures — the current order tests use the pure layer composition.
- Batch C: contract four (`updatedInput`/`systemMessage`/`suppressOutput` full
  §2 fields), `mcp_tool` backend, skill/subagent frontmatter positions,
  `once`/`if`/`async`+`asyncRewake`/`statusMessage`/explicit timeout, det-49.
- The 10s default hook timeout stays (per-hook `timeout` is batch C's field).

## Verification

- New (51 it() cases): `packages/core/tests/m63a-hooks.test.ts` (11) — trigger
  timing, defer semantics (incl. thrash-counter exemption + compact_deferred
  event), failure face selectivity, batch payload + `{continue:false}` terminal
  + throw-degrade, and the R1 steering-gate trio (block-drops + blockedReason
  notice, rewrite pushes rewritten, throw degrades).
  `packages/cli/tests/hooks-config-m63.test.ts` (22) — matcher table, loader,
  per-event firing/payload assertions via dump-payload fixtures, all decision
  parsers, merge preservation PINNED against the shared canonical constant,
  compose semantics.
  `packages/cli/tests/permission-hook.test.ts` (10) — firing conditions, the
  mandated order vs the sidecar (deny/allow/no-opinion/throw), zero-cost
  passthrough. `packages/cli/tests/driver-m63a-hooks.test.ts` (8) — every
  SessionStart boundary incl. fork source + deferred /compact + the ROUTED
  /clear path, both Notification kinds.
- Existing: full suite green (det suites included); one pre-existing fixed-wait
  TUI test hardened (m58-prompt-history recall) because the larger suite's load
  exposed its race. Ambient flake note (pre-existing, load-dependent): across
  repeated full runs, different timing-sensitive tests (web buddy-mode,
  cli file-changes prober round-robin, the hardened prompt-history recall)
  fail once then pass in isolation AND in full reruns — the merge-base commit
  (b48ef7e) shows the same profile; not attributable to this branch's diffs.
