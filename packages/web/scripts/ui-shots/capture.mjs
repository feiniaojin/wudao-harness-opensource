#!/usr/bin/env node
// ui-shots —— 墨玉视觉审计工装（DESIGN-LANGUAGE 的验收腿之一）。
//
// 为什么在仓库里：jsdom 只证 DOM 形状不证画面（0.3.78 教训）；任何视觉改动的
// 验收必须含真浏览器截图 + 真 WKWebView computed-style（macOS 12 地板引擎，
// wkprobe.swift）。本目录三件：
//   capture.mjs     无头 Chromium 截图（主窗三模式 / 宠物四态 / 任意点击链）
//   serve.mjs       已装 sidecar 对临时 HOME 起服务（零用户数据）+ 会话种子
//   wkprobe.swift   系统 WKWebView 快照/计算样式探针（透明窗同宠物窗管线）
//
// 用法（在 packages/web 下）：
//   pnpm build   # 先产出待测 dist
//   CHROME=<chromium 可执行文件> node scripts/ui-shots/capture.mjs /tmp/shots "main=/@text:继续上次会话"
//   UI_MODE=simple UI_GLASS=1 node scripts/ui-shots/capture.mjs /tmp/shots "home=/"
// 环境变量：UI_MODE=simple|buddy|advanced（默认 advanced）· UI_THEME=dark|light ·
//   UI_ACCENT=green|blue|black · UI_GLASS=1 模拟桌面壳玻璃（?shell=desktop+壁纸底）·
//   UI_WIZARD=1 不预置 wizard.completedVersion（要看首跑向导）· UI_NO_KEY=1 不给 Key
//   （要「未配置任何模型 Key」横幅）· WEB_DIR=<dist>（默认已装 app 的 sidecar web）·
//   W_<name>/H_<name> 按目标名给视口 · DPR=2。
// 目标语法：name=route@action@action…；action ∈
//   text:<可见文本> 点击 · sel:<css> 点击 · hover:<css> · key:<键> · wait:<ms> ·
//   eval:<js> · pet:<帧名> 发宠物状态帧（idle/working/answering/done/ask）· shot:<名> 中途截图。
//
// 红线：临时 HOME（零用户数据）；宠物态经 __TAURI_INTERNALS__ 垫片注入（不发真事件）。
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { readdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..", "..", ".."); // ui-shots → scripts → web → packages → 仓库根
const APP = "/Applications/悟道Harness.app/Contents";

/** playwright-core 解析：pnpm 仓没有顶层依赖位——从 .pnpm 内容可寻址仓里找（同本
 *  工装的临时用法；仓库正式依赖面不为此加包）。找不到时给出可操作的报错。 */
function resolvePlaywright() {
  const pnpmDir = join(REPO, "node_modules", ".pnpm");
  if (existsSync(pnpmDir)) {
    const hit = readdirSync(pnpmDir).filter((d) => /^playwright-core@/.test(d)).sort().pop();
    if (hit !== undefined) return join(pnpmDir, hit, "node_modules", "playwright-core", "index.mjs");
  }
  console.error("找不到 playwright-core（node_modules/.pnpm/playwright-core@*）。装一次：pnpm add -w -D playwright-core");
  process.exit(2);
}
const { chromium } = await import(resolvePlaywright());

const out = process.argv[2] ?? "/tmp/ui-shots/out";
await mkdir(out, { recursive: true });
const targets = process.argv.slice(3);
if (targets.length === 0) {
  console.error('用法：node scripts/ui-shots/capture.mjs <outDir> "name=route@action…"');
  process.exit(2);
}
const mode = process.env.UI_MODE ?? "advanced";
const theme = process.env.UI_THEME ?? "dark";
const accent = process.env.UI_ACCENT ?? "green";
const glass = process.env.UI_GLASS === "1";
const WEB = process.env.WEB_DIR ?? `${APP}/Resources/sidecar-resources/web`;

const home = await mkdtemp(join(tmpdir(), "ui-shot-home-"));
await writeFile(join(home, ".env"), "WUDAO_API_KEY=sk-ui-shot-placeholder\n");
const ghome = join(home, "wd-global");
await mkdir(ghome, { recursive: true });
await writeFile(
  join(ghome, "settings.json"),
  JSON.stringify({
    ...(process.env.UI_WIZARD === "1" ? {} : { wizard: { completedVersion: 1 } }),
    ui: { defaultMode: mode, theme, accent },
  }),
);
if (process.env.UI_SEED !== "0") {
  execFileSync(process.execPath, [join(HERE, "seed-session.mjs"), home, home], { stdio: "ignore" });
}
const srv = spawn(`${APP}/MacOS/wudao-server`, [`${APP}/Resources/sidecar-resources/wudao-server.cjs`], {
  cwd: home,
  env: { HOME: home, PATH: process.env.PATH, WUDAO_GLOBAL_HOME: ghome, WUDAO_UI_STATIC_DIR: WEB, ...(process.env.UI_NO_KEY === "1" ? {} : { WUDAO_API_KEY: "sk-" + "0".repeat(32) }) },
  stdio: ["ignore", "pipe", "pipe"],
});
let url = "";
await new Promise((res, rej) => {
  let buf = "";
  const t = setTimeout(() => rej(new Error("sidecar no open line: " + buf.slice(0, 300))), 30000);
  srv.stdout.on("data", (d) => { buf += d; const m = buf.match(/open: (http:\/\/127\.0\.0\.1:\d+\/)#(\S+)/); if (m) { url = `${m[1]}#${m[2]}`; clearTimeout(t); res(); } });
  srv.stderr.on("data", (d) => { buf += d; });
});

// 宠物窗状态注入：垫一个最小 Tauri 事件桥（__TAURI_INTERNALS__），capture 侧发帧。
const PET_SHIM = `(() => { let n = 0; const cbs = {}; const listens = {};
  window.__petShim = { emit(event, payload) { const id = listens[event]; if (id && cbs[id]) cbs[id]({ event, payload, id }); } };
  window.__TAURI_INTERNALS__ = {
    transformCallback(cb) { cbs[++n] = cb; return n; },
    invoke: async (cmd, args) => { if (cmd === "plugin:event|listen") { listens[args.event] = args.handler; return 1; }
      if (cmd === "plugin:event|unlisten") return null; if (cmd === "get_pet_skin") return "default"; return null; },
  }; })();`;
const IDLE = { busy: false, pendingPermission: false, reasoningActive: false, answerTail: "", busyToolCount: 0, busyNarration: null, workKind: null, ask: null, model: "deepseek-v4-flash", effort: "medium", workspaceName: "wudao-harness", workspacePath: null, modelChoices: null, recentWorkspaces: null };
const PET_FRAMES = {
  idle: IDLE,
  working: { ...IDLE, busy: true, reasoningActive: true, busyToolCount: 1, busyNarration: "正在读 tokens.css", workKind: "files" },
  answering: { ...IDLE, busy: true, answerTail: "圆角收口好了。旧断言已改成规则本身，184 个测试文件全绿。下一处值得看的是 chip 的字重，要我顺手收了吗？" },
  done: { ...IDLE, answerTail: "圆角收口好了。旧断言已改成规则本身，184 个测试文件全绿。" },
  ask: { ...IDLE, pendingPermission: true, ask: { toolName: "bash", summary: "pnpm -C packages/web vitest run tokens", canAlways: true } },
};
// 玻璃形态近似：桌面壳下侧栏/窗缘透材质（壁纸的深色模糊）——柔渐变充当「已模糊的壁纸」。
const wallpaper = `html { background-color:#0b0d12 !important; background-image:
  radial-gradient(900px 520px at 12% 8%, rgba(46,84,140,.55), transparent 62%),
  radial-gradient(800px 600px at 88% 18%, rgba(96,52,120,.45), transparent 60%),
  radial-gradient(1100px 700px at 55% 110%, rgba(18,92,74,.5), transparent 62%),
  linear-gradient(rgba(14,16,22,.62), rgba(14,16,22,.62)) !important; background-attachment: fixed !important; }`;
// 宠物窗的「桌面」：不压暗的壁纸（测气泡在各种底色上的可读性）。
const desktop = `html { background-color:#1b2430 !important; background-image:
  radial-gradient(700px 420px at 18% 12%, rgba(240,170,110,.55), transparent 60%),
  radial-gradient(760px 520px at 82% 24%, rgba(70,120,200,.6), transparent 62%),
  radial-gradient(900px 620px at 50% 108%, rgba(40,150,120,.55), transparent 64%),
  linear-gradient(160deg, #22303f, #141a22) !important; background-attachment: fixed !important; }`;

const exe = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const browser = await chromium.launch({ executablePath: exe, headless: true });
try {
  for (const t of targets) {
    const eq = t.indexOf("=");
    const name = t.slice(0, eq);
    const route = t.slice(eq + 1).split("@")[0];
    const pet = route.includes("pet.html");
    const actions = t.slice(eq + 1).split("@").slice(1);
    const w = Number(process.env[`W_${name}`] ?? (pet ? 420 : 1280));
    const h = Number(process.env[`H_${name}`] ?? (pet ? 720 : 820));
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: Number(process.env.DPR ?? 2) });
    const page = await ctx.newPage();
    await page.addInitScript(([th, ac]) => { try { localStorage.setItem("wudao.ui.theme", th); localStorage.setItem("wudao.ui.accent", ac); } catch {} }, [theme, accent]);
    if (pet) await page.addInitScript(PET_SHIM);
    const u = new URL(url);
    u.pathname = route.split("?")[0];
    u.search = route.includes("?") ? route.slice(route.indexOf("?")) : (glass && !pet ? "?shell=desktop" : "");
    await page.goto(u.href, { waitUntil: "networkidle" });
    if (glass && !pet) await page.addStyleTag({ content: wallpaper });
    if (pet) await page.addStyleTag({ content: desktop });
    await page.waitForTimeout(1500);
    for (const a of actions) {
      const i = a.indexOf(":");
      const kind = a.slice(0, i), arg = a.slice(i + 1);
      try {
        if (kind === "text") await page.getByText(arg, { exact: false }).first().click({ timeout: 4000 });
        else if (kind === "sel") await page.locator(arg).first().click({ timeout: 4000 });
        else if (kind === "hover") await page.locator(arg).first().hover({ timeout: 4000 });
        else if (kind === "wait") await page.waitForTimeout(Number(arg));
        else if (kind === "key") await page.keyboard.press(arg);
        else if (kind === "eval") await page.evaluate(arg);
        else if (kind === "probe") { const r = await page.evaluate(arg); console.log(`  probe ${name}:`, JSON.stringify(r)); continue; }
        else if (kind === "pet") await page.evaluate((frame) => window.__petShim.emit("wudao-pet-state", frame), [PET_FRAMES[arg]]);
        else if (kind === "shot") { await page.screenshot({ path: join(out, `${name}-${arg}.png`) }); continue; }
      } catch (e) {
        console.log(`  ! ${name}: action ${a} 失败：${String(e).split("\n")[0]}`);
      }
      await page.waitForTimeout(900);
    }
    await page.screenshot({ path: join(out, `${name}.png`) });
    const bodyText = (await page.evaluate(() => document.body.innerText)).slice(0, 160).replace(/\n+/g, " | ");
    console.log(`${name}: ${route} [${mode}/${theme}${glass ? "/glass" : ""}] text=${bodyText}`);
    await ctx.close();
  }
} finally {
  await browser.close();
  srv.kill("SIGTERM");
  await rm(home, { recursive: true, force: true });
}
