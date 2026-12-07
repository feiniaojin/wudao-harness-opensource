// 末那识 + I Ching —— 运行时集成验收（docs/specs/2026-11-19-sense-perception-emotion-design.md
// 第七识弧 + 卦象弧）。验收链：
// ① self-distill 源：材料在场+冷却过 → 自省拍出束（topic self:distill、preFocus 带
//    self_save 指引）；落地 self-distill 行；24h 内不再出。
// ② self_save 工具：版本递增、evidenceRefs 由供应商确定性生成（模型自报被忽略）、
//    narrative 必填校验。
// ③ wander 材料带卦象行 + 自我认知行；快照 self 面读出。
import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompanionRuntime, SELF_DISTILL_EVENT_KIND } from "@wudao-org/companion-wiring/runtime";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { createSelfSaveTool, selfNarrativeLine } from "@wudao-org/companion-wiring/self";
import { hexagramLine } from "@wudao-org/companion";

function signalsOf(nowMs: number) {
  return {
    nowMs,
    userAwayMs: null,
    mission: { active: false, oldestTodoSinceMs: null },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  };
}
const IDLE = { activityMs: 0, idleMs: 0 };
const freshRoot = (): Promise<string> => mkdtemp(join(tmpdir(), "wd-self-"));

/** 可推进假钟（beat 冷却必过——固定钟会让冷却永不过，sense 弧同款教训）。 */
function makeClock(startMs: number): { now: () => number; tick: () => void } {
  let t = startMs;
  return { now: () => t, tick: () => { t += 11 * 60_000; } };
}

describe("末那识 — self_save 工具（版本链 + 出处确定性）", () => {
  it("版本递增 v1→v2；evidenceRefs 来自供应商（模型自报被忽略）；narrative 必填", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    let supplierCall = 0;
    const tool = createSelfSaveTool(store, async () => {
      supplierCall++;
      return [`thought:t${supplierCall}`, "journal:2026-11-19"];
    });
    const r1 = await tool.execute({
      narrative: "我是个有点念旧的小精灵，喜欢在安静的夜里翻自己的日记。",
      traits: ["念旧", "安静"],
      cares: ["用户的任务", "热榜上的新鲜事"],
      mottos: ["查不到就换个站"],
      evidenceRefs: ["伪造的出处"], // 模型自报——必须被忽略
    }, {} as never);
    expect((r1 as { isError?: boolean }).isError).not.toBe(true);
    const rows1 = await store.self.list();
    expect(rows1).toHaveLength(1);
    expect(rows1[0]!.version).toBe(1);
    expect(rows1[0]!.sourceId).toBe("self-1");
    expect(rows1[0]!.evidenceRefs).toEqual(["thought:t1", "journal:2026-11-19"]); // 供应商版
    expect((rows1[0]! as unknown as { evidenceRefs?: string[] }).evidenceRefs).not.toContain("伪造的出处");

    const r2 = await tool.execute({ narrative: "第二天：我发现自己比想象中好奇。" }, {} as never);
    expect((r2 as { isError?: boolean }).isError).not.toBe(true);
    const rows2 = await store.self.list();
    expect(rows2).toHaveLength(2);
    expect(rows2[1]!.version).toBe(2); // 版本递增

    const bad = await tool.execute({ narrative: "  " }, {} as never);
    expect((bad as { isError?: boolean }).isError).toBe(true); // 空自述拒绝
  });

  it("selfNarrativeLine：null → null；在场 → 人话行（版本+自述+特质）", () => {
    expect(selfNarrativeLine(null)).toBeNull();
    const line = selfNarrativeLine({
      sourceId: "self-1", version: 1, updatedMs: 1,
      narrative: "我是个念旧的小精灵。", traits: ["念旧"], cares: ["用户"], mottos: [],
      evidenceRefs: [],
    });
    expect(line).toContain("v1");
    expect(line).toContain("念旧");
    expect(line).toContain("你对自己的认知");
  });
});

describe("末那识 — self-distill 心跳源（冷却 24h + 材料门槛）", () => {
  it("材料在场+无自省史 → 自省拍出束（preFocus 带 self_save 指引与材料行）；落地 self-distill 行；24h 内不再出", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: 1 });
    // 材料在场：5 条念头（≥5 门槛）。
    const t0 = Date.UTC(2026, 11, 15, 10, 0, 0);
    for (let i = 0; i < 5; i++) {
      await store.thoughts.append({
        id: `thought-m${i}`, topic: `主题${i}`, text: `念头内容${i}`, createdAtMs: t0 - i * 3_600_000,
      });
    }
    const rt = createCompanionRuntime({
      rootDir: root,
      now: () => t0,
      lane: "pet",
      readSignals: signalsOf,
      readActivity: () => IDLE,
    });
    await rt.setMode("pet", "always");
    let selfBeat = "";
    for (let i = 0; i < 30 && selfBeat === ""; i++) {
      await rt.tick();
      const d = rt.takeInjection();
      if (d !== undefined && d.includes("self:distill")) selfBeat = d;
    }
    expect(selfBeat).not.toBe("");
    expect(selfBeat).toContain("self_save");
    expect(selfBeat).toContain("第一人称");
    expect(selfBeat).toContain("第一次自省"); // 无 self 行 → 初生自我文案
    // 落地行在场。
    const rows = (await store.events.list()).filter((e) => e.kind === SELF_DISTILL_EVENT_KIND);
    expect(rows).toHaveLength(1);
    rt.stop();
  });

  it("材料不足（无日记无念头）→ 不出自省拍（没活过的自我无从自省）", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: 1 });
    const t0 = Date.UTC(2026, 11, 15, 10, 0, 0);
    const rt = createCompanionRuntime({
      rootDir: root, now: () => t0, lane: "pet",
      readSignals: signalsOf, readActivity: () => IDLE,
    });
    await rt.setMode("pet", "always");
    let sawSelf = false;
    for (let i = 0; i < 20; i++) {
      await rt.tick();
      const d = rt.takeInjection();
      if (d !== undefined && d.includes("self:distill")) sawSelf = true;
    }
    expect(sawSelf).toBe(false);
    rt.stop();
  });

  it("已有 self 行 24h 内 → 不再自省（冷却由 self 行起算）", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: 1 });
    const t0 = Date.UTC(2026, 11, 15, 10, 0, 0);
    await store.self.append({
      sourceId: "self-1", version: 1, updatedMs: t0 - 3_600_000, // 1h 前刚自省过
      narrative: "我刚自省过。", traits: [], cares: [], mottos: [], evidenceRefs: [],
    });
    const rt = createCompanionRuntime({
      rootDir: root, now: () => t0, lane: "pet",
      readSignals: signalsOf, readActivity: () => IDLE,
    });
    await rt.setMode("pet", "always");
    let sawSelf = false;
    for (let i = 0; i < 20; i++) {
      await rt.tick();
      const d = rt.takeInjection();
      if (d !== undefined && d.includes("self:distill")) sawSelf = true;
    }
    expect(sawSelf).toBe(false);
    rt.stop();
  });
});

describe("I Ching — 卦象进 wander 材料（运行时接线）", () => {
  it("wander 材料带卦象意象行（确定性——同时辰恒同串）", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: 1 });
    const t0 = Date.UTC(2026, 11, 15, 15, 0, 0);
    const clock = makeClock(t0);
    const rt = createCompanionRuntime({
      rootDir: root, now: clock.now, lane: "pet",
      readSignals: signalsOf, readActivity: () => IDLE,
    });
    await rt.setMode("pet", "always");
    let wander = "";
    for (let i = 0; i < 60 && wander === ""; i++) {
      await rt.tick();
      const d = rt.takeInjection();
      if (d !== undefined && d.includes("free-association")) wander = d;
      clock.tick();
    }
    expect(wander).not.toBe("");
    expect(wander).toContain("此刻心里隐隐有种感觉："); // 意象行（无机制词）
    expect(wander).toContain(hexagramLine(t0)); // 与纯函数同时辰同串
    // 用户令（2026-11-24）：卦象是潜意识——意象行旁必带元指令（只染倾向、
    // 不上台词：不提卦/占卜/易经/天时）。
    const hi = wander.indexOf(hexagramLine(t0));
    const after = wander.slice(hi, hi + 400);
    expect(after).toContain("潜意识");
    expect(after).toContain("不要向用户提起");
    for (const banned of ["转向「", "占卜", "易经"]) {
      expect(wander.slice(hi, hi + hexagramLine(t0).length)).not.toContain(banned);
    }
    rt.stop();
  });
});

describe("末那识 — 快照 self 面", () => {
  it("self 行在场 → 快照带版本+自述；无行 → null", async () => {
    const root = await freshRoot();
    const store = createCompanionStore(root);
    await store.self.append({
      sourceId: "self-1", version: 1, updatedMs: Date.now(),
      narrative: "我是测试自我。", traits: ["好奇"], cares: [], mottos: [], evidenceRefs: [],
    });
    const rt = createCompanionRuntime({
      rootDir: root, now: () => Date.now(), lane: "pet",
      readSignals: signalsOf, readActivity: () => IDLE,
    });
    const snap = await rt.snapshot();
    expect(snap.self).not.toBeNull();
    expect(snap.self!.version).toBe(1);
    expect(snap.self!.narrative).toContain("测试自我");
    expect(snap.self!.traits).toEqual(["好奇"]);
    rt.stop();
  });
});

describe("M-Fly L45 — 自我叙事回写脑动力学（identity→brain 单向地板）", () => {
  it("关键词白名单：好奇向 ×1.1 / 安静向 ×0.9 / 两可相抵 / 无词或自拟词 1.0", async () => {
    const { selfTraitGain, SELF_TRAIT_GAIN_PARAMS } = await import("@wudao-org/companion-wiring/self");
    expect(selfTraitGain(["好奇", "爱干净"])).toBe(SELF_TRAIT_GAIN_PARAMS.curiousGain);
    expect(selfTraitGain(["是个安静的家伙"])).toBe(SELF_TRAIT_GAIN_PARAMS.quietGain);
    expect(selfTraitGain(["好奇但慢"])).toBe(1); // 两可相抵
    expect(selfTraitGain(["随和"])).toBe(1); // 白名单外自拟词不进增益
    expect(selfTraitGain([])).toBe(1);
  });

  it("词面包含匹配（句子化特质也命中）+ 确定性", async () => {
    const { selfTraitGain } = await import("@wudao-org/companion-wiring/self");
    expect(selfTraitGain(["对世界好奇的小家伙"])).toBe(1.1);
    expect(selfTraitGain(["对世界好奇的小家伙"])).toBe(selfTraitGain(["对世界好奇的小家伙"]));
  });
});
