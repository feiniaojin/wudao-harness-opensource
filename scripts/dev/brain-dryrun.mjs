#!/usr/bin/env node
// 真机数据干跑 —— 发版前的第三腿（单测钉机制 / 长跑钉涌现 / **干跑钉真机形态**）。
//
// 为什么要有它：L73（停机跨日）、L75b（空 engram 对象让回填永不触发）、L76
// （区域层真机六区五区满格）、L81（回退链焊死）四颗雷，单测与 marathon 全绿，
// 装机才炸——它们全是**真机数据形状**的问题（旧档的字段形态/历史账本的
// 分布），测试夹具造不出来。本工具把真机 companion 目录拷到 tmpdir，用
// **仓库当前构建的 runtime** 推 N 拍，直接看器官读出与神游材料。
//
// 红线：真机目录只读（拷贝后再动）；拷贝落在 os tmpdir，跑完即删（--keep 留证）。
// 用法：node scripts/dev/brain-dryrun.mjs [--ticks 3] [--step-minutes 60] [--material] [--keep] [--src DIR]
//      [--mode signal|always|off] [--user-away-hours H] [--life]
// --life：每 5 拍往账本落一条 hotchat（模拟皮层去执行了「看世界」——器官才有动态）。
// 档位照真机（档上无 settings.json = 缺省 pet:"always"——不替真机做选择）；--mode 可强改。
// 前置：pnpm --filter @wudao-org/core build && …providers && …companion && pnpm --filter wudao-harness build
import { cp, mkdtemp, rm, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const argv = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : dflt;
};
const TICKS = Number(flag("--ticks", "3"));
const STEP_MIN = Number(flag("--step-minutes", "60"));
const SHOW_MATERIAL = argv.includes("--material");
const KEEP = argv.includes("--keep");
const SRC = flag("--src", join(homedir(), ".wudao-desktop", "workspace", ".wudao", "companion"));
const userAwayMs = flag("--user-away-hours", "") === "" ? null : Number(flag("--user-away-hours", "")) * 3_600_000;
const MODE = flag("--mode", "");

const repoRoot = resolve(fileURLToPath(new URL(".", import.meta.url)), "..", "..");
const distRuntime = join(repoRoot, "packages", "cli", "dist", "companion-runtime.js");
if (!existsSync(distRuntime)) {
  console.error(`缺 ${distRuntime} —— 先构建：pnpm --filter @wudao-org/core build && pnpm --filter @wudao-org/providers build && pnpm --filter @wudao-org/companion build && pnpm --filter wudao-harness build`);
  process.exit(2);
}
if (!existsSync(join(SRC, "circuits.json"))) {
  console.error(`真机目录缺 circuits.json：${SRC}`);
  process.exit(2);
}

const work = await mkdtemp(join(tmpdir(), "wudao-brain-dryrun-"));
const root = join(work, "ws");
const dir = join(root, ".wudao", "companion");
await cp(SRC, dir, { recursive: true });

const readJson = async (p) => { try { return JSON.parse(await readFile(p, "utf8")); } catch { return null; } };
const before = await readJson(join(dir, "circuits.json"));
const countOf = (rows, needle) => rows.split("\n").filter((l) => l.includes(needle)).length;
const eventsBefore = await readFile(join(dir, "events.jsonl"), "utf8").catch(() => "");
const g0 = before?.graph ?? {};
console.log("=== 真机数据干跑 ===");
console.log(`源: ${SRC}`);
console.log(`工作副本: ${work}${KEEP ? "" : "（跑完即删）"}`);
console.log(`拍数 ${TICKS} × 步长 ${STEP_MIN} 分钟；时钟从现在 +${STEP_MIN} 分钟起；档位 ${MODE === "" ? "照真机档（缺省 pet:always）" : MODE}；用户沉默 ${userAwayMs === null ? "null（同真机重启后）" : `${userAwayMs / 3_600_000}h`}`);
console.log("\n【干跑前】");
const organLine = (g) => `印迹: ${(g.engram?.episodes ?? []).length} 条 / 链 ${(g.engram?.links ?? []).length}｜情结: ${(g.complexes ?? []).length}｜预测通道: ${Object.keys(g.worldPredictor?.rates ?? {}).length}｜蜂场位置: ${Object.keys(g.fieldActivation ?? {}).length}｜新生突触: ${(g.neoSynapses?.edges ?? []).length}`;
console.log(`  ${organLine(g0)}`);
console.log(`  engram 字段形态: ${g0.engram === undefined ? "缺失" : g0.engram === null ? "null" : `对象（episodes=${(g0.engram.episodes ?? []).length}）`}`);
console.log(`  账本: events ${countOf(eventsBefore, "{")} 行｜回填锚行 ${countOf(eventsBefore, '"engram-backfill"')} 条`);

const { createCompanionRuntime } = await import(pathToFileURL(distRuntime).href);
// 首拍就过 stale 线：真机 app 活着（owner 心跳新鲜），时钟先拨一个步长再推——
// 干跑看的是「接管后的拍」，不是 not-owner 早退。
const startMs = Date.now() + STEP_MIN * 60_000;
let clock = startMs;
const rt = createCompanionRuntime({
  rootDir: root,
  ownerId: "brain-dryrun",
  lane: "pet",
  now: () => clock,
  // 信号桩：无 mission/goal（精灵车道本就几乎无）；用户沉默时长缺省 null——与
  // 真机重启后一致（petLastUserTurnMs 是进程内事实，重启后用户没说过=无从判距）。
  readSignals: (nowMs) => ({
    nowMs,
    userAwayMs,
    mission: { active: false, oldestTodoSinceMs: null },
    goal: { active: false, budgetRemaining: true, lastSettlementMs: null },
  }),
  readActivity: () => ({ activityMs: 0, idleMs: STEP_MIN * 60_000 }),
  isRunInFlight: () => false,
  // 不传 senseFetcher：零网络（时序+社交感官照常——真机网络面不在干跑职责内）。
});
if (MODE !== "") rt.setMode(MODE);

const fmt = (ms) => new Date(ms).toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
const brainKeys = ["recallLine", "chewLine", "complexLine", "fieldLine", "regionLine", "worldSurpriseLine"];
const SHORT = { recallLine: "想起", chewLine: "咀嚼", complexLine: "情结", fieldLine: "蜂场", regionLine: "区域", worldSurpriseLine: "意外" };
const distinct = new Map(brainKeys.map((k) => [k, new Map()]));
let beats = 0;
let wanderBeats = 0;
let ptrInMat = 0;
let matWithBrain = 0;
const matLens = [];
const complexInMat = [];
let matShown = 0;
// --life：按固定节律往账本里落生活事件（模拟皮层真的去执行了念头——看世界
// 每 5 拍一次）。没有生活事件，想起/情结门/预测器都是静态的，看不出动态。
const LIFE = argv.includes("--life");
for (let i = 0; i < TICKS; i += 1) {
  clock = startMs + i * STEP_MIN * 60_000;
  if (LIFE && i > 0 && i % 5 === 0) {
    const { appendFile, mkdir } = await import("node:fs/promises");
    await mkdir(dir, { recursive: true });
    await appendFile(join(dir, "events.jsonl"), `${JSON.stringify({ sourceId: `dry-hotchat-${i}`, kind: "hotchat", payload: {}, atMs: clock - 5 * 60_000 })}\n`, "utf8");
  }
  const r = await rt.tick();
  if (r.acted) beats += 1;
  const snap = await rt.snapshot();
  const bw = snap.brainWaves ?? {};
  const c = (await readJson(join(dir, "circuits.json")))?.graph ?? {};
  const cx = [...(c.complexes ?? [])].sort((a, b) => b.n - a.n).slice(0, 4);
  const parts = [];
  for (const k of brainKeys) {
    const v = bw[k];
    if (typeof v === "string" && v !== "") {
      const m = distinct.get(k);
      m.set(v, (m.get(v) ?? 0) + 1);
      parts.push(`${SHORT[k]}「${v}」`);
    }
  }
  const d = rt.takeInjection();
  let mat = "无材料";
  if (d !== undefined) {
    matLens.push(d.length);
    const isWander = d.includes("free-association");
    if (isWander) wanderBeats += 1;
    const lines = brainKeys.filter((k) => k !== "worldSurpriseLine").map((k) => bw[k]).filter((v) => typeof v === "string" && v !== "");
    const hits = lines.filter((l) => d.includes(l));
    if (hits.length > 0) matWithBrain += 1;
    const hasPtr = d.includes("有件事你反复想起");
    if (hasPtr) ptrInMat += 1;
    if (typeof bw.complexLine === "string" && bw.complexLine !== "") complexInMat.push(d.includes(bw.complexLine) ? 1 : 0);
    mat = `${isWander ? "神游" : "有据"} ${d.length}字 脑行${hits.length}/${lines.length}${hasPtr ? " 指针✓" : ""}`;
    if (SHOW_MATERIAL && isWander && matShown < 3) { // --material：前三份神游材料全文
      matShown += 1;
      console.log(`  ┌─ 神游材料样本 ${matShown}（${d.length} 字）─`);
      console.log(`  ${d.split("\n").join("\n  ")}`);
      console.log("  └─");
    }
  }
  console.log(`#${String(i + 1).padStart(2)} ${fmt(clock).slice(6)} ${r.reason}${LIFE && i > 0 && i % 5 === 0 ? "+看世界" : ""}｜印迹${(c.engram?.episodes ?? []).length} 情结${cx.map((x) => `${x.key.slice(0, 4)}×${x.n}`).join(",")} 链${(c.engram?.links ?? []).length} 新突触${(c.neoSynapses?.edges ?? []).length}｜${parts.join(" ")}｜${mat}`);
}

const eventsAfter = await readFile(join(dir, "events.jsonl"), "utf8").catch(() => "");
const gN = (await readJson(join(dir, "circuits.json")))?.graph ?? {};
console.log("\n【干跑小结】");
console.log(`  拍 ${TICKS} 里成拍 ${beats}（神游 ${wanderBeats}）；锚行 ${countOf(eventsBefore, '"engram-backfill"')} → ${countOf(eventsAfter, '"engram-backfill"')} 条`);
console.log(`  前: ${organLine(g0)}`);
console.log(`  后: ${organLine(gN)}`);
console.log(`  神游材料: ${matLens.length} 份，均长 ${matLens.length > 0 ? Math.round(matLens.reduce((a, b) => a + b, 0) / matLens.length) : 0} 字；带脑行 ${matWithBrain} 份；带情结指针 ${ptrInMat} 份`);
if (complexInMat.length > 0) console.log(`  情结行进素材 ${complexInMat.filter((x) => x === 1).length}/${complexInMat.length} 份（观察面有情结行的拍里）`);
for (const k of brainKeys) {
  const m = distinct.get(k);
  if (m.size === 0) { console.log(`  ${SHORT[k]}: 未出现`); continue; }
  console.log(`  ${SHORT[k]}: ${[...m.entries()].sort((a, b) => b[1] - a[1]).map(([v, n]) => `「${v}」×${n}`).join(" ")}`);
}
if (!KEEP) {
  await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  console.log("  工作副本已删。");
} else {
  console.log(`  工作副本保留：${work}`);
}
