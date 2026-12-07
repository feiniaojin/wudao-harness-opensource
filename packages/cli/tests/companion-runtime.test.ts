// M-Companion Plan3 T4 —— cli 侧 companion runtime 确定性验收。
// 面：工作区单例选主（stale 接管 / 新鲜外来顺从）· beat tick（mode off 零动作 / signal 注入=directive
// 格式）· 深度 1 注入队列（no-catch-up 丢弃）· 预算 canSpend 拒→不入队 · beatsToday 计数来自事件行
// （cap=12）· 同 now 序列重放同结果 · circuits.json 持久化往返（dFB 压力跨实例保留）。
// M-Within Plan4 T4 面：affect 水位消费→MB 训练（circuits v2 承载 mb+水位；v1 旧档兼容载入；
// 水位幂等=同实例/重启后绝不二次训练）· mood 源 beam（负事件后 topic 含标签、eventRef 锚 affect
// sourceId）· off 零摄取。
// M-Within Plan4 T7 面：off 零摄取宪法回归——预置 affect 行 + 多次 off tick，events.jsonl
// 行数不变（摄取零发生，与「记录≠激活」正交）且 circuits.json 不出现。
// 时钟全注入（假钟），夹具只写 mkdtemp tmpdir（never-delete 红线）。
import { brainSrcPath, readBrainSrc } from "./brain-src.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildContextTuple,
  buildWishCard,
  compartmentsOfSign,
  createMbState,
  DISTILL_PARAMS,
  MB_PARAMS,
  readSatiety,
  type SignalInputs,
  complexLineForMaterial,
  type ContextTuple,
} from "@wudao-org/companion";
import {
  createCompanionRuntime,
  utcDay,
  experienceLineOf,
  foldJournalDups,
  EXPERIENCE_MAX_ITEMS,
  EXPERIENCE_WINDOW_MS,
  FIRST_CONTACT_EVENT_KIND,
  STALE_MS,
  WISH_ADOPTED_EVENT_KIND,
  WISH_IGNORED_EVENT_KIND,
  FIRST_CONTACT_DONE_EVENT_KIND,
  ENGRAM_BACKFILL_EVENT_KIND,
  ENGRAM_BACKFILL_SOURCE_ID,
  THOUGHT_PULSE_EVENT_KIND,
  FIRST_CONTACT_DONE_SOURCE_ID,
  type CompanionTickResult,
  type CompanionRuntimeOptions,
} from "@wudao-org/companion-wiring/runtime";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { ingestCorrection, ingestMissionOutcome } from "@wudao-org/companion-wiring/affect";
import { ingestDriveEvent, driveOfMissionOutcome } from "@wudao-org/companion-wiring/drives";

const BASE_NOW = Date.UTC(2026, 10, 17, 10, 0, 0); // 2026-11-17T10:00:00Z
const TODAY = utcDay(BASE_NOW);
const MIN = 60_000;

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mcom-t4-runtime-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const companionDir = (r: string): string => join(r, ".wudao", "companion");
const ownerPath = (r: string): string => join(companionDir(r), "owner.json");
const circuitsPath = (r: string): string => join(companionDir(r), "circuits.json");

/** 信号桩：any=true → mission 停滞（active + 超阈 oldest todo）；否则无信号。 */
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

/** 构造 runtime：可覆盖任意 opts；缺省为非 quiet / 无 run / 零活动 / 有信号。 */
function makeRuntime(r: string, over: Partial<CompanionRuntimeOptions> & { clock?: () => number } = {}) {
  const { clock, ...rest } = over;
  return createCompanionRuntime({
    rootDir: r,
    now: clock ?? (() => BASE_NOW),
    ownerId: "owner-A",
    readSignals: (n) => signals(n, true),
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => false,
    buildTuple: tupleStub,
    // M-Fly L4 —— 钉值缺省中性增益（数据在场与否不改变动力学钉值；增益
    // 路径由专测验）。
    trainingGains: { positiveGain: 1, negativeGain: 1 },
    ...rest,
  });
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

describe("M-Companion T4 — 工作区单例选主", () => {
  it("stale owner 文件 → tick 接管，写穿新 ownerId 并稳定", async () => {
    await mkdir(companionDir(root), { recursive: true });
    await writeFile(
      ownerPath(root),
      JSON.stringify({ ownerId: "old-owner", lastSeenAtMs: BASE_NOW - STALE_MS - 1 }),
      "utf8",
    );

    const rt = makeRuntime(root, { ownerId: "me" });
    // T6 R1：off 已改零痕迹早退（不选主）——选主用例需非 off 模式 tick。
    rt.setMode("signal");
    const r1 = await rt.tick();
    expect(r1.owner).toBe(true);
    expect(rt.isOwner()).toBe(true);
    expect((await readJson<{ ownerId: string }>(ownerPath(root)))?.ownerId).toBe("me");

    const r2 = await rt.tick();
    expect(r2.owner).toBe(true);
    // 再次 tick 仍是我，ownerId 稳定不换。
    expect((await readJson<{ ownerId: string }>(ownerPath(root)))?.ownerId).toBe("me");
  });

  it("新鲜的外来 owner → not-owner 零动作（owner 未触碰、无事件、无注入）", async () => {
    await mkdir(companionDir(root), { recursive: true });
    await writeFile(
      ownerPath(root),
      JSON.stringify({ ownerId: "other", lastSeenAtMs: BASE_NOW }),
      "utf8",
    );

    const rt = makeRuntime(root, { ownerId: "me" });
    // T6 R1：off 零痕迹早退在 owner 检查之前——not-owner 判定需非 off 模式。
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "not-owner", owner: false });
    expect(rt.isOwner()).toBe(false);
    expect(rt.takeInjection()).toBeUndefined();

    // owner 文件原样未动（lastSeen 未被 passthrough 触碰）。
    expect(await readJson<{ ownerId: string; lastSeenAtMs: number }>(ownerPath(root))).toEqual({
      ownerId: "other",
      lastSeenAtMs: BASE_NOW,
    });
    // 零落盘：无事件、无预算、无电路快照。
    expect(await createCompanionStore(root).events.list()).toEqual([]);
    expect(await readJson(circuitsPath(root))).toBeNull();
    expect(await readJson(join(companionDir(root), "budget.json"))).toBeNull();
  });
});

describe("M-Companion T4 — beat tick 决策", () => {
  it("mode off（出厂态）→ 零 beat 零注入", async () => {
    const rt = makeRuntime(root);
    expect(rt.getMode()).toBe("off");
    const r = await rt.tick();
    // T6 R1：off 零痕迹早退——不选主（owner 选举延迟到首个非 off tick）。
    expect(r).toMatchObject({ acted: false, reason: "off", owner: false });
    expect(rt.takeInjection()).toBeUndefined();
    // 零痕迹：整个 companion 目录都不出现（无 owner/circuits/budget/events）。
    await expect(stat(companionDir(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("signal 模式有信号 → 注入=directive 格式（startsWith [脉搏·显化]）", async () => {
    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat", injectionQueued: true });
    const injected = rt.takeInjection();
    expect(injected).toBeDefined();
    expect(injected!.startsWith("[脉搏·显化]")).toBe(true);
    // drain 后清空。
    expect(rt.takeInjection()).toBeUndefined();
  });

  it("signal 模式无信号 → no-signal 静默 skip", async () => {
    // Plan 8.5：预置 done 行——no-signal 门测的是已认识过的稳态（初识 pending 时
    // 该门被豁免，见 companion-first-contact.test.ts）。
    await seedFirstContactDone(root);
    const rt = makeRuntime(root, { readSignals: (n) => signals(n, false) });
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "no-signal" });
    expect(rt.takeInjection()).toBeUndefined();
  });

  it("默认安静时段 defaultQuietHours：深夜为真、午间为假（本地时判定不崩）", async () => {
    const { defaultQuietHours } = await import("@wudao-org/companion-wiring/runtime");
    // 本地 03:00 恒在 quiet 带；本地 12:00 恒不在。用本地构造保证跨时区稳定。
    const lateNight = new Date(2026, 10, 17, 3, 0, 0).getTime();
    const noon = new Date(2026, 10, 17, 12, 0, 0).getTime();
    expect(defaultQuietHours(lateNight)).toBe(true);
    expect(defaultQuietHours(noon)).toBe(false);
  });
});

describe("M-Companion T4 — 深度 1 注入队列（no-catch-up）", () => {
  it("连续两次满足 beat 只留一条注入，drain 后空", async () => {
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");

    const r1 = await rt.tick();
    expect(r1).toMatchObject({ acted: true, reason: "beat" });

    // 越过 30min 冷却带，第二次仍满足 beat —— 但已有 pending → 丢弃。
    clock = BASE_NOW + 31 * MIN;
    const r2 = await rt.tick();
    expect(r2).toMatchObject({ acted: false, reason: "queued", injectionQueued: true });

    // 只有一条注入（第一次的），drain 后空。
    expect(rt.takeInjection()).toBeDefined();
    expect(rt.takeInjection()).toBeUndefined();
    // 第二次未记事件：今日 beat 事件仍只有 1 条。
    const beats = await createCompanionStore(root).events.list(["beat"]);
    expect(beats.filter((e) => e.sourceId.startsWith(`beat-${TODAY}-`))).toHaveLength(1);
  });
});

describe("M-Companion T4 — 预算 fail-closed", () => {
  it("spent 逼近 cap → canSpend 拒 → 不入队、不记事件", async () => {
    // 预置预算：今日已支出 49990 permil（Plan8.9 cap=50000），剩 10（≥1 过 gate），
    // 但 ask≈40 会超日顶。
    await createCompanionStore(root).budget.write({ dayUtc: TODAY, spentPermil: 49_990 });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "budget", injectionQueued: false, owner: true });
    expect(rt.takeInjection()).toBeUndefined();
    // 预算拒不再记账、不写 beat 事件。
    expect(await createCompanionStore(root).events.list(["beat"])).toEqual([]);
    // 预算文件未被改动（未预扣）。
    expect(await createCompanionStore(root).budget.read()).toEqual({ dayUtc: TODAY, spentPermil: 49_990 });
  });
});

describe("M-Companion T4 — beatsToday 计数来自事件行（Plan8.9：cap=120 生效）", () => {
  it("今日已有 120 条 beat 事件 → cap 拒", async () => {
    const store = createCompanionStore(root);
    for (let i = 1; i <= 120; i++) {
      await store.events.append({
        sourceId: `beat-${TODAY}-${i}`,
        kind: "beat",
        payload: { i },
        atMs: BASE_NOW,
      });
    }

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "cap", owner: true });
    expect(r.beatsToday).toBe(120);
    expect(rt.takeInjection()).toBeUndefined();
  });
});

describe("M-Companion T4 — 确定性重放", () => {
  it("同 now 序列 + 同桩输入，两个独立工作区 → 同结果、同注入文本", async () => {
    const rootB = await mkdtemp(join(tmpdir(), "mcom-t4-replay-"));
    try {
      const scenario = (r: string) => {
        let clock = BASE_NOW;
        const rt = makeRuntime(r, { clock: () => clock, ownerId: "owner-fixed" });
        rt.setMode("signal");
        return {
          rt,
          async run() {
            const results: CompanionTickResult[] = [];
            const injections: Array<string | undefined> = [];
            for (const step of [0, 31 * MIN, 62 * MIN]) {
              clock = BASE_NOW + step;
              results.push(await rt.tick());
              injections.push(rt.takeInjection());
            }
            return { results, injections };
          },
        };
      };
      const a = await scenario(root).run();
      const b = await scenario(rootB).run();

      expect(a.results).toEqual(b.results);
      expect(a.injections).toEqual(b.injections);
      // 序列形状自检：每步都 drain，故每步都能再次 beat（冷却已越过）。
      expect(a.results.map((r) => r.reason)).toEqual(["beat", "beat", "beat"]);
      expect(a.injections.filter((x) => x !== undefined)).toHaveLength(3);
    } finally {
      await rm(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    }
  });
});

describe("M-Companion T4 — circuits.json 持久化往返", () => {
  it("dFB 压力跨 runtime 实例保留（stale 接管时载入 circuits.json）", async () => {
    // 实例 A：注入 4h 活动 → dFB 充压 → tick 后落盘。
    let clockA = BASE_NOW;
    const rtA = makeRuntime(root, {
      clock: () => clockA,
      ownerId: "A",
      readActivity: () => ({ activityMs: 4 * 60 * MIN, idleMs: 0 }),
    });
    // T6 R1：off 零痕迹早退——电路推进用例需非 off 模式 tick。
    rtA.setMode("signal");
    const rA = await rtA.tick();
    expect(rA.pressure).toBeGreaterThan(0.2);

    // circuits.json 已落盘且压力与 tick 结果一致。
    const snap = await readJson<{ dfb: { pressure: number; firing: boolean } }>(circuitsPath(root));
    expect(snap?.dfb.pressure).toBeCloseTo(rA.pressure!, 10);

    // 实例 B：clock 越过 stale 阈值 → 接管 → 载入 A 的 dFB（零活动推进则压力不变）。
    const rtB = makeRuntime(root, {
      clock: () => BASE_NOW + STALE_MS + 10_000,
      ownerId: "B",
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    });
    rtB.setMode("signal");
    const rB = await rtB.tick();
    expect(rB.owner).toBe(true);
    expect(rB.pressure).toBeCloseTo(rA.pressure!, 10);
  });
});

describe("M-Companion T4 R1 — wander 1/8 分支（纯哈希种子）", () => {
  // 种子命中组合用纯哈希预计算（hashString FNV-1a 跨平台稳定）：2026-01-03:1 命中 %8===0，
  // 2026-01-01:1 未命中；既有用例日 2026-11-17 的序号 1/2/3 均未命中（%8=2/7/4）。
  it("命中日+序号 → source=wander/topic=free-association/强度固定 0.45", async () => {
    const clock = Date.UTC(2026, 0, 3, 10, 0, 0); // 2026-01-03:1 命中
    await seedFirstContactDone(root, clock);
        // Plan8.9 终拍：种一条近时 hotchat 行（推入 1h 冷却——否则热点唠嗑源
    // 抢先于 wander/pressure/practice 的填充拍）。
    await createCompanionStore(root).events.append({
      sourceId: "hotchat-seed",
      kind: "hotchat",
      payload: {},
      atMs: BASE_NOW - 30 * MIN,
    });
const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    const injected = rt.takeInjection()!;
    expect(injected).toContain("念头：wander:free-association");
    expect(injected).toContain("强度：0.45");
  });

  it("Plan8.9 终拍++：任何拍都走神游（默认填充——不再要求哈希命中）", async () => {
    const clock = Date.UTC(2026, 0, 1, 10, 0, 0); // 2026-01-01:1 未命中
    await seedFirstContactDone(root, clock);
        // Plan8.9 终拍：种一条近时 hotchat 行（推入 1h 冷却——否则热点唠嗑源
    // 抢先于 wander/pressure/practice 的填充拍）。
    await createCompanionStore(root).events.append({
      sourceId: "hotchat-seed",
      kind: "hotchat",
      payload: {},
      atMs: BASE_NOW - 30 * MIN,
    });
const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    await rt.tick();
    expect(rt.takeInjection()!).toContain("念头：wander:free-association");
  });

  it("beat 事件 sourceId 已在场（异常重放）→ dup 防御：不入队、不扣预算", async () => {
    // 预置 sourceId=beat-<TODAY>-2（今日计数=1 → 本次 tick 算出的正是 beat-<TODAY>-2）；
    // atMs 越过 30min 冷却带，保证 decideBeat 放行到组 beam 段。
    const store = createCompanionStore(root);
    await store.events.append({
      sourceId: `beat-${TODAY}-2`,
      kind: "beat",
      payload: {},
      atMs: BASE_NOW - 31 * MIN,
    });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "dup", injectionQueued: false, owner: true });
    expect(rt.takeInjection()).toBeUndefined();
    // 账实一致：预算零支出（未预扣），事件行只有预置那条。
    expect(await store.budget.read()).toEqual({ dayUtc: TODAY, spentPermil: 0 });
    expect(await store.events.list(["beat"])).toHaveLength(1);
  });
});

describe("M-Companion T4 — stop() hook", () => {
  it("stop 后 tick 返回 stopped 且不再选举", async () => {
    const rt = makeRuntime(root);
    rt.setMode("signal");
    rt.stop();
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: false, reason: "stopped" });
    expect(rt.takeInjection()).toBeUndefined();
  });
});

// ───────────────────────── M-Within Plan4 T4 ─────────────────────────

/** circuits.json 文件形状（读侧宽松视图——断言只点验关注字段）。 */
type CircuitsFileShape = {
  v?: number;
  dfb?: { pressure: number; firing: boolean };
  flip?: { locked: string | null; lockScore: number };
  mb?: { weights: number[]; lastEventAtMs: number[] };
  affect?: { lastEventIndex: number };
  feedback?: { topicThresholds: Record<string, number>; lastEventIndex: number };
};

/** 训练/读取元组对齐桩：与 runtime 对 affect 行的训练元组逐字段一致（workspace=default、
 *  actionClass=outcome、outcomeBand=事件 kind、domain=事件 domain、nowMs=行 atMs）→ KC 投影
 *  全重叠，valence 读出确定非零——mood 机制测试的确定性前提（生产装配两元组本就各异，mood 是
 *  稀疏投影重叠上的弥散读出，此处对齐只为把机制钉成确定性断言）。 */
const affectAlignedTuple = (nowMs: number): ContextTuple =>
  buildContextTuple({
    workspace: "default",
    domain: "general",
    actionClass: "outcome",
    outcomeBand: "user-correction",
    nowMs,
  });

/** 落一条 user-correction affect 行（sign=-1 / strength=0.8）。 */
async function seedCorrection(r: string, nowMs: number, text60 = "别删用户文件"): Promise<void> {
  const appended = await ingestCorrection(createCompanionStore(r), {
    source: "manual",
    text60,
    domain: "general",
    nowMs,
  });
  expect(appended).toEqual({ ok: true, appended: true });
}

/** 落一条 kind:"reflection" 事件行（T5 反思冷却依据；seq 缺省 1）。 */
async function seedReflectionEvent(r: string, atMs: number, seq = 1): Promise<void> {
  const appended = await createCompanionStore(r).events.append({
    sourceId: `reflection-${utcDay(atMs)}-${seq}`,
    kind: "reflection",
    payload: {},
    atMs,
  });
  expect(appended).toBe(true);
}

/** Plan 8.5 —— 落一条 kind:"first-contact-done" 事件行（初识一次性序列的完成锚）。
 *  既有 beat 源用例（wander/pressure/mood/reflection/wish 与 no-signal 静默）测的是
 *  **已认识过**的稳态面：初识是冷启动一次性序列（first-contact > reflection > ...），
 *  不预置 done 行则首拍恒被初识束抢走——有史 companion 早已做过初识，预置即真实态。 */
async function seedFirstContactDone(r: string, atMs = BASE_NOW): Promise<void> {
  const appended = await createCompanionStore(r).events.append({
    sourceId: "first-contact-done",
    kind: "first-contact-done",
    payload: {},
    atMs,
  });
  expect(appended).toBe(true);
}

/** 落一条 gate-red mission affect 行（红结局——反思 task-red 题材）。 */
async function seedRedMission(r: string, nowMs: number): Promise<void> {
  const res = await ingestMissionOutcome(createCompanionStore(r), {
    missionId: "m1",
    outcome: "gate-red",
    domain: "general",
    nowMs,
  });
  expect(res).toEqual({ ok: true, appended: true });
}

/** 落一条 kind:"drive" 事件行（M-Drive T4 愿望链输入；sourceId 显式——测试口径
 *  `drive-<drive>-<n>`，生产侧 mission 口径 `drive-mission-<id>-<outcome>`）。 */
async function seedDriveEvent(
  r: string,
  sourceId: string,
  drive: string,
  delta: number,
  nowMs: number,
  evidenceRef?: string,
): Promise<void> {
  const res = await ingestDriveEvent(createCompanionStore(r), {
    sourceId,
    drive,
    delta,
    evidenceRef: evidenceRef ?? `evidence:${sourceId}`,
    nowMs,
  });
  expect(res).toEqual({ ok: true, appended: true });
}

function maxWeight(weights: number[]): number {
  return weights.reduce((m, w) => Math.max(m, w), 0);
}

describe("M-Within T4 — affect 水位消费 → MB 训练 + circuits v2 承载", () => {
  it("新 affect 行 → tick 训练：circuits.json v2、mb 权重非零、水位入档", async () => {
    await seedCorrection(root, BASE_NOW);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();

    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.v).toBe(3);
    expect(snap?.mb?.weights).toBeDefined();
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0);
    // 水位（行索引）：消费时只见过 1 行 affect（beat 行在其后追加）。
    expect(snap?.affect?.lastEventIndex).toBe(0);
    // v2 兼容面：dfb/flip 照旧在场。
    expect(snap?.dfb).toMatchObject({ pressure: expect.any(Number), firing: expect.any(Boolean) });
  });

  it("circuits v2 往返：重启（stale 接管）载入 mb/水位，无新行绝不二次训练（逐位不变）", async () => {
    await seedCorrection(root, BASE_NOW);

    const rtA = makeRuntime(root, { ownerId: "A" });
    rtA.setMode("signal");
    await rtA.tick();
    const snapA = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(maxWeight(snapA!.mb!.weights!)).toBeGreaterThan(0);

    // 实例 B：越过 stale 接管 + 带活动（迫使 circuits 重写——重写后 mb 仍须逐位等于 A，
    // 证明载入还原与水位幂等双成立：任一断裂都会让权重二次抬升 0.24 → ~0.42）。
    const rtB = makeRuntime(root, {
      ownerId: "B",
      clock: () => BASE_NOW + STALE_MS + 10_000,
      readActivity: () => ({ activityMs: 60_000, idleMs: 0 }),
    });
    rtB.setMode("signal");
    const rB = await rtB.tick();
    expect(rB.owner).toBe(true);

    const snapB = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snapB?.mb?.weights).toEqual(snapA!.mb!.weights);
    expect(snapB?.mb?.lastEventAtMs).toEqual(snapA!.mb!.lastEventAtMs);
    // 水位跨重启持久化并推进过 A 的 beat 行与 reflection 冷却行（T5 起 correction
    // 也是反思题材——A 的 beat 附带落一条 kind:"reflection" 行；非 affect 行只推
    // 水位不训练：affect(0)→beat(1)→reflection(2)→engram-backfill 锚(3)——L75b：
    // 首拍把旧 affect 回填进印迹后落的记账行，同样只推水位不训练）。
    expect(snapB?.affect?.lastEventIndex).toBe(3);
  });

  it("水位幂等：同实例二次 tick（无新 affect 行）不重复训练", async () => {
    await seedCorrection(root, BASE_NOW);

    let clock = BASE_NOW;
    let activityMs = 0;
    const rt = makeRuntime(root, {
      ownerId: "A",
      clock: () => clock,
      readActivity: () => ({ activityMs, idleMs: 0 }),
    });
    rt.setMode("signal");
    await rt.tick();
    const w1 = (await readJson<CircuitsFileShape>(circuitsPath(root)))!.mb!.weights!;

    // 二次 tick：越冷却带 + 活动变更（dFB 变化迫使 circuits 重写）——无新行 → mb 逐位不变。
    clock = BASE_NOW + 31 * MIN;
    activityMs = 60_000;
    await rt.tick();
    const w2 = (await readJson<CircuitsFileShape>(circuitsPath(root)))!.mb!.weights!;
    expect(w2).toEqual(w1);
  });

  it("v1 旧档（无 v/mb/affect 字段）兼容载入：mb 缺省、dfb 保留，训练后升级 v2", async () => {
    await mkdir(companionDir(root), { recursive: true });
    await writeFile(
      circuitsPath(root),
      JSON.stringify({
        dfb: { pressure: 0.42, firing: false },
        flip: { locked: null, lockScore: 0 },
      }),
      "utf8",
    );
    await seedCorrection(root, BASE_NOW);

    const rt = makeRuntime(root, { ownerId: "A" });
    rt.setMode("signal");
    const r = await rt.tick();
    // v1 dfb 压力保留（零活动不推进）；训练发生 → 档案升级 v2 且 mb 非零。
    expect(r.pressure).toBeCloseTo(0.42, 10);
    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.v).toBe(3);
    expect(snap?.dfb?.pressure).toBeCloseTo(0.42, 10);
    // M-Drive T4 起 flip 是愿望仲裁的持久位：beat 内 flipArbitrate(driveCandidates) 推进
    // ——零 drive 行时五驱动全候选（基线半饱 deficit 0.5），互抑权重令 survive 胜出
    // （0.5×(5+1−1)=2.5）。v1 flip 缺省载入语义由此改由"仲裁结果"可观测。
    // 六驱动后 survive 基数 5→6（基线亏欠 0.5×6=3.0——原五驱动 0.5×5=2.5）。
    expect(snap?.flip).toEqual({ locked: "drive:survive", lockScore: 3.0 });
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0);
  });

  it("off 零摄取：off tick 不消费 affect 行，首个非 off tick 才训练", async () => {
    await seedCorrection(root, BASE_NOW);

    const rt = makeRuntime(root, { buildTuple: affectAlignedTuple });
    const rOff = await rt.tick(); // 出厂 off
    expect(rOff).toMatchObject({ acted: false, reason: "off" });
    // off 早退在一切 IO 前：circuits 不出现、水位未动。
    expect(await readJson(circuitsPath(root))).toBeNull();

    rt.setMode("signal");
    const rOn = await rt.tick();
    expect(rOn).toMatchObject({ acted: true, reason: "beat" });
    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0);
  });
});

describe("M-Within T4 — mood 源 beam（负事件 → |valence|≥0.15 成束）", () => {
  it("user-correction 后 → source=mood、topic 含「低落+挂念」标签、eventRef 锚 affect sourceId", async () => {
    await seedCorrection(root, BASE_NOW);
    // T5 起反思源优先于 mood——user-correction 同时是反思题材（corrected 类），
    // 预落一条 1h 前的 reflection 行压住冷却，mood 才可见（mood 机制本身的钉）。
    await seedReflectionEvent(root, BASE_NOW - 60 * MIN);
    await seedFirstContactDone(root);

    const rt = makeRuntime(root, { buildTuple: affectAlignedTuple });
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });

    const injected = rt.takeInjection()!;
    // topic = mood:<labels.join("+")>；标签序固定：低落（valence<0）→ 挂念（近 24h 有纠正）。
    expect(injected).toContain("念头：mood:mood:低落+挂念");
    // rawSalience = clamp(|valence|, 0.2, 0.9)：对齐元组下 64 KC×6 厌恶 compartment 全训练 →
    // |valence| = 1.44/2.44 ≈ 0.5902 → 渲染 0.59。
    expect(injected).toContain("强度：0.59");
    // 三引用之事件引用 = 该源最近（本例唯一）affect 行的 sourceId。
    expect(injected).toContain("events=affect-corr-");
  });

  it("无 affect 行 / |valence|<0.15 → mood 不成束，填充拍走神游（Plan8.9 终拍++：wander=默认）", async () => {
    await seedFirstContactDone(root);
        // Plan8.9 终拍：种一条近时 hotchat 行（推入 1h 冷却——否则热点唠嗑源
    // 抢先于 wander/pressure/practice 的填充拍）。
    await createCompanionStore(root).events.append({
      sourceId: "hotchat-seed",
      kind: "hotchat",
      payload: {},
      atMs: BASE_NOW - 30 * MIN,
    });
const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection()!;
    // 2026-11-17 序号 1 未命中 wander（%8=2）→ pressure 自检档；无情绪底色。
    expect(injected).toContain("念头：wander:free-association");
  });
});

describe("M-Within T4 R1 — circuits v2 损坏档 fail-safe 回缺省", () => {
  const MB_LEN = createMbState().weights.length;
  const NEG_COMPS = compartmentsOfSign(-1).length;

  /** 手写 v2 档案（weights/lastEventAtMs 以 JSON 文本片段注入，便于构造损坏值）。 */
  async function writeCircuitsFixture(r: string, weightsText: string, lastText?: string): Promise<void> {
    const zeros = new Array(MB_LEN).fill("0").join(",");
    await mkdir(companionDir(r), { recursive: true });
    await writeFile(
      circuitsPath(r),
      `{"v":2,"dfb":{"pressure":0,"firing":false},"flip":{"locked":null,"lockScore":0},` +
        `"mb":{"weights":[${weightsText}],"lastEventAtMs":[${lastText ?? zeros}]},` +
        `"affect":{"lastEventIndex":-1}}`,
      "utf8",
    );
  }

  /** 单条 user-correction 从零权重的训练图案：仅 激活KC(64)×厌恶 compartment(6) 格非零，
   *  值恒 learnRate×strength×(wMax−0)=0.3×0.8×1=0.24。任何残留脏权重（NaN/旧值/错长）
   *  都会破此图案——同时证明"回缺省"与"无 NaN 泄漏"。 */
  function expectPristineSingleCorrection(weights: number[]): void {
    expect(weights).toHaveLength(MB_LEN);
    expect(weights.every((w) => typeof w === "number" && Number.isFinite(w))).toBe(true);
    expect(weights.filter((w) => w !== 0)).toHaveLength(NEG_COMPS * MB_PARAMS.kcActiveK);
    expect(weights.reduce((m, w) => Math.max(m, w), 0)).toBeCloseTo(0.24, 10);
  }

  it("weights 长度不符（期望-1，其余合法）→ mb 回缺省 createMbState，tick 不抛且无 NaN 泄漏", async () => {
    await seedCorrection(root, BASE_NOW);
    const shortZeros = new Array(MB_LEN - 1).fill("0").join(",");
    await writeCircuitsFixture(root, shortZeros);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    // dfb 合法字段照旧载入；tick 结果无 NaN。
    expect(Number.isFinite(r.pressure)).toBe(true);
    // 训练从零权重池起步并落盘（dirty：训练+水位）→ 持久化图案 = 纯净单事件图案。
    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.v).toBe(3);
    expectPristineSingleCorrection(snap!.mb!.weights!);
    expect(snap!.mb!.lastEventAtMs![0]).toBeGreaterThanOrEqual(0);
    expect(snap!.mb!.lastEventAtMs!.every((t) => Number.isFinite(t))).toBe(true);
  });

  it("weights 含非有限数（Infinity 元素 / null=JSON 对 NaN 的落盘态）→ 同上回缺省", async () => {
    await seedCorrection(root, BASE_NOW);

    // 案例 a：1e999 是合法 JSON number 字面量，JSON.parse 得 Infinity；定长校验内 isFinite 拦截。
    const infZeros = new Array(MB_LEN).fill("0");
    infZeros[5] = "1e999";
    await writeCircuitsFixture(root, infZeros.join(","));
    const rtA = makeRuntime(root);
    rtA.setMode("signal");
    await rtA.tick();
    let snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expectPristineSingleCorrection(snap!.mb!.weights!);

    // 案例 b：null 元素（= 内存 NaN/Infinity 经 JSON.stringify 的真实落盘形态，typeof≠number 拦截）。
    const nullZeros = new Array(MB_LEN).fill("0");
    nullZeros[7] = "null";
    await writeCircuitsFixture(root, nullZeros.join(","));
    const rtB = makeRuntime(root); // 同 owner 续任；水位既回 -1 则从行 0 重训（旧档已判定不可信）
    rtB.setMode("signal");
    await rtB.tick();
    snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expectPristineSingleCorrection(snap!.mb!.weights!);

    // 案例 c：整档非法 JSON（裸 NaN token）→ 读侧 null → 全缺省（tick 照常，不炸回路）。
    await writeFile(circuitsPath(root), '{"v":2,"dfb":{"pressure":NaN},"flip":{}}', "utf8");
    const rtC = makeRuntime(root);
    rtC.setMode("signal");
    const rC = await rtC.tick();
    expect(Number.isFinite(rC.pressure)).toBe(true);
    snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expectPristineSingleCorrection(snap!.mb!.weights!);
  });
});

// ───────────────────────── M-Drive Plan5 T1 两行修 ─────────────────────────

describe("M-Drive T1 两行修① — 消费循环未来行守卫（不训练但水位照推）", () => {
  it("未来行（atMs>tick now）零训练、水位照推；时钟追上后也不补训（水位已过绝不重试）", async () => {
    // 未来 1h 的纠正行——生产者注入错位/时钟回拨的真实形态（本弧生产者接线后
    // ingest 的 nowMs 全由调用方给，错位必须被消费侧守卫兜住）。
    await seedCorrection(root, BASE_NOW + 60 * MIN);
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { ownerId: "A", clock: () => clock, buildTuple: affectAlignedTuple });
    rt.setMode("signal");
    await rt.tick();
    let snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    // 水位照推：行 0 已被越过（tick 读取窗内仅 1 行 → 水位 0，含未来行）。
    expect(snap?.affect?.lastEventIndex).toBe(0);
    // 零训练：mb 权重全零（单次训练即达 0.24 量级——全零是唯一无训练形态）。
    expect(maxWeight(snap!.mb!.weights!)).toBe(0);

    // 时钟追上未来行 → 二次 tick 不补训（水位幂等主导：同一行绝不二次消费）。
    clock = BASE_NOW + 120 * MIN;
    await rt.tick();
    snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(maxWeight(snap!.mb!.weights!)).toBe(0);
  });
});

describe("M-Drive T1 两行修② — mb 校验失败复位同步水位回 -1（事件仍在盘可重训）", () => {
  it("v2 档 mb 错长 + 水位 5 → 复位 -1 → 盘上 affect 行从行 0 重训（权重非零、水位落回真实消费末端）", async () => {
    await seedCorrection(root, BASE_NOW);
    await mkdir(companionDir(root), { recursive: true });
    // 声明了 mb 块（错长→校验失败）且水位 5 的 v2 档：修复前形态 = mb 回缺省但
    // 水位留 5 → 盘上行 0 永不再训练（全零权重×「已消费」悬空水位，可救数据被
    // 永久压在水位之下）；修复后 = 水位同步 -1 → 行 0 重训。
    await writeFile(
      circuitsPath(root),
      `{"v":2,"dfb":{"pressure":0.1,"firing":false},"flip":{"locked":null,"lockScore":0},` +
        `"mb":{"weights":[0,0],"lastEventAtMs":[0,0]},"affect":{"lastEventIndex":5}}`,
      "utf8",
    );
    const rt = makeRuntime(root, { ownerId: "A", buildTuple: affectAlignedTuple });
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r.owner).toBe(true);
    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    // 重训发生（权重非零）且水位 = tick 读取窗末端（1 行 → 0，而非留档的 5）。
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0);
    expect(snap?.affect?.lastEventIndex).toBe(0);
  });
});

// ───────────────────────── M-Within Plan4 T5 ─────────────────────────

describe("M-Within T5 — 反思源接线（reflection > mood > wander > pressure）", () => {
  it("新红行 + 无反思历史 → 反思 beat：source=memory、topic 反映题材、eventRef 锚 affect 行、reflection 冷却行落盘", async () => {
    await seedRedMission(root, BASE_NOW);
    await seedFirstContactDone(root);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });

    const injected = rt.takeInjection()!;
    // topic = reflect:<kind>:<title>；title = payload.evidenceRef（mission:<id>）。
    expect(injected).toContain("念头：memory:reflect:task-red:mission:m1");
    // rawSalience 按类查表（task-red=0.8）——preferences 空则 salience 原样渲染。
    expect(injected).toContain("强度：0.80");
    // 三引用之事件引用 = [题材 id, ...spanRefs 前二] = affect 行 sourceId。
    expect(injected).toContain("events=affect-mission-m1-gate-red");
    // beat 事件行携带 source/topic（可观测面）。
    const beats = await createCompanionStore(root).events.list(["beat"]);
    expect(beats).toHaveLength(1);
    expect(beats[0]!.payload).toMatchObject({
      source: "memory",
      topic: expect.stringContaining("reflect:task-red"),
    });
    // 冷却依据行：kind "reflection"（sourceId = reflection-<dayUtc>-<seq>）。
    const reflections = await createCompanionStore(root).events.list(["reflection"]);
    expect(reflections).toHaveLength(1);
    expect(reflections[0]!.sourceId).toBe(`reflection-${TODAY}-1`);
  });

  it("冷却内（<4h）不重发：回落既有档位，不再落 reflection 行", async () => {
    await seedRedMission(root, BASE_NOW);
    // 1h 前反思过 → 冷却中：题材在场也不反思。
    await seedReflectionEvent(root, BASE_NOW - 60 * MIN);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r.acted).toBe(true);
    const injected = rt.takeInjection()!;
    // 冷却语义：不出现反思 directive（具体回落 mood/wander/pressure 哪档不在本钉范围——
    // tupleStub 与训练元组不对齐，mood 读出无重叠）。负空间钉 source memory。
    expect(injected).not.toContain("reflect:");
    expect(injected).not.toContain("念头：memory:");
    expect(await createCompanionStore(root).events.list(["reflection"])).toHaveLength(1);
  });

  it("冷却过后（>4h）重发：反思再次成束，冷却行 seq 递增", async () => {
    await seedRedMission(root, BASE_NOW);
    await seedFirstContactDone(root);

    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    await rt.tick();
    expect(rt.takeInjection()!).toContain("reflect:task-red");

    // 越反思冷却（4h）+ beat 冷却（30min）。
    clock = BASE_NOW + 4 * 60 * MIN + 31 * MIN;
    const r2 = await rt.tick();
    expect(r2).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).toContain("reflect:task-red");

    const reflections = await createCompanionStore(root).events.list(["reflection"]);
    expect(reflections.map((e) => e.sourceId).sort()).toEqual([
      `reflection-${TODAY}-1`,
      `reflection-${TODAY}-2`,
    ]);
  });

  // M-Fly L83 —— 反思适应曲线（真机：唯一一条红行被反思 24 次，四天没停）。
  it("同一题材想够两次 → 消化：第三拍不再反思（落 wander/其它档），回头确认的显著度递减", async () => {
    await seedRedMission(root, BASE_NOW);
    await seedFirstContactDone(root);
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    await rt.tick();
    const d1 = rt.takeInjection()!;
    expect(d1).toContain("reflect:task-red");
    expect(d1).toContain("强度：0.80"); // 首次=类基值
    // 越反思冷却（4h）+ beat 冷却（30min）：回头确认一次，显著度 ×0.6。
    clock = BASE_NOW + 4 * 60 * MIN + 31 * MIN;
    await rt.tick();
    const d2 = rt.takeInjection()!;
    expect(d2).toContain("reflect:task-red");
    expect(d2).toContain("强度：0.48");
    // 第三次（再越冷却）：同一题材想够了 → 消化，不再反思（负空间钉：不出现反思束）。
    clock = BASE_NOW + 9 * 60 * MIN + 62 * MIN;
    await rt.tick();
    const d3 = rt.takeInjection()!;
    expect(d3).not.toContain("reflect:");
    expect(d3).not.toContain("念头：memory:");
    // 反思行只落两次（第三拍不再落）。
    expect(await createCompanionStore(root).events.list(["reflection"])).toHaveLength(2);
  });

  it("源序：反思题材与 mood 底色同时在场 → 反思优先（拍板 reflection>mood）", async () => {
    // 对齐元组下 correction 让 mood 成束（T4 用例前提），但它同时是反思题材
    // （corrected 类）——有具体题材的先占 think-turn。
    await seedCorrection(root, BASE_NOW);
    await seedFirstContactDone(root);

    const rt = makeRuntime(root, { buildTuple: affectAlignedTuple });
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection()!;
    expect(injected).toContain("念头：memory:reflect:corrected:manual");
    expect(injected).not.toContain("念头：mood:");
    expect(injected).toContain("强度：0.75"); // corrected 类 salience
  });

  it("无反思类 affect 行（task-complete/mission-abandoned）→ 不硬凑反思", async () => {
    const res = await ingestMissionOutcome(createCompanionStore(root), {
      missionId: "m2",
      outcome: "task-complete",
      domain: "general",
      nowMs: BASE_NOW,
    });
    expect(res).toEqual({ ok: true, appended: true });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    expect(rt.takeInjection()!).not.toContain("reflect:");
    // 无题材 → 也不落 reflection 行。
    expect(await createCompanionStore(root).events.list(["reflection"])).toEqual([]);
  });

  it("未来行 / NaN 行 fail-closed：atMs>now 或 NaN 的 affect 行不作反思题材", async () => {
    const store = createCompanionStore(root);
    // 直接落行构造未来/NaN atMs（防御解析面——绕过 ingest 的调用方契约）。
    await store.events.append({
      sourceId: "affect-mission-fut-gate-red",
      kind: "affect",
      payload: { affectKind: "gate-red", domain: "general", evidenceRef: "mission:fut" },
      atMs: BASE_NOW + 60 * MIN,
    });
    await store.events.append({
      sourceId: "affect-mission-nan-gate-red",
      kind: "affect",
      payload: { affectKind: "gate-red", domain: "general", evidenceRef: "mission:nan" },
      atMs: Number.NaN,
    });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).not.toContain("reflect:");
  });

  it("off 零反思：off tick 不组反思束（出厂 off 早退——既有门覆盖反思源）", async () => {
    await seedRedMission(root, BASE_NOW);
    const rt = makeRuntime(root);
    const r = await rt.tick(); // off
    expect(r).toMatchObject({ acted: false, reason: "off" });
    expect(await createCompanionStore(root).events.list(["reflection"])).toEqual([]);
  });
});

// ───────────────────────── M-Within Plan4 T6 ─────────────────────────

describe("M-Within T6 — 睡眠整理（安静首 tick 蒸馏入日记 + 工作记忆归档）", () => {
  /** 55 条 thoughts：53 个独立 topic + "topic-merge" 组 2 条（同题合并）。全部
   *  adoptedCount=2 → importance 钳 1.0 ≥ 阈值 0.35 → 每组都入日记：
   *  组数 54、日记行 54、survivors=54 组代表截 cap 50、forgotten=55−50=5。 */
  async function seed55Thoughts(r: string): Promise<void> {
    const store = createCompanionStore(r);
    for (let i = 1; i <= 53; i++) {
      const ok = await store.thoughts.append({
        id: `th-${String(i).padStart(2, "0")}`,
        topic: `topic-${String(i).padStart(2, "0")}`,
        text: `念头 ${i}`,
        createdAtMs: BASE_NOW - (60 - i) * MIN,
        adoptedCount: 2,
      });
      expect(ok).toBe(true);
    }
    for (const [id, backMin] of [["th-54", 2], ["th-55", 1]] as const) {
      const ok = await store.thoughts.append({
        id,
        topic: "topic-merge",
        text: `合并念 ${id}`,
        createdAtMs: BASE_NOW - backMin * MIN,
        adoptedCount: 2,
      });
      expect(ok).toBe(true);
    }
  }

  it("日界 tick（跨 UTC 日）→ journal 行=组数 54、merge 行 merged=2、thoughts 剩 survivors≤cap、consolidate 锚落盘", async () => {
    await seed55Thoughts(root);
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    const store = createCompanionStore(root);

    // 首 tick：立基线，不蒸馏（thoughts 55 原样、journal 空、无 consolidate 行）。
    const r1 = await rt.tick();
    expect(r1).toMatchObject({ owner: true });
    expect(await store.thoughts.list()).toHaveLength(55);
    expect(await store.journal.list()).toEqual([]);
    expect(await store.events.list(["consolidate"])).toEqual([]);

    // 跨 UTC 日界 → 整理（Plan8.9：日界门取代旧的「安静时段边沿」——没有静默期了）。
    clock = BASE_NOW + 24 * 60 * 60_000;
    const r2 = await rt.tick();
    expect(r2).toMatchObject({ owner: true });

    const journal = await store.journal.list();
    expect(journal).toHaveLength(55); // 53 独立 + 1 merge 组 + 1 日迹行（L47），全部过阈值
    const mergeRow = journal.find((row) => row.topic === "topic-merge")!;
    expect(mergeRow).toMatchObject({ merged: 2, dayUtc: TODAY });
    expect(mergeRow.headline).toBe("合并念 th-55"); // 组代表 = 更新者（createdAtMs 最大）
    // 工作记忆归档：survivors = 54 组代表截 cap 50（≤ DISTILL_PARAMS.survivorCap）。
    const survivors = await store.thoughts.list();
    expect(survivors.length).toBeLessThanOrEqual(DISTILL_PARAMS.survivorCap);
    expect(survivors).toHaveLength(50);
    // consolidate 锚行（当日幂等键——防重启重复蒸馏）。
    const anchors = await store.events.list(["consolidate"]);
    expect(anchors).toHaveLength(1);
    // 锚按**整理发生的那一天**命名（跨日整理 → 次日锚）。
    expect(anchors[0]!.sourceId).toBe(`consolidate-${utcDay(BASE_NOW + 24 * 60 * 60_000)}`);
    expect(anchors[0]!.payload).toMatchObject({ journalRows: 54, survivors: 50, forgotten: 5 });
  });

  it("同日第二 tick 不重复蒸馏（consolidate 锚幂等——journal 不翻倍）", async () => {
    await seed55Thoughts(root);
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    await rt.tick(); // 基线
    clock = BASE_NOW + 24 * 60 * 60_000;
    await rt.tick(); // 跨日 → 蒸馏
    const store = createCompanionStore(root);
    expect(await store.journal.list()).toHaveLength(55);
    expect(await store.thoughts.list()).toHaveLength(50);

    await rt.tick(); // 同日第二 tick
    expect(await store.journal.list()).toHaveLength(55);
    expect(await store.thoughts.list()).toHaveLength(50);
    expect(await store.events.list(["consolidate"])).toHaveLength(1);
  });

  it("重启后（新实例）当日不重复蒸馏（锚持久化幂等）", async () => {
    await seed55Thoughts(root);
    let clock = BASE_NOW;
    const rtA = makeRuntime(root, { clock: () => clock });
    rtA.setMode("signal");
    await rtA.tick();
    clock = BASE_NOW + 24 * 60 * 60_000;
    await rtA.tick();
    const store = createCompanionStore(root);

    // 新实例（首 tick 只立基线 → 不当作跨日；且当日锚在场 → 拒）。
    const rtB = makeRuntime(root, { clock: () => clock });
    rtB.setMode("signal");
    await rtB.tick();
    expect(await store.journal.list()).toHaveLength(55);
    expect(await store.thoughts.list()).toHaveLength(50);
    expect(await store.events.list(["consolidate"])).toHaveLength(1);
  });

  it("Plan8.9 终拍+ —— 自检档的好奇心轮盘：preFocus 非空且跨拍轮转（不再重复同一个方向）", async () => {
    const store = createCompanionStore(root);
    await store.events.append({
      sourceId: "first-contact-done", kind: "first-contact-done", payload: {},
      atMs: BASE_NOW - 120 * MIN,
    });
    // 种 hotchat 冷却（让填充拍直接走 self-check）。
    await store.events.append({
      sourceId: "hotchat-seed", kind: "hotchat", payload: {}, atMs: BASE_NOW - 30 * MIN,
    });
    const rt = makeRuntime(root, { clock: () => BASE_NOW });
    rt.setMode("always");
    const r1 = await rt.tick();
    const d1 = rt.takeInjection()!;
    // preFocus 非空（轮盘给了方向——不再是空白「有什么新事？」）。
    expect(d1).toContain("预聚焦：");
    expect(d1.length).toBeGreaterThan(300); // 方向叙事在场
    // 跨拍轮转：第 2 拍（beat 序号不同）→ 哈希不同 → 不同方向（高概率——6 个方向，
    // 验证连续 3 拍里至少 2 个不同方向）。
    const directions = new Set<string>();
    directions.add(d1.split("预聚焦：")[1]?.split("\n")[0] ?? "d1");
    let fired = 0;
    for (let i = 0; i < 10; i++) {
      // 推 beat 冷却，逐拍取方向。步长 15min（2026-11-25 飘测加固）：拍间隔是
      // 3~10min × L90 脑态乘子（≤1.35，最长 13.5min）——10min 步长下「沉」态的拍
      // 会被冷却吞掉、方向样本变少；15min 恒过冷却，样本数只取决于别的闸。
      const clockNow = BASE_NOW + (i + 1) * 15 * MIN;
      const rtN = makeRuntime(root, { clock: () => clockNow });
      rtN.setMode("always");
      const rN = await rtN.tick();
      const dN = rtN.takeInjection();
      if (dN !== undefined) {
        fired += 1;
        const dir = dN.split("预聚焦：")[1]?.split("\n")[0] ?? "?";
        directions.add(dir);
      }
    }
    // 轮转确认（不是同一个方向重复）。断言消息带成拍数与方向集——再飘时一眼可判
    // 是「没成拍」（fired 小）还是「方向撞车」（directions 小）。单跑本用例 12 次
    // 恒为 11/11 成拍、7 种方向（确定性哈希）；飘只在整文件运行里出现过 1 次。
    expect(fired, `成拍 ${fired}/10——拍被哪道闸拦了？`).toBeGreaterThan(5);
    expect(directions.size, `方向集：${[...directions].join(" / ")}`).toBeGreaterThan(1);
  });

  it("认知需求（understand，用户令 2026-11-24）：饿→升起「想了解世界」→去看即饱→冷却内不再出；源不写死", async () => {
    // ① 门关：刚看过世界（understand 饱足）→ 不硬找话（未观测基线 0.5 也不算饿）。
    const storeA = createCompanionStore(root);
    await storeA.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: BASE_NOW - 60 * MIN });
    await storeA.events.append({ sourceId: "looked-1", kind: "drive", payload: { drive: "understand", delta: 0.6, evidenceRef: "just-looked" }, atMs: BASE_NOW - 5 * MIN });
    const rtA = makeRuntime(root, { clock: () => BASE_NOW });
    rtA.setMode("always");
    await rtA.tick();
    const dA = rtA.takeInjection() ?? "";
    expect(dA).not.toContain("world:curiosity");
    expect(await storeA.events.list(["hotchat"])).toHaveLength(0);
    // ② 门开：grow 饿（久没学新东西）→ 升起「想了解世界」，且指令不带任何固定源。
    const rootB = await mkdtemp(join(tmpdir(), "wudao-curiosity-"));
    try {
      const storeB = createCompanionStore(rootB);
      await storeB.events.append({ sourceId: "first-contact-done", kind: "first-contact-done", payload: {}, atMs: BASE_NOW - 60 * MIN });
      // 造饿：认知需求久未被满足（负 delta 行把 understand 饱足压到门下——
      // 空史基线 0.5 不够饿是对的：没有「久没看」的证据就不算饿）。
      await storeB.events.append({ sourceId: "stale-1", kind: "drive", payload: { drive: "understand", delta: -0.5, evidenceRef: "nothing-new-for-days" }, atMs: BASE_NOW - 120 * MIN });
      const rtB = createCompanionRuntime({
        rootDir: rootB, now: () => BASE_NOW, ownerId: "owner-C",
        readSignals: (n) => signals(n, false), readActivity: () => ({ activityMs: 0, idleMs: 0 }),
        isRunInFlight: () => false, buildTuple: tupleStub,
      });
      rtB.setMode("always");
      const r = await rtB.tick();
      expect(r.acted).toBe(true);
      const d = rtB.takeInjection()!;
      expect(d).toContain("world:curiosity");
      expect(d).toContain("你自己定"); // 去哪看由模型决策
      expect(d).not.toContain("toutiao"); // 写死源退役
      expect(d).not.toContain("热榜"); // 不指定来源
      expect(d).toContain("像朋友"); // 聊天不是播报
      expect(await storeB.events.list(["hotchat"])).toHaveLength(1); // 频控台账照落
      // 回路闭合：去看过 → 认知需求落饱足行（有出处）——没有这行它只会饿。
      const lookRows = (await storeB.events.list(["drive"])).filter((e) => e.sourceId.startsWith("understand-look-"));
      expect(lookRows).toHaveLength(1);
      const satAfter = readSatiety(
        lookRows.map((e) => ({ sourceId: e.sourceId, drive: "understand" as const, delta: (e.payload as { delta: number }).delta, atMs: e.atMs, evidenceRef: "" })),
        "understand", BASE_NOW,
      );
      expect(satAfter).toBeGreaterThan(0.5); // 比基线饱
      expect(rtB.takeInjection()).toBeUndefined(); // 冷却门：不重复
    } finally {
      await rm(rootB, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("Plan8.9 —— always 档：零信号也跳（陪伴该有的样——主动在场）", async () => {
    const store = createCompanionStore(root);
    // pet 道的 runtime（lane:"pet"——单参面别名到本道）；出厂缺省档 = always。
    const rt = createCompanionRuntime({
      rootDir: root,
      now: () => BASE_NOW,
      ownerId: "owner-A",
      lane: "pet",
      readSignals: (n) => signals(n, false), // 零信号
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
      buildTuple: tupleStub,
    });
    expect(rt.getMode()).toBe("always"); // 出厂缺省 pet 道 = always
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat", owner: true });
    const d = rt.takeInjection()!;
    expect(d).toContain("[脉搏·显化]"); // 念头指令（内部——不进对话面）
    // 念头行照落（复盘面）。
    expect((await store.events.list(["beat"])).length).toBe(1);
  });

  it("Plan8.8 — 主动学习：失败域出练习念头（有出处）、冷却与当日上限计数", async () => {
    const store = createCompanionStore(root);
    // 初识已完结（否则 first-contact 恒压在最前，练习源永远轮不到）。
    await store.events.append({
      sourceId: FIRST_CONTACT_DONE_SOURCE_ID,
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW - 120 * MIN,
    });
    // Plan8.9 终拍：种 hotchat 冷却（否则热点唠嗑抢先于 practice）。
    await store.events.append({
      sourceId: "hotchat-seed",
      kind: "hotchat",
      payload: {},
      atMs: BASE_NOW - 30 * MIN,
    });
    // 台账里的**退步**证据（两次分数，最近一次掉下去）——学习候选的真实出处。
    await store.capability.append({ sourceId: "eval-rebase-1", domain: "rebase", score: 0.9, atMs: BASE_NOW - 3 * 86_400_000, evidenceRef: "evals:run-1" });
    await store.capability.append({ sourceId: "eval-rebase-2", domain: "rebase", score: 0.5, atMs: BASE_NOW - 2 * 86_400_000, evidenceRef: "evals:run-2" });
    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    const d = rt.takeInjection()!;
    expect(d).toContain("念头：drive:practice:rebase"); // 学习源胜出（无反思/愿望/情绪争夺）
    expect(d).toContain("events=eval-rebase-2"); // 出处=那次退步的台账行
    expect(d).toContain("退步了"); // 预聚焦叙事
    // 落地行：kind:"practice" 幂等（sourceId=practice-<day>-<seq>）。
    const rows = await store.events.list(["practice"]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toMatchObject({ domain: "rebase", reason: "regressed" });
    // 冷却门：紧接着再 tick（beat 冷却未到）——练习行不增。
    expect(rt.takeInjection()).toBeUndefined();
  });

  it("Plan8.6 — 滚动复盘：白天攒满 10 条即整理（不必等到夜间安静时段）", async () => {
    const store = createCompanionStore(root);
    // 立基线（首个 tick 时盘上零念头）。
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    expect(await store.journal.list()).toEqual([]);
    // 本次运行期间陆续攒满 10 条念头。
    for (let i = 1; i <= 10; i += 1) {
      await store.thoughts.append({
        id: `roll-${i}`,
        topic: `roll-topic-${i}`,
        text: `白天念头 ${i}`,
        createdAtMs: BASE_NOW + i * MIN,
      });
    }
    await rt.tick();
    const journal = await store.journal.list();
    expect(journal.length).toBeGreaterThan(0); // 白天也有复盘产物了
    const anchors = await store.events.list(["consolidate"]);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.payload).toMatchObject({ trigger: "rollover" });
  });

  it("M-Fly L77b — 历史报错尾念头自愈：混合脏/净 → 净的入档、脏的出工作记忆；全脏 → 清空", async () => {
    // 真机形态（0.5.54 前）：pulse-thoughts 里五条 `(error: provider request
    // failed: 400 …)`。L77 只挡新进的；存量的会经 survivors 永远留在工作记忆。
    const store = createCompanionStore(root);
    const ERR = "(error: provider request failed: 400 {\"code\":\"1211\"} — glm-code)";
    // 混合：2 条报错尾 + 10 条正常（adoptedCount:2 过日记阈）。
    await store.thoughts.append({ id: "dirty-1", topic: "wander:free-association", text: ERR, createdAtMs: BASE_NOW - 20 * MIN, adoptedCount: 0 });
    await store.thoughts.append({ id: "dirty-2", topic: "drive:hotchat:trending", text: ERR, createdAtMs: BASE_NOW - 19 * MIN, adoptedCount: 0 });
    for (let i = 1; i <= 10; i += 1) {
      await store.thoughts.append({ id: `clean-${i}`, topic: "clean-topic", text: `真念头 ${i === 10 ? "十" : i}`, createdAtMs: BASE_NOW - (18 - i) * MIN, adoptedCount: 2 });
    }
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick(); // 立基线（首拍不蒸馏）
    // 攒到过滚动阈：再加 1 条净念头（11 条净 + 2 脏 = 13 > 10）。
    await store.thoughts.append({ id: "clean-11", topic: "clean-topic", text: "真念头 十一", createdAtMs: BASE_NOW - 5 * MIN, adoptedCount: 2 });
    await rt.tick();
    const thoughtsAfter = await store.thoughts.list();
    expect(thoughtsAfter.some((t) => t.id.startsWith("dirty-"))).toBe(false); // 脏的出工作记忆
    expect(thoughtsAfter.length).toBeGreaterThan(0); // 净的留下（survivor）
    const journal = await store.journal.list();
    expect(journal.some((r) => r.headline.startsWith("(error: "))).toBe(false); // 脏的不进日记
    expect(journal.some((r) => r.topic === "clean-topic")).toBe(true); // 净的入档
    // 全脏：工作记忆只剩报错尾 → 下次整理清空。
    await store.thoughts.rewrite([
      { id: "only-dirty", topic: "x", text: ERR, createdAtMs: BASE_NOW - MIN, adoptedCount: 0 },
    ]);
    let clock = BASE_NOW + 24 * 60 * 60_000; // 跨日触发整理
    const rt2 = makeRuntime(root, { clock: () => clock });
    rt2.setMode("signal");
    await rt2.tick();
    await rt2.tick();
    expect(await store.thoughts.list()).toEqual([]);
    void clock;
  });

  it("M-Fly L76 — 日记同题同日幂等：survivors 反复入档不刷屏（真机 1076 行→51 唯一）", async () => {
    // 真机定谳：journal.jsonl 1076 行只有 51 个唯一 (day,topic)——95% 重复。
    // 病根：survivors 里长期驻留的念头每次 consolidate（日界+每次 rollover）都
    // 被重新蒸馏入档，同一行刷屏（first-contact:hello 86 行 1 唯一 headline）。
    // 门控：同 day + 同 topic + 同 headline 全同 → 不重复写；实质更新照写。
    const store = createCompanionStore(root);
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick(); // 立基线
    // 第一批：10 条同话题同文本念头（> THOUGHT_ROLLOVER=10 触发滚动整理）。
    for (let i = 1; i <= 10; i += 1) {
      await store.thoughts.append({
        id: `dup-a-${i}`,
        topic: "dup-topic",
        text: "同一条念头",
        createdAtMs: BASE_NOW + i * MIN,
        adoptedCount: 2,
      });
    }
    await rt.tick();
    const afterFirst = (await store.journal.list()).filter((r) => r.topic === "dup-topic");
    expect(afterFirst).toHaveLength(1); // 第一次整理：入档 1 行
    // 第二批：同话题同文本（新 id/时间——survivors 代表被同题覆盖，headline 不变）。
    for (let i = 1; i <= 10; i += 1) {
      await store.thoughts.append({
        id: `dup-b-${i}`,
        topic: "dup-topic",
        text: "同一条念头",
        createdAtMs: BASE_NOW + (20 + i) * MIN,
        adoptedCount: 2,
      });
    }
    await rt.tick();
    const afterSecond = (await store.journal.list()).filter((r) => r.topic === "dup-topic");
    expect(afterSecond).toHaveLength(1); // 第二次整理：全同 → 不刷屏
    // 实质更新（headline 变了）→ 照写（信息不丢）。攒 12 条触发滚动整理
    // （锚=roll-<thoughtsNow.length>：数量须与上次不同才开门——既有幂等设计）。
    for (let i = 1; i <= 12; i += 1) {
      await store.thoughts.append({
        id: `dup-c-${i}`,
        topic: "dup-topic",
        text: i === 12 ? "换了说法的新念头" : "同一条念头",
        createdAtMs: BASE_NOW + (40 + i) * MIN,
        adoptedCount: 2,
      });
    }
    await rt.tick();
    const afterThird = (await store.journal.list()).filter((r) => r.topic === "dup-topic");
    expect(afterThird.length).toBeGreaterThan(afterSecond.length);
    expect(afterThird.some((r) => r.headline === "换了说法的新念头")).toBe(true);
  });

  it("M-Fly L73 — 重启健壮的日界：跨日发生在停机期间，新实例首拍照样落日迹（且幂等）", async () => {
    // 真机定谳的缺口：日界门原只认「本实例上一拍」——发版重启/关机过夜
    // 期间跨的日被吞掉（四天只落一行日迹）。L73：首拍从事件行回填上一活日。
    const store = createCompanionStore(root);
    let clock = BASE_NOW;
    const a = makeRuntime(root, { clock: () => clock });
    a.setMode("signal");
    await a.tick(); // 实例 A：日 1 活过（日 1 尚未结束——不落日迹）
    expect((await store.journal.list()).filter((r) => r.topic === "trail")).toHaveLength(0);
    a.stop();
    // 停机过夜——跨日发生在停机期间。
    clock = BASE_NOW + 24 * 60 * 60_000;
    const b = makeRuntime(root, { clock: () => clock });
    b.setMode("signal");
    await b.tick(); // 实例 B 首拍
    const trailRows = (await store.journal.list()).filter((r) => r.topic === "trail");
    expect(trailRows).toHaveLength(1);
    expect(trailRows[0]!.dayUtc).toBe("2026-11-17"); // 归档的是刚过去的日 1
    // 幂等：同日再起一个实例——最近活日已是今天，不算再跨日。
    const c = makeRuntime(root, { clock: () => clock });
    c.setMode("signal");
    await c.tick();
    expect((await store.journal.list()).filter((r) => r.topic === "trail")).toHaveLength(1);
    expect(await store.events.list(["trail-archive"])).toHaveLength(1);
    // 「每次启动蒸一遍」的原顾虑：整理锚行恒一天一枚。
    expect(await store.events.list(["consolidate"])).toHaveLength(1);
  });

  it("无 thoughts → 跨日整理零产物：不写 journal、不建 thoughts/journal 文件", async () => {
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    await rt.tick(); // 基线
    clock = BASE_NOW + 24 * 60 * 60_000; // 跨日 → 整理（但盘上零念头）
    await rt.tick();
    const store = createCompanionStore(root);
    // L47 起跨日 tick 会写一行脑迹自传（brain 产物与 thoughts 蒸馏独立——
    //  脑活过这一天就有自传；蒸馏零产物契约不变，journal 允许恰这一行）。
    const journalRows = await store.journal.list();
    expect(journalRows).toHaveLength(1);
    expect(journalRows[0]!.topic).toBe("trail");
    // 锚行照落（「今日已整理」本身是状态——幂等键；一天一行，不是噪音）。
    expect(await store.events.list(["consolidate"])).toHaveLength(1);
    expect((await store.events.list(["consolidate"]))[0]!.payload).toMatchObject({
      journalRows: 0,
      survivors: 0,
      forgotten: 0,
    });
    // 空蒸馏零文件副作用：pulse-thoughts.jsonl 不出现（journal.jsonl 因
    //  L47 脑迹行会出现——见上）。
    await expect(stat(join(companionDir(root), "pulse-thoughts.jsonl"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("off 不整理：跨日零动作（thoughts 原样、无 journal、无 consolidate 行）", async () => {
    await seed55Thoughts(root);
    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock }); // 出厂 off
    await rt.tick();
    clock = BASE_NOW + 24 * 60 * 60_000;
    const r2 = await rt.tick();
    expect(r2).toMatchObject({ acted: false, reason: "off" });
    const store = createCompanionStore(root);
    expect(await store.thoughts.list()).toHaveLength(55);
    expect(await store.journal.list()).toEqual([]);
    expect(await store.events.list(["consolidate"])).toEqual([]);
    expect(rt.takeInjection()).toBeUndefined();
  });
});

// ───────────────────────── M-Within Plan4 T7 ─────────────────────────

describe("M-Within T7 — off 零摄取（宪法回归：摄取在 off 下零发生）", () => {
  it("off 态 + 预置 affect 行 + 多次 tick → events.jsonl 行数不变、无任何消费痕迹、circuits.json 不出现", async () => {
    // 预置两条红结局 affect 行（真实 T3 ingest 落入）。「记录≠激活」正交面：
    // 行在盘上是任务期记账（signal 态摄取的输入）；off = 完全静默——摄取零发生。
    await seedRedMission(root, BASE_NOW); // gate-red
    const ratchet = await ingestMissionOutcome(createCompanionStore(root), {
      missionId: "m2",
      outcome: "ratchet-red",
      domain: "general",
      nowMs: BASE_NOW,
    });
    expect(ratchet).toEqual({ ok: true, appended: true });

    const store = createCompanionStore(root);
    const eventsPath = join(companionDir(root), "events.jsonl");
    const countLines = async (): Promise<number> =>
      (await readFile(eventsPath, "utf8")).split("\n").filter((l) => l.trim() !== "").length;
    expect(await countLines()).toBe(2); // 摄取前基线：恰好两条预置行

    const rt = makeRuntime(root); // 出厂 off
    for (let i = 0; i < 3; i += 1) {
      const r = await rt.tick();
      expect(r).toMatchObject({ acted: false, reason: "off", injectionQueued: false });
    }
    expect(rt.takeInjection()).toBeUndefined();

    // events.jsonl 行数不变：beat/reflection/consolidate 等任何消费痕迹行零落盘。
    expect(await countLines()).toBe(2);
    expect(await store.events.list()).toHaveLength(2);
    expect(await store.events.list(["affect"])).toHaveLength(2);
    // circuits.json 不出现（水位未动、零 MB 训练）；owner 亦未选主（off 零痕迹早退）。
    expect(await readJson(circuitsPath(root))).toBeNull();
    expect(await readJson(ownerPath(root))).toBeNull();
  });
});

// ───────────────────────── M-Drive Plan5 T4 ─────────────────────────

describe("M-Drive T4 — drive 生产者（ingestDriveEvent 校验 + mission 映射 + repl 接线钉）", () => {
  it("越界/非有限 delta、未知 drive → typed 拒零落盘；合法行 payload 逐字段落盘且 sourceId 幂等", async () => {
    const store = createCompanionStore(root);
    expect(
      await ingestDriveEvent(store, { sourceId: "d-bad", drive: "belong", delta: 1.5, evidenceRef: "e", nowMs: BASE_NOW }),
    ).toEqual({ ok: false, reason: "delta-out-of-range" });
    expect(
      await ingestDriveEvent(store, { sourceId: "d-bad", drive: "belong", delta: -1.01, evidenceRef: "e", nowMs: BASE_NOW }),
    ).toEqual({ ok: false, reason: "delta-out-of-range" });
    expect(
      await ingestDriveEvent(store, { sourceId: "d-bad", drive: "belong", delta: Number.NaN, evidenceRef: "e", nowMs: BASE_NOW }),
    ).toEqual({ ok: false, reason: "delta-out-of-range" });
    expect(
      await ingestDriveEvent(store, { sourceId: "d-bad", drive: "hunger", delta: 0.1, evidenceRef: "e", nowMs: BASE_NOW }),
    ).toEqual({ ok: false, reason: "bad-drive" });
    expect(await store.events.list()).toEqual([]); // 拒绝分支零落盘

    const ok = await ingestDriveEvent(store, {
      sourceId: "drive-mission-m9-task-complete",
      drive: "esteem",
      delta: 0.3,
      evidenceRef: "mission:m9",
      nowMs: BASE_NOW,
    });
    expect(ok).toEqual({ ok: true, appended: true });
    // 同 sourceId 二次 → no-op（幂等镜像 store 语义）。
    expect(
      await ingestDriveEvent(store, {
        sourceId: "drive-mission-m9-task-complete",
        drive: "esteem",
        delta: 0.3,
        evidenceRef: "mission:m9",
        nowMs: BASE_NOW + 1,
      }),
    ).toEqual({ ok: true, appended: false });

    expect(await store.events.list(["drive"])).toEqual([
      {
        sourceId: "drive-mission-m9-task-complete",
        kind: "drive",
        payload: { drive: "esteem", delta: 0.3, evidenceRef: "mission:m9", lane: "main" },
        atMs: BASE_NOW,
      },
    ]);
  });

  it("driveOfMissionOutcome：task-complete→esteem+0.3；mission-abandoned→belong−0.2；其余不映射", () => {
    expect(driveOfMissionOutcome("task-complete")).toEqual({ drive: "esteem", delta: 0.3 });
    expect(driveOfMissionOutcome("mission-abandoned")).toEqual({ drive: "belong", delta: -0.2 });
    expect(driveOfMissionOutcome("gate-red")).toBeUndefined();
    expect(driveOfMissionOutcome("ratchet-red")).toBeUndefined();
    expect(driveOfMissionOutcome("whatever")).toBeUndefined();
  });

  it("repl 装配源码钉：missionAffectSink 走共享生产者（drive 生产在 companion-producer 内）", () => {
    const src = readFileSync(fileURLToPath(new URL("../src/repl.ts", import.meta.url)), "utf8");
    expect(src).toContain("missionAffectSink = (event) => {");
    expect(src).toContain("companionProducers.onMissionAffectOutcome(event)");
    // Plan6 T4：drive 生产（driveOfMissionOutcome + drive-mission-<id>-<outcome>
    // 幂等键）随 T1 缝收拢进共享生产者模块——源码钉改钉 companion-producer.ts。
    const producerSrc = readFileSync(
      brainSrcPath("companion-producer.ts"),
      "utf8",
    );
    expect(producerSrc).toContain("driveOfMissionOutcome(event.outcome)");
    expect(producerSrc).toContain("drive-mission-${event.missionId}-${event.outcome}");
  });
});

describe("M-Drive T4 — 愿望链（drive 事件→satiety→仲裁→wish directive 全链）", () => {
  /** belong 重亏欠（−0.4×2 → satiety 钳 0 → deficit 1.0，互抑分 1.0×3=3.0 胜过
   *  未观测 survive 的基线 0.5×5=2.5——仲裁胜者=belong，且证据行在场）。 */
  async function seedBelongStarved(r: string): Promise<void> {
    await seedDriveEvent(r, "drive-belong-1", "belong", -0.4, BASE_NOW);
    await seedDriveEvent(r, "drive-belong-2", "belong", -0.4, BASE_NOW);
  }

  it("belong 亏欠 → wish beat：source=wish、topic=wish:digest:卡题、证据锚 drive 行、卡全字段入 wish 事件行、flip 锁定入档", async () => {
    await seedBelongStarved(root);
    await seedFirstContactDone(root);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });

    const injected = rt.takeInjection()!;
    // topic = wish:<kind>:<title>；belong 目录序第一 = digest，title=前缀模板+summary 截 40。
    expect(injected).toContain("念头：wish:wish:digest:想汇报：belong 驱动亏欠 1.00"); // source:topic 双 wish:（mood:mood 同款渲染约定）
    // rawSalience = 0.55+0.3×(1.0−0.5) = 0.70（preferences 空 → 原样渲染）。
    expect(injected).toContain("强度：0.70");
    // 三引用之事件引用 = why.evidenceRefs = 胜者驱动 drive 行 sourceId 前 2（文件序）。
    expect(injected).toContain("events=drive-belong-1,drive-belong-2");
    // 三律之三随 beam 透传（preFocus=验收行）。
    expect(injected).toContain("验收：digest 落行");

    // 愿望卡行：sourceId=card.id（wish-<dayUtc>-<seq>）幂等锚，payload=卡全字段。
    const wishes = await createCompanionStore(root).events.list(["wish"]);
    expect(wishes).toHaveLength(1);
    expect(wishes[0]!.sourceId).toBe(`wish-${TODAY}-1`);
    expect(wishes[0]!.payload).toEqual({
      id: `wish-${TODAY}-1`,
      kind: "digest",
      drive: "belong",
      // L93：摘要带「为什么饿」的主项——夹具两条 drive 行都不是 sense: 出处 → 全算旧账（−0.80）。
      title: "想汇报：belong 驱动亏欠 1.00（旧账 -0.80）",
      why: { evidenceRefs: ["drive-belong-1", "drive-belong-2"], summary: "belong 驱动亏欠 1.00（旧账 -0.80）" },
      acceptance: "digest 落行",
      maxPerDay: 1,
    });

    // flip 互抑胜者锁定持久化（circuits.json 既有 flip 位——T4 首个写侧消费者）。
    const circuits = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(circuits?.flip?.locked).toBe("drive:belong");
    // lockScore = deficit×(层数+1−层)：六驱动后 belong 基数 3→4（1.00×4）——
    // 仲裁相对序不变（全驱动同比放大），绝对值随层数平移。
    expect(circuits?.flip?.lockScore).toBeCloseTo(4.0, 10);
  });

  it("源序拍板更新：反思题材与愿望同时在场 → 反思优先（reflection>wish），不落 wish 行", async () => {
    await seedRedMission(root, BASE_NOW); // 反思题材（gate-red→task-red）
    await seedBelongStarved(root);
    await seedFirstContactDone(root);

    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection()!;
    expect(injected).toContain("念头：memory:reflect:task-red:");
    expect(injected).not.toContain("wish:");
    // 愿望源缺席不落卡行；反思冷却行照落（既有 T5 语义不动）。
    expect(await createCompanionStore(root).events.list(["wish"])).toEqual([]);
    expect(await createCompanionStore(root).events.list(["reflection"])).toHaveLength(1);
  });

  it("未观测胜者（零 drive 行的 survive 基线胜出）→ 无凭据不造卡：愿望源缺席降级，不抛不落行", async () => {
    // 只落 affect 行（无任何 drive 行）——五驱动全候选，survive 基线胜出但零证据。
    await seedCorrection(root, BASE_NOW);
    await seedReflectionEvent(root, BASE_NOW - 60 * MIN); // 压住反思冷却，排除反射面干扰

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).not.toContain("wish:");
    expect(await createCompanionStore(root).events.list(["wish"])).toEqual([]);
    // 但仲裁照常发生（flip 锁定基线胜者——持久语义不受造卡门影响）。
    const circuits = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(circuits?.flip?.locked).toBe("drive:survive");
  });

  it("2h 冷却：冷却内不重发（降级下一源）；冷却过后同一胜者重发、seq 递增、flip 锁定不抖动", async () => {
    // grow 场景：其余五驱各饱足 +0.5（deficit≈0 不出候选）→ 唯一候选 grow（亏欠 1.0）。
    // 六驱动（2026-11-24）后 understand 也要喂——否则它以基线亏欠 0.5×层权 2=1.0
    // 与饿满的 grow（1.0×1）平分，层序表里 understand 在前抢走胜者。
    // grow 目录序第一 = sandbox-practice（maxPerDay=3——冷却测试不被频控顶干扰）。
    for (const drive of ["survive", "order", "belong", "esteem", "understand"] as const) {
      await seedDriveEvent(root, `drive-sat-${drive}`, drive, 0.5, BASE_NOW);
    }
    await seedFirstContactDone(root);
    await seedDriveEvent(root, "drive-grow-1", "grow", -0.5, BASE_NOW);
    await seedDriveEvent(root, "drive-grow-2", "grow", -0.5, BASE_NOW);
    const store = createCompanionStore(root);

    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    const r1 = await rt.tick();
    expect(r1).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).toContain("念头：wish:wish:sandbox-practice:想练习：grow 驱动亏欠 1.00");
    expect(await store.events.list(["wish"])).toHaveLength(1);

    // +31min：beat 冷却（30min）已过、wish 冷却（2h）未过 → 不重发（maxPerDay=3 未满，
    // 挡住的是冷却）；回落 wander/pressure 档。
    clock = BASE_NOW + 31 * MIN;
    await rt.tick();
    expect(rt.takeInjection()!).not.toContain("wish:");
    expect(await store.events.list(["wish"])).toHaveLength(1);

    // +2h31min：冷却过 → 同一胜者（grow，flip 锁定稳定）重发，seq 递增。
    clock = BASE_NOW + 2 * 60 * MIN + 31 * MIN;
    const r3 = await rt.tick();
    expect(r3).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).toContain("念头：wish:wish:sandbox-practice:想练习：grow 驱动亏欠 1.00");
    const wishes = await store.events.list(["wish"]);
    expect(wishes.map((w) => w.sourceId)).toEqual([`wish-${TODAY}-1`, `wish-${TODAY}-2`]);

    // flip 锁定语义：同候选集反复 tick 胜者稳定不抖动（跨三次 tick 恒 drive:grow）。
    const circuits = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(circuits?.flip?.locked).toBe("drive:grow");
  });

  it("频控硬顶：digest maxPerDay=1 满 → 冷却过后也不发（挡住的是硬顶），降级下一源且不落行", async () => {
    await seedBelongStarved(root);
    await seedFirstContactDone(root);
    const store = createCompanionStore(root);

    let clock = BASE_NOW;
    const rt = makeRuntime(root, { clock: () => clock });
    rt.setMode("signal");
    const r1 = await rt.tick(); // digest 愿望 #1 → 当日该 kind 计数 1/1（硬顶满）
    expect(r1).toMatchObject({ acted: true, reason: "beat" });
    expect(await store.events.list(["wish"])).toHaveLength(1);
    rt.takeInjection(); // 排空深度 1 队列（no-catch-up 不干扰第二次 beat 判定）

    // +2h31min：冷却已过——本次挡住的是 maxPerDay 硬顶（区分于冷却用例）。
    clock = BASE_NOW + 2 * 60 * MIN + 31 * MIN;
    const r2 = await rt.tick();
    expect(r2).toMatchObject({ acted: true, reason: "beat" });
    expect(rt.takeInjection()!).not.toContain("wish:");
    expect(await store.events.list(["wish"])).toHaveLength(1); // 硬顶：同 kind 当日不再发
    // 胜者锁定不受频控影响（仲裁照常，belong 仍锁定）。
    const circuits = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(circuits?.flip?.locked).toBe("drive:belong");
  });

  it("off 零愿望：off tick 不组愿望束、不落 wish 行、事件行原样、零文件（仲裁零发生；M-Drive T7 扩多 tick+全文件面）", async () => {
    await seedBelongStarved(root);
    const store = createCompanionStore(root);
    const eventsPath = join(companionDir(root), "events.jsonl");
    const countLines = async (): Promise<number> =>
      (await readFile(eventsPath, "utf8")).split("\n").filter((l) => l.trim() !== "").length;
    expect(await countLines()).toBe(2); // 预置两条 belong drive 行基线

    const rt = makeRuntime(root); // 出厂 off
    for (let i = 0; i < 3; i += 1) {
      const r = await rt.tick();
      expect(r).toMatchObject({ acted: false, reason: "off", injectionQueued: false });
    }
    expect(rt.takeInjection()).toBeUndefined();

    // 零 wish 行：愿望链（仲裁→造卡→冷却/频控记账）零发生——drive 行在场只是
    // 任务期记账（记录≠激活），off = 完全静默（M-Within T7 零摄取宪法同款）。
    expect(await store.events.list(["wish"])).toEqual([]);
    expect(await countLines()).toBe(2); // 事件行原样：零 beat/reflection/wish 消费痕迹行
    // 零文件：off 早退在一切 IO 前——circuits/owner/budget/journal/thoughts 都不出现。
    expect(await readJson(circuitsPath(root))).toBeNull();
    expect(await readJson(ownerPath(root))).toBeNull();
    expect(await readJson(join(companionDir(root), "budget.json"))).toBeNull();
    await expect(stat(join(companionDir(root), "journal.jsonl"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(join(companionDir(root), "pulse-thoughts.jsonl"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

// ───────────────────────── M-Drive Plan5 T6 ─────────────────────────

/** 落一张 wish 卡行 + 手势行（T6 回流消费面夹具——卡由真 buildWishCard 造，payload
 *  形状以纯库为唯一真源；手势行形状=commands/wish.ts runWishGesture 的落行口径）。 */
async function seedWishGesture(
  r: string,
  opts: {
    readonly drive: "grow" | "belong";
    readonly kind: "sandbox-practice" | "digest";
    readonly gesture: "adopt" | "ignore";
    readonly atMs: number;
  },
): Promise<string> {
  const store = createCompanionStore(r);
  const card = buildWishCard({
    drive: opts.drive,
    kind: opts.kind,
    nowMs: opts.atMs,
    evidence: {
      evidenceRefs: ["drive-mission-m1-task-complete", "drive-mission-m2-task-complete"],
      summary: `${opts.drive} 驱动亏欠 0.80`,
    },
    seq: 1,
  });
  expect(
    await store.events.append({ sourceId: card.id, kind: "wish", payload: card, atMs: opts.atMs }),
  ).toBe(true);
  const gestureKind = opts.gesture === "adopt" ? WISH_ADOPTED_EVENT_KIND : WISH_IGNORED_EVENT_KIND;
  expect(
    await store.events.append({
      sourceId: `${gestureKind}-${card.id}`,
      kind: gestureKind,
      payload: { cardId: card.id },
      atMs: opts.atMs,
    }),
  ).toBe(true);
  return card.id;
}

describe("M-Drive T6 — 回流调教（wish-adopted/ignored 手势行 → applyFeedback → 阈值与电路）", () => {
  it("adopted → topic(卡 drive) 阈值 ×0.8 + circuitIncentive→mbTrain 驱动语境（无 affect 行在场，mb 权重变化只可能来自回流）", async () => {
    const cardId = await seedWishGesture(root, {
      drive: "grow",
      kind: "sandbox-practice",
      gesture: "adopt",
      atMs: BASE_NOW - MIN,
    });
    expect(cardId).toBe(`wish-${TODAY}-1`); // 夹具口径自检（dayUtc+seq 推出）

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" });

    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.feedback?.topicThresholds).toEqual({ grow: 0.8 }); // ×0.8（缺省 1.0 起）
    // 水位=快照末行（卡行 0 + 手势行 1；beat 行其后追加不进本 tick 水位）。
    expect(snap?.feedback?.lastEventIndex).toBe(1);
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0); // incentive 训练发生
    // 采纳非 digest 卡 → 不触发 digest 生产（无 drive 行）。
    expect(await createCompanionStore(root).events.list(["drive"])).toEqual([]);
  });

  it("ignored → 阈值 ×1.25 且不训练（ignored 无 incentive 描述符——mb 全零）", async () => {
    await seedWishGesture(root, {
      drive: "grow",
      kind: "sandbox-practice",
      gesture: "ignore",
      atMs: BASE_NOW - MIN,
    });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();

    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.feedback?.topicThresholds).toEqual({ grow: 1.25 }); // ×1.25
    expect(snap!.mb!.weights!.every((w) => w === 0)).toBe(true); // 绝不训练
  });

  it("FeedbackState 持久化往返：重启（stale 接管）后无新手势行绝不二次调教（0.8 不再 ×0.8）", async () => {
    await seedFirstContactDone(root); // Plan 8.5：A 的 beat 走 wish 源（不被初识束抢拍）
    await createCompanionStore(root).events.append({
      sourceId: "hotchat-seed", kind: "hotchat", payload: {}, atMs: BASE_NOW - 30 * MIN,
    }); // Plan8.9 终拍：热点唠嗑推入冷却（否则 wish 源被抢拍）
    await seedWishGesture(root, {
      drive: "grow",
      kind: "sandbox-practice",
      gesture: "adopt",
      atMs: BASE_NOW - MIN,
    });

    const rtA = makeRuntime(root, { ownerId: "A" });
    rtA.setMode("signal");
    await rtA.tick();
    const snapA = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snapA?.feedback?.topicThresholds).toEqual({ grow: 0.8 });

    // 实例 B：stale 接管。A 追加的 beat 行（非手势行）只推水位不调教——阈值逐位保留。
    const rtB = makeRuntime(root, { ownerId: "B", clock: () => BASE_NOW + STALE_MS + 10_000 });
    rtB.setMode("signal");
    await rtB.tick();
    const snapB = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snapB?.feedback?.topicThresholds).toEqual({ grow: 0.8 }); // 不是 0.64
    // 推过 A 拍落的回填锚行与 beat 行（B 拍前账本 6 行：A 拍前 4 行 + A 拍落的
    // 锚行与 beat 行——锚行在图步进里先落、beat 行在拍板后落；Plan 8.5 done 种子行
    // 计入水位；末行索引 5）
    expect(snapB?.feedback?.lastEventIndex).toBe(5);
    // 逐行自检（防今后再加记账行时数字漂了没人知道漂在哪）：B 拍前的账本恰是
    // 这 6 行，其中只有手势行调教——锚行/beat 行/done 行/hotchat 行一律不调教。
    const rowsBeforeB = await createCompanionStore(root).events.list();
    expect(rowsBeforeB.map((r) => r.kind)).toEqual([
      "first-contact-done", "hotchat", "wish", "wish-adopted", "engram-backfill", "beat",
    ]);
  });

  it("digest 生产者（勘察拍板：Plan 3 无 away-digest 执行面、digest 卡亦无执行器 → adopted·kind=digest 即「digest 已被读」）→ belong +0.3 drive 行 + 幂等", async () => {
    const cardId = await seedWishGesture(root, {
      drive: "belong",
      kind: "digest",
      gesture: "adopt",
      atMs: BASE_NOW - MIN,
    });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();

    const driveRows = await createCompanionStore(root).events.list(["drive"]);
    expect(driveRows).toHaveLength(1);
    expect(driveRows[0]).toMatchObject({
      sourceId: `drive-digest-${cardId}`,
      kind: "drive",
      payload: { drive: "belong", delta: 0.3, evidenceRef: `wish-adopted-${cardId}` },
      atMs: BASE_NOW - MIN,
    });
    // 阈值调教与 digest 生产同行发生（topic=belong）；incentive 训练照走。
    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.feedback?.topicThresholds).toEqual({ belong: 0.8 });
    expect(maxWeight(snap!.mb!.weights!)).toBeGreaterThan(0);

    // 幂等：二次 tick 无新手势行 → 绝不重复落 drive 行（水位 + sourceId 双保险）。
    await rt.tick();
    expect(await createCompanionStore(root).events.list(["drive"])).toHaveLength(1);
  });

  it("手势行指向缺失卡（防御）：跳过不炸不调教，水位照推（fail-closed 不重试）", async () => {
    await createCompanionStore(root).events.append({
      sourceId: "wish-adopted-wish-2020-01-01-9",
      kind: WISH_ADOPTED_EVENT_KIND,
      payload: { cardId: "wish-2020-01-01-9" }, // 无对应卡行
      atMs: BASE_NOW - MIN,
    });

    const rt = makeRuntime(root);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r.owner).toBe(true); // 不炸

    const snap = await readJson<CircuitsFileShape>(circuitsPath(root));
    expect(snap?.feedback?.topicThresholds).toEqual({}); // 无 topic 可调教
    expect(snap?.feedback?.lastEventIndex).toBe(0); // 水位照推（快照 1 行）
  });

  it("off 零动作：手势行在场 off tick → circuits 不出现、无 drive 行、events 行原样", async () => {
    await seedWishGesture(root, {
      drive: "belong",
      kind: "digest",
      gesture: "adopt",
      atMs: BASE_NOW - MIN,
    });
    const store = createCompanionStore(root);
    const before = await store.events.list();

    const rt = makeRuntime(root);
    const r = await rt.tick(); // 出厂 off
    expect(r).toMatchObject({ acted: false, reason: "off" });

    expect(await readJson(circuitsPath(root))).toBeNull();
    expect(await store.events.list()).toEqual(before); // 行数与内容都不变（零 drive 生产）
  });
});

describe("M-Drive T6 R1 — 调教读侧闭环（topicThresholds 作除数作用于 wish salience）", () => {
  // 卡+手势行落 25h 前（昨日 UTC）：越过 wish 2h 冷却（本 tick 才能再组愿望束），且
  // 不占今日 digest 频控配额（种子卡与本次装配卡同为 digest，maxPerDay=1——今日已有一张
  // 就发不出新卡，愿望束降级）。
  const CARD_AT = BASE_NOW - 25 * 3_600_000;

  /** belong 重亏欠夹具（T4 同口径：−0.4×2 → satiety 钳 0、deficit 1.0、互抑 3.0 胜基线
   *  2.5 → 仲裁胜者 belong；基础 salience=0.55+0.3×0.5=0.70）。 */
  async function seedBelongStarved(r: string): Promise<void> {
    await seedDriveEvent(r, "drive-belong-1", "belong", -0.4, BASE_NOW);
    await seedDriveEvent(r, "drive-belong-2", "belong", -0.4, BASE_NOW);
  }

  /** 跑一 tick，取 wish beat 的 salience（无 wish beat → 测试失败）。 */
  async function wishBeatSalienceOf(r: string): Promise<number> {
    const rt = makeRuntime(r);
    rt.setMode("signal");
    const res = await rt.tick();
    expect(res).toMatchObject({ acted: true, reason: "beat" });
    const wishBeat = (await createCompanionStore(r).events.list(["beat"])).find(
      (b) => (b.payload as { source?: string }).source === "wish",
    );
    expect(wishBeat, "wish beat 应在场（belong 胜者）").toBeDefined();
    return (wishBeat!.payload as { salience: number }).salience;
  }

  it("adopted → ÷0.8 上浮（0.875 钳 0.85 响亮）；ignored → ÷1.25 下浮（0.56 安静）；缺省 1.0 原样（0.70）——同卡同 deficit", async () => {
    const extraRoots: string[] = [];
    try {
      const rDefault = root;
      const rAdopted = await mkdtemp(join(tmpdir(), "mcom-t6r1-"));
      const rIgnored = await mkdtemp(join(tmpdir(), "mcom-t6r1-"));
      extraRoots.push(rAdopted, rIgnored);

      await seedBelongStarved(rDefault);
      await seedFirstContactDone(rDefault);

      await seedWishGesture(rAdopted, {
        drive: "belong",
        kind: "digest",
        gesture: "adopt",
        atMs: CARD_AT,
      });
      await seedBelongStarved(rAdopted);
      await seedFirstContactDone(rAdopted);

      await seedWishGesture(rIgnored, {
        drive: "belong",
        kind: "digest",
        gesture: "ignore",
        atMs: CARD_AT,
      });
      await seedBelongStarved(rIgnored);
      await seedFirstContactDone(rIgnored);

      const s0 = await wishBeatSalienceOf(rDefault);
      expect(s0).toBeCloseTo(0.7, 10); // 缺省阈值 1.0：原样
      const sAdopted = await wishBeatSalienceOf(rAdopted);
      expect(sAdopted).toBeCloseTo(0.85, 10); // ÷0.8=0.875 → 钳 0.85 响亮
      const sIgnored = await wishBeatSalienceOf(rIgnored);
      expect(sIgnored).toBeCloseTo(0.56, 10); // ÷1.25=0.56 安静
      expect(sIgnored).toBeLessThan(s0);
      expect(sAdopted).toBeGreaterThan(s0);
    } finally {
      for (const r of extraRoots) {
        await rm(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
      }
    }
  });
});


describe("M-Fly L4 —— 数据派生训练增益（真实汇聚率参数化）", () => {
  it("非中性增益：负事件训练强度 × negativeGain（奖励通路密的脑子学惩罚慢）", async () => {
    const root = await mkdtemp(join(tmpdir(), "mcom-l4-a-"));
    const store = createCompanionStore(root);
    await store.events.append({
      sourceId: "corr-gain", kind: "affect",
      payload: { affectKind: "user-correction", domain: "d", evidenceRef: "t" },
      atMs: BASE_NOW - 1000,
    });
    // 中性基线
    const rtA = makeRuntime(root, { clock: () => BASE_NOW });
    rtA.setMode("always");
    await rtA.tick();
    rtA.stop();
    const wNeutral = (await readJson<{ mb: { weights: number[] } }>(
      join(root, ".wudao", "companion", "circuits.json"),
    ))!.mb.weights;
    // 非中性（负向 0.5——惩罚学得慢一半）
    const root2 = await mkdtemp(join(tmpdir(), "mcom-l4-b-"));
    const store2 = createCompanionStore(root2);
    await store2.events.append({
      sourceId: "corr-gain", kind: "affect",
      payload: { affectKind: "user-correction", domain: "d", evidenceRef: "t" },
      atMs: BASE_NOW - 1000,
    });
    const rtB = makeRuntime(root2, {
      clock: () => BASE_NOW,
      trainingGains: { positiveGain: 1, negativeGain: 0.5 },
    });
    rtB.setMode("always");
    await rtB.tick();
    rtB.stop();
    const wGain = (await readJson<{ mb: { weights: number[] } }>(
      join(root2, ".wudao", "companion", "circuits.json"),
    ))!.mb.weights;
    const maxN = wNeutral.reduce((m, w) => Math.max(m, w), 0);
    const maxG = wGain.reduce((m, w) => Math.max(m, w), 0);
    expect(maxN).toBeGreaterThan(0);
    expect(maxG).toBeCloseTo(maxN * 0.5, 6); // 训练强度线性缩放（确定性）
  });
});

describe("M-Fly L26 — 性子回写脑动力学（源级钉）", () => {
  it("底噪强度挂 temperamentGain：性子调制世界进来的音量（偏闹 ×~1.2 / 偏静 ×0.8 / 未成熟 1.0）", () => {
    const src = readBrainSrc("companion-runtime.ts");
    expect(src).toContain("const temperamentGain = graphState.temperament === null");
    expect(src).toContain("0.8 + Math.min(1, Math.max(0, graphState.temperament.a)) * 0.8");
    expect(src).toContain("* temperamentGain * identityGain;");
  });
});

// M-Fly L74 —— 经历行走词表：记账键名不出模型面（真机 2026-11-24 事件流统计
// 发现 wander 素材把 kind 原样拼进模型面：「这周你经历过：beat、thought-pulse、
// first-contact-done」）。白名单制 fail-closed：表外 kind 一律不出。
describe("M-Fly L74 — 经历行走词表（记账键名不出模型面）", () => {
  it("表外记账 kind 一律不出（beat/drive/thought-pulse/pulse-spoken/trail-archive/first-contact-done）", () => {
    const line = experienceLineOf(
      [
        { kind: "beat", atMs: BASE_NOW - 1000 },
        { kind: "drive", atMs: BASE_NOW - 2000 },
        { kind: "thought-pulse", atMs: BASE_NOW - 3000 },
        { kind: "pulse-spoken", atMs: BASE_NOW - 4000 },
        { kind: "trail-archive", atMs: BASE_NOW - 5000 },
        { kind: FIRST_CONTACT_DONE_EVENT_KIND, atMs: BASE_NOW - 6000 },
        { kind: FIRST_CONTACT_EVENT_KIND, atMs: BASE_NOW - 7000 },
        { kind: "affect", atMs: BASE_NOW - 8000 },
        { kind: "user-turn", atMs: BASE_NOW - 9000 },
        { kind: "run-settle", atMs: BASE_NOW - 10_000 },
      ],
      BASE_NOW,
    );
    expect(line).toBe(""); // 全是记账，没有经历 → 安静
  });

  it("表内 kind 出人话第一人称；同一话不多列；无记账键名泄漏", () => {
    const line = experienceLineOf(
      [
        { kind: "dream", atMs: BASE_NOW - 1000 },
        { kind: "hotchat", atMs: BASE_NOW - 2000 },
        { kind: "wish", atMs: BASE_NOW - 3000 },
        { kind: "beat", atMs: BASE_NOW - 500 }, // 更近的记账行不许挤进来
      ],
      BASE_NOW,
    );
    expect(line).toBe("这周你经历过：夜里做过梦、看过外面的世界在聊什么、动过想做点什么的念头");
    for (const key of ["dream", "hotchat", "wish", "kind", "beat"]) {
      expect(line).not.toContain(key);
    }
  });

  it("窗宽外不出（一周前的事已经淡了——安静不硬凑）", () => {
    const line = experienceLineOf(
      [{ kind: "dream", atMs: BASE_NOW - EXPERIENCE_WINDOW_MS - 1 }],
      BASE_NOW,
    );
    expect(line).toBe("");
  });

  it("上限 EXPERIENCE_MAX_ITEMS：最近的在前，多的不上", () => {
    const kinds = ["dream", "hotchat", "wish", "practice", "self-distill", "brain-murmur", "person-seed"];
    const events = kinds.map((kind, i) => ({ kind, atMs: BASE_NOW - (i + 1) * 1000 }));
    const line = experienceLineOf(events, BASE_NOW);
    expect(line.startsWith("这周你经历过：")).toBe(true);
    expect(line.split("、")).toHaveLength(EXPERIENCE_MAX_ITEMS);
    expect(line).toContain("夜里做过梦"); // 最近的在场
    expect(line).not.toContain("把一个人记进了心里"); // 最远的出列
  });

  it("确定性：同输入恒同输出（同刻按词序——零随机可重放）", () => {
    const events = [
      { kind: "wish", atMs: BASE_NOW - 1000 },
      { kind: "dream", atMs: BASE_NOW - 1000 },
    ];
    expect(experienceLineOf(events, BASE_NOW)).toBe(experienceLineOf([...events].reverse(), BASE_NOW));
  });
});

// M-Fly L75 —— 生活事件进记忆器官（真机 2026-11-24 观察：engram 空而账上写着
// 46 次看世界、23 次回头想、13 次练手——印迹只吃人的事，登记册、情结、场
// 全都无米下锅）。面：① 生活事件编码入册（且只编码、不进直击/驱力）；
// ② 首次建层回填近七天可编码事件（有界）；③ 记账键名仍不编码（L74 白名单）。
describe("M-Fly L75 — 生活事件进记忆器官", () => {
  it("看世界/练手/做梦/自省/自言自语/念头 → 入印迹；beat/drive 等记账行不入", async () => {
    const store = createCompanionStore(root);
    const lifeKinds = ["hotchat", "practice", "dream", "self-distill", "brain-murmur", "wish", "reflection"];
    for (const [i, kind] of lifeKinds.entries()) {
      await store.events.append({
        sourceId: `${kind}-${i + 1}`, kind, payload: {}, atMs: BASE_NOW - (lifeKinds.length - i) * MIN,
      });
    }
    // 记账行时间戳放 30 分钟前：夹具里的 kind:"beat" 行会被认成「上次心跳」
    // ——离 now 太近（<minBeatGapMs 3min）首拍直接 cooldown，脑态/印迹面根本
    // 不进（测试夹具自伤——首版就栽在这里）。
    for (const [i, kind] of ["beat", "drive", "consolidate", "trail-archive"].entries()) {
      await store.events.append({ sourceId: `${kind}-bk-${i}`, kind, payload: {}, atMs: BASE_NOW - 30 * MIN });
    }
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    const circuits = await readJson<{ graph: { engram: { episodes: { id: string; kind: string; valence: number }[] } } }>(
      circuitsPath(root),
    );
    const eps = circuits!.graph.engram.episodes;
    const kinds = new Set(eps.map((e) => e.kind));
    for (const kind of lifeKinds) expect(kinds.has(kind)).toBe(true);
    for (const bookkeeping of ["beat", "drive", "consolidate", "trail-archive"]) {
      expect(kinds.has(bookkeeping)).toBe(false);
    }
    // 效价随生活事件着色（自省是正向确认感——不是 0）。
    const distill = eps.find((e) => e.kind === "self-distill")!;
    expect(distill.valence).toBeGreaterThan(0);
  });

  it("一次各编码一遍（水位幂等）：两拍后条目数不翻倍", async () => {
    const store = createCompanionStore(root);
    for (let i = 0; i < 3; i += 1) {
      await store.events.append({ sourceId: `hotchat-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (3 - i) * MIN });
    }
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    await rt.tick();
    rt.stop();
    const circuits = await readJson<{ graph: { engram: { episodes: { kind: string }[] } } }>(circuitsPath(root));
    const hot = circuits!.graph.engram.episodes.filter((e) => e.kind === "hotchat");
    expect(hot).toHaveLength(3);
  });

  it("首次建层回填：旧账（七天内）也入册——不从事后发现的那一拍才开始记事", async () => {
    const store = createCompanionStore(root);
    // 七天内 5 条 + 七天外 2 条。
    for (let i = 0; i < 5; i += 1) {
      await store.events.append({ sourceId: `old-hotchat-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (i + 1) * 6 * 3_600_000 });
    }
    for (let i = 0; i < 2; i += 1) {
      await store.events.append({ sourceId: `ancient-practice-${i}`, kind: "practice", payload: {}, atMs: BASE_NOW - 10 * 86_400_000 });
    }
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    const circuits = await readJson<{ graph: { engram: { episodes: { kind: string }[] } } }>(circuitsPath(root));
    const kinds = circuits!.graph.engram.episodes.map((e) => e.kind);
    expect(kinds.filter((k) => k === "hotchat")).toHaveLength(5);
    expect(kinds.includes("practice")).toBe(false); // 窗外不回填
  });

  it("回填落盘一次就够：重启后再拍不重复入册", async () => {
    const store = createCompanionStore(root);
    for (let i = 0; i < 4; i += 1) {
      await store.events.append({ sourceId: `hc-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (4 - i) * MIN });
    }
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    const first = await readJson<{ graph: { engram: { episodes: unknown[] } } }>(circuitsPath(root));
    const rt2 = makeRuntime(root, { clock: () => BASE_NOW + MIN });
    rt2.setMode("always");
    await rt2.tick();
    rt2.stop();
    const second = await readJson<{ graph: { engram: { episodes: unknown[] } } }>(circuitsPath(root));
    expect(second!.graph.engram.episodes.length).toBe(first!.graph.engram.episodes.length);
  });
});

// M-Fly L76b —— 读侧折叠历史重复日记（真机 1076 行只有 218 个唯一 (日,题,句)）。
// 写侧幂等只管今后；历史档不删（never-delete），读的时候只认第一次。
describe("M-Fly L76b — 日记历史重复的读侧折叠", () => {
  it("同 (日,题,句) 重复行只出现一次——素材/自省材料不吃复读", async () => {
    const store = createCompanionStore(root);
    for (let i = 0; i < 3; i += 1) {
      await store.journal.append({ dayUtc: TODAY, topic: "pressure:self-check", merged: 0, headline: "自检了", importance: 0.5 });
    }
    await store.journal.append({ dayUtc: TODAY, topic: "wander:free-association", merged: 0, headline: "想到一句别的", importance: 0.5 });
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    const snap = await rt.snapshot();
    expect(snap).toBeTruthy();
    const rows = await store.journal.list();
    const folded = foldJournalDups(rows);
    expect(rows.length).toBe(4);
    expect(folded.length).toBe(2);
    // 保序（首见为准）：折叠后仍是先出现的那两行。
    expect(folded.map((r) => r.headline)).toEqual(["自检了", "想到一句别的"]);
    // 纯函数：空数组/无重复原样。
    expect(foldJournalDups([])).toEqual([]);
    expect(foldJournalDups(rows.slice(-1))).toHaveLength(1);
  });
});

// M-Fly L80 —— 想起回写脑（runtime 级）。归因缝：engramRecallBoost——同一批
// 事件、同一时钟，boost 1 与 0 的唯一差别是「想起有没有在 KC 上点火」。
describe("M-Fly L80 — 想起改变脑态（runtime）", () => {
  const runRoot = async (boost: number) => {
    const r = await mkdtemp(join(tmpdir(), "mfly-l80-"));
    const store = createCompanionStore(r);
    await store.events.append({ sourceId: "hotchat-a", kind: "hotchat", payload: {}, atMs: BASE_NOW - MIN });
    const rt = makeRuntime(r, { clock: () => BASE_NOW, engramRecallBoost: boost });
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    await store.events.append({ sourceId: "hotchat-b", kind: "hotchat", payload: {}, atMs: BASE_NOW + 20 * MIN });
    const rt2 = makeRuntime(r, { clock: () => BASE_NOW + 31 * MIN, engramRecallBoost: boost });
    rt2.setMode("always");
    await rt2.tick();
    rt2.stop();
    const circuits = await readJson<{
      graph: { readoutLog: { v: number; a: number }[]; engram: { episodes: { kind: string }[] } | null; activation: number[] };
    }>(circuitsPath(r));
    await rm(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
    return circuits!.graph;
  };
  it("第二次看世界 → 想起第一次 → KC 点火：boost 1 的读出/激活与 boost 0 不同（同事件同时钟）", async () => {
    const on = await runRoot(1);
    const off = await runRoot(0);
    // 两根的印迹册全同（都编了两条）——差别不在记忆，在记忆有没有回写脑。
    expect(on.engram?.episodes.map((e) => e.kind)).toEqual(["hotchat", "hotchat"]);
    expect(off.engram?.episodes.map((e) => e.kind)).toEqual(["hotchat", "hotchat"]);
    const last = (g: { readoutLog: { v: number; a: number }[] }): string => {
      const s = g.readoutLog[g.readoutLog.length - 1]!;
      return `${s.v}|${s.a}`;
    };
    // 第一拍无想起（册里只有一条，自己不想起自己）——两根首拍逐字节同。
    expect(`${on.readoutLog[0]!.v}|${on.readoutLog[0]!.a}`).toBe(`${off.readoutLog[0]!.v}|${off.readoutLog[0]!.a}`);
    // 第二拍：想起点火 → 读出不同。
    expect(last(on)).not.toBe(last(off));
    expect(on.activation).not.toEqual(off.activation);
  });
});

// M-Fly L82 —— 情结行进神游素材的门：只在同类事件本拍落地时放行。
// 病根：L75 之后同类生活事件攒成情结，n 只增不减 → complexLine 每拍同一句
// （热榜一天 8 次，第二天起 ~100 拍/天素材里全是「看世界攒了 N 次…」）。
describe("M-Fly L82 — complexLineForMaterial（情结行只在同类事件再来时说）", () => {
  const complexes = [{ key: "hotchat", n: 12 }, { key: "practice", n: 3 }];
  it("同类事件本拍落地 → 放行；没有同类事件 → 空串（安静）", () => {
    expect(complexLineForMaterial("有些事成了惦记：看世界攒了 12 次", complexes, ["hotchat"])).toBe("有些事成了惦记：看世界攒了 12 次");
    expect(complexLineForMaterial("有些事成了惦记：看世界攒了 12 次", complexes, [])).toBe("");
    expect(complexLineForMaterial("有些事成了惦记：看世界攒了 12 次", complexes, ["dream"])).toBe("");
  });
  it("只认主导情结（n 最大）的类别；非主导类别的同拍事件不放行", () => {
    expect(complexLineForMaterial("x", complexes, ["practice"])).toBe("");
    const flipped = [{ key: "practice", n: 9 }, { key: "hotchat", n: 4 }];
    expect(complexLineForMaterial("y", flipped, ["practice"])).toBe("y");
  });
  it("无通道/空行 → 空串；确定性", () => {
    expect(complexLineForMaterial("", complexes, ["hotchat"])).toBe("");
    expect(complexLineForMaterial("z", [], ["hotchat"])).toBe("");
    expect(complexLineForMaterial("z", complexes, ["hotchat", "hotchat"])).toBe("z");
  });
});

// M-Fly L92 —— 日报复读消化（真机 2026-11-25：belong 日报连报五天，读数只在
// 0.76~0.81 之间摆动——同一件事换个数字复读一遍；小精灵自己也写了「这笔复读
// 直接引用归档、不再重新查账」）。两条纪律：摘要带「较上次」的变化；连着三次
// 同一档（变化 < 0.05）就不再报——没话可说就别 nag。
describe("M-Fly L92 — 日报复读消化（runtime）", () => {
  const DAY = 24 * 60 * MIN;
  const seedDigest = async (deficit: string, atMs: number, seq: number): Promise<void> => {
    const store = createCompanionStore(root);
    const card = buildWishCard({
      drive: "belong", kind: "digest", nowMs: atMs,
      evidence: { evidenceRefs: ["drive-belong-1"], summary: `belong 驱动亏欠 ${deficit}` },
      seq,
    });
    await store.events.append({ sourceId: card.id, kind: "wish", payload: card, atMs });
  };
  const seedStarved = async (): Promise<void> => {
    await seedDriveEvent(root, "drive-belong-1", "belong", -0.4, BASE_NOW);
    await seedDriveEvent(root, "drive-belong-2", "belong", -0.4, BASE_NOW);
    await seedFirstContactDone(root);
  };

  it("连着三次同一档（变化 < 0.05）→ 不再报（不落新 wish 行，素材里也没有日报）", async () => {
    await seedStarved();
    await seedDigest("0.98", BASE_NOW - 3 * DAY, 1);
    await seedDigest("0.99", BASE_NOW - 2 * DAY, 2);
    await seedDigest("0.97", BASE_NOW - 1 * DAY, 3);
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection() ?? "";
    expect(injected).not.toContain("wish:wish:digest");
    expect(await createCompanionStore(root).events.list(["wish"])).toHaveLength(3);
  });

  it("L93 —— 摘要带「为什么饿」的主项（静默 vs 旧账）", async () => {
    await seedStarved();
    // 一条静默滴注（sense: 出处）比旧账重 → 摘要点名静默。
    await seedDriveEvent(root, "drive-belong-sense", "belong", -0.9, BASE_NOW, "sense:-1°C 晴 静默3h");
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection()!;
    expect(injected).toContain("wish:wish:digest");
    expect(injected).toContain("静默");
  });

  it("有变化 → 摘要带「较上次」（不换个数字复读同一句）", async () => {
    await seedStarved();
    await seedDigest("0.60", BASE_NOW - 1 * DAY, 1);
    const rt = makeRuntime(root);
    rt.setMode("signal");
    await rt.tick();
    const injected = rt.takeInjection()!;
    expect(injected).toContain("wish:wish:digest");
    expect(injected).toContain("较上次 +0.40");
  });
});

// M-Fly L87/L88 —— 念头进印迹（带话题特征）+ 想起带原话。
// 此前印迹只吃经历不吃想法——可它最重的经历正是自己想过的那些事；且「想起」
// 只给时间距离不给原话，皮层接不住（说不出「那次我说了什么」）。
describe("M-Fly L87 — 念头进印迹（带话题特征）", () => {
  const seedThoughts = async (n: number, text: (i: number) => string): Promise<void> => {
    const store = createCompanionStore(root);
    for (let i = 0; i < n; i += 1) {
      await store.thoughts.append({ id: `thought-${i}`, topic: "wander:free-association", text: text(i), createdAtMs: BASE_NOW - (i + 1) * MIN, adoptedCount: 0 });
      await store.events.append({ sourceId: `pulse-thought-${i}`, kind: THOUGHT_PULSE_EVENT_KIND, payload: { spoken: true }, atMs: BASE_NOW - (i + 1) * MIN });
    }
  };
  const graphOf = async (): Promise<{ engram: { episodes: { kind: string; id: string }[] } | null; complexes: { key: string; n: number }[] }> => {
    const raw = JSON.parse(await readFile(circuitsPath(root), "utf8")) as {
      graph: { engram: { episodes: { kind: string; id: string }[] } | null; complexes: { key: string; n: number }[] };
    };
    return raw.graph;
  };

  it("念头脉冲行到场 → 印迹册里有 kind=thought 的条目（id=念头 id）", async () => {
    await seedThoughts(3, (i) => `第 ${i} 个念头的原文`);
    await seedFirstContactDone(root);
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    const g = await graphOf();
    const thoughts = g.engram?.episodes.filter((e) => e.kind === "thought") ?? [];
    expect(thoughts).toHaveLength(3);
    expect(thoughts.map((e) => e.id).sort()).toEqual(["thought-0", "thought-1", "thought-2"]);
  });

  it("念头不成情结（十条念头 ≥ 成核阈也不成核——情结是处境，不是日记本）", async () => {
    await seedThoughts(10, (i) => `第 ${i} 个念头的原文`);
    await seedFirstContactDone(root);
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    const g = await graphOf();
    expect((g.complexes ?? []).some((c) => c.key === "thought")).toBe(false);
  });

  it("想起带原话：同话题的新事件 → 想起行引用念头原文", async () => {
    // 一个念头（原文含话题词），随后一条**同词**的看世界事件 → 想起它（码重叠
    // 需过 0.2 阈才出人话行——重叠比例 = 共享槽/maxSlots(24)）。
    const line = "我想起来了看世界那天的风很冷";
    await seedThoughts(1, () => line);
    await seedFirstContactDone(root);
    const store = createCompanionStore(root);
    const rt = makeRuntime(root, { clock: () => BASE_NOW });
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    // 新事件：同话题（看世界）→ 码重叠 → 想起 → 引用原话。
    await store.events.append({ sourceId: "hotchat-l88", kind: "hotchat", payload: { text: line }, atMs: BASE_NOW + 20 * MIN });
    const rt2 = makeRuntime(root, { clock: () => BASE_NOW + 31 * MIN });
    rt2.setMode("always");
    await rt2.tick();
    const snap = await rt2.snapshot();
    const recallLine = snap.brainWaves?.recallLine ?? "";
    expect(recallLine).toContain("看世界");
    expect(recallLine).toContain("——「");
    expect(recallLine).toContain("我想起来了");
  });
});

// M-Fly L82b —— 情结指针行与情结行同门（真机数据干跑逮住：L82 只关了情结行，
// L79 的指针行「有件事你反复想起：看世界（46 次）——线索 …」仍每个神游拍一句——
// 换了个句式继续刷屏）。门只认一个事实：主导情结的同类事件**本拍落地**。
describe("M-Fly L82b — 情结指针行同门（runtime）", () => {
  const PTR = "有件事你反复想起：看世界";
  const LINE = "看世界攒了";
  it("同类事件本拍落地 → 情结行与指针行都在；安静神游拍 → 两行都缺席；同类再来 → 回来", async () => {
    await seedFirstContactDone(root); // 神游拍（不被初识束抢拍）
    const store = createCompanionStore(root);
    // 十条 hotchat 攒成情结（成核阈 8）；两条「去看过」饱足行挡住唠嗑源抢拍。
    for (let i = 0; i < 10; i += 1) {
      await store.events.append({ sourceId: `hc-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (i + 1) * 6 * 3_600_000 });
    }
    for (let i = 0; i < 2; i += 1) {
      await store.events.append({
        sourceId: `look-${i}`, kind: "drive",
        payload: { drive: "understand", delta: 0.5, evidenceRef: `look-${i}` }, atMs: BASE_NOW - 30 * MIN,
      });
    }
    /** 推一拍神游：返回素材与本拍快照的情结读出行（观察面）。 */
    const wanderOf = async (clock: () => number): Promise<{ d: string; observed: string }> => {
      const rt = makeRuntime(root, { clock });
      rt.setMode("always");
      await rt.tick();
      rt.stop();
      const d = rt.takeInjection() ?? "";
      expect(d).toContain("free-association"); // 必须是神游拍（否则断言空转）
      const snap = await rt.snapshot();
      return { d, observed: snap.brainWaves?.complexLine ?? "" };
    };
    // 首拍：回填把 10 条 hotchat 编进印迹（同拍落地）→ 情结成核 → 两行都在。
    const t1 = await wanderOf(() => BASE_NOW);
    expect(t1.d).toContain(LINE);
    expect(t1.d).toContain(PTR);
    // 安静拍：无新事件 → 情结行/指针行都不进素材；面板读出不受此门（观察面常在）。
    const t2 = await wanderOf(() => BASE_NOW + 61 * MIN);
    expect(t2.observed).toContain(LINE);
    expect(t2.d).not.toContain(LINE);
    expect(t2.d).not.toContain(PTR);
    // 同类事件再来（新 hotchat 本拍落地）→ 两行回来。
    await store.events.append({ sourceId: "hc-new", kind: "hotchat", payload: {}, atMs: BASE_NOW + 100 * MIN });
    const t3 = await wanderOf(() => BASE_NOW + 122 * MIN);
    expect(t3.d).toContain(LINE);
    expect(t3.d).toContain(PTR);
  });
});

// M-Fly L75b —— 回填条件（真机 0.5.54 首拍定谳：印迹仍 0 条）。
// 真机旧档带的是**空的 engram 对象**（非 null）——旧条件 `engram === null` 在真机上
// 从未成立；增量水位又已在末尾。回填必须认「空登记册」，且只做一次（锚行）。
describe("M-Fly L75b — 空登记册也回填，且只回填一次", () => {
  const emptyEngramInCircuits = async (r: string): Promise<void> => {
    const path = circuitsPath(r);
    const raw = JSON.parse(await readFile(path, "utf8")) as { graph: { engram: unknown } };
    raw.graph.engram = { episodes: [], links: [] }; // 模拟 0.5.53 旧档留下的空对象
    await writeFile(path, JSON.stringify(raw), "utf8");
  };
  const episodesOf = async (r: string): Promise<{ kind: string }[]> => {
    const raw = JSON.parse(await readFile(circuitsPath(r), "utf8")) as { graph: { engram: { episodes: { kind: string }[] } | null } };
    return raw.graph.engram?.episodes ?? [];
  };

  /** 夹具：把 events.jsonl 里的回填锚行剔掉（模拟 L75b 之前的老档——那时没有锚）。 */
  const dropAnchorRows = async (r: string): Promise<void> => {
    const path = join(companionDir(r), "events.jsonl");
    const lines = (await readFile(path, "utf8")).split("\n").filter((l) => l.trim() !== "" && !l.includes(`"${ENGRAM_BACKFILL_EVENT_KIND}"`));
    await writeFile(path, `${lines.join("\n")}\n`, "utf8");
  };

  it("空 engram 对象（非 null）+ 无锚行 → 回填入册 + 落锚行；之后再清空重启不复活", async () => {
    const store = createCompanionStore(root);
    for (let i = 0; i < 4; i += 1) {
      await store.events.append({ sourceId: `old-hc-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (i + 1) * 6 * 3_600_000 });
    }
    // 第一拍：全新档（登记册 null）→ 回填 + 锚行。
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    expect(await episodesOf(root)).toHaveLength(4);
    expect((await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).map((e) => e.sourceId)).toEqual([ENGRAM_BACKFILL_SOURCE_ID]);
    // 退回真机 0.5.53 旧档形态：登记册是空对象（非 null）、账还在、没有锚行。
    await emptyEngramInCircuits(root);
    await dropAnchorRows(root);
    expect(await episodesOf(root)).toHaveLength(0);
    expect(await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).toHaveLength(0);
    // 第二拍（新实例）：旧条件 `=== null` 在这里不成立——L75b 认空登记册 → 回填。
    const rt2 = makeRuntime(root, { clock: () => BASE_NOW + 31 * MIN });
    rt2.setMode("always");
    await rt2.tick();
    rt2.stop();
    expect(await episodesOf(root)).toHaveLength(4);
    expect((await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).map((e) => e.sourceId)).toEqual([ENGRAM_BACKFILL_SOURCE_ID]);
    // 锚行是记账：不进印迹册。
    expect((await episodesOf(root)).some((e) => e.kind === ENGRAM_BACKFILL_EVENT_KIND)).toBe(false);
    // 登记册日后衰减清空 + 重启：锚行在场 → 不复活（淡掉的就是忘掉了）。
    await emptyEngramInCircuits(root);
    const rt3 = makeRuntime(root, { clock: () => BASE_NOW + 62 * MIN });
    rt3.setMode("always");
    await rt3.tick();
    rt3.stop();
    expect(await episodesOf(root)).toHaveLength(0);
    expect(await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).toHaveLength(1); // 锚不重复落
  });

  it("空周（无可编码旧账）→ 不落锚行——日后账上有了旧事，回填仍可发生", async () => {
    const store = createCompanionStore(root);
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick(); // 无任何生活事件：登记册空、无锚行
    rt.stop();
    expect(await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).toHaveLength(0);
    expect(await episodesOf(root)).toHaveLength(0);
    expect(experienceLineOf([], BASE_NOW)).toBe(""); // 锚行/空册不污染经历行（同律）
  });

  it("L75c —— 登记册已有条目但从未落锚（0.5.52–0.5.54 增量入册的机器升级上来）→ 仍回填一次并落锚", async () => {
    // 真机 2026-11-25 定谳的形态：印迹里只有当天的几条（增量路径编的）、锚行 0 行、
    // 七天内的旧账全在册外。L75b 的「登记册为空」在这台机器上永不成立。
    const store = createCompanionStore(root);
    for (let i = 0; i < 4; i += 1) {
      await store.events.append({ sourceId: `old-hc-${i}`, kind: "hotchat", payload: {}, atMs: BASE_NOW - (i + 1) * 6 * 3_600_000 });
    }
    // 先在「有锚」的形态下跑一拍：只编当天的条目（这里无当天事件）→ 落锚 → 再把锚剔掉，
    // 模拟「从未回填过、登记册却非空」。
    const rt = makeRuntime(root);
    rt.setMode("always");
    await rt.tick();
    rt.stop();
    await dropAnchorRows(root);
    // 手工往登记册塞一条（增量路径的产物）。
    const path = circuitsPath(root);
    const raw = JSON.parse(await readFile(path, "utf8")) as { graph: { engram: { episodes: unknown[]; links: unknown[] } | null } };
    raw.graph.engram = { episodes: [{ id: "today-1", kind: "practice", atMs: BASE_NOW - 3_600_000, code: [1, 2, 3], valence: 0.3, w: 1 }], links: [] };
    await writeFile(path, JSON.stringify(raw), "utf8");
    const rt2 = makeRuntime(root, { clock: () => BASE_NOW + 31 * MIN });
    rt2.setMode("always");
    await rt2.tick();
    rt2.stop();
    const eps = await episodesOf(root);
    expect(eps.map((e) => e.kind)).toContain("practice"); // 原有条目还在
    expect(eps.filter((e) => e.kind === "hotchat")).toHaveLength(4); // 旧账补齐
    expect((await store.events.list([ENGRAM_BACKFILL_EVENT_KIND])).map((e) => e.sourceId)).toEqual([ENGRAM_BACKFILL_SOURCE_ID]); // 锚落一次
    // 再拍：锚在 → 不重复（同 id 不重录，计数不变）。
    const rt3 = makeRuntime(root, { clock: () => BASE_NOW + 62 * MIN });
    rt3.setMode("always");
    await rt3.tick();
    rt3.stop();
    expect((await episodesOf(root)).length).toBe(eps.length);
  });
});
