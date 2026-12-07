# Quick Wins Round 6 — Report (2026-08-21)

Branch `fix/r6-quickwins` (from `main` @ `95492a6`), packages `cli` + `web`. Four small UX wins mined from the reference projects (pi / hermes) plus two leftover review items. Full `pnpm -r build && pnpm -r test` green; `pnpm run check` clean. 4 focused commits, 23 new deterministic tests (web 499, cli 1942).

| Commit | Item |
| --- | --- |
| `7e4ab7a` | fix(web): wizard provider-switch failure copy tells the truth (R5-web review MINOR) |
| `84ffd02` | feat(cli): defer_loaded surfaces as a dim history notice (R5 P2 cli follow-up) |
| `e951b4b` | feat(web+cli): Ctrl+S in the model/effort pickers sets the default (pi model-selector pattern) |
| `79e163e` | feat(web): the composer placeholder rotates one tip per session (hermes tips pattern) |

## 1. Wizard restart-myth copy (`7e4ab7a`)

**Finding:** the first-run wizard's failed `/provider` catch said 「provider 切换失败：…(重启 wudao ui 后生效)」 — but nothing persists the provider choice, so a restart alone NEVER makes it effective. The myth redirected the user to an action that cannot work.

**Fix (`packages/web/src/components/Wizard.tsx`):** the copy now states the truth — the Key IS saved (step ③'s `settingsSaveKey` already landed); only the live switch failed. Re-picking the provider re-runs `/provider` against the saved key and succeeds:

> provider 切换失败：\<err\> —— 请重新选择供应商后重试(保存的 Key 已生效)

**Test pin (`packages/web/tests/wizard.test.tsx`):** walks ①→⑥, fails ONLY the `/provider` submit (`{t:"result", err}`), asserts the write-error panel carries the failure + the fix + the saved-key note, and asserts the myth is gone (`not.toContain("重启")`).

## 2. defer_loaded history notice (`84ffd02`)

**Finding (R5-web P2, skipped there — "do not modify packages/cli"):** the driver's `defer_loaded` case (`agent-driver.ts`) emitted only the `onDeferLoaded` seam, whose sole consumer is the session store's `defer_loaded` JSONL entry (`session-engine.ts`). The web/TUI render HISTORY, so the load_tools pick was invisible in every frontend — no `.entry-notice` ever existed.

**Copy note:** the task brief sketched the notice as 「压缩被 hook 推迟…」, but `defer_loaded` is NOT compaction — it is M35 §1 deferred TOOL loading (the model's one `load_tools` call; the chosen definitions join the tool list next turn). Writing the compaction wording would have been a new untruth, so the notice follows the driver's existing notice tone (English, emoji-prefixed, terse) and names the real semantics:

> ⏳ deferred tools loaded: \<names\> — definitions join the tool list next turn (toolset frozen for this run)

The notice is appended BEFORE the seam emit (order per the brief); the store seam is unchanged. The web renders it as `.entry-notice` automatically — zero web changes.

**Tests (`packages/cli/tests/driver-defer-notice.test.ts`):** driver-level, like the other hook-notice pins — a `shouldDefer` stub tool + a scripted model that calls `load_tools` once (`canUseTool: allow` so the meta-tool does not park as an ask): pins the exact notice text and that `onDeferLoaded` still fires for the store; a second test proves runs without a load stay quiet.

## 3. Ctrl+S set-as-default in the pickers (`e951b4b`, pi model-selector pattern)

**Before:** a pick in the web ModelPicker (or a click on the settings page's effort chips — the effort picker surface; there is no StatusBar effort picker in the web app) applied session-scoped only (`/model` / `/effort` land next turn; nothing persisted). No persistence op existed for either default.

**Mechanism (the brief's "smallest honest" branch — a new allowlisted settingsSet key, following the existing pattern), WITH the read side wired so 「设为默认」 is not a restart-myth redux:

- **Write:** `model.defaultModel` (`{provider, model}`, provider-qualified — the picker's rows are provider/model pairs) and `model.defaultEffort` (a matrix level) join the `settingsSet` allowlist in `packages/cli/src/driver/settings-ops.ts`. Both MERGE into a `model` node of the GLOBAL tier (a model write never drops the stored effort, and vice versa); values validated at the writer (known provider / non-blank model / level ∈ REASONING_EFFORTS).
- **Read (display):** `settingsStatus` carries `defaultModel`/`defaultEffort` (null = never written — the uiTheme tri-state rule); `readStoredModelDefaults` is the pure, corrupt-proof reader (a hand-corrupted node reads as absence, never throws). Web `SettingsStatus` type gains the fields (optional — old fixtures stay shape-compatible); the settings page badges 「已设默认模型：… / 已设默认推理档：…」.
- **Read (effect):** the `wudao ui` boot applies them (`packages/cli/src/run.ts` — a pure `storedModelDefaults` input seam so the builder stays deterministic; `index.ts` reads the global tier once at boot). Precedence: `--reasoning-effort` flag > `WUDAO_REASONING_EFFORT` > stored; env `WUDAO_MODEL`/`OPENAI_MODEL` beats the stored model; a stored model from ANOTHER provider waits (only applies when its provider is the boot's). Applied to all three boot exits — real, readiness-substitution, and the wizard placeholder (byte-identical to what a keyed boot would resolve).

**UI:**
- `ModelPicker` gains a keyboard lane: ↑↓ move a highlight (initial = the current model's row; wrapping; the `.pickrow.cur` class reuses the hover look — tokens-only CSS), **Enter** applies the highlighted row session-scoped (exactly the click/digit lane), **Ctrl/Cmd+S** persists the highlighted row as the default. Hint line: 「↑↓ 选择 · Enter 会话内生效 · Ctrl+S 设为默认」. `App`'s persist handler also applies the pick (a user pressing Ctrl+S on a row wants that model) and reports both receipts; the persistence receipt says 「下次启动 wudao ui 生效」 — the honest boundary (the stored default is a `wudao ui` boot default; the TUI/one-shot paths are untouched by scope).
- `SettingsPage` effort chips: clicks stay session-scoped; **Ctrl/Cmd+S on a FOCUSED chip** persists that level (`model.defaultEffort`) — focus-targeted so "the current selection" is unambiguous on a chip row. Hint: 「点击会话内生效 · 焦点在档位上按 Ctrl+S 设为默认」.

**Tests:** cli `settings-ops.test.ts` (+3: merged-node write + read-back, absent-null + every refusal, corrupt-node reads as absence) and `run.test.ts` (+6: applied on real/wizard/readiness boots, flag/env precedence, cross-provider wait, no-input byte-identity); web `components.test.tsx` (+4: highlight start/move, **Enter = session pick ONLY** (persist never fires), Ctrl+S fires the persist op (+Cmd+S; no pick from the picker), hint text) and `settings-page.test.tsx` (+4: Ctrl+S → the settingsSet op + receipt, Ctrl+S outside a chip persists nothing, click = `/effort` submit with no settingsSet, stored-default badges render).

## 4. Rotating composer placeholder (`79e163e`, hermes tips pattern)

The advanced/Buddy composer's idle placeholder (previously the fixed English 「ask wudao — / for commands, @file to mention」) now rotates through four short Chinese hints reusing existing feature copy:

> 描述任务，或 /help 查看命令 · @ 可引用文件 · 拖入图片直接发送 · shift+tab 切换权限档

**Once per session, not per render:** a module-level cursor (`App.tsx`) advanced ONCE PER APP MOUNT picks the tip; the pick lands in App state via the `useState` initializer. The rotation lives at App level deliberately — the InputBox unmounts for every ask/modal, so a per-InputBox-mount counter would rotate mid-session. Re-renders never re-roll it. The simple composer's novice wording (「用大白话描述你想构建什么」) is deliberate and stays fixed; busy placeholder and aria/reduced-motion are untouched (a placeholder carries no semantics).

**Tests (`packages/web/tests/composer-tips.test.tsx`):** the module contract (an ordered full cycle, 4 distinct tips, modulo repeat, short-and-trimmed tips) + App-level: two mounts see different placeholders; one mount stays stable across re-renders (and across the settingsStatus-driven re-render).

## Verification

- `pnpm -r build` — clean (tsc strict + vite).
- `pnpm -r test` — **all green**: web 499/499, cli 1942/1942, core 745, providers 246, server 33, slack 68, evals 86. (One unrelated cli timing test — `hooks-config-m63c` "exit 2 wakes the sink", fs-watcher + wait(300) — flaked once under full-suite parallel load and passes on re-run, alone and in the full suite.)
- `pnpm run check` (tsc --noEmit all packages + scripts) — clean.
- Styling tokens-only (one `.pickrow.cur` rule reusing `--accent`/`--surface`); copy matches each surface's tone (web chrome Chinese per R4-P2; driver notices English, matching the 136 existing `appendHistory` notices); every commit touches only its item's files (no `git add -A`).

## Concerns / notes for review

- **The stored default's application scope is `wudao ui` only** (where it is set). A `wudao` TUI boot ignores it. Widening to the TUI/one-shot boots means threading `storedModelDefaults` through every `buildRunPlan` caller — deliberately out of quick-win scope; the receipt copy states the boundary honestly.
- **`settingsStatus.current` stays env-derived** (it always was); with a stored default applied at boot, that fallback can disagree with the live model. The settings page already prefers the LIVE driver identity (review L5) and only falls back to `current`, so the visible surface stays truthful; `defaultModel`/`defaultEffort` are separate, explicit fields.
- **StrictMode double-invokes the `useState` initializer in dev** (main.tsx wraps the App), so a dev page load may advance the tip cursor by two — the placeholder is still one stable value per mount; production is exact. Tests mount without StrictMode.
- The `/provider` mid-session switch does NOT consume the stored default (a switch resolves its own model for the new provider); the stored pair waits for the next boot of that provider. Consistent with the receipts.
