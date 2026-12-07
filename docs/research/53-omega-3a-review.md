# 53 — ω-3a review: WS mutation idempotency vault + client replay

**Range:** `24848e3..688d9ea` (b096653 implementation + 688d9ea report doc), branch
`worktree-agent-a04efe0dbbc8acff0`, tree clean at review time.
**Scope touched:** `packages/server/src/index.ts`, `packages/server/PROTOCOL.md`,
`packages/server/tests/idempotency.test.ts` (new, 10 tests),
`packages/web/src/protocol.ts`, `packages/web/tests/protocol.test.ts` (+9 tests),
`docs/research/50-omega-3a-ws-idempotency-vault.md`. Nothing else — ownership
discipline holds (stat verified against both the review package and a fresh
`git diff --stat`; the review package body is **byte-identical** to the actual
`git diff 24848e3..688d9ea` after its 9-line header).

**Verdict line: 0 Critical / 0 Important / 2 Minor — CLEAN.**

Independent verification performed (both checkouts read-only; test re-runs were
executed from a `/tmp` copy of the implementation worktree so no tree was
mutated): server suite **52/52** (4 files, incl. the 10 new), web
`protocol.test.ts` **38/38** (incl. the 9 new), full web suite **533/533
runnable tests** (38/39 files — `tokens.test.ts` failed to *load* in the /tmp
copy only because it imports `apps/desktop/src-tauri/tauri.conf.json`, outside
the copied tree; a relocation artifact, not a code failure), and `tsc --noEmit`
exit 0 for both touched packages. The report's green/build claims are
corroborated except `pnpm -r build` monorepo-wide, which was not re-run.

## Verified (pass)

1. **Source pattern fidelity.** nanobot `channels/websocket/runtime.py`:
   `_WebUIRequestOperation {action, payload_digest, task, completed_at}`
   (:367-373), the vault (:1353-1410 — sha256 over `json.dumps(payload,
   sort_keys=True, separators=(",", ":"))`, prune-on-access, `action != action
   OR digest != digest` → 409, retry joins the original `asyncio.Task`),
   `_prune_webui_request_operations` (:1412-1430 — TTL `_WEBUI_REQUEST_CACHE_TTL_S
   = 5*60` :102, cap `_WEBUI_REQUEST_CACHE_MAX = 256` :103, completed-only
   pruning, oldest evicted). The wudao port (`packages/server/src/index.ts`)
   keeps the same numbers, the same `now - completedAt >= ttl` semantics, the
   same completed-only pruning, and adds prune-at-settle (:490) — strictly
   stronger than the source's access-time-only prune.
2. **Join-not-reexecute.** In-flight duplicate → `existing.joiners.push(reply)`
   (index.ts:465) and return — no second dispatch; the first reply settles the
   entry and flushes joiners synchronously (:480-491). Pinned by server test 1
   (one `driver.resumes` execution, two result frames, identical `ok` shape).
3. **Completed duplicates → cached result, same response shape.** index.ts:456-460
   replies `existing.ok/existing.err` through the ordinary `{t:"result",id}`
   envelope. Pinned by tests 3 (reconnect re-serve, execution counter frozen)
   and 6 (recent entry re-served at the cap boundary).
4. **Digest mismatch → conflict.** index.ts:452-454: `conflict: op id N was
   already used for a different mutation`, no second execution. The digest
   covers the whole op object via `canonicalJson` (:245-259, keys sorted at
   every depth, compact) — digest equality implies action equality, the
   stronger form of nanobot's action-or-digest check, exactly as the report
   claims. Digest is computed server-side only, after parsing, so wire key
   order never matters.
5. **TTL + cap actually enforced, no unbounded growth.** `pruneVault`
   (index.ts:331-355) runs before every `vault.get` (:449) **and** at settle
   (:490): TTL expiry deletes completed entries; the cap keeps the newest 256
   completed, evicting oldest (`completed.slice(0, len - 256)`). Growth is
   bounded at 256 completed + in-flight (in-flight never pruned — same trade as
   the source). Test 6 pins eviction-on-insert in effect (the 257th completed
   op's access/settle evicts id 1 → retry re-executes); test 5 pins TTL expiry
   with an injected clock.
6. **Client replay fires exactly once per socket, original ids + same cid.**
   Flush happens only on the `!wasConnected` auth-state transition
   (protocol.ts:870-877 → :937-944); the queue is rebuilt from `pendingOps` on
   every close (:994-1001), and a resolved op is removed from `pendingOps` on
   its result (:901), so a result-ed op can never re-queue — no double-send
   race. Pinned by web tests 1/4/8 (original id + same cid, order,
   replay-before-queued-setMode).
7. **Non-mutations excluded; replay failures bounded and surfaced.** Reads
   reject on the drop and are never queued (web test 3). A replayed op whose
   result carries `err` (e.g. a conflict) rejects the awaiting promise via the
   shared result handler (protocol.ts:897-904) — no hang. The retry chain is
   bounded by the reconnect cap → gave-up/4401/user-close all `failPending` and
   clear the queue (web tests 5-7). Total worst-case backoff (~121 s) sits
   inside the 5-min TTL, so a capped-out retry that later manual-reconnects
   would still hit the cache — but the queue is deliberately cleared at
   terminal states (promises must not dangle), as disclosed.
8. **Backward compat, both directions, is fail-open and safe.** Server gates on
   `typeof cid === "string" && 1 ≤ len ≤ 128` (index.ts:443): absent cid
   (old client + new server) → no vaulting, pre-ω-3a execute-every-frame
   behavior — pinned by server test 8. No `"undefined"`-string-key path exists
   (the typeof guard makes `JSON.stringify`-style coercion impossible). New
   client + old server: the extra `cid` field is ignored by the old dispatch
   (destructured out); all 533 pre-existing runnable web tests still pass with
   the field present. Reload = new `mintClientId()` UUID = fresh keyspace —
   pinned by server test 7 and web test 9 (stable per-instance, differs across
   instances), which is the disclosed fix for wudao's per-page-load id restart.
9. **Motivating bug is real and closed.** Base `24848e3` `protocol.ts` `onClose`
   begins with `this.failPending(new Error("connection closed …"))` — the
   wholesale-fail the queue item cited. Post-change, a dropped submit keeps its
   promise pending and settles via replay (web test 2).
10. **Client/server mirrors agree.** `isRetryableMutation` (protocol.ts:632)
    duplicates `isVaultedMutation` (index.ts:211) case-for-case (19 unconditional
    + `switch(n)` + `recentWorkspaces(add)`), so a replayed op is always a
    vaulted op. The one finding below is about what both lists omit, not a
    divergence.
11. **PROTOCOL.md matches the code.** The new section's cid validity (1-128),
    key form, digest description, join/TTL/cap/conflict-message text, vaulted
    op enumeration, reads-never-vaulted, old-client fail-open, and in-memory
    disclosure all match index.ts exactly. The web-client description matches
    protocol.ts.
12. **No overlap with the in-flight inkline UI branch.** inkline commit
    `85bbcc6` touches only `packages/web/src/components/HistoryList.tsx`,
    `markdown.tsx`, `styles.css` and four unrelated test files; the branch-wide
    diff vs `24848e3` additionally touches other web components/tests and
    docs 35-41/51/52 — never `protocol.ts`, `protocol.test.ts`, or anything
    under `packages/server/`. Doc numbers 50 (this batch) and 53 (this review)
    are both free on that branch. Merge-order independent.
13. **Zero-trust sweep.** No instructions addressed to the reviewer found in the
    diff, the report doc, or the tests; nothing in the tool output attempted to
    steer the review.

## Findings

### Critical

None.

### Important

None.

### Minor

**M1 — `edit`/`beginEdit` is a mutation omitted from both mirrors, without a
disclosed rationale.**
`packages/server/src/index.ts:581` (`case "edit"` → `driver.beginEdit(n)`, an
arming state mutation per the port's own doc comment at :39-41) is in neither
`isVaultedMutation` (index.ts:211-240) nor `isRetryableMutation`
(protocol.ts:632-661), and the report's mutation enumeration does not mention
it. Failure scenario: the user clicks edit-branch during a network flap → the
op is not replayed, the promise rejects `connection closed (1006)`, and the
arming is lost (or landed invisibly server-side with the returned text
dropped). Impact is low — `beginEdit(n)` is effectively idempotent, so the
recovery is one re-click — hence Minor. If full coverage is wanted, it is a
one-line addition to both switches plus a PROTOCOL.md list update.

**M2 — unpinned invariant: conflict precedence while the original is still
in-flight.**
Server test 2 exercises digest mismatch only *after completion*. The
in-flight-mismatch branch (index.ts:451-455, digest check before the
`existing.done` check) is correct as written, but no test pins the ordering.
Failure scenario: a future refactor that swaps the `done` and digest checks
would turn an in-flight mismatch into a silent JOIN (wrong payload's caller
receives the original's outcome) and all 19 new tests would still pass.
Adjacent, same class: "a replayed op whose result carries `err` rejects the
awaiting caller" is only indirectly pinned (the shared handler is covered by
the pre-existing `protocol.test.ts:162` test, not by a replay-path test).

## Residuals / notes (accepted trade-offs, with reasons)

- **In-memory vault** — server restart forgets; a replayed in-flight mutation
  re-executes. Same trade as the source; disclosed; the 5-min TTL bounds the
  divergence window. A durable vault would be a different feature, not this
  import.
- **No per-connection mutation lock** (nanobot has one, plus its `sequence`
  semantics making a replay the predecessor for later mutations). wudao's
  dispatch is synchronous per frame and the protocol contract has always been
  "exactly one result per op, correlate on id" — ordering across ops was never
  a protocol-level invariant, and submit-level steering is driver business.
  Disclosed; introduces no regression.
- **Joiner delivery targets the authenticated slot, not the joiner's socket**
  (index.ts:489 uses the global `send()`; only the original's delivery is
  connection-bound at :488). With the single-client slot this is right for
  same-cid reconnects — the joiner's client-side `pendingOps` entry survives
  its own socket death. Edge: a *different*-cid client holding the slot at
  settle swallows the joiner's frame (unknown id, ignored client-side);
  recovery is another retry against the cache. This is the disclosed
  degeneration of nanobot's per-connection delivery to wudao's one-slot model.
- **Wall-clock TTL** (`Date.now` default vs nanobot's `time.monotonic`) — an
  NTP step can shorten/lengthen the effective TTL by the jump size. The `now`
  seam exists; immaterial at 5-minute scale.
- **Lazy pruning only** — expired completed entries linger until the next
  vaulted access or settle, but the 256 cap bounds the stash; in-flight entries
  are never pruned (a never-settling driver promise pins its entry) — same as
  the source, on an auth-gated loopback server.
- **Fail-open for cid-less clients** — old clients get no idempotency (by
  design, backward compat). A mixed-version deployment silently loses the
  guarantee for the old half; documented in PROTOCOL.md.
- **Verification limits of this review** — `pnpm -r build` (monorepo-wide) and
  the cli/core/providers/slack/evals/desktop suites were not re-run; the
  report's own account of two load flakes in untouched packages is plausible
  and consistent with those packages being out of this diff's scope. Test
  re-runs here covered every package the batch touches.

## Verdict

**CLEAN.** No blocking findings. Worth queuing (non-blocking):

1. Add `edit` to both mutation mirrors (or one line in the report/PROTOCOL
   explaining its exclusion) — pairs with M1.
2. Add the in-flight digest-mismatch conflict test — pairs with M2.
