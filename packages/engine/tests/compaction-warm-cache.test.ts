import { describe, expect, it } from "vitest";
import { createWarmCacheTracker } from "../src/services/compaction-warm-cache.js";

// Omp 调研 r7（cacheWarmSuffixTokens）—— 引擎侧 warm-cache 追踪器：主车道 usage 行（cacheHitTokens）
// 是守卫的输入；压缩边界落地后旧命中数作废（前缀已改写）。钉住：
//   ① observe 记录最近一次主车道命中的 token 数；
//   ② invalidate 清空快照（压缩/前缀改写后）；
//   ③ 负值钳 0、未观察前快照为 undefined（守卫 no-op）。
describe("createWarmCacheTracker", () => {
  it("未观察 → snapshot undefined（守卫 no-op）", () => {
    expect(createWarmCacheTracker().snapshot()).toBeUndefined();
  });

  it("observe 记录最近一行的 cacheHitTokens", () => {
    const t = createWarmCacheTracker();
    t.observe({ cacheHitTokens: 1200 });
    expect(t.snapshot()).toEqual({ hitTokens: 1200 });
    t.observe({ cacheHitTokens: 3400 });
    expect(t.snapshot()).toEqual({ hitTokens: 3400 });
  });

  it("负值钳 0（防御：异常 provider 行不造出负窗口）", () => {
    const t = createWarmCacheTracker();
    t.observe({ cacheHitTokens: -5 });
    expect(t.snapshot()).toEqual({ hitTokens: 0 });
  });

  it("invalidate → 快照作废；随后新 usage 重新武装", () => {
    const t = createWarmCacheTracker();
    t.observe({ cacheHitTokens: 1200 });
    t.invalidate();
    expect(t.snapshot()).toBeUndefined();
    t.observe({ cacheHitTokens: 0 });
    expect(t.snapshot()).toEqual({ hitTokens: 0 });
  });

  it("快照是对外只读的稳定形状（每次 snapshot 返回同值）", () => {
    const t = createWarmCacheTracker();
    t.observe({ cacheHitTokens: 77 });
    expect(t.snapshot()).toEqual(t.snapshot());
  });
});
