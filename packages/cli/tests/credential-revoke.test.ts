// 2026-12-01 凭证删除失效弧 — 删除 provider 的 Key 后，「正用着它」的
// live 会话必须立即失效，且只摘被删 provider 的 Key（删 deepseek 不动
// 正在用 glm 自有 Key 的会话）。作者与用户已确认语义。
//
// 本文件钉住核心机制：driver.revokeCredentialKeys → 真实 seam → liveConfig
// 精确摘 Key。live key pool 每次 select() 都从 liveConfig.apiKeys 实时读
// （minimax-401 弧的 S2b 单一真相），所以改 liveConfig 即等于改下一次请求
// 的 wire Key，无需重建客户端（重建反而破坏前缀缓存字节）。
//
// Hermeticity: 只构造 seam + driver，不写凭证文件（Windows 沙箱会 EPERM
// 拦 writePrivateFile）。seam 的 revokeCredentialKeys 只用 liveConfig，
// 其余 ctx 字段是构造期解构的未用 stub。
import { describe, it, expect } from "vitest";
import { asMutableConfig } from "../src/commands/model.js";
import { WIZARD_PLACEHOLDER_KEY } from "../src/credentials.js";
import { createProviderSwitchSeam } from "../src/driver/session-engine-switch.js";
import type { ProviderSwitchCtx } from "../src/driver/session-engine-switch.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import { createScriptedModel } from "@wudao-org/core";
import { summarizeToolCall } from "../src/log.js";

/** Mount the REAL seam's revokeCredentialKeys on a driver, over a live config
 * we can inspect directly. Only the seam method under test needs ctx fields;
 * everything else is an unused construction-time stub. */
function mounted(liveConfig: ReturnType<typeof asMutableConfig>) {
  const seam = createProviderSwitchSeam({
    liveConfig,
  } as unknown as ProviderSwitchCtx);
  // driver 构造只需要一个 workspaceRoot 字符串（本测试不触发任何落盘），
  // 用固定路径避免 mkdtemp/rmdir 在 Windows 沙箱下的 EPERM/EBUSY 噪音。
  const root = "D:/ai-all-project/herness-dev/wudao-harness-opensource/.test-tmp/revoke";
  const driver = createAgentDriver({
    model: createScriptedModel([{ role: "assistant", content: "ok" }]),
    systemPrompt: "s",
    summarize: summarizeToolCall,
    workspaceRoot: root,
    sessionMeta: { provider: liveConfig.provider, model: liveConfig.model },
    onProviderSwitch: seam,
  });
  return { driver, seam };
}

describe("revokeCredentialKeys — 精确摘 Key，删 ds 不动 glm", () => {
  it("摘掉被删 provider 的 Key，保留会话里的其他 Key（apiKey 恒等于 apiKeys[0]）", () => {
    const live = asMutableConfig({
      apiKey: "sk-ds-1",
      apiKeys: ["sk-ds-1", "sk-ds-2"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-chat",
      provider: "deepseek",
    });
    const { driver } = mounted(live);

    expect(driver.revokeCredentialKeys(["sk-ds-1"])).toBe(true);
    expect(live.apiKeys).toEqual(["sk-ds-2"]);
    expect(live.apiKey).toBe("sk-ds-2");
  });

  it("删 ds 但当前会话用的是 glm 自有 Key → 不命中、零改动", () => {
    const live = asMutableConfig({
      apiKey: "sk-glm-own",
      apiKeys: ["sk-glm-own"],
      baseURL: "https://open.bigmodel.cn",
      model: "glm-4.6",
      provider: "glm",
    });
    const { driver } = mounted(live);

    // 被删的是 ds 的 Key 值，glm 会话的池里没有这个值。
    expect(driver.revokeCredentialKeys(["sk-deepseek-deleted"])).toBe(false);
    expect(live.apiKeys).toEqual(["sk-glm-own"]);
    expect(live.apiKey).toBe("sk-glm-own");
  });

  it("摘空 → live 置未配置态（isPlaceholderLive 命中 browse-only guard）", () => {
    const live = asMutableConfig({
      apiKey: "sk-ds-only",
      apiKeys: ["sk-ds-only"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-chat",
      provider: "deepseek",
    });
    const { driver, seam } = mounted(live);

    expect(seam.isPlaceholderLive()).toBe(false);
    expect(driver.revokeCredentialKeys(["sk-ds-only"])).toBe(true);
    expect(live.apiKey).toBe(WIZARD_PLACEHOLDER_KEY);
    expect(live.apiKeys).toEqual([WIZARD_PLACEHOLDER_KEY]);
    // guard 命中的判据就是 isPlaceholderLive()。
    expect(seam.isPlaceholderLive()).toBe(true);
  });

  it("空列表 / 重复值不误伤：空列表零改动", () => {
    const live = asMutableConfig({
      apiKey: "sk-glm-own",
      apiKeys: ["sk-glm-own"],
      baseURL: "https://open.bigmodel.cn",
      model: "glm-4.6",
      provider: "glm",
    });
    const { driver } = mounted(live);

    expect(driver.revokeCredentialKeys([])).toBe(false);
    expect(live.apiKey).toBe("sk-glm-own");
  });
});
