import { defineConfig } from "vitest/config";
import { createRequire } from "node:module";

// 开源断连弧（2026-12-07）：私有伴侣仓（../wudao-brain 的 @wudao-org/companion[-wiring]）
// 缺席时（冷克隆 / 开源 CI 形态），两类测试无法成立：直接 import 私有包的测试
// 在收集期即解析失败；经 cli 面断言真面行为的测试（memory-command 的 lesson
// 抽取族）在降级面下必红。缺席形态按名单整文件排除；在场（开发树）零变化。
// 名单维护纪律：新增 import 私有包（或断言其行为）的 cli 测试须同步加入
// brainDependent——冷克隆漏加的症状是 collect 阶段 ERR_MODULE_NOT_FOUND。
const req = createRequire(import.meta.url);
const brainPresent = (() => {
  try {
    req.resolve("@wudao-org/companion-wiring/package.json");
    return true;
  } catch {
    return false;
  }
})();
const brainDependent = [
  "!tests/companion-*.test.ts",
  "!tests/memory-command.test.ts",
  "!tests/journal-command.test.ts",
  "!tests/pulse-command.test.ts",
  "!tests/plan8-t2-pet-companion-lane.test.ts",
];

export default defineConfig({
  test: {
    include: [
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
      ...(brainPresent ? [] : brainDependent),
    ],
    environment: "node",
    setupFiles: ["tests/setup-global-home.ts"],
    // Full-suite load: spawn-heavy children (git, sh hooks, sidecars) starve
    // the 5s per-test ceiling — TUI/timing suites trip it non-deterministically
    // under the shared pool. 0.4.21 发版预检证明 posix 满载同病（tui-ask/
    // settings-ops/omega99-257/261 轮流揭发，win32 分支 0.4.14 就已 20s）。
    // 超时是观察预算不是行为断言：solo 全是毫秒级，只有满载最坏情况付代价。
    testTimeout: 20_000,
  },
});
