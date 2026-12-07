# 123 — ZCode（智谱 AI 编程工作台）深度调研与引进裁决

> 2026-09-29。用户提供 ZCode v3.14.3（2026-09-23 更新）作为新参考。用户令：分析
> zcode 有什么功能和特性值得借鉴，**尤其是长程任务**。本文按比较裁决制（比我们
> 好的才引进；每项必填问题定义/机制/对比/裁决/超越点）。

## 0. 全景

ZCode = 智谱的 AI 编程工作台：桌面 + 浏览器 + 终端 Agent 三形态。TS pnpm monorepo，
Agent 运行时在 `apps/zcode-cli/packages/`（core/cli/tui/contracts/dynamic-workflow/
node-repl-host/superpowers-plugin 等 18 包）。与我们同语言同形态，是**最接近的同类
竞品**——它的设计决策可直接对照。

架构印象：contracts 包（zod schema 单一事实源，工具/端口全契约化）、Port+Host 分层
（工具 handler 通过 port 注入，server/桌面双宿主）、microcompact/autocompact 双层压缩、
workflow（图执行器+专家模式+终态 critic 环）、runtime-task（五类后台任务统一注册表）、
off-peak（闲时任务）、plugin store（市场+CDN+生命周期）。

## 1. 裁决表（先读结论）

| # | 特性 | 裁决 | 价值 | 理由 |
|---|------|------|------|------|
| 1 | **Off-Peak 闲时任务**（模型可托付的闲时队列） | **强引进** | ★★★★★ | 长程任务产品面最大缺口；基建我们 80% 已有 |
| 2 | **ReadSessionContext 整会话预算化读取** | **引进** | ★★★★ | continue_task 交棒后新窗口缺前会话全文；与 search_history 互补 |
| 3 | **Final Critic Loop 终态评审环** | **评估后引进** | ★★★★ | 长任务终态质量的 adversarial 闭环；适配我们的 workflow/plan 面 |
| 4 | **branchGeneration 迟到完成围栏** | **小修引进** | ★★★ | 后台任务完成时会话已岔开的竞态防护；几十行 |
| 5 | **microcompact idle 触发**（60min 空闲时压缩） | **小修引进** | ★★★ | 用户永远不为压缩等待；一行触发条件 |
| 6 | **autocompact token source 双轨**（estimate\|provider_usage） | **对齐确认** | ★★ | 我们已有 calibrate；确认口径一致即可 |
| 7 | node-repl-host / system-reminder / memory-recall / plugin store | 已等价或不同路线 | ★ | python_kernel/MetaNote/记忆/CC插件兼容 各有各形 |

## 2. 逐项分析

### 2.1 Off-Peak 闲时任务（强引进 ★★★★★）

**问题定义**：用户在对话里说「这件事不急，闲时帮我干了」——现在的解法要么当场跑
（占交互）、要么用户自己去配置 cron（心智负担）。缺一条**模型可托付、用户可不管**
的闲时执行车道。

**机制**（读到代码）：
- 工具契约 `contracts/src/tools/off-peak.ts`：`OffPeakCreate(title, prompt,
  permissionMode?, model?, thoughtLevel?)` + `OffPeakList`。schema 描述里织入三条
  纪律：①prompt 说明「run 无人值守，显式说清交付物，别问问题」；②**默认继续本会话**
  （"later continues THIS conversation unattended with the full history available"
  ——与 127 continue_task 的 origin-resume 同一洞察，人家做成了产品工具）；③防递归
  （闲时任务不得再派闲时任务/automation）。
- 缺省语义：permissionMode 缺省 **yolo（全自动）**、model 缺省「闲时允许列表的最新
  款」、thoughtLevel 缺省**最高档**——闲时不赶时间，给最强推理。仅用户显式要求时
  才覆盖（build/edit/plan 确认门档）。
- 配额/资格类型化失败：server 端 3103（额度）/3101（资格）业务码跨协议保真翻译成
  CoreError，模型可向用户转述可行动信息（`tool/handlers/off-peak.ts` 头注）。
- **offPeakTurn 双层 denylist**（纵深防御）：闲时派发轮里，provider denylist 只是
  可见性约束；handler 级 `assertNotOffPeakTurn` 用本轮事实做最终拒绝（异常 provider
  仍可能直接提交），拒绝给可恢复的替代路径提示。cron automation 轮**明确放行**
  OffPeakCreate（定时任务可派生闲时任务）。
- 状态机：queued（带 queuePosition 排队位）→ paused/running/completed/failed/
  cancelled；UI 有专属 `--color-idle-task` 色（与定时任务的绿色区分）。

**与 wudao 对比**：我们有 schedules（cron 语义）+ continue_task origin resume 车道 +
LaunchAgent 离线唤起 + quota-park + 权限模式全套——**缺的只是产品面**：一个「闲时干」
的模型工具 + 队列语义 + 闲时轮权限收紧 + UI 徽标。

**超越点**：①我们的 origin-resume 让闲时任务天然带完整会话历史（zcode 同思路，我们
已验证 10/10）；②接 LaunchAgent 可做到「合盖也跑」（zcode 桌面形态限定）；③接
quota-park 配额停泊自动改期；④闲时轮 denylist 可基于我们的 5 层权限管线做（比
zcode 的双层更系统）。

### 2.2 ReadSessionContext 整会话预算化读取（引进 ★★★★）

**问题定义**：跨会话/跨窗口后，模型看不到前会话的完整脉络——search_history 只能
关键词命中片段，没有「把那个会话读进来」的能力。

**机制**（`core/src/session-context/read-session-context.ts`，379 行）：
- 输入 sessionId + 引用提取（`references.ts` 的 extractSessionReferences 从文本里
  认会话引用）；转录分块（TranscriptChunk：index/start/end/messageCount/content）；
- 预算化选择：DEFAULT_OUTPUT_CHAR_BUDGET 24k（帽 48k）、lite 路径（输入 <80k chars
  且 ≤5 块时整读）、MAX_CHUNK_CHARS 28k；
- 返回 selectedChunks + truncated 标志 + 引用列表——预算内智能选块，超了诚实截断。

**与 wudao 对比**：search_history（121 弧）=关键词检索面；缺「整读一个会话」的
预算化通道。new_context 轮转后、continue_task 交棒后，正是需要这个的时点。

**超越点**：①挂进我们的窗口链——轮转摘要给指针，read_session 给全文，两层配合；
②分块预算用 token 估（我们有 estimateTokens）而非字符；③引用提取对我们
`.wudao/sessions` 的 id 形状定制。

### 2.3 Final Critic Loop 终态评审环（评估后引进 ★★★★）

**问题定义**：长任务跑完≠做对——缺一个**终态对抗评审**：按验收标准复查、发现缺口
能重开工作项、迭代到达标，而不是一次性交卷。

**机制**（`core/src/workflow/expert/critic-loop.ts`）：
- 工作流定义里有一个 critic 阶段（behavior: scheduled_graph 的执行阶段 + critic
  阶段）；`runFinalCriticLoop` 迭代至 maxIterations：跑 critic → parseCriticResult
  得 verdict(pass|reopen) + acceptanceGaps → reopen 时 `reopenWorkflowGraphNode`
  重开图节点（dedupeReopenProposal 去重）→ 重跑被重开的节点 → 再评；
- 事件流：critic_started/critic_passed/... 全程 appendEvent（可审计）；
- critic 的判定维度 = acceptanceGaps（验收缺口），不是泛泛「好不好」。

**与 wudao 对比**：我们有 plan review（人工门）+ verify gates（工具级）+ 长任务纪律
（验收标准自写自验）——都是**单道门**；没有「终态评审不过→重开工作项→再跑」的闭环。

**超越点**：①不用建图执行器——我们的 todo 板就是工作项表，critic reopen = 把
done 项打回 in_progress + 注入缺口说明；②critic 验收维度直接吃我们长任务纪律弧
写入的验收标准（已有数据面）；③迭代帽+全事件落 JSONL（审计红线）。

### 2.4 branchGeneration 迟到完成围栏（小修引进 ★★★）

**问题定义**：后台任务完成时，会话可能已经岔开（fork/分支）——迟到的完成事件若
不围栏，会写进错误的链。

**机制**（`core/src/runtime-task/registry.ts`）：任务注册时记所属
`branchGeneration`；完成投递时对不上代次就围栏（不投递/标记）。

**与 wudao 对比**：我们的 lanes/bg/fork 并存，完成回调按 sessionId 路由——**没有
代次围栏**。fork 之后原 lane 的迟到 settle 可能落进岔后的链。小修：DurableTask/lane
回调带 generation，resume/fork 时 bump。

### 2.5 microcompact idle 触发（小修引进 ★★★）

**问题定义**：压缩都在请求路径上——用户发消息才压，压缩耗时算在用户的等待里。

**机制**（`core/src/compact/microcompact.ts`）：
DEFAULT_MICROCOMPACT_IDLE_THRESHOLD_MINUTES = 60——空闲 60 分钟时对旧工具结果做
清理（keepRecent 5、min savings 256 tokens、threshold 0.9×window+2k buffer）。

**与 wudao 对比**：我们的微压缩/分层压缩都在调用路径。触发点加一个「会话空闲
60min」的旁路（UI 层 idle 检测已有先例：ctx meter/idle-seam）。

### 2.6 autocompact token source 双轨（对齐确认 ★★）

`policy.ts`：`AutoCompactTokenSource = "estimate" | "provider_usage"`——有真实
usage 时用真值触发。我们的 calibrate + observed 注入已同思路；确认口径写进
125 文档补注即可，无代码。

## 3. 值得记的设计细节（不立项，入风格库）

- **契约即文档**：工具 schema 的 `.describe()` 写行为纪律（「无人值守别问问题」/
  「防递归」）——模型在调用前就读到规矩，比系统提示词里堆规则更贴近使用点。
- **类型化业务失败码跨协议保真**（3103/3101 → CoreError）——我们 121 弧 F2 绑定
  降级诚实化同方向，可借鉴「码表进 contracts」的做法。
- plugin store 的 Restorable Builtin / Orphaned Installed Plugin 状态机词汇表
  （CONTEXT.md）——生命周期状态起名的纪律。
- DESIGN.md 的 radius 嵌套规则（容器层级而非组件重要性定角）——与我们 119 census
  互补的视角。

## 4. 结论

ZCode 与我们同形态同语言，其长程任务栈（off-peak 队列 + critic 环 + session 整读 +
迟到围栏）恰好补我们「无限任务架构」（125/127）之后的产品化最后一公里。引进序：
**off-peak 闲时车道 > read_session > critic reopen > 两个小修**。
