# UI Review Round 2 — Fix Report (2026-08-21)

Branch `ui-review-r2-fixes` (from `main` @ `c917cec`), package `packages/web` (+ `protocol.ts`). Brief: `brief-r2-fixes.md`.
Result: **C1, I1–I8, P1–P7, P8, and the desktop invoke conversion all fixed**; `pnpm --filter @wudao-org/web test` **413/413 green** (baseline 393, +20 new in `tests/ui-review-r2.test.tsx`), `pnpm --filter @wudao-org/web build` clean.

## Deviations from the brief (read first)

1. **C1's premise was factually wrong — the fix is written to be honest under both drivers.** The brief says `agent-driver.ts`'s real `clear()` "is only invoked via the + button's `submit('/clear')`". It is not: `routedSubmit` routes `/clear` into the frontend-owned group and returns `"frontend"` **without clearing anything** (`agent-driver.ts:1970`; no `clear` op exists in the server dispatch either). So the + button was in fact a full production no-op (the op fired, nothing happened — its test only pinned the wire frame). `performClear` therefore treats the outcomes explicitly: a `"frontend"` reply = the driver defers the render to the client → the view wipe IS the clear (today's driver); any other outcome = the driver executed it → its history-reset frame owns the view (`PROTOCOL.md` already documents `/clear` as a reset trigger); a rejection or a dead wire = the `clearView()` offline fallback. If the driver later grows a real `/clear` execution, the web side needs no further change — the reset frame path is already wired.
2. **I1 — chose the parked-draft seam, not true overlays.** App owns a `draftRef` mirror (the composers report every buffer write through the new `onBufferChange` prop — a ref, zero per-keystroke re-renders) and re-seeds the buffer on every hidden→visible / mode-swap transition **through the existing `/edit` draft prop** (nonce-keyed, same applied-once discipline). A permission ask popping mid-typing no longer eats the text, in all three modes, with no layout churn. The old simple-mode NIT pin ("buffer wiped on a settings swap") pinned exactly the bug I1 fixes and was superseded — the updated test pins the stronger contract (the EDITED buffer comes back, not the consumed arm).
3. **I8 wording.** The receipt/notice says 「已切换，重载后完全生效」(both the settings receipt and the App notice) — the flip is live, the reload only finishes per-mode panel polish.
4. **P5 — IconFileText got a real slot** (file tabs, `IconFolder`'s dir-tab twin) instead of deletion; dir tabs and file tabs are now symmetric. No dead icon exports remain.
5. **P8 — implemented** the trivial version: one class + one keyframes (`.msg-ai` fade-in 0.12s). Existing rows keep their DOM nodes (stable keys), so only NEW finals animate — the live-plain-text → markdown pop softens without animating the whole transcript.
6. **P2 — one exemption.** The global `:focus-visible` ring (2px `var(--accent)`, offset 1px) covers buttons/options/tabs/separators/inputs (the palette's `.search-input` included — it had `outline:none` with no replacement). The composer textarea is exempt: its card's `focus-within` border IS its focus indicator; a ring inside the pill would double-indicate.

## Critical

### C1 — typed `/clear` wiped only the view
- `App.performClear` is now the ONE path behind every confirm: typed `/clear` (ClearConfirm), the + button (NewChatConfirm), and the sidebar's 新对话 (→ onNewChat → ClearConfirm). See Deviation 1 for the outcome semantics. The modal copy tells the truth (「clears the conversation and starts fresh」).
- Tests: `ui-review-r2` — the + confirm's `frontend` reply wipes the view; offline (gave-up) the confirm falls back to the view wipe with an honest receipt and **zero** submit ops. Baselines updated (`components.test` /clear, `buddy-mode` 新对话) to the submit-wire semantics.

## Important

### I1 — composer unmounts destroyed the draft
The parked-draft seam (Deviation 2). `InputBox` routes every buffer write through one `applyValue()` → `onBufferChange`; `SimpleComposer`/`SimpleMode` forward it. Test: type → ask pops (composer unmounts) → ask resolves → text still present, in advanced AND simple mode.

### I2 — sidebar resume had no busy guard
Guarded at the shared seam: `onPickSession` refuses while busy with the same notice wording the 📋 picker uses — covers the sidebar row and any picker that outlived a run start. Test: busy + sidebar click → no `resume` op on the wire, the refusal notice appears.

### I3 — PermissionModal autofocus + Enter granted
`autoFocus` dropped from the allow button; the dialog container owns focus (`tabIndex={-1}` + focus effect, the ClearConfirm/NewChatConfirm idiom — the dialogs were EXTENDED, not re-written); the modal keydown now maps **Enter → deny** alongside Escape. ClearConfirm's `y — clear` autoFocus dropped too. Tests: Enter on the open PermissionModal → `answerPermission allow:false` fires, zero allow ops, `activeElement` is the dialog; ClearConfirm Enter → keep, no `/clear` submit.

### I4 — workspace switch killed a live run
Every switch entry (recent pick + 打开其他目录's picked path) funnels through `requestWorkspaceSwitch`: busy OR unsent draft (the `draftRef` from I1) → the `SwitchConfirm` modal (「切换工作区？」with the reason line; Enter/Esc cancel, explicit 仍要切换 executes); a quiet state switches straight through. Tests: busy pick → confirm appears, no `switchWorkspace` op until 确认; a draft-only state gates too; 取消 keeps everything.

### I5 — ResumePicker cancel lied; Esc/scrim dead
ResumePicker: modal-level Escape + scrim click (target === overlay) close. AskUserCards: same pair wired — the modal-level Esc covers the option cards AND the free-text input (the input's own Esc handler was removed; the event bubbles to the modal). Tests: both pickers × (Esc, scrim); the free-text input's Esc bubbles.

### I6 — no prefers-reduced-motion
ONE `@media (prefers-reduced-motion: reduce)` block at the sheet's end (`transition-duration: 0.01ms !important; animation-iteration-count: 1 !important`, universal — no per-rule scatter); the JS twin `prefersReducedMotion()` guards the one programmatic smooth scroll (`jumpToBottom` → `behavior:"auto"`), with a try/catch so jsdom/old webviews keep the smooth default. Tests: the CSSOM shows exactly one such block with the two declarations; a mocked `matchMedia` flips the scroll to `auto`, the default stays `smooth`.

### I7 — clearView didn't bump historyEpoch
`clearView()` bumps `historyEpoch` like the reset frames do. Test (App-level): two seen write-tools → `clearView()` → ONE new write-tool after the clear bumps the tree refresh (pre-fix the high-water sat at 2 and the new write was silent).

### I8 — mode chips didn't live-flip; sidebar went stale
`SettingsPage` reports a successful `ui.defaultMode` write through the new `onModeApplied` prop; App flips `setUiMode` immediately + lands 「已切换…重载后完全生效」. The sidebar's load effect re-runs on `activeSessionId` changes (list + active highlight no longer stale after 新对话/resume). The stale "optimistic apply point" comment rewritten to describe the real mechanism. Tests: chip write → the shell flips live (closing settings lands on the simple shell) + the notice; a session-id change → a second `sessions` op.

## Polish

- **P1** — `.buddy-cell.buddy-main { position: relative; }` (the advanced column's `.ide-cell.ide-right` twin already had it — sanity-checked); `.jump-bottom` now anchors to the chat column in Buddy mode.
- **P2** — the focus ring (see Deviation 6).
- **P3** — one `aria-live="polite"` region in App (`.sr-only`, the clip pattern) rendering the turn phase (生成中…/空闲) + the latest notice text.
- **P4** — `historyKey(entry, i)` composite keys (`kind#position#first-8-chars`) on HistoryList rows and ToolGroup's inner cards; the no-id limitation is documented in the helper.
- **P5** — IconPlus (+ button), IconClose (tab ×), IconFileText (file tabs); hero chips are plain text (no emoji). No new icon components.
- **P6** — the busy-Esc handler no-ops while `.ctx-menu/.ctx-backdrop/.search-scrim/.ws-backdrop/.modal` is mounted. Test: ctx menu open + Esc in the composer → menu closes, **no** `interrupt` op.
- **P7** — the title comment now says what the code writes (the static 悟道; the promised id8 never shipped).
- **P8** — done (Deviation 5).

## Desktop invoke conversion

- `tauriNotifyFinish()` → `__TAURI__.core.invoke("plugin:notification|notify", { options: { title } })`, fire-and-forget with the rejection swallowed (same silence as the old absent-namespace case, never an unhandled rejection); returns `true` only when the invoke was fired. Comment rewritten (no more "neither is wired yet").
- `onOpenOtherWorkspace()` → `invoke("plugin:dialog|open", { options: { directory: true, multiple: false } })`; `null`/`""` = cancel; a defensive `string[]` resolves `[0]`; the picked path rides the same `requestWorkspaceSwitch` gate (I4); a browser without invoke keeps the CLI-fallback notice.
- Tests: the dialog invoke + routing into the switch flow, the cancel and array-shape cases, and the no-invoke fallback; the finish-notification test now mocks `core.invoke` (the old `__TAURI__.notification` mock could never fire either).

## Test summary

`tests/ui-review-r2.test.tsx` (20 tests) covers each brief finding; baselines updated where behavior intentionally changed: `components.test` (/clear → submit-wire semantics), `buddy-mode.test` (同上), `finish-notify.test` (core.invoke mock), `new-chat.test` (IconPlus glyph), `settings-page.test` (I8 receipt), `simple-mode.test` (the superseded NIT pin — see Deviation 2). **413/413 green, build clean.**

## Commits

- `51ab9d0` fix(ui): r2 I3+I5+I7 — Enter-safe dialogs, honest Esc/scrim closes, clearView epoch bump
- `01f9343` fix(ui): r2 I1+P6 — the parked composer draft seam; overlay-open Esc never interrupts
- `c74db90` fix(ui): r2 P1+P2+P3+I6+P8 — buddy anchor, focus rings, sr-only live region, reduced-motion block, turn-end fade
- `51c85e8` fix(ui): r2 P4+P5 — stable history row keys; plain-text hero chips
- `1ef0157` fix(ui): r2 C1+I1+I2+I4+I6+I8+P3+P5+P7 + invoke — App-level wiring + the round's test suite

## Notes for the merger

- `apps/desktop/src-tauri/Cargo.lock` shows a working-tree modification (a cargo re-resolution — zbus/zvariant & co.) that predates this branch's work and is **not** part of these fixes; it was left unstaged.
- C1's server-side completion (the driver actually executing `/clear`, or a `clear` op) is the natural follow-up — the web side already handles both shapes (see Deviation 1).
