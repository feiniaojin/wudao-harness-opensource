# UI Review Round 2 — Fix Brief (2026-08-21)

Repo: `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`. Branch `ui-review-r2-fixes` cut from `main` (HEAD has everything — no stale-base trap this time). Package: `packages/web` (+ one protocol.ts touch). Baseline `pnpm --filter @wudao-org/web test` = 393/393; must stay green and grow.

All colors from tokens.css only. Icons: SVG currentColor/1.75/24. Match existing comment idiom (WHY-comments, terse bilingual style).

---

## Critical

### C1 — typed `/clear` wipes only the VIEW; the driver conversation survives
App.tsx:1581-1594 — typed `/clear` (ClearConfirm) calls `client.clearView()`; `agent-driver.ts` has a real `clear()` but it's only invoked via the + button's `submit("/clear")` (App.tsx:1598-1608). After a typed /clear, the next submit silently carries the full "cleared" context to the model; the modal copy ("saved session stays on disk") hides the divergence.
**Fix:** route ClearConfirm's confirm through the same `submit("/clear")` path the + button uses; keep `client.clearView()` only as an offline fallback (when submit is unavailable/refused). Unify both entry points to ONE code path and fix the modal copy to describe what actually happens. Clear the composer state exactly as the + flow does.

## Important

### I1 — composer unmounts on ask/modals → typed draft destroyed
App.tsx:1150 + SimpleMode.tsx:160 — InputBox/SimpleComposer unmount when `ask !== null` / resumeRows / clearPending / settingsOpen / mode swap; the draft lives in composer-local state (InputBox.tsx:115) and is destroyed on each. A permission ask popping mid-typing eats the text.
**Fix (choose the smaller):** EITHER lift the draft buffer to App-level state (a parked/draft seam; SimpleMode communicates via props/callback) so unmount/re-mount restores it, OR keep the composer mounted and render the ask/settings/resume overlays as TRUE overlays (position over, not conditional-unmount). Whichever you pick, add a test: type text → open permission modal → close it → text still present. Apply to all three modes.

### I2 — sidebar resume has no busy guard
SessionSidebar.tsx:123 — row click resumes with no guard while the 📋 picker (App.tsx:1220-1226) and typed /resume (App.tsx:835-839) refuse mid-run. A mid-run sidebar click branches a live turn.
**Fix:** pass `busy` down (or guard inside App's onPickSession) — mid-run click notifies a refusal like the picker does. Test: busy + sidebar click → no resume op on the wire, a notice appears.

### I3 — PermissionModal autofocuses ALLOW; reflex Enter grants the tool
PermissionModal.tsx:75, 35-50 — `autoFocus` on "y — allow once", no Enter case in the modal keydown: Enter/Space natively click allow. Same class as R1's I7, surviving in the highest-stakes dialog. ClearConfirm.tsx:39 has the same autofocus hazard.
**Fix:** drop autoFocus on the allow/danger buttons in BOTH dialogs; focus the modal container; modal keydown handles Enter explicitly → map to the SAFE action (deny / cancel), Escape likewise. Space must not natively activate a focused destructive button — after de-autofocusing, default focus is the container so no native activation. Tests: Enter on open PermissionModal → deny fires, zero allow ops; same for ClearConfirm → cancel.

### I4 — workspace switch kills a live run
App.tsx:966-992 — `window.location.href = r.url` immediately on pick: no busy guard, no unsent-draft guard (both exist for session switching).
**Fix:** same gate as session switch: busy → confirm modal ("run in flight — switch anyway?"); unsent draft → confirm. Only then navigate. Test: busy + switch pick → confirm appears, no navigation until confirmed.

### I5 — ResumePicker cancel lies; Esc and scrim dead
ResumePicker.tsx:24-32, 47 — cancel button says "cancel (esc)" but keydown handles only 1-9; Esc and scrim click do nothing. AskUserCards.tsx:32-40,55 same class (Esc/scrim unwired — wire them while there).
**Fix:** Escape keydown + scrim onClick close the picker; test both.

### I6 — no prefers-reduced-motion anywhere
styles.css has R1's new transitions (404, 455, 990, 1059, 1439) + `tree-spin-pulse` infinite keyframes (1383-1388); App.tsx:800 smooth `scrollTo` — all ignore the media query.
**Fix:** one `@media (prefers-reduced-motion: reduce)` block in styles.css: `* { transition-duration: 0.01ms !important; animation-iteration-count: 1 !important; }` (or targeted equivalents) — keep it ONE block, no per-rule scatter; and guard the JS `scrollTo` with a `matchMedia("(prefers-reduced-motion: reduce)")` check → `behavior:"auto"`. Test: guard test asserting the media block exists and the scroll helper respects the query (mock matchMedia).

### I7 — clearView doesn't bump historyEpoch
protocol.ts:521-524 — the agent-write watcher's high-water (App.tsx:576-592) skips the first N write-tools after a VIEW-only clear. Mostly moot once C1 lands (typed /clear goes through submit), but `clearView` remains as the offline fallback and MUST stay coherent.
**Fix:** bump `historyEpoch` inside `clearView()` (same as other history-replacing ops). Test: clearView → subsequent write-tool events count from zero.

### I8 — mode chips don't live-flip; sidebar goes stale
SettingsPage.tsx:372-385 + App.tsx:1575-1577 — chips only persist (`下次打开生效`), no reload prompt; the App comment claims an "optimistic apply point" that doesn't exist. SessionSidebar.tsx:81-95 loads once on mount: after 新对话/resume the list + active highlight are stale until a mode flip.
**Fix:** on write success call `setUiMode` immediately + show a 「已切换，重载后完全生效」notice; refresh the sidebar session list when `activeSessionId` changes (re-fetch or subscribe — follow the existing client's sessions op pattern). Fix/remove the stale comment. Tests: chip click → setUiMode fired + notice; resume → sidebar refetches.

## Polish

### P1 — jump-bottom anchors wrong in Buddy mode
styles.css:1744 vs 1058-1072 — `.buddy-cell.buddy-main` lacks `position:relative` so `.jump-bottom` (absolute bottom:132px right:18px) anchors to the grid, not the chat column; a 6-row composer (~190px) overlaps it. Add `position:relative` to `.buddy-cell.buddy-main` (and sanity-check the advanced column already has it).

### P2 — focus rings missing
Only hover-reveal rules exist (1360, 1458); `.search-input` has `outline:none` with NO replacement (1683-1691); textarea/tree-filter replace outline with a 1px border tint (371, 1651). Keyboard users lose position in the palette.
**Fix:** add a consistent `:focus-visible` ring using tokens (e.g. `outline: 2px solid var(--accent); outline-offset: 1px;` — pick the token the codebase already uses for focus, else accent) applied to interactive elements globally or per-component; `.search-input` gets the replacement ring.

### P3 — zero aria-live
No `aria-live` anywhere: streaming phase changes, busy→idle, notify() receipts are invisible to screen readers. Add ONE polite live region in App (render the latest notify text + a compact turn-phase line like 「生成中… / 空闲」), `aria-live="polite"`.

### P4 — history rows keyed by index
HistoryList.tsx:181 keys rows by index while ToolGroup/ToolResult keep local expand state (147-156, 90) — a history replacement can attach stale expand state to different rows. Key by a stable per-item identity (id if present, else a composite of role+seq you can derive deterministically). If ids genuinely don't exist client-side, derive `key = `${role}#${i}#${content.slice(0,8)}``-style stable composite and note the limitation in a comment.

### P5 — dead icon exports; stray glyphs
IconPlus/IconClose/IconFileText defined but never rendered (icons.tsx:73, 90, 47): use IconPlus for the + new-chat button (App.tsx:1209 area), IconClose for tab ×; IconFileText — if no slot fits, DELETE it (dead code). Hero chips still emoji (EmptyHero.tsx:15-17) — replace with plain text chips (no emoji) or existing icons; no new icon components unless a slot demands it.

### P6 — Esc double-binds (menu + interrupt)
With a ContextMenu open and composer focused, one Esc both closes the menu (ContextMenu.tsx:43-49, window listener) and interrupts the run (InputBox.tsx:259-262 — no stopPropagation; the textarea keydown fires FIRST, then bubbles to window).
**Fix:** InputBox's Esc handler must no-op when an overlay is open. Honest cheap version: check `document.querySelector(".ctx-menu, .search-overlay, .picker-overlay")` (match actual overlay class names) and skip the interrupt for that press; or lift an "overlayOpen" flag from App if one already exists. Test: menu open + Esc → menu closes, no interrupt op.

### P7 — stale title comment
App.tsx:996-1002 comment claims the title carries session id8; code always writes 悟道. Fix the comment to match reality.

### P8 — turn-end format pop (optional, skip if it risks churn)
LiveArea.tsx:39 streams plain text, final renders markdown (HistoryList.tsx:45) → visible pop. If a trivial CSS fade on the swap exists (one class, one transition), add it; otherwise leave and note in the report.

## Desktop invoke conversion (pairs with the Rust plugin registration landing separately)

With `withGlobalTauri:true`, the injected global is CORE-ONLY — `__TAURI__.notification` / `__TAURI__.dialog` namespaces NEVER exist (the current optional-chaining calls have always silently no-op'd; the Rust plugins are being registered now).
**Fix both call sites to the invoke bridge:**
- App.tsx:366 `tauriNotifyFinish()`: use `window.__TAURI__?.core?.invoke("plugin:notification|notify", { options: { title: FINISH_TITLE } })` — return `true` when the invoke callable exists and was fired (fire-and-forget; a later rejection falls back to nothing — same as today's absent-namespace case). Update the leading comment (drop "neither is wired yet").
- App.tsx:978 `onOpenOtherWorkspace`: detect `__TAURI__?.core?.invoke`, call `invoke("plugin:dialog|open", { options: { directory: true, multiple: false } })`; treat `null`/`""` as cancel; handle a defensive `string[]` shape by taking [0] (belt-and-suspenders; multiple:false should return string|null). Browser without invoke → the existing CLI-fallback notice (unchanged).
Update any tests mocking `__TAURI__.dialog`/`.notification` namespaces to mock `core.invoke` instead.

---

## Definition of done
- C1, I1-I8, P1-P7 (+P8 optional), desktop invoke conversion — all fixed.
- `pnpm --filter @wudao-org/web test` green + new tests: C1 clear routing, I1 draft survival, I2 busy sidebar guard, I3 Enter-deny on both dialogs, I4 switch confirm, I5 Esc/scrim, I6 reduced-motion guard, I7 epoch bump, I8 live mode flip + sidebar refresh, P6 overlay-first Esc.
- `pnpm --filter @wudao-org/web build` clean.
- Focused commits on `ui-review-r2-fixes` (`fix(ui): ...`). NEVER `git add -A`.
- Full report → `docs/superpowers/sdd/ui-review-r2/report-r2-fixes.md`. Final message: status (DONE/DONE_WITH_CONCERNS/NEEDS_CONTEXT/BLOCKED) + commits + one-line test summary + concerns only.
