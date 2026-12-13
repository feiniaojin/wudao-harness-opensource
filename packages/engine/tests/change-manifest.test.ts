// round5 采纳（helixharness 变更清单封存）：run 收束时把工作区的变更集
// （staged + unstaged + untracked）封存成内容寻址（sha256）清单，落进会话
// JSONL 的 generic entry 车道——事后可用一份新的 git status 重推导验证，
// 而不是听信口头断言（本文件只测纯函数面：build/seal/防篡改；driver 装配面在
// change-manifest-wiring.test.ts）。全部确定性、零模型。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";

const execFileAsync = promisify(execFile);

let root: string;

async function git(args: string[], cwd = root): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, encoding: "utf8" });
  return stdout;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "change-manifest-"));
  await git(["init", "-q"]);
  await git(["config", "user.email", "t@example.com"]);
  await git(["config", "user.name", "t"]);
  await writeFile(join(root, "base.txt"), "base\n", "utf8");
  await git(["add", "."]);
  await git(["commit", "-q", "-m", "base"]);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const sha = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

// 动态 import：模块尚不存在时让 vitest 报失败（TDD 红），而不是收集期崩。
async function importModule() {
  return await import("../src/services/change-manifest.js");
}

describe("buildChangeManifest — git status 三态全覆盖 + 内容寻址", () => {
  it("M/A/D/R/untracked 全收录：hash=内容 sha256、size=字节数、D 无 hash、按 path 排序", async () => {
    const { buildChangeManifest } = await importModule();
    // M：改已跟踪文件
    await writeFile(join(root, "base.txt"), "base-modified\n", "utf8");
    // D：删已跟踪文件
    await writeFile(join(root, "gone.txt"), "gone\n", "utf8");
    await git(["add", "gone.txt"]);
    await git(["commit", "-q", "-m", "add gone"]);
    await rm(join(root, "gone.txt"));
    // R：暂存重命名（git 在 status 里认出相似度）
    await writeFile(join(root, "ren.txt"), "ren-content\n", "utf8");
    await git(["add", "ren.txt"]);
    await git(["commit", "-q", "-m", "add ren"]);
    await execFileAsync("git", ["mv", "ren.txt", "renamed.txt"], { cwd: root });
    // A：暂存新文件（放在最后一个 commit 之后 add，才能保持 staged 状态）
    await writeFile(join(root, "staged-new.txt"), "staged\n", "utf8");
    await git(["add", "staged-new.txt"]);
    // untracked
    await writeFile(join(root, "untracked.txt"), "untracked\n", "utf8");

    const m = await buildChangeManifest(root);
    expect(m).toBeDefined();
    const manifest = m!;
    expect(manifest.head).toMatch(/^[0-9a-f]{40}$/);
    const byPath = new Map(manifest.entries.map((e: { path: string }) => [e.path, e]));
    // M
    expect(byPath.get("base.txt")).toMatchObject({ status: "M", hash: sha("base-modified\n"), size: 14 });
    // A（staged-new）与 untracked（按 A 收录）
    expect(byPath.get("staged-new.txt")).toMatchObject({ status: "A", hash: sha("staged\n") });
    expect(byPath.get("untracked.txt")).toMatchObject({ status: "A", hash: sha("untracked\n") });
    // D：无 hash/size
    expect(byPath.get("gone.txt")).toMatchObject({ status: "D" });
    expect((byPath.get("gone.txt") as { hash?: unknown }).hash).toBeUndefined();
    // R：新路径收录 + renamedFrom
    expect(byPath.get("renamed.txt")).toMatchObject({ status: "R", hash: sha("ren-content\n"), renamedFrom: "ren.txt" });
    // 排序确定性
    const paths = manifest.entries.map((e: { path: string }) => e.path);
    expect(paths).toEqual([...paths].sort());
  });

  it("干净树 → 空清单（entries: []）；非 git 目录 → undefined（fail-open，不封存）", async () => {
    const { buildChangeManifest } = await importModule();
    const clean = await buildChangeManifest(root);
    expect(clean!.entries).toEqual([]);
    const plain = await mkdtemp(join(tmpdir(), "not-a-repo-"));
    try {
      expect(await buildChangeManifest(plain)).toBeUndefined();
    } finally {
      await rm(plain, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("sealManifest — 确定性封存 + 重推导验证", () => {
  it("同清单同 sessionId → 逐字节相同；sessionId 变 → 摘要变；digest 可由清单重算", async () => {
    const { buildChangeManifest, sealManifest, manifestDigest } = await importModule();
    await writeFile(join(root, "a.txt"), "aaa\n", "utf8");
    const m1 = (await buildChangeManifest(root))!;
    const s1 = sealManifest(m1, "sess-1");
    const s1b = sealManifest(m1, "sess-1");
    expect(s1).toBe(s1b);
    const sealed = JSON.parse(s1);
    expect(sealed.type).toBe("change_manifest");
    expect(sealed.sessionId).toBe("sess-1");
    expect(sealed.manifestSha256).toBe(manifestDigest(m1));
    expect(sealed.entries.length).toBe(1);
    // digest 是内容寻址（head+entries）——不含 sessionId；会话身份在封存件
    // 顶层各自携带（同内容跨会话共享 digest 正是内容寻址的语义）。
    expect(JSON.parse(sealManifest(m1, "sess-2")).sessionId).toBe("sess-2");
    expect(JSON.parse(sealManifest(m1, "sess-2")).manifestSha256).toBe(sealed.manifestSha256);
  });

  it("封存后篡改文件 → 重推导的清单摘要不同（内容寻址的可验证性）", async () => {
    const { buildChangeManifest, sealManifest, manifestDigest } = await importModule();
    await writeFile(join(root, "a.txt"), "before\n", "utf8");
    const before = (await buildChangeManifest(root))!;
    const sealed = JSON.parse(sealManifest(before, "sess-1"));
    // 事后用户改了文件
    await writeFile(join(root, "a.txt"), "after-tamper\n", "utf8");
    const after = (await buildChangeManifest(root))!;
    expect(manifestDigest(after)).not.toBe(sealed.manifestSha256);
  });
});

describe("sealWorkspaceChanges — 复合缝（build+seal，非仓库不抛）", () => {
  it("返回封存串；非仓库返回 undefined", async () => {
    const { sealWorkspaceChanges } = await importModule();
    await writeFile(join(root, "w.txt"), "w\n", "utf8");
    const sealed = await sealWorkspaceChanges(root, "sess-9");
    expect(sealed).toBeDefined();
    expect(JSON.parse(sealed!).type).toBe("change_manifest");
    const plain = await mkdtemp(join(tmpdir(), "not-a-repo-2-"));
    try {
      expect(await sealWorkspaceChanges(plain, "sess-9")).toBeUndefined();
    } finally {
      await rm(plain, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
