// @wudao-org/server tests — A0 传输改形 H1（spec 2026-12-06-transport-http-sse.md
// §2.1）：POST /op 一问一答 + GET /events SSE 下行，node fetch 驱动。钉：
// query token 鉴权（403）、信封/回执形状（200/400）、幂等 vault 对 HTTP 生效
// （重试缓存 / conflict / 在飞 JOIN）、SSE 首订全量、多订阅者共存（A1：顶掉退役）、15s `: ping`
// 注活、Last-Event-ID 分类补发（state 只补最新 / history 缺口补发与溢出降级
// reset / event 补发与溢出注 gap）、result 永不上 SSE、WS 逃生阀零扰动旁证。
import { describe, it, expect, afterEach } from "vitest";
import WebSocket from "ws";
import { createUiServer, type UiDriverPort, type UiServer, type LaneDriverPort } from "../src/index.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const servers: UiServer[] = [];
const closers: (() => void)[] = [];
afterEach(async () => {
  for (const c of closers.splice(0)) c();
  for (const s of servers.splice(0)) await s.close();
});

/** A manually-driven driver port: the test emits status/history/event frames on
 *  demand and controls the async resume op's settlement (the vault join test).
 *  Status carries a monotonic `n` so consecutive state frames are
 *  distinguishable on the wire (state-replay correctness pin). */
function manualDriver(): UiDriverPort & {
  readonly requests: string[];
  resumeCount(): number;
  settleResume(): void;
  emitStatus(): number;
  emitHistory(entries: unknown[]): void;
  emitEvent(event: unknown): void;
} {
  let n = 0;
  let status: Record<string, unknown> = { live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "default", n: 0 };
  const history: unknown[] = [];
  const statusCbs = new Set<() => void>();
  const historyCbs = new Set<(entries: readonly unknown[], reset: boolean) => void>();
  const eventCbs = new Set<(event: unknown) => void>();
  const requests: string[] = [];
  let resumes = 0;
  let settle = (): void => {};
  const base: UiDriverPort = {
    subscribe: (cb) => (statusCbs.add(cb), () => statusCbs.delete(cb)),
    getStatus: () => status,
    getHistory: () => history,
    onHistory: (cb) => (historyCbs.add(cb), () => historyCbs.delete(cb)),
    onLoopEvent: (cb) => (eventCbs.add(cb), () => eventCbs.delete(cb)),
    submit: (text: string) => { requests.push(text); return "started"; },
    interrupt: () => {},
    setMode: () => {},
    answerPermission: () => false,
    listSlashCommands: () => [],
    sessions: async () => [],
    resume: () => {
      resumes += 1;
      return new Promise<{ ok: boolean }>((resolve) => { settle = () => resolve({ ok: true }); });
    },
    rewind: async () => "rewound",
  };
  return {
    ...base,
    requests,
    resumeCount: () => resumes,
    settleResume: () => settle(),
    emitStatus: () => {
      n += 1;
      status = { ...status, n };
      for (const cb of [...statusCbs]) cb();
      return n;
    },
    emitHistory: (entries) => {
      history.push(...entries);
      for (const cb of [...historyCbs]) cb(entries, false);
    },
    emitEvent: (event) => { for (const cb of [...eventCbs]) cb(event); },
  };
}

/** One SSE subscription driven by node fetch: parses the chunk stream into
 *  {id, frame} events and `: ping` comment lines. close() aborts; done()
 *  resolves when the stream terminates (abort, server destroy, or EOF). */
class SseStream {
  readonly events: { id: number | null; frame: Record<string, unknown> }[] = [];
  readonly comments: string[] = [];
  /** Raw SSE blocks in arrival order (the `retry:` head block included). */
  readonly blocks: string[] = [];
  /** The `retry:` field value (EventSource reconnect backoff, ms). */
  retry: string | null = null;
  ended = false;
  status = 0;
  contentType = "";
  private readonly ctrl = new AbortController();
  private readonly ready: Promise<void>;
  constructor(port: number, token: string, lastEventId?: number) {
    this.ready = (async () => {
      const res = await fetch(`http://127.0.0.1:${port}/events?t=${encodeURIComponent(token)}`, {
        headers: lastEventId === undefined ? {} : { "last-event-id": String(lastEventId) },
        signal: this.ctrl.signal,
      });
      this.status = res.status;
      this.contentType = res.headers.get("content-type") ?? "";
      if (res.body === null) return;
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let idx = buf.indexOf("\n\n");
          while (idx !== -1) {
            this.consume(buf.slice(0, idx));
            buf = buf.slice(idx + 2);
            idx = buf.indexOf("\n\n");
          }
        }
      } catch { /* aborted (client) or destroyed (server) — both end the stream */ }
      this.ended = true;
    })().catch(() => { this.ended = true; });
  }
  private consume(block: string): void {
    this.blocks.push(block);
    let id: number | null = null;
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("id:")) id = Number(line.slice(3).trim());
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else if (line.startsWith("retry:")) this.retry = line.slice(6).trim();
      else if (line.startsWith(":")) this.comments.push(line.slice(1).trim());
    }
    if (data.length > 0) this.events.push({ id, frame: JSON.parse(data.join("\n")) as Record<string, unknown> });
  }
  get lastEventId(): number | null {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const id = this.events[i]!.id;
      if (id !== null) return id;
    }
    return null;
  }
  frames(t: string): Record<string, unknown>[] {
    return this.events.filter((e) => e.frame.t === t).map((e) => e.frame);
  }
  close(): void { this.ctrl.abort(); }
  async done(): Promise<void> { await this.ready; }
}

type OpResult = { status: number; body: Record<string, unknown> | null; text: string };

async function postOp(port: number, query: string, env: unknown): Promise<OpResult> {
  const res = await fetch(`http://127.0.0.1:${port}/op${query}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof env === "string" ? env : JSON.stringify(env),
  });
  const text = await res.text();
  let body: Record<string, unknown> | null = null;
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* non-JSON body stays null */ }
  return { status: res.status, body, text };
}

describe("POST /op — 鉴权与信封", () => {
  it("token 不符/缺失 → 403；非 POST → 405", async () => {
    const server = await createUiServer({ driver: manualDriver(), token: "t" });
    servers.push(server);
    const bad = await postOp(server.port, "?t=wrong", { id: 1, op: { op: "interrupt" } });
    expect(bad.status).toBe(403);
    const none = await postOp(server.port, "", { id: 1, op: { op: "interrupt" } });
    expect(none.status).toBe(403);
    const wrongMethod = await fetch(`http://127.0.0.1:${server.port}/op?t=t`, { method: "GET" });
    expect(wrongMethod.status).toBe(405);
    await wrongMethod.text();
  });

  it("submit 全链绿（brief 验收形）：200 + result 帧 JSON，id 回显，driver 收到文本", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const r = await postOp(server.port, "?t=t", { id: 41, cid: "c1", op: { op: "submit", text: "/provider x y" } });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ t: "result", id: 41, ok: "started" });
    expect(driver.requests).toEqual(["/provider x y"]);
  });

  it("malformed 面全 400：非 JSON body / 非对象 op / 未知 op / 形状门", async () => {
    const server = await createUiServer({ driver: manualDriver(), token: "t" });
    servers.push(server);
    const bad = await postOp(server.port, "?t=t", "not json{");
    expect(bad.status).toBe(400);
    expect(bad.body?.err).toContain("malformed JSON body");
    // 审查 C1：合法 JSON 但 null 的 body——修复前是 env.op 的 TypeError →
    // uncaughtException → 宿主进程死（实测 exit 42），修复后干净 400。
    const nullBody = await postOp(server.port, "?t=t", "null");
    expect(nullBody.status).toBe(400);
    expect(nullBody.body?.err).toContain("malformed op envelope");
    // 数字/字符串 body 同门（不崩、不进 dispatchOp）。
    const numBody = await postOp(server.port, "?t=t", "42");
    expect(numBody.status).toBe(400);
    expect(numBody.body?.err).toContain("malformed op envelope");
    const noOp = await postOp(server.port, "?t=t", { id: 1, op: 42 });
    expect(noOp.status).toBe(400);
    expect(noOp.body?.err).toBe("malformed op");
    const unknown = await postOp(server.port, "?t=t", { id: 2, op: { op: "no-such-op" } });
    expect(unknown.status).toBe(400);
    expect(unknown.body?.err).toContain("unknown op");
    const shape = await postOp(server.port, "?t=t", { id: 3, op: { op: "submit" } });
    expect(shape.status).toBe(400);
    expect(shape.body?.err).toContain("text");
  });
});

describe("POST /op — 幂等 vault（cid+id+digest，与 WS 同表）", () => {
  it("同信封重试 → 缓存回放（同果 200），driver 恰执行一次；同 id 异载 → conflict", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const env = { id: 7, cid: "c1", op: { op: "submit", text: "hello" } };
    const r1 = await postOp(server.port, "?t=t", env);
    const r2 = await postOp(server.port, "?t=t", env);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual(r1.body);
    expect(driver.requests).toEqual(["hello"]); // 恰一次——重试走缓存
    const conflict = await postOp(server.port, "?t=t", { id: 7, cid: "c1", op: { op: "submit", text: "DIFFERENT" } });
    expect(conflict.status).toBe(400);
    expect(conflict.body?.err).toContain("conflict");
  });

  it("在飞重试 JOIN：resume 挂起中重试，两个响应同果，driver 恰一次", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const env = { id: 9, cid: "c1", op: { op: "resume", id: "s1" } };
    const p1 = postOp(server.port, "?t=t", env);
    await wait(30); // 第一个请求已入 vault 挂起
    const p2 = postOp(server.port, "?t=t", env);
    await wait(50);
    driver.settleResume();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.body).toEqual(r1.body);
    expect(driver.resumeCount()).toBe(1);
  });
});

describe("GET /events — 鉴权、首订全量与注活", () => {
  it("token 不符 → 403", async () => {
    const server = await createUiServer({ driver: manualDriver(), token: "t" });
    servers.push(server);
    const res = await fetch(`http://127.0.0.1:${server.port}/events?t=wrong`);
    expect(res.status).toBe(403);
    await res.text();
  });

  it("首订全量：state → history reset（WS auth 序列的 SSE 孪生）；content-type、id 单调递增", async () => {
    const driver = manualDriver();
    driver.emitHistory([{ kind: "user", text: "seed" }]);
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const sse = new SseStream(server.port, "t");
    closers.push(() => sse.close());
    await until(() => sse.events.length >= 2, "bootstrap frames");
    expect(sse.status).toBe(200);
    expect(sse.contentType).toContain("text/event-stream");
    expect(sse.events[0]?.frame.t).toBe("state");
    expect(sse.events[1]?.frame.t).toBe("history");
    expect(sse.events[1]?.frame.reset).toBe(true);
    const texts = (sse.events[1]?.frame.entries as { text?: string }[] | undefined)?.map((e) => e.text);
    expect(texts).toEqual(["seed"]);
    const ids = sse.events.map((e) => e.id as number);
    for (let i = 1; i < ids.length; i++) expect(ids[i]!).toBeGreaterThan(ids[i - 1]!);
  });

  it("直播：history/event emit 推到订阅者，result 永不上 SSE（HTTP 与 WS 双面）", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const sse = new SseStream(server.port, "t");
    closers.push(() => sse.close());
    await until(() => sse.events.some((e) => e.frame.t === "history"), "bootstrap");

    // HTTP op 的 result 走 HTTP 响应，不上 SSE。
    const r = await postOp(server.port, "?t=t", { id: 1, op: { op: "listSlashCommands" } });
    expect(r.status).toBe(200);
    // WS op 的 result 走 WS 帧，不上 SSE。
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    closers.push(() => ws.close());
    await new Promise<void>((resolve) => ws.once("open", resolve));
    ws.send(JSON.stringify({ t: "auth", token: "t" }));
    await until(() => sse.events.some((e) => e.frame.t === "history" && e.frame.reset === true), "ws auth replay");
    const sseCountBefore = sse.events.length;
    ws.send(JSON.stringify({ t: "op", id: 11, op: { op: "interrupt" } }));
    await wait(80);
    expect(sse.events.length).toBe(sseCountBefore); // WS auth 重放与 WS result 都不漏进 SSE

    driver.emitHistory([{ kind: "assistant", text: "LIVE" }]);
    driver.emitEvent({ type: "model_call_started" });
    await until(() => sse.frames("history").some((f) => f.reset !== true), "live history on sse");
    await until(() => sse.frames("event").length === 1, "live event on sse");
    expect(sse.frames("result")).toEqual([]);
  });

  // A1 多订阅者（2026-12-20 用户裁定）钉随迁：A0 单槽顶掉语义退役——新
  // GET /events 只是加入订阅者集，旧流照常收帧（multi-subscriber.test.ts
  // 的 (a) 是完整双订阅钉；此处保留对照钉防顶掉回潮）。
  it("多订阅者共存：新 GET /events 不终结旧流，两流都继续收帧", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const first = new SseStream(server.port, "t");
    await until(() => first.events.some((e) => e.frame.t === "history"), "first bootstrap");
    const second = new SseStream(server.port, "t");
    closers.push(() => second.close());
    await until(() => second.events.some((e) => e.frame.t === "history"), "second bootstrap");
    await wait(150);
    if (first.ended) throw new Error("A1 regression: the first stream was terminated by the second subscribe");
    driver.emitHistory([{ kind: "user", text: "after-replace" }]);
    await until(() => first.frames("history").some((f) => f.reset !== true), "first keeps receiving");
    await until(() => second.frames("history").some((f) => f.reset !== true), "second keeps receiving");
  });

  it("注活：sse.pingMs 短置 → 周期 `: ping` 注释行（EventSource 零感知）", async () => {
    const server = await createUiServer({ driver: manualDriver(), token: "t", sse: { pingMs: 40 } });
    servers.push(server);
    const sse = new SseStream(server.port, "t");
    closers.push(() => sse.close());
    await until(() => sse.comments.length >= 2, "pings", 2000);
    expect(sse.comments.every((c) => c === "ping")).toBe(true);
  });
});

describe("GET /events — Last-Event-ID 分类补发", () => {
  it("state 只补最新（陈旧快照不回放）+ history/event 缺口按原序原 seq 补发 + 收尾帧 id 恒最高", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    await until(() => c1.events.some((e) => e.frame.t === "history"), "c1 bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50); // 服务侧 close 清扫落定
    // 断线窗口：3 帧陈旧 state + 2 批 history + 2 个 event。
    driver.emitStatus();
    driver.emitStatus();
    driver.emitStatus();
    driver.emitHistory([{ kind: "user", text: "m1" }]);
    driver.emitHistory([{ kind: "assistant", text: "m2" }]);
    driver.emitEvent({ type: "e1" });
    driver.emitEvent({ type: "e2" });
    await wait(50);

    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("state").length === 1 && c2.frames("event").length === 2, "c2 replay");
    // state 恰一帧，且是最新的 n=3（窗口内 n=1/2 的陈旧快照不回放——UI 不倒退）。
    const states = c2.frames("state");
    expect(states.length).toBe(1);
    expect((states[0]!.state as { n?: number }).n).toBe(3);
    // history 缺口两批原序补发。
    const hists = c2.frames("history");
    expect(hists.map((h) => (h.entries as { text?: string }[]).map((e) => e.text))).toEqual([["m1"], ["m2"]]);
    // 补发帧带原 seq（全部 > lastId，升序）。
    const replayIds = c2.events.filter((e) => e.frame.t !== "state").map((e) => e.id as number);
    expect(replayIds.length).toBeGreaterThan(0);
    for (const id of replayIds) expect(id).toBeGreaterThan(lastId);
    for (let i = 1; i < replayIds.length; i++) expect(replayIds[i]!).toBeGreaterThan(replayIds[i - 1]!);
    // 收尾帧（新鲜 state 压轴）的 id 恒最高——lastEventId 永不回退。
    const ids = c2.events.map((e) => e.id as number);
    expect(ids[ids.length - 1]).toBe(Math.max(...ids));
  });

  it("history 溢出（缺口 > 环形窗口）→ 降级 reset:true 全量重放（historyEpoch 裁决）", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t", sse: { ringCapacity: 4 } });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    await until(() => c1.events.some((e) => e.frame.t === "history"), "c1 bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    // 6 批 history > 容量 4：最旧 2 批被逐出——缺口不可完整恢复。
    for (let i = 1; i <= 6; i++) driver.emitHistory([{ kind: "user", text: `b${i}` }]);
    await wait(50);

    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("history").length === 1, "degraded replay");
    const hists = c2.frames("history");
    expect(hists.length).toBe(1); // 恰一帧——降级重放，不是缺口补发
    expect(hists[0]!.reset).toBe(true);
    expect((hists[0]!.entries as { text?: string }[]).map((e) => e.text)).toEqual(["b1", "b2", "b3", "b4", "b5", "b6"]);
  });

  it("event 溢出 → 丢弃被逐出段并注 gap 帧，窗口内存留段照补", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t", sse: { ringCapacity: 4 } });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    await until(() => c1.events.some((e) => e.frame.t === "history"), "c1 bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    for (let i = 1; i <= 6; i++) driver.emitEvent({ type: `e${i}` });
    await wait(50);

    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("gap").length === 1, "gap note");
    const gap = c2.frames("gap")[0]!;
    expect(gap.channel).toBe("event");
    expect(gap.after).toBe(lastId);
    expect(typeof gap.next).toBe("number"); // 首个存留事件的 seq——被丢段的右界
    // 存留段照补（环形容量 4 内的 e3..e6）。
    const events = c2.frames("event");
    expect(events.map((e) => (e.event as { type?: string }).type)).toEqual(["e3", "e4", "e5", "e6"]);
    // history 无缺口（窗口内没有 history 帧）——不降级、不补发。
    expect(c2.frames("history")).toEqual([]);
  });

  it("副车道帧带 sid 上 SSE；重连按车道补发", async () => {
    const side = manualDriver();
    const sideBase: LaneDriverPort = {
      subscribe: side.subscribe,
      getStatus: side.getStatus,
      getHistory: side.getHistory,
      onHistory: side.onHistory,
      submit: side.submit,
      interrupt: side.interrupt,
      resume: side.resume,
      setMode: side.setMode,
      answerPermission: side.answerPermission,
    };
    const driver = manualDriver();
    const server = await createUiServer({
      driver,
      token: "t",
      laneDrivers: new Map([["s1", sideBase]]),
    });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    await until(() => c1.frames("history").some((f) => f.sid === "s1"), "side lane bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    side.emitHistory([{ kind: "user", text: "side-m1" }]);
    await wait(50);

    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("history").length === 1, "side replay");
    const hists = c2.frames("history");
    expect(hists[0]!.sid).toBe("s1");
    expect(hists[0]!.reset).toBeUndefined(); // 追加形原样补发，不是降级重放
    expect((hists[0]!.entries as { text?: string }[]).map((e) => e.text)).toEqual(["side-m1"]);
  });

  it("审查 M1：跨车道缺口按全局 seq 升序交织补发（分组写会滞留低 seq 副车道帧）", async () => {
    const side = manualDriver();
    const sideBase: LaneDriverPort = {
      subscribe: side.subscribe,
      getStatus: side.getStatus,
      getHistory: side.getHistory,
      onHistory: side.onHistory,
      submit: side.submit,
      interrupt: side.interrupt,
      resume: side.resume,
      setMode: side.setMode,
      answerPermission: side.answerPermission,
    };
    const driver = manualDriver();
    const server = await createUiServer({
      driver,
      token: "t",
      laneDrivers: new Map([["s1", sideBase]]),
    });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    await until(() => c1.frames("history").some((f) => f.sid === "s1"), "side lane bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    // 交织断线窗口：main(m1) → side(s1) → main(m2)——全局 seq 交错。
    driver.emitHistory([{ kind: "user", text: "m1" }]);
    side.emitHistory([{ kind: "user", text: "side-x" }]);
    driver.emitHistory([{ kind: "user", text: "m2" }]);
    await wait(50);

    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("history").length === 3, "interleaved replay");
    // 补发序 = 全局 seq 序（m1 → side-x → m2），不是按车道分组（m1,m2,side-x）
    // ——分组写会让 side-x（低 seq）滞留在 m2（高 seq）之后，引导中段断连
    // 即永久丢帧。
    const order = c2.frames("history").map((f) => `${f.sid === undefined ? "main" : f.sid}:${(f.entries as { text?: string }[])[0]!.text}`);
    expect(order).toEqual(["main:m1", "s1:side-x", "main:m2"]);
    // 帧序 id 全程升序（升序不变量——中段断连零滞留的机械保证）。
    const ids = c2.events.map((e) => e.id as number);
    for (let i = 1; i < ids.length; i++) expect(ids[i]!).toBeGreaterThan(ids[i - 1]!);
  });
});

describe("真机 0.5.69 放大缺陷（补发环吞全量 reset）", () => {
  const bigEntries = (n: number): unknown[] =>
    Array.from({ length: n }, (_, i) => ({ kind: "user", text: `m${i}-${"x".repeat(200)}` }));

  it("流首行含 retry: 2000（EventSource 重连退避，防热重连循环）", async () => {
    const server = await createUiServer({ driver: manualDriver(), token: "t" });
    servers.push(server);
    const sse = new SseStream(server.port, "t");
    closers.push(() => sse.close());
    await until(() => sse.blocks.length >= 1, "first block");
    expect(sse.retry).toBe("2000");
    expect(sse.blocks[0]!.startsWith("retry:")).toBe(true);
  });

  it("首订全量历史不进补发环：环内无该 reset 帧、环字节为 0", async () => {
    const driver = manualDriver();
    driver.emitHistory(bigEntries(200));
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    closers.push(() => c1.close());
    await until(() => c1.frames("history").some((f) => f.reset === true), "bootstrap");
    // 首订确实拿到全量（客户端需要它——一次性私有投递）。
    expect((c1.frames("history")[0]!.entries as unknown[]).length).toBe(200);
    // 白盒：环里没有这份全量（reset 进环即放大源）。
    const diag = server.sseDiagnostics();
    expect(diag.ringEntries).toBeLessThanOrEqual(2048);
    expect(diag.resetEntries).toBe(0);
    expect(diag.ringBytes).toBe(0);
    // 重连不回放它（环里没有 → 无从重放）。
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("state").length === 1, "reconnect");
    await wait(80);
    expect(c2.frames("history")).toEqual([]);
  });

  it("降级全量 reset 只给该订阅者（私有写：不广播、不进环）", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t", sse: { ringCapacity: 2 } });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    closers.push(() => c1.close());
    await until(() => c1.frames("history").length >= 1, "bootstrap");
    const lastId = c1.lastEventId as number;
    c1.close();
    await c1.done();
    await wait(50);
    // 增量溢出小环 → 重连降级为全量。
    for (let i = 1; i <= 5; i++) driver.emitHistory([{ kind: "user", text: `h${i}` }]);
    await wait(50);
    const c2 = new SseStream(server.port, "t", lastId);
    closers.push(() => c2.close());
    await until(() => c2.frames("history").length === 1, "degraded reset");
    const h = c2.frames("history")[0]!;
    expect(h.reset).toBe(true);
    expect((h.entries as { text?: string }[]).map((e) => e.text)).toEqual(["h1", "h2", "h3", "h4", "h5"]);
    // 白盒：这份全量不在环里（环只装增量；resetEntries 恒 0）。
    const diag = server.sseDiagnostics();
    expect(diag.resetEntries).toBe(0);
    expect(diag.ringEntries).toBeLessThanOrEqual(2);
    // 后继订阅者收不到它（无人被广播这份全量）。
    const lastId2 = c2.lastEventId as number;
    c2.close();
    await c2.done();
    await wait(50);
    const c3 = new SseStream(server.port, "t", lastId2);
    closers.push(() => c3.close());
    await until(() => c3.frames("state").length === 1, "c3");
    await wait(80);
    expect(c3.frames("history")).toEqual([]);
  });

  it("大历史放大钉：数千条历史下多轮订阅/重连，环字节不随订阅次数线性涨", async () => {
    const driver = manualDriver();
    driver.emitHistory(bigEntries(3000));
    const server = await createUiServer({ driver, token: "t", sse: { ringCapacity: 8 } });
    servers.push(server);
    let lastId = 0;
    for (let round = 0; round < 5; round++) {
      const c = new SseStream(server.port, "t", round === 0 ? undefined : lastId);
      closers.push(() => c.close());
      await until(
        () => (round === 0 ? c.frames("history").length >= 1 : c.frames("state").length >= 1),
        `round ${round} bootstrap`,
      );
      if (round === 0) {
        expect((c.frames("history")[0]!.entries as unknown[]).length).toBe(3000);
        lastId = c.lastEventId as number;
      } else {
        await wait(60);
        // 每一轮重连都不回放那份全量（服务端不持有、不重放——放大消除）。
        expect(c.frames("history")).toEqual([]);
      }
      // 白盒：环里始终没有那份 MB 级全量（字节不随轮次涨）。
      const diag = server.sseDiagnostics();
      expect(diag.resetEntries).toBe(0);
      expect(diag.ringBytes).toBeLessThan(64 * 1024);
      c.close();
      await c.done();
      await wait(30);
    }
    // 环有界：容量 8 时，重连补发的 history 帧数不超过容量（不随历史规模涨）。
    for (let i = 0; i < 20; i++) driver.emitHistory([{ kind: "user", text: `i${i}` }]);
    await wait(50);
    const c = new SseStream(server.port, "t", lastId);
    closers.push(() => c.close());
    await until(() => c.frames("history").length >= 1, "bounded replay");
    await wait(80);
    expect(c.frames("history").length).toBeLessThanOrEqual(8);
    expect(server.sseDiagnostics().ringEntries).toBeLessThanOrEqual(8);
  });

  it("陈旧 Last-Event-ID（断线在收到全量之前）→ 私有再投一帧全量（客户端不缺转录）", async () => {
    const driver = manualDriver();
    driver.emitHistory(bigEntries(50));
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    const c1 = new SseStream(server.port, "t");
    closers.push(() => c1.close());
    await until(() => c1.frames("history").length >= 1, "bootstrap");
    c1.close();
    await c1.done();
    await wait(50);
    // 陈旧的 Last-Event-ID（落在全量投递之前）——客户端其实没拿到转录。
    const c2 = new SseStream(server.port, "t", 1);
    closers.push(() => c2.close());
    await until(() => c2.frames("history").length === 1, "transcript re-delivery");
    const h = c2.frames("history")[0]!;
    expect(h.reset).toBe(true);
    expect((h.entries as unknown[]).length).toBe(50);
    // 私有投递：环里没有它（不放大）。
    expect(server.sseDiagnostics().resetEntries).toBe(0);
  });
});

describe("双通道共存 — WS 逃生阀零扰动旁证", () => {
  it("WS/SSE/HTTP 三面并存：广播帧两通道同收，result 各归各面", async () => {
    const driver = manualDriver();
    const server = await createUiServer({ driver, token: "t" });
    servers.push(server);
    // SSE 先到场。
    const sse = new SseStream(server.port, "t");
    closers.push(() => sse.close());
    await until(() => sse.events.some((e) => e.frame.t === "history" && e.frame.reset === true), "sse bootstrap");
    const sseCount = sse.events.length;
    // WS 后 auth：WS 拿到自己的 state→history 重放，SSE 一帧不多。
    const wsFrames: Record<string, unknown>[] = [];
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}`);
    closers.push(() => ws.close());
    await new Promise<void>((resolve) => ws.once("open", resolve));
    ws.on("message", (data) => wsFrames.push(JSON.parse(String(data)) as Record<string, unknown>));
    ws.send(JSON.stringify({ t: "auth", token: "t" }));
    await until(() => wsFrames.some((f) => f.t === "history" && f.reset === true), "ws auth replay");
    await wait(80);
    expect(sse.events.length).toBe(sseCount); // WS 的连接内重放不扇出到 SSE
    expect(wsFrames[0]?.t).toBe("state"); // WS 序列字节不变（state 先行）
    // 广播类帧（history）双写：两通道同收。
    driver.emitHistory([{ kind: "assistant", text: "BOTH" }]);
    await until(() => wsFrames.some((f) => f.t === "history" && f.reset !== true), "ws live history");
    await until(() => sse.frames("history").some((f) => f.reset !== true), "sse live history");
    // WS op result 只在 WS；SSE 恒无 result。
    ws.send(JSON.stringify({ t: "op", id: 21, op: { op: "interrupt" } }));
    await until(() => wsFrames.some((f) => f.t === "result" && f.id === 21), "ws result");
    expect(sse.frames("result")).toEqual([]);
    const http = await postOp(server.port, "?t=t", { id: 22, op: { op: "interrupt" } });
    expect(http.status).toBe(200);
    await wait(50);
    expect(sse.frames("result")).toEqual([]);
    expect(wsFrames.some((f) => f.t === "result" && f.id === 22)).toBe(false); // HTTP result 不落 WS
  });
});
