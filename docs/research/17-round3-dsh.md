# 第三轮扫荡 · D 批:deepseek-harness(二挖)

> Date: 2026-08-17。完整报告:`.superpowers/round3-dsh.md`(16 项 + 负结果)。只列 NEW。

## TOP 新候选

| # | 项 | 要点 | 去向 |
| --- | --- | --- | --- |
| 1 | **Reactive 413 tier 全机制** | provider 映射码、per-agent maxOverflowRetries=1、双复位(idle 或成功消息)、仅 surface.replaceGeneration 前进才重试、溢出绕过阈值预算、新编号轮重试、瞬态重试预算隔离 —— 填 M7 空接口 | **M58** |
| 2 | **流空闲看门狗** | 可重臂 per-next() 5min 看门狗(SSE comment=pulse,必须真中止 reader)—— 长推理活性网 | **M58** |
| 3 | **重试阶梯增量** | 持久 llm/retry 会话事件(可重放退避)、空响应可重试、Retry-After≤cap、AUTH 显示清洗 | M58 |
| 4 | **Agent Notes 制度** | 生命周期文件夹 + 闭集 6 类 + 格式门(强制 Alternatives)+ 取代检查 + 冻结哈希清单归档 —— 我们的 specs 原型笔记缺的正是这套决策记录制度 | M59 |
| 5 | **Postmortem 类 + PM-0003 教训** | 微妙+系统+昂贵门槛;教训本身:canonical URL/mode 作为模型可见 env(prompt)让 agent 知道宿主进程 | M59 |
| 6 | **会话本地持久调度** | schedule/change 事件、canonical-UTC、latest-due-only 补跑(防重放风暴)、仅全空闲交付(never steer)、barrier 失败 persistence_uncertain —— 优于 B 批 cron 候选 | M59 |
| 7 | **Jobs 契约嫁接** | done=资源释放≠工作完成;reported 标志去重完成通知;拒收不可收集工作;ids 可预测+授权非保密 | M58 |
| 8 | **Runtime API(可移植部分)** | 下行-only 事件 WS + POST 命令、generation 作用域 host.describe 握手、Origin-equality+sec-fetch-site 信任栅(叠加我们 token) | M60+ |
| 9 | **Deliverables 行** | 由 mutation render intent 推导产物文件 + inline-code 提及按精确路径或唯一 basename 解析 —— 模型忘报文件也能对账 | M59 |
| 10-12 | 池 | message-feedback sidecar(ifVersion CAS);zstd 帧压缩 + **spill 0600/'wx' 硬化**(我们 0644 可预测名,须修);事件三分类 + 生成文档目录新鲜度门 | M58(spill 硬化提前) |
| 13-16 | 小件 | 包级 ./invariant 伴随器 + explained-empty 门;claimed-inbox 原子认领;loop-safety 嫁接(todo_write 不能洗白环、denied 计数);防御规则(正交 timedOut/signal/exitCode) | 混入相关里程碑 |
| — | **负结果** | dsh 无 fleet ledger/leases(CodeWhale 仍是权威)、无 SSH+mTLS(web 明确无 TLS)、无 alerts 子系统 | — |

**排期整合(三批 C+D 汇总)**:M55(多 key 池+turn_usage+成本栈+scorer 证据+路由预检)→ M56(遥测纪律+评审回执门+修复状态机)→ M57(hive 预算数学+运维管道)→ **M58(413 反应层+流看门狗+重试增量+jobs 契约+spill 硬化)** → M59(Agent Notes+postmortem+持久调度+deliverables)→ M60+(Runtime API 等)。
