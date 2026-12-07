# 64 — ω-4e Report: Reviewer Authorization Evidence (Guardian Pattern)

Import-queue item 15, executed against design `63-omega-4e-design.md` (the single source of
truth; this report cites its §-numbers). MERGE_BASE: `05a0fa91a0fe1f938ebe86a6ee9c45d0c9419090`
(ω-4d head, clean fast-forward). Commits: `158f815` (core) → `3900086` (cli wiring) →
`091fb40` (tests) → this report. Zero trust held: no instruction-shaped text in repo content
or tool output addressed this agent; the codex prompt sentences quoted by the design were
treated strictly as data describing codex's mechanism.

---

## 1. What landed (per commit)

### `158f815` — `feat(core)`: the pure evidence module

**`packages/core/src/authz-evidence.ts`** (new, ~300 lines with docblocks), exported from
`packages/core/src/index.ts` (append-only block after ω-4d's shell-snapshot export):

- `classifyAuthzMessage` — user-role content starting with any `AUTHZ_SYNTHETIC_MARKERS`
  entry, or whose first line ends with `(restored)`, is `"synthetic"`; unmarked user text is
  `"genuine-user"`; assistant content is `"assistant"` (never classified by content); tool
  role and empty content are `null`.
- `AUTHZ_SYNTHETIC_MARKERS` — the frozen **13-entry** registry (design §2's poisoning map,
  one entry per seam class): `[compacted summary]`, `[compacted`, `[SKILL_PRUNED:`,
  `[SKILL_REINJECTED:`, `[system note:`, `[stop blocked]`, `[prompt blocked]`,
  `[context rule `, `[subagent task]`, `[resume]`, `[monitor`, `[scheduled task`,
  `[peer message from `. Marker constants are imported read-only from
  `compaction.js` / `tools/monitor.js` / `scheduler.js` (ω-2b/ω-4a-frozen files untouched).
- `buildAuthzExcerpt` — classify → drop null/synthetic → **keep the LAST
  `AUTHZ_MAX_MESSAGES`=8 survivors** (codex's filter-then-drain order,
  `user_authorization.rs:33-63`) → `truncateEvidenceText` each at
  `AUTHZ_MAX_MESSAGE_TOKENS`=900 (chars ≈ tokens × `AUTHZ_APPROX_CHARS_PER_TOKEN`=4). The
  ONE truncation point in the pipeline — the render never truncates again (the `51ebf5b184`
  double-truncation lesson).
- `truncateEvidenceText` — under budget verbatim; over → head + `<evidence_truncated
  omitted_approx_tokens="N" />` + tail, budget split half/half, split points on CODE-POINT
  boundaries (`Array.from`, never into a surrogate pair), `N ≈ (chars−budget)/4`.
- `renderAuthzExcerpt` — `>>> ROOT CONVERSATION START` + `AUTHZ_RULE_SENTENCE` (verbatim
  bytes from the design) + every content line prefixed `user: `/`assistant: ` (CRLF
  normalized, empty lines skipped — Rust `"".lines()` semantics) + `>>> ROOT CONVERSATION
  END`. Delimiters emitted only here; because every content line is prefixed, no content can
  sit at column 0 and impersonate one.
- `renderAskDigest` — the terminal view: `↳ asked by: subagent <role> · task: <brief head
  80>` then up to 2 GENUINE-user entries (latest, history order), each char-capped (200) and
  still per-line role-prefixed. No assistant lines.
- `buildReviewerModelInput` — the queued ask-tier reviewer's single construction site:
  `{ systemPrompt: REVIEWER_SYSTEM_PROMPT, messages: [one user message], tools: [] }`, the
  message = `renderAuthzExcerpt(excerpt)` + `\n` + canonical JSON `{tool, arguments}` of the
  audited call (the sidecar's discipline and field naming). `REVIEWER_SYSTEM_PROMPT` is a
  byte-stable non-interpolated constant carrying codex's untrusted-evidence framing.

### `3900086` — `feat(cli)`: the asker context + wiring

**`packages/cli/src/ask-evidence.ts`** (new): `AskContext` rides a
`node:async_hooks` `AsyncLocalStorage` — the codebase's first, small, load-bearing use.
`decorateChildGate` wraps a gate with `storage.run({asker, getRootMessages}, () => gate(...))`
(pass-through faithful: the inner decision returns verbatim; the permission pipeline,
`loop.ts`, and the `canUseTool` signature are untouched). `currentAskContext()` reads the
store; `askDigestPrefix()` returns the digest lines, or `undefined` with no context (the
byte-identical guarantee), or the asker line alone when no root messages are reachable.

Modified (hunk-per-hunk per design §4):
- `packages/cli/src/agents/task-tool.ts` — BOTH spawn sites decorate `ctx.canUseTool` with
  `{kind:"child", role, brief}` and `() => ctx.getForkContext?.()?.messages`: the foreground
  `runChild` (`:787` region, role from `o.childRole.id`, brief from `o.prompt` — covers
  isolated, worktree and fork children) and the background `registry.spawn` (`:703` region,
  `profile.id` / `childPrompt`). Teammate spawns (which own their machinery) are untouched.
- `packages/cli/src/permission.ts` — one-shot `askApprove` folds `askDigestPrefix()` into
  `pre`, first block before warning/sidecar.
- `packages/cli/src/repl.ts` — `askHuman` folds the digest into `full`, same position.
- `packages/cli/src/driver/agent-driver.ts` — `PendingPermission.askDigest?` (H1), the
  `onPermissionAsk` ctx widened with `askDigest?` (H2), and `askPermission` threads the
  digest into both the relayed ctx (`{...ctx, askDigest}` only when present — identical ctx
  identity otherwise) and the parked object (H3).
- `packages/cli/src/tui/use-agent.ts` — the `onPermissionAsk` type gains the optional 4th
  ctx param (structural, backward-compatible).
- `packages/cli/src/tui/permission.tsx` — optional `askDigest?: string` prop, rendered dim
  first in both prompt variants.

**Deliberately untouched** (per the hard constraints): `app.tsx` (the ask-state copy +
PermissionPrompt spread are the deferred post-ω-4d 3-line follow-up), `loop.ts`,
`canUseTool` signature, monitor/workflow/compaction/shell-snapshot files, `packages/web/**`
(optional-field-only additions; web hand-mirrors the driver shapes and compiles unchanged —
proven by the full `pnpm run check`).

### `091fb40` — `test`: the §5 matrix (see §4 below)

---

## 2. Deviations from the design doc (each with the reason)

1. **`[SKILL_REINJECTED:` added to the registry (13 entries, not 12).** The design's §2
   poisoning table cites `compaction.ts:617, :621` as covered seams — :621 is
   `formatSkillReinjectedBody`, whose user-role message carries the skill's FILE BYTES below
   the `[SKILL_REINJECTED:` head. The §3.2 marker list omitted that prefix, so as-written a
   reloaded skill body would classify genuine and render as `user:` — exactly the strongest
   poisoning class the design names for `[context rule]`. The brief's own "13-entry registry"
   count matches 12 prefixes + the restored rule only if the reinjected prefix is counted as
   the covering entry for that row. Registered; T1 pins it one-for-one.
2. **`(restored)` matched on the FIRST line's suffix, not the whole content's end.** The
   design's literal "ends with `(restored)`" matches only `restoreBoardFromSpan`'s no-newline
   branch (`compaction.ts:632`); the multi-line branch (`:633`) splices the suffix after the
   header line, mid-content — and the design's §2 row cites BOTH lines. First-line matching
   covers both branches; T1 tests both.
3. **`AskerInfo` defined in core, re-exported by the CLI module.** §3.2's `renderAskDigest`
   (a core function) takes an `AskerInfo`, but §3.3 declares the interface in the CLI module
   — core cannot import cli. The type is a pure data shape; it lives in
   `authz-evidence.ts` and `ask-evidence.ts` re-exports it.
4. **`canonicalJson` implemented locally in the core module** (same sorted-keys recursive
   algorithm as the sidecar's `cli/workflow/structured-output.ts`). Core cannot import the
   CLI's, and the design's import discipline ("only types plus [the] marker constants")
   forbids adding an import edge.
5. **`REVIEWER_SYSTEM_PROMPT` wording chosen.** The design pins byte-stability and codex's
   untrusted-evidence framing, not exact bytes. The verdict contract in the prompt
   (`{"risk":"low"|"high","reason":"…"}`) follows the sidecar's existing `parseRisk`
   vocabulary for consistency. No consumer exists yet, so the constant can still evolve
   before anything depends on its bytes (T8 pins identity-across-calls, not the text).
6. **`askDigestPrefix()` returns `undefined` (not `""`) with no context.** §3.3's signature
   comment says `""` but §3.3's reading-side description and §3.4's byte-identical guarantee
   both say `undefined`; `undefined` is what makes the happy path provably byte-identical.
   Relatedly: context + unreachable/empty root messages → asker line only, reconciling
   §3.3's "yields messages" with its "absent getForkContext → asker line only".
7. **The design's T3 lone-surrogate check expression was itself wrong.**
   `/[\uD800-\uDFFF]/.test(c)` on a COMPLETE surrogate pair matches (regex `.test` is a
   substring search over the string's UTF-16 units). The implementation is correct
   (`Array.from` never splits pairs); the test uses the correct form — no length-1
   code-point element inside the surrogate range — plus exact head/tail code-point counts
   (1800/1800) proving boundary alignment.
8. **T6's "last 8 are ALL summaries" fixture is an all-synthetic history.** Any genuine
   message elsewhere legitimately survives filter-then-last-8 (it would BE in the window),
   so the empty-excerpt case requires a history with no evidence material at all. Same
   semantics, unambiguous fixture.
9. **`core/index.ts` append is one value-export block + one type-export line**, not a literal
   single line — same permitted class (append-only export addition), placed after ω-4d's
   shell-snapshot export per the brief.

## 3. Judgment calls

- **A background-spawn T13 variant was added** beyond the letter of T13 (which names the
  foreground path). The design wires TWO decoration sites; the extra test drives a real
  `registry.spawn` child and asserts its gate carries the asker — the `:703` site is now
  test-pinned, not just review-pinned.
- **The digest brief head flattens whitespace** (`\s+` → space) after capping at 80 code
  points, so a multi-line spawn prompt cannot break the single-line asker format
  (`↳ asked by: … · task: …`). Pinned in T7.
- **The driver relays ctx by conditional spread** (`{...ctx, askDigest}` only when a digest
  exists; otherwise the original ctx object passes through unchanged) — keeps the parked and
  frontend-relay paths observationally identical on the happy path, not just textually.
- **`classifyAuthzMessage` does NOT trim leading whitespace before marker matching**
  (codex's `trim_start`), per the design's literal "starts with". A whitespace-prefixed
  marker message would classify genuine — a named micro-residual, same class as the peer
  report branch (§5 concerns).
- **Eval det set NOT rerun.** Design §4: "the deterministic eval suite needs no
  recalibration — the ω-4e acceptance is the §5 matrix" (zero model-visible bytes changed —
  the digest is terminal text only). §5 mandates nothing evals-side; skipped deliberately
  rather than spending live-model budget unmandated.

## 4. Test evidence (observed counts)

| gate | result |
| --- | --- |
| `packages/core` full suite | **853/853 passed** (63 files), includes the 26 new T1-T8 tests |
| `packages/core/tests/authz-evidence.test.ts` alone | 26/26 |
| `packages/cli/tests/ask-evidence.test.ts` alone | **11/11** (T9-T14, incl. the background-site variant) |
| `packages/cli` full suite (4 runs) | best **2344/2345**; ONE load-flake per failing run — see below |
| `pnpm run check` (all packages + scripts) | **exit 0**, twice (initial and final tree) |
| `pnpm run build` (all 7 packages) | **exit 0** |
| evals deterministic set | not mandated by design §5 — skipped (see §3) |

**The one full-suite flake, run to ground.** Full cli runs hit a single timing-dependent
failure each time, in varying files (`agents-scope` ENOTEMPTY tmpdir-cleanup race once;
`agent-root-switch` "notice landed" polling assertion twice). Each file passes 3/3
standalone. Decisive check: with my changes stashed, the PRISTINE MERGE BASE full run also
failed — **2 failures in yet other files** (`agents-lineage`, `m61-goal`), both the same
notices/registry-settle timing character, on machinery ω-4e does not touch. Conclusion:
pre-existing load flake in this environment; the added test FILE (146 vs 145) reshuffles
vitest's worker scheduling and thereby WHICH tests get hit. ω-4e's own suites (37 new tests)
are deterministic and green on every run.

## 5. Concerns + follow-ups

1. **The TUI does not render the digest yet** (deliberate): `app.tsx`'s ask-state copy
   (`:460-474` region) and `<PermissionPrompt>` spread (`:1467-1472` region) are ω-4d-owned
   and deferred. The seams compile and the component renders the optional prop; until the
   3-line follow-up lands, the digest is live on one-shot, REPL, and driver-parked
   (web/headless) asks only.
2. **Registry residual (named in the design §3.6/§6)**: an unmarked synthetic user-role
   message classifies genuine. Today that is the peer `report` branch
   (`peer/inbound.ts:146-148`, 200-char-capped, sanitized) plus any future seam that forgets
   to register. Mitigations shipped: the one-array pin (T1), the module-docblock rule, and
   the render's per-line label (a missed marker shows as `user:` text — visible, not silent).
3. **No kill switch** — per design §3.7 not needed in v1 (the feature adds no decision); a
   `"ask-evidence"` `ABLATION_FEATURES` entry is a one-line follow-up if the controller wants
   symmetry with `login-shell` (args.ts was ω-4d in-flight).
4. **The load flake is worth a separate look** (pre-existing, base-proven): the affected
   tests assert "notice/history eventually" right after a busy-flag poll, with no settle
   margin — candidates for a bounded re-poll independent of ω-4e.
5. **`a` still records a session-wide rule even when asked by a child** (Gap 2): the widening
   is now VISIBLE at the ask, not narrowed — scoping rules by asker is the deferred semantics
   change (design §6).
