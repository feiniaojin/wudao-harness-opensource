import { describe, expect, it } from "vitest";
import { probeDraft } from "../src/driver/draft-probe.js";

/** Scripted fetch: each call consumes the next entry; entry may be a status+body or a rejection. */
function scriptedFetch(script: { status: number; body: string }[]): { fetchImpl: typeof fetch; calls: { url: string; init: RequestInit }[] } {
  const calls: { url: string; init: RequestInit }[] = [];
  let i = 0;
  const fetchImpl = (async (url: unknown, init?: unknown) => {
    calls.push({ url: String(url), init: (init ?? {}) as RequestInit });
    const s = script[Math.min(i++, script.length - 1)];
    if (s === undefined) throw new Error("no more scripted responses");
    return new Response(s.body, { status: s.status });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("probeDraft — 协议自动探测", () => {
  it("OpenAI 端点：第一步 /chat/completions 即命中，不再探 anthropic", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: '{"choices":[]}' }]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://127.0.0.1:8788", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("openai-chat");
    expect(r.detectedAuth).toBe("bearer+x-api-key");
    expect(r.attempts).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:8788/chat/completions");
  });

  it("Anthropic 端点：第一步 404 后第二步 /v1/messages 命中", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      { status: 404, body: '{"error":"not found"}' },
      { status: 200, body: '{"content":[]}' },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://gw.local", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("anthropic");
    expect(r.attempts).toHaveLength(2);
    expect(calls[1]?.url).toBe("http://gw.local/v1/messages");
    const anthropicHeaders = calls[1]?.init.headers as Record<string, string>;
    expect(anthropicHeaders["anthropic-version"]).toBe("2023-06-01");
  });

  it("每个探测请求都同时携带 Authorization 与 x-api-key", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: "{}" }]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "sk-abc", model: "m" });
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer sk-abc");
    expect(headers["x-api-key"]).toBe("sk-abc");
  });

  it("baseUrl 以 /v1 结尾时不重复拼 /v1", async () => {
    const { fetchImpl, calls } = scriptedFetch([
      { status: 404, body: "" },
      { status: 200, body: "{}" },
    ]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1/v1", key: "k", model: "m" });
    expect(calls[0]?.url).toBe("http://h:1/v1/chat/completions");
    expect(calls[1]?.url).toBe("http://h:1/v1/messages");
  });

  it("全败时归因取非 404 的那条，且回执带 body 片段", async () => {
    const { fetchImpl } = scriptedFetch([
      { status: 404, body: "not found" },
      { status: 401, body: "missing or invalid API key" },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "bad", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("auth");
    expect(r.attempts).toHaveLength(2);
    expect(r.message).toContain("missing or invalid API key");
  });

  it("两次都 404 → 明确提示路径不存在；超预算则不再发起下一次", async () => {
    const { fetchImpl } = scriptedFetch([
      { status: 404, body: "not found" },
      { status: 404, body: "not found" },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "k", model: "m" });
    expect(r.state).toBe("model");
    expect(r.message).toContain("/v1");

    // 预算耗尽：第一次尝试就超时 → 只有一条 attempt
    let calls = 0;
    const slow = (async () => {
      calls += 1;
      await new Promise((res) => setTimeout(res, 50));
      return new Response("", { status: 200 });
    }) as unknown as typeof fetch;
    const r2 = await probeDraft({ fetchImpl: slow, timeoutMs: 5, totalBudgetMs: 10 }, { baseUrl: "http://h:1", key: "k", model: "m" });
    expect(r2.ok).toBe(false);
    expect(r2.attempts).toHaveLength(1);
    expect(calls).toBe(1);
    expect(r2.state).toBe("network");
    expect(r2.message).toContain("网络不通");
  });

  it("非 model-not-found 的 400 归为 http，且 message 带 body 片段（Defect-D）", async () => {
    const { fetchImpl } = scriptedFetch([
      { status: 404, body: "not found" },
      { status: 400, body: "invalid parameter: max_tokens" },
    ]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "k", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("http");
    expect(r.message).toContain("invalid parameter: max_tokens");
  });

  it("0.0.0.0 改写为 127.0.0.1 并在文案点名", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 200, body: "{}" }]);
    const r = await probeDraft({ fetchImpl }, { baseUrl: "http://0.0.0.0:8788", key: "k", model: "m" });
    expect(r.effectiveBaseUrl).toBe("http://127.0.0.1:8788");
    expect(calls[0]?.url).toBe("http://127.0.0.1:8788/chat/completions");
    expect(r.message).toContain("0.0.0.0");
  });

  it("草稿无模型且 /models 不可用时退回占位名 wudao-probe", async () => {
    const { fetchImpl, calls } = scriptedFetch([{ status: 404, body: "no" }, { status: 200, body: "{}" }]);
    await probeDraft({ fetchImpl }, { baseUrl: "http://h:1", key: "k" });
    const post = calls.find((c) => typeof c.init.body === "string");
    const body = JSON.parse(String(post?.init.body)) as { model: string };
    expect(body.model).toBe("wudao-probe");
  });
});

// 终审 I4：spec §3.4 鉴权解析——表单没 Key 时回落 provider 已存凭据；都空且
// 非 keyless 时报 no-key，绝不发匿名探活（匿名探活只会误导成「Key 无效」）。
describe("probeDraft — 鉴权解析（spec §3.4）", () => {
  it("无 key 且无 storedKey、非 keyless → no-key，且一次请求都不发", async () => {
    let calls = 0;
    const spy = (async () => { calls += 1; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.state).toBe("no-key");
    expect(r.attempts).toHaveLength(0);
    expect(calls).toBe(0);
  });

  it("表单没填但有 storedKey → 用 storedKey 探活", async () => {
    const calls: { init: RequestInit }[] = [];
    const spy = (async (_u: unknown, init?: unknown) => {
      calls.push({ init: (init ?? {}) as RequestInit });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", model: "m", storedKey: "sk-stored" });
    expect(r.ok).toBe(true);
    expect((calls[0]?.init.headers as Record<string, string>)["Authorization"]).toBe("Bearer sk-stored");
  });

  it("keyless 端点允许无 Key 探活", async () => {
    const spy = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://localhost:11434/v1", model: "m", keyless: true });
    expect(r.ok).toBe(true);
  });
});

// 终审 M-a：wire 不再是死参数——手选 anthropic 时先打 /v1/messages，命中即止。
describe("probeDraft — wire 提示优先", () => {
  it("wire=anthropic 时第一次探测就打 /v1/messages", async () => {
    const urls: string[] = [];
    const spy = (async (u: unknown) => {
      urls.push(String(u));
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", key: "k", model: "m", wire: "anthropic" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("anthropic");
    expect(urls[0]).toBe("http://h:1/v1/messages");
    expect(urls).toHaveLength(1);
  });

  it("wire=openai-chat（或缺省）仍先打 /chat/completions", async () => {
    const urls: string[] = [];
    const spy = (async (u: unknown) => { urls.push(String(u)); return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", key: "k", model: "m", wire: "openai-chat" });
    expect(urls[0]).toBe("http://h:1/chat/completions");
  });
});

// 2026-12-09 真机取证（workbuddy 实测）：占位模型名对路由网关是必然 400
// （`model [wudao-probe] service info not found`）。探活前必须先向
// /models 要一个真实模型名。
describe("probeDraft — 模型名预取", () => {
  it("表单没给模型时，先从 /models 取真实模型名再探活", async () => {
    const calls: { url: string; body?: string }[] = [];
    const spy = (async (u: unknown, init?: unknown) => {
      const i = (init ?? {}) as RequestInit;
      calls.push({ url: String(u), body: typeof i.body === "string" ? i.body : undefined });
      const url = String(u);
      if (url.endsWith("/models")) {
        return new Response(JSON.stringify({ data: [{ id: "glm-5.3" }, { id: "hy3" }] }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", key: "k" });
    expect(r.ok).toBe(true);
    expect(calls[0]?.url).toBe("http://h:1/models");
    expect(calls[1]?.body).toContain('"model":"glm-5.3"');
  });

  it("/models 拉不到（404/非 JSON）→ 退回占位名，不因预取失败而失败", async () => {
    const spy = (async (u: unknown) => {
      const url = String(u);
      if (url.endsWith("/models")) return new Response("not found", { status: 404 });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const r = await probeDraft({ fetchImpl: spy }, { baseUrl: "http://h:1", key: "k" });
    expect(r.ok).toBe(true);
  });
});
