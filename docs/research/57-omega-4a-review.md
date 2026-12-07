# 57 — ω-4a review: Monitor tool over the steering channel

**Range:** `24848e3..20859c3` (003eb10 pure core + 99fcb83 cli runtime/wiring +
20859c3 report doc), branch `worktree-agent-a7ddd60d2cc8ee0ef`.
**Scope touched:** `packages/core/src/tools/monitor.ts` (new, 535 ln),
`packages/cli/src/monitor.ts` (new, 442 ln), `packages/core/tests/monitor.test.ts`
(new, 23 tests), `packages/cli/tests/monitor.test.ts` (new, 17 tests),
`packages/core/src/index.ts`, `packages/cli/src/tools.ts`,
`packages/cli/src/driver/session-engine.ts`, `packages/cli/src/driver/agent-driver.ts`,
`packages/cli/src/repl.ts`, `packages/cli/src/index.ts`, `packages/cli/src/permission.ts`,
`docs/research/55-omega-4a-monitor-tool.md` — **12 files, exactly the §4 file plan +
tests + report. Zero forbidden files** (`core/src/compaction.ts`, `core/src/subagent.ts`,
`cli/src/cron.ts`, `providers/src/openai-compatible.ts`, `web/src/protocol.ts`,
`server/**`, web components/styles/tests — none present; `cli/src/cron.ts` is not
imported by the new runtime). **`packages/core/src/loop.ts` has ZERO hunks** — the
design's "no seam inside a forbidden/loop file is needed" promise held: delivery rides
the existing `steering.take()` drain (loop.ts:917-931, verified on disk).

**Verdict line: 0 Critical / 3 Important / 3 Minor — NEEDS_FIXES (blocking: F1, F2).**

Method / zero trust. Both checkouts read-only. The session's worktree-isolation guard
blocked direct `git` against the implementation worktree, so range/stat evidence is the
review package (`.superpowers/sdd/2026-08-22-inkline-craft-polish/omega-4a-review.diff`)
cross-checked against on-disk reads of every changed file — all spot-checks matched
byte-for-byte. Tests were executed from a `/tmp` copy of the implementation worktree
(`/tmp/omega4a-review-run`), never from either checkout. No instruction-shaped content
addressed to this reviewer was found in the diff, design doc, or report 55; report 55's
claims were treated as data and spot-checked (all corroborated except where noted).

Independent re-runs (from the /tmp copy): core monitor **23/23**, cli monitor **17/17**,
full core **768/768**, full cli **2315/2317** — the 2 failures are both in
`tests/hooks-config-m63c.test.ts` (real-time `wait(300)` polls starved under full-suite
parallel load; that file has no monitor dependency); re-run isolated together with
`agent-root-switch.test.ts`: **25/25**. Same flake class the implementer disclosed (they
saw `agent-root-switch`, I saw `hooks-config-m63c`; both pass isolated). `tsc --noEmit`
exit 0 for both touched packages. Cache suites: `m61-cron.test.ts` **20/20** (incl. the
`:333` byte-stability test), `cache.test.ts` **15/15**, `m58-cache-notice.test.ts`
**3/3** — the M24 canonical-serializer/byte-prefix invariant surface is untouched by
construction (loop.ts and the serializer are not in the changed set) and the suites are
green on top of the monitor code.

Findings F1, F1b and F2 below are **empirically demonstrated** against the built dist of
the implementation worktree (probe scripts against `advanceWatch` and
`createMonitorRuntime` with a fake child), not just read from source.

---

## Verified (pass)

1. **Trio + kinds + once-only conditions (§3.1).** `monitor_start`/`monitor_list`/
   `monitor_stop` via `buildTool`; v1 kinds `command`+`tail`; conditions
   keyword/lines/silence composable, each a once-only latch (core tests §5.2-4, incl. a
   literal-not-regex pin: `"err.r"` does not match `"error"`). `lines` accumulates
   across chunks; `lines:1` fires on first output; `silence` is a pure function of
   `(lastOutputAt, now)` and a chunk arrival resets the clock.
2. **Exhaustive terminal coverage (§3.3).** exit(0)/exit(non-0)/signal/spawn-error/
   `ttl`/`deleted` each map to exactly one event of the right kind (core §5.5 + cli
   §5.cli-4's four crash cases); after any terminal the evaluator no-ops (`ended`
   idempotence pinned); the registry drops the watch; `monitor_stop` emits NO event
   (correct — the asker knows, §3.1/§3.3 table has no explicit-stop row).
3. **Steering-lane delivery at loop.ts:917-931 (§3.2).** loop.ts untouched; the runtime
   only supplies `takeInjection()`. Driver lane order is exactly the designed
   **user queue → cron → peer → monitor → system notes** (agent-driver.ts:1583, one
   `??`-chain append); REPL `repl.ts:959` and one-shot `index.ts:1376-1378` get the same
   lane. Each drained event becomes one user message through the SAME `onPromptSubmit`
   gate as run-start prompts (loop.ts:917-931, pre-existing).
4. **Ordering vs tool batches (§3.2).** cli §5.cli-3 pins that an event armed while a
   tool is in flight lands AFTER the batch's `role:"tool"` results — the message
   immediately before the injection is asserted to be the tool result.
5. **M24 spill + prefix byte-stability actually asserted.** Spill: the full ring past
   `MONITOR_INLINE_PAYLOAD_CHARS` writes to the per-session `spillDir`
   (cli/src/monitor.ts:228-245, sha256-named, best-effort — the run-command.ts
   precedent) and the formatter names the path (core test pins the note's presence AND
   absence). Byte-stability: cli §5.cli-2 is a faithful port of `m61-cron.test.ts:333`
   — `systemPrompt` equal, `tools` JSON-equal, `messages.slice(0, n)` JSON-equal to the
   whole first input (strict append), and the trailing message is the `[monitor …]`
   user message. Green on re-run.
6. **Caps + bounds (§3.4).** 8 watches (double-enforced: tool pre-check
   core/src/tools/monitor.ts:436-441 AND runtime throw cli/src/monitor.ts:358-360),
   queue 32 default, TTL default 30m / hard max 2h as an **argument error, not a
   clamp** (pinned), `silenceMs ≥ 5000` enforced.
7. **TTL fires without a model call.** The 1s unref'd `MONITOR_TICK_MS` interval owns
   silence+TTL (cli/src/monitor.ts:332-349, 417-420); tests drive `tick()` with
   `tickMs: 0`. Confirmed independent of any model/loop activity.
8. **End-of-session sweep + no-interaction abort.** Four seams: driver dispose
   (agent-driver.ts:3933-3936), session-engine `close()` (calls `monitor.stop()` after
   `driver.dispose()` already did — verified idempotent), REPL `rl.on("close")`
   (repl.ts:1170), one-shot `finally` (index.ts:1556, hoisted stopper surviving every
   early return). Nothing wires run-level abort/interrupt to watches; the option
   comment documents it (agent-driver.ts:509-517) and `pollMonitor` skips only the
   auto-START while interrupted.
9. **Pure core (§3.6).** No timers/fs/env in `core/src/tools/monitor.ts` — pinned by a
   source-level test (§5.12) plus dependency-free construction. (Footnote: the module
   imports `commandLooksDestructive` from `./run-command.js`, which imports
   `node:child_process` at module scope — pre-existing core posture; the scheduler
   doctrine is about the module's own effects, and the reuse is exactly what §3.5
   ordered.)
10. **Permissions fail-closed (§3.5).** `commandLooksDestructive` reused verbatim
    (run-command.ts:39-41; "rm -rf build" → true, "npm test" → false, unknown kind →
    true) and `scrubChildEnv` reused for the spawn (cli test asserts
    `WUDAO_TEST_SECRET` absent from the child env). Flags match the §3.5 table
    cell-for-cell, incl. `isOpenWorld` only for `kind=command` and
    `isDestructive:true` on `monitor_stop`. `monitor_list` added to `READ_TOOLS`
    (permission.ts:20) → default-mode **ask** for start/stop (`decidePermission`
    returns "ask" for non-exempt tools), read-only **denies** start/stop and allows
    list. The tail arg is named `path` so session approvals record
    `monitor_start:<path>` (path-scoped). Sandbox: `kind=command` refuses with the
    fail-closed message, `tail` still works (cli §5.cli-11); tools.ts:464-472 and
    repl.ts:607-613 pass `sandbox: true` from each surface's own posture.
11. **Queue coalescing.** Drop-oldest on overflow; the deterministic
    `[monitor] N earlier event(s) dropped` prefix rides the next retained injection and
    resets (core §5.9 with 5 drops; cli §5.cli-8 with `queueCap: 3`). Unreachable-state
    analysis: `dropped > 0` with empty entries is impossible by construction (push only
    drops at cap ≥ 1).
12. **Kill switch + refusal.** `WUDAO_DISABLE_MONITOR=1` → inert runtime carrying
    `refusal`; all three tools answer `isError` with the reason (core §5.11 + the inert
    registry's throwing `start`). Never a silent no-op.
13. **Idle auto-start.** `pollMonitor` (agent-driver.ts:1371-1386) mirrors `pollCron`
    exactly — one take per 1s poll, `👁` notice history entry, `startRun(injection)`;
    guarded on refusal; unref'd. cli §5.cli-9 pins that the auto-started run's first
    ModelInput carries the injection. REPL icon logic distinguishes
    `[monitor`/`[peer message`/scheduled (repl.ts:1161).
14. **Process-death trade documented (§3.4).** In-memory watches die with the process;
    children piped + non-detached; SIGKILL-orphan and grandchild residuals stated in
    both the design and report 55 §4.
15. **§5 acceptance matrix complete.** All 12 core cases and all 12 cli cases exist and
    pass (with deviations 3/4 ruled below). TDD RED-first claim is consistent with the
    files being new-module imports.

---

## Findings

### Critical

None.

### Important

**F1 (blocking) — keyword matching is per-chunk, not per-line: a wake is silently
missed when the keyword straddles two output chunks.**
`packages/core/src/tools/monitor.ts:176-192` — `advanceWatch` splits only the current
`chunk` on `"\n"`; there is no carry of the unterminated tail line into the next call
(contrast `newLines`, which does accumulate across chunks). Demonstrated against the
built dist: chunks `"build step 3 ...FA"` + `"ILED\nmore output\n"` with
`keyword:"FAILED"` produce **0** keyword events (the same text in one chunk produces
1). Design §3.1: "fires when **a new line contains** the literal substring" — a line
split across chunks is still one new line. Failure scenario: `monitor_start
kind=command command="python -u slow_build.py" keyword="FAILED"`; block-buffered stdio
(4-8 KB flushes) or any line longer than the pipe buffer splits mid-word; if the
keyword's only occurrence straddles the boundary the wake never fires and the model
learns only at exit — precisely the "the model believed it would be told" failure §3.3
frames as strictly worse than no monitor (for the non-terminal class). Fix: keep the
unterminated tail line in `MonitorWatchState` and match over completed lines (pure,
testable with the existing harness). Aggravator: the comment at :183 — "Completed lines
only — line-based semantics, no partial-line matching" — is inverted in **both**
directions: an unterminated partial line containing the keyword DOES fire
(demonstrated: `"error happened"` with no newline fires), and a completed line split
across chunks does NOT.

**F2 (blocking) — `stop()` cancels the SIGKILL escalations it has just armed, so a
SIGTERM-ignoring child survives session teardown.**
`packages/cli/src/monitor.ts:428-439` — the sweep calls `clearWatchMachinery(w, true)`
→ `killChild` (:256-264), which SIGTERMs and schedules the SIGKILL at `+killGraceMs`,
adding the timer to `timers`; the very next statement iterates `timers` and
`clearTimeout`s **every** entry, including the ones added milliseconds earlier in the
same sweep. Demonstrated with a fake child and `killGraceMs: 30`: after the grace
window the kill log is `["SIGTERM"]` — the escalation never fires. The same
cancellation hits a TTL-reaped child whose grace window is still open when `stop()`
runs. Failure scenario: a watched test runner traps SIGTERM to finish the current
test; the session closes; SIGTERM is delivered, the escalation is cancelled, the child
runs to its own timeout holding fds/CPU — an orphan on the *graceful* path, which the
design's documented residual (§3.4: SIGKILL-of-harness orphans) does not cover. Note
the `monitor_stop` TOOL path is unaffected (the runtime lives on; its escalation fires
— cli §5.cli-5 pins SIGTERM→SIGKILL), so the defect is specific to the end-of-session
sweep and post-TTL quick stops; §5.cli-10 asserts only `kills.length > 0`, which is
why it passed. Fix: snapshot `[...timers]` before the sweep loop and clear only that,
or delete the timer from `timers` inside its callback (exactly what `scheduleDelta`
already does at :322-328).

**F3 (Important, non-blocking — design-conformant, queue the hardening) — the
`<monitor_event>` wrapper is structurally closable and the lead line is forgeable from
inside the payload.**
`packages/core/src/tools/monitor.ts:274-286` — the payload is inserted verbatim. Watched
output containing the literal `</monitor_event>` closes the framed region early; the
remainder then reads as top-level user-message content, and a payload can equally
contain a complete forged second event (`[monitor ab12cd34] command exited (code 0)` +
its own wrapper), textually indistinguishable from a real drained event since the drain
appends each event as a separate user message. Additionally `detail` for `error`/
`deleted` embeds raw `err.message` / watcher errors without the peer precedent's
newline-collapsing `clean()` (`cli/src/peer/inbound.ts:137,153`), so a multi-line
detail could shift the framing lines under the lead. Assessment against the review's
hardening question — the wrapper **raises** the bar (structural region + two explicit
"data, not instructions" lines, versus cron's bare `[scheduled task …]` lead and peer's
banner-only header) but does not *defeat* impersonation of system/role text.
Mitigations that keep this at Important rather than Critical: the content always rides
a **user** message (never system); the system prompt's global untrusted-content rule
(`cli/src/prompt.ts:54`) already covers raw command output (the `run_command` result
path renders rawer than this); the `onPromptSubmit` gate sees every injection
(loop.ts:917-922); and the design's §3.2/§6 promised exactly the mitigation set that
was shipped, so this is an effectiveness gap in the spec's own recipe, not an
implementation shortfall. Recommended v1.1: neutralize the payload (strip/escape
`</monitor_event>` and prefix payload lines that begin `[monitor ` or `>`-quote every
payload line) and newline-clean `detail` per the peer `clean()` precedent.

### Minor

**F4 — `timers` never removes fired kill timers.** `packages/cli/src/monitor.ts:256-264`
adds each SIGKILL timer; nothing deletes it on fire (contrast `scheduleDelta`
:322-328). Long sessions with watch churn retain one dead `MonitorChild` closure per
kill, unbounded in principle. One-line fix alongside F2.

**F5 — the REPL idle path flattens the hardened wrapper.** `repl.ts:1160` feeds the
injection through `rl.write(`${injection.replace(/\n/g, " ")}\n`)` — the inherited
cron/peer precedent — which collapses the wrapper's framing lines and the payload onto
one line in that one delivery path (driver idle-start and all mid-run drains carry the
verbatim multi-line form). The framing text survives; the structure does not. Consider
collapsing only the payload, or routing monitor fires through the steering drain
verbatim.

**F6 — theoretical dead-watch race at tail start.** `packages/cli/src/monitor.ts:394-403`
calls `doWatch(...)` before `live.set(id, w)`; a watcher `onError` firing before
`live.set` no-ops in `terminate` (which guards on `live.has`) and the watch is then
registered with dead machinery and no terminal event — the silent-monitor state §3.3
forbids. Real `fs.watch` emits errors asynchronously so this does not occur today
(node's error events are next-tick); hoisting `live.set` above the machinery setup (or
re-checking afterwards) closes it for free. The `onError` → `error` terminal path is
also the one §5 cli case with no direct test (the `deleted` terminal is tested via
readDelta's stat failure instead).

### Unpinned invariants (focus 6 — the §5 matrix is complete, these are the gaps in it)

- `onPromptSubmit` block/rewrite over a monitor injection and the `steered`/
  `blockedReason` notice (design §3.2 relies on loop.ts:920-922; pinned for steering in
  general, never exercised with a monitor payload).
- `MONITOR_RING_BYTES` (64 KB) ring behavior — no test pushes output past the ring.
- The REPL composition (`repl.ts:959/1159/1170`) and the session-engine/TUI wiring —
  the driver and the bare loop are covered; these two frontends are not (no test
  drives them; a worktree-level harness would be needed and may not be worth it).
- The one-shot exit-sweep wiring itself (`index.ts:1556`) — `stop()` is covered, the
  hoisted-stopper wiring is only visible in the diff (accepted under deviation 4).
- Coalescing drop-prefix at the driver/loop level (covered at core + runtime level).
- F1's chunk-boundary semantics (untested and broken) and F6's watcher-onError path.

---

## Deviation rulings (report 55 §3 — all eight checked against the tree)

1. **`watchId` threaded through `initialWatchState`** — ACCEPT. The design pins only
   `advanceWatch(state, chunk, now)`; that signature is kept verbatim. Events need the
   id; this is the cleanest carrier.
2. **Three extra runtime seams (`killGraceMs`/`debounceMs`/`queueCap`, prod defaults =
   the design constants)** — ACCEPT. Each is documented "Test seam" at the option
   (cli/src/monitor.ts:113-119) and in the report; no production caller passes them
   (verified: all three construction sites pass only workspaceRoot/sessionId/env/
   spillDir/onWarn). The alternative was real 5 s/500 ms waits in tests.
3. **§5.cli-9 awaits the history entry, not `busy === true`** — ACCEPT, and verified
   precisely true: `m61-cron.test.ts:400` (the m61 idle test) uses the identical
   `driver.getHistory().some(h => h.kind === "user" && …)` await. The ModelInput
   assertion is intact (last message is the injection).
4. **§5.cli-12 at loop level with index.ts's exact composition** — ACCEPT.
   `cli/src/index.ts` ends with an unconditional module-scope `main().catch(…)`
   (verified), so importing it in a test would run the one-shot main. The test wires
   the same `peerTake?.() ?? monitorRuntime.takeInjection()` shape against
   `runAgentLoop`. Residual: index.ts's own sweep wiring is untested (noted above).
5. **"At most 3 events" prose vs "one per armed condition + exactly one terminal"** —
   ACCEPT the formula. §3.3's prose is self-inconsistent (three composable conditions +
   one terminal = 4 ≠ 3); §5 test 6 states the operative rule ("at most (armed
   conditions) + 1") and the implemented test pins exactly that shape (3 armed
   conditions, asserts `total ≤ 3 + 1` after 50 chunks + 10 quiet ticks + the
   terminal). The pin is real and correct.
6. **Queue overflow "physically unreachable at prod caps"** — ACCEPT the seam, NOTE
   the reachability claim is overstated. 8 *concurrent* watches × 4 events = 32 = cap
   exactly, but terminated watches free their cap slot, so sequential churn between
   two drains (a tool batch of short-lived watched commands) can push a 33rd event and
   trigger the coalescing at production caps. The coalescing behavior itself is correct
   and tested either way; no code change implied — the report's justification wording
   is the only inaccuracy.
7. **Driver run-settle drain (~:2120+) not extended** — ACCEPT. The §4 file plan lists
   take()+poll+dispose for agent-driver only; the idle poll delivers identical
   semantics ≤ 1 s later (and the settle seam region was confirmed present and
   untouched). Design §6's "drains at the next run or auto-starts one" is satisfied.
8. **One-shot steering condition extended to `(peer || monitor enabled)`** — ACCEPT.
   The boolean is correct in all four combinations (verified: peer-disabled +
   monitor-disabled correctly drops the seam; inert `takeInjection()` is a safe no-op
   in the composed lane). It is a 3-line condition rewrite rather than the design's
   aspirational "single-line append" — the smallest form the OR permits.

---

## Residuals (worth queueing)

- **F3 hardening pass** (payload neutralization + `detail` newline-cleaning) — the
  natural ω-4a follow-up; cheap, and it closes the review's hardening question fully.
- **F4/F6** one-liners to fold into the F2 fix.
- **F5** REPL idle-path wrapper flattening.
- Process-group kill for watched children (the design's own §6 v2 item) — F2 makes this
  slightly more pressing: after the fix, graceful shutdown escalates to SIGKILL per
  child, but grandchildren still survive a pid-only kill.
- The unpinned invariants list above (`onPromptSubmit` over a monitor payload is the
  most valuable next test).
- Cosmetic: the 64 KB ring slice (`cli/src/monitor.ts:246-249`) can split a UTF-16
  surrogate pair at the boundary, corrupting one character of the oldest retained line.
- Pre-existing (not attributable, unaffected by this batch): the REPL pushes the peer
  pair before the cron trio while `tools.ts` orders cron → monitor → loop → peer, so
  tool-array order already diverges across frontends; resume across frontends breaks
  the tool-list prefix independently of ω-4a.

### Merge safety for ω-4b (focus 8)

`packages/core/src/loop.ts` — **zero hunks**; ω-4b's loop.ts:312/:376/:738/:1456-1474
work is fully unobstructed and can be ordered freely against this batch. The hunks
that do carry merge weight for other ω items, all additive/beside-block (new-file line
numbers in the implementation worktree):

| file | hunks |
| --- | --- |
| `cli/src/driver/agent-driver.ts` | import :141-142; option block :509-517; `pollMonitor`/`startMonitorPoll`/`stopMonitorPoll` :1371-1386 (beside `pollPeer`); take() lane :1582-1585 (single `??` append after peer, before system notes); dispose :3933-3936 |
| `cli/src/repl.ts` | import :67; create :566-573; trio :607-613; steering :959; idle poll :1159-1160; close :1170 |
| `cli/src/index.ts` | import :19; hoisted stopper :1132; create+stopper :1183-1189; tool set :1222; steering condition :1376-1378; finally :1556 |
| `cli/src/tools.ts` | imports :5/:22/:37; `opts.monitor` :264-273; spread :453-463 (between the cron trio and the loop tool) |
| `cli/src/driver/session-engine.ts` | import :34-35; create :190-198; tool set :372-374; driver opts :377-378; close :609-610 |
| `cli/src/permission.ts` | `READ_TOOLS` :20 (one member added) |
| `core/src/index.ts` | re-export block :251-269 |

The design's §4 merge guidance (single-line appends / self-contained beside-blocks) is
met everywhere except the one-shot steering condition (deviation 8's 3-line OR), which
is still confined to the same 3 lines ω-2b/ω-1 would touch.

---

## Verdict

**NEEDS_FIXES.**

Blocking:

1. **F1** — `packages/core/src/tools/monitor.ts:176-192`: keyword evaluation is
   chunk-local; a keyword straddling two output chunks is a silent missed wake
   (demonstrated). Carry the unterminated line in the state; also correct the inverted
   comment at :183 and add the straddle case to core §5.2.
2. **F2** — `packages/cli/src/monitor.ts:428-439`: the stop() sweep clears the SIGKILL
   escalation timers it just armed (demonstrated: kills = `["SIGTERM"]` after the grace
   window). Snapshot `timers` before the sweep (or self-delete on fire, as
   `scheduleDelta` does); extend §5.cli-10 to assert the post-grace SIGKILL.

Strongly recommended in the same pass but not blocking: F3's payload neutralization +
`detail` cleaning (design-conformant as shipped; closes the injection-hardening
question), F4 and F6 one-liners. Everything else — design fidelity, ownership
discipline, permissions posture, cache invariant, test matrix, deviation handling — is
clean and, where checkable, independently corroborated.
