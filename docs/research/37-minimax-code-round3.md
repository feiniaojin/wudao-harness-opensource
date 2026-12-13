# MiniMax Code 深读第三轮 — harness 包 CORE（agent-host / context-usage / compute / application 层 / ACP）

> 范围：`packages/harness/src/`（除 compaction，第一轮已读）、`local-runtime-v2/src/application/`、`tui/src/acp/`、`code-acp/` + `code-sdk/`。
> 方法同前两轮：机制描述（file:line）→ OURS → verdict。 ours = wudao-harness packages/{core,engine,cli,providers}。

---

## 1. agent-host/ — Turn 机器全貌

入口 `local-agent-host.ts:1-50`：Host 只管生命周期；一个 Turn 的接受 = `captureAcceptedTurnLease`（`accepted-lease.ts:70-105`）——租约携带 `{sessionId, turnId, leaseId, acceptedSequence, acceptedAtMs, signal, busyReason}`，全字段 fail-closed 校验（sequence 必须有限正整数；signal 用 `Reflect.get(AbortSignal.prototype,'aborted')` 的原生 getter 验真，`accepted-lease.ts:38-53`，防伪造 signal 对象）。`xml-attribute.ts:1-15` 只是 harness 写入模型输入的 XML 属性转义（`& " < >`）单原语——名字怪，内容小，可 skip。

**OURS**：`packages/core/src/session/lease.ts:1-45` 有跨进程 run lease（exclusive-create + 死持有者 steal），但那是「哪个 OS 进程拥有会话」；他们的 accepted-lease 是「哪一个 Turn 拥有这次执行」——turnId+sequence 级。我们 loop 内没有等价物（我们的 run-gate 在进程粒度就够了，单用户本地场景）。

### 1.1 语义身份与事件交付（本轮最硬的一块）

- `history/semantic-identity.ts:22-70`：`captureSemanticSnapshot(value)` 把 callback 拥有的 history/event 数据**深分离**（structuredClone + 逐节点 freeze，或采纳本模块已冻结的纯数据子树），配流式 sha256 fingerprint（`IncrementalSha256`，内存不随 payload 增长）+ `replayFingerprint`（进程内重放身份，永不持久化）。效果：回调方拿不回引用、事后突变无法穿透到已提交身份。
- `events/semantic-replay-registry.ts:45-60`：进程内重放登记表——settled 条目按计数（4096）与字节（64MB）双上限 LRU 驱逐；in-flight 永不驱逐；重结果被释放后留 **fingerprint 墓碑**：精确重试 fail-closed（`SemanticReplayResultUnavailableError`），绝不重复一次 durable 副作用。
- `events/required-agent-event-delivery.ts:63-110`：四个必达 projector（session/messages/stream/turnFacts）+ best-effort observer（观察失败隔离）。事件按 (identity, fingerprint) 去重投递，同身份不同指纹 = `AgentEventIdentityConflictError` 整 Turn 失败。
- `events/turn-commit-pipeline.ts:86-110`：`TurnCommitPipeline` 拥有单 Turn 的有序 event/history 处理与权威 terminal 暂存；`history/committed-history-writer.ts:36-90` 把 history 提交做成**操作**（operationId + 段计划乐观并发：`SegmentPlanRefusedError`——段或其覆盖前缀在计划之后变了就拒写）。

**OURS**：事件面是 core 的 trace/projection + slack 的 `delivery-ledger.ts`（外发去重），但 harness 内部「事件→投影」没有 exactly-once 语义身份机。我们的 append-only JSONL + UUID/parentUuid 是链式校验（`session/validate.ts`），无操作级重放/冲突类。
**Verdict: adopt-later**。收益：多前端（web/slack/ACP 同时订一个会话）时投影不重不漏、崩溃后重放安全；成本高（语义指纹 + 双上限登记表 + projector 分层 ≈600-800 LOC，且要先有「事件是账本」的架构前提）。单用户本地形态下暂无此压力。可先抄一条廉价纪律：**durable 副作用完成后留 fail-closed 墓碑**（而非允许重放）——我们 slack delivery-ledger 已同族，写进不变量文档即可。

### 1.2 turn-yield/ — 可恢复的运行让位（我们没有的第三态）

`turn-yield/turn-yield-control.ts:11-30`：`TurnYieldLimits{approvalHoldMs, userInputHoldMs, yieldGraceMs}`——一次审批/一次同步用户提问各自最多等多久；到点 `HoldExpiredError` → 运行以 `TurnYieldStop(yieldReason, resumeFrom)` 停在**可恢复边界**（`resumeFrom: 'tail' | 'pending-tool-calls'`），会话让出（别的 Turn 可进），回来后 continuation 续跑。配套：
- `turn-yield/history-fence.ts:9-45`：停止后已流出的输出**不进 committed history**——只有 history 已持有 toolCallId 的普通 `messageDelta` 工具结果可过（tail 停全过；pending-tool-calls 停只过成功项，被打断的调用 resume 时重跑）；assistant Display id 一律不过。
- `history/continuation-history.ts` + `canonical-user-input.ts` 的 `CONTINUATION_FIELDS{resumeFrom, interruptedToolCalls, fromCompactionSummary}`（`canonical-user-input.ts:113-117`）：续跑三种入口的规范化。
- `turn-yield/continuation-hint.ts:9-18`：committed 历史读出可否续（校验失败 = unavailable，fail-closed）。

**OURS**：`engine/src/driver/ask-user-park.ts:1-20` 把 ask_user 停泊成状态帧 pendingAskUser（120s 超时赛跑，run 从未中断）；权限审批同样 park。即我们的「等用户」是**工具粒度停泊**，run 一直持有会话；他们的是**Turn 粒度让位**，等不到就整体让出、可恢复。
**Verdict: adopt-later**。收益：channel/多生产者面（审批挂 2 小时不能冻住整个会话队列）；成本中（fence + resumeFrom 两态 ≈300-400 LOC，触 loop 终态机）。单用户 TUI 场景 park 已够；等我们 IM/cron 面做大时这是必修课，先记档。

### 1.3 用户转向：流中抢占 + 出口边界规则

`execution/user-steering-preemption.ts:36-70`：Bunny 主会话内，用户在生成中打字 → **取消在飞的 provider 调用并带新消息重发**（工具永不打断；机器 steering（task report/cron/peer）永不抢占；子会话不参战）。失败兜底 = steering 留队列 + 立即回执（`USER_STEERING_QUEUED_CODE`，`user-steering-preemption.ts:13-15`）。`execution/user-input-control.ts:105-118`：**出口边界规则**——`boundary==='exit'` 时用户 steering 不再注入当前 Turn（「用户转向绝不延长已完成的回答」），保持未消费、由收口后的空 poll 重排为全新查询；非用户生产者照常注入。还有隐藏 `<wake reasons="user"/>` 行与 recall pointers（spec 15.7，指回更早的用户原话）。
`events/turn-side-event-router.ts:11-32`：Turn 侧事件（抢占回执等）必须与安全 writer 共享 runtime-sequence 计数器——否则被送审缓冲的旧序号事件之后才投递，序号倒挂直接整 Turn 失败。

**OURS**：`core/src/loop/stream-preempt.ts:1-60` 已有同核机制（124b 项 1：per-attempt signal、AbortError 归类、被弃 partial 不进转录不进模型——M24 字节稳定），且是我们的通用驱动缝而非 Bunny 专属。**我们缺的是两条语义**：① 出口边界规则（我们的 steering 一律在下一次模型调用边界 drain，包括「回答已完成、正要收口」的那次）；② 抢占回执的序号一致性缝。
**Verdict: adopt-now（①，~30-60 LOC）**：在 loop 的收口判定处加「本轮已产生 final assistant 文本且 steering 仅剩用户来源 → 不消费、转下轮新查询」。与 M24 同向（纯消费纪律，零字节改写）。② adopt-later（我们没有送审缓冲 writer，序号缝暂无对应物）。

### 1.4 PTC 子层的两块新料（第一轮之外）

- `execution/ptc/structured-return.ts:1-28,106-115`：run_code 返回值超 64KiB 时的**结构化缩短阶梯**：strings（每个长字符串保首尾、键/数组项/层级全保）→ array_items（数组保首尾项）→ object_keys → depth（深层值摘要化）→ head（旧行为兜底）；字符串内嵌 JSON 递归解析同规则处理（最多 4 层）；无空白短串（URL/id/路径）永不切；每步产出完整 report（切了什么、在哪条 path、试了几遍）。动机写在头注：砍头会整段丢数组元素——四个并发 web_search 结果砍成只剩第一个。
- `execution/ptc/session-store/store.ts:22-75`：会话级 `store/load` JSONL——内存只留索引（type/size/offset），大值读取时才落盘读；目录随 runtime 实例销毁；`markContextReset`（rewind/edit/fork 后同步标记，下次使用时惰性重建幸存 Turn 集合）。

**OURS**：`core/src/text-truncate.ts`（UTF-16 安全截断单原语）+ `tools/generic-result.ts`（ω-1b：1000 行/50KB head/tail + spill 到 `.wudao/spill/` 供 read_file 分页）。对**纯文本**我们不弱（spill 分页甚至更好）；对 **JSON 形结果**（MCP/自定义工具的 object 返回）我们只有 head/tail——同他们「砍头丢数组元素」的病。
**Verdict: adopt-now（阶梯函数本体）**：纯函数 ≈250-300 LOC，无 I/O；挂进 generic-result 的判定「结果是 JSON-parse 成功的 object/array → 先走结构化阶梯，装不下再 head/tail+spill」。收益：JSON 工具结果保留全部键名/数组项（模型最需要的骨架），只缩长字符串。**skip（session-store）**：依赖 PTC 程序车道，我们 run_script 无 store/load 需求。

### 1.5 权限门 / 目录装配 / 预检（速览）

- `runner/policy/local-turn-permission-gate.ts:63-100`：决策入参含 `trustedExactWritePaths / sessionOwnedReadablePaths / trustedWorkspaceRoots / nativeDeleteSnapshot / trustedMcpRuleSubject`（host 解析的 MCP 工具身份，规则可按身份匹配）；审批 owner 不可用 = fail-closed（`CONFIRMATION_UNAVAILABLE`）。与我们的 5 层管线同族，他们多了「会话自有可读目录」与「按 MCP 身份匹配规则」两个维度。adopt-later（等 MCP 规则粒度需求）。
- `assembly/local-turn-tool-catalog.ts:1-80` + `assembly-context.ts:17-42`：Turn 装配走**字段白名单投影**（AGENT_CONFIG_ALLOWLIST / MODEL_ALLOWLIST 逐字段拷贝；base_url/baseUrl 校验 secret-free URL，`assembly-context.ts:60-66`）——「闭集合、分离快照」的纪律与我们 ContextCompiler 投影同向，但他们做到了字段级。`canonical-user-input.ts:141-160` 同样：执行请求按 REQUEST_FIELDS 闭集合校验+分离，调用方子类/事后突变不能穿透。**廉价纪律，adopt-now（成文）**：我们的 ModelInput 投影在 core 有 canonical serializer，但没有「入参闭集合校验」这一层——driver 层加 ≈80 LOC 可挡住「调用方塞了新字段悄悄流到模型」。
- `preparation/turn-preflight.ts:33-47`：Turn 装配 11 个命名 stage（capability_acquisition → turn_start_handlers），每段可观测。我们 loop 有 trace，但装配段没有命名阶段。skip（观测糖）。

### 1.6 plugin-hook-contracts.ts — 多厂商 hook 语义

`plugin-hook-contracts.ts:3-25`：结构化 Hook 能力端口，`sourceFormat: 'MINIMAX'|'CLAUDE'|'CODEX'`，事件含 `PermissionRequest / SubagentStart / SubagentStop / PreCompact / PostCompact`，带 matcher/timeout/declarationOrder。即他们把 CC 与 Codex 的 hook 配置**格式兼容**做进契约层。
**OURS**：hooks = 4 后端事件总线（M3），无跨厂商格式导入。**Verdict: skip/adopt-later**——兼容 CC hook 格式对我们的价值在「用户从 CC 迁移零成本」时才兑现；先记档。

### 1.7 窗口冻结提醒（M24 直接同向，本轮惊喜）

`runner/reminder/window-frozen-reminder.ts:20-45`：隐藏消息置于模型可见上下文**近首部**，对一个 context window **字节冻结**：源变了窗口内副本不动（前缀缓存继续命中），只在压缩把旧副本摘要掉之后、由 restore hook 用**当前**内容重建。Memory 摘要与 PTC 脚本目录共用此机制（各自 customType）。头注明说设计目标就是 prompt cache 保持命中。

**OURS**：memory 注入每轮整块渲染（round 2 Top2 的 delivered-delta 只解决「重复注入」，不解决「注入块本身字节稳定」）。我们的 frame-tag/defer 面向工具结果，没有「系统段内冻结副本 + 压缩边界才换版」的原语。
**Verdict: adopt-now**。收益：长会话中 memory/skill-catalog 等常驻注入从「每轮可变小 = 潜在前缀断裂」变「窗口内恒定字节」，直接服务国产模型前缀缓存卖点；成本 ≈150-250 LOC（一个 beforeLlmCall hook + 窗口代数：窗口内已有副本→不写；压缩掉副本→重写当前版）。与 round 2 Top2（delta 注入）**互补不冲突**：delta 管「会话尾部追加什么」，frozen 管「前缀里的常驻块何时才许变」。注意与 M24 的显式 cache-breaking 纪律合流：冻结副本的换版时机 = 轮界 + 已有断言覆盖。

### 1.8 compute/ — 计算环境抽象 + 调用级文件缓存 + 托管前台 bash

- `compute/contracts.ts:15-66`：`ComputeEnvironment{kind: cloud-sandbox|local-machine|none, capabilities, workspace, fs/process/transfer 端口, onInvocationEnd}`——harness core 只看接口，本地=物理 fs+srt-macos 沙箱，云端=SC 文件 RPC/ShellJob/预签名传输。这是他们桌面/云双形态的底座。
- `compute/invocation-fs-cache.ts:1-17,34-45`：**单工具调用作用域**缓存（withScopedFs，调用毕即毁）；任意写入前后递增共享 epoch 清空全部活跃作用域；**进程执行期间全程旁路缓存直读**（activeProcessExecutions>0 时并发读不拿旧数据）；复合首读 1MiB 窗口一次拿 stat+前缀+eof。
- `compute/managed-bash.ts:1-18,52-60`：托管前台 bash——命令从 t0 起就是后台进程，前台最多等 softYieldMs(60s)：期内结束→markDelivered+读回输出按 exec 格式返回；到点仍在跑→**不重启**直接 auto_promote 返回 task id；启动失败可判定回退 exec。轮询 250ms 起指数到 1s，输出 1MiB/次上限 8MiB。

**OURS**：无 compute 抽象（工具直读 fs）；shell 是前台+超时+M46 spill；后台车道 = M30 task 工具发起时定死 + 弧 δ mid-flight detach（`core/src/loop/detach.ts`——「不再等待」而非「转后台续跑后可回收结果」的第三态，其实我们有等价物：detach 出去的调用走 monitor/steering 结果车道）。
**Verdict**：compute 抽象 **adopt-later**（云端沙箱双形态是我们的远期，现在引入是过度设计）；**托管前台 bash 的 soft-yield promote 语义 adopt-now/soon**——比我们「前台跑满超时→杀」的默认温和得多：60s 后同一进程原样转后台、不重启、时长连续。成本 ≈150-250 LOC 在 shell 工具内（借我们既有的后台车道与 detach 集合）。调用级 fs 缓存 **skip**（我们无缓存层=无陈旧 bug，收益纯性能，先记档）。

## 2. context-usage/ — 独立于压缩的上下文记账

- `context-usage/context-usage.ts:14-60`：`estimatePreparedContext` 按组件估 token：SYSTEM_PROMPT/MEMORY/SKILLS/TOOLS/MESSAGES/OTHER——system prompt 以 **PromptRange 字节区间**切分归属（range.kind 标 MEMORY/SKILLS），区间与声明不符 → `valid:false` fail-closed。
- `context-usage-turn-tracker.ts:57-100`：包装 StreamFn——每次 provider 调用捕获实际 Context 做组件级估算，完成后用 usage anchor 校准；配 calibration coordinator（工具级校准）与 remote token counter。
- `capabilities.ts:30-55`：provider 诊断区分「远端计数 vs BPE 回退」（非产线门控 + 环境变量），慢送审用 min(墙钟, performance.now) 防合盖休眠误判（`runner/output/output-safety-event-writer.ts:32-45`）。

**OURS**：`tools/ctx-inspect.ts`（occupancyBreakdown：system/tools/messages-by-role/images/压缩态/headroom）+ compaction 估算同一 estimateTokens。我们缺：**PromptRange 区间→组件的归属与校验**（我们只有 system 整段 + tools + messages 三大类），以及 usage anchor 的组件级校准回写。
**Verdict: adopt-later**（区间归属 ≈100-150 LOC 纯函数，收益是 /ctx-diff 与 ctx_inspect 能报「memory 占 3.2k」而非「system 共 9k」；排在 round 2 Top1 字节差异器之后做——两者共享 prompt-range 元数据）。

## 3. local-runtime-v2/src/application/ — 会话/对话/队列应用层

- `session/conversation-fork-service.ts:13-95`：Fork 是**有界补偿工作流**：manifest（阶段状态）+ 可恢复 stage（`conversation-fork-recovery.ts`）+ worktree prepare/probe/cleanup 端口 + assets/state 拷贝；`BTW_SIDE_BOUNDARY`（:13-42）是注入的隐藏边界提示（明注 mirrors Codex side-conversation：继承历史仅供参考、不延续旧指令、子代理禁用、非显式要求不改工作区）。
- `queue/queue-steer-workflow.ts:44-80`：队列头 claim→stream reserve→steer 进活跃 Turn→**settles after durable delivery**；Turn 先到出口边界则重排身份接管、先删被 claim 行（不重复消费）。这是 round 2 §12「多生产者入队语义」的应用层实证。
- `session/` 其余（bunny-composition、advisor、miniapp-actions、model-provider-application 等）为 Bunny 产品装配，**产品层噪声，skip**。

**OURS**：`core/src/session/branch.ts`（纯树代数：uuid/parentUuid、BRANCH 链接、最近前趋消歧）+ `/fork` 走 lease rotate。我们 fork 是**历史层**的；他们多了 worktree/资产/manifest 恢复三件。
**Verdict: adopt-later**：fork manifest + 阶段恢复（≈200 LOC 骨架）在我们的 fork 开始拷贝工作区/附件时引入；BTW 边界提示词可**现在就抄文本**（我们 /btw 面已存在——round 1 已记，此处补：他们把「子代理禁用」「不请求提权」也写进边界，比我们的版本更完整）。

## 4. tui/src/acp/ + code-acp + code-sdk — 编辑器/headless 控制面

- `tui/src/acp/agent.ts`（2401 行，imports :1-80）：完整 ACP（Agent Client Protocol）服务端——session/new、prompt（排队/续跑/取消）、session/model 与 context-window/thinking-effort 运行中变更（`session-model-mutation.ts`）、permission mode（plan/default）、side-question 侧问会话（`side-question.ts`）、扩展版本协商（`extensions.ts`）、串行执行器（keyed serial executor + 生命周期断言）。关键架构事实：**ACP server 复用 TUI 的 application 层**（executeTuiInteractiveTurn / TuiRunCoordinator）而非另起 headless 栈——一套交互语义两端复用。
- `packages/code-sdk/src/types.ts:1-80` + `protocol.ts:9-35`：`mcode exec --output-format stream-json` 的**带版本 typed 契约**（schemaVersion 1）：ExecResult（status 五态/usage 含 cacheRead+cacheWrite 桶/error 三类带 retryable/durationMs）、item.* 流事件（agent_message/reasoning/tool_call）、逐行解析器 + 版本守卫 +「CLI 实际输出与 SDK 类型对齐」的契约测试。
- `packages/code-acp/README.md:1-30`：零依赖 npx 启动器（冷机先代答 initialize 防 120s 超时 + 后台自引导安装 + 隔离 npmrc 白名单）。

**OURS**：无 ACP；headless 面 = engine driver port（HTTP）+ slack relay；无带版本的 stream-json 事件契约（evals 包自己解析内部事件）。
**Verdict**：**ACP server adopt-later**（≈1.5-2.5k LOC，收益 = Zed 等 ACP 客户端零成本接入 + 「编辑器集成故事」，且前提是先有稳定 application 层可复用——我们 engine/agent-driver 已接近该形态）；**typed stream-json 契约 adopt-now（cheap）**：给 headless 执行定义 schemaVersion'd 事件信封（result + item.* + usage 桶 + error 类别）+ 逐行解析器 + CLI↔契约测试 ≈200-300 LOC——evals、slack、未来 ACP 三处共用同一契约，且 cacheRead/cacheWrite 桶直接喂 M24 的缓存命中归因。

---

## (a) 「他们领先」总清单（round 1-3 合并）

1. PTC 程序车道（QuickJS worker + 预算 + 结构化返回阶梯 + session store）— r1/r3
2. 段式压缩执行器与压缩生命周期 — r1
3. skill-catalog 窗口化披露 — r1
4. llm-context-inspector / prefix-comparator 字节级差异 — r2
5. memory delivered-delta 注入 — r2
6. Turn 作用域能力租约（无 await 临界区 + tryPublish）— r2
7. 多生产者队列语义（admission durable 记录 + FIFO yield + claim/settle 身份接管）— r2/r3
8. 浏览器 run_code 程序车道 — r2
9. write-review 持久写入审核门 — r2
10. 沙箱分层（Seatbelt/SC）— r2
11. **Turn-yield 可恢复让位（hold 上限 + resumeFrom + history fence）— r3**
12. **语义身份 + exactly-once 事件投影（fingerprint + 墓碑 fail-closed）— r3**
13. **compute 环境抽象（fs/process/transfer 端口 + 云/本地双形态）— r3**
14. **托管前台 bash soft-yield promote（60s 不重启转后台）— r3**
15. **窗口冻结提醒（常驻注入块窗口内字节恒定，压缩边界才换版）— r3**
16. **JSON 结构化缩短阶梯 — r3**
17. **ACP 编辑器面 + typed stream-json SDK 契约 — r3**
18. **fork 有界补偿工作流（manifest/worktree/BTW 边界全文）— r3**
19. context-usage 组件区间归属 + provider 校准 — r3
20. steering 出口边界规则 + 抢占回执序号缝 — r3

## (b) 合并采纳队列（now → later，含 round 2 Top5）

| # | 项 | 来源 | 成本 | 档 |
|---|---|---|---|---|
| 1 | 字节级前缀差异器（/ctx-diff） | r2 Top1 | ~350 LOC | **now** |
| 2 | **窗口冻结提醒**（memory/skill 注入块窗口内冻结） | r3 §1.7 | ~150-250 LOC | **now** |
| 3 | memory delivered-delta 注入 | r2 Top2 | ~100-150 LOC | **now** |
| 4 | **JSON 结构化缩短阶梯**（挂 generic-result） | r3 §1.4 | ~250-300 LOC 纯函数 | **now** |
| 5 | Turn 能力租约契约化（冻结 Tool[] 成文） | r2 Top3 | ~120 LOC | **now** |
| 6 | **typed headless stream-json 契约**（schemaVersion+usage 桶+契约测试） | r3 §4 | ~200-300 LOC | **now** |
| 7 | **steering 出口边界规则**（用户转向不延长已收口的回答） | r3 §1.3 | ~30-60 LOC | **now** |
| 8 | **托管 bash soft-yield promote**（60s 同进程转后台） | r3 §1.8 | ~150-250 LOC | soon/now |
| 9 | 执行请求闭集合校验（字段白名单投影成文） | r3 §1.5 | ~80 LOC | now（纪律） |
| 10 | context-usage PromptRange 组件归属 | r3 §2 | ~100-150 LOC | later（排 #1 后） |
| 11 | Turn-yield 可恢复让位 | r3 §1.2 | ~300-400 LOC | later（IM/cron 面扩大时） |
| 12 | 浏览器 run_code 程序车道 | r2 Top4 | ~1.5-2k | later |
| 13 | 多生产者队列语义 + fork manifest | r2 Top5 / r3 §3 | 各 80-250 | later |
| 14 | ACP server（复用 application 层） | r3 §4 | ~1.5-2.5k | later（#6 之后自然衔接） |
| 15 | 语义身份/重放登记表、compute 抽象、沙箱、CC-hook 兼容 | r1-r3 | 大件 | later/记档 |

## (c) 全面超越清单（我们已更强，公平对照）

1. **流抢占通道**（`core/src/loop/stream-preempt.ts`）：per-attempt signal + AbortError 归类 + 被弃 partial 不进转录不进模型；他们的 preemption 仅限 Bunny 主会话，我们是通用驱动缝（差的只有出口边界规则，已在队列 #7）。
2. **UTF-16 代理对安全截断单原语**（`core/src/text-truncate.ts`）：全仓唯一截断原语裁决；他们未见等价物。
3. **跨进程 session run lease**（`core/src/session/lease.ts`）：exclusive-create + 死持有者 steal + 代际释放——单机多进程并发写的硬防线，他们靠 canonical store 的进程内串行。
4. **分支树代数**（`core/src/session/branch.ts`）：uuid/parentUuid 混合键 + 最近前趋消歧的纯函数树；他们的 fork 是服务编排而非历史代数。
5. **任意工具 mid-flight detach**（`core/src/loop/detach.ts`）：detach 赛跑第三腿 + typed 拒绝（block 族不可 detach）+ 用户停止级联——比他们「bash 发起时定后台」覆盖面广。
6. **溢出落盘 + read_file 分页方言**（M46/ω-1b）：截断结果永远有全文出口；他们的 PTC return-spill 只在 run_code 车道。
7. **ctx_inspect 模型自检工具**：模型第一次能看自己的预算占用（他们无模型侧工具，只有产品面板）。
8. **推理模型一等适配**（reasoning_content 流式/replay 纪律/前缀字节稳定全链路断言）——这是他们的国产模型适配未见系统化的地方，也是我们的立身之本。
9. **无限唤醒纪律**（`engine/src/driver/idle-seam.ts`）：五车道统一 idle seam、无唤醒预算上限、有界计数器全部「通知+休止+手动重开」收尾（dsh #641 教训的先天免疫）。

— 结论：本轮 CORE 层最有价值的不是大件（compute/ACP/重放机都是 later），而是三个与我们 M24 直接同向的**便宜原语**：窗口冻结提醒、结构化缩短阶梯、出口边界规则；外加一个前瞻契约（typed stream-json）。做完队列 now 档，「比 minimax 更强」在 harness 内核维度即成立，剩余差距集中在编辑器面（ACP）与云沙箱形态——都是范围决策而非能力差距。
