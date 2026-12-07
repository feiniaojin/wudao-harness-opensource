// @vitest-environment jsdom
// 2026-12-04 回前台活性守卫（报障「切到其他软件再切回来，就切换不了模型了」）：
// macOS WKWebView 挂起杀 socket 不投递 close——客户端停在 connected，提交进
// 黑洞。守卫：visibilitychange/pageshow/focus 回可见 → 优雅窗后帧流停摆判
// 死 → 主动 close() 走既有重连+重放。
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WudaoClient, attachResumeGuard } from "../src/protocol.js";
import type { WebSocketLike } from "@wudao-org/engine/protocol";

type FakeWS = WebSocketLike & {
  handlers: Partial<Record<"open" | "message" | "close", ((e: unknown) => void)>>;
  sent: string[];
  closedWith: { code?: number; reason?: string } | null;
};

const makeFake = (): { sockets: FakeWS[]; factory: (url: string) => WebSocketLike } => {
  const sockets: FakeWS[] = [];
  return {
    sockets,
    factory: (): WebSocketLike => {
      const ws = {
        readyState: 1,
        addEventListener: (t: string, h: (e: unknown) => void) => { (ws.handlers as Record<string, unknown>)[t] = h; },
        removeEventListener: () => {},
        send: (d: string) => { ws.sent.push(d); },
        close: (code?: number, reason?: string) => { (ws as { readyState: number }).readyState = 3; ws.closedWith = { code, reason }; ws.handlers.close?.({ code, reason }); },
        handlers: {}, sent: [], closedWith: null,
      } as unknown as FakeWS;
      sockets.push(ws);
      return ws;
    },
  };
};

const drive = (c: WudaoClient, f: { sockets: FakeWS[] }): void => {
  c.connect();
  const ws = f.sockets[0] as FakeWS;
  ws.handlers.open?.({});
  ws.handlers.message?.({ data: JSON.stringify({ t: "history", entries: [], reset: true }) });
  ws.handlers.message?.({ data: JSON.stringify({ t: "state", state: { busy: false } }) });
};

describe("回前台活性守卫", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("帧流停摆（挂起杀 socket 未投递 close）→ 回可见后主动断开并重连", () => {
    const f = makeFake();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: 50 });
    // P5 T5.2：事件面（window 监听）外提 web 薄壳——测试显式挂载（main.tsx 同款接线）。
    attachResumeGuard(c);
    drive(c, f);
    expect(c.getSnapshot().connection).toBe("connected");
    // 挂起 60s（> stallMs 50）——无任何帧、无 close 事件（僵尸态的正典形状）。
    vi.advanceTimersByTime(60_000);
    expect(c.getSnapshot().connection).toBe("connected"); // 仍自以为连着——病
    // 回前台：visibilitychange → visible。
    document.dispatchEvent(new Event("visibilitychange")); // jsdom 无 visibilityState 翻转 API——用 focus 侧路径
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(6); // 优雅窗 5ms 过
    expect(f.sockets[0]!.closedWith?.code).toBe(4000); // 主动断开僵尸
    expect(c.getSnapshot().connection).toBe("reconnecting"); // 走既有重连
    vi.advanceTimersByTime(20); // backoff 10ms → 第二代 socket
    expect(f.sockets.length).toBe(2);
  });

  it("帧流在动（活连接）→ 回前台不误断", () => {
    const f = makeFake();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: 50 });
    // P5 T5.2：事件面（window 监听）外提 web 薄壳——测试显式挂载（main.tsx 同款接线）。
    attachResumeGuard(c);
    drive(c, f);
    window.dispatchEvent(new Event("focus"));
    (f.sockets[0]!.handlers.message as (e: unknown) => void)({ data: JSON.stringify({ t: "state", state: { busy: false } }) }); // 优雅窗内来了新帧
    vi.advanceTimersByTime(10);
    expect(f.sockets[0]!.closedWith).toBeNull(); // 不误断
    expect(c.getSnapshot().connection).toBe("connected");
  });
});

describe("半开连接探测（2026-12-04「/provider 失败：not connected」）", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("短失活（帧流未停摆）但仍半开：回前台探测无回帧 → 主动断开重连", () => {
    vi.useFakeTimers();
    const f = makeFake();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: 60_000 });
    attachResumeGuard(c);
    drive(c, f);
    // 短失活 3s（< stallMs）——僵尸半开：readyState 仍 OPEN、无帧、send 落空。
    vi.advanceTimersByTime(3_000);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(10);   // 优雅窗过
    vi.advanceTimersByTime(3_000); // 探测 2.5s 无回帧
    expect(f.sockets[0]!.closedWith?.code).toBe(4000); // 判半开
    expect(c.getSnapshot().connection).toBe("reconnecting");
    vi.advanceTimersByTime(20);
    expect(f.sockets.length).toBe(2); // 已重连
  });

  it("探测期有帧回来 → 判活，不误断", () => {
    vi.useFakeTimers();
    const f = makeFake();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: 60_000 });
    attachResumeGuard(c);
    drive(c, f);
    vi.advanceTimersByTime(3_000);
    window.dispatchEvent(new Event("focus"));
    vi.advanceTimersByTime(10);
    // 探测期内服务端回了一个 state 帧（活连接的常态）。
    (f.sockets[0]!.handlers.message as (e: unknown) => void)({ data: JSON.stringify({ t: "state", state: { busy: false } }) });
    vi.advanceTimersByTime(3_000);
    expect(f.sockets[0]!.closedWith).toBeNull();
    expect(c.getSnapshot().connection).toBe("connected");
  });
});
