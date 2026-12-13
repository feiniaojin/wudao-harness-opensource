import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  forkSessionFile,
  FORK_CACHE_VERSION,
} from "../src/services/fork-session.js";

// 采纳队列末批 Item 3（Qwen Code r8 形）：fork 时的缓存参数快照。
// Qwen Code 在 fork 时快照 cache 参数（版本、会话归属）；wudao 的对位：
// forkSessionFile 在字节复制之后向新会话 JSONL **追加**一条通用
// fork_stamp 条目（append-only 元数据）：{ type, forkedAtSessionId,
// cacheVersion, at }。未来的缓存分析工具据此知道这个会话从另一个 fork
// 而来、可能与源会话共享前缀缓存状态（cacheVersion 是戳格式的版本号，
// 形状演进时旧戳仍可判读）。父文件字节永不动。
function tmpSessionsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "wudao-fork-stamp-"));
  mkdirSync(join(dir, "sessions"), { recursive: true });
  return join(dir, "sessions");
}

function writeSampleSession(dir: string, id: string): string {
  const lines = [
    JSON.stringify({ type: "model_change", model: "deepseek-chat", provider: "deepseek", at: "2026-12-12T00:00:00.000Z" }),
    JSON.stringify({ role: "user", content: "fix the bug", uuid: "u1" }),
    JSON.stringify({ role: "assistant", content: "fixed", parentUuid: "u1" }),
  ];
  const bytes = `${lines.join("\n")}\n`;
  writeFileSync(join(dir, `${id}.jsonl`), bytes, "utf8");
  return bytes;
}

describe("forkSessionFile — cache-param stamp (Qwen Code r8)", () => {
  it("appends a fork_stamp entry carrying the source id and cache version", async () => {
    const dir = tmpSessionsDir();
    try {
      const before = writeSampleSession(dir, "src01");
      const result = await forkSessionFile(dir, "src01", "fork01");
      expect(result.newId).toBe("fork01");
      const after = readFileSync(join(dir, "fork01.jsonl"), "utf8");
      // The copy rides first, byte-for-byte; the stamp is APPENDED after it.
      expect(after.startsWith(before)).toBe(true);
      const appended = after.slice(before.length);
      expect(appended.endsWith("\n")).toBe(true);
      const stamp = JSON.parse(appended.trim()) as {
        type?: string;
        forkedAtSessionId?: string;
        cacheVersion?: number;
        at?: string;
      };
      expect(stamp.type).toBe("fork_stamp");
      expect(stamp.forkedAtSessionId).toBe("src01");
      expect(stamp.cacheVersion).toBe(FORK_CACHE_VERSION);
      expect(typeof stamp.at).toBe("string");
      // The stamp is a GENERIC session entry — no role field (never a
      // conversational message; loaders skip it like model_change).
      expect("role" in stamp).toBe(false);
      // The parent did not move a byte.
      expect(readFileSync(join(dir, "src01.jsonl"), "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("double-forking stamps each new file with its own source id", async () => {
    const dir = tmpSessionsDir();
    try {
      writeSampleSession(dir, "root01");
      await forkSessionFile(dir, "root01", "branchA");
      await forkSessionFile(dir, "branchA", "branchB");
      const lines = readFileSync(join(dir, "branchB.jsonl"), "utf8").trim().split("\n");
      const stamps = lines
        .map((l) => JSON.parse(l) as { type?: string; forkedAtSessionId?: string })
        .filter((e) => e.type === "fork_stamp");
      // branchB carries its OWN stamp (forked from branchA) — the stamp that
      // rode branchA's file was copied along too, so BOTH survive in order.
      expect(stamps).toHaveLength(2);
      expect(stamps[0]!.forkedAtSessionId).toBe("root01");
      expect(stamps[1]!.forkedAtSessionId).toBe("branchA");
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
