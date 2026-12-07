# R4 深挖:pi 内核与会话后端

> Date:2026-08-20。委托 Explore 代理,证据 file:line。目标:pi 未采内核(loop/会话后端/协议/coding-agent 非面)。

## 核心发现

### 1. Agent loop 内核
- **两层架构:纯函数 loop + 有状态 facade**——runLoop 依赖注入(context/config/signal/emit/streamFn),不碰存储只发事件;Agent 类只管队列/监听/生命周期。同一 loop 驱动 TUI/RPC/server。
- **steering 两层队列**:getSteeringMessages 在 loop 起点与每 turn_end 后轮询,**注入在下一条助手响应前**(当前轮工具调用永不跳过);getFollowUpMessages 仅在"即将停止"时轮询并重启外循环。QueueMode: all|one-at-a-time。
- **prepareNextTurn 挂钩**:每轮后宿主可返回替换的 {context, model, thinkingLevel} 给下一次 provider 请求——单一挂钩实现自动压缩与自动重试而 loop 不知情。
- **截断工具调用守卫**:stopReason=length 时将消息内全部工具调用标记为解释性错误结果而非执行抢救解析的参数(流式参数最佳解析可通过校验但静默不完整)。
- **混合串行/并行工具派发**:每工具 executionMode 可覆盖批次默认;并行模式先串行准备(校验/门控)再 Promise.all;结果按助手源序发射(完成序事件)。
- **双消息表示+两个命名边界**:AgentMessage(LLM 角色+应用自定义角色经声明合并)→transformContext(剪枝/注入)→convertToLlm(投影到 provider 消息)。上下文管理是命名缝,非散落逻辑。
- 加固:API key 每次调用重解析(过期 OAuth);StreamFn 契约禁止抛异常(失败编码为终消息 stopReason:error|aborted);handleRunFailure 合成失败消息保证监听器永见良构事件序列;waitForIdle 在 agent_end 监听器 settle 后才 resolve。

### 2. 会话后端
- **三面存储接口**:entries(append-only 父指针树:消息/model_change/compaction/branch_summary/自定义)+ records(lane 作用域单写者操作日志:operation_started 含完整意图/abort/step_attempt/tool_started 含 replay:never\|safe+预分配 resultEntryId/usage 含因果分类)+ facts(lane 外最新胜出名称/标签)。**崩溃恢复经验法则:findOpenOperations(2)→0=空闲/1=挂起/2=损坏**。
- **崩溃恢复=验证规约器**:validateRecordLog+reduceLaneState 重放记录重建 lane 状态,12 理由 RecordLogCorruption 分类学拒绝协议不可能产生的状态("恢复后崩溃"变纯函数+显式损坏语义)。
- **SQLite 并发=写者租约+串行写**:WAL/FULL/busy_timeout 5000;每会话写者租约(TTL 30s 心跳 10s)开仓时认领;每写事务内再验证所有权;心跳失败可容忍(写自验证)。SerialOperationQueue promise-tail 串行化全部操作。session_locked 作为协议错误码暴露。
- **分支读=物化路径缓存**:每叶缓存的分支(tip 表+entries-path 表);追加增量扩展;repairBranchCache 从规范父链接重建(找全部无子条目,savepoint 守卫)。读侧重验父链连续性,间断抛 invalid_entry。
- **fork 一等仓库操作**:fork(source, {scope: tree|(branch, entryId, at|before)}) 事务性复制 entries/lanes/名称/标签,重编序到新序列,预建分支缓存。恢复语义含"复制世界"非仅"重开"。
- JSONL 后端原子发布(暂存 .tmp 再 rename);两后端共享 1016 行一致性套件(后端可互换对一个行为规范)。
- **防御性序列化**:assertJsonSerializable 深度校验每条持久 entry/record——拒绝环/稀疏数组/symbol/访问器/非普通原型/非有限数,在 JSON.stringify 之前;读回全部 structuredClone。

### 3. coding-agent 非面
- **扩展系统**:jiti 加载 TS,Bun 编译二进制注入 virtualModules;发现 cwd/.pi/extensions → 全局 → 配置路径。
- **事件契约有门控力**(~30 类型化事件):input→{continue|transform|handled}, user_bash/tool_call→block, session_before_switch/fork/compact/tree→{cancel:true}, context→注入, before_provider_request/headers→重写请求。注册面:registerTool/Command/Shortcut/**Flag**(扩展定义 CLI 旗标)/Provider/MessageRenderer/MarkdownTransformer/EntryRenderer。无 LLM 可见的状态持久化:appendEntry(customType)。消息传递 sendMessage(..., {deliverAs: steer|followUp|nextTurn})。
- **Runner 语义**:串行链按注册序,抛错 handler 变 emitError 诊断链继续;tool_call/user_bash 首块胜出;message_end 是管线(每 handler 收前 handler 的消息,同角色强制)。
- **自动压缩含溢出恢复**:阈值 contextTokens > window-reserve;溢出路径 compact-and-retry 恰一次(_overflowRecoveryAttempted);守卫:跳过异模型 usage、跳过早于最新压缩边界的陈旧触发、响应零 usage 时退字符估算。auto-retry 指数退避可中止睡眠,错误从 agent 状态弹出但会话保留。
- **树导航(rewind/branch)**:navigateTree(targetId, {summarize})计算共同祖先,LLM 摘要废弃段为 branch_summary 条目挂在目标处;目标是用户消息时返回其文本到编辑器(edit-and-resend)。
- RPC 模式 JSONL-over-stdin/stdout,含**扩展 UI 桥接**(对话/部件请求作为 RPC 消息发出,客户端回复 resolve 挂起 promise)。无 MCP(扩展工具即集成故事)。

### 4. protocol + server(可嵌入性)
- CBOR 载荷 4 字节大端长度帧,16MB 上限,增量 FrameDecoder;编解码先普通 JSON 结构预检(拒绝类实例/undefined)再 typebox 严格校验。
- **命令集刻意小**:list|create|attach|detach|prompt|steer|abort|set_model|set_thinking。请求/响应按 id 关联;每个变更命令响应嵌完整 SessionSnapshot;server 推 server_snapshot|session_snapshot|session_progress|session_removed。转录进度用类型化条目显式状态(assistant:streaming/complete/error/aborted;tool:running/complete/error)。
- 生命周期:版本化 hello 握手 5s 超时,错误码含 session_locked/busy;LiveSessionManager 跨 attach/detach 保活会话;Unix-socket 传输,字节传输接口可插拔。**可嵌入公式:attach/detach 解耦+快照优先响应+steer 作为线上命令**。

### 5. 压缩算法细节
- usage 锚定 token 估算(最后真实 provider usage+尾随消息字符/4);**合法切点排除 toolResult**——工具调用/结果对永不分离;**分裂轮处理**:生成独立"轮前缀"摘要(进行中轮的头被摘,尾保留);压缩条目携带 retainedTail,未来压缩从中重建"虚拟条目";**文件操作账本(readFiles/modifiedFiles)跨压缩累积并附加到每份摘要**;摘要 LLM 调用以 cacheRetention:none+新 sessionId 运行(避免毒化主会话 provider 缓存)。
- 摘要提示词为结构化检查点(Goal/Constraints/Progress[Done/In-Progress/Blocked]/Key Decisions/Next Steps/Critical Context)+UPDATE 变体(规则要求文件路径/函数名/错误消息逐字保留)。

### 6. 其他
- Skills:递归 SKILL.md,frontmatter 校验(name slug/1024 字符 description/disable-model-invocation);gitignore 式忽略文件(每目录模式前缀);系统提示只广播 name/description/location,模型自己读文件;调用包裹 `<skill name= location=>` 附相对路径解析说明。
- **Edit 工具模糊匹配**:NFKC 归一+智能引号/破折号/Unicode 空格;保留 CRLF。截断默认 2000 行/50KB 头或尾,grep 行 500 字符。
- **搜索=条目日志上可插拔接口**:扫描后端迭代 findEntries 自定义文本投影;SQLite 附 FTS 变体。
- AgentHarness 规范先行持久运行时契约:lanes/RunOutcome 含 suspended+DeferredHandle/peekAction+executeAction 手动驱动(确定性重放/测试)/hooks 注册表。多数方法目前抛 HarnessNotImplemented——前向设计,ToolStartedRecord.replay:never|safe 预编码崩溃恢复工具语义。

## Top 8 采纳(排序)
1. **steering/follow-up/next-run 队列架构**(turn 边界+停止边界排空;QueueMode;steer≠followUp)——映射到我们现有 loop,小面大用
2. **溢出 compact-and-retry-once+三守卫**(陈旧压缩前 usage/模型切换/零 usage 回退)+ retainedTail 携带——生产痛点所在
3. **长度截断工具调用守卫**(~30 行防执行静默不完整参数)
4. **条目树会话模型+分支导航含 LLM 分支摘要**(rewind/edit-and-resend 不毁历史;摘要挂目标处;标签=facts)——pi 对平面转录 harness 的最大结构护城河
5. **扩展事件契约含门控结果+故障隔离**(input 三值/tool_call 阻断/before_* 取消;串行链每 handler 错误捕获)——无论 loader 选型,扩展性蓝图
6. **可嵌入线协议**(CBOR 长度帧/版本握手/9 命令 attach-detach/快照优先/类型化进度)——程序化 API 直接模板
7. **SQLite 写者租约并发**(TTL 租约+每写事务再验证+串行队列+物化分支缓存含修复)
8. **并行工具执行:每工具串行覆盖+源序结果**(先串行准备再扇出;确定性结果序)
