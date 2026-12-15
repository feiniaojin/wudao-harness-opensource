// 调研 141 #2（MiMo-Code 128adcb7）: 技能目录 live 化 — driver/REPL 接线面
// 测试先行。
//
// 钉的契约（需求源 docs/research/141-deepmine-backlog-2026-12-16.md #2）：
//  · 技能目录出现在 user-turn 提醒帧，system prompt 字节不含它；
//  · 新增技能文件 → 下一 run 的 delta 帧（只含增量）；
//  · mtime 不变零重扫（engine 侧 skill-catalog-live.test.ts 钉 readFileSync
//    计数；这里钉接线端：无变化的第二 run 不再追加帧——零字节）；
//  · 重扫单飞（engine 侧钉）；
//  · 空目录零注入；
//  · 前缀字节稳定（注入前后 system prompt 全等）。
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildTool, createScriptedModel } from "@wudao-org/core";
import type { Tool } from "@wudao-org/core";
import { summarizeToolCall } from "../src/log.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver, AgentDriverOptions } from "../src/driver/agent-driver.js";
import { SKILL_CATALOG_ENTRY_MARKER, SKILL_CATALOG_DELTA_MARKER } from "@wudao-org/engine/services/skill-catalog";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const params = {
  type: "object" as const,
  properties: { path: { type: "string" as const } },
  required: ["path"],
  additionalProperties: false,
};

function stubReadTool(content = "CONTENT"): Tool {
  return buildTool({
    name: "read_file",
    description: "stub read",
    parameters: params,
    execute: async () => ({ content }),
  });
}

async function tmpWs(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wudao-skcat-drv-"));
  await mkdir(join(dir, ".wudao", "sessions"), { recursive: true });
  return dir;
}

async function writeSkill(ws: string, name: string, description = `${name} skill`): Promise<void> {
  const dir = join(ws, ".wudao", "skills", name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n---\n\n${name} body.\n`, "utf8");
}

const makeDriver = (opts: Partial<AgentDriverOptions>): AgentDriver =>
  createAgentDriver({
    model: createScriptedModel([{ role: "assistant", content: "ok" }]),
    tools: [stubReadTool()],
    systemPrompt: "s",
    summarize: summarizeToolCall,
    ...opts,
  });

const settle = async (d: AgentDriver): Promise<void> => {
  await until(() => d.isIdle(), "driver idle");
};

describe("141 #2 — skill catalog as persisted user-turn frames (driver)", () => {
  it("首帧 entry：技能目录在 user-turn 提醒帧，system prompt 字节不含它", async () => {
    const ws = await tmpWs();
    try {
      await writeSkill(ws, "alpha");
      const skills: AgentDriverOptions["skills"] = (await import("../src/skills.js")).loadSkills(ws, () => {}, {
        ...process.env,
        WUDAO_GLOBAL_HOME: join(ws, "no-global"),
      });
      expect(skills?.map((s) => s.name)).toEqual(["alpha"]);
      const d = makeDriver({ workspaceRoot: ws, skills, sessionId: "skcat-entry" });
      d.submit("hello");
      await settle(d);
      const frames = d.state.messages.filter((m) => m.role === "user" && m.content.startsWith(`${SKILL_CATALOG_ENTRY_MARKER}\n`));
      expect(frames).toHaveLength(1);
      expect(frames[0]?.content).toContain("- name: alpha — alpha skill (path: .wudao/skills/alpha/SKILL.md)");
      // system prompt 字节不含目录（提示词由外部冻结面持有，这里钉 state 面）。
      expect(d.state.systemPrompt.includes("<available_skills>")).toBe(false);
      d.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("空目录零注入：无技能 → 零帧零字节", async () => {
    const ws = await tmpWs();
    try {
      const d = makeDriver({ workspaceRoot: ws, skills: [], sessionId: "skcat-empty" });
      d.submit("hello");
      await settle(d);
      expect(d.state.messages.some((m) => m.content.includes("skill_catalog"))).toBe(false);
      d.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("新增技能文件 → 下一 run 的 delta 帧（只含增量）；未变 run 零新帧（前缀字节稳定）", async () => {
    const ws = await tmpWs();
    try {
      const env = { ...process.env, WUDAO_GLOBAL_HOME: join(ws, "no-global") };
      await writeSkill(ws, "alpha");
      const skillsMod = await import("../src/skills.js");
      let skills = skillsMod.loadSkills(ws, () => {}, env);
      const d = makeDriver({ workspaceRoot: ws, skills, sessionId: "skcat-delta" });
      d.submit("turn one");
      await settle(d);
      const promptAfterEntry = d.state.systemPrompt;
      // 模拟磁盘新增 + swap 缝刷新（rescan 后 fresh.skills 到达）。
      await writeSkill(ws, "beta");
      const fresh = skillsMod.loadSkills(ws, () => {}, env);
      d.replaceExtensions({ skills: fresh });
      skills = fresh;
      d.submit("turn two");
      await settle(d);
      const deltas = d.state.messages.filter((m) => m.role === "user" && m.content.startsWith(`${SKILL_CATALOG_DELTA_MARKER}\n`));
      expect(deltas).toHaveLength(1);
      expect(deltas[0]?.content).toContain("- name: beta — beta skill (path: .wudao/skills/beta/SKILL.md)");
      expect(deltas[0]?.content).not.toContain("alpha skill"); // 只含增量
      // 前缀字节稳定：两 run 之间 system prompt 未动。
      expect(d.state.systemPrompt).toBe(promptAfterEntry);
      // 未变的第三 run：零新帧（零字节）。
      d.submit("turn three");
      await settle(d);
      const frames3 = d.state.messages.filter((m) => m.content.startsWith(SKILL_CATALOG_ENTRY_MARKER) || m.content.startsWith(SKILL_CATALOG_DELTA_MARKER));
      expect(frames3).toHaveLength(2); // entry + delta，无第三帧
      d.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });

  it("legacy 会话迁移：旧 system prompt 携带目录块 → 首调剥离 + entry 帧（一次冷转）", async () => {
    const ws = await tmpWs();
    try {
      await writeSkill(ws, "alpha");
      const skillsMod = await import("../src/skills.js");
      const skills = skillsMod.loadSkills(ws, () => {}, { ...process.env, WUDAO_GLOBAL_HOME: join(ws, "no-global") });
      // 旧世界形状：system prompt 尾段携带 <available_skills>（M27~141 之前的冻结快照）。
      const legacyPrompt = `BASE PROMPT${skillsMod.skillsPromptSection(skills ?? [])}`;
      const d = makeDriver({ workspaceRoot: ws, skills, systemPrompt: legacyPrompt, sessionId: "skcat-legacy" });
      d.submit("hello");
      await settle(d);
      // 剥离：旧目录块离开 system prompt（此后字节稳定）。
      expect(d.state.systemPrompt).toBe("BASE PROMPT");
      expect(d.state.systemPrompt.includes("<available_skills>")).toBe(false);
      // 迁移语义：目录改由 entry 帧宣告（模型可见性不丢）。
      const frames = d.state.messages.filter((m) => m.content.startsWith(`${SKILL_CATALOG_ENTRY_MARKER}\n`));
      expect(frames).toHaveLength(1);
      d.dispose();
    } finally {
      await rm(ws, { recursive: true, force: true });
    }
  });
});
