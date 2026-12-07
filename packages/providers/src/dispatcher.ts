// packages/providers/src/dispatcher.ts — Persona Phase B 的统一构造缝
// (design 93 §4.2-2)。CLI 的每个生产构造点都走 `createProvider(config)`：
// `switch (config.wire)` 三路派发到协议适配器，wire 缺省 = 历史
// openai-compatible 引擎（字节等价——缺省路径的行为由既有 cli 测试守）。
// 未知 wire 值在构造期抛错（pi `apiFor` 先例：查不到即抛，绝不静默回落）。
//
// 派发只挑适配器：Phase A 的梯子/看门狗在各适配器工厂内部，persona 层1/2
// 在各适配器 fetch 入口传自己的协议，层3 `withPersona` 协议无关 —— 本函数
// 对三者零改动。wire 变更必断前缀缓存，冷启动归因沿用
// PROVIDER_SWITCH_COLD_ATTRIBUTION（§4.2-4，调用方职责）。
import type { ModelClient } from "@wudao-org/core";
import type { ProtocolId } from "./persona/types.js";
import { PROTOCOL_IDS } from "./persona/schema.js";
import type { ProviderConfig } from "./config.js";
import type { ProviderOptions } from "./openai-compatible.js";
import { createOpenAICompatibleProvider } from "./openai-compatible.js";
import { createAnthropicProvider } from "./anthropic.js";
import { createResponsesProvider } from "./responses.js";
import { withFallbackChain, type FallbackLeg, type StreamingModelClient } from "./model-fallback.js";
import { isCrossProviderFallbackEligible } from "./model-failure.js";

export function createProvider(config: ProviderConfig, options: ProviderOptions = {}): ModelClient {
  const primary = dispatchByWire(config, options);
  // 2026-11-25 跨供应商回退链：同供应商链（腿内，fallbackModels）耗尽后换厂商。
  // 跨供应商腿各自带 key/网关/协议——会话级 keyPool 与 429 暂停窗是**主供应商
  // 的事实**，不传给别家（别家从自己的 apiKeys 建池、开自己的暂停窗）。
  // 与主腿同 (provider, model) 的跨供应商条目剔除——/model 切换后主供应商可能
  // 正是某条回退腿（切到 kimi 后链里还挂着 kimi/k3-256k = 同一家再打一遍）。
  const crossLegs = (config.fallbackProviders ?? []).filter(
    (fb) => fb.provider !== config.provider || fb.model !== config.model,
  );
  if (crossLegs.length === 0) return primary;
  const asStreaming = (c: ModelClient): StreamingModelClient | null =>
    typeof c.stream === "function" ? (c as StreamingModelClient) : null;
  const primaryLeg = asStreaming(primary);
  if (primaryLeg === null) return primary; // 适配器不带流式路径：链无法成立（三工厂都带——防御）
  const legOptions: ProviderOptions = { ...options };
  delete (legOptions as { keyPool?: unknown }).keyPool;
  delete (legOptions as { ratePauseWindow?: unknown }).ratePauseWindow;
  const legs: FallbackLeg[] = [{ client: primaryLeg, model: config.model, primary: true, label: config.model }];
  for (const fb of crossLegs) {
    const client = asStreaming(dispatchByWire(fb, legOptions));
    if (client !== null) legs.push({ client, model: fb.model, primary: false, label: `${fb.provider}/${fb.model}` });
  }
  if (legs.length <= 1) return primary;
  return withFallbackChain(legs, { eligible: isCrossProviderFallbackEligible });
}

/** 只挑协议适配器（不含跨供应商链——腿内各带自己的同供应商模型链）。 */
function dispatchByWire(config: ProviderConfig, options: ProviderOptions = {}): ModelClient {
  // Widen to string so the default arm stays reachable: a hand-built config
  // (JS caller, or one parsed off disk) can carry any runtime value — the
  // ProtocolId type is the compile-time promise, not the runtime guarantee.
  const wire: string = config.wire ?? "openai-chat";
  switch (wire as ProtocolId) {
    case "openai-chat":
      return createOpenAICompatibleProvider(config, options);
    case "anthropic":
      return createAnthropicProvider(config, options);
    case "responses":
      return createResponsesProvider(config, options);
    default:
      throw new Error(`unknown wire "${wire}" (expected one of: ${PROTOCOL_IDS.join(", ")})`);
  }
}
