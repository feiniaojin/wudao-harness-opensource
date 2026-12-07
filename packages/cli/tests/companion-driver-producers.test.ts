// Plan6 T4 —— driver/TUI 通道生产者接线确定性验收（docs/superpowers/plans/
// 2026-11-18-companion-surface-plan.md Task 4）。
// 桌面是主产品形态：desktop 走 driver 路径（session-engine 的 mission controller /
// agent-driver 的 rewind），此前三生产者只在 repl.ts 装配——driver 形态零 companion 数据。
// 本文件验收共享生产者面（companion-producer.ts）在 **driver 语境** 的行为：
//   · mission —— createMissionController 的 onAffectOutcome 观察缝接共享生产者
//     （session-engine.ts 装配同形）→ affect 行 + drive 行（任务完成→esteem +0.3）；
//   · off 门 —— driver 无 runtime 实例：门退化为读 settings.json 的 mode 字段
//     （T1 settings 面；缺档=出厂 → off，零落零痕迹方向 fail-safe）；
//   · rewind —— applyRewind 的 onReverted 观察缝接共享生产者（agent-driver.ts
//     装配同形）→ action-reverted 行（domain=工作区名截 40）；
//   · 纠正 —— driver 会话 dispose 等价点（session-engine close 的
//     captureAtSessionEnd 同一消息面）→ memory-refiner 行。
// 生产者方法返回**永不 reject** 的完成 promise（fire-and-forget 姿态由调用方保
// 持——回执路径绝不等待）；测试经 mission 观察缝包装捕获 promise 收口断言。
// 时钟字面量注入；夹具只写 tmpdir（never-delete 红线）；mission 门 runner 全注入
// （零真实 shell，m81-mission.test.ts / companion-affect-producers.test.ts 同款）。
import { readBrainSrc } from "./brain-src.js";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileHistory, type AgentMessage } from "@wudao-org/core";
import {
  createMissionController,
  type MissionState,
  type MissionStoreHandle,
} from "../src/mission.js";
import { applyRewind } from "../src/rewind.js";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { createDriverCompanionProducers } from "@wudao-org/companion-wiring/producer";
import { createCompanionRuntime } from "@wudao-org/companion-wiring/runtime";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "p6t4-driver-producers-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const AT = 1_760_200_000_000;

// 钉死的 sourceId 口径字面量（companion-affect-producers.test.ts 同款纪律：hash
// 算法若变 sourceId 全体漂移 → 跨版本幂等破裂，测试必须叫）。
const CORR_LESSON = "先跑测试再提交";
const CORR_SOURCE_ID = "affect-corr-e743d071";
const REV_A_SOURCE_ID = "affect-rev-e3bf6dfa"; // hashString("a.txt")
const REV_B_SOURCE_ID = "affect-rev-e4821ce3"; // hashString("b.txt")

/** 写 driver 门真源：`.wudao/companion/settings.json` 的 mode 字段（T1 settings 面）。 */
async function writeMode(mode: string): Promise<void> {
  await mkdir(join(root, ".wudao", "companion"), { recursive: true });
  await writeFile(join(root, ".wudao", "companion", "settings.json"), JSON.stringify({ mode }), "utf8");
}

/** mission 夹具（m81 形）：计数门 runner（首跑红、队列尽→绿）+ 内存 store 句柄。 */
function missionFixture() {
  const gateResults = [{ code: 1, output: "boom" }, { code: 0, output: "" }];
  const runGateCommand = async () =>
    gateResults.length > 0 ? gateResults.shift()! : { code: 0, output: "" };
  let persisted: MissionState | null = null;
  const handle: MissionStoreHandle = {
    get mission() {
      return persisted;
    },
    save: async (next) => {
      persisted = next;
    },
  };
  return { runGateCommand, store: handle };
}

describe("Plan6 T4 — driver 通道生产者（settings 门；mission/rewind/纠正三缝）", () => {
  it("mission 门红→转绿（settings mode=signal）→ affect 两行 + drive 行落盘（任务完成→esteem +0.3）", async () => {
    await writeMode("signal");
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    const store = createCompanionStore(root);
    const pending: Promise<void>[] = []; // 共享生产者完成面收口（fire-and-forget 的观察窗）
    const { runGateCommand, store: handle } = missionFixture();
    // session-engine.ts 装配同形：观察缝直通共享生产者（本处仅包一层收口）。
    const controller = await createMissionController({
      workspaceRoot: root,
      notify: () => {},
      runGateCommand,
      store: handle,
      onAffectOutcome: (event) => {
        pending.push(producers.onMissionAffectOutcome(event));
      },
    });
    await controller.start("修好 456 号报障的黑框");
    const missionId = controller.snapshot()!.id;
    expect((await controller.plan([{ title: "复现并修", gate: "npm test" }])).ok).toBe(true);
    expect((await controller.nextReady()).task?.id).toBe("t1"); // m81 形：plan 后认领成 doing

    expect((await controller.complete("t1", "")).ok).toBe(false); // 门红 → gate-red
    expect((await controller.complete("t1", "已修")).ok).toBe(true); // 转绿 → task-complete
    await Promise.all(pending);

    const rows = await store.events.list();
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      sourceId: `affect-mission-${missionId}-gate-red`,
      kind: "affect",
      payload: {
        affectKind: "gate-red",
        evidenceRef: `mission:${missionId}`,
        domain: "修好 456 号报障的黑框",
        atMs: AT,
        missionId,
        outcome: "gate-red",
        lane: "main",
      },
      atMs: AT,
    });
    expect(rows[1]).toEqual({
      sourceId: `affect-mission-${missionId}-task-complete`,
      kind: "affect",
      payload: {
        affectKind: "task-complete",
        evidenceRef: `mission:${missionId}`,
        domain: "修好 456 号报障的黑框",
        atMs: AT,
        missionId,
        outcome: "task-complete",
        lane: "main",
      },
      atMs: AT,
    });
    // drive 行（Plan5 T4 生产点随 T1 缝同转）：任务完成 → esteem +0.3。
    expect(rows[2]).toEqual({
      sourceId: `drive-mission-${missionId}-task-complete`,
      kind: "drive",
      payload: { drive: "esteem", delta: 0.3, evidenceRef: `mission:${missionId}`, lane: "main" },
      atMs: AT,
    });
  });

  it("settings mode=off → mission 全程零落（观察缝照发，门拦摄取——off=完全静默）", async () => {
    await writeMode("off");
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    const store = createCompanionStore(root);
    const pending: Promise<void>[] = [];
    const { runGateCommand, store: handle } = missionFixture();
    const controller = await createMissionController({
      workspaceRoot: root,
      notify: () => {},
      runGateCommand,
      store: handle,
      onAffectOutcome: (event) => {
        pending.push(producers.onMissionAffectOutcome(event));
      },
    });
    await controller.start("收编散装脚本");
    expect((await controller.plan([{ title: "复现并修", gate: "npm test" }])).ok).toBe(true);
    expect((await controller.nextReady()).task?.id).toBe("t1"); // m81 形：plan 后认领成 doing
    expect((await controller.complete("t1", "")).ok).toBe(false); // 观察（含 off 门内读）照跑
    expect((await controller.complete("t1", "已修")).ok).toBe(true);
    await Promise.all(pending);
    expect(await store.events.list()).toEqual([]); // 零行零 IO（门在生产者侧）
  });

  it("缺 settings 档（出厂）→ 模块默认运行照落（Plan8：pet 缺省 signal——记录≠激活）；两道全 off 才零落", async () => {
    // Plan8 T1 拍板：模块总开关 = 任一车道非 off；缺档车道缺省 pet=signal——事件
    // 记录层开箱即运行（主车道会话仍零注入：接入位 lanes.main 缺省 false）。
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    const store = createCompanionStore(root);
    const { store: handle } = missionFixture();
    const pending: Promise<void>[] = [];
    const controller = await createMissionController({
      workspaceRoot: root,
      notify: () => {},
      runGateCommand: async () => ({ code: 0, output: "" }), // 单次完成即绿（门结果非本例断言面）
      store: handle,
      onAffectOutcome: (event) => {
        pending.push(producers.onMissionAffectOutcome(event));
      },
    });
    await controller.start("首次出厂使命");
    await controller.plan([{ title: "复现并修", gate: "npm test" }]);
    expect((await controller.nextReady()).task?.id).toBe("t1"); // m81 形：plan 后认领成 doing
    expect((await controller.complete("t1", "已修")).ok).toBe(true);
    await Promise.all(pending);
    expect((await store.events.list()).length).toBeGreaterThan(0); // 缺档 ≠ 静默
    // 对照：两道全 off（新形状显式全关）→ 零落（完全静默只在显式全关时）。
    const offRoot = join(root, "both-off");
    await mkdir(join(offRoot, ".wudao", "companion"), { recursive: true });
    await writeFile(
      join(offRoot, ".wudao", "companion", "settings.json"),
      JSON.stringify({ modes: { main: "off", pet: "off" } }),
      "utf8",
    );
    const offProducers = createDriverCompanionProducers(offRoot, { now: () => AT });
    await offProducers.onSessionCorrections([{ role: "user", content: `记住：${CORR_LESSON}` }]);
    expect(await createCompanionStore(offRoot).events.list()).toEqual([]);
  });

  it("回退（settings mode=signal）→ 每个去重文件各一行 action-reverted（domain=工作区名）", async () => {
    await writeMode("signal");
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    // rewind.test.ts 同款夹具：两文件三步记录，rewindTo(1) 全量回退（b→a 首现序）。
    const a = join(root, "a.txt");
    const b = join(root, "b.txt");
    await writeFile(a, "a-v1\n", "utf8");
    const h = createFileHistory(join(root, ".wudao", "history", "s1"));
    await h.record(a, true, "a-v1\n", 1, "write_file");
    await writeFile(a, "a-v2\n", "utf8");
    await h.record(a, true, "a-v2\n", 2, "write_file");
    await h.record(b, false, undefined, 0, "write_file");
    await writeFile(b, "b-v1\n", "utf8");

    // agent-driver.ts rewindTo 装配同形：观察缝直通共享生产者（companion-
    // affect-producers.test.ts 同款 pending 收口——applyRewind 对观察者
    // fire-and-forget，断言前 await 完成面）。
    const pending: Promise<void>[] = [];
    const { summary } = await applyRewind(h, 1, {
      workspaceRoot: root,
      onReverted: (fileRef) => {
        pending.push(producers.onFileReverted(fileRef));
      },
    });
    expect(summary).toContain("第 1 步");
    await Promise.all(pending);

    const store = createCompanionStore(root);
    const rows = await store.events.list();
    // Plan8 T1 注：两观察缝 fire-and-forget 并发摄取（appendJsonlOnce 跨调用不串行
    // ——生产者契约只保"每个去重文件各一行"，不保行序；排序断言消时序面）。
    expect(rows.map((e) => e.sourceId).sort()).toEqual([REV_A_SOURCE_ID, REV_B_SOURCE_ID]);
    const byId = new Map(rows.map((e) => [e.sourceId, e]));
    expect(byId.get(REV_B_SOURCE_ID)).toEqual({
      sourceId: REV_B_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "action-reverted",
        evidenceRef: "b.txt",
        domain: basename(root), // 工作区名截 40（tmpdir 名远短于帽——原样）
        atMs: AT,
        fileRef: "b.txt",
        lane: "main",
      },
      atMs: AT,
    });
    expect(byId.get(REV_A_SOURCE_ID)?.payload).toMatchObject({ affectKind: "action-reverted", fileRef: "a.txt" });
  });

  it("会话终了纠正（settings mode=signal）→ memory-refiner 行落；off → 零落", async () => {
    await writeMode("signal");
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    const messages: readonly AgentMessage[] = [
      { role: "assistant", content: "已删过时文档" }, // 非 user → 不进扫描
      { role: "user", content: "帮我写个脚本" }, // 无标记 → 非纠正
      { role: "user", content: `记住：${CORR_LESSON}` }, // 祈使式标记 → 候选
    ];
    await producers.onSessionCorrections(messages);

    const store = createCompanionStore(root);
    const rows = await store.events.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      sourceId: CORR_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "user-correction",
        evidenceRef: "memory-refiner",
        domain: basename(root),
        atMs: AT,
        source: "memory-refiner",
        text60: CORR_LESSON,
        lane: "main",
      },
      atMs: AT,
    });

    // off 门：同消息零落（首条幸存幂等口径下若门失效会落第二行同键——此处零新行）。
    await writeMode("off");
    await producers.onSessionCorrections(messages);
    expect(await store.events.list()).toHaveLength(1);
  });

  it("无工作区根 → 全 no-op（零落零异常——driver 无根会话的安全退化）", async () => {
    const producers = createDriverCompanionProducers(undefined, { now: () => AT });
    await expect(
      producers.onSessionCorrections([{ role: "user", content: `记住：${CORR_LESSON}` }]),
    ).resolves.toBeUndefined();
    await expect(producers.onFileReverted("a.txt")).resolves.toBeUndefined();
    await expect(
      producers.onMissionAffectOutcome({ missionId: "m1", outcome: "task-complete", domain: "d" }),
    ).resolves.toBeUndefined();
  });
});

describe("Plan8 T4 — 生产者车道归因（事件行 lane 字段落行；缺省 main 读兼容）", () => {
  it("mission：lane:\"pet\" → affect 行 + drive 行均落 lane=\"pet\"；缺省构造 → lane=\"main\"（旧调用面读兼容）", async () => {
    // pet 车道（ui.ts pet 装配经 session-engine，sessionId="pet" → laneOfSessionId
    // 推 "pet"；此处直传 lane 等价验证生产者透传面）。
    const petRoot = join(root, "pet-lane");
    const petProducers = createDriverCompanionProducers(petRoot, { now: () => AT, lane: "pet" });
    await petProducers.onMissionAffectOutcome({ missionId: "pm-1", outcome: "task-complete", domain: "精灵修卡" });
    const petRows = await createCompanionStore(petRoot).events.list();
    expect(petRows).toHaveLength(2); // affect 行 + drive 行
    expect(petRows[0]).toMatchObject({ kind: "affect", payload: { affectKind: "task-complete", lane: "pet" } });
    expect(petRows[1]).toMatchObject({ kind: "drive", payload: { drive: "esteem", delta: 0.3, lane: "pet" } });

    // 缺省（repl 主窗车道——构造不传 lane）→ lane="main"。
    const mainRoot = join(root, "main-lane");
    const mainProducers = createDriverCompanionProducers(mainRoot, { now: () => AT });
    await mainProducers.onMissionAffectOutcome({ missionId: "mm-1", outcome: "task-complete", domain: "主窗任务" });
    const mainRows = await createCompanionStore(mainRoot).events.list();
    expect(mainRows).toHaveLength(2);
    expect(mainRows.map((r) => (r.payload as { lane?: string }).lane)).toEqual(["main", "main"]);
  });

  it("rewind：lane:\"pet\" → action-reverted 行 lane=\"pet\"；纠正缺省 → memory-refiner 行 lane=\"main\"", async () => {
    const petRoot = join(root, "pet-rewind");
    const petProducers = createDriverCompanionProducers(petRoot, { now: () => AT, lane: "pet" });
    await petProducers.onFileReverted("pet-card.json");
    const rows = await createCompanionStore(petRoot).events.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "affect",
      payload: { affectKind: "action-reverted", fileRef: "pet-card.json", lane: "pet" },
    });

    const mainRoot = join(root, "main-corr");
    const mainProducers = createDriverCompanionProducers(mainRoot, { now: () => AT });
    await mainProducers.onSessionCorrections([{ role: "user", content: `记住：${CORR_LESSON}` }]);
    const corrRows = await createCompanionStore(mainRoot).events.list();
    expect(corrRows).toHaveLength(1);
    expect(corrRows[0]).toMatchObject({ payload: { affectKind: "user-correction", source: "memory-refiner", lane: "main" } });
  });

  it("laneOfSessionId：sessionId=\"pet\" → pet 道；其余（含缺省/主窗随机 id）→ main 道", async () => {
    const { laneOfSessionId } = await import("@wudao-org/companion-wiring/producer");
    expect(laneOfSessionId("pet")).toBe("pet");
    expect(laneOfSessionId("wudao-xyz")).toBe("main");
    expect(laneOfSessionId(undefined)).toBe("main");
  });

  it("lanes.main=false：主车道生产者仍记录（模块默认运行——记录≠激活），但主车道会话零注入（modes.main=off → runtime off 早退零 beat）", async () => {
    await mkdir(join(root, ".wudao", "companion"), { recursive: true });
    await writeFile(
      join(root, ".wudao", "companion", "settings.json"),
      JSON.stringify({ modes: { main: "off", pet: "signal" }, lanes: { pet: true, main: false } }),
      "utf8",
    );
    // 记录层：模块总开关 = 任一车道非 off（pet=signal）→ 主车道事件照记（lane=main）。
    const producers = createDriverCompanionProducers(root, { now: () => AT });
    await producers.onMissionAffectOutcome({ missionId: "lm-1", outcome: "task-complete", domain: "d" });
    const rows = await createCompanionStore(root).events.list();
    expect(rows.length).toBeGreaterThan(0); // 仍记录（模块默认运行）
    expect(rows.every((r) => (r.payload as { lane?: string }).lane === "main")).toBe(true);

    // 会话层零注入：主车道 runtime（同 dir、lane:"main"）在强停滞信号下 off 早退——
    // 零 beat 零注入（接入位 lanes.main=false 的运行时等价面：mode.main off）。
    const mainRuntime = createCompanionRuntime({
      rootDir: root,
      now: () => AT,
      ownerId: "t4-main-pure",
      lane: "main",
      readSignals: (_nowMs: number) => ({
        nowMs: AT,
        mission: { active: true, oldestTodoSinceMs: AT - 4 * 86_400_000 },
        goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
      }),
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    const t = await mainRuntime.tick();
    expect(t).toMatchObject({ acted: false, reason: "off", injectionQueued: false });
    expect(mainRuntime.takeInjection()).toBeUndefined();
  });
});

describe("Plan6 T4 — driver/repl 装配源码钉（companion-lane 范式：双层覆盖纪律）", () => {
  const srcOf = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("session-engine：mission 接线 onAffectOutcome → 共享生产者（lane 归因：sessionId 推导）；close 纠正面接线", () => {
    const src = srcOf("../../engine/src/driver/session.ts");
    expect(src).toContain("createDriverCompanionProducers(workspaceRoot, {");
    expect(src).toContain("lane: companionPort().laneOfSessionId(sessionId)"); // P4 迁包：companion 面经 CompanionPort（缝 6）
    expect(src).toContain("onAffectOutcome: driverCompanionProducers.onMissionAffectOutcome");
    expect(src).toContain("driverCompanionProducers.onSessionCorrections(");
  });

  it("driver（P3 后在 driver/persistence.ts）：rewindTo 的 applyRewind 接 onReverted → 共享生产者（lane 归因：driver sessionId 推导）", () => {
    // 内核架构弧 P3 T3.3：rewind 族外提 agent-driver.ts → driver/persistence.ts
    // （纯搬家；闭包变量改经 core.* 显式寻址——钉串同步跟随）。
    const src = srcOf("../../engine/src/driver/persistence.ts");
    expect(src).toContain("createDriverCompanionProducers(core.o.workspaceRoot, {");
    expect(src).toContain("lane: companionPort().laneOfSessionId(core.sessionId)"); // P4 迁包：同上
    expect(src).toContain("onReverted: rewindProducers.onFileReverted");
  });

  it("repl：三缝改走共享生产者（runtime 内存门——isModuleOff 闭包 = 模块总开关取反）", () => {
    const src = srcOf("../src/repl.ts");
    expect(src).toContain("const companionProducers = createCompanionProducers({");
    expect(src).toContain("isModuleOff: () => !companionRuntime.isAnyLaneActive()");
    expect(src).toContain("missionAffectSink = (event) => {");
    expect(src).toContain("companionProducers.onMissionAffectOutcome(event)");
    expect(src).toContain("onReverted: companionProducers.onFileReverted");
    expect(src).toContain("companionProducers.onSessionCorrections(state.messages)");
  });

  it("共享生产者模块：settings 门（车道解析——任一车道非 off 即活）+ 永不 reject 面", () => {
    const src = readBrainSrc("companion-producer.ts");
    expect(src).toContain("readCompanionSettings(companionDirOf(workspaceRoot))");
    expect(src).toContain("resolveLaneConfig(");
    expect(src).toContain("modes.main === \"off\" && modes.pet === \"off\"");
    expect(src).toContain("catch");
  });
});
