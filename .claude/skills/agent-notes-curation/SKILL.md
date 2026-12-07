---
name: agent-notes-curation
description: Use when adding, auditing, pruning, archiving, or reviewing Agent Notes in wudao-harness; checks every new note for superseded active records, classifies implemented notes by future decision value, deletes rejected notes that no longer prevent a tempting mistake, and applies the frozen archived/{class} rules and the append-only sha256 manifest.
---

# Curate wudao-harness Agent Notes

Reduce the active decision corpus without erasing history that can still
guide work. Judge every note semantically; word count, age, and quotas are
discovery aids, never archive criteria.

## Read the contracts

Read [the Agent Notes rules](../../../.agents/notes/README.md) and
[the archive rules](../../../.agents/notes/archived/README.md) before
classifying. Use current code, [docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md),
the [ADRs](../../../docs/adr/), specs in docs/superpowers/, newer Agent
Notes, and inbound links to establish whether a rationale still owns or
constrains anything.

## Check supersession when adding a note

Every new Agent Note triggers a scoped audit of active notes covering the
same decision, mechanism, or rejected alternative. Classify each full or
partial supersession while writing the new note: consolidate a fully
superseded implemented note into the new owner (preserving every unique
rationale, alternative, consequence, and verification contract, and
repairing inbound links), cross-link and update partial supersessions,
reject obsolete proposals, and delete rejected notes that no longer
prevent a plausible mistake. Do not defer a known match to a later corpus
audit.

## Classify by future value

- **Implemented — keep active:** retain a note when its rationale,
  alternatives, negative guarantees, durable or wire semantics, ownership
  boundary, cache-cost rule, or reintroduction condition is likely to guide
  a future change. Length does not matter.
- **Implemented — archive:** archive a note when the shipped decision is
  complete and its body is unlikely to guide future work — one-off UI
  chrome, a narrow adapter detail, a minor closed bug, a superseded
  implementation inventory, or process history whose current behavior is
  obvious elsewhere.
- **Proposed — never archive:** keep a live proposal active; if it is no
  longer worth pursuing, reject it with an honest reason on the `Status:`
  line.
- **Rejected — keep only as a guardrail:** retain a rejection only while
  the losing proposal remains a tempting, meaningful mistake and the note
  explains why it loses.
- **Rejected — delete:** delete the file when the rejected idea is
  obsolete, superseded, or unlikely to prevent re-litigation. Repair or
  delete inbound links.

Do not archive toward a quota. Inspect every note in scope, classify
analogous groups under one principle, and record genuinely borderline
decisions in the handoff.

## Calibrated examples

These examples set the bar; the word counts show that size is not the test.

Keep active implemented notes such as:

- prefix-cache byte stability is an architectural invariant — foundational
  authority; every byte-shifting feature must consult it;
- Trust-Laddered Hybrid Kernel — the rung vocabulary and the
  mechanism/policy split are load-bearing in review and docs;
- warm-replay compaction summaries — any new compaction tier must state
  its treatment of the warm prefix;
- keyless snapshot-replay evals — states the record/replay contract and
  the no-secrets-in-fixtures rule future scenarios must honor.

Archive implemented notes such as (hypothetical, until the corpus grows):

- a one-off CLI flag rename, ~120 words: closed, minor, current behavior
  obvious from `--help`;
- a superseded renderer detail, ~900 words: substantial implementation
  inventory whose current generators are authoritative;
- a milestone's internal task ordering, ~300 words: process history with
  no forward decision value.

For rejected notes:

- keep "full-plugin microkernel" rejections while the Cordis temptation is
  a live proposal shape;
- delete a rejection of a dependency or API that no longer exists.

## Archive one implemented note

1. Move the note file (and any companion files it has) from
   `implemented/<class>/` to `archived/<class>/`; the archive path
   deliberately has no `implemented/` segment.
2. Make no body edits. Insert only `Archived: YYYY-MM-DD` immediately
   below `Status: implemented`, using the archival date.
3. Repair or delete inbound links from active prose: redirect them to
   current authority, or retarget them to the archived path only when the
   historical snapshot is intentionally cited. Never repair links *out of*
   the archived note.
4. Run `pnpm run verify-archived-agent-notes -- --write`. Its append-only
   mode first proves every existing seal still matches, then adds only the
   new hashes. Run `pnpm run verify-agent-notes` and
   `pnpm run verify-archived-agent-notes` afterward.

After the artifact is sealed, never edit, move, or delete it. Archived
notes remain valid inbound-link targets but are historical snapshots, not
authority for current behavior.

## Validate and report

Run `pnpm run verify-agent-notes`, `pnpm run verify-archived-agent-notes`,
`pnpm test` (the gates' unit tests live in
[packages/cli/tests/verify-agent-notes.test.ts](../../../packages/cli/tests/verify-agent-notes.test.ts)),
and `git diff --check`. Select any additional evidence through the repo's
usual pre-push checks.

Report active implemented notes kept, implemented notes archived, rejected
notes kept/deleted, proposed notes rejected if any, and every genuinely
borderline case with its word count and chosen outcome. Do not claim
archived outbound links are valid: the archive verifier intentionally
never checks them.
