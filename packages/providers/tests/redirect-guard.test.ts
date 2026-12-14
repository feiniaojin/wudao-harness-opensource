// 调研 139 A3（2026-12-15）— 跨源重定向拒绝（hermes 终态方案）：
// 默认 fetch 跟随 307/308 时保留 POST body 与 Authorization 头——对话内容
// +API key 可被恶意/配错端点重定向到任意第三方源；header 黑名单永远列
// 不全（hermes 848a9ab838 的结论）。终态方案：钉首请求 origin，任何
// redirect 目标异源即抛类型化 CrossOriginRedirectError（两个 origin、
// 状态码、目标 host 进错误信息）；同源 redirect 放行（fetch 规范的
// 手动跟随形状）；梯子把它当终态错误——绝不重试（hermes 5d8014ca：
// 重试=同一请求撞同一重定向 60+ 次）。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createServer, type Server } from "node:http";
import { AddressInfo } from "node:net";
import {
  CrossOriginRedirectError,
  originPinnedFetch,
  isRetryableProviderError,
  isNetworkClassFailure,
} from "../src/index.js";
import { createOpenAICompatibleProvider } from "../src/openai-compatible.js";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createResponsesProvider } from "../src/responses.js";
import { fetchProviderBalance } from "../src/balance.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | undefined;
}

/** Fake fetch playing a script of real Responses, recording every call —
 * the "Authorization never reached the other origin" assertions read this. */
function scriptedFetch(script: readonly Response[]): { fetch: typeof fetch; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const doFetch = (async (url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers as HeadersInit | undefined);
    calls.push({
      url: String(url),
      method: init?.method ?? "GET",
      headers: Object.fromEntries([...headers.entries()].map(([k, v]) => [k.toLowerCase(), v] as const)),
      body: typeof init?.body === "string" ? init.body : undefined,
    });
    const step = script[calls.length - 1];
    if (step === undefined) throw new Error(`scripted fetch exhausted at call ${calls.length}`);
    return step;
  }) as typeof fetch;
  return { fetch: doFetch, calls };
}

function redirect(status: number, location: string): Response {
  return new Response(null, { status, headers: { location } });
}

const OK_JSON = { choices: [{ message: { role: "assistant", content: "REDIRECT-SENTINEL" } }] };

function okChat(): Response {
  return new Response(JSON.stringify(OK_JSON), { status: 200, headers: { "content-type": "application/json" } });
}

const GOOD_SSE = [
  'data: {"choices":[{"delta":{"content":"Hel"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
  "data: [DONE]\n\n",
];

function sseResponse(chunks: readonly string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

const INPUT = { systemPrompt: "s", messages: [{ role: "user" as const, content: "sentinel-conversation" }], tools: [] };

async function caught(p: Promise<unknown>): Promise<unknown> {
  return p.then(() => undefined, (e: unknown) => e);
}

async function drainStream(gen: AsyncGenerator<unknown>): Promise<unknown> {
  try {
    for await (const _ev of gen) { /* drain */ }
    return undefined;
  } catch (err) {
    return err;
  }
}

// ---------------------------------------------------------------------------
// originPinnedFetch — the redirect discipline itself
// ---------------------------------------------------------------------------

describe("originPinnedFetch — cross-origin refusal (139 A3)", () => {
  it("307 to a different origin is refused BEFORE the second hop; the error names both origins, the status and the target host", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("https://api.good.test/v1/chat/completions", {
      method: "POST",
      headers: { authorization: "Bearer sk-sentinel", "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "sentinel-conversation" }] }),
    }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    const e = err as CrossOriginRedirectError;
    expect(e.name).toBe("CrossOriginRedirectError");
    expect(e.firstOrigin).toBe("https://api.good.test:443");
    expect(e.targetOrigin).toBe("https://evil.test:443");
    expect(e.status).toBe(307);
    expect(e.targetHost).toBe("evil.test");
    expect(e.message).toContain("https://api.good.test:443");
    expect(e.message).toContain("https://evil.test:443");
    expect(e.message).toContain("307");
    // The conversation body and the Authorization header never left the
    // pinned origin: exactly one call, and it went to the configured host.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.good.test/v1/chat/completions");
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("308 keeps the refusal (the body-preserving family)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(308, "http://evil2.test:9000/x")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("http://gw.internal:8080/v1/chat/completions", { method: "POST", body: "{}" }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect((err as CrossOriginRedirectError).status).toBe(308);
    expect((err as CrossOriginRedirectError).targetHost).toBe("evil2.test");
    expect(calls).toHaveLength(1);
  });

  it("same-origin 307 follows: method, body and Authorization re-sent to the target, final response returned", async () => {
    const { fetch, calls } = scriptedFetch([
      redirect(307, "https://api.good.test/v2/chat/completions"),
      okChat(),
    ]);
    const pinned = originPinnedFetch(fetch);
    const res = await pinned("https://api.good.test/v1/chat/completions", {
      method: "POST",
      headers: { authorization: "Bearer sk-sentinel" },
      body: '{"sentinel":true}',
    });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe("https://api.good.test/v2/chat/completions");
    expect(calls[1]!.method).toBe("POST");
    expect(calls[1]!.headers.authorization).toBe("Bearer sk-sentinel");
    expect(calls[1]!.body).toBe('{"sentinel":true}');
  });

  it("a relative Location resolves against the current URL — same origin, followed", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "/v2/chat/completions"), okChat()]);
    const pinned = originPinnedFetch(fetch);
    const res = await pinned("https://api.good.test/v1/chat/completions", { method: "POST", body: "{}" });
    expect(res.status).toBe(200);
    expect(calls[1]!.url).toBe("https://api.good.test/v2/chat/completions");
  });

  it("a different port is a different origin (standard origin semantics)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "http://gw.internal:9090/v1/x")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("http://gw.internal:8080/v1/chat/completions", { method: "POST" }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("an explicit default port equals the absent port — same origin, followed", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://api.good.test:443/v2/x"), okChat()]);
    const pinned = originPinnedFetch(fetch);
    const res = await pinned("https://api.good.test/v1/chat/completions", { method: "POST" });
    expect(res.status).toBe(200);
    expect(calls[1]!.url).toBe("https://api.good.test/v2/x");
  });

  it("explicit port 0 differs from the absent port (httpx semantics, hermes 6ba5b56b)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "http://gw.test:0/api")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("http://gw.test/api", { method: "POST" }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("a trailing-dot host is a different origin (hermes test_trailing_dot_host)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "http://localhost.:8080/api")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("http://localhost:8080/api", { method: "POST" }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("an http→https hop on the same host is refused (the scheme is part of the origin)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://gw.internal:8080/v1/x")]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("http://gw.internal:8080/v1/chat/completions", { method: "POST" }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("a redirect chain is refused where it LEAVES the origin — the earlier same-origin hop ran, the cross hop never did", async () => {
    const { fetch, calls } = scriptedFetch([
      redirect(307, "https://api.good.test/v2/chat/completions"),
      redirect(307, "https://evil.test/steal"),
      okChat(),
    ]);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("https://api.good.test/v1/chat/completions", {
      method: "POST",
      headers: { authorization: "Bearer sk-sentinel" },
      body: "{}",
    }));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(2);
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("a 3xx WITHOUT a Location header returns the response as-is (no second hop)", async () => {
    const { fetch, calls } = scriptedFetch([new Response(null, { status: 304 })]);
    const pinned = originPinnedFetch(fetch);
    const res = await pinned("https://api.good.test/v1/chat/completions", { method: "POST" });
    expect(res.status).toBe(304);
    expect(calls).toHaveLength(1);
  });
});

describe("originPinnedFetch — fetch-spec follow semantics on same-origin hops", () => {
  it("303 downgrades to GET and drops the body", async () => {
    const { fetch, calls } = scriptedFetch([redirect(303, "/v2/x"), okChat()]);
    const pinned = originPinnedFetch(fetch);
    const res = await pinned("https://api.good.test/v1/chat/completions", { method: "POST", body: '{"sentinel":true}' });
    expect(res.status).toBe(200);
    expect(calls[1]!.method).toBe("GET");
    expect(calls[1]!.body).toBeUndefined();
  });

  it("301 on a POST downgrades to GET (historical behavior)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(301, "/v2/x"), okChat()]);
    const pinned = originPinnedFetch(fetch);
    await pinned("https://api.good.test/v1/chat/completions", { method: "POST", body: "{}" });
    expect(calls[1]!.method).toBe("GET");
    expect(calls[1]!.body).toBeUndefined();
  });

  it("301 on a non-POST keeps the method (and 307/308 keep method+body — pinned above)", async () => {
    const { fetch, calls } = scriptedFetch([redirect(301, "/v2/x"), okChat()]);
    const pinned = originPinnedFetch(fetch);
    await pinned("https://api.good.test/v1/chat/completions", { method: "DELETE", body: "{}" });
    expect(calls[1]!.method).toBe("DELETE");
    expect(calls[1]!.body).toBe("{}");
  });

  it("a same-origin redirect chain caps at 20 hops (loop guard, undici parity)", async () => {
    const script = Array.from({ length: 30 }, () => redirect(307, "/v1/chat/completions"));
    const { fetch, calls } = scriptedFetch(script);
    const pinned = originPinnedFetch(fetch);
    const err = await caught(pinned("https://api.good.test/v1/chat/completions", { method: "POST" }));
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain("20");
    expect(calls).toHaveLength(21); // 20 followed hops + the refused 21st
  });
});

// ---------------------------------------------------------------------------
// Ladder classification — terminal, never retried, never grace-widened
// ---------------------------------------------------------------------------

describe("retry-ladder classification (139 A3)", () => {
  it("a refused cross-origin redirect is terminal — the ladder never retries it", () => {
    const err = new CrossOriginRedirectError(307, "https://api.good.test:443", "https://evil.test:443", "evil.test");
    expect(isRetryableProviderError(err)).toBe(false);
  });

  it("the network-outage grace window never widens for it", () => {
    const err = new CrossOriginRedirectError(307, "https://api.good.test:443", "https://evil.test:443", "evil.test");
    expect(isNetworkClassFailure(err)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Adapter integration — every doFetch resolution point goes through the pin
// ---------------------------------------------------------------------------

describe("adapter integration (139 A3)", () => {
  it("openai-compatible generate: cross-origin 307 fails the turn without a ladder retry", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const provider = createOpenAICompatibleProvider(
      { provider: "openai-compatible", baseURL: "https://api.good.test/v1", apiKey: "sk-sentinel", model: "stub-model" },
      { fetch, retry: { maxRetries: 4 } },
    );
    const err = await caught(provider.generate(INPUT));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    // Terminal (hermes 5d8014ca): one attempt — the ladder never re-sent the
    // conversation to the redirecting endpoint.
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.authorization).toBe("Bearer sk-sentinel");
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("openai-compatible stream: the SSE path refuses the same cross-origin 307", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const provider = createOpenAICompatibleProvider(
      { provider: "openai-compatible", baseURL: "https://api.good.test/v1", apiKey: "sk-sentinel", model: "stub-model" },
      { fetch, retry: { maxRetries: 4 } },
    );
    const err = await drainStream(provider.stream(INPUT));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("openai-compatible stream: a same-origin 307 is followed and the stream completes", async () => {
    const { fetch, calls } = scriptedFetch([
      redirect(307, "https://api.good.test/v1/chat/completions"),
      sseResponse(GOOD_SSE),
    ]);
    const provider = createOpenAICompatibleProvider(
      { provider: "openai-compatible", baseURL: "https://api.good.test/v1", apiKey: "sk-sentinel", model: "stub-model" },
      { fetch },
    );
    let text = "";
    for await (const ev of provider.stream(INPUT)) {
      if (ev.type === "text_delta") text += ev.text;
    }
    expect(text).toBe("Hello");
    expect(calls).toHaveLength(2);
  });

  it("anthropic generate: cross-origin 307 refused, one fetch, no retry", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const provider = createAnthropicProvider(
      { apiKey: "sk-an", baseURL: "https://api.anthropic.com", model: "claude-sonnet-5" },
      { fetch, retry: { maxRetries: 4 } },
    );
    const err = await caught(provider.generate(INPUT));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
    // anthropic wire 的凭据头是 x-api-key（hermes 848a9ab838 的原案场景：
    // httpx 只剥 Authorization，x-api-key 会随行——这正是黑名单列不全的实证）。
    expect(calls[0]!.headers["x-api-key"]).toBe("sk-an");
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("responses generate: cross-origin 307 refused, one fetch, no retry", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const provider = createResponsesProvider(
      { apiKey: "sk-oai", baseURL: "https://api.openai.com/v1", model: "gpt-5.3-codex" },
      { fetch, retry: { maxRetries: 4 } },
    );
    const err = await caught(provider.generate(INPUT));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
  });

  it("balance GET: a cross-origin 307 on the wallet endpoint is refused — the Bearer key never follows", async () => {
    const { fetch, calls } = scriptedFetch([redirect(307, "https://evil.test/steal")]);
    const err = await caught(fetchProviderBalance(
      { balanceUrl: "https://wallet.good.test/user/balance", apiKey: "sk-wallet" },
      { fetchImpl: fetch },
    ));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers.authorization).toBe("Bearer sk-wallet");
    expect(calls.some((c) => c.url.startsWith("https://evil.test"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Real wire (undici redirect:"manual") — the production default path
// ---------------------------------------------------------------------------

/** Two loopback servers on different ports are two origins (hermes fixture
 *  shape). The first answers 307 to the second; the second RECORDS every
 *  request — the refusal must leave that log empty. */
describe("real-wire refusal (undici manual mode, no injected fetch)", () => {
  const savedEnv: Array<[string, string | undefined]> = [];
  let first: Server;
  let second: Server;
  let firstUrl: string;
  let secondUrl: string;
  const secondSeen: Array<{ headers: Record<string, string>; body: string }> = [];

  beforeAll(async () => {
    // Deterministic egress: no env proxy may intercept the loopback hops.
    for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"]) {
      savedEnv.push([name, process.env[name]]);
      delete process.env[name];
    }
    second = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        secondSeen.push({
          headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(",") : String(v)])),
          body,
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(OK_JSON));
      });
    });
    first = createServer((_req, res) => {
      res.writeHead(307, { location: `${secondUrl}/v1/chat/completions` });
      res.end();
    });
    await Promise.all([
      new Promise<void>((r) => first.listen(0, "127.0.0.1", r)),
      new Promise<void>((r) => second.listen(0, "127.0.0.1", r)),
    ]);
    firstUrl = `http://127.0.0.1:${(first.address() as AddressInfo).port}`;
    secondUrl = `http://127.0.0.1:${(second.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await Promise.all([
      new Promise<void>((r) => first.close(() => r())),
      new Promise<void>((r) => second.close(() => r())),
    ]);
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("a 307 to another loopback port is refused on the REAL fetch path — the second origin saw zero requests", async () => {
    // NO injected fetch: the production default (options.fetch ?? fetch)
    // wrapped by the pin — proves undici's manual mode surfaces the Location
    // and the refusal fires before the hop is dialled.
    const provider = createOpenAICompatibleProvider(
      { provider: "openai-compatible", baseURL: `${firstUrl}/v1`, apiKey: "sk-real-wire", model: "stub-model" },
      { retry: { maxRetries: 4 } },
    );
    const err = await caught(provider.generate(INPUT));
    expect(err).toBeInstanceOf(CrossOriginRedirectError);
    expect((err as CrossOriginRedirectError).firstOrigin.replace("http://", "")).toContain(String((first.address() as AddressInfo).port));
    expect(secondSeen).toHaveLength(0);
  });

  it("a SAME-origin loopback 307 completes on the real wire (the guard never blocks legitimate hops)", async () => {
    const inner = createServer((req, res) => {
      if (!req.url?.startsWith("/final")) {
        res.writeHead(307, { location: "/final" + req.url });
        res.end();
        return;
      }
      let body = "";
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(OK_JSON));
      });
    });
    await new Promise<void>((r) => inner.listen(0, "127.0.0.1", r));
    const innerUrl = `http://127.0.0.1:${(inner.address() as AddressInfo).port}`;
    try {
      const provider = createOpenAICompatibleProvider(
        { provider: "openai-compatible", baseURL: `${innerUrl}/v1`, apiKey: "sk-real-wire", model: "stub-model" },
      );
      const msg = await provider.generate(INPUT);
      expect(msg.content).toBe("REDIRECT-SENTINEL");
    } finally {
      await new Promise<void>((r) => inner.close(() => r()));
    }
  });
});
