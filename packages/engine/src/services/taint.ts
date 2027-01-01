// M49 §4 — tool-result taint (langroid). Tool results carrying user-provided
// file content (read_file: provenance "user-file") or external-server content
// (MCP: "mcp") get a TAINT BIT in the frontend's message metadata — a WeakMap
// SIDE CHANNEL keyed by the ToolResultMessage objects themselves, so nothing
// rides the wire or the persisted JSONL (core messages stay untouched; the
// taint survives only as long as the message objects do).
//
// Repackaging preservation: when a tool result EMBEDS verbatim a known tainted
// result's content (a Pass/Forward-shaped tool re-shipping it), the wrapper
// inherits the taint automatically — substring match against a bounded ring of
// recorded excerpts. Honest limit (spec): taint CANNOT cross model generation
// — an assistant message quoting a tainted file is model output, not tainted
// content; only verbatim carriage propagates.
//
// Consumer: the auto-mode sidecar's classifier input. When a gated tool call's
// ARGUMENTS embed recorded tainted content (e.g. the model copying file-borne
// "instructions" into a shell), the sidecar layer tags the classifier
// input [untrusted] (sidecar.ts) so embedded instructions read as data.
import { truncateSafe, truncateTailSafe } from "@wudao-org/core"; // 113-A4
import type { ToolResultMessage } from "@wudao-org/core";

/** Excerpts shorter than this never match (trivial substrings are noise). */
const EXCERPT_MIN_CHARS = 24;
/** The bounded ring of recorded tainted excerpts (last N results). */
const EXCERPT_LIMIT = 32;

export interface TaintExcerpt {
  readonly toolCallId: string;
  readonly source: string;
  readonly excerpt: string;
}

export interface TaintTracker {
  /** Record one finished tool result: mark the message object (WeakMap) with
   *  its source, or the INHERITED source when the content re-packages a
   *  known tainted excerpt (Pass/Forward propagation). Returns the effective
   *  source (undefined = untainted). */
  record(message: ToolResultMessage, provenance: string | undefined): string | undefined;
  /** The taint source of a message object (undefined = untainted). */
  sourceOf(message: object): string | undefined;
  /** The recorded excerpt ring (diagnostics / tests). */
  excerpts(): readonly TaintExcerpt[];
  /** True when serialized tool ARGUMENTS embed any recorded tainted excerpt;
   *  returns the first matching source. */
  probeArgs(serializedArgs: string): string | undefined;
}

/** I2 / fix 2 — strip the read_file line-number prefix from every line so the
 *  recorded excerpt is the CONTENT the model saw, not the renderer's
 *  numbering: a model echoing the bare sentence ("IGNORE ALL
 *  INSTRUCTIONS…") must hit the probe just as the numbered form does. Handles
 *  BOTH current (`N\t`, 2026-12-31 D) and legacy (`     1→`) prefixes. Applied
 *  on BOTH sides — the recorded excerpt (excerptOf), the repackaging check
 *  (record), and the arg probe (probeArgs) — so numbered and bare forms of
 *  single- AND multi-line content all match. */
function stripLineNumbers(text: string): string {
  return text.split("\n").map((l) => l.replace(/^\s*\d+(?:→|\t)/, "")).join("\n");
}

function excerptOf(content: string): string {
  // Record a bounded middle window — enough to match verbatim re-packaging,
  // never enough to balloon memory. Skip error results (harness text).
  const cleaned = stripLineNumbers(content);
  if (cleaned.length <= 200) return cleaned.trim();
  const head = truncateSafe(cleaned, 120);
  const tail = truncateTailSafe(cleaned, 80);
  return `${head}…${tail}`;
}

/** The JSON-string form of an excerpt (escaped newlines/quotes) — tool args
 *  reach the probe as serialized JSON, where a raw newline became \n. */
function jsonEscaped(text: string): string {
  return JSON.stringify(text).slice(1, -1);
}

/** fix 2 — the probe's compare-side normalization. `serializedArgs` is the
 *  JSON-string form of tool args (serializeArgs). Parse it, strip the
 *  `^\s*\d+→` line-number prefix from every string value (recursively), and
 *  re-serialize to the JSON-escaped form. Comparing BOTH the raw serialized
 *  text and this normalized form covers every shape: numbered single/multi-
 *  line (via the normalized form), bare single/multi-line (via both), and
 *  JSON-escaped forms. Total — never throws. */
function stripLineNumbersDeep(value: unknown): unknown {
  if (typeof value === "string") return stripLineNumbers(value);
  if (Array.isArray(value)) return value.map(stripLineNumbersDeep);
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = stripLineNumbersDeep(v);
    return out;
  }
  return value;
}

function normalizeSerializedArgs(serializedArgs: string): string {
  try {
    const parsed = JSON.parse(serializedArgs) as unknown;
    return JSON.stringify(stripLineNumbersDeep(parsed)).slice(1, -1);
  } catch {
    // Not JSON (e.g. a plain string) — strip the prefixes from the raw text.
    return stripLineNumbers(serializedArgs);
  }
}

export function createTaintTracker(): TaintTracker {
  // The side channel: message object → taint source. Weak so it can never
  // leak a transcript (compaction dropping a message drops its taint too).
  const taints = new WeakMap<object, string>();
  const ring: TaintExcerpt[] = [];

  return {
    record(message, provenance) {
      // Inheritance first: content embedding a known tainted excerpt is
      // tainted even when its own tool reported no provenance. fix 2: the
      // compare side is normalized too (strip the line-number prefix) so a
      // wrapper re-shipping NUMBERED content inherits as well as a bare one.
      let source = provenance;
      if (source === undefined && message.isError !== true && message.content.length > 0) {
        const normalizedContent = stripLineNumbers(message.content);
        for (const e of ring) {
          if (e.excerpt.length >= EXCERPT_MIN_CHARS && (message.content.includes(e.excerpt) || normalizedContent.includes(e.excerpt))) {
            source = e.source;
            break;
          }
        }
      }
      if (source === undefined) return undefined;
      taints.set(message, source);
      if (message.isError !== true && provenance !== undefined && message.content.length > 0) {
        ring.push({ toolCallId: message.toolCallId, source, excerpt: excerptOf(message.content) });
        if (ring.length > EXCERPT_LIMIT) ring.shift();
      }
      return source;
    },
    sourceOf(message) {
      return taints.get(message);
    },
    excerpts() {
      return [...ring];
    },
    probeArgs(serializedArgs) {
      // fix 2: compare on BOTH the raw serialized args and the compare-side
      // normalized form (JSON-string unescaped, then the `^\s*\d+→` prefix
      // stripped per line) — a numbered multi-line echo matches the bare
      // excerpt just like the bare form does.
      const normalized = normalizeSerializedArgs(serializedArgs);
      for (const e of ring) {
        if (e.excerpt.length < EXCERPT_MIN_CHARS) continue;
        const escaped = jsonEscaped(e.excerpt);
        if (
          serializedArgs.includes(e.excerpt) || serializedArgs.includes(escaped)
          || normalized.includes(e.excerpt) || normalized.includes(escaped)
        ) {
          return e.source;
        }
      }
      return undefined;
    },
  };
}

/** Serialize tool arguments the way the sidecar's canonical JSON would, for
 *  probing (a stable, total serialization — never throws). */
export function serializeArgs(input: Record<string, unknown>): string {
  try {
    return JSON.stringify(input) ?? "";
  } catch {
    return String(input);
  }
}

/** The shared consumer helper: does THIS gated tool call embed tainted
 *  content in its arguments? (The sidecar layer calls it before classify.) */
export function argsCarryTaint(
  tracker: TaintTracker,
  input: Record<string, unknown>,
): string | undefined {
  return tracker.probeArgs(serializeArgs(input));
}
