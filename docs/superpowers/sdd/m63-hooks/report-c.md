# M63 Hooks 2.0 — Batch C report

> Worktree `.worktrees/m64-hooks` (branch `feat/m64-hooks`, ff-merged main
> `802b23a`). Scope: spec §2 contract four + common stdin fields, §3 the
> mcp_tool backend, the two positions, the per-hook fields, and the det-49
> acceptance gate; plus the B-round fold-ins.
> Commits: `05f527c` (core), `ae1ca84` (cli bridge), `c550c2a` (positions +
> wiring), `18635ea` (det-49).
> **Fix round R1** (review: SPEC ✅ QUALITY ✅): `de38c74` (cli).
> `pnpm build` green; `pnpm test` green: **3568 tests** (core 738 · cli 1926 ·
> web 471 · providers 246 · slack 68 · server 33 · evals 86 — the det count
> is now 49, all passing). **+14 it() cases at C + 4 R1 = 18 total**, plus the
> det-49 suite. (The original report's "+18" counted the C batch wrong — it
> was 14; the R1 fixes added the other 4.)

## What landed

### Contract four (§2) + common stdin fields
| Field | Behavior |
| --- | --- |
| `updatedInput` | preToolUse stdout `{"updatedInput":{…}}` → the REWRITTEN arguments reach schema validation and the tool (both execution paths; the sequential path bug — it discarded the gated call — found and fixed by det-49). Pinned loop-level + in det-49. |
| `systemMessage` | any decision-class stdout JSON's `systemMessage` surfaces on the warn sink (the user-facing channel; frontends already render warns). `suppressOutput: true` in the SAME JSON hides it (the CC display-suppression semantics applied to hook chatter). |
| `decision` | landed in batch A (PermissionRequest allow/deny+reason) — unchanged. |
| `suppressOutput` | see above. |
| Common stdin | `opts.common()` merges `session_id/transcript_path/permission_mode/effort` into every JSON payload at fire time (index.ts wires them; `agent_id/agent_type` are child-run concepts — omitted at top level). The RAW-prompt stdin of onPromptSubmit stays raw (the M19 `tr a-z A-Z` contract is load-bearing). |

### mcp_tool backend (§3) — the 5th backend
Config entries `{type:"mcp_tool", server, tool, input}` call the MCP seam
(late-bound over the loaded `mcp__<server>__<tool>` tool set in index.ts).
`${dotted.path}` templates resolve against the event payload in input
strings (nested objects recurse; unresolvable references stay literal —
visible, not silently empty). The tool's TEXT content is the stdout
(decision JSON parses from it); transport failures are the non-zero-exit
semantics of the command backend. Tested with a fake seam (injection,
text-as-stdout, deny-on-transport-failure).

### Positions (§3)
- **Skill frontmatter**: SKILL.md `hooks:` (a JSON line node — the line-style
  frontmatter parser keeps its shape). `/skill:name` ARMS the entries for
  the session's REMAINDER (accumulating per event across invocations);
  `/clear` and compaction (manual + the loop's compacted event) CLEAR them.
  The overlay composes OVER the configured hooks for every run, including
  the stop-hook position (before the goal evaluator). Pinned driver-level:
  arm-at-invoke, fire-across-runs, clear-on-clear.
- **Subagent frontmatter**: `.wudao/agents/*.json` gains a `hooks` node
  (validated `{event → array}`, opaque in core); the task tool compiles it
  through the same bridge and threads it as `runHooks` to BOTH child paths
  (foreground + registry background). The profile's lifecycle faces chain
  UNDER the session's SubagentStart/Stop faces (a lifecycle block wins);
  children stay otherwise hookless (M9 posture).

### Per-hook fields (§3)
`once` (identity-keyed, first applicable firing only), `if` (permission-mode
gate — exact or list; evaluated against the LAUNCH mode: shift+tab
mid-session does not re-gate hooks, the launch tier is what the operator
configured against — documented), `async` (the event never waits; output
cannot contribute a decision), `asyncRewake` (exit 2 hands the hook's first
stdout line to the rewake sink — the driver's SYSTEM steering lane: a wake
is a turn-boundary note, never an auto-start run; the REPL renders wakes as
notices), `statusMessage` (the async fire receipt). Timeouts: command class
600s default, prompt class (onPromptSubmit/onRunStop) 30s, per-entry
`timeoutMs` always wins (the SessionEnd shared budget still caps its
commands). All builders now run through ONE shared fire runner.

### B-round fold-ins
- Skills-position ConfigChange now matches the settings positions' consult
  structure (block = veto, aligned wording). The APPLY side is deliberately
  restart-scoped: a live skills reload would rewrite the system-prompt
  manifest and break the prefix cache (the M62/M24 session-static doctrine)
  — the allow receipt says "restart to apply" instead of silently
  half-applying. This is the documented resolution, not an omission.
- The InstructionsLoaded("compact") over-fire (tier-0-only compactions)
  stays documented (report-b §R1) — no gating, per the B-round ruling.

### det-49 (the acceptance gate)
`packages/evals/src/suites/det-49-m63-hooks2.ts`, registered in the
deterministic array (49 suites, all green). Covers: per-event matcher
timing, TaskCreated block, PermissionRequest order + deny-rule precedence,
the SessionEnd budget kill + warning, updatedInput, once/if/async+rewake,
the skill-position contract, mcp `${path}` injection + text-as-stdout,
matcher exact/list/RegExp, and the FileChanged cache assertion
(byte-identical prefix, trailing note).

## R1 fix round (post-review)

- **prompt_id (§2)**: SENT — the driver and the REPL's runTurn mint one UUID
  per submitted prompt into a threaded box; `common()` includes it, so every
  hook invocation of a run carries the originating prompt's id. Pinned
  (distinct ids per submit; the live value per firing).
- **Positions are contract-complete**: both the skill overlay's compile and
  the subagent position's compileRoleHooks receive the full fire-runtime
  view (getMode / common incl. prompt_id / mcp / rewake). The subagent
  position's view references the PARENT session's context — the child's
  hooks see the parent's session fields and the live prompt_id, which is the
  right context for a position declared on an agent profile. (No slim
  contract remained to document — threading was possible.)
- **Merge residue deduplicated**: one hookCommon assignment per frontend
  path; effort ALWAYS from the ADORNED config (the TUI path read the raw
  plan config — divergence fixed); hookMcpTools once per path; the double
  rewakeSink spread removed.
- **SessionEnd budget is total + honest**: async entries are bounded by the
  SAME 1.5s deadline (their background execFile is killed at the budget —
  exit-path hygiene; pinned with a 3s async entry killed at ~1.5s), and the
  over-budget warning is cause-split: async fires never warn; sync
  undefined warns as timeout/spawn-failure (runHookCommand's own "timed
  out" line names the kill itself).
- **Async class defaults fixed**: prompt-class async hooks get the 30s
  default (the class flag now flows into the async exec).
- **`once` keying**: (event label, position, command/mcp spec) — same-
  command entries on different events no longer collide. **Documented
  in-memory semantics**: the fired-once set lives per fire runtime (per
  compile) — the skill overlay's RECOMPILE on each /skill invocation re-arms
  its once entries (one fresh arm per invocation), and a process restart
  re-arms everything. Nothing persists.
- **systemMessage coverage (item 7, recorded)**: surfaced on the
  decision-class fires (preToolUse / postToolUse / permissionRequest) and
  fileChanged (where the mcp backend's text needs a channel); the pure
  observers (SessionStart/Notification/etc.) parse their stdout for
  decisions only and do not surface systemMessage — adding it there is a
  one-line-per-builder follow-up if a consumer needs it.

## Key decisions / seams
1. **One shared fire runner** — every event builder routes through it, so
   once/if/async/mcp/common-fields apply uniformly; batch-B+ features are
   unaffected (the SessionEnd budget spreads the CompiledHook, the system
   lane and rewake ride the driver).
2. **preToolUse/postToolUse now take the tool-name matcher** (the CC
   dimension) — a batch-A inert-matcher decision reversed by the positions'
   needs; matcherless entries unchanged.
3. **`if` gates on the launch mode** — the live mode lives in frontend
   state; threading it through every fire would couple the bridge to driver
   internals for little value (documented limitation).
4. **Skill hooks are line-style JSON** (`hooks: {"onPostToolUse":[…]}`) —
   the frontmatter parser is line-based by design; a YAML nesting pass was
   out of scope and would change every skill's parse.
5. **`suppressOutput` semantics**: hides the hook's own chatter (paired
   systemMessage) — our bridge never echoes raw stdout, so this is the only
   display surface the field can govern honestly.

## Verification
- New: `packages/cli/tests/hooks-config-m63c.test.ts` (15: 12 at C + 3 R1) —
  contract four, common fields, once/if/async/rewake, mcp backend +
  templates, `runSubagent` runHooks; R1: prompt_id threading, once-key
  collision freedom, the async-SessionEnd bounded kill.
  `packages/cli/tests/driver-m63c-hooks.test.ts` (2: the 3-phase skill
  position + R1 prompt_id minting). `packages/core` m63a file +1
  (updatedInput loop-level). det-49 (the acceptance eval).
- Full suite green: 3568 tests, 49/49 deterministic suites.

## Known gaps (honest)
- det-49's skill-position check pins the COMPILE + fire contract; the full
  driver-level arm/clear lifecycle is pinned in the unit test, not in the
  eval (the eval harness has no driver import path).
- `agent_id/agent_type` stdin fields are wired for child-run concept but no
  firing site sets them yet (the subagent position's hooks receive the child
  type in their payload's `agentType` field — the §2 spelling lands if/when
  a consumer needs the exact names).
