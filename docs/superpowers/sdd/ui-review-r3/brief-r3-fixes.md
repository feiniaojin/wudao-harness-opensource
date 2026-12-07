# UI Review Round 3 — Fix Brief (2026-08-21)

Repo: `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`. Branch `ui-review-r3-fixes` from `main` (HEAD 3746ae4). Package: `packages/web`. Baseline: 416/416 + `npx tsc --noEmit` clean (both enforced by `pnpm --filter @wudao-org/web build`/`test`). Must stay green and grow.

Tokens-only colors; SVG icons currentColor/1.75/24; match existing comment idiom.

---

## Important (fix all; I4 is deferred — see note)

### I1 — Wizard step-3 dead end for missing-endpoint providers
Wizard.tsx:319 — 下一步 is `disabled={!keySaved}` and 测试连接 can never pass without WUDAO_BASE_URL; the wizard only shows when no card is ready, so missing-endpoint cards (wizard.ts:25-27) are always present; the only exit is 跳过, which permanently writes completedVersion (:79-84).
**Fix:** at step 2, mark missing-endpoint providers (visual badge「需 BASE_URL」+ tooltip); at step 3, allow 下一步 with an endpoint warning when the chosen provider is missing-endpoint (key saved is enough; show「未配置 BASE_URL，连接测试跳过 — 可稍后在设置中配置」). No permanent dead end except deliberate 跳过. Tests: picking a missing-endpoint provider → step 3 can proceed with the warning; complete flow doesn't hang.

### I2 — Wizard has no back navigation
Wizard.tsx:290-341 — a wrong provider pick at step 2 can't be corrected.
**Fix:** add 上一步 at steps 3-5 (state already survives per reviewer); back from step 3 → step 2 keeps prior selection visible. Test: advance to 3 → back → step 2 shown with prior pick.

### I3 — Panel drag handles keyboard-inaccessible
App.tsx:1630-1651 — styles.css:1802 styles `[role="separator"]:focus-visible` but the divs lack `tabIndex`, so the ring is unreachable.
**Fix:** `tabIndex={0}` on both handles + keydown ArrowLeft/ArrowRight = ±16px (clamped to existing min/max, same handler as drag), Home/End = min/max, and `aria-valuenow/min/max` maintained on the role="separator" div. Test: focus a handle → ArrowRight fires the same width change as a drag; aria-valuenow updates.

### I5 — API-key inputs unlabeled
Wizard.tsx:200-211 + SettingsPage.tsx:267-273 — password inputs with placeholder-only labeling.
**Fix:** add `aria-label="API Key"` (or a visually-hidden `<label>`) to both. One-liners.

### I6 — SessionPicker Esc dead while rows load
App.tsx:306-308 — `if (shown === null) return` precedes the Escape branch.
**Fix:** hoist the Escape check above the guard. One line.

### I7 — notify() stacks duplicate notices forever
App.tsx:491-493 — unconditional appends into localNotes, rendered until /clear; no dedup, no dismiss.
**Fix:** collapse CONSECUTIVE duplicates with a ×N suffix (same text, bump count); cap the list at 50 (drop oldest, but never the newest). Test: notify("x") ×3 → one entry 「x ×3」; 60 notifies → list length 50.

### I4 — DEFERRED (do NOT implement in this round)
Session rename/delete is a feature (protocol op + driver + UI menu), not a fix. Instead: leave the code untouched and append a "M80 candidates" note in your report.

## Polish

### P1 — stale relative times
SessionSidebar.tsx:131 — add a 60s interval tick (one setInterval in the component, cleared on unmount) re-rendering the list. Test: fake timers advance 61s → time text re-renders.

### P2 — panel state not persisted across reload
App.tsx:445-452, 1490-1493 — persist panel widths + collapse flags + open tab strip (paths) to localStorage under one versioned key (`wudao.ui.v1`), hydrate on mount with the same clamps/validity checks (drop stale tab paths that no longer... you can't validate without a fetch — persist paths and silently drop ones that fail fileRead). Mode already persists via settings; do NOT duplicate it here. Test: set widths → unmount/remount → widths restored; corrupt JSON → falls back to defaults.

### P3 — palette scoring
App.tsx:170-182 — score by span compactness (shorter match window ranks higher) + basename-match bonus, then cap results at 20. No recent-files memory (skip that). Test: "app" ranks `app.ts` above `web/happy/mapper.ts`.

### P4 — palette input guard kills all chords
App.tsx:786-787 — the guard should only swallow the palette-owning chord (Ctrl/Cmd+P and Esc/arrows while the input is focused — the input's own handlers already cover typing); let Ctrl+B/Ctrl\/Cmd+, reach the global handler while the palette is open. Test: palette open + Ctrl+B still toggles the left panel.

### P5 — finish notification on desktop
App.tsx:1116 — keep `document.hidden` as-is but ALSO fire when `document.visibilityState === "visible"` AND window is not focused (`!document.hasFocus()`), guarded try/catch (jsdom lacks hasFocus → fallback true). Test: mock hasFocus false + hidden false → notification path taken.

### P6 — astral-plane highlight misalignment
App.tsx:235-243 — highlight slices `[...path]` (code points) while `hits` are UTF-16 indices. Convert to a consistent unit: build the highlight over the SPREAD array (map hits to code-point indices) or slice by UTF-16. Test: a filename with an astral char (e.g. "𝟘.ts") highlights correctly.

### P7 — Wizard/Settings Esc + focus
Wizard.tsx:149 (role="dialog", no Esc/focus ownership) + SettingsPage.tsx:214-219 (no Esc-to-close). Add Esc-to-close to both, and on open focus the dialog container (match the R1 useFocusReturn idiom where applicable — settings returns to the ⚙ trigger, wizard's Esc asks confirm before closing (it's first-run; accidental Esc shouldn't lose progress — show a small confirm or make Esc a no-op with a notice; pick confirm).

### P8 — Wizard writeError overwrites
Wizard.tsx:125-142 — collect failing ops into a list (render up to 3 latest + "+N more"). Test: two concurrent failures → both visible.

---

## Definition of done
- I1,I2,I3,I5,I6,I7 + P1-P8 fixed; I4 documented as deferred.
- Web suite green + new tests; `pnpm --filter @wudao-org/web build` clean (tsc included).
- Focused commits on `ui-review-r3-fixes`. NEVER `git add -A`.
- Report → `docs/superpowers/sdd/ui-review-r3/report-r3-fixes.md`. Final message: status + commits + one-line test summary + concerns only.
