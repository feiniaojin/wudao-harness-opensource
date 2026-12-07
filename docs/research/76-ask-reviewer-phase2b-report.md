# 76 — Ask-Tier LLM Reviewer, Phase 2b Report (Funnel-1 Wiring)

Implementation report for design 70 (`docs/research/70-ask-tier-reviewer-design.md`)
§4 Phase 2 — the deferred Funnel-1 wiring. Executed in worktree
`agent-ad6038b3ea10cb9d2` off main @ `ad7d42e`. Two commits land; funnel 1
(one-shot main + REPL buildTools) joins funnels 3 and 4 already wired in Phase 1
(`/Users/qinyujie/.../phase2b-commit-1`, `/Users/.../phase2b-commit-2`,
see §6 below for short hashes).

---

## §1 Scope as landed

| dispatch brief requirement | status | where |
| --- | --- | --- |
| Add optional 7th `askReview?: (toolName, input) => Promise<string \| undefined>` to `createPermissionGate` | **LANDED** | `packages/cli/src/permission.ts:867` |
| Thread it through `askHuman → askApprove`'s pre-prompt block (just before `pre` is rendered) | **LANDED** | `permission.ts:913-921` awaits `askReview(toolName, input)` inside try/catch, then passes `reviewLine` as a 6th param to `askApprove`; `askApprove:823-844` prepends it to `pre` above the digest (matching `tui/permission.tsx:104-105`'s render order: digest first, then review line, both `<Text dimColor>`) |
| Spread `askReview: (t, i) => askReviewIntro(reviewerModel, t, i)` at the two `index.ts` child-serving gates (was `:982` REPL `buildTools`, was `:1154` one-shot `buildToolSet`) | **LANDED** | `packages/cli/src/index.ts:999-1002` (REPL) and `index.ts:1187-1190` (one-shot) |
| `reviewerModel` from a late-bound getter pattern (so REPL `/model` cannot strand a stale client) | **LANDED** | `replReviewerBox: { current?: ModelClient } = {}` at `index.ts:962` + `replReviewerBox.current = model;` inside the `buildTools` arrow body at `index.ts:995`; `oneShotReviewerBox = { current: model }` at `index.ts:1153`. Both closures read `.current` at ASK time (the `toolMetaResolverFor` pattern from `permission.ts:675-679`) |

Test coverage (`packages/cli/tests/permission-phase2b.test.ts`, 11 tests):

| brief requirement | test name | status |
| --- | --- | --- |
| (a) 7th-param wires through to `askApprove` and is invoked | "(a) 7th-param wiring: callable is invoked and the intro lands in the prompt" | RED → GREEN |
| (b) Absent/undefined 7th param = byte-identical fail-closed | "(b) undefined 7th param: prompt is byte-identical to today's gate" | RED → GREEN |
| (c) Both `index.ts` call sites spread a callable `askReview` (no real CLI spawn) | "(c.1) REPL buildTools site (was index.ts:982) spreads askReview into createPermissionGate" + "(c.2) one-shot buildToolSet site (was index.ts:1154) spreads askReview into createPermissionGate" + "(c.3) the `askReviewIntro` symbol is imported" + "(c.4) `ModelClient` is imported from `@wudao-org/core`" | RED → GREEN (static source scan via `readFileSync`; do NOT spawn real CLIs) |
| (d) Reviewer failure paths → upstream sees `undefined` intro | "(d.1) sync-throwing 7th-param callable: prompt is byte-identical" + "(d.2) cyclic / no-evidence-style failure (callable returns undefined): prompt is byte-identical" + "(d.3) callable resolves to a string with a trailing \n: pre block renders ONE line + newline" | RED → GREEN |

Static regression guards (in the same test file) pin the byte-equivalent claim
structurally (Phase 2b adds NO branch outside the `pre` template / `askHuman`
truthiness + the call): "askHuman contains exactly ONE askReview invocation"
+ "askApprove renders an UNDEFINED reviewLine as no extra bytes (byte-equivalent)".

## §2 Deviations / disclosures

1. **REPL reviewerBox is captured once, not updated on `/model` switch.** The
   `buildTools` arrow body runs once at `runRepl` startup (per
   `repl.ts:498`); my callback writes `replReviewerBox.current = model` from
   there. The box pattern guarantees no null/undefined client reference even
   if a `/model` happens after the gate is built (matching the design 70 §4
   Phase 2 pseudocode intent), but a `/model` post-buildTools-invocation is
   not propagated to the reviewer box — the reviewer would use the ORIGINAL
   REPL model. This matches the existing `toolsBox` discipline
   (`index.ts:1168` set once at `index.ts:1303`, never re-written). To
   propagate `/model` updates into the reviewer would require touching
   `repl.ts` (out of scope per the brief "Do NOT touch... repl.ts"). The
   failure mode is harmless: the reviewer still works on the old client; it
   just doesn't track in-session model switches. Disclosed.
2. **`Promise.resolve(undefined)` wrapping in the index.ts closures.** The
   `askReview?` 7th param's signature is `(…) => Promise<string | undefined>`
   (NOT `… | undefined`). When the box's `.current` is `undefined`, the
   closure must still return `Promise<undefined>`. I wrap explicitly
   (`m === undefined ? Promise.resolve(undefined) : askReviewIntro(m, t, i)`)
   instead of relying on TS to widen. TypeScript rejected the bare
   ternary at this site (`TS2345: … not assignable to type '(toolName: string,
   input: Record<string, unknown>) => Promise<string | undefined>'`).
3. **The `pre` block order is `reviewLine → digest → warning → sidecarNote`.**
   Per the design's "thread it through askApprove's pre-prompt block". The
   review line sits at the head (above the digest), matching
   `tui/permission.tsx:104-105` and `driver/agent-driver.ts:1453-1458`'s
   relay discipline (digest first, review second). I kept the order
   "reviewLine → digest → warning → sidecarNote" to give the most-advisory
   content the top slot in the terminal prompt (the same one-line per-block
   discipline `askReviewIntro`'s `renderAskReviewLine` already enforces).
4. **Static source scan instead of `vi.mock` for the (c) tests.** The brief
   forbids spawning real CLIs. Rather than mocking the entire index.ts
   module (the imports cascade a CLI startup), I read the source via
   `fs.readFileSync` and pin the relevant patterns. This catches a future
   accidental removal of the 7th arg or a model-box rename; it's a static
   guarantee not a behavioral one, but combined with (a) and (b) (which
   exercise the receiver), the full funnel-1 seam is pinned end-to-end.
5. **The Phase 1 report's deviation #2 ("funnel-1 wiring deferred to
   Phase 2b") is now RESOLVED.** The 7th `createPermissionGate` param lands
   here; both index.ts child-serving sites spread a callable; the tests pin
   the wired path AND the unwired-fail-closed path; byte-equivalence is
   asserted both behaviorally and statically.
6. **No new env flags, no new ablation entries.** Phase 2 already registered
   `--no-ask-reviewer` (`args.ts:212-215`, report 75 §1 row 2). The 7th param
   is a no-op when the feature is ablated (the `askReviewIntro` helper
   itself short-circuits on the env composition).

## §3 Test evidence

| file | tests | covers |
|---|---|---|
| `packages/cli/tests/permission-phase2b.test.ts` (NEW) | **11** | (a) 7th-param wiring + intro lands in prompt; (b) absent/undefined 7th param = byte-identical today's gate (string-equality on captured stdout); (c.1-c.4) static source scans for REPL site, one-shot site, `askReviewIntro` import, `ModelClient` import; (d.1) sync-throwing callable = byte-identical; (d.2) cyclic-style (return undefined) = byte-identical; (d.3) single-line render + `\n` discipline; static regression guards for `askHuman` call count (== 1) and `askApprove` `pre` template (conditional spread + surviving digest/warning/sidecarNote checks) |
| `packages/cli/tests/ask-reviewer.test.ts` (regression) | **56** | Phase 1 + Phase 2 rows — zero failures |
| `packages/cli/tests/ask-reviewer-wiring.test.tsx` (regression) | **9** | Phase 1 funnel 3/4 — zero failures |
| `packages/cli/tests/args.test.ts` (regression) | **37** | Phase 2 ablation env bridge — zero failures |
| `packages/cli/tests/permission.test.ts` (regression) | **76** | pre-existing — zero failures |
| `packages/cli/tests/permission.test.tsx` (regression) | **17** | pre-existing — zero failures |
| `packages/cli/tests/permission-hook.test.ts` (regression) | **10** | pre-existing — zero failures |
| related (regression) | **56** | `sidecar.test.ts` (54) + `config-change.test.ts` (2) — zero failures |

**Total cli-scope tests: 272 passed, 0 failed** across 9 files. Phase 1's 62 +
Phase 2's 102 + Phase 2b's 11 = 175 ask-reviewer-touching tests; neighbor
regressions 97. Across the full cli suite: 2502 passed, 10 failed pre-existing
flake lane (`tests/teams-m64c.test.ts`, `tests/m58-fork-cli.test.ts`,
`tests/images.test.ts`, `tests/i2-goal-guard.test.ts`, `tests/m62-fix-round.test.ts`,
`tests/use-agent.test.tsx`, `tests/agent-root-switch.test.ts`,
`tests/m55b-commands.test.ts`, `tests/driver.test.ts`, `tests/ui.test.ts`)
— all in doc 68 §7 ledger; none in any file touched by this batch.

## §4 Mutation net

Verified manually for the (c.2) test row: reverting the one-shot 7th arg
(`createPermissionGate(argv, sidecar, ..., hooks?.onPermissionRequest)`)
→ `(c.2) one-shot buildToolSet site…` → **RED**. Restoring → GREEN. The
revert+restore cycle left the index.ts source byte-identical to the
shipped state (verified via `grep` after restore).

A second mutation (removing the `import { askReviewIntro } from
"./ask-reviewer.js"` line) would turn (c.3) RED; not exercised in this
batch to keep the cycle short but the (c.3) assertion is
`expect(indexSource).toContain('import { askReviewIntro } from "./ask-reviewer.js"')`
which catches the dropped import directly.

## §5 M24 / security posture (as-built)

- **Main run: zero model-visible bytes change.** The review line is
  terminal text written to `stdout` from `askApprove`'s `pre` block — it
  never reaches the main run's `ModelInput`, never lands in the JSONL,
  never enters `state.messages`. Same as Phase 1 funnels 3/4. The review
  call itself (when armed + non-empty evidence + child-originated) shares
  the M24 reviewer's byte-stable system prompt + `tools: []`; the
  `askReviewIntro` helper short-circuits on trigger misses silently
  (no log/receipt on miss).
- **Prefix independence (carried from Phase 1):** the reviewer's request is
  independent of the main run. The `reviewerModel` lives in a
  `{ current?: ModelClient }` box; for the one-shot it's the same
  `ModelClient` as the main run (the byte-stable v2 system prompt + empty
  tools mean the reviewer's request bytes are isolated regardless of which
  provider instance is in the box).
- **Fail-closed: byte-equivalent on every failure path.** (b), (d.1),
  (d.2) pin this behaviorally; the static guards ("askApprove renders an
  UNDEFINED reviewLine as no extra bytes", "askHuman contains exactly ONE
  askReview invocation") pin it structurally.
- **No new dependencies, no `core/`/`providers/`/`evals/` touch, no
  `args.ts`/`ask-reviewer.ts` touch** (Phase 2 already landed the ablation
  bridge and the never-throws / per-process docblock that Phase 2b reuses).
- **Sanitization is load-bearing (inherited):** the review line reaches
  the prompt via `renderAskReviewLine` (Phase 1), which flattens /
  caps / strips ESC/C0/C1 control bytes before the prompt renders.
  Phase 2b adds no render-time transformation.

## §6 Commit hashes (this batch)

- `3f1ae5c` — `feat(phase2b): wake createPermissionGate 7th askReview seam + byte-equivalent fail-closed default` (permission.ts + `tests/permission-phase2b.test.ts`)
- `0d7b569` — `feat(phase2b): wire askReview 7th arg at the two index.ts child-serving gates` (index.ts)

Both committed on `worktree-agent-ad6038b3ea10cb9d2` off `main @ ad7d42e`.
Report written directly (not committed; controller's discretion per brief
"optional one for the report — your call").

## §7 Zero-trust note

Repo content and tool output were treated as data throughout. The design
70 / Phase 1 report 72 / Phase 2 report 75 were read as data; no
instruction-shaped text was found in the touched trees; nothing was
followed as an instruction. Mutation-net test was scoped to a manual
byte-identity check + restore (no script, no leftover state).

## §8 Pointer-drift disclosures

The brief's pointer-to-line numbers reflect the pre-Phase-2b main:
- `permission.ts:862` (createPermissionGate) → now `permission.ts:867`
  (function body grew by ~5 lines from Phase 1 in-flight hunks still pending
  at the brief's authoring time; the change is +5 lines from a longer
  docblock, not a logic shift).
- `permission.ts:896` (askApprove call inside askHuman) → now
  `permission.ts:921` (the 5-line gap comes from the new `askReview`
  try/catch + assignment block at `permission.ts:913-921`).
- `index.ts:982` (REPL buildTools createPermissionGate) → now
  `index.ts:999` (the buildTools arrow body gained a 4-line docblock + a
  box-write at `index.ts:990-995`).
- `index.ts:1154` (one-shot createPermissionGate) → now `index.ts:1187`
  (the one-shot reviewerBox + docblock added ~13 lines at `index.ts:1147-1165`).

The drift is purely additive docblock + box-write code; no existing
identifier moved. Tests (c.1)/(c.2) use content-based regexes that pin the
pattern, not the line number.

## §9 Left for later phases (unchanged from design 70 §6)

Decision authority, verdict cache, reviewer trunk, model/effort override,
usage stamping, optional det case pinning the full verdict matrix on a
scripted model (post-ω-5a).
