// M-Pulse/M-Companion Plan3 T6 —— companion 注入车道接线验收（Plan8 T3 升级：
// park-and-defer——run 中途轮界永不消费 directive，idle seam 起轮）。
// 面：drain 链序（真 driver 链——user → cron → peer → monitor 依序；companion
// 不上 mid-run 链，settle 后 idle seam 起自己的轮）· 出厂 off 模式 drain 恒 undefined（零 beat
// 零注入，events 无行=字节全等的结构面）· companion turn 工具白名单（真
// buildToolSet 组装后过滤，按工具实名断言含只读族+schedule_wakeup、不含
// write/edit/shell/任务派发族）· 注入文本以 [脉搏·显化] 开头才被认作
// companion turn（防误标）。夹具只写 mkdtemp tmpdir（never-delete 红线）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildTool, createScriptedModel } from "@wudao-org/core";
import type { Tool, ModelClient, ModelInput, AssistantMessage } from "@wudao-org/core";
import type { SignalInputs } from "@wudao-org/companion";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriverOptions, AgentDriver } from "../src/driver/agent-driver.js";
import { createCompanionRuntime, utcDay } from "@wudao-org/companion-wiring/runtime";
import { createProgrammaticSubmitGate } from "../src/repl-commands.js";
import {
  buildToolSet,
  filterCompanionTurnTools,
  isCompanionDirectiveText,
  createCompanionTurnGate,
  COMPANION_DIRECTIVE_PREFIX,
  COMPANION_TURN_TOOL_NAMES,
} from "../src/tools.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const allow = async () => ({ kind: "allow" as const });

const replSrc = (): string =>
  readFileSync(fileURLToPath(new URL("../src/repl.ts", import.meta.url)), "utf8");

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "pulse-t6-lane-")); });
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
});

// ---------------------------------------------------------------------------
// 1. drain 链序 —— 真 driver 的 take() 链：companion 永远最末位。
// ---------------------------------------------------------------------------

function makeDriver(opts: Partial<AgentDriverOptions> & Pick<AgentDriverOptions, "model" | "tools">): AgentDriver {
  return createAgentDriver({
    systemPrompt: "s",
    summarize: (_n: string, i: Record<string, unknown>) => JSON.stringify(i).slice(0, 60),
    ...opts,
  });
}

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

const readParams = {
  type: "object" as const,
  properties: { path: { type: "string" } },
  required: ["path"],
  additionalProperties: false,
};

describe("T6 — drain 链序（driver take 链，companion 最末位）", () => {
  it("四车道齐备时 user → cron → peer → monitor → companion 依序排空", async () => {
    const cronQueue: string[] = [];
    const peerQueue: string[] = [];
    const monitorQueue: string[] = [];
    const companionQueue: string[] = [];
    let arm: (() => void) | undefined;
    const gatingTool: Tool = buildTool({
      name: "read_file",
      description: "gated read",
      parameters: readParams,
      execute: async () => {
        arm?.();
        return { content: "GATED RESULT" };
      },
    });
    const model = recording([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a" } }] },
      { role: "assistant", content: "DONE" },
    ]);
    const driver = makeDriver({
      model,
      tools: [gatingTool],
      onPermissionAsk: allow,
      cron: { takeInjection: () => cronQueue.shift() } as unknown as AgentDriverOptions["cron"],
      peer: { takeInjection: () => peerQueue.shift(), approvalSink: { current: undefined }, stop: async () => {} } as unknown as AgentDriverOptions["peer"],
      monitor: { takeInjection: () => monitorQueue.shift(), pending: () => [], stop: () => {} } as unknown as AgentDriverOptions["monitor"],
      companion: { takeInjection: () => companionQueue.shift() },
    });
    arm = () => {
      cronQueue.push("[cron due] run the backup");
      peerQueue.push("[peer message from web-a7 — test]\nhello");
      monitorQueue.push("[monitor] command exited 1");
      companionQueue.push(`${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：`);
      driver.submit("USER STEER");
    };
    driver.submit("go");
    await until(() => driver.getStatus().busy === false, "run to finish");
    const tail = model.inputs[1]!.messages.map((m) => (m.role === "user" ? m.content : `(${m.role})`));
    const idxUser = tail.findIndex((c) => c === "USER STEER");
    const idxCron = tail.findIndex((c) => c === "[cron due] run the backup");
    const idxPeer = tail.findIndex((c) => c.startsWith("[peer message from web-a7"));
    const idxMonitor = tail.findIndex((c) => c === "[monitor] command exited 1");
    for (const [label, idx] of [["user", idxUser], ["cron", idxCron], ["peer", idxPeer], ["monitor", idxMonitor]] as const) {
      expect(idx, `${label} message drained`).toBeGreaterThanOrEqual(0);
    }
    expect(idxUser).toBeLessThan(idxCron);
    expect(idxCron).toBeLessThan(idxPeer);
    expect(idxPeer).toBeLessThan(idxMonitor);
    // Plan8 T3（park-and-defer）：run 中途轮界永不消费 directive——本 run 的
    // 任何消息不含 [脉搏·显化] 前缀；注入停泊 runtime 单槽，settle 后由
    // companionSeam（idle 轮间面）起自己的轮（第三拍，directive 成轮文本）。
    const idxCompanionThisRun = tail.findIndex((c) => c.startsWith(COMPANION_DIRECTIVE_PREFIX));
    expect(idxCompanionThisRun).toBe(-1);
    await until(() => model.inputs.length >= 3, "companion run starts via idle seam", 10_000);
    expect(
      model.inputs[2]!.messages.some((m) => m.role === "user" && m.content.startsWith(COMPANION_DIRECTIVE_PREFIX)),
    ).toBe(true);
    await until(() => driver.getStatus().busy === false, "companion run settles");
    driver.dispose();
  });

  it("cron/peer/monitor 皆空时 companion 也不被 mid-run 取（Plan8 T3）；idle 后 seam 起轮消费恰一次", async () => {
    const cronQueue: string[] = [];
    const peerQueue: string[] = [];
    const monitorQueue: string[] = [];
    const companionQueue: string[] = [`${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：`];
    let taken = 0;
    const gatingTool: Tool = buildTool({
      name: "read_file",
      description: "gated read",
      parameters: readParams,
      execute: async () => {
        taken += 1;
        return { content: "ok" };
      },
    });
    const model = recording([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a" } }] },
      { role: "assistant", content: "DONE" },
      { role: "assistant", content: "PULSE-DONE" },
    ]);
    const driver = makeDriver({
      model,
      tools: [gatingTool],
      onPermissionAsk: allow,
      cron: { takeInjection: () => cronQueue.shift() } as unknown as AgentDriverOptions["cron"],
      peer: { takeInjection: () => peerQueue.shift(), approvalSink: { current: undefined }, stop: async () => {} } as unknown as AgentDriverOptions["peer"],
      monitor: { takeInjection: () => monitorQueue.shift(), pending: () => [], stop: () => {} } as unknown as AgentDriverOptions["monitor"],
      companion: { takeInjection: () => companionQueue.shift() },
    });
    // Plan8 T3：三车道空也**不被 mid-run 取**——park-and-defer：注入停在
    // runtime 单槽（no-catch-up 保序），本 run 请求字节零 directive 前缀。
    driver.submit("go");
    await until(() => driver.getStatus().busy === false, "run to finish");
    expect(taken).toBe(1);
    const drained = model.inputs[1]!.messages.filter((m) => m.role === "user").map((m) => m.content);
    expect(drained.some((c) => c.startsWith(COMPANION_DIRECTIVE_PREFIX))).toBe(false);
    expect(companionQueue).toHaveLength(1); // 未消费——停泊兑现的凭据
    // settle 后 idle seam 起自己的轮（消费恰一次）；此后队列空 → seam 零产出。
    await until(() => model.inputs.length >= 3, "companion run starts via idle seam", 10_000);
    expect(
      model.inputs[2]!.messages.some((m) => m.role === "user" && m.content.startsWith(COMPANION_DIRECTIVE_PREFIX)),
    ).toBe(true);
    await until(() => driver.getStatus().busy === false, "companion run settles");
    expect(companionQueue).toEqual([]);
    driver.dispose();
  });
});

// ---------------------------------------------------------------------------
// 2. 出厂 off 模式 —— drain 恒 undefined（零 beat 零注入的结构面）。
// ---------------------------------------------------------------------------

describe("T6 — off 模式零注入", () => {
  const BASE_NOW = Date.UTC(2026, 10, 17, 10, 0, 0);

  it("强停滞信号 + off 模式 → tick 零 beat 零痕迹，takeInjection 恒 undefined", async () => {
    const stallSignals = (_nowMs: number): SignalInputs => ({
      nowMs: BASE_NOW,
      mission: { active: true, oldestTodoSinceMs: BASE_NOW - 4 * 86_400_000 },
      goal: { active: true, budgetRemaining: true, lastSettlementMs: BASE_NOW - 4 * 86_400_000 },
    });
    const runtime = createCompanionRuntime({
      rootDir: root,
      now: () => BASE_NOW,
      ownerId: "t6-off",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    expect(runtime.getMode()).toBe("off"); // 出厂 mode
    const r = await runtime.tick();
    expect(r.acted).toBe(false);
    expect(r.reason).toBe("off");
    expect(r.owner).toBe(false); // R1：off 零痕迹早退——不选主（选举延迟到首个非 off tick）
    expect(r.injectionQueued).toBe(false);
    expect(runtime.takeInjection()).toBeUndefined();
    expect(runtime.takeInjection()).toBeUndefined(); // drain 幂等：再取还是空
    // 零痕迹：整个 .wudao/companion/ 目录不出现（无 owner/circuits/events/budget）。
    await expect(stat(join(root, ".wudao", "companion"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("同信号下 mode=signal 才产生注入与落盘（对照面：off 的 undefined 不是读坏）", async () => {
    const stallSignals = (_nowMs: number): SignalInputs => ({
      nowMs: BASE_NOW,
      mission: { active: true, oldestTodoSinceMs: BASE_NOW - 4 * 86_400_000 },
      goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
    });
    const runtime = createCompanionRuntime({
      rootDir: root,
      now: () => BASE_NOW,
      ownerId: "t6-on",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    runtime.setMode("signal");
    const r = await runtime.tick();
    expect(r.acted).toBe(true);
    expect(r.reason).toBe("beat");
    const injection = runtime.takeInjection();
    expect(injection).toBeDefined();
    expect(injection!.startsWith(COMPANION_DIRECTIVE_PREFIX)).toBe(true); // 注入文本=directive 格式
    expect(utcDay(BASE_NOW)).toBe("2026-11-17");
    // 非 off tick 才落盘：目录出现，owner/circuits/events 各就各位。
    const dir = join(root, ".wudao", "companion");
    await expect(stat(dir)).resolves.toBeInstanceOf(Object);
    await expect(readFile(join(dir, "owner.json"), "utf8")).resolves.toContain("t6-on");
    await expect(readFile(join(dir, "circuits.json"), "utf8")).resolves.toContain("dfb");
    await expect(readFile(join(dir, "events.jsonl"), "utf8")).resolves.toContain("\"kind\":\"beat\"");
  });
});

// ---------------------------------------------------------------------------
// 3. companion turn 工具白名单 —— 真 buildToolSet 组装后过滤（实名断言）。
// ---------------------------------------------------------------------------

describe("T6 — companion turn 工具面白名单", () => {
  const fakeModel: ModelClient = {
    async generate() { throw new Error("not called in this test"); },
  };

  it("真组装面过滤后：含只读族（Plan8.9：schedule_wakeup 出列——arm 档退役），不含 write/edit/shell/任务派发族", () => {
    const full = buildToolSet({
      workspaceRoot: root,
      model: fakeModel,
      canUseTool: async () => ({ kind: "allow" }),
      contextWindowTokens: 200_000,
      // 只读族的可选挂载全开（goal/mission/loop/memory 面）——过滤按实名匹配，
      // 未挂载的名字自然缺席。
      loop: { getController: () => undefined },
      mission: { getController: () => undefined },
      goalFace: { getRuntime: () => undefined },
      longtermMemory: { store: { load: async () => [], append: async () => {} } as never },
    });
    const fullNames = full.map((t) => t.name);
    for (const must of ["read_file", "glob", "grep", "list_dir", "outline", "memory_search", "mission_know", "goal", "schedule_wakeup", "write_file", "edit", "shell", "task", "run_script"]) {
      expect(fullNames, `组装面应含 ${must}`).toContain(must);
    }
    const filtered = filterCompanionTurnTools(full);
    const names = filtered.map((t) => t.name);
    // 白名单内（实名）……memory_save 是 Plan4 T5 新纳——教训沉淀是反思三产物之一
    //（companion 轮自沉淀走 repl 收口底层，工具面 memory_save 供轮内自查补记）。
    for (const keep of ["read_file", "glob", "grep", "list_dir", "outline", "memory_search", "memory_save", "mission_know", "goal", "web_fetch"]) {
      expect(names, `companion turn 应保留 ${keep}`).toContain(keep);
    }
    // ……白名单外一律不装载（fail-closed：write/edit/shell/任务派发族全排除；
    // memory_forget 不纳——companion 轮只沉淀不遗忘）。
    // web_fetch 曾在禁载名单——Plan8.9 终拍翻案（用户令「用浏览器或 curl」：零配置
    // 取页面是伴侣轮「查新闻/看看某页」的动作面）。
    for (const banned of ["write_file", "edit", "shell", "task", "run_script", "python_kernel", "todo_write", "notebook", "constitution_suggest", "shell_start", "shell_read", "shell_stop", "message_parent", "mission_plan", "mission_next", "mission_complete", "mission_fail", "mission_start", "memory_forget"]) {
      expect(names, `companion turn 不得装载 ${banned}`).not.toContain(banned);
    }
    // 白名单闭包：过滤结果 ⊆ 白名单（按名核对，宁缺勿滥）。
    for (const n of names) expect(COMPANION_TURN_TOOL_NAMES.has(n)).toBe(true);
    // 顺序保持组装序（会话的相对字节序不动）。
    const fullIdx = fullNames.indexOf("grep");
    const filteredIdx = names.indexOf("grep");
    expect(filteredIdx).toBeGreaterThanOrEqual(0);
    expect(names.indexOf("read_file")).toBeLessThan(names.indexOf("glob"));
  });

  it("过滤是纯函数：输入数组不被改写", () => {
    const tools = [
      buildTool({ name: "read_file", description: "r", parameters: readParams, execute: async () => ({ content: "ok" }) }),
      buildTool({ name: "write_file", description: "w", parameters: readParams, execute: async () => ({ content: "ok" }) }),
    ];
    const out = filterCompanionTurnTools(tools);
    expect(out.map((t) => t.name)).toEqual(["read_file"]);
    expect(tools.map((t) => t.name)).toEqual(["read_file", "write_file"]);
  });
});

// ---------------------------------------------------------------------------
// 4. 注入文本前缀门 —— [脉搏·显化] 开头才被认作 companion turn（防误标）。
// ---------------------------------------------------------------------------

describe("T6 — companion turn 认定（前缀门）", () => {
  it("directive 前缀开 → 认；其余一律不认", () => {
    expect(isCompanionDirectiveText(`${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n- 念头：pressure:self-check`)).toBe(true);
    // 其它车道的注入格式一律不认。
    expect(isCompanionDirectiveText("[cron due] run the backup")).toBe(false);
    expect(isCompanionDirectiveText("[peer message from web-a7 — test]\nhello")).toBe(false);
    expect(isCompanionDirectiveText("[monitor] command exited 1")).toBe(false);
    // 无括号 / 前缀在中间 / 空串 —— 都不是。
    expect(isCompanionDirectiveText("脉搏·显化 你心里有个念头在长大：")).toBe(false);
    expect(isCompanionDirectiveText(`xx ${COMPANION_DIRECTIVE_PREFIX} 前缀不在开头`)).toBe(false);
    expect(isCompanionDirectiveText("")).toBe(false);
  });

  it("真 formatDirective 产物过门（模板同步钉）", async () => {
    const { formatDirective } = await import("@wudao-org/companion");
    const directive = formatDirective({
      beamId: "beam-1", source: "pressure", topic: "self-check", salience: 0.42,
      contextRef: "ctx-1", eventRefs: ["beat-2026-11-17-1"], memoryRefs: [], preFocus: [],
      gainTier: "speak", budgetAskPermil: 40, tuple: {
        workspace: "t", domain: "g", actionClass: "think", outcomeBand: "unknown",
        dayOfWeek: 2, hourBand: "morning", daysSinceBucket: "none",
      },
    } as never);
    expect(isCompanionDirectiveText(directive)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 4b. companion turn 认定门（R1 队列化）—— park/claim 行为面。
// ---------------------------------------------------------------------------

describe("T6 R1 — CompanionTurnGate（队列消单槽旁路）", () => {
  const directiveOf = (n: number): string =>
    `${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n- 念头：pressure:self-check#${n}`;

  it("连注两条 → 两轮逐条 claim 命中并出队，第三轮不认", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    gate.park(directiveOf(2));
    expect(gate.pending()).toHaveLength(2);
    // 第一轮：文本 === 队列头 → 认 + 出队（单槽 armed 在这里会把第二条认漏）。
    expect(gate.claim(directiveOf(1))).toBe(true);
    expect(gate.pending()).toEqual([directiveOf(2)]);
    // 第二轮：第二条是新的头 → 照样认（旁路修复的行为面）。
    expect(gate.claim(directiveOf(2))).toBe(true);
    expect(gate.pending()).toEqual([]);
    // 队列空 → 不认。
    expect(gate.claim(directiveOf(1))).toBe(false);
  });

  it("人类消息插队 → 不认且队列原样保留；停泊的 directive 终成轮时仍命中", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    // 插队的人类轮（非 directive、也不是队列头）→ 不消耗名额。
    expect(gate.claim("先回答我这个")).toBe(false);
    expect(gate.pending()).toEqual([directiveOf(1)]);
    // 停泊的 directive 终于成轮 → 命中。
    expect(gate.claim(directiveOf(1))).toBe(true);
    expect(gate.pending()).toEqual([]);
  });

  it("头匹配是严格相等：中间文本跳队、乱序 claim 不命中", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    gate.park(directiveOf(2));
    // 直接 claim 第二条（非头）→ 不认、不出队。
    expect(gate.claim(directiveOf(2))).toBe(false);
    expect(gate.pending()).toEqual([directiveOf(1), directiveOf(2)]);
    // 前缀相同但正文不同 → 也不认（严格相等，不是前缀匹配）。
    expect(gate.claim(`${COMPANION_DIRECTIVE_PREFIX} 别的念头`)).toBe(false);
  });

  it("park 只收 directive 格式；cap 4 超容丢新不丢旧", () => {
    const gate = createCompanionTurnGate();
    gate.park("[cron due] run the backup"); // 非 directive → 拒收
    expect(gate.pending()).toEqual([]);
    for (let i = 1; i <= 5; i += 1) gate.park(directiveOf(i));
    expect(gate.pending()).toEqual([directiveOf(1), directiveOf(2), directiveOf(3), directiveOf(4)]);
    // 已 park 的承诺必须兑现：4 条全部可 claim。
    for (let i = 1; i <= 4; i += 1) expect(gate.claim(directiveOf(i))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 5. repl 接线源码钉 —— 两处 drain 链都带最末位 companion；companion 轮走
//    verbatim 提交道并 park 进认定门；runTurn claim + 工具面切换 + 收口恢复；
//    off 模式 tick 前置短路。
// ---------------------------------------------------------------------------

describe("T6 — repl 接线（源码钉）", () => {
  it("steering take 走 park-and-defer 分支（终审 R1），fire-on-idle poll 链尾 companion 最末位", () => {
    const src = replSrc();
    // poll 链（idle 路径，无任务轮可污染）：companion 仍是最末位、同链直排。
    expect(src).toContain(
      "cronRuntime.takeInjection() ?? peerRuntime.takeInjection() ?? monitorRuntime.takeInjection() ?? companionRuntime.takeInjection()",
    );
    // steering 链（mid-run 路径）：companion 段不再链尾直排——独立分支取注入后
    // park 进认定门 + programmatic 提交，返回 undefined（推迟成它自己的轮）。
    expect(src).toContain("const directive = companionRuntime.takeInjection();");
    expect(src).toContain("companionTurnGate.park(directive);");
    expect(src).toContain("programmaticSubmitGate.submit(directive);");
    // 链式表达式（?? companionRuntime.takeInjection()）只余 poll 一处——
    // steering 的 companion 段已拆出链外。
    const chainHits = src.split("?? companionRuntime.takeInjection()").length - 1;
    expect(chainHits).toBe(1);
    // steering 的 companion 分支在 poll 链之前（runTurn 内的 take 先于装配区）。
    const steeringBranch = src.indexOf("const directive = companionRuntime.takeInjection();");
    const pollChain = src.indexOf("?? companionRuntime.takeInjection()");
    expect(steeringBranch).toBeGreaterThan(0);
    expect(steeringBranch).toBeLessThan(pollChain);
  });

  it("companion 注入走 verbatim 提交道并 park 进认定门；runTurn claim + 工具面收口恢复；off 前置短路", () => {
    const src = replSrc();
    // poll 位：前缀命中的注入 park 进队列并走 programmaticSubmitGate（多行不拍平）。
    expect(src).toContain("companionTurnGate.park(injection);");
    // runTurn 位：claim 头匹配（严格相等出队；人类插队不消耗名额）。
    expect(src).toContain("const companionTurn = companionTurnGate.claim(turnText);");
    // 工具面切换 + 收口恢复（session 面 run 之间字节回全量；恢复点在 catch 吞错之后，
    // 抛错轮也复原——恢复行先于 persistRunTail/review fork 等收口读者）。
    expect(src).toContain("state.tools = filterCompanionTurnTools(state.tools);");
    expect(src.indexOf("} catch (err) {")).toBeGreaterThan(0);
    const swapIdx = src.indexOf("state.tools = filterCompanionTurnTools(state.tools);");
    const restoreIdx = src.indexOf("state.tools = toolsBackup;");
    expect(restoreIdx).toBeGreaterThan(swapIdx); // 恢复在切换之后
    // 两道全 off 才前置短路（Plan8 T1：模块总开关 = 任一车道非 off；R1 双保险语义
    // 保留——全静默时连证据刷新都不做）。
    expect(src).toContain("if (!companionRuntime.isAnyLaneActive()) return;");
    // tick 定时器沿 cron 范式 unref。
    expect(src).toContain("companionPoll.unref?.();");
    // rl close 收口停 companion。
    expect(src).toContain("companionRuntime.stop();");
  });
});

// ---------------------------------------------------------------------------
// 5. Plan3 终审 R1 —— steering 首拍竞态的 park-and-defer 守卫（行为面）。
//    场景：beat 在空闲落地（isRunInFlight=false 时 tick 出注入）后用户立即
//    提交——任务轮 mid-run 的 steering drain 取到注入。修复前：注入以 steering
//    用户消息泄入任务轮（无白名单无 gate claim，破字节全等）。修复后：本拍恒
//    undefined，注入 park 进认定门 + programmatic 提交（busy FIFO 排队），
//    收口 drain 成轮后 claim 头命中 → companion turn 认定（白名单工具面轮）。
// ---------------------------------------------------------------------------

describe("Plan3 终审 R1 — steering 首拍 park-and-defer（行为面）", () => {
  const BASE_NOW = Date.UTC(2026, 10, 17, 12, 0, 0);
  const stallSignals = (_nowMs: number): SignalInputs => ({
    nowMs: BASE_NOW,
    mission: { active: true, oldestTodoSinceMs: BASE_NOW - 4 * 86_400_000 },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  });

  // beat 在空闲落地的 runtime（注入已在队）——首拍竞态窗口的注入侧事实。
  async function runtimeWithQueuedInjection(): Promise<ReturnType<typeof createCompanionRuntime>> {
    const runtime = createCompanionRuntime({
      rootDir: root,
      now: () => BASE_NOW,
      ownerId: "r1-steering",
      readSignals: stallSignals,
      readActivity: () => ({ activityMs: 0, idleMs: 0 }),
      isRunInFlight: () => false,
    });
    runtime.setMode("signal");
    const r = await runtime.tick();
    expect(r.injectionQueued).toBe(true);
    return runtime;
  }

  it("mid-run drain 拿到注入 → take 恒 undefined 且注入被 park+提交；收口成轮后 claim 命中", async () => {
    const runtime = await runtimeWithQueuedInjection();
    const gate = createCompanionTurnGate();
    let busy = true; // mid-run：activeGen !== null（gate 的 isBusy 同源事实）
    const started: string[] = [];
    const submitGate = createProgrammaticSubmitGate(
      (text) => { started.push(text); },
      () => busy,
    );
    const cronQueue: string[] = [];
    const peerQueue: string[] = [];
    const monitorQueue: string[] = [];
    // repl steering take 的新形状（repl.ts 终审 R1 的逐句镜像）：前三车道直排，
    // companion 段独立分支 park-and-defer——本拍不消费。
    const steeringTake = (): string | undefined => {
      const injection = cronQueue.shift() ?? peerQueue.shift() ?? monitorQueue.shift();
      if (injection !== undefined) return injection;
      const directive = runtime.takeInjection();
      if (directive !== undefined) {
        gate.park(directive);
        submitGate.submit(directive);
      }
      return undefined;
    };
    const drained = steeringTake();
    // 修复点：不再以 steering 用户消息泄入任务轮。
    expect(drained).toBeUndefined();
    const directive = gate.pending()[0]!;
    expect(directive.startsWith(COMPANION_DIRECTIVE_PREFIX)).toBe(true);
    // busy（任务轮在途）→ programmatic 提交 FIFO 排队，不并发成轮。
    expect(started).toEqual([]);
    expect(submitGate.parked()).toEqual([directive]);
    // 任务轮收口：drain 起轮——提交文本 === 停泊 directive，runTurn 位 claim
    // 头命中 → companion turn 认定（该轮即白名单工具面轮；人类插队文本不等于
    // 头不认——T6 R1 队列测试已钉）。
    busy = false;
    submitGate.settleDrain();
    expect(started).toEqual([directive]);
    expect(gate.claim(started[0]!)).toBe(true);
    expect(gate.pending()).toEqual([]);
    // 取尽后再 drain：无产出、无重复提交。
    expect(steeringTake()).toBeUndefined();
    expect(gate.pending()).toEqual([]);
  });

  it("cron/peer/monitor 任一有货 → 链段照旧直排返回（park-and-defer 只改 companion 段）", async () => {
    const runtime = await runtimeWithQueuedInjection();
    const gate = createCompanionTurnGate();
    const submitGate = createProgrammaticSubmitGate(() => {}, () => true);
    const cronQueue = ["[cron due] run the backup"];
    const peerQueue: string[] = [];
    const monitorQueue: string[] = [];
    const steeringTake = (): string | undefined => {
      const injection = cronQueue.shift() ?? peerQueue.shift() ?? monitorQueue.shift();
      if (injection !== undefined) return injection;
      const directive = runtime.takeInjection();
      if (directive !== undefined) {
        gate.park(directive);
        submitGate.submit(directive);
      }
      return undefined;
    };
    // 前车道照旧直排（cron 注入仍是 steering 用户消息——它本就该是）。
    expect(steeringTake()).toBe("[cron due] run the backup");
    // companion 段未被触碰：注入仍在 runtime 队列、认定门空。
    expect(gate.pending()).toEqual([]);
    expect(submitGate.parked()).toEqual([]);
    expect(runtime.takeInjection()).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// 6. M-Within Plan4 T5 — companion 轮收口：pulse_thought 落盘 + 反思教训沉淀。
//    决策函数（settleCompanionTurnOutput——面全注入）直接单测：mock 记忆面断言
//    恰一次调用、无「教训：」标记不落；repl 收口缝本体按 T6/T7 源码钉范式验收
//    （runTurn 收口缝依赖完整 REPL 装配，行为面以决策函数+源码钉双层覆盖）。
// ---------------------------------------------------------------------------

describe("Plan4 T5 — companion 轮收口教训沉淀（决策函数单测）", () => {
  const reflectDirective = (kind = "task-red", title = "mission:m1"): string =>
    `${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n` +
    `- 念头：memory:reflect:${kind}:${title}\n` +
    `- 强度：0.80（档位由确定性政策定，模型不自决）\n` +
    `- 证据：ctx=…；events=affect-mission-m1-gate-red；memories=-\n` +
    `请显化为：① 这念头到底是什么 ② 值不值得行动 ③ 若值得给行动提案。`;
  const moodDirective = `${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n- 念头：mood:mood:低落+挂念\n- 强度：0.59（档位由确定性政策定，模型不自决）`;

  interface ThoughtRow { readonly id: string; readonly topic: string; readonly text: string; readonly createdAtMs: number }
  interface LessonRow { readonly kind: string; readonly text: string; readonly tags: readonly string[] }
  interface EventRow { readonly sourceId: string; readonly kind: string; readonly payload: unknown; readonly atMs: number }

  function mockFaces(): { thoughts: ThoughtRow[]; lessons: LessonRow[]; notices: string[]; spokenEvents: EventRow[]; appendThought: (t: ThoughtRow) => Promise<boolean>; saveLesson: (l: LessonRow) => Promise<void>; emitNotice: (text: string) => void; appendSpokenEvent: (e: EventRow) => Promise<boolean> } {
    const thoughts: ThoughtRow[] = [];
    const lessons: LessonRow[] = [];
    const notices: string[] = [];
    const spokenEvents: EventRow[] = [];
    return {
      thoughts,
      lessons,
      notices,
      spokenEvents,
      appendThought: async (t) => { thoughts.push(t); return true; },
      saveLesson: async (l) => { lessons.push(l); },
      // Plan6 T2 speak 线两新面（收口扩展——本组用例产出均无 [脉搏] 标记，恒 silent）。
      emitNotice: (text) => { notices.push(text); },
      appendSpokenEvent: async (e) => { spokenEvents.push(e); return true; },
    };
  }

  it("反思 directive + 产出含「教训：」行 → thought 落一行 + 记忆面恰一次调用（kind lesson + 固定 tags）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(
      reflectDirective(),
      "复盘：这次红是收尾没跑聚焦测试。\n教训：任务收尾前先跑聚焦测试",
      faces,
      1234,
    );
    // pulse_thought 行照常落（id = directive 哈希、topic 取「念头：」行、text = 产出）。
    expect(faces.thoughts).toHaveLength(1);
    expect(faces.thoughts[0]).toMatchObject({
      topic: "memory:reflect:task-red:mission:m1",
      text: expect.stringContaining("教训："),
      createdAtMs: 1234,
    });
    // 记忆面恰一次调用：kind lesson、text 是标记行内容（trim 后）、tags 固定。
    expect(faces.lessons).toEqual([
      { kind: "lesson", text: "任务收尾前先跑聚焦测试", tags: ["companion", "reflection"] },
    ]);
  });

  it("反思 directive 但产出无「教训：」标记 → thought 照落、记忆面零调用（反思红线：不造）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(reflectDirective(), "复盘：就是运气不好。", faces, 1234);
    expect(faces.thoughts).toHaveLength(1);
    expect(faces.lessons).toEqual([]);
  });

  it("非反思 directive（mood）→ 即使产出带「教训：」行也不沉淀（只落 thought）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(moodDirective, "教训：mood 轮不该写教训", faces, 1234);
    expect(faces.thoughts).toHaveLength(1);
    expect(faces.thoughts[0]).toMatchObject({ topic: "mood:mood:低落+挂念" });
    expect(faces.lessons).toEqual([]);
  });

  it("thought id 幂等：同 directive 重放 id 不变（directive 文本哈希），空产出也落行", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const a = mockFaces();
    const b = mockFaces();
    await settleCompanionTurnOutput(reflectDirective(), "答案 A", a, 1);
    await settleCompanionTurnOutput(reflectDirective(), "答案 B", b, 2);
    expect(a.thoughts[0]!.id).toBe(b.thoughts[0]!.id);
    expect(a.thoughts[0]!.id).toMatch(/^thought-[0-9a-f]+$/);
    // 空产出（中断/异常轮的合成尾）也落 thought——记录是事实，教训抽取自然 null。
    const c = mockFaces();
    await settleCompanionTurnOutput(moodDirective, "", c, 3);
    expect(c.thoughts).toHaveLength(1);
    expect(c.lessons).toEqual([]);
  });

  it("伪造形状的反思 directive（reflect: 后非五类 kind）→ 不认（fail-closed 不猜）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(reflectDirective("catastrophe", "x"), "教训：不该到这", faces, 1);
    expect(faces.thoughts).toHaveLength(1); // thought 仍落（它只是记录）
    expect(faces.lessons).toEqual([]); // 但教训不抽（题材不合法——不猜）
  });
});

// ---------------------------------------------------------------------------
// 7. Plan8 T5 — idle microcompact timer 泄漏修（源码钉）。TDD 期间本文件报
//    `o.monitor?.pending is not a function` unhandled error（T3 预存在）：
//    根因不是五胞胎 seam（dispose 全停），是 idle microcompact 的 1s interval
//    生在裸块里 dispose 够不着——泄漏的 timer 每 CRON_POLL_MS 调 sessionIdle()
//    → 打到测试里缺 pending() 的 monitor 面。修复=timer 外提 + dispose 必清。
// ---------------------------------------------------------------------------

describe("Plan8 T5 — idle microcompact timer 泄漏修（dispose 必清）", () => {
  const driverSrc = (): string =>
    readFileSync(fileURLToPath(new URL("../../engine/src/driver/agent-driver.ts", import.meta.url)), "utf8");

  it("timer 清理收口（dispose 可见域）；dispose 内停（P3 后经 lanes.ts stopIdleCompactTimer）", () => {
    // 内核架构弧 P3 T3.4：空闲清理计时器随车道族外提 agent-driver.ts →
    // driver/lanes.ts（纯搬家）——清理经 stopIdleCompactTimer() 收口，钉串
    // 随迁（形态：lanes 内闭包持 timer + driver dispose 调停）。
    const src = driverSrc();
    const laneSrc = readFileSync(fileURLToPath(new URL("../../engine/src/driver/lanes.ts", import.meta.url)), "utf8");
    expect(laneSrc).toContain("idleCompactClear = () => clearInterval(timer);");
    const disposeIdx = src.indexOf("dispose(): void {");
    const clearIdx = src.indexOf("stopIdleCompactTimer();");
    expect(disposeIdx).toBeGreaterThan(0);
    expect(clearIdx).toBeGreaterThan(disposeIdx); // 清理行落在 dispose 体内
  });
});

describe("Plan4 T5 — repl 收口缝源码钉（runTurn settle 处接线）", () => {
  it("companionTurn 收口块调 settleCompanionTurnOutput：thoughts.append + saveLongtermMemoryGuarded + companion-reflection 源标", () => {
    const src = replSrc();
    const claimedIdx = src.indexOf("companionTurnGate.settleClaimed();");
    expect(claimedIdx).toBeGreaterThan(0);
    // 决策函数在 companionTurn 收口块内（settleClaimed 之后）被调用——从收口位
    // 向后找（函数定义本体在文件前部，indexOf 会先命中它）。
    const settleIdx = src.indexOf("settleCompanionTurnOutput(", claimedIdx);
    expect(settleIdx).toBeGreaterThan(claimedIdx); // 收口块内、让位复位之后
    // 记忆面：thoughts.append（pulse-thoughts.jsonl 幂等行）+ M-Memory 底层 save。
    expect(src).toContain("companionEventsStore.thoughts.append(t)");
    expect(src).toContain("saveLongtermMemoryGuarded(");
    expect(src).toContain("\"companion-reflection\"");
    // off 零反思：收口缝沿用 off 门（mode 门已有，本缝复用）。
    expect(src).toContain("companionRuntime.getMode() !== \"off\"");
  });
});
