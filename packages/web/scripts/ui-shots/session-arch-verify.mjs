#!/usr/bin/env node
// 用户裁定 12-19（会话级状态架构收敛）——真机验证件。
// 与 capture.mjs 同骨架，但起的是**本地 CLI dist**（node packages/cli/dist/
// index.js ui——引擎走本仓刚重建的 engine dist），不碰已装 app。场景：
//   1. 模型=会话级：A 会话自带 model_change=Y → resume A → chip 显示 Y；
//      切到无记录的 B → chip 回启动默认（不是 A 的 Y）。
//   2. 工作空间=会话级：A 会话自带 agent_root=rootA → resume A → agentRoot
//      =rootA；切到无记录的 B → agentRoot 回会话锚（HOME，不是 rootA）。
// 探针：页内 fetch POST /op（同源+token——与 web 客户端同一通道）读
// statusline 文本（模型 chip）与 agentRootStatus；逐步截图留证。
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..", "..");
const WEB = join(REPO, "packages", "web", "dist");
const CLI_ENTRY = join(REPO, "packages", "cli", "dist", "index.js");

function resolvePlaywright() {
  const pnpmDir = join(REPO, "node_modules", ".pnpm");
  if (existsSync(pnpmDir)) {
    const hit = readdirSync(pnpmDir).filter((d) => /^playwright-core@/.test(d)).sort().pop();
    if (hit !== undefined) return join(pnpmDir, hit, "node_modules", "playwright-core", "index.mjs");
  }
  console.error("playwright-core 不在仓依赖位（node_modules/.pnpm/playwright-core@*）");
  process.exit(2);
}
const { chromium } = await import(resolvePlaywright());

const out = process.argv[2] ?? "/tmp/session-arch-shots";
await mkdir(out, { recursive: true });

// —— 临时 HOME + 全局 settings（跳过首跑向导）+ 合成会话 A/B ——
const home = await mkdtemp(join(tmpdir(), "wudao-arch-verify-"));
const rootA = await mkdtemp(join(tmpdir(), "wudao-arch-rootA-"));
const ghome = join(home, "wd-global");
await mkdir(ghome, { recursive: true });
await writeFile(join(ghome, "settings.json"), JSON.stringify({ wizard: { completedVersion: 1 }, ui: { defaultMode: "advanced", theme: "dark", accent: "green" } }));
await writeFile(join(home, ".env"), "WUDAO_API_KEY=sk-ui-shot-placeholder\n");
const sessionsDir = join(home, ".wudao", "sessions");
await mkdir(sessionsDir, { recursive: true });
const row = (o) => JSON.stringify(o) + "\n";
// A：自带 model_change（Y 模型）+ agent_root（rootA）——「A 会话切过模型/根」的落盘形。
await writeFile(join(sessionsDir, "archverifya.jsonl"),
  row({ role: "user", content: "会话 A 的提问（架构验证合成数据）", uuid: "a-u1" })
  + row({ type: "model_change", model: "arch-y-model", provider: "arch-p", at: "2026-12-19T00:00:00.000Z" })
  + row({ type: "agent_root", data: { path: rootA, at: "2026-12-19T00:00:00.000Z" } }));
// B：无任何记录（pre-M58 老会话形）。
await writeFile(join(sessionsDir, "archverifyb.jsonl"),
  row({ role: "user", content: "会话 B 的提问（架构验证合成数据）", uuid: "b-u1" }));

const srv = spawn(process.execPath, [CLI_ENTRY, "ui"], {
  cwd: home,
  env: {
    HOME: home, PATH: process.env.PATH, WUDAO_GLOBAL_HOME: ghome,
    WUDAO_UI_STATIC_DIR: WEB, WUDAO_API_KEY: "sk-" + "0".repeat(32),
    WUDAO_DISABLE_PEER: "1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let url = "";
await new Promise((res, rej) => {
  let buf = "";
  const t = setTimeout(() => rej(new Error("server no open line: " + buf.slice(0, 400))), 30000);
  srv.stdout.on("data", (d) => { buf += d; const m = buf.match(/open: (http:\/\/127\.0\.0\.1:\d+\/)#(\S+)/); if (m) { url = `${m[1]}#${m[2]}`; clearTimeout(t); res(); } });
  srv.stderr.on("data", (d) => { buf += d; });
});

const exe = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({ executablePath: exe, headless: true });
const results = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 820 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(out, "01-boot.png") });

  // 探针：输入框模型 chip（.chip.model .chip-label——用户可见面）+ agentRootStatus op。
  const probe = async (label) => {
    const chipModel = await page.evaluate(() => document.querySelector(".chip.model .chip-label")?.textContent ?? "");
    const line = await page.evaluate(() => document.querySelector(".statusline")?.textContent ?? "");
    const token = new URL(page.url()).hash.replace(/^#/, "") || new URL(page.url()).searchParams.get("t") || "";
    const root = await page.evaluate(async (t) => {
      const r = await fetch(`/op?t=${encodeURIComponent(t)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 1, op: { op: "agentRootStatus" } }) });
      return await r.json();
    }, token).catch(() => null);
    const rec = { label, chipModel: chipModel.trim(), statusline: line.trim(), agentRootStatus: root?.ok ?? root };
    results.push(rec);
    console.log(`[probe] ${label}:`, JSON.stringify(rec));
    return rec;
  };
  const resume = (id) => page.evaluate(async (args) => {
    const r = await fetch(`/op?t=${encodeURIComponent(args.t)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: 3, op: { op: "resume", id: args.id } }) });
    return await r.json();
  }, { id, t: new URL(page.url()).hash.replace(/^#/, "") || new URL(page.url()).searchParams.get("t") || "" });

  await probe("boot");

  await resume("archverifya");
  await page.waitForTimeout(2000);
  await page.screenshot({ path: join(out, "02-session-a.png") });
  const a = await probe("session-A（自带 model_change=Y + agent_root=rootA）");

  await resume("archverifyb");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: join(out, "03-session-b.png") });
  const b = await probe("session-B（无记录→启动默认+会话锚）");

  // 断言：A 显示 Y 模型；B 回启动默认（非 Y）；A 的根=rootA；B 的根=会话锚（非 rootA）。
  const aModel = a.chipModel;
  const bModel = b.chipModel;
  const aRoot = a.agentRootStatus?.agentRoot ?? "";
  const bRoot = b.agentRootStatus?.agentRoot ?? "";
  const checks = [
    ["A 的模型 chip = Y（会话自身记录胜出）", aModel === "arch-y-model"],
    ["B 的模型 chip ≠ A 的 Y（回启动默认，不串道）", bModel !== "arch-y-model" && bModel !== ""],
    ["A 的活根 = rootA", aRoot === rootA],
    ["B 的活根 ≠ rootA（回会话锚）", bRoot !== rootA && bRoot !== ""],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? "✓" : "✗"} ${name}`);
  const allOk = checks.every(([, ok]) => ok);
  console.log(allOk ? "真机验证：全绿" : "真机验证：有红");
  await writeFile(join(out, "results.json"), JSON.stringify({ url, home, rootA, results, checks }, null, 2));
  process.exitCode = allOk ? 0 : 1;
} finally {
  await browser.close().catch(() => {});
  srv.kill("SIGTERM");
  await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
  await rm(rootA, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
