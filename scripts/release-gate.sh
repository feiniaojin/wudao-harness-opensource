#!/bin/bash
# Release gate — the honest version (0.3.18 lessons, encoded).
#
#   1. Anti-false-green (0.3.18): `pnpm test | tail` returns tail's exit 0 even
#      when vitest failed. Here every test run's exit code goes through
#      `if out=$(...)` directly — nothing between us and vitest's status —
#      and ALL_GREEN is printed only when every step really exited 0.
#   2. Serial by design (0.3.16): parallel package runs starve core's
#      write-verify suites (node --check / py_compile spawn budgets). One
#      package at a time; core additionally runs with --no-file-parallelism.
#      cli joins core's --no-file-parallelism from 0.3.19: two gate rounds
#      each red on a DIFFERENT cli test (file-changes round-robin, then
#      tui-ux permission-mode cycling), both solo-green — the 180-file suite
#      at full parallelism starves its own deadline-sensitive tests on a
#      machine already warm from six prior packages (same mechanism the
#      0.3.16 note documented for core).
#   3. Build + check first (0.3.18): evals resolves workspace deps through
#      their dist exports, so tests must see a fresh build; and vitest does
#      NOT typecheck (det-57 shipped two type errors that only tsc caught —
#      discovered mid-release by desktop's build-sea), so `pnpm check`
#      (tsc --noEmit across packages) runs before any test.
#
# Usage: pnpm release:gate   (or: bash scripts/release-gate.sh)
set -o pipefail
cd "$(dirname "$0")/.." || exit 1

fail=0
ok=()
step() { printf '\n=== %s ===\n' "$1"; }

step "version positions (nine sites — 0.3.0/0.3.51/0.3.81-83/0.5.52-53 都栽在这)"
# 版本漂移是最便宜的失败——1 秒可查，却让 0.5.52/0.5.53 两版连漏 version.ts。
# 放在最前：先拦住漂移，再花十分钟跑测试。
# 实现独立成 scripts/check-version-positions.mjs（0.5.54 首版内联 node -e 被
# shell 引号规则截断，门在 core 184 绿后炸在脚本层——不再写内联脚本）。
node scripts/check-version-positions.mjs || { echo "FAIL version positions"; exit 1; }

step "build (fresh dist — evals reads workspace deps through their exports)"
pnpm build >/dev/null || { echo "FAIL build"; exit 1; }

step "check (tsc --noEmit, every package + root scripts)"
pnpm check >/dev/null || { echo "FAIL check"; exit 1; }

step "lint (ESLint 分目录棘轮 + cargo clippy —— 2026-12-04 静态扫描强制令)"
# 棘轮：scripts/lint-baseline.json 记存量，只许降不许升（存量 4.6k 分批清偿，
# 债务面即门红面——新增红当版修）。clippy -D warnings 全绿基线（0.5.66 后）。
pnpm lint:all >/dev/null || { echo "FAIL lint (run pnpm lint for the per-dir table)"; exit 1; }

step "lint:layers (depcruise 分层六规则 + 基线棘轮 —— 内核架构 P1 T1.4)"
# 规则来源 spec §2「依赖规则（可被工具强制）」：.dependency-cruiser.cjs 机器化
# 六规则；.dependency-cruiser-known-violations.json 记存量（157 循环债务入册，
# 只许降不许升）——基线内存量豁免，新增违规退出非零使门红。ESLint 侧同语义
# 镜像（no-restricted-imports 深导禁令，T1.3）已并入上一步的分目录棘轮。
pnpm lint:layers >/dev/null || { echo "FAIL lint:layers (run pnpm lint:layers for the violation list)"; exit 1; }

run_pkg() { # $1 = dir under packages/, $2... = extra vitest args
  local pkg="$1"; shift
  step "test packages/$pkg"
  local out
  # Full per-package output persists to /tmp — the 0.3.19 gate reds (two
  # rounds, two different tests) were undebuggable from the greps alone;
  # the assertion that names the root cause lives in this file now.
  if out=$( (cd "packages/$pkg" && pnpm vitest run "$@" 2>&1) ); then
    printf '%s\n' "$out" > "/tmp/wudao-release-gate-$pkg.log"
    printf '%s\n' "$out" | grep -E "Test Files .*passed" | tail -1
    ok+=("$pkg")
  else
    printf '%s\n' "$out" > "/tmp/wudao-release-gate-$pkg.log"
    printf '%s\n' "$out" | grep -E "Test Files|FAIL|ELIFECYCLE" | tail -5
    echo "FAIL packages/$pkg (full output: /tmp/wudao-release-gate-$pkg.log)"
    fail=1
  fi
}

# Short packages first (fast feedback), cli last (it is the long pole).
run_pkg core --no-file-parallelism
run_pkg providers
# 2026-12-03 大脑私有化：companion/wiring 已迁仓外私有仓（../wudao-brain）。
# 本机在场 → 跑它的全量测试（520+）；缺席（CI/OSS 模拟）→ 跳过（cli 全量
# 经 workspace 链接跑真包，脑的行为另有验收）。
if [ -d "../wudao-brain/packages/companion" ]; then
  step "test wudao-brain (private companion + wiring)"
  out=$( (cd ../wudao-brain && pnpm -r --filter './packages/*' run test) )
  printf '%s\n' "$out" > /tmp/wudao-release-gate-brain.log
  printf '%s\n' "$out" | grep -E "Test Files .*passed" | tail -2
else
  step "test wudao-brain (absent — skipped)"
  echo "skip"
fi
run_pkg server
run_pkg slack
run_pkg web
run_pkg evals
# --testTimeout: the posix 5s default assumes a quiet dev box (cli's own
# config comment); a release run on a busy desktop (load ~20) trips the
# TUI/timing suites non-deterministically — the exact failure mode the
# config already gives win32 20s for. Three 0.3.19 gate rounds, three
# different cli tests, all solo-green: the budget, not the tests.
run_pkg cli --no-file-parallelism --testTimeout=20000

step "summary"
if [ "$fail" = 0 ]; then
  echo "ALL_GREEN: ${ok[*]}"
else
  echo "HAD_FAILURES"
  exit 1
fi
