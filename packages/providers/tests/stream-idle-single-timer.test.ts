// 调研 139 C8（qwen 1f0463a8）— 流空闲守卫单定时器自重武装的性能弧钉。
// 行为弧的验收主体是既有 idle-watchdog.test.ts / stream-idle-dual.test.ts
// 家族（语义逐字节不变，全绿即行为验收）；本文件钉的是新增机械面：
//   1. setTimeout 调用计数 —— 每档每流 O(1) 次 set（token 级热循环零重建，
//      qwen 修法的核心收益）；100 chunk 只允许小常数次 set。
//   2. dispose 后无悬挂 timer（fake timers 计数钉）。
//   3. 软档行为钉 —— 每 gap 至多警示一次、跨 gap 时间线累积。
//   4. 硬档行为钉 —— 死线锚 gap 起点（软唤醒不滑移）、先拒绝后 cancel。
//   5. 消费者持有 chunk 期间的触发不动作也不计消费者时间（qwen：consumer
//      time never charged），下一轮 arm 满额重挂。
import { describe, it, expect, afterEach, vi } from "vitest";
import { createStreamIdleGuard, StreamIdleError } from "../src/stream-idle.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("single-timer self-rearming guard (调研 139 C8 / qwen 1f0463a8)", () => {
  it("a 100-chunk hot loop costs O(1) setTimeout calls — one timer per tier per stream", async () => {
    vi.useFakeTimers();
    const guard = createStreamIdleGuard({ softMs: 90_000, hardMs: 300_000 }, {});
    const setSpy = vi.spyOn(globalThis, "setTimeout");
    const before = setSpy.mock.calls.length;
    for (let i = 0; i < 100; i++) {
      guard.arm();
      // The read resolves immediately (microtask) — no timer machinery runs.
      await guard.race(Promise.resolve({ done: false, value: new Uint8Array(8) }));
      guard.chunk(8);
    }
    // 旧形态这里是 2×100 次 setTimeout + 2×100 次 clearTimeout + 100 个新
    // hardRace Promise；单定时器自重武装后整条热循环只有首 arm 的两档 set。
    expect(setSpy.mock.calls.length - before).toBe(2);
    expect(vi.getTimerCount()).toBe(2); // 两档各恰一个 pending timer
    guard.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("dispose leaves no dangling timer after mid-gap self-rearms", async () => {
    vi.useFakeTimers();
    const guard = createStreamIdleGuard({ softMs: 1_000, hardMs: 300_000 }, {});
    guard.arm();
    // Drive both tiers through a re-arm cycle: chunk at 500ms pushes the soft
    // deadline to 1500 while its timer still holds the original 1000ms slot —
    // the fire at t=1000 must self-rearm for the 500ms remainder.
    await vi.advanceTimersByTimeAsync(500);
    guard.chunk(4);
    guard.arm();
    await vi.advanceTimersByTimeAsync(1_000); // t=1500: the re-armed soft fires
    guard.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("soft tier: warns at most once per silent gap; the timeline accumulates across gaps", async () => {
    vi.useFakeTimers();
    const warns: Array<{ idleMs: number; bytesSoFar: number; softWarns: readonly number[] }> = [];
    const guard = createStreamIdleGuard(
      { softMs: 1_000, hardMs: 10_000 },
      { onSoftWarning: (w) => warns.push({ idleMs: w.idleMs, bytesSoFar: w.bytesSoFar, softWarns: w.softWarns }) },
    );
    guard.arm();
    await vi.advanceTimersByTimeAsync(3_500); // 3.5× soft 的静默：只警示一次
    expect(warns).toEqual([{ idleMs: 1_000, bytesSoFar: 0, softWarns: [1_000] }]);
    guard.chunk(5); // gap 结束：两档重新满额
    guard.arm();
    await vi.advanceTimersByTimeAsync(1_000); // 新 gap 从 chunk 后的 arm 起满额
    expect(warns).toHaveLength(2);
    expect(warns[1]).toMatchObject({ bytesSoFar: 5, softWarns: [1_000, 4_500] });
    guard.dispose();
  });

  it("hard tier: deadline anchors to the gap start (a soft wake never slides it); reject precedes cancel", async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const guard = createStreamIdleGuard(
      { softMs: 1_000, hardMs: 3_000 },
      { onSoftWarning: () => events.push("soft"), cancel: () => events.push("cancel") },
    );
    guard.arm();
    const read = guard.race(new Promise<{ done: true; value: undefined }>(() => {}));
    let outcome: "pending" | "rejected" = "pending";
    let captured: unknown;
    void read.then(
      () => (outcome = "pending"),
      (e: unknown) => {
        captured = e;
        outcome = "rejected";
      },
    );
    await vi.advanceTimersByTimeAsync(2_999); // 软唤醒已发生（t=1000），硬死线不滑移
    expect(outcome).toBe("pending");
    expect(events).toEqual(["soft"]);
    await vi.advanceTimersByTimeAsync(1); // 恰好 gap 起点 +3000ms
    expect(outcome).toBe("rejected");
    expect(captured).toBeInstanceOf(StreamIdleError);
    expect((captured as StreamIdleError).idleMs).toBe(3_000);
    // 先拒绝（hardReject 口）后 cancel：cancel 同步紧随拒绝调用。
    expect(events).toEqual(["soft", "cancel"]);
    guard.dispose();
  });

  it("a fire while the consumer holds a chunk does nothing and charges no consumer time; the next arm is fully re-credited", async () => {
    vi.useFakeTimers();
    let softs = 0;
    let cancels = 0;
    const guard = createStreamIdleGuard(
      { softMs: 1_000, hardMs: 3_000 },
      { onSoftWarning: () => (softs += 1), cancel: () => (cancels += 1) },
    );
    guard.arm();
    await vi.advanceTimersByTimeAsync(500);
    guard.chunk(3); // 读已结算：消费者持有 chunk，未再 arm
    // 两档的原排程触发（t=1000 / t=3000）都落在持有窗内：不警示、不取消、
    // 不自重武装——消费者时间永不计入。
    await vi.advanceTimersByTimeAsync(3_000);
    expect(softs).toBe(0);
    expect(cancels).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    guard.arm(); // 新读：两档从 arm 时刻满额
    await vi.advanceTimersByTimeAsync(1_000);
    expect(softs).toBe(1); // 新 gap 的软档照常警示
    expect(cancels).toBe(0); // 硬档满额（未被持有窗吃掉）
    guard.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
