// 端口装配点（P4 T4.2/T4.2d）：engine 的 ProviderPort/BrowserPort 经
// createEngine(deps)（engine 的正式装配根，wiring/）绑定真实实现。所有迁包
// shim 的第一行 import 本模块：任何经 cli 路径进入 engine 的加载序都先完成
// 装配（tests 与 REPL 同链）；createEngine 幂等，与入口层的显式调用等价共存。
//
// CompanionPort（spec 缝 6，开源断连弧改形）：不再静态 import 私有仓
// companion-wiring/engine-port——冷克隆（无 ../wudao-brain）没有该包，静态边
// 即断装。engine 的 companion 依赖缺省 = 缺席降级面（车道恒 main/off、生产者
// 全吞、store 家族使用时 fail-visible）；companion-bridge 动态加载私有仓成功
// 后 bindCompanionPort(真面) 置换（幂等）。开发树净效果与旧静态装配等价——
// 差别只在绑定时序：从「本模块求值期」变为「bridge 装载完成期」，两者都先于
// 任何运行时 companionPort() 读点（入口 await companionBridgeReady 收口）。
import { createEngine } from "@wudao-org/engine";
import "./companion-bridge.js";
import {
  createProvider, resolveContextWindowTokens, applyWirePersona, resolveProviderConfigResult,
  parseApiKeyPool, apiKeysOfConfig, loadPersonaRegistry, createLiveKeyPool, serializePrompt,
  REASONING_EFFORTS, isBuiltinProviderName, defaultProviderRegistryPath, isProviderName,
  withPersona, lookupPersona, catalogPricesFor, parsePersonaSpec, createPersonaRuntime,
  createKeyPool, NO_KEY_REASON, effectiveProfiles, readProviderRegistrySync, deriveCachePricing,
  fetchProviderBalance, PROVIDER_PRESETS, validateUserProviderEntry, writeProviderRegistrySync,
  BUILTIN_PERSONAS, deletePersonaDefinition, personaIdsInDir, savePersonaDefinition,
  validatePersonaDefinition, outputLimitEscalateFor, outputEscalationLadderFor,
  formatFallbackTrail, resolvePersona, isOverloadClassFailure, PROVIDER_PROFILES,
  supportsReasoningEffort, parseWire, parseReasoningReplay, capClientReasoningReplay,
  modelAcceptsImages, supportedEfforts, resolveProviderConfig, sanitizeModelSelection,
} from "@wudao-org/providers";
import { createBrowserRuntime, browserToolsFor } from "@wudao-org/browser";

createEngine({
  provider: {
    createProvider, resolveContextWindowTokens, applyWirePersona, resolveProviderConfigResult,
    parseApiKeyPool, apiKeysOfConfig, loadPersonaRegistry, createLiveKeyPool, serializePrompt,
    REASONING_EFFORTS, isBuiltinProviderName, defaultProviderRegistryPath, isProviderName,
    withPersona, lookupPersona, catalogPricesFor, parsePersonaSpec, createPersonaRuntime,
    createKeyPool, NO_KEY_REASON, effectiveProfiles, readProviderRegistrySync, deriveCachePricing,
    fetchProviderBalance, PROVIDER_PRESETS, validateUserProviderEntry, writeProviderRegistrySync,
    BUILTIN_PERSONAS, deletePersonaDefinition, personaIdsInDir, savePersonaDefinition,
    validatePersonaDefinition, outputLimitEscalateFor, outputEscalationLadderFor,
    formatFallbackTrail, resolvePersona, isOverloadClassFailure, PROVIDER_PROFILES,
    supportsReasoningEffort, parseWire, parseReasoningReplay, capClientReasoningReplay,
    modelAcceptsImages, supportedEfforts, resolveProviderConfig, sanitizeModelSelection,
  },
  browser: { createBrowserRuntime, browserToolsFor },
});
