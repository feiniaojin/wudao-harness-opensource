# R4 深挖:CC 渲染管线/MCP 内部/重试深度

> Date:2026-08-20。委托 Explore 代理,证据 file:line(claude-code/src,同相对路径存于 sourcemap)。目标:前几轮未采子系统。

## 核心发现

### 1. 消息渲染管线
- **Markdown 解析 LRU 缓存+快路跳过**:模块级 LRU(max 500)按内容哈希缓 Token[](useMemo 挺不过虚拟滚动卸载→重挂,历史消息不可变);hasMarkdownSyntax() 只采样前 500 字符对一条组合正则——纯文本消息(多数)完全跳过 ~3ms 的 lexer,单段 token 内联构建(**故意不缓存**:一次对象分配比在缓存里留 4× 内容便宜)。
- **流式 markdown 边界推进**:每 delta 只重词法不稳定后缀;稳定边界存 ref 单调推进;startsWith 守卫应对 strip-prompts 改文;StrictMode 双渲染幂等性显式推理并退出 React Compiler('use no memo')。每 delta 成本 O(不稳定长度) 非 O(全文)。
- **O(n) 变换管线与渲染切片分离**:一个 useMemo 跑 filter→reorder→brief-filter→group→collapse(嵌套塌缩链),**排除 renderRange**——滚动(只改切片)不重建 6 个 Map(修前 ~50ms/滚动分配→1GB 堆 100-173ms GC 暂停)。
- **语义塌缩层**:collapseReadSearch(读/搜/写/bash 分组,静默吸收元操作)、collapseHookSummaries(同标签合并;时长用 Math.max 非求和——并行钩子重叠)。
- 渲染上限保锚:200 条无虚拟化;computeSliceStart 塌缩重组搅 UUID 时保锚消息可见(修 CC-1154)。转录模式 30。
- **渲染前验证工具输出**:恢复的转录 JSON.parse 无校验;渲染器跑 outputSchema.safeParse 失败退 null(镜像真实崩溃 anthropics/claude-code#39817)。每消息 Zod 解析按 param 身份 memo(BashTool 的 userFacingName 每次解析 shell 引号 #21605)。
- **预小写文本的搜索索引**:预热时小写一次(WeakMap 按不可变消息对象);每击键零分配 indexOf;warmSearchIndex 让步后工作(UI 先画"索引中")。

### 2. 插件系统
- **仿冒防御纵深**:保留官方名集+阻断名正则+非 ASCII 同形异义检查(西里尔字母相似名拒绝);validateOfficialNameSource 要求保留名来自 github.com/anthropics/(https+SSH 双式检查)。
- **缓存路径遍历加固**:marketplace/plugin/version 三段各自正则消毒后拼接。
- **内建插件注册独立概念**:{name}@builtin 经 settings.enabledPlugins 开关,优先级 用户偏好>插件默认>true;isAvailable() 让平台不适用插件消失而非显示禁用。skills 转 Command 时 source 保持 'bundled'(非 'builtin')保持对 Skill 工具可见。
- 市场自动更新:官方默认开,第三方默认关。

### 3. MCP 客户端内部
- **超时分层**:工具调用默认 100_000_000ms(~27.8h 可 MCP_TOOL_TIMEOUT 覆盖);每请求 60s 独立;连接 30s。关键细节:超时经 fetch 包装 setTimeout+clearTimeout 每请求,**非单一 AbortSignal.timeout()**(连接时建的单一信号会立即中止后续全部请求);GET(长命 SSE)排除在包装外。
- **重连指数退避**:MAX 5 次/初始 1s/最大 30s;循环取消先前每服务器定时器;配置变化时取消陈旧定时器(旧配置重连不能赢竞速)。
- **SDK onerror→onclose 桥接**:SDK 连接失败发 onerror 不发 onclose;客户端跟踪连续错误,≥3 终端错误后强制 close——注释解释为何必须调 client.close() 而非直接 onclose:只有 close 链拒绝挂起的 callTool promise。终端错误匹配器(ECONNRESET/ETIMEDOUT/EPIPE/EHOSTUNREACH/ECONNREFUSED/"Body Timeout Error"/"terminated"/SSE 串)。
- **记忆化连接+协调缓存失效**:connectToServer=memoize;会话过期时**同一块内**清 fetchTools/fetchResources/fetchCommands/skills/connectToServer 全部缓存。过期检测双信号:HTTP 404+JSON-RPC -32001(避免误报)。工具调用遇 McpSessionExpiredError 以新客户端重试一次。
- **工具描述截断**:MAX_MCP_DESCRIPTION_LENGTH 截断(OpenAPI 生成服务器观察到 15-60KB 端点文档)。
- **工具注解→Tool 接口语义**:readOnlyHint→isConcurrencySafe+isReadOnly;destructiveHint/openWorldHint 直映;_meta['anthropic/searchHint']+alwaysLoad 为 defer 加载采纳。
- **输出截断梯**:env>实验开关>默认 25000 token;**廉价启发先**(粗估超 cap 50% 才付真 token 计数);截断消息本身指示模型用服务端分页或向用户披露;超预算图片块重压缩而非丢弃。
- **Unicode 消毒**:递归剥 C0 控制(除 \t\n\r)+U+FFFD+NFC 归一响应中每串。
- **紧凑 schema 推断**:structuredContent 结果附 jq 友好类型签名 {title: string, items: [{id: number}]}(深度 2 前 10 键)非倾倒示例载荷。
- **引出管线**:先跑用户钩子(可程序化解决);未解决的排队为事件带 respond;abort→cancel;两相 URL 模式含完成通知 schema(服务器确认带外 auth 完成)。
- **需认证抑制缓存**:15min TTL 磁盘缓存防重复 OAuth 提示环。

### 4. Statusline 引擎
- **stdin 全契约**:session_id/transcript_path/cwd/permission_mode/model/workspace/version/output_style/cost/context_window(8 字段含缓存拆分)/exceeds_200k/rate_limits(5h+7d)+条件 vim/agent/remote/worktree 块。构建时每个可选段仅在非空时展开(...((rateLimits.five_hour||seven_day)&&{rate_limits}))。
- **重渲染纪律**:组件收 messagesRef(永非数组)+lastAssistantMessageId 作唯一重渲染触发;memo 包裹(注释量化收益"先前每会话 ~18 次无 prop 变化渲染");全部活值镜像进 ref 保持回调稳定。
- **300ms 防抖+在飞中止+变更门控**:scheduleUpdate 防抖;doUpdate 中止在飞调用;触发 effect 仅当 message-id/permission-mode/vim-mode/model 真变(对 previousStateRef)。昂贵派生值(200k 检查)仅在消息 id 变时重算。
- 执行与信任门控:默认 5s 超时;钩子禁用或工作区信任未受时整体跳过(RCE 顾虑:项目源设置执行 shell 命令);仅 exit-0 的 stdout 使用。信任阻断时低优先级通知("statusline skipped · restart to fix")——替代静默 undefined 让遥测看着健康而用户啥也没见。
- **缓存命中率药丸含 1h TTL 模型**:使用签名(input|creation|read)检测新 API 响应;任何签名变化重置 TTL 钟(建模真实提示缓存写);命中率=cache_read/(input+creation+read) 取整;状态按会话持久到 sha256 减半文件名(原始会话 id 永不上盘);最后 5 分钟 500ms 闪烁倒计时。

### 5. API 重试策略(本轮最深文件)
- 默认:maxRetries 10/基础延迟 500ms/抖动 25%/最大退避 32s。
- **仅前台 529 重试白名单**:QuerySource 允许集在过载时重试;后台源(标题/摘要/分类器)立即退避——"级联期间每次重试是 3-10× 网关放大,用户永远看不到这些失败"。**最便宜最高杠杆**。
- **认证类错误换新客户端**:401/OAuth 吊销 403/Bedrock/Vertex 凭证错/ECONNRESET/EPIPE 陈旧 keep-alive socket 后重建客户端(可选完全禁 keep-alive)。
- **max_tokens 溢出自修**:正则解析 400 消息取 inputTokens/contextLimit;设 retryContext.maxTokensOverride=max(3000, contextLimit-inputTokens-1000, thinkingBudget+1) 后重试(向后兼容保留)。
- **持续无人值守模式**(env 门控):429/529 无限重试,退避上限 5min,总等待上限 6h;尊 retry-after+统一重置头(睡到重置而非轮询);长睡分 30s 心跳产 {type:'system',subtype:'api_retry'} 到 stdout(宿主不标记会话空闲);for 计数器钳制永不终止。
- shouldRetry 决策树:尊 x-should-retry 头(除 429 订阅 vs 企业门控);重试 408/409/429/5xx/APIConnectionError;永不重试 mock 错误。

### 6. 工具结果持久化(替代截断)
- **三层预算**:每工具 maxResultSizeChars(被 DEFAULT 50000 钳)/硬 MAX_TOOL_RESULT_BYTES(100k token×4)/**每消息聚合 200000**(N 个并行工具各低于每工具 cap 仍可一轮产 400K)。超尺寸写 `<projectDir>/<sessionId>/tool-results/<toolUseId>.{json|txt}` 换 2000 字节预览。
- **替换指令文本严格**:要求顺序分块读直到"100% 内容已读";禁止越过截断警告继续;要求模型在摘要前明确陈述读了多少比例。

### 7. 系统提示缓存范围构造序
- 系统提示数组切分:署名头(永不缓存)→已知 CLI 前缀块→边界前静态(cacheScope 'global' 跨用户共享)→边界后动态(不缓存),SYSTEM_PROMPT_DYNAMIC_BOUNDARY 为组装时插入的字面标记块。MCP 工具在场时 global 降级为 'org'。映射 cache_control 块+注释"**勿再加缓存块否则 400**"(API 允许固定少量缓存标记)。

### 8. 斜杠命令注册分层
- 内建 COMMANDS 数组建于 memoize 化 thunk 内(命令构造时读配置,模块初始化时不可读);getCommands() 每次调用重跑可用/启用过滤器(认证变化立即生效)而昂贵加载保持缓存;会话中发现的动态 skill 按索引算术插在插件 skill 后内建前。缓存失效显式分层(skill 索引 memo 建于命令 memo 之上须单独清否则静默无操作)。重命令懒垫片:/insights 113KB 模块背后首调动态导入的 stub。

### 9. token/成本核算
- 按模型累计 input/output/cacheRead/cacheCreation/webSearchRequests/costUSD,同时喂显示格式器与标签化指标计数器+GOAL 模式预算借记(四类 token 全计入会话目标)。

## Top 8 采纳(排序)
1. **仅前台重试白名单**(按"人是否阻塞"分类每个 API 调用;后台过载永不重试——一个 Set+一个谓词杀级联放大)
2. **两截断启发**(廉价字符估算 50% cap 门再付精确 token 计数,应用于一切输出尺寸处)
3. **持久化到文件+强制重读协议**(大工具输出永不硬截断;写会话文件交回预览;指令强制完整顺序读+显式披露要求;含并行工具每消息聚合预算)
4. **系统提示缓存范围分层含边界标记**(提示按有序块组装+字面动态边界标记+每块缓存范围分配——直接把提示结构换缓存命中美元)
5. **Statusline 更新契约**(ref 持输入+单一 id 触发+memo+300ms 防抖+在飞中止+变更门控+版本化全类型 stdin schema 可选段条件展开)
6. **Markdown LRU+快路+流式边界推进**(三个复合技巧:跨重挂缓词法 token;无语法文本经一次 500 字符正则探测全跳;流式只重词法不稳定后缀而稳定前缀永久 memo)
7. **MCP 协调缓存失效+SDK 错误桥接**(连接死时同一块清连接 memo+全部派生缓存;连续错误计数桥 onerror 无 onclose 缺口强 close 使挂起调用真拒绝;每请求 setTimeout/clearTimeout 包装替代共享 AbortSignal.timeout)
8. **渲染时 schema 验证持久工具结果**(任何盘/转录加载的东西 outputSchema.safeParse 后再到解引用渲染器;廉价 null 退避胜过崩溃)
