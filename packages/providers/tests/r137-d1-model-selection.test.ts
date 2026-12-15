// 调研 137 D1（2026-12-14；minimax-code 328e8f73 readRuntimeDefaultModelSelection
// 的我方架构落地——取范式不照抄）—— 模型选择单一读边界 sanitizeModelSelection
// 的机制钉（providers 侧）：
//   1. 伴随参数逐项核：按活动模型目录（efforts 覆盖列 > MODEL_EFFORT_PINS >
//      家族折叠）校验 reasoningEffort，目录拒绝的剥掉；
//   2. 退役别名机制（注入表）：退役名 → 落替代模型（provider 内映射），
//      旧模型的参数全剥（不携带）；
//   3. 真实表盘点钉：现无退役项（目录史上九个模型名从未删除；deepseek-chat/
//      reasoner 是上游自服务的 legacy 别名、从未入我方目录）——表为空不虚构
//      映射条目；未知目录降级放行（「未验证」不阻塞，effort-catalog 同律）。
import { describe, expect, it } from "vitest";
import { sanitizeModelSelection, RETIRED_MODEL_ALIASES } from "../src/model-selection.js";
import type { EffectiveProfile } from "../src/registry.js";

const profileWith = (over: Partial<EffectiveProfile>): EffectiveProfile =>
  ({ label: "kimi", defaultModel: "kimi-k3", models: [], custom: false, ...over }) as EffectiveProfile;

describe("sanitizeModelSelection — 伴随参数逐项核（目录拒绝即剥）", () => {
  it("MODEL_EFFORT_PINS：kimi-k2.7-code 拒 effort none → 剥；high → 保留", () => {
    const stripped = sanitizeModelSelection("kimi", "kimi-k2.7-code", { reasoningEffort: "none" });
    expect(stripped.provider).toBe("kimi");
    expect(stripped.model).toBe("kimi-k2.7-code");
    expect(stripped.companions.reasoningEffort).toBeUndefined();
    expect(stripped.stripped).toEqual(["reasoningEffort"]);
    expect(stripped.replaced).toBe(false);
    const kept = sanitizeModelSelection("kimi", "kimi-k2.7-code", { reasoningEffort: "high" });
    expect(kept.companions.reasoningEffort).toBe("high");
    expect(kept.stripped).toEqual([]);
  });

  it("家族目录：glm-4.6 折叠表无 null 不支持项 → none 保留（折叠≠不支持）", () => {
    const r = sanitizeModelSelection("glm", "glm-4.6", { reasoningEffort: "none" });
    expect(r.companions.reasoningEffort).toBe("none");
    expect(r.stripped).toEqual([]);
  });

  it("调研 140 #3：dated snapshot 拼写经族前缀回退继承钉——none 照剥（D1 自动受益）", () => {
    const stripped = sanitizeModelSelection("kimi", "kimi-k2.7-code-2026-10-01", { reasoningEffort: "none" });
    expect(stripped.companions.reasoningEffort).toBeUndefined();
    expect(stripped.stripped).toEqual(["reasoningEffort"]);
    const kept = sanitizeModelSelection("kimi", "kimi-k2.7-code-2026-10-01", { reasoningEffort: "high" });
    expect(kept.companions.reasoningEffort).toBe("high");
    expect(kept.stripped).toEqual([]);
  });

  it("registry efforts 覆盖列整卡替换：覆盖集不含的档剥（优先于模型钉）", () => {
    const profiles = new Map<string, EffectiveProfile>([
      ["kimi", profileWith({ efforts: ["low", "medium"] })],
    ]);
    const r = sanitizeModelSelection("kimi", "kimi-k2.7-code", { reasoningEffort: "high" }, profiles);
    expect(r.companions.reasoningEffort).toBeUndefined();
    expect(r.stripped).toEqual(["reasoningEffort"]);
  });

  it("未知 provider/模型：目录未验证 → 放行不阻塞（降级纪律，preflight 同律）", () => {
    const r = sanitizeModelSelection("some-gateway", "uncataloged-model", { reasoningEffort: "none" });
    expect(r.companions.reasoningEffort).toBe("none");
    expect(r.stripped).toEqual([]);
  });

  it("矩阵外垃圾档位：按目录拒绝剥（输入宽容 string，输出只产矩阵成员）", () => {
    const r = sanitizeModelSelection("kimi", "kimi-k3", { reasoningEffort: "ultra" });
    expect(r.companions.reasoningEffort).toBeUndefined();
    expect(r.stripped).toEqual(["reasoningEffort"]);
  });

  it("无伴随参数：原样通过", () => {
    const r = sanitizeModelSelection("deepseek", "deepseek-v4-flash", {});
    expect(r).toEqual({
      provider: "deepseek",
      model: "deepseek-v4-flash",
      companions: {},
      replaced: false,
      stripped: [],
    });
  });
});

describe("退役别名机制（RETIRED_MODEL_ALIASES + 注入表）", () => {
  it("真实表盘点钉：现无退役模型——表为空（不虚构映射条目；机制由注入表钉）", () => {
    expect(RETIRED_MODEL_ALIASES).toEqual({});
  });

  it("机制钉：退役名 → 落替代模型，旧模型参数全剥（不携带）", () => {
    const aliases = { kimi: { "kimi-k2-retired": "kimi-k3" } };
    const r = sanitizeModelSelection("kimi", "kimi-k2-retired", { reasoningEffort: "high" }, undefined, aliases);
    expect(r.model).toBe("kimi-k3");
    expect(r.provider).toBe("kimi");
    expect(r.replaced).toBe(true);
    expect(r.companions.reasoningEffort).toBeUndefined();
    expect(r.stripped).toEqual(["reasoningEffort"]);
  });

  it("机制钉：无伴随参数的退役名 → 落替代模型，stripped 为空、replaced=true", () => {
    const aliases = { deepseek: { "deepseek-old": "deepseek-v4-flash" } };
    const r = sanitizeModelSelection("deepseek", "deepseek-old", {}, undefined, aliases);
    expect(r.model).toBe("deepseek-v4-flash");
    expect(r.replaced).toBe(true);
    expect(r.stripped).toEqual([]);
  });

  it("机制钉：别名按 provider 归属——他家同名模型不映射", () => {
    const aliases = { kimi: { "shared-name": { model: "kimi-k3" } } };
    const r = sanitizeModelSelection("deepseek", "shared-name", { reasoningEffort: "high" }, undefined, aliases);
    expect(r.model).toBe("shared-name");
    expect(r.replaced).toBe(false);
    expect(r.companions.reasoningEffort).toBe("high");
  });
});
