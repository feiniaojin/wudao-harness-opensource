# 内核架构实施计划（P1–P5）

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development。
> 承接 spec `docs/specs/2026-12-04-kernel-architecture.md`。

**Goal:** 内核分包（core→engine + adapters，入口 = cli/server/desktop）、端口集中、
领域目录化、MVVM 补齐，全程行为零变化。
2026-12-05 裁决：中层命名 `engine`（不叫 kernel，「内核」保留整体义）；
多租户暂缓（相关任务撤回，见 P6 暂缓桶）。

**Architecture:** 纯搬迁优先（P2–P3 不改逻辑），新增包后靠依赖图守卫固定边界。

**Tech Stack:** TS/ESM strict、pnpm workspaces、vitest、dependency-cruiser、ESLint 10。

## Global Constraints
- 迁移只做「搬家 + 改 import」，**不改行为**；每步跑相关套件。
- 依赖**菱形**（不是线性链）：`engine`→core；`adapters`→core（实现端口）；
  入口（cli/server/slack/desktop）→ engine + adapters（装配注入）；
  **engine 与 adapters 互不依赖**（spec §2 规则 2/3）；`core` 零 `@wudao-org/*`。
- 提交限路径；并发会话共享仓库先 `git log` 看。
- 任何一步红先单跑证伪（超时类报错 = 高载假红，见 memory `release-gate-env-traps`）。

---

## P1 立规矩（1 天）

- [x] **T1.1** 装 `dependency-cruiser`，写 `.dependency-cruiser.cjs`：
  规则：no-circular、`core` 无外部包、`adapters` 不可 import engine/入口包、
  `engine` 不可 import adapters 具体路径、入口包不可 import core 内部子路径（只走 ports）、
  **web 只可 import `@wudao-org/engine` 的 viewmodel/协议类型出口**（spec §2 规则 5、§5.5）、
  slack 按入口层规则同 cli/server。
- [x] **T1.2** 生成 debt 清单：`npx depcruise packages --output-type json` → `docs/standards/layer-debt.md`（存量违规入册，规则先 warn）。
- [x] **T1.3** ESLint 加 `no-restricted-imports`（禁 `@wudao-org/engine/*` 深度导入、禁入口层深导 core 内部）。
- （T1.3b/T1.3c 撤回——多租户暂缓，2026-12-05；归档见 P6 暂缓桶）
- [x] **T1.4** `pnpm lint:layers` 接进 release-gate 的 check 步后（warn 档）。
- 验收：新造一个越层 import → 规则报；存量清单归档。

## P2 core 目录化（2 天，纯搬家）

- [x] **T2.1** `compaction/`：12 个 `compaction*.ts` 移入（`git mv` + 改 import 路径）。
- [x] **T2.2** `context/`：context/四层相关平铺文件归位（先 grep 定名单写进 brief）。
- [x] **T2.3** `attachments/`：`attachments*.ts` 归位。
- [x] **T2.4** `ports/` 落地口径（2026-12-05 实施修正）：只搬 `model-client.ts`——Tool/SessionStore 接口与实现同体，拆接口=改文件内容，与 P2「零逻辑改动」冲突；**真端口分离挪到 P4**（createEngine(deps) 装配缝立 EventSink/Clock 时一并做）。已验收。
- （T2.5 撤回——多租户暂缓，2026-12-05；归档见 P6 暂缓桶）
- 验收：`ls core/src/*.ts | wc -l` ≤ 10；`pnpm --filter @wudao-org/core test` 全绿；`pnpm check` 0。

## P3 agent-driver 拆分（3 天，纯搬家）

事实：7,809 行，73 个 `case`（命令族）+ 生命周期 + 车道 + 权限应答。
- [x] **T3.1** 五块边界定位与外提全部完成（2026-12-05 夜弧，五提交 8e60b2f3/a606fdce/f3049825/ddbad961/1c26ab2d + 收尾）。
- [x] **T3.2** 逐块外提（一次一块，每块后跑 `agent-driver` 相关套件 + `companion-marathon`）——✅ 已完成；
  - `driver/commands.ts`（命令路由表）
  - `driver/model-switch.ts`
  - `driver/permission.ts`
  - `driver/persistence.ts`
  - `driver/lanes.ts`
- 验收（2026-12-05 控制器修正）：~~agent-driver ≤ 1,200~~ → **agent-driver 5,452**。原帽在自家约束下算术不可行：帽总容量 1,200 + 5×1,200 = 7,200 < 源 7,809 行 + 外提开销 ~850（import/Core 接口/装配接线），纯搬家不删行。达成面：五块 561/399/1,187/930/527 全部 ≤1,200；全部测试锚点绿；基线 157 零新增；零模块级可变状态。
- 约束（工程实践，原 §0.5 C2 遗产）：拆出的任何一块**不得引入新的模块级可变状态**（状态一律进 driver 实例）——✅ 五块全过（builder 闭包模式）。
- **后续弧（run-context，P4 后择机）**：startRun 的 ~25 个 run 局部收进 per-run `RunBookkeeping` 后，事件 switch（~460 行）与收束臂（~500 行）可再外提（compacted→persistence、tool_call 双 case→commands、steered/preempted→lanes）+ routedSubmit 余 case 体 + driverObj 余方法——估到 ~2,000-2,500；≤1,200 需再拆 2-3 文件。此弧超出纯搬家纪律（run 局部非闭包变量），须独立弧 + 全量门 + case 边界用例级单测钉先行。recipe 全文见 task-D-report.md §4。

## P4 抽 engine 包（5 天）

- [x] **T4.1** 新建 `packages/engine`（package.json/tsconfig/exports），迁 `driver/`、`lanes`、`runtime`；cli 加依赖并改 import。
  `driver/session-engine.ts` 搬入时顺手改名（engine 包内再叫 session-engine 结巴）。
- [x] **T4.2** 装配层：`engine/wiring/` 提供 **`createEngine(deps)`**，deps 为端口实现
  （store/provider/clock/eventSink/net）；cli 构造期注入（单实例）。
  拆装路径上如遇模块级单例（mcpRuntime/longtermMemoryRuntime 等）可顺手改注入，
  **不设为验收项**（多租户重启时再强制，见 P6 暂缓桶）。
- [x] **T4.2d**（spec §2.5 缝 6）companion 注入缝：engine 定义 `CompanionPort`
  （伴侣轮工具面/脉搏裁决），私有仓 companion-wiring 实现之，入口装配期可选
  注入（缺席 = 优雅降级）；公开仓 engine/cli 零私有 import——现状 driver 直
  import companion-wiring，本任务断开。
- （T4.2b registry / T4.2c 单例清零撤回——多租户暂缓，2026-12-05）
- [x] **T4.3** 构建链：根 `build` 脚本、SEA 构建清单、版本位（9→10 处）加 engine。
- [x] **T4.4** `pnpm check` + 全包测试 + worktree 出 dmg 验证。
- 验收：依赖图无越层（depcruise 0 违规）；dmg 可装可跑；版本位 10 处一致。

## P5 VM 层 + 连接下沉（3–5 天）

- [x] **T5.1** `engine/viewmodel/`：`projectSessionView`/`projectComposerView`/`projectPetView` 三个纯函数 + 类型；单测表驱动。
  **投影位置（2026-12-05 定谳）**：web 引用该纯函数包在渲染进程本地投影，线上仍跑增量帧，engine 不做投影下发。
- [x] **T5.2** 连接状态机从 `web/src/protocol.ts` 下沉：client 核心（重连/重放/帧状态机）移 `engine/transport`；web 只保留「发 op / 收状态流」薄客户端（重连守卫等浏览器事件面留 web）。
  **socket 经端口注入**：`engine/transport` 零浏览器 API——WebSocket 构造走注入的
  socket 工厂端口（web 侧注入浏览器实现；测试注入假 socket）。
- [x] **T5.3** `App.tsx` 瘦身：消费 VM，删除推导逻辑；目标 ≤ 800 行。
  帽进 `file-size-discipline` 白名单棘轮（改帽走既有显式流程，与 main.rs/protocol.ts 同法）。
- [x] **T5.4** e2e：`connection`/`lanes`/`model-chip-*` 全绿；真机切走切回冒烟。
- （T5.5/T5.6 撤回——多租户暂缓，2026-12-05）
- 验收：App.tsx ≤ 800；protocol.ts（web 侧）≤ 400；连接 e2e 全绿。

## P6 多租户/Web 部署（暂缓桶，2026-12-05 用户裁决）

**暂缓**。原 spec §0.5 的 C1–C5 方案与用户的多租户理解不一致，不做预埋。
重启前置条件：调研 hermes-agent / OpenHarness / hive 等参考项目的多租户/
部署形态真实设计，对比后再定方案。
已撤回任务归档：T1.3b/T1.3c（租户/单例 ESLint 禁令）、T2.5（ports/tenant.ts）、
T4.2b（registry）、T4.2c（单例清零必清项）、T5.5（server 租户路由）、T5.6（双租户 e2e）。
保留的工程实践遗产：P3 拆分块不引入新模块级状态；Clock/IdGen 端口（可测性）。

## 全期收尾
- `docs/standards/layer-debt.md` 债务清单清零或归档；
- §8 两观察项已裁定（2026-12-05，并入 §2.5）——收尾改为核对**落地**：
  静态资源解析已入口化、browser 已按 adapters 归位。


## 后续弧册（全弧终审 2026-12-05 立档——原 P1–P5 债务的显式认领）

| # | 弧 | 内容 | 前置 |
|---|---|---|---|
| A0 | **传输改形** | op 走 `POST /op`、下行走 `GET /events` SSE、webview 零长命 WS——spec `docs/specs/2026-12-06-transport-http-sse.md`（0.5.65-68 挂起病类的治本弧） | spec 已立项，待用户令起 |
| A1 | shim 收缩 | cli 内部 import 改指 engine 薄面；shim 279→公共面；ESLint 过渡档退役；depcruise 规则 6 收窄 viewmodel/protocol | 无（可即起） |
| A2 | adapters 出包 | mcp/computer/telemetry/doc 出 engine 成包；lsp 裁出 cli；layer-debt 再入册 | A1 建议先行 |
| A3 | 端口收窄 | ProviderPort 工厂改构造期注入；providers 类型上收 core/ports、镜像退役 | spec §3 终态 |
| A4 | run-context | agent-driver 5466→~2000-2500（task-D-report §4 recipe） | case 边界单测钉先行 + 全量门 |
| A5 | 初始化序钉 | ESLint 禁 engine 内模块级 providerPort() 调用 | 无（半天） |
| A6 | 防线入册 | 拆分弧锚测纪律 → engineering-standards §4 + memory | 无（已随手落，见 commit） |
