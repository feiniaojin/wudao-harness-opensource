#!/usr/bin/env node
// 真机脑状态探针 —— 读取 ~/.wudao-desktop 的 companion 数据，一眼看穿
// 「这颗脑在真机上活了没」。诊断五颗雷类问题的最快路径。
// 用法：node scripts/dev/brain-check.mjs [workspaceDir]（缺省主 workspace）
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";

const ws = process.argv[2] ?? join(homedir(), ".wudao-desktop", "workspace");
const dir = join(ws, ".wudao", "companion");

const readJson = async (p) => {
  try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; }
};
const readLines = async (p) => {
  try { return (await readFile(p, "utf8")).split("\n").filter((l) => l.trim() !== ""); } catch { return []; }
};

const circuits = await readJson(join(dir, "circuits.json"));
const journal = await readLines(join(dir, "journal.jsonl"));
const events = await readLines(join(dir, "events.jsonl"));
const self = await readLines(join(dir, "self.jsonl"));
const thoughts = await readLines(join(dir, "pulse-thoughts.jsonl"));

const g = circuits?.graph ?? {};
const growthArr = Array.isArray(g.growth) ? g.growth : Object.values(g.growth ?? {});
const grown = growthArr.filter((x) => typeof x === "number" && x > 1.05).length;

const dreamRows = journal.filter((l) => l.includes('"dream"')).length;
const trailRows = journal.filter((l) => l.includes('"trail"')).length;
const afterglowRows = journal.filter((l) => l.includes('"afterglow"')).length;
const chatRows = events.filter((l) => l.includes('"user-chat"')).length;

const alive = growthArr.length > 0 && grown > 0;
// M-Fly L90 —— 节律观察：最近 20 拍的间隔分布（中位/最短/最长，分钟）——
// 脑态乘子上线后「急/沉」要在这里看得见（真机原分布 4~10min）。
const beatTimes = events.map((l) => { try { const r = JSON.parse(l); return r.kind === "beat" ? r.atMs : null; } catch { return null; } })
  .filter((x) => typeof x === "number").sort((a2, b2) => a2 - b2);
const gapsMin = beatTimes.slice(-21).map((t, i, arr) => (i === 0 ? null : (t - arr[i - 1]) / 60_000)).filter((x) => x !== null);
const sortedGaps = [...gapsMin].sort((a2, b2) => a2 - b2);
const medianGap = sortedGaps.length === 0 ? null : sortedGaps[Math.floor(sortedGaps.length / 2)];
console.log("=== 真机脑状态探针 ===");
console.log(`数据目录: ${dir}`);
console.log(`\n【图谱活性】${alive ? "✓ 活着" : "✗ 未激活（若装 0.5.43+ 后仍空——查 SEA 解析腿）"}`);
console.log(`  growth 数组: ${growthArr.length} 边（走深 >1.05: ${grown} 条）`);
console.log(`  readoutLog: ${(g.readoutLog ?? []).length} 拍`);
console.log(`  strongStreak: ${g.strongStreak ?? 0} | spotlight: ${g.spotlight !== null && g.spotlight !== undefined ? "曾点燃" : "—"} | hurt: ${g.hurt ?? 0}`);
if (medianGap !== null) {
  console.log(`  节律（最近 ${gapsMin.length} 拍间隔）：中位 ${medianGap.toFixed(1)} 分（${sortedGaps[0].toFixed(1)}–${sortedGaps[sortedGaps.length - 1].toFixed(1)} 分）${medianGap > 10 ? "  ← 沉（L90 乘子≥1.3？）" : ""}`);
}
console.log(`\n【慢通道】`);
console.log(`  temperament: ${g.temperament !== null && g.temperament !== undefined ? JSON.stringify(g.temperament) : "null（未成熟）"}`);
console.log(`  mood: ${g.mood !== null && g.mood !== undefined ? JSON.stringify(g.mood) : "null"}`);
console.log(`\n【生活痕迹】`);
console.log(`  日记: ${journal.length} 行（梦 ${dreamRows} / 日迹 ${trailRows} / 余温 ${afterglowRows}）`);
console.log(`  事件: ${events.length} 行（用户说话 ${chatRows} 次）`);
console.log(`  念头: ${thoughts.length} 条 | 自我叙事: ${self.length} 版`);
if (self.length > 0) {
  const last = JSON.parse(self[self.length - 1]);
  console.log(`  最新自我（v${last.version}）: ${String(last.narrative).slice(0, 80)}`);
}
// M-Fly L75/L76 —— 记忆器官与区域层（曾经永远为空的两位：印迹只吃人的事、
//  区域层五区恒满 = 走向读出钳平）。
const engram = g.engram ?? null;
const eps = Array.isArray(engram?.episodes) ? engram.episodes : [];
const complex = Array.isArray(g.complexes) ? g.complexes : [];
const rates = Object.keys(g.worldPredictor?.rates ?? {}).length;
const region = g.regionActivation ?? null;
const field = Object.keys(g.fieldActivation ?? {}).length;
console.log(`\n【记忆器官】`);
console.log(`  印迹: ${eps.length} 条（近七天事件回填/入册）${eps.length > 0 ? "" : "  ← 0.5.54 前恒空"}`);
if (eps.length > 0) {
  const byKind = {};
  for (const e of eps) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
  console.log(`  种类: ${Object.entries(byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(" ")}`);
}
console.log(`  情结慢通道: ${complex.length} 条${complex.length > 0 ? "（" + complex.map((c) => `${c.key}×${c.n}`).join(" ") + "）" : ""}`);
console.log(`  世界预测基率: ${rates} 通道`);
console.log(`  蜂场活跃位置: ${field}`);
console.log(`\n【区域层】${region === null ? "—（全脑产物缺席）" : ""}`);
if (region !== null) {
  const vals = Object.entries(region);
  const sat = vals.filter(([, v]) => v >= 0.999).length;
  console.log(`  六区激活: ${vals.map(([k, v]) => `${k}=${v}`).join(" ")}`);
  console.log(`  满格区: ${sat}/6 ${sat >= 4 ? "← 饱和（0.5.54 前恒 5/6）" : "✓ 有区分度"}`);
}
// L81 —— 皮层：脑再活，说不出话也没有念头（2026-11-25 真机：pet 车道 56/71 轮
// 是 provider 报错；根因=回退链焊死 + fallbackModel 写了别家模型名）。
const petSession = await readLines(join(ws, ".wudao", "sessions", "pet.jsonl"));
const petAssistant = petSession.map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((r) => r !== null && r.role === "assistant" && typeof r.content === "string");
const petErrors = petAssistant.filter((r) => r.content.startsWith("(error: ")).length;
// pet.jsonl 是跨重启 append-only：累计报错比会永远记得历史事故（L81 修好后累计
// 仍 70/88）。判「此刻皮层哑不哑」看窗口——最近 30 轮（或更少）。
const CORTEX_WINDOW = 30;
const petWindow = petAssistant.slice(-CORTEX_WINDOW);
const petWindowErr = petWindow.filter((r) => r.content.startsWith("(error: ")).length;
const petTailErr = petAssistant.slice(-10).filter((r) => r.content.startsWith("(error: ")).length;
// 此刻的状态看**尾部连续段**：窗口比会被刚才的事故拖住（03:03 修好后连说三句，
// 最近 30 轮仍是 27 错）。尾部连续报错 ≥3 = 哑；末轮成功 = 在说话。
const isErr = (r) => r.content.startsWith("(error: ");
let trailingErr = 0;
for (let i = petAssistant.length - 1; i >= 0 && isErr(petAssistant[i]); i -= 1) trailingErr += 1;
let trailingOk = 0;
for (let i = petAssistant.length - 1; i >= 0 && !isErr(petAssistant[i]); i -= 1) trailingOk += 1;
const cortexVerdict = petAssistant.length === 0 ? "（还没有过念头）"
  : trailingErr >= 3 ? `  ← 皮层此刻是哑的（连续 ${trailingErr} 轮报错）`
  : `  ✓ 皮层在说话（已连续 ${trailingOk} 轮正常）`;
let globalSettings = null;
for (const cand of [join(homedir(), ".wudao", "settings.json"), process.env.WUDAO_GLOBAL_HOME ? join(process.env.WUDAO_GLOBAL_HOME, "settings.json") : ""]) {
  if (cand === "") continue;
  try { globalSettings = JSON.parse(await readFile(cand, "utf8")); break; } catch { /* next */ }
}
const fallbackModel = Array.isArray(globalSettings?.fallbackModel) ? globalSettings.fallbackModel : [];
const defaultProvider = globalSettings?.model?.defaultModel?.provider ?? "";
const providerModels = (() => {
  try {
    const reg = JSON.parse(readFileSync(join(homedir(), ".wudao", "providers.json"), "utf8"));
    return (reg.providers?.[defaultProvider]?.models ?? []).map((m) => m.name);
  } catch { return []; }
})();
const badFallbacks = fallbackModel.filter((m) => !m.includes("/") && providerModels.length > 0 && !providerModels.includes(m));
console.log(`\n【皮层】`);
console.log(`  小精灵会话：${petAssistant.length} 轮（累计报错 ${petErrors}——历史事故会长留档，看窗口）`);
console.log(`  最近 ${petWindow.length} 轮：报错 ${petWindowErr}（最近 10 轮报错 ${petTailErr}）${cortexVerdict}`);
console.log(`  fallbackModel：${fallbackModel.length === 0 ? "（空）" : fallbackModel.join(" ")}${badFallbacks.length > 0 ? `  ← 这些不是 ${defaultProvider} 的模型（L81 前的包会带错 key 发去错网关 → 1211）` : ""}`);
const lastErr = [...petAssistant].reverse().find((r) => r.content.startsWith("(error: "));
if (lastErr !== undefined) console.log(`  最近一条报错：${lastErr.content.slice(0, 160)}`);
console.log(alive ? "\n结论：脑在真机上正常积累。" : "\n结论：图谱未激活——重启 app（若刚装 0.5.43+）后再查；仍空则回报 SEA 解析腿。");
