// 三文件存储 spec §4.1 / 步骤 1 —— resume 投影端到端语义（真实 resume 路径）。
// 一个落盘会话含 2 条摘要 + 尾巴，经 resolveSession（CLI 的 --resume 真路径）
// 恢复后，live history = 最后一条摘要 + 其后消息 —— 不是旧链式投影的
// 「第一条摘要起全保留」（那是把已被后续摘要折掉的原文复活回 2.14M token
// 的 bug 形状，见 docs/research/35-pet-lane-compaction-diagnosis.md §一）。
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtemp, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, SUMMARY_MARKER, type AgentMessage } from "@wudao-org/core";
import { resolveSession } from "../src/cli-main-helpers.js";

const marker = (text: string): AgentMessage => ({ role: "user", content: `${SUMMARY_MARKER} ${text}` });
const msg = (text: string): AgentMessage => ({ role: "user", content: text });

let sessionsDir = "";
let ws = "";
beforeAll(async () => {
  ws = await realpath(await mkdtemp(join(tmpdir(), "s3f-res-")));
  sessionsDir = join(ws, ".wudao", "sessions");
});
afterAll(async () => {
  await rm(ws, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("resolveSession 的最新窗口投影（三文件 spec §4.1 / 步骤 1）", () => {
  it("① 2 条摘要 + 尾巴 → resume 结果 = 最后一条摘要 + 尾巴（不是第一条切片）", async () => {
    const store = createJsonlSessionStore(sessionsDir);
    const sid = "wudao-s3fres";
    const script: readonly AgentMessage[] = [
      msg("ancient turn 1"),
      marker("summary one"),
      msg("window one tail"),
      marker("summary two"),
      msg("final window message"),
      { role: "assistant", content: "final answer" },
    ];
    for (const m of script) await store.append(sid, m);
    const resolved = await resolveSession(["wudao", "--resume", sid], store, sessionsDir);
    expect(resolved.fresh).toBe(false);
    expect(resolved.history.map((m) => m.content)).toEqual([
      `${SUMMARY_MARKER} summary two`,
      "final window message",
      "final answer",
    ]);
    // 反钉：被第二条摘要折掉的窗口一内容绝不复活。
    const flattened = resolved.history.map((m) => m.content).join("\n");
    expect(flattened).not.toContain("summary one");
    expect(flattened).not.toContain("window one tail");
    expect(flattened).not.toContain("ancient turn 1");
  });

  it("② 无摘要的未压缩会话 → 原样返回（字节不变）", async () => {
    const store = createJsonlSessionStore(sessionsDir);
    const sid = "wudao-s3fplain";
    const script: readonly AgentMessage[] = [msg("q1"), { role: "assistant", content: "a1" }, msg("q2")];
    for (const m of script) await store.append(sid, m);
    const resolved = await resolveSession(["wudao", "--resume", sid], store, sessionsDir);
    expect(resolved.history.map((m) => m.content)).toEqual(["q1", "a1", "q2"]);
  });
});
