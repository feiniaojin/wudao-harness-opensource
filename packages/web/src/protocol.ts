// @wudao-org/web — 协议薄壳（P5 T5.2 连接下沉 + A0 传输改形 H3 换芯）。
// op/帧类型与连接状态机的唯一真相在 @wudao-org/engine（protocol/transport，
// spec §5.5 缝 5）；本文件只保留浏览器专属件（spec §2.5 缝 1——View 层的
// 传输端口拿取与事件监听薄壳）：
//   - domFetch / domEventSource：DOM fetch / EventSource 的双端口适配
//     （HttpSseClient 的上行/下行注入——engine/ports/http-transport 的
//     浏览器实现，构造时注入）；
//   - domWebSocket：DOM WebSocket 适配（逃生阀 ?transport=ws 的 WS 装配
//     用——本弧只增不删，WS 退役弧一并清理）；
//   - location 四读：token（URL fragment）/ shell 标记 / WS·HTTP 地址 /
//     传输开关（?transport=ws）；
//   - attachResumeGuard：回前台守卫的事件面（visibilitychange/pageshow/
//     focus 的 window 监听注册）——策略面在客户端的 onForegroundResume()
//     （WS=判死重连 / SSE=readyState≠OPEN 重臂，均在 engine/transport），
//     本壳只接线。
// 其余一切（类型 + WudaoClient + HttpSseClient + 纯函数）经 `export *`
// 透传 engine 公共面，web 全部既有 import（"../protocol.js"）不动。
import type {
  EventSourceEventMap, EventSourceLike, FetchInitLike, FetchResponseLike,
  WebSocketLike, WudaoClient as WsClient,
} from "@wudao-org/engine/protocol";

export * from "@wudao-org/engine/protocol";

// ---------------------------------------------------------------------------
// 双传输客户端公共面（A0 H3 装配的类型地基）
// ---------------------------------------------------------------------------

/** 双传输客户端的结构公共面：keyof 只取公共成员——WS 的 WudaoClient 与
 *  HttpSseClient 都满足（H2 已在 engine 侧用同构钉件钉死逐面同形，且
 *  HttpSseSnapshot extends UiSnapshot 是加性扩展）。web 消费面（App/
 *  hooks/pet relay）一律按本面写；main.tsx 按 transportFromLocation 选
 *  具体实现注入。类私有成员使两个类实例互不可赋值——结构面是唯一的
 *  装配缝。 */
export type UiClient = { [K in keyof WsClient]: WsClient[K] };

// ---------------------------------------------------------------------------
// 浏览器传输端口适配（ports/http-transport 的 DOM 实现，双端口注入）
// ---------------------------------------------------------------------------

/** 上行端口（POST /op 一问一答）：原生 fetch 即满足 FetchLike（Response
 *  的 ok/status/json 与 init 的 method/headers/body/signal 皆是标准面），
 *  薄包一层给出装配点名 + 留测试替身缝。signal = AbortSignal（op 超时
 *  掐线——H1 交接：服务端 POST 无超时，客户端必须自带）。 */
export function domFetch(url: string, init: FetchInitLike): Promise<FetchResponseLike> {
  return fetch(url, init);
}

/** 下行端口（GET /events SSE 订阅）：原生 EventSource 包一层适配。
 *  重连是浏览器网络栈的原生行为（readyState 停 CONNECTING 自动重试 +
 *  自动回带 Last-Event-ID 头）——适配面不暴露重连控制（端口纪律）。 */
export function domEventSource(url: string): EventSourceLike {
  const es = new EventSource(url);
  return {
    get readyState() {
      return es.readyState;
    },
    close: () => es.close(),
    addEventListener: <K extends keyof EventSourceEventMap>(type: K, cb: (ev: EventSourceEventMap[K]) => void): void => {
      es.addEventListener(type, cb as unknown as EventListener);
    },
  };
}

// ---------------------------------------------------------------------------
// 浏览器 socket 适配（SocketFactory 端口实现——逃生阀 ?transport=ws 用）
// ---------------------------------------------------------------------------

export function domWebSocket(url: string): WebSocketLike {
  const ws = new WebSocket(url);
  return {
    get readyState() {
      return ws.readyState;
    },
    send: (data) => ws.send(data),
    close: (code, reason) => ws.close(code, reason),
    addEventListener: (type, cb) => ws.addEventListener(type, cb as unknown as EventListener),
  };
}

// ---------------------------------------------------------------------------
// location 四读（浏览器装配面的入口参数）
// ---------------------------------------------------------------------------

/** The token rides the URL fragment (`http://127.0.0.1:<port>/#<token>`) — it
 *  never appears in a request line. Mirrors the v1-A placeholder's read. */
export function tokenFromLocation(loc: { hash: string } = window.location): string {
  return decodeURIComponent(loc.hash.replace(/^#/, ""));
}

/** M65-space §1: the desktop shell marks its sidecar URL with
 *  ?shell=desktop (the Rust navigation adds it before location.replace); the
 *  entry reads it and stamps <html data-shell="desktop"> BEFORE first paint,
 *  so the topbar's 84px traffic-light inset applies at render. Any other
 *  value (or none — a plain browser tab) leaves the attribute unset. */
export function shellFromLocation(loc: { search: string } = window.location): "desktop" | null {
  return new URLSearchParams(loc.search).get("shell") === "desktop" ? "desktop" : null;
}

export function wsUrlFromLocation(loc: { protocol: string; host: string } = window.location): string {
  return `${loc.protocol === "https:" ? "wss:" : "ws:"}//${loc.host}`;
}

/** A0 H3 的 HTTP 面 origin（`${protocol}//${host}`——location.protocol 自带
 *  冒号，同 wsUrlFromLocation 的形状）：HttpSseClient 的 url 参数，op 走
 *  `${url}/op?t=…`、SSE 走 `${url}/events?t=…`。 */
export function httpUrlFromLocation(loc: { protocol: string; host: string } = window.location): string {
  return `${loc.protocol}//${loc.host}`;
}

/** A0 H3 装配开关（spec 2026-12-06 §3 裁决 3）：默认 http-sse（POST /op +
 *  GET /events）；`?transport=ws` 切回 WudaoClient+WS 逃生阀（0.5.68 的
 *  WS 修复保留为回退路径，WS 退役弧一并清理）。开关形态定为 URL query：
 *  web 是 vite 直出的静态 bundle、无 env/build 常量注入先例，query 对
 *  e2e（harness 直接 goto）与真机（改 sidecar URL）同样可达；main.tsx
 *  把读到的值 stamp 到 window.__WUDAO_TRANSPORT__（装配面的可观察信号）。 */
export function transportFromLocation(loc: { search: string } = window.location): "http-sse" | "ws" {
  return new URLSearchParams(loc.search).get("transport") === "ws" ? "ws" : "http-sse";
}

// ---------------------------------------------------------------------------
// 回前台活性守卫——事件面（策略面在 engine/transport 的 onForegroundResume）
// ---------------------------------------------------------------------------

/** Register the resume-guard's window listeners (idempotent by caller
 *  contract: main.tsx 挂载一次)。returns the detach function. macOS
 *  WKWebView 挂起复原后不投递 close/error——回前台三事件触发客户端的
 *  复原策略：WS=优雅窗判死/活性探测后主动断开走重连+重放（0.5.68）；
 *  SSE=readyState≠OPEN 即 close()+重建的重臂（0.5.68 判死的文明版——
 *  浏览器网络栈负责连接，JS 只负责别挡路）。两传输同事件面。 */
export function attachResumeGuard(client: Pick<UiClient, "onForegroundResume">): () => void {
  const onVisible = (): void => {
    if (document.visibilityState === "visible") client.onForegroundResume();
  };
  const onResume = (): void => client.onForegroundResume();
  window.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onResume);
  window.addEventListener("focus", onResume);
  return () => {
    window.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("pageshow", onResume);
    window.removeEventListener("focus", onResume);
  };
}
