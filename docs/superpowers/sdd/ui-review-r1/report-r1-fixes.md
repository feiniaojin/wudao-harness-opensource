# UI Review Round 1 — Fix Report (2026-08-21)

Branch `ui-review-r1-fixes`, package `packages/web`. Brief: `brief-r1-fixes.md`.
Result: **all 7 Important + all listed Polish findings fixed**; `pnpm --filter @wudao-org/web test` **393/393 green** (baseline 377, +16 new), `pnpm --filter @wudao-org/web build` clean.

## Deviations from the brief (read first)

1. **Branch base.** The brief says "cut from `main`", but `main` (`fc4c178`) does not contain the files the findings reference (`ContextMenu.tsx`, `SessionSidebar.tsx`, `icons.tsx` all arrive in commits after the merge-base). The review was taken against the current integration tree, so the branch is cut from `fix/ux3-apply` (`328bb55`) — which contains `main` in full. No other option implements the brief.
2. **I5 hero hoist.** "Render it once in the shared column and remove the SimpleMode-local copy" — taken literally this would leave 简洁模式 with NO hero (SimpleMode renders its own column and never mounts `chatColumn`). Implemented the goal instead: the hero rides the shared `chatColumn` (advanced + buddy) AND SimpleMode keeps its local copy — exactly one render site per mode, all three modes covered, zero double render. The comment at the render site says so.
3. **I7 autofocus.** The 取消-`autoFocus` the brief suggests is dead weight: the modal's own `ref.current?.focus()` effect (passive) runs after React applies `autoFocus` (commit phase), so the dialog — not either button — ends up focused in a real browser. Fixed by semantics instead: modal-level `Enter → choose(false)` (ClearConfirm's exact idiom) and NO button autofocus. Net behavior is the brief's goal ("Enter = safe path") and holds regardless of where focus sits.
4. **P3 SessionSidebar glyph.** The brief maps "◐ (SessionSidebar.tsx:119) → IconTheme", but that line is the footer's `⚙ 设置` button — the sidebar has no ◐. Replaced the actual glyph (`⚙` → `IconSettings size 14`); `IconTheme` went to the real ◐ in App's topbar.
5. **P4 rem→px mapping.** Used the brief's "nearest 4/8 scale" rule: `.35rem→4px`, `.45rem→8px`, `.55rem→8px`, `.6rem→8px` (all gaps/paddings/card-padding in the settings+wizard sections; Δ ≤ 1.6px, imperceptible). Where a shorthand mixed an in-family with an out-of-family coordinate, the sibling was converted to whole px too (`.25rem→4px`, `.5rem→8px`, `.7rem→11px`, `1rem→16px`) — leaving `8px 1rem` would have defeated the "one unit system" goal inside a single declaration. Full table below.

## Important findings

### I1 — Overlays never return focus to trigger
- New `packages/web/src/use-focus-return.ts` (`useFocusReturn()`): captures `document.activeElement` on mount, `prev?.focus?.()` on unmount.
- Applied in `FileSearch`, `SessionPicker` (App.tsx) and `ContextMenu.tsx`.
- **Subtlety caught while testing:** the hook must be declared BEFORE the overlay's own focus-stealing `useEffect` (hooks fire in declaration order — declared after, it captures the overlay's own input/pop). Initial edit had it after; the new focus-return tests failed and forced the reorder.
- Tests: file-search (unmount → trigger refocused), session-picker (App-level: 📋 focused → open → Esc → refocused), context-menu (unmount → trigger refocused).

### I2 — text-3 fails AA contrast
- `tokens.css`: dark `--text-3` `#70706A`→`#94948E`; light `#8A8A84`→`#6B6B65`; green `--accent-ink` `#FFFFFF`→`#171716` (mirrors the black-accent-dark ink idiom).
- Computed ratios (WCAG relative luminance, scratch node script — not shipped):

  | pair | dark | light |
  |---|---|---|
  | text-3 / bg | 5.88 | 5.00 |
  | text-3 / surface | 5.34 | 5.36 |
  | text-3 / surface-2 | 4.72 | 4.74 |
  | accent-ink / accent (green) | 5.30 | 5.30 |

  text-1/text-2 were already ≥5.8 everywhere (now pinned). Blue/black accent variants: 5.85 / 14.60 / 18.88.
- New permanent gate `tests/tokens-contrast.test.ts`: parses tokens.css with regex, asserts text-1/2/3 × (bg, surface, surface-2) ≥ 4.5:1 in BOTH themes, every accent variant's ink-on-accent ≥ 4.5:1, and that the ladder stays a ladder (contrast ordering text-1 > text-2 > text-3 against the theme bg — direction-agnostic, so it holds in both themes).
- Updated `tests/tokens.test.ts` (hero snapshot: ink now `#171716`).

### I3 — File-tree rows / tabs / crumbs mouse-only
- FileTree rows: `tabIndex={0}`, `role="button"`, `onKeyDown` Enter+Space (Space preventDefault) → the same `activate()` the click uses.
- App tab-strip tabs: same treatment (`role="tab"` was already there).
- FileViewer dir crumbs + FileTree `TreeError`: `tabIndex={0}` + Enter/Space keydown.
- Tests: file-tree (Enter selects file, Space expands dir + suppresses default, Enter retries the error row), tabs (Enter activates a focused tab), file-viewer (Enter/Space on a crumb → `onOpenPath(path, true)`).

### I4 — Cmd/Ctrl+W hijack
- The tab-gesture handler's guard is now `if (!e.ctrlKey || e.metaKey) return;` — the whole chord family (W / Tab / 1~9) is ctrl-only, leaving Cmd+W (close window / browser tab) and Cmd+1~9 (browser tab jump) to the platform. Comment in situ explains why.
- Test: tabs — metaKey+W dispatch is NOT prevented and closes nothing; Ctrl+W still closes.

### I5 — Empty-state gaps + cross-mode divergence
- `SessionSidebar`: a `failed` flag distinguishes a rejected `sessions()` from an empty list; the list renders a centered `.tree-empty` — 「暂无会话」 / 「加载失败」 (`role="status"`). No retry button: no prop carries one and the next mount re-fetches (existing contract).
- `.session-list` became a flex column so the empty state centers; `.session-sidebar .tree-empty` rule added (P7).
- EmptyHero hoisted into the shared `chatColumn` (App) — advanced + buddy now show the hero on an empty conversation (see Deviation 2).
- Tests: buddy-mode (sidebar 0 rows → 暂无会话; rejecting client → 加载失败; buddy App empty history → hero, real turn flips it off), ide-layout (advanced App empty history → hero, flips off).

### I6 — Hex-guard gap
- `tokens.css`: new `--shade: #000000` token; `styles.css` wizard scrim is now `color-mix(in srgb, var(--bg) 86%, var(--shade))` — no bare `black`.
- Guard extended in `flow-visual.test.tsx`: rejects `hsla?(`, `hwb(`, and the full 148-keyword CSS named-color roster (minus `transparent`/`currentcolor`, the sanctioned idioms). Scans declaration VALUES only (`:\s*[^;{}]+`), comments stripped — `white-space` (property) and prose in comments can't false-positive. Scope stays styles.css-only per the brief. Also pins the scrim's `var(--shade)` formulation.

### I7 — Inverted Enter semantics between sibling confirms
- `NewChatConfirm`: modal `onKeyDown` now maps `Enter` and `Escape` → `choose(false)`; the 确认 `autoFocus` is gone (see Deviation 3). Both destructive confirms now behave identically: Enter = keep, explicit mouse click for the destructive path. (The modal's `preventDefault` on Enter suppresses native Enter→click synthesis on a focused button, so Tab+Enter would also cancel — fail-safe by construction; the mouse is the only destructive path.)
- Test: new-chat — bare Enter on the open confirm closes via cancel with zero submit ops on the wire.

## Polish findings

- **P1 hover gaps**: `.ctxmeter-btn:hover { background: var(--surface-2) }` (+ 4px radius on the base); `.wizard-provider-card:hover { border-color: var(--line-2) }`; `details.reasoning > summary:hover { color: var(--text-1) }`.
- **P2**: `.jump-bottom:hover` keeps shadow-2 and brightens (`filter: brightness(1.08)` — the `.send`/`.new-chat-btn` idiom) instead of dropping to shadow-1.
- **P3 icon adoption**: new `IconSessions` (list), `IconPaperclip`, `IconMenu` (same currentColor/1.75/24 convention); 📋→IconSessions (topbar), 📁→IconFolder size 12 (tab prefix, as a flex sibling of `.tname` so the ellipsis chain is untouched), 📎→IconPaperclip 14 (attach chip), ⚙→IconSettings (topbar + sidebar footer), ◐→IconTheme (topbar), ☰→IconMenu 14 + ⟳→IconRefresh 14 (tree-top, with `aria-label`s added — the glyphs were the buttons' only content).
- **P4 (partial)**: settings/wizard `.35/.45/.55/.6rem` family → px, table:

  | selector | was | now |
  |---|---|---|
  | .settings-page | padding .6rem 1rem | 8px 16px |
  | .settings-section | padding .55rem .7rem / gap .45rem | 8px 11px / 8px |
  | .provider-card | padding .5rem .6rem / gap .35rem | 8px / 4px |
  | .provider-card .card-models, .effort-row | gap .35rem | 4px |
  | .dot | .55rem square | 8px square |
  | .keyrow .key-input, input.wudao-input.key-input | padding .25rem .45rem | 4px 8px |
  | .no-key-banner | gap .6rem | 8px |
  | .wizard-provider-card | padding .45rem .6rem | 8px |
  | .wizard-actions | gap/padding-top .6rem | 8px / 8px |

  Everything outside settings/wizard (chat rhythm, bubbles, ctxmeter legend, viewer gutters) untouched, per the brief.
- **P5**: `aria-hidden={true}` in icons' `base()` — every glyph gets it for free; icon-only buttons carry their name via `aria-label`.
- **P6**: reconnecting banner gets `role="status"` (its two siblings already had roles).
- **P7**: `.tree-empty` wired twice — the sidebar empty state (I5) and FileTree's own loaded-but-empty root listing (`<div class="tree-empty" role="status">空目录</div>`), + tests for both.
- **P8**: ContextMeter legend gets the ws-menu/ctx-menu dismissal pattern — a `.ctxmeter-backdrop` (fixed, z 19, under the legend's z 20) closing on click, plus Esc on window while open. Test in simple-mode (backdrop click closes; Esc closes).
- **P9 (partial)**: exactly three transitions — `.ide`/`.buddy` `grid-template-columns 0.18s ease` (the collapse rides the track list, the layout's actual mechanism), `.tabbar .tab::after` underline `opacity 0.12s ease` (every tab carries the invisible underline; `.active` fades it in), `.chip` + `.pop .menu` `opacity/transform 0.12s ease` (the chip's enabled↔disabled opacity step now eases). No keyframes; nothing else touched.

## Test evidence

- `pnpm --filter @wudao-org/web test` → **28 files, 393/393 passed** (baseline 377; +16 new: 4 contrast-gate, the extended hex-guard case inside an existing test, 3 focus-return, 2 keyboard rows/err/empty (file-tree), 1 tabs I3/I4, 1 crumb keyboard, 1 Enter-safe confirm, 2 sidebar empty, 2 hero (buddy+advanced), 1 legend backdrop).
- `pnpm --filter @wudao-org/web build` → clean (76 modules, CSS 38.05 kB).
- Updated (not new) assertions: 5 emoji-glyph assertions (new-chat, session-picker, shell-visual, composer-visual) now match by `aria-label`/`svg` per the brief's "prefer names over emoji equality"; tokens.test hero ink.

## Commits

1. `fix(ui): I2/I6 tokens — AA text-3 + accent-ink, --shade scrim token; css polish P1/P2/P4/P7/P9; contrast + hex-guard gates` — tokens.css, styles.css, tokens-contrast.test.ts, tokens.test.ts, flow-visual.test.tsx.
2. `fix(ui): I1/I3/I4/I5/I7 + P3/P5/P6/P8 — focus return, keyboard activation, ctrl-only chords, empty states, icons, Enter-safe confirm` — all components + the behavior suites.
3. `docs(ui-review-r1): round-1 fix report + brief` — this file and the brief.

(App.tsx carries changes for I1/I3/I4/I5/I7/P3/P6 at once; per-finding commits would have needed hunk-level staging across a shared file, so the split is tokens/styles vs components — each commit is self-consistent.)
