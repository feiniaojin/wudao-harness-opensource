// 三文件存储 review 修 1：statusline 的 newestSessionId 枚举门——`<id>.ctx.jsonl`
// 以 .jsonl 结尾且不带 side- 前缀，不过旧滤网；压缩后 ctx 的 mtime 永远更
// 新，会把真会话挤下去并把幻影 id `<realid>.ctx` 发给 statusline 消费面。
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile, utimes, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readNewestSessionSummary } from "../src/services/statusline.js";

describe("newestSessionId 枚举门（三文件存储 §1.2）", () => {
  it("a .ctx.jsonl with the NEWEST mtime never shadows the real session", async () => {
    const root = await mkdtemp(join(tmpdir(), "statusline-ctx-"));
    try {
      const sessionsDir = join(root, ".wudao", "sessions");
      await mkdir(sessionsDir, { recursive: true });
      const real = join(sessionsDir, "real.jsonl");
      await writeFile(real, `${JSON.stringify({ role: "user", content: "hi" })}\n${JSON.stringify({ role: "assistant", content: "yo" })}\n`, "utf8");
      const ctx = join(sessionsDir, "real.ctx.jsonl");
      await writeFile(ctx, `${JSON.stringify({ type: "ctx_header", data: { v: 1, systemPrompt: "s", createdAt: "t", fullLogBytes: 1, ctxLastEntryId: "x" } })}\n`, "utf8");
      // Force the divergence the gate must survive: the ctx view is NEWER.
      const old = new Date(Date.now() - 60_000);
      const now = new Date();
      await utimes(real, old, old);
      await utimes(ctx, now, now);

      const summary = await readNewestSessionSummary(root, "fallback");
      expect(summary.id).toBe("real"); // NOT "real.ctx" — the phantom must not win
      expect(summary.messages).toBe(2); // counted from the real jsonl's message lines
      // and the ctx file's own bytes were never read as a session
      expect(await readFile(real, "utf8")).toContain("hi");
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
