// 调研 139 B6（pi ERNDL-1783）：工具路径 Unicode 空格变体族。
// CJK 语境下模型打文件路径常混入全角空格（U+3000）或 NBSP/窄空格
// （U+00A0/U+202F）——单拼写直解即「文件不存在」，模型烧多轮自纠。
// 四件文件工具（read_file / write_file / edit / glob）共用候选拼写探测：
// 原样优先；唯一存在性命中则用（绝不按权限判存在——EACCES/EISDIR 都算）；
// 多义绝不静默选边（用原样 + 附提示）；零命中维持原错误（附「候选都试过」）。
// grep 无路径参数（内容正则），不在作用面（盘点结论见弧报告）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir, readFile, chmod, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { pathSpellingCandidates, resolveWorkspacePathProbing } from "../src/tools/workspace.js";
import { createReadFileTool } from "../src/tools/read-file.js";
import { createWriteFileTool } from "../src/tools/write-file.js";
import { createEditTool } from "../src/tools/edit.js";
import { createGlobTool } from "../src/tools/glob.js";

const FULL = "　"; // 全角空格
const NBSP = " ";
const NARROW = " ";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "spell-")); });
afterEach(async () => { await chmod(root, 0o755).catch(() => {}); await rm(root, { recursive: true, force: true }); });

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((res, rej) => {
    execFile("git", args, { cwd, env: { ...process.env, LC_ALL: "C" } }, (err, stdout) => {
      if (err) rej(err); else res(String(stdout));
    });
  });
}

describe("pathSpellingCandidates（纯函数）", () => {
  it("半角空格输入：原样第一，随后半→全角互换候选，NBSP 档去重为无操作", () => {
    expect(pathSpellingCandidates(`我的 报告.md`)).toEqual([`我的 报告.md`, `我的${FULL}报告.md`]);
  });
  it("全角空格输入：原样第一，随后全→半角", () => {
    expect(pathSpellingCandidates(`我的${FULL}报告.md`)).toEqual([`我的${FULL}报告.md`, `我的 报告.md`]);
  });
  it("NBSP 与窄空格输入：各自映射到半角", () => {
    expect(pathSpellingCandidates(`a${NBSP}b.md`)).toEqual([`a${NBSP}b.md`, "a b.md"]);
    expect(pathSpellingCandidates(`a${NARROW}b.md`)).toEqual([`a${NARROW}b.md`, "a b.md"]);
  });
  it("混合输入：全→半与半→全两个候选都在，保序去重", () => {
    expect(pathSpellingCandidates(`x${FULL}y z.md`)).toEqual([`x${FULL}y z.md`, "x y z.md", `x${FULL}y${FULL}z.md`]);
  });
  it("无可映射字符：只有原样一个候选", () => {
    expect(pathSpellingCandidates("plain.md")).toEqual(["plain.md"]);
  });
});

describe("resolveWorkspacePathProbing（探测缝）", () => {
  it("原样命中：快路径，absPath 与 resolveWorkspacePath 逐字节一致，无 note 无候选", async () => {
    await writeFile(join(root, "plain.md"), "x");
    const r = await resolveWorkspacePathProbing(root, "plain.md");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.path.absPath).toBe(join(await realpath(root), "plain.md"));
      expect(r.path.note).toBeUndefined();
      expect(r.path.probed).toEqual([]);
    }
  });
  it("文件含半角空格、输入打全角：唯一命中 → 解析到该文件并附 note", async () => {
    await writeFile(join(root, `我的 报告.md`), "x");
    const r = await resolveWorkspacePathProbing(root, `我的${FULL}报告.md`);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.path.absPath).toBe(join(await realpath(root), `我的 报告.md`));
      expect(r.path.note).toContain(`我的 报告.md`);
      expect(r.path.probed.length).toBeGreaterThan(0);
    }
  });
  it("反序同律：文件含全角空格、输入打半角 → 解析到该文件", async () => {
    await writeFile(join(root, `宽${FULL}度.md`), "x");
    const r = await resolveWorkspacePathProbing(root, "宽 度.md");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.path.absPath).toBe(join(await realpath(root), `宽${FULL}度.md`));
  });
  it("NBSP/窄空格输入、文件含半角 → 命中", async () => {
    await writeFile(join(root, "a b.md"), "x");
    const r1 = await resolveWorkspacePathProbing(root, `a${NBSP}b.md`);
    const r2 = await resolveWorkspacePathProbing(root, `a${NARROW}b.md`);
    expect(r1.ok && r1.path.absPath.endsWith("a b.md")).toBe(true);
    expect(r2.ok && r2.path.absPath.endsWith("a b.md")).toBe(true);
  });
  it("两个候选都存在：用原样并附提示，绝不静默选边", async () => {
    await writeFile(join(root, "x y z.md"), "a");
    await writeFile(join(root, `x${FULL}y${FULL}z.md`), "b");
    const r = await resolveWorkspacePathProbing(root, `x${FULL}y z.md`);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.path.absPath).toBe(join(await realpath(root), `x${FULL}y z.md`)); // 原样（不存在）
      expect(r.path.note).toContain("x y z.md");
      expect(r.path.note).toContain(`x${FULL}y${FULL}z.md`);
    }
  });
  it("零候选存在：维持原样解析（原错误由工具面给出），probed 列出试过的候选", async () => {
    const r = await resolveWorkspacePathProbing(root, `zz${FULL}q.md`);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.path.absPath).toBe(join(await realpath(root), `zz${FULL}q.md`));
      expect(r.path.note).toBeUndefined();
      expect(r.path.probed).toEqual(["zz q.md"]);
    }
  });
  it("EISDIR 算存在：变体命中一个目录也计入唯一命中", async () => {
    await mkdir(join(root, "fold er"));
    const r = await resolveWorkspacePathProbing(root, `fold${FULL}er`);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.path.absPath).toBe(join(await realpath(root), "fold er"));
  });
  it("EACCES 算存在：不可搜索目录下的文件走原样快路径（不探测、不误报不存在）", async () => {
    await mkdir(join(root, "dd"));
    await writeFile(join(root, "dd", "f.md"), "x");
    await chmod(join(root, "dd"), 0o000);
    // 无论进程是否有特权：lstat 成功（root）或 EACCES（非 root）都判「存在」
    // → 原样快路径，行为与探测弧之前一致（读错误由后续 open 报）。
    const r = await resolveWorkspacePathProbing(root, "dd/f.md");
    await chmod(join(root, "dd"), 0o755).catch(() => {}); // 还原，afterEach 才能清理
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.path.absPath).toBe(join(await realpath(root), "dd/f.md"));
      expect(r.path.note).toBeUndefined();
      expect(r.path.probed).toEqual([]);
    }
  });
  it("逃逸路径：原错误直通，不做候选探测", async () => {
    const r = await resolveWorkspacePathProbing(root, "../evil.md");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("escapes workspace");
  });
});

describe("read_file（活读面）", () => {
  it("文件含半角空格、模型打全角 → 读到并回显提示", async () => {
    await writeFile(join(root, `我的 报告.md`), "hello cjk\n");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `我的${FULL}报告.md` });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("hello cjk");
    expect(res.content).toContain("[path note:");
    expect(res.content).toContain(`我的 报告.md`);
  });
  it("反序同律：文件含全角、模型打半角 → 读到", async () => {
    await writeFile(join(root, `宽${FULL}度.md`), "reverse ok\n");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "宽 度.md" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("reverse ok");
    expect(res.content).toContain("[path note:");
  });
  it("NBSP 与窄空格族同律", async () => {
    await writeFile(join(root, "a b.md"), "nbsp ok\n");
    const tool = createReadFileTool({ workspaceRoot: root });
    for (const typed of [`a${NBSP}b.md`, `a${NARROW}b.md`]) {
      const res = await tool.execute({ path: typed });
      expect(res.isError).toBeFalsy();
      expect(res.content).toContain("nbsp ok");
    }
  });
  it("原样存在：结果逐字节不变（无任何 note 字节）", async () => {
    await writeFile(join(root, `我的 报告.md`), "byte exact\n");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `我的 报告.md` });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe("byte exact\n");
  });
  it("两个候选都存在 → 原样 ENOENT 错误 + 歧义提示（不静默选边）", async () => {
    await writeFile(join(root, "x y z.md"), "a");
    await writeFile(join(root, `x${FULL}y${FULL}z.md`), "b");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `x${FULL}y z.md` });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("no such file");
    expect(res.content).toContain("x y z.md");
    expect(res.content).toContain(`x${FULL}y${FULL}z.md`);
  });
  it("零候选 → 原拼写 ENOENT 错误 + 候选都试过提示", async () => {
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `zz${FULL}q.md` });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("no such file");
    expect(res.content).toContain(`zz${FULL}q.md`);
    expect(res.content).toContain("zz q.md");
  });
});

describe("read_file（rev 读面）", () => {
  it("rev 分支同律：全角拼写读到半角空格名的历史版本并回显提示", async () => {
    await git(root, ["init"]);
    await writeFile(join(root, `我的 报告.md`), "rev content\n");
    await git(root, ["add", "-A"]);
    await git(root, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "one"]);
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `我的${FULL}报告.md`, rev: "HEAD" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("rev content");
    expect(res.content).toContain("[path note:");
  });
});

describe("write_file", () => {
  it("唯一命中 → 写到既存变体（不另造近似名文件）并附提示", async () => {
    await writeFile(join(root, `旧 文件.md`), "old");
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `旧${FULL}文件.md`, content: "new" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("wrote");
    expect(res.content).toContain("[path note:");
    expect(await readFile(join(root, `旧 文件.md`), "utf8")).toBe("new");
    await rm(join(root, `旧${FULL}文件.md`), { force: true }).catch(() => {});
    // 近似名文件不存在（写在既存变体上）
    let dup = false;
    try { await readFile(join(root, `旧${FULL}文件.md`), "utf8"); dup = true; } catch { /* absent */ }
    expect(dup).toBe(false);
  });
  it("零候选 → 新建照旧，结果逐字节不变（无 note）", async () => {
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `新${FULL}建.md`, content: "x" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toBe(`wrote 新${FULL}建.md`);
    expect(await readFile(join(root, `新${FULL}建.md`), "utf8")).toBe("x");
  });
  it("原样存在 → 结果逐字节不变（回归矩阵）", async () => {
    await writeFile(join(root, "exist.md"), "old");
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "exist.md", content: "new" });
    expect(res.content).toBe("wrote exist.md");
  });
  it("两个候选都存在 → 用原样（新建第三个文件）+ 提示不静默选", async () => {
    await writeFile(join(root, "x y z.md"), "a");
    await writeFile(join(root, `x${FULL}y${FULL}z.md`), "b");
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `x${FULL}y z.md`, content: "c" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("[path note:");
    expect(res.content).toContain("x y z.md");
    expect(await readFile(join(root, `x${FULL}y z.md`), "utf8")).toBe("c");
  });
});

describe("edit", () => {
  it("唯一命中 → 编辑既存变体并附提示", async () => {
    await writeFile(join(root, `我的 报告.md`), "alpha\nbeta\n");
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `我的${FULL}报告.md`, old_string: "alpha", new_string: "gamma" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("(match: exact)");
    expect(res.content).toContain("[path note:");
    expect(await readFile(join(root, `我的 报告.md`), "utf8")).toBe("gamma\nbeta\n");
  });
  it("零候选 → 原错误（原拼写报错）+ 候选都试过", async () => {
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: `ee${FULL}rr.md`, old_string: "a", new_string: "b" });
    expect(res.isError).toBe(true);
    expect(res.content).toContain(`file not found: ee${FULL}rr.md`);
    expect(res.content).toContain("ee rr.md");
  });
  it("原样存在 → 结果不含任何 note 字节（回归矩阵）", async () => {
    await writeFile(join(root, "f.txt"), "foo bar foo");
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "f.txt", old_string: "bar", new_string: "baz" });
    expect(res.isError).toBeFalsy();
    expect(res.content).not.toContain("[path note:");
    expect(res.content).toMatch(/\(match: exact\)/);
  });
});

describe("glob（模式缝）", () => {
  it("模式打全角、目录含半角 → 唯一变体模式命中并附提示", async () => {
    await mkdir(join(root, `我的 报告`));
    await writeFile(join(root, `我的 报告`, "a.txt"), "x");
    const tool = createGlobTool({ workspaceRoot: root });
    const res = await tool.execute({ pattern: `我的${FULL}报告/*.txt` });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain(`我的 报告/a.txt`);
    expect(res.content).toContain("[pattern note:");
  });
  it("原样模式命中 → 结果逐字节不变（无 note）", async () => {
    await mkdir(join(root, `我的 报告`));
    await writeFile(join(root, `我的 报告`, "a.txt"), "x");
    const tool = createGlobTool({ workspaceRoot: root });
    const res = await tool.execute({ pattern: `我的 报告/*.txt` });
    expect(res.content).toBe(`我的 报告/a.txt`);
  });
  it("零变体命中 → (no matches) 逐字节不变", async () => {
    const tool = createGlobTool({ workspaceRoot: root });
    const res = await tool.execute({ pattern: `zz${FULL}q/**` });
    expect(res.content).toBe("(no matches)");
  });
  it("两个变体模式都命中 → 原样 (no matches) + 歧义提示", async () => {
    await mkdir(join(root, "x y z"));
    await writeFile(join(root, "x y z", "a.txt"), "x");
    await mkdir(join(root, `x${FULL}y${FULL}z`));
    await writeFile(join(root, `x${FULL}y${FULL}z`, "b.txt"), "x");
    const tool = createGlobTool({ workspaceRoot: root });
    const res = await tool.execute({ pattern: `x${FULL}y z/*.txt` });
    expect(res.content).toContain("(no matches)");
    expect(res.content).toContain("x y z");
    expect(res.content).toContain(`x${FULL}y${FULL}z`);
  });
});
