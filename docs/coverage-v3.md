# 测试覆盖空白报告 v3（精简版）

> 范围：**仅 `packages/core` + `packages/cli`**。
> 方法：静态 import 图（测试侧**直接** import 才算覆盖；`src→src`/barrel 引用不计；`.js`→`.ts` 解析）——**非**运行时行/分支覆盖率。
> 本版只列 **10 条高优先级空白**，按「静默失效的爆炸半径」排序。
> 生成时间：2026-09-27。

## 概览

| 包 | src 文件 | 已（直接）覆盖 | 空白 |
|---|---:|---:|---:|
| `packages/core` | 92 | 71 | **21** |
| `packages/cli` | 304 | 238 | **66** |
| 合计 | 396 | 309 | **87** |

## 高优先级空白 Top-10

排序原则：**(a)** 纯逻辑、可确定性单测、无需起进程；**(b)** 处于安全/信任边界或上下文记账关键路径；**(c)** 出错时**静默**（不报错、后果大）。渲染/文案/薄包装层一律下沉。

| # | 文件 | 模块 | 空白点 | 静默失效的后果 | 为何高优 / 易测 |
|---|---|---|---|---|---|
| 1 | `packages/cli/src/approval-gate.ts` | 文件编辑审批闸门 | 谓词逻辑（含 skill 编辑路径）无直接测试 | 闸门被绕过 → 编辑**未经人类同意即落盘** | 纯谓词、fan-in 最高；安全语义，适合真值表测试 |
| 2 | `packages/cli/src/permission-gates.ts` | 权限决策引擎 | 输入→决策的映射未穷举 | 判错 → **运行被禁工具**、auto 模式审计旁路丢失 | 纯确定性策略引擎、无 IO，可枚举 |
| 3 | `packages/cli/src/permission-settings.ts` | 设置层级合并 | global < project 合并优先级未测 | 合并错 → 静默放宽/收紧权限 | 纯合并逻辑、表驱动即可覆盖 |
| 4 | `packages/cli/src/hooks-config-parse.ts` | hook 门控解析 | stdout `block/allow` JSON 解析 | 解析错 → **门控静默失效**（应 fail-closed 却放行） | 纯解析器、无 IO；异常输入应一律 fail-closed |
| 5 | `packages/cli/src/peer/protocol.ts` | peer 帧/认证编解码 | 畸形 NDJSON 帧与认证词汇未测 | 畸形帧被接受 → **peer 信任边界失守** | 纯编解码、无 socket/fs/env，fuzz 友好 |
| 6 | `packages/cli/src/driver/session-engine-persist.ts` | 会话持久化 | session 追加/状态写的确定性缝隙 | 写错 → **数据丢失 + resume 损坏** | 确定性，可用临时目录直测 |
| 7 | `packages/core/src/compaction-estimation.ts` | token 记账 | `countChars`/`estimateTokens`/breakdown 无直接测试 | 算错 → **全链路预算/阈值错位** | core 空白文件中 fan-in 最高（6），纯确定性 |
| 8 | `packages/core/src/compaction-tiers.ts` | 压缩分层切点 | microcompact / clearTier / emergencyDrop 切点 | 切点算错 → **静默损坏活跃上下文** | 上下文管理核心，边界值可穷举 |
| 9 | `packages/core/src/scheduler.ts` | 定时任务 | cron 表达式解析 / jitter / 7 天过期 / `.wudao/cron.json` 存储；core 侧零测试 | 畸形/恶意表达式或 symlink/上限/no-catch-up 逻辑错误 | 纯逻辑 + 文件存储，安全相关（表达式注入面） |
| 10 | `packages/core/src/agents/message-plane.ts` | 三通道消息面 | 不变量校验的**拒绝路径**无直接测试 | 畸形消息**静默通过** | 安全不变量；目前仅被 barrel 间接触达 |

## 备注

- #1–#3 属同一信任链（闸门谓词 → 决策引擎 → 设置合并），建议一起补，共享真值表视角。
- 仍属空白但排在 Top-10 之外的同族模块（可作次批）：core 的 `compaction-tier2-static.ts`、`compaction-riders.ts`、`window-chain.ts`、`pending-actions.ts`、`compaction-summarizer.ts`（均经 barrel 间接，非直接覆盖）。
- 口径局限：统计的是**静态 import 可达性**，非运行时行/分支覆盖；`import type` 也计入覆盖边，方向上偏宽松——真实空白只会更多。
- 本报告为纯调研，未修改任何 src 或测试文件。
