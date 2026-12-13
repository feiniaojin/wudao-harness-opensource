import { describe, it, expect } from "vitest";
import {
  fingerprintOf,
  diffPrefix,
  stablePrefixFingerprint,
  type PrefixFingerprint,
} from "../src/loop/prefix-ledger.js";
import type { ModelInput } from "../src/ports/model-client.js";

// 采纳队列末批 Item 2（Omp r7 StablePrefix 形）：O(1) 指纹快路径。
// Omp 的剪枝用 StablePrefix 指纹避免「只有尾部变了也重哈希整个 prompt」。
// wudao 的对位：PrefixFingerprint 增量携带 messageChainHashes（累积哈希链，
// chain[i] = sha256(chain[i-1] + "|" + messageHashes[i])）——prev 的链头与
// curr 在同长度处的链值一次比较即证前缀相等，无需逐条扫 messageHashes。
// 比较次数（comparisons）随回执骑行：快路径 = 1；无链字段的旧形状回落
// 全扫 = O(n)。断言比较次数而非墙钟（确定性，不抖）。

const STABLE = { systemPrompt: "sp", tools: [] };

function inputWith(contents: string[]): ModelInput {
  return { ...STABLE, messages: contents.map((content) => ({ role: "user" as const, content })) };
}

const N = 1000;
const prevContents = Array.from({ length: N }, (_, i) => `msg-${i}`);
const appendedContents = [...prevContents, "msg-new-1", "msg-new-2"];

describe("stablePrefixFingerprint — the O(1) fast path (Omp r7)", () => {
  it("append-only over 1000 messages resolves in ONE hash comparison", () => {
    const prev = fingerprintOf(inputWith(prevContents));
    const curr = fingerprintOf(inputWith(appendedContents));
    const fast = stablePrefixFingerprint(prev, curr);
    expect(fast).toBeDefined();
    expect(fast!.relation).toBe("append_only");
    expect(fast!.comparisons).toBe(1);
    // The full diff agrees — and itself took the fast path.
    const diff = diffPrefix(prev, curr);
    expect(diff.relation).toBe("append_only");
    expect(diff.comparisons).toBe(1);
  });

  it("identical fingerprints also resolve via the fast path (1 comparison)", () => {
    const a = fingerprintOf(inputWith(prevContents));
    const b = fingerprintOf(inputWith([...prevContents]));
    const fast = stablePrefixFingerprint(a, b);
    expect(fast).toBeDefined();
    expect(fast!.relation).toBe("identical");
    expect(fast!.comparisons).toBe(1);
  });

  it("the legacy shape (no chain hashes) falls back to the O(n) scan — the cost the fast path removes", () => {
    const prev = fingerprintOf(inputWith(prevContents));
    const curr = fingerprintOf(inputWith(appendedContents));
    // Hand-strip the chain field: fingerprints built before the arc (or by
    // external constructors) carry messageHashes only.
    const legacyPrev: PrefixFingerprint = { stableHash: prev.stableHash, messageHashes: prev.messageHashes };
    const legacyCurr: PrefixFingerprint = { stableHash: curr.stableHash, messageHashes: curr.messageHashes };
    const fast = stablePrefixFingerprint(legacyPrev, legacyCurr);
    expect(fast).toBeUndefined(); // not applicable — no chain to compare
    const diff = diffPrefix(legacyPrev, legacyCurr);
    expect(diff.relation).toBe("append_only");
    expect(diff.comparisons).toBe(N); // the full prefix scanned entry by entry
  });

  it("stable-segment divergence short-circuits before any message comparison", () => {
    const prev = fingerprintOf(inputWith(prevContents));
    const curr = fingerprintOf({ ...inputWith(appendedContents), systemPrompt: "changed" });
    const diff = diffPrefix(prev, curr);
    expect(diff.relation).toBe("diverged");
    expect(diff.comparisons).toBe(1); // the single stableHash comparison
  });

  it("a rewritten prefix falls THROUGH the fast path to the full scan (no false append_only)", () => {
    const rewritten = [...prevContents];
    rewritten[3] = "rewritten";
    const prev = fingerprintOf(inputWith(prevContents));
    const curr = fingerprintOf(inputWith([...rewritten, "msg-new-1"]));
    // The chain head can no longer match — fast path declines…
    expect(stablePrefixFingerprint(prev, curr)).toBeUndefined();
    // …and the full scan finds the true relation with the pointer.
    const diff = diffPrefix(prev, curr);
    expect(diff.relation).toBe("diverged");
    expect(diff.pointer).toEqual({ segment: "messages", index: 3 });
  });

  it("a shortened history is never answered by the fast path (declines; scan reports diverged)", () => {
    const prev = fingerprintOf(inputWith(prevContents));
    const curr = fingerprintOf(inputWith(prevContents.slice(0, N - 1)));
    expect(stablePrefixFingerprint(prev, curr)).toBeUndefined();
    const diff = diffPrefix(prev, curr);
    expect(diff.relation).toBe("diverged");
  });
});
