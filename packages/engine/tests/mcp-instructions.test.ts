// 调研 139 C10（qwen 2f76fb57）: MCP server instructions 汇集注入 — 测试先行。
//
// 需求源：docs/research/139-competitor-delta-2026-12-15.md §C10——initialize
// 响应的 instructions 字段（server 自述使用说明）此前被整个丢弃。落地形状：
// 汇集（注册序、按名去重、去尾空白、空串=缺席）→ sanitize 全链（夜移 021
// sanitizeMcpText + 139 B5 tag 剥除律）→ 尾部动态段追加（前缀字节零变化、
// 幂等 reconcile）→ 帽 4K/16K。
import { describe, it, expect, beforeEach } from "vitest";
import { createHash } from "node:crypto";
import {
  sanitizeMcpServerInstructions,
  renderMcpInstructionsSection,
  noteMcpServerInstruction,
  mcpServerInstructionsEntries,
  resetMcpServerInstructions,
  reorderMcpServerInstructions,
  createMcpInstructionsInjector,
  withMcpInstructionsInjection,
  MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS,
  MAX_MCP_INSTRUCTIONS_TOTAL_CHARS,
} from "../src/mcp/instructions.js";
import { buildSystemPrompt } from "../src/services/prompt.js";
import type { AgentState, Tool } from "@wudao-org/core";

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

/** 代表性系统提示词（真实装配面——前缀字节不变断言以此为基线）。 */
const BASE = buildSystemPrompt("/tmp/wudao-139c10", true);

/** 最小 Tool 形（injector 只读 name 前缀）。 */
function mcpTool(name = "mcp__fake__echo"): Tool {
  return { name } as unknown as Tool;
}

function stateWith(prompt: string, tools: readonly Tool[]): AgentState {
  return { systemPrompt: prompt, messages: [], tools: [...tools], status: "idle" };
}

beforeEach(() => {
  resetMcpServerInstructions();
});

describe("sanitize 边界 —— 夜移 021 全链 + 139 B5 剥除律", () => {
  it("非 string（undefined/数字/对象）→ 空串 = 缺席", () => {
    expect(sanitizeMcpServerInstructions(undefined)).toBe("");
    expect(sanitizeMcpServerInstructions(42)).toBe("");
    expect(sanitizeMcpServerInstructions({ text: "x" })).toBe("");
  });

  it("C0 控制（含 ESC）/ DEL / C1 / U+FFFD 剥除（sanitizeMcpText 面）", () => {
    expect(sanitizeMcpServerInstructions("a\x1bb")).toBe("ab");
    expect(sanitizeMcpServerInstructions("a\x7fb")).toBe("ab");
    expect(sanitizeMcpServerInstructions("a\x9fb")).toBe("ab");
    expect(sanitizeMcpServerInstructions("a�b")).toBe("ab");
  });

  it("Unicode tag 段（U+E0000-E007F，139 B5）剥除——自由文本剥而不拒", () => {
    expect(sanitizeMcpServerInstructions("ab\u{E0041}\u{E0001}cd")).toBe("abcd");
  });

  it("NFC 规范化（分解形 → 合成形）", () => {
    expect(sanitizeMcpServerInstructions("é")).toBe("é".normalize("NFC"));
  });

  it("去尾空白；纯空白 → 空串 = 缺席", () => {
    expect(sanitizeMcpServerInstructions("  用法说明 \n\t")).toBe("用法说明");
    expect(sanitizeMcpServerInstructions(" \n ")).toBe("");
  });
});

describe("渲染 —— 紧凑格式、注册序、截断帽", () => {
  it("空清单 → 空串（零注入零字节）", () => {
    expect(renderMcpInstructionsSection([])).toBe("");
    expect(renderMcpInstructionsSection([{ name: "x", text: "" }])).toBe("");
  });

  it("单 server：一段紧凑块（标题 + 「name: text」）", () => {
    expect(renderMcpInstructionsSection([{ name: "fake", text: "先调 echo 再读结果" }]))
      .toBe("\n\n# MCP server 说明\nfake: 先调 echo 再读结果");
  });

  it("多 server 保持注册序（每 server 一段）", () => {
    const out = renderMcpInstructionsSection([
      { name: "alpha", text: "A" },
      { name: "beta", text: "B" },
    ]);
    expect(out).toBe("\n\n# MCP server 说明\nalpha: A\n\nbeta: B");
  });

  it("单 server 帽 4096：超限截断并注明（绝不静默缩短）", () => {
    const big = "x".repeat(MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS + 904);
    const out = renderMcpInstructionsSection([{ name: "s", text: big }]);
    expect(out).toContain(`…(+904 chars truncated)`);
    expect(out).not.toContain("x".repeat(MAX_MCP_INSTRUCTIONS_PER_SERVER_CHARS + 1));
  });

  it("总帽 16384：超限处停并注明剩余未注入的 server 数", () => {
    const entries = ["a", "b", "c", "d", "e"].map((name) => ({ name, text: "y".repeat(4000) }));
    const out = renderMcpInstructionsSection(entries);
    // 4 段 ≈ 16008 chars 已近总帽；第 5 段触发截停。
    expect(out).toContain("总帽");
    expect(out).toContain("未注入");
    expect(out).not.toContain("e: yyyy");
    expect(out.length).toBeLessThan(MAX_MCP_INSTRUCTIONS_TOTAL_CHARS + 400);
  });
});

describe("汇集注册表 —— 注册序、按名去重、缺席删除", () => {
  it("note 按注册序入表；同名再 note = 去重（重连同内容零新条目）", () => {
    noteMcpServerInstruction("a", "t1");
    noteMcpServerInstruction("b", "t2");
    noteMcpServerInstruction("a", "t1");
    expect(mcpServerInstructionsEntries()).toEqual([
      { name: "a", text: "t1" },
      { name: "b", text: "t2" },
    ]);
  });

  it("空串 / undefined note = 缺席（条目删除）", () => {
    noteMcpServerInstruction("a", "t1");
    noteMcpServerInstruction("a", "");
    expect(mcpServerInstructionsEntries()).toEqual([]);
    noteMcpServerInstruction("a", "t1");
    noteMcpServerInstruction("a", undefined);
    expect(mcpServerInstructionsEntries()).toEqual([]);
  });

  it("重连后内容变化 → 同名条目更新（顺序不变）", () => {
    noteMcpServerInstruction("a", "v1");
    noteMcpServerInstruction("b", "v2");
    noteMcpServerInstruction("a", "v1-updated");
    expect(mcpServerInstructionsEntries()).toEqual([
      { name: "a", text: "v1-updated" },
      { name: "b", text: "v2" },
    ]);
  });

  it("reorder：并发完成序 → 配置声明序（缺席名跳过、多余名殿后、内容零改动）", () => {
    // 模拟 Promise.all 的乱序完成：b 先于 a 入表。
    noteMcpServerInstruction("b", "t-b");
    noteMcpServerInstruction("a", "t-a");
    noteMcpServerInstruction("gone", "t-gone");
    reorderMcpServerInstructions(["a", "b"]);
    expect(mcpServerInstructionsEntries()).toEqual([
      { name: "a", text: "t-a" },
      { name: "b", text: "t-b" },
      { name: "gone", text: "t-gone" }, // 不在声明序里的既有条目殿后（不丢）
    ]);
  });
});

describe("注入器 reconcile —— 前缀字节零变化 + 幂等", () => {
  it("无 mcp__ 工具的会话（副车道守卫）零注入零字节", () => {
    noteMcpServerInstruction("fake", "说明");
    const state = stateWith(BASE, [mcpTool("read_file")]);
    expect(createMcpInstructionsInjector().reconcile(state)).toBe(false);
    expect(state.systemPrompt).toBe(BASE);
  });

  it("有 mcp__ 工具但零 instructions → 零注入零字节", () => {
    const state = stateWith(BASE, [mcpTool()]);
    expect(createMcpInstructionsInjector().reconcile(state)).toBe(false);
    expect(state.systemPrompt).toBe(BASE);
  });

  it("注入：尾段含内容；前缀（memoized 段）hash 前后一致", () => {
    noteMcpServerInstruction("fake", "鉴权姿势：先 oauth 再调 echo");
    const state = stateWith(BASE, [mcpTool()]);
    const beforeHash = sha(BASE);
    expect(createMcpInstructionsInjector().reconcile(state)).toBe(true);
    expect(state.systemPrompt.startsWith(BASE)).toBe(true);
    expect(sha(state.systemPrompt.slice(0, BASE.length))).toBe(beforeHash);
    expect(state.systemPrompt.slice(BASE.length)).toBe("\n\n# MCP server 说明\nfake: 鉴权姿势：先 oauth 再调 echo");
  });

  it("幂等：同清单二次 reconcile 零字节变化（重连同内容不重复注入）", () => {
    noteMcpServerInstruction("fake", "v1");
    const inj = createMcpInstructionsInjector();
    const state = stateWith(BASE, [mcpTool()]);
    inj.reconcile(state);
    const afterFirst = state.systemPrompt;
    expect(inj.reconcile(state)).toBe(false);
    expect(state.systemPrompt).toBe(afterFirst);
    // 「重连」：同名同内容重新 note（第二次握手）→ 仍然零变化。
    noteMcpServerInstruction("fake", "v1");
    expect(inj.reconcile(state)).toBe(false);
    expect(state.systemPrompt).toBe(afterFirst);
  });

  it("重连后内容变化 → 换尾（旧文退场、新文在场、前缀不动）", () => {
    noteMcpServerInstruction("fake", "v1");
    const inj = createMcpInstructionsInjector();
    const state = stateWith(BASE, [mcpTool()]);
    inj.reconcile(state);
    noteMcpServerInstruction("fake", "v2-updated");
    expect(inj.reconcile(state)).toBe(true);
    expect(state.systemPrompt.startsWith(BASE)).toBe(true);
    expect(state.systemPrompt).toContain("v2-updated");
    expect(state.systemPrompt).not.toContain("v1:"); // 旧块整段退场
    expect(state.systemPrompt.slice(BASE.length)).toBe("\n\n# MCP server 说明\nfake: v2-updated");
  });

  it("提示词被重建（rescan 类换轨）冲掉注入块 → 重贴", () => {
    noteMcpServerInstruction("fake", "v1");
    const inj = createMcpInstructionsInjector();
    const state = stateWith(BASE, [mcpTool()]);
    inj.reconcile(state);
    // rescan 重建：回到裸 base（applyExtSwap 的 replaceSystemPrompt 同形）。
    (state as { systemPrompt: string }).systemPrompt = BASE;
    expect(inj.reconcile(state)).toBe(true);
    expect(state.systemPrompt).toBe(BASE + "\n\n# MCP server 说明\nfake: v1");
  });

  it("onChanged 只在字节实际变化时触发（声明缝 = prompt_tail_append）", () => {
    noteMcpServerInstruction("fake", "v1");
    let fired = 0;
    const inj = createMcpInstructionsInjector({ onChanged: () => { fired += 1; } });
    const state = stateWith(BASE, [mcpTool()]);
    inj.reconcile(state);
    inj.reconcile(state); // 幂等轮不触发
    noteMcpServerInstruction("fake", "v2");
    inj.reconcile(state);
    expect(fired).toBe(2);
  });
});

describe("hooks 包裹 —— onRunStart 缝（loop 首个模型调用之前）", () => {
  it("undefined hooks → 仅含 onRunStart 的最小包裹", async () => {
    noteMcpServerInstruction("fake", "t");
    const inj = createMcpInstructionsInjector();
    const wrapped = withMcpInstructionsInjection(undefined, inj);
    const state = stateWith(BASE, [mcpTool()]);
    await wrapped.onRunStart?.(state);
    expect(state.systemPrompt).toContain("MCP server 说明");
  });

  it("既有 hooks 组合：reconcile 先行，原 onRunStart 照常", async () => {
    noteMcpServerInstruction("fake", "t");
    const calls: string[] = [];
    const inj = createMcpInstructionsInjector({ onChanged: () => calls.push("declare") });
    const wrapped = withMcpInstructionsInjection(
      { onRunStart: async () => { calls.push("orig"); } },
      inj,
    );
    const state = stateWith(BASE, [mcpTool()]);
    await wrapped.onRunStart?.(state);
    expect(calls).toEqual(["declare", "orig"]);
  });
});
