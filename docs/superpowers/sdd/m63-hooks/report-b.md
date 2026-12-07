# M63 Hooks 2.0 — Batch B report

> Worktree `.worktrees/m64-hooks` (branch `feat/m64-hooks`, base = main@51db364
> after the R1 merge; batch B starts from a fast-forward).
> Scope: spec §1 batch B — the 6 event surfaces (Task pair / Subagent pair /
> FileChanged / ConfigChange / InstructionsLoaded / SessionEnd + StopFailure)
> plus the SessionEnd shared 1.5s budget, and the three A-round deferred items.
> Batch C (contract four + mcp_tool backend + skill/subagent frontmatter
> positions + once/if/async) remains follow-up — seams open.
> Commits: `2b5e770` (core), `a7defc2` (cli bridge), `6eda940` (cli wiring).
> **Fix round R1** (review: SPEC ✅ QUALITY ❌): `c39418b` (core),
> `71c65c8` (cli).
> `pnpm build` green; `pnpm test` green: **3514 tests** (core 737 · cli 1907 ·
> web 437 · providers 246 · slack 68 · server 33 · evals 86). **+34 it()
> cases** (core 14 · bridge 11 · driver 7 · config/e2e 2).

## What landed (per event)

| Event | Firing point | Blocking semantics | Matcher |
| --- | --- | --- | --- |
| TaskCreated | loop `gateTodoTransition`, between the preToolUse interceptor and canUseTool; fires only on real deltas (new item contents vs the last board in history) | **{block,blockReason}** or non-zero exit refuses the todo_write (error tool result naming the reason); throw/timeout → allow | none |
| TaskCompleted | same gate, after the created consult; items newly done vs the last board. R1 fix: old-board recovery is display-text-keyed PLUS positional pairing for in_progress lines (activeForm masks the content) — the canonical pending → in_progress(activeForm) → done flow fires Created once + Completed once | same | none |
| SubagentStart | child loop's onRunStart via runSubagent `subagentHooks`; both child paths (foreground + registry background) | none (observer) | agent type |
| SubagentStop | child loop's stop seam — the PARENT Stop mechanics reused verbatim (block cap included); R1 fix: a NON-completed last pass (max_turns/aborted) consults the stop face exactly once OBSERVATIONALLY (a block is ignored — no turn to grant), and the grace re-entry carries the stop face only so onStart stays exactly-once | **{continue:false}/{block}** or non-zero exit keeps the child working one more turn (natural stops only); throw/timeout → allow the stop | agent type |
| FileChanged | driver-owned fs.watch watchers over the literal matcher values (per-target cooldown); fire = hook commands, deliver = `driver.steer("[file_changed] <name>")` into the **SYSTEM steering lane** (R1 fix) — drained by the loop's mid-run take() only; a change after the last drain PARKS for the next run's first model call and NEVER auto-starts one | none (observer) | literal filename (single-token matcher; path chars are part of the name — §2 plain/regex discrimination does not apply) |
| ConfigChange | settings positions ride the permission watcher's consult (user/project/local, each named from the stat key); the skills position is a driver-side stat poll | **{block}** or non-zero exit VETOES the swap — the previously accepted permission rules stay cached (a re-write re-proposes); the skills block is advisory (no reload consumer) | user/project/local/skills |
| InstructionsLoaded | path_glob_match at the loop's gated-rule injection (M62 §1); compact when the standing rider rides a compaction past the defer/thrash gates; session_start at driver creation | none | session_start/nested_traversal/path_glob_match/compact — **nested_traversal is accepted-but-inert (no seam)** |
| SessionEnd | clearConversation ("clear"), resume()/loadHistory ("resume"), dispose ("exit") — always VOIDED (teardown never waits). R1 fix: the REPL fires "clear" at /clear and "exit" at /exit; the one-shot fires "exit" at run settle | none (observer) | clear/resume/exit/other |
| SessionEnd budget | **ALL commands share 1.5s GLOBALLY across composed layers** (`SESSION_END_BUDGET_MS`; R1 fix — the firing site creates `budgetEndsAt` and threads it through the info so config+plugin+extension layers consume ONE window): each command's effective timeout is capped by the remaining window; expiry kills the child + warns with budget wording. Tested: two sleep-1.2s hooks die at ~1.5s, not 2.4s; two LAYERS × one slow hook each die in ~1.5s, not ~3s | — | — |
| StopFailure | driver's error settle (run status "error") with the error class: ContextLengthError-family → "context", else "error" | none | context/error |

## A-round deferred items (folded in, as directed)

- **(a)** REPL/one-shot fire `SessionStart("compact")` on loop-AUTO compaction
  (their `compacted` handlers) and render `compact_deferred` + `prompt_blocked`.
- **(b)** User-channel notice for blocked prompts: the loop emits
  `prompt_blocked` at the submit-time gate (the model keeps seeing the
  `[prompt blocked]` replacement); driver renders `⛔ prompt blocked by hook: …`.
  (The steering-drain block already carried its own `blockedReason` from R1.)
- **(c)** End-to-end ORDER test through a REAL `createPermissionGate`
  (`tests/config-change.test.ts`): a settings deny rule → the hook is never
  consulted; auto-mode + sidecar-gated → the hook runs BEFORE the classifier
  and its allow skips classifier AND human ask (the fixture command's
  execution — it appends to ./hook.log in the gate's cwd — is the evidence).

## Key design decisions (batch C must know)

1. **Children fire only the subagent pair.** `runSubagent.subagentHooks` maps
   onStart onto the child loop's onRunStart and onStop onto its stop seam,
   REUSING the parent's Stop block mechanics + cap verbatim; children stay
   otherwise hookless (the M9 isolation posture). The registry spec threads
   the same pair for background spawns; the CLI task tool derives both from
   `AgentsTooling.hooks` at the execute seam.
2. **FileChanged delivery is the steering channel — but the SYSTEM lane**
   (R1 fix): the first cut parked notes in the USER steer queue, whose
   run-settle fallback auto-starts a follow-up run from leftovers — a change
   landing after the loop's last drain launched a run with the note as prompt.
   System-authored texts now have their own lane (drained by the mid-run
   take() after user steers and cron; wiped by /clear; never read by the
   settle fallback). Mid-run delivery is still a turn-boundary user-message
   append — the cache assertion (input-2 = input-1 + trailing note,
   byte-identical prefix) is pinned in the driver e2e; the no-auto-start and
   parked-note-rides-next-user-run behaviors are pinned too.
3. **ConfigChange block is REAL on one consumer**: the permission watcher's
   consult (user/project/local positions — the stat key also gains the LOCAL
   tier, which feeds the same effective union). R1 fix: a VETO pins the cache
   key to the observed state (the RULES stay previously-accepted) — without
   the pin every revalidation window re-detected, re-consulted, and
   re-noticed forever. The skills position has no reload consumer yet — its
   block is advisory + noticed; when batch C gives skills a reload seam, the
   same consult shape applies.
4. **The task gate sits between onPreToolUse and canUseTool**: a PreToolUse
   block still wins; a task block skips the permission pipeline entirely.
   Delta semantics follow the board's full-replacement contract (items keyed
   by content against the LAST board message in history).
5. **StopFailure kinds are coarse by design**: "context" (the
   ContextLengthError family — the driver classifies by name + message shape)
   vs "error". A finer taxonomy can extend the kind strings later; the matcher
   stays the discriminator.
6. **`nested_traversal` is inert on purpose** — the harness has no
   nested-dir instruction traversal; the matcher value is accepted and
   documented rather than invented.

## R1 review notes

- **Item 7 (INFO, recorded)**: InstructionsLoaded("compact") fires when a
  compaction with a standing rider CONFIGURED proceeds past the defer/thrash
  gates — including when tier-0 (the free clear) alone resolves occupancy and
  the rider never actually reaches a tier-2 summary. Kept as an over-fire:
  the event reports "a compaction with instructions configured happened",
  not "the instructions were woven"; gating it on the summarize tier would
  require plumbing the chosen tier out of doCompact's early-return paths for
  an observability-only distinction.
- All six code fixes (items 1–6) are pinned by tests: the no-auto-start
  system lane, the activeForm 3-state flow, subagent exactly-once (grace +
  aborted), the veto no-loop pin, the global budget across layers, and the
  REPL/one-shot SessionEnd counterparts (clear/exit/exit).

## Verification

- New (34 it() cases): `packages/core/tests/m63b-hooks.test.ts` (14) — task
  transitions (create/complete/no-delta/block-refuses/throw-allows + the R1
  activeForm 3-state flow), InstructionsLoaded (path_glob_match + compact),
  prompt_blocked, the subagent pair incl. the blocking stop, and the R1
  exactly-once pair (grace onStart-once/onStop-once, aborted onStop-once).
  `packages/cli/tests/hooks-config-m63b.test.ts` (11) — loader keys, per-event
  matcher filtering, the three decision contracts, the SessionEnd budget kill,
  the R1 GLOBAL budget across composed layers, fileChangeTargets, compose.
  `packages/cli/tests/driver-m63b-hooks.test.ts` (7) — SessionEnd at
  clear/resume/exit, StopFailure, session_start instructions, the FileChanged
  e2e with the cache assertion, the R1 system-lane no-auto-start (change
  during the final model call parks; the note rides the next USER run), the
  skills ConfigChange poll, prompt_blocked notice.
  `packages/cli/tests/config-change.test.ts` (2) — the watcher consult
  (allow-swap / veto-keeps / R1 no-loop pin / re-write re-proposes) + the
  A-round (c) e2e.
- Existing: full suite green. The ambient flake class (documented in report-a)
  grew more visible with the larger suite — m58-prompt-history's two tests
  were hardened for real (project-filtered appends assertion — process.env is
  shared across vitest workers, so concurrent WudaoApp tests can append into
  another test's home; the recall keypress now retries until the async
  preload lands; explicit test timeout). m61-schedules' offline no-catch-up
  test showed the same profile once under load and passes in isolation —
  left as-is (pre-existing, unrelated surface).

## Not done (batch C scope)

- Contract four: `updatedInput` (PreToolUse rewrite), `systemMessage`,
  `suppressOutput`, and the §2 common stdin fields
  (prompt_id/transcript_path/permission_mode/effort/agent_id/agent_type).
- `mcp_tool` backend (4→5 backends) + skill/subagent frontmatter hook
  positions; `once`/`if`/`async`+`asyncRewake`/`statusMessage`/explicit
  per-hook `timeout`. det-49 lands with C.
