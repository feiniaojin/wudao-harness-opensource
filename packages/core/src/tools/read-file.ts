import { createHash } from "node:crypto";
import { readFile, stat, realpath } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { execFile } from "node:child_process";
import { buildTool } from "./tool.js";
import type { AgentMessage } from "../types.js";
import { resolveWorkspacePathProbing } from "./workspace.js";
import { readStateEntry, type ReadStateTable } from "./read-state.js";
import { truncateSafe } from "../text-truncate.js";

// M24 dual cap: the DEFAULT (no explicit limit) read window is the file head,
// 2000 lines / 50KB — whichever fires first. A tail hint tells the model how
// to page the rest with offset=.
const MAX_LINES = 2000;
const MAX_BYTES = 50 * 1024;

// 137 B3 (rev reads): `git show <rev>:./<rel>` blob cap. The child gets 4x
// headroom so a merely-over-cap blob still arrives whole and the cut below
// (line boundary + marker) is the deterministic one; the windowed result then
// flows through the SAME readNumberedWindow/render ladder as a live read.
const REV_BLOB_CAP_BYTES = 2 * 1024 * 1024;
const REV_TIMEOUT_MS = 15_000;

/** Discipline ②: a rev is a single git revision token (branch/tag/SHA or a
 *  space-free reflog form like HEAD~2). Reject anything that could reshape
 *  the argv: a leading `-` (option smuggling), a `:` (moves the `<rev>:<path>`
 *  split point), whitespace/control characters, or `A..B` (git show would
 *  render a commit RANGE, not one blob). Throws; execute's catch converts. */
function revToken(rev: unknown): string {
  if (typeof rev !== "string") throw new Error("rev must be a non-empty git revision (branch/tag/SHA)");
  const fail = (why: string): never => {
    throw new Error(`rev must be ${why} (got ${JSON.stringify(rev).slice(0, 40)})`);
  };
  if (rev.trim() === "") fail("a non-empty git revision (branch/tag/SHA)");
  if (/\s/.test(rev) || /[\u0000-\u001f\u007f-\u009f]/.test(rev)) fail("a single git revision token without whitespace or control characters");
  if (rev.startsWith("-")) fail("a git revision that does not start with '-'");
  if (rev.includes(":")) fail("a git revision without ':' — rev:path would reshape the request");
  if (rev.includes("..")) fail("a single git revision, not a commit range");
  return rev;
}

interface RevBlob {
  readonly content: string;
  readonly truncated: boolean;
  readonly error?: string;
}

/** One `git show <rev>:./<rel>` at the workspace root. Fixed argv (never a
 *  shell — the `./` prefix also keeps the path from parsing as an option),
 *  C-locale env so stderr diagnostics are deterministic across hosts (the
 *  mapping below matches on English text), wall-clock timeout, explicit
 *  child buffer cap. */
function gitShowAtRev(cwd: string, rev: string, relPath: string): Promise<RevBlob> {
  return new Promise((done) => {
    execFile(
      "git",
      ["show", `${rev}:./${relPath}`],
      {
        cwd,
        timeout: REV_TIMEOUT_MS,
        maxBuffer: REV_BLOB_CAP_BYTES * 4,
        windowsHide: true,
        env: { ...process.env, LC_ALL: "C" },
      },
      (err, stdout, stderr) => {
        const out = String(stdout ?? "");
        if (err === null) return done(capRevBlob(out));
        const e = err as NodeJS.ErrnoException & { killed?: boolean; signal?: string };
        if (/maxBuffer length exceeded/.test(e.message) || e.code === "ENOBUFS") {
          return done(capRevBlob(out)); // head kept — cut deterministically below
        }
        if (e.code === "ENOENT") {
          return done({ content: "", truncated: false, error: "git executable not found — rev reads shell out to git" });
        }
        if (e.killed === true || e.signal === "SIGTERM") {
          return done({ content: "", truncated: false, error: `git show timed out after ${REV_TIMEOUT_MS}ms (rev ${rev})` });
        }
        return done({ content: "", truncated: false, error: mapGitShowError(String(stderr ?? ""), rev, relPath) });
      },
    );
  });
}

/** Deterministic in-process cap: cut at the last newline within the cap (a
 *  mid-line/mid-character cut is nothing to page through) and flag the blob
 *  as truncated so every returned window carries the marker. */
function capRevBlob(content: string): RevBlob {
  if (Buffer.byteLength(content, "utf8") <= REV_BLOB_CAP_BYTES) return { content, truncated: false };
  const slice = Buffer.from(content, "utf8").subarray(0, REV_BLOB_CAP_BYTES);
  const lastNl = slice.lastIndexOf(0x0a);
  const head = (lastNl >= 0 ? slice.subarray(0, lastNl + 1) : slice).toString("utf8");
  return { content: head, truncated: true };
}

/** Discipline ⑤: git's fatal diagnostics become clean harness errors, each
 *  with the next step — the shell tool is the escape hatch for everything
 *  git knows that this wrapper does not. */
function mapGitShowError(stderr: string, rev: string, relPath: string): string {
  const first = stderr.split("\n")[0]?.trim() ?? "";
  if (/not a git repository/i.test(first)) {
    return "not a git repository — 'rev' reads need the workspace root to sit inside a git repo (check with: git rev-parse --show-toplevel)";
  }
  if (/invalid object name|unknown revision|bad revision|ambiguous argument/i.test(first)) {
    return `git revision not found: ${rev} — list candidates with the shell tool (e.g. git log --oneline -10, git branch -a, git tag)`;
  }
  if (/does not exist in/i.test(first)) {
    return `path '${relPath}' does not exist in rev ${rev} — it was added later or removed before that rev; trace it with the shell tool: git log --oneline -- ${relPath}`;
  }
  return first === "" ? "git show failed" : first;
}

/** 2026-12-31 读文件 token 效率弧 D：最短行号形态 `N\t`（无补零、无箭头）——
 *  499 行文件 3493→1888 字符（省 ~1,605 字符 ≈ 400 token）。
 *  M24 declaration — tool result 内容变化（不动提示词前缀）；格式本身是
 *  模型可见语义变化 = 一次性跨版本冷点（cold turn expected）。 */
export function addLineNumbers(text: string, startLine: number): string {
  return text
    .split("\n")
    .map((line, i) => `${startLine + i}\t${line}`)
    .join("\n");
}

/** C1：单行超过此字符数在编号渲染里被截断（防压缩后的单行 JS/JSON 灌爆上下文）。 */
export const MAX_LINE_CHARS = 2000;

function capLongLine(line: string): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  return `${truncateSafe(line, MAX_LINE_CHARS)}…(+${line.length - MAX_LINE_CHARS} chars)`;
}

/** 编号窗口文本（不含分页 trailer）：每行 `N\ttext`，超长单行截断带标记。 */
function numberedWindowText(lines: readonly string[], startLine: number): string {
  return addLineNumbers(lines.map(capLongLine).join("\n"), startLine);
}

/** 终审 C1：行边界感知的窗口存在性判定——needle 必须整行命中（行首或
 *  `\n` 之后开始，行尾或 `\n` 之前结束），防 `4\t}` 撞上 `14\t}`、
 *  `2\t` 撞上 `2\tline 2` 这类 `N\t` 行号的子串误判。 */
function containsWindow(hay: string, needle: string): boolean {
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + 1)) {
    const end = i + needle.length;
    if ((i === 0 || hay[i - 1] === "\n") && (end === hay.length || hay[end] === "\n")) return true;
  }
  return false;
}

interface ReadWindowParts {
  readonly lines: readonly string[];
  readonly startLine: number;
  readonly trailer: string;
}

function readWindowParts(content: string, offsetLine?: number, limitLines?: number, path?: string): ReadWindowParts {
  // Pagination: split without the trailing "" a final newline produces.
  const all = content.split("\n");
  if (all.length > 0 && all[all.length - 1] === "") all.pop();
  const totalLines = all.length;
  const start = offsetLine === undefined ? 0 : offsetLine - 1;
  if (start >= totalLines) {
    throw new Error(`offset ${offsetLine} is beyond the end of the file (${totalLines} line${totalLines === 1 ? "" : "s"})`);
  }

  // Line budget: explicit limit wins over the 2000-line default; the 50KB
  // byte cap ALWAYS applies as the hard ceiling. Always keep at least one
  // line, even if a single line exceeds the cap.
  const lineBudget = limitLines ?? MAX_LINES;
  let taken = 0;
  let bytes = 0;
  while (start + taken < totalLines && taken < lineBudget) {
    const lineLen = Buffer.byteLength(all[start + taken] ?? "", "utf8") + (taken > 0 ? 1 : 0);
    if (taken > 0 && bytes + lineLen > MAX_BYTES) break;
    bytes += lineLen;
    taken += 1;
  }

  const window = all.slice(start, start + taken);
  const remainingLines = totalLines - (start + taken);
  if (remainingLines <= 0) return { lines: window, startLine: start + 1, trailer: "" };
  const remainderBytes = all
    .slice(start + taken)
    .reduce((n, l) => n + l.length + 1, 0);
  const kb = Math.round((remainderBytes / 1024) * 10) / 10;
  const nextOffset = start + taken + 1;
  const nextLimit = Math.min(lineBudget, remainingLines);
  const more = `${remainingLines} more line${remainingLines === 1 ? "" : "s"} / ${kb} more KB`;
  // A2（2026-12-31）：有 path 时把续读调用写成可直接执行的一行；mentions
  // 的 readTextWindow 与 rev 读不传 path，保持旧文本（字节不变）。
  const trailer = path === undefined
    ? `\n… (${more} — call again with offset=${nextOffset})`
    : `\n… (${more} — next: read_file {"path": ${JSON.stringify(path)}, "offset": ${nextOffset}, "limit": ${nextLimit}})`;
  return { lines: window, startLine: start + 1, trailer };
}

/** The raw read window — shared verbatim by the CLI's @-mention expansion
 *  (M34 §2): first `limitLines ?? 2000` lines / 50KB (whichever fires first),
 *  verbatim whole content when it fits, and the same paging hint on
 *  truncation. Raw (un-numbered) on purpose — mentions want the file text.
 *  The read_file TOOL renders through readNumberedWindow (CC Read line
 *  numbers). Pure. */
export function readTextWindow(content: string, offsetLine?: number, limitLines?: number): string {
  // Empty file: nothing to page — return it verbatim.
  if (content === "") return content;
  const all = content.split("\n");
  if (all.length > 0 && all[all.length - 1] === "") all.pop();
  const p = readWindowParts(content, offsetLine, limitLines);
  const wholeFile = (offsetLine === undefined || offsetLine === 1) && p.lines.length === all.length;
  return wholeFile ? content : p.lines.join("\n") + p.trailer;
}

/** Numbered rendering — the read_file tool's model-visible output. */
export function readNumberedWindow(content: string, offsetLine?: number, limitLines?: number, path?: string): string {
  if (content === "") return content;
  const p = readWindowParts(content, offsetLine, limitLines, path);
  return numberedWindowText(p.lines, p.startLine) + p.trailer;
}

export function createReadFileTool(options?: {
  workspaceRoot?: string;
  /** M24 B1 zero-repeat elision probe: returns the messages currently visible
   *  to the model (cli wires `() => state.messages`). Absent → never elide
   *  (core keeps zero dependencies; the probe is the caller's to provide). */
  contextProbe?: () => readonly AgentMessage[];
  /** M32 §1 read-freshness table: every successful read records what the
   *  session saw (content hash + mtime + line count + diff snapshot). Shared
   *  with edit/write_file (freshness gate) and the external-change prober. */
  readState?: ReadStateTable;
}) {
  // workspace-ux B2: the root is read at EXECUTION time, not captured here —
  // the cli hands the builtin file tools a live-root options object (a getter
  // property) so an agentRootSwitch re-roots mid-session without rebuilding
  // the tool array (identical behavior for every constant-options caller).
  const contextProbe = options?.contextProbe;
  const readState = options?.readState;
  return buildTool({
    name: "read_file",
    promptSnippet: "read a file's exact content",
    // 2026-12-28 上下文收集弧 4：M24 declaration — tool description bytes
    // change (read_file 939→1028: +行号句) + promptGuidelines 进系统提示词
    // Tool usage 节 (并行读句) = ONE cross-version cold turn (cold turn
    // expected); frozen within a session.
    // 2026-12-31 读文件 token 效率弧 M1：M24 declaration — description bytes
    // change (read_file 1028→1158: N\t 行号 + 2000 字符单行截断 + 可执行续读
    // trailer) = ONE cross-version cold turn (cold turn expected); frozen
    // within a session.
    // 2027-01-01 A/B 度量后压缩：promptGuidelines 第 4 条瘦身（每轮前缀字节）
    // = ONE cross-version cold turn (cold turn expected); 描述字节不变。
    promptGuidelines: [
      "Read a file before editing it, or when you need its exact bytes.",
      "Page large files with offset/limit instead of re-reading from the top.",
      "When several independent files matter, read them in the same turn (parallel calls).",
      "Read narrowly: grep (or outline) first, then read_file {path, offset, limit} only the range you need.",
    ],
    description:
      "Read a file as UTF-8 text. Every line is returned as '<1-based line number>\\t<text>' (line numbers start at offset); a single line over 2000 characters is cut and marked '…(+N chars)'. By default returns the first 2000 lines (or 50KB) — when the result is truncated it ends with a hint like '… (N more lines / M more KB — next: read_file {\"path\": ..., \"offset\": <next>, \"limit\": <n>})': reuse that call to continue. Use offset (1-based line number) and limit (line count) to page through larger files. Re-reading content you already have returns a short '[elided]' stub — pass force=true to re-read it anyway (e.g. when the file changed). " +
      "Pass rev (a git branch/tag/SHA) to read the file as of that revision instead of the working tree — no checkout; requires a git repo. " +
      "Example: {path: 'src/config.ts'} for a first look; {path: 'debug.log', offset: 1200, limit: 100} to page deep into a long file; {path: 'src/config.ts', rev: 'HEAD~1'} to see the previous version. " +
      "Do NOT use read_file to test whether a file exists (glob is cheaper), and do NOT re-read bytes an '[elided]' stub says you already have — force=true is only for content that changed on disk.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or relative file path to read." },
        offset: { type: "number", description: "1-based line number to start reading from (for paging through long files)." },
        limit: { type: "number", description: "Maximum number of lines to return from offset." },
        force: { type: "boolean", description: "Re-read even when the identical content is already in your context (skips elision)." },
        rev: { type: "string", description: "Git revision (branch/tag/SHA) — read the file as of that rev, no checkout needed." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    isReadOnly: () => true,
    isConcurrencySafe: () => true,
    async execute({ path, offset, limit, force, rev }) {
      // 139 B6：路径拼写探测的回显面（声明在 try 外——catch 的 ENOENT 附
      // 注也要读它们）。
      let pathNote: string | undefined;
      let probedVariants: readonly string[] = [];
      try {
        const positiveInt = (name: string, v: unknown): number | undefined => {
          if (v === undefined) return undefined;
          if (typeof v !== "number" || !Number.isInteger(v) || v < 1) {
            throw new Error(`${name} must be a positive integer (got ${String(v)})`);
          }
          return v;
        };
        const offsetLine = positiveInt("offset", offset);
        const limitLines = positiveInt("limit", limit);

        let absPath = path as string;
        const workspaceRoot = options?.workspaceRoot;

        // 137 B3: historical read. The path goes through the SAME
        // resolveWorkspacePath gate as a live read, and git only ever sees
        // the workspace-relative form with an explicit ./ prefix — the
        // boundary is the workspace, not the repo.
        if (rev !== undefined) {
          const gitRev = revToken(rev);
          if (workspaceRoot === undefined) {
            return { content: "read_file failed: rev requires a workspace root (this session has none configured)", isError: true };
          }
          const r = await resolveWorkspacePathProbing(workspaceRoot, path as string);
          if (!r.ok) return { content: `read_file failed: ${r.error}`, isError: true };
          pathNote = r.path.note;
          probedVariants = r.path.probed;
          // resolveWorkspacePath anchors the result at the REAL root (symlink
          // walk) — derive the git-relative form against that same real root,
          // or /var → /private/var style aliases read as escapes.
          const realRoot = await realpath(resolve(workspaceRoot)).catch(() => resolve(workspaceRoot));
          const relPath = relative(realRoot, r.path.absPath).split(sep).join("/");
          if (relPath === "" || relPath === ".." || relPath.startsWith("../")) {
            return { content: `read_file failed: path escapes workspace: ${path}`, isError: true };
          }
          const blob = await gitShowAtRev(realRoot, gitRev, relPath);
          if (blob.error !== undefined) return { content: `read_file failed: ${blob.error}`, isError: true };
          // Discipline ③: NO readState recording — the freshness table
          // describes the LIVE file; a historical view must not satisfy (or
          // poison) the edit/write freshness gate.
          // Discipline ④: NO zero-repeat elision — the stub says "unchanged",
          // which misleads for a historical window; a rev read always
          // returns the full window. Numbered rendering (readNumberedWindow)
          // is shared verbatim with live reads.
          if (blob.content === "") return { content: pathNote !== undefined ? `[path note: ${pathNote}]` : blob.content, provenance: "user-file" };
          let out: string;
          try {
            out = readNumberedWindow(blob.content, offsetLine, limitLines);
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            return { content: `read_file failed: ${message}`, isError: true };
          }
          if (blob.truncated) {
            out += `\n[rev read truncated at ${Math.round(REV_BLOB_CAP_BYTES / 1024)}KB — the file at ${gitRev} is larger; page the rest with the shell tool: git show ${gitRev}:./${relPath} | sed -n '<start>,<end>p']`;
          }
          // 139 B6：rev 读同律回显（唯一变体命中/多义不选边）。
          if (pathNote !== undefined) out += `\n[path note: ${pathNote}]`;
          return { content: out, provenance: "user-file" };
        }

        if (workspaceRoot !== undefined) {
          const r = await resolveWorkspacePathProbing(workspaceRoot, path as string);
          if (!r.ok) return { content: `read_file failed: ${r.error}`, isError: true };
          absPath = r.path.absPath;
          pathNote = r.path.note;
          probedVariants = r.path.probed;
        }
        const content = await readFile(absPath, "utf8");

        // M32 §1: a successful read records what the session saw. Every read
        // (windowed or whole-file) observes the full current file, so the
        // entry always describes the whole file, not just the returned window.
        if (readState !== undefined) {
          const st = await stat(absPath).catch(() => undefined);
          if (st !== undefined) readState.record(absPath, readStateEntry(content, st.mtimeMs));
        }

        // Empty file: nothing to page — return it verbatim (139 B6: a note
        // still rides when the spelling was rescued).
        if (content === "") return { content: pathNote !== undefined ? `[path note: ${pathNote}]` : content, provenance: "user-file" };

        // Pagination: split without the trailing "" a final newline produces.
        let out: string;
        let windowText: string;
        try {
          const p = readWindowParts(content, offsetLine, limitLines, path as string);
          windowText = numberedWindowText(p.lines, p.startLine);
          out = windowText + p.trailer;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return { content: `read_file failed: ${message}`, isError: true };
        }

        // B1 zero-repeat elision: the numbered window text we are about to
        // return is already present in the model-visible messages → replace
        // it with a short stub. Compaction naturally breaks presence (old
        // content is stubbed away), which is the intended fallback to full
        // content.
        // M2（2026-12-31）：比对对象是编号窗口文本（不含分页 trailer）——
        // full 读之后读子区间 elide；反过来子区间→full 不 elide（更大窗口
        // 不是子串）；压缩把旧正文 stub 掉后自然不匹配 → 重读。
        // 终审 C1：`N\t` 行号不再自定界（`4\t` 是 `14\t` 的后缀），裸子串
        // 匹配会把单行窗口误判为「已在上下文」。改为要求命中两侧都是行边界
        // （窗口文本总是消息体整体，或后随 `\n` trailer / `[path note]`）。
        if (!force && contextProbe && windowText.length > 0) {
          const present = contextProbe().some((m) => containsWindow(m.content, windowText));
          if (present) {
            const hash8 = createHash("sha256").update(windowText).digest("hex").slice(0, 8);
            const stub = `[elided] ${path} unchanged — identical content already in your context (pass force=true to re-read; sha256:${hash8})`;
            return {
              content: pathNote !== undefined ? `${stub}\n[path note: ${pathNote}]` : stub,
              isError: false,
            };
          }
        }
        // M49 §4: file bytes are USER-PROVIDED content — the result carries
        // the provenance mark (the elided stub above stays unmarked: it is a
        // harness-generated note, not file bytes).
        return { content: pathNote !== undefined ? `${out}\n[path note: ${pathNote}]` : out, provenance: "user-file" };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // 139 B6：原样 miss 的 ENOENT 维持原拼写报错，附「候选都试过」/
        // 歧义提示（note 优先——多义时它就是下一步指引）。
        const code = (err as NodeJS.ErrnoException | null)?.code;
        let hint = "";
        if (code === "ENOENT" && pathNote !== undefined) hint = ` [path note: ${pathNote}]`;
        else if (code === "ENOENT" && probedVariants.length > 0) hint = ` (Unicode-space variants also tried: ${probedVariants.join(", ")})`;
        return { content: `read_file failed: ${message}${hint}`, isError: true };
      }
    },
  });
}
