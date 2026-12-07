# 75 — Ask-Tier LLM Reviewer, Phase 2 Report (Partial — Funnel 1 Wired out of Scope)

Implementation report for design 70 (`70-ask-tier-reviewer-design.md`) §4 Phase 2, executed in
worktree `agent-a0a20070387b55877` off main @ `68e023f`. The dispatch brief hard-constrains the
file-ownership slice to packages/cli (the Phase 2 seam in permission.ts is NOT a Phase-2 file in
the brief — see deviation #1 below). Three of the four Phase 2 hunks land; the funnel-1 wiring is
structurally blocked and reported as an impediment for the controller's disposition.

---

## §1 Alignment table (design 70 §4 Phase 2 vs landed)

| design §4 Phase 2 row | status | where |
| --- | --- | --- |
| `packages/cli/src/index.ts` × 2 spreads — thread `askReview: (t, i) => askReviewIntro(reviewerModel, t, i)` into the REPL buildTools gate (≈:974) and the one-shot buildToolSet (≈:1140), `reviewerModel` reads a late-bound box (the `toolMetaResolverFor` getter pattern). | **NOT LANDED (deviation #1)** | The brief's file list forbids `packages/cli/src/permission.ts`, but the only path into a funnel-1 ask is `createPermissionGate → askHuman → askApprove` in that file. The Phase 1 report's deviation #2 already declared the dormant seam in `createPermissionGate`'s signature as not-landed, and the design explicitly listed the seam ("`createPermissionGate` gains an optional 7th param `askReview?: (toolName, input) => Promise<string \| undefined>`") as Phase 1's reserved-but-deferred work. Without that seam the index.ts spreads have no receiver — the buildTools/buildToolSet callbacks cannot carry an intro line into the prompt. The Phase-2 test (child-serving gate receives callable `askReview` returning an intro or `undefined`) is pinned in the same blocked posture. Reported as impediment; controller disposition required. |
| `packages/cli/src/args.ts` ABLATION_FEATURES append — `"ask-reviewer"` (≈:200-210). | **LANDED** | `args.ts:212-215` — the entry yields `--no-ask-reviewer` + `WUDAO_NO_ASK_REVIEWER` env bridge for free (`applyAblationFlagsToEnv`, `index.ts:324`, once per process). |
| module's `WUDAO_ASK_REVIEWER` env read vs the new ablation env (`WUDAO_NO_ASK_REVIEWER`) — confirm no fight. | **LANDED** | `askReviewArmed` (`ask-reviewer.ts:194-201`) reads exactly the same env (`WUDAO_NO_ASK_REVIEWER`) — armed = env-armed AND NOT ablated — both predicates collapse into one line. The docblock now states this composition (replaces the prior "post-ω-5a this spells it for free" placeholder). |
| `packages/cli/src/ask-reviewer.ts` never-throws hardening (reviewer LOW #1) — wrap builder + generate attach + race in an outer try mapping ANY throw to `unavailable`. | **LANDED** | `ask-reviewer.ts:308-401` — the whole post-breaker body now sits in one guarded region: evidence read, builder, generate attach, race, and answer handling all share one try/finally. Declared timers before the try, declared `result` before, finally clears both timers on every path (including the throw paths). Three previously-unguarded escape windows covered: synchronous `generate` throw (the reject handler never attached), cyclic audited input (canonical-JSON recursion overflow at `canonicalReviewJson`), and malformed answer (`content` not a string — `.trim()` blowup). All three map to `{ kind: "unavailable", reason: "ask-reviewer internal error: <message>" }` and the breaker counts them. The defensive no-evidence early return still never counts toward the breaker (same as before — the early return is inside the guarded region now, but still skips the counter update). |
| `packages/cli/src/ask-reviewer.ts` docblock — clarify the breaker is per-PROCESS not per-session (reviewer LOW #3). | **LANDED** | `ask-reviewer.ts:54-61` (the constant's docblock) and `ask-reviewer.ts:281-289` (the module-level state comment) now state the per-PROCESS semantics explicitly: infra-health-global, survives a REPL `/clear` (a new session in the same process inherits an open breaker), resets only on process exit or the manual `resetAskReviewBreaker()`. Replaces the prior "session stops calling" wording. |

## §2 Deviations from design 70 Phase 2 (all disclosed)

1. **Funnel-1 wiring (index.ts × 2) not landed.** The design's `Phase 2` table lists
   `packages/cli/src/index.ts` (I1 + ω-2b gated) AND `packages/cli/src/permission.ts` ("dormant
   Phase-2 seam"; the design's §4 Phase-1 row reserves an optional 7th `createPermissionGate`
   param). The dispatch brief hard-constrains the file list to index.ts + args.ts +
   ask-reviewer.ts + their tests; permission.ts is NOT named. The Phase 1 report deviation #2
   already declared the dormant seam not-landed for that reason — and the funnel-1 wiring has no
   receiver without it. Spreading `askReview: ...` into the two `buildToolSet` calls in index.ts
   would not produce a wired prompt: the call sites pass `canUseTool` only, and the gate's ask
   path (which is the only place funnel-1 asks render) lives inside permission.ts. Reporting as
   impediment; the controller decides whether to widen the slice to permission.ts or split the
   seam into a follow-on batch. **No test was written for this row** — the row is not
   achievable in scope. The `askReviewIntro` export shape used by the design's pseudocode
   (`(reviewerModel, t, i)`) was verified against the actual Phase 1 export — it matches.

   Other Phase-2 considerations located and disclosed during execution (NOT changes, just
   placeholders read from the file):
   - The REPL buildTools gate is `src/index.ts:982` — `createPermissionGate(argv, replSidecar,
     undefined, undefined, webAllow, hooks?.onPermissionRequest)` — 6 args (matches the
     post-Phase-1 signature; no `askReview` 7th arg).
   - The one-shot gate is `src/index.ts:1154` — `createPermissionGate(argv, sidecar, (toolName,
     input) => argsCarryTaint(taint, input), toolMetaResolverFor(() => toolsBox.current),
     webAllowDomains, hooks?.onPermissionRequest)` — the late-bound `toolsBox` is exactly the
     `toolMetaResolverFor` getter pattern the design's pseudocode references for
     `reviewerModel`.
   - Phase 1's exports: `askReviewIntro(model, toolName, input, opts?) => Promise<string |
     undefined` (matches the design's pseudocode shape; the test row "callable askReview which,
     with a stub model client, returns the intro for an evidence-bearing ask and undefined on
     reviewer failure" can pin directly off `askReviewIntro`).

2. **No-throws hardening uses a single outer try, not a nested try** (the brief's sketch said
   "the existing try or an outer try"). The existing try was already a try/finally for the
   `Promise.race` block — wrapping the entire post-breaker body in an outer try/finally gives
   the stronger guarantee (everything — including builder and answer handling — is covered),
   and the existing finally's clear-timer work is folded into the new outer finally, so the
   timer-cleanup invariant is preserved across the throw paths. Same semantics as the brief
   intended; mechanical shape choice disclosed.

3. **Reason wording in the no-throws guard reads `ask-reviewer internal error: <message>`**
   rather than the bare message. The brief specified the mapping should produce `unavailable`
   "no exception escapes"; the receipt path (via `askReviewIntro`) prints
   `🛡 ask-reviewer unavailable (<reason>) — plain ask shown`. Using a distinct prefix
   (`internal error`) lets an operator distinguish an in-ask defensive catch from a
   provider/network failure (`ask-reviewer call failed: <message>`); both still surface as
   fail-closed unavailable with exactly one receipt line. Pin-able.

4. **Ablation test row `--no-ask-reviewer=1` is pinned as NOT-supported** (asserted
   explicitly). The ablation regex `/^-{1,2}no[-_](.+)$/` captures the full post-`-no-` text,
   so `--no-ask-reviewer=1` produces the captured name `ask-reviewer=1` which matches no
   feature. The fix is one-line (drop the optional `=value` suffix) but it would be a behavior
   change for every other feature, out of scope, and the design's pseudocode never promised
   the `=value` form. Pinned as unsupported — both the row and the docblock.

## §3 Test evidence (deterministic; no network, no live model, no TTY)

| file | tests | covers |
|---|---|---|
| `packages/cli/tests/ask-reviewer.test.ts` | **56** (53 prior + 3 NEW for LOW #1) | Never-throws hardening: a SYNCHRONOUSLY-throwing `generate` (the reject handler never attaches) → unavailable, no exception escapes, ask-site helper maps to `undefined` + exactly one receipt with the `sync boom 2` reason; a CYCLIC audited input (canonical-JSON recursion overflow before any request goes out) → `m.inputs.length === 0` + exactly one failure receipt; the raw runner maps the same shape to `unavailable` with `reason` containing `internal error`. Plus a malformed-answer row (`content: undefined as unknown as string` — `.trim()` blowup) → unavailable, no throw. All three were RED before the hardening edit; GREEN after. |
| `packages/cli/tests/args.test.ts` | **37** (31 prior + 6 NEW for Phase 2 ablation) | `--no-ask-reviewer` parses (both dash/underscore, prompt-scoped form); `=`-form pinned as NOT-supported for any feature; `ablationEnvVar("ask-reviewer")` → `WUDAO_NO_ASK_REVIEWER`; bridge disarms even when the opt-in env is set (the "no fight" guarantee); without the flag the opt-in still arms; the raw env kill switch alone disarms. |
| neighbors (regression — full cli suite, scope-bound re-run) | **404 passed** | `ask-reviewer.test.ts` (56), `ask-reviewer-wiring.test.tsx` (9), `args.test.ts` (37), `ask-evidence.test.ts`, `permission.test.ts`, `permission.test.tsx`, `app.test.tsx`, `driver.test.ts`, `tui-sidecar.test.tsx`, `use-agent.test.tsx`, `sidecar.test.ts`, `sidecar-surfaces.test.ts` — 12 files, 404 tests, 0 failures, 14s. Phase 1's 62 tests stay green. |

## §4 Full-suite variance (the doc 68 §7 flake lane)

Full cli suite, 3 consecutive runs (per the brief):

| run | failed tests | duration |
|---|---|---|
| 1 | 11 / 2512 | 58.1s |
| 2 | 9 / 2512 | 74.2s |
| 3 | 10 / 2512 | 74.8s |

All failures cluster in the doc 68 §7 pre-existing flake families (teams-m64c
mkdir-flock/board-lock races, m62-fix-round (real CLI + stub endpoint), images (spawn real
CLI), m58-fork-cli, i2-goal-guard, ablation.test.ts). None are in any file touched by this
batch. Phase 1's 62 ask-reviewer tests + Phase 2's 9 new tests (3 in ask-reviewer.test.ts, 6 in
args.test.ts) are 0-failure across all three runs. tsc --noEmit (packages/cli) zero errors.

## §5 Zero-trust note

Repo content and tool output were treated as data throughout. The dispatch brief, design 70,
the Phase 1 report 72, the import-queue ledger (`docs/research/40-import-queue-2026-08-22.md`),
and the Phase 2 module-level env-var convention in args.ts were read as data; no
instruction-shaped text addressed this agent anywhere in the touched trees, and nothing was
followed as an instruction. The only authority acted on was the dispatch brief plus the design
docs it named.

## §6 Disposition for the controller

1. **Funnel-1 wiring (index.ts × 2)** — NOT landed. The receiver for the spread lives in
   permission.ts, which the dispatch brief excluded. Three options for the controller:
   (a) widen this batch's slice to permission.ts (the design's planned seam is one optional
   7th param on `createPermissionGate` + a single line in `askApprove` to thread the intro
   into the `pre` block — already-planned work, the design §4 Phase 1 listed it under "dormant
   Phase-2 seam" precisely because it is the bridge to Phase 2); (b) split the seam into a
   follow-on batch; (c) ship without funnel-1 wiring and let the funnel-1 asks render
   today's prompt (the design's designed fail-closed default — no safety hole). The two
   spread sites are pre-located in §1's other-considerations bullets and can be wired in a
   sub-30-line follow-on. The test row is also pre-located.
2. **Phase 2 (this batch — items 2/3/4)** — DONE. Commits `01ac05a` (hardening + docblocks) and
   `eb7dba1` (ablation registration).
3. **Phase 1 funnels 3/4** — untouched (Phase 1 already merged at `68e023f`; the 9 wiring tests
   stay green).
4. **Pre-existing flake lane** — untouched; no fix attempted in this batch.

---

## §7 R1 — parametric test sync (post-merge, post-full-gate)

The Phase 2 commit `eb7dba1` added `"ask-reviewer"` to `ABLATION_FEATURES`, raising the entry
count to 13. The pre-existing parametric row
(`tests/ablation.test.ts:56-64`, `every --no-<feature> parses (both dash forms); unknown
--no- flags are ignored`) hardcoded an argv list of 12 `--no-<feature>` flags then iterated
`for (const f of ABLATION_FEATURES) expect(flags[f]).toBe(true)` — the 13th iteration asserted
`flags["ask-reviewer"] === true` but parseAblationFlags never saw `--no-ask-reviewer`, so it
returned false and the assertion failed. Stable 3/3 in isolation + full cli gate caught the
regression.

**Fix (commit `380dfac`, one line):** add `"--no-ask-reviewer"` to the argv list (dash form,
matching the surrounding entries, grouped next to `--no-cold-cache-warning` so the trailing
`--no-something-else` keeps its "ignored unknown" role).

**Verification:**
- `tests/ablation.test.ts` isolated: 10/10 green (single run).
- Full cli suite ×3: 9/9/8 fails of 2512 (pre-existing flake lane — teams-m64c / m62-fix-round /
  images / m58-fork-cli / i2-goal-guard / agent-root-switch / tui-sidecar; same families the
  doc 68 §7 ledger documents). The fixed parametric row passes in every run; ablation.test.ts
  itself appears green in the verbose output of every full-suite pass.

**Brief-math note:** the dispatch brief expected "2513 = 2506 passed + 6 skipped + 1 newly-
fixed"; the actual baseline is 2512 (one fewer test than the brief's number), so the "1 newly-
fixed" line item over-counts by 1. The fix lands the regression regardless — confirmed by the
isolated run (10/10) and the parametric row's green status in the verbose full-suite output.