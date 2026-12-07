// engine 装配根出口（package.json "." 指向此处）：createEngine(deps) 是
// 入口唯一调用面（spec §5.5）。端口与协议面经各自子路径出口（./ports、
// ./protocol、./viewmodel）。
export { createEngine, engineInstance, type Engine, type EngineDeps } from "./create-engine.js";
export type { ProviderPort } from "../ports/provider-port.js";
export type { BrowserPort } from "../ports/browser-port.js";
export type { CompanionPort } from "../ports/companion-port.js";
