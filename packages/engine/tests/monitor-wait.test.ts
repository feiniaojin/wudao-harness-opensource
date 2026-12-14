// 139 E17 —— monitor runtime 的 wait 面 + 排队副本取消（去重键=作业 id）+
// engine 侧组合缝（createWaitJobs：持久 shell + monitor 两家）。夹具用
// monitor.ts 的注入缝（fake spawn child、tickMs:0 手动 tick）——确定性，
// 无真子进程。
import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMonitorRuntime, type MonitorChild, type MonitorRuntime } from "../src/services/monitor.js";
import { createWaitJobs } from "../src/services/wait-jobs.js";
import { persistentShellRuntime } from "@wudao-org/core";

/** A fake spawned child: emit() feeds output; close() terminates. */
function fakeChild(): MonitorChild & { emit(text: string): void; close(code: number | null): void } {
  const dataListeners: Array<(chunk: string | Buffer) => void> = [];
  const closeListeners: Array<(code: number | null, signal: string | null) => void> = [];
  const errorListeners: Array<(err: Error) => void> = [];
  return {
    stdout: { on: (_e, l) => { dataListeners.push(l); return undefined; } },
    stderr: null,
    onClose: (l) => { closeListeners.push(l); },
    onError: (l) => { errorListeners.push(l); },
    kill: () => true,
    emit: (text) => { for (const l of dataListeners) l(text); },
    close: (code) => { for (const l of closeListeners) l(code, null); },
  };
}

interface FakeSpawn {
  children: ReturnType<typeof fakeChild>[];
  spawn: (command: string, opts: { cwd: string; env: NodeJS.ProcessEnv; detached: boolean }) => MonitorChild;
}

function fakeSpawn(): FakeSpawn {
  const children: ReturnType<typeof fakeChild>[] = [];
  return {
    children,
    spawn: (_cmd, _opts) => {
      const c = fakeChild();
      children.push(c);
      return c;
    },
  };
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "wudao-monwait-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

function makeRuntime(spawn: FakeSpawn): MonitorRuntime {
  const rt = createMonitorRuntime({
    workspaceRoot: root,
    sessionId: "s1",
    tickMs: 0,
    spawn: spawn.spawn,
  });
  return rt;
}

describe("monitor runtime wait face (139 E17)", () => {
  it("waits a live watch to its terminal event and resolves with the inline terminal", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "npm test", conditions: {}, ttlMs: 60_000 });
    const w = rt.wait(watch.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    spawn.children[0]!.emit("running 42 tests\n");
    spawn.children[0]!.close(0);
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("exit");
    expect(terminal.status).toContain("0");
    expect(terminal.body).toContain("42 tests"); // the ring rides inline
    rt.stop();
  });

  it("double wait on the same watch shares ONE terminal promise", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "make", conditions: {}, ttlMs: 60_000 });
    const a = rt.wait(watch.id);
    const b = rt.wait(watch.id);
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    if (a === undefined || b === undefined) return;
    expect(b.done).toBe(a.done); // shared, no double registration
    spawn.children[0]!.close(1);
    const [ta, tb] = await Promise.all([a.done, b.done]);
    expect(ta).toBe(tb);
    rt.stop();
  });

  it("a queued terminal event answers wait immediately AND its queued copy is cancelled (dedup key = job id)", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "make", conditions: {}, ttlMs: 60_000 });
    spawn.children[0]!.emit("wakeup line\n");
    spawn.children[0]!.close(0);
    // The terminal (and the keyword wake, if armed) sits queued, undrained.
    expect(rt.pending().some((e) => e.watchId === watch.id)).toBe(true);
    const w = rt.wait(watch.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    // Cancel the queued copies: EVERY entry for this job id goes (an earlier
    // wake is redundant noise once the terminal rode inline).
    rt.cancelPending(watch.id);
    expect(rt.pending().some((e) => e.watchId === watch.id)).toBe(false);
    // Other watches' queued events survive untouched.
    const other = await rt.registry().start({ kind: "command", target: "other", conditions: {}, ttlMs: 60_000 });
    spawn.children[1]!.close(0);
    rt.cancelPending(watch.id);
    expect(rt.pending().some((e) => e.watchId === other.id)).toBe(true);
    rt.stop();
  });

  it("cancelPending is idempotent (double wait, double cancel, no error)", () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    expect(() => {
      rt.cancelPending("never-existed");
      rt.cancelPending("never-existed");
    }).not.toThrow();
    rt.stop();
  });

  it("an already-drained terminal answers honestly: already delivered, not re-inlined", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "make", conditions: {}, ttlMs: 60_000 });
    spawn.children[0]!.close(0);
    const drained = rt.takeInjection();
    expect(drained).toBeDefined(); // the terminal event already left the queue
    const w = rt.wait(watch.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(false);
    expect(terminal.status).toContain("already");
    rt.stop();
  });

  it("resolves waiters when the watch is stopped (no wake, asker knows)", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "sleep 60", conditions: {}, ttlMs: 60_000 });
    const w = rt.wait(watch.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    void rt.registry().stop(watch.id);
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("stopped");
    rt.stop();
  });

  it("a wait issued AFTER the stop gets the recorded stopped shape, not a false already-delivered", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const watch = await rt.registry().start({ kind: "command", target: "sleep 60", conditions: {}, ttlMs: 60_000 });
    await rt.registry().stop(watch.id);
    const w = rt.wait(watch.id);
    expect(w).toBeDefined();
    if (w === undefined) return;
    const terminal = await w.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("stopped");
    expect(terminal.status).not.toContain("already ended");
    rt.stop();
  });

  it("returns undefined for an id that was never a watch this session", () => {
    const rt = makeRuntime(fakeSpawn());
    expect(rt.wait("nope1234")).toBeUndefined();
    rt.stop();
  });
});

describe("createWaitJobs composite seam (139 E17)", () => {
  it("resolves persistent shell ids first, then monitor watch ids", async () => {
    const spawn = fakeSpawn();
    const rt = makeRuntime(spawn);
    const jobs = createWaitJobs({ workspaceRoot: root, monitor: rt });
    const shells = persistentShellRuntime(root);
    const sr = shells.start("echo hi");
    expect(sr.ok).toBe(true);
    const watch = await rt.registry().start({ kind: "command", target: "npm test", conditions: {}, ttlMs: 60_000 });
    const shellJob = jobs.resolve(sr.ok ? sr.record.id : "");
    const watchJob = jobs.resolve(watch.id);
    expect(shellJob).toBeDefined();
    expect(watchJob).toBeDefined();
    expect(shellJob?.label).toContain("persistent shell");
    expect(watchJob?.label).toContain("watch");
    expect(jobs.resolve("unknown-00")).toBeUndefined();
    // cancelQueued routes to the monitor family (shell family: no-op).
    expect(() => jobs.cancelQueued(watch.id)).not.toThrow();
    rt.stop();
  });

  it("works without a monitor runtime (shell family alone)", async () => {
    const jobs = createWaitJobs({ workspaceRoot: root });
    const shells = persistentShellRuntime(root);
    const sr = shells.start("true");
    expect(sr.ok).toBe(true);
    const job = jobs.resolve(sr.ok ? sr.record.id : "");
    expect(job).toBeDefined();
    if (job === undefined) return;
    const terminal = await job.done;
    expect(terminal.terminal).toBe(true);
    expect(terminal.status).toContain("exit 0");
    expect(() => jobs.cancelQueued("any")).not.toThrow();
  });
});
