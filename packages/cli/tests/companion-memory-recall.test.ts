// M-Fly L91 —— 记忆回取工具的验收：脑给指针与引用（L88），皮层用这个工具把话
// 取全（最后这一公里）。纪律：只读、零网络、确定性排序、查不到就直说。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import { createMemoryRecallTool, rankMemories, topicLabelOf } from "@wudao-org/companion-wiring/memory-recall";

let root = "";
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "wudao-mem-recall-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

describe("M-Fly L91 — 记忆回取工具", () => {
  it("话题标签映射：记账键名不上模型面（表外给空）", () => {
    expect(topicLabelOf("wander:free-association")).toBe("神游");
    expect(topicLabelOf("memory:self:distill")).toBe("自省");
    expect(topicLabelOf("memory:reflect:task-red")).toBe("回头想");
    expect(topicLabelOf("drive:hotchat:trending")).toBe("看世界");
    expect(topicLabelOf("dream")).toBe("梦");
    expect(topicLabelOf("weird:thing")).toBe("");
  });

  it("rankMemories：分数降序 → 时刻降序 → id 升序；无重合不命中；limit 生效", () => {
    const cands = [
      { label: "看世界", atMs: 1000, id: "b", text: "今天看世界的风很冷" },
      { label: "看世界", atMs: 2000, id: "a", text: "看世界 看世界 看世界" },
      { label: "神游", atMs: 3000, id: "c", text: "空中的念头发亮" },
    ];
    const hits = rankMemories(cands, "看世界", 3);
    expect(hits[0]!.candidate.id).toBe("a"); // 覆盖查询词更多 → 分高
    expect(hits.map((h) => h.candidate.id)).not.toContain("c"); // 无重合不命中
    expect(rankMemories(cands, "不存在的词", 3)).toEqual([]);
    expect(rankMemories(cands, "看世界", 1)).toHaveLength(1);
    // 确定性：同输入两次调用同序。
    const again = rankMemories(cands, "看世界", 3);
    expect(again.map((h) => h.candidate.id)).toEqual(hits.map((h) => h.candidate.id));
  });

  it("工具：查自己的旧念头/日记/主人说的话；查不到直说；空 query 报错", async () => {
    const store = createCompanionStore(root);
    await store.thoughts.append({
      id: "thought-1", topic: "wander:free-association",
      text: "那天看世界的风很冷，我记着", createdAtMs: Date.UTC(2026, 10, 24, 3, 10),
    });
    await store.journal.append({
      dayUtc: "2026-11-24", topic: "dream", merged: 0,
      headline: "梦里又把看世界那条路走了一遍", importance: 0.5,
    });
    await store.events.append({
      sourceId: "user-chat-1", kind: "user-chat",
      payload: { text: "看世界这个事我听着呢" }, atMs: Date.UTC(2026, 10, 24, 4, 0),
    });
    const tool = createMemoryRecallTool(store);
    const r = await tool.execute({ query: "看世界" }, {} as never);
    const content = (r as { content: string }).content;
    expect((r as { isError?: boolean }).isError).not.toBe(true);
    expect(content).toContain("那天看世界的风很冷");
    expect(content).toContain("梦里又把看世界那条路走了一遍");
    expect(content).toContain("看世界这个事我听着呢");
    // 查不到 → 直说（不是错误，也不是编造）。
    const miss = await tool.execute({ query: "量子力学" }, {} as never);
    expect((miss as { isError?: boolean }).isError).not.toBe(true);
    expect((miss as { content: string }).content).toContain("没找到");
    // 空 query → 参数错（明确报错，不静默）。
    const bad = await tool.execute({ query: "   " }, {} as never);
    expect((bad as { isError?: boolean }).isError).toBe(true);
  });

  it("工具是只读的：查完账本一行不多一行不少", async () => {
    const store = createCompanionStore(root);
    await store.thoughts.append({
      id: "thought-1", topic: "wander:free-association", text: "看世界", createdAtMs: Date.UTC(2026, 10, 24, 3, 10),
    });
    const before = await store.thoughts.list();
    const tool = createMemoryRecallTool(store);
    await tool.execute({ query: "看世界" }, {} as never);
    expect(await store.thoughts.list()).toEqual(before);
    expect(tool.isReadOnly?.({ query: "看世界" })).toBe(true);
  });
});
