# 永久改进循环 · 第 6 轮:hive 扇出可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/hive-research.md`。核心定性:hive 克隆的是 **loop 程序+工具集+模型**,不是女王上下文 —— worker 空白起步、预算封顶、任务注入(`worker_definition.py:70-77`)。无投票/quorum(要的话走 M29 parallel+judge,不必新原语)。

## TOP 候选(并入 M30/M31)

| # | 项 | 机制要点 | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **宽限迭代(grace iteration)** | 预算耗尽翻转成最后一轮,调度受限 {report, tracker-write} —— 根治子 agent 预算死寂(`agent_loop.py:1664-1700`) | S | **M30-B** |
| 2 | **结构化 worker 报告** | `[WORKER_REPORT]` XML:batch_remaining/tool_calls 用量/budget_limited + "提额续跑"提示行(`queen_orchestrator.py:1888-2015`) | S | M30-B |
| 3 | **自适应扇出预算** | 成功样本统计范数;删失样本(被预算裁/钉死)零力;收缩走中位数、提升仅 1.25×max-observed-success —— **反棘轮纪律逐字抄**(`colony_runtime.py:926-1069`) | M(~300 行) | M31 |
| 4 | resume 走 spawn 同一构建路径(字节一致)+ continue 前注入 steering | M30 可续子会话补强 | S | M30 |
| 5 | **回执契约** | `report_schema` 随 spawn 下发、worker 侧强制;父端**绝不**对已完成非幂等动作按形状重试(hive 重复发送事故根源,`runner.py:249-255`) | S | M30-B |
| 6 | playbook 收敛三则 | 每轮从持久态重导 worklist(resume-by-construction)、每轮失败率熔断、停止时一次性死信 | — | M29 收尾对照 |
| 7 | **pilot-first 扇出门 + 在飞重列** | 亲做一个单元并持久化后才允许扇出;每用户轮回列在飞 agent(防双派) | S×2 | M30-B |
| 8 | **身份无关 worker prompt** | 最窄范围解读、域外一句带过、剪枝前存值、瞬态/结构/无解错误三分类(`worker_definition.py:79-217`) | XS | M30-A 内置角色 prompt |
| — | 交叉验证 | 静/动 system-prompt 分离 + 无挂钟进 prompt —— 与我们 KV 实现互证 ✅ | — | — |
| — | **不移植** | SQLite tracker(破 JSONL 模型,只取写白名单*模式*)、女王人设 YAML(角色档案留 schema 弃 persona)、未沙箱 playbook 执行、Slack/Telegram 哨兵;其过度并行伤疤(无界扇出、N× 凭据失败、盲重试)作负面清单 | — | — |

## 研究队列状态
一级参考(CC/pi/CCB/open-harness/CodeWhale/hive)**全部消化完毕**(docs/research/04-11)。下一波候选:langroid(SDK 理论)、ai-agent-book(理论书,已在 DNA)、hermes-agent、DeepSeek-Reasonix(reasoning 细节)——按 M30+ 需要再启,避免为研究而研究。

## 排程
M29 收尾中;**M30 = 编排原语大满贯**(open-harness 后台子 agent/Runner 缝/可续会话 + CodeWhale 角色档案/钉死/worktree 隔离 + hive 1/2/4/5/7/8);M31 = 写域 + 自适应预算 + resume_from 谱系。
