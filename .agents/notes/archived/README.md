# Archived Agent Notes

Archived notes under the class directories are frozen historical snapshots,
not current authority. Never edit, reformat, translate, repair, delete, or
move a sealed artifact; use an active Agent Note or current documentation for
new decisions and facts, and never verify or repair links *out of* an
archived note.

An archival change may only: relocate a complete note-plus-companions unit
from `implemented/<class>/` to `archived/<class>/`, insert the identical
`Archived: YYYY-MM-DD` line immediately below `Status: implemented`, and
repair or delete inbound links. Only implemented notes enter this tree; the
path deliberately has no `implemented/` segment.

Every sealed artifact's sha256 lives in [manifest.json](manifest.json), which
is append-only by construction:
`pnpm run verify-archived-agent-notes -- --write` first proves every
existing seal still matches the bytes on disk, then appends hashes for the
newly archived artifacts — nothing else. The read-mode gate
(`pnpm run verify-archived-agent-notes`) fails on any changed, missing, or
unsealed artifact. See the [Agent Notes rules](../README.md) and the
[agent-notes-curation](../../../.claude/skills/agent-notes-curation/SKILL.md)
skill.
