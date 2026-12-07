// 静态扫描总入口（2026-12-04 用户令：TS+Rust 都要扫，且要能跑完）。
// 为什么分进程：ESLint 10 单进程跨全部 tsconfig 做 type-aware 扫描时
// 内存/CPU 病态放大（分目录合计 ~1min，合跑 18min+ 且默认堆直接 OOM 崩）。
// 每个目录一个进程：内存有界、可并行演进、失败定位到目录。
//
// 棘轮语义：scripts/lint-baseline.json 记每目录 (error, warning) 基线。
//   - 超基线 → 红（存量只许降不许升）
//   - 低于基线 → 提示收紧（pnpm lint:ratchet 刷新基线落盘）
//   - 基线为 0 的目录（scripts 双目录已清零）→ 完全强制
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = join(HERE, "lint-baseline.json");
export const TARGETS = [
  "scripts",
  "apps/desktop/scripts",
  "packages/core/src",
  "packages/core/tests",
  "packages/web/src",
  "packages/web/tests",
  "packages/engine/src",
  "packages/engine/tests",
  "packages/cli/src",
  "packages/cli/tests",
  "packages/providers/src",
  "packages/evals/src",
  "packages/server/src",
  "packages/slack/src",
  "packages/browser/src",
];

function lintDir(target) {
  const r = spawnSync("npx", ["eslint", target, "--format", "json"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: "--max-old-space-size=8192" },
  });
  if (r.status !== 0 && r.stdout.trim() === "") {
    return { errors: 1, warnings: 0, crashed: r.stderr.slice(0, 300) };
  }
  let reports;
  try { reports = JSON.parse(r.stdout); } catch { return { errors: 1, warnings: 0, crashed: "json parse 失败" }; }
  let errors = 0, warnings = 0;
  for (const f of reports) { errors += f.errorCount; warnings += f.warningCount; }
  return { errors, warnings };
}

export function main() {
  const baseline = existsSync(BASELINE_PATH) ? JSON.parse(readFileSync(BASELINE_PATH, "utf8")) : {};
  const red = [], improved = [];
  const fresh = {};
  for (const t of TARGETS) {
    const { errors, warnings, crashed } = lintDir(t);
    if (crashed) { console.error(`${t}: 扫描崩溃 —— ${crashed}`); red.push(t); continue; }
    fresh[t] = { errors, warnings };
    const base = baseline[t] ?? { errors: 0, warnings: 0 };
    const mark = errors > base.errors || warnings > base.warnings ? "▲超基线" :
                 (errors < base.errors || warnings < base.warnings) ? "▼低于基线(可收紧)" : "=";
    console.log(`${t}: ${errors} err / ${warnings} warn  (基线 ${base.errors}/${base.warnings}) ${mark}`);
    if (errors > base.errors || warnings > base.warnings) red.push(t);
    if (errors < base.errors || warnings < base.warnings) improved.push(t);
  }
  if (process.argv.includes("--ratchet")) {
    writeFileSync(BASELINE_PATH, JSON.stringify(fresh, null, 2) + "\n");
    console.log(`\n基线已刷新落盘：${BASELINE_PATH}`);
  } else if (improved.length > 0) {
    console.log(`\n${improved.join(", ")} 低于基线——跑 \`pnpm lint:ratchet\` 收紧基线落盘`);
  }
  if (red.length > 0) {
    console.error(`\nlint red（超基线）: ${red.join(", ")}`);
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
