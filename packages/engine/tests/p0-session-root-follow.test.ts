// P0 用户报障 12-17 —— 「切换工作空间后会话列表整个变掉」。
// 用户拍板：不同会话本就属于不同空间，列表必须跟着当前工作空间走。
// 本文件钉住新语义的全族：
//   1. 归属根派生 sessionOwnerRoot：最后一条 agent_root（138 的重放真相源）
//      优先——即使其后又落了 workspace_root（桌面 boot-adopt 形：adopt 切根
//      在先、延迟 boot 记账在后，文件序不能倒挂归属）；无 agent_root 则回
//      落最后一条 workspace_root（M58）；两者皆无 → undefined（归启动根）。
//   2. 列表/搜索/回收站过滤根 = 当前 agent 根；realpath 归一比较（138 教训：
//      symlink 的 /var vs /private/var 不得假阴性）；recorded=undefined 的会话
//      归启动根——当前根==启动根时可见，切走后不可见；--all 提升全部。
//   3. driver 集成：agentRootSwitch 后 sessions({scope:"workspace"}) = 新根
//      的会话；活跃会话（agent_root 跟随切根的那条）不再自我消失。
// 存储目录不动（启动根 .wudao/sessions——flat store + recorded-root 过滤
// 是既定架构）。
// P0-3 追加裁定 12-18（第三条：列表恒全量）：driver.sessions() 缺省已改
// 全量——本文件的 driver 集成面换 scope:"workspace"（保留的过滤能力，过
// 滤根=上下文根）钉同一机器；纯函数面（1/2/3 的 collectSessionRows 族）
// 不受影响。
import { describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, createScriptedModel } from "@wudao-org/core";
import type { SessionEntry, ModelClient, ModelInput } from "@wudao-org/core";
import {
  AGENT_ROOT_ENTRY_TYPE,
  WORKSPACE_ROOT_ENTRY_TYPE,
  sessionOwnerRoot,
  driverSessionListFilter,
  collectSessionRows,
} from "../src/services/session-list.js";
import { readSessionMeta } from "../src/services/session-meta.js";
import { searchSessionFiles } from "../src/driver/session-search.js";
import { listTrashedSessions } from "../src/driver/session-delete.js";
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
  const root = await mkdtemp(join(tmpdir(), "wudao-p0-sessions-"));
  const dir = join(root, ".wudao", "sessions");
  await mkdir(dir, { recursive: true });
  return { root, dir, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

const wsRoot = (root: string): SessionEntry => ({ type: WORKSPACE_ROOT_ENTRY_TYPE, data: { root } });
const agentRoot = (path: string): SessionEntry => ({ type: AGENT_ROOT_ENTRY_TYPE, data: { path, at: "2026-12-17T00:00:00.000Z" } });

/** 一个带首条 user 消息 + 可选附加条目的会话文件。 */
async function seedSession(dir: string, id: string, extras: readonly SessionEntry[] = []): Promise<void> {
  const store = createJsonlSessionStore(dir);
  await store.append(id, { role: "user", content: `prompt for ${id}` });
  for (const e of extras) await store.appendEntry(id, e);
}

// ---------------------------------------------------------------------------
// 1. 归属根派生 sessionOwnerRoot
// ---------------------------------------------------------------------------

describe("sessionOwnerRoot (P0 12-17)", () => {
  it("空/纯消息会话 → undefined", () => {
    expect(sessionOwnerRoot([])).toBeUndefined();
    expect(sessionOwnerRoot([{ role: "user", content: "hi" }])).toBeUndefined();
  });

  it("只有 workspace_root → 最后一条生效（M58 语义保持）", () => {
    const entries: SessionEntry[] = [wsRoot("/wt/a"), wsRoot("/wt/b")];
    expect(sessionOwnerRoot(entries)).toBe("/wt/b");
  });

  it("agent_root 优先且最后一条生效——即使 workspace_root 落在其后（桌面 boot-adopt 形）", () => {
    // 桌面端真实文件序：boot-adopt 的 agent_root:A 先落，首条 user 轮的
    // 延迟 boot 记账 workspace_root:D 后落。归属必须是 A（会话实际跑在 A）。
    const entries: SessionEntry[] = [agentRoot("/ws/a"), wsRoot("/data/dir"), agentRoot("/ws/b")];
    expect(sessionOwnerRoot(entries)).toBe("/ws/b");
    expect(sessionOwnerRoot([agentRoot("/ws/a"), wsRoot("/data/dir")])).toBe("/ws/a");
  });

  it("坏形状条目跳过，绝不致命", () => {
    const entries: SessionEntry[] = [
      { type: AGENT_ROOT_ENTRY_TYPE, data: { path: 42 } },
      { type: AGENT_ROOT_ENTRY_TYPE, data: { path: "" } },
      { type: WORKSPACE_ROOT_ENTRY_TYPE, data: { root: 42 } },
      { type: WORKSPACE_ROOT_ENTRY_TYPE, data: { root: "" } },
      agentRoot("/ws/real"),
    ];
    expect(sessionOwnerRoot(entries)).toBe("/ws/real");
  });
});

// ---------------------------------------------------------------------------
// 2. driverSessionListFilter —— 过滤根=当前 agent 根，--all 提升
// ---------------------------------------------------------------------------

describe("driverSessionListFilter (P0 12-17)", () => {
  it("缺省返回当前根；--all/-all 提升（argv 仍显全部）", async () => {
    expect(await driverSessionListFilter("/cur/root", [])).toBe("/cur/root");
    expect(await driverSessionListFilter("/cur/root", ["--all"])).toBeUndefined();
    expect(await driverSessionListFilter("/cur/root", ["-all"])).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// 3. collectSessionRows 过滤语义
// ---------------------------------------------------------------------------

describe("collectSessionRows filter (P0 12-17)", () => {
  it("归属根=当前根的会话可见；recorded=undefined 归启动根（当前根==启动根可见，切走隐藏）", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await seedSession(dir, "sA", [wsRoot("/ws/a")]);
      await seedSession(dir, "sB", [wsRoot("/ws/a"), agentRoot("/ws/b")]); // 切根到 B 的会话（含活跃会话形）
      await seedSession(dir, "legacy"); // 从未记录任何根（pre-M58/pre-138）
      await seedSession(dir, "sC", [wsRoot("/ws/c")]); // 陌生根

      const boot = "/ws/a";
      const underA = await collectSessionRows(dir, { filterWorkspaceRoot: "/ws/a", filterBootRoot: boot });
      expect(new Set(underA.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));

      const underB = await collectSessionRows(dir, { filterWorkspaceRoot: "/ws/b", filterBootRoot: boot });
      expect(new Set(underB.map((r) => r.id))).toEqual(new Set(["sB"]));
    } finally {
      await cleanup();
    }
  });

  it("无过滤 → 全部；不传 boot 根的老调用面：无记录会话保持可见（fail-open）", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await seedSession(dir, "sA", [wsRoot("/ws/a")]);
      await seedSession(dir, "sB", [wsRoot("/ws/a"), agentRoot("/ws/b")]);
      await seedSession(dir, "legacy");

      const all = await collectSessionRows(dir);
      expect(new Set(all.map((r) => r.id))).toEqual(new Set(["sA", "sB", "legacy"]));

      const noBoot = await collectSessionRows(dir, { filterWorkspaceRoot: "/ws/a" });
      expect(new Set(noBoot.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));
    } finally {
      await cleanup();
    }
  });

  it("realpath 归一：symlink 两侧（/var vs /private/var 形）不得假阴性", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    try {
      const real = await mkdtemp(join(tmpdir(), "wudao-p0-real-"));
      const link = join(root, "link-to-real");
      await symlink(real, link);
      await seedSession(dir, "sReal", [wsRoot(real)]); // 记录的是真身路径
      await seedSession(dir, "sOther", [wsRoot("/ws/other")]);

      // 当前根是 symlink 路径、会话记录真身路径 → 必须可见。
      const viaLink = await collectSessionRows(dir, { filterWorkspaceRoot: link, filterBootRoot: "/ws/boot" });
      expect(viaLink.map((r) => r.id)).toEqual(["sReal"]);

      // 反向：当前根是真身、会话记录 symlink 路径 → 同样可见。
      const viaReal = await collectSessionRows(dir, { filterWorkspaceRoot: real, filterBootRoot: "/ws/boot" });
      expect(viaReal.map((r) => r.id)).toEqual(["sReal"]);
    } finally {
      await cleanup();
    }
  });

  it("sidecar 快路径与全量读 fallback 同语义（sidecar v2：v1 拒读，回落重派生）", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await seedSession(dir, "sB", [wsRoot("/ws/a"), agentRoot("/ws/b")]);
      // 首列（fallback）回填 sidecar；次列走快路径——两次结果必须一致。
      const first = await collectSessionRows(dir, { filterWorkspaceRoot: "/ws/b", filterBootRoot: "/ws/a" });
      const second = await collectSessionRows(dir, { filterWorkspaceRoot: "/ws/b", filterBootRoot: "/ws/a" });
      expect(first.map((r) => r.id)).toEqual(["sB"]);
      expect(second.map((r) => r.id)).toEqual(["sB"]);
      // v1 sidecar（旧派生）必须被拒读——旧 workspaceRoot 语义的缓存不得再生效。
      const v1 = { v: 1, fullLogBytes: 1, fullLogLines: 1, messages: 1 };
      await writeFile(join(dir, "sv1.meta.json"), `${JSON.stringify(v1)}\n`, "utf8");
      expect(await readSessionMeta(dir, "sv1")).toBeUndefined();
    } finally {
      await cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 4. searchSessionFiles / listTrashedSessions 同语义
// ---------------------------------------------------------------------------

describe("searchSessionFiles + listTrashedSessions filter (P0 12-17)", () => {
  it("搜索只翻出当前根的会话（列表不显示的会话搜索也不显示）", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      const store = createJsonlSessionStore(dir);
      await store.append("sA", { role: "user", content: "zebra in A" });
      await store.appendEntry("sA", wsRoot("/ws/a"));
      await store.append("sB", { role: "user", content: "zebra in B" });
      await store.appendEntry("sB", agentRoot("/ws/b"));

      const underB = await searchSessionFiles(dir, "zebra", { filterWorkspaceRoot: "/ws/b", filterBootRoot: "/ws/a" });
      expect(underB.map((h) => h.sessionId)).toEqual(["sB"]);
      const underA = await searchSessionFiles(dir, "zebra", { filterWorkspaceRoot: "/ws/a", filterBootRoot: "/ws/a" });
      expect(underA.map((h) => h.sessionId)).toEqual(["sA"]);
    } finally {
      await cleanup();
    }
  });

  it("回收站面同语义：只列当前根的回收会话", async () => {
    const { dir, cleanup } = await tmpSessions();
    try {
      await mkdir(join(dir, ".trash"), { recursive: true });
      await seedSession(join(dir, ".trash"), "tA", [wsRoot("/ws/a")]);
      await seedSession(join(dir, ".trash"), "tB", [agentRoot("/ws/b")]);
      const underB = await listTrashedSessions(dir, { filterWorkspaceRoot: "/ws/b", filterBootRoot: "/ws/a" });
      expect(underB.map((r) => r.id)).toEqual(["tB"]);
      const underA = await listTrashedSessions(dir, { filterWorkspaceRoot: "/ws/a", filterBootRoot: "/ws/a" });
      expect(underA.map((r) => r.id)).toEqual(["tA"]);
    } finally {
      await cleanup();
    }
  });
});

// ---------------------------------------------------------------------------
// 5. driver 集成：切根后 sessions() 跟着当前根走；活跃会话不再自我消失
// ---------------------------------------------------------------------------

describe('driver sessions({scope:"workspace"}) follows the context root (P0 12-17 → P0-3)', () => {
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

  it("agentRootSwitch 只改会话归属（agent_root 跟随），上下文根（scope 过滤根）不动；contextRootSet 才切过滤根", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-p0-rootb-"));
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sA", [wsRoot(a)]);
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);
      await seedSession(dir, "legacy");

      // 切根前：上下文根==启动根 A → A 的会话 + 无记录（归启动根）可见。
      const before = await driver.sessions({ scope: "workspace" });
      expect(new Set(before.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));

      // P0-4 用户裁定 12-18（会话切根不牵动上下文）：确认卡切根到 B——本会
      // 话的根（agent_root 落账、活根移动），但 contextRoot（过滤根）留 A。
      const sw = await driver.agentRootSwitch(b);
      expect(sw.applied).toBe(true);
      expect((await driver.agentRootStatus()).contextRoot).toBe(a);
      // scope 视图不动：仍=A 的会话；活跃会话归属已随 agent_root 落 B（A 下隐藏）。
      const after = await driver.sessions({ scope: "workspace" });
      expect(new Set(after.map((r) => r.id))).toEqual(new Set(["sA", "legacy"]));
      expect(after.map((r) => r.id)).not.toContain("sB");

      // chip 显式切上下文（空对话 → 活根随上下文一起落；活根已是 B）后，
      // 过滤根=B：B 的会话 + 活跃会话可见。
      const ctx = await driver.contextRootSet(b);
      expect(ctx.movedSessionRoot).toBe(true);
      expect(ctx.contextRoot).toBe(b);
      await until(async () => {
        const rows = await driver.sessions({ scope: "workspace" });
        return rows.some((r) => r.id === driver.getSessionId()) && rows.some((r) => r.id === "sB");
      }, "context switch moves the filter root to B");
      const scoped = await driver.sessions({ scope: "workspace" });
      expect(new Set(scoped.map((r) => r.id))).toEqual(new Set(["sB", driver.getSessionId()]));
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("realpath 归一：切到 symlink 路径，记录真身路径的会话可见", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const real = await mkdtemp(join(tmpdir(), "wudao-p0-realb-"));
    const link = join(a, "link-b");
    await symlink(real, link);
    const box = { current: a };
    const driver = await makeDriver(a, box);
    try {
      await seedSession(dir, "sReal", [wsRoot(real)]);
      // P0-4：确认卡切根（活根+归属）不牵动上下文——scope 仍 A，sReal 不显。
      const sw = await driver.agentRootSwitch(link);
      expect(sw.applied).toBe(true);
      expect((await driver.sessions({ scope: "workspace" })).some((r) => r.id === "sReal")).toBe(false);
      // chip 切上下文到同一 symlink：过滤根跟到真身 → sReal 可见。
      await driver.contextRootSet(link);
      await until(async () => {
        const rows = await driver.sessions({ scope: "workspace" });
        return rows.some((r) => r.id === "sReal");
      }, "realpath-recorded session visible via symlink switch");
      const rows = await driver.sessions({ scope: "workspace" });
      expect(rows.map((r) => r.id)).toContain("sReal");
    } finally {
      await cleanup();
      await rm(real, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
