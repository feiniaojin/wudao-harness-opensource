# 果蝇大脑私有化——独立包 + 开源排除（brain-private v1）

> 用户令（2026-12-03）：「肯定要拆分，并且从 wudao-harness 目录里面去掉，
> 但是还在 wudao-harness-project 目录下，未来开源的时候，果蝇大脑的包
> 不能开源。」
> 状态：实施前权威 spec（本弧 = 用户裁决，无待拍板项）。

## 1. 背景与现状（勘察定谳）

大脑目前有**两层**，都在公开仓 `wudao-harness/` 内：

| 层 | 位置 | 规模 | 性质 |
|---|---|---|---|
| 器官包 | `packages/companion` | src 4961 行 + **64MB 连接组数据**（`data/*.json`，派生自 connectome-raw/，派生产物已入库） | 纯函数、零依赖（只 devDeps） |
| 接线族 | `packages/cli/src/companion-*.ts`（11 文件） | 5259 行（runtime 3787 / store 279 / affect 201 / …） | 依赖 `@wudao-org/companion` + `@wudao-org/core` + node 内建；仅 2 处 cli 内部依赖（mission 类型 1 处、longterm-memory 1 处） |

泄漏风险：`scripts/sync-opensource.sh` 整目录 `rsync packages/` → 下次 push
会把两层一起漏进开源仓。开源仓 `wudao-harness-opensource` 现状停在 v0.5.11
（早于 companion 建包，2026-11-16），**尚无泄漏**。
已先封口：该脚本的 rsync 加排除 `companion` / `companion-*` / `wudao-brain`
（提交 be4b0ef2）——但这只是「不漏」，不代表「可构建」（见 §3.3）。

## 2. 目标 / 非目标

**目标**
1. 大脑成为**私有仓** `wudao-harness-project/wudao-brain/`：器官包 + 接线包 +
   连接组数据，`git init` 为独立仓，**绝无公开远端**。
2. `wudao-harness/` 只保留**端口契约**（接口 + 空实现 + 动态加载），不含任何
   大脑算法、数据、接线。
3. 开源仓**可构建可运行**：大脑缺席时宠物以「无脑模式」工作（各 companion
   特性优雅降级，不报错不崩）。
4. #52 拆分随迁：`companion-runtime.ts` 3787 行拆三块（circuits 持久化 /
   W 层拍内编排 / 素材装配），在私有接线包内完成。

**非目标**：公开大脑；移除宠物 UI/车道；把 M-Fly 规格文档外发（OSS 同步本就
只拷 `docs/onboarding` 与根文档，specs/plans 不外发——保持）。

## 3. 设计

### 3.1 布局

```
wudao-harness-project/
├── wudao-harness/                 ← 公开（harness 本体）
│   └── packages/
│       ├── life/                  ← 新：CompanionPort 契约 + NULL 实现 + 动态加载
│       └── cli/                   ← 只消费 life 的端口（不 import 接线族）
├── wudao-brain/                   ← 私有仓（git init，无公开远端）
│   └── packages/
│       ├── companion/             ← 器官+数据（原样迁入）
│       └── companion-wiring/      ← 原 cli 的 11 个 companion-*.ts（#52 拆三块后迁入）
```

### 3.2 端口契约（`packages/life`，公开）

- `CompanionPort`：按现有消费面归纳——事件入口（observe/ingest）、快照
  （snapshot）、轮次决策（directives）、记忆回取（memoryRecall）、感知
  （sense）、新会话/归档钩子。**接口即边界：不泄露器官名与算法词汇**。
- `NULL_COMPANION`：全空实现（无事件、空快照、无 directive），零报错。
- `loadCompanion()`：运行时 `import(specifier)`（specifier 为**非字面量**，
  TS 不解析 ⇒ 公开仓无该包也能通过类型检查）；解析失败 → `NULL_COMPANION`。
- 依赖方向：`companion-wiring → companion + @wudao-org/core`（无 cli 依赖）；
  `cli → life`。接线包永不 import 公开仓 cli。

### 3.3 内部解析与开源构建

- 内部：`wudao-harness/pnpm-workspace.yaml` 增 `../wudao-brain/packages/*`，
  `cli` 对私有包用 `workspace:*`（开发时全功能）。
- 开源：OSS 同步**生成**不含私有行的 `pnpm-workspace.yaml` 与
  `pnpm-lock.yaml`（sync 脚本加一步重写）；`cli` 不声明硬依赖（包缺失时
  `loadCompanion()` 落 NULL）。⇒ 开源 `pnpm install && pnpm build` 通过，
  宠物无脑模式可跑。

### 3.4 数据

- 64MB 连接组派生 JSON 随私有仓提交（可再生成，源头 connectome-raw/ 仍不
  入库——沿用既有红线）。
- 私有仓 `.gitignore`：node_modules / dist / target / 本地缓存。

## 4. 任务（迁移清单）

- **T1** 私有仓骨架：`wudao-harness-project/wudao-brain/` + pnpm workspace +
  README（明确「私有、不公开」）；迁 `packages/companion`（原样，含 data）。
- **T2** 接线包化：11 个 `companion-*.ts` 迁入 `companion-wiring`；解掉两处
  cli 内依赖（mission 事件类型下沉为本地类型；longterm-memory 改为注入）。
- **T3** #52 拆分：runtime 三块外提（`circuits-io.ts` / `brain-organs.ts` /
  素材装配），行为零变化、跨 marathon 验收。
- **T4** 公开端口 `packages/life`（CompanionPort + NULL + loader + 契约测试）。
- **T5** cli 改接线：repl/ui/tools/mission 只依赖 life 端口；19 个 companion
  测试按「接线测试迁私有、端口测试留公开」拆分。
- **T6** 工作区与锁：内部 workspace 加私有路径；OSS 同步生成 OSS 版
  workspace+lock；rsync 排除已就位。
- **T7** 验证：内部门全绿（含 marathon）；**OSS 模拟构建**（临时副本、无私有
  包）`pnpm install/build/test` 通过 + 宠物无脑模式冒烟。

## 5. 用户裁决（2026-12-03）

1. 拆分并移出 `wudao-harness/`，保留在 `wudao-harness-project/` 下。
2. 未来开源时，果蝇大脑的包**不能开源**。

## 6. 观察项

- OSS 无脑模式的宠物体验（哪些功能降级、文案是否诚实）。
- 私有仓多机协作方式（本地路径足够；将来可 submodule 或私有 registry 或
  私有 Git 远端）。
- README/CHANGELOG 等根文档若有大脑描述，公开前需人工审一遍（本弧不动）。
