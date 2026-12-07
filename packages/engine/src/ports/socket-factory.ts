// SocketFactory 端口（kernel-architecture spec §4.5 ports / §2.5 缝注入，
// P5 T5.2）：transport 的连接状态机对 socket 零自有实现——web 注入浏览器
// WebSocket 适配（domWebSocket，留 web 薄壳），engine 测试注入内存假 socket。
// WS_OPEN 是 DOM WebSocket 的 OPEN 常量镜像（readyState 数字面）。
export interface WsEventMap {
  open: Record<string, never>;
  message: { data: unknown };
  close: { code: number; reason?: string };
  error: Record<string, never>;
}

/** The socket surface WudaoClient needs — the DOM WebSocket satisfies it via
 *  the domWebSocket adapter; tests supply an in-memory fake. */
export interface WebSocketLike {
  /** 0 CONNECTING · 1 OPEN · 2 CLOSING · 3 CLOSED (the DOM constants). */
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener<K extends keyof WsEventMap>(type: K, cb: (ev: WsEventMap[K]) => void): void;
}

export const WS_OPEN = 1;

/** The transport's socket seam: a factory the client dials with the WS URL.
 *  Pure structural type — the DOM adapter lives in web, fakes live in tests. */
export type SocketFactory = (url: string) => WebSocketLike;
