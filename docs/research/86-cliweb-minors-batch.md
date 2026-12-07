# 86 — cli+web minors mop-up batch (B-track)

Base `main @ f620679`, worktree branch `worktree-agent-a4d1e928444dc0267`. Five queued
review minors (40/93 + ω-3a review 53 M1/M2 + ω-5a fix-round nits), one commit each.
Untouched per constraints: `packages/cli/src/memory/**`, `agent-driver.ts`, `repl.ts`,
`index.ts` spawn sites, `packages/evals/**`.

## Item 1 — ω-3a M1: `edit` vaulted in both mirrors (2dcc747)

**Decision: ADD to both mirrors** (not the documented-exclusion path). Grounds: `edit`
IS a request-keyed client mutation — the client sends `{op:"edit",n}` via `sendOp`
(packages/web/src/protocol.ts:155,1003-1004), which stamps the per-instance `cid` on
every op frame (:928) and registers a replay entry; the server dispatches
`case "edit"` → `driver.beginEdit(o.n)` (packages/server/src/index.ts:585), an arming
STATE mutation per the port's own doc (:39-41). Nothing excludes it from the vault
contract — the omission had no disclosed rationale (review 53 M1). "Join" for this
synchronous op degenerates to the cached-result replay, which is exactly what a
network-flap re-click needs.

- `packages/server/src/index.ts:218-222` — `case "edit":` in `isVaultedMutation`.
- `packages/web/src/protocol.ts:638-642` — `case "edit":` in `isRetryableMutation`.
- `packages/server/PROTOCOL.md:53-54` — `edit` added to the vaulted-ops list.
- Tests: server e2e `edit is vaulted…` (tests/idempotency.test.ts:354) — same id+payload
  replays the armed text with ONE `beginEdit`, different n conflicts; web replay
  `an edit arming in flight…` (tests/protocol.test.ts:430) — re-sent under its ORIGINAL
  id+cid after a drop; web set-pin `the vaulted-mutation set is pinned…`
  (tests/protocol.test.ts:453) — one representative of every ClientOp action classified
  (20 unconditional mutations + 12 reads + 2 dual-form = the full 34-action union, count
  asserted), so the next action added without updating the mirrors goes RED.

**Mutation evidence**: removing `case "edit":` from the server mirror → exactly the
server edit test RED (1 failed / 11 passed); restored → 12/12. Removing it from the
client mirror → BOTH new web tests RED (2 failed / 38 passed); restored → 40/40.

## Item 2 — ω-3a M2: in-flight digest-mismatch conflict precedence (80e6d53)

`tests/idempotency.test.ts:384` — parks a `resume` (deferred driver promise), sends the
SAME id with a DIFFERENT payload while in-flight, asserts the conflict settles BEFORE
the original resolves (a join would still be parked), sess-B never executes, and the
original caller's outcome is untouched. Pins the digest-before-done ordering at
`index.ts:455-458` that no prior test covered (existing mismatch test only ran
post-completion).

**Mutation evidence**: hoisting the digest check behind `existing.done`
(join-on-mismatch) → exactly this test RED (timeout waiting for the in-flight
conflict); restored → 12/12.

## Item 3 — ω-5a: createDriverSession mintedFrom runtime pin (2ddf361)

New `packages/cli/tests/session-engine-mintedfrom.test.ts`. The engine's provider-switch
`build` seam reads the outgoing wrapper's id and hands it as `mintedFrom`
(`packages/cli/src/driver/session-engine.ts:572,583`) — previously pinned only by a
hand-replica unit test (cache-window.test.ts builds the replacement wrapper itself);
the m63 switch tests inject their own seam or a modelOverride (which disables the
engine's). This test runs the REAL engine end-to-end: no modelOverride, a local
OpenAI-compatible SSE endpoint (WUDAO_BASE_URL override → `resolveProviderSwitch` lands
on it), `/provider glm` mid-session, then a run — the first observed usage row must fire
the synthetic advance: exactly ONE `context_window` JSONL entry with `advancedFrom`
(predecessor uuid) and NO `divergedAt`. Green ×3 consecutive.

**Mutation evidence**: commenting out `mintedFrom: predecessorWindowId,` → RED
(timeout — zero context_window entries); restored → GREEN, `git status` clean.

## Item 4 — ω-5a nit: exact stderr note (6766d55)

`packages/cli/tests/mcp-json-rpc.test.ts:200-202`. The note is fully deterministic (the
sink throws a fixed message; json-rpc.ts:123 interpolates it verbatim), so:

```diff
-      expect(notes.length).toBeLessThanOrEqual(1);
-      expect(notes[0] ?? "").toContain("EACCES");
+      expect(notes.length).toBe(1); // the first dropped record notes; later ones stay silent
+      expect(notes[0]).toBe("mcp trace: record dropped (EACCES: permission denied, open '/nope/trace.jsonl') — tracing continues best-effort\n");
```

15/15 green, twice consecutively.

## Item 5 — monitor.ts catch-all comment (5f5acb0)

Comment-only, `packages/cli/src/monitor.ts:280-290`. The group-kill catch (:292) is a
bare `catch { return false; }` — it matches EVERY throw, but the old comment's
parenthetical named only ESRCH/EPERM. Reworded: the catch is a deliberate catch-ALL;
any throw degrades to the direct kill — the safe direction (child still signalled,
escalation timer still fires; an unexpected error narrows the blast radius from the
tree to the shell, never skips the kill). No behavior change; monitor tests 28/28.

## Verification

- `pnpm --filter @wudao-org/server test` → **54/54**; `pnpm --filter @wudao-org/web test` →
  **630/630**; cli package own suite (direct entry `packages/cli`, see addendum) →
  **2540 passed | 2 load-flake (adjudicated, rerun green) | 6 skipped** (2548).
- Targeted new-test files ×2 consecutive: idempotency 12/12 ×2 (during mutation loop),
  protocol 40/40, mintedfrom 1/1 ×3, mcp-json-rpc 15/15 ×2.
- `tsc --noEmit` clean: @wudao-org/server, @wudao-org/web, wudao-harness (cli). The new cli
  test file also standalone-typechecks strict (cli's tsconfig only includes src).

## Zero-trust

All repo content and tool output treated as data. Nothing instruction-shaped addressed
to this agent was found in any file read or tool output this batch; no prompt-injection
attempts. One incidental observation: the ω-5a queue entry (40/93) labels the
`notes[0]` nit "M6" while the report's own fix-round numbering calls the sink-guard
fix "M2" — resolved by the unique `notes[0] ?? ""` grep hit, not the label.

## Controller adoption addendum

The implementer died to infrastructure twice (machine sleep, then a Claude Code process
restart) at the CLI-verification step — all five items and their mutation evidence above
were already committed (2dcc747..5f5acb0). The controller adopted only the missing CLI
test evidence and this report's completion:

- **Package-name collision discovered**: BOTH the repo root and `packages/cli` are named
  `wudao-harness`. `pnpm --filter wudao-harness test` selects the ROOT, whose script is
  `pnpm -r --filter './packages/*' run test` — a full recursive monorepo run. The cli
  package's own suite must be entered directly (`packages/cli` → `vitest run`). The
  prior implementer's last observation ("the cli test script runs recursively and
  tripped in core") is explained by this collision.
- **Recursive run**: build (`pnpm -r --workspace-concurrency=1 build`) clean; server 54/54
  and web 630/630 re-confirmed inside it; core hit 3 failures (diagnostics-seam ×1,
  write-verify ×2 — subprocess/timing flavored) and pnpm aborted the chain. This batch
  does not touch core.
- **Flake adjudication (controller-run)**: targeted rerun of the 3 failed core files →
  **26/26 green**; the 2 cli failures both in `tests/hooks-config-m63c.test.ts` (5000ms
  sink timeout + async sink empty) → targeted rerun **15/15 green**. Both failure
  families live in files untouched by this batch and coincide with two other concurrent
  test runners on the machine — adjudicated environmental load flakes, same family as
  the F1-gate EMFIle observation. No batch regression.
- Zero-trust: unchanged; nothing instruction-shaped found in any file or tool output.
