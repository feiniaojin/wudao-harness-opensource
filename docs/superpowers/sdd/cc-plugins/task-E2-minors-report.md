# Task E2 — det-52 two MINOR review findings fixed

Commit: `f28c04a` — `test(evals): det-52 §2 走真实渲染器字节钉 + §7 pluginScope 严格断言` (branch `feat/cc-plugins`)
File touched (only): `packages/evals/src/suites/det-52-cc-plugins.ts` (+25 / −9)

## Finding 1 (§2 assertion strength) — FIXED

**Before**: the `manifestLine` evidence was RECONSTRUCTED by the suite —
`- name: ${ccMatrix.name} — ${ccMatrix.description} … (path: ${ccMatrix.relPath})`
re-joined from LoadedSkill fields, then asserted against a hand-written literal. If the
real renderer's format drifted, the eval would keep passing (it agreed with its own
reconstruction), and nothing tied the projected prompt to the renderer at all.

**After**: the suite imports the REAL renderer — `skillsPromptSection` from
`wudao-harness/skills`, the exact export `packages/cli/src/prompt.ts:133`
(`buildSystemPrompt`) appends as the `<available_skills>` tail — and:

1. `manifestLine` is CARVED from the renderer's actual output over the real loaded
   fixture skill list: `skillsPromptSection(skills).split("\n").find((l) => l.startsWith("- name: cc-matrix"))`.
   The byte-pin literal is unchanged (still
   `- name: cc-matrix — The CC frontmatter superset — use when: a superset field matrix is needed (path: .wudao/plugins/cc-superset/skills/cc-matrix/SKILL.md)`),
   but its VALUE now comes from the renderer, so any renderer format drift breaks the
   eval instead of silently passing.
2. New evidence + assertion `promptCarriesManifest`:
   `buildSystemPrompt(ws, false, skills).endsWith(skillsPromptSection(skills))` — the
   projected system prompt must END with the renderer's exact bytes for this skill set,
   pinning the renderer ↔ prompt seam itself.

Still fully deterministic: fixture-only, zero network, zero model.

## Finding 2 (§7 strictness) — FIXED

**Before**: `objUrlScope: objUrlPlugin?.skills[0]?.pluginScope ?? objUrlPlugin?.scope` —
if the skill-level `pluginScope` stamp were lost (undefined), the assertion
`=== "user"` would silently pass off the PLUGIN row's scope, masking the regression
(that plugin-row value was already pinned separately by the `rows` assertion anyway).

**After**: no fallback. New evidence
`skillPluginScopes: objPlugins.flatMap((p) => p.skills.map((s) => `${p.name}/${s.name}=${s.pluginScope ?? "(absent)"}`))`
asserts EVERY E1b-installed skill carries its OWN exact stamp:
`["obj-git/obj-git-skill=user", "obj-url/obj-url-skill=user"]`. A lost stamp surfaces as
`"(absent)"` and FAILS. The plugin-level scope remains explicitly pinned by the existing
`rows` assertion (`obj-url@det52-objmarket|user|on|1.1.0`, …), so absent-vs-default is
not conflated anywhere. The now-unused `objUrlPlugin` binding was removed.

## Test evidence

`pnpm --filter @wudao-org/evals test` (vitest, 86 tests / 9 files):

- **With this change**: `Tests 1 failed | 85 passed`. The ONLY failures inside det-52 are
  six **§5** hook-face pins (see concern below) — the error collector reports every
  failed assertion joined together, and **zero §2 / §7 errors appear**: all strengthened
  assertions (the renderer-sourced manifest line, `promptCarriesManifest`, the strict
  `skillPluginScopes` pin) pass.
- **Pre-existence proof for §5**: temporarily reverted the suite to HEAD
  (`git checkout --` the file), reran — the identical six §5 failures occur at HEAD
  (verified with `git diff` that the only working-tree diff in cli/evals src was this
  file, which never touches §5). File restored byte-identical afterwards; commit was
  made from the verified content.

## Concern (out of scope, pre-existing)

`det-52` §5 fails at HEAD `5449fd8` ("CC 插件钩子真装三连修 — ${CLAUDE_PLUGIN_ROOT}
约定…"): the hooks loader now stamps `pluginRoot` onto every compiled hook entry
(`packages/cli/src/plugins.ts:779`), but §5's byte pins still expect hook objects
WITHOUT `pluginRoot`. Not touched here: it belongs to the hook-workstream that is
mid-flight in this worktree (uncommitted `packages/cli/src/commands/plugins-command.ts`
/ `plugin-cli.test.ts` changes from the parallel agent), and updating those pins would
bake in expectations about behavior that agent owns. Whoever finishes that workstream
must update §5's six `hookFaces` expectations (or strip `pluginRoot` in the evidence
projection) to get det-52 green.
