# M64 Fleet — Batch C (最小团队 / Teammates) Report

Branch `feat/m64a-fleet` (main @ `9428d47` merged first — HEAD was already
the merge commit). Scope: spec §C + the two review pre-items. Batches A (§A
peer messaging) and B (§B agent-memory) shipped in earlier rounds on the
same branch.

Full serialized gate green (`pnpm --workspace-concurrency=1 -r build && ...
-r test`): cli **2107** (15 new teams tests + det-50), core 745, evals 86
(**50 suites** — det-50 registered, count updated 49 → 50), providers 246,
web 515, slack 68, server 33, desktop 21.

| Commit | Item |
| --- | --- |
| (see log) | fix(cli): m64b pre-items — empty-file memory note + the awaited assertion |
| (see log) | feat(core): m64c TeammateIdle hook surface |
| (see log) | feat(cli): m64c teams package — board, mailboxes, runtime, panel |
| (see log) | feat(cli): m64c wire teammates into the task tool + the TUI panel |
| (see log) | test(cli\|evals): m64c suites + det-50 |
| (this commit) | docs(sdd): m64c report |

## Spec item → implementation

- **Pre-items** — an existing-but-EMPTY memory file renders "(this memory
  file exists but is empty — write your first notes into it)" (the
  too-large note now fires only when the file HAS content the bound skips);
  the stray unawaited `.resolves` assertion is awaited.
- **Shared board** (`teams/board.ts`) — `.wudao/teams/<team>/tasks.json`;
  claims serialize through an atomic **mkdir lock dir** (`locks/<id>.lock`,
  stale-holder age-out at 10s): two processes racing one task → exactly one
  winner (pinned with two REAL child processes behind a start-file barrier,
  winner-agnostic assertion). **Dependency auto-unlock**: `evaluateDependencies`
  runs on every read/complete — a todo with unmet deps is blocked (not
  claimable); a blocked task whose deps are all done flips to todo. Bad rows
  drop on read (the file, not the row, is the unit of trust).
- **Mailboxes** (`teams/mailbox.ts`) — one JSON file per agent under
  `inboxes/`; the atomic tmp+rename write's success IS the send; entries
  validated on read (garbage rows dropped, delivery never blocks); 100-entry
  cap, 8KB/message, name-shape validation (`[A-Za-z0-9_-]+`).
- **Teammate spawning** (`teams/runtime.ts`) — `task` with `teammate:
  "<name>"` routes to the session's LAZY team runtime (nothing exists until
  the first spawn). Roster roles reuse: tools/model apply; the definition
  body APPENDS to the teammate preamble; the role's §B memory section rides
  (a role is a role); **send_message + task auto-added** — the teammate's
  task wrapper REFUSES background spawns (无后台子代理). Teammates persist as
  per-teammate **sidechain sessions** (later dispatches resume the
  transcript). The team's model is FROZEN at start (a role pin may still
  resolve; `/model` never moves a teammate) while **effort is read live**
  (inherits `/effort`).
- **Permissions** — the teammate's `canUseTool` IS the lead's gate (asks
  park at the lead's terminal; a lead deny stops the teammate in its tracks
  — denied actions never relay through a teammate). **Plan flow** reuses the
  M37 machinery: `dispatch(plan)` wraps the gate with `planModeDenied` and
  the M37 plan prompt; the settled answer parks as a pending plan (the lead
  is notified); `approve()` dispatches `buildPlanExecutionPrompt(plan)`,
  `reject(feedback)` dispatches `buildPlanRevisionPrompt(feedback)`.
- **TeammateIdle** (core + hooks-config) — `onTeammateIdle(agent, {error?})`
  fires at every settle; exit 2 or `{"continue":true,"feedback"}` continues
  the teammate one more round with the feedback (反馈续跑); API-error idles
  notify the lead with the error text. Matcher = teammate name; registered
  in CANONICAL_HOOK_EVENTS.
- **Messages + security** — the teammate's send_message writes mailboxes; a
  message to a WAITING teammate wakes it immediately with the note
  **wrapped in the §A untrusted banner**; the lead's copies surface through
  the notify channel; the auto-tier sidecar review (when wired) denies
  blocked intra-team text BEFORE delivery. A wake carries `cannot approve
  permissions` + the command as plain text (pinned).
- **TUI panel** (`teams/panel.ts` + `tui/teams-panel.tsx`) — the pure view
  model (idle rows hide after 30s; working/plan rows never hide; collapse
  past 3 visible rows into `+N more`) + the Ink component (↑↓ select ·
  Enter direct-send / approve (shift = reject) on plan rows · x stop),
  mounted lazily in app.tsx only when a team exists; the task-tool seam and
  the lazy `getTeam` factory thread through `AgentsTooling.teams`.
- **Constraints** — one team per session (a module-level guard throws
  `SecondTeamError`; `stop()` frees the slot), no team nesting, no
  background subagents under teammates, resume does not restore teammates
  (the runtime is in-process state by design).

## Tests

`packages/cli/tests/teams-m64c.test.ts` (15) — the two-process claim race;
dependency unlock (store + pure); double-claim; mailbox garbage-drop +
drain + validation; teammate spawn (preamble prefix, role body appended,
memory section, auto tools, lead inbox delivery); background refusal;
one-team-per-session; plan approve (execution carries the plan) + reject
(revision carries the feedback); TeammateIdle continuation with the
feedback round; permission bubbling (lead gate invoked, deny stops the
write, file never lands); message wake with the banner; review deny;
TeammateIdle command config (exit-2 + JSON + exit-0); panel view model.

`packages/evals/src/suites/det-50-m64-fleet.ts` — the spec's det-50
acceptance list end-to-end through the eval runner (board race cross-
process, deps trace `blocked → refuse → todo → claim`, mailbox, spawn +
role reuse + foreground-only task, plan round trip, idle exit-2,
bubbling, wake + review, one-team, panel). The suites count test updated
49 → 50.

## Notes & concerns

1. **Mid-run incident, fully recovered:** a shell-cwd reset made several
   batch-C edits land in the MAIN checkout by accident. The diff was
   captured, applied cleanly to the worktree, and main was restored to
   HEAD (verified clean; only pre-existing untracked coordinator artifacts
   remain). All subsequent edits used absolute paths / `--dir` /
   `--root`; the final serialized gate ran with `pnpm --dir <worktree>`.
2. **Teammate model resolution is best-effort:** without a
   `resolveModel` seam the role pin degrades to the frozen team model
   (same posture as the task tool's no-resolver note). `teammateModel`
   (settings) can seed the team model at start; the /model non-inheritance
   holds either way.
3. **Board claim fairness:** the mkdir lock has no queue — a loser can
   retry immediately (the eval pins one-winner, not ordering). Stale locks
   age out after 10s (a crashed holder cannot wedge a task forever).
4. **The panel's direct-send goes through `runtime.send("lead", name,
   text)`** — the lead's own outbound text is not sidecar-reviewed on this
   rail (it is the human-side input surface); teammate→teammate and
   teammate→lead text IS reviewed when the sidecar is wired.
5. **Team name:** defaults to `default`; `teamName` on the TUI props is
   the override seam (no CLI flag added — out of the spec's letter).
6. det-50's stub task tools carry permissive parameter schemas ON PURPOSE:
   the runtime's foreground-only WRAPPER must observe the call (a strict
   stub schema would fail loop validation before the wrapper runs).

## Fix round 2（fix-2）— getTeam 闭包 vs run-start 工具快照

终审发现：`getTeam` 读 `useState` 的 `team`（闭包），而 run 启动时快照工具集 —— 同一 run 内第二次
teammate spawn 走旧闭包（`team === null`）→ 创建第二个 runtime → 面板被 `setTeam(R2)` 重指，第一个
teammate 孤儿化（面板只剩后者）。修法采 reviewer 方案 (b)：**runtime 身份走 `teamRef`，调用时读取**
（stale 快照与 fresh render 都解析唯一活 runtime）；`getTeam` deps 移除 `team`，身份跨 spawn 稳定；
`setTeam` 保留（面板挂载 + fix-1 的 `[team !== null]` tick 语义不变）。回归测试（app.test.tsx 新
describe，路由型 model，同 run 双 spawn，面板行格式断言 `alice (`/`bob (`）红绿验证：HEAD 红、修复绿。
详见 task-C-fix2-report.md。cli 全量 137 文件 / 2114 测试绿。
