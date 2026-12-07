// M-Pulse P3 Plan6 T1 —— /pulse 命令族确定性验收（docs/superpowers/plans/
// 2026-11-18-companion-surface-plan.md Task 1）。覆盖四层（沿 companion-wish-command
// 范式）：
//   · 纯决策面 —— parsePulseCommand（bare/on/signal/off/quiet 合法与非法）+
//     formatSatietyBar/formatCooldown/formatPulseStatus（状态卡渲染决策）；
//   · 快照面 —— runtime.snapshot() 全字段（mock store 夹具：今日心跳计数/预算余量/
//     六驱动饱足（基线 0.5+事件聚合）/心情标签（readAffect 当前读出）/愿望冷却剩余/
//     安静时段配置；off 可读、从未启动全零+提示）；
//   · 开关与持久化 —— 三 mode 切换回执（off 提示完全静默）、quiet 写
//     .wudao/companion/settings.json（HH:MM-HH:MM 校验、非法拒、mode 字段保留），
//     以及 runtime 缺省安静判定的 settings 接线（quietHoursFromSpec 纯语义 + tick 集成）；
//   · 注册源码钉 —— repl-commands.ts 解析块 / repl.ts 联合+分发块 / slash-commands.ts
//     菜单条目 / plugin-loaders 内建名册。
// 时钟字面量注入；夹具只写 tmpdir（never-delete 红线）；命令面零 tick（源码钉面覆盖）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWishCard, type SignalInputs } from "@wudao-org/companion";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import {
  createCompanionRuntime,
  readCompanionSettings,
  writeCompanionQuietHours,
  defaultQuietHours,
  utcDay,
  type CompanionRuntime,
  type CompanionSnapshot,
} from "@wudao-org/companion-wiring/runtime";
import { AFFECT_EVENT_KIND } from "@wudao-org/companion-wiring/affect";
import {
  parsePulseCommand,
  formatSatietyBar,
  formatCooldown,
  formatPulseStatus,
  runPulseCommand,
} from "../src/commands/pulse.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mpulse-p6-t1-pulse-cmd-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const NOW = Date.UTC(2026, 10, 18, 10, 0, 0); // 2026-11-18T10:00:00Z（固定钟）
const TODAY = utcDay(NOW); // "2026-11-18"——心跳计数/账期日的字面量锚
const MIN = 60_000;
const companionDir = (r: string): string => join(r, ".wudao", "companion");

/** 本地时刻构造（跨时区稳定——quiet 窗判定走本地时，companion-runtime 测试同款纪律）。 */
const localMs = (h: number, m: number): number => new Date(2026, 10, 18, h, m).getTime();

/** 信号桩：any=true → mission 停滞信号（首 tick 即有 beat 资格）。 */
function signals(nowMs: number, any: boolean): SignalInputs {
  return {
    nowMs,
    mission: { active: any, oldestTodoSinceMs: any ? nowMs - 4 * 86_400_000 : null },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  };
}

/** 构造 runtime：可覆盖 opts；缺省为非 quiet（显式注入，测试缺省路径时去掉）/零活动/有信号。 */
function makeRuntime(r: string, over: { clock?: () => number; quiet?: boolean } = {}): CompanionRuntime {
  return createCompanionRuntime({
    rootDir: r,
    now: over.clock ?? (() => NOW),
    ownerId: "owner-A",
    readSignals: (n) => signals(n, true),
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => false,
  });
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

describe("M-Pulse Plan6 T1 — parsePulseCommand（纯解析）", () => {
  it("bare/on/signal/off 四态 + 大小写容忍（Plan8.9：on=always 活跃档、signal 独立克制档）", () => {
    expect(parsePulseCommand("")).toEqual({ kind: "status" });
    expect(parsePulseCommand("   ")).toEqual({ kind: "status" });
    expect(parsePulseCommand("on")).toEqual({ kind: "always" }); // Plan8.9：on = 恢复活跃
    expect(parsePulseCommand("SIGNAL")).toEqual({ kind: "signal" });
    expect(parsePulseCommand("off")).toEqual({ kind: "off" });
  });

  it("Plan8.9 —— 没有 quiet 动词了：/pulse quiet 走用法回执（不静默忽略）", () => {
    const r = parsePulseCommand("quiet 23:00-08:00");
    expect(r.kind).toBe("usage");
    expect((r as { kind: "usage"; message: string }).message).toContain("安静时段");
    expect((r as { kind: "usage"; message: string }).message).toContain("不会按钟点睡觉");
  });

  it("坏动词用法回执（quiet 的各种写法一律拒）", () => {
    for (const bad of ["quiet 9:00-25:00", "quiet 24:00-08:00", "quiet 23:0-08:00", "quiet 23:00", "quiet 23:00-08:00 extra", "quiet"]) {
      const parsed = parsePulseCommand(bad);
      expect(parsed.kind).toBe("usage");
    }
    const miss = parsePulseCommand("quiet 9:00-10:00");
    expect(miss.kind).toBe("usage");
    expect(parsePulseCommand("frobnicate").kind).toBe("usage");
  });
});

describe("M-Pulse Plan6 T1 — 状态卡渲染决策（formatSatietyBar/formatCooldown/formatPulseStatus）", () => {
  it("条形：round(satiety×5) 填充 + 两位小数（计划钦定 ■■■□□ 0.62 形）", () => {
    expect(formatSatietyBar(0.62)).toBe("■■■□□ 0.62");
    expect(formatSatietyBar(0.7)).toBe("■■■■□ 0.70"); // round(3.5)=4
    expect(formatSatietyBar(0)).toBe("□□□□□ 0.00");
    expect(formatSatietyBar(1)).toBe("■■■■■ 1.00");
  });

  it("冷却：0=已就绪、分钟档向上取整、小时档一位小数", () => {
    expect(formatCooldown(0)).toBe("已就绪");
    expect(formatCooldown(90_000)).toBe("剩余 2 分钟"); // ceil(1.5min)
    expect(formatCooldown(6_600_000)).toBe("剩余 1.8 小时");
  });

  const snap: CompanionSnapshot = {
    mode: "signal",
    dayUtc: TODAY,
    beatsToday: 3,
    maxBeatsPerDay: 120,
    dailyCapPermil: 50_000,
    budgetRemainingPermil: 48_640,
    drives: [
      { drive: "survive", satiety: 0.62 },
      { drive: "order", satiety: 0.5 },
    ],
    moodLabels: ["挂念"],
    wishCooldownRemainingMs: 6_600_000,
    everStarted: true,
    // Plan8 T1 — 两车道读出（状态卡两车道行的数据面）。
    laneModes: { main: "signal", pet: "always" },
    laneEnabled: { pet: true, main: false },
  };

  it("全字段落卡：两车道行/心跳/预算/六驱动条形/心情/冷却（Plan8.9：无安静时段行）", () => {
    const text = formatPulseStatus(snap);
    expect(text).toContain("小精灵：always（主动在场——自己会想事会开口） · 已接入");
    // Plan8 终审：主窗接入标签从 mode 派生——mode≠off 即已接入（旧 fixture 位
    // main=false + mode=signal 曾渲染「signal · 纯净」自相矛盾，已拍板派生修复）。
    expect(text).toContain("主窗口：signal（只在有真实信号时开口） · 已接入");
    expect(text).toContain("今日心跳：3/120");
    expect(text).toContain("预算余量：48640/50000");
    expect(text).toContain("survive");
    expect(text).toContain("■■■□□ 0.62");
    expect(text).toContain("心情：挂念");
    expect(text).toContain("剩余 1.8 小时");
    expect(text).not.toContain("安静时段"); // Plan8.9：状态卡不再有安静时段行
    expect(text).not.toContain("还没有开始记录");
  });

  it("空心情 → 平静；未启动 → 开启提示行收尾；翻转渲染（主窗 off→纯净/精灵位未接入）", () => {
    const calm = formatPulseStatus({ ...snap, moodLabels: [] });
    expect(calm).toContain("心情：平静");
    const fresh = formatPulseStatus({ ...snap, everStarted: false });
    expect(fresh).toContain("还没有开始记录");
    expect(fresh).toContain("/pulse on");
    const flipped = formatPulseStatus({
      ...snap,
      laneModes: { main: "off", pet: "off" },
      laneEnabled: { pet: false, main: true },
    });
    expect(flipped).toContain("小精灵：off（完全静默——不留文件不跳心跳） · 未接入");
    // 主窗标签跟 mode 走（不看 lanes 位）：off 即纯净，位 main=true 不再影响渲染。
    expect(flipped).toContain("主窗口：off（完全静默——不留文件不跳心跳） · 纯净（保障任务质量）");
  });
});

describe("M-Pulse Plan6 T1 — runtime.snapshot()（快照面，mock store 夹具）", () => {
  it("全字段：今日心跳只计当日 beat 行/预算余量/六驱动饱足（基线 0.5+事件聚合）/心情标签/愿望冷却剩余", async () => {
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: `beat-${TODAY}-1`, kind: "beat", payload: {}, atMs: NOW - 3 * MIN });
    await store.events.append({ sourceId: `beat-${TODAY}-2`, kind: "beat", payload: {}, atMs: NOW - 2 * MIN });
    await store.events.append({ sourceId: "beat-2026-11-17-9", kind: "beat", payload: {}, atMs: NOW - 86_400_000 }); // 昨日不计
    await store.budget.write({ dayUtc: TODAY, spentPermil: 350 });
    // grow：age=0 → satiety = 0.5 + 0.2 = 0.7（衰减因子 1，精确值可断言）。
    await store.events.append({
      sourceId: "drive-t1-1",
      kind: "drive",
      payload: { drive: "grow", delta: 0.2, evidenceRef: "mission:m1" },
      atMs: NOW,
    });
    // 近 24h 的 user-correction → 挂念（fresh mb 的 valence=0，首标签不出现）。
    await store.events.append({
      sourceId: "corr-t1-1",
      kind: AFFECT_EVENT_KIND,
      payload: { affectKind: "user-correction", domain: "test", evidenceRef: "session:s1" },
      atMs: NOW - 3_600_000,
    });
    const card = buildWishCard({
      drive: "grow",
      kind: "sandbox-practice",
      nowMs: NOW - 10 * MIN,
      evidence: { evidenceRefs: ["drive-t1-1"], summary: "grow 驱动亏欠 0.30" },
      seq: 1,
    });
    await store.events.append({ sourceId: card.id, kind: "wish", payload: card, atMs: NOW - 10 * MIN });

    // off 模式（出厂）可读：从未 tick，读的是落盘面。
    const rt = makeRuntime(root);
    const snap = await rt.snapshot();
    expect(snap.mode).toBe("off");
    expect(snap.dayUtc).toBe(TODAY);
    expect(snap.beatsToday).toBe(2);
    expect(snap.maxBeatsPerDay).toBe(120);
    expect(snap.dailyCapPermil).toBe(50_000);
    expect(snap.budgetRemainingPermil).toBe(49_650);
    expect(snap.drives.map((d) => d.drive)).toEqual(["survive", "order", "belong", "esteem", "understand", "grow"]); // 六驱动（understand=认知需求）
    expect(snap.drives.find((d) => d.drive === "grow")?.satiety).toBeCloseTo(0.7, 10);
    for (const d of snap.drives.filter((x) => x.drive !== "grow")) {
      expect(d.satiety).toBeCloseTo(0.5, 10); // 未观测驱动=基线半饱（设计语义非零值）
    }
    expect(snap.moodLabels).toEqual(["挂念"]);
    expect(snap.wishCooldownRemainingMs).toBe(2 * 3_600_000 - 10 * MIN); // 2h 冷却 − 已过 10min // 无 settings → 出厂窗
    expect(snap.everStarted).toBe(true);
  });

  it("从未启动：全零读出 + everStarted=false（心跳 0/预算满额/六驱动基线/心情空/冷却就绪）", async () => {
    const snap = await makeRuntime(root).snapshot();
    expect(snap.everStarted).toBe(false);
    expect(snap.beatsToday).toBe(0);
    expect(snap.budgetRemainingPermil).toBe(50_000);
    expect(snap.drives).toHaveLength(6);
    expect(snap.moodLabels).toEqual([]);
    expect(snap.wishCooldownRemainingMs).toBe(0);
  });

  it("Plan8.9 —— 快照面没有安静时段字段了（概念整个退役）", async () => {
    const snap = await makeRuntime(root).snapshot();
    expect("quietStart" in snap).toBe(false);
    expect("quietEnd" in snap).toBe(false);
  });

  it("端到端：runPulseCommand bare → 状态卡回执含全字段（seed 同首例）", async () => {
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: `beat-${TODAY}-1`, kind: "beat", payload: {}, atMs: NOW - MIN });
    const text = await runPulseCommand({ runtime: makeRuntime(root), rootDir: root, args: "" });
    expect(text).toContain("宠物状态卡");
    expect(text).toContain("今日心跳：1/120");
    expect(text).toContain("预算余量：50000/50000");
    expect(text).toContain("心情：平静");
    expect(text).not.toContain("安静时段"); // Plan8.9
  });
});

describe("M-Pulse Plan6 T1 — mode 开关回执（Plan8 T1 车道化：默认动词走小精灵道）", () => {
  it("on → 小精灵道 always（活跃）；signal → 小精灵道 signal（克制）；off → 两道全 off", async () => {
    const rt = makeRuntime(root);
    const on = await runPulseCommand({ runtime: rt, rootDir: root, args: "on" });
    expect(on).toContain("小精灵开启陪伴（默认车道）");
    expect(on).toContain("/pulse");
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode("main")).toBe("off"); // 默认动词不动主窗道
    expect(rt.getMode()).toBe("off"); // 单参面 = main 道别名（repl 既有读法）
    const off = await runPulseCommand({ runtime: rt, rootDir: root, args: "off" });
    expect(off).toContain("完全静默");
    expect(off).toContain("不留文件");
    expect(rt.getMode("main")).toBe("off");
    expect(rt.getMode("pet")).toBe("off");
    const again = await runPulseCommand({ runtime: rt, rootDir: root, args: "signal" });
    expect(rt.getMode("pet")).toBe("signal");
    expect(again).toContain("只在有真实信号时开口");
  });
});

describe("Plan8.9 —— 安静时段整个退役（无静默期）", () => {
  it("/pulse quiet → 人话拒答 + 零写盘（不静默忽略、不改任何设置）", async () => {
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "quiet 23:00-08:00" });
    expect(text).toContain("安静时段");
    expect(text).toContain("不会按钟点睡觉");
    expect(await readCompanionSettings(companionDir(root))).toBeNull();
  });
});

describe("Plan8.9 —— 任何钟点都照常心跳（无静默期）", () => {
  it("深夜与白天同款：零信号 signal 档在两个时刻 reason 相同，不被钟点改写", async () => {
    const rtDay = makeRuntime(root, { clock: () => localMs(9, 30) });
    rtDay.setMode("signal");
    const rDay = await rtDay.tick();
    const rtNight = makeRuntime(root, { clock: () => localMs(23, 30) });
    rtNight.setMode("signal");
    const rNight = await rtNight.tick();
    expect(rNight.reason).toBe(rDay.reason);
    expect(rNight.reason).not.toBe("quiet");
  });
});

describe("M-Pulse Plan6 T1 — 命令注册源码钉（repl-commands/repl/slash-commands/plugin-loaders）", () => {
  const read = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("repl-commands.ts：/pulse 解析块（prefix-neighbor 纪律）", () => {
    const src = read("../../engine/src/services/repl-commands.ts");
    expect(src).toContain(`if (trimmed === "/pulse" || trimmed.startsWith("/pulse ")) {`);
    expect(src).toContain(`return { kind: "pulse", args: trimmed.slice("/pulse".length).trim() };`);
  });

  it("repl.ts：ReplCommand 联合含 pulse 态 + 主循环分发块（runtime+workspaceRoot 注入）", () => {
    const src = read("../src/repl.ts");
    expect(read("../../engine/src/protocol/repl-command.ts")).toContain(`| { kind: "pulse"; args: string }`); // P4：联合单源迁 engine/protocol
    expect(src).toContain(`if (cmd.kind === "pulse") {`);
    expect(src).toContain("runPulseCommand({ runtime: companionRuntime, rootDir: opts.workspaceRoot");
  });

  it("slash-commands.ts：内置菜单条目（名字/描述/args 模板）", () => {
    const src = read("../../engine/src/services/slash-commands.ts");
    expect(src).toContain(`{ name: "pulse",`);
    expect(src).toContain("quiet 23:00-08:00");
  });

  it("plugin-loaders.ts：内建名册含 pulse（插件不得遮蔽，防御纵深）", () => {
    const src = read("../../engine/src/services/plugin-loaders.ts");
    expect(src).toMatch(/BUILTIN_COMMAND_NAMES[^=]*=.*"mission", "wish", "pulse", "journal"\]/);
  });

  it("agent-driver.ts：driver 通道的 pulse 臂 = pointer notice（ReplCommand 联合共享的第五缝——driver 无 runtime，T4/T5 前不硬凑）", () => {
    const src = read("../../engine/src/driver/agent-driver.ts");
    expect(src).toContain(`case "pulse":`); // P3 外提后无块括号；P4 迁包随注
    expect(read("../../engine/src/driver/lanes.ts")).toContain("wudao REPL"); // P3 外提 driver/lanes；P4 迁包随注
  });

  it("命令面零 tick 纪律：commands/pulse.ts 不 import tick 面、不触 runtime.tick（状态卡=只读快照）", () => {
    const src = read("../../engine/src/commands/pulse.ts");
    expect(src).not.toMatch(/\.tick\(/);
    expect(src).toContain("snapshot()");
  });
});

// ---------------------------------------------------------------------------
// Plan6 T5 — mode 真源统一：settings.json 是单一真源（setMode 落盘 + 构造/重启
// 载入 + /pulse always 别名补齐）。覆盖：往返（setMode→重启载入）、read-modify-write
// 对称（setMode 保 quiet / quiet 保 mode）、载入防御（缺档=off 出厂、值域外/坏档
// fail-safe off——绝不因坏档把"活"猜出来）、always 别名回执与接线冒烟（零信号下
// always 心跳真实发生——纯库语义在 @wudao-org/companion pulse.ts，此处钉 cli 接线）。
// ---------------------------------------------------------------------------
describe("Plan6 T5 — mode 真源统一（settings.json 持久化 + /pulse always 别名）", () => {
  it("parse：always 动词（大小写容忍）→ { kind: \"always\" }", () => {
    expect(parsePulseCommand("always")).toEqual({ kind: "always" });
    expect(parsePulseCommand("  ALWAYS  ")).toEqual({ kind: "always" });
    // "/pulse alwaysx" 保持普通 prompt 不在解析面（prefix-neighbor 纪律在 repl-commands）
  });

  it("/pulse always → 小精灵道 always 落盘 + 回执（与 on 同义——always 已是缺省档）", async () => {
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "always" });
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode("main")).toBe("off"); // 默认动词只动小精灵道
    expect(text).toContain("小精灵开启陪伴"); // 用户面不出现档位名（文案红线）
    expect(text).not.toContain("always");
    expect(text).toContain("/pulse");
    expect(await readCompanionSettings(companionDir(root))).toEqual({ modes: { pet: "always" } });
  });

  it("持久化往返：/pulse on 落盘 pet=always → 新 runtime（重启）载入；off 同款往返", async () => {
    const rt = makeRuntime(root);
    await runPulseCommand({ runtime: rt, rootDir: root, args: "on" });
    expect(await readCompanionSettings(companionDir(root))).toEqual({ modes: { pet: "always" } });
    const reboot = makeRuntime(root);
    await reboot.snapshot(); // 只读面收口（mode 载入承诺已 settle——不触 tick 不落任何行）
    expect(reboot.getMode("pet")).toBe("always");
    expect(reboot.getMode("main")).toBe("off");
    await runPulseCommand({ runtime: rt, rootDir: root, args: "off" });
    expect(await readCompanionSettings(companionDir(root))).toEqual({ modes: { main: "off", pet: "off" } });
    const reboot2 = makeRuntime(root);
    await reboot2.snapshot();
    expect(reboot2.getMode("pet")).toBe("off");
    expect(reboot2.getMode("main")).toBe("off");
  });

  it("缺档=off 出厂；值域外/坏档 fail-safe off（绝不猜活）", async () => {
    const fresh = makeRuntime(root);
    await fresh.snapshot();
    expect(fresh.getMode()).toBe("off"); // 缺档 → 出厂 off
    await mkdir(companionDir(root), { recursive: true });
    await writeFile(join(companionDir(root), "settings.json"), JSON.stringify({ mode: "bogus" }), "utf8");
    const bogus = makeRuntime(root);
    await bogus.snapshot();
    expect(bogus.getMode()).toBe("off"); // 值域外 → off
    await writeFile(join(companionDir(root), "settings.json"), "not-json", "utf8");
    const broken = makeRuntime(root);
    await broken.snapshot();
    expect(broken.getMode()).toBe("off"); // 坏档 → null → off
    // quiet 字段在场但 mode 缺席：仍 off（安静窗配置不是"活"的授权）
    await writeFile(join(companionDir(root), "settings.json"), JSON.stringify({ quietStart: "23:00", quietEnd: "08:00" }), "utf8");
    const quietOnly = makeRuntime(root);
    await quietOnly.snapshot();
    expect(quietOnly.getMode()).toBe("off");
  });

  it("read-modify-write 对称：setMode 只动目标道、不丢另一道的 mode（Plan8.9：无 quiet 字段）", async () => {
    const rt = makeRuntime(root);
    await runPulseCommand({ runtime: rt, rootDir: root, args: "on" });
    expect(await readCompanionSettings(companionDir(root))).toEqual({
      modes: { pet: "always" }, // /pulse on 只写小精灵道（主窗缺省活在读面）
    });
  });

  it("always 接线冒烟：零信号零活动 → tick 真心跳（signal 同刻 no-signal——always 语义经 runtime mode 真实生效）", async () => {
    const mk = (r: string): CompanionRuntime =>
      createCompanionRuntime({
        rootDir: r,
        now: () => NOW,
        ownerId: "owner-A",
        readSignals: (n) => signals(n, false), // 零信号
        readActivity: () => ({ activityMs: 0, idleMs: 0 }),
            isRunInFlight: () => false,
      });
    const rt = mk(root);
    rt.setMode("always"); // Plan8 T1：单参面 = main 道别名——always 档位冒烟走 main 道 runtime
    const r = await rt.tick();
    expect(r).toMatchObject({ acted: true, reason: "beat" }); // decideBeat 走 always-mode 档
    expect(rt.takeInjection()).toBeDefined();
    // 对照：signal 同刻零信号 → 静默 skip（always 与 signal 的分叉点在 mode 本身；
    // 独立 root——共用根会让上一心跳的 30min 最小间隔门先拦下，测不到 mode 分叉）。
    // Plan 8.5：预置 first-contact-done 行——冷启动初识序列 pending 时 no-signal 门
    // 被豁免（信号=「初次见面」恒真），分叉要测的是已认识过的稳态。
    const rt2 = mk(join(root, "b"));
    await createCompanionStore(join(root, "b")).events.append({
      sourceId: "first-contact-done",
      kind: "first-contact-done",
      payload: {},
      atMs: NOW,
    });
    rt2.setMode("signal");
    const r2 = await rt2.tick();
    expect(r2).toMatchObject({ acted: false, reason: "no-signal" });
  });
});

describe("Plan8 遗留 — settings 写面优先级与读面一致（modes 真源胜旧 mode）", async () => {
  const { writeCompanionMode, readCompanionSettings } = await import("@wudao-org/companion-wiring/runtime");
  it("同一份档既有 mode 又有 modes：写某道不丢另一道的 modes 值", async () => {
    const { mkdtemp, rm, mkdir, writeFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = await mkdtemp(join(tmpdir(), "p8-legacy-"));
    try {
      const dir = join(root, ".wudao", "companion");
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "settings.json"),
        JSON.stringify({ mode: "off", modes: { main: "signal", pet: "always" } }),
        "utf8",
      );
      await writeCompanionMode(dir, "pet", "signal");
      const after = await readCompanionSettings(dir);
      // 旧档 mode=off 不得把 main 的 signal 抹成 off（此前 mode 先判会丢）。
      expect(after?.modes).toEqual({ main: "signal", pet: "signal" });
    } finally {
      await rm(root, { recursive: true, force: true }).catch(() => {});
    }
  });
});
