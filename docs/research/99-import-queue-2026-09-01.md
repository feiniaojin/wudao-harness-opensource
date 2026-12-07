# 99 — 新参考批次引进队列（2026-09-01）

来源：98a（goose/aider 19 项）+ 98b（六项目 21 项）+ 98c（prime-agent 自进化专析）。
裁决原则（用户既定，2026-09-02 方法纠偏后升级）：**禁一股脑照搬**，只取高价值；正确性 bug 优先；用户点名的 prime-agent 自进化优先落地；每弧确定性验收（TDD + 聚焦测试 + tsc）；参考项目只读。**升级（用户 2026-09-02 令：不许照搬，要分析优缺点选最适合的并改进做得更好）**：brief 必填 §0 问题定义（从 wudao 缺口出发，参考只是证据输入）/§1 参考优缺点分析（含 wudao 架构事实下的适配成本）/§3 超越点（≥1 个比所有参考更好的设计，机制+验证方式）；走查裁定超越点真实成立——纯 parity 不算完成（除非论证 parity 已是该问题最优解）。

## 执行队列（弧序）

### ω-1 正确性（P0）— CLOSED 2026-09-01
- [x] **ToolCallIdAllocator**（penguin 98b#15, S）✅ 2882461——name-as-id 提供商（GLM/Qwen 兼容端点）并行同名工具调用 id 碰撞→互相覆盖/丢调用。会话级注册表 + `#n` 后缀 + 出站剥离 + resume 种子。参考 `penguin-harness/packages/core/src/llm/tool-call-ids.ts:16-51`。
- [x] **工具重复循环熔断**（goose 98a, S）✅ 7723848+854a4e2——同一 tool call 超阈值即断环。参考 `goose/crates/goose/src/tool_monitor.rs:34-82`。
- [x] **单响应超限即时处理**（goose 98a, S）✅ 7723848+854a4e2（通用大结果整形，CLI 三入口接线）——200k 阈值，进上下文前转存/摘要（与既有 snip/microcompact 互补：那层是进上下文后）。参考 `goose/crates/goose/src/agents/large_response_handler.rs:5-14`。

### ω-2 供应链与存储安全（P0）— CLOSED 2026-09-01
- [x] **OSV 恶意扩展检查**（goose 98a, S）✅ ccc7f1e——MCP 安装/启用前查 OSV，命中 MAL-* 拒绝；解析 `npx`/`uvx` 首参数为包名。fail-closed，与 5 层权限管线正交。参考 `goose/crates/goose/src/agents/extension_malware_check.rs`。
- [x] **私有存储加固**（DeepCode 98b#19, S）✅ e311fd6——0700 + Windows icacls + 拒绝目录链接；护住钱包/密钥/审计（私有 fd 竞态 dance 负裁决：rename-over + 父链拒绝已覆盖威胁面）。参考 `DeepCode/core/private_storage.py:26-138`。

### ω-3 自进化一期 Continual Harness（P0，用户点名）— ω99-3a CLOSED 2026-09-01（c8dd981）
- [x] **HarnessStore → 裁决为 memory store 扩展**（prime-agent 98c top-1, S）✅ c8dd981（不造平行 store：harness kind + update/rollback + 审计 jsonl）——prompt/memory/skill/subagent 四类条目、会话级+全局双层 JSON、version 字段、原子写、`base_system_prompt` 不可编辑守卫、before/after 快照 + `/refine rollback`。参考 `refinement.ts:269-279,345-359,673-811`。
- [x] **/refine 提案器**（S-M）✅ c8dd981——轨迹 80k + 概览 + 截断感知 JSON 抽取 + 三纪律（create 必 pending/update 必转 pending/delete 只建议）。**提示词确定性重注入按 YAGNI 门延后**（recall 已可见，ω99-3b 候补）——轨迹末 80k + 状态概览 + 历史精炼 → JSON edits（截断感知抽取抄 `refinement.ts:570-631`）；应用后立即重建系统提示词（每 kind 前 6 条、每条截 180 字符）。参考 `refinement.ts:123-173,429-520,880-948`。

### ω-4 编辑可靠性（P1）
- [x] **SEARCH/REPLACE 多级容错**（aider 98a, M）✅ b90f945——blank-line 松弛 + 相对缩进归一两级新 rung（10 用例 27/27）；blank-line 置于 trim 前（更紧归一先 claim）；cherry-pick/dmp/reverse_lines 负裁决入头注。参考 `aider/coders/search_replace.py:540-565`。
- [x] **lint/test 反射回路**（aider 98a, M）✅ f3de485——编辑后自动 lint（onPostToolUse M62 additionalContext 通道）+ run 收尾自动 test（onRunStop block），失败输出回喂驱动修复；**system prompt 注入负裁决**（前缀缓存不值一句提示词，头注三条负裁决）。默认 OFF；WUDAO_REFLECT=off。参考 `aider/coders/base_coder.py:1589-1617,1142-1156`。

### ω-5 UX/杂项 S 批（P1）— 2026-09-01 复核：4 项 → 2 项（2 项负裁决）
- [~] **会话自动命名**（goose 98a, S）——**负裁决：已有**。夜移 005 已移植 dsh 版且更强（独立小模型调用、source 三态保 /rename、CJK 安全截断、后台退让阶梯 `packages/cli/src/session-title.ts`）；goose 的启发式前缀无增量。
- [x] **scheduler 补全**（goose 98a, S→M）✅ c0c8788——`/schedule` 增 pause/unpause/run（=goose run_now）三守护动词 + `paused` 持久字段（归一不拒收）+ `triggeredBy` 审计（cron|manual 落 schedule_run）；launchRun 统一 spawn 路径，仅 cron 推进调度。**负裁决**：job↔session 外键、补跑。参考 `goose/crates/goose/src/scheduler.rs:262,769,792,860,939`。
- [x] **子 agent schema 最终输出**（goose 98a, S→M）✅ 41819b3——**2026-09-02 重裁决**后落地：session 外键已存在**负裁决不做**；真差距三件全补——①`[report contract]` 确定性注入（canonicalJson 字节稳定，双路径一次覆盖）②final_output 收尾工具（schema 原样作 parameters=provider 侧 shaping + execute 复检 + core 一缝 finalTool 倒序提取 canonical 报告）③违规单轮修复（registry 二缝：硬顶 1 轮常量即死亡螺旋守卫，resume 同 transcript，maxTurns=2）。参考 `goose/crates/goose/src/agents/subagent_handler.rs:269-279`。
- [~] **/tokens 上下文构成透视**（aider 98a, S）——**负裁决：已有**。/context（M52 §3 `packages/cli/src/context-report.ts`）已按 segment/role/MCP server/prompt section 分解 + cache-report 浪费归因，比 aider /tokens 更细。

### ω-6 记忆系统（P1）— 2026-09-02 重裁决：两弧 → 一小弧（FTS5 负裁决）
- [~] **FTS5 记忆库 + reconcile**（MiMo 98b#20, M）——**负裁决**：node:sqlite 在 Node 22.6 仍需 --experimental-sqlite 旗标；better-sqlite3 原生依赖违本批"不引入新依赖"红线；条目 ≤500 字符、量级 ~百条，recall.ts 线性扫 + tokenize（词跑/CJK bigram，M49 §3）+ Jaccard 已足；JSONL 单一真相源无派生索引可失步（MiMo reconcile 的前提不存在）。**重开条件：记忆上千条或搜索延迟实测成瓶颈。**
- [x] **recall 相对分地板**（MiMo, S）✅ 78e8836——`RECALL_FLOOR_RATIO=0.15`，`cutoff=topScore*ratio` 排序后预算前裁弱尾；门控选择不门控排序，top 恒保留，相对非绝对。参考 MiMo `service.ts:76-83,134-136`。
- [x] **recall 地板分域修正**（wudao 自研改进， ω99-6b， S）✅ b5d1855——**2026-09-02 新标准首个产物**：6a 验算发现比例地板在 wudao 分层整数分域有洞——单 tag 命中 2 分起、纯 overlap 封顶 1 分，天然断崖在 (1,2]；top=4（2 tag）时 cutoff 0.6 够不到断崖，弱尾 1.0 漏过。修法：`recallCutoff = top≥2 ? max(top*0.15, 2) : top*0.15`——tier 钉位到断崖，强 top（≥14）相对语义回归，全池无 tag 纯比例保底；穷举表测试钉死。**超越点成立：无参考有此机制（MiMo 连续分域/真 CC 无地板/aider 绝对阈值）。**
- [~] **记忆写入策略 + consolidation**（qm 98b#7, M）——**并入 ω-7**：ω99-3a 已有 update/rollback/三纪律；qm 的增量 = 动作提示词规则集（UPDATE 优先于 DELETE+ADD、原子性、删可查机制保用户约定）+ 计数触发。规则集吸收进 REFINE_SYSTEM_PROMPT，触发器走 prime-agent 三级触发——与 ω-7 同弧。

### ω-7 自进化二期（P1）— CLOSED 2026-09-02
- [x] **auto-refine 两级触发 + 便宜门控**（prime-agent 98c top-2, M）✅ 775553d——turn 计数（25）+ compaction 触发（走共享 AgentHooks.onPostCompact 层，三前端+手动 /compact 一处覆盖）；JSON 布尔门（复用 extractProposalJson）；20min cooldown 失败也盖章；pending 分因由；串行化；**默认 OFF（prime-agent 默认 on，wudao 反向裁决）**；auto 路径零新写权限（applyRefinement 原样复用，三纪律继承）；计数基线存计数非索引（压缩防漂）；最外层观察层序与 4c reflect 组合正确。参考 `agent-session.ts:7864-7975`、`settings-manager.ts:893-906`。
- [x] **qm consolidation 动作规则**（98b#7）✅ 并入 775553d——四规则（UPDATE 优先/原子性/删陈旧矛盾重复可推导/删可查机制保用户约定）进 REFINE_SYSTEM_PROMPT。
- [x] **门输入富化**（wudao 自研改进，ω99-7b， S）✅ d895e82——新标准超越点兑现：`summarizeEditActivity` 纯函数（窗口=最后 N 条 assistant，write_file/edit 计数+去重字典序文件表，12 上限）注入**同一**门调用 `## Run activity since last review` 段；签名零改动，25 旧例零回归。**超越点成立**：serializeTrajectory 只渲染工具名+40k 截头 → 门本来要通读 40k 猜活动水平；现在头几 token 拿精确画像，覆盖被截头吞掉的窗口起点（prime-agent 通读猜/qm 无门/aider 仅 lint/test 维度皆无此层）。

## P2 候补池 — 2026-09-02 按新标准再裁决（从 wudao 需求出发，代码事实亲验）

### P2 → 执行队列（真实缺口）

### ω99-8 子代理用量归账（P1，M）— CLOSED 2026-09-02（c63f442，随 8b 一起推 = 7350af6）
- [x] **child usage → cost registry**（wudao 自研缺口，prime-agent 归账为旁证）✅ c63f442——task-tool 一缝（ctx.onSubagentUsage 观察包装 + registry spawn 补传 onEvent），core 零改动；记账 model=实际应答模型（usage.model ?? fallbackModel ?? childModel，价目表可价），provider="subagent" 标 provenance。走查发现双计（记账器是 client 级 onUsage，同 client 孩子被 wrapper + forwarder 记两次）——ω99-8b 补恰一次后一起推送。

### ω99-8b 子代理调用 querySource 打标（P1，S-M）— CLOSED 2026-09-02（f43b9a8，merge=7350af6）
- [x] **cost 恰一次分区**（wudao 自研，8 的双计补缝）✅ f43b9a8——复用 M70 querySource 铁轨：core runSubagent 打标 `querySource:"subagent"`（?? 式 stamp，孩子内部显式标签保留，主跑+grace 双调用点）+ providers `FOREGROUND_QUERY_SOURCES` 增 "subagent"（保重试语义：前台孩子阻塞等待中的父）+ cli onUsage 第 4 参透传 tag、三处记账器（session-engine×2 + repl buildModel）只跳 "subagent"。onTurnUsage 排除孩子是顺带修正（P0-1 "MAIN calls only" 从此为真）。RED 含双计现场复现（"expected 2 to be 1"）。**超越点兑现**：一个字段三消费者（重试梯/浪费监视/成本账——真 CC 单计量点/prime-agent 单进程/M61 换 client 皆到不了此形状）+ 双计 bug 类被恰一次集成测试钉死。

### P2 负裁决（不做，证据在案）
- **cron 时区/幂等/漏跑恢复**（openwork#14+qm#10）——cronMatches 本地时区求值（scheduler.ts:169 注明），nextCronTime 分钟级扫描天然过 DST，TZ 变更后 nextFire 重算即随新时区；漏跑塌缩成一次是**五处文档化的既定语义**（schedules.ts:16,79,168,389,447——agent harness 对苏醒后连放陈旧 prompt 的 burst 补跑是错的方向）。**重开条件：实测多进程 daemon 双跑双计**。
- **ChatChunks 缓存断点结构**（aider）——M24 缓存不变量已是本仓最强项，无缺口。
- **scope 模型**（qm）——write-scope 已落地（write-scope-guard.ts）。
- **agent 间通信**（prime-agent）——M64 fleet UDS 对等消息已落地。
- **launch_child_conversation**（OH）——fork-session.ts + 5b fork children 已覆盖。
- **backend registry connectionRevision**（OH）——OH 内部机制细节，我们的 registry 结构不同。

### P2 挂起（hold，需 wudao 需求驱动再开，不从参考清单出发）

RepoMap(L, aider)、Recipe(M, goose→并 M67 skills 轨)、ChatHistorySearch(M, goose；FTS5 依赖红线同 ω-6 负裁决，线性扫可行但无实证需求)、MCP elicitation(M)、git 自动提交回路+安全 undo(M, aider；产品取舍未决)、keychain 凭证托管(L, qm)、Claude 插件包导入(M, openwork)、Agent Plugins v1(M, DeepCode)、watch 模式(M, aider)、弱模型任务路由(S, aider；persona/adapter 路由已近，待差分)、tool_call_labels(M, goose)、Agent vault(S, penguin)、内容安全屏(M, qm)、skill://index.json(S, openwork→M67)、QuickJS workflow(L, MiMo→并 M11 确定性脚本轨)、ACP 适配(L, OH)、polyglot 编辑格式基准(M, aider→evals 轨)、automations webhook(M, OH)、沙箱基座(L, qm→并 M68 轨)

## 负裁决（不做）

- prime-agent 的 Python 常驻内核/可执行 Python 技能——TS 单进程定位，引入 Python 执行面属安全/工程双输。
- 任何权重训练类想象——prime-agent 自己也没有；自进化=上下文层策展回路。
- DeepCode safe_http——与既有 web-fetch 能力重叠。
- qm 的多 harness 路由——与"wudao 本体即自研 harness"定位相反。

## 流程

每弧：brief 落 `.superpowers/sdd/2026-09-01-newref/` → 单实现者子代理（general-purpose，TDD 先红后绿）→ 控制器走查（git show --stat + 红线亲验 + 复跑聚焦测试）→ ledger 入账 → push。subagent ≤3 并发。全量测试只在用户明示时跑。

## 批次收官（2026-09-02）

**执行队列全闭环**：ω-1 正确性、ω-2 供应链/存储安全、ω-3/ω-7 自进化一期+二期（用户点名 prime-agent）、ω-4 编辑可靠性、ω-5 UX、ω-6 记忆、ω99-6b/7b/8/8b 新标准自研改进弧——全部 CLOSED 并推 remote。P2 池留存：6 负裁决（证据在案）+ 13 挂起（需 wudao 需求驱动再开，不从参考清单出发）。

**下一轮触发协议**（永续迭代不空转也不硬造）：心跳日检 9 参考仓上游更新（只读 ls-remote/fetch——goose/OpenHands/aider/qm/openwork/penguin-harness/DeepCode/MiMo-Code/prime-agent）；有实质更新才开新 digest 轮，无更新则挂起，等 wudao 需求或用户点名。
