// 调研 141 #1 — request_secret 的 cli 装配钉。三层：
//   1. 行式凭据卡的行为钉（PassThrough 驱动 readSecretLine：值不回显、
//      Ctrl+C 拒绝、退格编辑、prompt 头含变量名与理由）；
//   2. ask_user 描述的教育性改写钉（credentials → request_secret，绝不
//      引向把密钥贴进对话）；
//   3. 源接线钉（ω99-165 范式）：one-shot/REPL/TUI/web 四前端的挂载与
//      shell env 注入面透传。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { readSecretLine } from "../src/secret-line.js";
import { formatSecretPrompt } from "../src/secret-format.js";

const srcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../src/${rel}`, import.meta.url)), "utf8");
const coreSrcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../../core/src/${rel}`, import.meta.url)), "utf8");
const engineSrcOf = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(`../../engine/src/${rel}`, import.meta.url)), "utf8");

describe("readSecretLine（行式凭据卡）", () => {
  it("resolves the typed value and NEVER echoes it (password posture)", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const echoed: string[] = [];
    stdout.on("data", (c: Buffer) => echoed.push(String(c)));
    const p = readSecretLine(stdin as never, stdout as never, "GITHUB_TOKEN", "push the release branch");
    stdin.write("sk-live-never-echo-9f3a2b");
    stdin.write("\r");
    await expect(p).resolves.toBe("sk-live-never-echo-9f3a2b");
    const text = echoed.join("");
    // The header names the variable and the reason (the approval face)…
    expect(text).toContain("GITHUB_TOKEN");
    expect(text).toContain("push the release branch");
    // …but the value never appears in the output stream.
    expect(text).not.toContain("sk-live-never-echo-9f3a2b");
  });

  it("Ctrl+C rejects as declined (the tool's declined error path)", async () => {
    const stdin = new PassThrough();
    const p = readSecretLine(stdin as never, new PassThrough(), "GITHUB_TOKEN", "why");
    stdin.write("partial-typing");
    stdin.write("\x03");
    await expect(p).rejects.toThrow("declined");
  });

  it("backspace edits; control chars are dropped; whitespace trims", async () => {
    const stdin = new PassThrough();
    const p = readSecretLine(stdin as never, new PassThrough(), "K", "why");
    stdin.write("abc\x7fz\x01Q\r");
    await expect(p).resolves.toBe("abzQ");
    const stdin2 = new PassThrough();
    const p2 = readSecretLine(stdin2 as never, new PassThrough(), "K", "why");
    stdin2.write("  padded  \r");
    await expect(p2).resolves.toBe("padded");
  });

  it("formatSecretPrompt carries the no-echo/no-chat discipline hint", () => {
    const text = formatSecretPrompt("ANTHROPIC_API_KEY", "call the docs API");
    expect(text).toContain("ANTHROPIC_API_KEY");
    expect(text).toContain("call the docs API");
    expect(text).toContain("不回显");
  });
});

describe("ask_user 描述教育钉（141 #1）", () => {
  it("ask_user's description redirects credentials to request_secret and forbids chat pasting", () => {
    const src = coreSrcOf("tools/ask-user.ts");
    expect(src).toContain("call request_secret instead");
    expect(src).toContain("never be collected this way");
    // The old leaky use case is GONE from the legitimate-use list.
    expect(src).not.toContain("missing credentials context");
  });

  it("request_secret's own description carries the OpenHands discipline", () => {
    const src = coreSrcOf("tools/request-secret.ts");
    expect(src).toContain("NEVER put a secret value in this tool's arguments");
    expect(src).toContain("never print or echo it");
    expect(src).toContain("top-level session");
  });
});

describe("四前端装配钉（源接线，ω99-165 范式）", () => {
  it("one-shot：TTY 门控挂载 + 同一密钥库进 buildToolSet 的 shell 注入面", () => {
    const src = srcOf("index.ts");
    expect(src).toContain("createRequestSecretTool({");
    expect(src).toContain("readSecretLine(stdin, process.stdout, name, reason)");
    expect(src).toContain("sessionSecrets: () => sessionSecrets.snapshot()");
  });

  it("REPL：isPassword 凭据卡挂载 + runRepl sessionSecrets 缝", () => {
    const src = srcOf("repl.ts");
    expect(src).toContain("isPassword: true");
    expect(src).toContain("createRequestSecretTool({");
    expect(src).toContain("replSecrets");
    const index = srcOf("index.ts");
    expect(index).toContain("sessionSecrets: () => replSessionSecrets.snapshot()");
    expect(index).toContain("sessionSecrets: replSessionSecrets");
  });

  it("TUI：SecretPrompt 挂载 + ref 密钥库进 buildToolSet + 键盘所有权门", () => {
    const app = srcOf("tui/app.tsx");
    expect(app).toContain("createRequestSecretTool({ requestSecret: onSecretRequest");
    expect(app).toContain("sessionSecrets: () => sessionSecretsRef.current.snapshot()");
    expect(app).toContain("<SecretPrompt");
    const keys = srcOf("tui/app-keys.ts");
    expect(keys).toContain("K.secretPending");
    // The card component never renders the value — mask only.
    const card = srcOf("tui/secret-prompt.tsx");
    expect(card).toContain('"•".repeat(text.length)');
    expect(card).not.toContain("{text}\n");
  });

  it("web 车道：fail-closed 挂载（凭据卡 UI 是后续弧，先钉工具在场不缺席）", () => {
    const src = srcOf("ui.ts");
    expect(src).toContain("createRequestSecretTool()");
  });

  it("engine buildToolSet：sessionSecrets 缝透传到顶层 shell 与 worktree 子集", () => {
    const src = engineSrcOf("services/tools.ts");
    expect(src.match(/sessionSecrets: opts\.sessionSecrets/g)?.length).toBe(2);
  });
});
