// 常驻服务：已装 sidecar 对临时 HOME 起服务（零用户数据），打印 URL 后存活 N 秒。
// 用法：UI_MODE=buddy WEB_DIR=<dist> node serve.mjs <秒>   （与 wkprobe 配合做真 WebKit 探针）
import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
const APP = "/Applications/悟道Harness.app/Contents";
const WEB = process.env.WEB_DIR ?? `${APP}/Resources/sidecar-resources/web`;
const secs = Number(process.argv[2] ?? 120);
const home = await mkdtemp(join(tmpdir(), "ui-serve-home-"));
const ghome = join(home, "wd-global");
await mkdir(ghome, { recursive: true });
await writeFile(join(ghome, "settings.json"), JSON.stringify({ wizard: { completedVersion: 1 }, ui: { defaultMode: process.env.UI_MODE ?? "buddy", theme: process.env.UI_THEME ?? "dark", accent: "green" } }));
if (process.env.UI_SEED !== "0") execFileSync(process.execPath, ["/tmp/ui-shots/seed-session.mjs", home, home], { stdio: "ignore" });
const srv = spawn(`${APP}/MacOS/wudao-server`, [`${APP}/Resources/sidecar-resources/wudao-server.cjs`], { cwd: home, env: { HOME: home, PATH: process.env.PATH, WUDAO_GLOBAL_HOME: ghome, WUDAO_API_KEY: "sk-0123456789abcdef0123456789abcdef", WUDAO_UI_STATIC_DIR: WEB }, stdio: ["ignore", "pipe", "pipe"] });
let url = "";
await new Promise((res, rej) => {
  let buf = ""; const t = setTimeout(() => rej(new Error("no open line: " + buf.slice(0, 200))), 30000);
  srv.stdout.on("data", (d) => { buf += d; const m = buf.match(/open: (http:\/\/127\.0\.0\.1:\d+\/#\S+)/); if (m) { url = m[1]; clearTimeout(t); res(); } });
  srv.stderr.on("data", (d) => { buf += d; });
});
console.log("URL " + url);
const stop = () => { srv.kill("SIGTERM"); setTimeout(() => process.exit(0), 300); };
setTimeout(stop, secs * 1000);
process.on("SIGTERM", stop); process.on("SIGINT", stop);
