// engine 层端口出口（§5.5 公共面之一）：ProviderPort / BrowserPort /
// CompanionPort 注入缝 + 各 adapters 的类型镜像。入口装配与私有仓（经其
// wiring 适配文件）只经此面触碰 adapters。
export { bindProviderPort, providerPort } from "./provider-port.js";
export type { ProviderPort } from "./provider-port.js";
export { bindBrowserPort, browserPort } from "./browser-port.js";
export type { BrowserPort } from "./browser-port.js";
export { bindCompanionPort, companionPort } from "./companion-port.js";
export type { CompanionPort } from "./companion-port.js";
export { WS_OPEN } from "./socket-factory.js";
export type { WsEventMap, WebSocketLike, SocketFactory } from "./socket-factory.js";
// A0 传输改形 H2（spec 2026-12-06 §2.2）：HTTP/SSE 双端口（fetchLike /
// eventSourceLike）——socket-factory 的同构后继，WS 退役弧一并清理。
export { ES_CONNECTING, ES_OPEN, ES_CLOSED } from "./http-transport.js";
export type {
  FetchLike, FetchInitLike, FetchResponseLike,
  EventSourceFactory, EventSourceEventMap, EventSourceLike,
} from "./http-transport.js";
