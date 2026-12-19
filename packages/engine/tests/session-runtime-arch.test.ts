// 用户裁定 12-19 会话级状态架构收敛 —— 复现件（先红后绿）。
// 用户裁定原话：「按照这个架构收敛，这才是我一直预期的架构」+「消息每次只
// 发当前会话——为什么模型/工作空间不能一样」。目标架构：Driver（单例）只保
// bootDefaults（只读）+ activeSession（切换会话时整个换掉：id/messages/
// modelLive/agentWorkspaceRoot/mode 同生命周期）。
//
// resume() 路径的重放已由 session-settings-resume-replay.test.ts 钉住；本件
// 钉**换 sessionId 的另外两条缝**在架构收敛前的泄漏（HEAD 红）：
//   1. loadHistory 采纳（TUI 选卡路）：驱动收 messages+id 换会话——模型/护盾/
//      活根从不重放：A 切 X → 采纳 B → B 仍用 X（且不吃 B 自己的记录）。
//   2. /clear 轮换（新会话）：模型/护盾不回落启动默认——A 切 X → /clear →
//      新会话仍用 X（「打开 B → B 是启动默认」的同族违例；根已有 contextRoot
//      对齐、模型/护盾无）。
//   3. loadHistory 的活根重放：采纳带 agent_root 记录的会话 → 活根应随会话
//      记录走；采纳无记录会话 → 活根回落会话锚（bootRoot）——不是保持上一
//      个会话切到的根。
import { describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { ModelClient, ModelInput, SessionEntry, AgentMessage } from "@wudao-org/core";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";
import { summarizeToolCall } from "../src/services/log.js";

// 引擎单测的最小装配（session-settings-resume-replay 同款）：状态帧链路经
// providerPort 取 escalation 阶梯等三件——测试不走真实 provider，全给缺席值。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
  // configureModel 的 effort 校验读档位表（providers/config.ts 的同值镜像）。
  REASONING_EFFORTS: ["low", "medium", "high", "max", "none"],
  // /model 落地链的注册表三件（landModelSelection 读）：空目录 + 透传边界。
  defaultProviderRegistryPath: () => "/nonexistent-provider-registry.json",
  readProviderRegistrySymlinked: () => ({ entries: [] }),
  readProviderRegistrySync: () => ({ entries: [] }),
  effectiveProfiles: () => new Map(),
  sanitizeModelSelection: (_provider: unknown, model: string, companions: { reasoningEffort?: string }) =>
    ({ model, companions, replaced: false, stripped: [] }),
} as unknown as ProviderPort);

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
  const root = await mkdtemp(join(tmpdir(), "wudao-arch-"));
  const dir = join(root, ".wudao", "sessions");
  await mkdir(dir, { recursive: true });
  return { root, dir, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/** 一个带首条 user 消息 + 可选附加条目的会话文件（采纳路径要求非空条目）。 */
async function seedSession(dir: string, id: string, extras: readonly SessionEntry[] = []): Promise<AgentMessage[]> {
  const store = createJsonlSessionStore(dir);
  const first: AgentMessage = { role: "user", content: `prompt for ${id}` };
  await store.append(id, first);
  for (const e of extras) await store.appendEntry(id, e);
  return [first];
}

function makeDriver(root: string, opts?: { readonly mode?: "workspace" | "ask" | "auto" | "plan" }): AgentDriver {
  const model: ModelClient = {
    async generate(_input: ModelInput): Promise<{ role: "assistant"; content: string }> {
      return { role: "assistant", content: "ok" };
    },
  };
  return createAgentDriver({
    systemPrompt: "s",
    summarize: summarizeToolCall,
    model,
    tools: [],
    availableModels: [],
    workspaceRoot: root,
    sessionId: "archboot",
    // 启动默认身份（boot 基线）：provider/model/effort 全给非平凡值。
    sessionMeta: { provider: "p-boot", model: "boot-model", effort: "low" },
    ...(opts?.mode !== undefined ? { mode: opts.mode } : {}),
  });
}

const modelChange = (model: string, provider?: string): SessionEntry =>
  ({ type: "model_change", model, ...(provider !== undefined ? { provider } : {}), at: "2026-12-19T00:00:00.000Z" }) as SessionEntry;
const effortChange = (level: string): SessionEntry => ({ type: "thinking_level_change", level }) as SessionEntry;
const modeChange = (mode: string): SessionEntry => ({ type: "mode_change", data: { mode, at: "2026-12-19T00:00:00.000Z" } }) as SessionEntry;
const agentRoot = (path: string): SessionEntry => ({ type: "agent_root", data: { path, at: "2026-12-19T00:00:00.000Z" } }) as SessionEntry;

describe("用户裁定 12-19（会话级状态架构收敛）— loadHistory 采纳重放", () => {
  it("模型/强度：A 切 X → loadHistory(B 无记录) → 启动默认（非 X）；B 自带记录 → 重放", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      const msgsA = await seedSession(dir, "aSrc");
      const msgsB = await seedSession(dir, "bNoRec");
      const msgsC = await seedSession(dir, "cRec", [modelChange("Y-model", "pY"), effortChange("max")]);

      // A 侧切模型（configureModel 的 /model 孪生——落 modelLive+条目）。
      driver.configureModel({ model: "X-model" });
      expect(driver.getStatus().model?.label).toBe("X-model");

      // 采纳无记录的 B：启动默认——不是「保持 A 的 X」。
      driver.loadHistory(msgsB, "bNoRec");
      await until(() => driver.getStatus().model?.label === "boot-model", "bNoRec adopts boot defaults");
      expect(driver.getStatus().model?.provider).toBe("p-boot");
      expect(driver.getStatus().model?.effort).toBe("low");

      // 采纳自带记录的 C：C 自己的记录胜出。
      driver.loadHistory(msgsC, "cRec");
      await until(() => driver.getStatus().model?.label === "Y-model", "cRec replays its own model_change");
      expect(driver.getStatus().model?.provider).toBe("pY");
      expect(driver.getStatus().model?.effort).toBe("max");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("护盾：A 翻档 → loadHistory(B 无记录) → bootMode；B 自带 mode_change → 重放", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root, { mode: "plan" }); // boot 档=plan（非默认——钉「回落 boot」而非常数）
    try {
      const msgsA = await seedSession(dir, "mSrc");
      const msgsB = await seedSession(dir, "mNoRec");
      const msgsC = await seedSession(dir, "mRec", [modeChange("ask")]);

      driver.setMode("auto");
      expect(driver.getMode()).toBe("auto");

      driver.loadHistory(msgsB, "mNoRec");
      await until(() => driver.getMode() === "plan", "mNoRec falls back to bootMode");

      driver.loadHistory(msgsC, "mRec");
      await until(() => driver.getMode() === "ask", "mRec replays its own mode_change");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("活根：采纳带 agent_root 的会话 → 根随记录；采纳无记录会话 → 回落会话锚（bootRoot）", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      const otherRoot = await mkdtemp(join(tmpdir(), "wudao-arch-root-"));
      const msgsR = await seedSession(dir, "rRec", [agentRoot(otherRoot)]);
      const msgsN = await seedSession(dir, "rNoRec");
      void msgsR;

      // 采纳带记录的会话：活根=会话自己的根。
      driver.loadHistory(msgsR, "rRec");
      await until(() => driver.getStatus().agentRoot === otherRoot, "rRec replays its agent_root");
      expect(driver.getStatus().agentRoot).toBe(otherRoot);

      // 采纳无记录的会话：活根=会话锚（o.workspaceRoot=tmp root）——不是保持
      // 上一会话切到的 otherRoot。
      driver.loadHistory(msgsN, "rNoRec");
      await until(() => driver.getStatus().agentRoot === root, "rNoRec falls back to the session anchor root");
      expect(driver.getStatus().agentRoot).toBe(root);
      await rm(otherRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } finally {
      driver.dispose();
      await cleanup();
    }
  });
});

describe("用户裁定 12-19（会话级状态架构收敛）— /clear 轮换回落启动默认", () => {
  it("模型/强度/护盾：A 切 X+翻档 → /clear → 新会话=启动默认（模型/强度/护盾）", async () => {
    const { root, cleanup } = await tmpSessions();
    const driver = makeDriver(root, { mode: "plan" });
    try {
      driver.configureModel({ model: "X-model", effort: "high" });
      driver.setMode("auto");
      expect(driver.getStatus().model?.label).toBe("X-model");
      expect(driver.getStatus().model?.effort).toBe("high");
      expect(driver.getMode()).toBe("auto");

      // /clear 轮换（routedSubmit 的 driver-owned 面：换血+新段 id）。
      const outcome = driver.submit("/clear");
      expect(outcome).toBe("cleared");

      // 新会话：启动默认——「打开 B → B 是启动默认，不是 A 切到的值」。
      expect(driver.getStatus().model?.label).toBe("boot-model");
      expect(driver.getStatus().model?.provider).toBe("p-boot");
      expect(driver.getStatus().model?.effort).toBe("low");
      expect(driver.getMode()).toBe("plan");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("活根：会话内切根 → /clear → 新会话根回落上下文根", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      const otherRoot = await mkdtemp(join(tmpdir(), "wudao-arch-clear-"));
      // 会话内显式改绑（确认卡面）：活根移到 otherRoot。
      await driver.agentRootSwitch(otherRoot);
      expect(driver.getStatus().agentRoot).toBe(otherRoot);

      // /clear：新会话默认落上下文根（P0-3——本进程上下文根未动过=root）。
      const outcome = driver.submit("/clear");
      expect(outcome).toBe("cleared");
      await until(() => driver.getStatus().agentRoot === root, "clear re-seeds the fresh session at the context root");
      expect(driver.getStatus().agentRoot).toBe(root);
      await rm(otherRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } finally {
      driver.dispose();
      await cleanup();
    }
  });
});
