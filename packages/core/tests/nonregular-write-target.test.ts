// 调研 139 B4（codex e8bc202b80 "Reject FIFO destinations in exec-server
// writes and copies"）：裸 fs 写入 FIFO/socket/设备目标会让进程无限阻塞
// ——open 永远等不到读者。写家族（write_file / edit / file-history 回滚
// 恢复）必须在任何 open 之前拒绝已存在的非常规目标，测试用有界超时断言
// 「拒绝且不挂死」。符号链接跟随（stat 默认 follow）：链接指向 FIFO 同样
// 拒；指向普通文件照常写。新建路径不受影响；目录目标保持既有 EISDIR 错
// 误；只读工具族不在本弧范围。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, readFile, symlink, lstat, stat } from "node:fs/promises";
import { open, close, constants } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Stats } from "node:fs";
import { createWriteFileTool } from "../src/tools/write-file.js";
import { createEditTool } from "../src/tools/edit.js";
import { createFileHistory } from "../src/tools/file-history.js";
import { nonRegularWriteTarget } from "../src/tools/write-target.js";

let root: string;

beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-fifo-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

/** 挂一个 FIFO（POSIX；本仓目标平台 darwin/linux——见 workspace.ts 注）。 */
function mkfifo(path: string): void {
  execFileSync("mkfifo", [path], { stdio: "ignore" });
}

/** 释放一个可能仍阻塞在 open 上的 FIFO：挂一个非阻塞读者让挂起的写端完
 *  成（codex 测试同款收尾——回归时 worker 才能退出；守卫生效时是 no-op）。 */
async function releaseFifo(path: string): Promise<void> {
  await new Promise<void>((resolve) => {
    open(path, constants.O_RDONLY | constants.O_NONBLOCK, (err, fd) => {
      if (err) { resolve(); return; }
      close(fd, () => resolve());
    });
  });
}

const SETTLE_MS = 2_000;
type FastOutcome<T> = { kind: "value"; value: T } | { kind: "error"; error: unknown } | { kind: "timeout" };
/** 有界结算：promise 必须在 SETTLE_MS 内落定（resolve 与 reject 都算「没挂
 *  死」，由调用方断言是哪种）；超时 → kind:"timeout"（挂死正是本弧要抓的
 *  病）。 */
async function settlesFast<T>(p: Promise<T>): Promise<FastOutcome<T>> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const raced = await Promise.race([
      p.then(
        (value) => ({ timedOut: false as const, value }),
        (error: unknown) => ({ timedOut: false as const, error }),
      ),
      new Promise<{ timedOut: true }>((resolve) => { timer = setTimeout(() => resolve({ timedOut: true }), SETTLE_MS); }),
    ]);
    if (raced.timedOut) return { kind: "timeout" };
    if ("error" in raced) return { kind: "error", error: raced.error };
    return { kind: "value", value: raced.value };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

describe("139 B4 — 写家族拒绝非常规文件目标（截断前）", () => {
  it("write_file 对 FIFO 干净报错且绝不 open（有界超时）", async () => {
    const fifo = join(root, "pipe");
    mkfifo(fifo);
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await settlesFast(tool.execute({ path: "pipe", content: "must not be written" }));
    if (res.kind !== "value") { await releaseFifo(fifo); throw new Error(`write_file blocked on the FIFO (no refusal before open): ${res.kind}`); }
    expect(res.value.isError).toBe(true);
    expect(res.value.content).toContain("named pipe (FIFO)");
    // 拒绝路径根本没写：目标仍是 FIFO（未被截断/替换）。
    expect((await lstat(fifo)).isFIFO()).toBe(true);
  }, 15_000);

  it("edit 对 FIFO 干净报错且读面也不挂（readFile 的 open 同样阻塞）", async () => {
    const fifo = join(root, "pipe");
    mkfifo(fifo);
    const tool = createEditTool({ workspaceRoot: root });
    const res = await settlesFast(tool.execute({ path: "pipe", old_string: "a", new_string: "b" }));
    if (res.kind !== "value") { await releaseFifo(fifo); throw new Error(`edit blocked on the FIFO (no refusal before the read): ${res.kind}`); }
    expect(res.value.isError).toBe(true);
    expect(res.value.content).toContain("named pipe (FIFO)");
    expect((await lstat(fifo)).isFIFO()).toBe(true);
  }, 15_000);

  it("write_file 经符号链接指向 FIFO 同样拒（stat follow）", async () => {
    const fifo = join(root, "pipe");
    mkfifo(fifo);
    await symlink(fifo, join(root, "link.txt"));
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await settlesFast(tool.execute({ path: "link.txt", content: "x" }));
    if (res.kind !== "value") { await releaseFifo(fifo); throw new Error(`write_file blocked on a symlink to a FIFO: ${res.kind}`); }
    expect(res.value.isError).toBe(true);
    expect(res.value.content).toContain("named pipe (FIFO)");
  }, 15_000);

  it("write_file 经符号链接指向普通文件照常写（穿透到真身）", async () => {
    const target = join(root, "real.txt");
    await writeFile(target, "old", "utf8");
    await symlink(target, join(root, "link.txt"));
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "link.txt", content: "new" });
    expect(res.isError).toBeFalsy();
    expect(await readFile(target, "utf8")).toBe("new");
  });

  it("edit 经符号链接指向普通文件照常编辑", async () => {
    const target = join(root, "real.txt");
    await writeFile(target, "alpha beta\n", "utf8");
    await symlink(target, join(root, "elink.txt"));
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "elink.txt", old_string: "beta", new_string: "gamma" });
    expect(res.isError).toBeFalsy();
    expect(await readFile(target, "utf8")).toBe("alpha gamma\n");
  });

  it("新建路径（目标不存在）不受影响——正常 create", async () => {
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "brand/new-file.txt", content: "hello" });
    expect(res.isError).toBeFalsy();
    expect(await readFile(join(root, "brand/new-file.txt"), "utf8")).toBe("hello");
  });

  it("目录目标保持既有错误（EISDIR，不换新文案）", async () => {
    await mkdir(join(root, "adir"));
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "adir", content: "x" });
    expect(res.isError).toBe(true);
    expect(res.content).toContain("EISDIR");
  });

  it("socket/字符设备/块设备同律（mock stat——真机只需 mkfifo 主证）", () => {
    const fake = (active: string): Stats => ({
      isFIFO: () => active === "fifo",
      isSocket: () => active === "socket",
      isCharacterDevice: () => active === "char",
      isBlockDevice: () => active === "block",
      isFile: () => active === "regular",
      isDirectory: () => active === "dir",
    } as unknown as Stats);
    expect(nonRegularWriteTarget(fake("fifo"))).toBe("named pipe (FIFO)");
    expect(nonRegularWriteTarget(fake("socket"))).toBe("socket");
    expect(nonRegularWriteTarget(fake("char"))).toBe("character device");
    expect(nonRegularWriteTarget(fake("block"))).toBe("block device");
    // 常规文件与目录照常放行（目录走既有 EISDIR 自然错误）。
    expect(nonRegularWriteTarget(fake("regular"))).toBeUndefined();
    expect(nonRegularWriteTarget(fake("dir"))).toBeUndefined();
  });

  it("file-history 回滚恢复遇到 FIFO 目标 fail-closed 报错而非挂死", async () => {
    const target = join(root, "tracked.txt");
    await writeFile(target, "v1", "utf8");
    const history = createFileHistory(join(root, ".wudao", "history", "s1"));
    await history.record(target, true, "v1", (await stat(target)).mtimeMs, "write_file");
    await writeFile(target, "v2", "utf8");
    // 外部把目标换成了 FIFO —— 回滚恢复写必须拒绝。
    await rm(target);
    mkfifo(target);
    const res = await settlesFast(history.rewindTo(1));
    if (res.kind === "timeout") { await releaseFifo(target); throw new Error("rewindTo blocked restoring onto a FIFO"); }
    expect(res.kind).toBe("error");
    expect(() => { throw res.kind === "error" ? res.error : undefined; }).toThrow(/named pipe \(FIFO\)/);
    expect((await lstat(target)).isFIFO()).toBe(true);
  }, 15_000);
});
