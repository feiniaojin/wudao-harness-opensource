// HTTP/SSE 传输端口（kernel-architecture spec §4.5 ports；A0 传输改形 H2——
// spec 2026-12-06-transport-http-sse.md §2.2）：HttpSseClient 的上行/下行
// 双缝，socket-factory 的同构后继。与既有端口同一纪律——engine 零浏览器
// API：web 薄壳注入 DOM 原生实现（fetch 直传、EventSource 包一层适配），
// engine 测试注入假件（假 fetch / 假 EventSource，spec §6.5 engine 测法）。
//
// - fetchLike：POST /op 一问一答所需的最小面（ok/status/json + init 的
//   method/headers/body/signal）。signal 是 AbortSignal——Node 22+ 与浏览器
//   皆有的标准件（非浏览器专属）：H1 交接裁定服务端 POST 无超时，客户端
//   必须自带（op 超时掐掉挂起的请求——挂起期发起 op 快速失败非黑洞，
//   H4 验收对应面）。
// - eventSourceLike：GET /events 的 SSE 订阅面。DOM EventSource 经适配即可
//   满足；原生重连（readyState 停在 CONNECTING 自动重试 + 重连自动带
//   Last-Event-ID 头）由浏览器网络栈负责，端口面不暴露重连控制。

/** fetch 的响应最小面（POST /op 的 result JSON 读取只需 ok/status/json）。 */
export interface FetchResponseLike {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

/** fetch 的 init 最小面（POST /op 一形：JSON body + 超时掐线 signal）。 */
export interface FetchInitLike {
  readonly method: "POST";
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal?: AbortSignal;
}

/** 上行端口：`(input, init) => Promise<Response>` 的结构子集——DOM fetch
 *  原生满足（web 直传），测试注入假件。 */
export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

export interface EventSourceEventMap {
  open: Record<string, never>;
  /** data = 一帧的 JSON 文本（`data: <frame>` 行的原文）；lastEventId =
   *  该帧的 `id:` 行（服务端全局单调帧序，原生重连自动回带为
   *  Last-Event-ID 头——客户端只观察、不搬运）。 */
  message: { data: string; lastEventId: string };
  error: Record<string, never>;
}

/** 下行端口：EventSource 的订阅面——readyState 0 CONNECTING（含原生自动
 *  重连期）· 1 OPEN · 2 CLOSED；error 事件后读 readyState 区分「浏览器
 *  正在自动重连」（0）与「致命关闭——服务端拒订（403/非流响应），不再
 *  重试」（2）。 */
export interface EventSourceLike {
  readonly readyState: number;
  close(): void;
  addEventListener<K extends keyof EventSourceEventMap>(type: K, cb: (ev: EventSourceEventMap[K]) => void): void;
}

/** DOM EventSource 的 readyState 常量镜像（数字面）。 */
export const ES_CONNECTING = 0;
export const ES_OPEN = 1;
export const ES_CLOSED = 2;

/** 下行端口的工厂缝：`(url) => EventSourceLike`——web 注入
 *  `new EventSource(url)` 的适配，测试注入内存假件。 */
export type EventSourceFactory = (url: string) => EventSourceLike;
