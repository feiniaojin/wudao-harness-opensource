import { resolve, relative, sep } from "node:path";
import { realpath, readdir, lstat } from "node:fs/promises";

export type WorkspaceResolution = { ok: true; absPath: string } | { ok: false; error: string };

// Resolve inputPath against workspaceRoot and ensure the real path stays inside the root.
// Returns {ok:false,error} on escape; never throws.
export async function resolveWorkspacePath(workspaceRoot: string, inputPath: string): Promise<WorkspaceResolution> {
  // Normalize root to strip trailing separators - prevents bypass with "/root/"
  workspaceRoot = resolve(workspaceRoot);
  const candidate = resolve(workspaceRoot, inputPath);

  // Fast path: lexical containment check
  const rel = relative(workspaceRoot, candidate);
  if (rel.startsWith(`..${sep}`) || rel === `..`) {
    return { ok: false, error: `path escapes workspace: ${inputPath}` };
  }

  const rootReal = await safeRealpath(workspaceRoot);
  if (rootReal === undefined) {
    return { ok: false, error: `workspace root not found: ${workspaceRoot}` };
  }

  // Walk existing components from the root, verifying each realpath step.
  // This catches symlinked intermediate directories even when the final
  // component (the file being written) does not exist yet.
  // POSIX-only `sep`-based split is acceptable: this repo targets darwin/linux.
  const rootParts = workspaceRoot.split(sep);
  const candParts = candidate.split(sep);
  if (candParts.length <= rootParts.length) {
    // candidate equals the root (true ancestors were rejected by lexical check above)
    const real = await safeRealpath(candidate);
    return real === undefined
      ? { ok: true, absPath: candidate }
      : { ok: true, absPath: real };
  }
  const tail = candParts.slice(rootParts.length); // components under the root
  let verified = rootReal;
  for (let i = 0; i < tail.length; i++) {
    const part = tail[i];
    if (part === undefined || part === "") continue;
    const next = `${verified}${sep}${part}`;
    const real = await safeRealpath(next);
    if (real === undefined) {
      // Component couldn't be realpath'd. Check if it exists at all.
      if (await pathExists(next)) {
        // Name exists but realpath failed → dangling symlink or similar → deny.
        return { ok: false, error: `path escapes workspace (symlink?): ${inputPath}` };
      }
      // Name truly absent: everything after is new — join onto verified.
      const absPath = [verified, ...tail.slice(i)].join(sep);
      return { ok: true, absPath };
    }
    const relReal = relative(rootReal, real);
    if (relReal.startsWith(`..${sep}`) || relReal === "..") {
      return { ok: false, error: `path escapes workspace (symlink?): ${inputPath}` };
    }
    verified = real;
  }
  return { ok: true, absPath: verified };
}

async function safeRealpath(p: string): Promise<string | undefined> {
  try {
    return await realpath(p);
  } catch {
    return undefined;
  }
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

// ── 调研 139 B6（pi ERNDL-1783）：工具路径 Unicode 空格变体族 ──────────────
// CJK 语境下模型打文件路径常混入全角空格（U+3000）或 NBSP/窄空格（U+00A0/
// U+202F）——单拼写直解即「文件不存在」，模型烧多轮自纠。候选拼写族只变
// 给定拼写，绝不变 workspace 根；存在性判定绝不按权限（EACCES/EISDIR 都
// 算「有东西在那」，只有 ENOENT 算不存在——pi round 2 同律）。

const IDEOGRAPHIC_SPACE = "　"; // U+3000

/** `p` 的候选拼写族（纯函数）：原样永远第一，随后全/半角空格互换族
 *  （U+3000→U+0020、U+0020→U+3000）与 NBSP/窄空格→半角（U+00A0/U+202F→
 *  U+0020）。候选去重保序；无可映射字符时只有原样一个。 */
export function pathSpellingCandidates(p: string): string[] {
  const out: string[] = [];
  const add = (s: string): void => {
    if (!out.includes(s)) out.push(s);
  };
  add(p);
  add(p.split(IDEOGRAPHIC_SPACE).join(" "));
  add(p.split(" ").join(IDEOGRAPHIC_SPACE));
  add(p.replace(/[  ]/g, " "));
  return out;
}

/** 存在性判定绝不按权限：lstat 成功 → 存在；只有 ENOENT 算「不存在」，
 *  其余错误（EACCES——不可搜索目录下的文件；ELOOP；ENOTDIR——文件占了
 *  目录位，pi round 2 明文「is an entry」）都算存在。 */
async function namesAnEntry(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException | null)?.code !== "ENOENT";
  }
}

/** 候选拼写探测的结果：`absPath` 是要用的路径（原样，或唯一命中的变体）；
 *  `note` 只在需要回显时出现（唯一命中 / 多义不选边），零命中不带——写面
 *  的新建照旧逐字节不变；`probed` 列出原样 miss 后试过的候选拼写（供读
 *  面的错误附「候选都试过」）。原样命中（快路径）`probed` 为空、无 note。 */
export interface ProbedWorkspacePath {
  readonly absPath: string;
  readonly note?: string;
  readonly probed: readonly string[];
}

export type ProbedResolution = { ok: true; path: ProbedWorkspacePath } | { ok: false; error: string };

/** resolveWorkspacePath 之上的候选拼写探测缝（139 B6）：原样优先、唯一存
 *  在性命中则用、多义绝不静默选边（用原样 + 附提示）、零候选维持原样解
 *  析（原错误由工具面报，`probed` 供其附注）。原样路径存在时走零开销快
 *  路径（一次 lstat，结果与 resolveWorkspacePath 逐字节一致）；逃逸等安
 *  全错误直通原判定，绝不做候选探测。 */
export async function resolveWorkspacePathProbing(workspaceRoot: string, inputPath: string): Promise<ProbedResolution> {
  const direct = await resolveWorkspacePath(workspaceRoot, inputPath);
  if (!direct.ok) return direct;
  // 快路径：原样存在（含 EACCES——按存在处理，行为与探测弧之前一致）。
  if (await namesAnEntry(direct.absPath)) {
    return { ok: true, path: { absPath: direct.absPath, probed: [] } };
  }
  // 原样 miss → 逐一探测候选拼写（原样本身刚判过 miss，跳过）。
  const variants = pathSpellingCandidates(inputPath).filter((c) => c !== inputPath);
  const rootAbs = resolve(workspaceRoot);
  const hits: { spelling: string; absPath: string }[] = [];
  for (const spelling of variants) {
    // 先对词法落点做存在性判定（绝不按权限）；再让变体过同一安全走查
    // （符号链接逃逸的变体不算命中——安全边界优先于可用性）。
    if (!(await namesAnEntry(resolve(rootAbs, spelling)))) continue;
    const r = await resolveWorkspacePath(workspaceRoot, spelling);
    if (r.ok) hits.push({ spelling, absPath: r.absPath });
  }
  if (hits.length === 1) {
    const h = hits[0]!;
    return {
      ok: true,
      path: {
        absPath: h.absPath,
        note: `path '${inputPath}' does not exist on disk; resolved to its unique Unicode-space variant '${h.spelling}'`,
        probed: variants,
      },
    };
  }
  if (hits.length > 1) {
    const list = hits.map((h) => `'${h.spelling}'`).join(", ");
    return {
      ok: true,
      path: {
        absPath: direct.absPath,
        note: `path '${inputPath}' does not exist on disk and multiple Unicode-space variants exist (${list}); using the path exactly as typed — name one explicitly to disambiguate`,
        probed: variants,
      },
    };
  }
  // 零命中：维持原样解析（写面=合法新建；读/编面的原错误由工具附 probed 提示）。
  return { ok: true, path: { absPath: direct.absPath, probed: variants } };
}

// Recursively list regular files under root as paths RELATIVE to root.
// Skips node_modules and dotfile entries. Used by glob/grep.
// ω99-30 (F): `dotDirsAllowed` — the pattern-is-intent seam. A dot entry is
// listed (and a dot directory descended into) ONLY when its name is
// explicitly allow-listed by the caller; glob derives that set from the
// literal dot segments the pattern NAMES (`.wudao/**` enters .wudao — an
// implicit `**/*` names nothing, so the default face is unchanged, byte for
// byte). Absent/empty set = today's behavior; node_modules stays
// unconditionally skipped no matter what the set says.
export async function listWorkspaceFiles(root: string, dotDirsAllowed?: ReadonlySet<string>): Promise<string[]> {
  const out: string[] = [];
  async function walk(dir: string): Promise<void> {
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === "node_modules") continue;
      if (entry.name.startsWith(".") && !(dotDirsAllowed !== undefined && dotDirsAllowed.has(entry.name))) continue;
      const full = dir + "/" + entry.name;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(full.slice(root.length + 1));
    }
  }
  await walk(root);
  return out;
}
