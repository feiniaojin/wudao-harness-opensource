// 调研 137 D1（2026-12-14）—— 模型切换/回退伴随参数单一读边界的切换面钉
// （cli 侧，惯例随 m63-provider-switch.test.ts）：
//   1. /model 落地：携带的会话 effort 按目标模型目录逐项核——目录拒绝的剥
//      （显示面清档 + 回执点名 + 数据面孪生删字段，applyModelSelection）；
//      目录接受的保留；
//   2. /provider 落地：目标链重推导的 effort 同过边界（idle 与忙时停泊的
//      轮界落地同律）——构建面收到的 config 不带旧档；
//   3. 退役别名经映射表落替代模型：机制在 providers 单元钉（注入表）；
//      引擎面钉「真实空表不幻映射」（切未入目录名原样落地、参数不误剥）；
//   4. qwen 608551e6 错配防护精神：我方等价（R3-T002 目录哨兵 + env 模型
//      只随归属 provider）已有钉（providers/tests/config.test.ts:268、
//      m63:141）——此处补一条切换面钉，不重复造。
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScriptedModel } from "@wudao-org/core";
import type { ModelClient, Tool } from "@wudao-org/core";
import { asMutableConfig, applyModelSelection } from "../src/commands/model.js";
import {
  resolveProviderSwitch,
} from "../src/commands/provider.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";
import { summarizeToolCall } from "../src/log.js";
import type { ProviderConfig } from "@wudao-org/providers";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

// 驱动器内部读 registry/settings 走 process.env（loadEffectiveProfiles 无 env
// 参）——隔离到空 tmp 家（m63 的 HERMETIC_ENV 只管显式传参的解析面；本文件
// 的边界读点在驱动器内部）。afterAll 复原，避免同 worker 后续文件受染。
// 家里放一行 kimi overlay（defaultModel → kimi-k2.7-code）：目录钉拒 effort
// none 的真实模型成为 /provider kimi 的落地目标——纯面与驱动面共用同一份
// 确定性目录事实（MODEL_EFFORT_PINS 内置钉，无需 efforts 覆盖列）。
const hermeticHome = mkdtempSync(join(tmpdir(), "r137-d1-hermetic-"));
const prevGlobalHome = process.env.WUDAO_GLOBAL_HOME;
beforeAll(async () => {
  process.env.WUDAO_GLOBAL_HOME = hermeticHome;
  await writeFile(join(hermeticHome, "providers.json"), JSON.stringify({
    version: 1,
    providers: { kimi: { defaultModel: "kimi-k2.7-code" } },
  }), "utf8");
});
afterAll(async () => {
  if (prevGlobalHome === undefined) delete process.env.WUDAO_GLOBAL_HOME;
  else process.env.WUDAO_GLOBAL_HOME = prevGlobalHome;
  await rm(hermeticHome, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const HERMETIC_ENV: NodeJS.ProcessEnv = { WUDAO_GLOBAL_HOME: hermeticHome };

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

async function tmpWs(): Promise<string> {
  return mkdtemp(join(tmpdir(), "r137-d1-ws-"));
}

const noticesOf = (driver: AgentDriver): string =>
  driver.getHistory().map((e) => (e.kind === "notice" ? e.text : "")).join("\n");

function deepseekConfig(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    apiKey: "sk-live",
    apiKeys: ["sk-live"],
    baseURL: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    provider: "deepseek",
    reasoningEffort: "high",
    ...over,
  };
}

function kimiConfig(over: Partial<ProviderConfig> = {}): ProviderConfig {
  return {
    apiKey: "sk-kimi",
    apiKeys: ["sk-kimi"],
    baseURL: "https://api.moonshot.cn/anthropic",
    model: "kimi-k3",
    provider: "kimi",
    ...over,
  };
}

function makeDriver(model: ModelClient, opts: Partial<Parameters<typeof createAgentDriver>[0]> = {}): AgentDriver {
  return createAgentDriver({
    systemPrompt: "s",
    summarize: summarizeToolCall,
    model,
    tools: [],
    ...opts,
  });
}

// ---------------------------------------------------------------------------
// 纯面：resolveProviderSwitch 的目标 config 经边界（/provider 切换目标）
// ---------------------------------------------------------------------------

describe("resolveProviderSwitch — 切换目标的伴随参数经单一读边界（D1）", () => {
  const EFFORT_ENV: NodeJS.ProcessEnv = { ...HERMETIC_ENV, WUDAO_REASONING_EFFORT: "none" };

  it("切到目录接受的模型：链重推导的档保留（glm-4.6 全五档）", () => {
    const r = resolveProviderSwitch({ target: "glm", env: EFFORT_ENV, current: deepseekConfig() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.model).toBe("glm-4.6");
      expect(r.config.reasoningEffort).toBe("none"); // 接受 → 保留
    }
  });

  it("切到目录拒绝的模型（overlay 缺省 kimi-k2.7-code 拒 none）：解析面保留链值、落地面剥（分层律）", () => {
    const r = resolveProviderSwitch({ target: "kimi", env: EFFORT_ENV, current: deepseekConfig() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.model).toBe("kimi-k2.7-code"); // overlay defaultModel（hermetic 家）
      // 解析面不改链推导值——剥参发生在落地缝（有回执面；见下方驱动器测）。
      // 所有构建路径都汇入 applyProviderSwitch 的落地读，剥参保证不漏。
      expect(r.config.reasoningEffort).toBe("none");
    }
  });

  it("退役别名机制（引擎面）：真实空表——未入目录的 env 名原样落地、参数不误剥（机制钉在 providers 单元）", () => {
    const env = { ...HERMETIC_ENV, WUDAO_MODEL: "kimi-k2-legacy", WUDAO_PROVIDER: "kimi" } as NodeJS.ProcessEnv;
    const r = resolveProviderSwitch({ target: "kimi", env, current: deepseekConfig() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.model).toBe("kimi-k2-legacy"); // 无映射：原样（env 腿只对未入目录名生效——矩阵去重律）
      // 未配置档 + 家族目录全五档 → 无携带可剥、无误剥
      expect(r.config.reasoningEffort).toBeUndefined();
    }
  });

  it("qwen 608551e6 错配防护（切换面等价钉）：env 模型只随其归属 provider——切 glm 不把 deepseek 的模型重标到 glm 端点", () => {
    const env = { ...HERMETIC_ENV, WUDAO_MODEL: "deepseek-v4-flash" } as NodeJS.ProcessEnv; // 无 WUDAO_PROVIDER → deepseek 归属
    const r = resolveProviderSwitch({ target: "glm", env, current: deepseekConfig() });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.config.model).toBe("glm-4.6"); // 端点与模型归属一致（m63:141 同律的 D1 注脚）
      expect(r.config.provider).toBe("glm");
    }
  });
});

// ---------------------------------------------------------------------------
// 数据面：applyModelSelection —— /model 落地的单一写点（idle/settle/TUI 三路共用）
// ---------------------------------------------------------------------------

describe("applyModelSelection — /model 落地的数据面剥参（D1）", () => {
  it("落目录拒绝的模型：携带的 effort 字段被删（请求面不再带旧档）", () => {
    const live = asMutableConfig(kimiConfig({ reasoningEffort: "none" })); // kimi-k3 会话，/effort none 已落
    applyModelSelection(live, { model: "kimi-k2.7-code", provider: "kimi" }); // /model kimi-k2.7-code
    expect(live.model).toBe("kimi-k2.7-code");
    expect(live.provider).toBe("kimi");
    expect("reasoningEffort" in live).toBe(false); // 剥 = 字段删除，不是 undefined 顶写
  });

  it("落目录接受的模型：携带的档保留", () => {
    const live = asMutableConfig(kimiConfig({ reasoningEffort: "high" }));
    applyModelSelection(live, { model: "kimi-k2.7-code", provider: "kimi" });
    expect(live.model).toBe("kimi-k2.7-code");
    expect(live.reasoningEffort).toBe("high");
  });

  it("落目录拒绝的模型且选择自带档：同样剥（configureModel 的 model+effort 组合面）", () => {
    const live = asMutableConfig(kimiConfig({}));
    applyModelSelection(live, { model: "kimi-k2.7-code", provider: "kimi", effort: "none" });
    expect(live.model).toBe("kimi-k2.7-code");
    expect("reasoningEffort" in live).toBe(false);
  });

  it("纯 /effort 切换不经边界（effort 语义不变——边界只管「落新模型时的携带」）", () => {
    const live = asMutableConfig(kimiConfig({}));
    applyModelSelection(live, { effort: "none" }); // kimi-k3 上 /effort none——合法（无模型落地）
    expect(live.reasoningEffort).toBe("none");
    expect(live.model).toBe("kimi-k3");
  });
});

// ---------------------------------------------------------------------------
// 驱动器：/model 与 /provider 的落地（idle + 忙时停泊的轮界落地同律）
// ---------------------------------------------------------------------------

describe("driver /model — 落地剥参的显示面与回执（D1）", () => {
  it("会话 effort none + /model kimi-k2.7-code：档被剥（显示面清档、回执点名）", async () => {
    const ws = await tmpWs();
    try {
      const driver = makeDriver(createScriptedModel([{ role: "assistant", content: "ok" }]), {
        workspaceRoot: ws,
        sessionId: "r137-model-1",
        sessionMeta: { provider: "kimi", model: "kimi-k3", effort: "none" },
      });
      driver.submit("/model kimi-k2.7-code");
      await until(() => driver.getStatus().model?.label === "kimi-k2.7-code", "model landed");
      expect(driver.getStatus().model?.provider).toBe("kimi");
      expect(driver.getStatus().model?.effort).toBeUndefined(); // 显示面清档
      expect(noticesOf(driver)).toContain("已剥"); // 回执点名（含目录归因）
      expect(noticesOf(driver)).toContain("kimi-k2.7-code");
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("会话 effort high + /model kimi-k2.7-code：保留（目录接受）", async () => {
    const ws = await tmpWs();
    try {
      const driver = makeDriver(createScriptedModel([{ role: "assistant", content: "ok" }]), {
        workspaceRoot: ws,
        sessionId: "r137-model-2",
        sessionMeta: { provider: "kimi", model: "kimi-k3", effort: "high" },
      });
      driver.submit("/model kimi-k2.7-code");
      await until(() => driver.getStatus().model?.label === "kimi-k2.7-code", "model landed");
      expect(driver.getStatus().model?.effort).toBe("high"); // 保留
      expect(noticesOf(driver)).not.toContain("已剥");
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("忙时停泊的 /model 在轮界落地同律：剥参 + 清显示档", async () => {
    const ws = await tmpWs();
    try {
      let releaseTool: (() => void) | undefined;
      const gateTool: Tool = {
        name: "gate_tool",
        description: "blocks until the test releases it",
        parameters: { type: "object", properties: {} },
        isReadOnly: () => true,
        execute: () => new Promise((resolve) => {
          releaseTool = () => resolve({ content: "released" });
        }),
      };
      const driver = makeDriver(
        createScriptedModel([
          { role: "assistant", content: "", toolCalls: [{ id: "g1", name: "gate_tool", arguments: {} }] },
          { role: "assistant", content: "settled" },
        ]),
        {
          workspaceRoot: ws,
          sessionId: "r137-model-3",
          sessionMeta: { provider: "kimi", model: "kimi-k3", effort: "none" },
          tools: [gateTool],
          onPermissionAsk: async () => ({ kind: "allow" }),
        },
      );
      driver.submit("use the gate");
      await until(() => releaseTool !== undefined, "tool in flight (busy)");
      driver.submit("/model kimi-k2.7-code"); // 忙时 → 停泊
      await until(() => noticesOf(driver).includes("已记录"), "parked receipt");
      expect(driver.getStatus().model?.label).toBe("kimi-k2.7-code"); // 泊车显示律：即切显示面
      releaseTool?.();
      await until(() => noticesOf(driver).includes("模型切换已在运行收束时落地"), "settled");
      expect(driver.getStatus().model?.effort).toBeUndefined(); // 轮界落地同律：清档
      expect(noticesOf(driver)).toContain("已剥");
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("driver /provider — 落地经单一读边界（D1）", () => {
  it("目标模型拒 none：idle 落地——构建面 config 不带旧档，显示面清档，回执点名", async () => {
    const ws = await tmpWs();
    try {
      const built: ProviderConfig[] = [];
      const env = { WUDAO_GLOBAL_HOME: hermeticHome, WUDAO_REASONING_EFFORT: "none" } as NodeJS.ProcessEnv;
      const driver = makeDriver(createScriptedModel([{ role: "assistant", content: "switched" }]), {
        workspaceRoot: ws,
        sessionId: "r137-prov-1",
        sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
        onProviderSwitch: {
          resolve: (target) => resolveProviderSwitch({ target, env, current: deepseekConfig() }),
          build: (config) => {
            built.push(config);
            return createScriptedModel([{ role: "assistant", content: "switched" }]);
          },
        },
      });
      driver.submit("/provider kimi"); // overlay 缺省 kimi-k2.7-code（目录钉拒 none）
      await until(() => built.length === 1, "built");
      expect(built[0]?.provider).toBe("kimi");
      expect(built[0]?.model).toBe("kimi-k2.7-code");
      expect(built[0]?.reasoningEffort).toBeUndefined(); // 构建面就不带
      expect(driver.getStatus().model?.effort).toBeUndefined(); // 显示面清档
      expect(noticesOf(driver)).toContain("已剥"); // 回执点名
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("目标模型接受：idle 落地——重推导档保留", async () => {
    const ws = await tmpWs();
    try {
      const built: ProviderConfig[] = [];
      const env = { WUDAO_GLOBAL_HOME: hermeticHome, WUDAO_REASONING_EFFORT: "none" } as NodeJS.ProcessEnv;
      const driver = makeDriver(createScriptedModel([{ role: "assistant", content: "switched" }]), {
        workspaceRoot: ws,
        sessionId: "r137-prov-2",
        sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
        onProviderSwitch: {
          resolve: (target) => resolveProviderSwitch({ target, env, current: deepseekConfig() }),
          build: (config) => {
            built.push(config);
            return createScriptedModel([{ role: "assistant", content: "switched" }]);
          },
        },
      });
      driver.submit("/provider glm");
      await until(() => built.length === 1, "built");
      expect(built[0]?.model).toBe("glm-4.6");
      expect(built[0]?.reasoningEffort).toBe("none"); // 接受 → 保留
      expect(driver.getStatus().model?.effort).toBe("none");
      expect(noticesOf(driver)).not.toContain("已剥");
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("忙时停泊的 /provider 在轮界落地同律：构建面不带旧档、显示面清档", async () => {
    const ws = await tmpWs();
    try {
      let releaseTool: (() => void) | undefined;
      const gateTool: Tool = {
        name: "gate_tool",
        description: "blocks until the test releases it",
        parameters: { type: "object", properties: {} },
        isReadOnly: () => true,
        execute: () => new Promise((resolve) => {
          releaseTool = () => resolve({ content: "released" });
        }),
      };
      const built: ProviderConfig[] = [];
      const env = { WUDAO_GLOBAL_HOME: hermeticHome, WUDAO_REASONING_EFFORT: "none" } as NodeJS.ProcessEnv;
      const driver = makeDriver(
        createScriptedModel([
          { role: "assistant", content: "", toolCalls: [{ id: "g1", name: "gate_tool", arguments: {} }] },
          { role: "assistant", content: "settled" },
        ]),
        {
          workspaceRoot: ws,
          sessionId: "r137-prov-3",
          sessionMeta: { provider: "deepseek", model: "deepseek-v4-flash", effort: "high" },
          tools: [gateTool],
          onPermissionAsk: async () => ({ kind: "allow" }),
          onProviderSwitch: {
            resolve: (target) => resolveProviderSwitch({ target, env, current: deepseekConfig() }),
            build: (config) => {
              built.push(config);
              return createScriptedModel([{ role: "assistant", content: "settled" }]);
            },
          },
        },
      );
      driver.submit("use the gate");
      await until(() => releaseTool !== undefined, "tool in flight (busy)");
      driver.submit("/provider kimi"); // 忙时 → 停泊（已解析 config；overlay 缺省 kimi-k2.7-code）
      await until(() => noticesOf(driver).includes("已排队"), "parked receipt");
      expect(built.length).toBe(0); // 构建推迟到轮界
      releaseTool?.();
      await until(() => built.length === 1, "built at settle");
      expect(built[0]?.model).toBe("kimi-k2.7-code");
      expect(built[0]?.reasoningEffort).toBeUndefined(); // 轮界落地同律：不带旧档
      await until(() => noticesOf(driver).includes("供应商切换已在运行收束时落地"), "settled notice");
      expect(driver.getStatus().model?.effort).toBeUndefined();
      expect(noticesOf(driver)).toContain("已剥");
      driver.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
