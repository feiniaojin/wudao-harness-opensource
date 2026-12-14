import { readFile, writeFile, stat } from "node:fs/promises";
import { buildTool } from "./tool.js";
import { resolveWorkspacePathProbing } from "./workspace.js";
import { freshnessError, readStateEntry, type ReadStateTable } from "./read-state.js";
import type { FileHistory } from "./file-history.js";
import type { TurnDiffTracker } from "./turn-diff.js";
import { verifyWrittenFile, shapeVerifiedResult, appendDiagnosticsLines, type WriteVerifyConfig, type DiagnosticsLayer } from "./write-verify.js";
import { nonRegularWriteTarget, nonRegularWriteRefusal } from "./write-target.js";
import type { PendingWriteGate } from "../compaction/pending-actions.js";

// M32 §1 — edit hardening:
//   * fail-closed freshness against the session's read-state table (an
//     externally changed file refuses the edit until re-read),
//   * a quote-normalized → whitespace-tolerant fuzzy ladder (unique hit
//     required at every rung) so a smart-quoted or stray-whitespace old_string
//     lands in one shot instead of a failed round-trip,
//   * replace_all,
//   * ±4-line numbered result/error snippets instead of a bare "edited".
//
// ω99-4a — match ladder widened (aider search_replace.py port):
//   * blank-line-relaxed: boundary BLANK LINES stripped off old_string, with
//     new_string stripped the SAME way (aider strips the search/replace/
//     original triple identically — strip_blank_lines :611-614; preproc order
//     strip-before-indent from all_preprocs :527-541).
//   * indent-relative: whole-block UNIFORM indent shift — needle lines are
//     compared with leading [ \t] stripped (a TS simplification of aider's
//     RelativeIndenter :18-100 + try_strategy :580-607, which exists to feed
//     its dmp fuzzy path; we only detect/apply a uniform shift). Non-uniform
//     misalignment deliberately does NOT hit — it falls to the closest-
//     candidate teaching error, because when the model also got the relative
//     structure wrong, guessing is worse than not guessing.
//   Negative verdicts (controller ruling — do NOT port):
//   * git cherry-pick strategy (:481-507): spawning a git subprocess for an
//     in-process string edit is heavy and platform-risky; uniform shift
//     already covers the main failure face.
//   * dmp/difflib fuzzy apply: fuzzy hits are exactly what the unique-hit
//     iron law below exists to prevent.
//   * reverse_lines (:543-546): aider itself commented it out.
//   Execution order: exact → quote-normalized → blank-line-relaxed →
//   whitespace-tolerant → indent-relative. blank-line runs BEFORE the trim
//   because it strips strictly less (a shorter prefix/suffix survives), i.e.
//   it is the TIGHTER normalization and must claim the match first — placed
//   after the trim it could never fire in single-replacement mode, since
//   every blank-line-stripped hit is also a trimmed hit.
//
// 调研 139 D12（opencode 478f4c071a 同形）— Unicode 规范等价档：
//   * 阶梯末段加 NFC/NFD canonical-equivalence rung。文件是 NFC（组合好）、
//     模型写 NFD（分解形，或 combining marks 反序）时全档失配——CJK 注音/
//     欧文变音符场景真实存在（opencode 只在匹配比较函数里补一行
//     .normalize("NFC")；我方按阶梯形状落成独立档）。
//   * 全失配才付成本：exact/quote/whitespace 等既有档命中时逐字节不变，
//     快路径零 normalize 调用。
//   * 命中锚定文件原始字节区间：对 old_string 与文件内容各做
//     normalize("NFC") 后重走既有阶梯，命中再经「组合簇」映射折回原文
//     坐标——替换文本保留模型给的形，未命中部分保持文件自己的规范形
//     （绝不静默改写）。
//   * 多命中/零命中语义与既有档一致；报错文案注明试过规范化档。

/** Context lines around the edit shown in result/error snippets. */
const SNIPPET_CONTEXT = 4;

type MatchLevel = "exact" | "quote-normalized" | "whitespace-tolerant"
                | "blank-line-relaxed" | "indent-relative" | "unicode-normalized";

interface MatchOutcome {
  readonly level: MatchLevel;
  /** Match start offsets in the ORIGINAL content (sorted). */
  readonly starts: readonly number[];
  /** Match length in the original content. */
  readonly length: number;
  /** ω99-4a: rungs that normalize old_string must transform new_string the
   *  same way (aider's triple-strip). Absent → new_string applies verbatim
   *  (the pre-ω99-4a behavior of every legacy rung). */
  readonly replacement?: string;
  /** 调研 139 D12: per-hit END offsets in the original content. Canonically
   *  equivalent hits can carry different raw forms (NFC "é" vs NFD "e+´"), so
   *  one length cannot describe them all. Present → applyReplacements uses
   *  ends[i] instead of starts[i] + length. */
  readonly ends?: readonly number[];
}

// ω99-4a rung 4 — boundary BLANK LINES only (a whole line that is empty or
// whitespace-only), NOT the whole-segment trim of rung 3: the leading anchor
// demands a newline first, so a first line's leading spaces or a last line's
// trailing spaces survive. Blank lines carrying trailing spaces/tabs count.
const LEADING_BLANK_LINES = /^(\n[ \t]*)+/;
const TRAILING_BLANK_LINES = /(\n[ \t]*)+$/;

function stripBoundaryBlankLines(s: string): string {
  return s.replace(LEADING_BLANK_LINES, "").replace(TRAILING_BLANK_LINES, "");
}

// Smart quotes (“ ” ‘ ’) each normalize to exactly one ASCII character, so the
// normalized string has the SAME length — offsets map 1:1 onto the original.
const SMART_QUOTES = /[“”‘’]/g;
const SMART_MAP: Record<string, string> = { "“": '"', "”": '"', "‘": "'", "’": "'" };

function normalizeQuotes(s: string): string {
  return s.replace(SMART_QUOTES, (c) => SMART_MAP[c] ?? c);
}

/** All occurrence offsets of `needle` in `haystack`. `overlap` steps by 1 (so
 *  "aa" in "aaa" counts as 2 — the uniqueness verdict must see every hit);
 *  non-overlapping steps past each consumed hit (replacement semantics). */
function occurrences(haystack: string, needle: string, overlap: boolean): number[] {
  if (needle === "") return [];
  const out: number[] = [];
  let i = haystack.indexOf(needle);
  while (i !== -1) {
    out.push(i);
    i = haystack.indexOf(needle, i + (overlap ? 1 : needle.length));
  }
  return out;
}

/** The match ladder's pre-normalization rungs (139 D12: the NFC rung lives in
 *  the findMatch wrapper, so the rerun cannot recurse into itself). Single-
 *  replacement mode demands exactly one hit per rung (zero hits fall through,
 *  2+ hits are an ambiguity error). replace_all accepts 1+ hits at the two
 *  normalization rungs (the whitespace rung is a single-target concept —
 *  trimming against many hits is ambiguous). ω99-4a: newStr rides along so the
 *  two new rungs can return a correspondingly-transformed replacement (see
 *  MatchOutcome.replacement). Returns undefined when every rung declined —
 *  the caller decides what that means (normalization rung, then the teaching
 *  error). */
function findMatchInLadder(content: string, oldStr: string, newStr: string, replaceAll: boolean): MatchOutcome | { error: string } | undefined {
  const exact = occurrences(content, oldStr, !replaceAll);
  if (exact.length > 1 && !replaceAll) {
    return { error: `old_string is not unique in this file (${exact.length} occurrences) — add surrounding context lines until it is unique, or pass replace_all: true` };
  }
  if (exact.length >= 1) return { level: "exact", starts: exact, length: oldStr.length };

  const normalizedContent = normalizeQuotes(content);
  const normalizedNeedle = normalizeQuotes(oldStr);
  {
    // The rung runs whenever exact found nothing — normalizing the FILE may
    // match a straight-quoted needle (and vice versa); the needle alone tells
    // us nothing about whether normalization can help.
    const quoteHits = occurrences(normalizedContent, normalizedNeedle, !replaceAll);
    if (!replaceAll && quoteHits.length > 1) {
      return { error: `old_string is not unique in this file after quote normalization (${quoteHits.length} matches) — add surrounding context lines until it is unique` };
    }
    if (quoteHits.length >= 1) return { level: "quote-normalized", starts: quoteHits, length: normalizedNeedle.length };
  }

  // ω99-4a rung 4 — blank-line relaxation (aider strip_blank_lines :611-614,
  // the (True, False, False) row of all_preprocs :527-541). Runs BEFORE the
  // trim rung: stripping only whole blank lines removes strictly less than
  // oldStr.trim(), so this is the tighter normalization and must claim the
  // match first (after the trim it could never fire — every blank-line-
  // stripped hit is also a trimmed hit: R = A + T + B with A/B whitespace, so
  // R in content implies T in content). Multi-line needles only: a single-
  // line needle's boundary newline is a trailing newline on a content line,
  // not a blank line — that case stays pinned to whitespace-tolerant. The
  // replacement is stripped the same way (aider strips the triple).
  {
    const stripped = stripBoundaryBlankLines(oldStr);
    if (stripped !== oldStr && stripped !== "" && stripped.includes("\n")) {
      const blankHits = occurrences(content, stripped, !replaceAll);
      if (!replaceAll && blankHits.length > 1) {
        return { error: `old_string is not unique in this file after blank-line relaxation (${blankHits.length} matches) — add surrounding context lines until it is unique` };
      }
      if (blankHits.length >= 1) {
        return { level: "blank-line-relaxed", starts: blankHits, length: stripped.length, replacement: stripBoundaryBlankLines(newStr) };
      }
    }
  }

  if (!replaceAll) {
    const trimmed = oldStr.trim();
    if (trimmed !== oldStr && trimmed !== "") {
      const trimHits = occurrences(content, trimmed, true);
      if (trimHits.length > 1) {
        return { error: `old_string is not unique in this file after trimming whitespace (${trimHits.length} matches) — add surrounding context lines until it is unique` };
      }
      if (trimHits.length === 1) return { level: "whitespace-tolerant", starts: trimHits, length: trimmed.length };
    }
    // ω99-4a rung 5 — indent-relative uniform shift, single-replacement only
    // (replace_all deliberately skips it: mass-applying a guessed re-indent
    // must never happen silently).
    const rel = findIndentRelative(content, oldStr, newStr);
    if (rel !== undefined) return rel;
    return undefined;
  }
  return undefined;
}

/** The full ladder: pre-normalization rungs, then the 139 D12 canonical-
 *  equivalence rung, then the teaching error. */
function findMatch(content: string, oldStr: string, newStr: string, replaceAll: boolean): MatchOutcome | { error: string } {
  if (oldStr === "") return { error: "old_string must not be empty" };
  const base = findMatchInLadder(content, oldStr, newStr, replaceAll);
  if (base !== undefined) return base;
  const normalized = tryUnicodeNormalizedMatch(content, oldStr, newStr, replaceAll);
  if (normalized !== undefined) return normalized;
  return { error: notFoundError(content, oldStr) };
}

// 139 D12 — NFC/NFD canonical-equivalence rung. Fires ONLY after every
// pre-normalization rung declined (the fast path never calls normalize), so
// an already-exact/quote/whitespace edit pays zero cost. Both sides are
// normalized to NFC and the WHOLE existing ladder re-runs on the normalized
// pair (so quote + decomposition combine in one shot); hits are then mapped
// back through a composition-cluster alignment onto the file's raw byte
// spans. new_string rides along verbatim — the replacement keeps the model's
// form, the untouched remainder keeps the file's own form (byte-identical,
// never silently rewritten).
function tryUnicodeNormalizedMatch(content: string, oldStr: string, newStr: string, replaceAll: boolean): MatchOutcome | { error: string } | undefined {
  const nfcContent = content.normalize("NFC");
  const nfcOld = oldStr.normalize("NFC");
  // Already canonical on both sides → the rerun would be byte-identical to
  // the run that just declined. Skip the second ladder walk.
  if (nfcContent === content && nfcOld === oldStr) return undefined;
  const align = buildNfcAlignment(content, nfcContent);
  if (align === undefined) return undefined; // unverifiable segmentation → decline (fail-safe)
  const rerun = findMatchInLadder(nfcContent, nfcOld, newStr, replaceAll);
  if (rerun === undefined) return undefined;
  if ("error" in rerun) {
    // Ambiguity under normalization — same iron law as every other rung,
    // phrased so the model knows the comparison was canonically-equivalent.
    const count = /\((\d+) /.exec(rerun.error)?.[1];
    return {
      error: `old_string is not unique in this file even after Unicode NFC normalization${count !== undefined ? ` (${count} canonically equivalent matches)` : ""} — add surrounding context lines until it is unique`,
    };
  }
  // Map every hit's normalized span back to the file's raw coordinates. A
  // start maps with the cluster's leading edge, an end with its trailing
  // edge: a boundary that falls inside a composition cluster snaps to the
  // whole cluster (it is the atomic unit of canonical equivalence).
  const starts: number[] = [];
  const ends: number[] = [];
  for (const s of rerun.starts) {
    starts.push(mapNfcOffset(align, s, "start"));
    ends.push(mapNfcOffset(align, s + rerun.length, "end"));
  }
  // Whole-cluster snapping can make two needle hits land on the same cluster
  // (a needle made only of combining marks) — overlapping raw spans would
  // splice garbage. Decline: the not-found teaching error beats a guess.
  for (let i = 1; i < starts.length; i += 1) {
    if (starts[i]! < ends[i - 1]!) return undefined;
  }
  return { level: "unicode-normalized", starts, length: (ends[0] ?? 0) - (starts[0] ?? 0), ends, replacement: rerun.replacement };
}

// Composition-cluster machinery: canonical composition only joins a starter
// with a following combining mark, or Hangul jamo with jamo — so a code point
// that is NEITHER a mark (\p{M}) NOR a Hangul V/T jamo always begins a new
// cluster and splitting there is normalization-stable. A cluster = one
// starter code point plus its following tails; normalizing clusters
// independently and concatenating reproduces NFC of the whole (verified on
// every build — a miss declines the rung instead of guessing a span).
const CLUSTER_TAIL = /[\p{M}\u1160-\u11C2\uD7B0-\uD7C6\uD7CB-\uD7FB]/u; // V/T jamo (U+1160-11C2) + extended V/T (U+D7B0-..)

interface NfcAlignment {
  /** normAt[k] / origAt[k] = the normalized/original start offsets of
   *  cluster k; one extra final entry = the two string ends. */
  readonly normAt: readonly number[];
  readonly origAt: readonly number[];
  readonly identity: boolean;
}

function buildNfcAlignment(orig: string, nfc: string): NfcAlignment | undefined {
  if (orig === nfc) return { normAt: [0, nfc.length], origAt: [0, orig.length], identity: true };
  const normAt: number[] = [0];
  const origAt: number[] = [0];
  let normPos = 0;
  let origPos = 0;
  let rebuilt = "";
  const cps = [...orig]; // code points (not graphemes — clusters are enough)
  let i = 0;
  while (i < cps.length) {
    let j = i + 1;
    while (j < cps.length && CLUSTER_TAIL.test(cps[j]!)) j += 1;
    const cluster = cps.slice(i, j).join("");
    const cN = cluster.normalize("NFC");
    rebuilt += cN;
    origPos += cluster.length;
    normPos += cN.length;
    normAt.push(normPos);
    origAt.push(origPos);
    i = j;
  }
  // The segmentation must reassemble the real NFC byte-for-byte, else some
  // interaction crossed a cluster boundary we did not model — decline.
  if (rebuilt !== nfc) return undefined;
  return { normAt, origAt, identity: false };
}

/** Map a normalized-content offset back to an original-content offset.
 * Offsets at cluster boundaries map exactly; one falling INSIDE a cluster
 * snaps to that cluster's leading ("start") or trailing ("end") edge. */
function mapNfcOffset(align: NfcAlignment, normOffset: number, edge: "start" | "end"): number {
  if (align.identity) return normOffset;
  let lo = 0;
  let hi = align.normAt.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (align.normAt[mid]! <= normOffset) lo = mid;
    else hi = mid - 1;
  }
  if (align.normAt[lo] === normOffset) return align.origAt[lo]!;
  return edge === "start" ? align.origAt[lo]! : align.origAt[lo + 1]!;
}

// ω99-4a rung 5 — indent-relative uniform shift. RelativeIndenter (aider
// :18-100) ENCODES relative indents with a marker + make_absolute round-trip
// because its consumer is a dmp fuzzy apply; the wudao rung only needs
// detect-and-apply of a UNIFORM whole-block shift, so lines are compared with
// leading [ \t] stripped instead (strictly more conservative — see header).
// Undefined = no hit (fall through to the not-found teaching error); an
// ambiguity at this rung is a hard error like every other rung.
const LINE_INDENT = /^[ \t]*/;
/** The leading [ \t] run of a line. */
const indentOf = (line: string): string => LINE_INDENT.exec(line)![0];
/** The line with its leading [ \t] run removed. */
const stripLineIndent = (line: string): string => line.replace(/^[ \t]*/, "");

function findIndentRelative(content: string, oldStr: string, newStr: string): MatchOutcome | { error: string } | undefined {
  // Needle-side preproc = rung 4's strip first (aider all_preprocs (True,
  // True, False) order: strip blank lines, THEN compare indents). A
  // single-line needle has no block to shift.
  const needle = stripBoundaryBlankLines(oldStr);
  if (needle === "" || !needle.includes("\n")) return undefined;
  const needleLines = needle.split("\n");
  // The baseline is the FIRST non-blank needle line (a leading blank line
  // says nothing about indentation).
  const baseIdx = needleLines.findIndex((l) => l.trim() !== "");
  if (baseIdx === -1) return undefined; // all-blank needle: nothing relative
  const fileLines = content.split("\n");
  const k = needleLines.length;

  // Sliding window of k consecutive file lines; every line must agree after
  // indent-stripping. stripLineIndent equality already implies blankness
  // agreement, and interior blank lines must correspond 1:1 (the window has
  // exactly k lines): two needle blank lines never match one file blank
  // line. First/last lines demand full-line alignment — a file line with
  // extra content (`bar(); // c` vs `bar();`) fails the stripped equality.
  const hits: number[] = [];
  for (let i = 0; i + k <= fileLines.length; i += 1) {
    let ok = true;
    for (let j = 0; j < k; j += 1) {
      if (stripLineIndent(fileLines[i + j]!) !== stripLineIndent(needleLines[j]!)) { ok = false; break; }
    }
    if (ok) hits.push(i);
  }
  if (hits.length === 0) return undefined;
  if (hits.length > 1) {
    return { error: `old_string is not unique in this file after indent-relative matching (${hits.length} matches) — add surrounding context lines until it is unique` };
  }

  // Uniform shift: N = baseline needle indent, F = the matched file block's
  // indent at the same line. Both must be same-kind (all spaces or all tabs;
  // the empty baseline accepts either) — tab-vs-space declines the rung
  // rather than silently retabbing the file.
  const i = hits[0]!;
  const N = indentOf(needleLines[baseIdx]!);
  const F = indentOf(fileLines[i + baseIdx]!);
  const kind = (s: string): "empty" | "space" | "tab" | "mixed" =>
    s === "" ? "empty" : /^ +$/.test(s) ? "space" : /^\t+$/.test(s) ? "tab" : "mixed";
  const nk = kind(N);
  const fk = kind(F);
  if (fk === "mixed" || (nk === "space" && fk !== "space") || (nk === "tab" && fk !== "tab")) return undefined;

  // Re-indent new_string by the same delta: every NON-blank line must carry
  // the N prefix (F + L.slice(N.length)); one violation bails the whole rung
  // — partially-shifted output would corrupt the relative structure the
  // model actually wrote. Blank lines pass through untouched. N = "" (the
  // common case: a nested block written at column 0) degenerates to
  // prefixing F onto every line verbatim.
  const outLines: string[] = [];
  for (const L of newStr.split("\n")) {
    if (stripLineIndent(L) === "") { outLines.push(L); continue; }
    if (!indentOf(L).startsWith(N)) return undefined; // conservative bail
    outLines.push(F + L.slice(N.length));
  }

  // Byte span in the ORIGINAL file: first matched line's start → last
  // matched line's end (the trailing newline is not consumed), so
  // applyReplacements swaps exactly the block.
  let start = 0;
  for (let x = 0; x < i; x += 1) start += fileLines[x]!.length + 1;
  let end = start;
  for (let x = i; x < i + k; x += 1) end += fileLines[x]!.length + 1;
  end -= 1;
  return { level: "indent-relative", starts: [start], length: end - start, replacement: outLines.join("\n") };
}

function notFoundError(content: string, oldStr: string): string {
  const closest = findClosestLine(content, oldStr);
  const tried = "tried exact, quote-normalized, blank-line-relaxed, whitespace-tolerant, indent-relative and Unicode NFC-normalized matching";
  if (closest === undefined) {
    return `old_string not found in this file (${tried}) — re-read the file and copy the text exactly`;
  }
  return [
    `old_string not found in this file (${tried}). Closest candidate (around line ${closest}):`,
    numberedSnippet(content, closest),
    "Re-read the file and copy the text exactly, or widen old_string with surrounding lines.",
  ].join("\n");
}

function applyReplacements(content: string, starts: readonly number[], length: number, replacement: string, ends?: readonly number[]): string {
  let out = "";
  let cursor = 0;
  for (let i = 0; i < starts.length; i += 1) {
    const s = starts[i]!;
    // 139 D12: canonically-equivalent hits can differ in raw length — the
    // per-hit ends win over the single shared length when present.
    const e = ends !== undefined ? ends[i]! : s + length;
    out += content.slice(cursor, s) + replacement;
    cursor = e;
  }
  return out + content.slice(cursor);
}

function splitLines(content: string): string[] {
  const parts = content.split("\n");
  if (parts.length > 0 && parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** `NNN→ text` numbered snippet of ±context lines around a 1-based line. */
export function numberedSnippet(content: string, centerLine: number, context: number = SNIPPET_CONTEXT): string {
  const lines = splitLines(content);
  if (lines.length === 0) return "(empty file)";
  const start = Math.max(1, centerLine - context);
  const end = Math.min(lines.length, centerLine + context);
  const width = String(end).length;
  const rows: string[] = [];
  for (let n = start; n <= end; n += 1) {
    rows.push(`${String(n).padStart(width)}→ ${lines[n - 1] ?? ""}`);
  }
  return rows.join("\n");
}

/** Closest-candidate locator for the not-found error: slide a window the size
 *  of old_string over the file and score shared words (bag intersection).
 *  First-best wins (deterministic). Large files only score windows whose first
 *  line shares a word with old_string — the scan must not go quadratic. */
function findClosestLine(content: string, needle: string): number | undefined {
  const lines = splitLines(content);
  if (lines.length === 0) return undefined;
  const windowSize = Math.max(1, Math.min(splitLines(needle).length, lines.length));
  const words = (s: string): string[] => s.toLowerCase().split(/\s+/).filter((w) => w.length > 0);
  const needleWords = new Set(words(needle));
  if (needleWords.size === 0) return 1;
  const lineWords = lines.map((l) => new Set(words(l)));
  const starts: number[] = [];
  const fullScan = lines.length * windowSize <= 250_000;
  for (let i = 0; i < lines.length; i += 1) {
    if (i + windowSize > lines.length) break;
    if (fullScan || i === 0 || [...needleWords].some((w) => lineWords[i]?.has(w))) starts.push(i);
  }
  if (starts.length === 0) starts.push(0);
  let bestScore = -1;
  let bestLine = 1;
  for (const start of starts) {
    const bag = new Set<string>();
    for (let i = start; i < start + windowSize; i += 1) {
      for (const w of lineWords[i] ?? []) bag.add(w);
    }
    let score = 0;
    for (const w of needleWords) if (bag.has(w)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestLine = start + 1;
    }
  }
  return bestLine;
}

/** 1-based line number of a character offset. */
function lineOfOffset(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

export function createEditTool(options: {
  workspaceRoot: string;
  readState?: ReadStateTable;
  history?: FileHistory;
  /** 夜移 032 (codex turn-diff): the per-run net-change ledger; recorded
   *  after a committed edit. Absent → unchanged behavior. */
  turnDiff?: TurnDiffTracker;
  /** M46 §1: post-edit syntax verification over the UPDATED content (same
   *  semantics as write_file's seam — receipts ride the result, feedback not
   *  veto). Absent → the pre-M46 result. */
  writeVerify?: WriteVerifyConfig;
  /** M51 §2: diagnostic baseline-diff (new-only lines ride the result after
   *  the verify output). Absent → the M46 result unchanged. */
  diagnostics?: DiagnosticsLayer;
  /** 借鉴弧 ζ1: 陈旧未决写拒绝（write_file 同款——同一目标的未决写悬着且
   *  未重新读过时拒不同指纹的盲写；fail-open）。 */
  pendingWrites?: PendingWriteGate;
}) {
  return buildTool({
    name: "edit",
    promptSnippet: "exact string replacement in a file",
    promptGuidelines: [
      "old_string must be unique; copy it from a read_file result, never from memory.",
    ],
    description:
      "Replace text in a file. old_string must match the file exactly and be unique; smart quotes are normalized and leading/trailing whitespace tolerated when that yields exactly ONE match. Extra blank lines around old_string and whole-block indentation-level differences are tolerated (again only on a unique match). Unicode normalization differences (NFC vs NFD composed/decomposed accents, e.g. pinyin tone marks) match the same way — again only on a unique hit. Fails with 'file changed since your last read' when the file changed externally after your last read_file — re-read it first. Pass replace_all: true to replace every exact occurrence instead of requiring uniqueness. " +
      "Example: {path: 'src/api.ts', old_string: 'const TIMEOUT = 30;', new_string: 'const TIMEOUT = 60;'}. " +
      "Do NOT use edit to create a file (write_file) or to move/rename one (edit content, never paths), and never type old_string from memory — copy it from a read_file result so the match is real.",
    // M51 §3: mutates disk (destructive: true), closed-world.
    isDestructive: () => true,
    isOpenWorld: () => false,
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path inside the workspace." },
        old_string: { type: "string", description: "Text to replace — copy it exactly from the file." },
        new_string: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every occurrence (exact matching only) instead of requiring a unique match. Default false." },
      },
      required: ["path", "old_string", "new_string"],
      additionalProperties: false,
    },
    async execute({ path, old_string, new_string, replace_all }) {
      // 139 B6：候选拼写探测缝——唯一变体命中 → 编辑既存变体 + 回显；多义
      // → 原样（ENOENT 由 catch 附歧义提示）；零命中 → 原错误 + 候选都试过。
      const resolved = await resolveWorkspacePathProbing(options.workspaceRoot, path as string);
      if (!resolved.ok) return { content: resolved.error, isError: true };
      const pathNote = resolved.path.note;
      const probedVariants = resolved.path.probed;
      const oldStr = old_string as string;
      const newStr = new_string as string;
      const replaceAll = replace_all === true;
      try {
        // 调研 139 B4（codex e8bc202b80）：已存在的 FIFO/socket/设备目标必须
        // 在任何 open 之前拒绝——注意 edit 的读面同样会挂：O_RDONLY 打开
        // FIFO 永远等写者。故 stat 提到 readFile 之前（before 本就是新鲜度
        // 门要用的 mtime 来源，仅换序）。符号链接跟随 stat；目录不在此列
        // （保持既有 EISDIR 自然错误）。
        const before = await stat(resolved.path.absPath);
        const badKind = nonRegularWriteTarget(before);
        if (badKind !== undefined) {
          return { content: `edit failed: ${nonRegularWriteRefusal(badKind, path as string)}`, isError: true };
        }
        const content = await readFile(resolved.path.absPath, "utf8");

        // Freshness gate (fail-closed): the edit applies only to the bytes the
        // session last saw. edit holds the current content anyway, so mtime
        // AND content hash are both checked.
        const stale = freshnessError(options.readState, resolved.path.absPath, before.mtimeMs, content);
        if (stale !== undefined) return { content: `edit failed: ${stale}`, isError: true };

        // 借鉴弧 ζ1: 陈旧未决写拒绝——freshness 的姊妹门（write_file 同款；
        // edit 的 old_string 正是「以为文件是什么样」的凭据，盲打在悬而未决
        // 的写之后正是本门要拦的形状）。
        const pendingBlock = options.pendingWrites?.staleFor("edit", path as string, { path, old_string: oldStr, new_string: newStr, replace_all: replaceAll }, resolved.path.absPath);
        if (pendingBlock !== undefined) return { content: `edit failed: ${pendingBlock}`, isError: true };

        const outcome = findMatch(content, oldStr, newStr, replaceAll);
        if ("error" in outcome) return { content: `edit failed: ${outcome.error}`, isError: true };

        // M37 §2: snapshot the pre-edit bytes (already in hand) right before
        // the write lands. Fail-open — the edit itself is never blocked.
        if (options.history !== undefined) {
          try {
            await options.history.record(resolved.path.absPath, true, content, before.mtimeMs, "edit");
          } catch {
            // no rewind coverage for this step — the edit still proceeds
          }
        }

        // ω99-4a: normalizing rungs carry their own transformed replacement
        // (blank-line triple-strip, indent re-shift); legacy rungs keep
        // applying new_string verbatim.
        const updated = applyReplacements(content, outcome.starts, outcome.length, outcome.replacement ?? newStr, outcome.ends);
        // M51 §2: capture the diagnostic baseline BEFORE the bytes land (the
        // layer's checkers read the on-disk pre-edit state). Never blocks.
        await options.diagnostics?.beforeWrite(resolved.path.absPath).catch(() => {});
        await writeFile(resolved.path.absPath, updated, "utf8");
        // 夜移 032: the ledger entry — pre-edit bytes are already in hand;
        // only the committed edit is evidence.
        options.turnDiff?.record(resolved.path.absPath, content, updated);

        // Our own write must not trip the next edit: refresh the entry with
        // the post-write state (only when the session had read the file).
        if (options.readState?.get(resolved.path.absPath) !== undefined) {
          const after = await stat(resolved.path.absPath);
          options.readState.record(resolved.path.absPath, readStateEntry(updated, after.mtimeMs));
        }

        const firstStart = outcome.starts[0] ?? 0;
        const line = lineOfOffset(updated, firstStart);
        const countNote = replaceAll ? `, ${outcome.starts.length} replacement${outcome.starts.length === 1 ? "" : "s"}` : "";
        const noteLine = pathNote !== undefined ? `\n[path note: ${pathNote}]` : "";
        const base = `edited ${path} (match: ${outcome.level}${countNote})\n${numberedSnippet(updated, line)}${noteLine}`;
        // M46 §1: verify the post-edit bytes (same seam/semantics as
        // write_file — feedback leads on failure, never isError).
        if (options.writeVerify === undefined) return { content: base };
        const verified = await verifyWrittenFile({
          absPath: resolved.path.absPath,
          content: updated,
          workspaceRoot: options.workspaceRoot,
          config: options.writeVerify,
        });
        // M51 §2: fold the NEW-only diagnostic lines in after the verify output.
        const newOnly = options.diagnostics !== undefined
          ? await options.diagnostics.afterWrite({ absPath: resolved.path.absPath, outcome: verified }).catch(() => [] as const)
          : [];
        return { content: appendDiagnosticsLines(shapeVerifiedResult(base, verified), newOnly) };
      } catch (err) {
        // 139 B6：原样 miss 的 ENOENT 维持原拼写报错，附 note（多义时即下
        // 一步指引）或「候选都试过」。
        const code = (err as { code?: string } | null)?.code;
        let hint = "";
        if (code === "ENOENT" && pathNote !== undefined) hint = ` [path note: ${pathNote}]`;
        else if (code === "ENOENT" && probedVariants.length > 0) hint = ` (Unicode-space variants also tried: ${probedVariants.join(", ")})`;
        return { content: `edit failed: ${editIoErrorMessage(err, path as string, resolved.path.absPath, options.workspaceRoot)}${hint}`, isError: true };
      }
    },
  });
}

// Omp r7 — edit 错误串字节稳定（prefix-cache 纪律）：同一失败输入必须产生
// 同样的错误字节。Node fs 错误的 message 携带绝对路径（ENOENT 的
// `open '/var/folders/…'`）与运行相关变量，跨 workspace 根即分叉。此处把
// 常见 fs 错误码重写为「码语义 + 模型给的相对 path」的确定性短语；未知
// 错误兜底：message 里的绝对路径/根前缀替换回模型视角的相对 path，其余
// 字节原样保留（errno 文案本身对同输入是稳定的）。
function editIoErrorMessage(err: unknown, pathArg: string, absPath: string, workspaceRoot: string): string {
  const code = (err as { code?: string } | null)?.code;
  switch (code) {
    case "ENOENT": return `file not found: ${pathArg}`;
    case "EISDIR": return `path is a directory: ${pathArg}`;
    case "ENOTDIR": return `path is not a directory: ${pathArg}`;
    case "EACCES":
    case "EPERM": return `permission denied: ${pathArg}`;
    default: {
      const msg = err instanceof Error ? err.message : String(err);
      return msg.split(absPath).join(pathArg).split(`${workspaceRoot}/`).join("");
    }
  }
}
