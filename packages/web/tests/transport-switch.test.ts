// @vitest-environment jsdom
// A0 传输改形 H3 —— web 薄壳换芯的单测：双传输装配读（transportFromLocation
// /httpUrlFromLocation）、双端口适配（domFetch/domEventSource 对原生件的
// 直通形状）、UiClient 结构面（两客户端均可赋值）、attachResumeGuard 对
// HttpSseClient 的事件面接线（策略面=onForegroundResume 重臂，在 engine）。
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  HttpSseClient, WudaoClient, transportFromLocation, httpUrlFromLocation,
  domFetch, domEventSource, attachResumeGuard, type UiClient,
} from "../src/protocol.js";

// ---------------------------------------------------------------------------
// 装配读（location 面）
// ---------------------------------------------------------------------------

describe("transportFromLocation（A0 H3 装配开关）", () => {
  it("默认 http-sse；?transport=ws 切回 WS 逃生阀", () => {
    expect(transportFromLocation({ search: "" })).toBe("http-sse");
    expect(transportFromLocation({ search: "?transport=ws" })).toBe("ws");
    expect(transportFromLocation({ search: "?transport=WS" })).toBe("http-sse"); // 大小写敏感——只认小写 ws
    expect(transportFromLocation({ search: "?shell=desktop&transport=ws" })).toBe("ws");
    expect(transportFromLocation({ search: "?transport=sse" })).toBe("http-sse"); // 显式 sse 同默认
    expect(transportFromLocation({ search: "?transport=" })).toBe("http-sse");
  });
});

describe("httpUrlFromLocation（HttpSseClient 的 origin 读）", () => {
  it("protocol 自带冒号——`${protocol}//${host}` 直拼（wsUrlFromLocation 同形）", () => {
    expect(httpUrlFromLocation({ protocol: "http:", host: "127.0.0.1:8080" })).toBe("http://127.0.0.1:8080");
    expect(httpUrlFromLocation({ protocol: "https:", host: "x.example" })).toBe("https://x.example");
  });
});

// ---------------------------------------------------------------------------
// 双端口适配（原生件直通）
// ---------------------------------------------------------------------------

describe("domFetch（上行端口：原生 fetch 直通）", () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; });

  it("url/init 逐参透传，应答即返回值（Response 的 ok/status/json 面）", async () => {
    const calls: { url: string; init: unknown }[] = [];
    const res = { ok: true, status: 200, json: () => Promise.resolve({ t: "result", ok: true }) };
    globalThis.fetch = ((url: string, init: unknown) => {
      calls.push({ url, init });
      return Promise.resolve(res);
    }) as typeof fetch;
    const signal = new AbortController().signal;
    const out = await domFetch("http://127.0.0.1:8787/op?t=tok", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: 1, op: { op: "sessions" } }),
      signal,
    });
    expect(calls).toEqual([{
      url: "http://127.0.0.1:8787/op?t=tok",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: 1, op: { op: "sessions" } }),
        signal,
      },
    }]);
    expect(out).toBe(res);
    expect(out.status).toBe(200);
    await expect(out.json()).resolves.toEqual({ t: "result", ok: true });
  });
});

describe("domEventSource（下行端口：原生 EventSource 适配）", () => {
  // jsdom 无 EventSource——stub 全局件钉适配形状。
  class FakeEventSource {
    static last: FakeEventSource | null = null;
    readonly url: string;
    readyState = 0;
    readonly listeners = new Map<string, (e: unknown) => void>();
    closed = false;
    constructor(url: string) { this.url = url; FakeEventSource.last = this; }
    close(): void { this.closed = true; this.readyState = 2; }
    addEventListener(type: string, cb: (e: unknown) => void): void { this.listeners.set(type, cb); }
  }
  const realES = globalThis.EventSource;
  afterEach(() => {
    globalThis.EventSource = realES as unknown as typeof EventSource;
    FakeEventSource.last = null;
  });

  it("构造透传 url；readyState/close/addEventListener 三面直通", () => {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource;
    const es = domEventSource("http://127.0.0.1:8787/events?t=tok");
    const inner = FakeEventSource.last;
    expect(inner).not.toBeNull();
    expect(inner!.url).toBe("http://127.0.0.1:8787/events?t=tok");
    expect(es.readyState).toBe(0); // getter 活读（readyState 变了面跟着变）
    (inner as unknown as { readyState: number }).readyState = 1;
    expect(es.readyState).toBe(1);
    const onMessage = (): void => {};
    es.addEventListener("message", onMessage);
    expect(inner!.listeners.get("message")).toBe(onMessage);
    es.close();
    expect(inner!.closed).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// UiClient 结构面 + attachResumeGuard 事件面
// ---------------------------------------------------------------------------

describe("UiClient 结构面（双传输装配的类型地基）", () => {
  it("WudaoClient 与 HttpSseClient 实例均可赋值（engine 钉件的 web 侧镜像）", () => {
    const noop = (): void => {};
    const ws: UiClient = new WudaoClient({
      url: "ws://127.0.0.1:8787",
      token: "t",
      wsFactory: () => ({
        readyState: 0, send: noop, close: noop, addEventListener: noop,
      }),
    });
    const sse: UiClient = new HttpSseClient({
      url: "http://127.0.0.1:8787",
      token: "t",
      fetch: () => Promise.reject(new Error("unused")),
      eventSource: () => ({
        readyState: 2, close: noop, addEventListener: noop,
      }),
    });
    // 面抽样：消费面（App/hooks）走的公共成员在两传输上都可用。
    for (const c of [ws, sse]) {
      expect(typeof c.submit).toBe("function");
      expect(typeof c.connect).toBe("function");
      expect(typeof c.onForegroundResume).toBe("function");
      expect(typeof c.subscribe).toBe("function");
    }
  });
});

describe("attachResumeGuard 对 HttpSseClient 的接线（A0 H3 策略面=重臂）", () => {
  it("回前台三事件触发 onForegroundResume（事件面不动——策略在 engine 侧）", () => {
    const onForegroundResume = vi.fn();
    const detach = attachResumeGuard({ onForegroundResume });
    expect(onForegroundResume).not.toHaveBeenCalled();
    window.dispatchEvent(new Event("focus"));
    expect(onForegroundResume).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new Event("pageshow"));
    expect(onForegroundResume).toHaveBeenCalledTimes(2);
    // jsdom 的 visibilityState 停在 prerender——不可见路径不触发（与既有
    // resume-guard.test 同一实测约束）；detach 后再无触发。
    document.dispatchEvent(new Event("visibilitychange"));
    expect(onForegroundResume).toHaveBeenCalledTimes(2);
    detach();
    window.dispatchEvent(new Event("focus"));
    expect(onForegroundResume).toHaveBeenCalledTimes(2);
  });
});
