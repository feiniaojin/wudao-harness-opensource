// 前缀账本（Prefix Ledger）§4 验收测试 1-3、11(core 面)、12(core 面)、13(core 面)。
// Spec：docs/superpowers/specs/2026-12-12-prefix-ledger-design.md（含自审修正 A/B
// 与二审修正 C/D）。全确定性——无网络、无真实 provider。
//
// L1（纯函数面）在这里钉：
//   1  指纹：双算一致；systemPrompt/tools/任一消息各改一字 → 对应哈希变；
//      二审修正 C：reasoningEffort 入 stable 段。
//   2  diffPrefix：identical / append_only / diverged 三态；stable 优先；
//      删除中间消息 → messages[N]；append 后再改旧消息 → messages[N]。
//   3  指针提取：tools[3].description / messages[14].content。
//   11 流隔离（core 面）：不同 streamKey 各自独立指纹链。
//   12 多因并集（core 面）：declare 两次 → 记录携带两条 cause。
//   13 effort 入指纹（core 面）：仅改 reasoningEffort → stableHash 变；
//      指针落 stable.reasoningEffort。
import { describe, it, expect } from "vitest";
import {
  fingerprintOf,
  diffPrefix,
  extractPrefixPointer,
  PrefixLedger,
  withPrefixLedger,
  formatPrefixPointer,
  formatCtxDiffReport,
  PREFIX_LEDGER_RING_SIZE,
} from "../src/loop/prefix-ledger.js";
import { createScriptedModel } from "../src/ports/model-client.js";
import { canonicalJson } from "../src/loop/loop-safety.js";
import type { AgentMessage, ModelClient, ModelInput, ModelToolDefinition, PrefixPointer } from "../src/index.js";

function tool(name: string, description: string): ModelToolDefinition {
  return { name, description, parameters: { type: "object", properties: {} } };
}

function user(text: string): AgentMessage {
  return { role: "user", content: text };
}

function assistant(text: string): AgentMessage {
  return { role: "assistant", content: text };
}

function mkInput(overrides: Partial<Pick<ModelInput, "systemPrompt" | "tools" | "messages" | "reasoningEffort">> = {}): ModelInput {
  return {
    systemPrompt: "sys",
    tools: [tool("read", "读文件"), tool("write", "写文件"), tool("shell", "跑命令"), tool("grep", "搜内容"), tool("edit", "改文件")],
    messages: [user("第一问"), assistant("第一答"), user("第二问"), assistant("第二答")],
    ...overrides,
  };
}

describe("§4-1 指纹", () => {
  it("同一 ModelInput 双算一致", () => {
    const a = fingerprintOf(mkInput());
    const b = fingerprintOf(mkInput());
    expect(a).toEqual(b);
    expect(a.stableHash).toMatch(/^[0-9a-f]{64}$/);
    expect(a.messageHashes).toHaveLength(4);
  });

  it("systemPrompt 改一字 → stableHash 变、messageHashes 不变", () => {
    const base = fingerprintOf(mkInput());
    const next = fingerprintOf(mkInput({ systemPrompt: "sys2" }));
    expect(next.stableHash).not.toBe(base.stableHash);
    expect(next.messageHashes).toEqual(base.messageHashes);
  });

  it("tools[i].description 改一字 → stableHash 变", () => {
    const base = fingerprintOf(mkInput());
    const tools = [...mkInput().tools];
    tools[2] = { ...tools[2]!, description: "跑命令x" };
    expect(fingerprintOf(mkInput({ tools })).stableHash).not.toBe(base.stableHash);
  });

  it("任一消息改一字 → 仅对应 messageHash 变", () => {
    const base = fingerprintOf(mkInput());
    const messages = [...mkInput().messages];
    messages[2] = user("第二问x");
    const next = fingerprintOf(mkInput({ messages }));
    expect(next.messageHashes[2]).not.toBe(base.messageHashes[2]);
    expect(next.messageHashes.filter((_, i) => i !== 2)).toEqual(base.messageHashes.filter((_, i) => i !== 2));
    expect(next.stableHash).toBe(base.stableHash);
  });

  it("二审修正 C：仅改 reasoningEffort → stableHash 变、messageHashes 不变", () => {
    const base = fingerprintOf(mkInput());
    const next = fingerprintOf(mkInput({ reasoningEffort: "high" }));
    expect(next.stableHash).not.toBe(base.stableHash);
    expect(next.messageHashes).toEqual(base.messageHashes);
  });

  it('reasoningEffort 空串归一（"" ≡ 缺席，summaryPrefixDrift 同款）', () => {
    expect(fingerprintOf(mkInput({ reasoningEffort: "" })).stableHash).toBe(fingerprintOf(mkInput()).stableHash);
  });
});

describe("§4-2 diffPrefix", () => {
  it("identical", () => {
    expect(diffPrefix(fingerprintOf(mkInput()), fingerprintOf(mkInput()))).toEqual({ relation: "identical", comparisons: 1 }); // 末批 Item 2：快路径（1 次链值比较）
  });

  it("append_only（纯追加）", () => {
    const prev = fingerprintOf(mkInput());
    const curr = fingerprintOf(mkInput({ messages: [...mkInput().messages, user("第三问")] }));
    expect(diffPrefix(prev, curr)).toEqual({ relation: "append_only", comparisons: 1 }); // 末批 Item 2：快路径（1 次链值比较）
  });

  it("stable 优先：tools 变 + messages 也变 → diverged，指针（经提取）落 stable.tools", () => {
    const prevFp = fingerprintOf(mkInput());
    const tools = [...mkInput().tools];
    tools[1] = { ...tools[1]!, description: "写文件x" };
    const currInput = mkInput({ tools, messages: [...mkInput().messages, user("多的一问")] });
    // messages 同时变（追加 + tools 变）——stable 段先比，整体判 diverged。
    const diff = diffPrefix(prevFp, fingerprintOf(currInput));
    expect(diff.relation).toBe("diverged");
    const pointer = extractPrefixPointer(mkInput(), currInput);
    expect(pointer).toEqual({ segment: "stable", field: "tools", index: 1, key: "description" });
  });

  it("删除中间消息 → diverged 落 messages[N]", () => {
    const prevInput = mkInput({ messages: [user("a"), user("b"), user("c"), user("d")] });
    const currInput = mkInput({ messages: [user("a"), user("c"), user("d")] });
    const diff = diffPrefix(fingerprintOf(prevInput), fingerprintOf(currInput));
    expect(diff.relation).toBe("diverged");
    expect(diff.pointer).toEqual({ segment: "messages", index: 1 });
    expect(extractPrefixPointer(prevInput, currInput)).toEqual({ segment: "messages", index: 1, field: "content" });
  });

  it("append 后再改旧消息 → diverged 落 messages[N] 而非 append_only", () => {
    const prevInput = mkInput();
    const appended = [...mkInput().messages, user("第三问")];
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(prevInput, "main");
    expect(ledger.record(mkInput({ messages: appended }), "main").relation).toBe("append_only");
    appended[2] = user("被偷改的第二问");
    const obs = ledger.record(mkInput({ messages: appended }), "main");
    expect(obs.relation).toBe("diverged");
    expect(obs.pointer).toEqual({ segment: "messages", index: 2, field: "content" });
  });
});

describe("§4-3 指针提取", () => {
  it("tools[3].description 首异 → stable.tools[3].description", () => {
    const prevInput = mkInput();
    const tools = [...prevInput.tools];
    tools[3] = { ...tools[3]!, description: "搜内容x" };
    const pointer = extractPrefixPointer(prevInput, mkInput({ tools }));
    expect(pointer).toEqual({ segment: "stable", field: "tools", index: 3, key: "description" } satisfies PrefixPointer);
    expect(formatPrefixPointer(pointer!)).toBe("stable.tools[3].description");
  });

  it("messages[14].content 首异 → messages[14].content", () => {
    const msgs = (): AgentMessage[] => Array.from({ length: 16 }, (_, i) => user(`msg${i}`));
    const prevInput = mkInput({ messages: msgs() });
    const changed = msgs();
    changed[14] = user("msg14-changed");
    const pointer = extractPrefixPointer(prevInput, mkInput({ messages: changed }));
    expect(pointer).toEqual({ segment: "messages", index: 14, field: "content" } satisfies PrefixPointer);
    expect(formatPrefixPointer(pointer!)).toBe("messages[14].content");
  });

  it("systemPrompt 首异 → stable.systemPrompt（优先于 tools）", () => {
    const tools = [...mkInput().tools];
    tools[0] = { ...tools[0]!, description: "读文件x" };
    expect(extractPrefixPointer(mkInput(), mkInput({ systemPrompt: "sys2", tools }))).toEqual({ segment: "stable", field: "systemPrompt" });
  });

  it("二审修正 C：仅 effort 变 → stable.reasoningEffort", () => {
    const pointer = extractPrefixPointer(mkInput(), mkInput({ reasoningEffort: "high" }));
    expect(pointer).toEqual({ segment: "stable", field: "reasoningEffort" } satisfies PrefixPointer);
    expect(formatPrefixPointer(pointer!)).toBe("stable.reasoningEffort");
  });

  it("工具表尾部追加（共同前缀无差异）→ stable.tools[minLen]（无 key）", () => {
    const tools = [...mkInput().tools, tool("extra", "额外的")];
    expect(extractPrefixPointer(mkInput(), mkInput({ tools }))).toEqual({ segment: "stable", field: "tools", index: 5 });
  });
});

describe("§4-11 流隔离（core 面）", () => {
  it("不同 streamKey 各自独立指纹链（互相不判 diverged）", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const mainA = ledger.record(mkInput(), "main");
    const sumA = ledger.record(mkInput({ messages: [user("摘要请求")] }), "summarizer");
    expect(mainA.relation).toBe("first");
    expect(sumA.relation).toBe("first");
    // 主车道下一次纯追加 → append_only（summarizer 的插入没有污染主链）。
    const mainB = ledger.record(mkInput({ messages: [...mkInput().messages, user("第三问")] }), "main");
    expect(mainB.relation).toBe("append_only");
  });

  it("回溯环按流独立", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput(), "summarizer");
    expect(ledger.records("main")).toHaveLength(1);
    expect(ledger.records("summarizer")).toHaveLength(1);
  });
});

describe("§4-12 多因并集（core 面）", () => {
  it("同轮两个声明 → 记录携带两条 cause（评审修 8：读取不清空，run 收口才过期）", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.declare("skills_delta");
    ledger.declare("steering_inject");
    const changed = mkInput({ systemPrompt: "sys-with-skills" });
    const obs = ledger.record(changed, "main");
    expect(obs.relation).toBe("diverged");
    expect(obs.declaredCauses).toEqual(["skills_delta", "steering_inject"]);
    expect(obs.undeclaredDiverged).toBeUndefined();
    // 声明不被读取烧掉：恰逢 append_only 的调用消耗不掉它，随后真正落地的
    // 分歧仍携带（评审修 8 的根因场景）。
    const appended = ledger.record(mkInput({ systemPrompt: "sys-with-skills", messages: [...changed.messages, user("追加")] }), "main");
    expect(appended.relation).toBe("append_only");
    expect(appended.declaredCauses).toEqual(["skills_delta", "steering_inject"]);
    const landed = ledger.record(mkInput({ systemPrompt: "sys-3" }), "main");
    expect(landed.relation).toBe("diverged");
    expect(landed.declaredCauses).toContain("skills_delta");
    // run 收口过期：清空后新调用（再变）不再携带。
    ledger.expireDeclarations();
    const after = ledger.record(mkInput({ systemPrompt: "sys-4" }), "main");
    expect(after.declaredCauses).toEqual([]);
  });

  it("声明可定向到指定流（compaction → summarizer 流）", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput({ messages: [user("摘要#1")] }), "summarizer");
    ledger.declare("compaction", "summarizer");
    const obs = ledger.record(mkInput({ messages: [user("摘要#2")] }), "summarizer");
    expect(obs.relation).toBe("diverged");
    expect(obs.declaredCauses).toContain("compaction");
    // 定向声明不泄漏到主流盒子。
    const mainObs = ledger.record(mkInput({ systemPrompt: "sys2" }), "main");
    expect(mainObs.declaredCauses).toEqual([]);
  });
});

describe("§4-13 effort 入指纹（core 面）", () => {
  it("仅改 effort 无声明 → diverged + 未声明 + 指针 stable.reasoningEffort", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    const obs = ledger.record(mkInput({ reasoningEffort: "high" }), "main");
    expect(obs.relation).toBe("diverged");
    expect(obs.pointer).toEqual({ segment: "stable", field: "reasoningEffort" });
    expect(obs.undeclaredDiverged).toBe(true);
  });

  it("声明 effort_change → diverged 但已声明（安静）", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.declare("effort_change");
    const obs = ledger.record(mkInput({ reasoningEffort: "high" }), "main");
    expect(obs.relation).toBe("diverged");
    expect(obs.declaredCauses).toEqual(["effort_change"]);
    expect(obs.undeclaredDiverged).toBeUndefined();
  });
});

describe("回溯环容量", () => {
  it("主环只留 PREFIX_LEDGER_RING_SIZE 条", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    for (let i = 0; i <= PREFIX_LEDGER_RING_SIZE; i += 1) {
      ledger.record(mkInput({ messages: [...mkInput().messages, user(`extra-${i}`)] }), "main");
    }
    expect(ledger.records("main")).toHaveLength(PREFIX_LEDGER_RING_SIZE);
  });
});

// ---------------------------------------------------------------------------
// L2 — 装饰器 e2e（spec §4-5/9/11/12；scripted-model 家族）
// ---------------------------------------------------------------------------

function scripted(): ReturnType<typeof createScriptedModel> {
  return createScriptedModel([
    { role: "assistant", content: "r1" },
    { role: "assistant", content: "r2" },
    { role: "assistant", content: "r3" },
    { role: "assistant", content: "r4" },
    { role: "assistant", content: "r5" },
    { role: "assistant", content: "r6" },
    { role: "assistant", content: "r7" },
    { role: "assistant", content: "r8" },
  ]);
}

describe("§4-5 装饰器 e2e", () => {
  it("正常三轮 → first/append_only/append_only；偷改旧消息 → diverged+未声明+指针正确；声明 skills_delta 后再变 → 安静", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const model = withPrefixLedger(scripted(), ledger);
    const messages = [...mkInput().messages];
    const input = (): ModelInput => mkInput({ messages });
    expect((await model.generate(input())).content).toBe("r1");
    expect(ledger.lastObservation()?.relation).toBe("first");
    expect(ledger.lastObservation()?.declaredCauses).toEqual(["session_start"]);
    messages.push(user("第三问"));
    await model.generate(input());
    expect(ledger.lastObservation()?.relation).toBe("append_only");
    messages.push(user("第四问"));
    await model.generate(input());
    expect(ledger.lastObservation()?.relation).toBe("append_only");
    // 中途偷改 state.messages[2].content —— M24 append-only 不变量违规。
    messages[2] = user("被偷改的第二问");
    await model.generate(input());
    const breach = ledger.lastObservation();
    expect(breach?.relation).toBe("diverged");
    expect(breach?.undeclaredDiverged).toBe(true);
    expect(breach?.pointer).toEqual({ segment: "messages", index: 2, field: "content" });
    expect(ledger.retainedPairs()).toHaveLength(1);
    // 声明 skills_delta 后再变 → 已声明（安静），body 对不保留。
    ledger.declare("skills_delta");
    messages[0] = user("被声明改写的第一问");
    await model.generate(input());
    const declared = ledger.lastObservation();
    expect(declared?.relation).toBe("diverged");
    expect(declared?.declaredCauses).toEqual(["skills_delta"]);
    expect(declared?.undeclaredDiverged).toBeUndefined();
    expect(ledger.retainedPairs()).toHaveLength(1);
  });
});

describe("§4-9 装饰器不变量", () => {
  it("账本抛错注入 → 调用照常成功", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const model = withPrefixLedger(scripted(), ledger);
    (ledger as unknown as { record: () => never }).record = () => {
      throw new Error("injected ledger failure");
    };
    await expect(model.generate(mkInput())).resolves.toEqual({ role: "assistant", content: "r1" });
  });

  it("wire 字节零变更：序列化前后 ModelInput 深比较相等（内层收到同一字节）", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const seen: string[] = [];
    const inner: ModelClient = {
      async generate(input: ModelInput) {
        seen.push(canonicalJson(input));
        return { role: "assistant", content: "ok" };
      },
    };
    const model = withPrefixLedger(inner, ledger);
    const input = mkInput({ messages: [...mkInput().messages, user("追加")] });
    const before = canonicalJson(input);
    await model.generate(input);
    expect(canonicalJson(input)).toBe(before);
    expect(seen[0]).toBe(before);
  });

  it("stream 路径同样观察且不破坏事件流", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const inner: ModelClient = {
      async generate() {
        return { role: "assistant", content: "x" };
      },
      async *stream(input: ModelInput) {
        yield { type: "text_delta" as const, text: canonicalJson(input).length.toString() };
        yield { type: "done" as const, message: { role: "assistant" as const, content: "done" } };
      },
    };
    const model = withPrefixLedger(inner, ledger);
    const events = [];
    for await (const ev of model.stream!(mkInput())) events.push(ev);
    expect(events).toHaveLength(2);
    expect(ledger.lastObservation()?.relation).toBe("first");
  });
});

describe("§4-11 流隔离（装饰器面）", () => {
  it("summarizer 标签流自带声明；subagent 标签不污染主链", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const model = withPrefixLedger(scripted(), ledger);
    await model.generate(mkInput()); // main first
    const sum1 = await model.generate({ ...mkInput({ messages: [user("摘要#1")] }), querySource: "summarizer" });
    expect(sum1.content).toBe("r2");
    const sumObs = ledger.lastObservation("summarizer");
    expect(sumObs?.relation).toBe("first");
    expect(sumObs?.declaredCauses).toContain("compaction");
    // 未声明主链不受影响：main 下一次纯追加仍 append_only。
    const messages = [...mkInput().messages, user("第三问")];
    await model.generate(mkInput({ messages }));
    expect(ledger.lastObservation()?.relation).toBe("append_only");
    // 子代理标签 → side 流，不触发主流比较。
    await model.generate({ ...mkInput({ messages: [user("子代理请求")] }), querySource: "subagent" });
    expect(ledger.lastObservation("side:subagent")?.streamKey).toBe("side:subagent");
    await model.generate(mkInput({ messages: [...messages, user("第四问")] }));
    expect(ledger.lastObservation()?.relation).toBe("append_only");
  });
});

describe("§4-12 多因并集（装饰器面）", () => {
  it("同轮 skills_delta + steering_inject → 记录两条 cause，均安静", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const model = withPrefixLedger(scripted(), ledger);
    await model.generate(mkInput());
    ledger.declare("skills_delta");
    ledger.declare("steering_inject");
    const obs = ledger.record(mkInput({ systemPrompt: "sys2" }));
    expect(obs?.declaredCauses).toEqual(["skills_delta", "steering_inject"]);
    expect(obs?.undeclaredDiverged).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 评审修 —— 三审修正验收（词表补全 / 链重置 / ambient effort / n>1 诚实 /
// 每流保留环）
// ---------------------------------------------------------------------------

describe("评审修 3：history_rewrite 与链重置", () => {
  it("resetStream 后下一调用回到 first + session_start；回溯环保留", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput({ systemPrompt: "sys2" }), "main");
    expect(ledger.records("main").length).toBeGreaterThanOrEqual(2);
    ledger.declare("history_rewrite");
    ledger.resetStream("main");
    const obs = ledger.record(mkInput(), "main");
    expect(obs?.relation).toBe("first");
    expect(obs?.declaredCauses).toEqual(expect.arrayContaining(["history_rewrite", "session_start"]));
    expect(obs?.declaredCauses).toHaveLength(2);
    expect(ledger.records("main").length).toBeGreaterThanOrEqual(3);
  });
});

describe("评审修 4：ambient effort 解析器（主车道 effort 入指纹）", () => {
  it("input 无 effort 时回落 ambient——切换后 diverged + 指针 stable.reasoningEffort", () => {
    let ambient: string | undefined = undefined;
    const ledger = new PrefixLedger({ sessionId: "s", ambientEffort: () => ambient });
    ledger.record(mkInput(), "main");
    const same = ledger.record(mkInput(), "main");
    expect(same?.relation).toBe("identical");
    ambient = "high";
    const obs = ledger.record(mkInput(), "main");
    expect(obs?.relation).toBe("diverged");
    expect(obs?.pointer).toEqual({ segment: "stable", field: "reasoningEffort" });
    expect(obs?.undeclaredDiverged).toBe(true);
    // input 显式值优先于 ambient。
    const explicit = new PrefixLedger({ sessionId: "s2", ambientEffort: () => "high" });
    explicit.record(mkInput({ reasoningEffort: "low" }), "main");
    const obs2 = explicit.record(mkInput({ reasoningEffort: "low" }), "main");
    expect(obs2?.relation).toBe("identical");
  });
});

describe("评审修 9：/ctx-diff n>1 诚实", () => {
  it("n>1 时指针/摘录不展示（锚定错位的证据不给）；n=1 给", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    const tools = [...mkInput().tools];
    tools[1] = { ...tools[1]!, description: "写文件（改）" };
    ledger.record(mkInput({ tools }), "main");
    ledger.record(mkInput({ systemPrompt: "sys-later" }), "main");
    const n1 = formatCtxDiffReport(ledger, { n: 1 });
    expect(n1).toContain("首差异指针");
    const n2 = formatCtxDiffReport(ledger, { n: 2 });
    expect(n2).toContain("仅在 n=1 提供");
    expect(n2).not.toContain("stable.");
    expect(n2).not.toContain("摘录：");
  });
});

describe("评审修 11：每流独立保留环", () => {
  it("side 流的保留对不挤占 main 的环", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput(), "side:subagent");
    ledger.record(mkInput({ systemPrompt: "main-x" }), "main");
    ledger.record(mkInput({ systemPrompt: "side-x" }), "side:subagent");
    expect(ledger.retainedPairs("main")).toHaveLength(1);
    expect(ledger.retainedPairs("side:subagent")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// toolSchemaChars（DeepSeek-Reasonix PrefixShape.ToolSchemaTokens，round 4）：
// 账本指纹工具 schema 却不报其体积——回执与 /ctx-diff 补上字符计数
// （canonicalJson(input.tools).length，既有唯一序列化器，零新估算器）。
// ---------------------------------------------------------------------------

describe("toolSchemaChars（DeepSeek-Reasonix round 4）", () => {
  it("观察回执携带 toolSchemaChars = canonicalJson(tools).length", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const obs = ledger.record(mkInput(), "main");
    expect(obs?.toolSchemaChars).toBe(canonicalJson(mkInput().tools).length);
  });

  it("工具面变更 → 下一笔回执的 toolSchemaChars 跟随变化", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const base = ledger.record(mkInput(), "main");
    const tools = [...mkInput().tools, tool("extra", "额外的工具，描述较长一些")];
    const grown = ledger.record(mkInput({ tools }), "main");
    expect(grown?.toolSchemaChars).toBeGreaterThan(base!.toolSchemaChars);
    expect(grown?.toolSchemaChars).toBe(canonicalJson(tools).length);
  });

  it("/ctx-diff 输出含工具 schema 字符数；变更展示 Δ", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    const tools = [...mkInput().tools];
    tools[1] = { ...tools[1]!, description: "写文件（改得更长一些的描述）" };
    ledger.record(mkInput({ tools }), "main");
    const report = formatCtxDiffReport(ledger, { n: 1 });
    expect(report).toContain("工具 schema");
    expect(report).toContain(`Δ +${canonicalJson(tools).length - canonicalJson(mkInput().tools).length}`);
    // 未变更的相邻两笔：数字在场、无 Δ。
    ledger.record(mkInput({ tools }), "main");
    const stable = formatCtxDiffReport(ledger, { n: 1 });
    expect(stable).toContain("工具 schema");
    expect(stable).not.toContain("Δ");
  });
});
