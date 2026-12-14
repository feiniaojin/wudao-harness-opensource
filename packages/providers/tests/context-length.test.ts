// M58 §A — context-overflow classification (the 413 reactive layer's
// provider half): the vendor body vocabulary (DeepSeek/GLM/Qwen/vanilla
// OpenAI real message shapes), the 413/400/500 status gate, and the iron
// rule that the retry ladder NEVER retries a classified overflow (the loop
// reacts instead — compact once, retry once).
import { describe, it, expect } from "vitest";
import {
  createOpenAICompatibleProvider,
  ContextLengthError,
  isContextLengthFailure,
  sniffContextLengthBody,
  isRetryableProviderError,
  isNetworkClassFailure,
  matchContextLimitInputLength,
  ProviderHttpError,
} from "../src/index.js";
import { classifyContextLength } from "../src/retry-ladder.js";

// ---------------------------------------------------------------------------
// Classification — representative real bodies per vendor
// ---------------------------------------------------------------------------

/** (vendor, status, body, expected) — every sample is a real wording. */
const SAMPLES: readonly [string, number, string, boolean][] = [
  // DeepSeek (400, the OpenAI-style wording DeepSeek documents verbatim).
  ["deepseek 400", 400, '{"error":{"message":"This model\'s maximum context length is 65536 tokens. However, you requested 109645 tokens (109549 in the messages, 96 in the completion). Please reduce the length of the messages.","type":"invalid_request_error"}}', true],
  // vanilla OpenAI (400, same family of wording).
  ["openai 400", 400, "This model's maximum context length is 4097 tokens. However, you requested 100000 tokens. Please reduce the length of the messages.", true],
  // Qwen / DashScope (400): the Model-Studio wording.
  ["qwen 400", 400, "The input content (including conversation history and code context) exceeds the model's maximum context length.", true],
  // GLM / bigmodel 1214 (400) — Chinese body.
  ["glm 400 中文", 400, '{"error":{"code":"1214","message":"messages 参数非法。 Prompt 超长"}}', true],
  // GLM / bigmodel 1214 (400) — English docs wording.
  ["glm 400 english", 400, '{"error":{"code":"1214","message":"messages parameter is invalid. Prompt too long"}}', true],
  // 120-b B2 (Reasonix #10770) — the GLM/vLLM/SiliconFlow input-length
  // spelling: no "context length" vocabulary, numbers + N>M required.
  ["glm/vllm 400 input-length", 400, "Input length 1048826 exceeds the maximum length 1048566", true],
  ["glm/vllm 400 input-length context variant", 400, "input length 50000 exceeds the maximum context length 32768", true],
  ["glm/vllm 400 input-length equal pair stays opaque", 400, "Input length 8192 exceeds the maximum length 8192", false],
  ["glm/vllm 400 input-length inverted pair stays opaque", 400, "Input length 100 exceeds the maximum length 8192", false],
  ["glm/vllm 400 input-length numberless near-miss", 400, "Input length is too long", false],
  // Generic gateways that fold the same complaint into a 500.
  ["500 with vocabulary", 500, "internal error: context length exceeded for this conversation", true],
  // HTTP 413 classifies regardless of the body's wording.
  ["413 any body", 413, "payload too large", true],
  ["413 vendor body", 413, "This model's maximum context length is 65536 tokens.", true],
  // Negatives: same statuses, different complaints.
  ["400 invalid model", 400, '{"error":{"message":"The model `nope` does not exist","type":"invalid_request_error"}}', false],
  ["500 overload-flavored", 500, "The server is overloaded — try again", false],
  ["429 rate limited", 429, "This model\'s maximum context length is 65536 tokens.", false],
  // 413-adjacent statuses with the vocabulary still classify ONLY on 413/400/500.
  ["503 with vocabulary", 503, "upstream says context length exceeded", false],
];

describe("context-length classification (M58 §A)", () => {
  for (const [label, status, body, expected] of SAMPLES) {
    it(`classifies ${label}`, () => {
      expect(isContextLengthFailure(status, body)).toBe(expected);
    });
  }

  it("sniffs the body independently of the status", () => {
    expect(sniffContextLengthBody("maximum context length is 65536")).toBe(true);
    expect(sniffContextLengthBody("Prompt 超长")).toBe(true);
    expect(sniffContextLengthBody("rate limited")).toBe(false);
  });

  it("carries the port-contract duck type (name + status + body)", () => {
    const err = new ContextLengthError(413, "payload too large");
    expect(err.name).toBe("ContextLengthError");
    expect(err.status).toBe(413);
    expect(err.body).toBe("payload too large");
    expect(err.message).toContain("413");
  });

  it("the retry ladder never retries a classified overflow (even a 500)", () => {
    expect(isRetryableProviderError(new ContextLengthError(500, "context length exceeded"))).toBe(false);
    expect(isRetryableProviderError(new ContextLengthError(413, ""))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 120-b B2 (Reasonix #10770) — the GLM/vLLM "input length N exceeds the
// maximum length M" family. The hole: the wording carries NO "context length"
// vocabulary, so every pinned signature missed it and the 400 surfaced as a
// generic "Malformed request" — the reactive compact layer never ran. The
// strictness invariant comes verbatim from Reasonix: the input figure must
// EXCEED the maximum; equal or smaller pairs stay unclassified/OPAQUE.
// ---------------------------------------------------------------------------

describe("GLM/vLLM input-length spelling (120-b B2)", () => {
  it("matches the field variants (Reasonix verbatim, trailing period, context spelling, JSON-wrapped, uppercase)", () => {
    // Reasonix #10770 verbatim (400): 1048826 > 1048566 by 260 tokens.
    expect(matchContextLimitInputLength("Input length 1048826 exceeds the maximum length 1048566"))
      .toEqual({ inputTokens: 1048826, maximumLength: 1048566 });
    // The task-pinned variant with a trailing period.
    expect(matchContextLimitInputLength("Input length 12345 exceeds the maximum length 8192."))
      .toEqual({ inputTokens: 12345, maximumLength: 8192 });
    // The "maximum context length" spelling, lowercase.
    expect(matchContextLimitInputLength("input length 50000 exceeds the maximum context length 32768"))
      .toEqual({ inputTokens: 50000, maximumLength: 32768 });
    // JSON-wrapped (error.message envelope), with trailing prose.
    expect(matchContextLimitInputLength('{"error":{"message":"Input length 12345 exceeds the maximum length 8192. Please reduce the input.","type":"invalid_request_error"}}'))
      .toEqual({ inputTokens: 12345, maximumLength: 8192 });
    // Case-insensitive across the whole spelling.
    expect(matchContextLimitInputLength("INPUT LENGTH 12345 EXCEEDS THE MAXIMUM LENGTH 8192"))
      .toEqual({ inputTokens: 12345, maximumLength: 8192 });
  });

  it("near-misses stay unclassified: numberless, equal, inverted", () => {
    // Numberless — must NOT hit the new signature (nothing here hits the
    // pinned vocabulary either, so the 400 stays a plain 400).
    expect(matchContextLimitInputLength("Input length is too long")).toBeUndefined();
    expect(sniffContextLengthBody("Input length is too long")).toBe(false);
    // Strictness invariant: N must EXCEED M — equal and smaller stay OPAQUE
    // even though the words say "exceeds".
    expect(matchContextLimitInputLength("Input length 8192 exceeds the maximum length 8192")).toBeUndefined();
    expect(matchContextLimitInputLength("Input length 100 exceeds the maximum length 8192")).toBeUndefined();
    expect(sniffContextLengthBody("Input length 8192 exceeds the maximum length 8192")).toBe(false);
    // One number only is not the pair.
    expect(matchContextLimitInputLength("Input length 12345 is too long")).toBeUndefined();
    expect(matchContextLimitInputLength("the maximum length 8192 was exceeded")).toBeUndefined();
  });

  it("generate: a 400 with the GLM/vLLM body becomes ContextLengthError with the observed pair, no ladder retries", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(400, { error: { message: "Input length 12345 exceeds the maximum length 8192." } });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 3, baseDelayMs: 1, sleep: async () => {} } },
    );
    // vLLM's input figure counts prompt tokens only — it IS the observation,
    // regardless of any completion cap the request carried.
    await expect(model.generate(INPUT)).rejects.toMatchObject({
      name: "ContextLengthError",
      status: 400,
      observed: { promptTokens: 12345, windowTokens: 8192 },
    });
    expect(calls).toBe(1);
  });

  it("generate: an equal-pair body worded like an overflow stays a plain ProviderHttpError", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(400, { error: { message: "Input length 8192 exceeds the maximum length 8192" } });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 3, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ProviderHttpError", status: 400 });
    expect(calls).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 139 D14 (pi e2e8a4fb2 / #12625) + 137 B5 (omp 002ea62d / #22302) — the
// gateway request-BYTE-cap family, merged into one. Some gateways/proxies
// reject a request body over THEIR byte limit (below the declared context
// window) with an HTTP 400 that carries none of the token vocabulary above.
// Unclassified, the 400 surfaces as a plain ProviderHttpError: the reactive
// compact layer never runs, the oversized history never shrinks, and every
// later prompt in the session fails the same way (pi: the same-体积 request
// retried until the budget died; omp: the session became permanently
// unresumable). Two production wordings anchor the family:
//   • OpenCode Go: "decoded body exceeds 50331648 bytes" (48 MiB cap, 400).
//   • Misc OpenAI-compatible gateways: "read body failed" (400) — an
//     AMBIGUOUS phrase (at other statuses it can be a transient server-side
//     read problem), so it classifies on 400 ONLY (omp pinned 408/429/500
//     with the same text NOT overflow).
// ---------------------------------------------------------------------------

/** pi #12625 verbatim — OpenCode Go's 48 MiB request body cap. */
const OPENCODE_GO_400 =
  '400: {"param":null,"type":"invalid_request_error","code":"invalid_request_error","message":"Upstream request failed: [invalid_request_error] decoded body exceeds 50331648 bytes (request_id: gw-ede9672ddf8c-33635dd)"}';
/** omp #22302 verbatim — the gateway read-failure wording (400-carried). */
const GATEWAY_READ_BODY_400 =
  "The request is invalid: read body failed. Please check the request body, required fields, and request format. (type=invalid_request_error param=400001)";

describe("gateway request-byte-cap family (139 D14 + 137 B5)", () => {
  it("classifies the task-pinned 400 decoded-body text", () => {
    expect(isContextLengthFailure(400, "decoded body exceeds 1048576 bytes")).toBe(true);
  });

  it("classifies the OpenCode Go 400 verbatim envelope (pi #12625)", () => {
    expect(isContextLengthFailure(400, OPENCODE_GO_400)).toBe(true);
  });

  it("matches case and digit variants of the decoded-body wording", () => {
    expect(isContextLengthFailure(400, "decoded body exceeds 1 bytes")).toBe(true);
    expect(isContextLengthFailure(400, "Decoded body exceeds 2048 bytes.")).toBe(true);
    expect(isContextLengthFailure(400, "UPSTREAM SAYS: DECODED BODY EXCEEDS 999999999 BYTES")).toBe(true);
  });

  it("classifies the gateway read-body-failed 400 (137 B5, omp #22302)", () => {
    expect(isContextLengthFailure(400, GATEWAY_READ_BODY_400)).toBe(true);
    expect(isContextLengthFailure(400, "read body failed")).toBe(true);
  });

  it("read-body-failed stays unclassified off the 400 (ambiguous at other statuses)", () => {
    // omp's pinned negative discipline: the same phrase at 408/429/500 can be
    // a transient server-side read problem — retry is the correct answer there.
    expect(isContextLengthFailure(408, GATEWAY_READ_BODY_400)).toBe(false);
    expect(isContextLengthFailure(429, GATEWAY_READ_BODY_400)).toBe(false);
    expect(isContextLengthFailure(500, GATEWAY_READ_BODY_400)).toBe(false);
  });

  it("decoded-body is unambiguous: a 500-carried variant classifies like the rest of the vocabulary", () => {
    // A gateway folding the byte-cap complaint into a 500 would otherwise ride
    // the retryable-status ladder (the pi hammer scenario in our architecture).
    expect(isContextLengthFailure(500, "internal error: decoded body exceeds 1048576 bytes")).toBe(true);
    // The family gate stays 413/400/500 — 429 is quota/rate territory.
    expect(isContextLengthFailure(429, "decoded body exceeds 1048576 bytes")).toBe(false);
  });

  it("near-misses stay unclassified (no speculative widening)", () => {
    // No number+bytes pair, no gateway read-failure wording.
    expect(isContextLengthFailure(400, "decoded body exceeds the configured maximum")).toBe(false);
    expect(isContextLengthFailure(400, "failed to decode body")).toBe(false);
    expect(isContextLengthFailure(400, "request body validation failed")).toBe(false);
    expect(sniffContextLengthBody("decoded body exceeds the configured maximum")).toBe(false);
  });

  it("classifyContextLength types the hit — byte caps carry no token pair (OPAQUE)", () => {
    const err = classifyContextLength(400, "decoded body exceeds 1048576 bytes", { baseURL: "https://x/v1", model: "m" }, INPUT);
    expect(err.name).toBe("ContextLengthError");
    expect(err.status).toBe(400);
    // No parseable (promptTokens, windowTokens) — the loop falls back to its
    // char estimates on the clip ladder, same as a bare 413.
    expect(err.observed).toBeUndefined();
  });

  it("the retry ladder's transient surface never matches the family (negative pins)", () => {
    // Even UNclassified (raw ProviderHttpError), the 400-carried bodies are
    // not ladder material; once classified, the ContextLengthError name
    // check refuses regardless of status (pinned above, M58 §A).
    expect(isRetryableProviderError(new ProviderHttpError("request", 400, OPENCODE_GO_400))).toBe(false);
    expect(isRetryableProviderError(new ProviderHttpError("request", 400, GATEWAY_READ_BODY_400))).toBe(false);
    // The network-class detector (the grace-window widener) sees no fetch
    // vocabulary in either wording.
    expect(isNetworkClassFailure(new Error(OPENCODE_GO_400))).toBe(false);
    expect(isNetworkClassFailure(new Error(GATEWAY_READ_BODY_400))).toBe(false);
  });

  it("generate: the OpenCode Go 400 becomes ContextLengthError — one fetch, no ladder retries", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(400, {
        error: { message: "Upstream request failed: [invalid_request_error] decoded body exceeds 50331648 bytes" },
      });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 3, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ContextLengthError", status: 400 });
    expect(calls).toBe(1);
  });

  it("generate: a 500-carried decoded-body text stops hammering the retryable-status ladder", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(500, { error: { message: "decoded body exceeds 1048576 bytes" } });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 3, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ContextLengthError", status: 500 });
    // Without the classification a plain-text 500 walks all 4 retry rungs,
    // re-sending the identical oversized body each time.
    expect(calls).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Provider behavior — classify at the HTTP boundary, no ladder retries
// ---------------------------------------------------------------------------


const jsonRes = (status: number, body: unknown): Response =>
  ({ ok: status === 200, status, json: async () => body, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) }) as unknown as Response;

const INPUT = { systemPrompt: "s", messages: [{ role: "user" as const, content: "hi" }], tools: [] };

describe("provider context-length behavior (M58 §A)", () => {
  it("generate: a 500 whose body matches the vocabulary becomes ContextLengthError and is NOT retried", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(500, { error: { message: "This model's maximum context length is 65536 tokens. However, you requested 109645 tokens." } });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 3, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ContextLengthError" });
    // One fetch total — the ladder skipped the class entirely (a 500 without
    // the vocabulary would have retried).
    expect(calls).toBe(1);
  });

  it("generate: a plain 413 classifies with any body", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(413, "payload too large");
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ContextLengthError", status: 413 });
    expect(calls).toBe(1);
  });

  it("generate: a 400 WITHOUT the vocabulary keeps the ProviderHttpError semantics (no retry, plain 400)", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(400, { error: { message: "invalid model" } });
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} } },
    );
    await expect(model.generate(INPUT)).rejects.toMatchObject({ name: "ProviderHttpError", status: 400 });
    expect(calls).toBe(1);
  });

  it("stream: a 413 on the streaming path becomes ContextLengthError too", async () => {
    let calls = 0;
    const fetch = (async () => {
      calls += 1;
      return jsonRes(413, "This model's maximum context length is 8192 tokens.");
    }) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 2, baseDelayMs: 1, sleep: async () => {} } },
    );
    const gen = model.stream!(INPUT);
    await expect(gen.next()).rejects.toMatchObject({ name: "ContextLengthError" });
    expect(calls).toBe(1);
  });

  it("the thrown error satisfies the core port duck type", async () => {
    const fetch = (async () => jsonRes(413, "payload too large")) as typeof fetch;
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch, retry: { maxRetries: 0 } },
    );
    const err = await model.generate(INPUT).catch((e: unknown) => e);
    // The recognizer core owns keys on `name` alone (no shared class import).
    expect(err instanceof Error && err.name === "ContextLengthError").toBe(true);
    expect((err as ContextLengthError).status).toBe(413);
  });
});
