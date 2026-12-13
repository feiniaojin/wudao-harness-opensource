// 前缀账本评审修（2026-12-12 review，三审修正）——组合面 + 驱动级集成 +
// 缝接线验收。全确定性（假模型 / 临时目录），无网络。
//
//   评审修 1+6：makeAttributedWasteNotifier 组合测试（monitor+join+dedup+
//     spill 经 session.ts noteCacheWaste 缝本体驱动；良性已声明 miss 先来
//     不许饿死后来的真未声明分歧——spec §4-6 三审修正的组合形态）。
//   评审修 2：auto-refine 门/refine 规划器打 memory_refine side 流标签，
//     不污染主车道。
//   评审修 3：/clear、loadHistory 漏斗（rewind/switch/edit 剪枝共用）、
//     /compact（manual_compact）的驱动级接线断言。
//   评审修 7：驱动级挂载 + /ctx-diff 经 submit 路由。
import { describe, it, expect } from "vitest";
import { PrefixLedger, withPrefixLedger, type ModelClient, type ModelInput, type ModelUsage } from "@wudao-org/core";
import {
  CacheWasteMonitor,
  PointerBreachDedup,
  makeAttributedWasteNotifier,
} from "../src/services/cache-report.js";
import { reviewAutoRefineGate } from "../src/memory/auto-refine.js";
import { createAgentDriver, type AgentDriver, type AgentDriverOptions } from "../src/driver/agent-driver.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";

// 引擎单测的最小装配（steer-semantics 同款）：假流模型不走真实 provider，
// providerPort 三件全给缺席值。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
} as unknown as ProviderPort);

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

function tool(name: string): ModelInput["tools"][number] {
  return { name, description: `工具 ${name}`, parameters: { type: "object", properties: {} } };
}

function mkInput(overrides: Partial<Pick<ModelInput, "systemPrompt" | "tools" | "messages">> = {}): ModelInput {
  return {
    systemPrompt: "sys",
    tools: [tool("read"), tool("write")],
    messages: [
      { role: "user", content: "第一问" },
      { role: "assistant", content: "第一答" },
    ],
    ...overrides,
  };
}

describe("评审修 1+6：组合面（makeAttributedWasteNotifier）", () => {
  interface Harness {
    ledger: PrefixLedger;
    model: ModelClient;
    notify: (u: ModelUsage) => void;
    notices: string[];
    spills: string[];
  }
  function harness(): Harness {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const model = withPrefixLedger(
      {
        async generate() {
          return { role: "assistant", content: "ok" };
        },
      },
      ledger,
    );
    const notices: string[] = [];
    const spills: string[] = [];
    const monitor = new CacheWasteMonitor(Number.POSITIVE_INFINITY); // 不把 miss 归成 idle
    const notifier = makeAttributedWasteNotifier({
      monitor,
      ledger,
      dedup: new PointerBreachDedup(),
      notify: (t) => notices.push(t),
      spill: (pair) => spills.push(pair.curr),
      rowOf: (u) => ({
        promptTokens: u.promptTokens,
        cacheHitTokens: u.cacheHitTokens,
        cacheWriteTokens: 1, // 该 provider 报缓存拆分（reportsCacheSplit 门）
        modelKey: "p/m",
        at: Date.now(),
      }),
    });
    return { ledger, model, notify: notifier, notices, spills };
  }

  it("良性已声明 miss 先来 → quiet；随后真未声明分歧 → breach 照常 + spill（不被 miss 预算饿死）", async () => {
    const h = harness();
    await h.model.generate(mkInput());
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 }); // 基线行
    // 已声明的良性分歧（压缩边界）→ miss 报告但 quiet，吞掉 miss 首因。
    h.ledger.declare("compaction");
    await h.model.generate(mkInput({ systemPrompt: "sys-compact" }));
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    expect(h.notices).toEqual([]);
    // run 收口（声明过期）——良性分歧的声明不外溢到后来的调用。
    h.ledger.expireDeclarations();
    // 真未声明分歧：monitor 的 "miss" cause 已消耗——breach 仍必须发出。
    await h.model.generate(mkInput({ systemPrompt: "sys-rogue" }));
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toContain("stable.systemPrompt");
    expect(h.notices[0]).toContain("100000");
    expect(h.spills).toHaveLength(1);
    // 同指针段第二次不重复通知（真门：每指针段一次）。
    await h.model.generate(mkInput({ systemPrompt: "sys-rogue-2" }));
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    expect(h.notices).toHaveLength(1);
  });

  it("无账本信号（plain）→ 既有 miss 通知原样（first-of-cause 一次）", async () => {
    const h = harness();
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 }); // 基线（无观察）
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toContain("前缀缓存未命中");
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    expect(h.notices).toHaveLength(1); // 每 cause 一次
  });

  it("声明但 relation 非 diverged → 不 quiet（评审修 8：quiet 需要 diverged）", async () => {
    const h = harness();
    await h.model.generate(mkInput());
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    h.ledger.declare("steering_inject");
    await h.model.generate(mkInput({ messages: [...mkInput().messages, { role: "user", content: "转向" }] }));
    h.notify({ promptTokens: 100_000, cacheHitTokens: 0, cacheMissTokens: 0 });
    // append_only + 声明：join 不是 quiet——miss 报告走既有通知（此处首因已耗则静默）。
    expect(h.notices).toHaveLength(1);
  });
});

describe("评审修 2：memory_refine side 流", () => {
  it("auto-refine 门的调用带 querySource=memory_refine；不污染主车道比较基点", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    const inputs: ModelInput[] = [];
    const model = withPrefixLedger(
      {
        async generate(input: ModelInput) {
          inputs.push(input);
          return { role: "assistant", content: '{"shouldRefine": false, "rationale": "no"}' };
        },
      },
      ledger,
    );
    // 主车道先有一笔。
    await model.generate(mkInput());
    // 门调用（无标签会落主车道的旧缺陷形状）。
    const verdict = await reviewAutoRefineGate(model, mkInput().messages, { reason: "turns", turnsSinceLastReview: 5 });
    expect(verdict.shouldRefine).toBe(false);
    expect(inputs[1]?.querySource).toBe("memory_refine");
    expect(ledger.lastObservation("side:memory_refine")?.streamKey).toBe("side:memory_refine");
    // 主车道下一次纯追加 → append_only（门的独占提示词没有污染主链）。
    await model.generate(mkInput({ messages: [...mkInput().messages, { role: "user", content: "第二问" }] }));
    expect(ledger.lastObservation()?.relation).toBe("append_only");
  });
});

describe("评审修 3+7：驱动级集成（挂载 / ctx-diff / clear / loadHistory / compact）", () => {
  function makeDriver(ledger: PrefixLedger): { driver: AgentDriver; inputs: ModelInput[] } {
    const inputs: ModelInput[] = [];
    const model = withPrefixLedger(
      {
        async generate(input: ModelInput) {
          inputs.push(input);
          return { role: "assistant", content: "答" };
        },
      },
      ledger,
    );
    const driver = createAgentDriver({
      model,
      tools: [],
      systemPrompt: "sys",
      prefixLedger: ledger,
    } as unknown as AgentDriverOptions);
    return { driver, inputs };
  }

  it("挂载 + run 记账 + /ctx-diff 经 submit 路由", async () => {
    const ledger = new PrefixLedger({ sessionId: "drv" });
    const { driver } = makeDriver(ledger);
    driver.submit("第一问");
    await until(() => driver.isIdle() && (ledger.records("main").length >= 1), "first main record");
    expect(ledger.lastObservation()?.relation).toBe("first");
    driver.submit("第二问");
    await until(() => ledger.records("main").length >= 2, "second main record");
    expect(ledger.lastObservation()?.relation).not.toBe("first");
    driver.submit("/ctx-diff");
    await until(() => driver.getHistory().some((h) => typeof (h as { text?: string }).text === "string" && (h as { text?: string }).text!.includes("（ctx-diff）")), "ctx-diff notice");
    const line = driver.getHistory().find((h) => typeof (h as { text?: string }).text === "string" && (h as { text?: string }).text!.includes("（ctx-diff）")) as { text: string };
    expect(line.text).toContain("append_only");
    expect(line.text).toContain("第 1 → 2");
  });

  it("/clear → history_rewrite + 链重置（下一调用 first + session_start）", async () => {
    const ledger = new PrefixLedger({ sessionId: "drv2" });
    const { driver } = makeDriver(ledger);
    driver.submit("第一问");
    await until(() => ledger.records("main").length >= 1, "first record");
    expect(driver.submit("/clear")).toBe("cleared");
    driver.submit("新会话第一问");
    await until(() => {
      const obs = ledger.lastObservation();
      return obs !== undefined && obs.relation === "first" && obs.callSeq > 1;
    }, "post-clear first record");
    const obs = ledger.lastObservation();
    expect(obs?.declaredCauses).toEqual(expect.arrayContaining(["history_rewrite", "session_start"]));
  });

  it("loadHistory 漏斗 → history_rewrite + 链重置（rewind/switch/edit 剪枝共用本缝）", async () => {
    const ledger = new PrefixLedger({ sessionId: "drv3" });
    const { driver } = makeDriver(ledger);
    driver.submit("第一问");
    await until(() => ledger.records("main").length >= 1, "first record");
    driver.loadHistory([{ role: "user", content: "另一段历史" }], "other-session");
    driver.submit("续问");
    await until(() => {
      const obs = ledger.lastObservation();
      return obs !== undefined && obs.relation === "first" && obs.callSeq > 1;
    }, "post-loadHistory first record");
    expect(ledger.lastObservation()?.declaredCauses).toEqual(expect.arrayContaining(["history_rewrite", "session_start"]));
  });

  it("/compact → manual_compact 声明落在下一主车道调用", async () => {
    const ledger = new PrefixLedger({ sessionId: "drv4" });
    const { driver } = makeDriver(ledger);
    driver.submit("第一问");
    await until(() => ledger.records("main").length >= 1 && driver.isIdle(), "first record + idle");
    expect(["notice", "queued"]).toContain(driver.submit("/compact"));
    await until(() => driver.isIdle(), "compact settles");
    driver.submit("压缩后续问");
    await until(() => {
      const obs = ledger.lastObservation();
      return obs !== undefined && obs.callSeq > 1;
    }, "post-compact record");
    expect(ledger.lastObservation()?.declaredCauses).toContain("manual_compact");
  });
});
