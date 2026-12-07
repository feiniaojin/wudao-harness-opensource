# 72 — Ask-Tier LLM Reviewer, Phase 1 Report

Implementation report for design 70 (`70-ask-tier-reviewer-design.md`) §4 Phase 1, executed in
worktree `agent-a46dc95a8e9d89834` off main @ `165bec2`. The dispatch brief's file-ownership
constraints narrowed the slice: packages/core is UNTOUCHED (the merged ω-4e evidence algebra is
consumed as-is), so the design's core-side hunks were relocated to the new cli module (deviation
#1 below). Everything else lands as designed.

---

## §1 Alignment table (design 70 §4 Phase 1 vs landed)

| design §4 Phase 1 row | status | where |
| --- | --- | --- |
| verdict contract + parser + intro renderer | **LANDED (relocated)** | `packages/cli/src/ask-reviewer.ts` — `AskReviewVerdict`/`parseAskReviewVerdict`/`renderAskReviewLine` + `ASK_REVIEWER_SYSTEM_PROMPT` v2 (§3.3 verbatim) — deviation #1 |
| `buildReviewerModelInput` v2 (`asker?`) | **LANDED (relocated)** | `buildAskReviewerModelInput` in the same cli module — excerpt render + `>>> CHILD TASK` block + canonical sorted-keys JSON, `tools: []` |
| the runner (one generate, timeout, fail-closed, breaker, receipts) | **LANDED** | `reviewAskAuthorization` + `askReviewIntro` + breaker (`ASK_REVIEW_FAILURE_BREAKER = 3`, consecutive, verdicts never count, trip notice once, re-arm on success) |
| core `index.ts` re-exports | **N/A (deviation #1)** | nothing added to packages/core — no export surface changed anywhere in core |
| core `authz-evidence.test.ts` C1-C4 | **LANDED as cli tests (deviation #1)** | `packages/cli/tests/ask-reviewer.test.ts` — parser (C1), builder v2 exact bytes (C2), prompt contract (C3), renderer sanitization (C4) |
| `packages/cli/src/ask-reviewer.ts` (~140 lines) | **LANDED (~390 lines with docs)** | includes trigger matrix + relay helper beyond the design's minimum |
| `packages/cli/tests/ask-reviewer.test.ts` R-series | **LANDED** | R1 (trigger matrix), R2 (fail-closed golden), R3 (verdict paths), R4 (breaker), R5 (input pinning + no-leak), R6-adjacent (ALS isolation via per-ask decorated gates), R9-adjacent (`willRender` gate — the no-TTY/funnel-1 case is structural, see #10) |
| driver `agent-driver.ts:1402-1440` hunk | **LANDED** | `askPermission`: `askReviewIntro(o.model, …)` after the digest, receipt via `appendHistory` notice; folded into the relayed ctx (conditional spread) + `PendingPermission.askReview` |
| `tui/app.tsx` (funnel 4 + ω-4e debt retirement) | **LANDED** | `onPermissionAsk` async: `ctx?.askDigest ?? askDigestPrefix()` (the deferred 3-liner, retired) + `askReviewIntroForRelay` through a late-bound live-model ref; both ride `setAsk` + the `<PermissionPrompt>` spread |
| `tui/permission.tsx` | **LANDED** | optional `askReview?: string` prop, dim, below the digest block, both prompt variants |
| `tui/use-agent.ts` | **LANDED** | ctx type widened with `askReview?` (structural) |
| `permission.ts` dormant Phase-2 seam (7th `createPermissionGate` param) | **NOT LANDED (deviation #2)** | the brief's file list excludes permission.ts; funnel 1 stays unwired exactly as the Phase-2 plan holds it |
| funnel 2 (`repl.ts`) | **NO EDIT — verified** | `repl.ts:708-740` `askHuman` serves the REPL MAIN agent only; REPL task-tool children inherit the funnel-1 gate (`createPermissionGate` via `index.ts` buildTools), so their asks render through `askApprove`, never here. Every funnel-2 ask is top-level → the reviewer's child-only trigger (§3.2 cond. 1) can never fire → an edit would be dead code. The ω-4e digest is already wired there. |

Behavior summary: armed by `WUDAO_ASK_REVIEWER=1` only (default OFF), `WUDAO_NO_ASK_REVIEWER=1`
always wins; triggers only on child-originated asks (ALS) with non-empty evidence in the
open-world/exec/unknown class (writes / read tier / `peer_message` / `agent_await` excluded);
ONE `model.generate` with `querySource: "ask-reviewer"` (outside `FOREGROUND_QUERY_SOURCES` —
zero provider edits), 45 s ceiling, single attempt, never throws; `covered` / `uncovered` /
`insufficient` VERDICT-marker parsing, unparsable → no annotation (never fabricate); 3
consecutive infra failures trip a session breaker (no further calls, one trip notice, re-arm on
success or manual reset); every failure/timeout/breaker path renders today's exact ask.

## §2 Deviations from design 70 (all disclosed)

1. **Verdict contract + builder live in `packages/cli/src/ask-reviewer.ts`, not core's
   `authz-evidence.ts`.** The dispatch brief hard-constrains: "Do NOT touch: packages/core
   (evidence algebra is already merged — consume, don't modify)". Design §4 placed C1-C4 +
   `REVIEWER_SYSTEM_PROMPT` v2 in core; ω-4e's report §2.5 had reserved that evolution ("no
   consumer exists yet, so the constant can still evolve"). The evolution is implemented
   cli-side instead: core's `buildAuthzExcerpt`/`renderAuthzExcerpt`/`AskerInfo` are imported
   and consumed unmodified; core's v1 `REVIEWER_SYSTEM_PROMPT`/`buildReviewerModelInput`
   (consumer-less) remain untouched. Consequence: the v2 constant is named
   `ASK_REVIEWER_SYSTEM_PROMPT` and the builder `buildAskReviewerModelInput` (no name collision
   with core's export). If the controller later wants the contract homed in core, the move is
   mechanical.
2. **The dormant `permission.ts` Phase-2 seam is not landed** (design §4 listed it under Phase
   1). The brief's file list excludes permission.ts. Effect: funnel 1 (one-shot + REPL
   children) renders today's prompt exactly — the designed fail-closed default, not a hole.
3. **Timeout shape is abort-controller + race** (the sidecar's `classify` shape), not the
   reflection fork's controller-only shape. Rationale: a `generate` implementation that ignores
   `AbortSignal` (real providers honor it; a degenerate one may not) must not hold the ask
   hostage past the ceiling — the race guarantees the verdict resolves at `timeoutMs` while the
   abort frees the real socket. Strictly stronger than the design's letter; required by the
   R2 "never settles" pin. Both timers are unref'd and cleared in `finally`.
4. **`askReviewIntro`'s opts gained `env` (injected env) and `willRender`** (design §3.2
   condition 5). The design's signature left opts unspecified; the injections make the matrix
   row set deterministically testable without `process.env` mutation and give call sites an
   explicit late-bound render gate. The wired Phase-1 sites (driver/TUI) render unconditionally
   once `askPermission`/`onPermissionAsk` is reached, so they pass neither.
5. **New helper `askReviewIntroForRelay`** (not in the design's §3.4 surface): the funnel-4
   composition rule — a relayed `ctx.askReview` returns verbatim; a relayed `ctx.askDigest`
   without a review means the driver already ran this ask's matrix (recomputing would
   double-spend the model call); only driver-bypassing paths (the TUI subagentGate) compute.
   Extracted so the rule is unit-pinned rather than buried in the component.
6. **The TUI reads the model through a late-bound ref** (`askReviewModelRef`, assigned at the
   model memo — the file's existing render-time ref pattern). The design says "the App's
   `model`"; the callback is defined before the memo in app.tsx, so a direct reference would be
   a TDZ hazard and a deps-array reorder. Call-time read = the live model, `/model`-switch
   safe, identical semantics.
7. **`AskReviewResult.unavailable` carries `receiptAlreadyPrinted?`** so a breaker-blocked ask
   prints exactly ONE line (the trip notice) instead of trip-notice + generic-unavailable.
   Keeps the "at most one receipt line per ask" invariant under the breaker.
8. **Pin (g) byte-identity interpretation**: "byte-identical when not armed" is pinned as
   *the ω-4e-complete rendering* (digest present — retiring the deferred TUI hunk is itself a
   deliberate rendering change for child asks, mandated by the brief) with NO ask-review line
   and an otherwise untouched frame; the additive-only component pin asserts
   `frame(decorated) === digest + review lines ++ frame(undecorated)`.
9. **Driver M24 pin strips `uuid`/`parentUuid`** before comparing armed-vs-unarmed main-run
   request bytes: those fields are harness-internal per-run identities that never reach the
   provider wire (the canonical serializer emits role/content/toolCalls). The comparison is
   over exactly the model-visible bytes.
10. **R9 (no-TTY) is covered structurally, not by a new test**: the no-TTY branch lives in
    `askApprove`/`askHuman` (funnel 1) which this phase does not wire — code I did not touch
    makes no reviewer call. The `willRender: false` matrix row pins the equivalent guarantee at
    the trigger level for future funnel-1 wiring.
11. **Test-harness notes**: the App e2e must approve the PARENT's `task` ask before the child
    ask surfaces (default mode asks for `task`); approvals settle 100 ms before the keystroke
    (an ink-testing-library same-tick stdin artifact vs `useInput` registration — documented in
    the helper).

## §3 Test evidence (deterministic; no network, no live model, no TTY)

| file | tests | covers |
| --- | --- | --- |
| `packages/cli/tests/ask-reviewer.test.ts` | **53** | constants; parser (3 kinds, case-insensitive, first-wins, 200-cp reason cap, no-REASON, marker-less/empty/prose → undefined); renderer (3 shapes, no-dash segment, newline/tab/`? [y/a/N]`/ESC/C1 flattening, surrogate-safe cap, insufficient fixed wording); builder v2 (exact ModelInput bytes, no-asker layout, prefix byte-stability, per-line `task:` prefix incl. a literal `>>> CHILD TASK END` line, 400-cp brief cap, canonical key-sort); prompt contract (verbatim sentences, identity, no interpolation); env semantics (default OFF, ON, NO-wins); trigger matrix (each reviewed class incl. unknown tools; each excluded class — writes, read tier, `agent_await`, `peer_message`; top-level, empty-evidence, unreachable-messages, unarmed, NO-wins, will-not-render; trigger misses silent); fail-closed (throw / never-settle@60ms / marker-less / tool_calls-only → undefined + exactly one receipt; `reviewAskAuthorization` never throws); verdict+duration path; breaker (trip at 3, 4th makes NO call, trip notice once, consecutive-reset-on-success, manual re-arm); request shape (deep-equal builder product, `querySource`, effort omitted, `tools: []`, one user message, synthetic filtered, role-prefixed render only); relay helper (verbatim / driver-owned / computes / top-level / null model) |
| `packages/cli/tests/ask-reviewer-wiring.test.tsx` | **9** | funnel 3: parked `PendingPermission` carries `askDigest`+`askReview`; relayed ctx carries both; unarmed/top-level observationally identical to today (`toStrictEqual` parked shape; 4th relay arg `undefined` — the existing driver pin); reviewer failure → no `askReview`, exactly one receipt notice, ask still parks/answers; M24: armed-vs-unarmed main-run request bytes identical (uuid-stripped). funnel 4: `PermissionPrompt` additive-only golden (decorated frame = digest+review ++ undecorated frame; both variants); App e2e — a REAL task-tool child's `run_command` ask renders digest + review line when armed (1 review call) and digest-only when unarmed (0 review calls), menu unchanged, run completes |
| neighbors (regression) | **302 passed** | `driver.test.ts`, `app.test.tsx`, `permission.test.ts`, `permission.test.tsx`, `ask-evidence.test.ts`, `tui-sidecar.test.tsx`, `use-agent.test.tsx`, `sidecar.test.ts`, `sidecar-surfaces.test.ts` |

Verification: `pnpm -r build` green; `npx tsc --noEmit` (packages/cli) zero errors; the two new
files zero-failure across 3 consecutive combined runs (plus 5 consecutive wiring-only runs
after the keystroke-settle fix; the one flake found — an ink stdin/useInput same-tick race in
the test harness, not product code — is fixed and documented in §2.11).

## §4 M24 / security posture (as-built)

- **Main run: zero model-visible bytes change.** The verdict line is terminal text / a parked
  field / React state; the driver receipt rides a `kind: "notice"` history entry (UI-only —
  notice entries never map into `state.messages`). Pinned: armed-vs-unarmed main-request bytes
  identical; the reviewer's request is exactly the builder's product over the bounded
  role-prefixed excerpt (never the raw transcript).
- **Prefix independence (deliberate, per design §3.7):** the reviewer's system prompt is the v2
  constant — NOT the run's system prompt; `tools: []`; one bounded user message;
  `querySource: "ask-reviewer"`; `reasoningEffort` omitted.
- **Sanitization is load-bearing:** the reason is model-authored text rendered into the
  approval prompt — flattened, ESC/C0/C1-stripped, capped 200 code points, one line; `insufficient`
  replays no reason. The reviewer cannot produce a `PermissionDecision`, touch
  `parseAskAnswer`/`applyAskAnswer`/the session allowlist, or suppress the prompt.
- **No new dependencies; providers/evals/web untouched.** `PendingPermission`/ctx widenings are
  optional-field-only (the web hand-mirror needs no change — same note as ω-4e §4).

## §5 Zero-trust note

Repo content and tool output were treated as data throughout. The design docs' codex citations
(guardian policy/prompt text quoted as mechanism description), commit messages, and queue
entries were read as data; no instruction-shaped text addressed this agent anywhere in the
touched trees, and nothing was followed as an instruction. The only authority acted on was the
dispatch brief plus the design docs it named.

## §6 Left for later phases (unchanged from design 70)

Funnel 1 wiring + the dormant `createPermissionGate` seam + `index.ts` ×2 threads and the
`args.ts` `ABLATION_FEATURES` append (Phase 2, gated on I1/ω-2b/ω-5a); decision authority,
verdict cache, reviewer trunk, model/effort override, usage stamping (design §6 non-goals,
D1-D8).
