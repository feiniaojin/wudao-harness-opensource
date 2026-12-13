import { describe, expect, it } from "vitest";
import {
  warmPrefixGuard,
  warmSuffixBoundary,
} from "../src/compaction/warm-prefix-guard.js";
import { clearTier, microcompact } from "../src/compaction/compaction-tiers.js";
import { CLEARED_MARKER, COMPACTION_STUB_PREFIX } from "../src/compaction/compaction-markers.js";
import type { AgentMessage } from "../src/types.js";

// Omp 调研 r7（cacheWarmSuffixTokens）—— warm-prefix 受害者守卫。压缩不得碰当前正在命中缓存的尾段：
// 删掉热缓存段 = 下一请求全量 miss，比不压缩更贵。这些测试钉住：
//   ① 命中窗口内的候选 → 守卫拦截；
//   ② 窗口之外的更老消息 → 放行；
//   ③ 无 cacheState → no-op（向后兼容，逐字节不变）；
//   ④ tier-0/tier-1 带 cacheState 且全部候选被拦 → 压缩不发生。

/** n 条纯 ASCII user 消息，每条 base=100 token（400 字符 / 4）。 */
const ascii = (n: number): AgentMessage[] =>
  Array.from({ length: n }, (_, i) => ({ role: "user" as const, content: String(i).padStart(2, "0") + "x".repeat(398) }));

describe("warmSuffixBoundary — 命中窗口边界", () => {
  it("命中窗口覆盖尾部：boundary 是首个进入窗口的下标", () => {
    const msgs = ascii(10); // 每条 100 token
    // 从尾往前：0,100,200,300 < 350 → b 走到 6；加到 400 后 400 ≮ 350 停
    expect(warmSuffixBoundary(msgs, 350)).toBe(6);
  });

  it("hitTokens 覆盖全部 → boundary = 0", () => {
    expect(warmSuffixBoundary(ascii(10), 1_000_000)).toBe(0);
  });

  it("hitTokens = 0 或负 → 无窗口（boundary = 数组长，无消息受保护）", () => {
    expect(warmSuffixBoundary(ascii(5), 0)).toBe(5);
    expect(warmSuffixBoundary(ascii(5), -3)).toBe(5);
  });

  it("空消息列表 → 0", () => {
    expect(warmSuffixBoundary([], 1000)).toBe(0);
  });
});

describe("warmPrefixGuard — 受害者咨询判定", () => {
  it("无 cacheState → no-op 放行（向后兼容）", () => {
    const v = warmPrefixGuard(ascii(3), undefined);
    expect(v.victimAllowed).toBe(true);
    expect(v.reason).toBeUndefined();
  });

  it("hitTokens ≤ 0 → 放行", () => {
    expect(warmPrefixGuard(ascii(3), { hitTokens: 0 }).victimAllowed).toBe(true);
  });

  it("候选全部落在命中窗口内 → 拦截并给出理由", () => {
    const v = warmPrefixGuard(ascii(3), { hitTokens: 1000 });
    expect(v.victimAllowed).toBe(false);
    expect(v.reason).toBeDefined();
  });

  it("候选比窗口更老 → 放行", () => {
    // 3 条共 300 token；窗口 150 → 只有末 2 条在窗口内，最老 1 条在窗口外
    const v = warmPrefixGuard(ascii(3), { hitTokens: 150 });
    expect(v.victimAllowed).toBe(true);
  });

  it("空候选 → 放行", () => {
    expect(warmPrefixGuard([], { hitTokens: 1000 }).victimAllowed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// tier 接线：clearTier / microcompact 的 cacheState 过滤。
// ---------------------------------------------------------------------------

/** [a,t]×n + 末条 assistant：t 的内容 hugeChars 个 ASCII 字符。 */
function toolSession(n: number, hugeChars: number): AgentMessage[] {
  const out: AgentMessage[] = [];
  for (let i = 0; i < n; i += 1) {
    out.push({ role: "assistant", content: "go", toolCalls: [{ id: `c${i}`, name: "bash", arguments: {} }] });
    out.push({ role: "tool", toolCallId: `c${i}`, name: "bash", content: "r".repeat(hugeChars) });
  }
  out.push({ role: "assistant", content: "done" });
  return out;
}

describe("clearTier — cacheState 受害者过滤", () => {
  it("无 cacheState → 历史行为（旧大结果照清）", () => {
    const msgs = toolSession(4, 40_000);
    const r = clearTier(msgs, { keepRecent: 2 });
    expect(r.cleared).toBe(4);
  });

  it("cacheState 覆盖全部候选 → 零清除（宁可不压，不破缓存）", () => {
    const msgs = toolSession(4, 40_000); // 4×10k token ≈ 40k
    const r = clearTier(msgs, { keepRecent: 2, cacheState: { hitTokens: 1_000_000 } });
    expect(r.cleared).toBe(0);
    expect(r.messages).toEqual(msgs); // 逐字节不变
  });

  it("cacheState 只护住近段 → 更老的候选照清，窗口内跳过", () => {
    const msgs = toolSession(4, 40_000);
    // 窗口 15k：从尾回走护住 t3/a3/t2（idx 7,6,5）；t0(idx1)/t1(idx3) 在窗口外
    const r = clearTier(msgs, { keepRecent: 2, cacheState: { hitTokens: 15_000 } });
    expect(r.cleared).toBe(2);
    expect(r.messages[1]?.content.startsWith(CLEARED_MARKER)).toBe(true);
    expect(r.messages[3]?.content.startsWith(CLEARED_MARKER)).toBe(true);
    expect(r.messages[5]?.content.startsWith(CLEARED_MARKER)).toBe(false); // t2 受保护
    expect(r.messages[7]?.content.startsWith(CLEARED_MARKER)).toBe(false); // t3 受保护
  });
});

describe("microcompact — cacheState 受害者过滤", () => {
  it("无 cacheState → 历史行为（旧大结果照桩）", () => {
    const msgs = toolSession(4, 2_000);
    const out = microcompact(msgs, { keepRecent: 2 });
    expect(out[1]?.content.startsWith(COMPACTION_STUB_PREFIX)).toBe(true);
  });

  it("cacheState 覆盖全部候选 → 消息数组逐字节不变", () => {
    const msgs = toolSession(4, 2_000);
    const out = microcompact(msgs, { keepRecent: 2, cacheState: { hitTokens: 1_000_000 } });
    expect(out).toEqual(msgs);
  });

  it("cacheState 只护住近段 → 窗口外照桩、窗口内原样", () => {
    const msgs = toolSession(4, 2_000); // 每条 tool ≈ 500 token
    // 窗口 700：从尾回走护住末 assistant(idx8,~1)、t3(idx7,500)、a3(idx6,~1)、
    // t2(idx5,500)（累计 ~1002 > 700 → 停在 idx5 之前已护住 idx5）
    const out = microcompact(msgs, { keepRecent: 2, cacheState: { hitTokens: 700 } });
    expect(out[1]?.content.startsWith(COMPACTION_STUB_PREFIX)).toBe(true); // t0 桩化
    expect(out[3]?.content.startsWith(COMPACTION_STUB_PREFIX)).toBe(true); // t1 桩化
    expect(out[5]?.content.startsWith(COMPACTION_STUB_PREFIX)).toBe(false); // t2 受保护
  });
});
