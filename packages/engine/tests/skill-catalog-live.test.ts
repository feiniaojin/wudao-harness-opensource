// 调研 141 #2（MiMo-Code 128adcb7）: 技能目录 live 化 — 测试先行。
//
// 需求源：docs/research/141-deepmine-backlog-2026-12-16.md adopt-now #2——
// 目录从 system 尾段搬进持久化 user-turn 提醒帧（首帧全量 + 后续 delta），
// system prompt 回到字节稳定（前缀缓存全保）；stat 键缓存（指纹不变零
// 重扫）；票根单飞（in-flight 重扫合并）；空目录零注入零字节。
//
// 本文件钉 SERVICE 面（纯渲染/重放/diff + 扫描器）。driver/REPL 接线面在
// cli 侧测试（skills/agent-driver 家族）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as nodeFs from "node:fs";
import type { AgentMessage } from "@wudao-org/core";
import {
  SKILL_CATALOG_ENTRY_MARKER,
  SKILL_CATALOG_DELTA_MARKER,
  skillCatalogEntryText,
  skillCatalogDeltaText,
  skillCatalogFrameFor,
  announcedSkillCatalog,
  createSkillCatalogScanner,
  skillCatalogStatKey,
  resetSkillCatalogCaches,
  type SkillCatalogFs,
  type SkillCatalogScanInputs,
} from "../src/services/skill-catalog.js";
import { loadSkills, skillsPromptSection } from "../src/services/skills.js";
import type { LoadedSkill } from "../src/services/skills.js";
import { buildSystemPrompt } from "../src/services/prompt.js";

const alpha = (over: Partial<LoadedSkill> = {}): LoadedSkill => ({
  name: "alpha",
  description: "Alpha does things",
  filePath: "/ws/.agents/skills/alpha/SKILL.md",
  relPath: ".agents/skills/alpha/SKILL.md",
  content: "---\nname: alpha\ndescription: Alpha does things\n---\nbody",
  ...over,
});

const beta = (over: Partial<LoadedSkill> = {}): LoadedSkill => ({
  name: "beta",
  description: "Beta does other things",
  filePath: "/ws/.wudao/skills/beta/SKILL.md",
  relPath: ".wudao/skills/beta/SKILL.md",
  content: "---\nname: beta\ndescription: Beta does other things\n---\nbody",
  ...over,
});

const userMsg = (content: string | null): AgentMessage => ({ role: "user", content: content ?? "" });

// ---------------------------------------------------------------------------
// §1 帧（纯渲染）
// ---------------------------------------------------------------------------

describe("skill catalog frames (141 #2 §1)", () => {
  it("entry 帧携带全量清单（与 manifest 行同形）且空目录返回空串（零注入）", () => {
    const entry = skillCatalogEntryText([alpha(), beta()]);
    expect(entry.startsWith(`${SKILL_CATALOG_ENTRY_MARKER}\n`)).toBe(true);
    expect(entry).toContain("<available_skills>");
    expect(entry).toContain("</available_skills>");
    // 行形与 skillsPromptSection 共用同一渲染器（一处字节钉两处用）。
    expect(entry).toContain("- name: alpha — Alpha does things (path: .agents/skills/alpha/SKILL.md)");
    expect(entry).toContain("- name: beta — Beta does other things (path: .wudao/skills/beta/SKILL.md)");
    // 空目录 → 零注入零字节（回归钉）。
    expect(skillCatalogEntryText([])).toBe("");
    // disableModelInvocation 的技能不可见（与 manifest 同门）。
    expect(skillCatalogEntryText([alpha({ disableModelInvocation: true })])).toBe("");
  });

  it("delta 帧只含增量：Added 全行 + Removed 名字；无变化 → null", () => {
    const d = skillCatalogDeltaText({ added: [beta()], removed: ["alpha"] });
    expect(d === null).toBe(false);
    expect(d!.startsWith(`${SKILL_CATALOG_DELTA_MARKER}\n`)).toBe(true);
    expect(d).toContain("Added:");
    expect(d).toContain("- name: beta — Beta does other things (path: .wudao/skills/beta/SKILL.md)");
    expect(d).toContain("Removed: alpha");
    expect(d).not.toContain("Beta does other things (path: .wudao/skills/beta/SKILL.md)\n- name: alpha");
    expect(skillCatalogDeltaText({ added: [], removed: [] })).toBe(null);
  });

  it("frameFor：无已宣告态 + 非空目录 → entry；已宣告且变化 → delta；未变 → undefined", () => {
    expect(skillCatalogFrameFor([alpha()], undefined)?.kind).toBe("entry");
    expect(skillCatalogFrameFor([], undefined)).toBeUndefined(); // 空目录永不出 entry
    const announced = announcedSkillCatalog([userMsg(skillCatalogEntryText([alpha()]))]);
    const same = skillCatalogFrameFor([alpha()], announced);
    expect(same).toBeUndefined(); // 未变零注入
    const changed = skillCatalogFrameFor([alpha(), beta()], announced);
    expect(changed?.kind).toBe("delta");
    expect(changed?.delta.added.map((s) => s.name)).toEqual(["beta"]);
    // 全部移除 → delta（撤回已宣告项，不静默）。
    const removed = skillCatalogFrameFor([], announced);
    expect(removed?.kind).toBe("delta");
    expect(removed?.delta.removed).toEqual(["alpha"]);
    // 内容变化（description 改）→ delta。
    const edited = skillCatalogFrameFor([alpha({ description: "Alpha does MORE" })], announced);
    expect(edited?.kind).toBe("delta");
    expect(edited?.delta.added.map((s) => s.name)).toEqual(["alpha"]);
  });
});

// ---------------------------------------------------------------------------
// §2 重放（持久化 user-turn 帧 → 已宣告态）
// ---------------------------------------------------------------------------

describe("skill catalog replay (141 #2 §1 持久化)", () => {
  it("entry → delta 链按会话序重建已宣告态；乱序文本不误判", () => {
    const msgs = [
      userMsg("hello"),
      userMsg(skillCatalogEntryText([alpha(), beta()])),
      userMsg("more talk"),
      userMsg(skillCatalogDeltaText({ added: [], removed: ["beta"] })),
    ];
    const announced = announcedSkillCatalog(msgs);
    expect(announced?.has("alpha")).toBe(true);
    expect(announced?.has("beta")).toBe(false);
  });

  it("无任何帧 → undefined（新会话/压缩后）；空消息表同", () => {
    expect(announcedSkillCatalog([])).toBeUndefined();
    expect(announcedSkillCatalog([userMsg("hi"), { role: "assistant", content: "yo" } as AgentMessage])).toBeUndefined();
  });

  it("帧被压缩摘掉（消息表只剩窗口）→ undefined → 下一轮重发 entry（每上下文窗口首帧全量）", () => {
    const full = [userMsg(skillCatalogEntryText([alpha()])) , userMsg("old"), { role: "assistant", content: "a" } as AgentMessage];
    expect(announcedSkillCatalog(full)).toBeDefined();
    // 压缩后：窗口里没有帧。
    const windowed = [userMsg("recent"), { role: "assistant", content: "b" } as AgentMessage];
    expect(announcedSkillCatalog(windowed)).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// §3 system prompt 字节稳定（前缀缓存全保）
// ---------------------------------------------------------------------------

describe("system prompt excludes the catalog (141 #2 §1)", () => {
  it("有技能/无技能/技能变化 → system prompt 字节全等（memoized 段 hash 一致）", () => {
    const none = buildSystemPrompt("/ws", false, []);
    const withA = buildSystemPrompt("/ws", false, [alpha()]);
    const withAB = buildSystemPrompt("/ws", false, [alpha(), beta()]);
    expect(withA).toBe(none);
    expect(withAB).toBe(none);
    expect(none.includes("<available_skills>")).toBe(false);
    // 技能清单渲染面仍在（帧用）——不是删除能力，是搬家。
    expect(skillsPromptSection([alpha()]).length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// §4 扫描器：stat 键缓存 + 票根单飞
// ---------------------------------------------------------------------------

/** 可注入 fs 梭（计数 stat/readFile/readdir——零重扫断言的观测面）。 */
function countingFs(): SkillCatalogFs & { counts: { stat: number; read: number; readdir: number } } {
  const counts = { stat: 0, read: 0, readdir: 0 };
  return {
    counts,
    statSync(p: string) {
      counts.stat += 1;
      return nodeFs.statSync(p);
    },
    readdirSync(p: string) {
      counts.readdir += 1;
      return nodeFs.readdirSync(p, { withFileTypes: true });
    },
    readFileSync(p: string, enc: string) {
      counts.read += 1;
      return nodeFs.readFileSync(p, enc as "utf8");
    },
  };
}

async function mkws(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "wudao-skcat-"));
  await mkdir(join(dir, ".wudao", "skills"), { recursive: true });
  return dir;
}

const skillAt = (ws: string, tier: ".agents" | ".wudao", name: string, description: string): Promise<string> =>
  (async () => {
    const dir = join(ws, tier, "skills", name);
    await mkdir(dir, { recursive: true });
    const file = join(dir, "SKILL.md");
    await writeFile(file, `---\nname: ${name}\ndescription: ${description}\n---\nbody of ${name}\n`);
    return file;
  })();

describe("skill catalog scanner (141 #2 §2+§3)", () => {
  let ws: string;
  const env = { ...process.env, WUDAO_GLOBAL_HOME: "/nonexistent-wudao-skcat-global", HOME: "/nonexistent-wudao-skcat-home" };

  beforeEach(async () => {
    resetSkillCatalogCaches();
    ws = await mkws();
  });
  afterEach(async () => {
    await rm(ws, { recursive: true, force: true });
  });

  const inputs = (root: string): SkillCatalogScanInputs => ({ workspaceRoot: root, env });

  it("stat 键：目录不变 → 键不变；新增/编辑/删除技能文件 → 键变", async () => {
    await skillAt(ws, ".wudao", "alpha", "Alpha does things");
    const k1 = skillCatalogStatKey(inputs(ws));
    expect(skillCatalogStatKey(inputs(ws))).toBe(k1); // 不变 → 同键
    await skillAt(ws, ".wudao", "beta", "Beta");
    const k2 = skillCatalogStatKey(inputs(ws));
    expect(k2).not.toBe(k1); // 新增 → 变
    const file = join(ws, ".wudao", "skills", "alpha", "SKILL.md");
    await writeFile(file, "---\nname: alpha\ndescription: EDITED\n---\nbody\n");
    const k3 = skillCatalogStatKey(inputs(ws));
    expect(k3).not.toBe(k2); // 内容编辑（同 size 场景外的 mtime 变化）→ 变
    await rm(join(ws, ".wudao", "skills", "beta"), { recursive: true });
    expect(skillCatalogStatKey(inputs(ws))).not.toBe(k3); // 删除 → 变
  });

  it("mtime/size 不变 → 零重扫：第二次 refresh 零 readFileSync、快照引用同一", async () => {
    await skillAt(ws, ".wudao", "alpha", "Alpha does things");
    const fs = countingFs();
    const scanner = createSkillCatalogScanner({ ...inputs(ws), fs });
    const s1 = await scanner.refresh();
    expect(s1.map((s) => s.name)).toEqual(["alpha"]);
    const readsAfterFirst = fs.counts.read;
    expect(readsAfterFirst).toBeGreaterThan(0); // 冷扫真读了
    const s2 = await scanner.refresh();
    expect(s2).toBe(s1); // 快照引用同一（identity-stable）
    expect(fs.counts.read).toBe(readsAfterFirst); // 零重扫：零新 readFileSync
    const s3 = await scanner.refresh();
    expect(s3).toBe(s1);
    expect(fs.counts.read).toBe(readsAfterFirst);
  });

  it("编辑后 refresh 重读该文件并反映新描述；未变文件零重读", async () => {
    await skillAt(ws, ".wudao", "alpha", "Alpha does things");
    await skillAt(ws, ".agents", "beta", "Beta does things");
    const fs = countingFs();
    const scanner = createSkillCatalogScanner({ ...inputs(ws), fs });
    const s1 = await scanner.refresh();
    expect(s1.map((s) => s.name)).toEqual(["beta", "alpha"]); // .agents 优先
    const file = join(ws, ".wudao", "skills", "alpha", "SKILL.md");
    await writeFile(file, "---\nname: alpha\ndescription: EDITED\n---\nbody\n");
    const s2 = await scanner.refresh();
    expect(s2).not.toBe(s1);
    expect(s2.find((s) => s.name === "alpha")?.description).toBe("EDITED");
    expect(fs.counts.read).toBe(3); // 2 冷读 + 恰 1 重读（beta 未重读）
  });

  it("票根单飞：并发 refresh 合并为一次扫描", async () => {
    await skillAt(ws, ".wudao", "alpha", "Alpha does things");
    const fs = countingFs();
    const scanner = createSkillCatalogScanner({ ...inputs(ws), fs });
    const all = await Promise.all([scanner.refresh(), scanner.refresh(), scanner.refresh(), scanner.refresh(), scanner.refresh()]);
    expect(new Set(all).size).toBe(1); // 同一快照对象——一次扫描
    expect(fs.counts.read).toBe(1); // 单飞：in-flight 合并成一次
  });

  it("扫描结果与 loadSkills 逐技能一致（两走道不漂移）", async () => {
    await skillAt(ws, ".wudao", "alpha", "Alpha");
    await skillAt(ws, ".agents", "beta", "Beta");
    const scanner = createSkillCatalogScanner({ ...inputs(ws) });
    const scanned = await scanner.refresh();
    const loaded = loadSkills(ws, () => {}, env);
    expect(scanned.map((s) => `${s.name}:${s.description}:${s.relPath}`)).toEqual(
      loaded.map((s) => `${s.name}:${s.description}:${s.relPath}`),
    );
  });
});
