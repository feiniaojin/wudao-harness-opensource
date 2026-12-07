# claude-code-sourcemap feature inventory（波次 5, 2026-08-28）

Source: `/Users/qinyujie/xdev/github/wudao-harness-project/claude-code-sourcemap`（read-only）—— 真·Claude Code v2.1.88 还原源码，`restored-src/src` 1903 文件 / 33M。与 CCB（`claude-code/`，复刻+扩展）互补：CCB inventory 覆盖的是复刻面；本盘是真源独有的机制。架构级 DNA（5 层权限、fail-closed 工具、JSONL、缓存不变量）已在调研文档 01-03 深挖过，本盘聚焦**机制级 delta**。

方法：2 个只读 Explore（核心运行时 + 特性面）带全量"已覆盖清单"过滤器，只报增量、要求 file:line 证据、负结果有效。已剔除复刻重叠项（buildTool fail-closed = wudao M2 已有；fork 冻结父 prompt 字节 = DNA §3.3 已有）。

## 目录解码（特性面）

- **buddy/** — 愚人节伴侣宠物（确定性 PRNG 出	sprite/属性，4/1-4/7 窗口）。无移植价值。
- **coordinator/** — 协调者模式：系统提示 + 用户上下文构建器，把主 agent 变成 Agent/SendMessage/TaskStop 工人的异步编排器。
- **memdir/** — 自动记忆文件库：MEMORY.md 索引 + frontmatter 类型化主题文件 + 查询时召回选择器 + 新鲜度注记 + 团队作用域同步变体。
- **moreright/** — 外部构建 stub（内部 REPL 钩子），无内容。
- **remote/** — "claude assistant" 客户端：WS 订阅 + HTTP 发送到云端会话，权限/中断控制面。
- **bridge/** — Remote Control：本地 REPL 由 claude.ai/desktop 驱动（工作轮询、JWT/可信设备认证、会话接入 WS、崩溃恢复指针）。
- **native-ts/** — Rust/NAPI 模块的纯 TS 替身：color-diff（highlight.js）、file-index（fzf 风格模糊搜索）、yoga-layout（flexbox 引擎）。

## 高价值机制（delta,按移植价值排序）

### 1. 流中投机工具执行 — HIGH
`src/query.ts:561-568,838-862,1012-1023`; `src/services/tools/StreamingToolExecutor.ts:40-151,412-490`
tool_use 块**一流完就交给执行器**（每块 addTool，结果在流循环内 getCompletedResults 排空）——工具在模型还在生成时就开始跑。并发策略：并发安全工具彼此并行；非并发工具独占且充当顺序栅栏（getCompletedResults 停在第一个执行中的非并发安全工具，保证结果按到达序产出）。流结束后 getRemainingResults 等余量。对先吐长思考再吐工具调用的推理模型，把大部分工具延迟藏进生成时间。

### 2. rewind：逐消息文件检查点 + 会话/代码还原 — HIGH
`src/utils/fileHistory.ts:47-66,83-260,748-798`; UI `src/components/MessageSelector.tsx:35-140`
每次编辑前 fileHistoryTrackEdit（3 阶段提交防竞态）；快照复用 mtime 比较只重拷变更文件（MAX_SNAPSHOTS=100）；快照持久进 session 文件（rewind 活过 resume）。UI：选任意历史 user 消息 → 还原「代码+会话 / 仅会话 / 仅代码」+「从此处摘要」（任意中点部分压缩，可带自由文本反馈与方向）。对会做坏编辑的 agent 是最大的安全网。

### 3. /btw：缓存共享旁问 — HIGH
`src/utils/sideQuestion.ts:46-80`; `src/utils/forkedAgent.ts:43-79`
旁问包在"轻量分身、无工具、一次回答、不打断主 agent"的信封里；CacheSafeParams（system prompt、上下文、工具、模型、父消息前缀字节全同）让分身**命中父会话的前缀缓存**（文档甚至记录了 maxOutputTokens→思考预算钳制会静默破坏缓存键的坑）；每轮结束 saveCacheSafeParams 兜底轮后分叉。回答进模态、永不进主史。DeepSeek/GLM 自动上下文缓存下近乎免费。

### 4. Ink 屏缓冲渲染器（非原版 Ink）— HIGH（M10+ TUI 大件）
`src/ink/screen.ts:18-62`（cell 网格 + CharPool/StylePool/HyperlinkPool 整数 id diff）; `src/ink/log-update.ts:1-60`（cell 级 diff 出最小 ANSI + CSI 滚动区）; `src/ink/selection.ts`（鼠标选择/多击/拖拽滚动）; `src/components/ScrollBox.tsx`（粘性滚动）; `src/hooks/useVirtualScroll.ts:11-56`（量化 scrollTop 的转录虚拟化 + 滑步挂载）; `src/components/OffscreenFreeze.tsx`（滚出视口的 spinner 冻结缓存）; `src/ink/terminal-querier.ts`（DA1 哨兵无超时探测终端能力）; `src/ink/parse-keypress.ts`（kitty CSI-u 与终端回显区分）。cell 网格 + diff 思路可直通 web 渲染器。

### 5. memdir 查询时召回：清单 + LLM 选择器 + 新鲜度 — HIGH
`src/memdir/findRelevantMemories.ts:39-75`（30 行 frontmatter 扫描、mtime 排序、cap 200，一行一文件的清单交给廉价旁查询，JSON-schema 输出 ≤5 选，幻觉文件名对有效集过滤；alreadySurfaced **在调用前**过滤省 5 槽预算；最近用过的工具传入让选择器跳过该工具的用法文档记忆但保留 gotchas）; `src/memdir/memoryAge.ts:33-53`（>1 天的记忆带"点时观察,断言前验证"注记——模型读"47 天前"不读 ISO 时间戳,陈旧 file:line 引用听起来更权威）; `src/memdir/memdir.ts:57-103`（MEMORY.md 索引 200 行 AND 25KB 双 cap）; `:116-147`（harness 预建记忆目录 + "已存在,直接写"提示,省 ls/mkdir 轮）。dream-time 已覆盖写侧,这是读侧。

### 6. 远程控制面协议（web UI → 本地 agent）— HIGH（wudao web 已有自有协议,取细节）
`src/remote/SessionsWebSocket.ts`（订阅制 WS、header 认证、30s ping、close-code 分类学：4003 永久不重连 / 4001 "session not found" 在压缩期间是**瞬态**、3 次预算线性退避 / 未知消息类型**转发而非白名单**——后端升级不破老客户端）; `src/remote/RemoteSessionManager.ts:154-297`（权限=control_request{can_use_tool}、可取消 pending prompt、中断=control_request{interrupt}、viewerOnly 关中断/重连超时）; `src/remote/remotePermissionBridge.ts:12-78`（本地 UI 为无定义工具合成 AssistantMessage+通用 Tool stub 渲染权限提示）。

### 7. 输出上限恢复梯 — HIGH（今晚移植,013）
`src/query.ts:164,175-179,1188-1256`; `src/utils/context.ts:25`（ESCALATED_MAX_TOKENS=64k）
截断时：tier 1 同请求以 64k 输出上限重试（每轮一次,`maxOutputTokensOverride===undefined` 守卫,无 meta 消息）; tier 2 注入 isMeta user 消息「输出上限到了。直接续——不道歉不复述,从中断点接,剩余工作拆小块」最多 3 次;恢复耗尽才暴露错误。与 wudao M70（length+tool_calls 全部 fail）互补——那是工具半吐守卫,这是纯文本截断恢复。

### 8. 中途模型回退卫生 — MEDIUM-HIGH
`src/query.ts:709-741,893-951`; stripSignatureBlocks `query.ts:928`
流中切回退模型：部分 assistant 立墓碑（部分思考块的签名回放会 400）、为悬空 tool_use id 发合成 tool_result、丢弃并重建流式执行器、重试前剥历史签名块（签名绑定模型）。GLM↔DeepSeek 回退链需要。wudao 侧签名剥除不适用（目标模型无思考签名）,墓碑+合成 tool_result+执行器重建适用。

### 9. 逐轮输出 token 预算 + 自动续 + 边际递减停 — MEDIUM-HIGH
`src/query/tokenBudget.ts:45-93`; `src/query.ts:1308-1355`; nudge `src/utils/tokenBudget.ts:66-73`
提交时快照逐轮输出目标;模型在预算 90% 前停 → isMeta nudge「停在 X%,继续干,别总结」;连续 3 次续写每次增量 <500 token 判边际递减停。每轮附 output_token_usage（turn/session/budget）让模型看见自己的燃烧率。

### 10. 变动工具生态的 delta 公告附件 — MEDIUM-HIGH
`src/utils/mcpInstructionsDelta.ts:55-110`; 接线 `src/utils/attachments.ts:851-863`; 同族 `src/utils/toolSearch.ts:639-659`
MCP 服务器指令不进 system prompt（每次重连都破前缀缓存）,而是**恰好一次**以 mcp_instructions_delta 附件公告;"已公告"集靠回放历史 delta 附件重建——活过 resume 和压缩,按服务器**名** diff（指令每连接不可变）。agent 清单/延迟工具清单同款。可变工具面前缀缓存稳定的惯用法。

### 11. 流中恢复型错误的消费者契约：扣住不发 — MEDIUM-HIGH
`src/query.ts:799-825,1062-1183`
可恢复 API 错误（prompt-too-long/max-output-tokens/media-size）进 assistantMessages 但**不 yield**给消费者,直到恢复成败已知——SDK 消费者见 error 字段即终止,早 yield 会孤儿化仍在跑的恢复循环。含 hoisted-gate 规则:扣住检查与恢复检查读同一 flag 快照（feature flag 流中翻转会吃掉消息）。tier-1 同请求重试的架构前提。

### 12. USD 预算双层：硬引擎帽 + 模型可见软附件 — MEDIUM
`src/QueryEngine.ts:971-1002`（硬中止 error_max_budget_usd）; `src/utils/attachments.ts:3846-3860`（budget_usd 附件逐轮报 used/total/remaining）。成本态经项目配置快照活过 /resume（`src/cost-tracker.ts:87-137`）。

### 13. 统一优先级命令队列 + agent 作用域轮中排空 + 日志化 — MEDIUM
`src/utils/messageQueueManager.ts:49-56,128-193,525-532`; 排空 `src/query.ts:1547-1643`; `src/utils/sessionStorage.ts:1216-1219`
进程全局一条队列：user prompts、任务通知、孤儿权限,now/next/later 优先级（任务通知默认 later,user 永不被饿）。轮中只排空 next 以上为附件（Sleep 工具调用门控 later 冲刷）,按 agentId 作用域。每次 enqueue/dequeue/remove 都记 queue-operation 转录条目——kill-中途 resume 才能正确过滤。

### 14. 停止钩子重试环的死亡螺旋守卫 — MEDIUM
`src/query.ts:1258-1306`; API 错误跳钩 `1170-1175`
两条守卫：最后一条消息是 API 错误时完全跳过停止钩子（error→hook block→retry→error 环,行内文档记载）; hasAttemptedReactiveCompact 在停止钩子转移中**刻意保留**——注释记录了重置它引发的真实死循环（compact→too long→error→hook→compact→…「烧掉几千次 API 调用」）。

### 15. 后台 agent 运行时扣住终态结果（headless）— MEDIUM
`src/cli/print.ts:2222-2236,2368-2423`
-p/SDK 模式 result 消息是会话终结符;轮末仍有后台任务时扣住 result,do-while 100ms 轮询到任务完（它们的通知重入队被排空）才发。显式排除长命 teammates（等它们永远循环,gh-30008）。

### 16. 轮末缓存安全参数快照供即席旁查询 — MEDIUM
`src/query/stopHooks.ts:92-98`; 消费方 `/btw`、SDK side_question、print.ts:2286
每轮结束持久缓存安全快照（system prompt+消息尾）,带外特性用它分叉**共享主会话前缀缓存**的子 agent 而非冷启。auto-title 是它的一个硬编码实例;wudao 可把它一般化。

### 17. 键位层 — MEDIUM
`src/keybindings/`：18 命名上下文作用域绑定、和弦（ctrl+k ctrl+s）+ 修饰键别名规整、5 类警告校验+建议、保留键三表（不可重绑/终端拦截/macOS-OS）、chokidar 热重载 500ms 文件稳定等待、生成文档化模板文件。

### 18. 信任门控 env 应用 + CLAUDE.md 外部包含审批 — MEDIUM
`src/interactiveHelpers.tsx:131-184`（工作区信任对话交互模式恒显;配置文件的危險 env **信任接受后**才应用;bypass 模式信任 env;信任后重初始化 telemetry——不可信目录不能毒化 auth 头）; `src/utils/claudemd.ts:1404-1431`（CLAUDE.md include 原始 cwd 之外的文件 → 一次性审批对话——配置层的提示注入防御）。

### 19. native-ts 纯 TS 端口 — MEDIUM
`src/native-ts/file-index/index.ts:20-52`（fzf/nucleo 风格评分:boundary/camel/consecutive 加权、按**时间**（~4ms）非数量分块异步建索引、建期间前缀可搜）; `src/native-ts/yoga-layout/index.ts`（flexbox 子集含 wrap/align-content/baseline/display:contents,零原生模块——终端与 web/desktop 同一份布局代码）; `src/native-ts/color-diff/index.ts`（highlight.js 懒加载,顶层 import 代价 ~50MB 堆+100-200ms）。

### 20. 其余（一行一件）
- **coordinator 编排手册**（`coordinator/coordinatorMode.ts:111-369`）:工人结果以 user 角 task-notification XML 递送;继续 vs 再开的**上下文重叠**决策表（验证者拿全新工人=新鲜眼,错误路线重试拿全新工人=防锚定）;反模式清单。prompt 层,可直接学。
- **bridge 传输细节**（MED 群）:flushGate（历史大 POST 期间活消息排队后排空,防服务端交错）; bridgePointer（同内容重写滚动 TTL 4h,崩溃长会话可恢复）; capacityWake（外环中止+容量释放信号合并）; inboundAttachments（web 上传带外、uuid 前缀防撞、@引用贴**最后一个文本块**）; isEligibleBridgeMessage（只有 user/assistant 轮+本地命令系统事件上行）; pollConfig 全有或全无校验。
- **输入框机制**（MED-LOW）:>10k 粘贴塌缩为首尾 500 字+引用号,侧表存全文提交时再展开; ctrl+s 轮中存稿; `!` 前缀走 bash。
- **显示专用输入增补**（`Tool.ts:475-481` + `query.ts:742-787`）:工具可给观察者副本加派生字段,API 字节不动;副本只在**新增**字段时发（覆盖会破回放夹具）。
- **引用型错误日志水位**（`QueryEngine.ts:665-669`）:环形缓冲 shift 滑动下用对象引用+lastIndexOf 代替索引。
- **空响应成功豁免**（`queryHelpers.ts:56-94`）:通知排空轮的 end_turn 零内容块判成功。
- **首 API 调用前先持久 user 消息**（`QueryEngine.ts:436-463`）:进程死于响应前转录也可恢复;assistant 写 fire-and-forget,user/system 写 await。
- **团队记忆加固**（`memdir/teamMemPaths.ts:19-60`）:同步键对 null 字节、URL 编码穿越、NFKC 全宽规整、反斜杠、绝对路径消毒——威胁模型是恶意仓库毒化共享记忆库。
- **延迟预取**（`main.tsx:388-411`）:首绘后"用户打字窗口"里暖初始化;--bare/脚本模式跳过。
- 低值群:闲置回归对话、全局 ripgrep 覆盖层、输出样式 markdown、项目 onboarding 清单（seen-cap 4）、statusline 子代理、thinkback 年度回顾、buddy 宠物。

## 明确不移植
- `moreright/`（stub）、`buddy/`（愚人节彩蛋）、`screens/` 遗留壳。
- 反泄漏 CACHE_BREAKER 注入（`context.ts:25-34`,ant 内部缓存测试用）——wudao 已有 008 取证归因。

## 与 CCB 复刻的覆盖对齐备注
CCB inventory 已覆盖且本盘确认同源的:workflow journal/sha256、eviction ladder、snip projection、TF-IDF 延迟工具、目标转向、取证、权限分类器、流适配器。CCB 未镜像或失真的真源独有:上表 1-20 全部。波次 5 结论:**真源确实持有 CCB 拿不到的机制级 delta,最高优先是流中工具执行、rewind、/btw、输出上限梯、memdir 读侧召回**。
