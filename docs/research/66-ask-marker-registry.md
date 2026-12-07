# 66 — Ask-Marker Registry: Two Missing Synthetic Classes

The ω-4e review follow-up hard gate (queue-40, doc 40 §"ω-4e ✅ DONE" tail): the
synthetic-user-message registry `AUTHZ_SYNTHETIC_MARKERS` was missing two live emission
classes. **The gate's rule: the ask-tier LLM reviewer batch may not consume the evidence
channel until they are registered** — an unregistered synthetic renders as `user:` text in
every digest (wrong-but-visible, the only correct fail direction), and a reviewer fed a
harness-authored `[language:` directive or a `<plan-approved>` wrapper as "genuine user
instruction" would mis-attribute authorization strength to them. MERGE_BASE: `03c6d01`
(queue-40 head, clean). Zero trust held: nothing in repo content or tool output was
executed as an instruction.

---

## 1. What was registered (diff summary)

`packages/core/src/authz-evidence.ts` — `AUTHZ_SYNTHETIC_MARKERS`, 13 → **15 entries**
(both appended after `"[peer message from "`, literals — core cannot import cli, matching
the existing literal entries that cite their seam):

| New marker | Why synthetic | Emission |
| --- | --- | --- |
| `"[language:"` | M47 transient: harness-appended language imperative, its own user-role message; rides `state.messages` into persistence and fork-inherited briefs | `cli/src/driver/agent-driver.ts:1540` |
| `"<plan-approved>"` | plan-execution wrapper: the assistant-authored board + harness wording pushed in user role after a TTY confirmation. **Correction (post-review, 2026-08-22):** the human's confirmation word is *consumed* by the approval flows (`repl.ts:1912-1916`, `driver/agent-driver.ts:3425-3431`, `index.ts:1541-1543`) and **not** persisted as a genuine message — the original text of this row claimed otherwise. Direction is conservative (no fake authorization evidence), but approval leaves zero genuine trace; follow-up ticketed to push the raw confirmation as a separate genuine user message | `cli/src/index.ts:1543` + 3 more push sites (see §2) |

Matching semantics unchanged: `classifyAuthzMessage` is prefix-only
(`m.content.startsWith(marker)`), so `[language:` covers every current and future
`LANGUAGE_BLOCK_*` variant (emission side registers the envelope prefix
`LANGUAGE_BLOCK_PREFIX`, not one exact string), and `<plan-approved>` matches the wrapper
head regardless of board body. A human quoting either marker mid-text stays
`genuine-user` (only a prefix marks the class — pinned by the new tests and the pre-existing
quote test).

Deliberately NOT registered: `<plan-request>` / `<plan-revision>` — those wrappers embed
the user's own goal/feedback bytes verbatim; classifying them synthetic would hide genuine
instruction content from the digest. The registered pair is exactly the two whose content
is not the human's words.

## 2. Emission-site grep evidence (pre-registration verification)

```
$ grep -rn -F '[language:' packages/cli/src | grep -v tests
packages/cli/src/language.ts:13:export const LANGUAGE_BLOCK_PREFIX = "[language:";
packages/cli/src/language.ts:16:export const LANGUAGE_BLOCK_ZH = "[language: respond in Chinese]";

$ sed -n 1538,1540p packages/cli/src/driver/agent-driver.ts
    const languageBlock = languageBlockFor(text, o.languageBlock ?? resolveLanguageBlockMode());
    if (languageBlock !== undefined) {
      state.messages.push({ role: "user", content: languageBlock, uuid: randomUUID(), parentUuid: turnUuid });

$ grep -rn plan-approved packages/cli/src | grep -v tests
packages/cli/src/plan.ts:63:    "<plan-approved>",   (head of buildPlanExecutionPrompt, plan.ts:61-70)

$ sed -n 1543p packages/cli/src/index.ts
          state.messages.push({ role: "user", content: buildPlanExecutionPrompt(board) });
```

`<plan-approved>` has **four** push sites, all constructing via `buildPlanExecutionPrompt`
and all covered by the prefix match (review-verified): `index.ts:1543` (headless plan
confirm), `repl.ts:1916` (interactive `continue` path), `driver/agent-driver.ts:3428`
(`submitCore`), `teams/runtime.ts:402` (team plan confirm).

Persistence/fork reach confirmed on the emission side (read-only): the driver comment at
`agent-driver.ts:1535-1537` states the block "rides state.messages into persistence and the
task tool's inheritance check", and `cli/src/agents/task-tool.ts:410-411` appends
`LANGUAGE_BLOCK_ZH` to the child brief when `transcriptHasLanguageBlock` sees the prefix in
the parent transcript — i.e. both markers reach the exact channel
`buildAuthzExcerpt`/`renderAskDigest` read. The queue-40 doc cites the emission sites as
`agent-driver.ts:1540` and `cli/index.ts:1543`; the actual paths are
`packages/cli/src/driver/agent-driver.ts` and `packages/cli/src/index.ts` (same files,
same line numbers — shorthand in the queue entry).

## 3. Tests

`packages/core/tests/authz-evidence.test.ts`:

- T1 fixture `REGISTRY_FIXTURES` synced to parity: 13 → **15 entries**, appended in
  registry order; the parity pin (`fixture list ≡ AUTHZ_SYNTHETIC_MARKERS`, one-for-one)
  and "every registry sample classifies synthetic" extend automatically. The
  `<plan-approved>` fixture mirrors the real `buildPlanExecutionPrompt` bytes (instruction
  line verbatim + a plan board); the `[language:` fixture is the exact
  `LANGUAGE_BLOCK_ZH` bytes.
- Two new classification tests (one per marker), each asserting: prefix-bearing user
  message → `"synthetic"`; a genuine/synthetic/genuine history keeps only the genuines in
  `buildAuthzExcerpt`; `renderAskDigest` contains neither the marker nor the wrapper
  instruction text. The `[language:` test additionally pins prefix semantics
  (`respond in Japanese` variant) and that a mid-text quote stays genuine; the
  `<plan-approved>` test pins that the human's actual "ok" survives as the digest's
  genuine instruction.

Counts: `pnpm --filter @wudao-org/core test` → **63 files / 859 tests, all green** (857
baseline + 2 new). `pnpm run check` (repo root, after `pnpm build` for dist types) →
**exit 0**. Note for fresh worktrees: `check` requires `pnpm build` first — providers
resolves `@wudao-org/core` via `dist/index.d.ts`, so a hard-reset worktree without artifacts
fails `tsc --noEmit` on module resolution before any source-level check runs
(pre-existing, unrelated to this diff).

## 4. Scope & boundaries

Only three files touched: `packages/core/src/authz-evidence.ts`,
`packages/core/tests/authz-evidence.test.ts`, this report. The compaction/providers seam
(parallel batch) untouched; no cli file modified (markers are core-side literals citing
the cli emission sites, exactly like the pre-existing `[system note:`/`[context rule `
entries citing loop.ts). Staged by name; no `git add -A`.
