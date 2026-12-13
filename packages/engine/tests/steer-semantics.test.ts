// 会话流四修 Task 4 — steer 语义（spec §3 用户裁定）：
//   缺省 queue —— busy 提交停车 steering 队列，在飞模型流跑到自然结束，
//                 排队文本在 settle 后成为下一条 user 消息；
//   显式 now   —— busy 提交停车 + 立即抢占在飞流（124b 现状语义收窄为档位，
//                 stream_preempted 审计路径照旧）；
//   steerNow   —— 已停车条目的按条抢占：(index, text) CAS 寻址（同 α2
//                 recallSteer 的同帧下标+文本——队列是 string[]，存储不改），
//                 命中触发抢占返回 true，miss 返回 false 且不触发。
// 假流范式抄 core arc124b-stream-preempt.test.ts（park-on-abort 的
// preemptable model）；driver 装配范式抄 cli steering-recall.test.ts。
import { describe, it, expect } from "vitest";
import type { ModelClient, ModelInput, ModelStreamEvent } from "@wudao-org/core";
import { createAgentDriver, type AgentDriver } from "../src/driver/agent-driver.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";

// 引擎单测的最小装配：driver 的 startRun/错误面只经 providerPort 取三件
// （escalation 阶梯 / 单档上限 / fallback 轨迹文案）——测试假流模型不走
// 真实 provider，全给缺席值（≡ 无阶梯：nudge-only，字节等价缺省）。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
} as unknown as ProviderPort);

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

/** The preemptable fake: call 1 streams a reasoning+text prefix then PARKS —
 * until release() (自然结束：续流到 done) or the request's (composite) abort
 * 信号 fires (抢占：以 AbortError 拒绝，provider 缝的形状). Later calls
 * (post-preempt re-call / settle follow-up run) complete naturally. Every
 * call's ModelInput is recorded; aborts counts the preempted first calls. */
function parkedModel(): {
  model: ModelClient;
  inputs: ModelInput[];
  release: () => void;
  isParked: () => boolean;
  aborts: () => number;
} {
  const inputs: ModelInput[] = [];
  let releaseFn: (() => void) | null = null;
  let abortCount = 0;
  const model: ModelClient = {
    async generate() {
      return { role: "assistant", content: "非流式回退" };
    },
    async *stream(input: ModelInput): AsyncGenerator<ModelStreamEvent> {
      inputs.push(input);
      yield { type: "reasoning_delta", text: "思考前缀" };
      yield { type: "text_delta", text: "部分回答" };
      if (inputs.length === 1) {
        const outcome = await new Promise<"released" | "aborted">((resolveP) => {
          releaseFn = () => resolveP("released");
          input.signal?.addEventListener("abort", () => resolveP("aborted"));
        });
        releaseFn = null;
        if (outcome === "aborted") {
          abortCount += 1;
          throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
        }
      }
      yield { type: "done", message: { role: "assistant", content: `答#${inputs.length}` } };
    },
  };
  return {
    model,
    inputs,
    release: () => { releaseFn?.(); },
    isParked: () => releaseFn !== null,
    aborts: () => abortCount,
  };
}

function makeDriver(model: ModelClient): AgentDriver {
  return createAgentDriver({
    systemPrompt: "s",
    summarize: (toolName) => toolName,
    model,
    tools: [],
    gates: { todo: false, verify: false },
  });
}

/** Settle everything: keep waiting until the driver is idle (a parked steer
 * auto-starts a follow-up run at settle — the M14 fallback — so wait past it). */
async function settle(driver: AgentDriver): Promise<void> {
  await until(() => driver.getStatus().busy === false, "driver idle after settle");
  await wait(30); // any settle-drain follow-up run flips busy again within a tick
  await until(() => driver.getStatus().busy === false, "driver truly idle");
}

const userTexts = (input: ModelInput): string[] =>
  input.messages.filter((m) => m.role === "user").map((m) => String((m as { content: string }).content));

describe("Task 4 — steer 语义（spec §3：缺省排队，显式立即）", () => {
  it("busy-submit（不带 steer）：在飞流跑到自然结束（零 abort），排队文本 settle 后成为下一条 user 消息", async () => {
    const fake = parkedModel();
    const driver = makeDriver(fake.model);
    expect(driver.submit("第一条")).toBe("started");
    await until(() => driver.getStatus().busy === true, "run goes busy");
    await until(() => fake.isParked(), "model call parks");
    // 缺省 queue：停车、不抢占。
    expect(driver.submit("排队消息")).toBe("steered");
    expect(driver.getStatus().queued).toEqual(["排队消息"]);
    expect(fake.inputs).toHaveLength(1); // 未触发抢占重调
    // 自然结束：释放 park，在飞流跑到 done（不被 AbortError 砍）。
    fake.release();
    await settle(driver);
    expect(fake.aborts()).toBe(0); // 自然结束的铁证：signal 从未 abort
    // settle drain 起了后续 run，排队文本成为下一条 user 消息。
    expect(fake.inputs.length).toBeGreaterThanOrEqual(2);
    expect(userTexts(fake.inputs[1]!)).toContain("排队消息");
    // 完整回答落历史（非 interrupted），无抢占通知。
    const history = driver.getHistory();
    expect(history.some((e) => e.kind === "assistant" && e.text === "答#1")).toBe(true);
    expect(history.some((e) => e.kind === "notice" && e.text.includes("已中断当前生成"))).toBe(false);
    expect(driver.getStatus().queued).toEqual([]);
  });

  it("busy-submit {steer:\"now\"}：在飞流被抢占（现状语义收窄为档位），steer 成为下一 user 轮，被弃 partial 不进模型所见", async () => {
    const fake = parkedModel();
    const driver = makeDriver(fake.model);
    expect(driver.submit("第一条")).toBe("started");
    await until(() => driver.getStatus().busy === true, "run goes busy");
    await until(() => fake.isParked(), "model call parks");
    expect(driver.submit("插队指令", { steer: "now" })).toBe("steered");
    await until(() => fake.inputs.length === 2, "preempt re-calls the model");
    await settle(driver);
    expect(fake.aborts()).toBe(1); // 抢占路径：AbortError 恰一次
    expect(userTexts(fake.inputs[1]!)).toContain("插队指令");
    // M24：被弃 partial（思考前缀/部分回答）不进后续调用的模型所见。
    expect(JSON.stringify(fake.inputs.slice(1))).not.toContain("部分回答");
    // stream_preempted 审计的用户面照旧（124b 通知）。
    expect(driver.getHistory().some((e) => e.kind === "notice" && e.text.includes("已中断当前生成"))).toBe(true);
  });

  it("steerNow(index, text)：CAS 命中触发抢占返回 true；miss 返回 false 且不触发；已消费条目再按 → false", async () => {
    const fake = parkedModel();
    const driver = makeDriver(fake.model);
    expect(driver.submit("第一条")).toBe("started");
    await until(() => driver.getStatus().busy === true, "run goes busy");
    await until(() => fake.isParked(), "model call parks");
    expect(driver.submit("停我")).toBe("steered"); // 缺省 queue：先停车
    expect(fake.inputs).toHaveLength(1);
    // CAS miss：错下标 / 错文本 → false，不触发抢占。
    expect(driver.steerNow(1, "停我")).toBe(false);
    expect(driver.steerNow(0, "错文本")).toBe(false);
    expect(driver.steerNow(-1, "停我")).toBe(false);
    expect(fake.inputs).toHaveLength(1); // 零抢占
    // CAS 命中：抢占触发 + true。
    expect(driver.steerNow(0, "停我")).toBe(true);
    await until(() => fake.inputs.length === 2, "steerNow preempts and re-calls");
    await settle(driver);
    expect(fake.aborts()).toBe(1);
    expect(userTexts(fake.inputs[1]!)).toContain("停我");
    // 已 drain/移位的条目天然不在数组里 → false（同 recallSteer 的消费面）。
    expect(driver.getStatus().queued).toEqual([]);
    expect(driver.steerNow(0, "停我")).toBe(false);
  });
});
