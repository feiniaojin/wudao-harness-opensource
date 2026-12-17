// 用户需求 12-17 全部会话出口 — sessions 的 scope:"all" 参数面（engine 层）：
//   1. SessionRow.ownerRoot：行携带归属根（sessionOwnerRoot 派生、sidecar
//      workspaceRoot 同源）——sidecar 快路径与全量读 fallback 两路同形；
//   2. driver.sessions() 缺省保持 P0 的按当前 agent 根过滤（默认语义不动）；
//   3. driver.sessions({ scope: "all" }) 跨空间全显（web 侧栏「全部」态的
//      列表源），行带 ownerRoot 供前端渲染工作区名后缀。
import { describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, createScriptedModel } from "@wudao-org/core";
import type { SessionEntry, ModelClient, ModelInput } from "@wudao-org/core";
import { AGENT_ROOT_ENTRY_TYPE, WORKSPACE_ROOT_ENTRY_TYPE, collectSessionRows } from "../src/services/session-list.js";
import { summarizeToolCall } from "../src/services/log.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

async function tmpSessions(): Promise<{ root: string; dir: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "wudao-all-sessions-"));
  const dir = join(root, ".wudao", "sessions");
  const { mkdir } = await import("node:fs/promises");
  await mkdir(dir, { recursive: true });
  return { root, dir, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

const wsRoot = (root: string): SessionEntry => ({ type: WORKSPACE_ROOT_ENTRY_TYPE, data: { root } });
const agentRoot = (path: string): SessionEntry => ({ type: AGENT_ROOT_ENTRY_TYPE, data: { path: path, at: "2026-12-17T00:00:00.000Z" } });

/** 一个带首条 user 消息 + 可选附加条目的会话文件。 */
async function seedSession(dir: string, id: string, extras: readonly SessionEntry[] = []): Promise<void> {
  const store = createJsonlSessionStore(dir);
  await store.append(id, { role: "user", content: `prompt for ${id}` });
  for (const e of extras) await store.appendEntry(id, e);
}

// ---------------------------------------------------------------------------
// 1. SessionRow.ownerRoot —— 快路径与 fallback 两路同形
// ---------------------------------------------------------------------------

describe("SessionRow.ownerRoot（用户需求 12-17 全部会话出口）", () => {
  it("记录过根的行带 ownerRoot（agent_root 优先）；无记录的行无字段", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await seedSession(dir, "sWs", [wsRoot("/ws/a")]);
      await seedSession(dir, "sAg", [wsRoot("/ws/a"), agentRoot("/ws/b")]); // agent_root 优先
      await seedSession(dir, "sLegacy");
      const rows = await collectSessionRows(dir);
      const by = new Map(rows.map((r) => [r.id, r]));
      expect(by.get("sWs")?.ownerRoot).toBe("/ws/a");
      expect(by.get("sAg")?.ownerRoot).toBe("/ws/b");
      expect(by.get("sLegacy")?.ownerRoot).toBeUndefined();
    } finally {
      await cleanup();
    }
  });

  it("sidecar 快路径（第二次列取）同样带 ownerRoot——两路不漂移", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await seedSession(dir, "sFast", [agentRoot("/ws/buddy")]);
      const first = await collectSessionRows(dir); // fallback 路：回填 sidecar
      const second = await collectSessionRows(dir); // 快路径：sidecar 命中字节币
      expect(first.find((r) => r.id === "sFast")?.ownerRoot).toBe("/ws/buddy");
      expect(second.find((r) => r.id === "sFast")?.ownerRoot).toBe("/ws/buddy");
    } finally {
      await cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 2/3. driver 集成 —— 缺省按当前根；scope:"all" 跨空间全显
// ---------------------------------------------------------------------------

describe("driver sessions() scope 参数（用户需求 12-17 全部会话出口）", () => {
  async function makeDriver(root: string, box: { current: string }): Promise<AgentDriver> {
    const scripted = createScriptedModel([{ role: "assistant", content: "ok" }]);
    const model: ModelClient = {
      generate: (input: ModelInput) => scripted.generate(input),
    };
    return createAgentDriver({
      systemPrompt: "s",
      summarize: summarizeToolCall,
      model,
      tools: [],
      workspaceRoot: root,
      agentRootBox: box,
    });
  }

  it("缺省=当前根过滤（P0 语义不动）；scope:\"all\"=全显且行带 ownerRoot", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-all-rootb-"));
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sA", [wsRoot(a)]);
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);
      await seedSession(dir, "legacy");

      // 缺省：当前根==启动根 A → A 的会话 + 无记录（归启动根）可见。
      const def = await driver.sessions();
      expect(new Set(def.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));

      // 「全部」：跨空间全显（buddy 模式历史会话找回的出口）。
      const all = await driver.sessions({ scope: "all" });
      expect(new Set(all.map((r) => r.id))).toEqual(new Set(["sA", "sB", "legacy"]));
      const by = new Map(all.map((r) => [r.id, r]));
      expect(by.get("sA")?.ownerRoot).toBe(a);
      expect(by.get("sB")?.ownerRoot).toBe(b); // agent_root 优先——切根后的归属
      expect(by.get("legacy")?.ownerRoot).toBeUndefined();

      // scope:"workspace" 显式 = 缺省（不过滤参数被显式拒绝的歧义面）。
      const ws = await driver.sessions({ scope: "workspace" });
      expect(new Set(ws.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("切根后缺省=新根；scope:\"all\" 仍全显（两态互不渗漏）", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-all-rootb2-"));
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sA", [wsRoot(a)]);
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);

      const sw = await driver.agentRootSwitch(b);
      expect(sw.applied).toBe(true);
      await until(async () => {
        const rows = await driver.sessions();
        return rows.some((r) => r.id === driver.getSessionId());
      }, "active session visible under the new root");

      const def = await driver.sessions();
      expect(new Set(def.map((r) => r.id))).toEqual(new Set(["sB", driver.getSessionId()]));
      expect(def.map((r) => r.id)).not.toContain("sA");

      const all = await driver.sessions({ scope: "all" });
      expect(new Set(all.map((r) => r.id))).toEqual(new Set(["sA", "sB", driver.getSessionId()]));
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
