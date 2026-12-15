// 调研 140 #2（deepagents 524faea91）— 空 content 的 system 消息省略。
// OpenAI 兼容网关族（Vercel AI Gateway 形）对 {"role":"system","content":""}
// 回 400 "system message must have content"：deepagents 的修法是「组装出的
// system prompt 为空就根本不发 system 消息」。wudao 落在 wire 序列化面
// （单一 canonical 面，四条构建路径同规则）：空串/纯白白的 system 槽位省略
// ——不发该消息/该字段；非空照发，content 永不 trim（字节零变化，前缀缓存
// 红线）。空 system 本就是退化形态（正常会话恒非空），省略只影响异常/测试
// 形态，session 内逐轮一致，不存在中途字节翻转。
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider } from "../src/index.js";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createResponsesProvider } from "../src/responses.js";

/** 记录每个请求体的 capture fetch（三条 wire 共用；payload 可指定）。 */
function bodyCapture(payload: unknown): { fetch: typeof fetch; bodies: Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  const fetch = (async (_url: unknown, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return { ok: true, status: 200, json: async () => payload };
  }) as unknown as typeof fetch;
  return { fetch, bodies };
}

const CHAT_OK = { choices: [{ message: { role: "assistant", content: "ok" } }] };
const AN_OK = { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } };
const RS_OK = { output: [] };

const USER = { role: "user", content: "hi" } as const;

describe("调研 140 #2 — openai-chat wire：空 system 消息省略", () => {
  it("空串 system → 请求体无 system 消息（首发即 user）", async () => {
    const cap = bodyCapture(CHAT_OK);
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "", messages: [{ ...USER }], tools: [] });
    const msgs = cap.bodies[0]!.messages as { role: string }[];
    expect(msgs.filter((m) => m.role === "system")).toHaveLength(0);
    expect(msgs[0]!.role).toBe("user");
  });
  it("纯空白 system（' \\n\\t '）同律省略", async () => {
    const cap = bodyCapture(CHAT_OK);
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: cap.fetch });
    await model.generate({ systemPrompt: " \n\t ", messages: [{ ...USER }], tools: [] });
    const msgs = cap.bodies[0]!.messages as { role: string }[];
    expect(msgs.filter((m) => m.role === "system")).toHaveLength(0);
    expect(msgs[0]!.role).toBe("user");
  });
  it("非空 system → 字节零变化（含首尾空白原样保留，永不 trim）", async () => {
    const cap = bodyCapture(CHAT_OK);
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "  padded sys  ", messages: [{ ...USER }], tools: [] });
    const msgs = cap.bodies[0]!.messages as { role: string; content: string }[];
    expect(msgs[0]).toEqual({ role: "system", content: "  padded sys  " });
    expect(msgs[1]).toEqual({ role: "user", content: "hi" });
  });
  it("图片请求路径同律（imageWireMessages 的 system 槽位）", async () => {
    const cap = bodyCapture(CHAT_OK);
    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "glm-4v-plus" },
      {
        fetch: cap.fetch,
        attachments: { resolveDataUrl: async (r: { attachmentId: string; mediaType: string }) => `data:${r.mediaType};base64,${r.attachmentId}` },
      },
    );
    await model.generate({
      systemPrompt: "",
      messages: [{ role: "user", content: "see", images: [{ kind: "image", ref: { kind: "image", attachmentId: "id-1", mediaType: "image/png", byteLength: 3 } }] }],
      tools: [],
    });
    const msgs = cap.bodies[0]!.messages as { role: string }[];
    expect(msgs.filter((m) => m.role === "system")).toHaveLength(0);
    expect(msgs[0]!.role).toBe("user");
  });
});

describe("调研 140 #2 — anthropic wire：空 system 字段省略", () => {
  const cfg = { apiKey: "sk-an", baseURL: "https://api.anthropic.com", model: "claude-sonnet-5" };
  it("空串 system → system 键整体省略", async () => {
    const cap = bodyCapture(AN_OK);
    const model = createAnthropicProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.system).toBeUndefined();
    expect(Object.keys(cap.bodies[0]!)).not.toContain("system");
  });
  it("纯空白 system 同律省略", async () => {
    const cap = bodyCapture(AN_OK);
    const model = createAnthropicProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "  \n", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.system).toBeUndefined();
    expect(Object.keys(cap.bodies[0]!)).not.toContain("system");
  });
  it("非空 system → 照发原样（含首尾空白）", async () => {
    const cap = bodyCapture(AN_OK);
    const model = createAnthropicProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "  be brief  ", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.system).toBe("  be brief  ");
  });
});

describe("调研 140 #2 — responses wire：空 instructions 字段省略", () => {
  const cfg = { apiKey: "sk-oai", baseURL: "https://api.openai.com/v1", model: "gpt-5.3-codex" };
  it("空串 system → instructions 键整体省略", async () => {
    const cap = bodyCapture(RS_OK);
    const model = createResponsesProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.instructions).toBeUndefined();
    expect(Object.keys(cap.bodies[0]!)).not.toContain("instructions");
  });
  it("纯空白 system 同律省略", async () => {
    const cap = bodyCapture(RS_OK);
    const model = createResponsesProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "\t ", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.instructions).toBeUndefined();
    expect(Object.keys(cap.bodies[0]!)).not.toContain("instructions");
  });
  it("非空 system → instructions 照发原样（含首尾空白）", async () => {
    const cap = bodyCapture(RS_OK);
    const model = createResponsesProvider(cfg, { fetch: cap.fetch });
    await model.generate({ systemPrompt: "  be terse  ", messages: [{ ...USER }], tools: [] });
    expect(cap.bodies[0]!.instructions).toBe("  be terse  ");
  });
});
