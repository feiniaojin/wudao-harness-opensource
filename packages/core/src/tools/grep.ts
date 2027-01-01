import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { buildTool } from "./tool.js";
import { truncateSafe, truncateTailSafe } from "../text-truncate.js";
import { listWorkspaceFiles, resolveWorkspacePathProbing, walkWorkspaceFiles } from "./workspace.js";
import { globToRegex, literalDotSegments } from "./glob.js";
import { capOutputLines } from "./output-caps.js";

const DEFAULT_HEAD_LIMIT = 100;
const RG_TIMEOUT_MS = 30_000;
const RG_MAX_BUFFER = 64 * 1024 * 1024;

export type GrepOutputMode = "content" | "files_with_matches" | "count";

/** A glob filter: without "/" it matches the basename anywhere; with "/" it
 *  matches the workspace-relative path (globToRegex `**` semantics). */
function makeGlobFilter(glob: string): (rel: string) => boolean {
  const re = globToRegex(glob);
  if (!glob.includes("/")) return (rel) => re.test(rel.split("/").pop() ?? "");
  return (rel) => re.test(rel);
}

function nonNegativeInt(name: string, v: unknown): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
    throw new Error(`${name} must be a non-negative integer (got ${String(v)})`);
  }
  return v;
}

interface NormalizedGrep {
  readonly pattern: string;
  readonly mode: GrepOutputMode;
  readonly contextN: number;
  readonly headLimit: number;
  readonly ignoreCase: boolean;
  readonly globArg?: string;
  readonly pathArg?: string;
}

function normalizeGrepArgs(raw: Record<string, unknown>): NormalizedGrep {
  const pattern = raw.pattern;
  if (typeof pattern !== "string" || pattern === "") throw new Error("pattern must be a non-empty string");
  const mode = raw.output_mode === undefined ? "files_with_matches" : raw.output_mode;
  if (mode !== "files_with_matches" && mode !== "content" && mode !== "count") {
    throw new Error(`output_mode must be files_with_matches, content, or count (got ${JSON.stringify(raw.output_mode)})`);
  }
  const contextN = nonNegativeInt("context", raw.context) ?? 0;
  const headLimit = nonNegativeInt("head_limit", raw.head_limit) ?? DEFAULT_HEAD_LIMIT;
  // M3: a non-string path/glob must not be silently ignored (it would widen
  // the scope to the whole workspace) — fail closed like pattern/output_mode.
  if (raw.glob !== undefined && (typeof raw.glob !== "string" || raw.glob === "")) {
    throw new Error(`glob must be a non-empty string when given (got ${JSON.stringify(raw.glob)})`);
  }
  if (raw.path !== undefined && (typeof raw.path !== "string" || raw.path === "")) {
    throw new Error(`path must be a non-empty string when given (got ${JSON.stringify(raw.path)})`);
  }
  const globArg: string | undefined = typeof raw.glob === "string" ? raw.glob : undefined;
  const pathArg: string | undefined = typeof raw.path === "string" ? raw.path : undefined;
  return { pattern, mode, contextN, headLimit, ignoreCase: raw.case_insensitive === true, ...(globArg !== undefined ? { globArg } : {}), ...(pathArg !== undefined ? { pathArg } : {}) };
}

function truncationNote(headLimit: number): string {
  return `… (truncated at head_limit=${headLimit} — narrow with path/glob, or raise head_limit; 0 = no limit)`;
}

interface SearchScope {
  readonly root: string;           // resolved workspace root
  readonly anchorAbs: string;      // dir or file to search (root when no path)
  readonly anchorIsDir: boolean;
  readonly anchorRel: string;      // workspace-relative posix path ("" = root)
  readonly allowed: ReadonlySet<string>;
}

/** Canonical workspace-relative spelling: posix separators, no leading "./". */
function posixRel(p: string): string {
  let rel = p.split(sep).join("/");
  while (rel.startsWith("./")) rel = rel.slice(2);
  return rel;
}

/** The JS walker's visibility rule, applied to an rg-reported path so both
 *  engines share ONE definition of what a search may see: node_modules is
 *  skipped at every depth below the anchor; a dot segment is entered only
 *  when its name was explicitly allow-listed (pattern-as-intent); the
 *  anchor's OWN segments are unchecked (naming a directory/file is the
 *  intent — the walk starts inside it). */
function relVisible(rel: string, scope: SearchScope): boolean {
  if (!scope.anchorIsDir) return rel === scope.anchorRel;
  const base = scope.anchorRel;
  let tail: string;
  if (base === "") tail = rel;
  else if (rel === base) tail = "";
  else if (rel.startsWith(`${base}/`)) tail = rel.slice(base.length + 1);
  else return false;
  for (const seg of tail.split("/")) {
    if (seg === "") continue;
    if (seg === "node_modules") return false;
    if (seg.startsWith(".") && !scope.allowed.has(seg)) return false;
  }
  return true;
}

/** Child-process rg, fixed argv, no shell. undefined = unavailable/failed →
 *  caller falls back to the JS walker (never worse than before). */
function runRg(args: string[], cwd: string): Promise<{ status: number; stdout: string } | undefined> {
  return new Promise((done) => {
    execFile(
      "rg",
      args,
      // No `stdio` here: execFile forces pipes (the option is ignored) and
      // ripgrep with a piped stdin and NO path argument searches stdin — it
      // would wait for an EOF that never comes (the child's stdin pipe stays
      // open until the child exits: a hang). rgBaseArgs therefore ALWAYS
      // passes a path argument ("." for the workspace root).
      { cwd, timeout: RG_TIMEOUT_MS, maxBuffer: RG_MAX_BUFFER, env: { ...process.env, LC_ALL: "C" } },
      (err: Error | null, stdout: string) => {
        const out = String(stdout ?? "");
        if (err === null) return done({ status: 0, stdout: out });
        const code = (err as { code?: unknown }).code;
        if (code === 1) return done({ status: 1, stdout: out }); // ripgrep: no matches
        return done(undefined); // ENOENT / exit 2 / timeout → JS fallback
      },
    );
  });
}

/** Fixed rg argv. Parity discipline (task-1 fix round 1, I1 spec §5.1):
 *  · `--no-config` — isolates the user's ripgrep config files (env-dependent
 *    behavior); kept.
 *  · `--no-ignore-global` — isolates the user's GLOBAL gitignore
 *    (`~/.config/git/ignore`, `core.excludesFile`): otherwise a developer
 *    machine that globally ignores `.env` would flip the parity suites'
 *    `.env` cases (fix 2; flag exists since ripgrep 0.9.0, per its
 *    CHANGELOG #934 — present in ripgrep 14/16).
 *  · `.gitignore` is RESPECTED by rg (spec §5.1: rg semantics follow the
 *    default). The JS walker does NOT parse .gitignore — a documented
 *    divergence: the two engines agree byte-for-byte on a workspace with no
 *    ignore rules (the parity suites run there). The previous `--no-ignore`
 *    (forcing rg to ignore .gitignore) was removed. Note: rg applies
 *    .gitignore by its default rules (inside a git repo — a .git dir
 *    present); `--no-require-git` is deliberately NOT passed so a user's
 *    global gitignore cannot leak into results (env-dependent behavior).
 *  · `.git` and `node_modules` are excluded by glob at the rg level too (the
 *    same hard exclusions the JS walker applies) — except when the anchor
 *    itself sits inside node_modules (naming it is the intent; the walk
 *    starts inside it).
 *  · `--hidden` turns on ONLY when a literal dot segment was named (glob or
 *    path). rg's output is then post-filtered by `relVisible` — the global
 *    switch must never widen the visible face beyond the JS rule.
 *  · The user glob is NOT handed to rg (rg anchors globs differently for
 *    explicit file args and silently ignores them there); it is applied by
 *    the JS matcher during post-filtering, so both engines share one
 *    matcher. */
function rgBaseArgs(n: NormalizedGrep, scope: SearchScope, extra: readonly string[]): string[] {
  const args: string[] = ["--color", "never", "--sort", "path", "--no-config", "--no-ignore-global", "--glob", "!**/.git/**"];
  if (!scope.anchorRel.split("/").includes("node_modules")) args.push("--glob", "!**/node_modules/**");
  if (scope.allowed.size > 0) args.push("--hidden");
  if (n.ignoreCase) args.push("--ignore-case");
  args.push(...extra);
  args.push("--", n.pattern);
  // ALWAYS a path argument: ".", not "no argument" (see runRg's stdin note).
  args.push(scope.anchorRel !== "" ? scope.anchorRel : ".");
  return args;
}

/** files_with_matches / count: post-filter rg's path list through the shared
 *  visibility + glob rules, then sort exactly like the JS path does. */
function rgListEntries(n: NormalizedGrep, scope: SearchScope, stdout: string): { path: string; count?: string }[] {
  const filter = n.globArg !== undefined ? makeGlobFilter(n.globArg) : undefined;
  const entries: { path: string; count?: string }[] = [];
  for (const line of stdout.split("\n")) {
    if (line === "") continue;
    let rel = line;
    let count: string | undefined;
    if (n.mode === "count") {
      const i = line.lastIndexOf(":");
      if (i !== -1) { rel = line.slice(0, i); count = line.slice(i + 1); }
    }
    rel = posixRel(rel);
    if (!relVisible(rel, scope)) continue;
    if (filter !== undefined && !filter(rel)) continue;
    entries.push(count === undefined ? { path: rel } : { path: rel, count });
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return entries;
}

interface RgContentEvent {
  readonly rel: string;
  readonly lineNo: number;
  readonly text: string;
  readonly kind: "match" | "context";
}

/** content: parse rg's --json stream, post-filter through the same shared
 *  rules, and normalize each line text exactly like the JS path (trim +
 *  surrogate-safe 500-char cap). One event per line — a line with several
 *  regex hits is still ONE match entry, as in the JS path. Files rg reports
 *  as binary (an `end` event with a non-null `binary_offset`) are dropped:
 *  the JS path skips any file whose content contains NUL. */
function rgContentEvents(n: NormalizedGrep, scope: SearchScope, stdout: string): RgContentEvent[] {
  const filter = n.globArg !== undefined ? makeGlobFilter(n.globArg) : undefined;
  type RgJson = { type?: unknown; data?: { path?: { text?: unknown }; line_number?: unknown; lines?: { text?: unknown }; binary_offset?: unknown } };
  const parsed: RgJson[] = [];
  for (const rawLine of stdout.split("\n")) {
    if (rawLine.trim() === "") continue;
    try { parsed.push(JSON.parse(rawLine) as RgJson); } catch { /* ignore malformed line */ }
  }
  const binary = new Set<string>();
  for (const ev of parsed) {
    if (ev.type !== "end") continue;
    const pathText = ev.data?.path?.text;
    const off = ev.data?.binary_offset;
    if (typeof pathText === "string" && off !== null && off !== undefined) binary.add(posixRel(pathText));
  }
  const events: RgContentEvent[] = [];
  for (const ev of parsed) {
    if (ev.type !== "match" && ev.type !== "context") continue;
    const pathText = ev.data?.path?.text;
    const lineNo = ev.data?.line_number;
    const textRaw = ev.data?.lines?.text;
    if (typeof pathText !== "string" || typeof lineNo !== "number" || typeof textRaw !== "string") continue;
    const rel = posixRel(pathText);
    if (binary.has(rel)) continue;
    if (!relVisible(rel, scope)) continue;
    if (filter !== undefined && !filter(rel)) continue;
    events.push({ rel, lineNo, text: truncateSafe(textRaw.replace(/\r?\n$/, "").trim(), 500), kind: ev.type });
  }
  // JS order: files by UTF-16 code units (Array.prototype.sort), then lines.
  events.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : a.lineNo - b.lineNo));
  return events;
}

async function grepRipgrep(n: NormalizedGrep, scope: SearchScope): Promise<string | undefined> {
  if (n.mode !== "content") {
    // --with-filename: rg omits the filename for an explicit single-file arg
    // in --count mode ("2" instead of "src/p.ts: 2"); the JS path always
    // prints "path: N".
    const extra = n.mode === "count" ? ["--count", "--with-filename"] : ["--files-with-matches"];
    const r = await runRg(rgBaseArgs(n, scope, extra), scope.root);
    if (r === undefined) return undefined;
    if (r.status === 1) return "(no matches)";
    const entries = rgListEntries(n, scope, r.stdout);
    if (entries.length === 0) return "(no matches)";
    const lines = entries.map((e) => (n.mode === "count" ? `${e.path}: ${e.count ?? "0"}` : e.path));
    const kept = n.headLimit === 0 ? lines : lines.slice(0, n.headLimit);
    const truncated = n.headLimit !== 0 && lines.length >= n.headLimit;
    return capOutputLines(kept.join("\n")) + (truncated ? `\n${truncationNote(n.headLimit)}` : "");
  }

  const extra = ["--json", "--line-number", "--with-filename"];
  if (n.contextN > 0) extra.push("--context", String(n.contextN));
  const r = await runRg(rgBaseArgs(n, scope, extra), scope.root);
  if (r === undefined) return undefined;
  if (r.status === 1) return "(no matches)";
  const events = rgContentEvents(n, scope, r.stdout);

  // Reconstruct the JS output shape from rg's events: group by file (sorted
  // by path, line order), keep matches up to head_limit, then render marks
  // (match wins; context lines around KEPT matches only) and "--" separators
  // — byte-identical to grepJs, including the trailing context of the last
  // kept match. rg streams context for matches the limit will drop; building
  // output from the kept set (not from arrival order) is what discards it.
  const byFile = new Map<string, RgContentEvent[]>();
  for (const e of events) {
    const list = byFile.get(e.rel);
    if (list === undefined) byFile.set(e.rel, [e]);
    else list.push(e);
  }
  const outLines: string[] = [];
  let keptTotal = 0;
  let limitReached = false;
  for (const rel of [...byFile.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (limitReached) break;
    const fileEvents = byFile.get(rel) ?? [];
    const textByLine = new Map<number, string>();
    for (const e of fileEvents) textByLine.set(e.lineNo, e.text);
    const keptMatchLines: number[] = [];
    for (const e of fileEvents) {
      if (e.kind !== "match") continue;
      if (n.headLimit !== 0 && keptTotal >= n.headLimit) { limitReached = true; break; }
      keptTotal += 1;
      keptMatchLines.push(e.lineNo);
    }
    if (keptMatchLines.length === 0) continue;
    if (n.contextN === 0) {
      for (const lineNo of keptMatchLines) outLines.push(`${rel}:${lineNo}: ${textByLine.get(lineNo) ?? ""}`);
    } else {
      const marks = new Map<number, "match" | "ctx">();
      for (const i of keptMatchLines) {
        for (let j = i - n.contextN; j <= i + n.contextN; j++) {
          if (j === i) marks.set(j, "match");
          else if (!marks.has(j)) marks.set(j, "ctx");
        }
      }
      let prev = -2;
      for (const j of [...marks.keys()].sort((a, b) => a - b)) {
        if (!textByLine.has(j)) continue; // beyond EOF (no rg event for the line)
        if (prev !== -2 && j > prev + 1) outLines.push("--");
        outLines.push(marks.get(j) === "match" ? `${rel}:${j}: ${textByLine.get(j)}` : `${rel}-${j}- ${textByLine.get(j)}`);
        prev = j;
      }
    }
  }
  if (outLines.length === 0) return "(no matches)";
  const truncated = limitReached || (n.headLimit !== 0 && keptTotal >= n.headLimit);
  return capOutputLines(outLines.join("\n")) + (truncated ? `\n${truncationNote(n.headLimit)}` : "");
}

/** Physical lines as a line-oriented engine (rg) sees them: a trailing "\n"
 *  terminates the last line, it does not start a new empty one, and an empty
 *  file has zero lines. (Plain split("\n") would invent a phantom empty line
 *  at every EOF — matching `^$`, `.*`, or a final empty context line.) */
function splitLines(content: string): string[] {
  if (content === "") return [];
  const lines = content.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Render one file's content-mode output from its kept match line indexes:
 *  marks (match wins; context around kept matches only), "--" gaps at
 *  n.contextN > 0, trimmed texts capped surrogate-safe at 500. */
function appendContentLines(
  outLines: string[],
  rel: string,
  lines: readonly string[],
  matchIdx: readonly number[],
  contextN: number,
): void {
  if (matchIdx.length === 0) return;
  if (contextN === 0) {
    for (const i of matchIdx) outLines.push(`${rel}:${i + 1}: ${truncateSafe((lines[i] ?? "").trim(), 500)}`);
    return;
  }
  const marks = new Map<number, "match" | "ctx">();
  for (const i of matchIdx) {
    const lo = Math.max(0, i - contextN);
    const hi = Math.min(lines.length - 1, i + contextN);
    for (let j = lo; j <= hi; j++) {
      if (j === i) marks.set(j, "match");
      else if (!marks.has(j)) marks.set(j, "ctx");
    }
  }
  let prev = -2;
  for (const j of [...marks.keys()].sort((a, b) => a - b)) {
    if (prev !== -2 && j > prev + 1) outLines.push("--");
    const text = truncateSafe((lines[j] ?? "").trim(), 500);
    outLines.push(marks.get(j) === "match" ? `${rel}:${j + 1}: ${text}` : `${rel}-${j + 1}- ${text}`);
    prev = j;
  }
}

async function grepJs(n: NormalizedGrep, scope: SearchScope, workspaceRoot: string): Promise<string> {
  let files: string[];
  if (scope.anchorIsDir) {
    files = scope.anchorRel === ""
      ? await listWorkspaceFiles(workspaceRoot, scope.allowed)
      : await walkWorkspaceFiles(scope.root, scope.anchorAbs, scope.allowed);
  } else {
    files = [scope.anchorRel];
  }
  const filter = n.globArg !== undefined ? makeGlobFilter(n.globArg) : undefined;
  if (filter !== undefined) files = files.filter(filter);
  files.sort();
  // M6: regex dialect — JS RegExp and ripgrep's regex engine are not fully
  // identical. Byte-for-byte parity holds only for patterns BOTH engines
  // accept with the same semantics: e.g. `\p{L}` without the `u` flag is a
  // literal in JS (we build the RegExp without `u`), lookarounds/backrefs
  // may make rg exit 2 (→ runRg returns undefined → this JS path answers),
  // and rg's default `.` never matches `\n` the same as JS for multiline
  // inputs. Where they diverge, the result is "rg fell back to JS" or a
  // known dialect difference — not a parity failure.
  const re = new RegExp(n.pattern, n.ignoreCase ? "i" : "");

  const outLines: string[] = [];
  let entryCount = 0;
  let limitReached = false;
  for (const rel of files) {
    let content: string;
    try { content = await readFile(join(scope.root, rel), "utf8"); } catch { continue; }
    if (content.includes("\0")) continue;
    const lines = splitLines(content);
    if (n.mode === "content") {
      const matchIdx: number[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? "";
        if (!re.test(line)) continue;
        if (n.headLimit !== 0 && entryCount >= n.headLimit) { limitReached = true; break; }
        entryCount += 1;
        matchIdx.push(i);
      }
      if (matchIdx.length > 0) {
        appendContentLines(outLines, rel, lines, matchIdx, n.contextN);
      }
      if (limitReached) break;
    } else {
      let count = 0;
      for (const line of lines) if (re.test(line)) count += 1;
      if (count === 0) continue;
      if (n.headLimit !== 0 && entryCount >= n.headLimit) { limitReached = true; break; }
      entryCount += 1;
      outLines.push(n.mode === "count" ? `${rel}: ${count}` : rel);
    }
  }
  if (outLines.length === 0) return "(no matches)";
  const truncated = limitReached || (n.headLimit !== 0 && entryCount >= n.headLimit);
  return capOutputLines(outLines.join("\n")) + (truncated ? `\n${truncationNote(n.headLimit)}` : "");
}

/** C2（2026-12-31 读文件 token 效率弧）：格式化结果超过此字符数 → 全文落盘到
 *  会话 spill 目录，结果只带首尾各 2KB 预览 + 路径 + 取回提示。未超限时输出
 *  逐字节不变（下方阈值以下直接 return raw）。 */
export const GREP_SPILL_THRESHOLD_CHARS = 20_000;
export const GREP_SPILL_PREVIEW_CHARS = 2_000;

/** spill 到 `<spillDir>/<sha256-16>.txt`（shell/generic-result 同款缝：mkdir -p，
 *  内容哈希命名，失败 → undefined = fail-open 不 shaping）。 */
function spillGrepOutput(raw: string, spillDir: string): string | undefined {
  try {
    mkdirSync(spillDir, { recursive: true });
    const name = `${createHash("sha256").update(raw).digest("hex").slice(0, 16)}.txt`;
    const path = join(spillDir, name);
    writeFileSync(path, raw, "utf8");
    return path;
  } catch {
    return undefined;
  }
}

/** 超量 shaping：首 2KB + 一行落盘回执 + 尾 2KB + 一行取回提示。 */
export function shapeGrepOutput(raw: string, spillDir?: string): string {
  if (spillDir === undefined || raw.length <= GREP_SPILL_THRESHOLD_CHARS) return raw;
  const path = spillGrepOutput(raw, spillDir);
  if (path === undefined) return raw;
  const head = truncateSafe(raw, GREP_SPILL_PREVIEW_CHARS);
  const tail = truncateTailSafe(raw, GREP_SPILL_PREVIEW_CHARS);
  return `${head}\n… [grep output is ${raw.length} chars — full output saved to ${path}]\n${tail}\n[retrieval: page the full output with read_file {"path": ${JSON.stringify(path)}, "offset": 1, "limit": 200} or sed -n '<start>,<end>p' ${JSON.stringify(path)}]`;
}

export function createGrepTool(options: { workspaceRoot: string; preferRipgrep?: boolean; spillDir?: string }) {
  return buildTool({
    name: "grep",
    promptSnippet: "search file contents by regex",
    // 2026-12-31 读文件 token 效率弧：promptGuidelines 尾项（"After a content
    // hit…"）为 M24 declaration — 模型可见指南字节变化 = 一次性跨版本冷轮
    // （cold turn expected）；会话内冻结。
    // 2027-01-01 A/B 度量后压缩：该指南瘦身（每轮前缀字节）= 另一次跨版本冷轮
    // （cold turn expected）；描述字节不变。
    promptGuidelines: [
      "First pass: output_mode 'files_with_matches' shows where something lives; then 'content' with context shows it in place.",
      "Scope with path/glob when you know the area; raise head_limit when a search hits the cap.",
      "After a content hit, read the hit's range with read_file {path, offset, limit} instead of the whole file.",
    ],
    // 2026-12-28 上下文收集弧：M24 declaration — tool description bytes
    // change = ONE cross-version cold turn (cold turn expected); frozen
    // within a session (the append rides the tools-array tail slot of the
    // M53 §5 audit, never a mid-session change).
    description:
      "Search file contents for a regular expression. Default output_mode 'files_with_matches' returns one matching file path per line; 'content' returns matching lines as 'path:line: text' (context lines use '-' and blocks are separated by '--'); 'count' returns 'path: N' per matching file. " +
      "Scope with path (a directory or file) and glob ('*.ts' matches the basename anywhere; 'src/**/*.ts' matches the workspace-relative path); context=N adds N lines around each content match; case_insensitive=true ignores case. At most head_limit matches (default 100; 0 = no limit); when the limit is reached the result ends with a truncation note. " +
      "Skips node_modules, .git, and hidden files/dirs unless path or glob names one explicitly. " +
      "Example: {pattern: 'TODO\\(\\w+\\):', glob: 'src/**/*.ts', output_mode: 'content'} lists owner-tagged TODOs with line numbers. " +
      "Do NOT use grep to find files by NAME (glob) or to fetch a file's full contents (read_file).",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression to search for." },
        path: { type: "string", description: "Directory or file to search under (workspace-relative or absolute inside the workspace). Default: whole workspace." },
        glob: { type: "string", description: "File filter glob: '*.ts' matches the basename anywhere; 'src/**/*.ts' matches the workspace-relative path." },
        output_mode: { type: "string", description: "'files_with_matches' (default) shows matching file paths, 'content' shows matching lines, 'count' shows a per-file match count.", enum: ["files_with_matches", "content", "count"] },
        context: { type: "number", description: "content mode only: lines of context before and after each match (default 0)." },
        case_insensitive: { type: "boolean", description: "Case-insensitive search (default false)." },
        head_limit: { type: "number", description: "Maximum matching lines/files/count entries to return (default 100; 0 = no limit)." },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
    isReadOnly: () => true,
    isConcurrencySafe: () => true,
    async execute(raw) {
      try {
        const n = normalizeGrepArgs(raw);
        // realpath the root: resolveWorkspacePathProbing returns realpath'd
        // absPaths (macOS /var → /private/var), so anchors must be compared
        // against the same real root or relative() escapes.
        const root = await realpath(resolve(options.workspaceRoot)).catch(() => resolve(options.workspaceRoot));
        const allowed = new Set<string>();
        for (const seg of literalDotSegments(n.globArg ?? "")) allowed.add(seg);
        let anchorAbs = root;
        let anchorIsDir = true;
        let anchorRel = "";
        if (n.pathArg !== undefined) {
          const r = await resolveWorkspacePathProbing(options.workspaceRoot, n.pathArg);
          if (!r.ok) throw new Error(r.error);
          anchorAbs = r.path.absPath;
          const rel = relative(root, anchorAbs).split(sep).join("/");
          // M1: `.git` is HARD-EXCLUDED even when the path names it — checked
          // BEFORE stat so `.git/HEAD` / `.git/nope` never leak whether an
          // entry exists inside .git (same posture as glob.ts:73; both
          // engines answer "(no matches)"). A .git anchor never reaches its
          // contents.
          if (rel.split("/").includes(".git")) return { content: "(no matches)" };
          const st = await stat(r.path.absPath).catch(() => undefined);
          if (st === undefined) throw new Error(`path not found: ${n.pathArg}`);
          anchorIsDir = st.isDirectory();
          anchorRel = rel === "" ? "" : rel;
          // Use the WORKSPACE-RELATIVE spelling for the dot-segment intent —
          // an absolute path carries the root's own dot segments (e.g. a
          // root under /abs/.dotws), which are not the caller naming a dot
          // entry inside the workspace (would silently widen the hidden face).
          for (const seg of literalDotSegments(rel)) allowed.add(seg);
        }
        // NUL-containing (binary) files are invisible to a text grep. The JS
        // walker skips them naturally; rg reports an explicitly named binary
        // file as a match in list modes, so the single-file anchor checks
        // here — one file, both engines, byte-identical.
        if (!anchorIsDir) {
          const bytes = await readFile(anchorAbs).catch(() => undefined);
          if (bytes !== undefined && bytes.includes("\0")) return { content: "(no matches)" };
        }
        const scope: SearchScope = { root, anchorAbs, anchorIsDir, anchorRel, allowed };
        let out: string | undefined;
        if (options.preferRipgrep === true) out = await grepRipgrep(n, scope);
        const content = out ?? (await grepJs(n, scope, options.workspaceRoot));
        return { content: shapeGrepOutput(content, options.spillDir) };
      } catch (err) {
        return { content: `grep failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
  });
}
