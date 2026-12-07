# UI Review Round 3 — Fix Report (2026-08-21)

Branch `ui-review-r3-fixes` (from `main` @ `3746ae4`), package `packages/web`. Brief: `brief-r3-fixes.md`.
Result: **I1, I2, I3, I5, I6, I7 + P1–P8 fixed; I4 deferred (documented below)**. `pnpm --filter @wudao-org/web test` **437/437 green** (baseline 416, +21 new in `tests/ui-review-r3.test.tsx`), `pnpm --filter @wudao-org/web build` clean (tsc gate included).

## Deviations from the brief (read first)

1. **P5 — the brief's jsdom premise was factually off.** jsdom DOES implement `document.hasFocus()` (it returns `false`), so the "jsdom lacks hasFocus → fallback true" case never runs there. The code keeps the specified fallback (a MISSING hasFocus reads *focused* → the old hidden-only behavior, never over-notify); what changed is the baseline pin: `finish-notify.test`'s "a VISIBLE window never flashes" now mocks `hasFocus → true`, because jsdom's native `false` (visible + unfocused) notifies **by design** under the fix — the round's own suite pins that new arm.
2. **P7 settings — focus lands in the composer, not on the ⚙.** The input area unmounts while settings is open; on close the composer remounts and autofocuses its textarea, superseding `useFocusReturn`'s ⚙ restore (React runs the unmount cleanups before the new mount effects). The composer is the better target anyway (the user closes settings to type); the pinned contract is "focus is somewhere useful, never stranded on `<body>`".
3. **I1 — the step-③ button relabels for missing-endpoint providers.** A card without `WUDAO_BASE_URL` can never pass a test, so the paste there saves DIRECTLY; keeping the label 测试连接 on a button that skips the test would be dishonest. It reads 保存 Key for those providers (保存中… while pending), and the standing warning 未配置 BASE_URL，连接测试跳过 shows before any interaction. The pass-gated 下一步 for endpoint-bearing providers is untouched (test-before-continue stands), and the skip-is-permanent `completedVersion` contract is untouched.
4. **P2 — stale-tab validation is lazy, not eager.** Persisted tab paths hydrate unvalidated (v1 cannot check existence without a fetch); a tab drops when its read REJECTS, via FileViewer's new optional `onReadFailed(path)` prop wired through a latest-ref (stable identity — the viewer's fetch effect keys on it). An inactive stale tab drops when activated. A transient read failure drops the tab too — accepted per the brief's "silently drop ones that fail fileRead".
5. **P3 — three-term score, not two.** Span compactness + basename bonus alone TIE for the brief's own example ("app" hits `app.ts` at 0-2 and `web/happy/mapper.ts` at 5-7 — both width 2); the earlier-match index breaks the tie (shallower/left-er wins). Score = `last−first + (in-basename ? 0 : 1000) + first`, smaller is better, deterministic.
6. **Test baseline — 16 App-mounting suites reset the layout key in `afterEach`.** jsdom's localStorage survives across tests within a file; without the reset the persisted layout leaked across mounts (ide-layout's drag tests and tabs' strip tests failed on hydrate). One uniform line per file: `window.localStorage.removeItem("wudao.ui.v1")`.

## Important

### I1 — Wizard step-3 dead end for missing-endpoint providers
Step ② badges missing-endpoint cards 「需 BASE_URL」(warn-tinted, tooltip explains the save-without-test); step ③ shows the standing 「未配置 BASE_URL，连接测试跳过 —— 可稍后在设置中配置」 warning, saves the paste directly (no `settingsTestConnection` op ever fires), and the saved key unlocks 下一步. Tests: the full walk (badge → warning → direct save → proceed → complete → `onDone`), and the never-fired test op.

### I2 — Wizard back navigation
上一步 at steps ③-⑤ (in a right-side `.wizard-nav` group with the primary; 跳过 keeps the left slot). State survives the walk — back from ③ shows ② with the prior pick still selected. Tests: the back walk ③→②→③ and ⑤→④; ①/② carry no back button.

### I3 — Panel drag handles keyboard-inaccessible
Both `role="separator"` divs: `tabIndex={0}` (the r2 `:focus-visible` rule finally reaches them), `aria-label`, `aria-valuemin=180` / `aria-valuemax=floor(40%·innerWidth)` / `aria-valuenow` maintained, and ArrowLeft/Right = ±16px, Home/End = bounds — all through the SAME `clampPanelWidth` the drag and dbl-click reset ride, right handle mirrored exactly like its drag delta. Tests: value trio, +16 = the drag's 16px, clamps, mirroring, aria tracking.

### I5 — API-key inputs unlabeled
`aria-label="API Key"` on the wizard's key input and every settings provider card's key input. Tests query both surfaces.

### I6 — SessionPicker Esc dead while rows load
The Escape branch hoisted above the `shown === null` guard (arrows/Enter stay guarded). Test: `rows={null}` + Esc → `onClose`.

### I7 — notify() stacks duplicates forever
`appendNotice` (exported, pure): consecutive duplicates fold into one 「text ×N」 row (count rides the text — HistoryList renders notices verbatim); the list caps at 50, dropping the OLDEST. Tests: pure fold/cap semantics + App-level (three busy + refusals → ONE 「×3」 notice row).

### I4 — DEFERRED (per the brief)
Session rename/delete is a feature (protocol op + driver storage + UI menu), not a fix. Code untouched. **M80 candidates**: (a) a `session.rename` / `session.delete` op pair over the existing sessions store (driver-side id8 → name mapping already exists: `SessionRow.name`), (b) the SessionSidebar row's context menu (rename inline, delete with confirm — the r2 I4 SwitchConfirm idiom), (c) the 📋 picker showing the same affordance.

## Polish

- **P1** — one 60s `setInterval` in SessionSidebar re-renders the relative times (cleared on unmount; a re-render, never a refetch). Test: fake timers, 61s → 2分钟前 flips to 3分钟前.
- **P2** — widths + collapse flags (left/center/right/buddy) + open tab strip (paths + active index) persist under `wudao.ui.v1`; hydration re-clamps widths, validates shapes, corrupt JSON → defaults. See Deviation 4 for the stale-tab rule.
- **P3** — ranked matches (Deviation 5), capped at 20; the empty-query listing keeps its 50 cap.
- **P4** — the input-focused guard swallows ONLY Ctrl/Cmd+P; Ctrl+B / Ctrl+\ / Cmd+, reach the global handler with the palette open. Test: Ctrl+B from the palette's own input toggles the tree panel; Ctrl+P there still never self-closes.
- **P5** — visible + `!hasFocus()` also notifies (Deviation 1).
- **P6** — `pathCharsWithHits` maps UTF-16 hits onto code points at the render boundary; 「𝟘.ts」 highlights 「ts」 unshifted (pinned at both the unit and component level).
- **P7** — wizard: focus owned on open, Esc → confirm (继续配置 keeps everything, zero writes; 跳过并退出 rides the SAME skip write; Esc-at-⑥ hands back directly). Settings: Esc closes, focus owned on open (Deviation 2).
- **P8** — `writeErrors: string[]`; ⑥ renders the 3 latest + 「+N more」. Test: two concurrent failures (setMode + ui.defaultMode) both visible — the old single slot kept only the last.

## Test summary

`tests/ui-review-r3.test.tsx` — 21 tests, one per brief finding (I4 excepted). Baseline edits: the 16 App-mounting suites' `afterEach` reset (Deviation 6); `finish-notify.test`'s focused-window mock + `hasFocus` own-property cleanup (Deviation 1). **437/437 green; build (tsc + vite) clean.**

## Commits

- `d250ffb` fix(ui): r3 I1+I2+P7+P8 — the wizard's missing-endpoint save path, back nav, Esc confirm, write-error list
- `29ec8d5` fix(ui): r3 I3+I6+I7+P2+P3+P4+P5+P6 — keyboard separators, persisted layout, notice fold/cap, palette scoring+guard+astral, picker Esc, unfocused notify
- `2bc997f` fix(ui): r3 I5+P7+P1 — labeled key inputs (settings), settings Esc/focus ownership, sidebar time tick
- `78e1536` test(ui): r3 suite (21 tests) + baselines — localStorage reset between tests, focused-window finish mock

## Notes for the merger

- The working tree carries pre-existing untracked files (benchmarks, screenshots, `docs/superpowers/sdd/ui-review-r2/review-package-r2.diff.txt`) that predate this branch — none were staged.
- P2's eager alternative (validate every persisted tab on mount) was rejected: one `fileRead` per restored tab on every load; the lazy drop costs zero extra fetches (the active tab fetches anyway).
