// packages/cli/src/fallback-chain.ts —— L81（2026-11-25）回退链的配置装饰器。
//
// settings 的 `fallbackModel` 两种条目形，按「主配置是谁」解析：
//  · 裸模型名 = 同供应商换模型（历史语义）。**不在该供应商模型表里的裸名警告
//    并丢弃**——真机事故形状：用户把别家模型名写成裸条目（k3-256k/MiniMax-M3/
//    deepseek-v4-flash），同供应商链带着主供应商的 key 把它们发去主供应商网关，
//    每条都回「1211 模型不存在」，而主模型真正的死因被最后一条腿的错盖住。
//  · `provider/model` = 跨供应商腿：按那家自己的身份（凭据/网关/协议）解析成
//    完整配置挂进 fallbackProviders，dispatcher 在同供应商链耗尽后换厂商试；
//    解析不了（无 key/未知供应商）警告丢弃——不发必死请求。
//
// 缓存的是**链解析结果**（按 主供应商/主模型 一份）；主配置自身的字段（effort/
// key/窗口）每次照原样带上——同一 (供应商,模型) 在不同调用点的配置可以不同。
// 纯逻辑在 misc-config.ts 的 parseFallbackChain / resolveFallbackChain（有单测）；
// 本模块只做「进程级事实（注册表/凭据/警告去重）的接线」。
import { resolveProviderConfigResult, type EffectiveProfile, type ProviderConfig } from "@wudao-org/providers";
import { resolveFallbackChain, type ParsedFallbackChain } from "./misc-config.js";

export interface FallbackChainDecoratorDeps {
  /** 生效的供应商注册表（builtins ⊕ overlays ⊕ customs）。 */
  readonly registryProfiles: ReadonlyMap<string, EffectiveProfile>;
  /** 凭据文件（跨供应商腿各取各家自己的 key）。 */
  readonly credentials: Readonly<Record<string, string>>;
  /** 解析用的环境（env 网关覆盖对内置供应商仍是既有合法用法）。 */
  readonly env?: NodeJS.ProcessEnv;
  /** 预解析的 settings 链（`parseFallbackChain(effectiveSettings, warn)`）。 */
  readonly parsed: ParsedFallbackChain;
  readonly warn: (m: string) => void;
}

/** 构造 decorateConfig：给一份主配置，返回挂好同供应商链与跨供应商腿的配置。
 *  链为空时原样返回（零行为变化）。 */
export function createFallbackChainDecorator(deps: FallbackChainDecoratorDeps): (c: ProviderConfig) => ProviderConfig {
  const env = deps.env ?? process.env;
  const parsed = deps.parsed;
  const warned = new Set<string>();
  const cache = new Map<string, { models: readonly string[]; cross: readonly ProviderConfig[] }>();
  return (c: ProviderConfig): ProviderConfig => {
    if (parsed.models.length === 0 && parsed.crossProvider.length === 0) return c;
    const providerId = c.provider ?? "";
    const key = `${providerId}/${c.model}`;
    const hit = cache.get(key);
    if (hit !== undefined) return apply(c, hit);
    const known = new Set((deps.registryProfiles.get(providerId)?.models ?? []).map((m) => m.name));
    const out = resolveFallbackChain({ provider: c.provider, model: c.model }, parsed, {
      knownModels: known,
      warned,
      warn: deps.warn,
      resolveCross: (p, m) => {
        // 解析器对「未知供应商 / 模型不在那家目录里」是**抛**（主配置的 fail-fast
        // 红线）；回退条目是可选腿——坏条目降级成原因字符串走警告丢弃，不炸启动。
        try {
          const r = resolveProviderConfigResult(env, { provider: p, model: m }, deps.credentials, deps.registryProfiles);
          return r.ok ? r.config : r.reason;
        } catch (err) {
          return err instanceof Error ? err.message : String(err);
        }
      },
    });
    cache.set(key, out);
    return apply(c, out);
  };
}

function apply(c: ProviderConfig, chain: { models: readonly string[]; cross: readonly ProviderConfig[] }): ProviderConfig {
  if (chain.models.length === 0 && chain.cross.length === 0) return c;
  return {
    ...c,
    ...(chain.models.length > 0 ? { fallbackModels: chain.models } : {}),
    ...(chain.cross.length > 0 ? { fallbackProviders: chain.cross } : {}),
  };
}
