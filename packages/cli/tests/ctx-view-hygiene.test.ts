// 三文件存储 review 修 c：cleanup 车道的活跃会话豁免——skipAbs 保护的是活
// 跃会话的 jsonl，同一会话的 .ctx.jsonl 视图必须一并豁免（sessions 目录走
// .jsonl 后缀过滤，ctx 文件天然在候选集里）。
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectCleanableFiles } from "../src/lifecycle.js";

describe("collectCleanableFiles — 活跃会话 ctx 豁免（三文件存储 §1.2）", () => {
  it("skipAbs containing the active jsonl also spares its .ctx.jsonl sibling", async () => {
    const root = await mkdtemp(join(tmpdir(), "ctx-clean-"));
    try {
      const sessionsDir = join(root, ".wudao", "sessions");
      await mkdir(sessionsDir, { recursive: true });
      const jsonl = join(sessionsDir, "live.jsonl");
      const ctx = join(sessionsDir, "live.ctx.jsonl");
      const dead = join(sessionsDir, "dead.ctx.jsonl");
      await writeFile(jsonl, "{}\n", "utf8");
      await writeFile(ctx, "{}\n", "utf8");
      await writeFile(dead, "{}\n", "utf8");

      const out = await collectCleanableFiles(root, [jsonl]);
      const paths = out.map((e) => e.absPath);
      expect(paths).not.toContain(jsonl); // the skip itself (pre-existing)
      expect(paths).not.toContain(ctx); // the ctx sibling rides the skip
      expect(paths).toContain(dead); // a DEAD session's ctx stays cleanable
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
