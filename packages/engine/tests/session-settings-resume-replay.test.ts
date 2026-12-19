// 用户裁定 12-19（所有输入框设置=会话级）——模型/强度/护盾的 resume 重放。
// 用户原话：「不管是 workspace 还是 provider，消息发送框这里的所有设置，都是
// 只影响当前会话」+「模型切换也是，切了之后全部会话都切了」。modelLive
// （provider/model/effort）与 mode（护盾）是 per-driver 可变量：A 会话切过之后
// resume 不重放就会全程泄漏进 B。本件钉住读侧重放的全族语义：
//   1. 模型：A 切 X → resume 无记录的 B → B = 启动默认（非 X）；B 自带
//      model_change=Y → 重放 Y；同 provider 的 /model 行不带 provider →
//      provider 位保持（不残留清除——kimi-400 守卫依赖）。
//   2. 强度：thinking_level_change 最后一条胜；"off"（台账「未设档」词汇，
//      非 wire 值）→ 无档；无记录 → 启动默认。
//   3. 护盾：setMode 落 mode_change 条目（写侧）；resume 无记录 → 启动默认
//      bootMode（不是「上一会话翻到的档」）；B 自带 mode_change → 重放；
//      坏档名 fail-closed 回落启动默认。
import { describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { ModelClient, ModelInput, SessionEntry } from "@wudao-org/core";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";
import { summarizeToolCall } from "../src/services/log.js";

// 引擎单测的最小装配（steer-semantics 同款）：resume/setMode 的状态帧链路会
// 经 providerPort 取 escalation 阶梯等三件——测试不走真实 provider，全给
// 缺席值。零真实端口语义被依赖。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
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
  const root = await mkdtemp(join(tmpdir(), "wudao-replay-"));
  const dir = join(root, ".wudao", "sessions");
  await mkdir(dir, { recursive: true });
  return { root, dir, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

/** 一个带首条 user 消息 + 可选附加条目的会话文件（resume 要求非空条目）。 */
async function seedSession(dir: string, id: string, extras: readonly SessionEntry[] = []): Promise<void> {
  const store = createJsonlSessionStore(dir);
  await store.append(id, { role: "user", content: `prompt for ${id}` });
  for (const e of extras) await store.appendEntry(id, e);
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
    // 状态帧的 choices 面走显式空表（不经 provider 注册表——引擎单测零端点）。
    availableModels: [],
    workspaceRoot: root,
    // 固定 boot id：setMode 的 mode_change 写侧落这个文件（断言面确定）。
    sessionId: "replayboot",
    // 启动默认身份（boot 基线）：provider/model/effort 全给非平凡值。
    sessionMeta: { provider: "p-boot", model: "boot-model", effort: "low" },
    ...(opts?.mode !== undefined ? { mode: opts.mode } : {}),
  });
}

const modelChange = (model: string, provider?: string): SessionEntry =>
  ({ type: "model_change", model, ...(provider !== undefined ? { provider } : {}), at: "2026-12-19T00:00:00.000Z" }) as SessionEntry;
const providerChange = (provider: string, model: string): SessionEntry =>
  ({ type: "provider_change", provider, model, at: "2026-12-19T00:00:00.000Z" }) as SessionEntry;
const effortChange = (level: string): SessionEntry => ({ type: "thinking_level_change", level }) as SessionEntry;
const modeChange = (mode: string): SessionEntry => ({ type: "mode_change", data: { mode, at: "2026-12-19T00:00:00.000Z" } }) as SessionEntry;

describe("用户裁定 12-19（输入框设置=会话级）— resume 重放模型/强度/护盾", () => {
  it("模型：A 切 X → resume 无记录 B → 启动默认（非 X）；B 有 model_change=Y → Y", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      await seedSession(dir, "sA", [modelChange("X-model", "pA")]);
      await seedSession(dir, "sB"); // 无任何模型记录（pre-M58 老会话形）
      await seedSession(dir, "sC", [modelChange("Y-model", "pY")]);

      expect(await driver.resume("sA")).toEqual({ ok: true });
      expect(driver.getStatus().model?.label).toBe("X-model");
      expect(driver.getStatus().model?.provider).toBe("pA");

      // 无记录会话回落启动默认——不是「保持上一个会话（sA）的 X」。
      expect(await driver.resume("sB")).toEqual({ ok: true });
      expect(driver.getStatus().model?.label).toBe("boot-model");
      expect(driver.getStatus().model?.provider).toBe("p-boot");

      // 会话自身记录胜出。
      expect(await driver.resume("sC")).toEqual({ ok: true });
      expect(driver.getStatus().model?.label).toBe("Y-model");
      expect(driver.getStatus().model?.provider).toBe("pY");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("模型 provider 位 sticky：provider_change 后跟不带 provider 的 /model 行——provider 保持（不清空）", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      // 文件序：切到 p2/m1 → 同 provider /model m2（不写 provider）。
      await seedSession(dir, "sSticky", [providerChange("p2", "m1"), modelChange("m2")]);
      expect(await driver.resume("sSticky")).toEqual({ ok: true });
      expect(driver.getStatus().model?.label).toBe("m2");
      expect(driver.getStatus().model?.provider).toBe("p2"); // 不残留更早行、也绝不清空
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("强度：最后一条 thinking_level_change 胜；\"off\" → 无档；无记录 → 启动默认", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      await seedSession(dir, "sEffA", [effortChange("high")]);
      await seedSession(dir, "sEffNone"); // 无记录 → boot 的 low
      await seedSession(dir, "sEffOff", [effortChange("high"), effortChange("off")]); // 最后一条 off
      await seedSession(dir, "sEffMax", [effortChange("high"), effortChange("max")]); // 最后一条胜

      expect(await driver.resume("sEffA")).toEqual({ ok: true });
      expect(driver.getStatus().model?.effort).toBe("high");

      expect(await driver.resume("sEffNone")).toEqual({ ok: true });
      expect(driver.getStatus().model?.effort).toBe("low"); // 启动默认，非上一会话的 high

      expect(await driver.resume("sEffOff")).toEqual({ ok: true });
      expect(driver.getStatus().model?.effort).toBeUndefined(); // "off" 重放为未设档

      expect(await driver.resume("sEffMax")).toEqual({ ok: true });
      expect(driver.getStatus().model?.effort).toBe("max");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("护盾：setMode 落 mode_change 条目（写侧）+ resume 重放（读侧）；无记录回落 bootMode", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root, { mode: "plan" }); // boot 档=plan（非默认 workspace——钉「回落 boot」而非常数）
    try {
      await seedSession(dir, "sModeNone"); // 无 mode_change 记录
      await seedSession(dir, "sModeAsk", [modeChange("ask")]);

      // 写侧：本会话（boot id replayboot）翻档 → 条目落自己的 JSONL。
      driver.setMode("auto");
      expect(driver.getMode()).toBe("auto");
      const store = createJsonlSessionStore(dir);
      await until(async () => {
        const entries = await store.loadSessionEntries("replayboot");
        return entries.some((e) => !("role" in e) && e.type === "mode_change" && (e.data as { mode?: unknown })?.mode === "auto");
      }, "mode_change entry lands in the boot session's JSONL");

      // 读侧：无记录会话回落 boot 档 plan——不是「保持上一会话翻到的 auto」。
      expect(await driver.resume("sModeNone")).toEqual({ ok: true });
      expect(driver.getMode()).toBe("plan");

      // 会话自身记录胜出。
      expect(await driver.resume("sModeAsk")).toEqual({ ok: true });
      expect(driver.getMode()).toBe("ask");
    } finally {
      driver.dispose();
      await cleanup();
    }
  });

  it("护盾 fail-closed：坏档名（手改/损坏行）回落启动默认档", async () => {
    const { root, dir, cleanup } = await tmpSessions();
    const driver = makeDriver(root);
    try {
      await seedSession(dir, "sBadMode", [modeChange("yolo")]);
      expect(await driver.resume("sBadMode")).toEqual({ ok: true });
      expect(driver.getMode()).toBe("workspace"); // boot 默认档（isMode 形状门拒收）
    } finally {
      driver.dispose();
      await cleanup();
    }
  });
});
