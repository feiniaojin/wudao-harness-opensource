import { describe, it, expect } from "vitest";
import { mergeConsecutiveAssistantText } from "../src/messages-merge.js";
import { runAgentLoop } from "../src/loop/loop.js";
import type { AgentMessage, AgentState, AssistantMessage, LoopEvent, ModelClient, ModelInput, Terminal } from "../src/index.js";

const A = (content: string, extra: Partial<AgentMessage> = {}): AgentMessage =>
  ({ role: "assistant", content, ...extra }) as AgentMessage;

describe("2026-12-03 §2.3 — 连续自述合成（红线：toolCalls/reasoning 断开）", () => {
  it("连续纯文本 assistant 合成一条（\\n\\n 连接）", () => {
    const out = mergeConsecutiveAssistantText([
      { role: "user", content: "q" } as AgentMessage,
      A("第一句"),
      A("第二句"),
      A("第三句"),
    ]);
    expect(out).toEqual([
      { role: "user", content: "q" },
      A("第一句\n\n第二句\n\n第三句"),
    ]);
  });

  it("toolCalls 一侧在场即断开（绝不跨 tool_use 合并）", () => {
    const out = mergeConsecutiveAssistantText([
      A("带工具", { toolCalls: [{ id: "t1", name: "read", arguments: {} }] as never }),
      A("纯文本"),
    ]);
    expect(out.length).toBe(2);
  });

  it("reasoning 载荷在场即断开（replay 字节不受搅动）", () => {
    const out = mergeConsecutiveAssistantText([A("有思考", { reasoning: "..." } as never), A("纯文本")]);
    expect(out.length).toBe(2);
  });

  it("确定性：同输入恒同输出；单条/空数组直通", () => {
    const one = [A("单条")];
    expect(mergeConsecutiveAssistantText(one)).toEqual(one);
    expect(mergeConsecutiveAssistantText([])).toEqual([]);
  });
});

// —— loop 级接线钉（empty-final.test.ts 的 recordingModel/drain 夹具形）——

/** 捕获型脚本模型：记录每次 generate 收到的 messages 角色（浅拷贝——
 *  断言读的是调用时刻的快照，不受 loop 后续变更影响）。 */
function captureModel(responses: readonly AssistantMessage[]): ModelClient & { roleSeqs: string[] } {
  const roleSeqs: string[] = [];
  return {
    get roleSeqs() {
      return roleSeqs;
    },
    async generate(input: ModelInput): Promise<AssistantMessage> {
      roleSeqs.push(input.messages.map((m) => m.role).join(","));
      const r = responses[roleSeqs.length - 1];
      if (!r) throw new Error("scripted responses exhausted");
      return r;
    },
  };
}

async function drain(gen: AsyncGenerator<LoopEvent, Terminal>): Promise<Terminal> {
  for (;;) {
    const r = await gen.next();
    if (r.done) return r.value;
  }
}

const loopState = (messages: AgentMessage[]): AgentState => ({
  systemPrompt: "s",
  messages,
  tools: [],
  status: "idle",
});

describe("2026-12-03 §2.3 — messagesProjection 作用于主模型输入（缺省零变化）", () => {
  // maxTurns:5（empty-final.test.ts 同款）——1 会让 turn-budget watermark 的
  // 「最后作答」user 注记挤进首个输入，污染角色序列断言。
  const history = (): AgentMessage[] => [
    { role: "user", content: "q" } as AgentMessage,
    A("旧自述一"),
    A("旧自述二"),
  ];

  it("投影在场：user,A,A 喂给模型的是 user + 合成的一条 assistant", async () => {
    const model = captureModel([{ role: "assistant", content: "答" }]);
    await drain(runAgentLoop(loopState(history()), model, {
      maxTurns: 5,
      messagesProjection: mergeConsecutiveAssistantText,
    }));
    expect(model.roleSeqs[0]).toBe("user,assistant");
  });

  it("投影缺席（缺省）：角色序列原样直通——主会话字节零变化", async () => {
    const model = captureModel([{ role: "assistant", content: "答" }]);
    await drain(runAgentLoop(loopState(history()), model, {
      maxTurns: 5,
    }));
    expect(model.roleSeqs[0]).toBe("user,assistant,assistant");
  });

  it("投影输出不落 state：合成的 assistant 只进模型输入，历史原样（仅追加终答）", async () => {
    const state = loopState(history());
    const model = captureModel([{ role: "assistant", content: "答" }]);
    await drain(runAgentLoop(state, model, {
      maxTurns: 5,
      messagesProjection: mergeConsecutiveAssistantText,
    }));
    // 持久化面（state.messages）不被投影搅动——红线：合成件永不流向持久/
    // 回放。append-only：前三条原样，末尾只追加模型自己的终答。
    expect(state.messages.slice(0, 3).map((m) => m.role)).toEqual(["user", "assistant", "assistant"]);
    expect(state.messages[1]?.content).toBe("旧自述一");
    expect(state.messages[2]?.content).toBe("旧自述二");
    expect(state.messages.map((m) => m.content)).not.toContain("旧自述一\n\n旧自述二");
  });
});
