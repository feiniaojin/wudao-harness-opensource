// L81（2026-11-25）—— fallbackModel 两种条目形（真机事故的配置面钉）。
import { describe, it, expect } from "vitest";
import { parseFallbackChain, parseFallbackModels, resolveFallbackChain } from "../src/misc-config.js";
import { createFallbackChainDecorator } from "../src/fallback-chain.js";
import type { EffectiveProfile, ProviderConfig } from "@wudao-org/providers";

// ═══ L81（2026-11-25）—— fallbackModel 两种条目形（真机事故的配置面）═══
// 真机定谳：settings 的 fallbackModel 里是别家模型名（k3-256k/MiniMax-M3/
// deepseek-v4-flash），同供应商链带主供应商 key 发去主供应商网关 → 每条
// 「1211 模型不存在」；真正的死因被最后一条 fallback 的错盖住。
describe("L81 — fallbackModel 条目解析（provider/model 形 + 裸名分家）", () => {
  it("裸名进同供应商层；含 / 的条目进跨供应商层（原序，去首尾空白）", () => {
    const c = parseFallbackChain({ fallbackModel: ["glm-5.3-flash", "kimi-code/k3-256k", " MiniMax-M3 "] });
    expect(c.models).toEqual(["glm-5.3-flash", "MiniMax-M3"]);
    expect(c.crossProvider).toEqual(["kimi-code/k3-256k"]);
  });
  it("坏形状/空条目：告警并忽略，不抛", () => {
    const warns: string[] = [];
    expect(parseFallbackChain({ fallbackModel: "glm-5.3" }, (m) => warns.push(m))).toEqual({ models: [], crossProvider: [] });
    expect(warns).toHaveLength(1);
    expect(parseFallbackChain({ fallbackModel: ["", "  ", 42, "glm-5.3-flash"] }, (m) => warns.push(m)).models).toEqual(["glm-5.3-flash"]);
    expect(warns).toHaveLength(4);
  });
  it("历史面 parseFallbackModels 只返回裸名（跨供应商条目不进同供应商链）", () => {
    expect(parseFallbackModels({ fallbackModel: ["glm-5.3-flash", "kimi-code/k3-256k"] })).toEqual(["glm-5.3-flash"]);
  });
});

describe("L81 — resolveFallbackChain（按主配置解析回退链）", () => {
  const cfg = (provider: string, model: string): ProviderConfig => ({ provider, model, apiKey: `k-${provider}`, baseURL: `https://${provider}.example` }) as ProviderConfig;
  const deps = (known: string[], fail: Record<string, string> = {}) => {
    const warns: string[] = [];
    return {
      warns,
      d: {
        knownModels: new Set(known),
        warned: new Set<string>(),
        warn: (m: string) => { warns.push(m); },
        resolveCross: (p: string, m: string): ProviderConfig | string => (fail[`${p}/${m}`] ?? cfg(p, m)),
      },
    };
  };
  it("真机事故形状：裸名是别家模型 → 三条全丢弃并各警告一次；glm-5.3 不在链上（与主模型同名）", () => {
    const { warns, d } = deps(["glm-5.3", "glm-5.3-flash"]);
    const parsed = parseFallbackChain({ fallbackModel: ["glm-5.3", "k3-256k", "MiniMax-M3", "deepseek-v4-flash"] });
    const out = resolveFallbackChain({ provider: "glm-code", model: "glm-5.3" }, parsed, d);
    expect(out.models).toEqual([]);
    expect(out.cross).toEqual([]);
    expect(warns.filter((w) => w.includes("不是 glm-code 的模型"))).toHaveLength(3);
  });
  it("provider/model 条目 → 解析成那家自己的配置（顺序照 settings）；解析失败警告丢弃", () => {
    const { warns, d } = deps(["glm-5.3", "glm-5.3-flash"], { "deepseek/deepseek-v4-flash": "no API key found" });
    const parsed = parseFallbackChain({ fallbackModel: ["glm-5.3-flash", "kimi-code/k3-256k", "glm-code/glm-5.3-flash", "deepseek/deepseek-v4-flash"] });
    const out = resolveFallbackChain({ provider: "glm-code", model: "glm-5.3" }, parsed, d);
    expect(out.models).toEqual(["glm-5.3-flash"]); // 同供应商 provider/model 等价裸名（去重）
    expect(out.cross.map((c) => `${c.provider}/${c.model}`)).toEqual(["kimi-code/k3-256k"]);
    expect(warns.filter((w) => w.includes("deepseek/deepseek-v4-flash") && w.includes("no API key found"))).toHaveLength(1);
  });
  it("同一坏条目只警告一次（进程级去重）", () => {
    const { warns, d } = deps(["glm-5.3"]);
    const parsed = parseFallbackChain({ fallbackModel: ["k3-256k"] });
    resolveFallbackChain({ provider: "glm-code", model: "glm-5.3" }, parsed, d);
    resolveFallbackChain({ provider: "glm-code", model: "glm-5.3-flash" }, parsed, d);
    expect(warns).toHaveLength(1);
  });
  it("注册表没列模型（空表）→ 裸名不校验，照收（历史语义）", () => {
    const { d } = deps([]);
    const out = resolveFallbackChain({ provider: "x", model: "m" }, parseFallbackChain({ fallbackModel: ["anything"] }), d);
    expect(out.models).toEqual(["anything"]);
  });
});

// ═══ L81 补边角 —— 装饰器的进程级接线（此前只有实网端到端验过，无单测）═══
// 纯函数钉的是「链怎么解析」；这里钉的是「真解析器接上去之后」：凭据取各家
// 自己的、坏条目（未知供应商/不在目录/无 key）降级成警告而不是炸启动。
describe("L81 — createFallbackChainDecorator（接真解析器）", () => {
  const profile = (label: string, models: readonly string[]): EffectiveProfile => ({
    label, defaultModel: models[0] ?? "", models: models.map((name) => ({ name })), custom: false,
  }) as EffectiveProfile;
  const registry = new Map<string, EffectiveProfile>([
    ["glm-code", profile("GLM", ["glm-5.3", "glm-5.3-flash"])],
    ["deepseek", profile("DeepSeek", ["deepseek-v4-flash"])],
  ]);
  const credentials = { "glm-code": "k-glm", deepseek: "k-ds" };
  const make = (fallbackModel: readonly unknown[]) => {
    const warns: string[] = [];
    const decorate = createFallbackChainDecorator({
      registryProfiles: registry,
      credentials,
      env: {},
      parsed: parseFallbackChain({ fallbackModel: [...fallbackModel] }, (m) => warns.push(m)),
      warn: (m) => warns.push(m),
    });
    return { warns, decorate };
  };
  const primary = (provider: string, model: string): ProviderConfig =>
    ({ provider, model, apiKey: `session-${provider}`, baseURL: `https://${provider}.example` }) as ProviderConfig;

  it("settings 没配链 → 原对象原样返回（零行为变化）", () => {
    const { decorate } = make([]);
    const c = primary("glm-code", "glm-5.3");
    expect(decorate(c)).toBe(c);
  });
  it("跨供应商腿带的是那家自己的 key/端点（不是主供应商的——真机事故的正面形）；主配置自身字段照原样", () => {
    const { decorate } = make(["glm-5.3-flash", "deepseek/deepseek-v4-flash"]);
    const out = decorate(primary("glm-code", "glm-5.3"));
    expect(out.fallbackModels).toEqual(["glm-5.3-flash"]);
    expect(out.fallbackProviders?.map((leg) => `${leg.provider}/${leg.model} key=${leg.apiKey}`))
      .toEqual(["deepseek/deepseek-v4-flash key=k-ds"]);
    expect(out).toMatchObject({ provider: "glm-code", model: "glm-5.3", apiKey: "session-glm-code", baseURL: "https://glm-code.example" });
  });
  it("坏条目三形全部降级成警告丢弃，不抛：未知供应商 / 模型不在那家目录 / 那家没 key", () => {
    const { warns, decorate } = make(["nosuch/x", "deepseek/deepseek-v9", "glm-5.3", "deepseek/deepseek-v4-flash"]);
    let out: ProviderConfig | undefined;
    expect(() => { out = decorate(primary("glm-code", "glm-5.3")); }).not.toThrow();
    expect(out?.fallbackModels).toBeUndefined();
    expect(out?.fallbackProviders?.map((leg) => leg.model)).toEqual(["deepseek-v4-flash"]);
    expect(warns.filter((w) => w.includes("无法解析")).map((w) => w.slice(w.indexOf('"'), w.indexOf("无法解析")))).toEqual(['"nosuch/x" ', '"deepseek/deepseek-v9" ']);
  });
  it("没 key 的供应商：解析器回 ok:false → 同样警告丢弃", () => {
    const warns: string[] = [];
    const decorate = createFallbackChainDecorator({
      registryProfiles: registry,
      credentials: { "glm-code": "k-glm" }, // deepseek 无 key
      env: {},
      parsed: parseFallbackChain({ fallbackModel: ["deepseek/deepseek-v4-flash"] }),
      warn: (m) => warns.push(m),
    });
    expect(decorate(primary("glm-code", "glm-5.3")).fallbackProviders).toBeUndefined();
    expect(warns).toHaveLength(1);
    expect(warns[0]).toContain("deepseek/deepseek-v4-flash");
  });
  it("链解析按 主供应商/主模型 缓存：同一坏条目跨调用点只警告一次；不同主模型各自解析", () => {
    const { warns, decorate } = make(["k3-256k", "kimi-code/k3-256k"]);
    decorate(primary("glm-code", "glm-5.3"));
    decorate(primary("glm-code", "glm-5.3")); // 命中缓存
    decorate(primary("glm-code", "glm-5.3-flash")); // 另一份
    expect(warns.filter((w) => w.includes("不是 glm-code 的模型"))).toHaveLength(1);
    expect(warns.filter((w) => w.includes("kimi-code/k3-256k"))).toHaveLength(1);
  });
});
