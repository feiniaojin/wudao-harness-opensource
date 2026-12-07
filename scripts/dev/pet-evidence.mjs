#!/usr/bin/env node
// 真机小精灵「内在生活」看板 —— 把这台机器上的证据摊成一眼能读的几行：
// 它最近想了什么（话题分布/记忆语言比例/主动性）、脑器官长到多大、节律如何、
// 驱动力为什么饿、以及皮层此刻是否在说话。
//
// 读法：数据全在 ~/.wudao-desktop/workspace/.wudao/companion（只读）。
// 用法：node scripts/dev/pet-evidence.mjs [workspaceDir]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const ws = process.argv[2] ?? join(homedir(), ".wudao-desktop", "workspace");
const dir = join(ws, ".wudao", "companion");
const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };
const readLines = async (p) => { try { return (await readFile(p, "utf8")).split("\n").filter((l) => l.trim() !== ""); } catch { return []; } };
const rowsOf = async (p) => (await readLines(p)).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r !== null);

const thoughts = await rowsOf(join(dir, "pulse-thoughts.jsonl"));
const events = await rowsOf(join(dir, "events.jsonl"));
const circuits = (await readJson(join(dir, "circuits.json"))) ?? {};
const g = circuits.graph ?? {};

const fmt = (ms) => new Date(ms).toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });

// ── 念头流（皮层说出的话）──────────────────────────────────────────────────
const sortedThoughts = [...thoughts].sort((a, b) => (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0));
const topics = new Map();
for (const t of sortedThoughts) topics.set(t.topic ?? "", (topics.get(t.topic ?? "") ?? 0) + 1);
const MEM_WORDS = ["想起", "记得", "那次", "之前", "上次", "像那", "从前", "那几天"];
const memThought = sortedThoughts.filter((t) => MEM_WORDS.some((w) => String(t.text ?? "").includes(w)));
const errThoughts = sortedThoughts.filter((t) => String(t.text ?? "").startsWith("(error:"));
const trailingOk = (() => {
  let n = 0;
  for (let i = sortedThoughts.length - 1; i >= 0; i -= 1) {
    if (String(sortedThoughts[i].text ?? "").startsWith("(error: ")) break;
    n += 1;
  }
  return n;
})();

// ── 节律（拍间隔）─────────────────────────────────────────────────────────
const beats = events.filter((e) => e.kind === "beat").map((e) => e.atMs).sort((a, b) => a - b);
const gaps = beats.slice(-31).map((t, i, arr) => (i === 0 ? null : (t - arr[i - 1]) / 60_000)).filter((x) => x !== null).sort((a, b) => a - b);
const median = gaps.length === 0 ? null : gaps[Math.floor(gaps.length / 2)];

// ── 驱动力（为什么饿：把亏欠拆成「旧账 vs 静默滴注」）────────────────────
const HALF = { survive: 1, order: 7, belong: 3, esteem: 5, understand: 0.5, grow: 2 }; // 天
const now = Date.now();
const driveRows = events.filter((e) => e.kind === "drive" && e.payload?.drive !== undefined);
const driveView = (drive) => {
  const half = HALF[drive] * 86_400_000;
  let total = 0;
  let old = 0;
  let drip = 0;
  for (const r of driveRows) {
    if (r.payload.drive !== drive) continue;
    const age = now - r.atMs;
    if (!(age >= 0)) continue;
    const w = r.payload.delta * Math.pow(0.5, age / half);
    total += w;
    const ref = String(r.payload.evidenceRef ?? "");
    if (ref.startsWith("sense:")) drip += w; else old += w;
  }
  const satiety = Math.min(1, Math.max(0, 0.5 + total));
  return { drive, satiety: Math.round(satiety * 1000) / 1000, deficit: Math.round((1 - satiety) * 1000) / 1000, old: Math.round(old * 1000) / 1000, drip: Math.round(drip * 1000) / 1000 };
};
const drives = ["survive", "order", "belong", "esteem", "understand", "grow"].map(driveView).sort((a, b) => b.deficit - a.deficit);

console.log("=== 真机小精灵 · 内在生活看板 ===");
console.log(`数据目录: ${dir}\n`);
console.log("【它想了什么】");
console.log(`  念头总数 ${sortedThoughts.length}｜话题种类 ${topics.size}｜最近一条 ${sortedThoughts.length > 0 ? `${fmt(sortedThoughts[sortedThoughts.length - 1].createdAtMs)} ${sortedThoughts[sortedThoughts.length - 1].topic ?? ""}` : "—"}`);
console.log(`  带记忆语言（想起/记得/那次/之前…）的念头 ${memThought.length} 条（${sortedThoughts.length > 0 ? Math.round((memThought.length / sortedThoughts.length) * 100) : 0}%）`);
console.log(`  话题分布（前 6）：${[...topics.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, n]) => `${k}×${n}`).join("、")}`);
console.log(`  皮层：累计报错 ${errThoughts.length}｜末尾连续正常 ${trailingOk} 轮${trailingOk >= 3 ? "（在说话）" : trailingOk === 0 ? "（哑）" : ""}`);

console.log("\n【脑器官】");
console.log(`  印迹 ${(g.engram?.episodes ?? []).length} 条 / 链 ${(g.engram?.links ?? []).length}｜情结 ${(g.complexes ?? []).length}｜预测通道 ${Object.keys(g.worldPredictor?.rates ?? {}).length}｜蜂场位置 ${Object.keys(g.fieldActivation ?? {}).length}｜新生突触 ${(g.neoSynapses?.edges ?? []).length}`);
console.log(`  六区: ${Object.entries(g.regionActivation ?? {}).map(([k, v]) => `${k}=${Number(v).toFixed(2)}`).join(" ")}`);

console.log("\n【节律】");
console.log(`  最近 ${gaps.length} 拍间隔：中位 ${median === null ? "—" : `${median.toFixed(1)} 分`}（${gaps.length > 0 ? `${gaps[0].toFixed(1)}–${gaps[gaps.length - 1].toFixed(1)} 分` : "—"}）`);

console.log("\n【驱动力（为什么饿）】");
for (const d of drives) {
  console.log(`  ${d.drive.padEnd(10)} 亏欠 ${d.deficit.toFixed(3)}｜旧账 ${d.old.toFixed(3)} + 静默滴注 ${d.drip.toFixed(3)}`);
}
