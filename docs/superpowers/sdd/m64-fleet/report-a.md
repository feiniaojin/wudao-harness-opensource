# M64 Fleet — Batch A (对等消息 / Peer Messaging) Report

Branch `feat/m64a-fleet` (from `main` @ `4ab0ca4`). Scope: spec
`docs/superpowers/specs/2026-08-18-m64-fleet.md` §A EXACTLY — the model
tools `list_agents`/`send_message`, per-session UDS inboxes with the
on-disk registry, delivery through the steering rail, the three-state
inbound policy with the bypass classification matrix, untrusted-message
semantics, throttling, and the cache assertion. **NOT in scope** (later
batches): §B agent-memory, §C teammates, cross-machine relay.

Full `pnpm -r build && pnpm -r test` green (after fix round 1): cli
**2007** (64 new peer tests), core 745, evals 86, providers 246, web 499,
slack 68, server 33, desktop 21.

| Commit | Item |
| --- | --- |
| `b10288a` | feat(cli): m64a peer package — UDS inboxes, three-state inbound, registry, tools |
| `06f18fe` | feat(cli): m64a wire peer messaging into every frontend |
| `64ef237` | test(cli): m64a peer deterministic suites — 54 tests |
| `5c569d0` | docs: m64a peer messaging — README section, --name flag, env vars, settings keys |

## Architecture

New package folder `packages/cli/src/peer/` (six modules, one barrel) +
wiring in tools/driver/session-engine/repl/index/TUI/hooks-config/prompt/args.

```
peer/
├── defs.ts      shared knobs (caps, windows, env names) + the reserved
│                isolatePeerMachines interface slot (spec: 不做,记接口位)
├── protocol.ts  newline-JSON frames: auth-peer / auth-self(token first
│                frame) / message / report + acks. Bounded (64KB/frame,
│                100 frames/conn, 8KB text).
├── inbound.ts   pure engine: peerInbound resolution + classification
│                matrix + throttle lanes + hold lifecycle + rendering
├── registry.ts  <globalHome>/run/u<uid>/registry.json (0700 = OS-user
│                isolation), liveness probing/pruning, naming, addressing
├── inbox.ts     the UDS net.Server per session + the one-shot client
├── runtime.ts   the orchestrator (one per session; inert under refusal)
└── tools.ts     list_agents + send_message (buildTool, fail-closed)
```

## Spec item → implementation

- **模型工具 `list_agents`/`send_message`** — `peer/tools.ts`; top-level
  only, FIXED position in the tool array (after the cron trio; the
  tool-list prefix stays byte-stable all session). Inert runtimes still
  register the pair — the tools answer with the refusal (fail-closed, the
  cron-trio posture).
- **每会话 UDS 收件箱** — `<globalHome>/run/u<uid>/<session>.sock` (0600;
  the `u<uid>` dir 0700 — a SHARED `WUDAO_GLOBAL_HOME` still isolates OS
  users) + a registry entry `{sessionId, name, socket, pid, startedAt,
  tier}`. Bad rows skipped; dead pids/missing sockets pruned on the next
  listing (self-healing — a crashed session leaves discovery on its own).
  Long ids hash the socket name under the 104-byte sun_path limit.
- **`WUDAO_MSG_SOCKET`/`WUDAO_MSG_TOKEN` for hooks** — the runtime fills
  `peerHookEnvBox`; `scrubbedEnv()` re-adds exactly this pair AFTER the
  credential scrub (the scrub drops both patterns by design — the re-add
  is the spec's deliberate capability handoff). Pinned by a test that
  fires a real `onNotification` hook command and reads back the env.
- **Token first-frame self loopback** — `auth-self {token}` marks the
  connection `self`: trusted SOURCE (operator-configured hook), still
  untrusted CONTENT (the same banner as hook stdout). Wrong token →
  `unauthorized` + close. Pinned with a real child process.
- **Sandbox toggle** — `--sandbox` (or `WUDAO_SANDBOX=1`) keeps the inbox
  OFF unless `WUDAO_PEER_SOCKET=1` explicitly re-enables it.
  `WUDAO_DISABLE_PEER=1` is the general kill switch.
- **投递时机** — `runtime.takeInjection()` is drained (a) by the driver's
  steering `take()` AFTER the cron lane (between tool calls, before each
  model call — never interrupts a running tool), (b) by the 1s idle poll
  and the run-settle seam (空闲即新开 turn). Same rail as M61 cron; the
  M63-B system lane stays strictly separate.
- **入站三态** — `peerInbound: accept|hold|refuse`, two layers (global +
  project/local following the M62 local tier). **Project/local `refuse`
  overrides everything** (refuse is pure tightening — cloneable tiers may
  impose it); `accept` from a cloneable tier is DROPPED (a clone must not
  loosen inbound handling; global tier is the only place accept lives).
  Unset → tier matrix.
- **Bypass matrix** (test-pinned): normal→normal = accept; bypass→normal
  = **hold**; normal→bypass = **refuse** (bypass receivers accept only
  bypass senders); bypass→bypass = accept; self = accept. Sender tier =
  registry entry cross-checked against the declared tier (either signal
  of bypass → bypass: claiming privilege only buys the claimer a hold).
  Receiver tier reads the LIVE mode (shift+tab flips it).
- **Hold dialog** — parks through the driver's `askPermission` seam with
  an explicit summary (`peer message from <name> (tier t): <preview>`);
  the TUI/web/Slack prompts render it, headless parks it as
  `pendingPermission`. `peerDialogExpiry` default 5min (`"never"` legal);
  expiry = discard + `expired` report; a late answer to an expired hold is
  a no-op. The REPL uses `rl.question` (its established approval rail).
- **Hold cap 100 / refuse silent / reports** — over-cap holds denied
  outright; refused messages produce no hold/dialog/injection at the
  receiver (silent) while the sender's tool reports the refusal line.
  Hold outcomes (`delivered`/`denied`/`expired`) ride back over the
  sender's own inbox as `[peer report]` notes carrying the sender's
  original message id (correlatable with the send_message result).
- **不可信消息语义** — every delivered note carries the banner (cannot
  approve permissions / change config / commands are PLAIN TEXT); the
  standing rule sits in the system prompt's `# Peer messaging` section
  (session-static tail — absent when the surface is off = byte-identical
  pre-M64 prompt, pinned). In auto mode the SIDECAR reviews each inbound
  message before delivery (`check("peer_message", {text, from},
  {untrusted:true})`; a high verdict denies) — "转述的批准" is untrusted
  input.
- **节流** — per-sender sliding window (20/60s), same-sender+text dropped
  inside 30s, accept-queue cap 50 (holds are a separate 100-cap queue:
  待读 = awaiting read, a parked hold is awaiting a human).
- **缓存断言** — the mid-turn test pins: delivery lands as the TRAILING
  user message of the next model call and call 1's messages are a
  byte-identical PREFIX of call 2's. Delivery rides the between-turns
  channel only.
- **命名** — `--name <v>` (new flag, both forms + single-dash) or
  `/rename` (the driver follows it into the registry); default = cwd stem
  + 2-char suffix; same-name live sessions take variant names (fresh
  suffixes, then `-2`/`-3`…); same-name addressing is ambiguous BY NAME
  and disambiguates by the SHORT ID (the session id's 8-char TAIL — the
  head is the shared `wudao-` prefix, which identifies nothing).
- **isolatePeerMachines** — reserved interface slot in `defs.ts`, no
  implementation (spec: no cross-machine relay).

## Tests (54 new, deterministic, real sockets on tmpdirs)

`packages/cli/tests/peer-m64a.test.ts` (39) — codec round-trips/rejects,
the full bypass matrix, peerInbound resolution (veto/tightening/invalid),
naming + variants + short-id rules, registry bad-entries/corrupt-file/
path-hash, engine lanes (duplicate/rate/50 cap/100 hold cap), dialogExpiry
sweep + late-answer no-op, approve/deny outcomes, untrusted rendering
(a command inside a message is ONE plain note), system-prompt on/off byte
stability, sandbox/kill-switch gates, `--name` parsing.

`packages/cli/tests/peer-m64a-sockets.test.ts` (25) — real runtimes over
real UDS sockets in per-test `WUDAO_GLOBAL_HOME` tmpdirs: the tools
(list/send/[you]/short-id/unknown/validation), duplicate drop over the
wire, self loopback, the three states incl. dialogExpiry discard + the
expired report, refuse silence, the bypass matrix over the wire, the
registry-tier cross-check (crafted frame), the subprocess token loopback
(right/wrong token, real child), the hook-command env exposure after the
scrub, inert runtimes (fail-closed tools, sandbox override, unregister on
stop), and the driver: mid-turn delivery + byte-identical-prefix cache
assert, idle auto-start, the approval dialog parking as a permission ask.

## Frontend wiring

- **Driver (TUI / `wudao ui` / Slack)** — full: steering lane, idle poll,
  settle seam, hold dialog via the ask seam, rename follow, dispose stops.
- **REPL** — steering take merged after cron; `rl.question` dialog.
- **One-shot (`-p`)** — inbox + steering take between tool calls; a `-p`
  session receives with the same dialogExpiry (unanswered holds expire,
  per the spec's "-p 会话同样持有期限"); the hoisted stopper runs on every
  exit path.

## Fix round 1 (review QUALITY ✅ SPEC ❌ → fixed)

1. **Report lane hardening (MEDIUM·安全)** — the `report` frame path no
   longer bypasses the untrusted machinery: the codec caps + single-lines
   `messageId` and `by` (64 chars, control chars stripped — they are
   attacker-shaped free text); the note renders through the CONSTRAINED
   template `formatReportNote` (fixed shape over sanitized fields, never
   raw payload text), re-sanitized by `formatPeerInjection` (defense in
   depth); PEER-sourced report frames run `reviewMessage` exactly like
   peer messages (self-sourced skip it, like self messages); the wrong
   protocol comment (messageId = the SENDER's original frame id carried as
   `originId`, not "the receiver's held id") is fixed.
2. **Live tier (MEDIUM)** — `setTier` is now AUTHORITATIVE from its first
   call (moves the classification input AND the registry entry together);
   the driver's `setMode` calls it on every mode change (one choke point:
   TUI / `wudao ui` / Slack — shift+tab now propagates), and the REPL's
   mode cycle calls it too. Pinned: `runtime.setTier` flips the matrix
   (hold → accept) + the registry; `driver.setMode` reaches `peer.setTier`.
3. **Pre-delivery review everywhere (MEDIUM)** — the shared
   `sidecarMessageReview` factory wires `reviewMessage` at ALL four
   construction sites (TUI, session-engine, one-shot, REPL — the last two
   were missing it). Pinned: a message the review refuses acks `denied`
   and never reaches the steering lane; a passing review delivers with the
   reviewer seeing text + sender; peer report frames are reviewed too.
4. **Tool text (LOW)** — `send_message`'s `to` description now says the
   short id is the session id's LAST 8 chars (any unique ≥4-char suffix),
   matching the resolver.
5. **`peerDialogExpiry` everywhere (LOW)** — the shared
   `readPeerDialogExpiry` helper threads the setting at TUI / one-shot /
   REPL / session-engine (previously session-engine only).
6. **Accepted deviations (LOW·accept+document)** — see notes 6 and 7.
7. **Follow-up found while fixing (would have been a blocker):** the
   session-engine's peer construction sat BEFORE `driverBox`'s declaration,
   and `registerPeerSession` reads the tier closure AT CONSTRUCTION — the
   TDZ throw was swallowed by the registration catch, so every
   `wudao ui`/Slack session silently failed to register (no inbox entry,
   then bind EACCES from the never-created run dir; surfaced as test-log
   noise). Fixed by constructing the runtime after `driverBox` exists, plus
   the inbox now mkdirs its run dir independently of registration; pinned
   by a `createDriverSession`-level registration test (the entry is live
   and a same-home runtime delivers to it).

## Notes & concerns

1. **Tier cross-check caveat:** the registry entry is same-user writable,
   so the tier signals are defense-in-depth against COMPROMISED SESSIONS,
   not against a hostile local process — the OS-user boundary is the
   transport trust (same posture as CC's local-first design).
2. **Pre-existing flake (now quieter): `hooks-config-m63c.test.ts` ("batch 3 finished"
   rewake, a 300ms wait) intermittently fails under FULL-suite load (it
   passes in isolation and in most full runs; observed twice in five full
   runs). Not touched here — noting for the record.
3. **One ts quirk worked around:** a `peerRuntime` reference directly in
   `runReal`'s `finally` failed typecheck with TS2304 despite being
   in-scope per the AST; replaced with a hoisted `stopPeer` closure
   (also correct for early returns inside the try).
4. **Registry write races:** last-writer-wins on concurrent
   read-modify-write is accepted (self-heals via liveness pruning) — the
   CC-shaped local-first trade; a lock file would be the next step if
   real-world registration races ever show up.
5. **Batches B (agent-memory) and C (teammates + det-50 assembly)** are
   untouched; det-50 lands with C per the spec's batch plan.
6. **Naming deviation (review-accepted):** when an EXPLICIT name collides
   with a live session, registration falls back to a fresh cwd-stem name
   rather than `<name>-2` (the spec's 变体名 applies to the DEFAULT
   stem-suffix track; numbered variants exist there). `/rename` performs
   no uniqueness check (the M55 store semantics own renames). Ambiguity
   stays resolvable either way: same-name live sessions are ambiguous BY
   NAME and addressable by the short id.
7. **Duplicate-drop consumes a rate slot (review-accepted):** a
   short-window duplicate still pushed one entry into the sender's
   sliding-window rate budget before being dropped — a harmless
   TIGHTENING (bounded double-counting inside one window), kept rather
   than reorder the throttle checks.
