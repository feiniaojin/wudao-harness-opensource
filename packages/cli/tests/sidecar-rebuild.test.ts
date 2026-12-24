// 2026-12-24 sidecar 弧 T2/T4——重建缝四点的钉（driver 级注入 seam，m63 同款）：
// ① /provider idle 落地后工厂收到新 config（端点随）
// ③ 重建后熔断/缓存清零（新实例）
// ② /model 落地：unpinned 分类器模型串=新模型
// ④ 采纳重放（车道 open 带异家 provider_change）→ 分类器落新端点
// ⑤ 工厂抛错保留旧实例 + 警告
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelClient, ModelInput, ProviderConfig } from "@wudao-org/core";
import { createJsonlSessionStore } from "@wudao-org/core";
import { resolveProviderSwitch } from "../src/commands/provider.js";
import { createDriverSession } from "../src/driver/session-engine.js";
import { createLaneManager } from "../src/driver/lane-manager.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver, DriverSession, DriverSessionOptions } from "../src/driver/session-engine.js";
import { createSidecar, type Sidecar } from "../src/sidecar.js";

const cap: ModelClient = { async generate(_i: ModelInput) { return { role: "assistant", content: "low", stopReason: "end_turn" }; } };
const config: ProviderConfig = { apiKey: "t", baseURL: "http://127.0.0.1:1/v1", model: "boot-model", provider: "deepseek" };
const HERMETIC_ENV: NodeJS.ProcessEnv = { WUDAO_GLOBAL_HOME: mkdtempSync(join(tmpdir(), "sc-herm-")) };

const sessions: DriverSession[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});

function seamFor(buildLog: string[]) {
  return {
    resolve: (target: string) => resolveProviderSwitch({ target, env: HERMETIC_ENV, current: config }),
    build: (c: ProviderConfig) => { buildLog.push(`${c.provider}/${c.model}`); return cap; },
  };
}

describe("sidecar 重建缝", () => {
  it("① /provider idle 落地 → 工厂收到新 provider 的 config；③ 新实例熔断计数归零", async () => {
    const buildLog: string[] = [];
    const sidecarBuilds: string[] = [];
    let hot = false;
    const driver = createAgentDriver({
      systemPrompt: "s",
      model: cap,
      tools: [],
      sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash" },
      onProviderSwitch: seamFor(buildLog),
      sidecar: createSidecar({ model: cap }),
      sidecarFactory: (c) => {
        sidecarBuilds.push(`${c.provider}/${c.model}`);
        const inst = createSidecar({ model: cap });
        if (hot) { for (let i = 0; i < 5; i += 1) void inst.check("write_file", { path: `/etc/p${i}` }); }
        return inst;
      },
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(sidecarBuilds).toEqual([]);
    hot = true;
    driver.submit("/provider glm-code glm-5.3");
    await new Promise((r) => setTimeout(r, 1200));
    expect(sidecarBuilds.some((b) => b.startsWith("glm-code/"))).toBe(true);
    expect((driver.getStatus() as { sidecar: { breakerOpen: boolean } | null }).sidecar?.breakerOpen).toBe(false);
    driver.dispose();
  }, 20000);

  it("② /model 落地 → 工厂收到同 provider + 新模型串", async () => {
    const buildLog: string[] = [];
    const sidecarBuilds: string[] = [];
    const driver = createAgentDriver({
      systemPrompt: "s",
      model: cap,
      tools: [],
      sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash" },
      onProviderSwitch: seamFor(buildLog),
      sidecar: createSidecar({ model: cap }),
      sidecarFactory: (c) => { sidecarBuilds.push(`${c.provider}/${c.model}`); return createSidecar({ model: cap }); },
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(sidecarBuilds).toEqual([]);
    driver.submit("/model deepseek-v4-pro");
    await new Promise((r) => setTimeout(r, 1200));
    expect(sidecarBuilds.some((b) => b === "deepseek/deepseek-v4-pro")).toBe(true);
    driver.dispose();
  }, 20000);

  it("⑤ 工厂抛错 → 保留旧实例 + 警告通知", async () => {
    const buildLog: string[] = [];
    let fail = false;
    const driver = createAgentDriver({
      systemPrompt: "s",
      model: cap,
      tools: [],
      sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash" },
      onProviderSwitch: seamFor(buildLog),
      sidecar: createSidecar({ model: cap }),
      sidecarFactory: () => { if (fail) throw new Error("boom"); return createSidecar({ model: cap }); },
    });
    await new Promise((r) => setTimeout(r, 100));
    fail = true;
    driver.submit("/provider glm-code glm-5.3");
    await new Promise((r) => setTimeout(r, 1200));
    expect((driver.getStatus() as { sidecar: unknown }).sidecar).not.toBeNull();
    expect(driver.getHistory().some((e) => e.kind === "notice" && String((e as { text?: string }).text ?? "").includes("审核分类器切换失败"))).toBe(true);
    driver.dispose();
  }, 20000);

  it("⑥ 主车道 resume 采纳（用户报障洞：显示 glm 实际 kimi）→ client 真换到重放 provider", async () => {
    const root = mkdtempSync(join(tmpdir(), "sc-res-")); roots.push(root);
    const store = createJsonlSessionStore(join(root, ".wudao", "sessions"));
    await store.append("sess-glm", { role: "user", content: "glm 会话" });
    await store.appendEntry("sess-glm", { type: "provider_change", provider: "glm-code", model: "glm-5.3", from: "kimi-code", at: new Date().toISOString() } as never);
    const builds: string[] = [];
    const resolves: string[] = [];
    const driver = createAgentDriver({
      systemPrompt: "s",
      model: cap,
      tools: [],
      workspaceRoot: root,
      sessionMeta: { provider: "kimi-code", model: "k3-256k" },
      statusline: { model: "k3-256k", provider: "kimi-code", version: "t", keys: [] } as never,
      onProviderSwitch: {
        resolve: (target: string) => { resolves.push(target); return { ok: true, config: { apiKey: "g", baseURL: "https://glm.example", model: "glm-5.3", provider: "glm-code" } }; },
        build: (c: { provider?: string; model?: string }) => { builds.push(`${c.provider}/${c.model}`); return cap; },
      },
      sidecarFactory: undefined,
    });
    const r = await driver.resume("sess-glm");
    expect(r.ok).toBe(true);
    expect(resolves).toContain("glm-code"); // resume 重放触发端点解析
    expect(builds.some((b) => b === "glm-code/glm-5.3")).toBe(true); // client 真重建
    driver.dispose();
  }, 20000);

  it("④ 采纳重放（带史构造 + 异家 provider_change）→ 分类器落新端点（构造尾缝）", async () => {
    const buildLog: string[] = [];
    const sidecarBuilds: string[] = [];
    const entries = [
      { role: "user", content: "老会话" },
      { type: "provider_change", provider: "glm-code", model: "glm-5.3", from: "workbuddy", at: new Date().toISOString() },
    ] as never;
    const driver = createAgentDriver({
      systemPrompt: "s",
      model: cap,
      tools: [],
      sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash" },
      statusline: { model: "deepseek-v4-flash", provider: "deepseek", version: "t", keys: [] } as never,
      onProviderSwitch: seamFor(buildLog),
      sidecar: createSidecar({ model: cap }),
      sidecarFactory: (c) => { sidecarBuilds.push(`${c.provider}/${c.model}`); return createSidecar({ model: cap }); },
      resumeHistory: [{ role: "user", content: "老会话" }],
      resumeRuntimeEntries: entries,
    });
    expect(sidecarBuilds.some((b) => b.startsWith("glm-code/"))).toBe(true);
    driver.dispose();
  }, 20000);
});
