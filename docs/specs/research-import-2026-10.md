# 调研引入弧（2026-10-25/26）：压缩质量守卫 × 缓存感知调度 × 预算切片续跑

三路并行调研（deepagents+nanobot / OpenHands+openwork / prime+penguin+pi，各 300-1000 积压提交）的共性判断：行业 60 天在收敛"把上下文与缓存的隐性约定变成显性契约"。以下三项入选（价值×适配×确定性验收），/btw 侧问与 cache-clock 决策点已存在故过滤。

## 弧 A：压缩质量守卫包（prime 压缩弧 + pi 压缩弧）
- A1 空/截断摘要拒绝 + 单次短重试（stop_reason 穷尽：ToolUse/Aborted bail；空文本 bail；Length 重试一次带"更短"指令；两次截断才落 truncated 标记）
- A2 reasoning/thinking 不进摘要输入（pi 996K→1.38M 事故根因；保守版先行）
- A3 摘要携带 Outstanding Work 节（运行中子代理/后台 bash + 恢复指针；字节稳定不进 system prompt）
- A4 压缩后通知累积泄漏防御（每次压缩追加的状态通知封顶 200 条/4KB + 与最新相同则跳过）
落点：core 纯函数守卫 + 确定性测试（验收即 prime 的事故清单）。

## 弧 B：缓存感知压缩调度（deepagents TTL × nanobot 报告用量 × 已有 cache-clock）
- B1 provider 报告用量驱动触发：仅当已测消息是当前请求不变前缀（canonical serializer 指纹 O(1) 校验）才采信 usage；fallback 改写后置空旧计数
- B2 触发决策耦合 cache-clock 分类：缓存将死（idle 过窗）时压缩边际成本最低（反正回来要付全量重算）——"最优压缩时刻"
- B3 未读大结果降级（413 前最后一级）：本轮新增 read 结果超预算时按大小降序替换为分段引导提示，并记录替换（模型可见==持久化不变量）
落点：compaction-threshold 触发面 + cache-clock 消费面；全部声明缓存代价。

## 弧 C：预算切片续跑（nanobot turn_continuation）
- max_iterations 是切片边界不是终点：剥刚生成的终端 assistant 消息 → 排内部续跑消息（sender system:continuation 打标、不落用户输入）→ 跳过无工具最终化调用（省一次模型调用）→ 切片上限 12
- 硬停（非 goal）下一条用户消息附 RuntimeContext 块："上轮停在预算线，未完成工作仅在用户要求时恢复，勿盲目重跑已完成工具调用"
- JSONL：切片作为一等 turn 记入（parentUuid 链保持）；显示层过滤内部消息
落点：core loop 边界 + steering 队列注入语义。

## 落选（记录在案）
- 分层会话存储 hot/sealed（openwork）：M7 之后的大工程，密封=暖前缀重放边界的思路并入 B2
- Stop 协调器 stopTree()（openwork）：M9 异步化时一并做
- 客户端工具范式 ack-now/result-later（OpenHands）：桌面交互弧
- cache-正确模型切换过桥（penguin #748）：多模型矩阵启用时
- skill 工具披露 content block（deepagents）：skill 数量爆炸时
- ownership 幂等子代理 + 装具快照（pi）：M9 演进时
