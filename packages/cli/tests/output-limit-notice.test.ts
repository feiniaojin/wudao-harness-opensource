// 夜移 013 surfacing — the output_limit_recovery event must not die in the
// driver's `default: break`: a text answer cut by the output cap is the
// exact user-facing symptom the ladder exists for, so both of its moves get
// a history notice (the compact_deferred idiom). "nudge" = the dim
// "continuing from the cut" line before the continuation streams;
// "exhausted" = the ⚠️ incompleteness marker — without it a cut answer is
// indistinguishable from a finished one in every frontend.
import { describe, it, expect } from "vitest";
import { buildTool, createScriptedModel } from "@wudao-org/core";
import { summarizeToolCall } from "../src/log.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

describe("output_limit_recovery rides history (夜移 013 surfacing)", () => {
  it("a nudge lands the dim continuation notice before the recovered answer", async () => {
    const driver = createAgentDriver({
      model: createScriptedModel([
        { role: "assistant", content: "partial ans", stopReason: "length" },
        { role: "assistant", content: "partial answer, completed" },
      ]),
      tools: [buildTool({
        name: "read_file",
        description: "stub read",
        parameters: { type: "object", properties: {}, additionalProperties: false },
        execute: async () => ({ content: "CONTENT" }),
      })],
      systemPrompt: "s",
      summarize: summarizeToolCall,
    });
    driver.submit("write a long report");
    await until(() => driver.getStatus().busy === false, "run to finish");
    const texts = driver.getHistory().filter((h) => h.kind === "notice").map((h) => h.text);
    expect(texts.some((t) => t.includes("✂️") && t.includes("继续"))).toBe(true);
    // The run recovered — the final assistant is the completed continuation.
    const answers = driver.getHistory().filter((h) => h.kind === "assistant");
    expect(answers.at(-1)).toMatchObject({ text: "partial answer, completed" });
    driver.dispose();
  });

  it("exhaustion lands the ⚠️ incompleteness marker; the truncated answer stays", async () => {
    const driver = createAgentDriver({
      model: createScriptedModel([
        { role: "assistant", content: "cut one", stopReason: "length" },
        { role: "assistant", content: "cut two", stopReason: "length" },
      ]),
      tools: [],
      systemPrompt: "s",
      summarize: summarizeToolCall,
      // Turn budget caps the ladder after one nudge (call 2 truncates with
      // turn+1 === maxTurns → the typed exhaustion terminal, exactly 2 calls).
      maxTurns: 2,
    });
    driver.submit("write a long report");
    await until(() => driver.getStatus().busy === false, "run to finish");
    const history = driver.getHistory();
    const notices = history.filter((h) => h.kind === "notice").map((h) => h.text);
    expect(notices.some((t) => t.includes("⚠️") && t.includes("截断"))).toBe(true);
    const answers = history.filter((h) => h.kind === "assistant");
    expect(answers.at(-1)).toMatchObject({ text: "cut two" });
    driver.dispose();
  });
});

// 调研 141 #4（goose 3f455b0fc）— output-limit 的 reasoning-consumed 子分类：
// 截断轮 usage 的 reasoning tokens 占输出侧大头（>60%）时，耗尽回执换成分类
// 文案（预算去向 + 指引：重发/调低 effort 档//compact）；非该形态文案逐字不变。
// goose 同形三档：到限可能不完整 / 到限且无内容 / reasoning 烧尽预算未产答案。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AssistantMessage, ModelClient, ModelInput, ModelUsage } from "@wudao-org/core";

const CLASSIFIED_EXHAUSTED =
  "⚠️ 输出被截断：续写次数用尽，回答可能不完整——本轮推理思考占用了大部分输出预算（>60%）；可重发该问题、调低推理力度（reasoning effort）档，或 /compact 压缩后重试";
const ORIGINAL_EXHAUSTED = "⚠️ 输出被截断：续写次数用尽，回答可能不完整";

/** Provider-simulation model: fires the loop's onUsage with the synthetic row
 *  BEFORE returning the scripted response (the loop overwrites onUsage, so
 *  the row must be delivered through the input the loop hands out). */
const exhaustedNotices = async (usages: readonly ModelUsage[]): Promise<string[]> => {
  let calls = 0;
  const model: ModelClient = {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      const u = usages[calls];
      calls += 1;
      if (u !== undefined) input.onUsage?.(u);
      return calls === 1
        ? { role: "assistant", content: "cut one", stopReason: "length" }
        : { role: "assistant", content: "cut two", stopReason: "length" };
    },
  };
  const driver = createAgentDriver({
    model,
    tools: [],
    systemPrompt: "s",
    summarize: summarizeToolCall,
    maxTurns: 2, // exactly two calls → the second truncation settles exhausted
  });
  driver.submit("write a long report");
  await until(() => driver.getStatus().busy === false, "run to finish");
  const notices = driver.getHistory().filter((h) => h.kind === "notice").map((h) => h.text);
  driver.dispose();
  return notices;
};

const usageRow = (completionTokens: number, reasoningTokens?: number): ModelUsage => ({
  promptTokens: 1_000, cacheHitTokens: 0, cacheMissTokens: 1_000,
  completionTokens, ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
});

describe("reasoning-consumed sub-classification (调研 141 #4, goose 3f455b0fc)", () => {
  it("length + reasoning over the threshold → the exhausted notice carries the classified copy", async () => {
    const notices = await exhaustedNotices([usageRow(8_000, 7_000), usageRow(8_000, 7_000)]); // 87.5%
    expect(notices).toContain(CLASSIFIED_EXHAUSTED);
  });

  it("length + reasoning share NOT over the threshold → the original exhausted copy, verbatim", async () => {
    const notices = await exhaustedNotices([usageRow(8_000, 4_000), usageRow(8_000, 4_000)]); // 50%
    expect(notices).toContain(ORIGINAL_EXHAUSTED);
    expect(notices).not.toContain(CLASSIFIED_EXHAUSTED);
  });

  it("length WITHOUT reasoning tokens → the original exhausted copy, verbatim", async () => {
    const notices = await exhaustedNotices([usageRow(8_000), usageRow(8_000)]);
    expect(notices).toContain(ORIGINAL_EXHAUSTED);
    expect(notices).not.toContain(CLASSIFIED_EXHAUSTED);
  });

  it("wiring pin: the one-shot CLI's classified copy is in place (index.ts twin of the driver notice)", () => {
    expect(readFileSync(fileURLToPath(new URL("../src/index.ts", import.meta.url)), "utf8")).toContain(
      "本轮推理思考占用了大部分输出预算（>60%）；可重发该问题、调低推理力度（reasoning effort）档，或 /compact 压缩后重试",
    );
  });
});
