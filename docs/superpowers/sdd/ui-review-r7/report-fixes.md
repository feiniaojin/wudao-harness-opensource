# UI Review Round 7 — Fix Report (2026-08-21)

Branch `fix/r7-fixes` (from `main` @ `d971838`). Scope: the three findings OUTSIDE the pending workspace spec (the `__TAURI__` invoke sites I1/I2 are spec'd separately — untouched here).
Result: **I3 + P1 + P2 fixed.** Deterministic tests added (`packages/web/tests/ui-review-r7.test.tsx`, 9 tests); every pin that names the old copy repinned in the same commits (cli ×3 files, det-53, web ×3 files).

## Judgment calls (read first)

1. **P1 — the /provider refusal's bespoke tail is dropped, not kept.** The finding unifies the family to one template; the old 「⚠️ 运行无法 /provider（当前回复流式进行中）—— 请等本轮结束后再切换（在下一轮边界生效）」 became exactly 「⚠️ 运行中无法 /provider（任务进行中）」. The dropped tail's two facts are both covered: the reason (a reply is streaming) is what （任务进行中） says, and "switch again after this turn" is what every busy refusal implies. Keeping a one-member tail would recreate the inconsistency the finding flags. The matcher is `includes("运行中无法 /provider")` on `noticesOf`'s joined string — it passes either way; strictness was chosen for the copy, not the matcher.
2. **P1 — 切换会话 has no slash command.** The web picker/sidebar refusals apply the template as 「⚠️ 运行中无法 切换会话（任务进行中）」 (no `/` — it is not a command; the driver's `/switch` is branch switching, a different action).
3. **P1 — web test assertions repinned beyond the brief's list.** The brief names the cli pins (driver.test / m52-ctx / m63-provider-switch) and det-53. The web suites pinned the pre-unification prefix by substring (`toContain("⚠️ 运行中无法 /clear")` — still green after the change). They are repinned to the full unified copy (ui-review-r2/r4/r5) so the suffix can't silently drift later.
4. **I3 — the fold threshold is ≥2, matching the tool runs.** Two identical notices already read as spam; a singleton stays a plain row. Interleaved different texts never fold (a differing text breaks the run).
5. **I3 — SimpleHistoryList (simple/buddy shells) is out of scope, noted.** The finding names HistoryList.tsx (the advanced column). The simple shell renders notices verbatim by design and its LOCAL notices are already folded at append time by r3-I7's `appendNotice` (`text ×N` rides the entry text); server-pushed hook-warn spam in the simple shell remains unfolded — an accepted boundary, listed here rather than silently widened.
6. **P2 — named-all-7 style, not a SETTINGS_ALLOWLIST pointer.** settings-ops.ts has no `SETTINGS_ALLOWLIST` identifier (the allowlist lives in `settingsSet`'s if-chain and its own error message), so the comment names the 7 keys verbatim, in the error message's order. Two sibling comments with the same 2-of-7 staleness (`settings-layer.ts:378`, `settings-ops.ts:19`) were fixed in the same class.

## I3 — hook-warn notice spam folds (web)

**Problem.** `groupToolRuns` folded only `COLLAPSIBLE_TOOLS` runs; the driver's `hookWarnSink` (agent-driver.ts R6-I1) appends ONE notice per fire, so a hook that warns on every tool call spammed one `.entry-notice` row per fire.

**Fix.** The O(n) transform gains a notice arm: runs (≥2) of consecutive IDENTICAL notice texts become one `{ kind: "noticegroup", text, entries }` row — the same shape and ≥2 rule the tool runs use. `NoticeGroup` renders the repeated text once with ` ×N` and the toolgroup's click-to-expand contract (local state, `aria-expanded`, `data-open`; each fire's own row mounts on open, exactly as unfolded notices render). View-side only — history entries stay immutable. A differing text breaks the run. New `.noticegroup` CSS keeps `.entry-notice`'s warn tone on the head (a folded warning still reads as a warning) with the toolgroup's dim count/expander. The stale r3-I7 comment in App.tsx ("HistoryList renders notices verbatim, so the count rides the text") is updated — the LOCAL append-time fold still rides the text (it keeps the local list itself bounded and serves SimpleHistoryList, which has no view fold), and the view fold now covers whole-history runs.

**Tests** (`tests/ui-review-r7.test.tsx`): pure transform — 3 identical → one noticegroup (text preserved, entries 3); interleaved A/B/A → three plain rows; lone notice stays; 2-run folds; a non-notice entry breaks the run; notice runs and tool runs fold independently in order. Render — 3 identical hook warns render one 「… ×3」 head, collapsed (zero `.entry-notice`, `aria-expanded=false`); expand → all three rows with the full text, collapse → hidden, `data-open=false`; interleaved texts render one row each (no `.noticegroup`); the spam scene end-to-end (user, read×3, warn×3, assistant) folds BOTH runs between the ordinary entries.

## P1 — busy-refusal copy unified (driver + web + every pin)

**Problem.** Two families said the same thing differently: the driver 「⚠️ 运行无法 /X（任务进行中）」 (8 sites: /clear /rewind /compact /edit /switch /provider /init /plan — /provider with a bespoke tail) vs web 「⚠️ 运行中无法 X」 (7 sites: /clear ×3, /resume, /edit, 切换会话 ×2).

**Fix.** Both unified to 「⚠️ 运行中无法 /X（任务进行中）」 — 8 driver sites in `agent-driver.ts` (including /provider, see Judgment call 1) and 7 web sites in `App.tsx` (see Judgment call 2). Same-commit repins: `driver.test.ts` (/plan /rewind /clear), `m52-ctx.test.ts` (/compact), `m63-provider-switch.test.ts` (/provider), det-53's `refused:` matcher (`includes("运行中无法 /provider")`), and the web suites (Judgment call 3). `grep 运行无法` across packages/apps/docs: zero hits — the old family is gone, eval can't drift.

## P2 — stale settings-allowlist doc

**Problem.** `packages/server/src/index.ts`'s `settingsSet` doc said the allowlist is "(ui.defaultMode, memoryEnabled)" — 2 of the 7 writable keys.

**Fix.** Names all 7 (ui.defaultMode, ui.theme, ui.accent, memoryEnabled, model.defaultModel, model.defaultEffort, wizard.completedVersion — verbatim from `settingsSet`'s own error message in `driver/settings-ops.ts`, same order) and points at the owning handler. Judgment call 6's two sibling comments fixed the same way. Comment-only; no behavior.

## Test summary

`pnpm -r build` clean (0 tsc errors). `pnpm -r --workspace-concurrency=1 test` (serialized — see Concerns) **all green**: core 745/745, providers 246/246, web **508/508** (baseline 499 + 9 new in `tests/ui-review-r7.test.tsx`), server 33/33, evals 86/86, slack 68/68, cli **1943/1943** (the three repinned files re-verified in isolation: 129/129). `pnpm --filter @wudao-org/evals eval`: **54 passed / 0 failed / 0 skipped** — det-53 green on the new matcher, live 01–04 green.

## Concerns

- **Full-suite load flakes (pre-existing, branch-independent).** `pnpm -r test` (parallel package runs) failed 1–3 tests per attempt on THIS machine with a DIFFERENT set each time and none in files my diff touches: core's write-verify/diagnostics-seam (`[verify skipped: node --check timed out after 500ms]` — subprocess-budget timeouts under load) and cli's m55b-commands/m63-provider-switch/tui-sidecar (same class the r4 report documented). Every one passes in isolation on this branch (core 745/745 at 09:00, cli's three files 129/129, tui-sidecar 8/8 alone); my diff has no import path into any of them (core depends on nothing I touched; the cli changes are string literals + comments). The green full-run above is the serialized `--workspace-concurrency=1` invocation. If this recurs, the write-verify 500ms budget deserves its own hardening pass.

## Commits

- `4e1996d` fix(web): r7 I3 — runs of identical notices fold (text ×N) with the toolgroup's expand/collapse contract
- `fa19793` fix(cli+web+evals): r7 P1 — busy refusals unified to 「⚠️ 运行中无法 /X（任务进行中）」 (driver 8 sites + web 7 sites; det-53 and every pin follow in-commit)
- `4fb134c` fix: r7 P2 — the settings-allowlist docs name all 7 writable keys (server port + the two cli siblings)
