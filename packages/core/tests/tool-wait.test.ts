// 139 E17（opencode wait 工具族同形）——wait 工具的纯语义测试：单次工具
// 调用内泊等后台作业、结果内联返回、帽 270s 锚 prompt-cache TTL、仅
// steer/stop 唤醒（signal 面）、内联结果取消排队副本（去重键=作业 id）、
// isReadOnly、同作业双 wait 共享终态。
//
// ω99-101 timing discipline（sleep-tool 同款）：一切时间判定走注入的假时钟
// （只 fake setTimeout/clearTimeout/Date——工具触碰的全部时间源），绝不对
// 墙钟赛跑。wait 的帽/超时形/打断形全是假钟的确定函数。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createWaitTool, WAIT_CAP_MS, type WaitJobs, type WaitJob, type WaitJobTerminal } from "../src/tools/wait.js";

/** A controllable fake job family: resolve() settles the shared terminal. */
function fakeFamily(terminal: Partial<WaitJobTerminal> = {}): {
  jobs: WaitJobs;
  job: WaitJob;
  resolve: (t: Partial<WaitJobTerminal>) => void;
  cancelled: () => string[];
} {
  const merged: WaitJobTerminal = { status: "finished (exit 0)", body: "BUILD OK\n42 passed", terminal: true, ...terminal };
  // terminal:false = the family's honest IMMEDIATE answer (foreign/vanished/
  // already-delivered) — the promise is settled from birth.
  const immediate = merged.terminal === false;
  let settle!: (t: WaitJobTerminal) => void;
  const done = immediate
    ? Promise.resolve(merged)
    : new Promise<WaitJobTerminal>((res) => { settle = res; });
  const handle: WaitJob = { jobId: "job1", label: "persistent shell job1: npm test", done };
  const cancelledIds: string[] = [];
  const jobs: WaitJobs = {
    resolve: (id) => (id === "job1" ? handle : undefined),
    cancelQueued: (id) => { cancelledIds.push(id); },
    hint: () => 'persistent shells: (none live) — shell_start starts one; monitor watches: monitor_list lists them',
  };
  return { jobs, job: handle, resolve: (t) => settle({ ...merged, ...t }), cancelled: () => cancelledIds };
}

describe("wait tool (139 E17)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("pins the cap at 270s, anchored under the 5-minute cache idle floor", () => {
    // 270s = 300s idle floor (DEFAULT_CACHE_CLOCK_POLICY.idleFloorSeconds,
    // compaction/cache-clock.ts) − 30s margin: a wait that returns at the cap
    // leaves the next model call inside the warm-prefix window.
    expect(WAIT_CAP_MS).toBe(270_000);
  });

  it("is a read-only, concurrency-safe, loop-exempt wait", () => {
    const tool = createWaitTool({ jobs: fakeFamily().jobs });
    expect(tool.name).toBe("wait");
    expect(tool.isReadOnly?.({ jobId: "job1" })).toBe(true);
    expect(tool.isConcurrencySafe?.({ jobId: "job1" })).toBe(true);
    expect(tool.isDestructive?.({ jobId: "job1" })).toBe(false);
    expect(tool.isOpenWorld?.({ jobId: "job1" })).toBe(false);
    // timeout→wait again is the designed cadence (shell_read 同款豁免理由)。
    expect(tool.loopExempt?.({ jobId: "job1" })).toBe(true);
  });

  it("returns the job's result INLINE when it completes — no extra model turn", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs });
    const pending = tool.execute({ jobId: "job1" });
    fam.resolve({});
    const r = await pending;
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("job1");
    expect(r.content).toContain("finished (exit 0)");
    expect(r.content).toContain("BUILD OK"); // the body rides inline
  });

  it("cancels the queued notification copies after inlining a terminal result (dedup key = job id)", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs });
    const pending = tool.execute({ jobId: "job1" });
    fam.resolve({});
    await pending;
    expect(fam.cancelled()).toEqual(["job1"]);
  });

  it("does NOT cancel queued copies for a non-terminal honest answer", async () => {
    // foreign/vanished shells answer immediately but are not a terminal the
    // queue would have duplicated — nothing to dedup.
    const fam = fakeFamily({ status: "running (owned by another harness process)", terminal: false });
    const tool = createWaitTool({ jobs: fam.jobs });
    const r = await tool.execute({ jobId: "job1" });
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("another harness process");
    expect(fam.cancelled()).toEqual([]);
  });

  it("returns the TIMEOUT form at the cap — still running, wait again, not an error", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs, capMs: 5_000 });
    const pending = tool.execute({ jobId: "job1" });
    await vi.advanceTimersByTimeAsync(5_000);
    const r = await pending;
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("still running");
    expect(r.content).toContain("5s");
    expect(r.content).toContain('wait');
    // No terminal was returned — nothing cancelled, the job lives on.
    expect(fam.cancelled()).toEqual([]);
  });

  it("honors a shorter timeoutMs, reporting the waited time", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs, capMs: 60_000 });
    const pending = tool.execute({ jobId: "job1", timeoutMs: 2_000 });
    await vi.advanceTimersByTimeAsync(2_000);
    const r = await pending;
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("still running");
    expect(r.content).toContain("2s");
  });

  it("rejects timeoutMs above the cap (an error, not a clamp — monitor ttlMs discipline)", async () => {
    const tool = createWaitTool({ jobs: fakeFamily().jobs });
    const tooBig = await tool.execute({ jobId: "job1", timeoutMs: WAIT_CAP_MS + 1 });
    expect(tooBig.isError).toBe(true);
    expect(tooBig.content).toContain("270000");
    const negative = await tool.execute({ jobId: "job1", timeoutMs: -1 });
    expect(negative.isError).toBe(true);
  });

  it("returns the INTERRUPTED form when the abort signal fires (steer/stop wake)", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs, capMs: 60_000 });
    const ac = new AbortController();
    const pending = tool.execute({ jobId: "job1" }, undefined, ac.signal);
    await vi.advanceTimersByTimeAsync(1_000);
    ac.abort();
    const r = await pending;
    expect(r.isError).toBeUndefined();
    expect(r.content).toContain("interrupted");
    // The job keeps running — no cancel, no terminal claim.
    expect(fam.cancelled()).toEqual([]);
  });

  it("double wait on the same job shares ONE terminal promise (no double registration)", async () => {
    const fam = fakeFamily();
    // Both calls resolve off the SAME done promise the family handed out —
    // the tool must not wrap it in per-call state that could settle twice.
    const tool = createWaitTool({ jobs: fam.jobs });
    const a = tool.execute({ jobId: "job1" });
    const b = tool.execute({ jobId: "job1" });
    fam.resolve({});
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.content).toBe(rb.content);
    // Every waiter that inlined the terminal keys its dedup cancel on the
    // SAME job id; the family's cancel is idempotent (engine test pins that).
    expect(fam.cancelled().every((id) => id === "job1")).toBe(true);
  });

  it("answers an unknown id with the listing hint", async () => {
    const tool = createWaitTool({ jobs: fakeFamily().jobs });
    const r = await tool.execute({ jobId: "nope" });
    expect(r.isError).toBe(true);
    expect(r.content).toContain("nope");
    expect(r.content).toContain("shell_start");
  });

  it("rejects an empty jobId", async () => {
    const tool = createWaitTool({ jobs: fakeFamily().jobs });
    const r = await tool.execute({ jobId: "  " });
    expect(r.isError).toBe(true);
  });

  it("the cap timer never holds the event loop (clear-on-settle discipline)", async () => {
    const fam = fakeFamily();
    const tool = createWaitTool({ jobs: fam.jobs, capMs: 5_000 });
    const pending = tool.execute({ jobId: "job1" });
    // Settle the job well before the cap; advancing far past the cap must
    // change nothing — the cap timer was cleared at settle, not left to fire.
    fam.resolve({});
    const r = await pending;
    expect(r.isError).toBeUndefined();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(fam.cancelled()).toEqual(["job1"]); // still exactly one inline
  });
});
