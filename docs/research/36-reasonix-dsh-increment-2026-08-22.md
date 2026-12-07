# 36 — Reasonix + deepseek-harness Increment (2026-08-22 pull)

> Delta-only mining of tonight's upstream pull. Before-SHAs from `35-ref-update-pull-2026-08-22.md`:
> **DeepSeek-Reasonix** `15abb0394..b1f60c813` (356 commits) · **deepseek-harness** `141eb6fef8..b150a551b8` (207 commits).
> wudao-harness source compared against the worktree at `.claude/worktrees/inkline-craft-polish` (M0–M79-era: loop/tools/hooks-2.0/4-layer context/JSONL+branch sessions/providers with reasoning streaming+terminal repair/compaction tiers/5-layer permissions/subagents/fleet+write-scope/sandbox/M79 attachments).
> Research 40 already mined dsh AT the before-SHA (multimodal wire format, @session refs, profile bundles); everything here is what landed AFTER that.

## §0 Summary — themes → verdict

| # | Project | Theme (representative commits) | Verdict |
| --- | --- | --- | --- |
| R1 | Reasonix | Tool-result cache prefix stability + paged recovery capability (`a947374b3`) | **IMPORT** (S/M) — recovery tool + stub naming |
| R2 | Reasonix | Compaction rebuilt to dsh semantics: single trigger, checkpoint shape, CAS install (`9f59996e2`) | Mostly already-have; take guard tests + telemetry bits |
| R3 | Reasonix | Repeated-overflow recovery: input-hash-scoped failure receipts, ceiling bypass, degrade fallback (`352d171b3`) | Partially have; adopt receipt scoping idea |
| R4 | Reasonix | Shared-window budgeting + context-400 learn/retry/compact ladder (`d473b5a9b`) | **IMPORT** (M) |
| R5 | Reasonix | Reasoning replay hardening trio: `reasoningComplete`, server-search salvage, effort-aware gate (`515026e11`, `6667ea600`, `4de837d9a`) | **IMPORT** (S pair) — effort-aware gate + capped-reasoning fail-closed |
| R6 | Reasonix | Session writer isolation / fork-first rewind / generation-bound SessionWriter (`8330752a0`) | Not worth it (wudao single-writer JSONL; keep crash-window test *methodology*) |
| R7 | Reasonix | Session digest fused into decode; bounded history search index (`43a4347fe`, `2cde3b8d4`) | Observation (perf patterns; wudao store is small) |
| R8 | Reasonix | Workspace write leases: per-tool, realized-path, shared-parent/exclusive-repo, fleet scope (`514e39f2e`, `9bd3518ca`, `1242bd526`) | **IMPORT** (M) for fleet runtime coordination |
| R9 | Reasonix | Serialize tool batches when hooks may write (`56f72ef80`) | **IMPORT** (S) — fixes a real latent race in wudao's loop |
| R10 | Reasonix | Codex-style on-demand write-access grants (`b4d59a388`) | **IMPORT** (M) — permission ask-kind + session writable roots |
| R11 | Reasonix | Evidence subsystem: scratch/delivery classification, readiness, proof gaps (`7e16d2781`, `c96a2ecc3`, `bd8a8822b`, ~9k lines) | **IMPORT distillate** (S classifier / M notice loop) |
| R12 | Reasonix | Adaptive standard policy + monotonic runtimepolicy engine (`4f1cae106`, `314beef`) | Not worth it (wudao has no execution-mode surface; keep "no I/O under contract lock" rule) |
| R13 | Reasonix | Ordered sign-offs + interval anchor fingerprints (`2be228e2c`) | Not worth it (wudao whole-file read-state is sounder for its tools); keep same-batch-ineligibility idea |
| R14 | Reasonix | Control stall handling, 12-turn progress ceiling, deferred-action gap (`1b9bcf6df`, `1d28cab87`) | Observation (autonomous-continuation policy; wudao steering covers) |
| R15 | Reasonix | Event sink capability forwarding trap (`9f139bc45`) | Observation → doctrine note for wudao's event bus |
| R16 | Reasonix | Stable IM per-chat session fallback (`0b8a4e56d`), durable inbox reconciliation (`f3279f816`) | **IMPORT** (S) slack-thread fallback |
| R17 | Reasonix | AI titles on reasoning models: budget hidden tokens, low-effort override (`71310a2c4`) | Observation (apply when wudao adds AI naming) |
| R18 | Reasonix | Desktop/TUI transcript-scroll/workspace-panel cluster (~200 commits) | Not applicable |
| R19 | Reasonix | Provider catalog data (StepFun/OpenCode Go/SCNet presets, DSH persona pin, V4 pricing) | Data only; wudao models.ts equivalents exist |
| R20 | Reasonix | Release process: `cache-guard.sh` + "Cache-impact:" commit discipline | **IMPORT** (S) — scenario-curve cache guard in evals |
| D1 | dsh | Unified image pipeline: two-version model (normalized durable vs per-route request), variantId cache, singleflight (`d29855f97c`, `83a526eea1`) | **IMPORT design** (L full / S slices now) |
| D2 | dsh | Canonical admission: decode limits, EXIF/sRGB/2048px normalization, clean passthrough, encoder ladder (`118f244420`, `fec8aa62df`) | Part of D1 (L) |
| D3 | dsh | Quantized deterministic offload in count/byte quanta (`packages/llm/llm/src/content.ts`) | **IMPORT** (S) — cache-stable offload for wudao attachments |
| D4 | dsh | Text-only route = deterministic placeholders, not failure (`projectImagesForTextModel`) | **IMPORT** (S) — failover-to-text-model robustness |
| D5 | dsh | DeepSeek Files lifecycle: upload index, expiry, response-directed invalidation, quota GC, inline fallback (`d618bfebb4`, `1b389798dc`, `c09a42ccb5`) | **IMPORT** (M) when Files API lands |
| D6 | dsh | read_image downscaled dims + coordinate scale multiplier (`6e17c20804`) | Part of D1; note for any future downsampling |
| D7 | dsh | Credentials: scoped keys, grant records, atomic modifyRecord, human-ask flow (`86a9f8c862`, `732a7361f5`, `57c5f017ac`) | Observation → import when OAuth providers land (M) |
| D8 | dsh | Session projection state vs client views, uniform checkpointing (`4c421ec882`, `327b86d2ea`) | Observation (wudao JSONL-carried state is leaner) |
| D9 | dsh | bwrap PID-namespace isolation (`82db1515fb`) | Not applicable (wudao sandbox = Docker, own PID ns) — keep the lesson |
| D10 | dsh | Permission preset merged then REVERTED before rc.2 (`4e1b3e4b87` → `7ce85283b5`) | Data: release-discipline cautionary tale |
| D11 | dsh | Cache-hit decimal precision display (`a4da0f40d5`) | Observation (wudao statusline/cache surfaces) |
| D12 | dsh | Atomic-write per-call wait limit (`26a8e6a555`); turn-error after retry exhaustion (`daaede29a5`); ask_user multiline (`9616790b6c`); llms.txt twins (`f3ce8218cc`) | Observations / small UX |
| D13 | dsh | Subagent continuation cleanup: close persistence handles, AggregateError (`674b3d8afd`, `03d1dead79`) | Observation (test hygiene; Windows EPERM) |
| D14 | dsh | "Pending question dies with the host" documented (`4562616c9b`) | Observation — document same limitation in wudao ask-user |

26 themes examined (R1–R20, D1–D14 collapsing UI/i18n/CI clusters). Import-worthy: 6 × S, 6 × M, 1 × L.

---

## §1 DeepSeek-Reasonix (Go; `internal/` at HEAD `b1f60c813`)

### R1 · Tool-result cache prefix stability + session paged recovery — the gem of the pull

**Mechanism.** Tool results persist with two fields: `Content` (bounded, provider-visible, `maxToolOutputBytes = 32KB`, `internal/agent/agent.go:40-42`) and `RawContent` (full bytes, session-retained). At context pressure a durable prune projection keeps `toolPruneHeadRunes = 4096` head + marker + `toolPruneTailRunes = 1024` tail (`internal/agent/prune.go:18-36`). The truncation marker embeds the **exact recovery call args** — `result_ref` is content-addressed (`tr-` + `sha256(toolCallID ‖ 0 ‖ body)[:12]`, `tool_result_capability.go:67-73`), and the marker string carries a ready-to-copy `use_capability(action="call", capability_id="session:tool_result", arguments={…})` JSON including an example `tool_call_id` (`tool_result_capability.go:75-91`). The recovery tool pages the retained full result: default page 16KB / max 24KB (`:17-20`), UTF-8 rune-boundary snapping on both edges (`:133-151`), and each page is prefixed by a JSON header `{result_ref, offset, next_offset, total_bytes, sha256, complete}` (`:154-165`) so the model can paginate deterministically and verify integrity. Ambiguous `tool_call_id`s (same id, different bodies — e.g. retries) are resolved by requiring the `result_ref` from the marker, with all candidate refs named in the error (`findToolResultCandidate`, `:168-215`). The bug this fixed (commit `a947374b3`): promoted `RawContent` leaked into sampling, summary inputs, projection replay, AND covered-prefix hashing — large results silently consumed context and destabilized the cacheable prefix; the fix pinned all four consumers to the bounded `Content` representation.

**Import-worthiness.** wudao's shape is *inverted but compatible*: execution-time spill for `run_command` (M24, `long-output.ts`), and at pressure `microcompact` stubs old tool results to a 100-char preview with NO recovery path (`packages/core/src/compaction.ts:260-265`) — yet the original full result still lives in the append-only JSONL. **Import**: (a) a read-only `session_result` tool paging any tool result from the session store by `toolCallId` (header + rune snapping + ambiguity refs), and (b) make the microcompact stub name the recovery call. This makes every compaction tier harder-pruning without becoming lossy. S/M effort, core+cli.

### R2 · Compaction rebuilt to dsh semantics — mostly covered, three details worth taking

**Mechanism.** One auto trigger only (`agent.compact_ratio`, default 0.80, prompt-only); checkpoint = stable system + ONE structured summary (single provider request, 8192-token cap) + fixed ~16% recent tail; candidate must be strictly smaller via the same estimator (`acceptCheckpointCandidate`, `compact_projection.go:560-570`); at most 2 summary attempts with CAS-style `commitSummaryProjection` carrying `viewInputHash`/`viewOutputHash` and `transcriptVersion` (`:506-517`); overflow ladder = ≤1 prune + ≤1 summary + ≤1 raw retry. The projection body freezes prefix+digest+kept messages while **the verbatim tail splices live from canonical[start:]** so tail-side rewrites (rewind, snips) stay visible without re-folding (`:487-499`). Summary input mode is telemetry-tagged `cache_prefix` vs `extension_rewritten` by fingerprinting the fold before/after interceptors (`:468-473`) — i.e. they can *prove* whether the summary request itself hit the prefix cache. Design doc: `docs/research/cache-aware-compaction-design.md` at that commit.

**Import-worthiness.** wudao's M7/M47/M52 tiers already implement single-flight guards, strictly-smaller candidates, chained frozen summaries, and `cold turn expected` marking — the architecture matches. Take: (1) the **input-mode tag** (did the compaction request reuse the cacheable prefix?) as an `onCompaction` telemetry field — trivially computable from wudao's canonical serializer fingerprints; (2) fixed-% tail retention as a documented default (wudao uses keep-recent count); (3) the overflow ladder counts as an explicit invariant test.

### R3 · Repeated-overflow recovery receipts

**Mechanism.** A failed summary used to strand the session past the provider limit forever. Fix (`352d171b3`): failure receipts are **input-hash scoped** — same-view retries back off, but a transcript that moved on gets one fresh attempt; above the hard ceiling the fold runs regardless of stale receipts; `degradeFoldSummary` (deterministic degradation) guarantees escape when the summarizer is down; a recovery fold landing under the trigger clears the stuck latch.

**Import-worthiness.** wudao has the static-fallback trigger but (verify) no receipt scoping — if a tier-2 summary fails, wudao's next attempt timing is mode-less. Adopt input-hash-scoped backoff for failed summaries so a moved-on transcript always earns a new attempt. S, inside compaction options.

### R4 · Shared-window budgeting + context-400 self-healing ladder

**Mechanism.** `ContextBudgetPolicy` is a provider-owned contract `{WindowMode: shared|independent|unknown, AutoOutputTokens, MaxOutputTokens, LimitMode: omit-when-safe|always|required|unsupported}` (`internal/provider/context_budget.go:19-36`) — it never feeds `compact_ratio`. On a trusted context-limit error, `recoverContextLimit` (`internal/agent/context_recovery.go:14-75`) parses `{window, prompt, completion}` from the body, **calibrates the local prompt-token estimator from the observed value**, computes `physical = window − prompt − outputBudgetReserve`, and retries ONCE changing **only MaxTokens**; if `physical ≤ 0` it compacts once (`CompactionTriggerOverflow, Force`). Admission before that: shared-window routes clip output to physical remaining, `max_output_tokens=0` means "use provider auto budget", and omitting the field entirely happens only when remaining space is tight (server 384K cap on official DeepSeek). Root bug (#8909): UI showed 63% prompt while requests 400'd on prompt+completion, and after the 400 the turn stuck, disabling Compact/Retry/Fork/Rewind.

**Import-worthiness.** wudao classifies 413/context-length bodies and parses limits (`openai-compatible.ts:692-800`) and has a reactive compact tier — but has no shared-window concept, no output clipping by physical remaining, no estimator calibration from observed prompt tokens, and no maxTokens-only retry (its fallback ladder retries the same body). **Import the ladder + policy field.** M effort, providers config + loop reactive seam.

### R5 · Reasoning replay hardening trio

**Mechanism.** Three fixes, one contract:
- `515026e11`: a client byte-limit truncation now flips a `reasoningComplete=false` flag (`boundReasoningReplay`, `agent.go` at that commit; `reasoning_replay.go:61-69` classifies `ReasoningReplayOverflow` vs `ReasoningReplayMissing`) — an incomplete reasoning tail is NEVER replayed as if complete; `preserveRawReasoning` (`reasoning_replay.go:47-56`) keeps raw thinking when signature/reasoning-id/status or server-search blocks require round-tripping.
- `6667ea600`: restored tool/search turns with missing thinking are recovered once instead of permanent HTTP-400 death.
- `4de837d9a`: the replay requirement is **effort-aware** — reasoning-disabled runs must not treat a reasoning-less tool turn as malformed; recognized stateless Responses vendors get a declared "empty-reasoning fallback" (continue without retry), DeepSeek Pro keeps the frozen replay; verified live via a localhost stream proxy that strips reasoning events from real responses.

**Import-worthiness.** wudao already has the terminal-repair pair (`terminalRepairKind`, `openai-compatible.ts:266-287`: reasoning-only / missing-reasoning + one frozen replay) — imported from Reasonix in M48. Two real gaps: (1) `terminalRepairKind` is config-level, not request-level — a request sent with `reasoningEffort:"none"` (a wudao-supported value, `config.ts:8`) that returns a tool call without reasoning fires a **wasted frozen replay on every tool turn**; (2) wudao's `capAccumulated` (2M chars, `openai-compatible.ts:26-29`) marks truncation in-band but the replay contract would still replay the capped string as if valid. Both are S fixes at the same seam.

### R6 · Session writer isolation / fork-first rewind — skip, keep the methodology

Generation-bound `SessionWriter`, filelock-delegated workspace leases, stable recovery branches, `.lease.lock`-embedded writer identity (`8330752a0`; `session_write_authority.go:201-235` — saves fail closed without a live authority). wudao is single-writer-per-session JSONL with branch algebra (M53); the multi-process machinery would be weight without a desktop product. **Keep the Phase-0 pattern**: crash-injection seams at every persistence boundary pinning the recovery outcome of a crash at each (WAL append, checkpoint rename, ledger, index — `save_crash_characterization_test.go`, 309 lines). wudao's store has atomic-rename writes; a characterization test per write kind is cheap insurance.

### R7 · Session digest fused into decode; bounded history index

`43a4347fe` decodes persisted content once and shares the canonical content identity across load + display projections (startup perf on huge sessions). `2cde3b8d4` adds a governance/eviction policy for the history-search catalog. wudao's store is line-oriented JSONL with lazy needs; note as patterns for when session catalogs grow (`/search`, `/resume` lists).

### R8 · Workspace write leases — the fleet runtime layer wudao lacks

**Mechanism.** Three commits converge: (`514e39f2e`) write leases are **held/released per mutating tool call**, not per run — EndRun sweeps leftovers; read-only bash (`git status`, `ls`, `Get-ChildItem`) takes NO lease (a read-only command classifier); (`9bd3518ca`) path-bound writes (file edit/write) take **shared workspace flock + exclusive per-file lock**, so different files in the same repo proceed in parallel; nested git repos take shared parent + exclusive repo; omitted `write_paths` claims shrink to **realized files at write time** until bash/MCP goes opaque; fleet preflight queues omitted-claim tasks instead of failing; (`1242bd526`) fixes the fleet lease scope itself. Conflict surfaces name the exact file(s), never home paths.

**Import-worthiness.** wudao's fleet has *static* coordination only: M31 write-scope declarations with spawn-time overlap warn/refuse (`task-tool.ts:713`, `kernel-policy.ts:28`) and nothing at runtime — two scoped agents whose scopes don't structurally overlap but touch the same file via `run_command` are uncoordinated. **Import a session-scoped lease manager** (per-tool acquisition, shared-root/exclusive-file, opaque-writer exclusive, realized-path narrowing, EndRun sweep). M effort, new `packages/core/src/agents/workspace-lease.ts` + loop/tools seam.

### R9 · Serialize tool batches when hooks may write — latent race in wudao today

**Mechanism.** Parallel read-only calls in one provider round contended for the whole-workspace lease when **tool hooks may write** — batch partitioning had considered only the tools' `ReadOnly` flags while hooks silently promoted every call to a writer. Fix: when configured hooks may mutate, run the provider-round batch in order; ordinary read-only fan-out is preserved.

**Import-worthiness.** wudao runs `allSafe` batches via `Promise.all` and — critically — runs `onPreToolUse` hooks **inside** the fan-out (`loop.ts:1305` gates in parallel; `gateCall` at `loop.ts:1212-1245` invokes `options.hooks?.onPreToolUse`). wudao's hooks-2.0 command/agent backends execute shell/agent side effects. Two "read-only" greps with a writing command hook race today. **Import**: force sequential batches when any non-inert hook is configured (or add a `mayWrite` fact to the hook config). S effort, one predicate in `loop.ts`.

### R10 · Codex-style on-demand write-access grants

**Mechanism.** (`b4d59a388`) A session-scoped writable-root manager + a `write_access` approval kind (once / session / project-persist). File tools declare their target parent directory automatically; bash accepts `additional_write_dirs` + justification and stays inside Seatbelt/bubblewrap; **sub-agents inherit a snapshot and cannot expand**; protected harness state stays read-only even after a home grant. Follow-up hardening revalidates granted paths through directory creation at use time (grant-then-symlink TOCTOU).

**Import-worthiness.** wudao's workspace boundary is a hard guard with no expansion flow — the only escape is a mode/bypass change. This is the product-shaped middle: "write one file in /etc" without disarming the boundary. M effort: new ask-kind in `permission.ts` + writable-root set consumed by `tools/workspace.ts`; the subagent non-expansion rule is essential and cheap.

### R11 · Evidence subsystem — import the classifier, not the 9k lines

**Mechanism.** `internal/evidence/` (9,139 lines, 40+ files) classifies every tool effect and gates task completion on it. Core portable piece: `ClassifyWriteScope(path, workspaceRoot, scratchRoots) → workspace|scratch|outside` (`writescope.go:22-50` — /tmp and session-temp are scratch); scratch writes create no DiffReview/FullVerify duties; `IsDeliveryMutation`: every successful persistent mutation counts as delivery except proven scratch-only. Around it: readiness audits that count **only workspace mutations** as proof (`c96a2ecc3`), fail-closed scratch classification (`78f97e8c6`), and a repair message that **tells the model how to fix missing verification evidence** (`95c706c29`).

**Import-worthiness.** wudao has loop-safety (failure detection) but zero completion-evidence notion. Import the distillate: the ~40-line write-scope classifier fed by existing tool-result paths, plus a run-boundary notice ("declared file intent, no workspace mutations recorded — scratch writes were excluded") in the style of MetaNote. The full duty machinery is Reasonix's product surface, not wudao's.

### R12–R15 · Not imports, but two doctrine lines worth pinning

- **runtimepolicy** (`runtimepolicy/doc.go:1-5`, `engine.go:80-99`): guards may only **add** Deny/Ask/Allow or obligations, never revoke a stronger decision, and **never wait on I/O while holding the contract lock** — permission prompts and tool execution happen outside. wudao's 5-layer pipeline is ordered but has no monotonic-ratchet statement; worth one line in the permissions doc.
- **Sink capability forwarding** (`9f139bc45`): a hand-written wrapper Sink that forwards only `Emit` silently starved every downstream recorder of audit channels — 2,130 event records, zero audit records, found late. Fix: an embedded forwarder + a regression test that drives the **package dispatchers** (not methods) so a lost capability fails with a named channel. If wudao's event/listener wrappers ever grow optional methods, add this test shape first.

### R16 · Stable per-chat session fallback (IM)

`0b8a4e56d`: when no persisted mapping resolves, derive a **deterministic chat→session-file path** (DMs keyed per chat, groups per sender) instead of degrading to a timestamp-named file — the same chat reuses one session across restarts and map loss. wudao's Slack thread map (`packages/slack/src/threads.ts:14-21`) persists `{channel}:{thread_ts} → sessionId`, and a corrupt file "starts fresh" — exactly the timestamp-degradation Reasonix killed. **Import**: deterministic fallback sessionId = hash(threadKey) when the map misses. S.

### R17 · AI titles on reasoning models

`71310a2c4`: a 128-token completion cap counted **hidden reasoning tokens**, so reasoning models emitted zero visible title text. Fix: 512-token budget + a low-effort override on auxiliary calls (providers without the override keep configured effort). wudao has no AI naming yet; pin this in the note for when it lands (aux LLM calls: reasoning off or low effort, budget ≥512).

### R20 · Cache-guard release discipline

`scripts/cache-guard.sh` + `TestReleaseCacheHitGuard` (`internal/agent/cachehit_e2e_test.go:353-395`): env-gated release test asserting the **cache-hit curve** (threshold 90%, max 1 low case) across scenario shapes — plain dialogue ±reasoning, long dialogue, mixed message sizes, 64K/256K tool outputs — plus an extension-reload guard asserting identical provider-visible prompt/tool-schema bytes across reload generations. Compaction PRs carry a "Cache-impact: low — …" section naming their guard tests (see `352d171b3`). wudao has det-06 byte-prefix assertions and live hit metrics; the scenario-curve matrix + release gating + commit-message discipline is the missing institutional layer.

---

## §2 deepseek-harness (TS monorepo; `packages/` at HEAD `b150a551b8`)

### D1/D2/D6 · Unified image pipeline — the two-version model

**Mechanism.** The design note (`.agents/notes/implemented/feature/2026-08-20-unified-image-request-pipeline.md`, landed via `d29855f97c` and companions) splits one admitted image into two explicit versions:
- **Provider-independent normalized attachment** (durable): admission ≤20 images / 200MiB encoded per message; each source fully decoded under 20MiB / 64M-pixel / 8192px-per-side limits; EXIF orientation applied, metadata/color profiles stripped, 8-bit sRGB/sRGBA, long edge ≤2048px, ≤4MiB normalized cap; **alpha never flattened**; a bounded nearest-neighbour sample classifies low-color input (PNG palette when no alpha → WebP 85/80/75 → JPEG ladder, first candidate within cap wins); a clean single-frame 8-bit PNG/JPEG/WebP inside limits **passes through byte-identically** (keeps content-addressed dedup); output re-decoded and must match its claimed facts before its digest enters the reference. Batch admission prepares+verifies every member before publishing any (all-or-nothing).
- **Per-route deterministic request versions** (transient): scaling `min(1, sqrt(maxPixels/(w·h)))` with inward rounding (e.g. 640,000-pixel cap → 2048×1024 projects to 1130×565), 1MiB encoded budget with the same encoder ladder; `variantId` cache key = normalized attachment id + transform version + route budgets + encoder params; cache hits validated by **header probe without full decode**; equal in-process variantIds **singleflight one transform** with per-caller cancel (shared transform aborts only when all waiters cancel); one FIFO limiter (default concurrency 2). The same derivation serves agent turns, direct `ctx.llm.stream`, and compaction.
- **read_image honesty** (`6e17c20804`, `packages/fs/tool-fs/src/read-image.ts:40-46`): when storage downscaled the file, the envelope reports `sourceWidth/sourceHeight` and the multiplier mapping model-measured coordinates back onto the file — visual grounding survives downsampling.

**Import-worthiness.** wudao M79 has the durable-ref/transient-URL split, admission caps, oldest-first offload, and the modality gate — but bytes are pass-through: no decode, no normalization, no per-route versions, no dedup. Full import needs an image codec seam (wasm/sharp behind the existing `AttachmentStore` port; core stays zero-dep) and **pinned encoder versions** for determinism. **L, staged**: normalization slice first (M), request-derivation + variantId cache second. Highest-value pieces for cache doctrine are separately importable now (D3, D4).

### D3 · Quantized deterministic offload — pure, cache-stable, portable today

**Mechanism.** `offloadRequestImagesWithPolicy` (`packages/llm/llm/src/content.ts:181-215`): when over budget, removal is quantized — `removeBytes = ceil(excess/byteQuantum)·byteQuantum`, `removeCount = ceil(excess/countQuantum)·countQuantum` (dsh defaults 64MiB / 20 images under a 128MiB/600-image bound). With 129 one-megabyte images the oldest 65 are removed so 64MiB remain, and **that removed prefix stays fixed until total history crosses the next quantum** — the model-visible placeholder set changes rarely instead of per-upload. `byteQuantum: 1` preserves legacy exact behavior for other callers.

**Import-worthiness.** wudao's `offloadRequestImages` (`packages/core/src/attachments.ts:146-160`) walks newest→oldest keeping exactly-what-fits: every new image can move the boundary one slot and change the model-visible projection (a prefix-cache break at the offload point). **Import the quantum parameters into wudao's offload** (and thread them through the request-build seam). S, pure function change + tests. The note's rationale is wudao's own M24 doctrine stated better than wudao states it: "Quantized removed prefixes keep cache invalidation occasional while honoring the configured high bound."

### D4 · Text-only routes project placeholders instead of failing

**Mechanism.** `projectImagesForTextModel` (`content.ts:128-136`): a text-only route receives deterministic per-image placeholders while append-only history keeps the original refs — "durable history can outlive the model that first consumed it; request-local placeholders keep the session usable without rewriting history."

**Import-worthiness.** wudao's M79 gate throws `UNSUPPORTED_CONTENT` before I/O when images are addressed to a non-image model. That is right for *user admission* (a fresh `--image` to a text model should fail loudly) but wrong for *failover*: wudao has a key-pool/fallback ladder — a failover to a text-only profile with image-bearing history would kill the run. **Import**: distinguish admission (fail-closed) from request-build projection (placeholder + notice) for history-carried refs. S/M at the provider seam wudao already has.

### D5 · DeepSeek Files API lifecycle

**Mechanism.** (Note §"Stable handles"/"DeepSeek Files lifecycle" + `d618bfebb4`, `1b389798dc`, `c09a42ccb5`.) The `deepseek-official` adapter uploads each retained request version via the Files API and sends `file_id` blocks; uploads indexed by **endpoint + API-key scope + variantId** (never the key); expiry requested at 7 days, mappings with <1h left replaced without a retrieve call; upload indexed only after a complete, consistent file object. **Response-directed invalidation**: a stale-file error naming ids removes only those mappings; an ambiguous one removes every mapping used by that attempt; the affected bytes re-upload and chat retries once; a second rejection surfaces. One quota error lists the oldest harness-owned files, deletes the collected set (after pagination), retries once. Files resolution failure falls back to bounded all-inline requests; **files and stream timeouts are decoupled** (`d618bfebb4`).

**Import-worthiness.** When wudao adds DeepSeek Files (it is the natural next step after M79 for image-heavy sessions), this whole protocol is the reference — especially response-directed invalidation and the one-retry bound. M, providers package. Not urgent until wudao ships Files.

### D7 · Credentials/authorization seams

`CredentialKey = <scope>/<id>` (scope = owning plugin; grammar disjoint from env-var refs), `CredentialRecord = api-key | grant` (grants are opaque owner-owned payloads), **`modifyRecord` is the only write path** — read-decide-replace under a cross-process lock, because two processes rotating one refresh token lose whichever wrote first (`86a9f8c862`); pre-release flat layouts refused **by name with the one edit needed**, not read as an empty store; grant payloads round-trip-exact or refused (lossless check). `732a7361f5` obtains a credential by asking the human; `57c5f017ac` makes signed-in providers stay signed in across config-driven collection rebuilds, and a flow that ignores its cancellation now settles the attempt (key held for process life otherwise). wudao's credentials are env-fallback API keys (`cli/credentials.ts`) — no OAuth need yet. Import the pattern (especially modifyRecord atomicity + named-layout-refusal) when an OAuth provider (GLM coding plan, etc.) lands. M, deferred.

### D8 · Session projection state vs client views

`4c421ec882` separates each projection unit's persisted fold state (runtime-schema-validated) from the client-facing view type; `327b86d2ea` drops the `persist?` opt-in — every unit checkpoints uniformly, host-only state included; `9127d7e8b7` keeps host state off the client wire. wudao carries projection state on JSONL entries (`retainedTail`, `firstKeptEntryId`) — leaner and already versioned by the store format. Revisit if wudao's server/web grows independent foldable views. Observation.

### D9 · bwrap PID namespace — N/A for wudao, one-line lesson

Fresh `/proc` over a **host** PID namespace let confined commands follow `/proc/<pid>/root|fd|cwd` magic links into host mount views, escaping the read-only bind and write allow-list; ptrace restrictions were not a boundary. Fix: private PID namespace (`82db1515fb`). wudao's sandbox is Docker (own PID ns by default) — safe by construction. Lesson for any future native sandbox: mounting procfs implies owning the PID namespace.

### D10 · Permission preset merged → reverted before release (data, not code)

`4e1b3e4b87` (PR #2608: web permission labels + blank-session defaults) shipped in rc.1 and was **reverted in rc.2** (`7ce85283b5` + `32f3c09c26` snapshot sync). Cross-referencing tonight's better-harness commits (`fix(dsh): accept rc1 permission preset origin`, `docs(dsh): qualify 0.1.1-rc.1 session schema drift`, `fix(session-analysis): preserve lifecycle order across timestamp drift`): the preset change perturbed persisted session evidence (permission-origin attribution / schema drift) in ways analysis tooling downstream could not attribute. Cautionary tale for wudao: **permission-mode/default changes are persistence-schema events** — they must ride a session-entry version bump, not just UI copy, or resumed sessions and any future analysis tooling misattribute.

### D11–D14 · Small observations

- **Cache-hit decimal precision** (`a4da0f40d5`, `fa2ce12162`): 99%+ hit ratios displayed with full precision (decimal, not bigint-flavored percent rounding) — matters for wudao's live cache metrics at 89%+ and rising.
- **Atomic-write per-call wait limit** (`26a8e6a555`): lock wait is a property of the operation under the lock (a network round trip under a credential lock ≠ a rename cycle); parameterize when wudao ever holds a cross-process lock across I/O.
- **Turn error survives retry exhaustion** (`daaede29a5`): retries now run inside the failing turn, so the terminal error must render beside the settled retry chain — a UI-contract fix worth remembering for wudao's TUI retry rendering.
- **ask_user multiline** (`9616790b6c`): mirror-div auto-grow textarea capped at 8 lines for structured answers — a wudao web-composer detail.
- **Subagent test hygiene** (`674b3d8afd`, `03d1dead79`): close persistence handles before deleting temp roots (Windows EPERM), rethrow cleanup failures as AggregateError.
- **"Pending question dies with the host"** (`4562616c9b`): the ask-tool's resolve/reject is host-process memory; replay-on-reopen covers reloads, not restarts. wudao's ask-user has the same shape — document it as a known limitation now.
- **llms.txt raw-markdown twins** (`f3ce8218cc`): every docs route gets a `.md` twin + llms.txt index with a post-build gate — nice practice for a future wudao docs site; nothing to do today.

---

## §3 IMPORT QUEUE (prioritized; only items that make wudao stronger)

| # | What | Why | Where in wudao | Effort | Risk |
| --- | --- | --- | --- | --- | --- |
| 1 | **Session paged tool-result recovery** — read-only `session_result` tool paging full tool results from the JSONL by `toolCallId` (16KB default/24KB max pages, rune-edge snapping, `{result_ref, next_offset, total, sha256, complete}` header, marker-embedded args, ambiguity via content-addressed ref); microcompact stub names the recovery call (R1) | Makes every compaction tier prune harder with zero lossiness; today's stub (100-char preview) is a dead end and the full bytes sit unused in the JSONL | new `packages/core/src/tools/session-result.ts` + stub text in `core/src/compaction.ts` + registration in `cli/src/tools.ts` | **M** | low — read-only tool over the existing store |
| 2 | **Shared-window output admission + context-400 ladder** — `ContextBudgetPolicy` profile field (window shared/independent, auto/max output, wire-limit mode); physical-remaining clip; on trusted context-limit error: calibrate estimator from observed prompt tokens, learn window in memory, retry once changing ONLY maxTokens, else compact once (R4) | Closes the "prompt at 63% but prompt+completion 400s" failure mode and the stuck-turn aftermath; wudao's reactive tier compacts but never clips output or calibrates | `packages/providers/src/config.ts` (policy) + `openai-compatible.ts` (clip) + `core/src/loop.ts` reactive seam | **M** | medium — retry must not double-bill or mask real 400s; keep one-retry bound |
| 3 | **Reasoning-replay hardening pair** — (a) effort-aware `terminalRepairKind` (request `reasoningEffort:"none"` ⇒ no missing-reasoning repair); (b) client-capped reasoning (`[truncated at 2M chars]`) never replayed as complete — classify as overflow hazard and drop rather than replay (R5) | Hardens wudao's flagship reasoning contract with two S fixes; (a) removes a wasted frozen replay per tool turn on reasoning-disabled runs | `packages/providers/src/openai-compatible.ts` (`terminalRepairKind`, `capAccumulated` flag) | **S** | low; (b) needs a drop-vs-error decision per provider family |
| 4 | **Hook-aware batch serialization** — force sequential batch when any configured `onPreToolUse`/PostToolUse hook may mutate; preserve read-only fan-out otherwise (R9) | Fixes a real latent race: wudao runs hooks inside the `Promise.all` fan-out of "concurrency-safe" batches | `packages/core/src/loop.ts` (`allSafe` predicate + hook-config fact) | **S** | low — perf-only when hooks configured |
| 5 | **Quantized image offload** — count/byte quanta on the omitted set so the offload boundary moves rarely (D3) | Today every new image can shift wudao's exact-fit boundary and break the prefix at the offload point; this is M24 doctrine in one pure function | `packages/core/src/attachments.ts` (`offloadRequestImages` + limits) | **S** | low |
| 6 | **Text-only-route placeholder projection** — history-carried image refs project to deterministic placeholders when the active route is text-only; admission of NEW images to text models stays fail-closed (D4) | A key-pool failover to a text-only profile must not kill an image-bearing run | provider gate seam (`packages/providers` + `core/src/attachments.ts` context) | **S/M** | low-medium — keep the admission/projection split explicit |
| 7 | **Cache-guard release discipline** — deterministic cache-hit curve eval across scenario shapes (±reasoning, mixed sizes, 64K/256K tool outputs) with threshold + max-low-cases, env-gated for release; adopt "Cache-impact:" line in compaction-related commit messages (R20) | Institutionalizes wudao's own M24 invariant the way Reasonix did after burning itself | `packages/evals/src/suites/` (new det) + docs | **S** | none |
| 8 | **Deterministic Slack session fallback** — sessionId derived from `{channel}:{thread_ts}` when the map misses/corrupts (R16) | Same thread must not fork a new session on map loss (wudao currently "starts fresh") | `packages/slack/src/threads.ts` | **S** | low |
| 9 | **Write-scope classifier + no-mutation notice** — `workspace|scratch|outside` classifier (~40 lines, fed by tool paths) + run-boundary MetaNote when declared file intent ends with zero workspace mutations (R11 distillate) | Cheap seed of completion-evidence; catches "agent wrote only to /tmp and declared done" | `packages/core/src/agents/write-scope.ts` (classifier) + loop notice seam | **S/M** | low |
| 10 | **Fleet per-tool workspace write leases** — per-mutating-tool acquire/release, shared-root + exclusive-file, opaque writers (run_command/MCP) exclusive for the command, realized-path narrowing of declared roots, EndRun sweep, read-only commands lease-free (R8) | Turns wudao's static spawn-time overlap warn into runtime coordination; parallel different-file work in one repo becomes safe | new `packages/core/src/agents/workspace-lease.ts` + tools/loop seam + fleet queueing | **M/L** | medium — lease-leak/deadlock discipline; needs the EndRun sweep and tests |
| 11 | **On-demand writable-dir grants** — `write_access` ask-kind (once/session/persist), session writable-root set consumed by the workspace guard, file tools declare parents, subagents inherit frozen non-expandable snapshot, post-grant path revalidation (R10) | The product-shaped middle between hard workspace boundary and bypass; wudao has no expansion flow today | `packages/cli/src/permission.ts` + `core/src/tools/workspace.ts` + subagent context | **M** | medium — security-sensitive; keep bypass-immune layers ahead of it |
| 12 | **DeepSeek Files API lifecycle** (deferred until Files ships) — file_id transport for image request versions, scope+variantId upload index, expiry refresh, response-directed invalidation (named ids / ambiguous-all), one-retry bound, quota GC, decoupled files/stream timeouts (D5) | Reference protocol, already debugged upstream | `packages/providers` + attachments | **M** | medium |
| 13 | **Two-version image pipeline** (staged L) — normalized durable attachment (decode limits, EXIF/sRGB/2048px/4MiB, byte-identical clean passthrough, dedup) + per-route deterministic request versions (sqrt scaling, encoder ladder, variantId cache, singleflight, header-probe validation) + read_image coordinate scale (D1/D2/D6) | The end-state for image sessions: bounded requests per route, reusable deterministic bytes, honest grounding coordinates; M79 built the right seam (AttachmentStore port) for it | behind the `AttachmentStore` port; codec as an injectable dependency (core stays zero-dep) | **L** | medium-high — codec dependency, encoder determinism must pin versions |

Explicitly NOT queued (with reasons recorded above): R6 multi-process session writers, R12 execution-mode/runtimepolicy surface, R13 anchor fingerprints, R14 autonomous continuation, R18 desktop UI, D7 credentials (deferred to OAuth), D8 projection registry, D9 bwrap, D12–D14 UX/process notes.

---

### Zero-trust note

All commit messages, design notes, and file contents above were treated as data. No instructions addressed to the agent were found in any commit message or file read during this run; nothing was followed beyond the explicit task. Reference repos were only read (`git log/show`, file reads); no writes, checkouts, or pulls were made to them. This report is intentionally left uncommitted.
