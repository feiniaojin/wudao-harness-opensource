// P5 T5.2 —— engine/transport/client（WudaoClient 连接状态机）的假端口注入
// 单测（spec §6.5 engine 层测法：SocketFactory 注入假 socket、定时器注入假
// 钟面）。钉住：auth 握手、帧合流、op 关联、重连+回放（ω-3a）、4401 终态、
// gave-up 帽 + 手动重连、离线 setMode 队列、连接代守卫（ω99-246）、回前台
// 判死两形（停摆 A / 半开探测 B——原 web resume-guard 钉件的语义随迁）。
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { WudaoClient } from "../src/transport/client.js";
import { WS_OPEN } from "../src/ports/socket-factory.js";
import type { WebSocketLike } from "../src/ports/index.js";

interface FakeWS extends WebSocketLike {
  readonly handlers: Map<string, (e: unknown) => void>;
  readonly sent: string[];
  closedWith: { readonly code?: number; readonly reason?: string } | null;
  /** 模拟服务端/传输层事件。 */
  emit(type: "open" | "close", e?: unknown): void;
  serverMessage(frame: unknown): void;
}

function makeFactory(): { sockets: FakeWS[]; factory: (url: string) => WebSocketLike } {
  const sockets: FakeWS[] = [];
  const factory = (): WebSocketLike => {
    const handlers = new Map<string, (e: unknown) => void>();
    const sent: string[] = [];
    const ws = {
      readyState: 0,
      handlers,
      sent,
      closedWith: null,
      addEventListener: (_t: string, h: (e: unknown) => void) => { handlers.set(_t, h); },
      send: (d: string) => { sent.push(d); },
      close: (code?: number, reason?: string) => { (ws as { readyState: number }).readyState = 3; (ws as { closedWith: unknown }).closedWith = { code, reason }; handlers.get("close")?.({ code, reason }); },
      emit: (type: "open" | "close", e?: unknown) => {
        if (type === "open") (ws as { readyState: number }).readyState = WS_OPEN;
        handlers.get(type)?.(e ?? {});
      },
      serverMessage: (frame: unknown) => { handlers.get("message")?.({ data: JSON.stringify(frame) }); },
    } as unknown as FakeWS;
    sockets.push(ws);
    return ws;
  };
  return { sockets, factory };
}

/** 定时器缝：立即执行（重连/探测不待钟）。 */
const TIMERS = { setTimeout: (fn: () => void) => { fn(); return 0; }, clearTimeout: () => {} };

/** 全连通路：open → auth → history(reset) → state → connected。 */
function drive(c: WudaoClient, f: { readonly sockets: readonly FakeWS[] }): FakeWS {
  c.connect();
  const ws = f.sockets[0] as FakeWS;
  ws.emit("open");
  expect(ws.sent[0]).toContain('"t":"auth"');
  ws.serverMessage({ t: "state", state: { busy: false, sessionId: "s1" } });
  ws.serverMessage({ t: "history", entries: [], reset: true });
  expect(c.getSnapshot().connection).toBe("connected");
  return ws;
}

describe("transport/client · 握手与帧合流", () => {
  it("auth → history(reset bump epoch) → state：connected + 快照落位", () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, ...TIMERS });
    const ws = drive(c, f);
    expect(c.getSnapshot().historyEpoch).toBe(1);
    ws.serverMessage({ t: "history", entries: [{ kind: "user", text: "hi" }] });
    expect(c.getSnapshot().history).toHaveLength(1);
    // result 帧按 id 关联 pending op。
    void expect(c.sessions()).resolves.toEqual([]);
    const opFrame = JSON.parse(f.sockets[0]!.sent[1]! as string) as { id: number; op: { op: string }; cid: string };
    expect(opFrame.op.op).toBe("sessions");
    expect(typeof opFrame.cid).toBe("string"); // ω-3a vault namespace
    ws.serverMessage({ t: "result", id: opFrame.id, ok: [] });
  });

  it("带 sid 的 history 帧进对应车道（弧 C）；lanes 合并保序", () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, ...TIMERS });
    const ws = drive(c, f);
    ws.serverMessage({ t: "state", state: { busy: false, sessionId: "s1" }, lanes: { "L-1": { busy: true, sessionId: "lane-s" } } });
    ws.serverMessage({ t: "history", entries: [{ kind: "user", text: "lane" }], sid: "L-1" });
    expect(c.getSnapshot().lanes?.["L-1"]?.history).toHaveLength(1);
    expect(c.getSnapshot().lanes?.["L-1"]?.busy).toBe(true);
    // 主车道 history 不被 sid 帧污染。
    expect(c.getSnapshot().history.every((e) => e.kind !== "user" || e.text !== "lane")).toBe(true);
  });
});

describe("transport/client · 重连与回放（ω-3a）", () => {
  it("异常 close → 重连态；可重放 mutation 保 promise、原 id 重发", async () => {
    const f = makeFactory();
    const backoff = (): number => 0;
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff, ...TIMERS });
    const ws = drive(c, f);
    const pending = c.setMode("ask"); // vaulted mutation
    const opSent = JSON.parse(ws.sent[1]! as string) as { id: number };
    ws.emit("close", { code: 1006, reason: "" });
    expect(c.getSnapshot().connection).toBe("reconnecting");
    // 新一代 socket：open → auth → 重放队列在 state 帧后 flush（原 id 原样）。
    const ws2 = f.sockets[1] as FakeWS;
    ws2.emit("open");
    ws2.serverMessage({ t: "state", state: { busy: false, mode: "ask", sessionId: "s1" } });
    const replay = ws2.sent.find((s) => s.includes('"setMode"'));
    expect(replay).toBeDefined();
    expect(JSON.parse(replay as string)).toMatchObject({ t: "op", id: opSent.id });
    ws2.serverMessage({ t: "result", id: opSent.id, ok: true });
    await expect(pending).resolves.toBe(true);
  });

  it("4401 auth 失败 → auth-failed 终态不重连；pending 全拒", async () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "bad", wsFactory: f.factory, ...TIMERS });
    c.connect();
    const ws = f.sockets[0] as FakeWS;
    ws.emit("open");
    const pending = c.sessions();
    ws.emit("close", { code: 4401, reason: "auth" });
    expect(c.getSnapshot().connection).toBe("auth-failed");
    expect(f.sockets).toHaveLength(1);
    await expect(pending).rejects.toThrow("connection closed (4401)");
  });

  it("重连帽 → gave-up；reconnect() 复位再拨", () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 0, maxReconnectAttempts: 2, ...TIMERS });
    drive(c, f);
    // 立即定时器下每次 close 同步拨出下一代——按下标逐个收（数组快照会漏新代）。
    for (let i = 0; i < 3; i += 1) (f.sockets[i] as FakeWS | undefined)?.emit("close", { code: 1006 });
    // 帽 = 2：第三次 close 落 gave-up（第 3 只 socket 由第 2 次重连拨出）。
    expect(c.getSnapshot().connection).toBe("gave-up");
    const before = f.sockets.length;
    c.reconnect();
    expect(f.sockets.length).toBe(before + 1);
    expect(c.getSnapshot().connection).toBe("connecting");
  });

  it("离线 setMode 乐观排队，(re)auth 后 flush", async () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, ...TIMERS });
    // 未连接：sendOp 会拒，但 setMode（无 sid）走乐观队列。
    const ok = await c.setMode("plan");
    expect(ok).toBe(true);
    const ws = drive(c, f);
    const flush = ws.sent.find((s) => s.includes('"setMode"'));
    expect(flush).toContain('"mode":"plan"');
  });
});

describe("transport/client · 连接代守卫（ω99-246）", () => {
  it("被换代旧 socket 的迟到帧不并流、不触发状态机", () => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, ...TIMERS });
    const old = drive(c, f);
    old.emit("close", { code: 1006 }); // → reconnecting，旧 socket 死
    // 手动拨新一代（绕过 backoff 定时器）。
    c.reconnect();
    const fresh = f.sockets[f.sockets.length - 1] as FakeWS; // 立即定时器换代后的最新代
    fresh.emit("open");
    // 旧 socket 上迟到 message/close 一律忽略。
    old.serverMessage({ t: "history", entries: [{ kind: "user", text: "ghost" }], reset: true });
    old.emit("close", { code: 1006 });
    expect(c.getSnapshot().history.some((e) => e.kind === "user" && e.text === "ghost")).toBe(false);
    expect(c.getSnapshot().connection).toBe("authenticating");
  });
});

describe("transport/client · 回前台判死（onForegroundResume，策略面）", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const guarded = (stallMs = 50): { c: WudaoClient; f: ReturnType<typeof makeFactory> } => {
    const f = makeFactory();
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: f.factory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: stallMs });
    drive(c, f);
    return { c, f };
  };

  it("A 帧流停摆 → 优雅窗后主动断开走重连", () => {
    const { c, f } = guarded();
    vi.advanceTimersByTime(60_000); // 挂起 60s > stallMs 50
    c.onForegroundResume();
    vi.advanceTimersByTime(6);
    expect(f.sockets[0]!.closedWith?.code).toBe(4000);
    expect(c.getSnapshot().connection).toBe("reconnecting");
  });

  it("C 0.5.67 报障（半开 socket 的 close 事件永不投递——WKWebView 病理）：kill 后不等事件、直接换代重连", () => {
    // 病理：ws.close() 发起关闭握手，但对端已死——close 事件永不投递。
    // 假 socket 特制：close() 只记参数、不 emit close（复刻挂起 webview 复原
    // 后半开连接的真实行为）。判死成功后客户端必须立即换到新 socket 重连，
    // 不能停在 connected 假象里（用户一切 op 进黑洞 = 「provider 切换不过
    // 去」的真身）。
    const f = makeFactory();
    // 特制工厂：覆盖 close 为静默版
    const silentFactory = (url: string): WebSocketLike => {
      const ws = f.factory(url);
      const silent = ws as unknown as { close: (c?: number, r?: string) => void };
      silent.close = (c?: number, r?: string) => {
        (ws as unknown as { readyState: number }).readyState = 3;
        (ws as unknown as { closedWith: unknown }).closedWith = { code: c, reason: r };
        // 不投递 close 事件——病理核心
      };
      return ws;
    };
    const c = new WudaoClient({ url: "ws://x", token: "t", wsFactory: silentFactory, backoff: () => 10, resumeGraceMs: 5, resumeStallMs: 50 });
    drive(c, { sockets: f.sockets } as ReturnType<typeof makeFactory>);
    vi.advanceTimersByTime(60_000);
    c.onForegroundResume();
    vi.advanceTimersByTime(6);
    expect(f.sockets[0]!.closedWith?.code).toBe(4000); // 判死已 close（静默）
    // 修复后：不等 close 事件，直接换代——backoff(10ms) 走完即起新 socket
    vi.advanceTimersByTime(20);
    expect(f.sockets.length).toBeGreaterThanOrEqual(2);
    expect(["reconnecting", "authenticating", "connected"]).toContain(c.getSnapshot().connection);
    // 迟到的真 close 事件（若哪天投递了）不得干扰换代后的活连接
    const late = f.sockets[0] as FakeWS;
    late.handlers.get("close")?.({ code: 4000, reason: "late" });
    expect(["reconnecting", "authenticating", "connected"]).toContain(c.getSnapshot().connection);
  });

  it("B 短失活但半开：探测无回帧 → 断开；有回帧 → 不动", () => {
    const { c, f } = guarded(60_000);
    vi.advanceTimersByTime(10_000); // < stallMs 60s：A 不触发
    c.onForegroundResume();
    vi.advanceTimersByTime(6); // 优雅窗过 → 探测发出
    const probe = f.sockets[0]!.sent.find((s) => s.includes('"sessions"'));
    expect(probe).toBeDefined();
    vi.advanceTimersByTime(2_500); // 探测窗内零回帧
    expect(f.sockets[0]!.closedWith?.code).toBe(4000);

    // 对照：探测期内有帧回来 = 活连接，不断。
    const { c: c2, f: f2 } = guarded(60_000);
    vi.advanceTimersByTime(10_000);
    c2.onForegroundResume();
    vi.advanceTimersByTime(6);
    vi.advanceTimersByTime(1_000);
    (f2.sockets[0] as FakeWS).serverMessage({ t: "state", state: { busy: false } }); // 回帧
    vi.advanceTimersByTime(1_500);
    expect(f2.sockets[0]!.closedWith).toBeNull();
    expect(c2.getSnapshot().connection).toBe("connected");
  });
});
