// Plan8 Task 3 —— driver 路径 companion turn 工具面过滤 + 让位（补 Plan 3 遗留）。
// 面（沿 companion-byte-equality 的驱动级 harness：createAgentDriver + 行为化
// ModelClient 全量请求捕获；红线 09-09：全程零文件系统写，夹具无 tmpdir 需求）：
//   · park-and-defer：run 中途的 turn-tail steering drain 永不消费 companion
//     注入（用户轮请求字节零 [脉搏·显化] 前缀）；注入停泊在 runtime 单槽，由
//     companionSeam（空闲轮间面）起自己的轮（≤CRON_POLL_MS 延迟）。
//   · 工具面白名单：idle seam 起的 directive 轮工具面 = COMPANION_TURN_TOOL_NAMES
//     过滤快照（保序）；用户轮全量（认轮不误认——用户直输 directive 格式文本
//     也不认）；轮收口三路径（正常/中断/出错）恢复全量面。
//   · 让位：companion 轮在途 + 用户 submit → 恰一次中断（一次闩沿 repl 范式），
//     用户文本随后作为下一轮全量面起跑。
//   · 装配源码钉：三缝（take 不 drain / seam landed park / IIFE claim+swap+恢复
//     / submitCore 让位）形态钉。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildTool,
  type Tool,
  type ModelClient,
  type ModelInput,
  type AssistantMessage,
} from "@wudao-org/core";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriverOptions, AgentDriver } from "../src/driver/agent-driver.js";
import { COMPANION_DIRECTIVE_PREFIX } from "../src/tools.js";
import { petTurnsFromHistory } from "@wudao-org/server";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

/** 迭代等待（seam 轮询 ~1s 一拍——10s 墙钟预算；不冻结时钟，判据全事件化）。 */
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const allow = async () => ({ kind: "allow" as const });

// ---------------------------------------------------------------------------
// 确定性模型冒烟（companion-lane / byte-equality 同型）：行为化逐拍应答 +
// 全量请求捕获（messages/tools 拷贝钉死，杜绝后写覆盖）。
// ---------------------------------------------------------------------------

type Behavior = (input: ModelInput) => Promise<AssistantMessage>;

function behaviorModel(behaviors: readonly Behavior[]): ModelClient & { inputs: ModelInput[] } {
  const inputs: ModelInput[] = [];
  let call = 0;
  return {
    inputs,
    async generate(input: ModelInput) {
      inputs.push({ ...input, messages: [...input.messages], tools: [...input.tools] });
      const b = behaviors[call];
      call += 1;
      if (b === undefined) throw new Error(`scripted behaviors exhausted at call ${call}`);
      return b(input);
    },
  };
}

const reply = (text: string): Behavior => async () => ({ role: "assistant", content: text });

/** 挂起至 abort：唯一出口是 input.signal（driver interrupt → run AbortController）。
 *  10s 兜底拒绝防测试挂死（signal 永不到 = 用例本身错——快败优于超时）。 */
const hangUntilAbort: Behavior = (input) => new Promise<never>((_, reject) => {
  const err = Object.assign(new Error("test abort"), { name: "AbortError" });
  if (input.signal?.aborted) return reject(err);
  input.signal?.addEventListener("abort", () => reject(err), { once: true });
  setTimeout(() => reject(new Error("hang-timeout: abort signal never fired")), 10_000).unref?.();
});

const boom: Behavior = async () => {
  throw new Error("boom");
};

// ---------------------------------------------------------------------------
// 工具面探针：白名单三名（read_file/grep/memory_save）+ 白名单外两名
//（write_file/shell）。顺序敏感——filterCompanionTurnTools 保序，断言依赖原序。
// ---------------------------------------------------------------------------

const FULL_FACE = ["read_file", "grep", "memory_save", "write_file", "shell"] as const;
const COMPANION_FACE = ["read_file", "grep", "memory_save"] as const;

function probeTools(onToolExecute?: () => void): Tool[] {
  const mk = (name: string): Tool =>
    buildTool({
      name,
      description: `probe ${name}`,
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => {
        onToolExecute?.();
        return { content: `${name} ok` };
      },
    });
  return FULL_FACE.map((n) => mk(n));
}

const names = (input: ModelInput): readonly string[] => input.tools.map((t) => t.name);

// ---------------------------------------------------------------------------
// companion 注入车道桩（pet runtime 的 takeInjection 单槽最小面）。
// ---------------------------------------------------------------------------

function fakeLane(): {
  offer: (text: string) => void;
  face: { takeInjection(): string | undefined };
} {
  let pending: string | undefined;
  return {
    offer: (text) => { pending = text; },
    face: {
      takeInjection: () => {
        const t = pending;
        pending = undefined;
        return t;
      },
    },
  };
}

const directive = (n = 1): string =>
  `${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n- 念头：pressure:self-check#${n}`;

function makeDriver(model: ModelClient, lane: { takeInjection(): string | undefined }, onToolExecute?: () => void): AgentDriver {
  return createAgentDriver({
    systemPrompt: "You are a probe agent.",
    summarize: (_n: string, i: Record<string, unknown>) => JSON.stringify(i).slice(0, 60),
    model,
    tools: probeTools(onToolExecute),
    onPermissionAsk: allow,
    companion: lane,
  } as AgentDriverOptions);
}

// ---------------------------------------------------------------------------
// 1. 工具面白名单快照（driver 路径）+ 正常路径恢复 + 认轮不误认。
// ---------------------------------------------------------------------------
describe("Plan8 T3 — companion 轮工具面白名单（driver 路径）", () => {
  it("(a) idle seam 起的 directive 轮工具面=白名单保序快照；settle 恢复全量（正常路径）；用户轮全量", async () => {
    const lane = fakeLane();
    const model = behaviorModel([reply("[脉搏] 陪着你"), reply("USER-DONE"), reply("USER-DONE-2")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(1));
    await until(() => model.inputs.length >= 1, "companion run starts via idle seam");
    expect(names(model.inputs[0]!)).toEqual([...COMPANION_FACE]);
    await until(() => driver.getStatus().busy === false, "companion run settles");
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]); // 恢复：正常路径
    // 用户轮：全量面（白名单过滤绝不泄进用户轮）。
    driver.submit("普通用户问题");
    await until(() => model.inputs.length >= 2, "user run starts");
    expect(names(model.inputs[1]!)).toEqual([...FULL_FACE]);
    await until(() => driver.getStatus().busy === false, "user run settles");
    // 认轮不误认（另一侧）：用户直输 directive 格式文本 → gate 空 → 不认 → 全量面。
    driver.submit(`${COMPANION_DIRECTIVE_PREFIX} 用户手打的脉搏文本`);
    await until(() => model.inputs.length >= 3, "second user run starts");
    expect(names(model.inputs[2]!)).toEqual([...FULL_FACE]);
    await until(() => driver.getStatus().busy === false, "second user run settles");
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]);
    driver.dispose();
  });

  it("(b) 中断路径：companion 轮在途 interrupt → 收口恢复全量", async () => {
    const lane = fakeLane();
    const model = behaviorModel([hangUntilAbort, reply("NEXT-DONE")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(2));
    await until(() => model.inputs.length >= 1, "companion run starts");
    expect(names(model.inputs[0]!)).toEqual([...COMPANION_FACE]);
    driver.interrupt();
    await until(() => driver.getStatus().busy === false, "aborted run settles");
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]); // 恢复：中断路径
    driver.dispose();
  });

  it("(c) 出错路径：companion 轮模型报错 → 收口恢复全量", async () => {
    const lane = fakeLane();
    const model = behaviorModel([boom]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(3));
    await until(() => model.inputs.length >= 1, "companion run starts");
    expect(names(model.inputs[0]!)).toEqual([...COMPANION_FACE]);
    await until(() => driver.getStatus().busy === false, "failed run settles");
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]); // 恢复：出错路径
    driver.dispose();
  });
});

// ---------------------------------------------------------------------------
// 2. park-and-defer —— run 中途轮界永不消费 directive。
// ---------------------------------------------------------------------------
describe("Plan8 T3 — turn-tail mid-run drain park（不消费）", () => {
  it("用户轮在途 offer 的 directive：用户轮两拍字节零前缀零白名单；settle 后 idle seam 起自己的白名单轮", async () => {
    const lane = fakeLane();
    let offered = false;
    const offerMidRun = (): void => {
      if (offered) return;
      offered = true;
      lane.offer(directive(7)); // 恰在用户轮的模型两拍之间（工具执行中段——旧泄点下一拍即 take）
    };
    const model = behaviorModel([
      async () => ({ role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: {} }] }),
      reply("TASK-DONE"),
      reply("[脉搏] 停泊后起轮"),
    ]);
    const driver = makeDriver(model, lane.face, offerMidRun);
    driver.submit("读一下文件");
    await until(() => model.inputs.length >= 2 && driver.getStatus().busy === false, "user run settles (two calls)");
    // 主车道字节纯净：用户轮的任何请求不含 directive 前缀，工具面保持全量。
    for (const input of model.inputs.slice(0, 2)) {
      expect(JSON.stringify(input.messages)).not.toContain(COMPANION_DIRECTIVE_PREFIX);
      expect(names(input)).toEqual([...FULL_FACE]);
    }
    // 停泊兑现：注入不被用户轮吃掉——idle seam 起自己的 companion 轮（第三拍，
    // 白名单面 + directive 成为本轮 user 文本）。
    await until(() => model.inputs.length >= 3, "companion run starts after idle");
    expect(names(model.inputs[2]!)).toEqual([...COMPANION_FACE]);
    expect(JSON.stringify(model.inputs[2]!.messages)).toContain(COMPANION_DIRECTIVE_PREFIX);
    await until(() => driver.getStatus().busy === false, "companion run settles");
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]);
    driver.dispose();
  });
});

// ---------------------------------------------------------------------------
// 3. 让位 —— companion 轮在途 + 用户 submit → 恰一次中断。
// ---------------------------------------------------------------------------
describe("Plan8 T3 — 让位（一次闩，沿 repl 范式）", () => {
  it("companion 轮在途 submit → 中断恰一次（回执唯一）；闩内第二条零动作；用户轮全量面接续起跑", async () => {
    const lane = fakeLane();
    const model = behaviorModel([hangUntilAbort, reply("A-DONE"), reply("B-DONE")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(4));
    await until(() => model.inputs.length >= 1, "companion run starts");
    expect(names(model.inputs[0]!)).toEqual([...COMPANION_FACE]);
    driver.submit("用户插话A"); // 让位：abort 在途 companion 轮 + 文本照常排队
    driver.submit("用户插话B"); // 同轮闩内第二条：不再让位（闩沿 repl 范式）
    await until(() => model.inputs.length >= 2, "user turn A starts after yield");
    expect(names(model.inputs[1]!)).toEqual([...FULL_FACE]);
    expect(JSON.stringify(model.inputs[1]!.messages)).toContain("用户插话A");
    await until(() => driver.getStatus().busy === false, "runs settle");
    // 第二条停泊文本到达模型（driver 语义：在途停泊可作下一轮的 steer 并入本
    // 轮——M14 steering；断言到达 + 所在请求全量面，不断言独立成轮）。
    const bInput = model.inputs.find((i) => JSON.stringify(i.messages).includes("用户插话B"));
    expect(bInput).toBeDefined();
    expect(names(bInput!)).toEqual([...FULL_FACE]);
    // 恰一次：让位回执唯一（闩内第二条不双发）。
    const yieldNotices = driver
      .getHistory()
      .filter((e) => e.kind === "notice" && e.text.includes("已让位"));
    expect(yieldNotices).toHaveLength(1);
    // 让位=中断路径的收口恢复同样成立。
    expect(driver.state.tools.map((t) => t.name)).toEqual([...FULL_FACE]);
    driver.dispose();
  });
});

// ---------------------------------------------------------------------------
// 3.5 Plan8.6 —— 念头不进对话面（用户令 09-11）。
//   用户只看它最终形成的东西：伴侣轮的注入指令/内心推理/静默产出都不进
//   对话历史；只有「说出」档（行首 [脉搏]）剥掉协议标记后落一行 assistant。
// ---------------------------------------------------------------------------
describe("Plan8.6 — 伴侣轮只露最终产出（念头不进对话）", () => {
  it("(a) silent 轮：历史零 user 行（注入指令不落）、零 assistant 行、零 💓 念头通知", async () => {
    const lane = fakeLane();
    const model = behaviorModel([reply("（沉淀：这个念头我记下了）"), reply("USER-DONE")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(11));
    await until(() => model.inputs.length >= 1, "companion run starts");
    await until(() => driver.getStatus().busy === false, "companion run settles");
    const hist = driver.getHistory();
    // 注入指令不落 user 行：模型确实收到了（输入捕获），但对话面没有。
    expect(JSON.stringify(model.inputs[0]!.messages)).toContain(COMPANION_DIRECTIVE_PREFIX);
    expect(hist.filter((e) => e.kind === "user")).toHaveLength(0);
    // silent 产出不落 assistant 行（沉淀档=不说话）。
    expect(hist.filter((e) => e.kind === "assistant")).toHaveLength(0);
    // 念头文本不再以通知行印出（旧形态：`💓 [脉搏·显化] 你心里有个念头在长大：`）。
    expect(hist.filter((e) => e.kind === "notice" && e.text.includes("你心里有个念头在长大"))).toHaveLength(0);
    driver.submit("普通用户问题");
    await until(() => model.inputs.length >= 2, "user run starts");
    await until(() => driver.getStatus().busy === false, "user run settles");
    // 用户轮的 user 行照常（门只认伴侣注入文本，不误杀真人提问）。
    expect(driver.getHistory().filter((e) => e.kind === "user").map((e) => (e as { text: string }).text)).toEqual(["普通用户问题"]);
    driver.dispose();
  });

  it("(b) speak 轮：行首 [脉搏] 剥标记后落一行 assistant（宠物窗自述格的唯一来源）", async () => {
    const lane = fakeLane();
    const model = behaviorModel([reply("[脉搏] 今天有条新闻挺有意思，说给你听。")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(12));
    await until(() => model.inputs.length >= 1, "companion run starts");
    await until(() => driver.getStatus().busy === false, "companion run settles");
    const hist = driver.getHistory();
    expect(hist.filter((e) => e.kind === "user")).toHaveLength(0); // 念头仍不落
    const answers = hist.filter((e) => e.kind === "assistant") as { text: string }[];
    expect(answers).toHaveLength(1);
    expect(answers[0]!.text).toBe("今天有条新闻挺有意思，说给你听。"); // 协议标记剥掉
    driver.dispose();
  });

  it("(c) 实时流面同款门：伴侣轮的正文/推理不进 live（宠物窗思考态不泄念头）", async () => {
    const src = readFileSync(fileURLToPath(new URL("../../engine/src/driver/agent-driver.ts", import.meta.url)), "utf8");
    // 两条 delta 分支都受 companionTurnInFlight 门控（形态钉——live 面是宠物窗
    // 思考态/流式正文的唯一来源）。
    expect(src).toContain('case "reasoning_delta":');
    const reasonIdx = src.indexOf('case "reasoning_delta":');
    const answerIdx = src.indexOf('case "assistant_delta":');
    expect(reasonIdx).toBeGreaterThan(0);
    expect(answerIdx).toBeGreaterThan(reasonIdx);
    const win = src.slice(reasonIdx, answerIdx + 900);
    expect(win).toContain("companionTurnInFlight");
  });

  it("(d) 2026-12-03 终审 C1 红钉：speak 轮落史后，UI 史脸投影还原说出拍（一句一泡）", async () => {
    // 生产者契约（本文件 (b) 钉的形状）：speak 轮落史时 [脉搏] 标记已剥——
    // UI 史脸上是未标记的无引导者 assistant 行。消费侧 server 投影
    // （petTurnsFromHistory，宠物窗拉链与归档中继共用的判据）必须把这种行
    // 判为说出拍；旧「行首标记=说话」判在真实生产者形状上全灭（每条说出拍
    // 被当沉默丢弃——宠物窗与归档会话的说话全部凭空消失，拉链泡永不弹）。
    // 跨包 import @wudao-org/server（与运行时同解析面）——本钉对预修投影红。
    const lane = fakeLane();
    const model = behaviorModel([reply("[脉搏] 今天有条新闻挺有意思，说给你听。")]);
    const driver = makeDriver(model, lane.face);
    lane.offer(directive(13));
    await until(() => model.inputs.length >= 1, "companion run starts");
    await until(() => driver.getStatus().busy === false, "companion run settles");
    expect(petTurnsFromHistory(driver.getHistory())).toEqual([
      { q: "", a: "今天有条新闻挺有意思，说给你听。", spoken: true },
    ]);
    driver.dispose();
  });
});

// ---------------------------------------------------------------------------
// 4. 装配源码钉 —— 三缝形态（后续漂移即红）。
// ---------------------------------------------------------------------------
describe("Plan8 T3 — agent-driver 装配源码钉", () => {
  const src = (): string =>
    readFileSync(fileURLToPath(new URL("../../engine/src/driver/agent-driver.ts", import.meta.url)), "utf8");

  it("mid-run steering take 不再 drain companion（旧泄点删除）", () => {
    expect(src()).not.toContain("const companionText = o.companion?.takeInjection()");
  });

  it("companionSeam landed：park + startRun（idle seam 通道起轮）", () => {
    // 内核架构弧 P3 T3.4：companion 车道装配外提 agent-driver.ts →
    // driver/lanes.ts（纯搬家）——钉串随迁，语义不变。
    const laneSrc = readFileSync(fileURLToPath(new URL("../../engine/src/driver/lanes.ts", import.meta.url)), "utf8");
    expect(laneSrc).toContain("companionTurnGate.park(pulse)");
  });

  it("run IIFE：claim + 白名单交换 + finally 恢复/settleClaimed", () => {
    const s = src();
    expect(s).toContain("companionTurnGate.claim(text)");
    expect(s).toContain("state.tools = filterCompanionTurnTools(state.tools)");
    expect(s).toContain("companionTurnGate.settleClaimed()");
  });

  it("submitCore busy 臂：让位判定（一次闩）", () => {
    expect(src()).toContain("companionYield.maybeYield()");
  });
});
