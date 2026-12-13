// 前缀账本 L3 — 消费层验收测试 §4-4/6/7/8/11（engine 面）。
// Spec：docs/superpowers/specs/2026-12-12-prefix-ledger-design.md。
// 纯函数面（join/通知文案/去重/法证//ctx-diff 解析）——全确定性，无网络。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PrefixLedger,
  formatCtxDiffReport,
  prefixPointerKey,
  type ModelInput,
  type ModelToolDefinition,
  type PrefixPointer,
  type PrefixCallObservation,
} from "@wudao-org/core";
import {
  joinPrefixAttribution,
  formatPrefixBreachNotice,
  PointerBreachDedup,
  type CacheWasteReport,
} from "../src/services/cache-report.js";
import { spillPrefixForensic } from "../src/services/prefix-forensics.js";
import { parseReplCommand } from "../src/services/repl-commands.js";

function tool(name: string): ModelToolDefinition {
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

const missReport: CacheWasteReport = {
  missedTokens: 34567,
  idleMs: 1000,
  modelChanged: false,
  cause: "miss",
};

function obsOf(partial: Partial<PrefixCallObservation>): PrefixCallObservation {
  return {
    fingerprint: { stableHash: "x", messageHashes: [] },
    declaredCauses: [],
    at: 0,
    streamKey: "main",
    callSeq: 1,
    relation: "diverged",
    toolSchemaChars: 0,
    ...partial,
  };
}

describe("§4-4/§4-6 Monitor 联合归因", () => {
  it("miss + declared → quiet（零新通知面，coldTurnExpected 语义）", () => {
    const decision = joinPrefixAttribution(missReport, obsOf({ declaredCauses: ["compaction"] }));
    expect(decision.action).toBe("quiet");
    expect(decision.notice).toBeUndefined();
  });

  it("miss + 未声明 diverged → breach：文案含指针 + token 数", () => {
    const pointer: PrefixPointer = { segment: "stable", field: "tools", index: 2, key: "description" };
    const decision = joinPrefixAttribution(missReport, obsOf({ undeclaredDiverged: true, pointer }));
    expect(decision.action).toBe("breach");
    expect(decision.notice).toContain("stable.tools[2].description");
    expect(decision.notice).toContain("34567");
  });

  it("同指针段第二次不重复通知（每指针段一次会话内去重）", () => {
    const dedup = new PointerBreachDedup();
    const pointer: PrefixPointer = { segment: "messages", index: 4, field: "content" };
    expect(dedup.shouldNotify(pointer)).toBe(true);
    expect(dedup.shouldNotify(pointer)).toBe(false);
    // 不同指针段不受影响。
    expect(dedup.shouldNotify({ segment: "messages", index: 5, field: "content" })).toBe(true);
  });

  it("通知文案：中文冒号纪律（ω99-205 全角）", () => {
    const notice = formatPrefixBreachNotice({ segment: "stable", field: "systemPrompt" }, 12000);
    expect(notice).toContain("stable.systemPrompt");
    expect(notice).toContain("12000");
    expect(notice).not.toMatch(/[^\x00-\x7f][:]\s/); // 中文后不得跟半角冒号
  });

  // DeepSeek-Reasonix PrefixShape.ToolSchemaTokens 对位（round 4）：工具
  // schema 引发 stable 段未声明分歧时，升级通知携带该面的字符体积
  //（「≈N 字符工具 schema」——非工具指针不带）。
  it("工具 schema 分歧的 breach 通知含 ≈N 字符工具 schema；非工具指针不带", () => {
    const toolPointer: PrefixPointer = { segment: "stable", field: "tools", index: 2, key: "description" };
    const decision = joinPrefixAttribution(missReport, obsOf({ undeclaredDiverged: true, pointer: toolPointer, toolSchemaChars: 4321 }));
    expect(decision.action).toBe("breach");
    expect(decision.notice).toContain("≈4321 字符工具 schema");
    const sysDecision = joinPrefixAttribution(
      missReport,
      obsOf({ undeclaredDiverged: true, pointer: { segment: "stable", field: "systemPrompt" }, toolSchemaChars: 4321 }),
    );
    expect(sysDecision.notice).not.toContain("工具 schema");
  });

  it("无账本记录 → plain（走既有通知，不升级不静默）", () => {
    expect(joinPrefixAttribution(missReport, undefined).action).toBe("plain");
  });

  it("§4-11：非 main 流永不告警（结构性差异不是 bug 信号）", () => {
    const sideObs = obsOf({ streamKey: "side:subagent", undeclaredDiverged: true, pointer: { segment: "stable", field: "systemPrompt" } });
    expect(joinPrefixAttribution(missReport, sideObs).action).toBe("plain");
  });

  it("已解释的 cause（model_changed 等）不参与 join——既有标签通知不被吞", () => {
    const explained: CacheWasteReport = { ...missReport, modelChanged: true, cause: "model_changed" };
    expect(joinPrefixAttribution(explained, obsOf({ declaredCauses: ["model_switch"] })).action).toBe("plain");
    expect(joinPrefixAttribution(explained, obsOf({ undeclaredDiverged: true, pointer: { segment: "stable", field: "systemPrompt" } })).action).toBe("plain");
  });
});

describe("§4-7 /ctx-diff", () => {
  it("解析：/ctx-diff 与 /ctx-diff 3", () => {
    expect(parseReplCommand("/ctx-diff")).toEqual({ kind: "ctxDiff" });
    expect(parseReplCommand("/ctx-diff 3")).toEqual({ kind: "ctxDiff", n: 3 });
    // 前缀邻居纪律：/ctx-diffx 是普通提示词。
    expect(parseReplCommand("/ctx-diffx").kind).toBe("prompt");
  });

  it("输出含 relation/声明方/指针/摘录", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    // 未声明 diverged：改工具描述。
    const tools = [...mkInput().tools];
    tools[1] = { ...tools[1]!, description: "写文件（改）" };
    ledger.record(mkInput({ tools, messages: [...mkInput().messages, { role: "user", content: "第二问" }] }), "main");
    const report = formatCtxDiffReport(ledger);
    expect(report).toContain("diverged");
    expect(report).toContain("未声明");
    expect(report).toContain("stable.tools[1].description");
    expect(report).toContain("摘录");
  });

  it("声明方展示：declared causes 的中文词表", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.declare("compaction");
    ledger.record(mkInput({ systemPrompt: "sys2" }), "main");
    const report = formatCtxDiffReport(ledger);
    expect(report).toContain("压缩边界 声明");
  });

  it("回溯窗外诚实拒绝", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput({ messages: [...mkInput().messages, { role: "user", content: "a" }] }), "main");
    expect(formatCtxDiffReport(ledger, { n: 5 })).toContain("超出回溯窗");
    expect(formatCtxDiffReport(ledger, { n: 1 })).not.toContain("超出回溯窗");
  });
});

describe("§4-8 法证落盘", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "prefix-forensic-"));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function spillN(ledger: PrefixLedger, n: number): Promise<void> {
    for (let i = 0; i < n; i += 1) {
      ledger.record(mkInput(), "main");
      ledger.record(mkInput({ systemPrompt: `sys-undeclared-${i}` }), "main");
      const pair = ledger.retainedPairs().at(-1);
      if (pair !== undefined) await spillPrefixForensic(dir, "sess8", pair);
    }
  }

  it("未声明 diverged 落盘一对 JSON（含两侧 + 指针 + 声明状态）", async () => {
    const ledger = new PrefixLedger({ sessionId: "sess1" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput({ systemPrompt: "sys-changed" }), "main");
    const pair = ledger.retainedPairs().at(-1)!;
    const written = await spillPrefixForensic(dir, "sess1", pair);
    expect(written).toBeDefined();
    const doc = JSON.parse(readFileSync(written!, "utf8")) as Record<string, unknown>;
    expect(doc.pointer).toEqual({ segment: "stable", field: "systemPrompt" });
    expect(doc.declaredCauses).toEqual([]);
    expect((doc.prev as { systemPrompt: string }).systemPrompt).toBe("sys");
    expect((doc.curr as { systemPrompt: string }).systemPrompt).toBe("sys-changed");
  });

  it("声明 diverged 不落盘（保留策略在账本层：无保留对可落）", () => {
    const ledger = new PrefixLedger({ sessionId: "sess1" });
    ledger.record(mkInput(), "main");
    ledger.declare("compaction");
    ledger.record(mkInput({ systemPrompt: "sys-declared" }), "main");
    expect(ledger.retainedPairs()).toHaveLength(0);
  });

  it("只保留最近 8 对", async () => {
    const ledger = new PrefixLedger({ sessionId: "sess8" });
    await spillN(ledger, 10);
    const files = readdirSync(join(dir, ".wudao", "debug", "sess8", "prefix")).filter((f) => f.endsWith(".json"));
    expect(files).toHaveLength(8);
  });

  it("写失败静默（观察者纪律，返回 undefined 不抛）", async () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.record(mkInput({ systemPrompt: "sys-x" }), "main");
    const pair = ledger.retainedPairs().at(-1)!;
    await expect(spillPrefixForensic("/nonexistent-root-xyz/forbidden", "s", pair)).resolves.toBeUndefined();
  });
});

describe("指针去重键与 attachUsage 联合", () => {
  it("prefixPointerKey 稳定", () => {
    expect(prefixPointerKey({ segment: "stable", field: "systemPrompt" })).toBe("stable.systemPrompt");
  });

  it("attachUsage 把 missedTokens 挂到最新 main 记录（/ctx-diff 可见）", () => {
    const ledger = new PrefixLedger({ sessionId: "s" });
    ledger.record(mkInput(), "main");
    ledger.declare("compaction");
    ledger.record(mkInput({ systemPrompt: "sys2" }), "main");
    ledger.attachUsage("main", 34567);
    expect(formatCtxDiffReport(ledger)).toContain("missedTokens=34567");
  });
});
