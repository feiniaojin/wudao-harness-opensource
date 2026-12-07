# 第三轮扫荡 · C 批:CodeWhale + Hive(二挖)

> Date: 2026-08-17。完整报告:`.superpowers/round3-codewhale-hive.md`。只列 NEW。

## TOP 新候选

| # | 项 | 要点 | 去向 |
| --- | --- | --- | --- |
| 1 | **turn_usage 逐调用回执** | cache-write/reasoning/replay/duration;可选字段省略非 null;扩 M24 ModelUsage | M55 |
| 2 | **成本完整性栈** | unpriced≠free 计数、pre-call 不可变路由信封、scope-token 会话隔离、lease+sink+有界 journal 恰一次子记账、无密钥路由标签清洗 | M55(成本主线) |
| 3 | **遥测纪律** | doc-is-the-schema 集合相等测试、闭集服务端校验、判别式错误计数、panic 位点允许表、env 总闸 | M56 |
| 4 | **评审回执 + diff 指纹预推门** | SHA-256-diff 绑定回执、model-free --check-receipt、回执不含裸 diff | M56 |
| 5 | **scorer 证据规则** | None-exit=Transport vs 非零=Task;regex 编译失败=Verifier fault;无证据成功=0.5-partial 永不 pass;证据文件内容寻址 | M55 |
| 6 | **评审-修复全状态机** | 花费前查上限、陈旧 digest 优先、终态停止理由、仅 parked 可 ratify、诚实未完成类 | M56 |
| 7 | **路由预检 + wire_tiers 五槽映射** | 准入时本地检查;"洞非钳"的 requested→effective 静态推导 | M55 |
| 8 | **hive 自适应预算数学补全** | nearest-rank p90、终身(非窗口)max 卫、仅收缩 setter 在迭代边界、单调仅证据提升 —— M31 实现规格 | M57 |
| 9 | **dispatch-block 清扫 + 恰一次报告** | 用户停止仍解批计数;抑制集防双注入;batch_remaining 对有效(收缩后)预算 | M57 |
| 10 | **hive 多 key 池** | 轮转 + 每 key 冷却 + 最近到期回退 —— **国产 provider 限频的直接解药** | **M55(优先)** |
| 11 | hive 运维管道 | 单调钟 reserve-then-sleep 速率道、按任务文本激活技能、跑前验证;L1/L2/L3 运行日志 + 裁判计数;会话摘要旁路缓存;dry-run 默认 janitor | M57 |
| 12 | 已有确认(跳过) | grace/report/resume-steering/reasoning 对;我们 loop-safety 是 hive 失速检测超集;pilot-first 原样 | — |

**M55 定案(成本与限额主线)**:#10 多 key 池(国产限频急所)+ #1 turn_usage 回执 + #2 成本栈核心 + #5 scorer 证据规则 + #7 路由预检。M56:遥测纪律 + 评审回执门 + 评审-修复状态机。M57:hive 预算数学补全 + 运维管道。
