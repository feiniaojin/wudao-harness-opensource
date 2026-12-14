// 调研 139 B7（qwen 9758e015）：MCP stdio stderr 有界环 + 连接失败原因富化 —— 测试先行。
//
// stdio server 崩溃时崩溃栈走 stderr（node 报错栈 / py traceback 同形）；此前
// stderr 只进 trace、连接失败只存 err.message，失败原因只能猜。本组在
// connectServer 汇流面钉三件事：
//   1. 进程早退 / 握手超时 → 失败信息并进「server stderr 尾」（runtime 的
//      failure 字段与 loadMcpTools 的 warn 同源同文）；
//   2. stderr 超 16KiB 环 → 丢头保尾（头部行被驱逐、尾部行在场），且并入块
//      受 2KiB 帽约束；
//   3. 健康连接的 stderr 噪声 → 只进缓冲不告警（连接照常成功、无 failure）。
// 消费面零改动兼容：web 的 McpTab 取 failure 首行显示——基础原因仍居首行，
// 尾部块只出现在详情里。
import { describe, it, expect, afterEach } from "vitest";
import { fileURLToPath } from "node:url";
import { loadMcpTools, closeMcpTools, mcpRuntimeSnapshot, type McpTimeouts } from "../src/mcp/tools.js";
import { STDERR_TAIL_MARKER, STDERR_TAIL_MAX_CHARS } from "../src/mcp/json-rpc.js";
import type { McpConfig } from "../src/mcp/config.js";

const FIXTURE = fileURLToPath(new URL("./fixtures/fake-mcp-server.mjs", import.meta.url));

function stdioConfig(env: Record<string, string>): McpConfig {
  return { servers: { fake: { command: process.execPath, args: [FIXTURE], env } } };
}

/** 一次会失败的 loadMcpTools：回收 warn 面与 runtime failure 字段。 */
async function loadFailing(env: Record<string, string>, timeouts: McpTimeouts = {}) {
  const warns: string[] = [];
  const tools = await loadMcpTools(stdioConfig(env), (m) => warns.push(m), timeouts);
  const failure = mcpRuntimeSnapshot().get("fake")?.failure;
  return { warns, tools, failure };
}

afterEach(async () => {
  await closeMcpTools(); // drain the registry between tests
});

describe("connectServer 失败原因富化（139 B7）", () => {
  it("进程早退：崩溃栈尾并进失败信息——关键行可读，不再是猜", async () => {
    const { warns, tools, failure } = await loadFailing({ FAKE_STDERR_CRASH: "1" });
    expect(tools).toEqual([]); // fail-closed：坏服务器一只工具也不注册
    expect(warns.some((w) => w.includes('mcp server "fake" unavailable'))).toBe(true);
    expect(failure).toContain("Cannot find module 'missing-driver'");
    expect(failure).toContain("at fakeRequire (/srv/fake/server.js:3:11)");
    expect(failure).toContain(STDERR_TAIL_MARKER);
    // warn 与 failure 字段同文（消费面一处真相）。
    expect(warns.join("\n")).toContain("Cannot find module 'missing-driver'");
    // 基础原因仍居首行——web 显示面（failure.split("\n")[0]）零改动兼容。
    expect((failure ?? "").split("\n")[0]).toMatch(/exited unexpectedly/);
  });

  it("握手超时 + stderr 有内容 → 同律（超时错误并进 stderr 尾）", async () => {
    const { failure } = await loadFailing(
      { FAKE_HANG_INIT: "1", FAKE_STDERR_NOISE: "1" },
      { connectMs: 400, shutdownMs: 200 },
    );
    expect(failure).toMatch(/timed out/);
    expect(failure).toContain("warmup deprecation warning");
    expect(failure).toContain(STDERR_TAIL_MARKER);
  });

  it("stderr 超 16KiB 环 → 丢头保尾：头部行不在、尾部行在，并入块受 2KiB 帽", async () => {
    const { failure } = await loadFailing({ FAKE_STDERR_FLOOD: "1", FAKE_STDERR_CRASH: "1" });
    expect(failure).toContain("FLOOD-TAIL"); // 尾部行在场
    expect(failure).toContain("Cannot find module"); // 崩溃栈最后写入 → 必在尾
    expect(failure).not.toContain("FLOOD-HEAD"); // 头部行被环驱逐
    const block = (failure ?? "").slice((failure ?? "").indexOf(STDERR_TAIL_MARKER));
    expect(block.length).toBeLessThanOrEqual(STDERR_TAIL_MARKER.length + 1 + STDERR_TAIL_MAX_CHARS);
  });

  it("健康连接的 stderr 噪声只进缓冲不告警：连接成功、无 failure、无 warn", async () => {
    const { warns, tools, failure } = await loadFailing({ FAKE_STDERR_NOISE: "1" });
    expect(tools.filter((t) => t.name.startsWith("mcp__fake__"))).toHaveLength(7);
    expect(failure).toBeUndefined();
    expect(warns).toEqual([]);
    expect(mcpRuntimeSnapshot().get("fake")?.connected).toBe(true);
  });
});
