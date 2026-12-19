// 用户报障 12-18（skill_catalog 条目泄漏 + 回合总结卡排在回复之前）——
// driver 级 resume 回归。实录形（wudao-mxr33yna）：散文轮的文件序是
// user → run_stats_receipt → [language]/[reasoning-language]/[skill_catalog
// entry] 帧 → assistant（收据在驱动收束缝落盘，本回合消息由宿主
// onRunComplete 尾随落盘）。验收：
//   ① 流里零 skill-catalog-state / <available_skills> / [skill_catalog 文本；
//   ② 工具/结果卡照常渲染（入参 + 配对 resultPreview）；
//   ③ 视图序 = user → assistant → 总结卡（收据读侧重建归位回合尾）；
//   ④ append-only——resume 后盘上原行原样（帧行逐字节保留，模型面
//      announcedSkillCatalog 仍能从消息数组重建已宣告态）。
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, createScriptedModel } from "@wudao-org/core";
import type { AgentMessage, SessionEntry } from "@wudao-org/core";
import { summarizeToolCall } from "../src/services/log.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";
import { skillCatalogEntryText, announcedSkillCatalog } from "../src/services/skill-catalog.js";
import type { LoadedSkill } from "../src/services/skills.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const sk = (name: string): LoadedSkill => ({
  name,
  description: `${name} does things`,
  filePath: `/ws/.claude/skills/${name}/SKILL.md`,
  relPath: `.claude/skills/${name}/SKILL.md`,
  content: `---\nname: ${name}\ndescription: ${name} does things\n---\nbody`,
});

const u = (content: string): AgentMessage => ({ role: "user", content });
const a = (content: string): AgentMessage => ({ role: "assistant", content });

/** 实录文件形：散文轮（收据先行 + 帧尾随）+ 工具轮（屏障形，帧在轮首）。 */
async function seedLeakedSession(dir: string): Promise<{ id: string; lines: string[] }> {
  const frameText = skillCatalogEntryText([sk("humanize-zh")])!;
  const entries: SessionEntry[] = [
    { type: "wudao_meta", data: { formatVersion: 1 } },
    u("你好"),
    { type: "run_stats_receipt", data: { text: "耗时 1.6s · 模型 1.5s" } },
    u("[language: respond in Chinese]"),
    u("[reasoning-language: 全部思考文本从第一个字起使用简体中文]"),
    u(frameText),
    a("你好！我在这儿。"),
    // 工具轮：帧跟在 user 之后（屏障形——assistant(toolCalls)/tool 由
    // pre-dispatch 屏障先于收据落盘），收据在本轮尾。
    u("看看状态"),
    u(frameText),
    {
      role: "assistant", content: "",
      toolCalls: [{ id: "c1", name: "shell", arguments: { command: "git status --short" } }],
    },
    { role: "tool", toolCallId: "c1", name: "shell", content: "$ git status --short\n M a.ts\n[exit 0]" },
    a("改了一处"),
    { type: "run_stats_receipt", data: { text: "耗时 3.2s · 模型 1.1s · 工具 2.1s (1 次)" } },
  ];
  const store = createJsonlSessionStore(dir);
  const id = "wudao-mtestcase-0001";
  for (const e of entries) {
    if ("role" in e) await store.append(id, e as AgentMessage);
    else await store.appendEntry(id, e);
  }
  const lines = (await readFile(join(dir, `${id}.jsonl`), "utf8")).split("\n").filter((l) => l !== "");
  return { id, lines };
}

describe("用户报障 12-18 —— skill_catalog 条目 resume 泄漏（driver 级）", () => {
  it("resume 后：零泄漏文本；工具卡带配对结果；总结卡在回复之后；盘上帧行原样", async () => {
    const root = await mkdtemp(join(tmpdir(), "wudao-skillcat-resume-"));
    const dir = join(root, ".wudao", "sessions");
    await mkdir(dir, { recursive: true });
    try {
      const { id, lines } = await seedLeakedSession(dir);
      const model = createScriptedModel([{ role: "assistant", content: "ok" }]);
      const driver: AgentDriver = createAgentDriver({
        systemPrompt: "s",
        summarize: summarizeToolCall,
        model,
        tools: [],
        workspaceRoot: root,
      });
      const outcome = await driver.resume(id);
      expect(outcome).toEqual({ ok: true });
      await until(() => driver.getHistory().some((e) => e.kind === "notice"), "resume notice");

      const history = driver.getHistory();
      const flat = JSON.stringify(history);

      // ① 零泄漏：视图流里不见 skill-catalog-state / available_skills / 标记头。
      expect(flat.includes("skill-catalog-state")).toBe(false);
      expect(flat.includes("<available_skills>")).toBe(false);
      expect(flat.includes("[skill_catalog entry]")).toBe(false);

      // ② 工具卡在场：真实入参 + toolCallId 配对的 resultPreview。
      const tools = history.filter((e) => e.kind === "tool") as readonly { name: string; summary: string; resultPreview: string }[];
      expect(tools).toEqual([{
        kind: "tool",
        name: "shell",
        summary: "git status --short",
        resultPreview: "$ git status --short\n M a.ts\n[exit 0]",
      }] as unknown as readonly { name: string; summary: string; resultPreview: string }[]);

      // ③ 视图序：user → assistant → 总结卡（散文轮收据归位到回复之后）。
      const kinds = history.map((e) => e.kind);
      const proseTurn = kinds.slice(0, 5);
      expect(proseTurn).toEqual(["divider", "user", "assistant", "notice", "user"]);
      expect((history[3] as { text: string }).text).toBe("耗时 1.6s · 模型 1.5s");
      // 工具轮的收据在其回合尾（工具卡+回复之后）；尾行是 resumeFn 的
      // 「↪ 已恢复」通知。
      expect(kinds.slice(4, 8)).toEqual(["user", "tool", "assistant", "notice"]);
      expect(kinds[kinds.length - 1]).toBe("notice");

      // ④ append-only：盘上原行仍是文件前缀（resume 只追加，不改写）；
      //    帧行逐字节保留——模型面（announcedSkillCatalog）仍可重建已宣告态。
      const after = (await readFile(join(dir, `${id}.jsonl`), "utf8")).split("\n").filter((l) => l !== "");
      expect(after.slice(0, lines.length)).toEqual(lines);
      // JSONL 行是转义单行——按帧标记 + 机器重放行的前缀找（帧行仍在盘上）。
      expect(after.filter((l) => l.includes("skill-catalog-state")).length).toBeGreaterThanOrEqual(2);
      const roleMsgs = after
        .map((l) => JSON.parse(l) as unknown)
        .filter((e): e is AgentMessage => typeof e === "object" && e !== null && "role" in e);
      expect(announcedSkillCatalog(roleMsgs)?.get("humanize-zh")).toBeDefined();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
