// 139 E17 —— 持久 shell runtime 的 wait 面：单次工具调用内泊等一个持久
// shell 的终态（close/error），终态摘要（exit code + 封顶窗口）内联返回。
// 纪律：同 id 多 wait 共享同一个终态 promise（memoize 在 LiveShell 上，
// 不重复注册）；未知 id → undefined（工具层报 unknown）；已收尾 → 立即
// 解析；外进程持有/进程已消失 → 立即诚实答（terminal:false，无终态可等）。
// 夹具写真 sh 子进程（persistent-shell.test.ts 的真子进程纪律）。
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { persistentShellDir, persistentShellRuntime, shellRecordIdentity } from "../src/index.js";

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "wudao-pshellwait-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

/** 直接落一份「已收尾」的三件套（不spawn—— finished 车道的最小夹具）。 */
async function seedFinishedShell(id: string, command: string, rc: number, out: string): Promise<void> {
  const dir = persistentShellDir(root);
  const { mkdirSync, writeFileSync } = await import("node:fs");
  mkdirSync(dir, { recursive: true });
  const createdAt = new Date().toISOString();
  const identity = shellRecordIdentity(command, createdAt);
  await writeFile(join(dir, `${id}.json`), JSON.stringify({ id, createdAt, command, identity, lastSeenAt: createdAt }), "utf8");
  await writeFile(join(dir, `${id}.out`), out, "utf8");
  await writeFile(join(dir, `${id}.rc`), String(rc), "utf8");
}

describe("persistent shell wait face (139 E17)", () => {
  it("waits a live shell to its terminal state and returns exit + output inline", async () => {
    const runtime = persistentShellRuntime(root);
    const r = runtime.start("echo HELLO-FROM-WAIT && sleep 0.15");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const id = r.record.id;
    const w = runtime.wait(id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("exit 0");
    expect(terminal.body).toContain("HELLO-FROM-WAIT"); // the window rides inline
    expect(w.label).toContain(id);
    expect(w.label).toContain("echo HELLO-FROM-WAIT");
  }, 10_000);

  it("double wait on the same live shell shares ONE terminal promise", async () => {
    const runtime = persistentShellRuntime(root);
    const r = runtime.start("sleep 0.15");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const a = runtime.wait(r.record.id);
    const b = runtime.wait(r.record.id);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (a === undefined || b === undefined) return;
    // 共享同一 promise 对象——不重复注册（E17 纪律 4）。
    expect(b.done).toBe(a.done);
    const [ta, tb] = await Promise.all([a.done, b.done]);
    expect(ta).toBe(tb);
  }, 10_000);

  it("resolves immediately for an already-finished shell", async () => {
    await seedFinishedShell("f1n1sh3d1234", "make build", 2, "cc -c main.c\nerror: boom\n");
    const runtime = persistentShellRuntime(root);
    const w = runtime.wait("f1n1sh3d1234");
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("exit 2");
    expect(terminal.body).toContain("error: boom");
  });

  it("answers a vanished shell honestly (immediate, not waitable)", async () => {
    // A record with no .rc, not owned here, lastSeenAt far past the grace
    // window — statusOf() reads vanished; wait() must answer immediately
    // (terminal:false) instead of parking on a process we cannot observe.
    await seedFinishedShell("d34d0000beef", "tail -f log", 0, "");
    const dir = persistentShellDir(root);
    const { rmSync } = await import("node:fs");
    rmSync(join(dir, "d34d0000beef.rc")); // running-looking: no rc on disk
    const raw = JSON.parse(await (await import("node:fs/promises")).readFile(join(dir, "d34d0000beef.json"), "utf8")) as { lastSeenAt: string };
    raw.lastSeenAt = new Date(Date.now() - 10 * 60_000).toISOString(); // past grace
    await writeFile(join(dir, "d34d0000beef.json"), JSON.stringify(raw), "utf8");
    const runtime = persistentShellRuntime(root);
    const w = runtime.wait("d34d0000beef");
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(false);
    expect(terminal.status).toContain("已消失");
  });

  it("returns undefined for an unknown id", () => {
    const runtime = persistentShellRuntime(root);
    expect(runtime.wait("nosuchshell00")).toBeUndefined();
  });

  it("a stop() while waiting settles the waiters with the stop outcome", async () => {
    const runtime = persistentShellRuntime(root);
    const r = runtime.start("sleep 5");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const id = r.record.id;
    const w = runtime.wait(id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    void runtime.stop(id); // signal on the next tick path
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toMatch(/exit|stopped|-1|killed/);
  }, 10_000);

  it("waits settle even when the child dies on its own mid-wait", async () => {
    const runtime = persistentShellRuntime(root);
    const r = runtime.start("sleep 0.1 && exit 3");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = runtime.wait(r.record.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("exit 3");
    await wait(30); // let the close path finish bookkeeping
  }, 10_000);
});
