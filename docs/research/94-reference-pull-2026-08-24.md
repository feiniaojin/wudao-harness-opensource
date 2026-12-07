# 94 — Reference pull + incremental findings (r9)

**日期**: 2026-08-24 · **Agent**: r9 reference-pull · **范围**: 全部 28 个参考项目 `git fetch` + `pull --ff-only`（跳过 4 个重复项与 `wudao-harness/` 自身），对新增 commit 做零信任增量调研（读 diff，不信 commit message）。延续 91 号报告（r6）的结构与基线。

**网络说明**: github.com 直连超时，全部走 `git -c http.proxy=http://127.0.0.1:10808 -c https.proxy=http://127.0.0.1:10808`（逐命令注入，未改任何持久 git 配置）。**最终 0 个 fetch/pull 失败**，全部 ff-only 干净落地，无本地分叉。

**总量**: 28 pulled / 11 updated / 17 unchanged / 0 failed。

## 项目总表

| 项目 | 更新? | old → new HEAD | +commits | 一行主题 |
| --- | --- | --- | --- | --- |
| **CodeWhale** | 是 | 75dca2cfbe → 473954fd06 | 204 | v0.9.11：reasoning-only clean-stop 自动重试、流终态证明 fail-closed、子 agent 轮次上限显式化、最小能力上下文；其余大量 TUI/fleet/i18n/release 噪音 |
| **DeepSeek-Reasonix** | 是 | b9cf32f81f → 2fae7e1b16 | 2 | 会话目录修复重索引死循环（未变更投影跳过发布） |
| HarnessX | 否 | bf5f199ee6 | 0 | — |
| OpenHarness | 否 | 9b2efd795c | 0 | — |
| ai-agent-book | 否* | 85ec98f17b → 65ab89d22e | 1 | star history 图表（CI 噪音） |
| **awesome-agent-harness** | 是 | 6eafe16bfb → ee8a31381a | 1 | 目录加 12 个高星项目（链接级） |
| awesome-harness-engineering | 否 | 4af982a1a2 | 0 | — |
| **better-harness** | 是 | 32e1852039 → b97035ba60 | 2 | Studio artifact view 宿主生命周期稳定化 |
| claude-code | 否 | d010f77274 | 0 | — |
| claude-code-sourcemap | 否 | a8a678cb62 | 0 | — |
| **codex** | 是 | 1e6185e522 → 2161ec272a | 11 | content kinds 全链路标注（user.text/image/audio、additional_content.\<key\>）、归档线程树关闭已归档后代 |
| deepagents | 否 | 23b83ad50f | 0 | — |
| deepseek-harness | 否 | b150a551b8 | 0 | — |
| harness | 否 | cceac68ea1 | 0 | — |
| harness-books | 否 | fbf2b43e35 | 0 | — |
| harness-engineering | 否 | 226c8d35fb | 0 | — |
| harness-sdk | 否 | 1fd743a7fe | 0 | — |
| **hermes-agent** | 是 | 7a54ab22e6 → f293e7206b | 121 | 恢复会话重追加放大事故修复（load-time durability stamp）、压缩阈值跟随有效窗口、图片剥离单一策略、JPEG 质量阶梯；~70% bot-mode/desktop 噪音 |
| hermes-desktop | 否 | 3aaadb0107 | 0 | — |
| hive | 否 | 54fd8db4ed | 0 | — |
| **langroid** | 是 | 0e3e432b2b → 3dff72c23b | 10 | 工具来源污点追踪泛化（GHSA 级修复）、附件按线上序列化计入 preflight |
| learn-claude-code | 否 | f9e8b280f7 | 0 | — |
| learn-harness-engineering | 否 | e205c6f1d3 | 0 | — |
| mini-pi | 否 | e07a24857c | 0 | — |
| **nanobot** | 是 | 3852956a71 → 8344066696 | 17 | 用户可控 turn recovery（911 行 recovery.py：检查点 + 准入门 + followup 覆盖） |
| open-harness | 否 | 026e8d9cb8 | 0 | — |
| **opencode** | 是 | 3a31c4ea80 → 03bba464d4 | 14 | zen 请求体流式化六连改（两次 revert 后落定，抽 prepareRequestBody 纯模块） |
| **pi** | 是 | a1f955e9f4 → a69bef789b | 5 | 扩展工厂失败状态丢弃（commit/discard 事务化）、jiti 懒加载 |

\* ai-agent-book HEAD 变了但内容是 CI 生成的图表数据，按噪音处理。

## 更新项目的增量发现

### CodeWhale（204 commits，其中 ~75% 为 TUI/fleet/i18n/release/web 噪音）

**CW1 · reasoning-only clean-stop 有界自动重试 — 取（本轮第 1 优先，正中推理模型主轴）**
`d4ba2330b`（PR #5561）。推理模型（或 OpenAI 兼容 shim 路由）有时在**只吐出隐藏 reasoning 后就以干净 stop 结束回合**——协议完备、无正文、无 tool call、`stream_errors == 0`，传输层恢复路径根本看不到它，回合死在"the provider response was incomplete"，用户只能手动重发。
- 机制: turn 循环内 `reasoning_only_reprompts` 计数器，`MAX_REASONING_ONLY_REPROMPTS = 2`；命中条件 = 无 sendable 内容 + 干净 stop + 未达上限 → 清空 turn_error `continue` 重发请求。关键论证（commit message 原文）：**reasoning-only 响应没有持久化任何东西（裸 Thinking block 不可发送），所以重试是精确的 cached-prefix 重发——便宜、无前缀扰动**。`length`/`max_tokens` 停止**排除**（重试只会复现）；持续无答案的模型在上限后诚实失败。
- 证据: `crates/tui/src/core/engine/turn_loop.rs:616`（计数器）、`:1997-2017`（重试分支，注释把缓存代价讲透）、`:5158-5170`（`MAX_REASONING_ONLY_REPROMPTS` 与 `should_fail_no_sendable_content` 判据）；测试 `crates/tui/src/core/engine/tests.rs:18290+`（retried_and_recovers / length_stop_fails_without_retry / forever_is_bounded_then_fails 三态）。
- 对 wudao: 这正是 DeepSeek/GLM 走 OpenAI 兼容端点的真实失败模式（reasoning_content 有、content 空、finish_reason=stop）。落点在 `packages/core/src/loop.ts` 的模型响应分类处 + providers 层：sendable-content 判定 → 干净 stop 且空 → 有界（2 次）精确重发 → 上限后类型化失败 transition。三态测试可直接照抄。

**CW2 · 流必须有终态证明，空 continuation fail-closed — 取（与 CW1 成对）**
`8f0a65cef`。"Require terminal proof from Chat Completations streams and distinguish protocol frames from answer/tool/reasoning content." SSE 里只有 `": provider heartbeat"` 注释帧然后 EOF——旧实现把这当成完整响应，回合在 tool result 之后没有可发送的 assistant step 却产出**假的 Completed receipt**；现在产出**持久的 failed turn**。
- 证据: `crates/tui/src/client.rs:4288+`（`chat_stream_eof_without_done_or_finish_reason_is_error`：wiremock 只回心跳注释帧，断言 error）。
- 对 wudao: `packages/providers` 的 SSE 适配器需要同款不变量——**EOF ≠ 结束；`[DONE]` 或 `finish_reason` 才是终态证明；注释帧/心跳不是内容**。与 CW1 合起来就是一套完整的"响应完整性判定"规格：终态证明（CW2）→ 有 sendable 内容？（有→正常；无→干净 stop 重试（CW1）/length stop 诚实失败）。

**CW3 · 子 agent 轮次上限：默认无界、0 为哨兵、进度标签诚实 — 取（M9 设计输入）**
`372df9024` + `8a9234b30`。反向修正：**删掉所有隐藏轮次上限**，"Match Codex and GrokBuild by leaving delegated model loops unbounded by default"。规则：`None`/`0` = 无界；正数 = 操作员显式 opt-in 上限（clamp 到硬天花板 `MAX_SUBAGENT_STEPS = 2_000`）；进度标签在无分母时打 `step {n}` 而非 `step {n}/0`。
- 证据: `crates/tui/src/tools/subagent/mod.rs:245-275`（`resolve_max_steps`、`format_step_counter`）、`crates/tui/src/fleet/worker_runtime.rs:1114`（0 语义：显式 0 时以 exec.max_turns 为准而非 min 截断）、`config.example.toml:1536`。
- 对 wudao: M9 Task 工具的 `maxTurns` 语义——三个生产 harness（Codex/GrokBuild/CodeWhale）收敛到"默认无界 + 显式 opt-in"。wudao 若给 child 默认上限，必须写进文档并给出关闭路径；标签/事件里"无界"要有显式表示。

**CW4 · 最小能力上下文：注册即声明所需宿主能力位集 — 取-minor（M9/M11 扩展缝的表述方式）**
`643b76c5f`。`CommandCapabilities(u16)` 位集（SESSION/MODEL/COST/MODE_POLICY/SYSTEM_PROMPT/SKILLS/WORKSPACE/PRESENTATION/MEDIA），上下文命令注册时**声明精确能力集**，dispatcher 只填充声明过的槽位，缺失能力 fail-safe；纯 handler（只吃参数）完全绕过宿主上下文构造。证据: `crates/command-contract/src/handler.rs:13-50`。
- 对 wudao: 这是 child `ToolUseContext`（no-op setter 集）的更强表述——**能力不是"给了什么 setter"，而是"声明了什么位"**。M9 落地时可作为 ToolUseContext 的类型化能力声明的参考形态；现在不急。

**CW5 · 其余 — 舍/记录**
`f3ea03d37`（workflow 拒绝派发的类型化呈现 + 有界台账 + 饱和计数）——wudao 确定性 workflow（M11）时回看；`10c480a75`（账户凭据 OS keyring → 0600 文件自动 fallback，容器/SSH 可用）——CLI 凭据存储时参考；`aa530832f`（portable config bundles 导入导出）——记录；v0.9.11 release/fleet/i18n/TUI modularization（`44cd64bbe`/`be125d5eb` 把 compaction flow 从 composition root 拆出）——TUI 工程噪音；RSA PEM 测试夹具运行时拼装防 secret scanner——有趣的卫生技巧，一句话记录。

### hermes-agent（121 commits，其中 ~70% 为 bot-mode/desktop/gateway/update 噪音）

**H1 · 恢复会话整卷重追加放大事故：耐久标记在物化时打 — 取（session 不变量，本轮第 2 优先）**
`016ba66176`（#92231）+ 文档 `183e53656e` + 整理 `72ae855da5`。事故：恢复的会话从 state.db 加载消息 dict 时**不带持久化标记**，任何丢失"身份边界"的 flush 路径（压缩 durable-snapshot 收养、增量 tool-call 持久化、冷恢复 rotation preflight）把**整卷已加载 transcript 当新行重追加**。压缩循环再翻倍：事故会话 998 → 1995 → 3990 → 7981 行（15,962 活跃行 / 仅 472 条去重后内容）。
- 修法（"architectural chokepoint"）: `SessionDB._rows_to_conversation` 在**行物化时**打 `_db_persisted` 标记——"从耐久行构造出来的 dict 构造上就是已持久化的，无论哪个 caller 加载它、之后如何交给 flush"。下划线前缀键在所有 transport 发送前剥离（wire-safe）；压缩的组装副本**故意剥离**标记，保证轮换出的子会话仍然能落盘（#57491 不变量保持）。
- 证据: `hermes_state.py:776-790`（常量三处同步 + 循环导入说明）、`:11098-11110`（物化时打标）；测试 `tests/agent/test_load_time_durability_stamp_92231.py`（147 行）：常量同步、加载打标、**三循环放大复现（行数必须平坦）**、新尾部仍写入、压缩副本交接。
- 对 wudao: append-only JSONL 的等价不变量是——**从 store 加载的事件永远不能再进 append 路径**。wudao 的 cursor（lastFlushedIndex）与消息对象若在任何路径被重装（resume、compaction 收养、subagent sidechain 交接），就是同款事故。应加"reload→flush N 轮，文件行数平坦"的确定性测试。

**H2 · 压缩阈值跟随有效窗口；模型变体资格 = 精确表 — 取（providers 配置纪律）**
`933c209e96` + `7b89e17774`。两个同主题 commit：(a) 85% 压缩 autoraise 是为"别浪费 272K 小窗口"设计的；-900k 大上下文变体（~900K）继续 85%（~765K）会**把压缩推迟到远超用户配置**——变体保留全局 50% 阈值，`_is_codex_gpt54_or_gpt55()` 显式排除 -900k。(b) 变体资格判定改为**单一精确表**（sol/terra/luna、gpt-5.4、daybreak 别名 + 日期形 5.6 快照），删掉 family-prefix 匹配——前缀匹配会给不可路由的 -pro 拼出死变体；不合规别名（gpt-5.5-900k）**原样上送、在 API 诚实失败**，而不是静默剥后缀按 272K 基础模型跑；模型名校正器不得吃掉变体后缀。
- 证据: `agent/auxiliary_client.py:678-700`、`agent/model_metadata.py:2451+`、`tests/agent/test_arcee_trinity_overrides.py:96-120`（变体/基础阈值配对表测）。
- 对 wudao: `packages/providers/src/config.ts` + `models.ts` 能力矩阵的两条纪律：**按模型变体（有效窗口）而非家族解析压缩阈值**；**能力/变体判定是精确表 + 单一谓词 owner，禁止前缀推断，不合格 ID 诚实上送失败**。等 wudao 接入长窗口变体（DeepSeek/Qwen 长上下文 SKU）前落实。

**H3 · 图片剥离单一策略 owner + 陈旧 sidecar 必须随改写作废 — 取-minor（attachments × 压缩交叉，先记录）**
`b7544dba01` + `7ff2fe8bc9` + `c02fe6501b`。三件事：(1) 压缩的 demote pass 与 retire pass 各带一份图片剥离逻辑，**副本已经漂移**——retire 会丢弃 `api_content` sidecar，demote 不会，留下一份 exact-wire 副本供 replay **重发剥离前的图片字节**；修法抽 `_strip_images_from_tool_msg` 单一 owner。(2) `protect_last_n` 保护尾里的截图永远不缩 → 压缩收益 <10% → anti-thrash 禁用后续压缩；修法：保护尾内**保留最新 3 张**图片工具结果、更旧的替换为占位符（`_MAX_KEEP_TOOL_IMAGES = 3`）。(3) PNG 无质量阶梯，超 256KB 只能减半分辨率毁文字可读性；`force_jpeg` 让质量阶梯（85/70/50）吸收字节压力、分辨率存活。
- 证据: `agent/context_compressor.py:1220-1235`、`:1578-1610`（`_strip_images_from_tool_msg` 及 sidecar 丢弃）、`agent/vision resize`（force_jpeg）；测试 `tests/agent/test_compressor_stale_tool_images.py:138+`。
- 对 wudao: 两条可迁移原则——**改写内容的 pass 必须同时作废"原始字节"缓存（sidecar），否则剥离可被 replay 复活**（这本质是缓存一致性问题，同 M24 精神）；**保护窗内的不可缩内容是压缩收益的隐形杀手，需要有针对性的退休策略**。wudao attachments × compaction 交叉时（M7 之后）回看。

**H4 · 其余 — 舍/记录**
`9e18197745`（one-shot 进程为 notify_on_complete 后台进程驻留，Bot 回复在父进程退出后存活）——server/daemon 生命周期记录；`83864c0b5d`（争用 venv 拒绝而非警告）——打包卫生；`ecf63ad3f3`（>512KiB 插件加载截断修复）——桌面噪音；其余 bot-mode/desktop/update/fleet 全为产品面。

### nanobot（17 commits）

**N1 · 用户可控 turn recovery：检查点 + 准入门 + 新输入覆盖 — 取（与 r6 codex C2 "suspended 第三态" 组成完整设计）**
`12029f88`（911 行新 `nanobot/session/recovery.py`）+ `2cdfba38`（网关退出保留中断 turn）+ `c7e2a474`（恢复会话路由归一）。设计骨架（模块头自述）："**The coordinator owns restart policy. AgentLoop only exposes checkpoint materialization and an admission hook, so transport code never has to guess whether an interrupted tool call is safe to replay.**"——策略与能力分离。
- 机制五件套：
  1. **runtime checkpoint**（phase ∈ {final_response, tools_completed, awaiting_tools, error}）持久在 session metadata；`_UNCERTAIN_TOOL_PHASES = {awaiting_tools}`——**处于"等工具结果"阶段的中断不可安全重放**（工具可能已执行，重放=二次副作用）。
  2. **RecoveryAdmission 协议**（`admit`/`register_recovery_task`）：恢复注入的消息必须过准入门——恢复状态必须是 `resuming` 且 recovery_id 匹配，否则丢弃（"Skipped stale recovery"）。
  3. **新输入覆盖恢复**：准入门里，websocket 新消息到达时**取消活跃恢复**、恢复检查点、标记 `recovered(reason=superseded)`——"a newer WebUI message must supersede an explicit recovery"。
  4. **followup 日志**：注入进活跃 turn 的用户消息先 `record_pending_followup` 拿 ID 持久化，恢复时 `acknowledge_pending_followups` 防止重放已被新输入取代的旧消息。
  5. **两种关闭语义**：正常取消 = 物化部分输出（留下可读会话）；托管重启 = `preserve_inflight_turns_on_shutdown`（检查点原样保留，重启后向用户**显式征询** continue/dismiss，`handle_action` 带 409 级 stale 拒绝与 `can_continue=False` 的"上下文不可用"拒绝）。
- 证据: `nanobot/session/recovery.py:43-60`（phase 集合与协议）、`:548-580`（admit 实现，supersede 路径）、`:582-640`（handle_action 的 continue/dismiss 与防重入）；`nanobot/agent/loop.py:1303-1312`（准入门位置）、`:1394-1400`（preserve 分支）。
- 对 wudao: r6 记录的 codex "suspended" 第三终态解决"怎么存"，nanobot 这套解决"**恢复时怎么安全地重放/不重放、怎么被新输入覆盖、怎么征询用户**"。wudao server/多实例里程碑（M10+）的 turn 恢复规格 = codex 挂起语义 + nanobot 准入门 + uncertain-phase 禁重放。核心层现在只需保证：Terminal reason 可扩展 + 工具执行边界处有可打检查点的 seam。

**N2 · 其余 — 舍**
TUI 会话活动状态/恢复决策框架（`83440666` 等 5 个 style/feat）——M10 TUI 时回看；进程身份可移植性（`cfc1fae8`/`cfc872fb`）——CLI 工程噪音。

### codex（11 commits）

**C1 · content kinds：上下文注入物全链路来源标注 — 取-minor（context projection 的可见性设计）**
`4582c0a498` + `422239eb4b` + `c4b434aae2` + `eff640f458` + `546eed94ac`（五连 commit 一个主题）。每一段进入对话的上下文都带 `ContentItemKind`：用户多模态内容分类为 `user.text`/`user.image`/`user.audio`（保持原顺序）；附加上下文按 key 得到 `additional_content.<key>`（取代笼统的 `generic.user_additional_context`）；系统生成的消息（图片缩放通知、中断 turn 标记、skills、提醒、预算）各自有 kind；**kind 经由 `InternalChatMessageMetadataPassthrough` 在消息合并（merged messages）后仍然保留**。要求扩展（extension）注入的 prompt fragments 也必须声明 kind（`546eed94ac` fail-closed）。
- 证据: `codex-rs/context-fragments/src/fragment.rs:32-52`（RenderedFragment→ResponseItem 附带 kinds）、`additional_context.rs:25-28`（key 化 kind）；request-level 测试覆盖混合模态/子代理/技能/切模型。
- 对 wudao: wudao 的 context projection（M4）注入合成消息（steering、通知、compact 摘要桩）时，给每个合成项打来源 kind 并让它在合并/压缩后存活，能换来：(a) evals/观测可回答"上下文里有多少是合成的"；(b) 压缩可按 kind 决策（如 notices 可删、user 不可动）。作为 M4 投影的元数据约定记下，不必现在实现。

**C2 · 归档线程树时关闭"已归档但被复活"的后代 — 舍（记录给 M9）**
`a1d4aea265`。协作可以恢复一个已归档的后代而不解除其 rollout 归档态；再次归档父线程时旧逻辑只准备"新归档"的线程，漏掉这个复活后代。修法：对**整棵 spawn 子树**逐个 prepare（含已归档者）。教训一句话：**树形生命周期操作必须按子树全量收敛，不是按状态增量**。wudao M9 sidechain/子代理树归档时同款。

**C3 · 其余 — 舍**
`c9b19deb09`（Guardian 审查线程与 subagent 区分）、`7b5b3bd5a2`（detached memory request 标记为 memory consolidation）——产品面；`2161ec272a`（cua_repl Node REPL MCP）、`83d1fe0e67`/`99660ab3c7`（TUI/测试）——噪音。

### langroid（10 commits）

**L1 · 工具来源污点追踪泛化 — 取-minor（M8 审计清单 + 长期安全设计）**
`c5fe42f6`（#1035 Step A）。威胁模型：`enable_message(MyTool, use=False, handle=True)` 注册"只有 LLM 能触发、原始用户输入不能"的工具；编排代码**机械地重发/重包装消息内容**会把 USER 来源数据洗成可信 AGENT 输出（DonePassTool 从消息里抠 tool JSON 重装、RewindTool 重发攻击者 content 等）。Step B 曾逐路径打补丁（任何没打到的路径 fail-open）；Step A 泛化机制：`_tainted` 标记移到 ToolMessage 基类（私有属性：LLM schema 与序列化不可见、deepcopy 存活），在**每个机械派生点**盖戳；`_filter_user_origin_tools` 加 tool 级否决；**LLM 生成仍是可信边界**（agent 构造的 tool 永不污点，合法多代理交接不受影响）；handler 返回自己的 ChatDocument 被信任自标。设计文档 `docs/notes/tool-origin-taint.md`（126 行）。
- 对 wudao: wudao 的 tool call 只来自 provider 流解析，此洞不直接存在；但 **steering/follow-up 队列把用户文本注入 mid-turn**，任何把用户文本转成结构化内部消息的路径都要防"用户文本冒充模型决策"。M8 时按此文档过一遍审计清单；核心记住一句：**可信边界要显式（"LLM 生成"），派生要传染（污点随 deepcopy/重包装传播），例外要信任自标**。

**L2 · 附件按"线上序列化形态"计入 preflight — 取-minor（canonical serializer 不变量的又一应用）**
`0f8d8870`（#996）。上下文 preflight 历来只数消息文本，忽略 `LLMMessage.files`；但附件**会**被序列化进真实请求——`FileAttachment.to_dict(model)` 把 PDF/图片变成 data: URI，1.9MB PDF ≈ 260 万 base64 字符，本地检查通过而真实 payload 远超。修法：每个附件**按将要发给 API 的同一序列化**（to_dict(model)）序列化后用同一 parser 计数，并一次性警告"这是估算"。
- 证据: `docs/notes/attachment-token-preflight.md`（46 行）+ `tests/main/test_attachment_token_accounting.py`。
- 对 wudao: M7 压缩 preflight + `packages/core/src/attachments.ts` 的不变量——**token 计数必须走 provider 路径的同一 canonical serializer，禁止"只数文本"的近似**；这与 M24 确定性序列化是同一条 DNA。

**L3 · 其余 — 舍**
`7259e96b`（向量库 env_prefix 安全修复，配套 #1078 行为变更文档）——非内核；`d71df441`（strict-recovery AnyTool 重注册幂等）——细节修复；版本 bump/文档/CI——噪音。

### pi（5 commits）

**P1 · 扩展工厂失败 = 事务性丢弃 — 取-minor（M11 skills/扩展加载）**
`a69bef789`（#8424）。`createExtensionAPI` 返回 `{api, commit, discard}`：加载期间的所有注册（handlers/tools/flags/runtime 变更）进 `pendingRuntimeChanges` 暂存；工厂失败 → `discard()` 清空全部暂存 + API 进入 `failed` 态（此后任何调用 `assertActive` 抛错）；成功 → `commit()` 应用。配套回归测试 `packages/coding-agent/test/suite/regressions/8423-extension-factory-failure.test.ts`。
- 对 wudao: M11 skills/扩展缝的加载协议——**staging → commit/discard，失败的加载不留半注册状态**；API 在 failed 后显式拒绝而非静默半可用。
**P2 · jiti 推迟到扩展加载时（`c1279a65b`）— 舍（记录）**。与 r6 P2 懒加载同主题：重依赖按需。`309b524f4`/`f8f03460a`（剪依赖树/去重复 clipboard 二进制）——打包卫生。

### opencode（14 commits）

**O1 · 流式请求体的六连改落定 — 舍（记录 saga 教训）**
`32c3637`（stream bodies）→ `3d31e4b`（revert）→ `dd3f915`（re-release prefixes）→ `fa11755`（scan model before streaming）→ `b3bad6b`（revert scanned）→ `63a883a`（final：stream without modifiers，抽 `prepareRequestBody` 纯函数模块 + 122 行独立测试）。两次 revert 才落定的直接教训：**把"构造请求体"从巨型 handler 里抽成纯模块并独立测试，流式化才能稳定**。console 代理层代码，wudao 无对应物；`dc13c6b`（zen 请求内存）同域。`17b4730`（unblock workspace action）——产品面。

### DeepSeek-Reasonix（2 commits）

**R1 · 修复任务重索引死循环：未变更即跳过 — 取-minor（派生缓存维护的幂等不变量）**
`a33553b0c`（#9312）。根因一句话（commit 原文）："Exact-path catalog indexing **rewrote an unchanged projection and published a new revision on every defensive snapshot, allowing repair and reconcile work to feed back into one another**"——防御性快照每次都改写未变化的投影并发布新版本，修复与调和互相喂给对方。修法：内容指纹相同 → 跳过发布；陈旧 unknown 输入**不得降级**已知计数；exact-index 快路径抽成聚焦 helper，指纹相同时保留已知 counts 但仍应用 recovery metadata（区分"计数字段"与"恢复元数据"，不能一刀切 skip）。
- 对 wudao: wudao 将来任何派生索引/缓存（session 索引、fingerprint 校准、evals 缓存）的维护任务必须满足：**输入指纹未变 → 不产生新 revision**；否则 observe→rewrite→observe 自激。`2fae7e1b1`（侧栏顺序修复）——UI，舍。

### better-harness / awesome-agent-harness / ai-agent-book

- **better-harness**（2 commits）: `b97035b`/`c6ae2b2` Studio artifact view 宿主生命周期 + 多表面扩展。web 包产物面板时回看 — 舍。
- **awesome-agent-harness**（1 commit）: 目录加 12 个高星项目（oh-my-openagent、OpenAI Agents SDK (Python)、PraisonAI、OpenSandbox 等）+ 验证报告。链接级 — 舍；02 参考项目盘点下次大版本时据此增补。
- **ai-agent-book**（1 commit）: star history 图表数据（CI [skip ci]）— 噪音。

## Import queue（按价值排序，top 7）

| # | 候选 | 来源 → wudao 落点 | 量级 |
| --- | --- | --- | --- |
| 1 | **响应完整性判定规格**：SSE 终态证明（EOF≠结束，`[DONE]`/finish_reason 才算）+ 无 sendable 内容且干净 stop → 有界（2 次）cached-prefix 精确重发 + length-stop 排除 + 上限后类型化失败；三态测试照抄 | CodeWhale `crates/tui/src/core/engine/turn_loop.rs:616,1997-2017,5158-5170` + `client.rs:4288+` → `packages/providers` SSE 适配器 + `packages/core/src/loop.ts` 响应分类 | 中 diff + 测试 |
| 2 | **session 恢复不重追加不变量**："从 store 加载的事件永不再进 append 路径"；物化时打耐久标记（或 cursor 不可丢失）；reload→flush N 轮行数平坦的确定性测试；改写路径故意剥标记保子会话可写 | hermes `hermes_state.py:11098-11110` + `tests/agent/test_load_time_durability_stamp_92231.py`（三循环放大复现）→ `packages/core/src/session/store.ts` 不变量测试 + resume/compaction 收养路径审查 | 审查 + 测试 |
| 3 | **中断 turn 恢复规格**（= r6 codex suspended 态 + 本轮 nanobot 准入门）：检查点 phase 化、awaiting_tools 禁重放、恢复消息过 admission（recovery_id 匹配）、新输入 supersede 恢复、followup 日志防重放、正常取消≠托管重启两种关闭语义 | nanobot `nanobot/session/recovery.py:43-60,548-640` + `agent/loop.py:1303-1312` + codex `turn_suspension.rs`（r6 C2）→ server/多实例里程碑的 turn 恢复设计文档（核心现只需 Terminal reason 可扩展 + 工具边界可打点） | 设计规格 |
| 4 | **模型变体精确资格表 + 压缩阈值跟随有效窗口**：能力/变体判定单一谓词 owner、精确表禁止前缀推断、不合格 ID 诚实上送失败、校正器不吃后缀；阈值按变体窗口而非家族 | hermes `agent/model_metadata.py:2451+` + `auxiliary_client.py:678-700` + 配对表测 → `packages/providers/src/config.ts`/`models.ts` 纪律（长窗口变体接入前落实） | 小 diff + 表测 |
| 5 | **M9 子 agent 轮次上限语义**：默认无界（0/None=unbounded 哨兵）、正数=显式 opt-in、clamp 硬天花板、进度标签无分母时不造假分母（Codex/GrokBuild/CodeWhale 三家收敛） | CodeWhale `crates/tui/src/tools/subagent/mod.rs:245-275` + `worker_runtime.rs:1114` → M9 Task 工具 maxTurns 设计 | 设计一句话 |
| 6 | **附件 token 计数走 canonical serializer**（按线上序列化形态计数，禁止只数文本；一次性"估算"警告） | langroid `docs/notes/attachment-token-preflight.md` + `chat_agent.py` → M7 preflight × `packages/core/src/attachments.ts` | 规格参考 |
| 7 | **M11 扩展/技能加载事务化**：staging（pending 注册）→ commit/discard；失败后 API 显式拒绝；回归测试体裁 | pi `packages/coding-agent/src/core/extensions/loader.ts:256+` → M11 skills 加载协议 | 实现时参考 |

**候补（记账不排批次）**: 改写内容的 pass 必须作废原始字节 sidecar + 保护窗内不可缩内容的退休策略（hermes H3，attachments×压缩交叉时）；content kinds 上下文来源标注存活于合并（codex C1，M4 投影元数据约定）；工具来源污点追踪三原则（langroid L1，M8 审计清单）；子树全量收敛的生命周期操作（codex C2，M9）；派生索引幂等：指纹未变不发布新 revision（Reasonix R1）；"构造请求体"抽纯模块才流式化稳定（opencode O1 saga）；CodeWhale 最小能力位集（CW4，ToolUseContext 表述）；账户凭据 keyring→0600 自动 fallback（CW5，CLI）。

**方法论备忘（给下轮 r10+）**: 本轮 CodeWhale 204 commits 中 v0.9.11 release 周期占了大量 merge/翻译/review-fix 噪音，`git log --oneline OLD..NEW | grep -v -i "merge\|i18n\|changelog\|release\|lint"` 是有效的第一道滤网；hermes 的 PR 号引用（#92231 等）在其 commit message 里自带完整根因叙述，是最快的理解入口。pull 需走 `git -c http.proxy=http://127.0.0.1:10808`（直连超时）。
