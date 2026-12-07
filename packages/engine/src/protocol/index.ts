// engine/protocol —— op / 帧类型的唯一真相（spec §2.5 缝 5、§5.5；P5 T5.2）。
// web 侧 protocol*.ts 的连接状态机与协议类型下沉到此（core=op/帧核心、
// ops=op 回执族、wire=连接面 wire 类型 + 纯函数、blocks=附件/persona 叶子、
// commands=chip 命令构造、slash=listSlashCommands 形状、probe/recovery=
// server 侧端口类型）；server 是入口、经本面 re-export 消费。P4 先落的
// ReplCommand 面保留。
//
// 包内依赖保持无环：blocks（叶）← core ← wire ← transport/client；
// transport/driver-port（UiDriverPort）← server re-export。
export type { ReplCommand } from "./repl-command.js";
export * from "./core.js";
export * from "./ops.js";
export * from "./blocks.js";
export * from "./wire.js";
export * from "./commands.js";
export * from "./probe.js";
export * from "./recovery.js";
export type { SlashSource, SlashCommandInfo } from "./slash.js";
// —— 客户端状态机（transport 实现、经本薄面出口；spec §5.5 消费者 web）——
export { WudaoClient } from "../transport/client.js";
export type { WudaoClientOptions } from "../transport/client.js";
// A0 传输改形 H2（spec 2026-12-06 §2.2）——HTTP/SSE 客户端（POST /op 一问
// 一答 + GET /events SSE 下行），公共契约与 WudaoClient 逐面相同；WS 版
// 退役前两传输共存（逃生阀 WUDAO_TRANSPORT=ws）。
export { HttpSseClient, OP_TIMEOUT_MS } from "../transport/http-sse-client.js";
export type { HttpSseClientOptions, HttpSseSnapshot } from "../transport/http-sse-client.js";
export type { UiDriverPort } from "../transport/driver-port.js";
// —— socket 端口形状（ports/socket-factory 的面经协议出口透传：web 构造
//    wsFactory / 测试构造假 socket 都从本面拿形状）——
export { WS_OPEN } from "../ports/socket-factory.js";
export type { WsEventMap, WebSocketLike, SocketFactory } from "../ports/socket-factory.js";
// —— HTTP/SSE 双端口形状（ports/http-transport 的面经协议出口透传：web
//    注入原生 fetch/EventSource 适配、测试注入假件）——
export { ES_CONNECTING, ES_OPEN, ES_CLOSED } from "../ports/http-transport.js";
export type {
  FetchLike, FetchInitLike, FetchResponseLike,
  EventSourceFactory, EventSourceEventMap, EventSourceLike,
} from "../ports/http-transport.js";
