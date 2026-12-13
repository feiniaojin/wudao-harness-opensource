// Qwen Code round 8 (docs/research/42-qwen-code.md B1) — reasoning profile ×
// host 矩阵：同一模型在不同 host（官方端点 vs MaaS/转售网关）上 effort 档名
// 与线约可能不同；内置 host 规范化器在用户显式声明面前**让位**（stands
// down——只作用于 wire convention，不碰用户钉的 effort 值）。
import { describe, expect, it } from "vitest";
import {
  HOST_REASONING_OVERRIDES,
  foldHostEffortMapping,
  foldHostWireConvention,
  hostMatchesPattern,
  matchHostReasoningProfile,
  type HostReasoningProfile,
} from "../src/reasoning-profiles.js";
import { resolveReasoningContext, resolveProviderConfigResult } from "../src/config.js";
import type { ProviderConfig } from "../src/config.js";

// ── host pattern 匹配 ──────────────────────────────────────────────────────
describe("hostMatchesPattern", () => {
  it("exact host matches", () => {
    expect(hostMatchesPattern("api.deepseek.com", "api.deepseek.com")).toBe(true);
  });
  it("different host does not match", () => {
    expect(hostMatchesPattern("api.other.com", "api.deepseek.com")).toBe(false);
  });
  it("glob * spans segments (*.maas.* = 任何含 .maas. 的 host)", () => {
    expect(hostMatchesPattern("gw.maas.example.com", "*.maas.*")).toBe(true);
    expect(hostMatchesPattern("maas.deepseek.com", "*.maas.*")).toBe(true);
    expect(hostMatchesPattern("api.deepseek.com", "*.maas.*")).toBe(false);
  });
  it("suffix glob", () => {
    expect(hostMatchesPattern("api.deepseek.com", "*.deepseek.com")).toBe(true);
    expect(hostMatchesPattern("api.notdeepseek.com", "*.deepseek.com")).toBe(false);
  });
  it("case-insensitive host", () => {
    expect(hostMatchesPattern("API.DeepSeek.COM", "api.deepseek.com")).toBe(true);
  });
});

describe("matchHostReasoningProfile", () => {
  it("官方端点（带协议 + 路径）命中 seed", () => {
    const hit = matchHostReasoningProfile("https://api.deepseek.com/v1", HOST_REASONING_OVERRIDES);
    expect(hit).toBeDefined();
    expect(hit?.wireConvention).toBe("always");
  });
  it("MaaS/转售网关命中 seed（同线约）", () => {
    const hit = matchHostReasoningProfile("https://maas.reseller.cn/v1", HOST_REASONING_OVERRIDES);
    expect(hit).toBeDefined();
    expect(hit?.wireConvention).toBe("always");
  });
  it("无关 host 无命中 → undefined", () => {
    expect(matchHostReasoningProfile("https://open.bigmodel.cn/api/paas/v4", HOST_REASONING_OVERRIDES)).toBeUndefined();
  });
  it("裸 host（无协议）也能解析", () => {
    expect(matchHostReasoningProfile("api.deepseek.com", HOST_REASONING_OVERRIDES)).toBeDefined();
  });
  it("垃圾 baseURL 不抛、无命中", () => {
    expect(matchHostReasoningProfile("::::", HOST_REASONING_OVERRIDES)).toBeUndefined();
    expect(matchHostReasoningProfile("", HOST_REASONING_OVERRIDES)).toBeUndefined();
    expect(matchHostReasoningProfile(undefined, HOST_REASONING_OVERRIDES)).toBeUndefined();
  });
});

// ── 折叠律：base → host 覆盖；显式声明让位 ─────────────────────────────────
describe("foldHostEffortMapping（stands-down 律）", () => {
  const host: HostReasoningProfile = { hostPattern: "*.maas.*", effortMapping: { low: "minimal", medium: "default" } };
  it("未钉 effort：host effortMapping 覆盖 base map 的同名档、补 base 未有的档", () => {
    expect(foldHostEffortMapping({ low: "disabled", high: "enabled" }, host, false)).toEqual({
      low: "minimal",
      medium: "default",
      high: "enabled",
    });
  });
  it("无 base map：host map 直接生效", () => {
    expect(foldHostEffortMapping(undefined, host, false)).toEqual({ low: "minimal", medium: "default" });
  });
  it("用户显式钉 effort：host effortMapping 让位（base 原样）", () => {
    expect(foldHostEffortMapping({ low: "disabled" }, host, true)).toEqual({ low: "disabled" });
  });
  it("无 host：base 原样（含 undefined）", () => {
    expect(foldHostEffortMapping({ low: "disabled" }, undefined, false)).toEqual({ low: "disabled" });
    expect(foldHostEffortMapping(undefined, undefined, false)).toBeUndefined();
  });
});

describe("foldHostWireConvention", () => {
  const host: HostReasoningProfile = { hostPattern: "*.maas.*", wireConvention: "always" };
  it("host 钉覆盖 base（哪怕 base 已有值）", () => {
    expect(foldHostWireConvention("on-reasoning-only", host)).toBe("always");
  });
  it("base 缺席 + host 命中 → host 值", () => {
    expect(foldHostWireConvention(undefined, host)).toBe("always");
  });
  it("无 host → base 原样", () => {
    expect(foldHostWireConvention("always", undefined)).toBe("always");
    expect(foldHostWireConvention(undefined, undefined)).toBeUndefined();
  });
  it("host 未钉 wireConvention → base 原样", () => {
    expect(foldHostWireConvention("on-reasoning-only", { hostPattern: "*.maas.*" })).toBe("on-reasoning-only");
  });
});

// ── resolveReasoningContext 集成：effort 值映射按 stands-down 折叠 ─────────
const MAPPING_HOST: readonly HostReasoningProfile[] = [
  { hostPattern: "*.maas.*", effortMapping: { low: "minimal" }, wireConvention: "always" },
];

function cfg(partial: Partial<ProviderConfig>): ProviderConfig {
  return { baseURL: "https://maas.reseller.cn/v1", model: "deepseek-v4-flash", ...partial };
}

describe("resolveReasoningContext × host effort mapping", () => {
  it("无 host 命中 → base map 原样（glm 折叠不被扰动）", () => {
    const ctx = resolveReasoningContext({
      baseURL: "https://open.bigmodel.cn/api/paas/v4",
      model: "glm-4.6",
      provider: "glm",
    });
    expect(ctx.thinkingLevelMap).toEqual({ low: "disabled", medium: "disabled", high: "enabled", max: "enabled", none: "disabled" });
  });
  it("host 命中 + 未钉 effort → effortMapping 折进 thinkingLevelMap", () => {
    const ctx = resolveReasoningContext(cfg({ reasoningFormat: "deepseek", thinkingLevelMap: { low: "disabled" } }), undefined, MAPPING_HOST);
    expect(ctx.thinkingLevelMap).toEqual({ low: "minimal" });
  });
  it("host 命中 + 用户钉 effort（config.reasoningEffort）→ 让位，map 原样", () => {
    const ctx = resolveReasoningContext(
      cfg({ reasoningFormat: "deepseek", reasoningEffort: "low", thinkingLevelMap: { low: "disabled" } }),
      undefined,
      MAPPING_HOST,
    );
    expect(ctx.thinkingLevelMap).toEqual({ low: "disabled" });
  });
  it("host 命中 + softReasoningNone（代码缺省非用户钉）→ 映射仍生效", () => {
    const ctx = resolveReasoningContext(
      cfg({ reasoningFormat: "deepseek", reasoningEffort: "none", softReasoningNone: true }),
      undefined,
      MAPPING_HOST,
    );
    expect(ctx.thinkingLevelMap).toEqual({ low: "minimal" });
  });
  it("host 命中 + per-input effort（用户显式）→ 让位", () => {
    const ctx = resolveReasoningContext(
      cfg({ reasoningFormat: "deepseek", thinkingLevelMap: { low: "disabled" } }),
      { reasoningEffort: "low" },
      MAPPING_HOST,
    );
    expect(ctx.thinkingLevelMap).toEqual({ low: "disabled" });
  });
  it("seed 注册表本身不携带 effortMapping（保守：未验证值不钉）", () => {
    for (const p of HOST_REASONING_OVERRIDES) expect(p.effortMapping).toBeUndefined();
  });
});

// ── resolveProviderConfigResult 集成：wire convention 按 host 折叠 ─────────
describe("resolveProviderConfigResult × host wire convention", () => {
  const env = { WUDAO_API_KEY: "sk-test" };
  it("无 host 钉的 profile 指向官方 deepseek 端点 → host 矩阵补上 always（wudao 档：requiresBaseUrl + 无 profile 钉）", () => {
    const r = resolveProviderConfigResult(
      { ...env, WUDAO_PROVIDER: "wudao", WUDAO_BASE_URL: "https://api.deepseek.com" } as NodeJS.ProcessEnv,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.reasoningWireConvention).toBe("always");
  });
  it("指向无关网关 → 无 wire convention（缺席 = on-reasoning-only，字节零变更）", () => {
    const r = resolveProviderConfigResult(
      { ...env, WUDAO_PROVIDER: "wudao", WUDAO_BASE_URL: "https://my-gateway.internal/v1" } as NodeJS.ProcessEnv,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.reasoningWireConvention).toBeUndefined();
  });
  it("builtin deepseek 官方端点 → 与 f6376721 之前的值逐字节一致（always）", () => {
    const r = resolveProviderConfigResult({ ...env, WUDAO_PROVIDER: "deepseek" } as NodeJS.ProcessEnv);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.reasoningWireConvention).toBe("always");
  });
  it("用户显式 effort 在 host 命中下原样保留（stands-down：值不被改写）", () => {
    const r = resolveProviderConfigResult(
      { ...env, WUDAO_PROVIDER: "deepseek", WUDAO_BASE_URL: "https://maas.reseller.cn/v1", WUDAO_REASONING_EFFORT: "low" } as NodeJS.ProcessEnv,
    );
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.reasoningEffort).toBe("low");
  });
});
