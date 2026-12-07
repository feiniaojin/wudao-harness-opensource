# UI Review Round 4 — Fix Report (2026-08-21)

Branch `ui-review-r4-fixes` (from `main` @ `629f9da`), package `packages/web` (+ the one PROTOCOL.md line). Brief: `brief-r4-fixes.md`.
Result: **I1–I4, P1–P6, follow-ups 1–3 fixed; P7/P8 skipped per the brief (notes only)**. `pnpm --filter @wudao-org/web test` **471/471 green** (baseline 457, +14 new in `tests/ui-review-r4.test.tsx`), `pnpm --filter @wudao-org/web build` clean (tsc gate included).

## Deviations / judgment calls (read first)

1. **P2 — the brief answered its own paren question.** `Wizard.tsx:351` 「(推荐)」 and `:183` 「只读+询问(安全档)」 ALREADY conform to the resolved standard (half-width parens, no surrounding spaces — the dominant `只读(写入都会询问)` style); both untouched. The actual "mixed" sites (half-width parens WITH a leading space) were `兼容端点 (wudao)` ×2 (SettingsPage + Wizard) and `新对话 (清空当前会话)` (App) — all three converted to the standard.
2. **I1 — the re-arm set is reject + notice + noop.** The brief enumerates reject and noop; `notice` joins them because M79b's image lease keeps its drafts on exactly the notice/noop outcomes (the driver refused the turn and already said why) — the text-only path now mirrors that contract. `started`/`steered` took the turn (cleared stays cleared); `frontend` keeps the current notice-only behavior (the fallback note already explains the TUI path). The image path needed nothing: its lease already keeps text + rail on every failure outcome.
3. **I2 — the guard arms through a new `onAccentPicked` seam.** Local accent picks happen inside SettingsPage (the ◐ topbar toggles theme only), so the page reports each pick back (optional prop — standalone mounts keep compiling) and App arms `accentTouched` (themeTouched's lifecycle: armed on the first local change, never cleared).
4. **I3 — verified in protocol.ts before keying on it.** `onMessage`'s history arm (protocol.ts:638) bumps `historyEpoch` on every `reset:true` frame, and a reconnect's re-auth gets a full reset replay — so epoch moves ARE the reconnect signal. The FIRST epoch change (the mount's own auth replay) is exempt (the tree mounts behind the settingsStatus gate and fetches fresh anyway); every later change bumps the tree refresh key and rides the viewer's fetch key. `/clear`/`resume` replays refetch too — equally right there (the workspace may have moved on).
5. **P1 — heading stays, everything else in ClearConfirm joins the Chinese.** Buttons are exactly the brief's 「清空」/「保留 (esc)」; the muted body line and the dialog's aria-label are Chinese now; the `y`/`n`/Enter/Esc single-shot keyboard contract is unchanged (pinned). The reconnecting banner reads `连接断开(close 1006) — 正在重连(第 3/8 次)… 重连后自动回放历史` — `close N` stays a status token.
6. **P4 — the right-panel auto-collapse at narrow widths is deferred** (the brief's own "Skip … note in report"): a coarse pointer does not imply a narrow window, and the auto-collapse policy deserves its own pass with the <900px/<700px crossings it must not fight. The one `@media (pointer: coarse)` block bumps only the hit areas.

## R4 Important

### I1 — failed submit silently destroys the composed text
The composer clears its buffer BEFORE `onSubmit` (the synchronous text-only handshake), so a rejected `client.submit` (socket drop mid-op → `failPending`, or any server error) left only a notice — the text was gone. The failure paths now re-arm through the `seedDraft` seam (nonce-bumped, so it lands even though the composer already cleared; the same seam the parked-draft restore rides). Composes with M79b's submit lease: staged images already survive failure on the lease — only the TEXT needed re-arming, and only on the failure path. Tests: reject → text back + `submit failed` notice; noop → text back; started → stays cleared.

### I2 — accent lacked the stale-reply guard
`applyAccent(s.settings.uiAccent ?? "green")` ran unconditionally on every settingsStatus reply while `applyTheme` sat behind `themeTouched` — a blue pick raced by a stale reply reverted to green. Mirrored the guard (`accentTouched`; armed via SettingsPage's new `onAccentPicked` on any local pick, cleared never). Test: blue picked with settingsStatus in flight → the stale `uiAccent:"black"` reply lands → accent stays blue.

### I3 — tree/viewer never refresh after reconnect
Commands + settingsStatus re-fetch on `snap.connection`, but the tree cached on `refreshKey` (write-tool watcher only) and the viewer on `[client,path,isDir]` — after gave-up→重连 the panels rendered stale content behind a recovery banner. Now: epoch changes after the first observed one bump the tree refresh key (FileTree wipes its listing cache and reloads root + expanded dirs), and the viewer takes a new optional `refreshEpoch` prop in its fetch deps (absent = never refetch — bare mounts keep compiling). Test: ok→dropped→ok on a scripted-timer reconnect → the tree root AND the open tab's read re-fire on the NEW socket.

### I4 — App-level chords were undiscoverable
(a) `/help`'s keys block gains ONE chord line: `Ctrl+P file search · Ctrl+B left panel · Ctrl+\ center panel · Cmd/Ctrl+, settings · Ctrl+W close tab · Ctrl+Tab cycle tabs · Ctrl+1-9 jump tab` (slash help keeps its TUI-parity English). (b) FileSearch carries the SessionPicker header idiom: `文件搜索 — ↑↓ 选择 · Enter 打开 · Esc 关闭` (the generic `.search-pop .session-head` rule styles it). No new help surface. Tests: the formatSlashHelp unit pin (all six chords), the /help-through-the-composer render, and the header text.

## R4 Polish

- **P1** — see Deviation 5. ClearConfirm: buttons 清空 / 保留 (esc), Chinese muted line + aria-label, heading stays; reconnecting banner Chinese. Baselines repinned (`components.test`).
- **P2** — the busy refusals read 「⚠️ 运行中无法 /clear」 (typed /clear, + button, sidebar 新对话) and 「⚠️ 运行中无法切换会话」 (the 📋 picker + sidebar rows); the three mixed paren sites converted (Deviation 1). Baselines repinned (`ui-review-r2`).
- **P3** — `onResize` re-clamps BOTH stored widths through the same `clampPanelWidth` the drag/keyboard/dbl-click ride (state set only when the clamped value differs — an unrelated resize never churns the persist effect; widening never GROWS a panel). Test: 720px tree at 1800px → 900px resize → 360px (and chat 400→360).
- **P4** — one `@media (pointer: coarse)` block (the reduced-motion block as the consolidation model) bumps `.ide-toggle`, `.filetree .at-btn`, `.tabbar .tab .tclose` to 24×24 hit areas; glyph sizes stay; `.icobtn` is already 26px. Pinned by a source-level test (jsdom does not evaluate media queries — the raw-sheet seam shell-visual/flow-visual already use). Deferred: the narrow-band right-panel auto-collapse (Deviation 6).
- **P5** — the provider cards' key inputs label per card: `` `${card.label} API Key` `` (a screen reader announces WHICH provider's field has focus). The wizard's single input keeps its plain `API Key` (not an enumerated site). Baseline updated (`ui-review-r3`).
- **P6** — `uiModeTouched` (declared, never read) deleted.

### P7 / P8 — skipped per the brief
P7 (product-gap note) and P8 (bundle fine) are report-only by the brief's own line — no code, no tests. P8's observation stands: the web bundle is unchanged in shape by this round (no new dependencies, one CSS block, no new surfaces).

## Web follow-ups (driver /clear on main)

1. `SubmitOutcome` gains `"cleared"` (protocol.ts) — the word the driver returns since the real /clear arm (agent-driver.ts:2155; PROTOCOL.md's submit row already documents it).
2. `performClear`: `"cleared"` → 「(history cleared — fresh session; the saved history stays on disk for /resume)」 — the driver wiped the conversation, rotated the session id, and its reset frame owns the view; `"frontend"` (older server) keeps the view-reset wording; anything else (e.g. `notice` — a run in flight) leaves the view untouched. The stale r2-review comment ("routedSubmit returns frontend unconditionally") is gone. Test: the reset frame + `cleared` reply → fresh-session receipt, view-reset wording never fires.
3. `PROTOCOL.md`: the attachmentGet example ref gains `kind:"image"` to match `ImageAttachmentRefWire` (the submit/history examples already carried it).

## Test summary

`tests/ui-review-r4.test.tsx` — 14 tests, one block per finding (I1 ×2, I2, I3, I4 ×3, P1, P2 ×3, P3, P4, FU2). Baselines repinned for the r4 copy: `components.test` (reconnect banner), `ui-review-r2` (the two busy-refusal notices), `ui-review-r3` (the per-card API-key labels). **471/471 green; build (tsc + vite) clean.**

Cross-package verification on this branch: core 723/723, providers 246/246, server 33/33, evals 86/86, slack 68/68.

**Pre-existing cli flake (not this branch):** `packages/cli/tests/m58-prompt-history.test.tsx` fails 2 tests (a 5s vitest timeout + a contaminated history-file count) under a loaded full-suite run, passes in isolation. Interleaved A/B of `main` vs this branch (3 rounds each, same machine): main {pass, **fail**, pass}, branch {pass, pass, pass} — branch-independent and load-dependent; the branch's diff (packages/web + one PROTOCOL.md line) has no import path into that test. Left as-is (out of this round's scope); worth a `testTimeout` bump or an unmount-in-finally hardening in its own change.

## Commits

- `904ede8` fix(web): r4 I1 + follow-ups — a failed submit re-arms the text; the "cleared" /clear receipt
- `9de3ffe` fix(web): r4 I2+I3+P6 — accent stale-reply guard; reconnect refetch; dead ref out
- `36399c5` fix(web): r4 I4+P1+P2 — discoverable chords; unified Chinese copy; paren standard
- `03f5637` fix(web): r4 P3+P4+P5 — resize re-clamp; coarse-pointer hit areas; per-card key labels
- `b1b9fab` test(web): r4 suite (14 tests) + repinned baselines

## Notes for the merger

- The five commits are hunk-split by finding; the branch is green at HEAD (the intermediate src commits precede their baseline repins, which land with the test commit — same shape as r3).
- `SubmitOutcome` widening is backward-safe: the union grows one member; every existing consumer switches on specific words and treats the rest as "the driver owns the view," which is exactly the cleared semantics.
- The FileViewer `refreshEpoch` prop is optional — external mounts (none in-repo today) keep their old behavior of never refetching.
