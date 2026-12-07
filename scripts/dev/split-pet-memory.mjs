#!/usr/bin/env node
// 2026-12-04 车道归属——一次性分拣迁移：把精灵的守夜日记从主车道的长期
// 记忆库（.wudao/memory/memory.jsonl）分到精灵自己的库
// （.wudao/memory/pet/memory.jsonl）。判据是内容标记（守人/孤独/问候/
// 静默/夜浪/潮汐律/第N问/读数…）——精灵的自述词汇高度特异，与主车道的
// 工作知识（Three.js/工作区事实/教训）无重叠面。
// 幂等：先读两库现状，按 id 去重；dry-run 打印分拣结果不落盘。
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname } from "node:path";

const argv = process.argv.slice(2).filter((a) => a !== "--dry");
const DRY = process.argv.includes("--dry");
const WS = argv[0] ?? join(process.env.HOME ?? "", ".wudao-desktop", "workspace");
const MAIN = join(WS, ".wudao", "memory", "memory.jsonl");
const PET = join(WS, ".wudao", "memory", "pet", "memory.jsonl");

const PET_MARKERS = [
  "守人", "守夜人", "孤独读数", "孤独 0", "静默第", "夜浪", "潮汐律",
  "第五问", "第四问", "第三问", "第二问", "首问", "预写档", "晨钟",
  "夜账", "守候", "出网取热榜",
];
const isPet = (e) => {
  const tags = (e.tags ?? []).join(" ");
  const text = e.text ?? e.content ?? "";
  return PET_MARKERS.some((m) => text.includes(m) || tags.includes(m));
};

const [mainRaw, petRaw] = await Promise.all([
  readFile(MAIN, "utf8").catch(() => ""),
  readFile(PET, "utf8").catch(() => ""),
]);
const seen = new Set();
const petKeep = [], mainKeep = [];
let moved = 0, stayed = 0, skippedPetDup = 0;
for (const line of mainRaw.split("\n")) {
  if (line.trim() === "") continue;
  let e; try { e = JSON.parse(line); } catch { mainKeep.push(line); continue; }
  if (isPet(e)) {
    if (seen.has(e.id)) { skippedPetDup++; continue; }
    seen.add(e.id); petKeep.push(JSON.stringify(e)); moved++;
  } else { mainKeep.push(line); stayed++; }
}
for (const line of petRaw.split("\n")) {
  if (line.trim() === "") continue;
  let e; try { e = JSON.parse(line); } catch { petKeep.push(line); continue; }
  if (seen.has(e.id)) continue;
  seen.add(e.id); petKeep.push(JSON.stringify(e));
}
console.log(`分拣：迁精灵 ${moved} 条｜主车道留 ${stayed} 条｜pet 库既有/去重 ${skippedPetDup} 条`);
console.log(`主库 → ${MAIN} (${mainKeep.length} 行)｜精灵库 → ${PET} (${petKeep.length} 行)`);
if (DRY) { console.log("(dry-run 不落盘)"); process.exit(0); }
await mkdir(dirname(PET), { recursive: true });
await writeFile(MAIN, mainKeep.join("\n") + (mainKeep.length ? "\n" : ""), "utf8");
await writeFile(PET, petKeep.join("\n") + (petKeep.length ? "\n" : ""), "utf8");
console.log("落盘完成");
