// A0 传输改形 H2 —— engine/transport/http-sse-client（POST /op 一问一答 +
// GET /events SSE 下行）的假端口注入单测（spec §6.5 engine 层测法：假
// fetch / 假 EventSource 注入 + 定时器缝）。钉住：
//   - SSE 引导（首订 state→history(reset)→state 压轴）与快照合流（含 sid
//     车道路由、gap/result 防御性忽略、event/probe 直通）；
//   - POST /op 信封形状（{id,op,cid}——无 t 字段）与 200/400/403 分派；
//     公共面逐面同形于 WudaoClient（类型级钉件）；
//   - op 重试：网络失败 retryable mutation 保 promise、原 id+cid 原载荷
//     重发、netError 面（置位/清零）、超时（AbortController 掐线）、重试帽；
//     只读 op 失败即拒；
//   - SSE 状态机：原生重连计数（drop→reconnecting→open 复位）、gave-up
//     帽 + 手动 reconnect()、致命关闭→auth-failed、连接代守卫；
//   - 重臂（onForegroundResume）：OPEN 零动作、CONNECTING/gave-up →
//     close()+重建；离线 setMode 乐观队列。
import { describe, expect, it } from "vitest";
import { HttpSseClient, type HttpSseClientOptions } from "../src/transport/http-sse-client.js";
import { WudaoClient } from "../src/transport/client.js";
import type { FetchLike, FetchResponseLike, EventSourceLike } from "../src/ports/http-transport.js";

// ---------------------------------------------------------------------------
// 假 fetch（上行端口）
// ---------------------------------------------------------------------------

interface FakeFetchCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly signal: AbortSignal | undefined;
}
type Responder = () => Promise<FetchResponseLike>;

interface FetchFixture {
  readonly fetchLike: FetchLike;
  readonly calls: FakeFetchCall[];
  /** 按序消费的应答脚本；耗尽后落 fallback（默认网络失败）。 */
  readonly queue: Responder[];
  setFallback(r: Responder): void;
}

const resJson = (status: number, body: unknown): FetchResponseLike => ({
  ok: status === 200,
  status,
  json: () => Promise.resolve(body),
});
const res403: FetchResponseLike = { ok: false, status: 403, json: () => Promise.reject(new Error("not json")) };
const netFail: Responder = () => Promise.reject(new TypeError("fetch failed"));
const hang: Responder = () => new Promise<FetchResponseLike>(() => { /* 挂起——超时赛跑的对象 */ });

function makeFakeFetch(): FetchFixture {
  const calls: FakeFetchCall[] = [];
  const queue: Responder[] = [];
  let fallback: Responder = netFail;
  const fetchLike: FetchLike = (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body, signal: init.signal });
    return (queue.shift() ?? fallback)();
  };
  return { fetchLike, calls, queue, setFallback: (r) => { fallback = r; } };
}

// ---------------------------------------------------------------------------
// 假 EventSource（下行端口）——复刻 DOM 语义：close() 静默（无 error 事件）；
// drop() = readyState 0（原生自动重连中）+ error；fatal() = readyState 2
// （致命关闭，不再自愈）+ error。
// ---------------------------------------------------------------------------

interface FakeES extends EventSourceLike {
  readonly handlers: Map<string, (e: unknown) => void>;
  closed: boolean;
  emitOpen(): void;
  frame(frame: unknown, seq: number): void;
  drop(): void;
  fatal(): void;
}

interface EsFixture {
  readonly eventSource: (url: string) => EventSourceLike;
  readonly sources: FakeES[];
  readonly urls: string[];
}

function makeEsFactory(): EsFixture {
  const sources: FakeES[] = [];
  const urls: string[] = [];
  const eventSource = (url: string): EventSourceLike => {
    urls.push(url);
    const handlers = new Map<string, (e: unknown) => void>();
    const es = {
      readyState: 0,
      handlers,
      closed: false,
      close: () => { (es as { readyState: number }).readyState = 2; es.closed = true; },
      addEventListener: (t: string, h: (e: unknown) => void) => { handlers.set(t, h); },
      emitOpen: () => { (es as { readyState: number }).readyState = 1; handlers.get("open")?.({}); },
      frame: (frame: unknown, seq: number) => { handlers.get("message")?.({ data: JSON.stringify(frame), lastEventId: String(seq) }); },
      drop: () => { (es as { readyState: number }).readyState = 0; handlers.get("error")?.({}); },
      fatal: () => { (es as { readyState: number }).readyState = 2; handlers.get("error")?.({}); },
    } as unknown as FakeES;
    sources.push(es);
    return es;
  };
  return { eventSource, sources, urls };
}

// ---------------------------------------------------------------------------
// 定时器缝：零延迟立即执行（重试 backoff ()=>0 的驱动）；正延迟（op 超时
// 赛跑）默认挂起不跑——需驱动超时的测试用 captureTimers 手动触发。
// ---------------------------------------------------------------------------

const IMMEDIATE0 = {
  setTimeout: (fn: () => void, ms: number) => { if (ms === 0) fn(); return 0; },
  clearTimeout: () => {},
};

interface CapturedTimer { fn: () => void; ms: number; dead: boolean }
const captureTimers = (): { seam: Pick<HttpSseClientOptions, "setTimeout" | "clearTimeout">; timers: CapturedTimer[]; fireZero(): void; fireTimeout(): void } => {
  const timers: CapturedTimer[] = [];
  return {
    timers,
    seam: {
      setTimeout: (fn: () => void, ms: number) => { const t: CapturedTimer = { fn, ms, dead: false }; timers.push(t); return t; },
      clearTimeout: (h: unknown) => { (h as CapturedTimer).dead = true; },
    },
    // 驱动全部零延迟定时器（重试链），正延迟（超时赛跑）不动。
    fireZero: () => {
      while (timers.length > 0) {
        const t = timers.shift();
        if (t !== undefined && !t.dead && t.ms === 0) t.fn();
      }
    },
    // 触发最早已排的**正延迟**定时器一次（超时赛跑——挂起的 fetch 被掐）。
    fireTimeout: () => {
      const t = timers.find((x) => !x.dead && x.ms > 0);
      if (t !== undefined) { t.dead = true; t.fn(); }
    },
  };
};

// ---------------------------------------------------------------------------
// 装配与全连通路
// ---------------------------------------------------------------------------

const makeClient = (over: Partial<HttpSseClientOptions> = {}): { c: HttpSseClient; f: FetchFixture; s: EsFixture } => {
  const f = makeFakeFetch();
  const s = makeEsFactory();
  const c = new HttpSseClient({
    url: "http://127.0.0.1:8787",
    token: "tok",
    fetch: f.fetchLike,
    eventSource: s.eventSource,
    backoff: () => 0,
    ...IMMEDIATE0,
    ...over,
  });
  return { c, f, s };
};

/** 全连通路：connect → open → 首订引导（state → history(reset) → state 压轴）。 */
const drive = (c: HttpSseClient, s: EsFixture): FakeES => {
  c.connect();
  const es = s.sources[0] as FakeES;
  es.emitOpen();
  es.frame({ t: "state", state: { busy: false, sessionId: "s1" } }, 1);
  es.frame({ t: "history", entries: [], reset: true }, 2);
  es.frame({ t: "state", state: { busy: false, sessionId: "s1" } }, 3);
  expect(c.getSnapshot().connection).toBe("connected");
  return es;
};

/** 微任务冲刷（fetch/ json 的 promise 链落地）。 */
const tick = (): Promise<void> => new Promise((r) => { setTimeout(r, 0); });

/** 断言 promise 挂起中的哨兵（done 在 resolve/reject 任一翻真）。 */
const pend = <T,>(p: Promise<T>): { done: boolean } => {
  const st = { done: false };
  void p.then(() => { st.done = true; }, () => { st.done = true; });
  return st;
};

describe("http-sse-client · SSE 引导与快照合流", () => {
  it("首订引导 state→history(reset)→state 压轴：connected、epoch bump、末帧 state 生效", () => {
    const { c, s } = makeClient();
    c.connect();
    expect(c.getSnapshot().connection).toBe("connecting");
    const es = s.sources[0] as FakeES;
    es.frame({ t: "state", state: { busy: true, sessionId: "s1" } }, 1);
    expect(c.getSnapshot().connection).toBe("connecting"); // 帧 open 前不合流（代未开）
    es.emitOpen();
    expect(c.getSnapshot().connection).toBe("connected");
    es.frame({ t: "state", state: { busy: true, sessionId: "s1" } }, 1);
    es.frame({ t: "history", entries: [{ kind: "user", text: "hi" }], reset: true }, 2);
    expect(c.getSnapshot().historyEpoch).toBe(1);
    // 压轴收尾：末帧 id 恒最新——新鲜 state 覆盖引导首帧（busy 翻回 false）。
    es.frame({ t: "state", state: { busy: false, sessionId: "s1" } }, 3);
    expect(c.getSnapshot().status?.busy).toBe(false);
    expect(c.getSnapshot().history).toHaveLength(1);
    // append 帧追加（同车道无 reset）。
    es.frame({ t: "history", entries: [{ kind: "assistant", text: "pong" }] }, 4);
    expect(c.getSnapshot().history).toHaveLength(2);
  });

  it("带 sid 的 history 帧进对应车道（弧 C）；lanes 合并；主车道不被污染", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    es.frame({ t: "state", state: { busy: false, sessionId: "s1" }, lanes: { "L-1": { busy: true, sessionId: "lane-s" } } }, 4);
    es.frame({ t: "history", entries: [{ kind: "user", text: "lane" }], sid: "L-1" }, 5);
    expect(c.getSnapshot().lanes?.["L-1"]?.history).toHaveLength(1);
    expect(c.getSnapshot().lanes?.["L-1"]?.busy).toBe(true);
    expect(c.getSnapshot().history.every((e) => e.kind !== "user" || e.text !== "lane")).toBe(true);
  });

  it("gap 注记帧与 result 帧不进快照不炸（result 永不上 SSE——防御性忽略）", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    const before = c.getSnapshot();
    es.frame({ t: "gap", channel: "event", after: 3, next: 9 }, 9);
    es.frame({ t: "result", id: 1, ok: true }, 10);
    const after = c.getSnapshot();
    expect(after.history).toBe(before.history); // 同引用——零 notify 零合流
    expect(after.historyEpoch).toBe(before.historyEpoch);
  });

  it("event/probe 帧直通订阅（不进快照）；clearView 擦视图并 bump epoch", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    const events: unknown[] = [];
    const probes: unknown[] = [];
    c.onLoopEvent((e) => { events.push(e); });
    c.onProbe((e) => { probes.push(e); });
    es.frame({ t: "event", at: 123, event: { kind: "tool.call" } }, 4);
    es.frame({ t: "probe", event: { cat: "model" } }, 5);
    expect(events).toEqual([{ kind: "tool.call" }]);
    expect(probes).toEqual([{ cat: "model" }]);
    c.clearView();
    expect(c.getSnapshot().history).toEqual([]);
    expect(c.getSnapshot().historyEpoch).toBe(2);
  });
});

describe("http-sse-client · op 面（POST /op 一问一答）", () => {
  it("信封 {id,op,cid}——无 t 字段；200 ok → resolve；cid 为实例常量", async () => {
    const { c, f } = makeClient();
    f.queue.push(() => Promise.resolve(resJson(200, { t: "result", id: 1, ok: [] })));
    await expect(c.sessions()).resolves.toEqual([]);
    const call = f.calls[0] as FakeFetchCall;
    expect(call.url).toBe("http://127.0.0.1:8787/op?t=tok");
    expect(call.method).toBe("POST");
    expect(call.headers["content-type"]).toBe("application/json");
    const env = JSON.parse(call.body) as { id: number; op: unknown; cid: string; t?: unknown };
    expect(env.t).toBeUndefined(); // H1 契约：body 无 t 字段
    expect(env.id).toBe(1);
    expect(env.op).toEqual({ op: "sessions" });
    expect(typeof env.cid).toBe("string"); // ω-3a vault namespace
    expect(env.cid.length).toBeGreaterThan(0);
  });

  it("400 err → reject（err 字符串）；403 → reject forbidden；其他状态即拒", async () => {
    const { c, f } = makeClient();
    f.queue.push(() => Promise.resolve(resJson(400, { t: "result", id: 1, err: "boom" })));
    await expect(c.sessions()).rejects.toThrow("boom");
    f.queue.push(() => Promise.resolve(res403));
    await expect(c.sessions()).rejects.toThrow("forbidden: bad token");
    f.queue.push(() => Promise.resolve(resJson(500, {})));
    await expect(c.sessions()).rejects.toThrow("unexpected op status 500");
  });

  it("公共面钉件（类型级）：HttpSseClient 逐面同形于 WudaoClient 的公共面", () => {
    // keyof 只取公共成员——WudaoClient 的私有状态不进面；HttpSseClient 额外
    // 的 netError 快照扩展（HttpSseSnapshot extends UiSnapshot）是加性面。
    type PublicFace<T> = { [K in keyof T]: T[K] };
    const asWudaoFace: (c: HttpSseClient) => PublicFace<WudaoClient> = (c) => c;
    const { c } = makeClient();
    expect(typeof asWudaoFace(c).submit).toBe("function");
    expect(typeof asWudaoFace(c).onForegroundResume).toBe("function");
  });

  it("op 面抽样：submit/interrupt/settingsStatus/improvementFace 逐面 POST 正形", async () => {
    const { c, f } = makeClient();
    for (let i = 0; i < 4; i += 1) f.queue.push(() => Promise.resolve(resJson(200, { t: "result", id: i + 1, ok: "started" })));
    void c.submit("hi", { plan: true });
    void c.interrupt("L-1");
    void c.settingsStatus();
    void c.improvementFace("list");
    await tick();
    expect(f.calls.map((x) => JSON.parse(x.body).op)).toEqual([
      { op: "submit", text: "hi", plan: true },
      { op: "interrupt", sid: "L-1" },
      { op: "settingsStatus" },
      { op: "improvementFace", action: "list" },
    ]);
  });
});

describe("http-sse-client · 网络失败与重试（op retry + 超时）", () => {
  it("retryable mutation 网络失败：promise 挂起 + netError 面 + 原 id/cid/载荷重发 → 200 resolve、netError 清零", async () => {
    const { c, f } = makeClient({ backoff: () => 0 });
    f.queue.push(netFail);
    // 第二发挂起待答（手控），先钉「失败后挂起 + netError 面」的中间态。
    let release: ((r: FetchResponseLike) => void) | null = null;
    f.queue.push(() => new Promise<FetchResponseLike>((resolve) => { release = resolve; }));
    const p = c.submit("hello");
    const st = pend(p);
    await tick();
    expect(st.done).toBe(false); // ω-3a 语义：失败不吞 promise
    expect(c.getSnapshot().netError).toContain("submit");
    expect(f.calls).toHaveLength(2); // 失败即按 backoff 重发（立即缝）
    // 原 id+cid+载荷逐字节同形（服务端 vault 防重放的客户端侧配合）。
    expect(f.calls[1]).toBeDefined();
    expect(f.calls[1]!.body).toBe(f.calls[0]!.body);
    expect(release).not.toBeNull();
    release!(resJson(200, { t: "result", id: 1, ok: "started" }));
    await expect(p).resolves.toBe("started");
    expect(c.getSnapshot().netError).toBeNull(); // 往返成功即清
  });

  it("只读 op 网络失败：立即 reject（不重试）", async () => {
    const { c, f } = makeClient({ backoff: () => 0 });
    f.queue.push(netFail);
    await expect(c.sessions()).rejects.toThrow("fetch failed");
    await tick();
    expect(f.calls).toHaveLength(1);
  });

  it("超时赛跑：fetch 挂起 → opTimeoutMs 后 abort 掐线；read 即拒、mutation 转重试", async () => {
    const t = captureTimers();
    const { c, f } = makeClient({ opTimeoutMs: 5_000, ...t.seam });
    f.queue.push(hang); // read：挂起
    const readP = c.sessions();
    expect(t.timers[0]?.ms).toBe(5_000);
    t.fireTimeout();
    expect((f.calls[0] as FakeFetchCall).signal?.aborted).toBe(true); // AbortController 掐线
    await expect(readP).rejects.toThrow("op timeout after 5000ms");
    // mutation：超时 → 网络失败路径 → 重试（原 id+cid）。
    f.queue.push(hang, () => Promise.resolve(resJson(200, { t: "result", id: 2, ok: true })));
    const p = c.setMode("ask", "L-1"); // 带 sid 的车道档位不走乐观队列，直发
    t.fireTimeout(); // 第一发超时 → 排 0ms 重试
    t.fireZero(); // 重试发出 → 200 应答在微任务落定
    await expect(p).resolves.toBe(true);
    expect(JSON.parse((f.calls[2] as FakeFetchCall).body).id).toBe(JSON.parse((f.calls[1] as FakeFetchCall).body).id);
    expect(c.getSnapshot().netError).toBeNull();
  });

  it("重试帽：连续网络失败 max+1 发后终拒（有界，不黑洞）", async () => {
    const { c, f } = makeClient({ backoff: () => 0, maxReconnectAttempts: 2 });
    const p = c.submit("x");
    await expect(p).rejects.toThrow("gave up after 2 retries");
    expect(f.calls).toHaveLength(3); // 首发 + 2 重试
  });

  it("close()：挂起中的重试全清、pending 全拒", async () => {
    const { c, f } = makeClient({ backoff: () => 0 });
    f.queue.push(netFail);
    f.queue.push(hang); // 重发后挂起（重试在飞）
    const p = c.submit("x");
    await tick();
    expect(f.calls).toHaveLength(2);
    c.close();
    await expect(p).rejects.toThrow("client closed");
  });
});

describe("http-sse-client · SSE 状态机（原生重连/gave-up/终态）", () => {
  it("drop（CONNECTING 错误）→ reconnecting 计数；原生重连 open 复位、帧续流", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    es.drop();
    const snap = c.getSnapshot();
    expect(snap.connection).toBe("reconnecting");
    expect(snap.reconnectAttempt).toBe(1);
    expect(snap.lastClose).toEqual({ code: 0, reason: "connection lost" });
    // 同代 EventSource 原生重连成功（浏览器自动带 Last-Event-ID）。
    es.emitOpen();
    expect(c.getSnapshot().connection).toBe("connected");
    expect(c.getSnapshot().reconnectAttempt).toBe(0);
    es.frame({ t: "history", entries: [{ kind: "user", text: "after" }] }, 6);
    expect(c.getSnapshot().history.some((e) => e.kind === "user" && e.text === "after")).toBe(true);
  });

  it("错误帽 → gave-up + 关流；手动 reconnect() 复位重拨", () => {
    const { c, s } = makeClient({ maxReconnectAttempts: 2 });
    const es = drive(c, s);
    es.drop();
    es.drop();
    expect(c.getSnapshot().connection).toBe("gave-up");
    expect(es.closed).toBe(true);
    expect(s.sources).toHaveLength(1); // gave-up 后不再拨
    es.drop(); // 死流上的迟到 error 不再触发
    expect(c.getSnapshot().connection).toBe("gave-up");
    c.reconnect();
    expect(s.sources).toHaveLength(2);
    expect(c.getSnapshot().connection).toBe("connecting");
    (s.sources[1] as FakeES).emitOpen();
    expect(c.getSnapshot().connection).toBe("connected");
  });

  it("致命关闭（CLOSED）→ auth-failed 终态（拒订≈token 失效——对齐 WS 4401 UX）", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    es.fatal();
    const snap = c.getSnapshot();
    expect(snap.connection).toBe("auth-failed");
    expect(snap.lastClose?.reason).toContain("fatal");
  });

  it("连接代守卫：被换代旧流的迟到帧不并流、不触发状态机", () => {
    const { c, s } = makeClient();
    const old = drive(c, s);
    old.drop(); // → reconnecting
    c.reconnect(); // 换代重拨
    const fresh = s.sources[1] as FakeES;
    fresh.emitOpen();
    // 旧流上的迟到 open/message/fatal 一律不并流。
    old.emitOpen();
    old.frame({ t: "history", entries: [{ kind: "user", text: "ghost" }], reset: true }, 7);
    old.fatal();
    expect(c.getSnapshot().history.some((e) => e.kind === "user" && e.text === "ghost")).toBe(false);
    expect(c.getSnapshot().connection).toBe("connected");
  });

  it("H2 审查 M1：gave-up 期间 POST 成功 → 一次性重臂 SSE（auth-failed 不复活）", async () => {
    const { c, f, s } = makeClient({ maxReconnectAttempts: 2 });
    drive(c, s);
    const es = s.sources[0] as FakeES;
    es.drop();
    es.drop();
    expect(c.getSnapshot().connection).toBe("gave-up");
    expect(s.sources).toHaveLength(1); // gave-up 后不再拨
    // 期间发的 op：POST 照常 200（两条通道独立）——HTTP 往返成功即重臂。
    f.queue.push(() => Promise.resolve(resJson(200, { t: "result", id: 1, ok: [] })));
    await expect(c.sessions()).resolves.toEqual([]);
    expect(c.getSnapshot().connection).toBe("connecting"); // 重臂换代重拨
    expect(s.sources).toHaveLength(2);
    // 一次性：重臂后 connection 离开 gave-up，后续 op 成功不再重拨。
    f.queue.push(() => Promise.resolve(resJson(200, { t: "result", id: 2, ok: [] })));
    await expect(c.sessions()).resolves.toEqual([]);
    expect(s.sources).toHaveLength(2);
    (s.sources[1] as FakeES).emitOpen();
    expect(c.getSnapshot().connection).toBe("connected");
  });

  it("H2 审查 M1 反面：gave-up 期间 403 / 协议外状态不重臂（token 失效不复活）", async () => {
    const { c, f, s } = makeClient({ maxReconnectAttempts: 2 });
    drive(c, s);
    const es = s.sources[0] as FakeES;
    es.drop();
    es.drop();
    expect(c.getSnapshot().connection).toBe("gave-up");
    f.queue.push(() => Promise.resolve(res403));
    await expect(c.sessions()).rejects.toThrow("forbidden");
    f.queue.push(() => Promise.resolve(resJson(500, {})));
    await expect(c.sessions()).rejects.toThrow("unexpected op status 500");
    expect(s.sources).toHaveLength(1); // 未重拨
    expect(c.getSnapshot().connection).toBe("gave-up");
  });
});

describe("http-sse-client · 重臂（onForegroundResume）与离线队列", () => {
  it("OPEN → 零动作（活连接不碰——原生注活自管）", () => {
    const { c, s } = makeClient();
    drive(c, s);
    c.onForegroundResume();
    expect(s.sources).toHaveLength(1);
    expect(c.getSnapshot().connection).toBe("connected");
  });

  it("CONNECTING（挂起后原生重连卡死）→ close()+重建（重臂不判死）", () => {
    const { c, s } = makeClient();
    const es = drive(c, s);
    es.drop();
    expect(c.getSnapshot().connection).toBe("reconnecting");
    c.onForegroundResume();
    expect(es.closed).toBe(true);
    expect(s.sources).toHaveLength(2);
    expect(c.getSnapshot().connection).toBe("connecting");
    expect(c.getSnapshot().reconnectAttempt).toBe(0);
  });

  it("gave-up → 重臂复活；close() 后重臂零动作", () => {
    const { c, s } = makeClient({ maxReconnectAttempts: 1 });
    const es = drive(c, s);
    es.drop();
    expect(c.getSnapshot().connection).toBe("gave-up");
    c.onForegroundResume();
    expect(s.sources).toHaveLength(2);
    expect(c.getSnapshot().connection).toBe("connecting");
    // 用户显式关闭后：重臂是 no-op。
    const before = s.sources.length;
    c.close();
    c.onForegroundResume();
    expect(s.sources).toHaveLength(before);
    expect(c.getSnapshot().connection).toBe("closed");
  });

  it("离线 setMode 乐观排队；SSE open 后 flush 一发 POST", async () => {
    const { c, f, s } = makeClient();
    await expect(c.setMode("plan")).resolves.toBe(true); // 未连接 → 乐观
    expect(f.calls).toHaveLength(0);
    f.queue.push(() => Promise.resolve(resJson(200, { t: "result", id: 1, ok: true })));
    drive(c, s);
    await tick();
    expect(f.calls).toHaveLength(1);
    expect(JSON.parse((f.calls[0] as FakeFetchCall).body).op).toEqual({ op: "setMode", mode: "plan" });
  });

  it("SSE 订阅 URL：${url}/events?t=<token>", () => {
    const { c, s } = makeClient();
    c.connect();
    expect(s.urls[0]).toBe("http://127.0.0.1:8787/events?t=tok");
  });
});
