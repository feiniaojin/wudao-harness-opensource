// P0 二修 12-18 —— 记账根随 agent 根（driver 级端到端，引擎切片见
// engine/tests/p0-session-root-accounting.test.ts）。
//
// 用户报障残留（首修 1dd96bc7 只改了读侧）：桌面端 boot 于数据目录、
// boot-adopt 切到真实工作区 A 后——
//   ① boot 段延迟记账的 workspace_root 仍记数据目录；
//   ② 「新对话」（web /clear 臂轮换 id）的新段**没有任何归属条目** →
//      owner=undefined → 归启动根（数据目录）→ 在 A 的列表里被藏；
//   ③ resume 采纳的无记录会话同样归数据目录 → 藏。
// 三者的修复同一判据：**记账根 = 当前 agent 根**，数据目录不再是任何新
// 会话的归属。
//
// 本文件跑在 engine dist 上（cli 惯例）——red 阶段 = 修复前 dist，green
// 阶段 = 重建后 dist。
process.env.WUDAO_GLOBAL_HOME = join(tmpdir(), `wudao-p02-cli-${process.pid}-${Date.now().toString(36)}`);

import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { ModelClient, ModelInput, AgentMessage } from "@wudao-org/core";
import type { ProviderConfig } from "@wudao-org/providers";
import { createDriverSession } from "../src/driver/session-engine.js";
import type { DriverSession } from "../src/driver/session-engine.js";
import { collectSessionRows } from "../src/session-list.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const config: ProviderConfig = { apiKey: "test-key", baseURL: "http://127.0.0.1:1/v1", model: "fake-model-x" };

/** 无限「ok」模型——多次 submit 不耗尽（createScriptedModel 会抛尽）。 */
function okModel(): ModelClient {
  return {
    async generate(_input: ModelInput): Promise<AgentMessage> {
      return { role: "assistant", content: "ok", stopReason: "end_turn" };
    },
  };
}

const roots: string[] = [];
const sessions: DriverSession[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});

const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "wudao-p02-cli-"));
  roots.push(d);
  return d;
};

interface Boot {
  readonly session: DriverSession;
  readonly dataDir: string;
  readonly store: ReturnType<typeof createJsonlSessionStore>;
}

/** 桌面形 boot：workspaceRoot=数据目录（store 挂数据目录）、私有 agentRootBox
 * 从数据目录起步（生产 ui.ts 传 hookWorkspaceRoot 同形）。 */
async function bootDesktop(): Promise<Boot> {
  const dataDir = tmp();
  const session = await createDriverSession({
    config,
    workspaceRoot: dataDir,
    contextWindowTokens: 64_000,
    modelOverride: okModel(),
    tools: [],
    sessionId: "boot-desktop-1",
    sessionFresh: true,
    agentRootBox: { current: dataDir },
  });
  sessions.push(session);
  return { session, dataDir, store: createJsonlSessionStore(join(dataDir, ".wudao", "sessions")) };
}

const workspaceRootsOf = (entries: readonly { type?: string; data?: { root?: string }; role?: string }[]): string[] =>
  entries
    .filter((e) => e.role === undefined && e.type === "workspace_root")
    .map((e) => e.data?.root);

const settle = (s: DriverSession): Promise<void> => until(() => s.driver.isIdle(), "driver idle");

describe("P0 二修 12-18 — driver 级：记账根随 agent 根（桌面 boot-adopt 形）", () => {
  it("boot 数据目录 → adopt A → 新对话（rotate）→ A 列表必含；切 B 后会话跟随、上下文留 A", async () => {
    const { session, dataDir, store } = await bootDesktop();
    const a = tmp();
    const b = tmp();

    // 桌面 boot-adopt（P0-4 后的专用通道 bootRootAdopt：活根+上下文一起落；
    // agentRootSwitch 只移本会话的根，不再作 boot 借用）。
    const sw = await session.driver.bootRootAdopt!(a);
    expect(sw.applied).toBe(true);

    // ① boot 段首条 user 轮：延迟记账的 workspace_root = A（活根），非数据目录。
    session.driver.submit("first conversation in A");
    await settle(session);
    await until(async () => workspaceRootsOf(await store.loadSessionEntries("boot-desktop-1")).length === 1, "boot segment accounting");
    expect(workspaceRootsOf(await store.loadSessionEntries("boot-desktop-1"))).toEqual([a]);

    // ② 「新对话」= web /clear 臂（轮换 id）。
    session.driver.submit("/clear");
    const segId = session.driver.getSessionId();
    expect(segId).not.toBe("boot-desktop-1");
    session.driver.submit("second conversation in A");
    await settle(session);
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(segId)).length === 1, "rotated segment accounting");
    expect(workspaceRootsOf(await store.loadSessionEntries(segId))).toEqual([a]);

    // 列表（P0-3 第三条后缺省恒全量——必含新段是全量下限；过滤能力经
    // scope:"workspace" 钉：过滤根=上下文根 A，新段记账=A 必含；修复前
    // owner=undefined → 归数据目录 → 被藏）。
    await until(async () => (await session.driver.sessions()).some((r) => r.id === segId), "rotated session visible under A");

    // ③ P0-4（会话切根不牵动上下文）：切到 B=本会话改绑——活跃段 agent_root
    //    跟随到 B、上下文根留 A → scope A：boot 段可见、活跃段（归属 B）隐
    //    藏；chip 显式切上下文（会话打开=纯上下文）后过滤根才到 B。
    const swb = await session.driver.agentRootSwitch(b);
    expect(swb.applied).toBe(true);
    await until(async () => !(await session.driver.sessions({ scope: "workspace" })).some((r) => r.id === segId), "active segment (rebound to B) leaves scope A");
    expect((await session.driver.sessions({ scope: "workspace" })).some((r) => r.id === "boot-desktop-1")).toBe(true);
    const ctx = await session.driver.contextRootSet(b);
    expect(ctx.movedSessionRoot).toBe(false);
    await until(async () => (await session.driver.sessions({ scope: "workspace" })).some((r) => r.id === segId), "active session (owner B) visible after chip moves context");
    const underA = await collectSessionRows(join(dataDir, ".wudao", "sessions"), { filterWorkspaceRoot: a, filterBootRoot: dataDir });
    expect(underA.some((r) => r.id === "boot-desktop-1")).toBe(true);
    expect(underA.some((r) => r.id === segId)).toBe(false);
  });

  // P0-5 用户裁定 12-19（resume 污染止血）钉随迁：无记录会话采纳后活根回
  // bootRoot（o.workspaceRoot=数据目录），JSONL 零新增（纯兜底只动内存活根，
  // 不落盘——旧 P0-2 的隐式归属写退役）；「归 A」只剩显式改绑通道
  // （agentRootSwitch——确认卡），改绑后才在 A 的 scope 可见。
  it("resume 续跑同形：无记录会话采纳 → 活根回 bootRoot、零落盘；显式改绑后才归 A（A 列表必含）", async () => {
    const { session, dataDir, store } = await bootDesktop();
    const a = tmp();

    // 预置一条「从未记录任何根」的会话（pre-M58 形）。
    await store.append("legacy-1", { role: "user", content: "old conversation, no root entries" });

    const sw = await session.driver.bootRootAdopt!(a);
    expect(sw.applied).toBe(true);

    const r = await session.driver.resume("legacy-1");
    expect(r.ok).toBe(true);
    await until(async () => (await session.driver.sessions()).some((row) => row.id === "legacy-1"), "resumed legacy session in full list");
    // ① 活根=bootRoot（数据目录），不是 adopt 的 A——无记录不吃上下文/活根。
    expect((await session.driver.agentRootStatus()).agentRoot).toBe(dataDir);
    // ② JSONL 零新增（P0-5 加门：纯兜底采纳不落盘）。
    expect(workspaceRootsOf(await store.loadSessionEntries("legacy-1"))).toEqual([]);
    // ③ scope A 不含（owner=undefined 归启动根=数据目录）；全量列表必含。
    await until(async () => !(await session.driver.sessions({ scope: "workspace" })).some((row) => row.id === "legacy-1"), "legacy not under A scope");
    // ④ 显式改绑（确认卡通道）→ agent_root 落盘、活根迁 A、scope A 必含。
    const rebind = await session.driver.agentRootSwitch(a);
    expect(rebind.applied).toBe(true);
    await until(async () => (await session.driver.sessions({ scope: "workspace" })).some((row) => row.id === "legacy-1"), "rebound legacy visible under A");
    expect((await session.driver.agentRootStatus()).agentRoot).toBe(a);
  });
});
