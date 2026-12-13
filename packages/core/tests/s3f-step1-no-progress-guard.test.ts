// 三文件存储 spec §4.2 / 步骤 1 —— 压缩「无进展」守卫（会话级）。
// 即便 §4.1 修好 resume 投影，也要防「任何上下文病态地卡在阈值上」再次死循环
// （pet.jsonl：1172 次压缩、1073 次只压 1 条——run 局部 thrash 计数每 run
// 归零是帮凶）。守卫形状：压缩落地后 occupancy 仍 ≥ 触发线 → 会话级盒子
// 置位 → 本 run 后续自动压缩跳过并记归因；occupancy 回落阈值之下自动重臂。
import { describe, it, expect } from "vitest";
import { runAgentLoop, SUMMARY_MARKER, type AgentMessage, type AgentState, type AssistantMessage, type ModelClient, type Tool, type LoopEvent } from "../src/index.js";
import { drainSettled } from "./helpers/drain.js";

/** 一个永远返回最终答复的模型（压缩摘要与正式轮共用，都能用）。 */
const finalModel = (final = "done"): ModelClient => ({
  async generate(): Promise<AssistantMessage> {
    return { role: "assistant", content: final };
  },
});

const state = (messages: AgentMessage[], tools: readonly Tool[], systemPrompt: string): AgentState => ({
  systemPrompt,
  messages,
  tools: [...tools],
  status: "idle",
});

/** 病态构造：系统提示单独就超过触发线 —— 任何压缩（只动 messages）都
 *  无法把 occupancy 压回阈值之下，「压了但没降下来」的确定性形状。 */
const PATHOLOGICAL_PROMPT = "s".repeat(60_000); // ≈15k tokens
const pathoWindow = { contextWindowTokens: 6_250, keepRecent: 1 } as const; // 阈值 = min(5000, 6250-2048) = 4202

const pathoMessages = (): AgentMessage[] => {
  const out: AgentMessage[] = [];
  for (let i = 0; i < 10; i += 1) {
    out.push({ role: "user", content: `task ${i} ${"x".repeat(4000)}` }); // ≈1k tokens/条
    out.push({ role: "assistant", content: `answer ${i}` });
  }
  return out;
};

const compactedCount = (events: readonly LoopEvent[]): number => events.filter((e) => e.type === "compacted").length;
const noProgressDeferrals = (events: readonly LoopEvent[]): LoopEvent[] =>
  events.filter((e) => e.type === "compact_deferred" && e.reason.includes("no-progress"));

describe("压缩无进展守卫（三文件 spec §4.2 / 步骤 1，会话级盒子）", () => {
  it("① 压完仍 ≥ 阈值 → 3 个连续 run 只落 1 个边界，后续跳过并记归因", async () => {
    const box = { current: false }; // driver 持有的会话级盒子（跨 run）
    const runOnce = async (): Promise<readonly LoopEvent[]> => {
      const { error, events } = await drainSettled(
        runAgentLoop(state(pathoMessages(), [], PATHOLOGICAL_PROMPT), finalModel(), {
          maxTurns: 4,
          gates: { todo: false, verify: false },
          compaction: { ...pathoWindow, noProgressGuard: box },
        }),
      );
      expect(error).toBeUndefined();
      return events;
    };
    const run1 = await runOnce();
    expect(compactedCount(run1)).toBe(1); // 第 1 个 run：恰好一个边界
    expect(box.current).toBe(true); // 压完仍超线 → 守卫置位
    expect(noProgressDeferrals(run1)).toHaveLength(0); // 置位前没有跳过归因
    const run2 = await runOnce();
    const run3 = await runOnce();
    // 后两个 run：零边界，各自带一条 no-progress 归因。
    expect(compactedCount(run2)).toBe(0);
    expect(compactedCount(run3)).toBe(0);
    expect(noProgressDeferrals(run2).length).toBeGreaterThanOrEqual(1);
    expect(noProgressDeferrals(run3).length).toBeGreaterThanOrEqual(1);
    expect(box.current).toBe(true);
  });

  it("② 正常收敛不受影响：压完 < 阈值的会话照常多次压缩，无 no-progress 归因", async () => {
    let n = 0;
    const refillingRead: Tool = {
      name: "read_file",
      description: "returns a medium result every call",
      parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      execute: async () => {
        n += 1;
        return { content: `result ${n}\n${"payload\n".repeat(150)}` }; // ≈340 tokens/次
      },
    };
    // 阈值 2000（0.8×2500；headroom 0）：≈6 轮跨线 → 压缩间隔 ≥6 轮（thrash
    // 不触发），压完（摘要+尾巴）occupancy 明显低于阈值 → 守卫不置位。
    const paths = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t"];
    const responses: AssistantMessage[] = [
      ...paths.map((p, i) => ({ role: "assistant" as const, content: "", toolCalls: [{ id: `r${i}`, name: "read_file", arguments: { path: p } }] })),
      { role: "assistant" as const, content: "done" },
    ];
    let calls = 0;
    const model: ModelClient = {
      async generate() {
        const r = responses[calls];
        calls += 1;
        if (!r) throw new Error("scripted responses exhausted");
        return r;
      },
    };
    const box = { current: false };
    const { error, events } = await drainSettled(
      runAgentLoop(state([{ role: "user", content: "go" }], [refillingRead], "s"), model, {
        maxTurns: 20,
        gates: { todo: false, verify: false },
        compaction: { contextWindowTokens: 2500, headroomTokens: 0, keepRecent: 1, noProgressGuard: box },
      }),
    );
    expect(error).toBeUndefined();
    expect(compactedCount(events)).toBeGreaterThanOrEqual(2); // 收敛后继续压缩
    expect(noProgressDeferrals(events)).toHaveLength(0); // 从未进入无进展降级
    expect(box.current).toBe(false);
  });

  it("③ 重臂：occupancy 回落阈值之下后守卫复位，压缩恢复资格", async () => {
    const box = { current: true }; // 预置位（上一 run 的病态残留）
    const { error, events } = await drainSettled(
      runAgentLoop(
        state([{ role: "user", content: `hi ${SUMMARY_MARKER} window here` }], [], "s"),
        finalModel(),
        { maxTurns: 2, gates: { todo: false, verify: false }, compaction: { ...pathoWindow, noProgressGuard: box } },
      ),
    );
    expect(error).toBeUndefined();
    expect(box.current).toBe(false); // occupancy < 阈值 → 轮顶重臂
    expect(noProgressDeferrals(events)).toHaveLength(0);
  });
});
