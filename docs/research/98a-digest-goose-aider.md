# 98a. goose / aider 可移植特性 Digest

> 研究日期: 2026-09-01。证据路径均相对各自项目根（`goose/`、`aider/`）。
> 对照基线: wudao-harness 已有能力清单（见任务书）。has = 已有等价物; partial = 有相近机制但有实质差距; lacks = 没有。

## 项目身份（各 2 行）

**goose**（Block/AAIF，Rust）: 桌面+CLI+API 三形态通用 AI agent，workspace 拆为 16 个 crate（goose/goose-agent/goose-cli/goose-mcp/goose-context-management/goose-providers 等）。核心抽象是 Extension（内置工具或 MCP server 统一为 tool 提供方）+ Agent（reply 循环 + Truncate/compaction）+ Recipe（YAML 可执行任务模板）。

**aider**（Python）: 终端 AI 结对编程工具，单体 `aider/` 包。核心抽象是 Coder（十几种 edit-format 子类：editblock/wholefile/udiff/patch/architect/editor...）+ RepoMap（tree-sitter+PageRank 仓库地图）+ GitRepo（自动提交/undo）。以"编辑格式 × 模型能力"适配矩阵和 polyglot 基准著称。

## 特性候选表

### goose

| 特性 | 证据 (file:line) | 为什么有价值 | wudao 现状 | 成本 |
|---|---|---|---|---|
| Recipe：参数化 YAML 任务模板（prompt/instructions/ extensions 绑定/ `response.json_schema` 结构化输出/ `sub_recipes` 组合/ retry 配置） | crates/goose/src/recipe/mod.rs:42 (Recipe struct), :197 (RecipeParameter), :77 (`response: Option<Response>` 含 json_schema), :66 (sub_recipes); build_recipe/mod.rs:47 (`build_recipe_from_template`), :78 (`apply_values_to_parameters`) | skills 的"可分享"加上三点硬能力: (1) 声明式 JSON Schema 强制最终输出结构（弱模型友好）; (2) sub_recipes 带值传递实现多步工作流编排; (3) 与 scheduler 绑定即成可调度单元 | partial（skills 有，但无 schema 化输出、无参数化模板、无子流程组合） | M |
| Scheduler job↔session 关联: `run_now` 手动触发、pause/unpause、`kill_running_job`、按 sched 查历史会话列表 | crates/goose/src/scheduler.rs:262 (Scheduler), :508 (`schedule_recipe`), :769 (`sessions(sched_id, limit)` 返回该任务全部历史会话), :792 (`run_now`), :860 (`pause_schedule`), :939 (`kill_running_job`); scheduler_trait.rs:10 (SchedulerTrait 抽象) | cron 任务的价值一半在执行一半在回看: "这个定时任务历次跑了什么/结果如何"需要 job→sessions 外键关联; run_now 是调试定时任务的刚需 | partial（crons 有, 无 job-session 关联查询/暂停/手动触发/杀运行中任务） | S |
| Extension 供应链恶意软件闸门: 安装/启用扩展前查 OSV 数据库, 命中 MAL-* advisory 即拒绝 | crates/goose/src/agents/extension_malware_check.rs:15 (OsvChecker), :32 (`deny_if_malicious`), :49 (`deny_if_malicious_cmd_args` — 解析 `npx`/`uvx` 类命令首参数为包名再查 OSV) | wudao 权限管线管"运行时行为", 管不了"这个 MCP 包本身是不是恶意软件"。OSV 查询一次 HTTP、fail-closed, 与 5 层权限管线正交互补 | lacks | S |
| 子 agent 结构化最终输出: 内置 final_output tool 强制 schema 化收尾 + 父子会话/工作目录链接 + 通知事件流 | crates/goose/src/agents/subagent_handler.rs:47 (`run_subagent_task`), :272 (`get_final_output(agent, has_response_schema)`), :64 (`extract_response_text`); subagent_task_config.rs:9 (DEFAULT_SUBAGENT_MAX_TURNS=25), :36 (TaskConfig 含 parent_session_id/parent_working_dir); final_output_tool.rs:15 (`structured_output_unsupported_message` — provider 不支持结构化输出时给出明确降级话术) | 用"注册一个只有'提交最终答案'功能的 tool"逼模型产出 schema 合规结果, 比提示词约束可靠; 父子 session id 链接使子 agent 历史可审计回溯 | partial（child ToolUseContext+sidechain 有, 无 schema 强制 final output、无父子会话外键） | S |
| 跨会话历史关键词召回: SQLite 消息索引 + SQL LIKE 检索 + 按会话分组统计 | crates/goose/src/session/chat_history_search.rs:50 (ChatHistorySearch), :81 (`execute`), :133 (`build_sql`), :215 (`process_rows` → HashMap<会话, 消息组>), :267 (`get_session_totals`) | JSONL append-only 保证完整性但不保证可查性。"上次解决 X 问题的会话"需要索引层。goose 双写 SQLite（:364 insert_message）不动 JSONL 主存储 | lacks | M |
| LLM 生成 tool 调用人类可读标签 + 连续调用链摘要（3-8 词短语, 带重试） | crates/goose/src/tool_call_labels.rs:30 (`generate_tool_title`), :64 (`generate_tool_chain_summary`), :16-27 (两个 system prompt: "Summarize this tool call in a short lowercase phrase (3-8 words)"), :28 (LABEL_GENERATION_MAX_ATTEMPTS=2) | 长任务里几十个 tool call 的 GUI/导出可读性全靠这层。可用最廉价模型生成, 存进 message metadata（TOOL_META_TITLE_KEY）供 UI 直接消费 | lacks | S |
| 工具重复循环熔断: 同一 tool call 重复超过阈值即中断循环 | crates/goose/src/tool_monitor.rs:34 (RepetitionInspector), :51 (`check_tool_call`), :82 (`reset`) | 模型卡死循环（反复读同一文件/同一失败命令）是最常见的 token 浪费模式。独立小结构体, 挂在 agent loop 的 per-call 检查点 | lacks | S |
| 单条工具响应超限即时处理: 200k 字符阈值, 超限走转存/摘要路径而非直接进上下文 | crates/goose/src/agents/large_response_handler.rs:5 (DEFAULT_LARGE_TEXT_THRESHOLD=200_000), :9 (`GOOSE_MAX_TOOL_RESPONSE_SIZE` 可配), :14 (`process_tool_response`) | wudao 的 snip/microcompact 是"已进上下文后"的管线级补救; goose 在"进上下文前"按单响应处理, 更省一轮。两层互补 | partial | S |
| MCP elicitation: server 反向向用户请求结构化输入（Accept/Decline/Cancel 三态 + user_data 回写为 agent-only 消息） | crates/goose/src/elicitation.rs:31 (`generated_elicitation_response_message`), :17 (`elicitation_response_user_data`); action_required_manager.rs (ElicitationOutcome) | MCP 标准能力但很多客户端没实现。启用支持后一批需要运行时参数的 MCP server 才能真正可用; 回写消息标 agent_only 避免污染用户视图 | lacks | M |
| 会话自动命名: 取前 3 条消息, 先剥离 XML 标签再抽取引号短语, 兜底 LLM 生成 | crates/goose/src/session/session_naming.rs:10 (MSG_COUNT_FOR_SESSION_NAME_GENERATION=3), :13 (`strip_xml_tags` 两遍 regex), :27 (`extract_short_title`) | 会话列表 UX 的第一块拼图; "前 3 条消息 + 引号短语抽取"这个启发式本身可零成本移植（不调 LLM 也有 80% 场景可用） | lacks | S |

### aider

| 特性 | 证据 (file:line) | 为什么有价值 | wudao 现状 | 成本 |
|---|---|---|---|---|
| RepoMap: tree-sitter 提取 def/ref 标签 → networkx PageRank 排序（chat 文件与 mentioned idents 做 personalization 加权）→ token 预算内贪心装填 → TreeContext 按行号渲染成缩进树 | aider/repomap.py:42 (RepoMap), :365 (`get_ranked_tags` — :384 personalization, :462-465 定义/引用图构建), :576 (`get_ranked_tags_map` token 预算装填), :710 (`render_tree` — lois 行号窗口), :217 (`load_tags_cache` SQLite 缓存) | 大仓库导航的成熟解: 不读全文, 给模型一张"符号级地图 + 相关行窗口"。PageRank 让"被 chat 文件引用最多的定义"优先入选, 天然聚焦。wudao 有快照投影但无代码结构感知 | lacks | L |
| SEARCH/REPLACE 多级容错应用: exact 匹配失败后依次尝试 strip 空行 / 相对缩进归一 / `git apply --recount` cherry-pick / diff-match-patch 模糊行匹配 | aider/coders/search_replace.py:540 (`editblock_strategies`), :565 (`flexible_search_and_replace`), :524 (`all_preprocs` 预处理矩阵), :448 (`git_cherry_pick_osr_onto_o`), :338 (`dmp_lines_apply`), :18 (`RelativeIndenter` — 相对缩进可逆变换) | 编辑可靠性 = 弱模型可用性。DeepSeek/GLM/Qwen 给出的 SEARCH 块常有缩进漂移/空行差异, 这套降级链把"应用失败率"压到个位数。git cherry-pick 路径直接复用 git 的宽容 apply | lacks | M |
| git 自动提交回路: 编辑即 commit（LLM 生成 message, 多模型 fallback）、外部脏文件 dirty commit、aider_commit_hashes 登记支撑安全 undo | aider/repo.py:131 (`commit`), :326 (`get_commit_message` — 逐模型尝试 + WaitingSpinner), :581 (`get_dirty_files`); coders/base_coder.py:2375 (`auto_commit`), :2175 (`check_for_dirty_commit`); commands.py:553 (`cmd_undo` — 校验 commit 属于本会话 + 拒绝多父提交 + 拒绝文件有未提交改动 + 远端一致性检查后才 reset) | 每个 edit 周期一个 commit = 免费的无限级 undo + 审计轨迹。undo 的安全校验清单（归属/多父/脏文件/远端）是踩坑结晶, 直接照抄 | lacks | M |
| lint/test 反射回路: 编辑后自动 lint（错误经 tree-sitter 上下文窗口截取后回喂）→ 确认后自动修复; lint/test 命令注入 system prompt 告知模型"pre-commit 会跑, 别建议跑" | aider/coders/base_coder.py:1589-1617 (`auto_lint` → `lint_edited` → `auto_commit(context="Ran the linter")` → confirm → `reflected_message` 驱动下轮修复), :1142-1156 (lint_cmds/test_cmd 注入 system prompt); aider/linter.py:21 (Linter), :82 (`lint`), :234 (`tree_context` — lint 错误行号 → 该文件缩进树窗口) | "编辑→验证→修复"闭环是 agent 可靠性的核心增益; `reflected_message` 机制把验证失败变成下一轮用户消息, 实现自动 fix 迭代; pre-commit 提示防止模型浪费轮次重复建议跑 lint | lacks | M |
| 缓存感知的消息分块: ChatChunks 数据结构显式分段（system/examples/readonly/repo/chat/cur/reminder）并在分段边界精确放置 cache_control 断点 | aider/coders/chat_chunks.py:7 (ChatChunks), :16 (`all_messages` 固定拼装顺序), :28 (`add_cache_control_headers` — examples 优先于 system、repo 覆盖 readonly、chat_files 独立断点), :46 (`add_cache_control` 打 ephemeral 标) | 把"消息拼装顺序"和"缓存断点"编码进同一数据结构, 前缀稳定性从约定变成类型。wudao 做了字节稳定, 但缺一个显式的分块模型来推演"哪段会变/哪段可缓存" | partial（前缀缓存字节稳定已有, 分块边界结构无） | S |
| 弱模型分工 + 自适应历史窗口: weak_model 承担 commit message/摘要等辅助任务; `max_chat_history_tokens = min(max(input/16, 1024), 8192)` 按模型上下文自动定聊天历史预算 | aider/models.py:329 (Model), :339-358 (max_chat_history_tokens 公式), :132 (weak_model_name), :364 (`get_weak_model`) | 辅助任务（commit message、tool 标签、摘要）路由到廉价模型是费用账本的直接增益; /16 公式把"历史消息在上下文中的占比"变成自动推导而非硬编码 | partial（多 provider + 活 key 池有, 无任务级模型路由） | S |
| `/tokens` 上下文构成透视: 按 system/chat history/repo map/files 逐块 token 计数并附优化建议（"use /clear to clear"） | aider/commands.py:445 (`cmd_tokens`) | 费用账本管"钱", 这个管"上下文预算去向"。排障"为什么上下文爆了"时是第一工具; 逐块列出让前缀缓存收益可视化 | partial（钱维度有, 上下文构成维度无） | S |
| watch 模式: 监视文件变更触发 ask/code 提示词, 内置 gitignore + 编辑器临时文件/IDE/env 黑名单 | aider/watch.py:26 (`load_gitignores` — 默认忽略 .aider*/~~/ *.bak/*.swp/.idea//.env 等), :1 (watchfiles 驱动); watch_prompts.py (ask/code 两套提示) | "改完代码自动让 AI review"的零按键回路; 黑名单清单本身值得抄（否则编辑器自动保存会风暴） | lacks | M |
| polyglot 编辑格式基准: Exercism 多语言习题集, Docker 沙箱内跑, 按"edit format × 模型"分组统计成功率/失败模式/token/成本, 支持历史回放对比 | benchmark/benchmark.py:162 (`main`), :468 (`summarize_results`), :679 (`run_test_real`), :981 (`run_unit_tests`), :649 (`get_replayed_content` 回放); benchmark/README.md:6-12 | wudao evals 有评估框架, 缺"编辑格式"这个自变量维度的基准。有了它才能量化回答"SEARCH/REPLACE 容错层给 DeepSeek 提升了多少成功率", 为移植决策提供数据 | partial（evals 包有, 无 edit-format 矩阵） | M |

## Top-3 推荐

**goose**
1. **OSV 恶意扩展检查**（extension_malware_check.rs）— 单文件级改动、fail-closed、直接补上 wudao 安全叙事中"供应链"这一缺失维度, 性价比全场最高。
2. **Recipe 机制**（recipe/mod.rs）— 与既有 skills/crons 相乘而非重叠: schema 化输出 + 参数化模板 + sub_recipes, 把"可分享任务单元"升级为"可调度可组合可验证"的一等公民。
3. **ChatHistorySearch**（chat_history_search.rs）— append-only JSONL 之上加 SQLite 双写索引, 是"会话完整性"与"会话可查性"之间的最小桥, 同时解锁跨会话记忆类特性。

**aider**
1. **Repo Map**（repomap.py）— tree-sitter+PageRank+token 预算是大仓库代码导航的事实标准解, wudao 的快照投影缺代码结构感知, 这是最大的能力缺口（也是最大的 L 级投入）。
2. **SEARCH/REPLACE 多级容错**（search_replace.py:540-565）— 直接决定国产模型（DeepSeek/GLM/Qwen）编辑落盘成功率, 四级降级链（exact→strip→indent→cherry-pick/DMP）可逐级引入。
3. **lint/test 反射回路**（base_coder.py:1589-1617）— 把"编辑完成"升级为"验证通过", reflected_message 机制复用现有消息循环即可实现, 是 agent 可信度的结构性提升。

## 移植优先级速览

S 级（单文件/单模块, 立即可做）: OSV 检查、RepetitionInspector、tool_call_labels、large_response_handler、会话自动命名、弱模型路由、/tokens、ChatChunks 断点结构、子 agent schema 输出、scheduler 补全（run_now/pause/job-session 关联）
M 级（一个子系统）: Recipe、ChatHistorySearch、MCP elicitation、SEARCH/REPLACE 容错、git 提交回路、lint/test 反射、watch、polyglot 基准
L 级（跨模块）: RepoMap（tree-sitter 标签 + 图排序 + 渲染三层）
