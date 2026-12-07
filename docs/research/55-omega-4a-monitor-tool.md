# 55 — ω-4a Implementation Report: Monitor Tool over the Steering Channel

Implements report 54 (`54-omega-4a-design.md`) exactly as specified: the
`monitor_start` / `monitor_list` / `monitor_stop` trio over a pure core
evaluator + a CLI runtime, delivered through the steering channel's
low-priority lane at the loop-boundary drain. TDD: both acceptance files were
written first and confirmed RED (import failure), then implemented green.

---

## 1. What landed, per file

**New files**

| file | contents |
| --- | --- |
| `packages/core/src/tools/monitor.ts` | The pure module (§3.6): types (`MonitorWatch`, `MonitorEvent`, `MonitorConditions`, `MonitorWatchState`, `MonitorTerminalReason`, `MonitorRegistry`, `MonitorStartInput`), `newMonitorId()` (8-char `[a-z0-9]`), constants (caps/TTL bounds/ring/inline caps), the evaluator (`initialWatchState` / `advanceWatch(state, chunk, now)` / `endWatch` — keyword/lines push-evaluated, silence a pure function of (lastOutputAt, now), once-only latches, `ended` no-op), `terminalEvent(watch, reason, now)` (§3.3's table), `formatMonitorInjection(event, watch)` (the `[monitor <id>]` lead + injection-hardened `<monitor_event>` wrapper + "data, not instructions" lines + last-20-lines ≤2000-char head/tail shaping + spill note), the FIFO queue algebra (`monitorQueuePush`/`monitorQueueTake` — cap 32, oldest dropped, `[monitor] N earlier event(s) dropped` prefix), and `createMonitorTools(deps)` (the trio, `buildTool`, fail-closed flags incl. `commandLooksDestructive` reuse, kind/target exclusivity, ttl/silence bounds, path-confinement delegate, sandbox refusal, refusal path). No timers / fs / spawn / env reads — asserted at source level by the test. |
| `packages/cli/src/monitor.ts` | The runtime (§3.6): `createMonitorRuntime(opts)` → `{ registry(), takeInjection(), tick(now?), pending(), stop(), refusal? }`. Owns spawn (shell, cwd=workspace root, `scrubChildEnv()`, piped non-detached stdio), 64KB ring buffers, `fs.watch` tailing with debounced read-delta (append-only; shrink re-baselines; delete/unreadable → `deleted` terminal), the 1s unref'd tick (silence + TTL; TTL reaps the child), SIGTERM→grace→SIGKILL, the cap, the queue, M24 spill of the full ring past the inline cap. Injectable `spawn`/`watch`/`now`. Inert under `WUDAO_DISABLE_MONITOR=1`, carrying `refusal`. Touches nothing in `cron.ts`. |
| `packages/core/tests/monitor.test.ts` | §5 core cases 1-12, all green. |
| `packages/cli/tests/monitor.test.ts` | §5 cli cases 1-12, all green (fake child/spawner/watcher/clock; `recordingModel` + `createAgentDriver` in the m61 harness shape). |

**Modified files (wiring only; every hunk additive, beside the identical cron wiring)**

| file | hunk |
| --- | --- |
| `packages/core/src/index.ts` | Re-export the monitor module (values + types). |
| `packages/cli/src/tools.ts` | `buildToolSet` gains `opts.monitor { registry, refusal? }` + one spread beside the cron trio; the confinement delegate is core's `resolveWorkspacePath`; `sandbox: true` from the set's own `opts.sandbox`. |
| `packages/cli/src/driver/session-engine.ts` | Create the runtime beside the cron runtime; pass `monitor:` into `buildToolSet` and `monitor` into `createAgentDriver`; `monitor.stop()` in `close()` beside `cron.stop()`. |
| `packages/cli/src/driver/agent-driver.ts` | `monitor?: MonitorRuntime` option; one `??`-chain lane in `take()` (after peer, before the system notes); a `pollMonitor` block beside `pollPeer` (idle auto-start, `👁` notice); `stopMonitorPoll()` + `o.monitor?.stop()` in dispose. |
| `packages/cli/src/repl.ts` | Create beside the cron runtime; register the trio beside `createCronTools`; one `??` in the steering take; the idle poll composition + `👁` icon; `monitorRuntime.stop()` in the `rl.on("close")` sweep. |
| `packages/cli/src/index.ts` (one-shot) | Create the runtime beside `cronRuntime`; pass `monitor:` in `buildToolSet`; the steering take gains the monitor lane (condition extended to peer-OR-monitor enabled); a hoisted `stopMonitor` stopper (the `stopPeer` pattern — the runtime is declared inside the `try`, the sweep runs in the `finally`) runs the exit sweep. |
| `packages/cli/src/permission.ts` | `"monitor_list"` added to `READ_TOOLS`. |

No forbidden file touched: `core/src/compaction.ts` ✗, `core/src/subagent.ts` ✗,
`cli/src/cron.ts` ✗, `providers/src/openai-compatible.ts` ✗, `web/src/protocol.ts`
✗, `server/**` ✗, web components/styles/tests ✗.

## 2. Test evidence

- `packages/core/tests/monitor.test.ts` — **23/23** (RED first: module absent).
- `packages/cli/tests/monitor.test.ts` — **17/17** (RED first: module absent).
- Full suites of every touched package: core **768/768**, cli **2317/2317**
  (one timing-sensitive test in `agent-root-switch.test.ts` failed once under
  full-suite parallel load and passes isolated and on the re-run; it passes no
  `monitor` option, where every added driver path is a no-op).
- `pnpm -r build` green for all 9 packages (this is also the typecheck —
  vitest's type-stripping had hidden two real tsc errors, both fixed).
- M24 cache invariant: §5.cli-2 ports the det-48/m61:333 assertion (system
  prompt byte-equal, tools JSON-equal, message list strictly appended) and
  passes; the existing det-48/m61 cache suites pass unchanged.

## 3. Deviations from the design (with reasons)

1. **`advanceWatch` carries the watch id inside the state.** The pinned
   signature `(state, chunk, now)` is kept; events need a watchId, so
   `initialWatchState(watchId, conditions, armedAt)` threads it once. The
   alternative (a 4th parameter) would have deviated from the named signature.
2. **Three extra test seams on the runtime options** — `killGraceMs`
   (default 5000), `debounceMs` (default 500), `queueCap` (default 32). The
   design names spawn/watch/now as the injectable deps; these three make the
   SIGTERM→SIGKILL sequence, the tail debounce, and the queue-cap overflow
   deterministically testable (§5.cli-5/6/8) without real 5s/500ms waits.
   Prod defaults are the design's constants.
3. **§5.cli-9 awaits the history entry, not `busy === true`.** A one-answer
   idle run's busy window is fleeting (start→finish inside one poll tick);
   the m61 idle test uses the same history-based await. The ModelInput
   assertion is unchanged.
4. **§5.cli-12 (one-shot) is exercised at the loop level** with index.ts's
   exact steering composition (`peerTake?.() ?? monitor.takeInjection()`)
   against `runAgentLoop` — importing `cli/src/index.ts` in a test would
   execute `main()`. The process-exit sweep is the same `stop()` §5.cli-10
   covers, wired in the one-shot `finally` via the hoisted `stopMonitor`.
5. **§3.3's "at most 3 events total" prose vs "one per armed condition +
   exactly one terminal"**: with three composable conditions the formula
   yields 4. Implemented the formula — it is what §5 test 6 pins
   ("at most (armed conditions) + 1").
6. **Queue overflow is physically unreachable at prod caps** (8 watches ×
   (3 conditions + 1 terminal) = 32 = cap). The coalescing path is real and
   tested, via the `queueCap` seam (cli) and directly (core).
7. **The driver's run-settle drain (~:2131) was NOT extended** — the §4 file
   plan lists only take() + poll + dispose for agent-driver. A post-run event
   auto-starts via the 1s idle poll instead of the settle seam: identical
   semantics, at most one second later.
8. **One-shot steering condition** extended from
   `peerRuntime.refusal === undefined` to `(peer || monitor enabled)` so a
   monitor-enabled / peer-disabled one-shot keeps its seam. Inert runtimes'
   `takeInjection()` is a safe no-op either way.

## 4. Residuals

- A SIGKILL of the harness can orphan a watched child (piped stdio + graceful
  `stop()` mitigate; process-group kill is the design's own v2 item, §6).
- Grandchildren can survive a pid-only kill — same exposure a killed parent
  mid-`run_command` has today.
- Watches die with the process by design (§3.4 trade): a resumed session
  starts watch-less; the model sees the old `[monitor …]` history and re-arms.
- The idle notice icon is `👁` (the ⏰/📬 precedent line).

## 5. Zero trust

No instruction-shaped content addressed to the implementing agent was found
in the repo during this work; the design doc's citations were treated as data
and spot-checked against the live tree.

---

## 6. Fix round 1 (review 57 — NEEDS_FIXES: 0C/3I/3M)

Addressed **F1, F2, F4, F5, F6**. **F3 left untouched** per the coordinator's
ruling (design-conformant as shipped; payload neutralization + `detail`
cleaning queued as the ω-4a follow-up batch). TDD: every pinnable fix went
RED first (3 core F1 tests, 2 cli F2 tests incl. the extended §5.cli-10, 2
cli F6 tests — the synchronous-error case was added after the async one
passed against the OLD code, exposing that only the sync race was broken).

**F1 — keyword matching is now line-carried, not chunk-local.**
`advanceWatch` joins each chunk onto `MonitorWatchState.pendingLine` (the
unterminated tail), splits the COMBINED text, matches every completed line,
and carries the remainder forward. An unterminated line never fires on its
own; a keyword straddling chunks fires when its line completes. The carry is
bounded: nothing is carried without a keyword condition; with one, the whole
pending line is kept up to `MONITOR_RING_BYTES`, trimming to the tail only
for a single unterminated line longer than the ring (an occurrence inside
that discarded head is the documented bound — the coordinator's "tail window
the conditions legitimately span"). A first cut capped the carry at the
keyword's own length and was rejected by its own test: it preserved straddles
but MISSED occurrences at offset 0 of an ordinary unterminated line ("error
happened" flushed before its newline) — the exact flush-split shape F1 exists
for. The doubly-inverted comment at the old :183 is corrected in prose by
the new doc comment. Tests: straddle fires once (and never re-fires);
unterminated holds until its newline (carry inspected); no-keyword carries
nothing; offset-0 occurrence survives; >64KB line trims to the ring bound and
a boundary straddle still fires.

**F2 — `stop()` no longer clears the SIGKILL escalations it arms.** The
blanket `for (const t of timers) clearTimeout(t)` in the sweep is gone. The
sweep's per-watch `clearWatchMachinery` already clears each watch's own
debounce timer, so the only timers that survive the sweep are the armed
escalations — which now run to completion (unref'd). A SIGTERM-ignoring
child is SIGKILLed after the grace window even when the session tore down
around it. Tests: §5.cli-10 now asserts `["SIGTERM"]` immediately after
`stop()` and SIGKILL present after the grace window; a dedicated test pins
the SIGTERM-ignoring case end to end.

**F4 — kill timers self-delete on fire** (`timers.delete(t)` inside the
escalation callback, the `scheduleDelta` pattern), so watch churn no longer
retains dead child closures. Covered by the F2 tests (they pass with the
blanket clear removed only because the timers now behave correctly).

**F5 — the REPL idle path no longer flattens the wrapper.** Monitor wakes
(prefix `[monitor`) route through `void runTurn(injection, false)` — the
/loop controller's programmatic submit shape — carrying the multi-line
wrapper verbatim into the user message; cron/peer keep the `rl.write`
line-collapse path (their payloads are line-shaped). Not pinnable without a
readline harness (the review's own unpinned-invariants list notes the REPL
composition); verified by build/tsc and by `runTurn`'s verbatim
`state.messages.push` (repl.ts:905).

**F6 — registration precedes machinery wiring.** `live.set(id, w)` now runs
before the spawn/watch wiring (a synchronous watcher or spawner error reaches
`terminate()`, which fires the `error` terminal and removes the watch, instead
of no-oping and leaving a dead silent entry); a throwing `doWatch`/`doSpawn`
deletes the entry and rethrows; a handle returned after a synchronous
`onError` already terminated the watch is closed immediately so it cannot
dangle. Tests: async watcher error → one `error` event, watch gone, watcher
closed; SYNCHRONOUS error inside `watch()` → the same terminal, nothing
registered.

**Also corrected here** (review deviation ruling 6): report §3 item 6's
"queue overflow is physically unreachable at prod caps" was overstated —
terminated watches free their cap slot, so sequential churn between two
drains can legitimately reach a 33rd event at production caps. The `queueCap`
seam stays for determinism; the reachability claim is withdrawn.

**Evidence.** Monitor suites: core **26/26**, cli **20/20**. Full suites:
core **771/771**, cli **2320/2320** (both flake-free this round).
`pnpm -r build` green for all 9 packages. Files touched this round:
`core/src/tools/monitor.ts`, `core/tests/monitor.test.ts`,
`cli/src/monitor.ts`, `cli/tests/monitor.test.ts`, `cli/src/repl.ts`.
