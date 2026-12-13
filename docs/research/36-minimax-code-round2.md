# MiniMax Code 深读第二轮 — 未读 service 全景（v0.8.5）

> Date: 2026-12-11。续 `34-minimax-code-comparison.md`（已覆盖 compaction/PTC/skill-catalog/Bunny 入口）。
> 本轮覆盖第一轮明言未深读的区域：write-review / working-state / questionnaire+channel / llm-context-inspector / prompt-config+pin / background-bash / plugin-system / computer-use+browser-use / content-safety / agent-shell+sandbox / canvas+miniapp / turn-system。
> 方法：逐文件读 src，file:line 均出自实际阅读；每区给机制 → 我方对应面 → verdict。

---

## 1. write-review/ — 持久写入前的内容审核门

**机制**（`local-runtime-v2/src/service/write-review/`，~560 LOC）：
- 单端口 `WriteReviewPort.review(text, scene)`（contracts.ts:7-9），宿主把 ContentSafetyService 直接递进来。
- **fail-open 纪律**：传输故障/5xx/过期 token 一律 `allow-degraded`（gate.ts:102-120「outage 不得冻结账本」）；只有内容裁决才 block。
- **定位收窄**：审核方不给子串，gate 用二分探针自己收窄（`narrowBlockedSpan`，gate.ts:191-208，`maxProbes` 预算）；收窄失败仍拒写，只报范围。
- **deadline 语义**：`checkAll({until, onLateRefusal})` —— 调用方停止等待但已发出的审核继续跑完；迟到拒绝回调让调用方隐藏已写内容（gate.ts:210-244）。
- **拒绝文本零回流**：`WriteReviewBlockedError.hit` 用 `Object.defineProperty` 非 enumerable（contracts.ts:49-66），错误消息只给位置+长度、永不回显被拒字符（contracts.ts:74-84）——被拒内容不得经 log/HTTP/tool result 回到模型上下文。
- 并发上限 4（gate.ts:81），空文本短路放行。

** ours**：无对应面（我们没有内容安全后端）。最近亲缘是 `engine/src/services/taint.ts`（工具结果污染标记）与 `output-guard.ts`（stdout 背压），语义不同。

**Verdict: skip**（合规产品层）。但两条纪律值得记：①「**会被回放进每轮 prompt 的持久文本，必须在写入前审核，不能注入时审**」——这一条对任何"写库→每轮注入"的机制（我们的 memory）都成立；②拒绝消息永不回显原文。收益≈0（无后端）/成本：若抄全套≈600 LOC+外部依赖/不变量：无冲突。

## 2. working-state/ — Bunny 的 SQLite 账本（比第一轮深一层）

**机制**（`working-state.service.ts` 732 行 + entries/render/compactor-delta）：
- 双表：`bunny_working_state_entries` + `bunny_working_state_events`——**每次变更同事务追加 event**（:680-690），revision 由 events 推出；`operationId` 使 compactor 重放幂等（:53-59）。
- 生命周期：add/update(close)/close/confirm/supersede 链、`expiresAt` 到期 sweep（单定时器最近到期再武装，:693-717）、关闭条目连 note 保留 7 天。
- **delta 交付记账**：`renderDelta(delivered)` 只渲染「相对调用方已交付基线」的变化（:312-319）——调用方在 block 真正进历史后才记 delivered。
- compactor 写入带 3s 审核 deadline（`COMPACTOR_REVIEW_DEADLINE_MS`，:82）+ 迟到拒绝的**恢复语义**：隐藏已写条目、被 supersede 的旧条目**恢复 active**（:538-582）。
- session-clio：turn-submission 在**durable enqueue 时**做 QA 记录（`admitQuery`，turn-submission.service.ts:57-69 注释：过期/取消的项永不 dispatch，晚了就没人知道用户问过）。

** ours**：`engine/src/services/longterm-memory.ts`（memory_save/search/forget + boot 召回注入 + 会话终了确定性沉淀）+ M49 memory。我们缺：交付基线 delta（我们的注入是整块渲染）、事件表审计、幂等 compactor 写入。

**Verdict: adopt-now（一条）**：memory 注入引入「delivered 基线 delta」——只注入自模型上次真正见过之后的变化。收益：长会话每轮省重复注入 token（估计 200-800 tok/轮 × 轮数）；成本 ~100-150 LOC，只触 engine 注入点，不触 loop/协议；与 M24 完全同向（注入块本身就是尾部追加语义）。supersede-不-删 与我们 append-only 同族，无需引入。

## 3. questionnaire/ + channel-system/ — IM 用户交互机器

**机制**：channel-system 定义 IM 渠道回合的 typing/final-reply 交付端口与 provenance（contracts.ts:1-96）；questionnaire 只做**回信目标匹配**——platform/client/chatId/threadId 归一化比较，且同一规则在进程内与 SQL（`ORIGIN_CHANNEL_TARGET_MATCH_SQL`）各实现一份、注释明言两处不得分歧（channel-origin.ts:20-33）。产品面：飞书/微信 bot 的问答回路。

** ours**：`packages/slack` + `engine/src/driver/ask-user-park.ts`（web 车道问答停泊）。无 IM 问卷回路。

**Verdict: skip**（产品层噪声，harness 价值≈0）。唯一可记：同一匹配规则双实现（内存+SQL）必须显式互相锚定——我们 JSONL 查询若有第二实现时适用。

## 4. llm-context-inspector/ — 上下文可观测性（本轮他们最强的一块）

**机制**（`llm-context-inspector/`，~2.4k LOC）：
- 捕获**原始 provider 请求/响应体**落盘（history-store 750 行），opt-in + `captureEpoch`（重开捕获即新纪元）；`provider-response-reassembler.ts`（620 行）从流事件重组响应。
- **`prefix-comparator.ts` 是精华**：对相邻两次成功调用做结构化前缀分类——`EPOCH_START`（原因枚举：PROVIDER_CHANGED/MODEL_CHANGED/API_CHANGED/CAPTURE_RESUMED/**CACHE_POLICY_CHANGED**，:69-91）| `IDENTICAL` | `APPEND_ONLY` | `DIVERGED`（附 **RFC 6901 JSON Pointer 指到第一处差异**，:211-213）| `NOT_COMPARABLE`（body 缺失时诚实拒绝猜测，:81-83）。
- 细节纪律：**stable 段（tools/system）先于 messages 比较**——「过期的工具定义使整个前缀作废，必须排在任何消息差异之前」（:47-51 注释 + :166-174）；`cache_control` 从内容比较中剔除、另做**位置无关的多重集指纹**（移动尾断点不算策略变化，:276-298）；对象键排序遍历保证指针与序列化顺序无关（:223-242）；序列缩短（压缩/回退）判 DIVERGED 而非 IDENTICAL（:203-207）。
- 服务面：revision 缓存轮询（`readOverview(knownRevision)`）、按调用读全文、记录 compaction 完成事件。

** ours**：`core/src/tools/ctx-inspect.ts`（M52：token 占用分解，**模型视角**）+ `engine/src/services/cache-report.ts`（P0-1：基于 usage 数字的浪费归因，pi 移植）+ `cold-cache.ts`（事前预测）。我们**没有**字节级捕获与首差异指针——我们的归因从 usage 数字推断，他们的从请求字节断言。我们的不变量测试有 canonical serializer 前缀断言，但那是 CI，不是运行时现场工具。

**他们确实比我们强的点**：现场（用户机器上）把「这轮为什么没命中缓存」定位到 `/tools/3/description` 这个精度。我们只能归因到 cause 类别。
**Verdict: adopt-now**。收益：把 M24 从「CI 断言 + 事后数字归因」升级为「现场字节归因」，直接服务国产推理模型前缀缓存这一核心卖点；成本：**便宜**——我们有 canonical serializer，只需 (a) debug 开关下把每次 ModelInput 的规范字节落盘（~80 LOC，providers 层缝），(b) 移植 prefix-comparator 的分类器（~250 LOC，纯函数，无 loop 触碰）。UI 可先做成 `/ctx-diff` 斜杠命令而非面板。与不变量：纯观察，零字节改写。

## 5. prompt-config/ + pin/ — 纯产品层

prompt-config 只是内置 prompt 资产目录解析（env 覆盖 + 候选目录探测，managed-desktop-prompts.ts:5-27）+ 只读上下文契约；pin 是 UI 固定项（agent/session/project）的顺序偏好存储，串行写道（pin/service.ts:24-27）。**Verdict: skip**，无 harness 价值。

## 6. background-bash/ — 与我们的 detach 对比

**机制**（executor.ts，113 行）：不是"转后台"，而是**为 cron/后台任务预声明的执行器**——复用 pi 的 `createBashTool`，关键是**与前台同一 env 清洗 spawn hook**（:29-33 注释：「后台路径不得成为绕过边界剥离的侧门」）+ 同一权限执行计划 + head_tail 预览 + 增量 decoder 回调 + 计时明细。

** ours**：`core/src/loop/detach.ts` + `engine/src/driver/detach-lane.ts`——**运行中**工具调用转后台（typed 裁决、收集登记、轮尾经 steering 车道注入、stopAll 一并停），语义更强（他们没有 mid-flight detach）。env 清洗我们 shell 工具本身不做了（单进程 spawn）。

**Verdict: skip**（我们对位面更强）。可记一条：任何"第二条执行路径"必须显式继承第一条的 env/权限清洗——我们未来加 cron 执行器时适用。

## 7. plugin-system/ — 生命周期 vs 我们的 cc-plugins

**机制**（plugin-system.ts 1233 行 + `harness/src/agent-host/assembly/turn-capability-lifecycle.ts` 312 行）：
- **Turn 作用域能力租约**（核心）：`AgentHostTurnCapabilityLifecycle.acquire()` 在**无 await 的 JS 临界区**内捕获不可变 `AgentHostTurnCapabilityView`（plugins/skills/runtimeTools/hooks/agents），在飞 Turn 持旧代视图，新代经 `tryPublish` 门**在 Turn 之间原子发布**（turn-capability-lifecycle.ts:216-295）；release 时引用计数归零才 `onHostIdle`。
- 快照构建带**能力名预留**（skillNames/mcpServerNames/toolNames 冲突，contracts.ts:52-56）+ revision 编号；official 插件 reconcile 带退避恢复；本地目录 watcher 外部变更即时重发布。
- **preview 档**：会话作用域预览，`inheritAllow:false`——只有本会话授的 allow 适用于它（turn-capability-lifecycle.ts:118-137 `ActivationIdentity` = pluginId+tier+source+**artifactDigest**，权限规则按激活身份匹配）。
- 插件可贡献：skills、MCP servers（含 OAuth）、miniapp、**插件子 agent**（minimax 与 claude 两种 frontmatter 格式兼容）、host bindings（browser/computer 能力）。
- 他们的插件是**可执行程序**（miniapp 是带 MCP 端点的 Node 进程）；我们的插件是**纯配置包**（`engine/src/services/plugins.ts:11-19`「Nothing is executed here」，技能/命令/MCP/hooks/agents 只读映射到既有机制）。

**对比**：我们已有 install/update/marketplace（`marketplace.ts`）。他们多出的三件：①turn 租约（热切换一致性+前缀稳定）；②名字预留/冲突消解；③digest 激活身份 + preview 档权限。我们多出的：插件零代码执行的安全姿态（有意分歧，更硬）。
**Verdict: adopt-now（①的模式）/ adopt-later（②③）**。①收益：当我们支持 watch.ts 热重载或运行中装插件时，工具表 mid-run 突变 = 前缀断裂 + 权限错配，租约语义一行不变量解决；成本：~120 LOC 在 engine 装配层（run 开始时冻结 Tool[] 引用——我们大概率已经事实如此，缺的是**写成契约**）；不触 loop。

## 8. computer-use/ + browser-use/ — 架构缝

**computer-use**：`local-runtime-v2/.../computer-use/index.ts` 是**空壳**（COMPUTER_USE_TOOL_NAMES=[]，guard 全 no-op）；真策略在 `harness/src/agent-host/preparation/computer-use-grant-policy.ts:12-48`：**授权=用户在一条消息里当场决定**——桌面路径（本地客户端直发消息）或 IM 路径（@computer-use 提及只表意图，**授权来自 runtime 用可信 channelContext 验证发送者是 bot 注册创建者**，绝不信消息文本）；cron/webhook/后台/子 agent **永不继承**（`subAgentsInheritParentSelection:false`）。
**browser-use**：官方 browser-use 插件经 host binding 挂载（contracts.ts:9-20）；skill 排他钩子——浏览器 skill 必须独占一个 assistant step，违规触发带 prompt 的 retry（policy.ts:23-42）；turn 结束释放 tab 租约；只读动作分类表（policy.ts:74-81）；**run_code = QuickJS in Node Worker**：op 预算、64MB guest 堆、deadline、程序间 state 携带（state-store）、失败四分类 browser/guest/timeout/memory 带 行列号（program-executor.ts:23-42, worker-protocol.ts:10-33）；每轮注入 ambient 浏览器 tab 状态（contracts.ts:37-56）。

** ours**：`packages/browser`（ref 纪律九面工具 + browser_see 视觉 + 坐标闭环 + 密码门）与 `engine/src/computer`（八+二工具、settle 验证行、DPR 隐藏、坐标系闭环）。工具面我们**不弱反强**（诚实 ref 纪律、settle 四态、M24 声明）。他们强的：①**run_code 程序化浏览器车道**——模型写 JS 批量 DOM 操作、程序内循环、state 跨程序携带，浏览器任务的 token 效率差距与 PTC 同理（第一轮 §2.1 已记 child 全文 vs 模型截断层差）；②grant 形式化（消息级授权、无继承）。
**Verdict**: ① adopt-later（大件：QuickJS worker + op 协议 ≈1.5-2k LOC，但可复用 run-script 的 file-RPC 权限回环思想，浏览器包独立于 core 不炸别处）；② skip（我们无 IM 面；桌面面我们权限层 DEFAULT_ASK_TOOLS 已等价）。

## 9. content-safety/ — 审核什么、在哪拦

**机制**：场景枚举（`packages/shared/src/local-runtime-safety.ts:13-48`）：MessageOutput/StreamChunk/**ThinkingContent**/ConfigField/UserInput + Bunny 每字段场景（账本文本、space context、条目名/目标、派单、总结、取消理由、报告、裁决）。checker **永不 reject**（始终 resolve SafetyCheckResult，transport/checker.ts:90-96）；auth 刷新重试带 loginEpoch 守卫（:98-120）；`guide_prompt` 是**只给模型的指令、永不投影到用户事件**（local-runtime-safety.ts:5）；`reviewBlocks = !pass && errorKind!=='api_error'`（fail-open，:52-53）。拦截点：流式输出、thinking、配置字段、用户输入、持久写入（经 §1 的 write-review）。

** ours**：无。最近的是 `voice-blacklist.ts`/`unicode-security.ts`（输入卫生）与 output-caps（截断）。
**Verdict: skip**（合规层）。可窃一件：`guide_prompt`——「审核/守卫返回模型私有指令且保证不进用户可见面」是一个通用输出导向缝，若我们未来做输出风格守卫可用。

## 10. agent-shell/ + sandbox/ — 沙箱模型对比

**agent-shell**（446 行）：Windows shell 家族探测/绑定（pwsh/windows-powershell/git-bash），会话持久快照（严格 schema 校验，shell-snapshot.ts），prompt 规则注入「宿主给什么 shell 用什么语法，别从平台猜 PowerShell」（shell-prompt.ts:1-16）；**命令失败永不换 shell**，只有绑定可执行文件消失才同族重绑。
**sandbox**（~2.2k LOC + backend/）：`LocalSandboxService` 状态机（disabled→initializing→ready→failed）、config 三段提交（prepare→persist→publish）、**代际退役**（in-flight 调用持旧代跑完，local-sandbox-service.ts:110-126 lease 结构）；`compileSandboxEffectivePolicy`（effective-policy.ts:26-88）：read_only / workspace_write / **delete_guard** / full_access 四档，符号路径根（workspace/git-dir/common-dir/session-temp/**trash**）——trash 目的地只为「删除可恢复」产品承诺打开（:10-21 注释）；**桌面版网络强制不设限**（:41-49 注释钉死零限制 IR）；`withReadOnlyFilesystem` 按调用收窄（:59-70）。macOS 后端是 SRT/Seatbelt（backend/srt-macos.ts）。

** ours**：JS lane `node --permission`（run-script.ts:21-27，fs/child_process 拒绝、**网络不挡**——他们桌面同样不挡，坦白度相同）；shell/computer 无 OS 沙箱，靠权限门+会话信任。**他们确实比我们强**：OS 级文件系统沙箱（尤其 delete_guard+trash 的「删除永远可恢复」语义）。
**Verdict: adopt-later**。收益：不可信工作区/开源同步场景的安全底线；成本：高——平台特定后端（macOS Seatbelt/Windows 需另造），≈2-3k LOC + 集成面广（shell/run-script/computer 全要过 lease）。与不变量：无冲突但触权限管线。诚实评级：我们短期用工作区信任门+`node --permission` 够用，此项排在浏览器程序车道之后。

## 11. canvas/ + miniapp/ — 产品层

canvas：每会话 2D 文档（文件节点+图像标注，changeSeq+mutation log+资产 sha256，local-canvas.service.ts 933 行）；miniapp：插件包内 Node 进程小应用（MCP 端点、host-connector 的 PONR 静默语义，contracts.ts:20-40）。**Verdict: skip**——纯产品面。miniapp 的「插件=带 MCP 面的进程」是我们**有意不取**的路线（配置包更安全）；其 quiesce/resume/commit 的关停协议写得好，若未来做长驻插件进程可回来抄。

## 12. turn-system/ — Turn 生命周期机器（对位我们的 loop 轮账）

**机制**（~5.6k LOC）：
- **队列 dispatcher**（queue.dispatcher.ts 755 行）：claim/release/**ack** 三段协议；崩溃恢复 `recoverClaims({claimedAtOrBeforeMs: processStartedAtMs})`（:104-147）——死进程持有的 claim 按时间戳回收；**恰好一次**：`userMessageId` + `clientRequestId` + 重投递时**收据别名**（`queue-delivery:<claimId>` 为主 id、原 id 为 alias，:671-683）；ack 失败重试一次再触发恢复（:566-588）。
- **yield 语义**：FIFO 头部可让位（自主 Goal 让排队用户工作先行），drain 局部单调 `yielded` 集保证一轮必终止、新 wake 重审全部（:252-287 + GOAL-05 注释）；分类/admission 两个 defer 点都过同一让位判定（:478-505）。
- 提交层（turn-submission.service.ts）：immediate vs queued；`sessionClio.admitQuery` 在 **durable enqueue 时**记录用户查询（:57-69）。
- 与 capability lifecycle（§7）组合：admission → acquire lease → 执行。

** ours**：`core/src/loop/loop.ts` 的 steering 队列（模型调用边界 drain、优先级通道、stream-preempt 流抢占）+ `core/src/scheduler.ts`（只在轮间发射、no-catch-up、确定性 jitter）+ detach-lane。我们是**单进程单用户**的轮账，他们是**多生产者（IM/cron/webhook/桌面）持久队列**。单用户语义下我们并不弱（stream-preempt 他们没有等价物）；多生产者持久性/崩溃恢复/恰好一次他们完胜。
**Verdict: adopt-later（两条语义）**：①admission 时 durable 记录用户查询（我们的 slack/cron 入口若只记 dispatch，中途取消即丢审计）；②FIFO yield 的「让位不重排、下轮重审」模式适用于我们 goal-runtime 与 import queue 的头阻塞。成本各 ~80-150 LOC；触 engine 入口层，不触 core loop。

---

## Top 5 我们该做的（按 收益/成本 排序）

| # | 机制 | 他们证据 | 我们现状 | 收益 | 成本 | Verdict |
|---|---|---|---|---|---|---|
| 1 | **字节级前缀差异器**（捕获 canonical ModelInput + EPOCH/DIVERGED 分类 + 首差异 JSON Pointer） | prefix-comparator.ts:65-213；stable-先于-messages、cache_control 剔除另指纹 | cache-report.ts 只有 usage 数字归因；ctx_inspect 只有占用 | 现场定位缓存断裂到字段级，直接支撑国产模型前缀缓存卖点；量化：每次不明 miss 从「cause 类别」变「/tools/3/description」 | ~350 LOC（providers 缝落盘 80 + 纯函数分类器 250），`/ctx-diff` 命令即可，零 UI | **adopt-now** |
| 2 | **memory 交付基线 delta 注入**（只注入模型未见过的变化） | working-state.service.ts:312-319（delivered 基线 + 进历史后才记账） | longterm-memory boot 召回每会话一次，会话内不重复；但注入块整块渲染 | 长会话每轮省重复注入（估 200-800 tok/轮）；机制上防「注入了但模型上一轮已见过」 | ~100-150 LOC，只触 engine 注入点 | **adopt-now** |
| 3 | **Turn 作用域能力租约契约化**（run 开始冻结 Tool[]/skills 快照，代际间原子切换） | turn-capability-lifecycle.ts:216-295（无 await 临界区捕获+tryPublish 门） | 事实近似如此但未成契约；watch/插件热更无保护 | 热重载/运行中装插件时不炸前缀不错配权限；一条不变量文档化 | ~120 LOC + 文档；大概率是把既有事实写成断言 | **adopt-now**（模式），later（preview 档/digest 激活） |
| 4 | **浏览器 run_code 程序车道**（QuickJS worker、op 预算、state 携带、child 全文） | program-executor.ts:23-42；第一轮 §2.1 已记分层截断 | browser 九面工具逐动作往返；run-script 有 file-RPC 回环可借 | 浏览器任务 token 效率同 PTC 逻辑：批量 DOM 操作免 N 轮往返 | ≈1.5-2k LOC，限 browser 包内，炸不到 core | **adopt-later** |
| 5 | **多生产者入队语义**（admission 时 durable 查询记录 + FIFO yield 让位） | turn-submission.service.ts:57-69；queue.dispatcher.ts:252-287 | slack/cron 走 steering 优先通道，无 admission 审计、无让位 | 我们 IM/cron 面扩大后的丢审计/头阻塞免疫 | 各 ~80-150 LOC，engine 入口层 | **adopt-later** |

**诚实结论（他们比我们强的地方）**：①上下文可观测性（字节级 vs 数字级）；②OS 沙箱（delete_guard+trash vs node --permission 仅 JS lane）；③多生产者 Turn 队列的崩溃恢复/恰好一次；④浏览器/PTC 的 child-全文分层。其中 ①对我们是便宜且直击卖点的大头，②④是大件应排期，③在我们单用户核心场景暂不痛。产品层（canvas/miniapp/pin/channel/questionnaire/合规审核）确认无 harness 价值，不取。
