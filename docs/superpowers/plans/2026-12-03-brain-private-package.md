# 果蝇大脑私有化实施计划（brain-private v1）

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development.
> 逐任务执行。本计划承接 spec `docs/specs/2026-12-03-brain-private-package.md`。

**Goal:** 大脑（器官包 + 接线族 + 连接组数据）迁出公开仓，成为
`wudao-harness-project/wudao-brain/` 私有仓；harness 经 workspace 链接消费，
行为零变化；开源同步永不携带大脑。#52 拆分随迁完成。

**Architecture:** 私有仓 = 两个 workspace 包：`@wudao-org/companion`（器官，
原样）与 `@wudao-org/companion-wiring`（原 cli 的 11 个 companion-*.ts，
包化后拆三块）。内部 `pnpm-workspace.yaml` 增加 `../wudao-brain/packages/*`
（pnpm 11 实测支持仓外 `../` 条目；符号链接成员**不支持**——已实测）。
开源仓的未来构建走 stub（本计划只做排除与守卫，stub 留 OSS 弧）。

**Tech Stack:** TypeScript/ESM strict、pnpm workspaces（11.x）、vitest。

## Global Constraints（每个任务的隐含要求）

- 私有仓路径 `/Users/qinyujie/xdev/github/wudao-harness-project/wudao-brain`，
  `git init` 为独立仓，**不配置任何远端**；README 首行写明「私有，不公开」。
- 迁完后 `wudao-harness/` 内不得再有 `packages/companion` 或
  `packages/cli/src/companion-*.ts` 源码；连接组数据随私有仓，不入公开仓。
- 行为零变化：内部门全绿（含 `companion-marathon`）才算完成。
- 提交限路径（多会话共享仓库）：`git commit -q -F - -- <paths>`。
- 并发会话可能同时改动本仓——先 `git log --oneline -3` 看一眼再动手。

---

### Task 1: 私有仓骨架 + 器官包迁入

**Files:**
- Create: `wudao-brain/README.md`, `wudao-brain/pnpm-workspace.yaml`,
  `wudao-brain/.gitignore`, `wudao-brain/package.json`
- Move: `wudao-harness/packages/companion/` → `wudao-brain/packages/companion/`

- [ ] **Step 1:** `mkdir -p wudao-brain/packages && cd wudao-brain && git init`。
  `.gitignore`: `node_modules/`, `dist/`, `*.log`。`pnpm-workspace.yaml`：
  `packages:` 下 `- "packages/*"`。README 写明私有性质与构建方法。
- [ ] **Step 2:** 用 `rsync -a`（不是 git mv——跨仓）把
  `wudao-harness/packages/companion/` 全量（src/ tests/ data/ package.json
  tsconfig 等）复制到 `wudao-brain/packages/companion/`。
- [ ] **Step 3:** 私有仓内构建验证：`cd wudao-brain && pnpm install && pnpm --filter @wudao-org/companion build`。
- [ ] **Step 4:** 私有仓首次提交：`git add -A && git commit -m "brain: 器官包迁入（私有仓建立）"`。
- [ ] **Step 5:** 内部仓删除原包：`git rm -r packages/companion`（历史留在内部仓即可，内部仓不公开）。**先不要运行任何测试**（cli 尚未改依赖，会红）。

### Task 2: 接线族包化（`@wudao-org/companion-wiring`）

**Files:**
- Create: `wudao-brain/packages/companion-wiring/package.json`,
  `tsconfig.json`, `src/index.ts`, `src/*.ts`（11 文件迁入）
- Modify: `wudao-harness/packages/cli/package.json`（加依赖）
- Modify: `wudao-harness/packages/cli/src/**`（导入改包名）

**Interfaces:** 包导出与原名一一对应（子路径导出保留模块粒度）：
`"./runtime" "./store" "./affect" "./sense" "./producer" "./memory-recall" "./spoken" "./self" "./signals" "./people" "./drives"` + 聚合 `"."`。

- [ ] **Step 1:** 迁 11 个文件到 `wudao-brain/packages/companion-wiring/src/`（原样）。
- [ ] **Step 2:** 解两处 cli 内依赖：
  - `companion-producer.ts:30` `MissionAffectOutcomeEvent`（type-only）→ 在包内
    新建 `src/mission-types.ts` 定义同名接口（字段照 `cli/src/mission.ts:105` 抄）。
  - `companion-affect.ts:25` `extractLessonCandidates` → 把该**纯函数**（及其
    markers/常量，`longterm-memory.ts:496-551`）复制进包内
    `src/lesson-extract.ts`；cli 的 `longterm-memory.ts` 改为 re-export 包的实现
    （单一事实源）。
- [ ] **Step 3:** 包 package.json：name `@wudao-org/companion-wiring`、`type: module`、
  依赖 `@wudao-org/companion: "workspace:*"`（同私有 workspace）与
  `@wudao-org/core: "link:../../../wudao-harness/packages/core"`（私有仓反向链接
  公开包是合法方向）。子路径 exports。
- [ ] **Step 4:** 私有仓构建：`pnpm --filter @wudao-org/companion-wiring build` 绿。
- [ ] **Step 5:** 内部 cli：删 `src/companion-*.ts`；全部导入改
  `@wudao-org/companion-wiring/<module>`（≈23 处，见探索报告 Q3）。
  加依赖 `"@wudao-org/companion-wiring": "workspace:*"`。
- [ ] **Step 6:** 内部 `pnpm-workspace.yaml` 加 `- "../wudao-brain/packages/*"`；
  `pnpm install` 刷新锁（预期锁里出现外路径）。
- [ ] **Step 7:** `pnpm check` + cli 全量绿（先跑聚焦：`companion-runtime` 等）。

### Task 3: #52 拆分（私有接线包内，行为零变化）

**Files（私有仓）:**
- Create: `companion-wiring/src/runtime/circuits-io.ts`（circuits.json 持久化面）
- Create: `companion-wiring/src/runtime/brain-organs.ts`（W 层拍内编排）
- Create: `companion-wiring/src/runtime/material.ts`（素材装配）
- Modify: `companion-wiring/src/companion-runtime.ts`（只留编排与公共 API）

- [ ] **Step 1:** 先用 `grep -n` 在 runtime 内定位三块的边界（持久化 = read/write/
  migrate circuits v1..v5；W 层 = L83–L95 器官步进；素材 = directive/素材行装配），
  写进任务简报。
- [ ] **Step 2:** 逐块外提，每次外提后单跑 `companion-runtime.test.ts`
  与 `companion-marathon.test.ts`（行为观测点不变）。
- [ ] **Step 3:** 拆分后行数目标：runtime ≤ 2000，三块各自 ≤ 1200；更新私有仓
  行数棘轮（若有）或注明。
- [ ] **Step 4:** 私有仓提交。

### Task 4: 测试随迁

- [ ] **Step 1:** `packages/companion/tests`（37 文件）随器官包已在私有仓（T1 已含）。
- [ ] **Step 2:** cli 的 17 个 `companion*.test.ts`：
  - 纯单元（memory-recall / signals / spoken / store）→ 迁私有接线包 tests。
  - 接线集成（affect-producers / driver-producers / lane-settings / runtime /
    self-runtime / sense-runtime / wish / yield / first-contact）→ 迁私有包。
  - harness 级（byte-equality / lane / marathon / plan8-t2 / plan8-t3）→ **留在
    cli**（它们驱动 driver/ui，属 harness 验收）。
- [ ] **Step 3:** 迁后两边套件各自绿；cli 的 harness 级测试经 workspace 链接跑真包。

### Task 5: 守卫（开源永不携带大脑）

**Files:**
- Create: `wudao-harness/scripts/check-brain-private.mjs`
- Modify: `wudao-harness/scripts/release-gate.sh`（加一步）

- [ ] **Step 1:** 守卫脚本断言：①`wudao-harness` 内不存在 `packages/companion`
  与 `packages/cli/src/companion-*.ts`；②`sync-opensource.sh` 的 rsync 含
  `companion`/`wudao-brain` 排除；③`wudao-brain` 无远端（`git remote` 空）。
- [ ] **Step 2:** 接入 `release-gate.sh` 第一步（版本位之前），秒级。
- [ ] **Step 3:** 提交；门跑一遍。

### Task 6: 全量验证 + 真机

- [ ] **Step 1:** `pnpm check`；`pnpm build`；内部门全绿（8 包 + cli 含 marathon）。
- [ ] **Step 2:** `desktop:build` 能过（build-sea 按包名 filter，私有包被 workspace
  发现即可；若报找不到，按探索报告 Q6 改 `build-sea.mjs` 的包清单）。
- [ ] **Step 3:** 装机冒烟：宠物正常（脑特性在线）；`pet-evidence.mjs` 读数正常。

## 观察项（本弧不做）
- 开源仓的**可构建性**（缺私有包时的 stub 生成 + OSS workspace/lock 重写）——
  留 OSS 弧。
- README/CHANGELOG 中大脑描述的公开文案审读——公开前人工过一遍。
