// 调研 141 #1（OpenHands da4c7564d #18408 同形）— request_secret：会话内
// 凭据请求工具。安全不变量：**值永不入对话**——工具结果、transcript、模型
// 消息里都不出现；值只进会话内存 + shell 子进程 env overlay，会话结束即焚。
// 本文件钉四层：工具语义（ack/拒绝/无 seam fail-closed/校验/风险标注）、
// 会话密钥库、shell env 注入 + 输出遮蔽、transcript 全文断言。
import { describe, it, expect } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequestSecretTool, createSessionSecrets, createShellTool, createJsonlSessionStore, runAgentLoop } from "../src/index.js";
import type { RequestSecretFn } from "../src/index.js";
import { createScriptedModel } from "../src/ports/model-client.js";
import type { ModelClient } from "../src/ports/model-client.js";
import { runSubagent } from "../src/agents/subagent.js";

const SECRET_VALUE = "sk-live-NEVER-IN-TRANSCRIPT-9f3a2b";

const toolCallTurn = (id: string, name: string, args: Record<string, unknown>) => ({
  role: "assistant" as const,
  content: "",
  toolCalls: [{ id, name, arguments: args }],
});

describe("createSessionSecrets", () => {
  it("stores, snapshots (isolated copy), and clears — session-end death", () => {
    const secrets = createSessionSecrets();
    expect(secrets.names()).toEqual([]);
    secrets.set("GITHUB_TOKEN", SECRET_VALUE);
    expect(secrets.get("GITHUB_TOKEN")).toBe(SECRET_VALUE);
    expect(secrets.has("GITHUB_TOKEN")).toBe(true);
    const snap = secrets.snapshot();
    expect(snap["GITHUB_TOKEN"]).toBe(SECRET_VALUE);
    // The snapshot is a copy — mutating it must not reach the store.
    (snap as Record<string, string>)["GITHUB_TOKEN"] = "tampered";
    expect(secrets.get("GITHUB_TOKEN")).toBe(SECRET_VALUE);
    secrets.set("SECOND_KEY", "another");
    expect(secrets.names().sort()).toEqual(["GITHUB_TOKEN", "SECOND_KEY"]);
    secrets.clear();
    expect(secrets.names()).toEqual([]);
    expect(secrets.snapshot()).toEqual({});
  });
});

describe("createRequestSecretTool", () => {
  it("acks without the value: seam gets name+reason, store gets the value, result names only the variable", async () => {
    const secrets = createSessionSecrets();
    const seen: { name: string; reason: string }[] = [];
    const requestSecret: RequestSecretFn = async (name, reason) => {
      seen.push({ name, reason });
      return SECRET_VALUE;
    };
    const tool = createRequestSecretTool({ requestSecret, secrets });
    const result = await tool.execute({ name: "GITHUB_TOKEN", reason: "push the release branch" });
    expect(result.isError).toBeUndefined();
    expect(seen).toEqual([{ name: "GITHUB_TOKEN", reason: "push the release branch" }]);
    expect(secrets.get("GITHUB_TOKEN")).toBe(SECRET_VALUE);
    expect(result.content).toContain("GITHUB_TOKEN");
    expect(result.content).not.toContain(SECRET_VALUE);
    // The ack tells the model how to use it (env var semantics) and that it
    // was never recorded in the conversation.
    expect(result.content).toContain("environment variable");
    expect(result.content).toContain("$GITHUB_TOKEN");
  });

  it("fails closed without a seam: no interactive credential prompt, never a chat paste", async () => {
    const secrets = createSessionSecrets();
    const tool = createRequestSecretTool({ secrets });
    const result = await tool.execute({ name: "GITHUB_TOKEN", reason: "push" });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("no interactive");
    expect(result.content).not.toContain(SECRET_VALUE);
    // The refusal must teach the safe alternative — never a chat paste.
    expect(result.content).toMatch(/paste|chat|conversation/i);
    expect(secrets.names()).toEqual([]);
  });

  it("a declined seam (user dismissed) is a clean error result without the value", async () => {
    const secrets = createSessionSecrets();
    const tool = createRequestSecretTool({
      requestSecret: async () => {
        throw new Error("user declined to provide the secret");
      },
      secrets,
    });
    const result = await tool.execute({ name: "GITHUB_TOKEN", reason: "push" });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("declined");
    expect(result.content).not.toContain(SECRET_VALUE);
    expect(secrets.names()).toEqual([]);
  });

  it("an empty value counts as declined (nothing injected)", async () => {
    const secrets = createSessionSecrets();
    const tool = createRequestSecretTool({ requestSecret: async () => "   ", secrets });
    const result = await tool.execute({ name: "GITHUB_TOKEN", reason: "push" });
    expect(result.isError).toBe(true);
    expect(result.content).not.toContain("   ");
    expect(secrets.names()).toEqual([]);
  });

  it("times out with a clean error naming the timeout", async () => {
    const tool = createRequestSecretTool({
      requestSecret: () => new Promise<string>(() => {}),
      secrets: createSessionSecrets(),
      timeoutMs: 25,
    });
    const result = await tool.execute({ name: "GITHUB_TOKEN", reason: "push" });
    expect(result.isError).toBe(true);
    expect(result.content).toContain("timed out");
  });

  it("rejects malformed variable names and empty reasons before any prompting", async () => {
    const prompts: string[] = [];
    const requestSecret: RequestSecretFn = async (name) => {
      prompts.push(name);
      return SECRET_VALUE;
    };
    const tool = createRequestSecretTool({ requestSecret, secrets: createSessionSecrets() });
    for (const bad of ["1BAD", "has space", "WITH-DASH", "", "A".repeat(65)]) {
      const r = await tool.execute({ name: bad, reason: "why" });
      expect(r.isError, `name "${bad}" must be rejected`).toBe(true);
    }
    const noReason = await tool.execute({ name: "GITHUB_TOKEN", reason: "" });
    expect(noReason.isError).toBe(true);
    // None of the rejected calls may have reached the user-facing seam.
    expect(prompts).toEqual([]);
  });

  it("declares honest risk flags: not read-only, not concurrency-safe, not destructive, not open-world", () => {
    const tool = createRequestSecretTool({ secrets: createSessionSecrets() });
    expect(tool.isReadOnly?.({})).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
    expect(tool.isDestructive?.({})).toBe(false);
    expect(tool.isOpenWorld?.({})).toBe(false);
  });
});

describe("shell × request_secret: env overlay + output redaction", () => {
  const root = mkdtempSync(join(tmpdir(), "wudao-request-secret-"));

  it("injects the session secret as a child env var (survives the credential scrub by design)", async () => {
    const secrets = createSessionSecrets();
    secrets.set("SECRET_X_FOR_TEST", SECRET_VALUE);
    const tool = createShellTool({ workspaceRoot: root, sessionSecrets: () => secrets.snapshot() });
    // Report presence WITHOUT printing the value (printenv would print it —
    // the next test pins that redaction).
    const res = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SECRET_X_FOR_TEST !== undefined ? 'SET' : 'MISSING')\"" });
    expect(res.content).toContain("SET");
    expect(res.content).not.toContain(SECRET_VALUE);
  });

  it("redacts the secret value from shell output (echo/printenv cannot leak it into history)", async () => {
    const secrets = createSessionSecrets();
    secrets.set("SECRET_X_FOR_TEST", SECRET_VALUE);
    const tool = createShellTool({ workspaceRoot: root, sessionSecrets: () => secrets.snapshot() });
    const res = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SECRET_X_FOR_TEST || 'MISSING')\"" });
    expect(res.content).not.toContain(SECRET_VALUE);
    // The redaction marker names the variable so the model knows it IS set.
    expect(res.content).toContain("$SECRET_X_FOR_TEST");
  });

  it("no provider = no overlay and no redaction machinery: the credential scrub stands untouched", async () => {
    const prev = process.env.MY_SERVICE_API_KEY;
    process.env.MY_SERVICE_API_KEY = "leak-me";
    try {
      const tool = createShellTool({ workspaceRoot: root });
      const res = await tool.execute({ command: "node -e \"process.stdout.write(process.env.MY_SERVICE_API_KEY || 'NONE')\"" });
      expect(res.content).toContain("NONE");
    } finally {
      if (prev === undefined) delete process.env.MY_SERVICE_API_KEY;
      else process.env.MY_SERVICE_API_KEY = prev;
    }
  });

  it("a secret set AFTER tool construction is visible (the provider is read per call)", async () => {
    const secrets = createSessionSecrets();
    const tool = createShellTool({ workspaceRoot: root, sessionSecrets: () => secrets.snapshot() });
    const before = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SECRET_LATE || 'MISSING')\"" });
    expect(before.content).toContain("MISSING");
    secrets.set("SECRET_LATE", SECRET_VALUE);
    const after = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SECRET_LATE !== undefined ? 'SET' : 'MISSING')\"" });
    expect(after.content).toContain("SET");
  });

  it("short values (<8 chars) are not redacted from output (blast-radius guard)", async () => {
    const secrets = createSessionSecrets();
    secrets.set("SHORT_SECRET", "abc");
    const tool = createShellTool({ workspaceRoot: root, sessionSecrets: () => secrets.snapshot() });
    const res = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SHORT_SECRET || 'MISSING')\"" });
    // Injected…
    expect(res.content).toContain("abc");
    // …but not redacted (the guard keeps common short strings from mangling output).
    expect(res.content).not.toContain("$SHORT_SECRET");
  });

  it("secrets.clear() (session end) removes the injection", async () => {
    const secrets = createSessionSecrets();
    secrets.set("SECRET_X_FOR_TEST", SECRET_VALUE);
    const tool = createShellTool({ workspaceRoot: root, sessionSecrets: () => secrets.snapshot() });
    secrets.clear();
    const res = await tool.execute({ command: "node -e \"process.stdout.write(process.env.SECRET_X_FOR_TEST !== undefined ? 'SET' : 'MISSING')\"" });
    expect(res.content).toContain("MISSING");
  });
});

describe("transcript safety — full loop, real JSONL store", () => {
  it("the value appears in NEITHER the session JSONL bytes NOR any model-visible message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "wudao-request-secret-jsonl-"));
    try {
      const store = createJsonlSessionStore(dir);
      const secrets = createSessionSecrets();
      const requestSecret: RequestSecretFn = async () => SECRET_VALUE;
      const requestSecretTool = createRequestSecretTool({ requestSecret, secrets });
      const shell = createShellTool({ workspaceRoot: dir, sessionSecrets: () => secrets.snapshot() });
      const model: ModelClient = createScriptedModel([
        toolCallTurn("s1", "request_secret", { name: "GITHUB_TOKEN", reason: "push the release branch" }),
        toolCallTurn("s2", "shell", { command: "node -e \"process.stdout.write(process.env.GITHUB_TOKEN || 'MISSING')\"" }),
        { role: "assistant", content: "done" },
      ]);
      const state = {
        systemPrompt: "test",
        messages: [{ role: "user" as const, content: "publish" }],
        tools: [requestSecretTool, shell],
        status: "idle" as const,
      };
      const gen = runAgentLoop(state, model, { maxTurns: 10, canUseTool: async () => ({ behavior: "allow" as const }) });
      for await (const _event of gen) { void _event; }

      // Every persisted-eligible message is value-free…
      for (const m of state.messages) {
        expect(JSON.stringify(m), `message must not carry the secret: ${m.role}`).not.toContain(SECRET_VALUE);
      }
      // …including the shell result that printed it (redaction marker instead).
      const toolMessages = state.messages.filter((m) => m.role === "tool");
      expect(toolMessages.length).toBe(2);
      const ack = toolMessages[0];
      const shellResult = toolMessages[1];
      expect(String((ack as { content?: unknown }).content)).toContain("GITHUB_TOKEN");
      expect(String((shellResult as { content?: unknown }).content)).toContain("$GITHUB_TOKEN");

      // The real persistence layer: write every message the way the harness
      // does, then full-text the JSONL bytes.
      for (const m of state.messages) {
        await store.append("sess", m);
      }
      const files = await store.load("sess");
      expect(files.length).toBe(state.messages.length);
      const raw = readFileSync(join(dir, "sess.jsonl"), "utf8");
      expect(raw).not.toContain(SECRET_VALUE);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("request_secret inside a forked subagent", () => {
  it("keeps the tool in the fork's array (byte-stable) but refuses execution fail-closed", async () => {
    const secrets = createSessionSecrets();
    const secretTool = createRequestSecretTool({ requestSecret: async () => SECRET_VALUE, secrets });
    const inputs: { tools: { name: string }[]; messages: { role: string; content: string }[] }[] = [];
    const model = createScriptedModel([
      toolCallTurn("a1", "request_secret", { name: "GITHUB_TOKEN", reason: "why" }),
      { role: "assistant", content: "did without it" },
    ]);
    const wrapped = {
      generate: async (input: Parameters<ModelClient["generate"]>[0]) => {
        inputs.push({
          tools: input.tools.map((t) => ({ name: t.name })),
          messages: [...input.messages] as { role: string; content: string }[],
        });
        return model.generate(input);
      },
    };
    const answer = await runSubagent({
      model: wrapped,
      allTools: [secretTool],
      subagentType: { name: "fork", description: "", systemPrompt: "fork", toolNames: [] },
      prompt: "forked work",
      loopOptions: { maxTurns: 20 },
      forkFrom: {
        systemPrompt: "parent prompt",
        tools: [secretTool],
        messages: [{ role: "user", content: "parent turn" }],
      },
    });
    expect(answer).toContain("did without it");
    expect(inputs[0]?.tools.map((t) => t.name)).toContain("request_secret");
    const refusal = inputs[1]?.messages.find(
      (m) => m.role === "tool" && m.content.includes("request_secret"),
    );
    expect(refusal?.content).toContain("unavailable inside a forked subagent");
    expect(secrets.names()).toEqual([]);
  });
});
