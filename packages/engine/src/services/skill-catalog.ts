// 调研 141 #2（MiMo 128adcb7）：目录从 system 尾段迁到持久 user-turn
// 提醒帧。首帧全量、后续 delta，空集零注入；body 按需加载，不影响目录指纹。
// beforeModelCall（D15 同族轮界 note 缝）在压缩后、首个 assistant step 前
// 调用 appendSkillCatalogFrame；只追加消息，旧请求前缀字节不动。
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { nodeKey, replaceSystemPrompt } from "@wudao-org/core";
import type { AgentMessage, AgentState } from "@wudao-org/core";
import * as nodeFs from "node:fs";
import {
  loadSkills, renderSkillManifestLine, resetSkillTextCache, skillScanRoots,
  type LoadedSkill, type SkillCatalogFs,
} from "./skills.js";
export type { SkillCatalogFs } from "./skills.js";

export const SKILL_CATALOG_ENTRY_MARKER = "[skill_catalog entry]";
export const SKILL_CATALOG_DELTA_MARKER = "[skill_catalog delta]";
const HINT = "Use read_file to load a skill's full instructions when a task matches.";
const visibleSkills = (skills: readonly LoadedSkill[]): readonly LoadedSkill[] =>
  skills.filter((s) => s.disableModelInvocation !== true);
const fingerprint = (s: LoadedSkill): string =>
  createHash("sha256").update(JSON.stringify([s.name, s.description, s.relPath, s.whenToUse ?? ""])).digest("hex");
const statePairs = (skills: readonly LoadedSkill[]): [string, string][] =>
  skills.map((s) => [s.name, fingerprint(s)]);

export interface SkillCatalogDelta {
  readonly added: readonly LoadedSkill[];
  readonly removed: readonly string[];
}
// 机器重放元数据与可读行分离：描述/路径可含换行、括号、逗号或 Removed:，
// 绝不靠解析 prose 猜技能名。作为 user 消息正文随 JSONL 持久化，无新存储缝。
function replayLine(added: readonly LoadedSkill[], removed: readonly string[]): string {
  return `skill-catalog-state: ${JSON.stringify({ added: statePairs(added), removed })}`;
}

export function skillCatalogEntryText(skills: readonly LoadedSkill[]): string {
  const visible = visibleSkills(skills);
  if (visible.length === 0) return "";
  return [
    SKILL_CATALOG_ENTRY_MARKER, replayLine(visible, []), "<available_skills>", HINT,
    ...visible.map(renderSkillManifestLine), "</available_skills>",
    "Later reminders may add, change, or remove skills; the most recent state wins. Entries are summaries; load SKILL.md before following its instructions.",
  ].join("\n");
}

export function skillCatalogDeltaText(delta: SkillCatalogDelta): string | null {
  const added = visibleSkills(delta.added);
  if (added.length === 0 && delta.removed.length === 0) return null;
  return [
    SKILL_CATALOG_DELTA_MARKER, replayLine(added, delta.removed), "<skills_changed>",
    ...(added.length > 0 ? ["Added:", ...added.map(renderSkillManifestLine)] : []),
    ...(delta.removed.length > 0 ? [`Removed: ${delta.removed.join(", ")} (no longer available — do not use them)`] : []),
    HINT, "</skills_changed>",
  ].join("\n");
}

/** 会话序重放；孤儿 delta 不构成全量态（压缩只留 delta → 下一轮 entry）。 */
export function announcedSkillCatalog(messages: readonly AgentMessage[]): ReadonlyMap<string, string> | undefined {
  let state: Map<string, string> | undefined;
  for (const m of messages) {
    if (m.role !== "user") continue;
    const entry = m.content.startsWith(`${SKILL_CATALOG_ENTRY_MARKER}\n`);
    const delta = m.content.startsWith(`${SKILL_CATALOG_DELTA_MARKER}\n`);
    if ((!entry && !delta) || !m.content.includes(entry ? "</available_skills>" : "</skills_changed>")) continue;
    const line = m.content.split("\n")[1] ?? "";
    if (!line.startsWith("skill-catalog-state: ")) continue;
    try {
      const raw = JSON.parse(line.slice("skill-catalog-state: ".length)) as { added?: unknown; removed?: unknown } | null;
      if (raw === null || !Array.isArray(raw.added) || !Array.isArray(raw.removed)) continue;
      const added = raw.added;
      const removed = raw.removed;
      if (!added.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every((v: unknown) => typeof v === "string")) ||
          !removed.every((n: unknown) => typeof n === "string")) continue;
      if (entry) state = new Map();
      if (state === undefined) continue;
      for (const [name, hash] of added as [string, string][]) state.set(name, hash);
      for (const name of removed as string[]) state.delete(name);
    } catch { /* malformed frame is not an authoritative announcement */ }
  }
  return state;
}

export interface SkillCatalogFrame {
  readonly kind: "entry" | "delta";
  readonly text: string;
  readonly delta: SkillCatalogDelta;
}
export function skillCatalogFrameFor(current: readonly LoadedSkill[], announced: ReadonlyMap<string, string> | undefined): SkillCatalogFrame | undefined {
  const visible = visibleSkills(current);
  const next = new Map(statePairs(visible));
  if (announced === undefined) {
    if (visible.length === 0) return undefined;
    return { kind: "entry", text: skillCatalogEntryText(visible), delta: { added: visible, removed: [] } };
  }
  const delta = {
    added: visible.filter((s) => announced.get(s.name) !== next.get(s.name)),
    removed: [...announced.keys()].filter((n) => !next.has(n)).sort(),
  };
  const text = skillCatalogDeltaText(delta);
  return text === null ? undefined : { kind: "delta", text, delta };
}

export interface SkillCatalogScanInputs {
  readonly workspaceRoot: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly trustSuppressed?: boolean;
  readonly bundleRoots?: readonly string[];
  readonly warn?: (msg: string) => void;
  readonly fs?: SkillCatalogFs;
  /** 已启用插件的 skills/ 根（只观察，不改变插件的信任与优先级）。 */
  readonly extraRoots?: readonly string[];
  readonly extraFiles?: readonly string[];
  /** 装配层可复用完整 loader（插件/可见性叠加），扫描器仍负责 stat 门与单飞。 */
  readonly load?: () => readonly LoadedSkill[] | Promise<readonly LoadedSkill[]>;
}

/** 检测面只读 readdir/stat；所有 mtime/size 未变则不调用 loader。 */
export function skillCatalogStatKey(inputs: SkillCatalogScanInputs): string {
  const fs = inputs.fs ?? nodeFs;
  const roots = skillScanRoots(inputs.workspaceRoot, inputs.env ?? process.env, inputs).map((r) => r.root);
  const statKey = (p: string): unknown => {
    try { const s = fs.statSync(p); return [p, s.mtimeMs, s.size, s.isDirectory?.() ?? false]; }
    catch { return [p, "missing"]; }
  };
  return JSON.stringify([
    ...[...roots, ...(inputs.extraRoots ?? [])].map((root) => {
      try {
        return [root, [...fs.readdirSync(root, { withFileTypes: true })]
          .filter((e) => e.isDirectory() || e.isSymbolicLink())
          .map((e) => e.name).sort().map((name) => statKey(join(root, name, "SKILL.md")))];
      } catch { return [root, "absent"]; }
    }),
    ...(inputs.extraFiles ?? []).map(statKey),
  ]);
}

export interface SkillCatalogScanner {
  refresh(): Promise<readonly LoadedSkill[]>;
  statKey(): string;
}

/** 票根单飞：同一微任务窗口合并；在扫描开始后才来的调用必须等下一次
 *  检测。失败释放票根、不缓存失败，不会把后续调用永久楔住。 */
export function createSkillCatalogScanner(inputs: SkillCatalogScanInputs): SkillCatalogScanner {
  let snapshot: readonly LoadedSkill[] | undefined;
  let key: string | undefined;
  let tickets = 0;
  let flight: { covered: number; promise: Promise<readonly LoadedSkill[]> } | undefined;
  const refresh = async (): Promise<readonly LoadedSkill[]> => {
    const ticket = ++tickets;
    while (true) {
      if (flight === undefined) {
        const run = { covered: 0, promise: undefined as unknown as Promise<readonly LoadedSkill[]> };
        run.promise = Promise.resolve().then(async () => {
          run.covered = tickets;
          const k = skillCatalogStatKey(inputs);
          if (snapshot !== undefined && key === k) return snapshot;
          const fresh = await (inputs.load?.() ?? loadSkills(inputs.workspaceRoot, inputs.warn, inputs.env, inputs));
          snapshot = fresh;
          key = k;
          return fresh;
        }).finally(() => { if (flight === run) flight = undefined; });
        flight = run;
      }
      const running = flight;
      const result = await running.promise;
      if (running.covered >= ticket) return result;
    }
  };
  return { refresh, statKey: () => skillCatalogStatKey(inputs) };
}

export function resetSkillCatalogCaches(): void { resetSkillTextCache(); }

/** 既有持久 user-turn 追加缝。调用方必须在本轮首个 assistant step 前调用；
 *  工具结果/assistant 为尾时不注入（continue 中断流也不重写已发前缀）。 */
export function appendSkillCatalogFrame(messages: AgentMessage[], skills: readonly LoadedSkill[]): string | null {
  const tail = messages.at(-1);
  if (tail?.role !== "user") return null;
  const frame = skillCatalogFrameFor(skills, announcedSkillCatalog(messages));
  if (frame === undefined) return null;
  messages.push({ role: "user", content: frame.text, uuid: randomUUID(), parentUuid: nodeKey(tail) });
  return frame.text;
}

/** 升级老 ctx header：只移除引擎特有格式的目录块；自定义 host 内容保留。
 *  一次冷转由装配处声明 prompt_tail_append，此后 system 字节稳定。 */
export function stripLegacySkillCatalog(prompt: string): string {
  return prompt.replace(/\n\n<available_skills>\nUse read_file to load a skill's full instructions when a task matches\.\n(?:- name: [^\n]*\n)*<\/available_skills>/g, "");
}

/** first-call boundary only：旧 ctx header 一次迁移 + 新持久帧。返回实际变更，
 *  装配层据此 declare("prompt_tail_append")；未变零声明。 */
export function reconcileSkillCatalog(state: AgentState, skills: readonly LoadedSkill[]): boolean {
  const prompt = stripLegacySkillCatalog(state.systemPrompt);
  const migrated = prompt !== state.systemPrompt;
  if (migrated) replaceSystemPrompt(state, prompt);
  return appendSkillCatalogFrame(state.messages, state.tools.some((t) => t.name === "read_file") ? skills : []) !== null || migrated;
}
