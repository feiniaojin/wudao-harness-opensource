# 39 — Round 5：剩余重量级项目扫荡（CodeWhale / helixharness / deepagents / hive / hermes-agent / nanobot / MiMo-Code / langroid）

> 2026-12-12。只读纪律全程保持。方法：每仓 `git log` 活性 + README/manifest 定性 → kernel 深读（loop / tool / context / permissions / session）→ 机制候选回 grep 本仓判"我们有没有"。此前已有部分覆盖（docs 10/11/12/13/16/37/41/98d），本轮按今日 HEAD 全量重读 + 只收**新增量**。

## 0. 总表

| 项目 | 身份 | 体量/活性 | 本轮净增量 |
| --- | --- | --- | --- |
| CodeWhale | Hmbown，Rust TUI，**原创非 codex fork**（THIRD_PARTY_NOTICES 仅借 1 文件） | 1.34M 行 / 11,334 commits / #6762 | 3 采纳 + 2 已覆盖确认 |
| helixharness | 滴滴金融团队内部工作流系统开源（历史压扁） | 129k 行 / 9 commits（一周内倾倒） | 1 采纳（非 runtime harness） |
| deepagents | LangChain 官方"组装式 harness"（loop 是 create_agent 的） | 278k 行 / 3,967 commits | 1 采纳 + 治理警示 |
| hive | aden-hive（YC），Queen/Worker 克隆扇出 | 36k 行核心 / 3,378 commits | 3 采纳（小件） |
| hermes-agent | NousResearch 自改进个人 agent | **1.07M 行** / 26,204 commits | 2 采纳 + 1 候选 |
| nanobot | HKUDS 真 harness（Python + TS TUI + gateway） | 297k 行 / 4,617 commits | 0 采纳（2 观察项） |
| MiMo-Code | 小米，**opencode 深改 fork**（package.json 仍名 opencode） | 118k 行 / 1,363 commits | 1 采纳 + 1 微修 + 1 观察项 |
| langroid | CMU 多 agent SDK（框架非运行时） | 33k 行 / 2,536 commits | 1 候选 |

---

## 1. CodeWhale（本轮最重）

kernel：`crates/tui/src/core/engine/turn_loop.rs:894` `run_turn`（每轮墙钟预算、"A2"预算耗尽终报轮、`auto_compaction_suppressed` 防付费摘要循环）。fleet 分层：纯解析（`crates/workflow/role_resolve.rs`）与运行时（`fleet/manager.rs` + `fleet/ledger.rs` append-only JSONL 租约 CAS）分离。

### 1.1 Hook 执行回执——完整或全无
`crates/tui/src/hooks/executor.rs:53,187-194`：hook 收到的 `tool_execution_receipt` 是**完整 JSON 或干脆没有**——超 `HOOK_EXECUTION_RECEIPT_MAX_BYTES` 直接丢字段而非截断，"截断即输出损坏回执"。
**我们**：M61/M63 hook 总线传 `(toolName, input, result:string)`（hooks-compose.ts:83），无有界回执纪律。
**超越点**：单一 canonical serializer 产出 `ToolExecutionReceipt`（工具名/参数摘要/退出态/字节数/产物路径），drop-not-truncate；hook 永不拿原始 result。**成本 S**。**裁决：采纳**。

### 1.2 压缩生存契约（版本化字段级 spec）
`crates/tui/src/compaction/SURVIVAL_CONTRACT.md`（Schema v2）：按 entry kind（header/user/assistant/tool_result/compaction/branch_summary）逐字段声明压缩时**verbatim 保留 / 摘要 / 丢弃**（末轮工具结果 8KiB 界、secrets 永不存活、二次压缩替换而非堆叠摘要），由 `survival_contract.rs` 实现 + `validate_survival_contract.mjs` 跨语言校验。
**我们**：tiers/markers/stubFloor 各自内联文档 + 测试，但无单一版本化契约表。
**超越点**：`compaction/CONTRACT.md` v1 集中声明（含 ω-2b 回复指针、ghost-skill 标记、task-focus 线全纳入表内），fixture 测试钉死；跨语言校验对我们无意义，换成**对 canonical serializer 的 property test**（任意消息序列压缩后契约字段必然存活）。**成本 S-M**。**裁决：采纳**——"契约即代码"的直译。

### 1.3 审批回执 + resume 重放
`crates/tui/src/approval_log.rs:31,118`：`ApprovalReceipt{Asked,Decided{outcome,decided_by}}` 落 `approval_receipts.jsonl`，`ApprovalReplay` 在 resume 时重放历史决策。
**我们**：ask-evidence.ts:36 已有子 agent 持久审批回执（ω99-43），主会话 resume 重放未确认。**超越点**：审批决策作为 append-only session entry，resume 后同 (tool,pattern) 直接复用不再问。**成本 S**。**裁决：先核实再采纳**。

已覆盖确认：token-only 压缩触发（我们 compaction-threshold.ts 本就 ratio×window）；fleet 租约 CAS ≈ session/lease.ts。不移植：百万行 TUI、Rust 件（与 doc 10 结论一致）。

---

## 2. helixharness —— 不是 runtime harness

无自有 loop/tools/compaction/权限——agent loop 全属宿主（Claude Code / Codex CLI），它是**宿主之上的工作流层**（9 slash 命令 + 16 markdown 子代理 + 14.8k 行 stdlib Python 状态机 + 独立 eval 平台）。定性：LLM 辅助的企业工程，状态/完整性层是真货（内容寻址清单、symlink 加固原子写、fcntl/msvcrt 双平台锁、turn 级 checkpoint），prompt 层臃肿。

### 2.1 评审域封印（内容寻址变更清单）
`helixharness/scripts/workflow.py:238-305,999-1023`：`git diff --name-only -z HEAD` + untracked → 每条 `{kind,mode,path,sha256}`（symlink 按目标哈希）→ canonical JSON 排序 → 冻结进 review-state.json；归档 preflight **重新推导比对**。"agent 到底改了什么"由 git 证据回答，不靠模型自述。
**我们**：write-scope（声明式写域）+ write-verify 回执 + turn-diff，但无端到端内容寻址封印。
**超越点**：task 收口时把 `change_manifest`（含每文件 sha256）作为 append-only session entry 落 JSONL（优于源：无 sidecar 状态文件），critic-review 与 continue-task 以它为 ground truth 比对。**成本 M**。**裁决：采纳**。

候选（低优）：session 绑定 plugin 源身份（`hosts/claude-code/hook_entry.py:16-31`，session 起始钉死 plugin root，中途换副本即退出）——对我们 skills/extensions 的中会话换源防御，成本 S。工作流层留作 M11 索引，不进 kernel。

---

## 3. deepagents（LangChain）

定位即架构声明：LangGraph（runtime）→ `create_agent()`（loop）→ Deep Agents = 中间件堆组装（`graph.py:961-983`，`recursion_limit: 9_999`）。无自有 loop。

### 3.1 被逐历史可自读（offload-to-backend）
`middleware/summarization.py:1227` `_offload_to_backend`：压缩逐出的消息**写入 `/conversation_history/{session_id}.md`**（内联媒体 base64 单独落盘、XML 标签引用），摘要消息内嵌路径——agent 可以 `read_file` 自己被摘要掉的过去。
**我们**：ω-2b (I3) 回复指针覆盖**工具结果**（session_result 按 tool_call_id 取回），但被摘要的**会话跨度**（assistant/user 消息）不可模型寻址——JSONL 明明就在盘上。
**超越点**：压缩 rider 加一行"本边界前完整转录可经 session_result(span_ref=…) 分段取回"，把 I3 指针从 tool result 推广到 message span；字节预算与 read-state 纪律照旧。**成本 S**。**裁决：采纳**。

### 3.2 治理警示（不采纳但记录）
todo 工具 0.7.x 起从默认栈**移除**（PR #4929，breaking）——只保留在 OpenAI Codex harness profile，因为 Codex 模型被训练用它。我们 todo 板是中枢 + todo-generator 四闸治理，方向不同但启示真实：**规划工具的价值是模型训练分布的函数，不是普适常量**。另：`DeltaChannel` 把 LangGraph checkpoint O(N²)→O(N)——我们 append-only JSONL 天生 O(N)，已优于源。

---

## 4. hive

### 4.1 扇出前凭据预检
`core/framework/tools/queen_lifecycle_tools.py:1441,1460-1501`：spawn 前一次性凭据预检，失败工具整批剥离——**一个失败而不是 N 个 per-worker 重复错误**；同时剥离 queen-only 工具（防递归扇出）并与 queen 当前 phase 工具集求交（"女王不能委派自己没有的能力"）。
**我们**：subagent/task-tool spawn 无预检。**超越点**：task-tool 入口当 count>1 时做一次 provider 健康/凭据探测，角色面降级并回执说明。**成本 S**。**裁决：采纳**。

### 4.2 batch_remaining 活计数
`server/queen_orchestrator.py:1981-2032`：每个 worker 终报注入携带 `batch_remaining`（在飞+排队同伴实时数）——女王知道批次何时收敛。
**我们**：mail/message-plane 有单调 seq，无剩余计数。**超越点**：子 agent 终态 mail 加 `batchRemaining` 字段，CLI/家长侧渲染进度。**成本 S**。**裁决：采纳**。

### 4.3 软/硬墙钟梯子
`queen_lifecycle_tools.py:1351-1359`：soft 600s 注入"现在 report_to_parent"，hard = `min(3600, max(4×soft, soft+600))`，**agent 不可调**。
**我们**：后台子有硬墙钟帽（task-tool.ts:128，clamp [30s,1h]）+ 预算熔断 grace turn；**无软层**。**超越点**：硬超时前 T 注入一次性 steering"立即写终报"——挂死 worker 也产出结构化结果而非裸 abort。**成本 S**。**裁决：采纳**。

已覆盖：microcompact 可恢复性不变量（ω-2b I3 已有回复指针 + session_result）；SQLite tracker 维持不移植（破 JSONL 模型，doc 11 结论不变）；copytree 脑 fork 我们走 JSONL sidechain 更便宜。

---

## 5. hermes-agent（26k commits 的硬化教科书）

每条守卫都挂着事故编号（#82154/#81841/#98573/#93392/#11529/#83220）。失败模型是行为级的：区分"重试 / 压缩 / 换凭据 / 快速失败带指引"。

### 5.1 错误分类学：恢复动作内嵌
`agent/error_classifier.py:30-86,132`：~30 成员 `FailoverReason` 枚举，成员即策略——`context_overflow`("compress, not failover")、`upstream_rate_limit`("换模型，**绝不**轮换凭据——用户的 key 是健康的")、`ssl_cert_verification`(确定性，快速失败)；`ClassifiedError` 携带 `retryable/should_compress/should_rotate_credential/should_fallback` 四布尔 + `billing_unverified`（Anthropic 额度耗尽与内容审查 400 字节相同——短冷却而非一小时禁闭）。
**我们**：providers 有 overload 梯子 + capacity observer + `ContextOverflowHardError`，但散落各处，无一元类型化分类学。
**超越点**：core 层 `FailureClass` 判别联合，provider 适配器在 HTTP 边界**一次性**映射（core≠provider 不破），loop 重试缝只消费分类不重新分类；`billing_unverified` 双态直接服务国产 provider 的怪异 400。**成本 M**。**裁决：采纳（本批最强）**。

### 5.2 压缩失败冷却跨重启持久
`agent/context_compressor.py:3017-3099`：摘要失败冷却经 SessionDB 往返——**gateway 重启不能丢冷却**再自动压回它要防的失败环（#11529）；本地值与 DB 值不一致时内存值仍生效。
**我们**：grep 零命中——只有 in-run 单发守卫（防死亡螺旋），跨 resume 无冷却记忆。
**超越点**：摘要器失败时落一条 append-only session entry（cause + 截止时刻），resume 后 N 分钟内只走 tier2-static/紧急档，provider 健康回执可提前解除。**成本 S**。**裁决：采纳**。

候选：e-stop 哨兵文件（`agent/estop.py:93`，全 fleet 暂停、双根检查）成本 XS；迭代预算退还（PTC 调用不计入 loop 预算，`iteration_budget.py:17`）——核实我们 run-script 是否烧 turn 预算后定。中断重定向的字节稳定降级（#81841）与我们 steering/synthetics 同构，确认已覆盖。

---

## 6. nanobot —— 真 harness，但增量已被消化

HKUDS 出品，完整 kernel（`agent/runner.py:432` 有界迭代环、`context_governance.py:368` 请求前预算守卫、`security/workspace_policy.py:96` 路径监禁）。Dream 记忆整合我们已有等价物（engine/memory/dream.ts + 完成门控游标，doc 37 已采）。本轮两项：

1. **provider 原生压缩和解**（`context_governance.py:457` `summarize_provider_compaction`——provider 侧自动摘要投影进本地会话模型）：我们零命中。但我们不启用任何 provider 原生压缩，GLM/Qwen 端点若将来加了再采。**观察项**。
2. **OS 级沙箱**（`sandbox.py:184,312`，macOS Seatbelt / Linux bwrap，deny-before-allow 序）：doc 13 已裁定"按需非刚需"。维持不采，留 M-later 队尾。

## 7. MiMo-Code —— opencode 深改，前缀缓存实验室

### 7.1 会话钉死的前缀快照（含工具 schema 落库 + 漂移轮换）
`session/prefix-snapshot.ts:24-78` + `prompt.ts:5335-5433`：`profileKey`=sha256(stableStringify(provider/model/agent/system/权限规则集))，首步把**系统数组 + 全部已解析工具 schema** 持久化进快照表；后续步直接复用冻结前缀，跳过一切动态注入（环境块要 `MIMOCODE_ENABLE_DYNAMIC_SYSTEM_PROMPT` 门）；工具 hash 漂移（如 MCP 新增）→ `rotate()` 重建重钉。压缩复用同一冻结快照。
**我们**：M24 纪律是**编译期/测试期**的（canonical serializer + 字节前缀断言）+ prefix-ledger 观测。运行期无"钉死+轮换"这层保险——一个 bug 或新动态注入不会被发现，只会被 cache-report 事后归因。
**超越点**：session 内首个请求把前缀字节（系统+工具表）hash 后钉进 session entry；后续每请求前断言一致性，漂移→显式 rotate 事件 + cold-turn 标注——把我们的架构不变量从"测试保证"升级为"运行时自证"。**成本 M**。**裁决：采纳（对我们 #1 不变量的直接加固）**。

### 7.2 空 reasoning_content 也必须回传（微修）
`provider/transform.ts:229-262`：interleaved 回放时**恒置字段哪怕为空**——"DeepSeek 可能返回空 reasoning_content，它仍需被送回"。
**我们**：openai-messages.ts:61 是 `reasoning !== undefined ? {...}`——空串会带，但需核实 DeepSeek 回放路径绝不把 `""` 折叠成 `undefined`。**成本 XS（核实 + 钉测试）**。**裁决：采纳**。

观察项：max-mode 集成（N 个 propose-only 候选并行、评审、胜者 replay，败者记 overhead）——贵但可能是 evals 车道的利器，进 evals 备忘不进 kernel。已覆盖确认：x-session-affinity 恒发（我们 doc90 §4.1 已有）；实测缓存命中率（cache-report/pi 港已做逐轮归因，粒度差异不值得追）；checkpoint-writer 字节相等 fork ≈ 我们 fork-session + 暖前缀纪律。

## 8. langroid —— 理论参考，一件候选

无 Anthropic 式前缀缓存（grep 零命中，整响应 Redis 缓存、key 含全量 kwargs）——反向确认我们路线稀缺。候选：**频度优势环检测**（`task.py:1964-2043`：消息 Counter，找 m 使 freq[m]>1.5×freq[m+1] 且超 wait_factor，末 m*w 条**集合等价**于支配集 → InfiniteLoopException）——捕我们的 repetition breaker（连续同一调用）与 M48 轮指纹（精确轮重复）都够不着的**长周期非恒等循环**。纯函数 ~80 行，doc 12 #3 曾列 M48 未落地。**成本 S**。**裁决：候选（下批快赢）**。其余（done-sequence DSL、AnyTool 修复调用）与我们 arg-coercion/synthetics 部分同构，不采。

---

## 9. Adopt-now：入常设队列（按价值排序）

1. **FailureClass 一元错误分类学**（hermes 5.1，M）——provider 边界一次映射，loop 消费分类；含 billing_unverified 双态。
2. **运行时前缀快照钉死 + 漂移轮换**（MiMo 7.1，M）——M24 不变量从测试期升级为运行期自证。
3. **压缩生存契约 v1**（CodeWhale 1.2，S-M）——集中版本化字段表 + serializer property test。
4. **压缩失败冷却持久化**（hermes 5.2，S）——append-only 冷却 entry + 静态档降级。
5. **变更清单封印**（helix 2.1，M）——sha256 manifest 落 session entry，critic-review ground truth。
6. **被逐跨度可自读**（deepagents 3.1，S）——I3 回复指针从 tool result 推广到 message span。
7. **扇出三小件**（hive 4.1-4.3，S×3）——凭据预检 / batchRemaining / 软墙钟注入。
8. **Hook 执行回执 + 空 reasoning 回传核实**（CodeWhale 1.1 + MiMo 7.2，S+XS）。
9. **审批 resume 重放核实、频度优势环检测、e-stop 哨兵**（核实后进快赢包）。

观察项（不进队列）：provider 原生压缩和解（nanobot）、OS 沙箱（维持 doc 13 裁定）、max-mode 集成（evals 车道备忘）、todo 工具 profile 门控警示（治理记忆）。

## 10. 调研完备度

Rounds 1-5（34/36/37/38/39）+ 更早 04-41 弧线合计深读过的独立项目：真 CC、CCB、pi、open-harness、deepseek-harness、codex、opencode、aider、MiniMax Code（3 轮）、DeepSeek-Reasonix、prime-agent、penguin-harness、reef、HarnessX、CodeWhale（3 轮）、hive（3 轮）、hermes-agent（3 轮）、nanobot（2 轮）、deepagents（2 轮）、MiMo-Code（2 轮）、langroid（2 轮）、goose、OpenHands、ZCode、Strands、ai-agent-book/harness-books/better-harness/awesome 清单（理论）≈ **33 项目普查表的 100% 至少一轮、其中 24 个多轮深读**。工作区 ~60 仓中仍未深读的只剩 CUA/桌面向外设（Octop/OpenCUA/EvoCUA/autoMate/computer_use_ootd 等，已由 04/130 部分消化）与重复项（CLAUDE.md §0 明令忽略）。**harness 主线调研至此宣告基本完备（≥95%）**；后续轮次应转向**增量跟踪**（git log 拉取 diff）而非首读。
