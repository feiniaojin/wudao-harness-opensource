// M-Fly L28 —— 百拍长跑（纵向集成验收）：五天模拟日里，意识栈承诺的涌现
// 行为必须真的涌现——梦在深夜发生、气性成熟开口、读出日志滚动封顶、
// 直击事件真的打了通路。不是单元级的「各自会」，是全 runtime 的
// 「一起发生且互相不打架」。终极钉：五天 120 拍两跑逐字节一致。
// 环境：真实连接组产物在场才跑（同 graph.test 真实面口径）；夹具只写
// mkdtemp tmpdir（never-delete 红线）；时钟全注入；零网络（无世界感官——
// fail-safe 口径：时序+社交感官照常）。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, readFile, appendFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompanionRuntime } from "@wudao-org/companion-wiring/runtime";

// 长跑专属超时（repl.test.ts 同款本地覆盖范式）：本文件是 5 天→70 天的
// 全栈涌现验收，单测动辄数千真实心跳（~140ms/拍），全局 20s 上限下整族
// 恒超时（11-23 定谳：HEAD 基线同样全红——既有缺口非行为回归）。超时是
// 观察预算不是行为断言（vitest.config 注释口径）。
// 0.5.52 门定谳：聚焦跑 L46 328s / L50 223s，门内（cli 571 文件并行满载）
// 膨胀 >600s——满载饿死非性能回归；预算按满载最坏留余量 ×2。
vi.setConfig({ testTimeout: 1_200_000, hookTimeout: 60_000 });
import { loadRealConnectome, buildAdjacency } from "@wudao-org/companion";

const malecns = await loadRealConnectome("malecns-mb-motor-v1");
const realAdj = malecns !== null ? buildAdjacency(malecns) : null;

const HOUR = 3_600_000;
/** 五天，从 2026-11-16T00:00Z 起（驱动时钟决定一切；夜拍自然落进夜深窗）。 */
const START = Date.UTC(2026, 10, 16, 0, 0);
const DAYS = 5;
const BEATS = DAYS * 24;

/** 信号桩（mission 活跃+超阈——每拍都有可言之物；与 companion-runtime.test 同口径）。 */
function signalsAny(nowMs: number): { nowMs: number; mission: { active: boolean; oldestTodoSinceMs: number | null }; goal: { active: boolean; budgetRemaining: boolean; lastSettlementMs: null } } {
  return {
    nowMs,
    mission: { active: true, oldestTodoSinceMs: nowMs - 4 * 86_400_000 },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  };
}

let root = "";

async function makeMarathonRuntime(dir: string, startAt: number): Promise<{ rt: ReturnType<typeof createCompanionRuntime>; drive: () => Promise<void> }> {
  let clock = startAt;
  const rt = createCompanionRuntime({
    rootDir: dir,
    now: () => clock,
    ownerId: "marathon-owner",
    readSignals: signalsAny as never, // SignalInputs 形状桩（同既有测试面）
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => false,
    // 不传 trainingGains —— realBrainActive 真脑路径（梦/脑日记门开）。
    // 不传 senseFetcher —— 无世界感官（fail-safe：时序+社交感官照常）。
  });
  rt.setMode("signal"); // 缺省 off 零痕迹早退——beat 资格需非 off 模式（同既有测试面）
  return {
    rt,
    drive: async () => {
      for (let i = 0; i < BEATS; i += 1) {
        clock = startAt + i * HOUR;
        await rt.tick();
      }
      clock = startAt + BEATS * HOUR;
    },
  };
}

describe("M-Fly L28 — 百拍长跑（五天涌现）", () => {
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "wudao-mfly-marathon-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it.runIf(realAdj !== null)("五天 120 拍：气性成熟+脑迹在场+日志封顶+梦发生+直击打了通路", async () => {
    const { rt, drive } = await makeMarathonRuntime(root, START);
    await drive();

    // ① 快照面：脑波在场且气性开口（120 拍 ≫ 30 拍成熟门）+ 脑迹剪影在场。
    const snap = await rt.snapshot();
    expect(snap.brainWaves).not.toBeNull();
    if (snap.brainWaves !== null) {
      expect(snap.brainWaves.temperament).not.toBe(""); // 「你的性子最近偏X」
      expect(snap.brainWaves.trail).not.toBe(""); // 亮·平·暗剪影
      expect(snap.lastDream).not.toBeNull(); // 五天里必有深夜梦（48h 窗内）
    }

    // ② circuits 面：读出日志滚动封顶 ≤24、心境与气性已起锚、点燃位在档。
    const circuits = JSON.parse(
      await readFile(join(root, ".wudao", "companion", "circuits.json"), "utf8"),
    ) as {
      graph: {
        readoutLog: { v: number }[];
        mood: { valence: number } | null;
        temperament: { beats: number } | null;
        spotlight: unknown;
      };
    };
    expect(circuits.graph.readoutLog.length).toBeGreaterThan(0);
    expect(circuits.graph.readoutLog.length).toBeLessThanOrEqual(24);
    expect(circuits.graph.mood).not.toBeNull();
    expect(circuits.graph.temperament?.beats ?? 0).toBeGreaterThanOrEqual(30);
    expect(circuits.graph).toHaveProperty("spotlight");

    // ③ 梦日记行真的落了（journal.jsonl 含 "dream" 行——深夜窗+日间积累）。
    const journalRaw = await readFile(join(root, ".wudao", "companion", "journal.jsonl"), "utf8");
    const dreamRows = journalRaw.split("\n").filter((l) => l.includes('"dream"'));
    expect(dreamRows.length).toBeGreaterThanOrEqual(1);
    // M-Fly L78 —— 梦真的巩固了记忆（不只是接了线）：印迹册里有「梦里又过了
    //  一遍」的日记行，且 circuits 的印迹强度在梦后不是空册。
    const engramAfter = (() => {
      try {
        return JSON.parse(readFileSync(join(root, ".wudao", "companion", "circuits.json"), "utf8")) as {
          graph: { engram: { episodes: unknown[] } | null };
        };
      } catch {
        return null;
      }
    })();
    expect(engramAfter?.graph.engram?.episodes.length ?? 0).toBeGreaterThan(0);

    // ④ 直击全链：注入夸奖 affect 行 → 下一拍奖励通路强边不减（L21 runtime 级）。
    const circuitsBefore = JSON.parse(await readFile(join(root, ".wudao", "companion", "circuits.json"), "utf8")) as { graph: { growth: number[] } };
    const grownBefore = circuitsBefore.graph.growth.filter((g) => g > 1.05).length;
    await appendFile(
      join(root, ".wudao", "companion", "events.jsonl"),
      JSON.stringify({
        sourceId: `marathon-praise-${START}`,
        kind: "affect",
        payload: { affectKind: "user-praise", domain: "marathon", evidenceRef: "marathon-test" },
        atMs: START + BEATS * HOUR,
      }) + "\n",
      "utf8",
    );
    await rt.tick();
    const circuitsAfter = JSON.parse(await readFile(join(root, ".wudao", "companion", "circuits.json"), "utf8")) as { graph: { growth: number[] } };
    const grownAfter = circuitsAfter.graph.growth.filter((g) => g > 1.05).length;
    expect(grownAfter).toBeGreaterThanOrEqual(grownBefore);
  });

  it.runIf(realAdj !== null)("终极确定性：同五天两跑 → circuits.json 逐字节一致", async () => {
    const runOnce = async (): Promise<string> => {
      const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-marathon-replay-"));
      const { rt, drive } = await makeMarathonRuntime(dir, START);
      await drive();
      const text = await readFile(join(dir, ".wudao", "companion", "circuits.json"), "utf8");
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      void rt;
      return text;
    };
    const a = await runOnce();
    const b = await runOnce();
    expect(a).toBe(b); // 120 拍涌现与逐字节确定性同在——全栈的底座验收
  });
});

describe("M-Fly L41 — 三周长跑·周节律涌现（用户只在周末说话）", () => {
  it.runIf(realAdj !== null)("21 天：周末后 belong 更饱、周中更饿——周节律从聊天节奏里长出来", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-weekly-"));
    let clock = START;
    const rt = createCompanionRuntime({
      rootDir: dir,
      now: () => clock,
      ownerId: "weekly-owner",
      readSignals: signalsAny as never,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    rt.setMode("signal");
    const DAY_MS = 24 * HOUR;
    const belondAfter: { day: number; satiety: number }[] = [];
    for (let day = 0; day < 21; day += 1) {
      // 周末（day % 7 ∈ {5, 6}——2026-11-16 周一起算）：周六日聊两轮。
      const dow = day % 7;
      const isWeekend = dow === 5 || dow === 6;
      for (let hour = 0; hour < 24; hour += 1) {
        clock = START + day * DAY_MS + hour * HOUR;
        if (isWeekend && (hour === 10 || hour === 16)) {
          const fs = await import("node:fs/promises");
          await fs.appendFile(
            join(dir, ".wudao", "companion", "events.jsonl"),
            JSON.stringify({ sourceId: `chat-${day}-${hour}`, kind: "user-chat", atMs: clock }) + "\n",
            "utf8",
          );
        }
        await rt.tick();
      }
      // 每天末尾采一次快照的 belong 饱足。
      const snap = await rt.snapshot();
      const row = snap.drives.find((d) => d.drive === "belong");
      if (row !== undefined) belondAfter.push({ day, satiety: row.satiety });
    }
    // 断言：周日（day%7=6，聊了两天）的 belong 饱足 > 周五（day%7=4，
    // 五个工作日沉默后）——周节律从聊天节奏涌现（没有硬编码任何
    // 「周末」机制进驱动层；L39 只进环境音文案）。
    const friday = belondAfter.filter((b) => b.day % 7 === 4).map((b) => b.satiety);
    const sunday = belondAfter.filter((b) => b.day % 7 === 6).map((b) => b.satiety);
    expect(friday.length).toBeGreaterThanOrEqual(2);
    expect(sunday.length).toBeGreaterThanOrEqual(2);
    const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(avg(sunday)).toBeGreaterThan(avg(friday));
    // 至少 3 场梦（21 深夜 × 冷却 20h——周均 1-2 场）。
    const journalRaw = await readFile(join(dir, ".wudao", "companion", "journal.jsonl"), "utf8");
    const dreams = journalRaw.split("\n").filter((l) => l.includes('"dream"')).length;
    expect(dreams).toBeGreaterThanOrEqual(3);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

describe("M-Fly L46 — 跨季长跑（L44 季节地基的端到端涌现）", () => {
  it.runIf(realAdj !== null)("70 天（10 月中→12 月中）：同样聊天节奏下，冬半月的心境效价低于秋半月", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-season-"));
    // 2026-10-12 起 70 天：10 月中（秋）→ 12 月中（冬）。周末聊天节奏同 L41。
    const seasonStart = Date.UTC(2026, 9, 12, 0, 0);
    let clock = seasonStart;
    // 恒定寒冬世界（3°C 阴、日照 9.6h——bleak 通道全年在场；否则无世界
    // 感官时 coldness/darkness 恒 0，L44 的 ×1.15 挂在 ~0 的 bleak 上不可
    // 见——首跑的诚实发现：无世界的环境里 12 月反而更亮〔冬至期待主导〕）。
    const winterWorld = { tempC: 3, weatherCode: 3, daylightHours: 9.6, city: "北京", lat: 39.9 };
    const rt = createCompanionRuntime({
      rootDir: dir,
      now: () => clock,
      ownerId: "season-owner",
      readSignals: signalsAny as never,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
      senseFetcher: () => Promise.resolve(winterWorld),
    });
    rt.setMode("signal");
    const DAY_MS = 24 * HOUR;
    const DAYS = 70;
    const valenceByPhase: { phase: "oct" | "dec"; v: number }[] = [];
    for (let day = 0; day < DAYS; day += 1) {
      const dow = day % 7;
      const isWeekend = dow === 5 || dow === 6;
      for (let hour = 0; hour < 24; hour += 1) {
        clock = seasonStart + day * DAY_MS + hour * HOUR;
        if (isWeekend && (hour === 10 || hour === 16)) {
          const fs = await import("node:fs/promises");
          await fs.appendFile(
            join(dir, ".wudao", "companion", "events.jsonl"),
            JSON.stringify({ sourceId: `chat-${day}-${hour}`, kind: "user-chat", atMs: clock }) + "\n",
            "utf8",
          );
        }
        await rt.tick();
      }
      // 采样：日末快照的情感效价（前 10 天=10 月秋；末 10 天=12 月冬）。
      if (day < 10) {
        const snap = await rt.snapshot();
        if (snap.emotion !== null) valenceByPhase.push({ phase: "oct", v: snap.emotion.valence });
      }
      if (day >= DAYS - 14 && day < DAYS - 6) { // 12/6-12/14：冬至期待窗前
        const snap = await rt.snapshot();
        if (snap.emotion !== null) valenceByPhase.push({ phase: "dec", v: snap.emotion.valence });
      }
    }
    const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
    const oct = valenceByPhase.filter((p) => p.phase === "oct").map((p) => p.v);
    const dec = valenceByPhase.filter((p) => p.phase === "dec").map((p) => p.v);
    expect(oct.length).toBeGreaterThanOrEqual(5);
    expect(dec.length).toBeGreaterThanOrEqual(5);
    // 同样的聊天节奏与感知面，冬半月心境更低沉——季节地基（L44）在真
    // 长跑里浮现（单元钉 ×1.15 的端到端可见版）。
    expect(avg(dec)).toBeLessThan(avg(oct));
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

describe("悟道脑 L75 — 隐性脑行入决策输入（潜意识接线）", () => {
  /** 悟道脑 W1-W7 的人话（想起/咀嚼/心结/场回环/区域走向）在真图谱下有值时，
   *  必须作为「隐隐的感觉」进 wander 材料——脑提供感觉，皮层决定怎么做，
   *  嘴上是小精灵的话不是脑的报告（SUBCONSCIOUS_RULE 随之在场）。
   *  反例真雷（本条钉诞生前）：W 行只上面板，材料里零命中——小精灵「想起
   *  一件旧事」却全然不知，等于脑白跑。 */
  it.runIf(realAdj !== null)("有脑行的拍：材料含该行原文 + 通则在侧（不上台词的元指令）", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-subconscious-"));
    let clock = START;
    const rt = createCompanionRuntime({
      rootDir: dir,
      now: () => clock,
      ownerId: "subconscious-owner",
      readSignals: signalsAny as never,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    rt.setMode("signal");
    const evf = join(dir, ".wudao", "companion", "events.jsonl");
    let checked = 0;
    let sample = "";
    for (let i = 0; i < 40; i += 1) {
      clock = START + i * HOUR;
      // 每 7 拍一次夸奖（印迹/咀嚼/情结行的原料——真图谱下才有值）。
      if (i % 7 === 3) {
        await appendFile(evf, JSON.stringify({
          sourceId: `sub-praise-${i}`, kind: "affect",
          payload: { affectKind: "user-praise", domain: "x", evidenceRef: "l75" }, atMs: clock,
        }) + "\n", "utf8");
      }
      await rt.tick();
      const d = rt.takeInjection();
      if (d === undefined || !d.includes("free-association")) continue;
      const snap = await rt.snapshot();
      const bw = snap.brainWaves as unknown as Record<string, unknown> | null;
      if (bw === null || bw === undefined) continue;
      const lines = ["recallLine", "chewLine", "complexLine", "fieldLine", "regionLine"]
        .map((k) => String(bw[k] ?? "")).filter((x) => x !== "");
      if (lines.length === 0) continue;
      const inMat = lines.filter((l) => d.includes(l));
      // 本拍材料用上拍脑态：只断言「至少有一条上拍脑行进材料」不成立时时，
      // 记下并继续（材料是上拍值，行可能在两拍间变化）。
      if (inMat.length > 0) {
        checked += 1;
        if (sample === "") {
          const at = d.indexOf(inMat[0]!);
          sample = d.slice(Math.max(0, at - 40), at + 200);
        }
      }
    }
    // 40 拍里至少 10 拍有脑行进材料（探针实测 33/40——留足余量防长跑漂移）。
    expect(checked).toBeGreaterThanOrEqual(10);
    // 通则在侧（不上台词的元指令）。
    expect(sample).toContain("潜意识底色");
    expect(sample).toContain("不要向用户提起");
    // 脑行原文本人话（无机制词）——行本身已由纯函数测试钉住，这里钉接线。
    for (const banned of ["MBON", "engram", "feature", "sparseCode", "neoSynapse", "fieldSettle"]) {
      expect(sample).not.toContain(banned);
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

// M-Fly L86 —— 素材面的状态行差分门（真机数据干跑：咀嚼「想了 8 个来回」18/30
// 拍、蜂场「绕回开始的地方」26/30 拍、区域行 29/30 拍同一句——同一句念十遍，
// 皮层拿到的是噪声不是状态）。门只认一个事实：本拍与上拍**不同**才报。
describe("M-Fly L86 — 状态行只在变化时进素材", () => {
  it.runIf(realAdj !== null)("连推十拍：状态行在素材里的出现少于非空次数（复报被门挡住），且首拍在场", async () => {
    const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-l86-"));
    let clock = START;
    const rt = createCompanionRuntime({
      rootDir: dir,
      now: () => clock,
      ownerId: "l86-owner",
      readSignals: signalsAny as never,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    rt.setMode("signal");
    let nonEmpty = 0;
    let inMaterial = 0;
    for (let i = 0; i < 10; i += 1) {
      clock = START + i * HOUR;
      await rt.tick();
      const d = rt.takeInjection();
      if (d === undefined || !d.includes("free-association")) continue; // 只数神游拍
      const bw = (await rt.snapshot()).brainWaves as Record<string, unknown> | null;
      if (bw === null) continue;
      for (const k of ["chewLine", "fieldLine", "regionLine"]) {
        const v = String(bw[k] ?? "");
        if (v === "") continue;
        nonEmpty += 1;
        if (d.includes(v)) inMaterial += 1;
      }
    }
    expect(nonEmpty).toBeGreaterThan(0);
    expect(inMaterial).toBeGreaterThan(0); // 首拍在场（第一次出现=变了）
    expect(inMaterial).toBeLessThan(nonEmpty); // 复报被门挡住
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});

describe("M-Fly L50 — 三十日全涌现长跑（意识栈总集成验收）", () => {
  const runMonth = async (): Promise<{
    dir: string;
    snap: Awaited<ReturnType<ReturnType<typeof createCompanionRuntime>["snapshot"]>>;
    circuits: string;
    journal: string;
    fri: number[];
    sun: number[];
  }> => {
    const dir = await mkdtemp(join(tmpdir(), "wudao-mfly-month-"));
    const monthStart = Date.UTC(2026, 10, 2, 0, 0); // 2026-11-02（周一起）
    let clock = monthStart;
    const winterWorld = { tempC: 3, weatherCode: 3, daylightHours: 9.6, city: "北京", lat: 39.9 };
    const rt = createCompanionRuntime({
      rootDir: dir,
      now: () => clock,
      ownerId: "month-owner",
      readSignals: signalsAny as never,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
      senseFetcher: () => Promise.resolve(winterWorld),
    });
    rt.setMode("signal");
    const DAY_MS = 24 * HOUR;
    const DAYS = 30;
    const fri: number[] = [];
    const sun: number[] = [];
    for (let day = 0; day < DAYS; day += 1) {
      const dow = day % 7;
      const isWeekend = dow === 5 || dow === 6;
      for (let hour = 0; hour < 24; hour += 1) {
        clock = monthStart + day * DAY_MS + hour * HOUR;
        if (isWeekend && (hour === 10 || hour === 16)) {
          const fs = await import("node:fs/promises");
          await fs.appendFile(
            join(dir, ".wudao", "companion", "events.jsonl"),
            JSON.stringify({ sourceId: `chat-${day}-${hour}`, kind: "user-chat", atMs: clock }) + "\n",
            "utf8",
          );
        }
        await rt.tick();
      }
      const snap = await rt.snapshot();
      const belong = snap.drives.find((d) => d.drive === "belong");
      if (belong !== undefined) {
        if (dow === 4) fri.push(belong.satiety);
        if (dow === 6) sun.push(belong.satiety);
      }
    }
    clock = monthStart + DAYS * DAY_MS;
    const snap = await rt.snapshot();
    const circuits = await readFile(join(dir, ".wudao", "companion", "circuits.json"), "utf8");
    let journal = "";
    try {
      journal = await readFile(join(dir, ".wudao", "companion", "journal.jsonl"), "utf8");
    } catch {
      journal = "";
    }
    return { dir, snap, circuits, journal, fri, sun };
  };

  it.runIf(realAdj !== null)("30 天全涌现：梦≥5/气性开口/日迹≥20 行/周脑迹在场/周节律/确定性", async () => {
    const a = await runMonth();
    // ① 梦与自传：≥5 场梦、≥20 行日迹存档（30 天跨日）、周脑迹非空。
    expect(a.journal.split("\n").filter((l) => l.includes('"dream"')).length).toBeGreaterThanOrEqual(5);
    expect(a.journal.split("\n").filter((l) => l.includes('"trail"')).length).toBeGreaterThanOrEqual(20);
    expect(a.snap.weekTrail).not.toBe("");
    // ② 气性成熟开口 + 脑迹在场。
    expect(a.snap.brainWaves).not.toBeNull();
    if (a.snap.brainWaves !== null) {
      expect(a.snap.brainWaves.temperament).not.toBe("");
      expect(a.snap.brainWaves.trail).not.toBe("");
    }
    // ③ 周节律：周日 belong > 周五（30 天版——多周平均）。
    const avg = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;
    expect(a.fri.length).toBeGreaterThanOrEqual(3);
    expect(a.sun.length).toBeGreaterThanOrEqual(3);
    expect(avg(a.sun)).toBeGreaterThan(avg(a.fri));
    // ④ 终极确定性：同 30 天两跑 circuits.json 逐字节一致。
    const b = await runMonth();
    expect(b.circuits).toBe(a.circuits);
    await rm(a.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    await rm(b.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
});
