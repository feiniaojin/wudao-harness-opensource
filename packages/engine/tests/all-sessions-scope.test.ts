// 用户需求 12-17 全部会话出口 → P0-3 追加裁定 12-18（第三条：**列表恒全
// 量**）——sessions 的 scope 参数面（engine 层）：
//   1. SessionRow.ownerRoot：行携带归属根（sessionOwnerRoot 派生、sidecar
//      workspaceRoot 同源）——sidecar 快路径与全量读 fallback 两路同形；
//   2. driver.sessions() **缺省=全量**（「空间|全部」toggle 退役，列表不再
//      按工作空间过滤）；
//   3. driver.sessions({ scope: "workspace" }) 是保留的过滤**能力**（过滤根
//      =上下文根，机器同 P0-3 首裁——供未来按空间收窄的调用面）；
//   4. 行带 ownerRoot 供前端渲染工作区名后缀（全量展示时区分归属的唯一线
//      索）。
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
// 2/3. driver 集成 —— 缺省全量；scope:"workspace" 过滤能力
// ---------------------------------------------------------------------------

describe("driver sessions() scope 参数（P0-3 第三条：列表恒全量）", () => {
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

  it("缺省=全量（列表恒全量）；scope:\"workspace\"=过滤能力（上下文根）；行带 ownerRoot", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-all-rootb-"));
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sA", [wsRoot(a)]);
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);
      await seedSession(dir, "legacy");

      // 缺省：恒全量——跨空间全显，行带 ownerRoot（后缀的线索）。
      const def = await driver.sessions();
      expect(new Set(def.map((r) => r.id))).toEqual(new Set(["sA", "sB", "legacy"]));
      const by = new Map(def.map((r) => [r.id, r]));
      expect(by.get("sA")?.ownerRoot).toBe(a);
      expect(by.get("sB")?.ownerRoot).toBe(b); // agent_root 优先——切根后的归属
      expect(by.get("legacy")?.ownerRoot).toBeUndefined();

      // scope:"workspace"：过滤能力（当前上下文根==启动根 A → A 的会话 +
      // 无记录（归启动根）可见；B 的藏）。
      const ws = await driver.sessions({ scope: "workspace" });
      expect(new Set(ws.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("切上下文后缺省仍全量；scope:\"workspace\" 跟随上下文根（能力与全量互不渗漏）", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-all-rootb2-"));
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sA", [wsRoot(a)]);
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);

      // P0-4 用户裁定 12-18（会话切根不牵动上下文）：改绑（agent_root 落账、
      // 活根移动）与切上下文（contextRootSet——空对话=活根随上下文一起落）
      // 分两步钉；过滤根只随后者走。
      const sw = await driver.agentRootSwitch(b);
      expect(sw.applied).toBe(true);
      const ctx = await driver.contextRootSet(b);
      expect(ctx.contextRoot).toBe(b);
      await until(async () => {
        const rows = await driver.sessions();
        return rows.some((r) => r.id === driver.getSessionId());
      }, "active session visible in the all list");

      const def = await driver.sessions();
      expect(new Set(def.map((r) => r.id))).toEqual(new Set(["sA", "sB", driver.getSessionId()]));

      const ws = await driver.sessions({ scope: "workspace" });
      expect(new Set(ws.map((r) => r.id))).toEqual(new Set(["sB", driver.getSessionId()]));
      expect(ws.map((r) => r.id)).not.toContain("sA");
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
