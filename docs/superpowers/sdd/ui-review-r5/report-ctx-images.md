# UI Review Round 5 — I1 Fix Report: ctx meter + token breakdown count images (2026-08-21)

Branch `fix/r6-ctx-images` (from `main` @ `7a1e5d3`), packages `core` + `cli` + `web`. The finding (R5-I1): `messageCharLength` counted only `m.content`, so image blocks riding `m.images` contributed **zero** to `estimateTokens` (the ctx watermark and the compaction trigger's occupancy measure) and to `estimateTokensBreakdown` (the ctxInfo hover). Nine images could hold the bar at `ctx 12%` while the real prompt flirted with the window; `nearLimit ⚠️` never tripped from images.

Result: **fixed at the single estimator seam** (core), surfaced on every consumer (cli `ctxInfo` + `/context`, core `ctx_inspect`, web hover), with a text-only parity pin and 11 new tests. Full `pnpm -r build && pnpm -r test` green.

## The fix

**One estimate, one place.** `IMAGE_TOKEN_ESTIMATE = { base: 85, bytesPerToken: 750 }` + `estimateImageTokens(byteLength) = base + ceil(byteLength/750)` in `packages/core/src/attachments.ts` (next to `base64EncodedLength`), exported from `@wudao-org/core`. The model: vision encoders charge a fixed embedding overhead (~85 tokens) plus a content-scaled term (the common family prices ≈ w×h/750); pixel dimensions never ride the durable ref, so bytes stand in for pixels — a ~1 MiB screenshot estimates ~1.5k tokens, the order the pixel formula charges a 720p frame. The 20 MiB per-request admission cap bounds the worst case at ≈28.7k image tokens, so images alone can push a 32k window past the 80% bar but can never peg a 64k one.

**Wiring — every token-estimation path that sees messages now counts riders:**

| Path | Change |
| --- | --- |
| `estimateTokens` (core/compaction.ts) | `+ totalImageTokens(messages)` — the loop's tier-0/1/2 occupancy trigger and the cli `updateCtxTokens` watermark both ride this; images now exert compaction pressure and move `ctx used`. |
| `estimateTokensBreakdown` | new `imagesTokens` dimension; `total = ceil(chars/4) + imagesTokens` (still `estimateTokens` verbatim, so hover and watermark can never disagree). |
| `occupancyBreakdown` | new `imagesTokens` + `imageCount`; `totalTokens` includes them; `messagesByRole` stays text-only chars/4 (images are their own line, not smeared across roles). |
| cli `ctxInfo` op (`CtxInfoResult`) | returns `imagesTokens` (required; 0 when none). |
| core `ctx_inspect` tool | `images: ~N (M images, est. — base + bytes/750 per image)` line — **only when images exist**; text-only output is byte-identical to pre-fix. |
| cli `/context` (`formatContextReport`) | segments line grows `· images ~N (M)` — only when images exist. |
| web `StatusBar` ctx hover | `图片 ~N` line between 消息历史 and 可用 — only when `imagesTokens > 0`; the field is **optional** in web's `CtxInfoResult` so an old server (no field) renders the exact pre-fix title. |

**Determinism / invariants.** The estimate is pure arithmetic over `ref.byteLength` — the bytes are never read (no store access), so it is deterministic across runs and resume, and it touches nothing serialized: the canonical serializer, the JSONL, and every cache pin still see only `ImageAttachmentRef`. Text-only sessions estimate **byte-identically** to before (the image term is strictly `+0`), pinned by a test that recomputes the pre-fix chars/4 formula inline and asserts equality (incl. `total === pre`).

**Deliberately NOT changed:** `messageCharLength` itself (and the char budgets that use it — `SUMMARY_SPAN_CAP_CHARS`, `dualSummaryPartition`'s turn-prefix budget, tier-0 `fitsTokens`). Those budget the replayed TEXT span for tier-2 summary construction, not request occupancy; folding image tokens into them would change compaction partitioning far beyond the finding's scope. Occupancy pressure (the trigger) sees images; span budgeting stays textual.

**Thrash check.** Cheap tiers can't relieve image pressure (clear/microcompact rewrite text only), but that is not a new death spiral: the loop already escalates to tier-2, whose summary REPLACES the span — image refs in the summarized span drop with it — and the `rapidCompactStreak`/`CompactionThrashError` breaker (loop.ts) guards re-fire regardless.

## Status payload

Shape unchanged — `ctxTokens: { used, window, nearLimit }` exactly as before; only the VALUE became honest (images included). The web ctx meter, TUI status bar, and statusline all read this unchanged shape. No web pin asserted a numeric ctx value with images present (the one exact hover-title pin is a text-only fixture and still passes verbatim); the new web test adds the with-images title shape.

## Tests (11 new)

- **core `compaction.test.ts`** — estimate math (0/750/751/1 MiB: base + ceil, never round); riders counted on user AND tool messages; nine ~2.2 MiB images add their full 27.2k term (the finding's scenario); **text-only parity pin** vs the inline pre-fix formula; breakdown `imagesTokens` dimension (0-not-undefined when absent; `total === estimateTokens` verbatim).
- **core `m52-compaction.test.ts`** — `occupancyBreakdown`: `imageCount`/`imagesTokens` counted, `totalTokens` includes them, `messagesByRole` unchanged, text-only three-way parity.
- **cli `driver.test.ts`** — the watermark: same nine-image session, window 32k → `used` includes the full image term, `nearLimit: true`, while the text-only twin stays under the bar (pre-fix world). Occupancy lands in the [threshold, threshold+8192) band so the run finishes on the warm suffix (no in-run compaction) and the watermark keeps the estimate.
- **cli `ctx-info.test.ts`** — `ctxInfo().imagesTokens` 0 on fresh state; exact `85 + ceil(75k/750)` with a rider; `availableTokens` shrinks by the image term.
- **cli `m52-ctx.test.ts`** — `/context` segments line gains `images ~285 (1)` only with images; `used` grows by exactly the image term.
- **web `components.test.tsx`** — hover title: `图片 ~27k` present and ordered between 消息历史/可用 when `imagesTokens > 0`; the exact pre-fix four-line title when 0.

## Commits

- `fix(core+cli): r5-I1 — images count in the token estimates (ctx watermark, breakdown, ctx_inspect //context)`
- `fix(web): r5-I1 — ctx hover gains the 图片 dimension (only when images exist)`
- `docs(sdd): r5-I1 ctx-images fix report`

## Concerns / follow-ups

- The estimate is bytes-for-pixels: heavily compressed JPEGs under-count, uncompressed PNGs over-count vs a real provider's vision tokenizer. It is an occupancy-pressure heuristic, documented as such at the constant; when a provider ever reports real image-token usage, the existing `used = max(estimate, usage)` watermark rule already prefers the real number.
- `IMAGE_TOKEN_ESTIMATE`/`estimateImageTokens` are exported for reuse (e.g. a future web attachment tray meter); no other consumer yet.
