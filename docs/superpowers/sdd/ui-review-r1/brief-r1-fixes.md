# UI Review Round 1 — Fix Brief (2026-08-21)

Repo: `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness` (work on branch `ui-review-r1-fixes`, cut from `main`).
Package: `packages/web`. Run `pnpm --filter @wudao-org/web test` (baseline 377/377) — must stay green, and you will ADD tests where noted.

All colors must come from `packages/web/src/tokens.css` tokens (`var(--t-*)`). No new raw hex/rgba/named-color keywords in styles.css (the hex-guard test matches `#hex` and `rgba(` and — after your I6 fix — named colors/hsl inside color-mix too).

---

## Important (fix all 7)

### I1 — Overlays never return focus to trigger
FileSearch focuses its input on open (App.tsx:141-143), SessionPicker its pop (App.tsx:270-272), but on close (Esc / scrim / pick) focus drops to `<body>`. ContextMenu (pointer-opened) never manages focus.
**Fix:** capture `document.activeElement` on mount and refocus it on unmount, for all three overlays (FileSearch, SessionPicker, ContextMenu in components/ContextMenu.tsx). Small `useEffect(() => { const prev = document.activeElement as HTMLElement | null; return () => prev?.focus?.(); }, [])` per component (or one shared hook `useFocusReturn()` in a new `hooks.ts` if cleaner).

### I2 — text-3 fails AA contrast
tokens.css:5,28 — computed 3.60:1 on dark bg, 3.27 on surface, 2.89 on surface-2, 3.24 on light bg. Used by entire StatusBar at 11.5px, hints, `.s-time`, `viewer-empty`, tree `.note`.
**Fix:** darken/raise text-3 to reach ≥4.5:1 on all four backgrounds in BOTH themes (dark default + light override). Pick a value ≈ #8A8A84-equivalent luminance for dark and an equivalent for light; verify ratio by computing relative luminance (you can do the math in a scratch node script, don't ship it). Also bump `accent-ink` so the 14px user bubble text on accent green reaches 4.5:1.
**Test:** add a unit test (tests file of your choice, e.g. `tests/tokens-contrast.test.ts`) computing WCAG ratios from the token hex values for: text-1/text-2/text-3 × (bg, surface, surface-2) in both themes, asserting ≥4.5:1; accent-ink on accent ≥4.5:1. Parse tokens.css with a regex in the test. This makes contrast a permanent gate.

### I3 — File-tree rows and tab-strip tabs are mouse-only
- FileTree.tsx:282-309 rows are plain divs with onClick, no tabIndex/keydown.
- App.tsx:1366-1390 tab-strip tabs same.
- FileViewer.tsx:220-227 breadcrumb dir crumbs and FileTree.tsx:84 TreeError use `role="button"` without `tabIndex={0}`.
**Fix:** add `tabIndex={0}`, `role="button"` (rows/tabs), `onKeyDown` handling Enter and Space (preventDefault on Space to avoid scroll) that triggers the same handler as onClick. For TreeError and breadcrumbs add `tabIndex={0}` + keydown. Keep it minimal — roving tabindex / arrow-key nav is out of scope.

### I4 — Cmd/Ctrl+W hijack
App.tsx:671-676 accepts `metaKey`, so with ≥1 viewer tab it preventDefaults Cmd+W — blocks native close-window on macOS desktop shell and close-tab in browser.
**Fix:** restrict to ctrl-only (`e.ctrlKey && !e.metaKey`), leave Cmd+W to the OS. Update any test asserting metaKey behavior.

### I5 — Empty-state gaps + cross-mode divergence
- SessionSidebar.tsx:84,101-115 — blank list on 0 sessions or load failure. Add a centered empty state (reuse existing empty-state pattern; text like「暂无会话」and on load failure「加载失败」with a retry button if the prop exists, else plain text).
- EmptyHero renders only in SimpleMode (SimpleMode.tsx:145) — fresh advanced/buddy session shows a blank chat column. Hoist EmptyHero rendering into the shared chatColumn in App.tsx so all three modes show it when history is empty (keep per-mode sizing sane; if SimpleMode already renders it, avoid double render — render it once in the shared column and remove the SimpleMode-local copy).
- Use the existing `.tree-empty` CSS class for the sidebar empty state if it fits (also fixes P7 below).
**Test:** extend flow tests: SessionSidebar with 0 sessions shows the empty text; empty history in buddy/advanced renders EmptyHero.

### I6 — Hex-guard gap
tests/flow-visual.test.tsx:249-252 only matches `#hex`/`rgba(`. styles.css:883 escapes via `color-mix(in srgb, var(--bg) 86%, black)` — raw keyword `black`.
**Fix:** (a) replace the `black` keyword with a token-based formulation (e.g. a dedicated `--t-shade` token in tokens.css, or `color-mix(in srgb, var(--t-bg) 86%, var(--t-black))` where `--t-black` is a token) — no bare color keywords in styles.css; (b) extend the guard test to also reject bare named-color keywords and `hsl(`/`hwb(` literals in styles.css (allow them inside tokens.css only — the guard only scans styles.css today, keep that scope).

### I7 — Inverted Enter semantics between sibling confirm dialogs
NewChatConfirm autofocuses 确认 so Enter CLEARS (App.tsx:1624); ClearConfirm's handler preventDefaults Enter so Enter KEEPS (ClearConfirm.tsx:30). Same idiom, opposite destructive default.
**Fix:** unify to cancel-first for both destructive confirms: NewChatConfirm should focus 取消 (or not autofocus the confirm button) so Enter does NOT immediately destroy; ClearConfirm already keeps. Make both dialogs behave identically for Enter (Enter = safe/cancel path, explicit click or Tab+Enter for the destructive button).
**Test:** one flow test asserting Enter on the open NewChatConfirm does not clear the chat.

---

## Polish (fix P1, P2, P3, P5, P6, P7, P8; P4 and P9 partially — see notes)

### P1 — Hover gaps
`.ctxmeter-btn` (styles.css:769-776), `.wizard-provider-card` (styles.css:918-934), `details.reasoning > summary` — add `:hover` states (existing pattern: background bump to surface token or border-color to line-2).

### P2 — jump-bottom hover drops elevation
styles.css:1733 — `.jump-bottom:hover` goes shadow-2 → shadow-1, reads as press-in. Invert: keep shadow-2 and brighten border/bg instead.

### P3 — Icon adoption incomplete (replace ALL remaining emoji glyphs with existing SVG icons)
- 📋 topbar (App.tsx:1205) → IconSessions or a suitable existing icon (add to icons.tsx if none fits, following the currentColor/1.75/24-viewBox convention)
- 📁 tab prefix (App.tsx:1376) → IconFolder size 12
- 📎 chip (InputBox.tsx:328) → new IconPaperclip (same convention)
- ⚙ (App.tsx:1208,1211) → IconSettings (defined, never rendered)
- ◐ (SessionSidebar.tsx:119) → IconTheme (defined, never rendered)
- ☰ (FileTree.tsx:348) → new IconMenu (three horizontal lines, same convention)
- ⟳ (FileTree.tsx:359) → IconRefresh (imported at FileTree.tsx:34 but unused — use it)
Update any tests asserting those emoji glyphs (prefer `toContain("...")` on names over emoji equality).
**Do NOT let visual tests regress:** run the full web suite.

### P4 — Spacing outliers (PARTIAL: only fix the two-unit-system conflict)
Leave the 9px/14px, 7px/10px etc. bubbles alone (deliberate micro-rhythm, changing them reshuffles snapshots). ONLY unify the settings/wizard `.35/.45/.55/.6rem` family to px equivalents (5.6→6px is NOT wanted — use the nearest 4/8 scale: 4px/8px where it reads the same, else keep px but convert rem→px so one unit system holds). If a conversion visibly changes layout, keep the exact value in px (e.g. `6px`, `7px`) — the goal is one unit system, not rescaling.

### P5 — Decorative SVGs lack aria-hidden
icons.tsx:6-16 — every icon component's `<svg>` gets `aria-hidden={true}` (callers pass aria-label where an icon is the only content).

### P6 — Reconnecting banner missing role="status"
App.tsx:1225-1230 — siblings have it (1218, 1232). Add `role="status"`.

### P7 — `.tree-empty` CSS is dead
styles.css:1343 — wire it up via I5's SessionSidebar empty state (or the tree's own empty root listing: when root listing loads with 0 entries show「空目录」using .tree-empty).

### P8 — ContextMeter legend no outside dismissal
ContextMeter.tsx:45-52 — add the same backdrop pattern ws-menu/ctx-menu use (transparent fixed layer closing on click; Esc if trivial).

### P9 — Zero transitions (PARTIAL: add only these three)
- panel collapse width (`.panel` / column transition on `width` 0.18s ease — check grid layout still works at 0px; if the layout uses grid-template-columns transitions instead, transition that)
- tab underline (if any) and `.chip`/menu pop opacity/transform 0.12s ease
- do NOT add transitions anywhere else; no keyframe animations
Verify no test depends on instantaneous collapse (jsdom doesn't run transitions, so tests should be unaffected).

---

## Definition of done
- All 7 Important + listed Polish fixed.
- `pnpm --filter @wudao-org/web test` green including new tests (focus-return, contrast gate, keyboard activation, Enter-safe confirm, empty states, extended hex-guard).
- `pnpm --filter @wudao-org/web build` (tsc) clean.
- One or more commits on `ui-review-r1-fixes` with clear messages (`fix(ui): ...`). NEVER `git add -A` — stage explicitly.
- Report file: write full report to `docs/superpowers/sdd/ui-review-r1/report-r1-fixes.md`; your final message returns only: status (DONE / DONE_WITH_CONCERNS / NEEDS_CONTEXT / BLOCKED), commit list, one-line test summary, concerns.
