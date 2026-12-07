// M-Drive Plan5 T1 —— affect 生产者接线确定性验收（docs/superpowers/plans/
// 2026-11-17-companion-drives-plan.md Task 1）。
// 三生产者端到端（真缝最小面，沿 companion 套件注入范式）：
//   · mission —— createMissionController 的 onAffectOutcome 观察缝（gate 红/任务
//     完成/弃四结局，domain=objective 截 40）→ ingestMissionOutcome → events 行；
//   · 纠正 —— correctionsFromMessages（M-Memory 提炼器同一 extractLessonCandidates
//     口径 + 截 60）→ ingestCorrection（source="memory-refiner"）；
//   · 回退 —— applyRewind 的 onReverted 观察缝（每去重文件一次）→ ingestRevertedAction。
// off 门在生产者侧（repl 装配处）——本文件以 mission 缝的开关镜像验证「观察照发、
// 摄取被门拦」，并以 companion-lane 范式的 repl.ts 源码钉覆盖三处装配接线
// （REPL 装配本体依赖完整装配，双层覆盖纪律同 T6/T7）。
// 时钟字面量注入；夹具只写 tmpdir（never-delete 红线）；mission 门 runner 全注入
// （零真实 shell，m81-mission.test.ts 同款 fixture 形）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createFileHistory, type AgentMessage } from "@wudao-org/core";
import {
  createMissionController,
  type MissionState,
  type MissionStoreHandle,
} from "../src/mission.js";
import { applyRewind } from "../src/rewind.js";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import {
  correctionsFromMessages,
  ingestCorrection,
  ingestMissionOutcome,
  ingestRevertedAction,
} from "@wudao-org/companion-wiring/affect";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mdrive-t1-producers-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const AT = 1_760_100_000_000;

// 钉死的 sourceId 口径字面量（companion-affect.test.ts 同款纪律：hash 算法若变，
// sourceId 全体漂移 → 跨版本幂等破裂，测试必须叫）。
const CORR_LESSON = "先跑测试再提交"; // hashString → e743d071
const CORR_SOURCE_ID = "affect-corr-e743d071";
const REV_A_SOURCE_ID = "affect-rev-e3bf6dfa"; // hashString("a.txt")
const REV_B_SOURCE_ID = "affect-rev-e4821ce3"; // hashString("b.txt")

describe("M-Drive Plan5 T1 — mission 生产者（onAffectOutcome → ingestMissionOutcome）", () => {
  it("门红→off 门拦截→转绿任务完成：观察逐结局发火，events 行 payload 逐字段落盘，off 完全静默", async () => {
    const store = createCompanionStore(root);
    const observed: string[] = []; // 观察缝发火记录（含被 off 门拦下的）
    let companionOn = true; // 镜像 repl 生产者侧 off 门（getMode()==="off" 跳过）
    const pending: Promise<unknown>[] = []; // 摄取异步面收口（断言前 await）
    // m81 fixture 形：计数门 runner（队列耗尽 → 绿）+ 内存 store 句柄。
    const gateResults = [{ code: 1, output: "boom" }, { code: 1, output: "boom" }, { code: 0, output: "" }];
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
    const controller = await createMissionController({
      workspaceRoot: root,
      notify: () => {},
      runGateCommand,
      store: handle,
      // repl.ts 装配同形观察者：off 门在生产者侧（记录≠激活；off=完全静默）。
      onAffectOutcome: (event) => {
        observed.push(event.outcome);
        if (!companionOn) return;
        pending.push(
          ingestMissionOutcome(store, {
            missionId: event.missionId,
            outcome: event.outcome,
            domain: event.domain,
            nowMs: AT,
          }),
        );
      },
    });

    await controller.start("修好 456 号报障的黑框");
    const missionId = controller.snapshot()!.id;
    expect((await controller.plan([{ title: "复现并修", gate: "npm test" }])).ok).toBe(true);
    expect((await controller.nextReady()).task?.id).toBe("t1");

    // ① 门红（退出 1）→ gate-red 结局。
    const red = await controller.complete("t1", "");
    expect(red.ok).toBe(false);
    await Promise.all(pending);

    // ② off 门镜像关上 → 二次门红：观察照发、摄取零行（off=完全静默）。
    companionOn = false;
    const redAgain = await controller.complete("t1", "");
    expect(redAgain.ok).toBe(false);
    await Promise.all(pending);
    expect((await store.events.list()).length).toBe(1);

    // ③ 转绿 → 任务完成 + mission 终态翻转 → task-complete 结局。
    companionOn = true;
    const green = await controller.complete("t1", "已修");
    expect(green.ok).toBe(true);
    await Promise.all(pending);
    expect(observed).toEqual(["gate-red", "gate-red", "task-complete"]);

    const rows = await store.events.list();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      sourceId: `affect-mission-${missionId}-gate-red`,
      kind: "affect",
      payload: {
        affectKind: "gate-red",
        evidenceRef: `mission:${missionId}`,
        domain: "修好 456 号报障的黑框", // objective（≤40 原样——截 40 帽只在超长时动）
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
  });

  it("mission 弃（abandon）→ mission-abandoned 行；taskId 无任务锚（payload 缺省）", async () => {
    const store = createCompanionStore(root);
    const pending: Promise<unknown>[] = [];
    let persisted: MissionState | null = null;
    const handle: MissionStoreHandle = {
      get mission() {
        return persisted;
      },
      save: async (next) => {
        persisted = next;
      },
    };
    const controller = await createMissionController({
      workspaceRoot: root,
      notify: () => {},
      store: handle,
      onAffectOutcome: (event) => {
        pending.push(
          ingestMissionOutcome(store, {
            missionId: event.missionId,
            outcome: event.outcome,
            domain: event.domain,
            nowMs: AT,
          }),
        );
      },
    });
    await controller.start("把散装脚本收编成一条管线，统一错误口径与日志出口");
    const missionId = controller.snapshot()!.id;
    await controller.abandon();
    await Promise.all(pending);

    const rows = await store.events.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      sourceId: `affect-mission-${missionId}-mission-abandoned`,
      kind: "affect",
      payload: {
        affectKind: "mission-abandoned",
        evidenceRef: `mission:${missionId}`,
        domain: "把散装脚本收编成一条管线，统一错误口径与日志出口",
        atMs: AT,
        missionId,
        outcome: "mission-abandoned",
        lane: "main",
      },
      atMs: AT,
    });
  });
});

describe("M-Drive Plan5 T1 — 纠正生产者（correctionsFromMessages → ingestCorrection）", () => {
  it("M-Memory 提炼器同口径：纠正消息→候选（截 60）→ 非纠正零候选；ingest 落行 source=memory-refiner", async () => {
    const long = "不对，是" + "x".repeat(70); // 纠错式标记 + 70 字余文 → lesson 70 → 截 60
    const messages: readonly AgentMessage[] = [
      { role: "assistant", content: "已删过时文档" }, // 非 user → 不进扫描
      { role: "user", content: "[合成] 调度注入" }, // 合成前缀 → 提炼器跳过
      { role: "user", content: "帮我写个脚本" }, // 无标记 → 非纠正
      { role: "user", content: `记住：${CORR_LESSON}` }, // 祈使式标记 → 候选
      { role: "user", content: long }, // 超长纠正 → 截 60
    ];
    const candidates = correctionsFromMessages(messages);
    expect(candidates).toEqual([CORR_LESSON, "x".repeat(60)]); // 逐字（不重写）+ 60 帽
    // 无纠正消息 → 零候选零行（宁缺勿滥）。
    expect(correctionsFromMessages([{ role: "user", content: "好的继续" }])).toEqual([]);

    const store = createCompanionStore(root);
    for (const [i, text60] of candidates.entries()) {
      const r = await ingestCorrection(store, {
        source: "memory-refiner",
        text60,
        domain: "wudao-harness",
        nowMs: AT + i,
      });
      expect(r).toEqual({ ok: true, appended: true });
    }
    const rows = await store.events.list();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      sourceId: CORR_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "user-correction",
        evidenceRef: "memory-refiner",
        domain: "wudao-harness",
        atMs: AT,
        source: "memory-refiner",
        text60: CORR_LESSON,
        lane: "main",
      },
      atMs: AT,
    });
    // 超长纠正：text60 已是 60 帽后的余文（证据原文=截后文本——调用方契约口径）。
    expect(rows[1]?.payload).toMatchObject({ source: "memory-refiner", text60: "x".repeat(60) });
  });
});

describe("M-Drive Plan5 T1 — 回退生产者（applyRewind onReverted → ingestRevertedAction）", () => {
  it("真 file-history 回退：每个去重文件各发火一次 → 各落一行 action-reverted", async () => {
    // rewind.test.ts 同款夹具：两文件三步记录，rewindTo(1) 全量回退（步 1..3——
    // reverse 序 b,a,a → 去重后按首现序 b→a）。
    const a = join(root, "a.txt");
    const b = join(root, "b.txt");
    await writeFile(a, "a-v1\n", "utf8");
    const h = createFileHistory(join(root, ".wudao", "history", "s1"));
    await h.record(a, true, "a-v1\n", 1, "write_file");
    await writeFile(a, "a-v2\n", "utf8");
    await h.record(a, true, "a-v2\n", 2, "write_file");
    await h.record(b, false, undefined, 0, "write_file");
    await writeFile(b, "b-v1\n", "utf8");

    const store = createCompanionStore(root);
    const observed: string[] = [];
    const pending: Promise<unknown>[] = [];
    // repl.ts 装配同形观察者（off 门镜像：本用例恒开）。
    const { summary } = await applyRewind(h, 1, {
      workspaceRoot: root,
      onReverted: (fileRef) => {
        observed.push(fileRef);
        pending.push(
          ingestRevertedAction(store, { fileRef, domain: "wudao-harness", nowMs: AT }),
        );
      },
    });
    expect(summary).toContain("第 1 步");
    expect(observed).toEqual(["b.txt", "a.txt"]); // 去重后按回退（逆序）首现序
    await Promise.all(pending);

    const rows = await store.events.list();
    // 落行顺序不设契约：两个 ingest 是并行 async append（onReverted 同步序 b→a 已
    // 由上面 observed 钉住；磁盘行序随 append 完成序漂——0.5.58 门在负载下逮住过
    // 一次逆序）。契约是「各发火一次各落一行」——按 id 断言内容，不按序。
    expect(rows.map((e) => e.sourceId).sort()).toEqual([REV_A_SOURCE_ID, REV_B_SOURCE_ID].sort());
    const byId = new Map(rows.map((e) => [e.sourceId, e]));
    expect(byId.get(REV_B_SOURCE_ID)).toEqual({
      sourceId: REV_B_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "action-reverted",
        evidenceRef: "b.txt",
        domain: "wudao-harness",
        atMs: AT,
        fileRef: "b.txt",
        lane: "main",
      },
      atMs: AT,
    });
    expect(byId.get(REV_A_SOURCE_ID)?.payload).toMatchObject({ affectKind: "action-reverted", fileRef: "a.txt" });
    // 同文件二次回退幂等（sourceId 哈希去重——生产者侧无需防重）。
    expect(
      await ingestRevertedAction(store, { fileRef: "a.txt", domain: "wudao-harness", nowMs: AT + 1 }),
    ).toEqual({ ok: true, appended: false });
  });
});

describe("M-Drive Plan5 T1 — repl 装配源码钉（三生产者 off 门 + ingest 接线；lane T6/T7 范式）", () => {
  const replSrc = (): string =>
    readFileSync(fileURLToPath(new URL("../src/repl.ts", import.meta.url)), "utf8");

  it("mission：holder 迟到绑定 + off 门 + 共享生产者面在源码在场（Plan6 T4 收拢后）", () => {
    const src = replSrc();
    // holder 声明早于 createMissionController（TDZ 窗纪律），装配块后回填。
    expect(src).toContain("let missionAffectSink: ((event: MissionAffectOutcomeEvent) => void) | undefined;");
    expect(src).toContain("missionAffectSink = (event) => {");
    expect(src).toContain("onAffectOutcome: (event) => {");
    // Plan6 T4：三缝改走共享生产者（companion-producer.ts）——off 门与摄取入口
    // 都在生产者模块内（本测试行为面已直接覆盖 ingestMissionOutcome 本体）。
    // Plan8 T1：门车道化——模块总开关（任一车道非 off）取反，替代单 mode 读。
    expect(src).toContain("const companionProducers = createCompanionProducers({");
    expect(src).toContain("isModuleOff: () => !companionRuntime.isAnyLaneActive()");
    expect(src).toContain("companionProducers.onMissionAffectOutcome(event)");
  });

  it("纠正：会话 dispose 缝走共享生产者（off 门 + correctionsFromMessages 在生产者内）", () => {
    const src = replSrc();
    expect(src).toContain("companionProducers.onSessionCorrections(state.messages)");
  });

  it("回退：applyRewind 观察者直通共享生产者", () => {
    const src = replSrc();
    expect(src).toContain("onReverted: companionProducers.onFileReverted");
  });
});
