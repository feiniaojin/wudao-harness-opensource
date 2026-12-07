#!/usr/bin/env node
// M-Fly W2 —— 咀嚼形态分布探针：真机数据上 classifyChewOf 到底判出什么？
//
// 动机（2026-11-25 干跑读数）：咀嚼行在真机恒为「驻留」（dwell）——「犹豫/走神」
// 两类从未出现，而设计验收明写「轨迹长度/类型不退化为单型」（W2 验收）。
// 定谳前先量：在真机图谱状态（carry/growth 原样）上扫强度×极性×点燃，
// 报告形态分布与三类判据的**余量**（离触发还差多少）。
//
// 纯只读（真机 circuits.json 只读不拷贝也能跑——chew 不落盘）；确定性。
// 用法：node scripts/dev/chew-shapes.mjs [workspaceDir]
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";

const ws = process.argv[2] ?? join(homedir(), ".wudao-desktop", "workspace");
const dir = join(ws, ".wudao", "companion");

// dist 走仓库自己的构建（先 pnpm --filter @wudao-org/companion build）。
const distRoot = new URL("../../packages/companion/dist/", import.meta.url);
const { chew, chewDepthOf, CHEW_PARAMS } = await import(new URL("index.js", distRoot).href);
// 图谱走 malecns-mb-motor-v1（chew 的 adj 就是细图）。
const wiring = await import(new URL("circuits/wiring/real.js", distRoot).href);
const graphMod = await import(new URL("graph.js", distRoot).href);

const malecns = await wiring.loadRealConnectome("malecns-mb-motor-v1");
if (malecns === null) { console.error("真实连接组产物缺席（malecns-mb-motor-v1）——本探针只在有产物的机器上有意义"); process.exit(2); }
const adj = graphMod.buildAdjacency(malecns);

const circuits = JSON.parse(await readFile(join(dir, "circuits.json"), "utf8"));
const g = circuits.graph ?? {};
const carry = g.activation ?? [];
const growth = g.growth ?? [];

// 扫描面：强度 0.1~1.0 × 极性 ± × 点燃（点燃拍深思 8 轮，普通强拍 4 轮）。
const shapes = { dwell: 0, oscillate: 0, wander: 0, unresolved: 0 };
let maxSpan = 0;      // 观察到的 v 全幅（max−min）
let maxSwings = 0;    // 观察到的跨中点往返次数
let maxDrift = 0;     // |v末−v首|
const rows = [];
for (const polarity of [1, -1]) {
  for (let i = 1; i <= 10; i += 1) {
    const intensity = i / 10;
    for (const spotlight of [false, true]) {
      const depth = chewDepthOf(intensity, spotlight);
      if (depth < 3) continue; // 单轮无形态（L57 行为等价边界——不在分布面内）
      const r = chew(adj, carry, { polarity, intensity, thoughtPulse: 0 }, growth, undefined, 1, depth);
      shapes[r.shape] += 1;
      const vs = r.trajectory.map((t) => t.v);
      const vmin = Math.min(...vs);
      const vmax = Math.max(...vs);
      const mid = (vmin + vmax) / 2;
      let swings = 0;
      let last = vs[0] > mid;
      for (const v of vs.slice(1)) {
        const up = v > mid;
        if (up !== last) { swings += 1; last = up; }
      }
      const drift = Math.abs(vs[vs.length - 1] - vs[0]);
      maxSpan = Math.max(maxSpan, vmax - vmin);
      maxSwings = Math.max(maxSwings, swings);
      maxDrift = Math.max(maxDrift, drift);
      rows.push({ polarity, intensity, spotlight, depth, shape: r.shape, span: (vmax - vmin).toFixed(3), swings, drift: drift.toFixed(3) });
    }
  }
}
console.log("=== 咀嚼形态分布探针（真机图谱态）===");
console.log(`数据: ${dir}（carry ${carry.length} 维 / growth ${growth.length} 边）`);
console.log(`扫描: 极性 ± × 强度 0.1~1.0 × 点燃（≥3 轮的深嚼共 ${rows.length} 组）`);
console.log(`\n形态分布: ${Object.entries(shapes).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`\n判据余量（观察到的最大值 vs 阈）：`);
console.log(`  犹豫 swingGap=${CHEW_PARAMS.swingGap}｜观察到的最大 v 全幅 ${maxSpan.toFixed(3)}｜最大往返 ${maxSwings} 次（阈 ${CHEW_PARAMS.swingMin}）`);
console.log(`  走神 wanderDrift=${CHEW_PARAMS.wanderDrift}｜观察到的最大 |v末−v首| ${maxDrift.toFixed(3)}`);
console.log(`  驻留 dwellEps=${CHEW_PARAMS.dwellEps} × dwellTail=${CHEW_PARAMS.dwellTail}`);
console.log("\n样例（每组一行）:");
for (const r of rows.slice(0, 12)) {
  console.log(`  ${r.polarity > 0 ? "+" : "−"} i=${r.intensity.toFixed(1)} ${r.spotlight ? "点燃" : "　　"} ${r.depth} 轮 → ${r.shape.padEnd(11)} 全幅 ${r.span} 往返 ${r.swings} 漂移 ${r.drift}`);
}
console.log("\n读法：若全幅 ≪ swingGap 且漂移 ≪ wanderDrift，两类不是「没校准」而是**结构上到不了**");
console.log("（同极性回响种子单调收敛）——修法在喂法（竞争种子/轮换极性），不在调阈。");

// ── L94 竞争场景：暗心境（负极性种子）× 亮想起（正回路上的 extraSeeds）──
// 回响重播整套种子后，摇摆是否从真竞争里长出来（不是调阈调出来的）。
const dan = adj.danPam.slice(0, 24);   // 奖励通路（正）
const _ppl = adj.danPpl1.slice(0, 24); // 厌恶通路（负）——本轮未打印，留档
console.log("\n=== L94 竞争场景（暗心境 × 亮想起，extraSeeds 随回响重播）===");
const compShapes = { dwell: 0, oscillate: 0, wander: 0, unresolved: 0 };
let compMaxSpan = 0;
let compMaxSwings = 0;
let compMaxDrift = 0;
for (let i = 3; i <= 10; i += 1) {
  const mood = i / 10;                       // 暗心境强度
  for (let w = 2; w <= 8; w += 1) {          // 亮想起总加注（boostCap 0.35 口径内）
    const per = w / 10 / dan.length;
    const seeds = dan.map((node) => ({ node, weight: per }));
    for (const spotlight of [false, true]) {
      const depth = chewDepthOf(mood, spotlight);
      if (depth < 3) continue;
      const r = chew(adj, carry, { polarity: -1, intensity: mood, thoughtPulse: 0 }, growth, seeds, 1, depth);
      compShapes[r.shape] += 1;
      const vs = r.trajectory.map((t) => t.v);
      const vmin = Math.min(...vs);
      const vmax = Math.max(...vs);
      const mid = (vmin + vmax) / 2;
      let swings = 0;
      let last = vs[0] > mid;
      for (const v of vs.slice(1)) {
        const up = v > mid;
        if (up !== last) { swings += 1; last = up; }
      }
      compMaxSpan = Math.max(compMaxSpan, vmax - vmin);
      compMaxSwings = Math.max(compMaxSwings, swings);
      compMaxDrift = Math.max(compMaxDrift, Math.abs(vs[vs.length - 1] - vs[0]));
    }
  }
}
console.log(`形态分布: ${Object.entries(compShapes).map(([k, n]) => `${k}×${n}`).join(" ")}`);
console.log(`最大 v 全幅 ${compMaxSpan.toFixed(3)}（swingGap ${CHEW_PARAMS.swingGap}）｜最大往返 ${compMaxSwings} 次（阈 ${CHEW_PARAMS.swingMin}）｜最大漂移 ${compMaxDrift.toFixed(3)}（wanderDrift ${CHEW_PARAMS.wanderDrift}）`);
console.log("（若仍全驻留：竞争在单拍内还是被横向抑制并成一局——犹豫可能在**拍间**尺度（反刍/心境拉锯），记录负结果不硬造。）");
