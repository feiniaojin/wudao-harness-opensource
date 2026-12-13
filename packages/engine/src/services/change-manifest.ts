// round5 采纳（helixharness 变更清单封存，engine 侧切片）：
// run 收束时把工作区变更集（staged + unstaged + untracked）封存成内容寻址
// （sha256）清单——「agent 改了什么」的答案可验证，而非口头断言。封存件
// 落会话 JSONL 的 generic entry 车道（append-only）；事后用一份新的
// git status + 文件内容重推导 manifestDigest，与封存的 manifestSha256 对
// 比即可证明期间无人篡改。
//
// 纪律：fail-open（无 git / 非仓库 / git 失败 → undefined，绝不打断 run
// 收束缝）；locale 无关（不解析 stderr/exit-code 文本，仓库存在性走
// rev-parse --git-dir 结构探针——同 git-status-note 的立场）；确定性
// （entries 按 path 排序，序列化键序固定，同清单同 id 逐字节相同）。
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { hardenedGitArgs } from "./git-hardened.js";

const execFileAsync = promisify(execFile);

/** 子进程预算（fail-open on overrun）。 */
const GIT_TIMEOUT_MS = 5000;
/** 清单条目数上限（防御性：巨型 monorepo 的 status 不会无限膨胀封存件）。 */
const MAX_ENTRIES = 2000;

/** generic entry 的 type 字面量（单一来源）。 */
export const CHANGE_MANIFEST_ENTRY_TYPE = "change_manifest";

/** 一条变更记录：path 相对 workspaceRoot；hash 是内容的 sha256（hex）。
 *  D（删除）无内容可寻址——hash/size 缺席；R 记 renamedFrom。 */
export interface ChangeManifestEntry {
  readonly path: string;
  readonly status: "M" | "A" | "D" | "R";
  readonly hash?: string;
  readonly size?: number;
  readonly renamedFrom?: string;
}

export interface ChangeManifest {
  /** 封存锚：HEAD 提交 sha（unborn 仓库为 ""）。 */
  readonly head: string;
  /** 按 path 排序的确定性条目序列。 */
  readonly entries: readonly ChangeManifestEntry[];
}

/** runGit（同 git-status-note 的三态契约）：{stdout} 成功 / null 无 git
 *  二进制 / undefined 失败（调用方决定语义）。 */
async function runGit(args: readonly string[], cwd: string): Promise<{ stdout: string } | null | undefined> {
  try {
    const { stdout } = await execFileAsync("git", hardenedGitArgs(args), {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
      maxBuffer: 1024 * 1024,
    });
    return { stdout: stdout ?? "" };
  } catch (err) {
    if (err !== null && typeof err === "object" && (err as { code?: unknown }).code === "ENOENT") return null;
    return undefined;
  }
}

/** 把 porcelain XY 码映射到 M/A/D/R：优先暂存位 X，工作区位 Y 兜底；
 *  untracked（??）按 A 收录（对「新增」的诚实归类）。 */
function statusLetter(xy: string): "M" | "A" | "D" | "R" {
  const x = xy[0] ?? " ";
  const y = xy[1] ?? " ";
  const c = x !== " " && x !== "?" ? x : y;
  if (c === "A" || c === "?") return "A";
  if (c === "D") return "D";
  if (c === "R" || c === "C") return "R";
  return "M";
}

/** 走 git status（staged + unstaged + untracked），对每个变更文件计算
 *  内容 sha256，产出确定性清单。undefined = 这里没有可封存的 git 事实
 *  （无 git / 非仓库 / status 失败）——fail-open，绝不抛。 */
export async function buildChangeManifest(workspaceRoot: string): Promise<ChangeManifest | undefined> {
  // 仓库存在性：结构探针（locale 无关）。unborn 仓库也算（--git-dir 成功）。
  const gitDir = await runGit(["rev-parse", "--git-dir"], workspaceRoot);
  if (gitDir === null || gitDir === undefined) return undefined;

  const head = await runGit(["rev-parse", "HEAD"], workspaceRoot);
  const headSha = head === undefined || head === null ? "" : (/^[0-9a-f]{7,40}$/.test(head.stdout.trim()) ? head.stdout.trim() : "");

  // -z：NUL 分隔，路径不再被引号转义；rename 的原路径跟在记录后。
  const status = await runGit(["-c", "core.quotepath=false", "status", "--porcelain", "-z", "--untracked-files=all"], workspaceRoot);
  if (status === null || status === undefined) return undefined;

  const parts = status.stdout.split("\0").filter((p) => p !== "");
  const entries: ChangeManifestEntry[] = [];
  for (let i = 0; i < parts.length && entries.length < MAX_ENTRIES; i += 1) {
    const rec = parts[i]!;
    if (rec.length < 3) continue;
    const xy = rec.slice(0, 2);
    const path = rec.slice(3);
    if (path === "") continue;
    const letter = statusLetter(xy);
    // rename/copy 的下一段是原路径（git -z 格式：`XY new\0old`；rename 只
    // 出现在暂存位 X——git status 的工作区位不产 rename 码）。
    let renamedFrom: string | undefined;
    if (xy[0] === "R" || xy[0] === "C") {
      renamedFrom = parts[i + 1];
      i += 1;
    }
    if (letter === "D") {
      entries.push({ path, status: "D" });
      continue;
    }
    // 内容寻址：读当前工作区文件（M/A/R 都有新内容在盘上）。
    let content: Buffer;
    try {
      content = await readFile(join(workspaceRoot, path));
    } catch {
      // 盘上读不到（竞态删除等）：跳过该条——清单只收录可验证的事实。
      continue;
    }
    entries.push({
      path,
      status: letter,
      hash: createHash("sha256").update(content).digest("hex"),
      size: content.byteLength,
      ...(renamedFrom !== undefined ? { renamedFrom } : {}),
    });
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { head: headSha, entries };
}

/** 清单摘要：sha256(canonical JSON{head, entries})——键序由对象字面量
 *  固定，entries 已排序。重推导验证的对比锚。 */
export function manifestDigest(manifest: ChangeManifest): string {
  return createHash("sha256")
    .update(JSON.stringify({ head: manifest.head, entries: manifest.entries }), "utf8")
    .digest("hex");
}

/** 封存：确定性的可序列化字符串（JSON + 顶层 manifestSha256）。同清单同
 *  sessionId → 逐字节相同（时间戳不进摘要——时间线性由 JSONL 行序给出，
 *  封存件本身可在任何时刻重推导复算）。 */
export function sealManifest(manifest: ChangeManifest, sessionId: string): string {
  return JSON.stringify({
    type: CHANGE_MANIFEST_ENTRY_TYPE,
    sessionId,
    head: manifest.head,
    entries: manifest.entries,
    manifestSha256: manifestDigest(manifest),
  });
}

/** 复合缝（driver 收束点的单次调用）：build + seal；无可封存的 git 事实
 *  → undefined（调用方跳过落链）。从不抛。 */
export async function sealWorkspaceChanges(workspaceRoot: string, sessionId: string): Promise<string | undefined> {
  try {
    const manifest = await buildChangeManifest(workspaceRoot);
    if (manifest === undefined) return undefined;
    return sealManifest(manifest, sessionId);
  } catch {
    return undefined; // fail-open：封存失败绝不打断收束缝
  }
}
