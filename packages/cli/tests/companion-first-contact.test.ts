// Plan 8.5 —— 初识念头（first-contact 冷启动三拍）runtime 验收。
// 用户令：没信号不凑念头是对的，但刚初始化时它应该主动了解现状（今天的新闻、
// 想了解用户——交朋友）。本质是**有出处的念头**：出处=「初次见面」这一事实本身。
// 面：
//  · 三拍序列（零信号 + mode=signal）：no-signal 豁免——初识的信号=「初次见面」
//    恒真，signal 模式的静默 skip 不拦它；beat1 news(0.60) → beat2 user(0.65) →
//    beat3 hello(0.70) 各自独立 directive（eventRefs=first-contact-<n> 自证出处），
//    间隔由 30min beat 冷却钉住（每拍正常 beat 节奏）。
//  · 第三拍落地 → first-contact-done 行（sourceId 幂等）；done 后不再触发：
//    零信号恢复 no-signal 常态拦；有信号照常 beat 但源不再是 first-contact（一次性）。
//  · off 零动作：mode 早退门在一切读写之前——off 连初识也不做（mode 非 off 是
//    触发条件之一）。
//  · 白名单含 web_search（第一拍查新闻用；web_search 是条件注册工具——web runtime
//    配置在场才有，filterCompanionTurnTools 按名过滤天然兼容缺席）。
//  · 优先序 first-contact > reflection：初识期还没资格反思，先认识世界——红结局
//    affect 行在场（反思题材就绪）仍走初识束，且反思行不落（没胜出的源不消耗冷却）。
// 时钟全注入（假钟），夹具只写 mkdtemp tmpdir（never-delete 红线）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTool, type Tool } from "@wudao-org/core";
import type { SignalInputs, ContextTuple } from "@wudao-org/companion";
import {
  createCompanionRuntime,
  utcDay,
  FIRST_CONTACT_EVENT_KIND,
  FIRST_CONTACT_DONE_EVENT_KIND,
  type CompanionRuntimeOptions,
} from "@wudao-org/companion-wiring/runtime";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { ingestMissionOutcome } from "@wudao-org/companion-wiring/affect";
import { COMPANION_TURN_TOOL_NAMES, filterCompanionTurnTools } from "../src/tools.js";

const BASE_NOW = Date.UTC(2026, 10, 17, 10, 0, 0); // 2026-11-17T10:00:00Z
const TODAY = utcDay(BASE_NOW);
const MIN = 60_000;
/** 越过 30min beat 冷却的间隔（每拍正常 beat 节奏——初识不插队）。 */
const GAP = 31 * MIN;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "plan85-first-contact-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

/** 信号桩：any=false → mission 不活跃零信号（no-signal 常态拦——豁免的对象面）。 */
function signals(nowMs: number, any: boolean): SignalInputs {
  return {
    nowMs,
    mission: { active: any, oldestTodoSinceMs: any ? nowMs - 4 * 86_400_000 : null },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  };
}

const tupleStub = (nowMs: number): ContextTuple => ({
  workspace: "test",
  domain: "general",
  actionClass: "think",
  outcomeBand: "unknown",
  dayOfWeek: new Date(nowMs).getUTCDay(),
  hourBand: "morning",
  daysSinceBucket: "none",
});

/** 构造 runtime：缺省零信号（no-signal 面）+ 非 quiet + 无 run + 零活动。 */
function makeRuntime(r: string, over: Partial<CompanionRuntimeOptions> & { clock?: () => number } = {}) {
  const { clock, ...rest } = over;
  return createCompanionRuntime({
    rootDir: r,
    now: clock ?? (() => BASE_NOW),
    ownerId: "owner-fc",
    readSignals: (n) => signals(n, false),
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => false,
    buildTuple: tupleStub,
    ...rest,
  });
}

const exists = async (p: string): Promise<boolean> => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

describe("Plan 8.5 —— 初识三拍序列（冷启动一次性）", () => {
  it("零信号 signal 模式：no-signal 豁免 → news/user/hello 三拍依序，间隔由 beat 冷却钉住，done 行落盘后 no-signal 恢复拦", async () => {
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");

    // 第一拍：零信号本应 no-signal 静默——初识豁免放行（信号=「初次见面」恒真）。
    const r1 = await rt.tick();
    expect(r1).toMatchObject({ acted: true, reason: "beat" });
    const d1 = rt.takeInjection()!;
    expect(d1).toContain("念头：drive:first-contact:news");
    expect(d1).toContain("强度：0.60");
    expect(d1).toContain("events=first-contact-1"); // eventRefs 自证出处
    expect(d1).toContain("我想先了解一下今天的世界"); // 题材叙事随 preFocus 透传

    // Plan8.9 —— 初识间隔缩短到 60s：+5min 已过初识冷却 → 第二拍直接推进
    //（旧契约是 30min 冷却——试用者装好盯着看两分钟只见一拍，观感"什么都没做"）。
    clock = BASE_NOW + 5 * MIN;
    expect((await rt.tick()).reason).toBe("beat");
    {
      const d2 = rt.takeInjection()!;
      expect(d2).toContain("念头：drive:first-contact:user");
      expect(d2).toContain("events=first-contact-2");
    }

    // 第三拍：打招呼。
    clock = BASE_NOW + 2 * GAP;
    const r3 = await rt.tick();
    expect(r3).toMatchObject({ acted: true, reason: "beat" });
    const d3 = rt.takeInjection()!;
    expect(d3).toContain("念头：drive:first-contact:hello");
    expect(d3).toContain("强度：0.70");
    expect(d3).toContain("events=first-contact-3");
    expect(d3).toContain("行首[脉搏]"); // 打招呼的产出合同（speak 面）

    // 事件行：三条进度行（kind:first-contact，文件序）+ done 行（sourceId 幂等锚）。
    const store = createCompanionStore(root);
    const fcRows = await store.events.list([FIRST_CONTACT_EVENT_KIND]);
    expect(fcRows.map((e) => e.sourceId)).toEqual([
      "first-contact-1",
      "first-contact-2",
      "first-contact-3",
    ]);
    const doneRows = await store.events.list([FIRST_CONTACT_DONE_EVENT_KIND]);
    expect(doneRows).toHaveLength(1);
    expect(doneRows[0]!.sourceId).toBe("first-contact-done");

    // done 后：零信号恢复 no-signal 常态拦（豁免只属于未完成的初识序列）。
    clock = BASE_NOW + 3 * GAP;
    const after = await rt.tick();
    expect(after).toMatchObject({ acted: false, reason: "no-signal" });
    expect(rt.takeInjection()).toBeUndefined();
    // 不再落任何 first-contact 行（一次性——"认识你"只做一轮序列）。
    expect(await store.events.list([FIRST_CONTACT_EVENT_KIND])).toHaveLength(3);
  });

  it("done 行预置（跨重启幂等）→ 零信号 no-signal 常态拦，不重做初识", async () => {
    const store = createCompanionStore(root);
    await store.events.append({
      sourceId: "first-contact-done",
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW,
    });
    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "no-signal" });
    expect(rt.takeInjection()).toBeUndefined();
    expect(await store.events.list([FIRST_CONTACT_EVENT_KIND])).toHaveLength(0);
  });

  it("done 后有信号照常 beat，但源不再是 first-contact（一次性序列不复活）", async () => {
    const store = createCompanionStore(root);
    await store.events.append({
      sourceId: "first-contact-done",
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW,
    });
    const rt = makeRuntime(root, { readSignals: (n) => signals(n, true) });
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    const d = rt.takeInjection()!;
    expect(d).not.toContain("first-contact");
    expect(await store.events.list([FIRST_CONTACT_EVENT_KIND])).toHaveLength(0);
  });

  it("off 零动作：mode 早退门在一切读写之前——off 连初识也不做（零事件零注入零痕迹）", async () => {
    const rt = makeRuntime(root); // main 车道缺省 off（活是用户显式授权）
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "off" });
    expect(rt.takeInjection()).toBeUndefined();
    expect(await exists(join(root, ".wudao", "companion", "events.jsonl"))).toBe(false);
  });

  it("初识期最优先（first-contact > reflection）：红结局 affect 行在场仍走初识束，反思行不落（没胜出的源不消耗冷却）", async () => {
    const store = createCompanionStore(root);
    const seeded = await ingestMissionOutcome(store, {
      missionId: "m1",
      outcome: "gate-red",
      domain: "general",
      nowMs: BASE_NOW - 60 * MIN,
    });
    expect(seeded).toEqual({ ok: true, appended: true });
    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    const d = rt.takeInjection()!;
    expect(d).toContain("念头：drive:first-contact:news"); // 初识 > 反思（还没资格反思，先认识世界）
    expect(d).not.toContain("reflect:");
    // 反思行不落：反思束没胜出——冷却只由真正落地的反思起算。
    expect(await store.events.list(["reflection"])).toHaveLength(0);
    // 落的是初识进度行 first-contact-1。
    expect((await store.events.list([FIRST_CONTACT_EVENT_KIND])).map((e) => e.sourceId)).toEqual([
      "first-contact-1",
    ]);
  });
});

describe("Plan 8.5 —— companion 轮工具白名单（web_search 纳入）", () => {
  const mk = (name: string): Tool =>
    buildTool({
      name,
      description: `probe ${name}`,
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ content: `${name} ok` }),
    });

  it("白名单含 web_fetch（Plan8.9 终拍：零配置 curl 面——查新闻不依赖搜索源配置）+ web_search（缺席时按名过滤天然兼容）", () => {
    expect(COMPANION_TURN_TOOL_NAMES.has("web_fetch")).toBe(true); // 零配置恒注册
    expect(COMPANION_TURN_TOOL_NAMES.has("web_search")).toBe(true);
    // 在场（web runtime 配置已注册）：过滤后保留，且保序。
    const face = filterCompanionTurnTools([mk("read_file"), mk("web_search"), mk("write_file")]);
    expect(face.map((t) => t.name)).toEqual(["read_file", "web_search"]);
    // 缺席（条件注册未配置）：会话工具列表本就没有 web_search → 过滤面同样没有。
    const absent = filterCompanionTurnTools([mk("read_file"), mk("write_file")]);
    expect(absent.map((t) => t.name)).toEqual(["read_file"]);
  });
});
