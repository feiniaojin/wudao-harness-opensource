# 130 — cua / Octop / deepagents 增量裁决（2026-09-26 → 09-29）

> 输入：三仓自 2026-09-26 起的新提交——`cua`（+100，computer-use driver/agent）、
> `Octop`（+20，腾讯系国产 agent 平台）、`deepagents`（+17，LangChain 深 agent，增量集中在
> `libs/talon` 聊天网关）。方法：`git log --since` 通览聚类 → 纯依赖/CI/文档/发布 chore 剔除 →
> 关键 commit 读 diff 与 commit body → 只报读到代码的真机制，引用 hash。
>
> 防误报基线（wudao 已有面）：new_context 上下文轮转（窗口链+WorldState 差分）、预留感知压缩、
> search_history/note_write/context_remaining、跨会话 continue_task、LaunchAgent 离线唤起、
> quota-park、AIMD 并发门、流抢占、持久 python kernel、todo 板、分支/fork、崩溃恢复 admission、
> 电脑操作八工具+AX 观察树、五层权限管线（bypass 免疫步骤）、canonical serializer+前缀字节断言。

---

## 0. 增量概览

| 仓 | 提交 | 聚类 | 本报告取/舍 |
| --- | --- | --- | --- |
| cua | 100 | ① jev-use 有界决策环（RFC #4268：candidate sources + task spec + native AX 候选 + S1 双模态，7 个 feat/refactor）② recording 状态采集预算化 ③ 会话生命周期（idle 回收隐式重建、轨迹录制归属会话）④ 感知扩展热更新 ⑤ 平台驱动修复流（X11/Wayland/Hyprland/Windows 提权/macOS AX，~60 个 fix） | 取 ①②③④ 与"效果确认"类修复；⑤ 平台细节全舍（wudao 非 driver 层竞品） |
| Octop | 20 | ① DB 迁移幂等（v18 经 helper 应用）② 团队聊天流式 UI（成员活跃位、思考折叠、工具状态文案）③ 用户/角色/邀请产品面 ④ 边界加固（端口、审计 limit、workspace 根路径 guard） | 产品面全舍；①④ 记原则；② 记一条 UI 状态机 |
| deepagents | 17 | 全部在 talon（聊天网关）：① `/context-doctor` 上下文审计命令 ② cron 表达式+`until` 过期+作业 GC ③ 定时运行的历史读/写范围分离 ④ 远程沙箱 CompositeBackend 路由 ⑤ 发送者配对（pairing）准入+跨聊天撤销 ⑥ `/model` 每聊天换模型（含 summarizer 槽位跟随）⑦ 安全 preflight skill | ①②③⑥ 机制可迁移；④⑤⑦ 当前形态不适用但各有一条可记语义 |

三仓合计取 9 项机制裁决（引进 6、已等价 2、跳过若干，见 §4 汇总）。

---

## 1. cua（+100）

### C1. jev-use 有界决策环：候选集选择取代自由动作生成 —— **引进**

- **问题定义**。computer-use 的失败模式是模型幻觉坐标/控件/动作参数。jev-use 把"模型生成动作"改为"模型从 harness 派生的候选集里选一个 ID"，配套任务 spec 声明预算与允许的动作种类，并用独立 oracle 验证结果。RFC 明言 Non-goal："No free-form actions, coordinates, tool names, or generated text from the model"（`rfcs/4268-jev-use-native-candidates.md:1-120`）。
- **机制摘要**（`8bed9fd1b` #4270、`6a70aeffe` #4288、`07e4130e5` #4290、`705749639` #4295、`7a8212190` #4205、`0e75660ce` #4255）：
  - **CandidateSource 接口**：一个观察 → 若干完整可执行候选。三种源：`BrowserSemanticSource`（get_browser_state 快照 + 页面 ref）、`VisualRegionSource`（OmniParser 校验区域 + capture 绑定点击）、`NativeAccessibilitySource`（get_window_state 原生 AX 元素 + element_token）。`libs/cua-driver/examples/jev-use/python/sources.py:84`（Protocol）、`:50-70`（`Candidate`：id/description/tool/冻结参数/capture_id/source/snapshot_id/**risk 类别集**）。
  - **稳定候选 ID**：`ax:<role_class>:<slug(label)>`——由角色类+标签+可操作祖先路径派生，**永不用 element_index**，同一控件跨快照保持同 ID（`examples/jev-use/python/native.py:34`）；平台原生角色在 runner 侧映射到封闭 role class 集合（driver 不做归一化）。
  - **模型只见 ID+描述**；工具名与实参留在 runner（`sources.py` 模块 docstring）。保留候选 `reobserve`/`abstain`（`core.py:251-252`）。
  - **观察-动作绑定**：element_token 绑定生成它的那次快照；视觉点击必须携带派生区域的那个 `capture_id`。
  - **Task spec**：goal、参数（secret 标红）、step budget、allowed_action_kinds、form 状态摘要（`empty`/`contains_required_token`/…）、成功 oracle（fixture 的 `/state` 端点，而非截图或动作响应）（`examples/jev-use/python/tasks.py:92-110,199`）。secret token 在观察/outline/视觉文本里统一替换为 `[verification token]`。
  - **模型身份入证据**：决策响应的 model 字段为 `<adapter>[@<revision>]:<modality>`，从 HF cache 快照路径或 `--local-dir` 元数据派生（`7a8212190`）。
- **与 wudao 对比**。wudao 电脑操作八工具+AX 观察树是"模型自由生成动作+观察树供读"。候选集模式是决策空间的收窄：幻觉动作在合同层不可能。wudao 已有等价的一半（观察树=候选源的原材料；element/snapshot 绑定思想与 wudao 的路径逃逸防护同族），缺的是"枚举-选择"合同与 oracle 校验。
- **裁决：引进**。超越点：(a) 只对**电脑操作 lane 的高风险动作**（点击/输入/提交）开"候选集模式"，读类观察仍走自由模式，避免把通用 agent 拘死；(b) `Candidate.risk` 类别集直接喂 wudao 五层权限管线（ask/deny 规则按 risk 而不是按工具名）；(c) 稳定 ID 用"角色+标签+祖先路径"派生，使多轮间模型引用同一控件不需要重数 index；(d) oracle 用**读回应用状态**（AX value/DOM state）而非截图 diff，对接 wudao 的验证器思路并给出可测断言。

### C2. 提供商请求金样（provider-request golden）—— **已等价（补一层测试）**

- **问题定义**。重构决策环时不得改变发给模型/提供商的请求字节与候选表。
- **机制摘要**（`8bed9fd1b` 测试半）：重构前从 main 捕获精确请求 JSON 落盘为 `fixtures/jev-provider-request-golden-{python,typescript}-v1.json`（6338/2189 行），重构后用金样证明 legacy 与新入口产生**字节一致**请求（`examples/jev-use/python/tests/provider_request_golden.py`）。
- **与 wudao 对比**。wudao 的 M24 不变量（canonical serializer+所有前缀断言走它）就是这一范式的内建版，且更强（前缀稳定=缓存命中）。
- **裁决：已等价**。超越点：wudao providers 层可补"请求金样"测试形态——把金样从"前缀"扩到"全请求形状"，覆盖 reasoning_effort/stream 参数序列化，防适配器重构悄悄变请求。

### C3. 录制/观察的 WalkBudget：AX 遍历预算化与忙判定 —— **引进**

- **问题定义**。录制的每个动作前后各跑一次**无界同步 AX 遍历**，含被拒绝未派发的动作；慢响应的 Tk 窗口上一个录制点击花 33s（`5b3d48dfd` #4215，Fixes #4213）。
- **机制摘要**：
  - 每轮状态采集走共享 `WalkBudget`（`start_recording state_timeout_ms`，默认 1000，同 get_window_state），三平台（macOS AX/Windows UIA/Linux AT-SPI）共用；遍历字段（truncated、truncation_reason、nodes_visited、nodes_pending、walk_elapsed_ms、timeout_ms）复制进 evidence.json（`rust/crates/cua-driver-core/src/recording.rs:106`）。
  - 公共代码跑 hook 并加**硬兜底 budget+1s**；停止响应的 provider 被放弃并归类 `state_capture_timeout`（recording.rs:296）；同一 walk 在途时后续同 pid walk 归类 `state_capture_busy` 而**不叠线程**（recording.rs:262）。
  - **不消费的拒绝预测**：`predict_action_refusal` 只读判断 capture 绑定动作是否会被 admission 拒绝，返回稳定 wire code，且拒绝是单调的（过期/被取代的 capture 不会重新可用）——调用方用它跳过不可能派发的动作的昂贵取证（`capture_registry.rs:1186-1215`）。
  - 派发前被拒的动作跳过状态遍历但保留截图；`include_accessibility_tree:false` 可关状态只录视频。
- **与 wudao 对比**。wudao AX 观察树没有公开的遍历预算语义（基线只列"AX 观察树"）。cua 的教训直接适用：观察是工具调用路径上的同步开销，无界=偶发分钟级卡死。
- **裁决：引进**。超越点：(a) wudao 观察树 walk 一律带预算并把截断字段作为**一等证据**随观察返回——模型可见"这棵树被截断了、为什么"，可主动 reobserve 子树；(b) 同 pid 在途 walk 判 busy 而非排队，配合 C5 的条件等待；(c) "单调拒绝预测"思想移植到 wudao 的权限/准入：预测不消费、拒绝不回潮，用来跳过注定失败动作的取证与副作用准备。

### C4. 会话 idle 回收后的隐式重建（原子迁移+复活钩子）—— **引进（语义）**

- **问题定义**。idle 清扫结束未命名会话后，后续所有需要会话的调用被拒，且拒绝文案让调用者去"复用一个从未有过的标签"，agent 因此死循环（`b0842f526` #4283，Fixes #4256）。
- **机制摘要**。idle 清扫给被回收的未命名会话打标记；该 transport 的下一个需要会话的调用**通过与 start_session 相同的原子迁移**开新 episode：清理必须完成、tombstone 在 admission 锁下清除、revive hooks 恢复 overlay 状态；旧 episode 的快照/element token/授权/录制保持退役不复活。命名会话、显式结束、transport 退出仍走 resurrection guard。拒绝文案改为**点名可行的恢复路径**（命名会话按名重启或换新标签；未命名会话直接 start_session 不带标签）。
- **与 wudao 对比**。wudao 有崩溃恢复 admission。缺的是两条产品级语义：①隐式重建必须走与显式创建**同一条原子路径**（含 revive hooks），不能开旁门；②终结性拒绝必须内嵌"下一步怎么做"。
- **裁决：引进（语义）**。超越点：把"拒绝即导航"定为 wudao 会话/恢复层的文案合同——所有 terminal 拒绝（会话终结、quota-park、AIMD 门）必须携带可执行的恢复指令，且该指令由产生拒绝的同一组件生成（防漂移）。

### C5. 条件化等待 + 按目标负缓存 —— **引进（小）**

- **问题定义**。Chromium 打开 AXManualAccessibility 后固定 sleep 500ms 再快照：负载高的机器不够（树未生成→空观察），空闲机器浪费；反复快照死树的应用每次 9s（`1e93424e5` #3783）。
- **机制摘要**。100ms 轮询、4s 预算、预算中途重设属性；仅在**观察到**物化时才按进程生命周期缓存；超时记录在案，重试至多 3 次、间隔 ≥30s。仅 Chromium 路径等 AXWebArea，接受旧属性的应用不进轮询。
- **与 wudao 对比**。wudao 电脑操作有等待语义但未见成文的"等待一律条件化+预算化+失败负缓存"规则。
- **裁决：引进（小）**。超越点：把这三件套（条件谓词、预算、按目标负缓存+退避）写成 wudao 驱动层的通用等待原语，所有"等窗口/等前台/等进程退出"复用；同类修复佐证：Linux `kill_app` 成功仅在**进程退出后**上报（`3470e230a` #4281）、升起的窗口在其所在 display 上验证而非全局序（`0a91a1186` #3785）——"成功=效果确认，不是命令发出"。

### C6. 轨迹录制归属发起会话 —— **跳过**

- **问题定义**。recorder 是 daemon 全局的：录制开着时机器上**任何**会话的非只读调用都写进录制（含无关 CLI 的 end_session 拆除），轮次编号取决于无关活动，回放会重放外来生命周期调用（`758488e58` #3632）。
- **机制摘要**。turn 预约改为按派发调用的 runtime session id 门控，所有权判定与预约同锁执行；匿名录制保持全局；start/end_session 永不录制。
- **与 wudao 对比 / 裁决：跳过**。wudao 无录制子系统；M9 sidechain 隔离已含"每条轨迹归属其会话"的思想。若将来做行为录制/回放，直接采纳"所有权同锁"规则。

### C7. 感知扩展按次指纹热更新 —— **引进（机制）**

- **问题定义**。SDK runtime 在建工具注册表时一次性解析 cua-perception 客户端；运行中的 daemon 装完扩展仍报 `not_installed`，升级/卸载也不生效，直到重启（`e8777e6d6` #4197，Fixes #4193）。
- **机制摘要**。`parse_visual_regions` 持 `PerceptionClientHandle`；每次 parse 前读**廉价安装指纹**（activation 指针内容+指针元数据、扩展目录、活跃版本清单、所有权记录、发布者信任记录），指纹变化才重跑完整启动校验；被替换的客户端不取消——在途 parse 在它启动时的版本上跑完。
- **与 wudao 对比**。wudao 的 MCP/skill 重载在 M11 范围，尚无此模式。
- **裁决：引进（机制）**。超越点：wudao 的 MCP server/skill 热更新采用同一三段式——使用前廉价指纹、变化才全量校验、在途调用不中断（版本钉在调用开始时）；指纹含信任记录，与 wudao 的工作区信任门对齐。

### C8. 其余 cua 提交 —— **跳过**

~60 个平台驱动修复（X11 DirectColor/热点锚定/前台判定、Hyprland 分数缩放、Windows 提权令牌/签名者解析/UAC、macOS set_window_frame/录制收尾）与 fixture 细节（`3937539c0`、`43328a558`）：真实但属 driver 层排障，wudao 电脑操作走 AX 树+八工具，不逐坐标排障，无可迁移机制。`78c42a38a`（证据仅为截图时跳过 verifier AX walk，expectation.rs +38/-11）是"取证成本匹配证据类型"的好细节，随 C1 的 oracle 思路一并吸收，不单独立项。

---

## 2. Octop（+20）

### O1. 可选表迁移走幂等 helper（旧备份恢复不炸）—— **跳过（记原则）**

- **问题定义**。raw SQL v18 alter `user_invites`，而 pre-invite 时代的物理备份里这表不存在，恢复即失败（`6cf61fa4` #1183）。
- **机制摘要**。v18 改经 `_ensure_user_role_schema` 幂等 helper 应用（`src/octop/infra/db/migrate.py:1839-1850` 的 run_migrations 分流 + `:1627/:1671` 的水位对账路径），水位断言 17→18。
- **与 wudao 对比 / 裁决：跳过**（wudao 无 SQL 迁移层）。原则等价物：wudao 会话 JSONL 的 schema 演进同样要求"旧格式恢复不失败、修复幂等"——写进会话格式演进 checklist。

### O2. 团队聊天成员活跃位跨工具间隙 —— **跳过（记一条状态机）**

- **问题定义**。多 agent 房间里 host `done` 释放输入框后，成员在工具轮间隙（tool_call→tool_result 之间无 token 流）是否"在说话"的判定会闪断（`0c57dbc8` #1181 测试锁定；`9a13f53f` 去重）。
- **机制摘要**。`chatStore.teamStream.test.ts:818-860`：成员进入 liveSpeakers 后，经 tool_call_chunk/tool_result 间隙保持，仅成员自身 `done` 移除。
- **裁决：跳过**（UI 细节）。若 wudao 做多 agent 可视化，"活跃位=自上次 done 以来该成员仍有未完轮"这一状态机直接抄。

### O3. 对外文案隐藏内部工具名 —— **已等价**

- `8082add6` #1182：实时过程提示固定文案"正在调用工具/Calling tools"，不再暴露 `read_file`/`execute` 等内部名（`AssistantProcessSummary.tsx`）。wudao 已有"对外文案写用户收益不写实现术语"的既定红线，等价。

### O4. workspace 根路径 containment guard —— **已等价**

- `a3851ea7`：`realpath` 后先 `startswith(驱动器根/posix 根)` containment，再 `isdir`（`src/octop/infra/users/resource_policy.py:124-138`，CodeQL 要求的顺序）。wudao M2 工作区边界+路径逃逸防护已覆盖；顺序细节（realpath→前缀→stat）可对照自查。

### O5. 其余 —— **跳过**

端口/审计 limit 边界（`f2d0baeb`、`eb007ee4`，普通加固）；角色模板/邀请快照/头像（`ac8c2331`）、企查查 OAuth+API Key（`9be32b03`）、团队房间默认折叠 thinking（`0322d09d`）、登录 remember-me/密码框锁图标（`09d72e60`、`95a669b8`）、README_CN CLI 表同步（`1711bd2e`，`octop memory list/slim` 命令本身早于本窗）——产品面，无 harness 机制。

---

## 3. deepagents（+17，全在 talon）

### D1. `/context-doctor`：注入上下文的只读 token 审计 —— **引进**

- **问题定义**。聊天里无法回答"我的上下文被什么占了"：system prompt/memory/skill 索引/工具 schema（含 MCP）/对话各占多少，与提供商实报的差多少。
- **机制摘要**（`60c0228aa` #6557；核心报表器 `libs/code/deepagents_code/context_doctor.py` 为既有，本窗是聊天侧接线）：
  - 新 `libs/talon/deepagents_talon/context_doctor.py`（133 行）：`render()` 读当前会话 checkpoint，memory/skill 用各自 middleware 的 `abefore_agent` 重放得到**真实注入内容**，工具 schema 经 `collect_tools_from_agent` 收集（含 MCP）。
  - **对话估算对齐模型所见而非持久历史**：`_usage()`（context_doctor.py:111-131）遇 `_summarization_event` 时按 `[summary, *messages[cutoff:]]` 估算——压缩后的口径；提供商数取最后一条 AIMessage 的 `usage_metadata.input_tokens`。
  - 只读合同：不调模型、不改历史、不打断在途工作；10s 超时；失败给通用文案不泄内部错误；行 detail 截 240 字符；**报数量不报内容**（host.py `_context_doctor`，runtime 经 `ContextDoctorRuntime` 可选能力协议）。
- **与 wudao 对比**。wudao 有 `context_remaining`（余量工具），但那是"还剩多少"；这是"被什么占了"的**构成账单**，且估算口径=投影后口径。
- **裁决：引进**。超越点：(a) 账单按 wudao 四层 Context 分列（system memoized 段/工具前缀/历史投影/每轮重算段），与 canonical serializer 共用同一序列化路径——**诊断口径=缓存断言口径**，账单本身就是前缀稳定性的一次免费自检；(b) 附提供商实报数与本地估算的偏差，漂移即序列化器 bug 的信号；(c) 保持"数量不内容"红线，避免审计工具变成历史泄露面。

### D2. cron 表达式 + `until` 过期 + 作业 GC —— **引进（部分）**

- **问题定义**。四种调度形（in/every/at/daily at）表达不了"工作日每 15 分钟""每月最后一个周五"，也停不下来；一次性任务跑完躺 30 天 retention（`71ae3f69b` #6526）。
- **机制摘要**：
  - 自研解析器 `cron/expression.py`（330 行）覆盖 Vixie cron 全集+`L/LW/NW/NL/N#K`，**复用既有 `_localize` DST 规则**（春跳空/秋重复小时与 daily at 行为一致）；下次运行搜索 50 年封顶；解析结果进有界 LRU（表达式来自 agent，当不可信输入）。
  - `until`（含端点）：创建/编辑时拒绝早于首跑的 until；窗口内的跑可迟至 5 分钟启动（`_UNTIL_GRACE`，jobs.py:64，吸收调度延迟）；错过更久的（停机跨过 until）**丢弃不补投**（jobs.py:1280：`now - _UNTIL_GRACE > job.until`）；暂停的作业照样过期。
  - `discard_finished`（jobs.py:1092）每 tick 开头清扫永不复跑的作业；因 tick 内串行执行，不会扫掉在跑的；**最后一次跑失败的保留**（list_jobs 还能示错）直到 retention 清理。
  - `create_job`/`edit_job` 返回 `upcoming` 未来 3 次运行（tools.py:53,121,166）——agent 可自查调度是否符合用户意图。
- **与 wudao 对比**。wudao 有 LaunchAgent 离线唤起，但基线未含 until 语义/作业 GC/upcoming 自校验。
- **裁决：引进（部分）**。完整 Vixie cron 按需；必收四件：①until 的 grace/drop 规则（迟投不如不投）；②错过即弃不补投；③终局作业自动 GC+失败者保留可观测；④`upcoming` 前置给模型自校验（对接 wudao 的 todo 板/验收契约思想）。超越点：wudao 的 until 判定放在 LaunchAgent 唤起侧而非进程内 tick，离线跨过 until 的唤起直接静默取消并留一条审计记录。

### D3. 定时运行的历史读/写范围分离 —— **引进**

- **问题定义**。conversation 工具每轮注册，但只有交互轮设置历史范围 → 定时跑里 `list_conversations` 直接抛错；而若简单补上范围，定时跑的 checkpoint 又会被归档进聊天历史污染会话（`e70cf0926` #6583）。
- **机制摘要**。拆两个 contextvar：`_HISTORY_SCOPE`（读范围）与 `_ARCHIVE_SCOPE`（写范围，runtime.py:218/1709-1719）。定时跑（`trigger=="cron"`）经 host 的 `_scheduled_history`（host.py:1076-1086）拿到**起源聊天的只读范围**（按 job.origin 的 channel key），但 `_ARCHIVE_SCOPE` 置 None——自身 checkpoint 不归档；`delete_conversations` 在有读无写时直接拒绝（runtime.py:1745-1746："Scheduled runs cannot delete conversations"——无人在场给显式指令）。
- **与 wudao 对比**。wudao 有 search_history（跨会话检索）与 LaunchAgent 离线唤起，但基线无"后台运行对起源会话的能力拆分"。
- **裁决：引进**。超越点：wudao 后台/离线运行统一拿"起源会话只读投影"（search_history/note_write 可用、写会话与删除拒绝），且后台运行的自身轨迹写独立 sidechain 不进用户会话 JSONL；"无人值守即禁止删除类操作"写成权限管线的第六层判定条件（与 bypass 免疫步骤同级）。

### D4. 远程沙箱的 CompositeBackend 路由 —— **跳过（记一条不变量）**

- **问题定义**。shell/文件工具始终跑在操作者主机；想要远程沙箱但不给 agent 自我批准的能力（`b5f22b01a` #6574）。
- **机制摘要**。`sandbox.py`（203 行）：`open_sandbox`（:66）宿主生命周期内起一次沙箱，关闭时删除自建的、保留 attach 的；`sandbox_backend`（:101）路由**默认全走沙箱，仅 `skills/`、`memory/` 走宿主 `FilesystemBackend(virtual_mode=True)`**——`tools.json` 等 assistant 状态从沙箱工具不可达，agent 无法改写自己的批准状态；启动 fail-closed（未知 provider/缺凭证/setup 失败即退出，绝不回落本机）；`_Handoff`（:127）处理"取消 asyncio.to_thread 不停线程"的沙箱泄漏。
- **与 wudao 对比 / 裁决：跳过**（本机 harness，远程沙箱不在范围）。记一条不变量：**harness 自有状态（权限规则、工具配置）必须落在 agent 可写工具的 reach 之外**——wudao 五层管线的规则存储位置按此审计。

### D5. 发送者配对（pairing）准入与撤销追进 —— **跳过（记撤销语义）**

- **问题定义**。每个新 DM 发送者都要改 env 重启；公开 DM 面又不能变成猜码面（`135e84948` #6579、`90cd46383`、`a31b31009`、`6744083d1` #6592）。
- **机制摘要**。`pairing.py`（831 行）：请求者绑定的一次性码（`secrets` 生成、去易混字符字母表 :46、TTL 1h :50、每通道 pending ≤16 :51、`hmac.compare_digest` 比较）；码**只在操作者面接受**，陌生者无处可猜；store 0600、单锁读改写+原子替换、读拒 symlink/超限、读不进即一个不放（fail-closed，:207）；配对者等同操作者的 agent 访问但**成不了操作者**。`6744083d1` 把配对扩展到所有聊天，撤销随之追进：host 记 `_turn_senders`（每会话最新轮的发起者），revoke 取消其 DM+其发起的每个会话；`CronOrigin` 增 `sender_id`（runtime 从请求 metadata 填，定时跑创建的 job 经 `cron_origin_sender_id` 传递），revoke 暂停其创建的全部 job。
- **与 wudao 对比 / 裁决：跳过**（单机产品无聊天准入面）。记撤销语义：**撤销一个主体必须同时终止其在跑运行+暂停其创建的后台任务**（wudao 的权限撤销/quota-park 触发时按此清单执行：在途流、后台任务、LaunchAgent 项）。

### D6. `/model` 每聊天换模型：summarizer 槽位跟随 —— **已等价（核对一点）**

- **问题定义**。换模型若只换主调用，Deep Agents 的 summarizer 在自定义中间件之前跑、仍按启动模型的窗口估上下文（`40873baa8` #6577）。
- **机制摘要**。`model_selection.py`（294 行）：每聊天选择随 AgentRequest 到 runtime，模型首次被选中才构建并缓存，`ModelSelectionMiddleware` 把它换进**每次**主 agent 模型调用（不重编译图）；`SelectedModelSummarization`（:207）接管 summarizer 槽位，使**上下文预算与压缩阈值跟随所选模型**；可选集从已装 provider 包+Talon 自身环境凭证**发现**而非配置，输入不可信故精确匹配目录后才构建。
- **与 wudao 对比 / 裁决：已等价**（provider 管理轨已闭环）。核对点：wudao 切 provider/模型时，压缩触发阈值与窗口预算是否随之切换——若当前按启动时定死，按此补一条"预算跟模型"联动测试。

### D7. 安全 preflight skill —— **跳过**

- `86923e160` #6587：advisory 的 `safety` skill（secrets 处理/暂存与推送目标/破坏性 Git/Docker/依赖供应链检查清单），0600 安装、不覆写操作者自定义（`defaults/skills/safety/SKILL.md`）。是内容不是机制，且明言"guidance, not a tool permission"。wudao 权限管线是硬边界，不需要降级为劝告层；若要默认安全清单，归 skill 内容库决策。

---

## 4. 汇总裁决表

| # | 特性 | 来源 commit | 裁决 | 一句话 |
| --- | --- | --- | --- | --- |
| C1 | jev-use 有界决策环（候选集+稳定 ID+oracle） | cua `8bed9fd1b` `6a70aeffe` `07e4130e5` `705749639` `7a8212190` | **引进** | 电脑操作高风险动作收窄为"从 AX 派生候选集选 ID"，risk 集喂权限管线，oracle 读回状态验证 |
| C3 | AX 遍历 WalkBudget+忙判定+单调拒绝预测 | cua `5b3d48dfd` | **引进** | 观察树 walk 预算化（截断字段入证据）、同 pid 在途判 busy、拒绝预测跳过昂贵取证 |
| D3 | 定时/后台运行的历史读写范围分离 | deepagents `e70cf0926` | **引进** | 后台运行拿起源会话只读投影、自身轨迹不归档、无人值守禁删除 |
| D1 | `/context-doctor` 注入上下文构成账单 | deepagents `60c0228aa` | **引进** | 按四层 Context 分列 token 构成，口径=投影后=canonical serializer，附提供商实报偏差 |
| C4 | 会话 idle 回收隐式重建+拒绝即导航 | cua `b0842f526` | **引进（语义）** | 隐式重建走与显式创建同一条原子迁移；terminal 拒绝必须内嵌可行恢复路径 |
| D2 | cron `until` 过期+作业 GC+upcoming 自校验 | deepagents `71ae3f69b` | **引进（部分）** | grace 5min/错过即弃/终局 GC 留失败者/返回未来 3 次运行供模型自查 |
| C7 | 扩展按次指纹热更新 | cua `e8777e6d6` | **引进（机制）** | 使用前廉价指纹、变化才全量校验、在途调用钉版本跑完 |
| C5 | 条件等待+按目标负缓存；成功=效果确认 | cua `1e93424e5` `3470e230a` `0a91a1186` | **引进（小）** | 等待一律条件化+预算化+失败退避；kill/raise 类成功以效果为准 |
| C2 | 提供商请求金样 | cua `8bed9fd1b`(test) | 已等价 | wudao 前缀断言更强；可补 providers 层全请求形状金样 |
| D6 | 换模型时压缩阈值跟随 | deepagents `40873baa8` | 已等价 | 核对 wudao 切 provider 时窗口预算/压缩阈值联动 |
| O3 | 对外文案隐藏内部工具名 | Octop `8082add6` | 已等价 | 与"文案写收益不写实现术语"红线同 |
| O4 | workspace 根 containment guard | Octop `a3857ea7` | 已等价 | M2 路径防护已覆盖，可对照 realpath→前缀→stat 顺序 |
| C6 | 轨迹录制归属会话 | cua `758488e58` | 跳过 | 无录制子系统；做录制时采纳所有权同锁规则 |
| C8 | 平台驱动修复流 | cua ~60 commits | 跳过 | driver 层排障，wudao 走 AX 树不逐坐标排障 |
| D4 | 远程沙箱 CompositeBackend | deepagents `b5f22b01a` | 跳过 | 记不变量：harness 自有状态必须在 agent 可写 reach 之外 |
| D5 | 发送者配对准入/撤销追进 | deepagents `135e84948` `6744083d1` 等 | 跳过 | 记撤销语义：撤主体=终其在跑运行+停其后台任务 |
| D7 | 安全 preflight skill | deepagents `86923e160` | 跳过 | 内容非机制，劝告层不取代 wudao 硬权限 |
| O1 | 迁移幂等 helper | Octop `6cf61fa4` | 跳过 | 记原则：JSONL schema 演进旧格式恢复不失败 |
| O2 | 团队聊天活跃位跨工具间隙 | Octop `0c57dbc8` | 跳过 | UI 状态机，做多 agent 可视化时抄 |
| O5 | Octop 产品面/加固杂项 | Octop 其余 7 commits | 跳过 | 角色/连接器/登录等，无 harness 机制 |

**优先级建议**：C1 与 C3 同属电脑操作执行可靠性，可并成一个弧（观察预算→候选集决策→oracle 验证）；D3+D2 同属后台任务语义，并入 LaunchAgent/后台任务轨；D1 独立小弧（诊断口径=序列化口径）；C4/C5 是会话与驱动层的两条语义规约，随相关弧顺带落地。
