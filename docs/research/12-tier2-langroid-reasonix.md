# 第二轮扫荡 · 批次 B:langroid + DeepSeek-Reasonix + better-harness + OpenHarness(Py)

> Date: 2026-08-17。完整报告:`.superpowers/tier2-langroid-research.md`。要点与排期。

## TOP 可移植项

| # | 项 | 要点(证据) | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **per-provider reasoning 回放契约** | 我们 `types.ts:24-27` 硬编码"never replay",**违反 CLAUDE.md §4.4**(tool-call 轮须回放);矩阵需 `reasoningReplay: never\|toolCallTurns\|always` + 存储字节纪律(Reasonix provider.go:975) | ~1 天 | **M47 急件** |
| 2 | **reasoning/响应语言瞬态块** | 轮尾注入(不触缓存前缀)+ 汉字自动检测(剥离 @file)+ 子 agent 传播 + 祈使句中文措辞(软措辞实测丢首段 reasoning)(reasoning_language.go:39) | ~1 天 | M47 |
| 3 | **频度优势环检测** | 消息哈希 Counter 集合等价 F=1.5/W=5 + NO_ANSWER 交替计数(langroid task.py:1910)—— 我们**零环检测**(纯函数 ~80 行) | 小 | M48 |
| 4 | **终态形状修复对** | 接受 DeepSeek "reasoning-only finish"(provider 作用域);缺 reasoning 的工具轮 = 一次字节一致冻结重放 + 审计事件分类(agent.go:1695) | 中 | M48 |
| 5 | **agent 记忆子系统** | 写权限模型(仅自动允许 有界/非敏感/新增/项目域)+ 有界自动召回(4 命中/2400 字符 + 低权限前导 + 影子排序遥测)+ 新鲜度/易变性分类 | 大 | M49 |
| 6 | **better-harness 工作环评估轴** | 5 维×15 检查×7 证据态×分数天花板;公理"configured ≠ observed";我们自评:交付可靠性弱(59-74,无修订界验收)、**学习捕获最弱(≤59,无跨会话记忆)** —— 5+6 恰好互补 | 中 | M49 随 5 |
| 7 | **工具结果污点传播** | 用户源工具 JSON 经 Pass/Forward 重打包仍否决(langroid base.py:1323,CVE 教训);诚实注明残余风险 | 中 | 与 5 并行 |
| 8 | **PR 缓存影响门** | CI 强制 Cache-impact/Cache-guard/System-prompt-review 字段 —— 我们的缓存不变量只在测试里,不在流程里 | 0.5 天 | M47 |
| 9 | 已有确认 | boundedllm≈sidecar+熔断;五概念子代理拆分≈roster+钉死+写域;cost_tracker/agent_definitions/StatusCode | — | — |
| 10 | OpenHarness(Py) 独有 | swarm 文件邮箱 + 权限请求/响应关联(多进程团队)| 大 | 队尾 |

## 排期落定
- **M47(快赢包)**:#1 回放契约(spec 违规修复)+ #2 语言瞬态块 + #8 PR 缓存门。
- **M48(环安全网)**:#3 环检测 + #4 终态修复 + better-harness 工作环 evals 新轴(#6 的评估部分)。
- **M49(记忆与学习)**:#5 记忆子系统 + #6 交付/学习补弱 + #7 污点并行。
- 队尾:#10 swarm 邮箱。
