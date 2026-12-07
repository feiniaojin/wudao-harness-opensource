# 121 — 参考仓 changelog / git log 长程任务优化专项挖掘（2026-09-26）

> 输入：12 个参考仓（codex / pi / OpenHands / goose / deepseek-harness / prime-agent /
> openwork / reef / CodeWhale / deepagents / qm / SoL-Pi）自 2026-06-01 起的提交史与
> CHANGELOG，关键词组过滤（long-running/marathon/compact/checkpoint/resume/recover/
> timeout/budget/persist/background/parallel/milestone/steer/queue 等）→ 命中提交读 diff
> 与 commit body → 按六类归档。目的：为 114 号取证报告的八大能力缺口找**业界同期做法**
> （kernel 与纪律层两项已完成，本报告找剩余空间的对照面）。
>
> 防误报基线（wudao 已有面，标注口径）：压缩 cheapest-first+recency 锚 / GoalState+budget
> （含 /goal stall guard、空回复 nudge 预算）/ 文件时光机 / 命令归因 / 事件订阅 / 持久
> kernel / quota-park / 输出上限梯（spill 落盘+read_file 回读）/ 恢复协调器 / /bg 后台 /
> 长任务纪律层（验收契约+预算收尾+轮询矫正）。
> 已被前序裁决收编的项不重复立项：**113-delta-b**（SoL-Pi 四件套——Evidence Reducer→
> log-slimming、Action Fusion→write-verify+run_script PTC、ObservationPack→session_result、
> OCC→compaction-economics）、**115**（SoL-Pi C1/C2 压缩经济学门+边界时机——部分引进）、
> **117-δ**（mid-flight detach→已落）、**120-delta-a/b**（在途抢占、冻结前缀断言、缓存键
> backend 身份、goal 穿越压缩测试、clientTools、宿主错误目录等）。

---

## 0. 一句话总览

| 类 | 一句话 |
| --- | --- |
| 上下文管理 | 各仓的压缩管线本窗都在修"触发时机与请求形状"（codex 轮后压缩、dsh 压力门按消息预算、goose 工具边界安全、pi 尾部超限锚定），而**真正的新面是"被压缩内容的模型侧检索层"**——codex history/notes 工具、CodeWhale 保留证据句柄、qm type#seq 索引三仓独立收敛 |
| 任务分解 | deepagents 的 fork 模式子代理（继承父历史+缓存对齐前缀）与 qm 的持久子代理会话（跨回合存活+邮箱协调）代表"一次性 sidechain"之外的两种委派形态；goose 把 review 子进程的 turn 预算写进 prompt 是预算可见性的好细节 |
| 持久化与恢复 | pi 的事务化 durable 全家（checkpoint/迁移/fork）是基础设施极限形态；openwork 的渐进恢复准入（≤2 并发+所有权规则）与 CodeWhale 的"崩溃幸存会话对模型可见"是恢复语义的产品级深化 |
| 预算与监控 | CodeWhale 的预算死亡协议族（salvage 提交+thinking digest+诚实死因）与 no-progress guard、prime-agent 的命名预算旗标是预算层的"善终"设计；codex 把子代理用量并入根 goal 预算 |
| 并行与后台 | dsh 后台任务运行时最完整（唤醒链、continuable 子代理、委派限额），且 **b6775f6d4f 的翻车-回滚（唤醒上限默认值死锁全后台会话）是所有人都会踩的坑**；CodeWhale 的 AIMD 速率自适应并发门是扇出韧性的最大缺口 |
| 其他长程特有 | prime-agent 的 daemon 化三件（durable 心跳唤醒、人类输入优先级、断网有界等待+备份模型）与 openwork/goose 的睡眠断连韧性，指向同一主题：**长程任务在真实硬件与真实 provider 上活过夜晚** |

---

## 1. 上下文管理（压缩策略 / 记忆分层 / 窗口延伸）

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| codex | 49e248d4c3 (09-18) | 轮后压缩：final response 之后按窗口占用百分比触发 | `model_post_turn_compact_threshold_percent`（0-100）；输入 pending/取消/token-budget 模式跳过；摘要缓冲到压缩成功才替换历史，压缩失败不拖垮已完成的轮 | 已有等价（wudao 轮界时机 DNA；"完成后"时点的 skip 条件清单可参考） |
| codex | daa48072f4+2e4675919e (08-21/25) | token-budget 会话的 history/notes 工具 + 线程提示注入 | 直连模型的 `history` 工具（列窗口/条目、读条目、**搜索对话内容**）与 `notes` 工具（list/read/search/append/write 持久笔记）；后端 `thread_hint` ≤4000B 注入上下文 | **真缺口**（wudao session-result 只回取工具结果原文；对话跨度检索与模型持久 notes 无对位） |
| codex | memory v2 系（3f76e88a48/e7f5de0a6a/74d3a5bf10 等） | 记忆分层：版本化隔离存储+提取分块+人类证据优先 | 可配置 memory 版本各自隔离存储；摘要-only 提取；consolidation 尺寸记账 | 参考价值（wudao dream-consolidation 已有同层） |
| pi | 8bdcd4498 (09-18) | 尾部工具结果自身超预算时锚定其前 assistant 调用 | cut point 回退到最后一个合法锚而非第一条消息，保住暖尾 | 已有等价（输出上限梯在捕获时落盘，结构性防住"尾部巨物"） |
| pi | 56700d42e (08-28) | 工具轮内、下一次模型请求前跑阈值压缩 | `prepareNextTurnWithContext` 前插 `_compactBeforeNextAssistantResponse`，请求永不带超限上下文出门 | 已有等价（轮界时机） |
| pi | 46bde88a1 (09-07) | 每模型压缩 token 预算 | settings 层 per-model compaction budget 覆盖 | 参考价值 |
| pi | compaction.md 常驻纪律 | 摘要请求禁写 prompt-cache | 一次性摘要 prompt 不太可能复用，显式关闭 cache 写避免污染 | 参考价值（与 wudao warm-replay 是对偶策略：wudao 摘要请求刻意**共享**父轮前缀字节以命中；prime-agent 4f6df9d14 则路由到辅助模型避免驱逐会话缓存——三种策略按 provider 缓存语义选型，wudao 已做过选型） |
| deepseek-harness | 0fadb08fbd (09-18) | 压力门按"消息预算"而非整窗口计算 | provider 把输出预留计入同一窗口：1M 窗+256K 请求上限→门在 800K 而 provider 拒绝 >792,576，三次真实死亡；修法=压力按 window−reserved-output 触发 | 参考价值（120-delta-a #1 已并一条假 emergency 回归夹具，同族） |
| deepseek-harness | 555b664b08/ec7030afd3/b02b20d713 (09-18/19) | 压缩压力的 64K 可配 headroom + 摘要输出上限默认取 headroom | 前瞻预留重放预算，防"压缩后仍放不下" | 参考价值 |
| goose | ad87dd4c3 (07-21) | 结构化压缩摘要 | 类型化 StructuredSummary（user_intent/pending_tasks/current_work/next_step，列表按重要性降序以便尾部裁剪），用户可换模板渲染 | 已有等价（115 已裁：M47/ω-5b riders 随摘要存档赢过专用 schema） |
| goose | c81564584 (09-22) | 仅在工具边界触发自动压缩+未计费 token 记账 | 尾部存在未应答 tool_request（request/response id 集合对比）则本轮不压缩，防孤儿化；`unreported_tool_tokens` 计入阈值 | 参考价值（wudao 轮界压缩结构性避开孤儿化；unreported 记账是好细节） |
| goose | 3a6523621 (08-24) | 压缩失败诚实终态 | 压缩请求自身超限且无可删 tool response 时立即返回可操作错误（换大窗模型/减 schema/新会话），不再循环 | 参考价值（wudao 单次守卫同思想） |
| CodeWhale | 86d6bd9d6 (09-07) | 清除的消息卸载进"保留会话证据"+有界检索句柄 | purge 前把完整原始消息与配对工具组存入不可变 artifact store，`retrieve_tool_result` 按句柄回取；发布失败则保留历史 | **真缺口**（与 codex history 工具同族；wudao 缺"非工具结果消息"的回取面） |
| CodeWhale | 81a935a1f (09-01) | 紧急恢复修剪带迟滞回差 | 本地 trim 目标=输入预算的 4/5，一次恢复买数步重长余量；修"每步 351→348 修剪抖动吃掉转录前端+每循环打断前缀缓存" | 参考价值（wudao 有 rapid-refire breaker；"修剪目标低于预算留余量"的迟滞系数是互补细节） |
| CodeWhale | 4df9eacb1 (09-06) | 运营者摘要指令+逐字保留可配 | `[compaction] summary_instructions` 常驻追加（手动/自动都生效，与 /compact focus 组合）、`retained_user_message_tokens` 可配 | 参考价值 |
| prime-agent | 27f32ddb7 (09-21) | 摘要锚定 kept-tail 状态+文件清单复利封顶 | `<recent-state-anchor>` 取保留尾最新 assistant 文本；摘要里机械累积的 read/modified 文件块回喂前剥除、合并封顶 6000 字符先丢只读项 | 参考价值（防"摘要套摘要"复利膨胀——wudao 摘要 riders 是否有同款封顶待核） |
| prime-agent | 6be5d4f29 (09-14) | 序列化摘要保 tool-result 尾部 | 同预算 head 1500+tail 500（工具输出尾重：错误/栈在末尾），中间省略标记记录精确省略量 | 参考价值 |
| prime-agent | f31c440c7 (09-14) | 压缩摘要纳入 kernel 侧文件编辑记录 | kernel（持久 Python）改的文件计入 modified-files，弥补 kernel 状态不进对话流的盲区 | 参考价值（与命令归因部分重叠；kernel×压缩交叠区 wudao 未显式覆盖） |
| qm | 2f68c524 (09-17) | 摘要带可回取索引 | 摘要指令要求保留约束/批准/未决任务、不可信陈述保持归属、`type#seq` 引用作为可检索索引（history 工具按 seq 取回全文）；stopReason 非 stop 的不完整摘要直接拒绝 | **真缺口**（同 codex/CodeWhale 收敛点；"摘要引用=可回取指针"契约） |
| qm | ca47f5c8 (09-21) | 未变记忆每活跃上下文只召回一次 | anchorSeq 锚定上次召回条目，条目仍在且 body 未变则返回空抑制重复注入 | 参考价值 |
| SoL-Pi | f0e6c4c (09-08) | Online Context Compact 经济门 | plan 步完成边界+break-even 闭式+cache debt 决定是否压缩 | 已裁决（115 部分引进：经济学门+边界时机收进，tier 次序零改动） |
| SoL-Pi | f0e6c4c | ObservationPack 内容寻址句柄 | >10KB 文本结果 sha256 寻址，前 2 次全量、之后替换为句柄+1KB 首尾摘录，按行分页召回 | 已裁决（113-delta-b：session_result 稳定恢复指针已有） |
| deepagents | bb6d4316e (09-11) | 压缩后输入预算复验 | 预算=max_input×95%−输出预留；压缩后重算完整请求（含 system 文本+工具 schema）；仅一次严格变小重试，再不行终态 ContextOverflowError | 参考价值（120-delta-a #1 回归钉已含同族夹具；"压缩后复验"作为管线末端安全阀值得显式化） |
| deepagents | 3a78de7c3 (08-25) | 稳定前缀保缓存+变化环境后注入 | local-context 前缀不动，变化的环境上下文压缩后作为 model-visible 内部消息追加并从用户侧转写过滤 | 参考价值（与 recency 锚互补） |

**本类真缺口归纳**：被压缩历史的**模型侧检索面**。三仓（codex/CodeWhale/qm）在同一季度独立收敛到同一设计：压缩不是信息消灭——桩+稳定句柄+回取工具+搜索。wudao 的 session-result 已覆盖"工具结果原文回取"（16KB 分页+sha256 ref+代理对安全），**缺**：①被摘要吞掉的对话跨度（assistant 文本/用户消息）的检索与回取；②跨历史搜索；③模型自有持久 notes（跨压缩存活的工作便签）。这是 114-P3/P5c（长输出淹没/终端当内存）的互补解：与其只防大输出进上下文，不如让"滚出可见区的一切可按需取回"。

---

## 2. 任务分解（自动分段 / 子任务编排 / 里程碑管理）

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| deepagents | 6b4427f07 (09-01)+15454a854 | fork 模式子代理 | ForkedSubAgent 继承父级有效对话历史+精确 system prompt（按摘要截断逻辑重建，丢弃父级未决尾部 tool-call 以匹配缓存前缀）；禁 skills 与递归委托；与 isolated 模式并存 | 参考价值（wudao sidechain 隔离是另一种形态；"深层委派不重推导父级已收集上下文"的收益真实，但与隔离语义是设计取舍） |
| deepagents | 9340518a2 (07-23) | todo 中间件改 opt-in | 默认移除 write_todos 与规划提示词（长任务中默认 todo 判定为噪音与 token 负担），显式挂载才恢复 | 参考价值（反向信号：规划工具从"人人默认"走向"按需挂载"） |
| qm | 1bd53763 (09-16) | 持久子代理会话+耐久邮箱协调 | 子代理会话跨回合存活，durable internal mail 通信，并发子代理 RPC 保持响应 | 真缺口方向（跨回合存活的子代理超出一次性 sidechain 模型；与 dsh continuable subagents 同族——见 §5） |
| goose | 9626b4c3c (06-02) | review 子进程用 turn 上限+预算写进 prompt | `--max-turns` 取代墙钟超时；把 turn 预算写进子进程 prompt（"剩余 turn 少时停止探索、立即输出 JSON 发现"）；future drop 时 kill 子进程防后台烧 token | 参考价值（预算可见性：把剩余预算告诉模型本人——wudao GoalState 状态行有预算广播，子代理侧的"预算进 prompt"值得对齐） |
| openwork | e1cf5e74f (09-12) | 后代活动上卷到父状态 | 父会话聚合整个子树 descendantActivity（busy/waiting/unknown 计数）+inventoryComplete 标志（引用的后代不可读时为 false） | 参考价值 |
| prime-agent | 9150cc28a (09-13) | kernel 侧子代理类型化 fan-in（rlm.collect） | `collect()` 接受 spawn 句柄/子代理行/名字，返回类型化 RLMChildResult（status/settled/answer_preview/error/duration_ms/tool_use_count），可定向收集单个或等整批——父级在 Python 里 await/select 子代而非轮询 | **真缺口**（wudao 有 kernel+/bg/monitor，但子代理结果收集在模型轮层面；kernel 内 await/select 让 Python 编排扇出不烧模型轮——与 114 缺口 1"杀轮询"的 kernel 版本） |
| reef | d9084c2b (09-05) | 声明式图的原生 agent 节点+subagent 阶段 | 循环图把子任务委托给子 agent 执行 | 参考价值（训练域） |

**本类真缺口归纳**：①**kernel 侧 fan-in**：持久 kernel 里类型化收集子代理结果（await/select），扇出编排下沉到 Python 层；②**跨回合存活子代理**（与 §5 的 continuable/background subagents 合并看）：委派对象从"一次 Task 调用"变成"可续航的合作者"。

---

## 3. 持久化与恢复（checkpoint / 断点续跑 / 崩溃恢复 / 跨重启状态）

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| pi | durable 全家（19a0361be/5d4de953c/507d7649e/5fd446ca1/04b5bad66） | 事务化 session 与 documents、checkpoints 与迁移、会话文档 fork、replay 优化 | 原子提交不可变 entries；**只有已提交状态可观察**；typed IDs 显式所有权；分页 Tx 扫描 | 观察（120-delta-a 已裁：会话自愈/CacheStable 启动时必回读 pico-v5 + checkpoints 设计） |
| codex | e7bbc79f48+286d4ecf44 (09-22) | 从最新压缩边界恢复+压缩检查点携带 resume 元数据 | 分页扫描停在最新 `replacement_history`+`window_number` 的压缩处；resume_metadata（multi-agent 版本/last started turn/上轮设置）随检查点持久化 | 已有等价（wudao DNA"resume 到最后一条 compact 边界"；元数据三件是细节） |
| codex | aa88a0333c (09-09) | 工具输出截断预算钉在 originating model | resume/fork 换模型重放时沿用原模型的截断预算，防历史膨胀/收缩 | 参考价值 |
| codex | 1fb5158b34/6515a72db7 | resume/fork 保住已存权限与 workspace roots | 恢复语义完整性小件 | 参考价值 |
| deepseek-harness | c58097a826 | JSONL 持久化的跨进程写所有权 lease | 单写进程保证 | 已有等价（wudao 会话 lease） |
| CodeWhale | eefdcb42f (09-14) | **崩溃幸存会话对模型可见** | `interrupted_workspace_session` 找到仍持有 crash-recovery checkpoint 的最新工作区会话（只读元数据、排除自建、坏记录跳过），渲染为一行 `## Prior Session` 提示进会话钉定 prompt 前缀；干净会话无此块、前缀字节不变 | **真缺口**（wudao 恢复协调器管"恢复本会话"；"上一次没跑完的现场在哪"这个事实对模型不可见——恢复协调器×审计完整性的交叠区） |
| CodeWhale | 74d835389 (09-17) | 预算死亡时 salvage 提交未提交工作 | 隔离 worktree 上脏树时，把 worker 可归因文件清单 commit 为带标签 salvage（"checkpoint: \<agent\> (\<cause\>) - N file(s); unreviewed salvage"）；共享 checkout 绝不自动提交；git 失败降级为注记——hand-back 永不因 checkpoint 失败 | 参考价值（wudao 预算收尾已有交付物语义；"自动 salvage 提交"是文件时光机+命令归因可组合出的新件，未做） |
| openwork | 0857e81d8 (09-08) | 重启后渐进恢复中断任务 | `desktop_task_recovery` 表（≤1000 条，不存 prompt/transcript）；退出前 final checkpoint（2 快照 in flight/10s 预算）；恢复并发准入 ≤2；崩溃恢复要求"观测到在跑+仍末完成的匹配 turn"；automation 收据独占恢复权；绝不盲目重试外部副作用 | 参考价值（恢复协调器已有；**准入并发上限+恢复所有权+不重试副作用**三原则是增量） |
| openwork | d6c62b136 (09-11) | 排队消息跨重启存为草稿 | 队列镜像进持久草稿；重启后折回 composer 但绝不自动重发（没人能为"agent 已完成"担保） | 参考价值 |
| prime-agent | 02e5babb4 (09-22) | kernel 状态快照单遍化+有界恢复 | 帧式快照（magic header+长度校验），per-variable 与聚合字节上限，损坏帧报错而非半恢复；恢复后跳过一次快照防 O(n²) | 参考价值（kernel 已有；快照有界性是 kernel 长跑的新约束面） |
| prime-agent | 844e85545 (09-07) | 持久化全面加固 | 统一 atomic-write owner；打开时修复撕裂尾/零填充；子代理用量归并为每 turn 一次 durable flush；会话列表元数据从上次字节偏移续扫 | 参考价值 |
| deepagents | 213f0c8a7 (08-27) | 压缩前恢复陈旧 pending work | 压缩前检查 LangGraph 检查点悬挂工具调用，显式确认后终态化 dangling tool calls 再压缩，确保被放弃的工具工作不被重放执行 | 参考价值（117-ζ1 已有分层采纳；"压缩前"时点的悬挂检查是对齐细节） |
| deepagents | 318311f56 (09-08) | 线程恢复年龄限制 | `[threads] max_resume_age="7d"` 双策略取更严；时间戳缺失 fail-closed | 参考价值（模型迁移/策略变更后陈旧线程围栏） |
| qm | 7480e83e/33e3bf2d (09-16) | 后台所有权跨部署代际转让 | 共享 Postgres 按代数 CAS 围栏，admitted→ready→relinquished→drained 四态门；旧部署停接新活但存量 run 保留 lease 与心跳 | 观察（单机桌面场景弱；"释放所有权≠可安全替换"的分离语义值得记档） |
| qm | 43986f2e (09-09) | 沙箱工作态跨故障存活 | E2B/Modal 原生暂停/快照恢复沙箱 home | 参考价值（依赖沙箱原生能力） |
| goose | ddf23a0b6 (06-18)+da0cd4251 (07-14) | 桌面 ACP 会话跨 UI 重载/系统睡眠存活 | 服务端 chatSessionStore 保存 pending permission/elicitation；系统 resume 检测+generation 计数器作废过期连接尝试+指数退避重连 | 参考价值 |
| reef | 7461fc9a (09-17) | adapter 声明 client_state 使运行可恢复 | 声明 directory/sqlite 状态路径，安装树里先建好，`--resume` 找得到早前会话 | 参考价值（"被驱动 CLI 的状态要被 harness 显式声明"的一般化教训） |

**本类真缺口归纳**：①**幸存现场对模型可见**（CodeWhale eefdcb42f）：恢复协调器恢复"本会话"，但跨会话的"上次没跑完的活还在盘上"这一事实模型不可见，一行前缀提示（干净会话字节不变）即可补；②恢复**准入与所有权**语义（openwork：并发上限/所有权token/不盲重试副作用）在 wudao 恢复协调器上是否有同等显式化待核。

---

## 4. 预算与监控（token/时间预算 / 进度追踪 / 超时处理）

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| codex | 4761851ff3 (08-27) | 子代理 token 用量并入根 goal 预算 | 后代（含嵌套）usage 滚入根 goal 的记账，active/idle 两相都计；goal 更换重置基线 | **部分缺口**（wudao subagent.ts 收集 usage 并随结果返回；未见并入根 GoalState 预算的调用点——扇出时代根预算只看自己） |
| codex | a9dee37f9c (08-10) | 可配置 goal token 预算上限 | `goals.max_goal_token_budget`；超额拒绝创建/更新 | 已有等价（GoalState+budget） |
| codex | 0735c51978 (09-09) | 连续 3 个空产出自动续推轮后 block goal | `on_item_completed` 生命周期钩子追踪空 final streak，活动/用户轮/goal 变更重置 | 已有等价（wudao 更严：EMPTY_FINAL_NUDGES=1 + /goal stall guard"三轮无工具即暂停评估、保住 goal"） |
| codex | fa7af3883d (09-09) | update_goal 接受用户请求的 paused | 暂停只在用户明示时；预算限额优先于暂停 | 已有等价（GoalState paused 态） |
| codex | f16c2237a5 (09-12) | 自动 recap 延迟 3→30 分钟 | 长跑中 recap 是打扰不是帮助 | 参考价值 |
| CodeWhale | 1c21a6bc7 (09-14) | goal token 预算可选硬停 | `enforce_token_budget` 选入终态 BudgetLimit 停；宿主镜像为 durable GoalPauseReason::BudgetLimit，跨轮 re-arm 不能复活超预算 goal | 已有等价（wudao budget_limited 无回路+honesty 禁止 un-limit，同语义且更严） |
| CodeWhale | 2f3b28559 (09-23) | runtime 停止的 goal 被用户消息复活 | 区分 runtime 阻塞 vs 模型/用户报告阻塞；用户同名 objective 消息复活 runtime-blocked goal 为新 control revision | 参考价值（wudao budget_limited 无回路是有意的；但"runtime 错误（非预算）阻塞的 goal 应可被用户唤醒"是不同物，待核 wudao error 态出路） |
| CodeWhale | 77c2fcb0f (09-17) | 子代理每步上下文速度界防二次方燃烧 | 长子代每步重发全上下文（实测 ~71k/步、10M 总量）；步计费超界走正常预算死亡路径（digest+hand-back+checkpoint），typed `context_budget` 原因；界=路由窗口一半封顶 100k | 参考价值（wudao 子代理压缩透传已有，二次方燃烧被结构性缓解；此界是压缩不可用时的第二护栏） |
| CodeWhale | f088466d3 (09-14) | 拒绝自旋的 no-progress guard | 子代理反复被拒的动作空转到预算耗尽→曾误报 BudgetExhausted；现为 admission 门返回类型化 PermissionDenied，worker 观察每轮 outcome 进 FleetDenialBatch：先策略切换注记、再 report-only 响应（tool_choice none），最终以 no-progress 原因 Failed——**死因诚实** | **真缺口**（wudao loop-safety failure_streak 管"同工具变参失败"；权限拒绝×策略死锁的识别与"换个姿势"提示是缺口） |
| CodeWhale | c5f4fe5b7 (09-16) | 预算死亡 fallback digest 覆盖 thinking+tool calls | 只读审查子代到死没写过文本→fallback 按"最后文本→有界 digest（工具调用清单最新优先+最新 thinking 摘录，标 unverified）→legacy 沉默串"三级 | 参考价值（wudao 强制答问 nudge 是活模型路径；死模型的确定性 fallback 是否覆盖 thinking 待核） |
| prime-agent | 27daf2212+13f52b01c (09-10) | /autonomous 命名预算旗标语义 | 显式命名任一预算旗标（--max-tokens/--max-turns/--max-continuations/--timeout-ms）则未命名限额视为 unlimited；不限额须配质量门（gate 失败有界回喂重试、工作区未变不重跑同一失败 gate） | 已有等价（GoalState+budget 同类；"gate 失败不重跑已通过工作"的幂等纪律是好细节） |
| prime-agent | 031f12bcb (09-22) | 事件洪水热路径节流 | 子代 answer preview 折尾 200 字符且每子代每秒 1 次 emit；roster flush 合并 250ms 窗口只重 compose 脏行；recap 摘要器全 fleet 并发封顶 4 | 参考价值 |
| prime-agent | 8f52777f2 (09-14) | 错误会话绝不持久化"已完成"判定 | 从 transcript 真实末事件 settle 出 error taskState，只有真实 final answer 才能 completed | 参考价值（诚实性原则同源） |
| goose | 4fee10daa (09-04) | 后台任务 turn 计数持久化 | peek 显示的 turn 数从 session DB 重算 durable 用户可见 assistant 块，重启后仍准 | 参考价值 |
| goose | 7e431ac6f (08-04) | 流式响应用 chunk 间隙上限取代总时长上限 | 长流合法超过总超时仍存活，停滞流（间隙超限）仍会杀 | 参考价值（对长 reasoning 流的超时形状） |
| OpenHands | afccf6e3f (07-09) | 组织级预算服务 | 月度周期滚动+阈值阶梯+告警去重+按用户 override+成本事件聚合 | 参考价值（组织尺度对照） |
| reef | 99f4ee69 (09-21) | 回复预算显式化+耗尽归因 | reasoning 先花光预算导致"零工具空转轮"被显式命名为"调高 maxTokens"而非误报 | 参考价值（与 P5b/P5f 相关的诚实归因） |
| deepseek-harness | e37cb23336 (07-29) | durable token 用量投影（token-meter） | 用量按持久层投影 | 已有等价（/cost 账本+GoalState 记账） |

**本类真缺口归纳**：①**子代理用量并入根预算**（codex）：扇出时代根 goal 的预算视野；②**拒绝自旋的 no-progress 识别**（CodeWhale）：死因诚实（no-progress ≠ budget-exhausted）+策略切换注记。

---

## 5. 并行与后台（后台任务 / 并行子任务 / 非阻塞等待）

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| deepseek-harness | 184e164091 (07-09) | 后台任务运行时 | 共享 ctx.tasks 注册表（品牌化 id、owner 围栏 read/kill/wait/list、原子注册）+task_output/task_list/task_kill 工具+完成通知注入+**后台 prompt 习惯**（提示词层教模型别轮询） | 已有等价（/bg+纪律层轮询矫正） |
| deepseek-harness | d78b796a51→b6775f6d4f (08-11→09-22) | 唤醒链：先设上限后撤默认 | 完成 notices 经 inject() 不保留 driver→任务完成后通知停摆到下次输入；先修为 followup() 唤醒 idle owner+maxConsecutiveWakes=3 防自激链；后因真会话链式后台命令第 4 个通知不再唤醒、**会话死到用户敲键**（issue #641）而撤掉默认上限、改 opt-in | **核对项（警戒）**：wudao /bg 完成唤醒链若存在任何连续唤醒上限默认值，同等死锁形态成立——需核对并写不变量"后台驱动会话永不因唤醒预算耗尽而停摆" |
| deepseek-harness | 99a778d63f (07-23) | continuable 后台子代理 | durable 子会话+Task 背书的 activation 序列，各自 dispose 后 settle；冷恢复从子代自己 transcript 续跑 | 真缺口方向（跨回合续航子代理，与 qm 1bd53763 同族） |
| deepseek-harness | 16620a3a70/d7f9d3a773/04a3c30a04/a69bcf3636 (09-15~17) | 委派治理参数面 | 每 root 活跃 continuable 激活 ≤16、默认 8 活子代、委派深度默认 1、限额可编辑进后端 | 参考价值（并发治理的显式参数面） |
| deepseek-harness | bb19061473 (09-24) | 用户问题支持定时等待+迟到答复 | 等待不阻塞其余通道 | 参考价值 |
| CodeWhale | 498490680 (09-18) | **速率自适应并发门（AIMD）** | launch gate 从固定 Semaphore 换 DynamicGate（运行时可调容量、oneshot 预发许可防取消者吞唤醒）；60s 滑窗内 ≥2 次 429 或 >30% 比例→容量减半，≥4 次→暂停新准入，加性恢复；429 重试尊 Retry-After+full-jitter | **真缺口**（wudao 是静态并发帽——glm 记忆条目"总消费者 ≤3"即静态；AIMD 把 429 变成容量信号而非人肉调参） |
| CodeWhale | 5121aeff13 类（codex 09-22） | spawn 持久化与清理重叠 | 复制历史持久化与 spawn 边写并行；取消的 provisional child 移除+弃存储态 | 参考价值 |
| codex | 6149914a0e (09-21) | agent 消息板进持久多 agent 运行时 | SQLite 板跨 agent 树与 resume 共享；ID-only 通知+取件工具；不活跃收件人跳过（不唤醒不排队） | 观察（120-delta-a 已裁：message-plane 宪法在进程内完整；远程板是第四通道观察项） |
| prime-agent | b08f08efa (09-21)+2e43ebca3 (09-13) | 后台句柄/子代存活期间挂起 goal 续推 | 活跃 background bash 句柄或未 settle 后代时 timer 续推暂停且**不消耗 continuation budget**；完成通知才是唤醒信号；25 分钟 keep-alive 阀门放行一次续推让父级解锁卡死子代 | 参考价值（/bg+纪律层已有；"等待期不烧续推预算"+保活阀门是精化） |
| goose | 935a37a68 (08-19) | 并发子代理通知隔离 | 每后台子代理专属 sink（mpsc+Buffer/Emitter 双态）：无订阅者进缓冲，attach 时逐条 drain | 参考价值（事件订阅已有；每任务缓冲路由是精细化） |
| goose | df1e2850c (09-16) | 子代理 prompt 前缀字节级缓存稳定 | 从 subagent 系统提示中移除每次任务不同的动态字段（subagent_id、未排序工具表），ID 移到消息体、工具名排序→前缀字节一致，舰队从全 miss 变命中 | 已有等价（wudao DNA"子 agent 冻结父 prompt 字节共享缓存"；其对齐清单可作审计项） |
| deepagents | c7a48414e+d4c41b048 (09-05/09) | 可牺牲后台子代理 | start_async_task 立即返 id；worker 注册表跨消息中断保活；结果在主 agent 空闲回合注入（result-id 去重防重复）；并发/时长/保留/输出四类限额 | 参考价值（/bg 已有；"空闲回合投递+结果去重"是增量） |
| qm | 68f7efa1a (09-21) | 子代理完成唤醒合并到父级空闲 | `subagent-return:{runId}` 去重键+未读邮件检查；父线程有 in-flight run 时延迟入队；唤醒提示词要求先 `session wait(timeoutMs:0)` 查内部消息再决定发言 | 参考价值（唤醒的**时机策略**：事件订阅解决"能看到"，不解决"何时叫醒"） |

**本类真缺口归纳**：①**AIMD 速率自适应并发门**：把 429/配额信号变成容量控制信号（减半/暂停/加性恢复），替代静态并发帽；②**跨回合续航子代理**（dsh continuable+qm 持久会话）：委派对象持久化、可冷恢复、可限额治理；③唤醒链无默认上限的不变量核对（dsh 教训）。

---

## 6. 其他长程特有优化

| 仓库 | 提交 | 一句话 | 关键做法 | 判定 |
| --- | --- | --- | --- | --- |
| prime-agent | d72beaf9e+1b453dc5a (09-21/22) | **durable 心跳/定时唤醒** | 到期投递由 supervisor 基于"磁盘真值"（spawn ledger+各会话 scheduled-jobs artifact）计算下一次唤醒，唤醒非常驻树；到期 tick **先 claim 再投递**（崩溃不重放不确定提示）；错过的 tick **合并非累积**；唤醒失败 60s 重试；过期 park 跨重启恢复 | **真缺口**（wudao /loop 有 schedule_wakeup 与 durable §4 tasks，但 claim-before-deliver/错过合并/跨重启唤醒语义不完整；且 /loop 是会话内层） |
| goose | 5ab0e6df3 (08-10) | 无头调度器随服务启动 | `goose serve` 启动即 start_scheduler；从存储同步其他进程持久化的任务；计划任务无需客户端在线 | **真缺口**（跨会话周期性自主运行层——产品范围问题：桌面常驻 or 服务形态） |
| prime-agent | 5362cf300 (09-13) | 有界 wait-for-usage+备份模型故障切换 | quota/5xx/网络失败耗尽快重试→有界等待：指数退避 ping（1s 翻倍至 5m 封顶带抖动），provider 报 Reset-After 则精确到重置时刻；maxAttempts/maxWaitMs 硬边界绝不挂死；可选 providerBackupModel 把失败轮路由到备份模型（状态栏显式、session log 记 primary→backup→primary、恢复自动切回） | **真缺口**（quota-park 已有等价；**备份模型 failover 带显式指示与自动切回**是无人值守长跑的关键件） |
| prime-agent | dca77ecfe (09-14) | 人类消息优先于排队 agent 流量 | prompt 队列从 lane 内 FIFO 改优先级类（人类>机器生成流量：agent 间消息/bash 完成通知/心跳/continuation），类内 FIFO；goal context 钉最前；恢复的队列按优先级重放 | 参考价值（wudao steering 通道有低优先级 lane（monitor wakes）；全队列优先级类与"恢复重放按优先级"待核） |
| openwork | c0adc396c (09-04) | **睡眠/断网后恢复线程** | 笔记本睡眠时 in-flight 请求静默挂到流超时、重试预算耗在离线请求；修法：新请求有界等待网络路由，恢复/网络变化后宽限窗口内**零字节 in-flight 请求以可重试的 connection-lost 失败**让引擎立即重发；离线计 unconfirmed progress | **真缺口**（wudao 桌面产品同场景：合盖/断网/换网；宽限窗零字节判定+立即可重试是标准解） |
| openwork | 476b6d49e (09-08) | follow-up 前先停前台任务 | 每 turn generation 计数+interruption promise；发送在 Stop 完全取消前任 children 后才执行 | 参考价值 |
| codex | b9bfc0aff8 (09-14) | steered 输入的后台持久化 | 持久化 checkpoint 与推理重叠（支持后台持久化的 store 排队，flush/shutdown 强制 durable） | 参考价值 |
| pi | 3852cb2b8 | 压缩期间排队的 prompts 照发 | 压缩不吞排队输入 | 参考价值 |
| OpenHands | 7306bc6e9 (06-12) | 流式内存增长修复 | streaming delta 合并进最后事件而非每 token 一条，长会话事件数组不再无界 | 参考价值（马拉松会话经典泄漏） |
| goose | 40315b5ac (06-11) | ACP steering 消息 | pending_steers 队列在推理间安全点 drain（逐条过 UserPromptSubmit hook、写 session、推入 conversation） | 已有等价（wudao steering 通道；"推理间安全点"即模型调用边界语义） |
| goose | 1b2f77f71 (07-06) | 宽松解析畸形工具调用 | markdown 围栏 JSON/双重编码/包装剥离/退化函数名，长跑不因单次畸形中断 | 已有等价方向（114 缺口 7"schema 校验+一次修复重试"已在纪律层/输出卫生弧覆盖；GLM 句式鲁棒性持续相关） |
| qm | b938625a (08-13) | 中途消息默认排队、按需才 steer | 长回合中新输入默认入队，显式请求才转向 | 参考价值（默认不打断的交互策略） |
| reef | b7347d65 (09-05) | 长时进化期间持续供给已提交 release | 发布与回滚用序列化目录+工件快照，读者只与发布共享锁——数小时评估期间常驻客户端始终看到已提交树 | 参考价值（"长跑期间读侧始终看到已提交状态"的一般化纪律） |

---

## 7. 真缺口 TOP5（按证据收敛度 × 收益 × 通用性排序）

1. **被压缩历史的模型侧检索面（对话跨度 + 搜索 + 持久 notes）**
   来源：codex daa48072f4+2e4675919e（history/notes 工具+thread_hint）、CodeWhale 86d6bd9d6（保留证据+检索句柄）、qm 2f68c524（type#seq 可回取索引）——**三仓一季内独立收敛**。
   wudao 现状：session-result 已回取工具结果原文（16KB 分页+sha256 ref）；缺对话跨度/搜索/notes。
   为什么第一：证据收敛度最高；直接攻 114-P3/P5c 长尾（回捞带宽税的互补解）；且与 wudao 审计完整性原则同构（"展示分块不截断合成"的自然延伸：桩=指针不是终点）。
   超越点预设：回取工具与 session-result 合并为单一"历史检索"工具族（工具结果原文+消息跨度+按 seq/ref 搜索三种键）；notes 走 generic lane 持久化；检索结果走输出上限梯（不重新淹没）。

2. **AIMD 速率自适应并发门 + 备份模型 failover**
   来源：CodeWhale 498490680（60s 滑窗 429 比例→减半/暂停/加性恢复；DynamicGate 防取消者吞唤醒）+ prime-agent 5362cf300（有界 wait-for-usage+备份模型显式指示+自动切回）。
   wudao 现状：静态并发帽（glm ≤3 是人肉版）+quota-park（停车面已有）。
   为什么第二：无人值守长跑（夜移/基准波）在真实 provider 上的存活率直接受益；把"429=人肉调参"变成"429=容量信号"。

3. **无头周期自主层（durable wake 的完整语义 + 无客户端调度）**
   来源：prime-agent d72beaf9e+1b453dc5a（磁盘真值算唤醒、claim-before-deliver、错过 tick 合并、跨重启恢复 park）+ goose 5ab0e6df3（调度器随服务启动、跨进程任务同步）。
   wudao 现状：/loop 的 schedule_wakeup+durable §4 tasks 是会话内层；claim/合并/跨重启语义不完整，且没有"没开 UI 也照跑"的形态。
   为什么第三：这是"goal 续推（直到完成）"之外的另一半长程语义——"周期性再注入（每 N 分钟检查部署）"；产品范围决策（桌面常驻 vs 服务形态）先行。

4. **幸存现场对模型可见 + 恢复准入语义**
   来源：CodeWhale eefdcb42f（崩溃幸存会话→一行 `## Prior Session` 前缀提示，干净会话字节不变）+ openwork 0857e81d8（恢复并发 ≤2+所有权 token+绝不盲重试外部副作用）。
   wudao 现状：恢复协调器管本会话恢复；跨会话现场不可见；恢复准入语义未显式化。
   为什么第四：小件（半天级）但正中"恢复协调器×审计完整性"交叠区；对 TB 型断点续跑与桌面崩溃后体验都直接。

5. **kernel 侧子代理 fan-in（类型化 collect）+ 拒绝自旋 no-progress guard**
   来源：prime-agent 9150cc28a（rlm.collect：spawn 句柄→类型化 RLMChildResult，Python 内 await/select 扇出）+ CodeWhale f088466d3（权限拒绝 streak→策略切换注记→诚实 no-progress 死因，≠BudgetExhausted）。
   wudao 现状：kernel+/bg/monitor 三件已有但互不连通——子代理结果收集在模型轮层面（扇出编排烧模型轮）；loop-safety 管工具失败 streak 不管"被拒到死"。
   为什么第五：两件都是既有件的组合升级（kernel×subagent、loop-safety×权限）；各半天到一天级。

**排序外警戒（不立项，写不变量）**：dsh b6775f6d4f——后台完成唤醒链的任何默认上限都会死锁"全后台驱动会话"（第 4 个通知不唤醒→停摆到用户敲键，issue #641 实证）。wudao /bg 唤醒路径需核对并补一条确定性测试：纯后台驱动会话在 ≥N 连续完成后仍被唤醒。

---

## 8. 防误报清单（本轮判"已有等价"的对照记录）

- 轮后/轮界压缩时机（codex 49e248d4c3、pi 56700d42e）→ wudao 轮界时机 DNA。
- 尾部巨物工具结果（pi 8bdcd4498）→ 输出上限梯捕获时落盘。
- 子代理工具结果捕捉点截断（CodeWhale 2ca54ea8d）→ maxResultSizeChars 同构。
- 结构化压缩摘要（goose ad87dd4c3）→ 115 已裁：M47/ω-5b riders 赢。
- SoL-Pi 四件套（OCC/ObservationPack/Evidence Reducer/Action Fusion）→ 113-delta-b/115 已收编。
- goal 预算硬停（CodeWhale 1c21a6bc7）、goal 暂停（codex fa7af3883d）、空产出 stall（codex 0735c51978）→ GoalState+budget+/goal stall guard+EMPTY_FINAL_NUDGES 已有且更严。
- 预算死亡 digest（CodeWhale a02760/c5f4fe5b7）→ 纪律层预算收尾+子代理强制答问 grace turn（120-delta-a 同裁）。
- quota-park（prime-agent 2883a7843/1b453dc5a）→ quota-park 已有；跨重启恢复 park 是增量（已并入 TOP5-3）。
- 子代理压缩透传（CodeWhale #6518）→ subagent.ts:428。
- 缓存稳定子代理前缀（goose df1e2850c）→ DNA 冻结父 prompt 字节。
- 消息板（codex 6149914a0e）→ message-plane 三通道宪法（远程板=观察）。
- steering 安全点排空（goose 40315b5ac）→ steering 通道模型调用边界语义。
- 畸形工具调用宽松解析（goose 1b2f77f71）→ 纪律层输出校验弧已排。
- JSONL 跨进程 lease（dsh c58097a826）→ 会话 lease。
- 在途抢占/冻结前缀断言/缓存键 backend 身份/goal 穿越压缩测试等 → 120-delta-a/b 已立项，不重复。

## 9. 方法学备注

- 窗口为主 2026-06-01→09-25，重点 8-9 月（长程优化活动密集期）；OpenHands 本 checkout
  为 frontend/enterprise 仓，发现偏 UI/产品面（核心仓的 condensation 机制未在本窗增量）。
- 判"已有等价"均经 wudao 源码 grep 核对（session-result.ts / goal-state.ts / loop-synthetics.ts
  / loop-safety.ts / subagent.ts / scheduler.ts / message-plane.ts / monitor.ts /
  compaction-markers.ts），非仅凭记忆清单。
- 子代理初判与本轮复核有两处重大修正：SoL-Pi"经济学门=真缺口"被 115 推翻（已部分引进）；
  goose"结构化摘要=真缺口"被 115 riders 裁决推翻。子代理报告的其余判定经抽查 commit body 无误。
