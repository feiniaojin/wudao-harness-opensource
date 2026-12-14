// 发版版本位一致性预检（release-gate 的第一步）。
//
// 为什么独立成文件：0.5.54 首版把它写成 release-gate.sh 里的内联 `node -e '...'`
// ——单引号脚本被 shell 解析截断（syntax error near unexpected token `)`），
// 门在 core 184 绿后炸在脚本层。独立文件可单跑、可单测、不受 shell 引号规则
// 折磨。
//
// 判据：以 packages/cli/package.json 的 version 为准，其余九位必须相等
// （P4 内核架构弧起第 10 位 = engine/package.json）。
// 历史：version.ts 的 VERSION 常量漏戳过四版（0.3.81/0.3.82/0.5.52/0.5.53），
// nokey-interactive-fallback 里有一致性钉，但它埋在 cli 全量套件长尾里——
// 实际流程从没跑到它就发了版。
import { readFileSync } from "node:fs";

// 仓外工作区成员（../wudao-brain）在开源形态缺席——两者的版本位只在私有
// 开发树有意义，缺席时跳过而不是判红（与 cli 的 brainPresent 同语义）。
import { existsSync } from "node:fs";

const SITES = [
  { file: "packages/cli/package.json", kind: "package-json" },
  { file: "packages/engine/package.json", kind: "package-json" },
  { file: "packages/web/package.json", kind: "package-json" },
  // 2026-12-08 补：这四个是可发布的 npm 包（cli 的运行时依赖），此前不在
  // 清单里，停在 0.5.50 而 cli 走到 0.5.71——打包出的 tarball 依赖
  // @wudao-org/core@0.5.50（npm 上不存在），安装必失败。
  { file: "packages/core/package.json", kind: "package-json" },
  { file: "packages/providers/package.json", kind: "package-json" },
  { file: "packages/server/package.json", kind: "package-json" },
  { file: "packages/browser/package.json", kind: "package-json" },
  // 2026-12-14 补：evals 同属 './packages/*' 通发面（publish job 全包 publish，
  // continue-on-error 吸收同号冲突）——不在 npm 上（E404）但漂移十版无人知，
  // 0.5.74 漂到 0.5.84 才被发版取证发现。入册防再漂。
  { file: "packages/evals/package.json", kind: "package-json" },
  { file: "../wudao-brain/packages/companion/package.json", kind: "package-json" },
  { file: "../wudao-brain/packages/companion-wiring/package.json", kind: "package-json" },
  { file: "apps/desktop/package.json", kind: "package-json" },
  { file: "apps/desktop/src-tauri/tauri.conf.json", kind: "package-json" },
  { file: "packages/cli/src/version.ts", kind: "version-const" },
  // 2026-12-09 补：0.5.76 打包 dmg 实测嵌着 0.5.66——这一位从 v0.5.66 起
  // 连漏十版（本文件注释自述「发版仪式第九版本位自此必查」，但清单里没有它）。
  { file: "packages/engine/src/services/version.ts", kind: "version-const" },
  { file: "apps/desktop/src-tauri/Cargo.toml", kind: "cargo-toml" },
  { file: "apps/desktop/src-tauri/Cargo.lock", kind: "cargo-lock" },
];

function readVersion(site) {
  const body = readFileSync(site.file, "utf8");
  if (site.kind === "package-json") return JSON.parse(body).version ?? null;
  if (site.kind === "version-const") {
    const m = body.match(/export const VERSION = "([^"]+)"/);
    return m ? m[1] : null;
  }
  if (site.kind === "cargo-toml") {
    const m = body.match(/^version = "([^"]+)"/m);
    return m ? m[1] : null;
  }
  // Cargo.lock：只认 wudao-harness-desktop 那个包块（文件里有几百个 version 行）。
  const m = body.match(/name = "wudao-harness-desktop"\nversion = "([^"]+)"/);
  return m ? m[1] : null;
}

const want = readVersion(SITES[0]);
if (want === null) {
  console.error("VERSION PRECHECK: 读不到 packages/cli/package.json 的 version");
  process.exit(1);
}
const bad = [];
for (const site of SITES) {
  if (site.file.startsWith("../") && !existsSync(site.file)) {
    console.log(`  skip ${site.file}（仓外成员缺席：开源形态）`);
    continue;
  }
  let got;
  try {
    got = readVersion(site);
  } catch (err) {
    bad.push(`${site.file} — 读失败（${err instanceof Error ? err.message : String(err)}）`);
    continue;
  }
  if (got !== want) bad.push(`${site.file} = ${String(got)}`);
}
if (bad.length > 0) {
  console.error(`VERSION DRIFT（应以 ${want} 为准）：`);
  for (const line of bad) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`  ${SITES.length} 处版本位一致 = ${want}`);
