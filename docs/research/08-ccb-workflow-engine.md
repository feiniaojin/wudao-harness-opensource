# 永久改进循环 · 第 3 轮:CCB workflow-engine 可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/ccb-workflow-research.md`(file:line 证据 + 排序表 + 排期)。对象:`claude-code/packages/workflow-engine`。

## 核心发现(TOP 候选)

| # | 项 | 机制要点 | 去向 |
| --- | --- | --- | --- |
| 1 | **JS 即工作流语言** | 脚本 = `new AsyncFunction` body,注入 `agent/parallel/pipeline/phase/log/workflow/args/budget`(`script.ts:189-229`)—— 循环/条件/矩阵/动态步骤全部由语言自带;我们 M22 的声明式 JSON 表达不了任何控制流 | **M29 主菜** |
| 2 | **确定性沙箱** | `Date.now()/Math.random()/无参 new Date()` 抛错;时间戳经 `args` 注入(`script.ts:106-143`)—— journal 重放可靠的根基 | M29 随 1 |
| 3 | **内容寻址 journal** | 条目键 = `sha256(prompt+canonicalParams)`(label/phase 仅显示);`seq` 把并行完成序重排为调用序;键不匹配=分叉→从编辑点截断,**前缀缓存挺过脚本中途编辑**(`journal.ts:7-50`)—— 直接升级 M22 的 step-id 键 | M29(或先行小步:hash 键移植进 M22,~低成本) |
| 4 | **retry-once + 失败分类** | `dead.reason ∈ {no-structured-output, invalid-structured-output, runagent-threw, workwork-failed}`;abort 永不重试;预算只在最终 ok 计费(`hooks.ts:191-247`)—— 填 M22 无步骤重试的洞 | M29 便宜件,可先行 |
| 5 | **JSON Schema 结构化输出** | 引擎边界 Ajv 校验 + journal 重放时再校验;fenced-first + 括号平衡提取,无语法修复(`claudeCodeBackend.ts:66-149`)—— 取代子串 `expect`,步骤间类型化数据流 | M29 |
| 6 | **parallel/pipeline + Semaphore** | barrier vs no-barrier、许可交接、临界区内断言预算、上限 3/16/4096/1000(`concurrency.ts`) | M29 |
| 7 | **8-port 架构** | Symbol 键不透明 HostHandle,引擎零依赖而 agent 拿全会话上下文 —— 与我们 Core≠Provider DNA 同构 | 架构参考 |
| 8 | **每工作流 token 预算** | 跨子工作流共享、脚本可读(loop-until-budget)(`budget.ts`) | M29 |
| 9 | **可观测性** | 8 事件分类 + runId 路由 + agentId 归并 reducer + 终态 `state.json`(原子写/版本/50-run GC)—— `workflow list/status` 的基础 | M29 后续 |
| 10 | **命名工作流 → 斜杠命令** | `.claude/workflows/<name>` → `/<name>`;子工作流(一层);内联脚本持久化 | M29 后续/TUI |
| 11 | **kill 语义** | run-kill 灭全部 agent;killAgent 灭单 agent(run 存活);abort 与失败区分 | M29 |
| 12 | HITL gate **不存在于 CCB** | 只有启动确认 + 未接线的 pendingAction 缝 —— `gate()` 原语将是我们原创 | 我方机会 |
| 13 | **ultracode playbook** | 零运行时知识技能:对抗验证/评审团/loop-until-dry/多模态扫/完备性批评/pipeline-优先规则(`bundled/ultracode.ts`) | 适配进 Skills(M27)或 evals |
| 14 | 排期建议 | 便宜件先行(retry+budget+hash-journal+playbook ≈500 行进 M22);脚本引擎+parallel 为下一里程碑;CLI/TUI 项后置 | 采纳 |
| 15 | 不移植 | HITL(不存在)、dry-run(不存在)、货币成本核算(只有 token) | — |

## 对 M27+ 排程的更新

- **M27 = pi Skills**(不变,研究 07 候选 1+2;顺带把 13 号 ultracode playbook 做成首批内置 skill)。
- **M28 = reasoningFormat 枚举 + 模型状态条目**(不变,研究 07 候选 5/6)。
- **M29 = workflow-engine 升级**(本轮 1-6+8:JS 脚本引擎 + 确定性沙箱 + hash journal + 结构化输出 + parallel/pipeline + 预算;9-11 后续)。便宜件(4/3)若 M29 滞后可先小步进 M22。
