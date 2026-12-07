# ω-3a — WS mutation idempotency vault (wudao import report)

**Imported from:** nanobot `channels/websocket/runtime.py` — `_WebUIRequestOperation`
(:366-396), the vault (:1353-1400); commits `e51ffc89`, `2b6a0443`, `c27b1f14`.
Evidence: research sweep 37 §1.1B (queue item 1, pre-approved M).
**Landed in:** `packages/server/src/index.ts` + `packages/server/PROTOCOL.md` (server
half), `packages/web/src/protocol.ts` (client half). Zero new dependencies.

## The bug this closes

`packages/web/src/protocol.ts` failed `pendingOps` wholesale on any socket close
(`onClose` → `failPending`) and queued only `setMode` for replay. A submit lost
mid-disconnect was silently dropped: the user's message vanished with no
re-execution and no surface saying so. Reconnects are routine (laptop sleep,
server restart, network flap), so this was a real data-loss path, not a
theoretical one.

## Design: what maps from nanobot, what differs and why

| nanobot | wudao adaptation | why |
| --- | --- | --- |
| Vault keyed by client `request_id` (a string, `[A-Za-z0-9._:-]{1,128}`) | Keyed by `cid` + the op envelope's existing numeric `id` (`\`${cid}:${id}\``) | wudao's protocol already carries an op id — the instruction was to key on it rather than invent a parallel id space. But wudao's ids are **per-client-process monotonic and restart at 1 on every page load**, unlike nanobot's client-minted strings. Keying on the raw id alone would let a reloaded page stale-JOIN (same id, same text → cached result, message never runs — the exact bug class being fixed) or stale-CONFLICT against the previous page within the 5-min TTL. The optional `cid` qualifier (one mint per `WudaoClient`) namespaces the keyspace; reconnect = same cid (hit), reload = new cid (fresh). |
| Entry `{action, sha256(payload), task, completed_at}` | Entry `{action, digest, done, ok/err, completedAt, joiners[]}` | Same stored knowledge. wudao has no `asyncio.Task`: the "in-flight handle" is the wrapped `reply` — the first reply settles the entry; joiners are reply closures flushed at settle time. Works uniformly for sync driver calls (submit replies synchronously — the in-flight window is one tick, the cache still prevents the double run) and async ones (resume/plugin ops — real join window). |
| Digest = sha256(json.dumps(payload, sort_keys, separators)) | Digest = sha256(canonicalJson(op)) over the WHOLE op object (action + fields, keys sorted at every depth, compact) | Same canonical-JSON discipline (key order must never change the digest). Covering the action in the digest makes it the stronger form of nanobot's `action != action OR digest != digest` check — digest equality implies action equality. |
| 409 HTTP-style response on id reuse with different payload | `reply(undefined, "conflict: op id N was already used for a different mutation")` | wudao's error envelope is the `err` string on the existing `{t:"result"}` frame — there is no status-code channel. Same contract, native idiom. |
| TTL result cache 5 min / max 256 completed / prune oldest | Same numbers, same lazy prune (on vault access), `idempotency.{ttlMs, maxEntries, now}` options | `now` seam replaces nanobot's `time.monotonic()`; tests inject a mutable clock instead of fake timers (the repo's server tests poll with real time; the web tests use injected timer seams). In-memory by design in both: a server restart forgets the vault and the replay simply re-executes. |
| Per-connection `asyncio.Lock` so mutation replies stay ordered per UI, and a replayed op becomes the predecessor for later mutations | **No lock.** wudao's dispatch is synchronous per frame (execution happens in ws-message arrival order); result frames were never ordered across ops — the documented contract is "exactly one result per op, correlate on id" | The task's boundary: match wudao's existing concurrency idiom, introduce no global lock. Execution order (what nanobot's lock actually protects) is already arrival-order here. |
| Delivery tasks keyed `(connection, request_id)` — each requester's connection gets the outcome; a dead connection's delivery is a no-op | The requesting `ws` is threaded into `handleFrame`; the original frame's delivery is skipped when its socket is no longer the authenticated client (joiners still get theirs; no joiner → the outcome waits in the cache) | wudao has ONE authenticated client slot, so nanobot's per-connection delivery degenerates to "deliver iff the requester is still the live client" — otherwise the original's result would land on the new client as a duplicate frame under the same id. |
| Vaults WebUI mutations (their action set) | Vaults wudao's MUTATIONS: `submit`, `interrupt`, `setMode`, `answerPermission`, `resume`, `rewind`, `switch`(with n), `settingsSaveKey`, `settingsSet`, `recentWorkspaces`(with add), `switchWorkspace`, `panelRootSet`, `agentRootSwitch`, `attachmentSave`, `pluginMarketAdd/Update/Remove`, `pluginInstall/Uninstall/Enable/Disable`. Reads are NEVER vaulted | Reads must stay fresh: a TTL-cached `sessions`/`fileTree`/`settingsStatus` would serve stale data — the vault buys exactly-once side effects, not caching. Dual-form ops vault only the mutating form. Note `attachmentSave` is vaulted precisely because it is NOT idempotent (each call mints new refs — a blind retry would duplicate admitted images). Ops without a `cid` (old clients) keep the pre-ω-3a execute-every-frame behavior — fail-open backward compatibility. |
| Client re-sends in-flight ops after re-auth | Same, restricted to `isRetryableMutation(op)` (mirror of the server set); the pendingOps entry keeps the caller's promise alive across the drop; the replay queue is rebuilt from pendingOps on every close; flushed under ORIGINAL ids right after the (re)auth state frame, before the queued `setMode` | Chronological order (replayed ops predate anything clicked while offline). Terminal states (user close, 4401, reconnect disabled, gave-up) fail the queued mutations — they must not dangle forever. |

### Protocol-shape discoveries

- **Existing ids reused**: the op envelope's `id` is the vault key (with the
  qualifier below). The `{t:"result", id}` correlation contract is untouched.
- **One optional field added**: `cid` on the op envelope
  (`{t:"op", id, cid, op}`), documented in PROTOCOL.md. Absent on old clients →
  op not vaulted (today's behavior). This is the minimum shape change that
  makes keying on the existing ids safe given they restart per page load.
- The result-frame contract still holds per received op frame: every op frame
  gets exactly one result (a joined retry gets the outcome via its own
  delivery), and a lost result frame is recoverable by retry — the vault
  serves the cached outcome.

## Tests (deterministic, both sides; TDD RED-first)

Server — `packages/server/tests/idempotency.test.ts` (10 tests, counting driver
+ a manually-deferred `resume` to hold the in-flight window open):

1. same id+digest twice in-flight → ONE execution, both callers get the result (join).
2. same id different payload / different action → explicit `conflict` err, no second execution.
3. completed result re-served after reconnect without re-execution (TTL cache, execution counter pinned).
4. in-flight mutation survives the drop: retry on the NEW socket joins and resolves there (one execution across both sockets).
5. TTL bound: expired entry forgotten → retry re-executes (injectable clock).
6. 256-entry cap: oldest completed pruned, recent entries stay cached (257 completed ops, counters pinned).
7. different client instance (page reload) = fresh keyspace: same id+payload → new execution, no spurious conflict.
8. ops without `cid` (old clients) not vaulted: every frame executes.
9. reads never vaulted: same id twice re-executes.
10. dual-form ops: only the mutating form vaulted (`switch` n / `recentWorkspaces` add).

Client — `packages/web/tests/protocol.test.ts`, new
"ω-3a reconnect replay" block (9 tests, in-memory fake WS + injected timers):

1. submit in flight at drop → replayed on the next socket with its ORIGINAL id + same cid; promise resolves via the replay.
2. the submit promise stays PENDING through the drop (no silent loss).
3. non-retryable op (read) still fails on the drop and is not replayed.
4. replayed mutations keep send order.
5. gave-up (reconnect cap) fails the queued mutations.
6. 4401 (auth failed) fails the queued mutations — terminal.
7. user `close()` fails the queued mutations.
8. queued setMode flushes AFTER the replay (order pinned).
9. every op frame carries one stable per-instance cid; two clients differ.

RED was confirmed before implementation (server 6/10 failing on the new
behavior; web 5/9 — the remainder are baseline pins of today's behavior that
must stay green, and did).

## UI follow-up

**None required.** The protocol-level behavior is fully contained in
`protocol.ts`: pending mutation promises simply live across the drop and settle
via the replay, so every existing awaiting surface (composer, panels) behaves
correctly without changes. If the UI later wants to *show* "replaying after
reconnect" as a state, a snapshot field would be the seam — deliberately not
added here (protocol boundary, and no current consumer).

## Verification

- `pnpm -r build` exit 0. (The known cold-dist race hit on the first run —
  slack's tsc resolving `wudao-harness/*` while cli's dist was still
  building, TS2307 — the documented pre-existing flake; the cli package
  filter is `wudao-harness`, not `@wudao/cli`. Building it first, then the
  full `-r build` passes.)
- `pnpm --filter @wudao-org/server test`: 52/52 (4 files, incl. the 10 new).
- `pnpm --filter @wudao-org/web test`: 549/549 (39 files, incl. the 9 new — green
  beside the parallel UI workstream's files).
- Every package green on a clean-built workspace: server 52, desktop 21,
  core 745, web 549, providers 246, slack 68, evals 86, cli 2300 (its full
  standalone run). Two load flakes appeared during full-suite runs and were
  each verified green standalone on an otherwise-idle machine — core
  `write-verify` (py_compile 500ms subprocess budget under monorepo load:
  20/20 standalone) and cli `agents-scope`/`hooks-config-m63c` (temp-dir
  rmdir ENOTEMPTY + a 5s hook-sink timeout under load: 31/31 standalone);
  neither package is touched by this diff.
