#!/usr/bin/env node
// 一次性历史数据清洗：修复 workspace 串根 bug（P0-1~P0-5 已止血，活跃期约
// 2026-12-17 ~ 12-19）污染的会话 JSONL 根条目。
//
// 事实源与语义（与 engine 一致，勿凭记忆改）：
// - 归属根 = sessionOwnerRoot（packages/engine/src/services/session-list.ts）：
//   最后一条 agent_root.data.path 优先（即使其后还有 workspace_root 也以它
//   为准）；无 agent_root 才回落最后一条 workspace_root.data.root；皆无 →
//   undefined（过滤时归启动根）。因此修正条目必须是与既有条目同形的
//   agent_root（agent-driver.ts applyAgentRoot 落盘形状
//   {type:"agent_root",data:{path,at:ISO}}）；仅当会话从未有过 agent_root
//   且 workspace_root 被污染时才追加 workspace_root（buildWorkspaceRootEntry
//   形状 {type:"workspace_root",data:{root}}）。
// - append-only 纪律：绝不改写/删除既有条目，只追加；最后一条胜出。
// - 序列化与 core store appendEntry 逐字节同形：JSON.stringify(entry)+"\n"。
// - .meta.json sidecar 是缓存不是事实源（fullLogBytes 是有效期硬币，JSONL
//   变长即触发下次列表全量重读 + 重写）——不需要也不应该碰它。
//
// 归属判定（用会话自身内容推断，不猜）：
//   a. 首条真实用户消息（跳过 [language:] 等标记块，同 firstUserMessage）
//      提及且能唯一解析的文件路径 → 直接定归属；
//   b. 工具调用路径（toolCalls.arguments.path / shell command 里的绝对路径
//      / file_snapshot / command_footprint）按候选根投票，严格多数胜出；
//   c. 用户/助手正文里的绝对路径（兜底层，标记为 text 依据）；
//   d. 全部无证据（含空会话）→ bootRoot（~/.wudao-desktop/workspace，
//      「未知=默认空间」）。
// 噪声排除：任何根下的 /.wudao/ 元数据、~/.wudao 全局目录——每个空间的
// 会话都会读技能/配置，不具区分度。
//
// 绝不碰：pet 车道（pet*.jsonl、wudao-*.jsonl）、schedules.jsonl、归属已
// 正确的会话、无任何根记录的会话（本来就近似默认空间）。
//
// 用法：node scripts/clean-workspace-roots.mjs           # dry-run（默认）
//       node scripts/clean-workspace-roots.mjs --apply   # 实际写盘
// 可重复跑（幂等）：修过的会话 ownerRoot 已等于判定值，自动跳过。

import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const APPLY = process.argv.includes("--apply");
const VERBOSE = process.argv.includes("--verbose");
const BOOT_ROOT = join(homedir(), ".wudao-desktop", "workspace");
const SESSIONS_DIR = join(BOOT_ROOT, ".wudao", "sessions");

// pet 车道 / schedules / 非 UUID 会话一律不碰（UUID v7 形如 01a1…-…-…-…-…）。
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const PROTECTED = (name) =>
  !UUID_RE.test(name) || name === "schedules.jsonl";

/** 引擎同款 marker 过滤（session-list.ts isMarkerUserMessage）。 */
const isMarkerUserMessage = (c) =>
  c.startsWith("[system note:") ||
  c.startsWith("[compacted summary]") ||
  c.startsWith("[todo board") ||
  c.startsWith("[language:") ||
  c.startsWith("[reasoning-language:");

/** harness 内部路径：不具区分度（每个空间的会话都会读），不投票。 */
const isNoisePath = (p) =>
  p === "~/.wudao" || p.startsWith("~/.wudao/") ||
  p.split("/").includes(".wudao");

const ABS_PATH_RE = /(?:\/Users\/[^\s'"`），。；、】]+|~\/[^\s'"`），。；、】]+)/g;
/** 从一段文本里抽绝对路径 token（去尾部标点；~ 展开为 homedir）。 */
function absPathsOf(text) {
  return (text.match(ABS_PATH_RE) ?? [])
    .map((p) => p.replace(/[.,;:!?…'"`）]+$/, ""))
    .map((p) => (p.startsWith("~/") ? join(homedir(), p.slice(2)) : p));
}
/** 从首条用户消息抽相对路径形 token：至少一跳目录 + 形似文件/目录名。 */
const REL_TOKEN_RE = /(?:[\w.\-一-鿿]+\/)+[\w.\-一-鿿.]+/g;
function relTokensOf(text) {
  return text.match(REL_TOKEN_RE) ?? [];
}

function parseLines(file) {
  const entries = [];
  for (const l of readFileSync(file, "utf8").split("\n")) {
    if (l.trim() === "") continue;
    try { entries.push(JSON.parse(l)); } catch { /* 坏行跳过（同引擎容错） */ }
  }
  return entries;
}

/** 引擎 sessionOwnerRoot 的逐字语义副本（清洗判定用；验证走真实 dist）。 */
function ownerRootOf(entries) {
  let agentPath, wsRoot;
  for (const e of entries) {
    if ("role" in e) continue;
    if (e.type === "agent_root") {
      const p = e.data?.path;
      if (typeof p === "string" && p !== "") agentPath = p;
    } else if (e.type === "workspace_root") {
      const r = e.data?.root;
      if (typeof r === "string" && r !== "") wsRoot = r;
    }
  }
  return { owner: agentPath ?? wsRoot, hasAgentRoot: agentPath !== undefined };
}

// ---------------------------------------------------------------------------
// Pass 1 —— 候选根全集 = 全部会话里出现过的根（桌面端真正用过的空间）。
// ---------------------------------------------------------------------------
const files = readdirSync(SESSIONS_DIR).filter((f) => f.endsWith(".jsonl"));
const targets = files.filter((f) => !PROTECTED(f));
const candidateSet = new Set([BOOT_ROOT]);
for (const f of files) {
  for (const e of parseLines(join(SESSIONS_DIR, f))) {
    if ("role" in e) continue;
    if (e.type === "agent_root" && typeof e.data?.path === "string") candidateSet.add(e.data.path);
    if (e.type === "workspace_root" && typeof e.data?.root === "string") candidateSet.add(e.data.root);
  }
}
const CANDIDATES = [...candidateSet].sort();
// wudao-harness-project 的 agent 根是外层项目目录，工具 cwd 在内层 wudao-harness/
// 仓库——相对路径解析时允许该嵌套（唯一特例，防 packages/ 同时命中 wudao-video）。
const NESTED = { "~/xdev/github/wudao-harness-project": ["wudao-harness"] };
function resolveBases(cand) {
  return NESTED[cand] ? NESTED[cand].map((sub) => join(cand, sub)) : [cand];
}

/** 绝对路径 → 候选根（最长前缀；噪声/无命中 → undefined）。 */
function voteOfAbs(p) {
  if (isNoisePath(p)) return undefined;
  let hit;
  for (const c of CANDIDATES) if (p === c || p.startsWith(c + "/")) { if (!hit || c.length > hit.length) hit = c; }
  return hit;
}
/** 相对路径 → 唯一能解析到的候选根（多命中=歧义 → undefined）。 */
function voteOfRel(rel) {
  if (rel.startsWith("/") || rel.startsWith("~")) return undefined;
  const hits = new Set();
  for (const c of CANDIDATES) {
    for (const base of resolveBases(c)) {
      if (existsSync(join(base, rel))) hits.add(c);
    }
  }
  return hits.size === 1 ? [...hits][0] : undefined;
}

/** 收集一个会话的全部证据层。 */
function evidenceOf(entries) {
  const firstUser = (() => {
    for (const e of entries) {
      if (!("role" in e) || e.role !== "user") continue;
      const c = typeof e.content === "string" ? e.content.trim() : "";
      if (c === "" || isMarkerUserMessage(c)) continue;
      return c;
    }
    return undefined;
  })();
  const toolVotes = [];
  const userVotes = [];
  const textVotes = [];
  for (const e of entries) {
    if (!("role" in e)) {
      if (e.type === "file_snapshot" && typeof e.data?.path === "string") toolVotes.push(e.data.path);
      if (e.type === "command_footprint") {
        if (typeof e.data?.command === "string") toolVotes.push(...absPathsOf(e.data.command));
        for (const fe of e.data?.files ?? []) if (typeof fe?.path === "string") toolVotes.push(fe.path);
      }
      continue;
    }
    if (e.role === "user" && typeof e.content === "string") {
      userVotes.push(...absPathsOf(e.content).map(voteOfAbs).filter(Boolean));
    } else if (e.role === "assistant") {
      if (typeof e.content === "string") textVotes.push(...absPathsOf(e.content).map(voteOfAbs).filter(Boolean));
      for (const tc of e.toolCalls ?? []) {
        const args = tc?.arguments ?? {};
        if (typeof args.path === "string") toolVotes.push(args.path);
        if (typeof args.command === "string") toolVotes.push(...absPathsOf(args.command));
      }
    }
  }
  const firstUserPaths = firstUser
    ? [...absPathsOf(firstUser), ...relTokensOf(firstUser)]
    : [];
  return { firstUser, firstUserPaths, toolVotes, userVotes, textVotes };
}

function tally(paths) {
  const m = new Map();
  for (const p of paths) {
    const v = p.startsWith("/") ? voteOfAbs(p) : voteOfRel(p);
    if (v) m.set(v, (m.get(v) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}
function strictWinner(counts) {
  if (counts.length === 0) return undefined;
  if (counts.length > 1 && counts[0][1] === counts[1][1]) return undefined; // 平票 → 不猜
  return counts[0];
}

/** 判定真实归属：返回 {root, basis, detail}。 */
function attribute(entries) {
  const ev = evidenceOf(entries);
  // (a) 首条用户消息的路径：能唯一解析即定归属。
  const firstCounts = tally(ev.firstUserPaths);
  const firstWin = strictWinner(firstCounts);
  if (firstWin) return { root: firstWin[0], basis: "first-user", detail: `${firstWin[0]} ×${firstWin[1]}` };
  // (b) 工具路径投票 → (c) 正文路径投票（用户文本优先于助手文本）。
  let counts = tally(ev.toolVotes);
  let win = strictWinner(counts);
  if (win) return { root: win[0], basis: "tool-paths", detail: counts.map(([r, n]) => `${r.replace("~/xdev/github/", "")} ×${n}`).join(", ") };
  counts = tally([...ev.toolVotes, ...ev.userVotes]);
  win = strictWinner(counts);
  if (win) return { root: win[0], basis: "tool+user-text", detail: counts.map(([r, n]) => `${r.replace("~/xdev/github/", "")} ×${n}`).join(", ") };
  counts = tally([...ev.toolVotes, ...ev.userVotes, ...ev.textVotes]);
  win = strictWinner(counts);
  if (win) return { root: win[0], basis: "text-votes", detail: counts.map(([r, n]) => `${r.replace("~/xdev/github/", "")} ×${n}`).join(", ") };
  // (d) 无证据（含空会话）→ 默认空间。
  const msgs = entries.some((e) => "role" in e);
  return { root: BOOT_ROOT, basis: msgs ? "no-path-evidence" : "empty-session", detail: "" };
}

// ---------------------------------------------------------------------------
// Pass 2 —— 逐会话判定 + （--apply 时）追加修正条目。
// ---------------------------------------------------------------------------
const fixes = [];
const skippedCorrect = [];
const skippedUnrecorded = [];
const short = (p) => (p === BOOT_ROOT ? "(boot)" : p.replace("~/xdev/github/", ""));

for (const f of targets) {
  const file = join(SESSIONS_DIR, f);
  const entries = parseLines(file);
  const { owner, hasAgentRoot } = ownerRootOf(entries);
  const verdict = attribute(entries);
  if (owner === verdict.root) { skippedCorrect.push({ f, verdict }); continue; }
  if (owner === undefined) { skippedUnrecorded.push(f); continue; } // 从未记录 → 本就归默认空间，零 churn
  const entry = hasAgentRoot
    ? { type: "agent_root", data: { path: verdict.root, at: new Date().toISOString() } }
    : { type: "workspace_root", data: { root: verdict.root } };
  fixes.push({ f, from: owner, to: verdict.root, basis: verdict.basis, detail: verdict.detail, entry });
  if (APPLY) appendFileSync(file, `${JSON.stringify(entry)}\n`);
}

// ---------------------------------------------------------------------------
// 报告
// ---------------------------------------------------------------------------
console.log(`workspace 根清洗 ${APPLY ? "【APPLY：已写盘】" : "【DRY-RUN：未写盘，--apply 生效】"}`);
console.log(`会话目录：${SESSIONS_DIR}`);
console.log(`候选根（数据自举）：${CANDIDATES.map(short).join(", ")}`);
console.log(`保护跳过（pet/schedules/非 UUID）：${files.length - targets.length} 个\n`);

const byRoot = new Map();
for (const x of fixes) byRoot.set(`${short(x.from)} → ${short(x.to)}`, (byRoot.get(`${short(x.from)} → ${short(x.to)}`) ?? 0) + 1);
console.log(`== 修整汇总（${fixes.length} 个会话）`);
for (const [k, n] of [...byRoot.entries()].sort((a, b) => b[1] - a[1])) console.log(`  ${String(n).padStart(3)}  ${k}`);
console.log(`\n== 明细`);
for (const x of fixes) {
  console.log(`  ${x.f}`);
  console.log(`     ${short(x.from)} → ${short(x.to)}   [${x.basis}]${x.detail ? `  (${x.detail})` : ""}`);
}
console.log(`\n跳过：归属已正确 ${skippedCorrect.length}；无根记录 ${skippedUnrecorded.length}`);
if (VERBOSE) {
  console.log(`\n== 跳过明细（--verbose）`);
  for (const { f, verdict } of skippedCorrect) {
    console.log(`  ${f}  ${short(verdict.root)}  [${verdict.basis}]${verdict.detail ? `  (${verdict.detail})` : ""}`);
  }
  for (const f of skippedUnrecorded) console.log(`  ${f}  (无根记录)`);
}
if (!APPLY && fixes.length) console.log("\ndry-run 无写盘。核对上面判定后跑 --apply。");
