// 调研 139 C9 (kimi 9eda9fb) — usage 行落会话条目链路：providers 盖上的
// requestId 经 loop 的 usage 事件原样过境（spread 面），落到「有专门收据
// 字段结构」的持久面——loop_reflection 条目的 usage 子对象与 context_window
// 条目的 firstCall（M24 归因 join，追缓存断裂时交给运维的正是这行）。
// omit-never-null：行上缺席 → 收据上缺席。
import { describe, it, expect } from "vitest";
import type { AgentMessage, ModelClient, ModelInput, ModelUsage } from "@wudao-org/core";
import { buildLoopReflectionEntry, LOOP_REFLECTION_TYPE, buildContextWindowEntry, CONTEXT_WINDOW_TYPE } from "../src/services/session-entry.js";
import { createCacheTrackingModel, type WindowAdvance } from "../src/services/cache.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";

// 引擎单测的最小 providerPort 假（steer-semantics 同款纪律：全部缺席值）；
// serializePrompt 给确定性的逐行形状——结构变化敏感即可驱动窗口推进检测。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
  serializePrompt: (input: ModelInput) =>
    [JSON.stringify({ role: "system", content: input.systemPrompt }), ...input.messages.map((m) => JSON.stringify({ role: m.role, content: m.content }))].join("\n"),
} as unknown as ProviderPort);

describe("loop_reflection receipt carries the fork call's requestId", () => {
  const base = { kind: "det", evidence: "e", outcome: "recoverable" as const, turn: 2 };

  it("a usage row with requestId projects onto the entry's usage", () => {
    const entry = buildLoopReflectionEntry({
      ...base,
      usage: { promptTokens: 10, cacheHitTokens: 4, cacheMissTokens: 6, requestId: "req_fork_1" },
    });
    expect(entry.type).toBe(LOOP_REFLECTION_TYPE);
    const data = (entry as { data: { usage?: { requestId?: string } } }).data;
    expect(data.usage?.requestId).toBe("req_fork_1");
  });

  it("a row without requestId keeps the field ABSENT on the entry (omit-never-null)", () => {
    const entry = buildLoopReflectionEntry({ ...base, usage: { promptTokens: 10, cacheHitTokens: 4, cacheMissTokens: 6 } });
    const data = (entry as { data: { usage?: Record<string, unknown> } }).data;
    expect(data.usage).toBeDefined();
    expect("requestId" in (data.usage ?? {})).toBe(false);
  });
});

describe("context_window firstCall carries the row's requestId (M24 join)", () => {
  function fakeModel(usages: readonly ModelUsage[]): ModelClient {
    let i = 0;
    return {
      async generate(input: ModelInput) {
        const usage = usages[i];
        i += 1;
        if (usage) input.onUsage?.(usage);
        return { role: "assistant", content: `answer-${i}` };
      },
    };
  }
  const U = (promptTokens: number, hit: number, extra: Partial<ModelUsage> = {}): ModelUsage =>
    ({ promptTokens, cacheHitTokens: hit, cacheMissTokens: promptTokens - hit, ...extra });

  it("the divergent row's requestId rides the advance's firstCall and the JSONL entry", async () => {
    const model = fakeModel([
      U(5000, 4900),
      U(6000, 5800),
      U(20000, 4000, { requestId: "req_break_1" }),
    ]);
    const advances: WindowAdvance[] = [];
    const tracked = createCacheTrackingModel(model, { onWindowAdvance: (a) => advances.push(a) });
    const m1: AgentMessage[] = [{ role: "user", content: "one" }];
    const m2: AgentMessage[] = [...m1, { role: "assistant", content: "answer-1" }, { role: "user", content: "two" }];
    const m3: AgentMessage[] = [
      { role: "user", content: "DIFFERENT EARLY BYTES" },
      { role: "assistant", content: "answer-1" },
      { role: "user", content: "two" },
    ];
    await tracked.generate({ systemPrompt: "s", messages: m1, tools: [] });
    await tracked.generate({ systemPrompt: "s", messages: m2, tools: [] });
    await tracked.generate({ systemPrompt: "s", messages: m3, tools: [] });
    expect(advances).toHaveLength(1);
    expect(advances[0]!.firstCall?.requestId).toBe("req_break_1");
    // The persisted entry shape keeps it verbatim (same additive lane).
    const entry = buildContextWindowEntry({ id: advances[0]!.to, advancedFrom: advances[0]!.from, firstCall: advances[0]!.firstCall });
    expect(entry.type).toBe(CONTEXT_WINDOW_TYPE);
    const data = (entry as { data: { firstCall?: { requestId?: string } } }).data;
    expect(data.firstCall?.requestId).toBe("req_break_1");
  });

  it("a row without requestId keeps firstCall free of the field", async () => {
    const model = fakeModel([
      U(5000, 4900),
      U(6000, 5800),
      U(20000, 4000),
    ]);
    const advances: WindowAdvance[] = [];
    const tracked = createCacheTrackingModel(model, { onWindowAdvance: (a) => advances.push(a) });
    const m1: AgentMessage[] = [{ role: "user", content: "one" }];
    const m2: AgentMessage[] = [...m1, { role: "assistant", content: "answer-1" }, { role: "user", content: "two" }];
    const m3: AgentMessage[] = [
      { role: "user", content: "DIFFERENT EARLY BYTES" },
      { role: "assistant", content: "answer-1" },
      { role: "user", content: "two" },
    ];
    await tracked.generate({ systemPrompt: "s", messages: m1, tools: [] });
    await tracked.generate({ systemPrompt: "s", messages: m2, tools: [] });
    await tracked.generate({ systemPrompt: "s", messages: m3, tools: [] });
    expect(advances).toHaveLength(1);
    expect("requestId" in (advances[0]!.firstCall ?? {})).toBe(false);
  });
});
