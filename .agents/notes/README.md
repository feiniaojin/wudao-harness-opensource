# Agent Notes

One kind of document lives under this tree: an **Agent Note** records a
decision that shaped this repository — the *why* and *what it beat* — the
parts code, tests, and specs cannot carry. The neighboring corpora each own a
different tense: [docs/research/](../../../docs/research/) mines reference
projects, [docs/superpowers/](../../../docs/superpowers/) specs plans work
before it happens, and an Agent Note is the durable verdict *after* the fact,
kept current with what actually shipped. This file defines where Agent Notes
live, when to write one, and [the in-file format](#the-file-format).

## Layout and naming

Every Agent Note has two axes, both encoded in its **path** —
`{lifecycle}/{class}/yyyy-mm-dd-topic-title.md`:

- **Lifecycle** (the top-level folder) is the note's status, and a note moves
  between folders as that status changes:
  - **`proposed/`** — proposals reviewed before implementation; not yet built
    (or only partly).
  - **`implemented/`** — the decision shipped. The file records what was
    decided and what was rejected, and is **kept current with what actually
    shipped**: when the code later renames a symbol, moves a file, or changes
    a default, the note is updated in the same change to match (facts only —
    paths, names, structure — never the decision itself).
  - **`rejected/`** — the proposal was considered and declined. Keep it only
    while its rationale prevents a tempting, meaningful mistake; otherwise
    delete the file.
- **Class** (the nested folder) is the *kind* of decision — see
  [Classification](#classification) below.

The date in the filename is when the topic was **first proposed** (per git
history). Cross-references between Agent Notes, and out to specs, research,
ADRs, and source, use relative markdown links — never bare prose or numbers —
so they survive moves between folders and can be checked mechanically. The
active lifecycle tree is the working inventory: browse its lifecycle/class
folders or search the repository. Do not add a centralized `INDEX.md`; the
tree is the index. Low-future-value implemented records move to the separate
frozen [`archived/`](archived/README.md) tree described below.

## Classification

Each note belongs to exactly one class from the closed set in
[scripts/agent-notes-shared.ts](../../../scripts/agent-notes-shared.ts)
(`AGENT_NOTE_CLASSES`); the gates reject any other folder. Adding a class
requires updating that set and this table in the same change.

| Class | What it covers |
|---|---|
| `feature` | A new user- or model-facing capability. |
| `bug-fix` | Corrects a defect or closes a gap a postmortem surfaced. |
| `simplification` | Removes code, behavior, or surface area without adding a capability. |
| `architecture` | A structural decision about the **shipped source** — how packages relate, what the runtime vocabulary is. |
| `process` | Tooling, policy, or workflow **around** the code — gates, scripts, CI, the decision corpus itself — not runtime behavior. |
| `testing` | Test infrastructure and strategy. |

The `architecture` / `process` discriminator: **architecture** is about the
source we ship; **process** is the surrounding tooling and workflow.
(`refactor` is deliberately absent — it overlaps `simplification`, whose
discriminator, "does observable behavior change?", already covers it.)

## When to write one

Every non-trivial change MUST add or update at least one Agent Note in the
same PR. A change is non-trivial when it alters behavior, architecture, a
contract shared across files or packages, process or tooling, testing
strategy, an on-disk, wire, or configuration format, or another decision a
maintainer may reasonably revisit. A proposal for substantial future work
starts in `proposed/`; a decision already made starts in `implemented/`.

Updating the note that already owns the decision satisfies the rule; do not
create a duplicate. Only a purely mechanical or local edit with no change to
behavior, contracts, structure, process, or rationale is exempt. A note is
never edited into a *different* decision: supersede it with a new one and
cross-link both.

### The supersession audit

Adding a note requires classifying, **in the same change**, every active note
that covers the same decision, mechanism, or rejected alternative:

- **Full supersession** — the new note absorbs every unique rationale,
  alternative, consequence, and verification contract of the old one. The old
  note may then be consolidated: its owner preserves those facts, repairs
  every inbound link, and deletes the old file in the same change.
- **Partial supersession** — part of the old decision remains current. Keep
  both notes, cross-link them, and update every fact in the old note that is
  still live.
- **Obsolete proposals** — reject them (`proposed/` → `rejected/` with the
  reason on the `Status:` line) rather than leaving them open.
- **Spent rejections** — a rejected note that no longer prevents a plausible
  mistake is deleted, not kept.

Do not defer a known match to a later corpus audit. Review enforces this
boundary; no automated gate attempts to classify a diff as superseding.

### Relationship to docs/adr/

The nine [docs/adr/](../../../docs/adr/) records are the founding corpus
(M41 and earlier) and stay where they are; Agent Notes are the going-forward
system this repo writes decisions in. Where an earlier ADR, spec, or comment
requires "an ADR" for a follow-up decision (e.g. ADR 0003's rung-raise rule),
an implemented `architecture` Agent Note satisfies it. The seed notes of this
system cover the founding decisions and link their ADRs; each performs the
supersession classification above explicitly.

## The file format

Every active note follows one in-file format, enforced by
`pnpm run verify-agent-notes`
([scripts/verify-agent-notes.ts](../../../scripts/verify-agent-notes.ts)):
the exact 3-line header, the lifecycle-specific skeleton, and the
alternatives mandate. Archived notes retain the format they had when sealed,
plus the archive-date line.

### The header block

The first three lines of every note are exactly:

```markdown
# Agent Note: <title>

Status: <status>
```

followed by a blank line. The `Status:` value is one of three forms and must
agree with the lifecycle folder the file sits in — the gate cross-checks:

- `Status: proposed`
- `Status: implemented`
- `Status: rejected — <why, in one line>`

The status carries no dates and no parentheticals: the filename holds the
first-proposed date, git holds everything else. The rejection reason is the
one status with content, because a rejected note's verdict is the fact
readers come for.

### The body skeleton

Every note opens its body with `## Problem` — the motivation, written to
stand without the solution. What follows depends on the lifecycle;
recurring sections use these canonical names, while genuinely bespoke
technical sections stay free-form between the required ones.

#### `proposed/`

```markdown
## Problem
## Proposal
…bespoke sections…
## Alternatives considered
## Acceptance criteria
## Risks
```

`## Proposal` is the intended change and may speak in the future tense.
`## Acceptance criteria` says what observable state means done. `## Risks`
covers both what could go wrong and what the change knowingly gives up.

#### `implemented/`

```markdown
## Problem
## Decision
…bespoke sections…
## Alternatives considered
## Consequences
```

`## Decision` describes shipped reality in the present tense, and the whole
file is kept current with it. Proposal-era headings are spec-speak here and
the gate rejects them: `## Proposal`, `## Plan`, `## Migration plan`, and
`## Acceptance criteria` may not appear in an implemented note. A
`## Testing`, `## Verification`, or `## Related` section is fine where it
states present-tense fact.

#### `rejected/`

A rejected note is the proposal, frozen: it keeps whatever proposal-time
sections it had, and the verdict lives on the `Status:` line. Only the
header block, the `## Problem` opener, a `## Proposal` section, and the
alternatives mandate below apply.

### Alternatives considered — mandatory

Every note carries an `## Alternatives considered` section: each genuine
alternative and why it lost, one bold-led paragraph per alternative. A
decision recorded without what it beat invites re-litigation — the failure
Agent Notes exist to prevent. Alternatives are recorded, never invented: a
note whose alternatives are genuinely not reconstructible from the record and
which predates 2026-08-20 carries this exact comment in place of the section,
which the gate accepts for pre-format notes only:

```markdown
<!-- agent-note-format: alternatives-not-recorded (pre-format Agent Note) -->
```

### Moving between lifecycles

Moving a file between lifecycle folders means updating the `Status:` line and
re-satisfing that folder's skeleton in the same change — the gate fails the
move otherwise. Concretely, `proposed/` → `implemented/` rewrites
`## Proposal` into a present-tense `## Decision`, folds `## Acceptance
criteria` and `## Risks` into `## Consequences` (or a present-tense
`## Testing` section for what now pins the behavior), and drops plans in
favor of what shipped. `proposed/` → `rejected/` only adds the reason to the
`Status:` line and freezes the file.

## Archiving and deletion

Archive an implemented note when the shipped decision is complete and its
rationale is unlikely to guide future work (see the calibrated
[agent-notes-curation](../../../.claude/skills/agent-notes-curation/SKILL.md)
skill; judge future value, never word count, age, or a quota). Never archive
a proposed note — reject an obsolete proposal instead.

The archive is path-encoded as `archived/{class}/yyyy-mm-dd-topic-title.md`;
`implemented` is deliberately absent from that path because only implemented
notes can enter it. An archival change moves the note and any companion files
it has (a `<base>.zh.md` translation or sidecar, if the repo ever adopts
them) together as one unit, keeps `Status: implemented`, and inserts the same
`Archived: YYYY-MM-DD` line immediately below it. These are the only
permitted content changes during archival.

Once sealed in [archived/manifest.json](archived/manifest.json), every
archived artifact is permanently frozen: do not edit, reformat, update, move,
or delete it, and do not treat it as authority for current behavior.
`pnpm run verify-archived-agent-notes`
([scripts/verify-archived-agent-notes.ts](../../../scripts/verify-archived-agent-notes.ts))
enforces the closed class tree, complete note/companion units, the archive
header, and the sha256 append-only manifest. Appending (`-- --write`) first
proves every existing seal still matches, then adds only the new hashes.
