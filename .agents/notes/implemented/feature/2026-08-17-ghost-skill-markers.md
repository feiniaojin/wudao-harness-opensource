# Agent Note: Ghost-skill markers with guided re-injection

Status: implemented

## Problem

A skill is loaded by one `read_file` of its SKILL.md, and that tool result
is ordinary context — compaction can eat it. Afterward the model still
*believes* it knows the skill's instructions (the manifest promised them)
but the body is gone, and nothing in the transcript says so. The failure is
silent and downstream: wrong invocations, reinvented procedures, no
diagnostic to trace it to compaction. The model cannot reload what it does
not know it lost.

## Decision

Compaction degrades a pruned skill read to a **canonical ghost-skill
marker** instead of losing it silently (M48 §3, from hermes via
[research/13](../../../docs/research/13-tier2-hermes-harnessx.md)):
`[SKILL_PRUNED: <name> — reload with read_file <path>]`. The mechanism is a
loop-side classifier
([packages/cli/src/skills.ts](../../../packages/cli/src/skills.ts)):
`createSkillReadClassifier` records every successful `read_file` of a known
skill's SKILL.md by `toolCallId`, so each compaction tier — snip,
microcompact, collapse — recognizes a degraded skill result and leaves the
marker rather than a generic stub. When `/skill:name` is invoked and the
transcript carries a pruned marker for that skill
(`isSkillPruned`), the invocation message re-injects the full SKILL.md and
appends a system note explaining *why* the instructions had vanished and how
to get them back (`read_file <path>`) if they drop out again. The model
learns the loss and the remedy, instead of hallucinating continuity.

M58 later added a compensating hybrid at the compact boundary itself: the
most-recently invoked skill body (5k cap) is re-injected as a new message
when compaction runs, so the common case — one active skill — survives
compaction without waiting for the next invocation. Both halves are current:
markers for correctness and diagnosis, boundary re-injection for the common
path.

## Alternatives considered

**Silent loss (status quo ante).** Zero implementation cost; the model
downstream invents behavior and the transcript gives no cause. This is the
failure mode the marker exists to make visible.

**Unconditional re-injection of every loaded skill after each compaction.**
Correctness by brute force, but every compaction pays tail bytes for every
ever-loaded skill; on skill-heavy sessions the cure inflates the context it
is trying to save. Rejected for cost; adopted later only in bounded hybrid
form (most-recent skill, 5k cap) once real sessions showed the common case
was one skill.

**Pinning skill reads as uncompressible.** Marking the tool result exempt
from every compaction tier breaks the cheapest-first budget pipeline: one
exemption is a precedent, and budgets stop meaning anything. The marker
preserves compressibility while keeping an auditable trace.

**A bigger standing manifest with full skill bodies.** Re-ships every skill's
instructions in every request — a permanent tail-bytes tax for a problem
that only exists after compaction.

## Consequences

- Skill loss after compaction is visible in the transcript and diagnosable
  from it; the marker names the skill and its reload path.
- Re-injection is guided: the system note tells the model the mechanics
  (compaction pruned it; `read_file` restores it), which generalizes better
  than hoping the model notices re-submitted text.
- Every compaction tier must know about the classifier seam — a new tier
  that forgets skill degradation reintroduces silent loss, so the tier's
  tests cover the marker round-trip.
- The M58 hybrid means the marker path is now the fallback, not the common
  case; the marker remains the diagnostic of record either way.
