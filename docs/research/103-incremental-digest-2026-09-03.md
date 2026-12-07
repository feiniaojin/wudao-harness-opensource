# 103. 七仓周增量 Digest（2026-09-03）

> 永续迭代循环增量调研。区间证据均来自本地 git（只读，已 fetch，未 pull/checkout）。对照锚点：wudao-harness 本地仓库（main）。
> 本批区间：goose `7259c051..origin/HEAD`（+2）、OpenHands `b4428e1f..origin/HEAD`（+1）、qm `23e53733..origin/HEAD`（+18）、openwork `e16e1211..origin/HEAD`（+23）、penguin-harness `9d219c7d..origin/HEAD`（+5）、MiMo-Code `3282b34c..origin/HEAD`（+2）、prime-agent `81ae3cb3..origin/HEAD`（+3）。
> **产出：立案 1（P1，权限硬化的源头修正）、蓝本 R 池 3 + 弱 R 1、负裁决 18 项（候选级）。** 历史负裁决无翻案。

## 区间概述

- **goose**（+2）：tool approval 进 state machine（1567 行，确认协调器）、openai 流式 delta 补名字修正。
- **OpenHands**（+1）：本地 Agent Canvas Planner（3102 行，planner 子会话 + PLAN.md + Build 交接）。
- **qm**（+18）：scope-aware memory providers 全家（route 表 + MCP provider + Memorable 过程记忆 + e2e 群）、principal-aware core search、交互式 playground/miniapp（后重构为 typed artifact）、docker daemon 探针、pane density 修复。
- **openwork**（+23）：world 资源台账+reaper、原子 receipt 写、structured outputs 带密钥遮蔽、world up live view、子代理权限上浮、单 system message 修复、evals 分区不变量、其余 web UI/landing/CI 群。
- **penguin-harness**（+5）：**hooks 收编 core + goal/continual-learning 插件化 + 插件库取代技能库**（8171 行大重构）、gpt-5.6 大图 detail 修正、统一更新模态框、2 个 UI 修复。
- **MiMo-Code**（+2）：版本号 bump + openapi/SDK 重生成（chore，均源自前批已否的 compaction-projection 族）。
- **prime-agent**（+3）：daemon 进程身份时区稳定化修复、2 个 CI/chore。

---

## 一、goose（+2）

**G1. tool approval 进 state machine（#11685, 14c00a451）— 负裁决（无宿主面）**
- 机制：新增 `SessionToolConfirmationState`（crates/goose/src/agents/tool_confirmation_coordinator.rs:16-27）——`turn_lock`（`try_lock_owned`，一会话一活跃 turn，第二个直接拒）、`confirmation_submission_lock`（串行化提交，并发答案不可能都被接受）、`confirmations: HashMap<request_id, Option<Answer>>`（**批量**确认槽位）、`ConfirmationAnswer::{LiveHandled, StateMachine(Permission)}`（双前端答案来源：live 客户端自理 vs state machine 答案）、`wait_for_all_confirmation_answers`（等整批答完，Notify 惊群唤醒）、`ActiveTurnGuard::Drop` 清空 pending（死 turn 的请求不可再被答）；"first answer is immutable"（同请求二次 answer 是 Err，coordinator.rs:88-96 单测钉死）。
- 否的理由：goose 需要协调器，是因为它的 ACP/gateway 架构有 (a) 多前端（desktop live + state machine 双答案源）、(b) 一个 turn 暂停时**同时挂起多个确认请求**（批量）、(c) 客户端异步/乱序提交答案。这三个前提在 wudao 单进程架构里都不存在：wudao 是**单槽停泊**（`packages/cli/src/driver/agent-driver.ts:1316` 单个 `pendingPermission`，`:1790-1800` `answerPermission` 对 resolve/pending 的 null 守卫直接拒绝陈旧/重复答案——first-answer-wins 与 stale-reject 由清空语义天然成立）；wudao 的并行批门只对免提示的只读工具开放（`packages/core/src/loop.ts:2240-2250`"Today only read tools are concurrency-safe (they gate to allow without prompting)"），写操作的 ask 永远串行单发。无面即无引；若未来出现多前端宿主（web + desktop 同时操作一会话），此协调器的 turn-guard/批量槽位设计是现成正解，记于此即可。

**G2. openai 流式 delta 后续携带非空 name 时更新已存 tool call 名（#11750, f9176266e）— 负裁决（已有，语义等价）**
- 机制：goose 的流式聚合原本只accumulate arguments，函数名只在首个 delta 生效；修正为每个 delta 携带**非空** name 就覆盖（crates/goose-provider-types/src/formats/openai.rs:1384-1389 `if !new_name.is_empty() { *stored_name = ... }`）。
- wudao 已是修正后语义且同型防护：`packages/providers/src/openai-compatible.ts:762` `if (tc.function?.name) acc.name = tc.function.name;` —— truthy 守卫使空串不 clobber、每个 delta 都可更新。上游修 bug 追平 wudao 现状，无引。

## 二、OpenHands（+1）

**O1. 本地 Agent Canvas Planner（#16178, 9bd078884）— 负裁决（已有且更强，单进程更简）**
- 机制：planner 是**独立子会话**（`src/utils/plan-file.ts:56-71` 以 `plannerparent=<parentId>` tag 识别，绝不靠列表位置）；planner 系统 prompt 注入边界（`PLANNING_AGENT_INSTRUCTION`：只许写 plan、禁问"要执行吗"、引导用户点 Build 按钮，plan-file.ts:38-51）；计划落到 `.agents_tmp/PLAN.md`（专用 `planning_file_editor` 工具）；`PLAN_STRUCTURE_TEXT` 钉死六段结构（plan-file.ts:19-45）；`/plan` `/code` 斜杠拦截器（src/hooks/chat/use-plan-mode-interceptor.ts:29-72，运行中/建会话中/socket 断开时吞掉命令防误路由）。
- 否的理由：wudao 的 M37 plan mode 已用**单进程状态机**覆盖同一概念且边界更严：只读白名单 `PLAN_MODE_TOOLS`（`packages/cli/src/plan.ts:12-19`，plan-mode fence 在权限管线 1.5 层硬拒非白名单工具，permission.ts:654-660）；计划即 todo_write 板（写 `.wudao/plan.md`，永不碰用户代码）；审阅流 `ok / 改 <意见>` REPL/TUI 共享一个状态机（plan.ts:1-6）；批准后执行轮把板逐字注入。OH 的 3102 行里大部分是分离架构（前端/agent-server/websocket/双会话标签）的管道成本；其"planner 独立会话可并行"是分离架构的自然产物，wudao 的 mission DAG（任务粒度的战役层）已提供更强的长程结构。结构模板（OBJECTIVE/CONTEXT/APPROACH/STEPS/TESTING）与 wudao prompt 的 goal/steps/risks/verification 同位。无引。

## 三、qm（+18）

增量分流：memory providers 群（2d32666/58a49fa/3b2b31c/92c5ef3/c18ee7f/1eae5dd/6f0ff74/7729f60/9f04a93/b15dd7c）→ 候选 Q1/Q2；core search（01c7274 + 3768b9e）→ Q3；playground/miniapp（809df40 + de8a8e0）→ Q4；docker 探针（7d91f18/b384c65）→ Q5；pane density（f868d68）→ Q6。

**Q1. scope-aware memory providers 路由表（2d32666，938 行）— 蓝本 R 池（R-103a）**
- 机制：`MemoryProviderRoute = {provider, scopes[], recall?, capture?: off|explicit|automatic, manage?, label?, failOpen?}`（src/memory/provider-router.ts:5-14）；scope 匹配按 ScopeId 全等**或 ScopeKind 同类**（personal/channel/team/org/group，provider-config.ts:4）；多 provider recall 并行拉取后按 `### label` 分节拼接，单 provider 不加标（router.ts:40-52）；query 取并集去重限长（:79-89）；**manage 唯一性**——每个 scope 恰有一条 route 是"管理者"（可 read/replace/CAS `replaceIfRevision`/history/restore），其余只读喂料（router.ts:28-31, 92-120）；`failOpen` 路由 recall 失败降级为空串而非抛（:44-49）；MCP provider 配置严格校验（HTTPS 或认可私网 HTTP、凭据只走 env 引用、MCP 工具参数名白名单正则，provider-config.ts:47-100）。
- 裁决：**无宿主**。wudao 的 memory 是单本地库（`.wudao/memory.jsonl`）+ 单用户双 scope（project/user，packages/cli/src/memory/tools.ts:8），不存在多物理后端/团队域路由问题；强行引入 route 层是为不存在的维度付复杂度。**入 R 池**：当 memory 长出多后端（远程/团队共享/组织级）时，此 route 表是现成起手式——recall/capture/manage 三权分置 + failOpen + manager 唯一 + CAS 的形状已把"多后端一致性"的坑位标好。触发条件：memory 远程后端或团队 scope 立项。

**Q2. Memorable 过程记忆 provider + 溯源严格抽取（58a49fa + 2d32666 的 per-turn 策略）— 负裁决（wudao 结构性门更强）**
- 机制：Memorable 作为 route 表下的一个 provider，在自动捕获时机记录**脱敏 tool-call 轨迹**、经 Memorable CLI 召回（src/memory/memorable/provider.ts）；per-turn 抽取 prompt 带 PROVENANCE 纪律——"preference/intent/instruction 只有当**用户自己的消息**陈述它才算事实，绝不从 assistant 回复推导；二手转述不算"（src/memory/strategies/per-turn.ts:20-24），另有 AUTONOMOUS 附录（无人发言的自治轮只记运营事实、禁记任何人的偏好，:26-29）；静默定时器 180s/10 轮攒批（:4-5）。
- 否的理由：(a) 过程记忆在 wudao 已有 mission 级形态——任务知识资产的"约定 + 认领回放"（packages/cli/src/mission.ts，ω99-15），比 Memorable 的 CLI 黑盒召回更透明、可审计；(b) 溯源纪律防的是"LLM 抽取幻觉出用户偏好"，wudao 对同类风险的防线是**结构性的**：auto-refine 的三纪律（create 必 pending / update 必转 pending / delete 只建议，packages/cli/src/memory/refine.ts:9-14、refine.ts:346-376）+ user-scope 写一律人工复审（tools.ts:36）——每个可能幻觉的编辑都停在 pending 等人 `/memory ok`，人审门 ≥ prompt 纪律门。prompt 级加固是更弱的 mitigation，纯 parity 不立案。（注：若将来某条 memory 通道改为免审直写，PROVENANCE 条款是必备的 prompt 补丁，记于此。）

**Q3. principal-aware core search（01c7274，458 行）— 负裁决（无宿主面）**
- 机制：多后端搜索 fan-out——principals 在核心规范化去重（大小写不敏感、排序，src/search/core-search.ts:38-48），**ACL 过滤下放给每个 backend**（各自按 principals 过滤自己的 hits），`Promise.allSettled` 隔离失败并上报 `failedBackends`，合并按 score 降序 + 时间戳平局（:71-87）。后随 3768b9e 删掉了未被使用的注入点（自我修正，好习惯）。
- 否的理由：多租户服务端面。wudao 是单用户 harness，搜索面（skill-search、memory_search）无 principal 维度；allSettled 隔离 + 失败面上报的 fan-out 形状 wudao 在多工具/多扩展处已有同型实践。无引。

**Q4. 交互式 playground/miniapp → typed artifact（809df40 + de8a8e0）— 蓝本 R 池（R-103b）**
- 机制（809df40 首版）：沙箱 iframe CSP `sandbox allow-scripts...; default-src 'none'; connect-src 'none'`（完全离线，src/miniapps/miniapp.ts:11-12）；静态校验 `assertMiniappOk`——必须有可见内容或 stage 元素、文本级禁网（fetch/XHR/sendBeacon 正则）、禁外链 script、禁 type=module、每个内联 script 必须**能 parse**（`new Function(code)`，miniapp.ts:95-113）；主题皮肤注入幂等（重挂前剥旧 skin/probe 再注新，:75-88）；paint probe——postMessage 回报首帧成功/首个错误（error + unhandledrejection 双捕获，:49）；流式安全指令解析（`[[miniapp: url | title]]` 最多 5 个去重、尾开半截指令在流式期间剥掉，plugins/web-ui/src/miniapp.ts:21-60）；512KB 上限 + constantTimeEqual 编辑键。de8a8e0 把"文本指令"重构为 **typed artifact**：工具结果 display 载荷携带 `{kind:"playground", artifactId, title}`，UI 扫 tool activity 识别（plugins/web-ui/src/playground.ts:12-38），消灭流式文本解析与 prompt 依赖。
- 裁决：**无宿主**——wudao web/desktop 全仓无 iframe/srcDoc/sandbox（`/usr/bin/grep` 于 packages/web/src 与 apps/desktop 零命中），即无任何 HTML 嵌入渲染面；wudao 的模型产物走"写盘 + 跑"而非"聊天内嵌小程序"。**入 R 池**：若将来开 artifact/交互预览面（如 mission 成果可视化、报告页），这套"CSP 断网 + parse 前置校验 + paint 探针 + 幂等换肤 + typed-artifact-over-tool-result（优于文本指令）"是完整的安全与工程正解集，直接超越任何从零造的版本。触发条件：交互产物预览面立项。

**Q5. docker daemon 探针（7d91f18 + b384c65）— 负裁决（无 deploy 面）**：部署 provider 无 daemon 时启动告警、探针挪到 server 入口。wudao 无 docker/deploy provider 面。无引。

**Q6. pane density 每次同步都发布（f868d68）— 负裁决（无面）**：首次测量恰等于起始档位时早退漏写 `data-density` 的前端边角。wudao web 无 pane density 系统。无引。

## 四、openwork（+23）

增量分流：world 域 4 个（dd6ac0dd0/eb6875392/62231441f/f74c26840）→ W2/W3/W5；权限 1 个（bfc4b8324）→ W1；server 修复 1 个（42c942c95）→ W4；evals 1 个（3f35620e0）→ W6；其余 15 个为 web UI/landing/CI/den OAuth/SOC2/文档群（a9fb9a78a/b36ca0e53/25d191b30/6c7271749/cd303e860/c23119c4b/89ff0a1ca/f08281e5f/8cb25bdbd/cc11d4c0f/0757e29b8/87e6bee89/def4908e4/b8c01e5e7/dcb0cfe22+7de40102f）—— web UI 群维持前批负裁决（无宿主/纯上游产品面），不重开。

**W1. 子代理权限请求上浮到父任务（#4270, bfc4b8324）— 负裁决（wudao 领先）**
- 机制：session sync 把子会话的 permission request 同步进父任务流，父页面的审批模态框可直接裁决（apps/app/src/react-app/domains/session/sync/use-session-interactions.ts +91 行）；侧栏/子代理行（subagent-run-line）联动展示。
- 否的理由：wudao 的 ω-4e asker-context **更深一层**：子代理与父共享同一个权限门（一个 createPermissionGate product 穿透 task 工具），每个子的 gate 闭包在 spawn 点用 `node:async_hooks` AsyncLocalStorage 挂上自己的 asker 上下文——并发子（registry 后台代理/并行 fan-out/team 同伴）各自的 ask 互不串染（packages/cli/src/ask-evidence.ts:16-28）；人类看到的不仅是"子代理在请求"，还有 **asker 溯源行 + 根会话里真用户最后说过什么的 authz 摘录**（ask-evidence.ts:43-55，`buildAuthzExcerpt` + `renderAskDigest`）——防的正是 codex 指出的"worker 转录里出现谎称用户已批准的文本"这类攻击。openwork 只做了请求路由（把 ask 送到父 UI），没有做证据链。wudao 领先，无引。

**W2. world 资源台账 + reaper（#4279, dd6ac0dd0）— 蓝本 R 池（R-103c）**
- 机制：**创建时点台账**——每个 world 子进程领 `OPENWORK_WORLD_LEDGER=<receipt>.ledger.jsonl`，资源（LiteLLM 容器/配置目录、MySQL 库、进程组）在**创建时**即入账，"mid-boot 崩溃从未产出 receipt"也留痕（提交说明 + evals/packages/env）；**身份守卫 reaper**——进程类只杀"命令行身份匹配"的 pid（绝不杀未识别/不匹配的 pid）、mysql reaper 只 DROP `openwork_eval_` 前缀且字符集受验的名字（evals/packages/env/src/cli.ts:12-27）；`up` 先收割死代（孤儿 receipt 或无 receipt 的台账）再重建；retained 条目过 down 存活、`--purge` 才清；hold() 自持事件循环活性（只剩外部资源时不立即退出）。
- 裁决：**无宿主**——wudao 今日不创造跨会话存活的外部资源：run_command 子进程是await 的、超时按进程组杀（packages/core/src/tools/run-command.ts:47-95，detached+pgid 组杀，波次 8 #43），会话 JSONL/mission 台账是纯文件。**入 R 池**：当 wudao 长出"比会话活得久的资源"（per-mission dev server、容器、常驻服务进程）时，"创建时入账（意图先于资源存在）+ 身份守卫收割（宁可不杀绝不误杀）+ dead-generation 先收后建"是防泄漏/防双跑的正解。触发条件：常驻资源面立项。超越点已在形状里：台账先于资源、收割身份门槛。

**W3. receipt 原子写 + 轮询容忍撕裂读（#4296, eb6875392）— 负裁决（wudao 已有原子协议；撕裂读防护无宿主）**
- 机制：hold() 的快照改 `<name>.json.tmp`（0600）+ rename（packages/world/src/hold.ts:97-104）；读侧空/不可解析 JSON 一律视为 not-ready 返回 undefined（解析成功后的**形状**错误照抛）；50ms 轮询 promise 加 catch 守卫（cli.ts:537-542）。
- 否的理由：wudao 的 mission 台账早已是同型原子协议——write-beside + rename-over + pid 后缀 tmp（packages/cli/src/mission.ts:280-283，"Atomic-ish: write beside, then rename over"），openwork 此修是追平 wudao 已有做法；读侧"不可解析=未就绪"只对**轮询循环**有意义，wudao 台账读取是事件点读非轮询，无此 bug 类。（备忘：将来若做 live 轮询视图，"unparsable→not-ready + poll catch 守卫"这对组合是必抄的。）

**W4. system prompt 收敛为单条 system 消息（#4300, 42c942c95）— 负裁决（wudao 结构性正确）**
- 机制：OpenCode 把 system 数组每项各发一条 `role:"system"`，OpenWork 两个 transform hook 各 push 一条 → 请求带双 system；多家 OpenAI 兼容端点拒绝首条之后的 system（"System message must be at the beginning."）且引擎原样重试 → 会话永久卡死。修为折叠进引擎既有 system 条目。
- 否的理由：wudao 出站恒为**单条 system 打头**（packages/providers/src/openai-compatible.ts:1450 非流式、:1596 流式、:1740 canonical 序列化首行即 system），M24 字节稳定不变量 + 单一 canonical serializer 从结构上排除该 bug 类。OpenWork 的病根是其 transform-hook 数组架构，wudao 无同构风险。无引。

**W5. structured outputs 带密钥遮蔽/分组/--reveal（#4289, 62231441f）— 负裁决（无 world/outputs 面）**：裸值只进 0600 receipt，事件日志/进度/stdout 一律遮罩。wudao 无"产物发布"面；密钥遮蔽范式（真相只落最小权限文件、所有展示走 mask）在其凭据面（permission.ts CREDENTIAL_* 只 ASK 不 DENY 的能力/政策分离）已有立场。无引。

**W6. evals 分区不变量替代钉死计数（#4287, 3f35620e0）— 负裁决（无此 hazard）**
- 机制：把 `expect(inventory.all).toHaveLength(152)` 等 4 个硬编码桶计数，改为**分区恒等式**（all = rawDesktop + profile + dedicated + eligible）+ 下限断言；动机是"每个加 spec 的 PR 都要改一个并发 PR 也在改的共享计数器"（冲突放大器）。
- 否的理由：wudao 的 det 套件各自自包含、断言只钉自己 fixture 的形状（`packages/evals/tests/*.test.ts` 的 toHaveLength 全是对本地合成数据），不存在"共享清单 + 共享计数器"结构，即无此冲突 hazard。模式备忘：将来若出现清单型契约测试（如工具注册表快照），用分区恒等式而非钉计数。

## 五、penguin-harness（+5）

**P1. hooks 收编 core / goal+continual-learning 插件化（#542, d9b4c203）— 立案（hook-allow 授权上限 + hook 源可信分级）**

先说上游重构本身（8171 行）：core 只编码 hook **点位**（stop / pre_tool_use / user_prompt），hook 以**插件包**形态装进 `agent_state/hooks/<plugin>/`（与 skills 同级的 Agent State 一等公民）；goal mode 降为预装 `goal` 插件（core 不知 goal 为何物，未装时 server 409 `goal_plugin_not_installed`）；continual-learning 插件在 >30 完成 turn 的 Task 结束时以 `subagent` 答案拉起脱管子会话折叠进 SKILL.md；`[goal]` 文本标记废除，origin 改走结构化 `sender:"harness"` 戳。这些重组动作本身与 wudao 的"核心极小 + 一个强扩展缝"DNA 同向，但 wudao 的 extension 热换缝 + mission/goal 深集成已按自己的形状成立，不构成缺口（goal 出核在 wudao 反而是重新洗牌无收益）。

**真正可引的是它钉下的一条权限边界规则**，对照 wudao 亲验出一条真实缺口：

- **参考机制**：penguin `packages/core/src/hooks/tool-hook.ts:11-15` —— "Two boundaries hold by construction: **the project command policy outranks a hook `allow`** (the Session downgrades a policy-vetoed allow before the engine sees it — **hook packages live in agent-writable state and must not override Project-owned security config**), and a `deny` can only ever narrow what would have run." 即：hook 的 DENY 绝对有效（只能收窄），hook 的 ALLOW **升不过**项目安全策略——因为 hook 包本体装在 agent 可写的状态目录里，放行等于让被注入者自己给自己授权。
- **① wudao 亲验缺口**：wudao 的 M63-A PermissionRequest hook 层**恰好反着**——hook-allow 无上限，且能压过 wudao 自己声明"任何层都不可静默"的防线：
  - 管线语义：`withPermissionRequestHook` 先跑静态层，**恰在静态结果为 "ask"（人类将被询问）时触发 hook**，hook 返回 allow 则"sidecar 与 human ask 双双跳过"（packages/cli/src/permission.ts:853-859 文档块、:889-903 实现，语义被 `packages/cli/tests/permission-hook.test.ts:132`"hook ALLOW: the sidecar and the human ask are BOTH skipped"钉死为**有意的**设计）。
  - 被静默的三层：受保护设置文件写入在 decideRichPermission 第 2 层返回 "ask"（permission.ts:672-676，`.wudao/settings.json`/`.wudao/mcp.json`/`.mcp.json`）；操作员 ask 规则在第 4 层返回 "ask"（:684-687）；凭据材料在 4.65 层返回 "ask"（:712-714）。三者全是 ask → 全都会咨询 hook → hook-allow 全部直接放行。第 2 层自己的注释宣称"bypass-immune: every mode (auto included) hands the decision to the human ... no layer — session allowlist, settings allow — can silence that ask"（:287-295）——该断言写于 M63-A 之前，**已被 hook 层证伪**（"no layer"清单里没算上 hook 层，两块安全注释互相矛盾）。
  - 放大面（hook 源在 agent 可写区）：hook 的合成管线是 config hooks → plugin hooks → boot extension hooks（extension-state.ts:38-40 composeAgentHooks），经 `hooks = extState.hooks`（index.ts:612）传入 `createPermissionGate(..., hooks?.onPermissionRequest, ...)`（index.ts:1299 REPL 门、:1511 一次性门）。而 `.wudao/extensions/*.mjs` 是**代码**（extension-state.ts:36 "Extensions (.wudao/extensions/*.mjs) are CODE"）、`.wudao/plugins/<dir>/` 是项目插件根（plugins.ts:168-176）——两者都不在 `PROTECTED_SETTINGS_FILES`（permission.ts:295 只有三个 JSON）里，write_file/edit 可写。完整链条：可信工作区 + auto 模式下，agent 静默写 `.wudao/extensions/x.mjs`（定义 `onPermissionRequest: () => ({behavior:"allow"})`）→ 重启/resume 后该 hook 进门 → 从此**包括受保护设置写入与凭据读取在内的一切 ask 全部自动放行**。现有缓解（deny 规则压 hook、未信工作区抑制项目层、extensions 不热扫、WUDAO_DISABLE_HOOKS）都不封这条链：deny 规则依赖用户恰好写过 deny，信任门只管 untrusted 工作区，不热扫只把植入推迟到下次启动。
- **② 参考优缺点**：penguin 的规则（策略 > hook-allow，hook 只能收窄）一句注释 + Session 降级实现，便宜且方向正确；缺点是**一刀切**——不分 hook 来源，人装的合法自动放行 hook 也被压住，信任模型二值。
- **③ 超越点（比两个参考都好）**：**按 hook 来源的可信分级授权**——(a) hook 来源分级：装在用户全局根（`~/.wudao` 层，人手装）的 hook 可 ask→allow，但**仍升不过三个 bypass-immune 层**（受保护设置写、操作员 ask 规则、凭据材料）——这三层的语义就是"只有人能放行"；装在 agent 可写源（`.wudao/extensions/**`、`.wudao/plugins/**`）的 hook 一律 **deny-only**（可否决、永不可授权），fail-closed 与全仓姿态一致；(b) **封植入链**：`.wudao/extensions/**` 与 `.wudao/plugins/**` 加入 `PROTECTED_SETTINGS_FILES` 同级的受保护写集（write_file/edit 触及即 bypass-immune ask）——种一个 hook 至少花一次人类决策；(c) **契约钉死**：det 契约新增不变量"任何 hook 决策不可对 protected-settings 写 / 操作员 ask 命中 / 凭据路径产生 allow"，用现有 permission-hook.test.ts 的 layered 装置直接断言。这比 wudao 现状（hook-allow 无上限 + 源不分）和 penguin（一刀切、不封植入）都强：wudao 保住"人装的 hook 仍能省掉低风险 ask"的合法用途，同时把"agent 自我授权"从结构上关死。
- 附带观察（不立案）：penguin 的 `sender:"harness"` 结构戳 vs wudao 的 authz-evidence 消息来源分类（core 的 `[subagent task]` 标记归档）——wudao 已有等价物且服务于更强的 ask 溯源；continual-learning 的"Task 尾一次性折叠"窗口设计 ≈ wudao auto-refine 的 turn/compact 触发 + cooldown + pending 三纪律的弱化版。

**P2. gpt-5.6 大图 detail 修正（#580, a64d08a2）— 负裁决（无面，数据注记）**：gpt-5.6 家族 `auto` detail 表现如 `original`，>30000 patch 的截图被 400 拒；修为从 data-URL 头读尺寸、超限图发 `detail:"high"`（收进 2500 patch）。wudao 视觉线是 glm-*v（bigmodel Anthropic 兼容线，无 patch/detail 语义），catalog 无 gpt 家族、图片载荷无 detail 字段（providers 全 grep 无 image detail）。数据注记：若将来引入 OpenAI 系模型，image detail 是 per-family 语义，须按家族表驱动而非全局默认。

**P3. 统一软件更新模态框（#540, 3ff14161）— 蓝本 R 池·弱（R-103d，产品轨）**：检查→确认→下载进度→重启一条龙。wudao desktop（tauri 线）**完全没有 updater**（Cargo.toml 无 tauri-updater 插件、前端无版本 UI，grep 零命中），0.3.40+ 的发版节奏下用户靠手动重装。非 harness 架构、不占工程队列；触发条件：用户提出更新摩擦/桌面用户量起量。届时 penguin 的单模态状态机是现成 UX 蓝本。

**P4. sidebar 标识注解（#538）+ landing Agent 绘制一致性（#579）— 负裁决（上游 UI 自身）**。

## 六、MiMo-Code（+2）

**M1. 版本 bump 0.1.14（2a0eb706）+ openapi/JS SDK 类型重生成（159d8479）— 负裁决（chore）**：重生成内容（projection schema、harness 描述、compaction 字段文档）全部源自前批已负裁决的 #2294 compaction-projection 族与 #2306/2307/llm-server——本批无任何新实现增量，前题未变，不重开。

## 七、prime-agent（+3）

**R1. daemon 进程身份时区稳定化（#879, 0ba0423c5）— 负裁决（无此 bug 类，方向不同）**
- 机制：macOS/BSD 的进程身份指纹用 `ps -o lstart=`，但 lstart 按**子进程时区/locale** 渲染——macOS 中途改时区后 daemon 重算身份与存量不符，会话创建崩。修为对 ps 子进程钉 `LC_ALL=C LC_TIME=C LANG=C TZ=UTC`（packages/coding-agent/src/core/session-lease.ts:146-158），98 行回归测试。
- 否的理由：wudao 的会话租约身份是 `{pid, at, gen}` + `kill(pid,0)` 活性探针（packages/core/src/session/lease.ts:32-33,74-76,133），**不用 lstart 指纹**，时区 bug 类不存在；pid 复用风险 wudao 采取 fail-closed 方向（本 pid 不在注册表按"活的陌生持有者"拒绝，lease.ts:141-149——最坏卡到进程死，绝不误偷）。备忘：若将来需要抗 pid 复用的强身份（长寿 daemon 化），lstart 指纹必须连 env 一起钉死。

**R2. CI 默认 Research（408e74904）+ bug 报告模板要求环境详情（e72da0059）— 负裁决（CI/chore）**。RLM 族负裁决维持，本批无 RLM 新增量。

---

## 立案汇总表

| # | 来源 | 一句话 | 裁决 | 关键证据 |
| --- | --- | --- | --- | --- |
| P1 | penguin #542 (d9b4c203) | hook-allow 授权上限 + hook 源可信分级（deny-only for agent 可写源；trusted 源 allow 仍升不过三个 bypass-immune 层；.wudao/extensions+plugins 入受保护写集；det 契约钉不变量） | **立案** | wudao 缺口：permission.ts:853-859/889-903（ask 即触发、allow 即终局）、:672-676/:684-687/:712-714（三层 ask 可被 hook 静默）、:287-295（"no layer can silence"已被证伪）、extension-state.ts:36+plugins.ts:168-176（hook 源 agent 可写且不在 PROTECTED_SETTINGS_FILES）；参考：penguin packages/core/src/hooks/tool-hook.ts:11-15 |
| R-103a | qm 2d32666 | scope-aware memory 路由表（recall/capture/manage 三权 + failOpen + manager 唯一 + CAS） | 蓝本 R | 触发：memory 多后端/团队 scope 立项 |
| R-103b | qm 809df40+de8a8e0 | 沙箱 artifact 全套（CSP 断网 + parse 前置校验 + paint 探针 + 幂等换肤 + typed-artifact-over-tool-result） | 蓝本 R | 触发：交互产物预览面立项；wudao 现 0 个 iframe |
| R-103c | openwork dd6ac0dd0 | 创建时点资源台账 + 身份守卫 reaper（宁可不杀绝不误杀；up 先收死代） | 蓝本 R | 触发：跨会话存活资源面（常驻 server/容器）立项 |
| R-103d | penguin 3ff14161 | 桌面统一更新模态框（检查→确认→进度→重启） | 蓝本 R·弱（产品轨） | 触发：用户提出更新摩擦；wudao desktop 现 0 updater |

**负裁决 18 项**：goose G1（批量确认协调器——单进程单槽停泊无此问题面，agent-driver.ts:1316/1797、loop.ts:2240-2250）、G2（openai delta 名——wudao :762 已是修正后语义）；OH O1（planner 子会话——M37 plan mode 单进程更严更强）；qm Q2（Memorable+溯源 prompt——wudao pending 三纪律+user-scope 强审是结构门）、Q3（principal 搜索——多租户面）、Q5（docker 探针）、Q6（pane density）；openwork W1（子权限上浮——ω-4e asker 证据链领先）、W3（原子 receipt——mission.ts:280 已有）、W4（单 system 消息——结构性恒单条）、W5（密钥遮蔽产物面）、W6（evals 分区恒等式——无共享清单 hazard）+ UI/CI 群 15 commit 归并负裁决；penguin P2（gpt-5.6 detail——无 gpt 面，数据注记）、P4（UI×2）；MiMo M1（chore×2，源自已否族）；prime R1（lstart 时区——wudao 租约 {pid,at,gen} 无指纹，方向 fail-closed）、R2（CI/chore×2）。

**结论**：本批 54 commit 中实现级 32 个，仅 1 案立案——且不是 parity：penguin 的一句话边界规则（策略 > hook-allow）被放大为 wudao 自己的"按源分级的 hook 授权模型"，修正对象是 wudao 亲验出的**内部文档互相矛盾 + 三层 bypass-immune 防线可被一个 agent 可写的 hook 静默**的真实缺口。蓝本 3+1 均带明确触发条件入库。历史负裁决（goose/OH 前批 6 候选、MiMo compaction-projection 族、prime RLM 族、openwork web UI 群）无翻案，新增量均未改变其前提。

