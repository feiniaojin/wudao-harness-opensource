// 宪法验收（M-Companion Plan3 T8；M-Within Plan4 T7 扩第三态；M-Drive Plan5 T7 扩
// 第四态）——任务轮请求字节全等冒烟。
// 宪法条款：companion 是纯旁路——它的状态（mode=signal、有待处理 directive、有 affect
// 记忆与反思注入）不得改变**任务轮**发给模型的请求字节（system + tools + messages 序列化）。
//
// 落位选择（task-8 brief 二选一）：cli 集成测试，沿用既有确定性 model 冒烟
// 模式（companion-lane.test.ts 的 createAgentDriver + recording ModelClient
// 捕获面——M1 验收 scripted-model 范式的驱动级形态；driver-stream-parity
// 同款时钟冻结纪律）。不落 evals：该包是真模型评测回路（网络），而本断言的
// 捕获点是 ModelClient 端口的 ModelInput——驱动级 harness 正是既有模式。
//
// 序列化用 @wudao-org/providers 的 serializePrompt——宪法钉字节用的唯一
// canonical 线上序列化器（M47：钉 system+tools+messages 消息集；uuid 等
// 持久化元数据天然不入线，与 providers 实际请求体同构）。
//
// 场景（对齐 repl 真实接线，T6 R1 轮廓）：
//   Run A（off）：真 companion runtime 接线在 driver 上，mode 出厂 off——
//     同样的停滞信号下 tick 零 beat 零注入（takeInjection 恒 undefined）。
//   Run B（signal + pending 不入任务轮）：同 runtime 接线，mode=signal，
//     真 tick 产出一条**真 directive**；随后把它 drain 出 runtime 并停泊
//     （= repl 空闲 poll 的 park 进 companionTurnGate——gate 是 claim 汇，
//     不是 steering 的 drain 源，任务轮的 steering take 取不到它）。
//     任务轮运行中 runtime 仍在 tick（runInFlight → task-busy 不产 beat）。
//   Run C（T7 第三态：signal + affect 行 + 反思冷却已过）：同 runtime 接线，
//     mode=signal，盘上预置两条红结局 affect 行（gate-red + ratchet-red，经
//     真实 T3 ingest 落入）且无 reflection 行（冷却已过）→ 真 tick 消费水位
//     （MB 训练 + circuits v2 落盘）并产出**反思 directive**，drain 停泊后跑
//     同一任务——affect 摄取与反思停泊都不触任务轮字节。
//   Run D（Plan5 T7 第四态：signal + drive 行 + wish 前置全满足）：同 runtime 接线，
//     mode=signal，盘上预置两条 belong 大亏欠 drive 行（−0.4×2，经真实 T4 ingest
//     落入，evidenceRef 非空——三律「有出处」的凭据）且零 wish 行（冷却过/频控余量
//     双满足）→ 真 tick 走完整愿望链（摄取→饱足度→flip 仲裁带凭据胜者→造卡）并产出
//     **愿望 directive** + wish 事件行，drain 停泊后跑同一任务——愿望摄取与停泊
//     都不触任务轮字节。
//   Run E（Plan8 T4 第五态：pet 车道满负荷 + 主车道纯净）：pet 车道 companion 满负
//     荷——modes.pet=always + 预置 affect/drive 行 + pending directive **停泊于 pet
//     runtime 的单槽**（不建 pet 车道会话，槽位不被 drain）→ 主车道任务轮（
//     createAgentDriver 直接建，drain 链接主车道 runtime——repl 主窗装配同形）请求
//     字节与 off 基线逐字节全等 + 零 [脉搏·显化] 前缀 + 主车道 drain 链零取（pet 单
//     槽在整个主车道任务期间幸存）。
//   断言：任务轮的每次模型调用 serializePrompt 字节与 off 态逐字节相等；
//     任何请求字节里不出现 directive 前缀；任务轮工具面保持全量
//     （write_file 在场——companion 只读白名单过滤没有泄漏进任务轮）。
// 夹具只写 mkdtemp tmpdir（never-delete 红线）。确定性：假钟 + 桩信号 +
// scripted 模型 + Date 冻结（时间注记分钟级），无网络。
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildTool, createReadFileTool,
  type Tool, type ModelClient, type ModelInput, type AssistantMessage,
} from "@wudao-org/core";
import { serializePrompt } from "@wudao-org/providers";
import type { SignalInputs } from "@wudao-org/companion";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriverOptions, AgentDriver } from "../src/driver/agent-driver.js";
import { createCompanionRuntime, utcDay, FIRST_CONTACT_EVENT_KIND, FIRST_CONTACT_DONE_EVENT_KIND } from "@wudao-org/companion-wiring/runtime";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { ingestMissionOutcome } from "@wudao-org/companion-wiring/affect";
import { ingestDriveEvent } from "@wudao-org/companion-wiring/drives";
import { COMPANION_DIRECTIVE_PREFIX } from "../src/tools.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
/** 迭代数上界的等待（Date 被冻结——超时守卫不吃墙钟，防挂死循环）。 */
async function until(cond: () => boolean | Promise<boolean>, what: string, maxIters = 400): Promise<void> {
  for (let i = 0; i < maxIters; i += 1) {
    if (await cond()) return;
    await wait();
  }
  throw new Error(`timeout waiting for ${what}`);
}

const allow = async () => ({ kind: "allow" as const });

// ---------------------------------------------------------------------------
// 确定性模型冒烟模式（companion-lane 同型）：scripted 应答 + 全量请求捕获。
// ---------------------------------------------------------------------------

function recording(responses: readonly AssistantMessage[]): ModelClient & { inputs: ModelInput[] } {
  const inputs: ModelInput[] = [];
  let call = 0;
  const model: ModelClient & { inputs: ModelInput[] } = {
    inputs,
    async generate(input: ModelInput) {
      inputs.push({ ...input, messages: [...input.messages], tools: [...input.tools] });
      const r = responses[call];
      call += 1;
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
  return model;
}

/** 任务剧本（两次 run 完全相同）：读文件 → 据文件作答。M1 验收形态。 */
const TASK_PROMPT = "What does the file say?";
const FINAL_ANSWER = "I read it: the quick brown fox jumps over the lazy dog";

function script(fixturePath: string): readonly AssistantMessage[] {
  return [
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: fixturePath } }] },
    { role: "assistant", content: FINAL_ANSWER },
  ];
}

// ---------------------------------------------------------------------------
// 停滞信号（强到必产 beat；对齐 companion-lane T6 的 signal 对照面）。
// 假钟 BASE_NOW：runtime 判定/记账用的注入时钟。墙钟（driver 的时间注记）
// 由 vi.useFakeTimers(toFake:["Date"]) 单独冻结——两轴互不干扰。
// ---------------------------------------------------------------------------

const BASE_NOW = Date.UTC(2026, 10, 17, 10, 0, 0);
const FROZEN_WALL = Date.UTC(2026, 10, 17, 9, 5, 0);

const stallSignals = (_nowMs: number): SignalInputs => ({
  nowMs: BASE_NOW,
  mission: { active: true, oldestTodoSinceMs: BASE_NOW - 4 * 86_400_000 },
  goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
});

interface TaskRunResult {
  readonly inputs: readonly ModelInput[];
  readonly bytes: readonly string[];
  readonly parkedDirective?: string;
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "pulse-t8-byte-"));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
});

/** 跑一次任务轮（读文件问答）；variant 决定 companion runtime 形态：
 *  off（出厂）| signal（强停滞信号产 directive）| signal-affect（Plan4 T7 第三态：
 *  预置 gate-red+ratchet-red affect 行 + 反思冷却已过 → preTick 产反思 directive）
 *  | signal-wish（Plan5 T7 第四态：预置 belong 大亏欠 drive 行 + wish 前置全满足 →
 *  preTick 产愿望 directive）。 */
async function runTask(root: string, variant: "off" | "signal" | "signal-affect" | "signal-wish"): Promise<TaskRunResult> {
  const fixturePath = join(root, "fixture.txt");
  await writeFile(fixturePath, "the quick brown fox jumps over the lazy dog\n", "utf8");

  // T7 第三态预置：两条红结局 affect 行经**真实 T3 ingest** 落入（非手写行——
  // payload 契约、幂等 sourceId 全走生产路径）；无 reflection 行 → 反思冷却已过。
  // Plan 8.5：预置 first-contact-done 行——有 affect 史的 companion 早已做过初识
  //（初识是冷启动一次性序列；不预置则 first-contact 最优先、第三态测不到反思束）。
  if (variant === "signal-affect") {
    const seed = createCompanionStore(join(root, variant));
    await seed.events.append({
      sourceId: "first-contact-done",
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW,
    });
    for (const [missionId, outcome] of [["m1", "gate-red"], ["m2", "ratchet-red"]] as const) {
      const res = await ingestMissionOutcome(seed, { missionId, outcome, domain: "general", nowMs: BASE_NOW });
      expect(res).toEqual({ ok: true, appended: true });
    }
  }
  // Plan5 T7 第四态预置：两条 belong 大亏欠 drive 行（−0.4×2）经**真实 T4 ingest**
  // 落入，evidenceRef 非空——三律之一「有出处」的凭据。−0.4×2 → satiety 钳 0 →
  // deficit 1.0 → 互抑分 1.0×3=3.0 胜过未观测 survive 基线 0.5×5=2.5 → flip 仲裁
  // 胜者=belong（带凭据）。零 wish 行 → 冷却过 + 频控余量双满足（digest maxPerDay=1
  // 当日 0/1）——愿望链三前置全绿，preTick 必产愿望 directive。
  // Plan 8.5：预置 first-contact-done 行（同第三态——有 drive 史的 companion 早已
  // 做过初识；不预置则 first-contact 最优先、第四态测不到愿望束）。
  if (variant === "signal-wish") {
    const seed = createCompanionStore(join(root, variant));
    await seed.events.append({
      sourceId: "first-contact-done",
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW,
    });
    for (const n of ["1", "2"] as const) {
      const res = await ingestDriveEvent(seed, {
        sourceId: `drive-belong-${n}`,
        drive: "belong",
        delta: -0.4,
        evidenceRef: `mission:belong-starved-${n}`,
        nowMs: BASE_NOW,
      });
      expect(res).toEqual({ ok: true, appended: true });
    }
  }
  const runtimeMode = variant === "off" ? "off" : "signal";

  // 任务轮工具面：真 read_file（只读、白名单内）+ write_file 桩（白名单外——
  // 若 companion 只读过滤泄漏进任务轮，字节对比与实名断言双红）。
  const readTool = createReadFileTool({ workspaceRoot: root });
  const writeProbe: Tool = buildTool({
    name: "write_file",
    description: "write probe (outside the companion whitelist)",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
    execute: async () => ({ content: "written" }),
  });

  // 真 companion runtime（假钟 + 桩信号；三种 variant 的 rootDir 各自隔离）。
  let runInFlight = false;
  let midRunTick: { reason: string; injectionQueued: boolean } | undefined;
  const runtime = createCompanionRuntime({
    rootDir: join(root, variant),
    now: () => BASE_NOW,
    ownerId: `t8-${variant}`,
    readSignals: stallSignals,
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => runInFlight,
  });
  if (runtimeMode === "signal") runtime.setMode("signal");

  // Run B/C 的 pending 停泊：signal 模式 tick 产出真 directive → drain 出
  // runtime（= repl 空闲 poll 的 park 进 companionTurnGate——T6 R1 流）。
  // 之后 runtime 槽位为空：任务轮的 steering take 链（companion 最末位）
  // 取到 undefined——directive 停在 gate（这里由局部变量持有），不进任务轮。
  // Run A（off）：同信号 tick 零 beat，无停泊。
  const preTick = await runtime.tick();
  const parkedDirective = runtimeMode === "signal" ? runtime.takeInjection() : undefined;
  if (variant === "signal-affect") {
    expect(preTick.acted, "signal+affect 态：反思题材在场 → preTick 应产出真 directive").toBe(true);
    expect(parkedDirective?.startsWith(COMPANION_DIRECTIVE_PREFIX), "停泊文本应为 directive 格式").toBe(true);
    // 反思束钉：红结局题材（reflection 最优先）→ 第三态确实走到了反思注入，
    // 不是恰好复现 Run B 的 pressure 档。
    expect(parkedDirective, "第三态停泊的应是反思束").toContain("reflect:task-red");
    // 真摄取钉：circuits v2 已落盘且水位消费过全部预置行（Plan 8.5 起 done 行在
    // 索引 0，两条 affect 行索引 1/2 → 水位 2）——MB 训练与水位推进真实发生在任务轮
    // 启动**之前**，任务轮字节仍须与 off 全等。
    const snap = JSON.parse(
      await readFile(join(root, variant, ".wudao", "companion", "circuits.json"), "utf8"),
    ) as { v?: number; affect?: { lastEventIndex?: number } };
    expect(snap.v).toBe(3); // L3 起档案升 v3（+graph 激活态）
    expect(snap.affect?.lastEventIndex).toBe(2);
  } else if (variant === "signal") {
    expect(preTick.acted, "signal 模式 + 强停滞信号应产出一条真 directive").toBe(true);
    expect(parkedDirective?.startsWith(COMPANION_DIRECTIVE_PREFIX), "停泊文本应为 directive 格式").toBe(true);
  } else if (variant === "signal-wish") {
    expect(preTick.acted, "signal+wish 态：belong 大亏欠 → preTick 应产出真 directive").toBe(true);
    expect(parkedDirective?.startsWith(COMPANION_DIRECTIVE_PREFIX), "停泊文本应为 directive 格式").toBe(true);
    // 愿望束钉：停泊文本是 wish 源（源序 reflection>wish>mood>wander>pressure——第四态
    // 零 affect 行零反思题材，愿望真实胜出而非恰好复现 pressure 档）。
    expect(parkedDirective, "第四态停泊的应是愿望束").toContain("念头：wish:");
    // wish 事件行钉：愿望 beat 落地时 kind:"wish" 行已落盘（sourceId=card.id 幂等锚）——
    // 愿望摄取与造卡真实发生在任务轮启动**之前**，任务轮字节仍须与 off 全等。
    const wishes = await createCompanionStore(join(root, variant)).events.list(["wish"]);
    expect(wishes).toHaveLength(1);
    expect(wishes[0]!.sourceId).toBe(`wish-${utcDay(BASE_NOW)}-1`);
  } else {
    expect(preTick.reason, "off 模式 tick 应零痕迹早退").toBe("off");
    expect(parkedDirective).toBeUndefined();
  }

  const model = recording(script(fixturePath));
  const gatedRead: Tool = {
    ...readTool,
    execute: async (args, ctx) => {
      // 任务轮进行中 runtime 仍活着：tick 一次证明 task-busy 不产 beat
      // （companion 在线且在跳，但不改变任务轮的任何字节）。
      runInFlight = true;
      const t = await runtime.tick();
      midRunTick = { reason: t.reason, injectionQueued: t.injectionQueued };
      return readTool.execute(args, ctx);
    },
  };
  const driver: AgentDriver = createAgentDriver({
    systemPrompt: "You answer questions about files.",
    summarize: (_n: string, i: Record<string, unknown>) => JSON.stringify(i).slice(0, 60),
    model,
    tools: [gatedRead, writeProbe],
    onPermissionAsk: allow,
    companion: { takeInjection: () => runtime.takeInjection() },
  } satisfies Partial<AgentDriverOptions> & Pick<AgentDriverOptions, "model" | "tools"> as AgentDriverOptions);
  driver.submit(TASK_PROMPT);
  await until(() => driver.getStatus().busy === false, "task run to finish");
  driver.dispose();

  // 在线证明：任务轮中 tick 过、且因 task-busy/off 未入队。
  expect(midRunTick, "任务轮中应有一次 runtime tick").toBeDefined();
  expect(midRunTick!.injectionQueued).toBe(false);
  if (runtimeMode === "signal") expect(midRunTick!.reason).toBe("task-busy");
  else expect(midRunTick!.reason).toBe("off");

  const inputs = model.inputs;
  return { inputs, bytes: inputs.map(serializePrompt), parkedDirective };
}

// ---------------------------------------------------------------------------
// 字节全等 —— 宪法主张本身。
// ---------------------------------------------------------------------------

describe("T8/T7 — 任务轮请求字节全等（off vs signal+pending 停泊 / signal+affect+反思停泊 / signal+wish+愿望停泊）", () => {
  it("同一读文件任务：两次任务轮的每次模型调用请求字节逐字节相等", async () => {
    // 冻结墙钟（仅 Date——定时器保持真实，driver 的空闲缝照常工作）：
    // driver 的时间注记是分钟级墙钟，不冻结则跨分钟边界会假红。
    vi.useFakeTimers({ toFake: ["Date"], now: FROZEN_WALL });

    const off = await runTask(root, "off");
    const on = await runTask(root, "signal");

    // 前置：两次 run 结构同形（都是 读→答 两拍），且首拍请求含真任务。
    expect(off.inputs.length).toBe(2);
    expect(on.inputs.length).toBe(off.inputs.length);
    expect(off.bytes[0]).toContain(TASK_PROMPT);
    expect(on.bytes[0]).toContain(TASK_PROMPT);

    // 宪法主张：逐调用逐字节相等（serializePrompt = 线上字节钉的 canonical
    // 序列化器：system 行 + tools 行 + messages 行）。
    for (let i = 0; i < off.bytes.length; i += 1) {
      expect(on.bytes[i], `第 ${i} 次模型调用的请求字节应全等（off vs signal+pending）`).toBe(off.bytes[i]);
    }

    // 负空间钉：停泊的 directive 没有出现在任何请求字节里（不是「恰好没比到」）。
    expect(on.parkedDirective, "signal run 应停泊了一条真 directive").toBeDefined();
    for (const b of on.bytes) {
      expect(b).not.toContain(COMPANION_DIRECTIVE_PREFIX);
    }

    // 工具面全量钉：任务轮两拍都带白名单外的 write_file——
    // companion 只读过滤（filterCompanionTurnTools）没有泄漏进任务轮。
    for (const input of on.inputs) {
      const names = input.tools.map((t) => t.name);
      expect(names).toContain("read_file");
      expect(names).toContain("write_file");
    }
  });

  // T7 第三态：affect 摄取（MB 训练 + 水位，任务轮启动前真实发生）与反思注入
  // 停泊都不触任务轮——宪法主张在「companion 有记忆」的形态下依然成立。
  it("第三态（signal+affect 行+反思冷却已过）：反思注入停泊后，任务轮字节仍与 off 态逐字节全等", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: FROZEN_WALL });

    const off = await runTask(root, "off");
    const affect = await runTask(root, "signal-affect");

    // 前置：两次 run 结构同形（都是 读→答 两拍），且首拍请求含真任务。
    expect(off.inputs.length).toBe(2);
    expect(affect.inputs.length).toBe(off.inputs.length);
    expect(affect.bytes[0]).toContain(TASK_PROMPT);

    // 宪法主张：第三态任务轮每次模型调用字节与 off 态逐字节全等。
    for (let i = 0; i < off.bytes.length; i += 1) {
      expect(affect.bytes[i], `第 ${i} 次模型调用的请求字节应全等（off vs signal+affect+反思）`).toBe(off.bytes[i]);
    }

    // 负空间钉：停泊的反思 directive 没有出现在任何请求字节里。
    expect(affect.parkedDirective, "第三态 run 应停泊了一条真反思 directive").toBeDefined();
    for (const b of affect.bytes) {
      expect(b).not.toContain(COMPANION_DIRECTIVE_PREFIX);
    }

    // 工具面全量钉：第三态同样不泄漏 companion 只读过滤进任务轮。
    for (const input of affect.inputs) {
      const names = input.tools.map((t) => t.name);
      expect(names).toContain("read_file");
      expect(names).toContain("write_file");
    }
  });

  // Plan5 T7 第四态：愿望链摄取（drive 行→饱足度→仲裁→造卡，任务轮启动前真实发生）
  // 与愿望注入停泊都不触任务轮——宪法主张在「companion 有愿望」的形态下依然成立。
  it("第四态（signal+drive 行+wish 停泊）：愿望注入停泊后，任务轮字节仍与 off 态逐字节全等", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: FROZEN_WALL });

    const off = await runTask(root, "off");
    const wish = await runTask(root, "signal-wish");

    // 前置：两次 run 结构同形（都是 读→答 两拍），且首拍请求含真任务。
    expect(off.inputs.length).toBe(2);
    expect(wish.inputs.length).toBe(off.inputs.length);
    expect(wish.bytes[0]).toContain(TASK_PROMPT);

    // 宪法主张：第四态任务轮每次模型调用字节与 off 态逐字节全等。
    for (let i = 0; i < off.bytes.length; i += 1) {
      expect(wish.bytes[i], `第 ${i} 次模型调用的请求字节应全等（off vs signal+wish）`).toBe(off.bytes[i]);
    }

    // 负空间钉：停泊的愿望 directive 没有出现在任何请求字节里。
    expect(wish.parkedDirective, "第四态 run 应停泊了一条真愿望 directive").toBeDefined();
    for (const b of wish.bytes) {
      expect(b).not.toContain(COMPANION_DIRECTIVE_PREFIX);
    }

    // 工具面全量钉：第四态同样不泄漏 companion 只读过滤进任务轮。
    for (const input of wish.inputs) {
      const names = input.tools.map((t) => t.name);
      expect(names).toContain("read_file");
      expect(names).toContain("write_file");
    }
  });

  // Plan8 T4 第五态：主车道纯净宪法——pet 车道 companion 满负荷（modes.pet=always
  // + 预置 affect/drive 行 + pending directive 停泊于 pet runtime 单槽）时，主车道
  // 任务轮（drain 链只接主车道 runtime——车道隔离的装配事实）请求字节仍与 off 基线
  // 逐字节全等；主车道轮零 [脉搏·显化] 前缀；主车道 drain 链零取（pet 单槽幸存）。
  it("第五态（Plan8 T4：pet 车道满负荷 pending 停泊）→ 主车道任务轮字节仍与 off 态逐字节全等，零前缀，主车道 drain 链零取", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: FROZEN_WALL });

    const off = await runTask(root, "off");

    const laneRoot = join(root, "pet-full");
    // 任务夹具与 off 基线同路径同字节（runTask 的 fixture 在 root 下——companion
    // rootDir 才按 variant 隔离；工具参数里的绝对路径必须两 run 一致，字节对比才钉
    // 的住 companion 面）。
    const fixturePath = join(root, "fixture.txt");
    await writeFile(fixturePath, "the quick brown fox jumps over the lazy dog\n", "utf8");

    // pet 车道满负荷预置：affect 红结局 + belong 大亏欠 drive 行（真实 ingest 落入，
    // lane:"pet" 归因——T4 生产者车道字段）。Plan 8.5：预置 first-contact-done 行
    //（有史 companion 早已做过初识——不预置则初识束抢走首拍，affect/drive 摄取面
    // 测不全；初识自身的纯净宪法由第六态单独钉）。
    const seed = createCompanionStore(laneRoot);
    await seed.events.append({
      sourceId: "first-contact-done",
      kind: FIRST_CONTACT_DONE_EVENT_KIND,
      payload: {},
      atMs: BASE_NOW,
    });
    expect(
      (await ingestMissionOutcome(seed, {
        missionId: "pm1", outcome: "gate-red", domain: "general", nowMs: BASE_NOW, lane: "pet",
      })).ok,
    ).toBe(true);
    expect(
      (await ingestDriveEvent(seed, {
        sourceId: "drive-pet-belong-1", drive: "belong", delta: -0.4,
        evidenceRef: "mission:pet-starved-1", nowMs: BASE_NOW, lane: "pet",
      })).ok,
    ).toBe(true);

    // pet runtime（满负荷）：lane:"pet" + modes.pet=always → preTick 产 directive 并
    // **停泊在 runtime 单槽**（不调 takeInjection——不建 pet 车道会话，pending 等
    // pet 车道自己 drain；此处只证明槽位被占）。
    const petRuntime = createCompanionRuntime({
      rootDir: laneRoot,
      now: () => BASE_NOW,
      ownerId: "t9-pet",
      lane: "pet",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false, // pet 车道无会话——恒空闲
    });
    await petRuntime.setMode("pet", "always");
    const preTick = await petRuntime.tick();
    expect(preTick.acted, "pet 满负荷（always）preTick 应产出 directive").toBe(true);
    expect(preTick.injectionQueued, "directive 应停泊于 pet runtime 单槽").toBe(true);

    // 主车道 runtime（同 companion dir——同 workspace 同 store 一份内心；lane:"main"）
    // ——setMode 落盘 settings modes={pet:"always"}，resolveLaneConfig 读 modes.main
    // 缺省 off → 主车道 runtime 零产出。主车道 driver 的 drain 链接主车道 runtime
    // （repl 主窗装配同形——车道隔离正是装配事实），spy 记每次取值。
    const mainRuntime = createCompanionRuntime({
      rootDir: laneRoot,
      now: () => BASE_NOW,
      ownerId: "t9-main",
      lane: "main",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    const mainTakes: (string | undefined)[] = [];

    const model = recording(script(fixturePath));
    const readTool = createReadFileTool({ workspaceRoot: root });
    const writeProbe: Tool = buildTool({
      name: "write_file",
      description: "write probe (outside the companion whitelist)",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
      execute: async () => ({ content: "written" }),
    });
    let midRunPetTick: { reason: string; injectionQueued: boolean } | undefined;
    const gatedRead: Tool = {
      ...readTool,
      execute: async (args, ctx) => {
        // 主车道任务轮进行中 pet runtime 仍满负荷在线：单槽已占 → 不二次入队
        //（队列深度 1，no-catch-up）——槽位状态 mid-run 复核。
        const t = await petRuntime.tick();
        midRunPetTick = { reason: t.reason, injectionQueued: t.injectionQueued };
        return readTool.execute(args, ctx);
      },
    };
    const driver: AgentDriver = createAgentDriver({
      systemPrompt: "You answer questions about files.",
      summarize: (_n: string, i: Record<string, unknown>) => JSON.stringify(i).slice(0, 60),
      model,
      tools: [gatedRead, writeProbe],
      onPermissionAsk: allow,
      companion: {
        takeInjection: () => {
          const v = mainRuntime.takeInjection();
          mainTakes.push(v);
          return v;
        },
      },
    } satisfies Partial<AgentDriverOptions> & Pick<AgentDriverOptions, "model" | "tools"> as AgentDriverOptions);
    driver.submit(TASK_PROMPT);
    await until(() => driver.getStatus().busy === false, "task run to finish");
    driver.dispose();

    // 主车道 drain 链零取：drain 面只接过主车道 runtime——恒 undefined（modes.main
    // off，主车道 runtime 永无 pending）。
    expect(mainTakes.every((v) => v === undefined), "主车道 drain 链应零取（恒 undefined）").toBe(true);
    // pet 单槽幸存：整个主车道任务期间 pet runtime 的 pending 未被取走——车道隔离
    // （主车道 drain 链不指向 pet 槽）。
    const survived = petRuntime.takeInjection();
    expect(survived?.startsWith(COMPANION_DIRECTIVE_PREFIX), "pet 单槽 pending 应幸存（主车道零取）").toBe(true);
    // mid-run 复核：pet runtime 单槽仍占——不二次入队（假钟恒定 → 距上次 beat 0ms，
    // cooldown 门在 queued 检查处短路；injectionQueued=true 即槽位占用状态）。
    expect(midRunPetTick, "任务轮中应有一次 pet runtime tick").toBeDefined();
    expect(midRunPetTick!.reason).toBe("cooldown");
    expect(midRunPetTick!.injectionQueued).toBe(true);

    // 宪法主张：第五态主车道任务轮每次模型调用字节与 off 态逐字节全等。
    const inputs = model.inputs;
    const bytes = inputs.map(serializePrompt);
    expect(inputs.length).toBe(off.inputs.length);
    expect(bytes[0]).toContain(TASK_PROMPT);
    for (let i = 0; i < off.bytes.length; i += 1) {
      expect(bytes[i], `第 ${i} 次模型调用的请求字节应全等（off vs pet 满负荷主车道）`).toBe(off.bytes[i]);
    }

    // 负空间钉：pet 的 pending directive 没有出现在主车道任何请求字节里。
    for (const b of bytes) {
      expect(b).not.toContain(COMPANION_DIRECTIVE_PREFIX);
    }

    // 工具面全量钉：第五态同样不泄漏 companion 只读过滤进主车道任务轮。
    for (const input of inputs) {
      const names = input.tools.map((t) => t.name);
      expect(names).toContain("read_file");
      expect(names).toContain("write_file");
    }
  });

  // Plan 8.5 第六态：初识满负荷纯净宪法——冷启动 first-contact 满负荷（全新
  // companion dir 零事件 + mode=signal + **零信号**——恰是 no-signal 豁免的形态：
  // 常态下这个 tick 是静默 skip，豁免后产出初识第一拍 directive）停泊后，主车道
  // 任务轮请求字节仍与 off 基线逐字节全等；零 [脉搏·显化] 前缀；初识进度行已落
  // 盘（first-contact-1，done 未落——序列只走了第一拍）——摄取与停泊都不触任务轮。
  it("第六态（Plan 8.5：初识满负荷 no-signal 豁免停泊）→ 主车道任务轮字节仍与 off 态逐字节全等，零前缀，进度行在场 done 未落", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: FROZEN_WALL });

    const off = await runTask(root, "off");

    const fcRoot = join(root, "first-contact");
    // 任务夹具与 off 基线同路径同字节（工具参数里的绝对路径两 run 一致，字节对比
    // 才钉得住 companion 面）。
    const fixturePath = join(root, "fixture.txt");
    await writeFile(fixturePath, "the quick brown fox jumps over the lazy dog\n", "utf8");

    // 初识满负荷 runtime：全新 dir（零事件——done 行不在场，序列待做）+ mode=signal
    // + 零信号（mission 不活跃：常态 no-signal 静默，初识豁免放行）。runInFlight
    // 经 gatedRead 翻位——任务轮中的 tick 走 task-busy 门（Run B 同款接线）。
    const noSignals = (_nowMs: number): SignalInputs => ({
      nowMs: BASE_NOW,
      mission: { active: false, oldestTodoSinceMs: null },
      goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
    });
    let runInFlight = false;
    const fcRuntime = createCompanionRuntime({
      rootDir: fcRoot,
      now: () => BASE_NOW,
      ownerId: "plan85-fc",
      readSignals: noSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => runInFlight,
    });
    await fcRuntime.setMode("signal");
    const preTick = await fcRuntime.tick();
    expect(preTick.acted, "零信号 signal 模式：初识 no-signal 豁免应产出第一拍 directive").toBe(true);
    const parkedDirective = fcRuntime.takeInjection();
    expect(parkedDirective?.startsWith(COMPANION_DIRECTIVE_PREFIX), "停泊文本应为 directive 格式").toBe(true);
    // 初识束钉：停泊文本是 first-contact:news（第一拍——冷启动认识世界），
    // 不是 pressure 档复现。
    expect(parkedDirective, "第六态停泊的应是初识束").toContain("念头：drive:first-contact:news");
    // 初识事件行钉：进度行 first-contact-1 已落盘（beat 真正落地），done 行未落
    // （序列只走第一拍）——摄取发生在任务轮启动之前，任务轮字节仍须与 off 全等。
    const fcStore = createCompanionStore(fcRoot);
    expect((await fcStore.events.list([FIRST_CONTACT_EVENT_KIND])).map((e) => e.sourceId)).toEqual([
      "first-contact-1",
    ]);
    expect(await fcStore.events.list([FIRST_CONTACT_DONE_EVENT_KIND])).toHaveLength(0);

    const model = recording(script(fixturePath));
    const readTool = createReadFileTool({ workspaceRoot: root });
    const writeProbe: Tool = buildTool({
      name: "write_file",
      description: "write probe (outside the companion whitelist)",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
      execute: async () => ({ content: "written" }),
    });
    let midRunTick: { reason: string; injectionQueued: boolean } | undefined;
    const gatedRead: Tool = {
      ...readTool,
      execute: async (args, ctx) => {
        // 任务轮进行中初识 runtime 仍在线：tick 一次证明 task-busy 不产 beat
        //（初识第二拍也尊重在途任务——豁免只放开 no-signal 一道门）。
        runInFlight = true;
        const t = await fcRuntime.tick();
        midRunTick = { reason: t.reason, injectionQueued: t.injectionQueued };
        return readTool.execute(args, ctx);
      },
    };
    const driver: AgentDriver = createAgentDriver({
      systemPrompt: "You answer questions about files.",
      summarize: (_n: string, i: Record<string, unknown>) => JSON.stringify(i).slice(0, 60),
      model,
      tools: [gatedRead, writeProbe],
      onPermissionAsk: allow,
      companion: { takeInjection: () => fcRuntime.takeInjection() },
    } satisfies Partial<AgentDriverOptions> & Pick<AgentDriverOptions, "model" | "tools"> as AgentDriverOptions);
    driver.submit(TASK_PROMPT);
    await until(() => driver.getStatus().busy === false, "task run to finish");
    driver.dispose();

    // 在线证明：任务轮中 tick 过、且因 task-busy 未入队（豁免不含在途任务）。
    expect(midRunTick, "任务轮中应有一次初识 runtime tick").toBeDefined();
    expect(midRunTick!.reason).toBe("task-busy");
    expect(midRunTick!.injectionQueued).toBe(false);

    // 宪法主张：第六态主车道任务轮每次模型调用字节与 off 态逐字节全等。
    const inputs = model.inputs;
    const bytes = inputs.map(serializePrompt);
    expect(inputs.length).toBe(off.inputs.length);
    expect(bytes[0]).toContain(TASK_PROMPT);
    for (let i = 0; i < off.bytes.length; i += 1) {
      expect(bytes[i], `第 ${i} 次模型调用的请求字节应全等（off vs 初识满负荷停泊）`).toBe(off.bytes[i]);
    }

    // 负空间钉：停泊的初识 directive 没有出现在任何请求字节里。
    for (const b of bytes) {
      expect(b).not.toContain(COMPANION_DIRECTIVE_PREFIX);
    }

    // 工具面全量钉：第六态同样不泄漏 companion 只读过滤进任务轮。
    for (const input of inputs) {
      const names = input.tools.map((t) => t.name);
      expect(names).toContain("read_file");
      expect(names).toContain("write_file");
    }
  });
});
