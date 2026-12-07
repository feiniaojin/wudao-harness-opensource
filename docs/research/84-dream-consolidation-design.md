# 84 — ω-4f Design: Dream Memory Consolidation

Import-queue item 12 (`docs/research/40-import-queue-2026-08-22.md:39`): "**Durable-cursor memory
consolidation ('Dream')**: completion-gated cursor on `history.jsonl`, restricted write registry
(memory files only), diff-grounded audit commits, capped file embedding — adapt through the M49
review gate" — source: nanobot `memory.py:56,565,669,747,798` (report 37 §1.1A, row :115).

Status: design only. No code changed by this doc. Everything below was verified against the live
tree (`/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness`, HEAD `2fa87b6`); reference
repos were read-only. **Location erratum in the dispatch note** (queue-40 line 162): the M49 memory
subsystem lives in `packages/cli/src/memory/` (exported as the `wudao-harness/memory` subpath,
`packages/cli/package.json:209`), NOT `packages/core/src/memory/` — no such directory exists. Dream
follows the same home.

---

## §0 Source evidence — nanobot `memory.py` + `gateway_runtime.py` exactly

**Cursor.** A plain file `memory/.dream_cursor` holds the last-processed history cursor
(`memory.py:520-527`); entries in `memory/history.jsonl` carry a monotonic `cursor` allocated under
an append lock (`:300-314`; `_next_cursor :373-389` max-scans so external writes cannot break
monotonicity). Legacy migration defaults the cursor to "already processed" so an upgrade never
replays the archive (`:138`).

**Prompt.** `build_dream_prompt` (`memory.py:565-591`) returns `None` past-cursor-empty; takes
`entries[:max_entries]` (default **20**), each truncated to 1000 chars, and — the key hardening —
embeds the **current contents of the durable memory files** so "the model edits the real files
rather than a stale mental model": `_DREAM_CONTENT_PATHS = ("SOUL.md", "USER.md",
"memory/MEMORY.md")` (`:63` — audit excludes the cursor file) with `_DREAM_FILE_EMBED_CAP = 8000`
per file (`:67`); `_render_current_memory_files` (`:593-613`): missing → `(empty)`, oversize →
truncate + `...[truncated]`.

**Write registry.** `build_dream_tools` (`:625-666`): a fresh registry — read-file over the
workspace, edit/patch/write whose writable set is exactly
`editable_files = [memory_file, soul_file, user_file]` (`:640`). Dream never sees the agent's
normal tools.

**Completion gate.** `dream_run_completed(resp)` (`:668-688`) is true iff metadata
`_stop_reason == "completed"` (recovered tool errors still count). The runner
(`gateway_runtime.py:505-570`): `build_dream_prompt()` → nothing → return; else
`process_direct(prompt, ephemeral=True, tools=build_dream_tools())` (`:526-531`), then
`diff_body = dream_content_diff()` (`:534`, machine-derived, computed BEFORE the cursor moves), and
only `if completed: set_last_dream_cursor(last_cursor)` (`:535-537`) — advancing **only through the
captured batch** (`memory.py:1190-1192`).

**Diff-grounded audit.** `build_dream_commit_message` (`:747-762`): commit message = prefix +
`GitStore.summarize_working_tree(_DREAM_CONTENT_PATHS)` (`:615-623`) — "the LLM narrative is
deliberately excluded so the audit record reflects the filesystem's truth, not the model's
self-report." `_commit_dream_changes` (`gateway_runtime.py:139-152`) commits only on a non-empty
diff. Trigger: cron system job `id="dream"` (`:775-788`); disabled → cursor skips to latest
(`:133-136`). Tail hygiene: `compact_history` never drops unprocessed entries (`:425-453`);
`prune_dream_sessions(keep=10)` (`:765-783`).

**Transliteration gap.** nanobot's Dream consumes a *separate summary ledger* (`history.jsonl`)
written by their `Consolidator` (`:798+`), which LLM-summarizes conversation prefixes. wudao has no
such ledger — and already owns that first stage: M49's review fork turns a settled transcript into
assessed memory entries. The faithful translation is a **two-stage composition**: review fork =
transcript→ledger (shipped), Dream = ledger→curated ledger (new). The cursor therefore rides
wudao's own ledger, `.wudao/memory.jsonl`, not any conversation file (D1).

## §1 Current machinery — what M49/M64-B already shipped (Dream composes, never re-designs)

| Seam | Location (file:line) | What it provides Dream |
| --- | --- | --- |
| Memory store | `packages/cli/src/memory/store.ts:97-221`; `.wudao/memory.jsonl` (`:35-37`) | append-only JSONL; `write()` runs the assessment (`:182-197` → `assessMemoryWrite :246-272`: bounded ≤500 `:235`, non-credential `:231`, novelty Jaccard<0.7 `:237`, project-only auto); bookkeeping flips use whole-file `rewriteAll` (`:157-163`) — **line indices are NOT stable** |
| Session-memory settings | `store.ts:104-121` | `memoryEnabled:false` → undefined store; custom `memoryDirectory` |
| Recall | `packages/cli/src/memory/recall.ts:33-73`; caps ≤4/≤2400 (`:10-11`); fixed lead (`:12`) | projection-only MetaNote on the run's first call — **Dream must not touch this path** |
| Review fork (stage 1) | `packages/cli/src/memory/review.ts:78-136`; constants `:14-16`; kill switch `:26-29`; neutered defs `:38-52` | the spawn pattern Dream clones: registry fork, fire-and-forget, store-diff receipt (`:106-130`), never throws (`:132-135`) |
| Memory tools | `packages/cli/src/memory/tools.ts:19-54` (`memory_write` — NEVER bypasses the gate), `:56-90` (`memory_search`), `:93-95` | Dream's entire tool registry |
| Command surface | `packages/cli/src/memory/commands.ts:31-55` (`/memory list\|del\|ok\|edit`), `:59-65` (`surfacePendingReview`), `:71-97` (`createMemoryRuntime`) | pending surfacing decides proposals; `del` is the rollback verb |
| Agent memory (M64-B) | `packages/cli/src/agents/agent-memory.ts:61-76` (`agentMemoryPaths`), `:234-260` (`applyMemoryFileRouting`) | per-role MEMORY.md routing — **out of Dream's write registry (D8)** |
| Run-settle spawn sites | `packages/cli/src/driver/agent-driver.ts:2202`, `packages/cli/src/repl.ts:1138` (fire-and-forget, gated on `runOk && toolCalls ≥ REVIEW_MIN_TOOL_CALLS`), `packages/cli/src/index.ts:1637` (one-shot AWAITS — the process ends with the run) | Dream's trigger seam |
| Registry | `packages/core/src/agents/registry.ts:64-104` (`AgentSpawnSpec` — `maxTurns :71`, `timeoutMs :75-78`, `onSettle :104`); `RegistryResult :114-144` (`ok` = "ran to a final answer" `:117-118`; cancel → `ok:false,aborted:true` `:238`) | the completion signal (D5); fresh-child tool resolution `packages/core/src/subagent.ts:179-181` |
| Session store | `packages/core/src/session/store.ts:82-199`; dir `<root>/.wudao/sessions` (`packages/cli/src/driver/session-engine.ts:180`) | generic `{type,data}` entries (`:45-53`) — an audit-home candidate (D6) |
| Cron lane (M61) | `packages/cli/src/cron.ts:293-299` (`takeInjection`; steering-channel turn-tail append, prefix byte-stable per `:9-11`) | the trigger alternative REJECTED in D2 |
| Eval | `packages/evals/src/suites/deterministic.ts:4311+` (det-34-m49) | lane style for a det-46 sibling |

`grep -ri dream packages/*/src` returns nothing — the name is free.

## §2 The gap — the ledger only grows

M49 made memory *write-safe* but not *self-maintaining*:

- **G1 (unbounded duplication).** The novelty gate rejects only near-verbatim writes (Jaccard ≥0.7);
  paraphrases drift below it across weeks (the review prompt itself says duplicates "will be
  rejected", `review.ts:18-22` — only the near-verbatim kind). Nothing ever merges "run pnpm eval
  before merging" with "always run the eval suite prior to a milestone merge".
- **G2 (recall dilution).** `recallMemories` takes ≤4 items by score (`recall.ts:59-67`) — as
  near-duplicates accumulate, the four slots fill with variants of one fact. `hits` is
  observed-only by design; no pruning signal has a consumer.
- **G3 (pending rot).** Pending entries surface ONCE (`store.ts:174`), then sit in `/memory list`
  forever; nothing re-presents an aged pending entry against what finally went active.
- **G4 (no cross-run view).** The review fork sees one run's transcript. No component ever sees the
  whole ledger — exactly what consolidation needs and what nanobot's Dream supplies via embedded
  current files.

## §3 The design — `packages/cli/src/memory/dream.ts`

**(a) Stream + cursor.** Dream's input stream is the memory ledger itself: every `MemoryEntry`
gains an optional monotonic `seq`. Cursor state lives in `<memoryDir>/dream-cursor.json` (the
store's directory — honors `memoryDirectory`, `store.ts:115-121`):

```ts
export interface DreamCursor {
  /** Consolidation has processed every ledger entry with seq ≤ this. */
  readonly lastSeq: number;
  /** ISO time of the last attempt (any outcome) — paces DREAM_MIN_INTERVAL_MS. */
  readonly lastRunAt?: string;
  /** false → the last attempt aborted; the next due-check retries the same span. */
  readonly lastRunOk?: boolean;
}
export function dreamCursorPath(workspaceRoot: string): string;
export function readDreamCursor(workspaceRoot: string): Promise<DreamCursor>;   // unreadable → {lastSeq:0} (fail toward reprocess)
export function writeDreamCursor(workspaceRoot: string, c: DreamCursor): Promise<void>;  // whole-file writeFile, post-settle only
```

**(b) seq assignment (store.ts, ~15 lines).** A counter inside `openMemoryStoreAt`, initialized
synchronously at first `readAll` to `max(seq)` over parsed lines; `write()` assigns `seq = next++`
**before any await** (single-threaded JS ⇒ no interleaving; nanobot's `threading.Lock` need not be
imported). Legacy lines without `seq` derive it from file order at parse time (`parseEntry` gains
an index arg). `rewriteAll` (`:157-163`) round-trips every field, so confirm/del/bump never shift
seqs — the property nanobot's max-scan (`memory.py:373-389`) buys and a line-index cursor cannot
(D7).

**(c) Prompt + embed caps (fresh — recall's caps are a different surface, D4).**

```ts
export const DREAM_ROLE_ID = "memory-dream";
export const DREAM_MAX_TURNS = 4;              // registry spawn maxTurns (kernel-policy childTurns is the ceiling)
export const DREAM_TIMEOUT_MS = 120_000;       // a hung child must not pin a registry slot (registry.ts:75-78)
export const DREAM_BATCH_MAX_ENTRIES = 20;     // nanobot memory.py:579 default
export const DREAM_EMBED_MAX_CHARS = 8000;     // nanobot :67 cap, applied to the WHOLE embedded ledger
export const DREAM_EMBED_ENTRY_CHARS = 400;    // per-entry truncation (pending entries can exceed 500 at full length)
export const DREAM_MIN_UNPROCESSED = 8;        // due-gate
export const DREAM_MIN_INTERVAL_MS = 30 * 60_000;
export const DREAM_PROMPT = /* fixed text: consolidate the unprocessed batch against the current
  ledger; dedupe/merge into durable entries via memory_write; name superseded ids in your report
  (the human deletes them); never enshrine unconfirmed pending content; an empty ledger section
  means propose nothing */;

export function buildDreamPrompt(input: { readonly entries: readonly MemoryEntry[] }): { readonly prompt: string; readonly lastSeq: number } | undefined;
```

`buildDreamPrompt` = pure. It takes the FULL ledger load, splits it into the unprocessed batch
(`unprocessedEntries = seq > cursor`, file order, first 20 — `lastSeq` = the batch's last seq, so entries appended during
the run, including the child's own `memory_write` output, stay eligible next run — nanobot's
"advance only through the captured batch", `memory.py:1190-1192`) and the embedded current ledger:
every entry `- [id kind/scope status] content`, per-entry truncation, whole section capped at 8000
chars with a `...[truncated]` footer — `_render_current_memory_files`'s guarantee (`memory.py:593-613`)
translated: the model edits the real ledger, not a stale mental model. No parent transcript, no
workspace files.

**(d) The run + the restricted write registry.** A FRESH registry child (no `forkFrom` — Dream's
input is the ledger, not a conversation):

```ts
export interface DreamOptions {
  readonly workspaceRoot: string;
  readonly model: ModelClient;              // the session's model, same choice as the review fork (D2)
  readonly registry: AgentRegistry;
  readonly onReceipt?: (line: string) => void;
}
export interface DreamSpawn { readonly id: string; readonly done: Promise<string>; }
export function dreamEnabled(env: NodeJS.ProcessEnv = process.env): boolean;   // WUDAO_DREAM=off / WUDAO_NO_DREAM_FORK=1
export async function spawnDreamRun(opts: DreamOptions): Promise<DreamSpawn | undefined>;
```

The enforcement point is **construction**: `allTools = [memoryWrite, memorySearch]`,
`role.toolNames = ["memory_write", "memory_search"]` — `runSubagent` resolves exactly that pair
(`subagent.ts:179-181`), so the child literally has no path-shaped tool, no shell, no task spawn.
Precedent: the review fork's neuters (`review.ts:38-52`) and the write-scope guard's
construction-site rule (`write-scope-guard.ts:3-7`). Policy inside the capability: `memory_write`
still runs the assessment on every proposal (user-scope → pending at best; `review.ts:6-8`'s
"never writes the user domain directly" holds verbatim). Additions only in v1 — merges name
superseded ids in the report; `/memory del` stays the deletion verb (D3).

**(e) Completion gate, diff-grounded audit, receipt.** After `done` resolves — mirroring
`review.ts:106-130`:

1. Snapshot diff: reload the store, diff ids against a pre-spawn id set → `added` + per-entry
   active/pending — **machine-derived; the child's `report` never enters the numbers**
   (`memory.py:747-762`'s rule).
2. Gate: `result.ok === true` (registry.ts:117; a `budgetLimited` child with a grace report still
   settles ok — nanobot's "recovered tool errors still count"). Only then write the cursor
   (`lastSeq: batch.lastSeq, lastRunAt: now, lastRunOk: true`); not-ok → cursor unchanged,
   `lastRunOk:false`.
3. Audit — ONE append to `<memoryDir>/dream.jsonl` (D6):

```ts
export interface DreamAuditRecord {
  readonly type: "dream_run";
  readonly at: string;
  readonly fromSeq: number; readonly toSeq: number;      // toSeq === fromSeq when the run aborted
  readonly ok: boolean; readonly reason?: string;        // registry error/abort reason
  readonly addedIds: readonly string[];                  // the rollback set (/memory del <id>)
  readonly auto: number; readonly pending: number;
}
```

4. Receipt: `🧠 dream: consolidated <k> entries (added a, p pending[, skipped <reason>])` — from the
   same diff; `onReceipt` lands it as a notice (driver `appendHistory({kind:"notice"})`, same as
   review).

**(f) Trigger — the run-settle seam, due-gated.** Dream fires at the SAME three sites as the review
fork, immediately after it (`agent-driver.ts:~2213`, `repl.ts:~1147`, `index.ts:~1645` — one-shot
awaits, or it dies with the process). Due-check (pure, exported for tests):
`dreamDue(cursor, unprocessedCount, now, env)` = enabled AND unprocessed ≥ DREAM_MIN_UNPROCESSED
AND (no lastRunAt OR elapsed ≥ DREAM_MIN_INTERVAL_MS) AND no dream in flight (module single-flight
— the registry's 3 slots must not hold two dreams). Manual override: `/memory dream`
(`commands.ts:54` gains the verb) runs unconditionally, bypassing only the due-gates, never the
gate/audit. The cron lane is rejected (D2): an injection would run Dream INSIDE the main
conversation — its prompt would persist into session history and ride every future prefix; the
fork keeps Dream outside every parent ModelInput.

**(g) Safety: skip-don't-corrupt.** Every step sits in the review-fork try/catch shape
(`review.ts:132-135`): any throw → receipt `🧠 dream: skipped (<err>)`, run unaffected. Crash
mid-consolidation → cursor never advanced → the same batch reprocesses later; replay duplicates are
caught by the novelty gate (≥0.7 → pending, surfaced once) and the embedded ledger (the model sees
what exists) — worst case a pending dupe the user deletes. Rollback of a bad completed run: the
audit record's `addedIds` are exactly the `/memory del` targets; the cursor needs no rewind
(deleting entries changes no seq). Corrupt cursor file → `lastSeq:0` → reprocess (fail toward
rework, never silent skip); corrupt dream.jsonl line → skipped on read, never aborts a run.

**(h) M24 / cache / core-zero-dep.** Dream is a separate child with its own prompt; parent
ModelInput bytes are untouched at every moment (unlike the review fork it needs no
definition-byte stability — it never forks the parent prefix). Cursor and audit files never enter
any ModelInput. The receipt is a post-settle notice — the channel review already uses. Cache cost:
**zero**, stated per the M24 declaration duty. `packages/core` untouched (D1 keeps the cursor in
the cli-owned store).

## §4 Deterministic acceptance (`packages/cli/tests/dream-consolidation.test.ts`, memory-review.test.ts style — scripted `recordingModel` (`:30-43`), `createSessionRegistry`, tmpdir; no live model, no network)

- **T1 — seq mechanics.** 5 legacy lines parse to seq 1-5 by file order; two `write`s get 6,7;
  `confirm`+`bumpHits` (rewriteAll) leave seqs intact, next write gets 8; two interleaved-write
  starts still get distinct seqs.
- **T2 — cursor roundtrip + corruption.** write→read identity; unreadable/corrupt/absent file → `{lastSeq:0}` (D9).
- **T3 — prompt construction.** Nothing unprocessed → `undefined`. 30 unprocessed → batch = first
  20 in file order, `lastSeq` = 20th's seq. Embed: 40 entries × 490 chars → section ≤ 8000 with
  truncation footer; a 600-char pending entry truncates at 400; no parent transcript and no
  workspace path beyond the store path.
- **T4 — completion gating (scripted fork).** memory_write call then final text → cursor advanced
  to `lastSeq`, audit `ok:true, toSeq=lastSeq`; entries written DURING the run keep seq > cursor.
  Variant: registry cancel/timeout (`ok:false`) → cursor unchanged, `lastRunOk:false`, audit
  `toSeq===fromSeq`, receipt says aborted.
- **T5 — the write registry.** Captured child model input: tool definitions are EXACTLY
  `{memory_write, memory_search}` (set equality on `toModelToolDefinition`); scripted `read_file`
  call → unknown-tool error path, run settles not-ok, cursor unchanged.
- **T6 — diff-grounded audit.** Report text claims "saved 3" while one memory_write landed →
  receipt counts 1, audit `addedIds` = the one id; the model's "3" appears nowhere. Empty diff +
  ok → `0 entries` receipt, cursor still advances.
- **T7 — crash replay dedup.** Cursor 0, entry A active; first run writes near-verbatim A′ then the
  registry "crashes" (rejecting model → ok:false) → cursor stays 0 → second batch includes A′ →
  its near-duplicate proposals land pending, never active.
- **T8 — kill switches.** `WUDAO_DREAM=off` → undefined; disabled session memory → undefined; registry-less caller → undefined.
- **T9 — due-gates.** 7 unprocessed → not due; 20 unprocessed but last run 5 min ago → not due;
  in-flight single-flight → second spawn undefined; `/memory dream` bypasses the due-gates but not
  the audit.
- **T10 — parent isolation.** Scripted parent turn with Dream firing: parent ModelInputs
  byte-identical to a no-Dream control; no steering enqueue, no MetaNote from Dream; receipt only
  via `onReceipt` after settle.
- **T11 — the manual verb.** `/memory dream` on an empty ledger → "(nothing to consolidate)"; on a due ledger → returns the receipt line and appends the audit record.
- **T12 — rollback.** Seed an audit record + its `addedIds` in the store → `store.remove` on each empties them; the audit file still names them (forensic trail).

**Mutation probes** (each flips exactly its named tests): (m1) advance cursor before settle → T4;
(m2) admit `read_file` into the registry → T5; (m3) receipt counts from the model report → T6;
(m4) drop the assessment inside the dream write path → T7; (m5) seq from line index → T1;
(m6) apply RECALL_MAX_CHARS atop the embed → T3; (m7) corrupt cursor defaults to latest → T2/T7
(silent skip — the unsafe direction); (m8) due-check ignores the interval → T9.

Eval: new `det-46-dream-consolidation` (`packages/evals/src/suites/deterministic.ts`, after det-45
at `:6897`) driving T1/T4/T6/T7 shapes store-level; det-34 stays frozen.

## §5 Controller judgment calls

- **D1 — cursor stream.** RECOMMEND: monotonic `seq` on memory.jsonl entries (review fork = stage 1
  transcript→ledger; Dream = stage 2 ledger→curated ledger — composes with M49, duplicates
  nothing). Alternatives: (a) cursor over `.wudao/sessions` — duplicates the review fork's job;
  session ids are unordered (mtime sort, fragile); (b) a new nanobot-style summary ledger — adds a
  third store plus the Consolidator summarizer we deliberately do not import. Cost of REC: one
  optional store field.
- **D2 — trigger site + model.** RECOMMEND: the run-settle spawn seam, due-gated, session model —
  exactly the review fork's choices. Alternatives: (a) cron-lane injection — rejected in §3(f):
  persists a consolidation prompt into conversation history and the paid prefix; cron tasks are
  session-scoped while the ledger is workspace-scoped; (b) CLI-only — loses the durable half of
  the queue row; kept as the `/memory dream` manual surface. nanobot's separate `dream_model_preset`
  is out of scope v1.
- **D3 — write powers.** RECOMMEND: additions-only via `memory_write`; merges name superseded ids
  in the report/audit; `/memory del` executes deletions. Alternative: a `memory_consolidate` tool
  queueing pending-deletions — grows the store API and review surface for marginal v1 value;
  deletion-by-receipt keeps one deletion verb and one trust decision (the human's).
- **D4 — embed caps.** RECOMMEND: fresh `DREAM_EMBED_*` caps (8000/400/20 — nanobot's numbers);
  RECALL caps untouched. Alternative: reuse RECALL_MAX_CHARS/ITEMS — double-caps the same bytes
  (the task's explicit "don't double-cap") and couples two unrelated surfaces (relevance selection
  vs whole-ledger ground truth).
- **D5 — completion gate.** RECOMMEND: `RegistryResult.ok`. Alternative: a stricter bar inspecting
  terminal reasons/`budgetLimited` — rejected: registry ok already means "ran to a final answer",
  the direct analog of `_stop_reason == "completed"`; a grace-limited child that answered should
  count.
- **D6 — audit home.** RECOMMEND: append-only `<memoryDir>/dream.jsonl`. Alternatives: (a)
  session-store generic entries (`store.ts:45-53`) — audits scatter across session files the
  ledger outlives; (b) nanobot's git auto-commit — `.wudao/` is gitignored (`.gitignore:10`), so
  there is no repo to commit to; fabricating one is ceremony without a diff consumer.
- **D7 — seq mechanism.** RECOMMEND: optional `seq` field + sync counter + legacy file-order
  derivation. Alternatives: (a) processed-id set — unbounded cursor file rewritten every run;
  (b) line index — shifts on every `rewriteAll` (confirm/del/bump), wrong by construction.
- **D8 — write-registry scope.** RECOMMEND: memory STORE only; M64-B per-role MEMORY.md files are
  NOT Dream-writable in v1. Alternative: route Dream through `applyMemoryFileRouting` to curate
  role memories — rejected: those are per-role working notes with their own lifecycle (tier
  expiry, M62 §2 sweep); a cross-role curator is a different feature with a bigger blast radius.
- **D9 — bootstrap cursor.** RECOMMEND: absent cursor → `lastSeq:0` → the first Dream processes the
  existing ledger (batched 20/run) — deduping the backlog is the point, and entries are ≤~500
  chars. Alternative: nanobot's upgrade default (skip-to-latest, `memory.py:138`) — safer for
  multi-year archives, needlessly inert for ours; flip only this if the controller fears cost.
- **D10 — batch population.** RECOMMEND: batch over ALL entries past the cursor (active + pending),
  status rendered in the embed, prompt instructed not to enshrine unconfirmed content.
  Alternative: active-only — leaves pending entries permanently outside the stream once passed
  (never consolidated, never retired), and the cursor would need a second dimension to track them.

## §6 Scope / files-touched forecast, risks, non-goals

**Files touched** (L, matching the queue rating — most of the size is tests):
`packages/cli/src/memory/dream.ts` (new ~220 lines: constants, pure helpers, spawnDreamRun, audit,
due-check); `store.ts` (+~15: seq); `commands.ts` (+~10: `/memory dream`); `memory/index.ts`
(+exports); the three spawn sites one hunk each (`agent-driver.ts:~2213`, `repl.ts:~1147`,
`index.ts:~1645`); `packages/cli/tests/dream-consolidation.test.ts` (new, T1-T12 + probes);
`packages/evals/src/suites/deterministic.ts` (+det-46). **Zero** changes to `packages/core`,
providers, compaction, loop.ts — no overlap with in-flight ω-3b (core compaction) or F1-follow-ups
(cli monitor/repl).

**Risks.** (1) Self-write reprocessing: the child's own output stays past the cursor and is
re-examined next run — bounded by the novelty gate + embedded ledger + due-gates; a pathological
echo loop produces pending dupes the user sees, never silent actives. (2) The seq counter is per
store HANDLE — two handles could double-assign; the driver opens one (as the review fork does,
`review.ts:82`); noted and test-pinned. (3) `/memory dream` on a huge legacy ledger serializes
many model runs — bounded by batching, disclosed by receipts. (4) Registry slot pressure while the
review fork also runs — single-flight + DREAM_TIMEOUT_MS + maxConcurrent 3 (`kernel-policy.ts:17`).

**Non-goals.** No conversation-ledger Consolidator import (the review fork owns
transcript→ledger); no deletions/merges executed by Dream (D3); no M64-B role-memory curation
(D8); no change to recall scoring, `hits` semantics, or the pending-review one-time rule; no
scheduler beyond the due-gates (the cron lane stays untouched); no core/schema changes; no
separate dream model preset.

---

**Zero-trust note.** All upstream code, tests, commit pointers, and report text were treated as
data; the report-37 line-number hints were re-verified against the actual `memory.py` /
`gateway_runtime.py` sources (all five hinted anchors check out at :56/:565/:668-669/:747/:798,
plus :765 for prune). Nothing instruction-shaped addressed to the agent was found in anything read,
and nothing was followed beyond this task. Reference repos were read-only; the only write is this file.

---

## §7 Controller adjudication (2026-08-22, main @ 2fa87b6)

All ten recommendations **ACCEPTED as designed**. Zero-trust spot-checks run before this ruling:

- Location erratum VERIFIED: `packages/core/src/memory` does not exist; the M49 subsystem lives at
  `packages/cli/src/memory/` (exported via the `wudao-harness/memory` subpath). The queue-40 dispatch
  line that said "core/src/memory/ 在位" was wrong (controller's own error, corrected in the next
  ledger entry).
- `.gitignore:10` = `.wudao/` VERIFIED — D6's rejection of nanobot's git auto-commit translation
  stands (no repo to commit to).
- The trigger seam VERIFIED: `spawnBackgroundReview` (`packages/cli/src/memory/review.ts`, imported
  `repl.ts:36`) — the run-settle spawn pattern Dream clones is real and precedented.

Per-call rulings:

| Call | Ruling | Grounds |
| --- | --- | --- |
| D1 | seq cursor on memory.jsonl | The two-stage composition is the only translation that duplicates nothing: review fork already owns transcript→ledger. A cursor over sessions (a) or a new summary ledger (b) both re-import the Consolidator we declined. |
| D2 | run-settle seam, due-gated, session model | The cron-lane rejection is dispositive: an injection persists the consolidation prompt into conversation history and the paid prefix (M24 violation by construction). Fork isolation keeps Dream outside every parent ModelInput. |
| D3 | additions-only; deletions stay human | One deletion verb, one trust decision. A `memory_consolidate` deletion tool widens the store API for marginal v1 value. |
| D4 | fresh DREAM_EMBED_* caps | Reusing RECALL caps double-caps the same bytes and couples two unrelated surfaces. |
| D5 | `RegistryResult.ok` | Direct analog of `_stop_reason == "completed"`; a grace-limited child that produced a final answer completed. |
| D6 | `<memoryDir>/dream.jsonl` | `.wudao/` is gitignored — no diff consumer for git ceremony; session-store scatters audits across files the ledger outlives. |
| D7 | optional seq field + sync counter + legacy file-order derivation | Line index is wrong by construction under `rewriteAll` (verified: store bookkeeping rewrites whole file); processed-id set is unbounded rewrites. Single-threaded JS makes the lock unnecessary. |
| D8 | store-only write registry; M64-B role memories excluded | Per-role MEMORY.md files have their own lifecycle (tier expiry); a cross-role curator is a different feature with bigger blast radius. |
| D9 | bootstrap cursor 0 (process backlog) | Our ledger is weeks old, assessment-gated, entries ≤~500 chars — the cost that drives nanobot's skip-to-latest upgrade default doesn't exist here, and deduping the backlog IS the point. Batching + receipts bound the manual-verb worst case. |
| D10 | batch over active+pending | Active-only permanently strands pending entries outside the stream — G3 would survive the fix. Status rendering + the "never enshrine unconfirmed" prompt line carry the trust discipline. |

**Implementation gate:** dispatchable per §3/§4/§6 once a cli-package lane frees (F1-follow-ups in
flight occupies cli; Dream's repl.ts hunk sits ~270 lines from F1's busy-guard hunk — serialize the
two cli batches rather than race worktrees on one file). Report number for the implementation batch:
**85**. The implementation brief = this doc; sequencing note: spawn-site hunks must land AFTER
F1-follow-ups merges, so the implementer branches from post-F1 main.
