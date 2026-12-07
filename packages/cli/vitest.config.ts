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
  // 2026-12-07 OSS 全量并入后的冷形态补名单（本轮同步实测）：这些文件
  // import 期解析正常（companion-bridge 是构造不炸、使用才炸的 fail-visible
  // 代理），满载跑才在运行期揭发——pet 车道/伴侣轮次/lesson 抽取族断言的是
  // 私有包真面行为，降级面下必红。在场（开发树）零变化。
  "!tests/m85-pet-reset-and-config.test.ts",
  "!tests/omega99-235-pet-lane.test.ts",
  "!tests/omega99-270-pet-trust.test.ts",
  "!tests/plan8-t3-driver-companion-turn.test.ts",
  "!tests/teams-m64c.test.ts",
  "!tests/memory-boot.test.ts",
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
