# Agent Note: Keyless snapshot-replay evals with a negative-injection canary

Status: implemented

## Problem

Live evals prove the assembled runtime against a real reasoning model, but
they need an API key in the environment — which in CI means a secret to
guard, and in fixtures means a key one commit away from leaking (M71's own
review purged a dev key out of recorded fixtures before merge; that incident
is the origin of this note). Scripted-model evals need no key but fabricate
the provider transcript, so they cannot catch prompt-assembly regressions
against how a real endpoint actually responds. Neither covers "the bytes the
runtime really sends" without either a secret or a mock.

## Decision

Eval scenarios run once **with** a key against the real provider, then
replay forever **without** one (M71,
[packages/evals/src/snapshot/engine.ts](../../../packages/evals/src/snapshot/engine.ts),
from deepseek-harness via [research/36](../../../docs/research/36-dsh-round4-unmined.md)).
The capture point is the provider's fetch boundary — every request the real
assembly code produces (raw body bytes and headers) and every response the
endpoint returned (verbatim SSE/JSON text) — persisted under
`packages/evals/snapshots/<name>/` with a fixture schema version replay
refuses to upgrade silently. Replay re-runs the same scenario code through
the same loop and provider assembly, serving recorded responses from a fake
fetch, then diffs four surfaces: normalized prompts
(`serializePrompt` bytes, per model call), normalized raw request bodies,
both loop phases' final transcripts, and the persisted session JSONL read
back from disk. Any divergence is a prompt-assembly regression caught
keylessly in `pnpm test`. Recording is opt-in via `WUDAO_SNAPSHOT=record` on
a dev key.

A negative prompt-injection canary rides every scenario: a persistence-only
session entry carrying `INJECTION_MARKER` is appended between the two
phases; the second phase resumes through the real `store.load()` — which
must filter non-message entries out — and every captured request (header
values, raw body, prompt bytes) is asserted to never contain the marker. The
canary turns "store entries must not reach the model" into an executable
contract instead of a comment.

## Alternatives considered

**Live-key evals in CI.** The strongest signal, at the price of a CI secret,
network flakiness, per-run cost, and model drift making diffs noisy. Kept
for the live lane (`.env`-gated, self-skipping without a key) — snapshots
exist so the assembly contract does not depend on it.

**Mock-model unit tests at the ModelClient port.** Keyless and fast, but
they test the loop against an invented provider; a regression in how we
serialize or parse for the real endpoint's shape passes them. The capture
point choice (fetch boundary, not loop boundary) is what makes the snapshot
a transcript of reality.

**VCR-style cassettes recorded at the HTTP library inside tests.** Similar
keylessness, but replay would not exercise the real assembly path — the
scenario would need its own harness, and the diff would no longer be "the
bytes production code sends".

**Asserting only final outputs (transcript equality).** Cheapest diff, but
blind to request-shape drift — exactly the class (serializer key order,
system-prompt section placement) that breaks the
[prefix-cache invariant](../architecture/2026-08-15-prefix-cache-byte-stability-invariant.md)
without changing the visible answer.

## Consequences

- Prompt-assembly regressions are caught keylessly on every `pnpm test` and
  in CI; fixtures are committed, reviewed, and versioned like code.
- The canary pins the persistence/model-visible boundary at no extra
  scenario cost, and documents (by failing) any path that leaks store-only
  entries into requests.
- Fixtures embed real provider output, so they must never carry
  credentials — the record path is reviewed for exactly that, and the M71
  key-purge precedent is the enforcement story.
- Model drift invalidates cassettes by design (that is what recording
  refresh is for); the deterministic lane and the live lane keep their
  original roles, snapshots add the middle: real transcripts, no key.
