# M64 Fleet — Batch B (agent-memory) Report

Branch `feat/m64a-fleet` (merged `main` @ `241edf8` first — the branch was
already at the merge commit). Scope: spec
`docs/superpowers/specs/2026-08-18-m64-fleet.md` §B EXACTLY — roster memory
tier routing, spawn-time bounded injection, write-back through the ordinary
file tools, and the M62 lifecycle matrix. NOT in scope: §A (shipped, batch
A), §C teammates + det-50 assembly (batch C).

Full `pnpm --workspace-concurrency=1 -r build && ... -r test` green (after
fix round 1): cli **2027** (20 agent-memory tests), core 745, evals 86,
providers 246, web 515, slack 68, server 33, desktop 21.

| Commit | Item |
| --- | --- |
| `74d6eb3` | feat(core): m64b roster memory tier field — project\|local\|user on AgentRoleProfile |
| `164fac0` | feat(cli): m64b agent memory — tier routing, spawn injection, write-back, lifecycle |
| `e83bf20` | test(cli\|evals): m64b agent-memory suites — 15 new + default-on pin updates |
| `4e30048` | docs: m64b agent memory — README section, roster row, workspace-files rows |
| (this commit) | docs(sdd): m64b report |

## Spec item → implementation

- **Roster `memory: "project"|"local"|"user"`** — a validated enum field on
  core's `AgentRoleProfile` (a bad value skips the whole profile file — the
  file is the unit of trust); the CC `agents/*.md` plugin frontmatter
  accepts the same `memory:` key (junk warns via the plugin loader and
  stays unset). **Unset defaults to project** — unset means project-tier
  memory, not "no memory" (every non-fork child is memory-bearing).
- **Three directory routings** (`agentMemoryPaths`, pure):
  project → `.wudao/agent-memory/<role>/MEMORY.md`,
  local → `.wudao/agent-memory-local/<role>/MEMORY.md`,
  user → `<globalHome>/agent-memory/<role>/MEMORY.md`.
- **Spawn injection (first 200 lines / 25KB, whichever first)** —
  `buildMemoryInjection` is deterministic: lines accumulate in file order,
  a line that would cross the BYTE bound ends the window whole (never a
  partial line); the section (`# Your persistent memory (<tier> tier)`)
  names the exact file path, the write-back contract, and the tier's
  lifecycle note; truncation sets a `TRUNCATED` pointer at the path. The
  bound is pinned at three levels (unit, spawn, byte-cap-wins).
- **The `pruned` marker family** (the parseSkillPrunedMarker analog):
  `[MEMORY_PRUNED: <role> — memory truncated at 200 lines/25KB for this
  spawn — read_file <path> for the rest]` with format/parse functions; any
  stale marker line already inside the file is **FILTERED on re-read**
  (droppedLines counts it) so an appended note that copied a marker never
  re-injects stale content or cascades nested markers. Pinned.
- **Write-back via the ordinary file tools** — no special tool:
  - project/local (inside the workspace): the session's own file tools
    already reach the path; the **write-scope guard always admits the
    role's memory root** (`alwaysAllowAbs`) so a scoped role can still
    write its own memory while out-of-scope writes keep refusing (pinned).
  - user (outside the workspace): `applyMemoryFileRouting` wraps
    read_file/write_file/edit — calls targeting the memory ROOT re-route
    to tool instances rooted there (same tool names, same args); writes
    outside the memory root stay refused by the ordinary containment
    (pinned: `<home>/elsewhere.txt` never lands).
  - A fresh role's memory DIRECTORY is pre-created at spawn (most role
    sets have no mkdir tool; the harness owns the layout so the first
    note lands).
- **Lifecycle (M62 × M64-B)** — project-tier agent-memory joins the
  sweep's walked roots (expires with `cleanupPeriodDays`, soft-delete into
  `.wudao/trash/` like every cleanable); `agent-memory-local/` is NEVER
  walked (never cleaned); the user tier is outside the workspace by
  construction. `wudao purge` keeps its long-standing never-touches-memory
  contract (`includeAgentMemory: false`) — only TIME expires memory.
  Matrix pinned: expired project swept, fresh project kept, aged local
  untouched, purge plan memory-free, collector includes (sweep-only).
- **Files-not-messages ruling** — nothing from §A applied to memory files;
  no changes in the peer package.

## Tests (15 new + 4 updated pins)

`packages/cli/tests/agent-memory-m64b.test.ts` — routing + default tier;
injection bounds (verbatim ≤200, truncate at 200 with dropped count,
byte-bound wins, stale-marker filter); marker family round-trip/reject;
prompt-section shapes (path/tier/create-it/TRUNCATED); roster JSON (valid
loads, junk skips); plugin frontmatter through a real `loadPlugins`
fixture (good tier lands, junk warns); spawn injection bounded
end-to-end (250-line file → first 200 + no fact 201 + TRUNCATED +
exact path); default-on for a fieldless role (and fork skips); write-back
lands on disk via the ordinary write_file and RE-INJECTS on the second
spawn; user-tier out-of-workspace write via routing with the
outside-root escape still refused; scoped-role guard admission with
out-of-scope still refusing; the full lifecycle matrix.

Updated pins (the default-on section is now part of every non-fork
child's prompt): agents-task's two exact-prompt pins → prefix + section
assertions; det-19 (workspace shadow) → prefix + section-presence;
det-29 (plugin sentinel) → prefix.

## Fix round 1 (review SPEC✅ QUALITY✅ + one security MEDIUM)

1. **Own-dir admission, not the tier root (MEDIUM·安全)** — the routing
   root and the write-scope guard's `alwaysAllowAbs` now receive
   `dirname(MEMORY.md)` — the role's OWN memory directory — never the tier
   root. A child reaches exactly its own memory; a tier-mate's file (and,
   for the user tier, `<globalHome>/agent-memory/**` across workspaces) is
   out of reach. Pinned: scoped role × (project|local) — own file writes,
   sibling poison refused; user tier — own dir routes, sibling + tier-root
   writes refused.
2. **Routed instances only where the session tools cannot go (LOW)** —
   in-workspace memory targets now fall through to the (guard-wrapped)
   SESSION tools, so the M32 staleness gate, rewind snapshots, and
   write-verify stay in the loop; routing to bare rooted instances happens
   ONLY for out-of-workspace targets (the user tier) and worktree children
   (`routeInWorkspace` — their tools are rooted at the worktree anyway).
   Pinned: an in-workspace memory call answers through the session tool; an
   out-of-workspace one routes.
3. **Path-shaped role names rejected (LOW)** — `agentMemoryPaths` throws on
   a name that is not a plain `[A-Za-z0-9_-]+` segment (the harness's own
   mkdir/read/injection can never resolve outside the tier root), and the
   plugin `agents/*.md` loader warns + skips a `name:` with separators or
   dots (the roster's ROLE_ID_RE already refused such ids; the loader's
   message names the memory hazard). Pinned both.
4. **Injection edge cases (LOW)** — exactly 200 content lines + trailing
   newline is no longer a phantom truncation (one trailing newline stripped
   before the split; content lines count); a file whose FIRST line alone
   exceeds the 200-line/25KB bound yields an empty window and the section
   now renders the "file EXISTS but too large — read_file it; do NOT
   overwrite" note instead of the create-it bootstrap (following the
   bootstrap would have overwritten the role's memory). Pinned.

## Notes & concerns

1. **Unscoped in-workspace siblings:** an UNSCOPED role with write_file can
   still write another role's project/local memory file through the
   ordinary workspace-wide containment — narrowing that would change core
   file-tool semantics, and the admission-lifting fix (scoped roles + user
   tier + routing) closes the escalation the review flagged. Noted as the
   accepted boundary.
2. **Default-on is load-bearing:** every non-fork child spawn now appends
   a memory section to its role prompt (and pre-creates the role's memory
   dir when absent). Two exact-prompt pins and two det assertions were
   updated accordingly — batch C's det-50 assembly should expect the
   section (the prefix style used in the updated pins is the pattern).
2. **The routing wrapper is the user tier's only write path:** it admits
   exactly the memory ROOT for the wrapped tools; everything else keeps
   the ordinary single-root containment. A malicious role could still
   fill its own memory file unboundedly (bounded by the file's own
   lifecycle semantics) — same trust class as any role writing inside
   its scope.
3. **Marker placement:** the fresh `[MEMORY_PRUNED: …]` marker is carried
   by the SECTION (the `TRUNCATED` pointer), not written into the file —
   the file stays purely the child's content; the filter exists for the
   case where a child copies a marker into the file itself.
4. **Project memory + purge:** deliberately divergent — the SWEEP expires
   project memory with `cleanupPeriodDays`, the explicit PURGE never
   touches any memory (its documented contract). If a future round wants
   purge to cover memory, flip `buildPurgePlan`'s `includeAgentMemory`.
5. Batch C (teammates + det-50 收尾) untouched.
