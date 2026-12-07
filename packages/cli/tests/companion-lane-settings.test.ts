// M-Companion Plan8 T1 —— settings 车道扩展 + mode 拆分确定性验收
// （docs/superpowers/plans/2026-11-18-companion-lanes-plan.md Task 1）。
// 活体系统是单独模块、启动即默认运行；接入与否按车道独立选择——小精灵车道（pet）
// 默认接入陪伴（signal），主窗口车道（main）默认纯净（off）。本文件验收：
//   · settings 形状 v2 —— 缺省（modes={main:off,pet:signal} / lanes={pet:true,main:false}）、
//     旧 mode 单值档读兼容（两车道同值）、首次写入落新形状（迁移）；
//   · runtime 双 mode —— getMode(lane)/setMode(lane,mode) 双道独立、单参面 = 本车道
//     别名（repl 现有调用不破）、模块总开关 = 任一车道非 off（isAnyLaneActive）；
//   · /pulse 命令族车道化 —— 解析全分支（bare on/off/always + main on|off|signal +
//     pet on|off|signal|always）与回执（用户语：小精灵/主窗口，不写实现术语）；
//   · 生产者门 or 语义 —— driver 路径读 settings 任一车道非 off 即活（缺档=模块默认
//     运行；两道全 off 才静默）。Plan8.9：quiet 字段整个退役（读时忽略、写时丢弃）。
// 时钟字面量注入；夹具只写 tmpdir（never-delete 红线）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import {
  createCompanionRuntime,
  readCompanionSettings,
  resolveLaneConfig,
  writeCompanionMode,
  type CompanionRuntime,
} from "@wudao-org/companion-wiring/runtime";
import { parsePulseCommand, runPulseCommand } from "../src/commands/pulse.js";
import { createDriverCompanionProducers } from "@wudao-org/companion-wiring/producer";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "p8t1-lane-settings-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, retryDelay: 10, maxRetries: 10 }).catch(() => {});
});

const companionDir = (r: string): string => join(r, ".wudao", "companion");
const settingsPath = (r: string): string => join(companionDir(r), "settings.json");

async function writeSettings(r: string, content: unknown): Promise<void> {
  await mkdir(companionDir(r), { recursive: true });
  await writeFile(settingsPath(r), JSON.stringify(content), "utf8");
}

async function readJsonFile<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** 信号桩：any=true → mission 停滞信号（首 tick 即有 beat 资格）。 */
function signals(any: boolean) {
  return (nowMs: number) => ({
    nowMs,
    mission: { active: any, oldestTodoSinceMs: any ? nowMs - 4 * 86_400_000 : null },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  });
}

function makeRuntime(r: string, lane?: "main" | "pet"): CompanionRuntime {
  return createCompanionRuntime({
    rootDir: r,
    now: () => 1_760_200_000_000,
    ownerId: "owner-A",
    readSignals: signals(true),
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => false,
    ...(lane !== undefined ? { lane } : {}),
  });
}

// ---------------------------------------------------------------------------
// settings 形状 v2 —— 缺省 / 读兼容 / 首写迁移
// ---------------------------------------------------------------------------
describe("Plan8 T1 — settings v2 缺省与读兼容", () => {
  it("缺档/空档 → 缺省：modes={main:off,pet:always}、lanes={pet:true,main:false}（小精灵开箱即主动在场、主窗纯净）", () => {
    expect(resolveLaneConfig(null)).toEqual({
      modes: { main: "off", pet: "always" },
      lanes: { pet: true, main: false },
    });
    expect(resolveLaneConfig({})).toEqual(resolveLaneConfig(null));
  });

  it("旧 mode 单值档 → 读为两车道同值（load-time 读兼容，不写盘）", () => {
    expect(resolveLaneConfig({ mode: "signal" })).toEqual({
      modes: { main: "signal", pet: "signal" },
      lanes: { pet: true, main: false },
    });
    expect(resolveLaneConfig({ mode: "always" }).modes).toEqual({ main: "always", pet: "always" });
    // 值域外旧值 → fail-safe off（绝不猜活）
    expect(resolveLaneConfig({ mode: "bogus" }).modes).toEqual({ main: "off", pet: "off" });
  });

  it("新形状逐道读：modes 只给一道 → 另一道走缺省；lanes 部分给 → 缺省位补齐", () => {
    expect(resolveLaneConfig({ modes: { pet: "always" } }).modes).toEqual({ main: "off", pet: "always" });
    expect(resolveLaneConfig({ modes: { main: "signal" } }).modes).toEqual({ main: "signal", pet: "always" });
    expect(resolveLaneConfig({ lanes: { main: true } }).lanes).toEqual({ pet: true, main: true });
    expect(resolveLaneConfig({ lanes: { pet: false } }).lanes).toEqual({ pet: false, main: false });
  });

  it("新形状压过旧单值：modes 在场时 legacy mode 不再参与该道", () => {
    expect(resolveLaneConfig({ mode: "always", modes: { pet: "off" } }).modes).toEqual({ main: "off", pet: "off" });
  });

  it("readCompanionSettings 防御解析：坏 modes/lanes 字段收窄、好字段保留", async () => {
    await writeSettings(root, {
      modes: { main: "signal", pet: 42 },
      lanes: { pet: "yes", main: false },
      quietStart: "23:00", // Plan8.9：退役字段读时忽略
      quietEnd: "08:00",
    });
    expect(await readCompanionSettings(companionDir(root))).toEqual({
      modes: { main: "signal" },
      lanes: { main: false },
    });
  });
});

describe("Plan8 T1 — 首次写入落新形状（迁移）", () => {
  it("旧 mode 档上 writeCompanionMode → modes 两道同值起点 + 改目标道，legacy mode 字段退役", async () => {
    await writeSettings(root, { mode: "signal", quietStart: "23:00", quietEnd: "08:00" });
    const next = await writeCompanionMode(companionDir(root), "pet", "off");
    expect(next.mode).toBeUndefined(); // 新形状不再携带 legacy 字段
    expect(next.modes).toEqual({ main: "signal", pet: "off" });
    // Plan8.9：退役的 quiet 字段不再被写路径保留（读时忽略、写时丢弃）。
    expect(await readJsonFile(settingsPath(root))).toEqual({
      modes: { main: "signal", pet: "off" },
    });
  });

  it("稀疏保留：只写过一道的档不把另一道缺省物化进文件（缺省活在读面）", async () => {
    await writeSettings(root, {});
    await writeCompanionMode(companionDir(root), "pet", "always");
    expect(await readJsonFile(settingsPath(root))).toEqual({ modes: { pet: "always" } });
    // 再改 main 道：pet 已写的值保留（RMW 不丢）
    await writeCompanionMode(companionDir(root), "main", "signal");
    expect(await readJsonFile<{ modes: { main?: string; pet?: string } }>(settingsPath(root))).toEqual({
      modes: { main: "signal", pet: "always" },
    });
  });

  it("lanes 字段在 mode 写路径原样保留", async () => {
    await writeSettings(root, { modes: { pet: "signal" }, lanes: { pet: false, main: true } });
    await writeCompanionMode(companionDir(root), "main", "signal");
    expect(await readJsonFile(settingsPath(root))).toEqual({
      modes: { pet: "signal", main: "signal" },
      lanes: { pet: false, main: true },
    });
  });

});

// ---------------------------------------------------------------------------
// runtime 双 mode —— 双道独立 / 单参别名 / 模块总开关
// ---------------------------------------------------------------------------
describe("Plan8 T1 — runtime 双 mode", () => {
  it("缺档出厂：main=off（主窗纯净）、pet=always（小精灵主动在场）——单参 getMode()/setMode() 是 main 道别名", async () => {
    const rt = makeRuntime(root);
    await rt.snapshot(); // 载入收口
    expect(rt.getMode("main")).toBe("off");
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode()).toBe("off"); // 单参面 = main 别名（repl 现有调用不破）
    expect(rt.isAnyLaneActive()).toBe(true); // pet 非 off → 模块总开关开
  });

  it("双道独立切换 + 落盘往返（重启载入各就各位）", async () => {
    const rt = makeRuntime(root);
    await rt.setMode("pet", "always");
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode("main")).toBe("off"); // pet 拍板不动 main
    await rt.setMode("main", "signal");
    expect(rt.getMode("main")).toBe("signal");
    const reboot = makeRuntime(root);
    await reboot.snapshot();
    expect(reboot.getMode("pet")).toBe("always");
    expect(reboot.getMode("main")).toBe("signal");
  });

  it("单参 setMode(signal) = main 道别名（companion-byte-equality/yield 既有测试面）", async () => {
    const rt = makeRuntime(root);
    await rt.setMode("signal");
    expect(rt.getMode("main")).toBe("signal");
    expect(rt.getMode("pet")).toBe("always"); // 出厂缺省 pet=always 未被单参拍板改写
  });

  it("模块总开关 = 任一车道非 off；两道全 off → false", async () => {
    const rt = makeRuntime(root);
    await rt.snapshot();
    expect(rt.isAnyLaneActive()).toBe(true); // 缺省 pet=signal
    await rt.setMode("pet", "off");
    expect(rt.isAnyLaneActive()).toBe(false); // main 出厂 off + pet 已关 → 全静默
    await rt.setMode("main", "signal");
    expect(rt.isAnyLaneActive()).toBe(true); // 任一非 off 即活
  });

  it("runtime 档位门按自身车道：lane=pet 的 runtime 缺档即 signal 可 beat；main 道 runtime 同档 off 早退", async () => {
    const pet = makeRuntime(root, "pet");
    const r = await pet.tick();
    expect(r.reason).toBe("beat"); // pet 缺省 signal——小精灵开箱即陪伴
    const mainRoot = join(root, "main-ws");
    const main = makeRuntime(mainRoot, "main");
    const r2 = await main.tick();
    expect(r2.reason).toBe("off"); // main 缺省 off——主窗纯净（零痕迹早退）
  });

  it("snapshot 增两车道读出：laneModes/laneEnabled 全字段", async () => {
    await writeSettings(root, { modes: { main: "signal", pet: "always" }, lanes: { pet: false, main: true } });
    const rt = makeRuntime(root);
    const snap = await rt.snapshot();
    expect(snap.laneModes).toEqual({ main: "signal", pet: "always" });
    expect(snap.laneEnabled).toEqual({ pet: false, main: true });
    expect(snap.mode).toBe("signal"); // 兼容字段 = 自身车道（缺省 main）
  });
});

// ---------------------------------------------------------------------------
// /pulse 命令族车道化 —— 解析全分支 + 回执
// ---------------------------------------------------------------------------
describe("Plan8 T1 — /pulse 解析（车道分支）", () => {
  it("bare 动词：on → pet always（活跃，Plan8.9）；signal → pet signal（克制）；off → 两道全 off", () => {
    expect(parsePulseCommand("")).toEqual({ kind: "status" });
    expect(parsePulseCommand("on")).toEqual({ kind: "always" });
    expect(parsePulseCommand("SIGNAL")).toEqual({ kind: "signal" });
    expect(parsePulseCommand("always")).toEqual({ kind: "always" });
    expect(parsePulseCommand("off")).toEqual({ kind: "off" });
  });

  it("main 道动词：on|signal|off 三档（无 always——任务窗口克制）", () => {
    expect(parsePulseCommand("main on")).toEqual({ kind: "lane", lane: "main", mode: "signal" });
    expect(parsePulseCommand("MAIN SIGNAL")).toEqual({ kind: "lane", lane: "main", mode: "signal" });
    expect(parsePulseCommand("main off")).toEqual({ kind: "lane", lane: "main", mode: "off" });
    expect(parsePulseCommand("main always").kind).toBe("usage"); // 主窗口不提供 always
    expect(parsePulseCommand("main").kind).toBe("usage"); // 缺档位
    expect(parsePulseCommand("main bogus").kind).toBe("usage");
  });

  it("pet 道动词：on|signal|off|always 四档（大小写容忍）", () => {
    expect(parsePulseCommand("pet on")).toEqual({ kind: "lane", lane: "pet", mode: "signal" });
    expect(parsePulseCommand("pet signal")).toEqual({ kind: "lane", lane: "pet", mode: "signal" });
    expect(parsePulseCommand("PET OFF")).toEqual({ kind: "lane", lane: "pet", mode: "off" });
    expect(parsePulseCommand("pet always")).toEqual({ kind: "lane", lane: "pet", mode: "always" });
    expect(parsePulseCommand("pet").kind).toBe("usage");
    expect(parsePulseCommand("pet bogus").kind).toBe("usage");
    expect(parsePulseCommand("pet signal now").kind).toBe("usage"); // 尾随杂字拒
  });

  it("用法回执含车道语法；未知动词走 usage", () => {
    const u = parsePulseCommand("frobnicate");
    expect(u.kind).toBe("usage");
    if (u.kind === "usage") {
      expect(u.message).toContain("/pulse main");
      expect(u.message).toContain("/pulse pet");
    }
  });
});

describe("Plan8 T1 — /pulse 回执与落盘（用户语）", () => {
  it("/pulse on → pet=always、main 不动（回执点名小精灵开启陪伴（默认车道）+ 主窗纯净）", async () => {
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "on" });
    expect(text).toContain("小精灵开启陪伴（默认车道）");
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode("main")).toBe("off");
    expect(await readJsonFile<{ modes?: { pet?: string } }>(settingsPath(root))).toEqual({
      modes: { pet: "always" },
    });
  });

  it("/pulse off → 两道全 off（回执明示全部静默）", async () => {
    await writeSettings(root, { modes: { main: "signal", pet: "signal" } });
    const rt = makeRuntime(root);
    await rt.snapshot();
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "off" });
    expect(text).toContain("完全静默");
    expect(rt.getMode("main")).toBe("off");
    expect(rt.getMode("pet")).toBe("off");
    expect(rt.isAnyLaneActive()).toBe(false);
    expect(await readJsonFile<{ modes?: { main?: string; pet?: string } }>(settingsPath(root))).toEqual({
      modes: { main: "off", pet: "off" },
    });
  });

  it("/pulse main on → 只动 main 道（回执用户语）；/pulse main off → 主窗纯净", async () => {
    const rt = makeRuntime(root);
    const on = await runPulseCommand({ runtime: rt, rootDir: root, args: "main on" });
    expect(rt.getMode("main")).toBe("signal");
    expect(rt.getMode("pet")).toBe("always"); // pet 缺省未动
    expect(on).toContain("主窗口");
    const off = await runPulseCommand({ runtime: rt, rootDir: root, args: "main off" });
    expect(rt.getMode("main")).toBe("off");
    expect(rt.getMode("pet")).toBe("always");
    expect(off).toContain("主窗口");
    expect(off).toContain("纯净");
  });

  it("/pulse pet off → 只动 pet 道（回执明示主窗口不受影响）", async () => {
    await writeSettings(root, { modes: { main: "signal" } });
    const rt = makeRuntime(root);
    await rt.snapshot();
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "pet off" });
    expect(rt.getMode("pet")).toBe("off");
    expect(rt.getMode("main")).toBe("signal");
    expect(text).toContain("主窗口");
  });

  it("/pulse always → pet=always（默认车道）", async () => {
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "always" });
    expect(rt.getMode("pet")).toBe("always");
    expect(rt.getMode("main")).toBe("off");
    expect(text).toContain("小精灵开启陪伴"); // 用户面不出现档位名（文案红线）
  });

  it("状态卡两车道行：小精灵 mode+接入、主窗口 mode+纯净", async () => {
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "" });
    expect(text).toContain("小精灵");
    expect(text).toContain("已接入"); // lanes.pet 缺省 true
    expect(text).toContain("主窗口");
    expect(text).toContain("纯净"); // lanes.main 缺省 false
  });

  it("Plan8.9 —— /pulse quiet：人话拒答 + 零写盘（不动既有档）", async () => {
    await writeSettings(root, { modes: { pet: "signal" } });
    const rt = makeRuntime(root);
    const text = await runPulseCommand({ runtime: rt, rootDir: root, args: "quiet 22:00-07:00" });
    expect(text).toContain("安静时段");
    expect(text).toContain("不会按钟点睡觉");
    const saved = await readJsonFile<{ modes?: { pet?: string } }>(settingsPath(root));
    expect(saved).toEqual({ modes: { pet: "signal" } }); // 原样保留
  });
});

// ---------------------------------------------------------------------------
// 生产者门 or 语义（driver 路径读 settings；模块总开关 = 任一车道非 off）
// ---------------------------------------------------------------------------
describe("Plan8 T1 — 生产者门 or 语义（模块默认运行）", () => {
  /** mission 门红→绿的最小观察缝（companion-driver-producers 同形，收口断言行数）。 */
  async function missionRowsAfterGate(r: string): Promise<number> {
    const producers = createDriverCompanionProducers(r, { now: () => 1_760_200_000_000 });
    await producers.onMissionAffectOutcome({
      missionId: "m1",
      outcome: "task-complete",
      domain: "demo",
    });
    const store = createCompanionStore(r);
    const rows = await store.events.list(["affect"]);
    return rows.length;
  }

  it("缺档（出厂）→ 模块默认运行：pet 缺省 signal → 生产者照落（记录≠激活）", async () => {
    expect(await missionRowsAfterGate(root)).toBeGreaterThan(0);
  });

  it("两道全 off（新形状）→ 零落；旧单值 off 档同款零落（读兼容）", async () => {
    await writeSettings(root, { modes: { main: "off", pet: "off" } });
    expect(await missionRowsAfterGate(root)).toBe(0);
    const legacyRoot = join(root, "legacy");
    await writeSettings(legacyRoot, { mode: "off" });
    expect(await missionRowsAfterGate(legacyRoot)).toBe(0);
  });

  it("任一车道非 off 即活：pet-only signal / main-only always / 旧单值 signal", async () => {
    const petOnly = join(root, "pet-only");
    await writeSettings(petOnly, { modes: { pet: "signal" } });
    expect(await missionRowsAfterGate(petOnly)).toBeGreaterThan(0);
    const mainOnly = join(root, "main-only");
    await writeSettings(mainOnly, { modes: { main: "always" } });
    expect(await missionRowsAfterGate(mainOnly)).toBeGreaterThan(0);
    const legacyRoot = join(root, "legacy-on");
    await writeSettings(legacyRoot, { mode: "signal" });
    expect(await missionRowsAfterGate(legacyRoot)).toBeGreaterThan(0);
  });
});
