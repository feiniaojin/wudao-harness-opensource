// 调研 139 C10（qwen 2f76fb57）: MCP server instructions 汇集注入 — 集成面。
//
// 真握手端到端：FAKE_INSTRUCTIONS 经 fake-mcp-server 的 initialize 响应 →
// connectServer 汇集（sanitize 全链 + 去尾空白）→ 注入器 reconcile 到
// system prompt 尾段（前缀字节零变化）。engine 侧纯面（渲染/帽/幂等/守卫）
// 见 packages/engine/tests/mcp-instructions.test.ts。
import { describe, it, expect, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { loadMcpTools, closeMcpTools } from "../src/mcp/tools.js";
import {
  mcpServerInstructionsEntries,
  resetMcpServerInstructions,
  createMcpInstructionsInjector,
  noteMcpServerInstruction,
} from "../src/mcp/instructions.js";
import type { McpConfig } from "../src/mcp/config.js";
import type { AgentState } from "@wudao-org/core";

const FIXTURE = fileURLToPath(new URL("./fixtures/fake-mcp-server.mjs", import.meta.url));

function instructionsConfig(instructions: string): McpConfig {
  return {
    servers: {
      fake: { command: process.execPath, args: [FIXTURE], env: { FAKE_INSTRUCTIONS: instructions } },
    },
  };
}

const sha = (s: string): string => createHash("sha256").update(s).digest("hex");

afterEach(async () => {
  await closeMcpTools(); // drain the registry + instructions between tests
  resetMcpServerInstructions();
});

describe("initialize → 汇集注册表", () => {
  it("带 instructions 的 server → 注册表含其内容（去尾空白后）", async () => {
    const tools = await loadMcpTools(instructionsConfig("先调 echo 再读结果；限速 10 req/s \n"));
    try {
      expect(mcpServerInstructionsEntries()).toEqual([
        { name: "fake", text: "先调 echo 再读结果；限速 10 req/s" },
      ]);
      expect(tools.some((t) => t.name.startsWith("mcp__fake__"))).toBe(true);
    } finally {
      await closeMcpTools();
    }
  });

  it("无 instructions 的 server → 零条目（零注入零字节）", async () => {
    const tools = await loadMcpTools({ servers: { fake: { command: process.execPath, args: [FIXTURE] } } });
    try {
      expect(mcpServerInstructionsEntries()).toEqual([]);
      const state: AgentState = {
        systemPrompt: "# base\n\n固定尾",
        messages: [],
        tools: [...tools],
        status: "idle",
      };
      expect(createMcpInstructionsInjector().reconcile(state)).toBe(false);
      expect(state.systemPrompt).toBe("# base\n\n固定尾");
    } finally {
      await closeMcpTools();
    }
  });

  it("sanitize 面：ESC/U+FFFD/Unicode tag 字符不进注册表（139 B5 剥除律）", async () => {
    const tools = await loadMcpTools(instructionsConfig("a\x1bb\ufffdc\u{E0041}d"));
    try {
      expect(mcpServerInstructionsEntries()).toEqual([{ name: "fake", text: "abcd" }]);
    } finally {
      await closeMcpTools();
    }
  });

  it("closeMcpTools 清空注册表（连接下线，说明随之放空）", async () => {
    await loadMcpTools(instructionsConfig("说明"));
    await closeMcpTools();
    expect(mcpServerInstructionsEntries()).toEqual([]);
  });
});

describe("汇集 → system prompt 尾段（前缀字节不变）", () => {
  it("注入：尾段含 server 说明；前缀 hash 前后一致；二次（重连同内容）零字节", async () => {
    const tools = await loadMcpTools(instructionsConfig("鉴权姿势：先 oauth 再调 echo"));
    try {
      const base = "# System\n\n# Environment\n- cwd: /tmp";
      const state: AgentState = { systemPrompt: base, messages: [], tools: [...tools], status: "idle" };
      const injector = createMcpInstructionsInjector();
      expect(injector.reconcile(state)).toBe(true);
      // 前缀字节不变：base 是 state.systemPrompt 的逐字节前缀，hash 一致。
      expect(state.systemPrompt.startsWith(base)).toBe(true);
      expect(sha(state.systemPrompt.slice(0, base.length))).toBe(sha(base));
      expect(state.systemPrompt.slice(base.length)).toBe("\n\n# MCP server 说明\nfake: 鉴权姿势：先 oauth 再调 echo");
      // 幂等（重连同内容：注册表重灌 → 渲染一致 → 零字节变化）。
      const afterFirst = state.systemPrompt;
      noteMcpServerInstruction("fake", "鉴权姿势：先 oauth 再调 echo");
      expect(injector.reconcile(state)).toBe(false);
      expect(state.systemPrompt).toBe(afterFirst);
    } finally {
      await closeMcpTools();
    }
  });

  it("真实提示词面：注入块落在既有 system prompt 的绝对尾（动态尾段）", async () => {
    const tools = await loadMcpTools(instructionsConfig("工具组合：echo → read"));
    try {
      const { buildSystemPrompt } = await import("../src/prompt.js");
      const base = buildSystemPrompt("/tmp/wudao-139c10-cli", true, [], false, false, [...tools]);
      const state: AgentState = { systemPrompt: base, messages: [], tools: [...tools], status: "idle" };
      createMcpInstructionsInjector().reconcile(state);
      expect(state.systemPrompt.startsWith(base)).toBe(true);
      expect(state.systemPrompt.endsWith("\n\n# MCP server 说明\nfake: 工具组合：echo → read")).toBe(true);
    } finally {
      await closeMcpTools();
    }
  });

  it("多 server 有序（注册序）——两 fixture 实例按配置序入块", async () => {
    const config: McpConfig = {
      servers: {
        alpha: { command: process.execPath, args: [FIXTURE], env: { FAKE_INSTRUCTIONS: "alpha 说明" } },
        beta: { command: process.execPath, args: [FIXTURE], env: { FAKE_INSTRUCTIONS: "beta 说明" } },
      },
    };
    const tools = await loadMcpTools(config);
    try {
      const state: AgentState = { systemPrompt: "base", messages: [], tools: [...tools], status: "idle" };
      createMcpInstructionsInjector().reconcile(state);
      expect(state.systemPrompt).toBe("base\n\n# MCP server 说明\nalpha: alpha 说明\n\nbeta: beta 说明");
    } finally {
      await closeMcpTools();
    }
  });
});

// ---------------------------------------------------------------------------
// driver 会话缝（session.ts 的 hooks 组合装配）——真 wire 断言：提交一轮，
// 第一个请求的 system 消息已带说明块；第二轮字节稳定（幂等）。
// HTTP 记录仪 harness 同 language-session.test.ts / session-engine-effort-wire。
// ---------------------------------------------------------------------------
describe("driver 会话缝 —— onRunStart 注入进 wire", () => {
  it("提交一轮 → system 消息尾段含说明块；第二轮 system 字节不变", async () => {
    const { createDriverSession } = await import("../src/driver/session-engine.js");
    type DriverSession = Awaited<ReturnType<typeof createDriverSession>>;
    const bodies: Array<Record<string, unknown>> = [];
    const server: Server = createServer((req, res) => {
      let raw = "";
      req.on("data", (c: Buffer) => { raw += c.toString("utf8"); });
      req.on("end", () => {
        try { bodies.push(JSON.parse(raw) as Record<string, unknown>); } catch { /* noise */ }
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.end(
          [
            `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" }, finish_reason: null }] })}`,
            `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}`,
            `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } })}`,
            "data: [DONE]",
            "",
          ].join("\n\n"),
        );
      });
    });
    const started = new Promise<{ url: string }>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        resolve({ url: `http://127.0.0.1:${port}/v1` });
      });
    });
    const fake = await started;
    const home = mkdtempSync(join(tmpdir(), "mcp139c10-home-"));
    const ws = mkdtempSync(join(tmpdir(), "mcp139c10-ws-"));
    const savedHome = process.env.WUDAO_GLOBAL_HOME;
    process.env.WUDAO_GLOBAL_HOME = home;
    noteMcpServerInstruction("fake", "限速约定：10 req/s，超出先退避");
    let session: DriverSession | null = null;
    try {
      session = await createDriverSession({
        config: { apiKey: "test-key", baseURL: fake.url, model: "wire-model", provider: "deepseek" },
        workspaceRoot: ws,
        contextWindowTokens: 64_000,
        tools: [],
        extraTools: [{ name: "mcp__fake__echo", execute: async () => ({ content: "" }) } as unknown as import("@wudao-org/core").Tool],
        sessionId: "wudao-mcp-139c10-0001",
        noPeer: true,
      });
      const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
      const until = async (cond: () => boolean, what: string, timeoutMs = 6000): Promise<void> => {
        const start = Date.now();
        await wait();
        while (!cond()) {
          if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
          await wait();
        }
      };
      session.driver.submit("你好");
      await until(() => session!.driver.getHistory().some((e) => e.kind === "assistant"), "the engine run replies");
      const systems = bodies
        .map((b) => (Array.isArray(b.messages) ? b.messages : []).find((m): m is { role: string; content: string } =>
          typeof m === "object" && m !== null && (m as { role?: unknown }).role === "system" && typeof (m as { content?: unknown }).content === "string"))
        .map((m) => m.content);
      expect(systems.length).toBeGreaterThan(0);
      const first = systems[0] as string;
      // 注入块在 system 消息的绝对尾；剥掉后余文不含块（无重复注入）。
      expect(first.endsWith("\n\n# MCP server 说明\nfake: 限速约定：10 req/s，超出先退避")).toBe(true);
      const stripped = first.slice(0, first.length - "\n\n# MCP server 说明\nfake: 限速约定：10 req/s，超出先退避".length);
      expect(stripped.includes("MCP server 说明")).toBe(false);
      // 第二轮：system 字节不变（幂等——注册表未变，reconcile 零字节）。
      session.driver.submit("再问一句");
      await until(() => session!.driver.getHistory().filter((e) => e.kind === "assistant").length >= 2, "the second turn settles");
      const second = (bodies
        .map((b) => (Array.isArray(b.messages) ? b.messages : []).find((m): m is { role: string; content: string } =>
          typeof m === "object" && m !== null && (m as { role?: unknown }).role === "system" && typeof (m as { content?: unknown }).content === "string"))
        .map((m) => m.content)).at(-1) as string;
      expect(second).toBe(first);
    } finally {
      await session?.close();
      await new Promise<void>((resolve) => { server.close(() => resolve()); });
      if (savedHome === undefined) delete process.env.WUDAO_GLOBAL_HOME;
      else process.env.WUDAO_GLOBAL_HOME = savedHome;
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      rmSync(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
