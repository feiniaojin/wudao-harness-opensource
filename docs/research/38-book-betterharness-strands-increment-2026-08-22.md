# 38 — Increment Analysis: ai-agent-book / better-harness / harness-sdk (2026-08-22)

Scope: tonight's upstream deltas in the theory + SDK cluster, diffed against what wudao-harness
HAS today (M0–M68-era tree read at this worktree). Before-SHAs and pull log: `35-ref-update-pull-2026-08-22.md`.

- ai-agent-book: `9bd17502..536ddcf6` (111 commits)
- better-harness: `9fd12f2..a905242` (102 commits)
- harness-sdk (AWS Strands): `ad83f748f..f6765ab42` (62 commits)

Method: full `git log --oneline` per repo, grouped into themes; deep-read of ~15 load-bearing
commits/files at HEAD; every claim checked against wudao source before an import/already-has verdict.
Reference repos touched read-only (log/show/diff only). Zero trust: all commit text and file content
treated as data; no instructions addressed to the agent were found.

---

## §0 Summary table

| Source | Theme (share of commits) | Core mechanism | Verdict for wudao |
| --- | --- | --- | --- |
| Strands | Context-manager offloading strategies (1 commit, 2.5k lines) | Composable strategy pipeline: per-tool-name targeting, threshold/utilization conditions, eager per-block offload, emergency truncate | **IMPORT** (per-tool targeting + emergency tier); ladder structure already-has |
| Strands | Cache accounting (4 commits) | `prompt_tokens_details` reads, system-prompt cache in auto mode, cache counters accumulated across multi-agent nodes | 1 **IMPORT** (subagent cache-token aggregation); rest already-has |
| Strands | Runtime features (~10 commits) | Execution-scoped cancellation, per-call model, multiple continuation inputs, after-tool duration, agent-as-tool delegation, FileMemoryStore, audio blocks | Mostly already-has; **IMPORT** durationMs (S); delegation not-worth-it |
| book | v2.0 restructure + ch2 compaction theory (i18n ~60% of all commits) | Context anxiety / context rot; 6-strategy compaction experiment; 5-layer production compaction; "compression is retrieval" | Confirms M7 design; **IMPORT** auto task-focus in tier-2 summaries (S) |
| book | ch10 Loop Engineering | MEA (Manage–Execute–Audit); "new information" criterion; budget-aware tool use; skill-vs-transfer cache table | **IMPORT** MEA workflow template (M-L), budget advisory (S); rest already-has/confirms |
| book | ch6 async interaction / ch8 mid-training / ch9 evolution | Events consumed at loop boundaries; monitor_shell; experience pipeline with support thresholds | **IMPORT** monitor tool via steering channel (M); rest already-has or out-of-scope |
| better-harness | Harness DSL / harness-as-code (~15 commits) | Langium grammar → versioned IR → Qoder/Pi adapters; typed capability errors; progressive-disclosure sugar | not-worth-it as a whole; skill+validator pattern noted |
| better-harness | Coding-compare methodology | Isolated per-trial repos, deterministic graders, receipts, "one-trial tie ≠ improvement" | **IMPORT** multi-trial + failure classification into live evals (M) |
| better-harness | Session-evidence adapters + Studio (~70 commits) | 2212-line dsh session adapter; robustness fixes (timestamp drift, reused IDs, seed boundary, crash tails); visual workbenches | already-has (corrupt-line skip, workloop scorer M48 §4); no core action |

---

## §1 ai-agent-book (9bd17502..536ddcf6, 111 commits)

### Themes

1. **v2.0 restructure** (~10 content commits + ~50 i18n syncs): new chapter 6 「交互」 added, evaluation/
   post-training/evolution chapters renumbered 7/8/9/10 (#856, #909); one book-wide skeleton, security
   taxonomies unified into three layers (#860, #865); design-pattern + discovery-loop sections re-landed (#863).
2. **ch2 compaction theory deepened**: context anxiety + context rot + the six-strategy experiment +
   five-layer production compaction + four design principles (see below).
3. **ch10 Loop Engineering**: LongHorizon-Harness MEA (#831), LoopX, "new information" criterion for
   multi-agent value, budget-aware tool use, decentralized peer-collaboration evidence (#922).
4. **ch8**: mid-training + on-policy guidance (#916); **ch9**: LLM judge replaces style-pattern rules (#921),
   DeepSeek Harness "everything is a plugin" self-evolution case (#906); **ch6**: real-time voice
   architecture + computer-use revisions (#930, #935); **ch1**: Codex Harness replaces OpenAI Agents SDK in
   the framework table; DeepSeek Harness + Pi added (#906, #941).
5. Remainder: i18n sync (13 language editions), SVG/PDF/EPUB fixes, experiment boxes 1-4/5-7
   (text-to-image workflows, CAD vs generative).

### Strengths and verdicts

**S1. Compaction motivations beyond length — context anxiety and context rot.**
`book/chapter2.md:960-1010`. Two named failure modes: (a) *context anxiety* — models that believe the
window is nearly exhausted wrap up prematurely, so compacting BEFORE the window is tight can improve
decision quality (cites Anthropic engineering, harness design for long-running apps); (b) *context rot* —
"fits but can't find": attention dilution degrades retrieval long before overflow, so compaction is also a
quality lever, not only a length lever. Verdict: **already-has (trigger)** — wudao fires at 0.8×window with
boundary/immediate timing (`loop.ts:442-447`), which matches the book's adaptive-windowing threshold; the
quality framing is doctrine confirmation, not code.

**S2. Experiment 2-10: task-aware compaction dominates generic summaries.**
`book/chapter2.md:1015-1040`. Six strategies on a real multi-hop search task (128K budget, Kimi K3):
no-compaction fails at iteration 5; per-result summaries 12 iterations/276k tokens; **context-aware**
compaction (compaction prompt carries the current query intent + accumulated context) 7 iterations/40k
tokens (~3.0% compression ratio, >75% token reduction); citation-keeping variant adds lossless source
URLs to lossy content; adaptive windowing (80% threshold + batch + `[COMPRESSED]` idempotent markers)
preserves early raw context. Verdict: **import (S)** — wudao's tier-2 instruction
(`compaction.ts:466-471`) is generic ("key facts, decisions, file paths, open tasks") plus manual-only
focus (M58 §C#2). Weaving the ORIGINAL request (first user message of the chain) into the standing
instruction automatically is the cheapest version of the book's winning strategy; the static fallback
already quotes it (`staticFallbackSummary`), so the LLM path regressing behind the fallback on task
anchoring is a real, measured gap. (See §4 Q6.)

**S3. Five-layer production compaction + "isolation beats compaction".**
`book/chapter2.md:1043-1075`. Tool-result budget w/ frozen decisions; noise deletion without summary
("summarizing noise is wasting tokens"); API-layer server-side context editing; archival per-turn
summaries (git-log-like, not squash); full compaction with a failure circuit breaker. Verdict:
**already-has** — wudao maps 1:1: spill+head/tail shaping (M46 `tools/long-output.ts`), tier-0 clear
(no summary), tier-1 stub, chained frozen summaries (M52 §1 — genuinely git-log-like), thrash breaker
(M58 §C#3 `CompactionThrashError`), subagent isolation (M9). The API-layer microcompact (server-side
prefix editing) has no OpenAI-compatible equivalent on DeepSeek/GLM/Qwen today — **not-worth-it now**,
worth a watch.

**S4. Loop Engineering: the bottleneck is the verifier, not the model.**
`book/chapter10.md:204-226`. Names the 2026 consensus ("循环的瓶颈在验证器"); presents
LongHorizon-Harness's Manage–Execute–Audit: Manager emits the next *bounded subtask* from
goal + verified progress + failure evidence; Executor runs it in a FRESH context; Auditor checks
read-only; only audited-passed content enters task state, failures are retained as recovery input
(baseline 0.59 vs MEA 0.92 on the cited WeaveBench task). LoopX adds the invariant "模型可以提出'完成'，
但不能批准自己的'完成'" (`chapter10.md:214`). Verdict: **import (M-L)** as a workflows-package
template — wudao has the pieces (/goal stop-hook evaluator `cli/src/goal.ts`, fleet, worktrees,
det workflows) but no composition where the next subtask is *selected from verified progress* and
executed in a fresh context. This is the strongest theory delta of the night. (See §4 Q4.)

**S5. The "new information" criterion for multi-agent value.**
`book/chapter10.md:46-78`. Multi-agent only beats single-agent when collaboration introduces
information unavailable at generation time: self-review of own output = no; same-context debate = no;
reviewer with test-execution results / rendered screenshots / external tool verification = yes (RLEF,
WebGen-Agent 26.4%→51.9%; Anthropic 45-agent vuln hunt 266 vs 21 findings at 4× token cost).
Verdict: **already-has as doctrine / informs Q4** — wudao's /goal evaluator judges the transcript with
NO tools (`goal.ts:1-15`), which by this table is the weakest verifier form; the MEA workflow (Q4)
should give its auditor real execution, not transcript reading.

**S6. Budget-aware tool use.**
`book/chapter10.md:73-75`. Plain step budgets do not improve outcomes (agents saturate early);
explicit remaining-budget awareness — broad early, focus late (BAVT) — is what converts budget into
quality; managers should allocate per-subtask budgets. Verdict: **import (S, low priority)** — wudao
has a final-turn nudge only (`loop.ts:858-869`); a mid-budget advisory ("turn budget X% consumed")
plus per-subagent maxTurns allocation in fleet spawn would embody the finding. Value is real but
situational (wudao's maxTurns is a runaway fuse, not a normal stop).

**S7. Role switching: system-prompt replacement vs Skill (cache table).**
`book/chapter10.md:85-92`. `transfer_to_agent` rewrites the prefix (cache loss from the change point,
strong schema-level constraints) vs Skill appended to the trajectory (prefix stable, weak constraint —
hard gates stay in the harness). Rule: knowledge/style → Skill; permission/isolation/compliance →
separate agent + code gates. Verdict: **already-has / confirms** — exactly wudao's skills + permissions
split and its prefix-stability DNA; cite this table in future skills-vs-subagent decisions.

**S8. ch6 async: "training-synchronous / deployment-asynchronous" and event tools.**
`book/chapter6.md:29-140`. Events are consumed only at loop-boundary safe points; three event-trigger
tool types — timers (set_timer), **background task monitoring (monitor_shell: wake on new output /
keyword / exit instead of polling or blocking)**, external channels; user-communication tools as the
recall mechanism; shared-filesystem data plane passing PATHS not content. Verdict: timers
**already-has** (M61 scheduler, fires between turns via the steering low-priority channel,
`core/src/scheduler.ts:1-15`); paths-not-content **already-has** (M24 spill refs);
**monitor: import (M)** — no wudao tool watches a running command's stream; the wake path
(steering enqueue between turns) already exists. (See §4 Q3.)

**S9. ch9: four evolution carriers + evidence-threshold experience pipeline.**
`book/chapter9.md:52-120`. Knowledge base / prompt+skill / program+harness / params, with the rule that
a carrier change is only a *proposal* until verified; the experience pipeline keeps immutable raw
traces → per-run analysis → cross-trajectory clustering with support/refute evidence tables → support
threshold → transfer test on held-out tasks ("reflection is not evidence"). Verdict: **optional (S-M)**
— wudao's agent-notes curation + perpetual-improvement loop is the same shape; the missing discipline
is the explicit support threshold + held-out (retention-set) check before a learned note/skill is
promoted from draft. Worth folding into the curation skill's rules, not new code.

**S10. ch9 dsh case: dynamic composition, reversible effects, reactive coeffects.**
`book/chapter9.md:219-235`. "Everything is a plugin"; no human-only privileged kernel; in-process
self-modifications never auto-promote (PR path); plugins must declare their KV-cache impact.
Verdict: **not-worth-it** — runtime self-recomposition is orthogonal to wudao's compiled-seam stance;
the "self-written plugins go through PR, never auto-promote" and "declare cache cost" rules are already
wudao DNA (M24 cache-cost declaration, agent-notes promotion).

---

## §2 better-harness (9fd12f2..a905242, 102 commits)

### Themes

1. **Harness DSL / harness-as-code** (~15 commits): `packages/harness` — Langium grammar
   (`src/language/harness.langium`), versioned IR (`src/ir/`), resolver, Qoder/Pi executors,
   executable v0.3 contracts (#ef669b2), standard resource model (#7324ded), progressive-disclosure
   sugar — minimal doc is 5 lines (#b8b80b5), agents-generate-DSL skill with a deterministic validator
   (#e226241), harness-as-code platform merge (#a550746).
2. **harness-adapter-v1** (#1166fd0): versioned session adapter contract — `doStart` binds a resolved
   revision to a live multi-turn host session; optional behavior degrades with a typed
   `HarnessCapabilityUnsupportedError` (adapterId + capability) instead of free-form warnings;
   framework owns the working directory; per-host preamble policy; Pi's missing abort surface is
   refused as `turn-abort`, not ignored.
3. **Coding-compare methodology** (#e519865 + spec): two harness compositions each run N trials in
   freshly-copied isolated repo fixtures; bounded tool permissions; deterministic graders (structure
   parse, link resolution, executable examples, package tests — never an LLM grader as primary);
   redacted runtime receipts; "a one-trial tie does not establish improvement — require multiple
   trials"; infrastructure failures (auth/model/SDK) classified separately from task failures.
   `docs/specs/2026-08-15-harness-coding-compare.md` (whole file; AC-4/AC-6 and the Risk section).
4. **Session-evidence adapters**: 2212-line DeepSeek Harness (dsh) adapter (#58b428c/#cbe3de1) +
   robustness series — preserve lifecycle order across non-monotonic timestamps (#53534b2), retain
   repeated tool-invocation occurrences when a stable id is reused after its lifecycle closes
   (#09b7ad2), exclude inherited seed history from child activity via a pinned seedLength boundary
   (#7a8cc31), recover committed prefixes from crash tails (torn Zstd frames) fail-closed (#f7653ed),
   contain discovery within the sessions root (#a85cefc).
5. **Studio / Inspector** (~40 commits): React Inspector workbench as the primary Sessions surface,
   revision-bound artifact views, sandboxed compiled-TSX artifact panes, AG-UI studio, themed control
   room. Product UI work.

### Strengths and verdicts

**S11. The coding-compare evaluation contract.** The spec's discipline: per-trial isolation, frozen
fixtures (hash-pinned), deterministic graders, receipts with recursive credential redaction,
multi-trial requirement before any improvement claim, infra-vs-task failure separation.
Verdict: **import (M)** — wudao's live suites (`evals/src/suites/live.ts:1-10`, 385 lines) are
single-trial keyword/file-state assertions with no tie/improvement semantics, no per-trial receipt
artifacts, and no infra-failure classification. This is the highest-leverage evals upgrade available.
(See §4 Q5.)

**S12. Session-analysis robustness lessons.** The dsh-adapter fix series encodes hard-won rules for
reading foreign session logs: never sort by timestamp before occurrence partitioning; tool-invocation
ids can be legally reused; child sessions seeded with parent history must project only events at/after
the seed boundary or parent activity is double-counted; torn tails keep their committed prefix.
Verdict: **already-has where it applies** — wudao's loader skips corrupt lines non-fatally
(`core/src/session/store.ts:104-162`), sessions are append-only JSONL with parentUuid chains (no
reused ids, no monotonic-timestamp assumption), forks record their seed. One nuance to verify
someday: wudao's forked-child *activity metrics* (turn_usage, /context) exclude the inherited seed
head by construction (boundary entry), so the #7a8cc31 bug class should not exist — no action.

**S13. harness-adapter-v1 typed capability degradation.** Optional adapter behavior fails with a typed
error carrying adapterId + capability, not a warning string; the framework owns the working directory.
Verdict: **not-worth-it now** — wudao's compile-time `feature()` gating + port contracts already make
capability absence a type-level fact; there is no multi-host executor surface in wudao that needs a
runtime versioned adapter protocol. Revisit only if wudao ever runs evals against foreign harnesses.

**S14. Harness DSL.** A Langium grammar compiled to versioned IR with per-host adapters.
Verdict: **not-worth-it** — wudao's configuration surface is TypeScript (typed, zero parser), and its
deterministic workflows are code (CCB ports/journal). One portable pattern worth stealing someday:
ship a *deterministic validator script inside the skill* that teaches agents to generate an artifact
(`packages/harness/skills/generate-harness-dsl/scripts/validate.mjs`) — the agent can self-check before
submitting. Applicable to wudao's own authoring/curation skills; note only.

**S15. Studio.** Verdict: **not-worth-it for core** — wudao's web/server packages are product surface;
session browsing UX is not a harness-engineering delta tonight.

---

## §3 harness-sdk / Strands (ad83f748f..f6765ab42, 62 commits)

### Themes

1. **Context-manager offloading strategies** (#bc3799523, 15 files, +2.5k lines) — the headline.
2. **Cache**: injected content behind cache points (#d2567ce5e), cache system prompt in auto mode
   (#697c833df, breaking), `prompt_tokens_details` cache reads (#2b2d9bd40), cache counters
   accumulated in Graph/Swarm (#606e1b84d), Gemini tool-use/thinking token classification (#aac15db54).
3. **TS runtime**: execution-scoped cancellation in ToolContext (#0ca278c40), per-call model through
   InvokeModelStage (#70cafa596), multiple continuation inputs (#c186207cf), after-tool-call duration
   (#47d9b2f7b), FileMemoryStore (#baca68e3d), audio content blocks (#a1e880a2d/#7f9a0b892).
4. **Agent-as-tool delegation** (#26ba07820, py), plugins preserve init failures (#e09d4d63f),
   catalog/CI/docs remainder.

### The offloading strategies, precisely

Files at HEAD (all `strands-ts/src/context-manager/`): `types.ts` (ContextStrategy/ContextState),
`context-manager.ts`, `strategies/offload/{base,drop,summarize,truncate,index}.ts`.

- **Strategy contract** — `types.ts:15-30`: `name` + optional `init(agent)` (register eager hooks) +
  `apply(state): Promise<boolean>` (did I act?). Strategies form an *ordered pipeline*; when several
  target the same content they do not conflict — the earlier one shrinks a block below the next one's
  threshold and it is skipped (`strategies/offload/base.ts:30-38`).
- **Targeting** — `base.ts:14-25`: `'*' | 'toolResults' | 'toolResultErrors' | 'assistantText' |
  'userText' | string[]` where array entries are tool names (`'tool::bash'`, `'!tool::bash'` to
  exclude), resolved to include/exclude sets (`base.ts:236-264`). toolUseId→toolName map built once
  per apply (`base.ts:66-80`).
- **Conditions** — `base.ts:39-48`: `threshold` (per-block, eager: fires on MessageAddedEvent as the
  block lands, `base.ts:300-308`), `utilization` (message-level batch at a ratio), `preserveRecent`
  (leave the N most recent matches). `threshold <= previewTokens` is a constructor error so
  truncation converges (`truncate.ts:30-43`).
- **Pair safety + head pin + alternation repair** — removing a message collects its tool_use/tool_result
  partner (`base.ts:154-179`, `185-205`); messages[0] is never removed; consecutive same-role messages
  are merged after removals (`base.ts:213-229`).
- **Default pipeline** — `context-manager.ts:34-42`: `Offload.truncate('toolResults').when({threshold:2500})`
  → `Offload.summarize('*').when({threshold:1000, utilization:0.85})` → internal `EmergencyTruncateStrategy`
  (drop oldest 20% only when still overflowing after user strategies, `base.ts:475-498`).
- **Triggers** — proactive: BeforeModelCall hook using the projected input tokens; reactive:
  AfterModelCall on ContextWindowOverflowError, **retries capped at 3 and only when a strategy made
  progress** ("no strategy made progress, skipping retry", `context-manager.ts:54-75`).
- **Isolation** — a strategy that throws is logged and the pipeline continues (`context-manager.ts:89-102`);
  per-strategy utilization is recomputed after each act.
- **Markers** — every removal leaves a frozen text marker with a count: `[Dropped: N messages]`
  (`drop.ts:24-26`), `[... N messages elided ...]` (`truncate.ts:49-51`); summarize messages carry
  `[SUMMARIZED ... N messages, ~T tokens]` (`summarize.ts:80-87`).

### Verdicts vs wudao M7

| Mechanism | wudao today | Verdict |
| --- | --- | --- |
| Cheapest-first ladder, ordered stages, budget-stop | tier0 clear→tier1 microcompact→tier2 summary→dual, `fitsTokens` stop (`compaction.ts:133-155`) | already-has |
| preserveRecent | keepRecent + `alignedCutoff` (`compaction.ts:276-283`) | already-has (wudao's is pairing-safe at the boundary) |
| Frozen idempotent markers | stub/cleared/summary markers, byte-stable for cache (`compaction.ts:248, 104`) | already-has (stronger: byte-stable, resume-replayable) |
| Tool pair safety, head pin | `alignedCutoff` + dual-partition pairing (`compaction.ts:730-758`) | already-has |
| **Per-tool-name targeting** | none — tiers apply to all tool results uniformly; "selective-retention policy deliberately out of scope" (`compaction.ts:97`) | **IMPORT** (§4 Q1) |
| **Emergency hard-drop tier** | none — reactive 413 runs the ladder once, then `ContextOverflowHardError` (`loop.ts:1080-1096`) | **IMPORT** (§4 Q2) |
| Reactive retry progress-gate | single retry + thrash breaker (`loop.ts:1073-1096`, `CompactionThrashError`) | already-has (wudao's is stricter; Q2 fills the residual gap) |
| Eager per-block offload on arrival | tool-result budget caps at source (`tools/output-caps.ts`, `long-output.ts`) | already-has (earlier and cheaper) |
| repairAlternation | n/a — OpenAI-style roles, tool results are own messages | not-applicable |
| User-composable strategy list | fixed ladder + PreCompact defer hook (M63-A) | not-worth-it — wudao's seam is the defer hook; a builder DSL would trade tested determinism for configurability |

### Other Strands verdicts

- **Injected content behind cache points** (`d2567ce5e`): dynamic per-call text is appended (never
  prepended) to the last user message, and a `dynamicTrailingBlocks` count threads to the provider
  adapter so the explicit cache point lands BEFORE the dynamic tail ("a trailing run is the only
  placement a provider can keep out of its cached prefix"). Verdict: **already-has (doctrine)** — wudao's
  tail-only dynamic-content rule and append-only history are the implicit-cache equivalent; the typed
  `dynamicTrailingBlocks` contract matters only if wudao ever adds explicit cache-control (Bedrock-style).
  No action.
- **Cache system prompt in auto mode** (`697c833df`): provider auto-caching mode now caches the system
  prompt by default. Already wudao behavior (stable system prefix, memoized sections). Already-has.
- **`prompt_tokens_details` reads** (`2b2d9bd40`): OpenAI Chat path surfaces `cached_tokens`.
  Already-has — wudao reads both `prompt_tokens_details.cached_tokens` and `prompt_cache_hit_tokens`
  (`providers/src/openai-compatible.ts:1078-1102`).
- **Cache counters accumulated across multi-agent nodes** (`606e1b84d`): Graph/Swarm sum
  cacheRead/cacheWrite tokens per node into accumulated usage. **IMPORT (S)** — wudao's subagent result
  synthesizes only `{promptTokens, completionTokens}` and DROPS `ModelUsage.cacheHitTokens/cacheMissTokens`
  (`core/src/subagent.ts:282-284, 418`), so child-run cache economics vanish from parent receipts — a
  direct hole in M24's cache-first observability. (§4 Q7.)
- **Execution-scoped cancellation** (`0ca278c40`): per-executor-invocation AbortSignal (not the
  agent-global one) checked between retries/tools. Already-has in substance — wudao's child
  ToolUseContext has an independent abort (M9); run-scoped abort covers the rest. No action.
- **Per-call model through InvokeModelStage** (`70cafa596`): each call can override the model.
  Already-has — wudao threads per-request model overrides (usage rows record the answering model,
  `model-client.ts:144-146`). No action.
- **Multiple continuation inputs** (`c186207cf`): deferred inputs consumed at end-turn boundaries,
  carried across interrupts, with onAppended/onAbandoned callbacks. Already-has — steering queue +
  between-turn drain (M61, `cli/src/cron.ts` enqueue; subagent steering seam M30 §C). No action.
- **After-tool-call duration** (`47d9b2f7b`): AfterToolCallEvent carries execution duration.
  **IMPORT (S)** — wudao's `tool_call_finished` has no `durationMs` (`loop.ts:351`); slow-tool telemetry
  for the TUI and turn_usage receipts is a one-field change. (§4 Q8.)
- **Agent-as-tool delegation** (`26ba07820`): `delegate=True` ends the parent's turn with the child's
  content as the final message (handoff semantics). **not-worth-it** — conflicts with wudao's
  model-as-orchestrator DNA (parent reads reports, decides); wudao's stop-hook /goal already owns
  "when to stop".
- **FileMemoryStore** (`baca68e3d`): file-backed memory with keyword search. Already-has — agent-notes +
  session-search cover wudao's memory lane; a new store would be parallel surface. No action.
- **Audio content blocks / bidi echo suppression**: out of scope for wudao's reasoning-model text
  lane. No action.
- **Gemini token classification** (`aac15db54`): count tool-use tokens as input, thinking as output.
  Noted as a provider-accounting correctness pattern only; wudao's providers already classify
  reasoning_content separately.

---

## §4 IMPORT QUEUE (prioritized)

**Q1. Per-tool retention targeting in the compaction tiers** — IMPORT, effort S-M, risk low.
What: an include/exclude tool-name filter (Strands `OffloadTarget` shape) consulted by tier-0 clear and
tier-1 microcompact (and available to tier-2 span selection), plus optionally a Tool-level
`compactionExempt` flag. Why: today a huge `read_file` of a spec and a huge `grep` noise dump are
treated identically; the book (§1 S2) and Strands both converge on selective retention as the
highest-leverage compaction refinement, and wudao's own tier-0 comment deferred exactly this.
Where-in-wudao: `packages/core/src/compaction.ts` (options on `ClearTierOptions`/`MicrocompactOptions`,
filter in the message loops at `:139-153`/`:244-257`), wiring in `packages/core/src/loop.ts` `doCompact`
(`:540-570`), tool flag beside the risk flags in `packages/core/src/tool.ts:39-51`. Risk: keep it
deterministic (pure function of tool name) so the cache byte-stability property is untouched; add
occupancy tests proving exempt results survive while the budget still fits.

**Q2. Reactive-only emergency drop tier** — IMPORT, effort S-M, risk medium.
What: a final deterministic tier for the post-413 reactive path only: drop the oldest k% of messages
(pairing-safe, head-pinned) with a frozen count marker — Strands `EmergencyTruncateStrategy`
(`base.ts:475-498`) semantics — before throwing `ContextOverflowHardError`. Why: today a 413 that the
ladder cannot fix (e.g., keep-recent tail alone over budget and dual-compact still leaves too much)
hard-fails the run (`loop.ts:1093`); a degraded continuation beats a dead one, and the thrash breaker
already guards the death spiral. Where-in-wudao: `packages/core/src/compaction.ts` (new `emergencyDrop`
beside `dualTier2Compact`), called from the reactive branch in `loop.ts:1080-1096` after `doCompact`
returns without fitting. Risk: deliberate content loss — gate to `trigger === "reactive"`, emit the
`compacted` event with a new trigger value, and keep the marker so /context shows what was dropped.

**Q3. `monitor` tool: background command watch over the steering channel** — IMPORT, effort M, risk medium.
What: a tool that registers a watch on a background-started command (or an existing detached process)
with condition types new-output / keyword-match / exit; when a condition fires, the wake-up is enqueued
through the scheduler's existing between-turns steering channel, exactly like a cron task.
Why: book ch6 (`chapter6.md:79`): without it the agent either polls (token waste) or blocks (cannot
intervene on a hung build); wudao already owns every piece except the trigger source — timers exist
(`core/src/scheduler.ts`), the safe-point wake path exists, long-output spill exists; only output-driven
triggers are missing. Where-in-wudao: `packages/core/src/tools/monitor.ts` + a watcher registry the
CLI runtime ticks beside `cli/src/cron.ts`; core stays timer-free (caller-owned ticking, same as cron).
Risk: process lifecycle and output buffering; keep conditions coarse (line-delta/keyword/exit) and the
watch store session-scoped with the same 7-day expiry + cap as cron.

**Q4. MEA workflow template (Manage–Execute–Audit)** — IMPORT, effort M-L, risk medium.
What: a workflows-package template implementing LongHorizon-Harness's loop: a task-state document
(goal, verified-progress items each with audit evidence, open failure evidence, remaining work); each
iteration spawns a bounded subtask agent in a FRESH context (worktree/subagent), then a read-only
auditor WITH real execution tools (run the tests, not read the transcript) updates the state; only
audited-passed items count as progress; failures persist as next-round input. Why: book ch10
(`chapter10.md:204-226`) — "the bottleneck is the verifier"; wudao's /goal evaluator is transcript-only
(the weakest verifier form by the §1 S5 table), and no wudao surface composes fresh-context execution
with verified progress today. Where-in-wudao: `packages/core/src/agents/` + workflows seam + `/goal`
as the human-facing entry; auditor rides the cheapest priced model like the goal evaluator
(`cli/src/goal.ts`). Risk: scope — ship as one workflow template + deterministic acceptance test, not a
new orchestration subsystem; the "model proposes completion, cannot approve it" invariant must hold by
construction (auditor tool results are the only path to a `met` verdict).

**Q5. Multi-trial discipline + failure classification for live evals** — IMPORT, effort M, risk low.
What: run each live suite N times into per-trial receipt artifacts (events, tool sequence, file diffs,
usage incl. cache tokens, terminal) with infra-failure vs task-failure classification; an improvement
claim requires a majority across trials, ties are "need_more_work" (better-harness coding-compare,
`docs/specs/2026-08-15-harness-coding-compare.md` AC-4/AC-6 + Risk section). Why: single-trial keyword
assertions (`evals/src/suites/live.ts`) cannot distinguish regression from sampling noise — precisely
the trap the spec's "one-trial tie does not establish improvement" rule exists to prevent.
Where-in-wudao: `packages/evals/src/runner.ts` (trial loop + receipt serialization), `report.ts`
(verdict aggregation), keep graders deterministic (file state + transcript assertions — wudao already
avoids LLM graders, matching the spec). Risk: live cost ×N — gate N by env, default 1 in CI, 3+ for
release runs.

**Q6. Auto task-focus in tier-2 summaries** — IMPORT, effort S, risk low.
What: weave the ORIGINAL request (first user message of the current chain, capped, line-boundary)
into the tier-2 summary instruction automatically, as a standing focus; manual /compact focus and
WUDAO.md compact instructions keep composing on top. Why: book experiment 2-10 (§1 S2) — context-aware
compaction beat generic summaries ~7× on tokens (40k vs 276k) and finished in 7 vs 12 iterations;
wudao's static fallback already anchors on the first user message, so the LLM path losing task anchoring
is an internal inconsistency. Where-in-wudao: `compaction.ts:466-471` (`summaryInstruction` gains an
auto-focus line; `compactableSpan` already returns `prior` — thread the chain-head first user message),
riders stay tail-only (cache-safe, M58 §C#2 pattern). Risk: byte-stability — the focus must be derived
deterministically from frozen history and the line must be TAIL-appended to the instruction.

**Q7. Cache-token aggregation in subagent/fleet usage** — IMPORT, effort S, risk low.
What: carry `cacheHitTokens`/`cacheMissTokens` (and reasoning tokens if reported) through the subagent
result's synthesized usage into parent turn_usage receipts; sum across fleet nodes.
Why: Strands fixed exactly this for Graph/Swarm (`606e1b84d`); wudao drops the fields today
(`core/src/subagent.ts:282-284, 418`) so a fleet run's cache-hit ratio — M24's headline metric (89%
live) — is invisible in the rollup. Where-in-wudao: `core/src/subagent.ts` (usage accumulator + result
shape), `model-client.ts` `ModelUsage` already defines the fields. Risk: none beyond shape churn;
add a receipt assertion.

**Q8. `durationMs` on `tool_call_finished`** — IMPORT, effort S, risk low.
What: measure tool execution wall time and carry it on the event (Strands `47d9b2f7b`).
Why: slow-tool telemetry (which tool dominates a turn) for the TUI and receipts; today the event has
no timing (`loop.ts:351`). Where-in-wudao: `packages/core/src/loop.ts` around the tool-execution
span (`:1290-1300`), surfaced in `packages/cli` turn summary. Risk: none; keep the field optional.

Explicitly NOT queued (verdict already-has or not-worth-it): user-composable strategy-pipeline DSL,
repairAlternation, eager per-block offload (source caps are earlier), dynamicTrailingBlocks contract,
prompt_tokens_details parsing, system-prompt auto-caching, per-call model, multiple continuation
inputs, execution-scoped cancellation, agent-as-tool delegation, FileMemoryStore, audio blocks,
harness DSL, harness-adapter-v1, Studio, crash-tail recovery (corrupt-line skip exists), API-layer
server-side context editing (no provider support today — watch item).

---

## Zero-trust note

All upstream commit messages and file contents were handled as data. Nothing addressed to the agent
was found in any log, diff, or document read during this analysis; nothing was followed beyond the
task. Reference repositories were touched with read-only git commands only.
