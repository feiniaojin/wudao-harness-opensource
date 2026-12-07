// 2026-12-04 车道归属（报障「主窗把小精灵的记忆拿过来了」）：宠物车道
// 的守夜日记与主车道的工作知识曾共享一个 LTS 库——主车道 boot 注入把
// 精灵的自述读进上下文（模型用守夜人口吻说话）。车道各开各库。
import { describe, it, expect } from "vitest";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { longtermMemoryDir, openLongtermMemoryStore, createLongtermMemoryRuntime } from "../src/longterm-memory.js";

const roots: string[] = [];
const ws = (): string => { const r = mkdtempSync(join(tmpdir(), "wudao-lts-lane-")); roots.push(r); return r; };

describe("长期记忆库车道归属", () => {
  it("目录分车道：main=.wudao/memory/，pet=.wudao/memory/pet/，缺省=main", () => {
    const root = ws();
    try {
      expect(longtermMemoryDir(root)).toBe(join(root, ".wudao", "memory"));
      expect(longtermMemoryDir(root, "pet")).toBe(join(root, ".wudao", "memory", "pet"));
      expect(longtermMemoryDir(root, "main")).toBe(join(root, ".wudao", "memory"));
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("写入互不可见：pet 库的条目不在 main 库文件里（串道即红）", async () => {
    const root = ws();
    try {
      const pet = openLongtermMemoryStore(root, "pet");
      await pet.save({ kind: "fact", text: "守人第七夜：孤独 0.40", tags: ["守人"] });
      const main = openLongtermMemoryStore(root);
      await main.save({ kind: "fact", text: "Three.js r160 程序化玫瑰", tags: ["demo"] });
      const mainRaw = readFileSync(join(root, ".wudao", "memory", "memory.jsonl"), "utf8");
      const petRaw = readFileSync(join(root, ".wudao", "memory", "pet", "memory.jsonl"), "utf8");
      expect(mainRaw).not.toContain("守人"); // 精灵日记不进主库
      expect(petRaw).not.toContain("Three.js"); // 工作知识不进精灵库
      expect(existsSync(join(root, ".wudao", "memory", "pet", "memory.jsonl"))).toBe(true);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  it("runtime 随车道开库：pet 的注入块只来自精灵库", async () => {
    const root = ws();
    try {
      await openLongtermMemoryStore(root, "pet").save({ kind: "fact", text: "第五问预写档判据：用户先开口则作废", tags: ["守人"] });
      const rt = await createLongtermMemoryRuntime({ workspaceRoot: root, enabled: true, lane: "pet" });
      const mainRt = await createLongtermMemoryRuntime({ workspaceRoot: root, enabled: true });
      // 注入块在首个真实用户消息时冻结（injectAtFirstRun）——用同款缝触发。
      const state = { systemPrompt: "base", messages: [{ role: "user" as const, content: "第五问预写档还执行吗" }] };
      rt.injectAtFirstRun(state as never);
      const mainState = { systemPrompt: "base", messages: [{ role: "user" as const, content: "第五问预写档还执行吗" }] };
      mainRt.injectAtFirstRun(mainState as never);
      expect(state.systemPrompt).toContain("第五问"); // 精灵库命中
      expect(mainState.systemPrompt).not.toContain("第五问"); // 主车道注入看不见它——报障的正钉
      expect(mainState.systemPrompt).toBe("base"); // 主库空命中=零注入（字节稳定）
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});
