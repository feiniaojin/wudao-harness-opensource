# 第三轮扫荡 · 批次 B:CCB + open-harness + learn-claude-code + ai-agent-book

> Date: 2026-08-17。完整报告:`.superpowers/round3-ccb-oh-books.md`(248 行,file:line 全证)。只列 NEW(一/二轮已取项不重复)。

## TOP 新候选(按 价值×可行性)

| # | 项 | 要点 | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **LSP 诊断被动反馈(便宜步=baseline-diff)** | edit 前捕获诊断基线,edit 后只注入**新增**项(≤10/文件、≤30 总、跨轮 LRU 去重)—— 我们的 write-verify 单文件且不过滤既有错 | 1-2 天 | **M51** |
| 2 | **Tool 接口扩展** | `interruptBehavior: cancel\|block`(Esc 语义)、`isDestructive/isOpenWorld`(DNA 声明未实现)、`outputSchema`、`inputsEquivalent`、UI 摘要面 —— 我们仅 3 标注 | 1-2 天 | **M51** |
| 3 | **eval 统计学** | N-run + SE/CI + Pass^k + 配对差值(book Ch6:"单跑不配做部署依据") | ~150 行 | **M51** |
| 4 | **权限规则 linter** | 被遮蔽 unreachable 规则检测 + 团队警示,纯函数 `wudao perms lint` | S | M52 |
| 5 | **CtxInspect 工具** | 模型可见自己的 token 预算/压缩状态(~80 行) | S | M52 |
| 6 | **onboarding 文档系列** | 常量-loop-先行 + 每机制 motto + 重组章 + 对比表 → `docs/onboarding/` | 0 代码 | M52 docs |
| 7 | **MCP enrichment** | annotations→风险映射/LRU/unicode 净化(否则 MCP 全退化 fail-closed) | M | M52 |
| 8 | **消融旗标 + 工具描述审计** | `--no-*` 开关矩阵 + schema 带 1-5 真实示例与负边界(book:示例使正确率 72→90%) | M | M53 |
| 9 | **goal-gate 状态升级** | `{ok, reason, impossible}` + defer-while-bg + 裁判输入截断 | S | M53 |
| 10 | **open-harness 三件** | 审批互斥(并发批 ask 不交错)、二进制扩展名拒读(防 mojibake 烧 KV 前缀)、Environment 端口(Fs/ShellProvider → evals 内存 VFS) | 各 S | M52/M53 |
| 11 | **A 级池** | OTel span 树+sanitize 前置、providerUsage 配额桶+DeepSeek 余额轮询、承诺-行动一致性验证器(全新 eval 维度)、自我修改发布门、cron 工具、blockedBy+原子认领 | M-L | M53+ |
| 12 | 负结果 | open-harness 无 session 分支/模型池化(我们领先);其 stream.ts 仅 4 组合子,唯一可偷:`filter` 永不丢 `done` 不变量 | — | — |

**三连最高杠杆(全部便宜且验证缺失)**:#3 eval 统计 + #1 baseline-diff + #2 Tool 接口扩展 → **M51 主菜**。
