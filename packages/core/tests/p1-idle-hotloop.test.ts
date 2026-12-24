// P1 热修（2026-12-07）——增量账本的数值钉：修复前后的签名/用量/账本数值
// 必须逐字相同。
//
// 背景（docs/benchmarks-2026-12-p1-idle-hotloop.md）：空闲清理 1Hz 定时器
// 每秒对整段历史重扫 usagePrefixFingerprint/estimateTokens/planCompaction，
// pet 车道（10,373 行会话）常态 ~74%/核。修复=core 增量缓存：
//   1) messageCharCount 按消息对象身份 WeakMap（AgentMessage 不可变 ⇒ 恒等变换）；
//   2) usagePrefixFingerprint 前缀折叠账本（数组身份 + 逐位对象身份校验）。
//
// 本套钉三面：
//   A. 「修复前算法」参照实现 vs 增量实现——在冷启/重复/push 增长/末位整体
//      替换/中位整体替换/双 upto 交错/钳位 七面逐字相等（这是「行为零变化」
//      的机器判定：参照即修复前的算法原文）；
//   B. 不可变前置不变量的负例——同对象身份在仓内不可能原地改字段，故缓存
//      恒等；用「新对象=新内容」验证替换语义走的是新条目；
//   C. 真实规模钉——确定性生成的 10,373 条 pet 形态历史（CJK 重内容/工具
//      结果/工具调用），把 fp/et/plan/micro 的确定值钉成字面量（防未来回归
//      悄悄改变数值语义）。
import { describe, expect, it } from "vitest";
import { canonicalJson, estimateTokens, planCompaction, microcompact, usagePrefixFingerprint } from "../src/index.js";
import { messageCharCount } from "../src/compaction/compaction-estimation.js";
import type { AgentMessage } from "../src/index.js";

// ---------------------------------------------------------------------------
// 参照实现：修复前的算法原文（逐条重算，无任何缓存）
// ---------------------------------------------------------------------------

/** 修复前的 FNV-1a 单段（compaction-usage.ts 原文形态）。 */
function fnv1a32Cold(h: number, text: string): number {
  let acc = h >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    acc ^= text.charCodeAt(i);
    acc = Math.imul(acc, 0x01000193) >>> 0;
  }
  return acc >>> 0;
}

/** 修复前的 usagePrefixFingerprint：全量重折，无账本。 */
function fingerprintCold(messages: readonly AgentMessage[], upto: number): string {
  const n = Number.isFinite(upto) ? Math.min(messages.length, Math.max(0, Math.floor(upto))) : 0;
  let h1 = 0x811c9dc5;
  let h2 = 0x9dc5811c;
  for (let i = 0; i < n; i += 1) {
    const part = `${i}\u0000${canonicalJson(messages[i]!)}\u0001`;
    h1 = fnv1a32Cold(h1, part);
    h2 = fnv1a32Cold(h2, part);
  }
  return `${n}:${h1.toString(36)}.${h2.toString(36)}`;
}

/** 修复前的 messageCharCount：逐字符串重扫（CJK 正则重算）。 */
function charCountCold(m: AgentMessage): { units: number; cjkChars: number; cjkUnits: number } {
  const cjkRe = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-힯豈-﫿︰-﹏＀-￯]|[\uD840-\uD888][\uDC00-\uDFFF]/g;
  const count = (text: string) => {
    let cjkChars = 0;
    let cjkUnits = 0;
    for (const mm of text.matchAll(cjkRe)) {
      cjkChars += 1;
      cjkUnits += mm[0].length;
    }
    return { units: text.length, cjkChars, cjkUnits };
  };
  let units = 0;
  let cjkChars = 0;
  let cjkUnits = 0;
  const take = (c: { units: number; cjkChars: number; cjkUnits: number }): void => {
    units += c.units;
    cjkChars += c.cjkChars;
    cjkUnits += c.cjkUnits;
  };
  take(count(m.content));
  if (m.role === "assistant") {
    if (m.toolCalls) for (const tc of m.toolCalls) take(count(JSON.stringify(tc.arguments)));
  } else if (m.role === "tool") {
    take(count(m.name));
  }
  return { units, cjkChars, cjkUnits };
}

// ---------------------------------------------------------------------------
// 夹具：确定性 PRNG（同种子同历史——钉的字面量可复现）+ pet 形态消息
// ---------------------------------------------------------------------------

/** mulberry32：确定性 32-bit PRNG。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CJK = "悟道小精灵陪伴轮念头图谱春夏秋冬风雨雷电山川湖海日月星辰";
const cjkRun = (r: () => number, n: number): string => {
  let s = "";
  for (let i = 0; i < n; i++) s += CJK[Math.floor(r() * CJK.length)];
  return s;
};
const asciiRun = (r: () => number, n: number): string => {
  let s = "";
  for (let i = 0; i < n; i++) s += String.fromCharCode(97 + Math.floor(r() * 26));
  return s;
};

/** pet 形态历史：user 提问（CJK）→ assistant（带 toolCalls）→ tool 结果（大块
 *  CJK/ASCII 混合，模拟 read_file 输出）循环。确定性：同种子逐字节相同。 */
function petShapedHistory(n: number, seed = 20261207): AgentMessage[] {
  const r = rng(seed);
  const out: AgentMessage[] = [];
  for (let i = 0; i < n; i++) {
    const kind = i % 7;
    if (kind === 0 || kind === 1 || kind === 2) {
      out.push({ role: "user", content: `${cjkRun(r, 20 + Math.floor(r() * 40))}${asciiRun(r, 10)}` });
    } else if (kind === 3 || kind === 4) {
      out.push({
        role: "assistant",
        content: cjkRun(r, 15 + Math.floor(r() * 30)),
        toolCalls: [
          { id: `call_${i}`, name: "read_file", arguments: { path: `/tmp/x${i}.txt`, offset: r() * 100, limit: 200 } },
        ],
      });
    } else if (kind === 5) {
      out.push({ role: "tool", toolCallId: `call_${i - 1}`, name: "read_file", content: cjkRun(r, 400 + Math.floor(r() * 900)) });
    } else {
      out.push({ role: "tool", toolCallId: `call_${i - 2}`, name: "bash", content: asciiRun(r, 300 + Math.floor(r() * 500)) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// A. 增量实现 == 修复前参照（七面）
// ---------------------------------------------------------------------------

describe("P1 增量账本 — usagePrefixFingerprint 与修复前算法逐字相同", () => {
  it("冷启（新数组新账本）", () => {
    const msgs = petShapedHistory(300, 1);
    expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(fingerprintCold(msgs, msgs.length));
    expect(usagePrefixFingerprint(msgs, msgs.length - 1)).toBe(fingerprintCold(msgs, msgs.length - 1));
  });

  it("重复调用（账本命中）", () => {
    const msgs = petShapedHistory(300, 2);
    const once = usagePrefixFingerprint(msgs, msgs.length);
    for (let k = 0; k < 5; k++) {
      expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(fingerprintCold(msgs, msgs.length));
      expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(once);
    }
  });

  it("push 增长（append-only：只折新增段）", () => {
    const msgs = petShapedHistory(200, 3);
    usagePrefixFingerprint(msgs, msgs.length); // 建账本
    const r = rng(33);
    for (let k = 0; k < 25; k++) {
      msgs.push({ role: "user", content: cjkRun(r, 10 + Math.floor(r() * 30)) });
      expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(fingerprintCold(msgs, msgs.length));
      expect(usagePrefixFingerprint(msgs, msgs.length - 1)).toBe(fingerprintCold(msgs, msgs.length - 1));
    }
  });

  it("末位整体替换（lanes.ts:484 core.state.messages = compacted 的形态）", () => {
    const msgs = petShapedHistory(200, 4);
    usagePrefixFingerprint(msgs, msgs.length);
    const replaced = [...msgs];
    replaced[replaced.length - 1] = { role: "user", content: "末位被整体替换的新对象" };
    expect(usagePrefixFingerprint(replaced, replaced.length)).toBe(fingerprintCold(replaced, replaced.length));
  });

  it("中位整体替换（元素身份失配 → 从该位重折）", () => {
    const msgs = petShapedHistory(200, 5);
    usagePrefixFingerprint(msgs, msgs.length);
    const replaced = [...msgs];
    replaced[57] = { role: "tool", toolCallId: "call_57", name: "bash", content: "mid-replaced" };
    expect(usagePrefixFingerprint(replaced, replaced.length)).toBe(fingerprintCold(replaced, replaced.length));
    // 多次反复替换同一位——账本截断/重建稳定
    replaced[57] = { role: "user", content: "mid-replaced-again" };
    expect(usagePrefixFingerprint(replaced, replaced.length)).toBe(fingerprintCold(replaced, replaced.length));
  });

  it("双 upto 交错（len / len-1 轮流问，互不打架）", () => {
    const msgs = petShapedHistory(150, 6);
    for (let k = 0; k < 8; k++) {
      const full = usagePrefixFingerprint(msgs, msgs.length);
      const minus = usagePrefixFingerprint(msgs, msgs.length - 1);
      expect(full).toBe(fingerprintCold(msgs, msgs.length));
      expect(minus).toBe(fingerprintCold(msgs, msgs.length - 1));
      expect(full).not.toBe(minus);
    }
  });

  it("钳位与空前缀常量（防御面不动）", () => {
    const msgs = petShapedHistory(50, 7);
    usagePrefixFingerprint(msgs, msgs.length);
    expect(usagePrefixFingerprint(msgs, 10 ** 9)).toBe(fingerprintCold(msgs, msgs.length));
    expect(usagePrefixFingerprint(msgs, 0)).toBe(fingerprintCold(msgs, 0));
    expect(usagePrefixFingerprint(msgs, Number.NaN)).toBe(fingerprintCold(msgs, 0));
    expect(usagePrefixFingerprint(msgs, -7)).toBe(fingerprintCold(msgs, -7));
    expect(usagePrefixFingerprint(msgs, 3.9)).toBe(fingerprintCold(msgs, 3.9)); // floor 语义
  });

  it("同一数组先问短 upto 再问长 upto（账本已建超前的尾部仍可复用）", () => {
    const msgs = petShapedHistory(120, 8);
    usagePrefixFingerprint(msgs, msgs.length); // 建满
    expect(usagePrefixFingerprint(msgs, 40)).toBe(fingerprintCold(msgs, 40)); // 问短（不截断）
    expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(fingerprintCold(msgs, msgs.length)); // 再问长
  });
});

describe("P1 逐条计数缓存 — messageCharCount 与修复前算法逐字相同", () => {
  it("全形态覆盖（user/assistant+toolCalls/tool），重复调用恒等", () => {
    const msgs = petShapedHistory(400, 11);
    for (const m of msgs) {
      const want = charCountCold(m);
      const got = messageCharCount(m);
      expect({ ...got }).toEqual(want);
      // 重复（缓存命中）
      expect({ ...messageCharCount(m) }).toEqual(want);
    }
  });

  it("astral-plane CJK（扩展 B 代理对）计数逐字相同", () => {
    const m: AgentMessage = { role: "user", content: `𠀀𠀁𠂃${"漢".repeat(50)}abc` };
    expect({ ...messageCharCount(m) }).toEqual(charCountCold(m));
    expect({ ...messageCharCount(m) }).toEqual(charCountCold(m));
  });
});

// ---------------------------------------------------------------------------
// B. 替换语义：新对象 = 新内容（不可变前置不变量的正面表达）
// ---------------------------------------------------------------------------

describe("P1 不可变前置不变量 — 整体替换产生新条目而非脏缓存", () => {
  it("同内容不同对象 → 同计数同指纹；不同内容不同对象 → 不同", () => {
    const a: AgentMessage = { role: "user", content: "同内容" };
    const b: AgentMessage = { role: "user", content: "同内容" };
    expect({ ...messageCharCount(a) }).toEqual({ ...messageCharCount(b) });
    expect(usagePrefixFingerprint([a], 1)).toBe(usagePrefixFingerprint([b], 1));
    const c: AgentMessage = { role: "user", content: "不同内容" };
    expect(usagePrefixFingerprint([a], 1)).not.toBe(usagePrefixFingerprint([c], 1));
  });
});

// ---------------------------------------------------------------------------
// C. 真实规模钉：10,373 条 pet 形态历史的确定值字面量（防未来数值漂移）
// ---------------------------------------------------------------------------

describe("P1 真实规模数值钉 — 10,373 条 pet 形态历史", () => {
  const msgs = petShapedHistory(10373, 20261207);
  const SYS = "系".repeat(10426); // 20,852 chars（pet driver 实测系统提示量级）
  const tools = Array.from({ length: 100 }, (_, i) => ({
    name: `tool_${i}`,
    description: "描述".repeat(40),
    parameters: { type: "object" as const, properties: { a: { type: "string" as const, description: "参数" } } },
  }));

  it("前缀指纹（信任门签名）钉字面量", () => {
    // 与修复前参照先对齐（机器面），再钉字面量（人读面）
    expect(usagePrefixFingerprint(msgs, msgs.length)).toBe(fingerprintCold(msgs, msgs.length));
    expect(usagePrefixFingerprint(msgs, msgs.length - 1)).toBe(fingerprintCold(msgs, msgs.length - 1));
    expect(usagePrefixFingerprint(msgs, msgs.length)).toBe("10373:j3rofh.8qu7fs");
    expect(usagePrefixFingerprint(msgs, msgs.length - 1)).toBe("10372:bwbs61.pndy90");
  });

  it("token 估算（占用/账本数值）钉字面量", () => {
    expect(estimateTokens(SYS, tools, msgs)).toBe(1_823_306);
    expect(estimateTokens("", [], msgs)).toBe(1_801_682);
    // 重复调用（缓存命中路径）逐字相同
    expect(estimateTokens(SYS, tools, msgs)).toBe(1_823_306);
    expect(estimateTokens("", [], msgs)).toBe(1_801_682);
  });

  it("压缩计划钉字面量（2026-12-25 goal-drift 弧随源演进：headKeep 恒 0）", () => {
    const plan = planCompaction(msgs, { targetTokens: 160_000 });
    expect(plan).toEqual({ headKeep: 0, tailKeep: 2, projectedTokens: 799, shedTokens: 1_642_481 });
    expect(planCompaction(msgs, { targetTokens: 160_000 })).toEqual(plan); // 重复调用
  });

  it("tier-1 变换（空闲清理动作面）钉字面量", () => {
    const micro = microcompact(msgs, { headKeep: 2 });
    expect(micro.length).toBe(msgs.length);
    expect(estimateTokens("", [], micro)).toBe(1_304_441);
  });
});
