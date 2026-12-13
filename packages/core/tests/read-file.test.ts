import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdtemp, rm, writeFile, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFile } from "node:child_process";
import { createReadFileTool } from "../src/tools/read-file.js";
import { createReadStateTable } from "../src/tools/read-state.js";
import type { AgentMessage } from "../src/types.js";

const here = dirname(fileURLToPath(import.meta.url));

/** Run git in `cwd` (C locale so diagnostics are deterministic) and resolve
 *  with stdout. Test-fixture helper only — the tool under test shells out on
 *  its own. */
function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, env: { ...process.env, LC_ALL: "C" } }, (err, stdout) => {
      if (err) reject(err);
      else resolve(String(stdout));
    });
  });
}
async function commitAll(cwd: string, message: string): Promise<void> {
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", message]);
}

/** Temp git repo with TWO commits on the same file, plus a branch and a tag
 *  pointing at the first commit — the rev-read fixture (137 B3). */
async function initTwoCommitRepo(): Promise<{ root: string; firstSha: string; branch: string; tag: string }> {
  const root = await mkdtemp(join(tmpdir(), "gitws-"));
  await git(root, ["init"]);
  await writeFile(join(root, "story.txt"), "version one\n");
  await commitAll(root, "one");
  const firstSha = (await git(root, ["rev-parse", "HEAD"])).trim();
  await writeFile(join(root, "story.txt"), "version two\n");
  await commitAll(root, "two");
  await git(root, ["branch", "hist-branch", firstSha]);
  await git(root, ["tag", "hist-tag", firstSha]);
  return { root, firstSha, branch: "hist-branch", tag: "hist-tag" };
}

describe("read_file tool", () => {
  it("reads a file as utf-8 text", async () => {
    const tool = createReadFileTool();
    const path = join(here, "fixtures", "sample.txt");
    const res = await tool.execute({ path });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("the quick brown fox");
  });

  it("returns an error result for a missing file (does not throw)", async () => {
    const tool = createReadFileTool();
    const res = await tool.execute({ path: join(here, "fixtures", "does-not-exist.txt") });
    expect(res.isError).toBe(true);
  });

  it("is a read-only tool", () => {
    const tool = createReadFileTool();
    expect(tool.isReadOnly?.({ path: "x" })).toBe(true);
  });
});

describe("read_file workspace confinement", () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  it("rejects an absolute path outside the root", async () => {
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: join(tmpdir(), "outside.txt") });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("escapes workspace");
  });

  it("reads a relative path inside the root", async () => {
    await writeFile(join(root, "inside.txt"), "confined content");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "inside.txt" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("confined content");
  });

  it("reads an absolute path inside the root", async () => {
    await writeFile(join(root, "abs.txt"), "abs content");
    const tool = createReadFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: join(root, "abs.txt") });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("abs content");
  });

  it("denies an existing symlink inside the root pointing outside", async () => {
    const outside = await mkdtemp(join(tmpdir(), "out-"));
    try {
      await writeFile(join(outside, "secret.txt"), "stolen");
      await symlink(join(outside, "secret.txt"), join(root, "leak.txt"));
      const tool = createReadFileTool({ workspaceRoot: root });
      const res = await tool.execute({ path: "leak.txt" });
      expect(res.isError).toBe(true);
      expect(res.content).toContain("escapes workspace");
      expect(res.content).not.toContain("stolen");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("reads a plain file inside the root while an outside file with the same name exists", async () => {
    const outside = await mkdtemp(join(tmpdir(), "out-"));
    try {
      await writeFile(join(root, "real.txt"), "in-root");
      await writeFile(join(outside, "real.txt"), "outside");
      const tool = createReadFileTool({ workspaceRoot: root });
      const res = await tool.execute({ path: "real.txt" });
      expect(res.isError).toBeFalsy();
      expect(res.content).toContain("in-root");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("read_file rev (historical reads — 137 B3)", () => {
  let fx: { root: string; firstSha: string; branch: string; tag: string };
  beforeEach(async () => {
    fx = await initTwoCommitRepo();
  });
  afterEach(async () => {
    await rm(fx.root, { recursive: true, force: true });
  });

  it("reads the file as of a commit SHA — no checkout, working tree untouched", async () => {
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    const res = await tool.execute({ path: "story.txt", rev: fx.firstSha });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("version one");
    expect(res.content).not.toContain("version two");
  });

  it("reads by branch and by tag the same way; HEAD reads the last commit", async () => {
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    expect((await tool.execute({ path: "story.txt", rev: fx.branch })).content).toContain("version one");
    expect((await tool.execute({ path: "story.txt", rev: fx.tag })).content).toContain("version one");
    expect((await tool.execute({ path: "story.txt", rev: "HEAD" })).content).toContain("version two");
  });

  it("reads a file that no longer exists in the working tree", async () => {
    await writeFile(join(fx.root, "gone.txt"), "lost content\n");
    await commitAll(fx.root, "add gone");
    await rm(join(fx.root, "gone.txt"));
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    const res = await tool.execute({ path: "gone.txt", rev: "HEAD" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("lost content");
  });

  it("pages a large historical file with offset/limit — same window shape as live reads", async () => {
    const lines = Array.from({ length: 3000 }, (_, i) => `line ${i + 1}`);
    await writeFile(join(fx.root, "big.txt"), `${lines.join("\n")}\n`);
    await commitAll(fx.root, "big");
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    const head = await tool.execute({ path: "big.txt", rev: "HEAD" });
    expect(head.isError).toBeFalsy();
    expect(head.content).toContain("line 1\n");
    expect(head.content).toContain("more line"); // the same paging hint, not a raw dump
    const page = await tool.execute({ path: "big.txt", rev: "HEAD", offset: 2001, limit: 5 });
    expect(page.isError).toBeFalsy();
    expect(page.content).toContain("line 2001");
    const beyond = await tool.execute({ path: "big.txt", rev: "HEAD", offset: 5000 });
    expect(beyond.isError).toBe(true);
    expect(beyond.content).toContain("beyond the end");
  });

  it("rejects workspace escapes under rev exactly like live reads", async () => {
    const outside = await mkdtemp(join(tmpdir(), "out-"));
    try {
      await writeFile(join(outside, "outside.txt"), "escaped");
      const tool = createReadFileTool({ workspaceRoot: fx.root });
      const up = await tool.execute({ path: "../outside.txt", rev: "HEAD" });
      expect(up.isError).toBe(true);
      expect(up.content).toContain("escapes workspace");
      expect(up.content).not.toContain("escaped");
      const abs = await tool.execute({ path: join(outside, "outside.txt"), rev: "HEAD" });
      expect(abs.isError).toBe(true);
      expect(abs.content).toContain("escapes workspace");
      expect(abs.content).not.toContain("escaped");
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("rejects malformed rev tokens (blank/whitespace/control/leading dash/colon/range)", async () => {
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    for (const bad of ["", "   ", "HEAD x", "v1\n", "-HEAD", "a:b", "A..B"]) {
      const res = await tool.execute({ path: "story.txt", rev: bad });
      expect(res.isError, `rev=${JSON.stringify(bad)}`).toBe(true);
      expect(res.content, `rev=${JSON.stringify(bad)}`).toContain("rev");
    }
  });

  it("errors cleanly outside a git repository", async () => {
    const plain = await mkdtemp(join(tmpdir(), "nogit-"));
    try {
      await writeFile(join(plain, "f.txt"), "plain");
      const tool = createReadFileTool({ workspaceRoot: plain });
      const res = await tool.execute({ path: "f.txt", rev: "HEAD" });
      expect(res.isError).toBe(true);
      expect(res.content).toContain("not a git repository");
    } finally {
      await rm(plain, { recursive: true, force: true });
    }
  });

  it("errors cleanly for an unknown rev and for a path missing at that rev (with next-step hint)", async () => {
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    const badRev = await tool.execute({ path: "story.txt", rev: "nosuchrev" });
    expect(badRev.isError).toBe(true);
    expect(badRev.content).toContain("revision not found");
    expect(badRev.content).toContain("git log");
    const missing = await tool.execute({ path: "never-added.txt", rev: fx.firstSha });
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain("does not exist");
  });

  it("stays a read-only tool with rev present — no write-approval face", () => {
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    expect(tool.isReadOnly?.({ path: "story.txt", rev: "HEAD" })).toBe(true);
  });

  it("never records readState for rev reads (freshness table describes the LIVE file)", async () => {
    const readState = createReadStateTable();
    const tool = createReadFileTool({ workspaceRoot: fx.root, readState });
    await tool.execute({ path: "story.txt", rev: fx.firstSha });
    expect(readState.entries().size).toBe(0);
    await tool.execute({ path: "story.txt" }); // control: the live read still records
    expect([...readState.entries().keys()].some((k) => k.endsWith("story.txt"))).toBe(true);
  });

  it("bypasses zero-repeat elision for rev reads (the 'unchanged' stub would mislead)", async () => {
    const seen: string[] = [];
    const tool = createReadFileTool({
      workspaceRoot: fx.root,
      contextProbe: () => seen.map((content) => ({ role: "user", content }) as AgentMessage),
    });
    const first = await tool.execute({ path: "story.txt", rev: fx.firstSha });
    seen.push(String(first.content));
    const second = await tool.execute({ path: "story.txt", rev: fx.firstSha });
    expect(second.isError).toBeFalsy();
    expect(second.content).not.toContain("[elided]");
    expect(second.content).toContain("version one");
    // control: the same probe DOES elide an identical live re-read
    const live1 = await tool.execute({ path: "story.txt" });
    seen.push(String(live1.content));
    const live2 = await tool.execute({ path: "story.txt" });
    expect(live2.content).toContain("[elided]");
  });

  it("caps git show output at the in-process byte cap with a truncation marker", async () => {
    const chunk = "x".repeat(1000);
    const huge = `${Array.from({ length: 2600 }, () => chunk).join("\n")}\n`; // ~2.6MB > cap
    await writeFile(join(fx.root, "huge.txt"), huge);
    await commitAll(fx.root, "huge");
    const tool = createReadFileTool({ workspaceRoot: fx.root });
    const res = await tool.execute({ path: "huge.txt", rev: "HEAD" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("truncated");
    expect(res.content.length).toBeLessThan(60 * 1024); // windowed, not the raw blob
  });
});
