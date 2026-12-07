# 98b — 六参考项目可移植特性 digest（OpenHands / qm / openwork / penguin-harness / DeepCode / MiMo-Code）

日期：2026-09-01。方法：README/docs 建立功能面 → 源码核对 file:line 证据 → 与 wudao 现状差距标注。
证据路径均相对各自项目根。

## 项目身份（各 2 行）

- **OpenHands**（本 checkout 是 "Agent Canvas"）：自托管 coding-agent 控制中心，React/TS 前端 + 本地栈启动器（经 `uvx` 拉起 Python agent-server 与 automation backend），可挂 local/Docker/VM/cloud 多后端与 ACP agent。注意：microagents/condenser/sandbox 在 Python software-agent-sdk（运行时经 uvx 获取），不在本仓库；本仓库的 TS 层贡献的是"控制中心"形态的特性。
- **qm**：多人（startup 全员）agent 工作台。Node+Fastify headless core（identity/policy/scheduler/agent loop），Postgres 持久化，Slack(Bolt)+web(Lit) 是 core 之上的插件；每 scope（人/channel/group/project）独立 memory/files/keychain 视图/crons/sandbox；harness 可插拔（Pi/OpenCode/Claude Code/Codex）。
- **openwork**：AI 工作流分享桌面应用（Electron + server + Den 控制面）。核心主张：装一个 OpenWork MCP 即可在任何 agent 里复用同一批 skills/MCPs/连接；skills 经 MCP resource `skill://index.json`（agentskills.io discovery 0.2.0 schema）发现，`execute_capability` 惰性取全文。
- **penguin-harness**：本地优先多 agent 应用开发平台（pnpm monorepo：core/cli/server/desktop/skills）。极简工具集 + Agent State（可版本化、可快照、可自优化）+ OmniMessage/Trace（append-only JSONL，位置归因回放 resume）；面向 DeepSeek 等开源模型深度调优。
- **DeepCode**：中文编码 agent（Python：core + app_server(JSON-RPC) + cli + workflows）。core 含 providers/skills/sessions/schedule/team/plugins；workflows/ 是论文→代码多 agent 编排。与 wudao 结构同源度高，差距点集中在 OS 级私有存储与外部插件格式。
- **MiMo-Code**：小米 MiMo agent CLI（OpenCode 架构的 Bun/TS 深度 fork，Effect 化）。亮点：markdown 记忆库 + SQLite FTS5 索引（可跨索引 Claude Code 记忆）、QuickJS 沙箱 workflow 脚本引擎（agent()/phase()/workflow() 宿主钩子 + 持久 journal）、`mimo serve` + `attach` 远程 TUI。

## 特性候选表

| # | 特性 | 证据(file:line) | 为什么有价值 | wudao 现状 | 成本 |
|---|------|-----------------|-------------|-----------|------|
| 1 | OH：`launch_child_conversation` 客户端工具——agent 自主发起子会话委托（target=local/cloud；isolation=worktree/shared；异步 result-message 回传协议） | OpenHands `src/constants/child-conversation.ts:1-33`；`src/api/launch-child-conversation-client-tool.ts:13-47` | 把"任务委托"从固定 subagent 提升为可记录的顶层子会话：自包含 task brief、兄弟任务不抢文件、结果经 `[child-conversation]` 前缀消息回注父会话；参数违规返回纠正性指引而非静默失败 | partial（有 child ToolUseContext+sidechain，但无 agent 调用的顶层子会话与 local/cloud 目标选择） | M |
| 2 | OH：backend registry——多 agent 后端注册/切换，`connectionRevision` 变更即失效所有 keyed 数据 | OpenHands `src/api/backend-registry/types.ts:1-23`（另有 active/health/last-conversation 存储） | 同一前端/CLI 在 local↔remote↔cloud 后端间切换而不丢焦点；revision 号是"连接凭据变更→缓存失效"的干净解法，wudao CLI/web 接远程 server 时直接可用 | lacks（server 包仅骨架） | M |
| 3 | OH：ACP agent 适配 + 每提供商登录态探测（classify Claude/Codex/Gemini 的 Bash 输出判定 auth 状态） | OpenHands `src/api/acp-service/acp-service.api.ts:5-110` | ACP 是接第三方 agent（Claude Code/Codex/Gemini）的标准通道；auth 探测分类器解决"外部 agent 是否已登录"这一接入摩擦 | lacks | L |
| 4 | OH：automations——schedule/event(webhook) 双触发 + 导入/导出分享 | OpenHands `src/api/automation-service/automation-service.api.ts:139`（`spec.trigger.type === "event"` 分支）、`:170-210`（import/export） | 事件触发（GitHub/Slack/webhook）是 cron 之外的另一半自动化入口；导入导出让自动化成为可分享产物 | partial（有 crons，无 webhook 触发与分享格式） | M |
| 5 | qm：keychain 密钥托管——credential + grant(`once`/`standing`) + ask 审批流（24h TTL）+ 物化为 env 重定向脚本（AWS/kube/gh/glab/docker/npm/netrc/git-ssh 逐类改写） | qm `src/credentials/keychain.ts:60-127`（三类实体+TTL）、`:342-386`（Keychain 接口）、`:446`（createKeychain）、`:1327-1353`（renderUseScript 物化） | agent 用的第三方凭证（非 provider key）需要：属主持有、按受众授权、一次性/常驻、可吊销审计；物化层把密钥文件重定向到临时路径而不污染真实 HOME——这是 wudao 工具凭证体系的完整蓝图 | lacks（仅 provider 活 key 池） | L |
| 6 | qm：scope 模型——personal/channel/group/project 四类 ScopeId + org floor 只紧不松 + 入站内容 scope 归类 | qm `src/types.ts:13-45`；`src/classify/scope-classifier.ts:3-14` | 多人/多房间 agent 的地基：每 scope 独立 memory/keychain 视图/权限/cron；org 级策略只能被窄 scope 收紧（compose 只取更严值）是策略合成的干净范式 | lacks（单用户） | L |
| 7 | qm：记忆策略可插拔（`per-turn`/`scratch-promote`/`agent-only`）+ 汇编式 consolidation（numbered facts → `UPDATE n/DELETE n/ADD` 动作，marker 记账） | qm `src/memory/strategy.ts:14-34`；`src/memory/strategies/consolidation.ts:10-45`；`src/memory/policy.ts:3-28`（recall/capture 独立开关） | 记忆写入策略与召回可见性解耦；consolidation prompt 把"改记忆"约束成三类原子动作 + 删除"可查到的系统机制类事实"的规则，抗记忆膨胀；比向量库更贴 LLM 笔记本形态 | lacks | M |
| 8 | qm：安全 posture（Strict/Auto/Dangerous）+ 内容安全屏（LLM 分类器筛查带 provenance 标签的外部数据；屏挂掉时打 `[NOT security-screened...]` 标签按不信任数据处理） | qm `src/security/security-posture.ts:36-160`；`src/core/orchestrator.ts:320-370`（screenSecuritySteer）、`:522-602`（inbound/附件/overheard 筛查） | 权限管线管"能不能做"，内容屏管"模型该不该信"——对 Slack/web 注入与工具结果污染的补防；fail 时降级为显式不信任标签而非放行，是正确的失败语义 | partial（5 层权限管线无内容分类屏） | M |
| 9 | qm：技能生命周期与分发——draft→reviewed→published 状态机 + 签名验证（verify）+ scope 链解析（shadowed 可见）+ git 技能包（pinned/tracked 同步、internal/third-party 信任层） | qm `src/skills/skill-store.ts:49-96`；`src/skill-pack-store.ts:6-36`；`src/skills/skill-pack-store.ts:6-36` | 技能作为受治理资产：评审后发布、按 grant 共享、admin 提升到 org；git 包 + 信任层解决"第三方技能从哪来、敢不敢自动更新"；shadowed 解析避免同名歧义 | partial（有 skills，无签名/评审/包分发） | M |
| 10 | qm：持久化 cron——leader lease + 持久 job queue + 幂等 + 时区规范化 + `recoverNextFireAt`（重启后按 lastFiredAt 重算） | qm `src/cron/scheduler.ts:20-50`；`src/cron/schedule.ts:58-96`（calendar/everyMs 互斥校验、24h 阈值启发式） | wudao 的 `.wudao/cron.json` 无时区、no-catch-up、单实例；多实例部署（或长驻 server）需要租约防双发、幂等 fireKey 防重发、重启恢复不漏发 | partial | S |
| 11 | qm：沙箱基座——可插拔 local/docker/AWS microvm(2025-09-09 API)/sprites + RO layers（内容寻址 manifest+tar 只读层物化进沙箱） | qm `src/sandbox/aws-microvm-api.ts:15-30`；`src/sandbox/ro-layers.ts:22-27` | 工作区信任门之后的下一级隔离；RO layer 用 hash 命名实现"配置即层、层可复用"，microvm 路线给了强隔离上限 | lacks（信任门+worktrees 为主） | L |
| 12 | openwork：远程技能发现——MCP resource `skill://index.json`（agentskills.io discovery 0.2.0 schema）目录 + 提示词只注入发现元数据（description 截断 360 字符）+ `execute_capability` 才取全文 SKILL.md + 瞬时 5xx 重试一次的协议话术 | openwork `apps/server/src/connect-skill-catalog.ts:18-34`（schema）、`:157-162`（截断）、`:164-210`（render 指令） | 一个 MCP 复用全部 skills：目录常驻提示词、正文按需拉取的"目录/正文分离"是技能分发的低成本标准路径；schema 校验 + "当远端内容为不信任数据"的注入话术可直接抄 | lacks | S |
| 13 | openwork：Claude Code 插件包导入——GitHub repo（`.claude-plugin/plugin.json` + `.mcp.json` + `skills/` + `commands/` + `agents/`）解析为内部插件形状，复用既有安装/审批/重载管线 | openwork `apps/server/src/claude-plugin-bundle.ts:1-19`（含 `:20-45` preview 组件清单） | 吃进 Claude Code 插件生态（含 ref/dir 歧义消解、trees API 试探），让 wudao 的 skills/MCP 直吸收编现成插件 | lacks | M |
| 14 | openwork：纯域 automations 包——DST 安全的本地日历计算 + occurrence identity/idempotency key（`manual:` 走 nonce）+ 有界漏跑恢复 | openwork `packages/automations/src/schedule.ts:35-195`（localDateTime/recoverableAutomationOccurrence）；`contracts.ts:34-50`；`packages/automations/README.md:9-20` | 时区/DST 正确性与"每次触发有稳定幂等键"是 cron 升级为产品级自动化的两块硬地基；纯函数域包无基础设施依赖，可整体搬 | partial | S |
| 15 | penguin：ToolCallIdAllocator——会话级 tool_call_id 去重（name-as-id 提供商的并行同名调用加 `#n` 后缀，出站剥离还原） | penguin `packages/core/src/llm/tool-call-ids.ts:16-51` | GLM/Qwen 等兼容端点/部分协议以函数名充当 call id 时，并行同名调用会互相覆盖甚至丢调用；会话级注册表 + resume 种子 + 按形状剥离是完整正确解，S 级成本修一类真 bug | lacks（仅 persona 层处理过工具显示名碰撞） | S |
| 16 | penguin：Agent vault——per-agent 环境变量保险库（key 名进系统提示词、值只注入 exec 子进程 env、8KB 上限防 E2BIG、空表即删文件） | penguin `packages/core/src/state/agent-vault.ts:1-36` | "模型知道有哪些密钥名、永远看不到值"的最小可用凭证形态；与 #5 的 keychain 互补（vault=注入，keychain=治理） | partial（cli credentials.ts 有 0700，无注入协议） | S |
| 17 | penguin：agent 自进化闭环——版本化 Agent State + 快照 + `scoreboard.yaml` + score-linked traces；优化 skill 以 Reference/Candidate 协议跑"证据→假设→候选→评测→接受/回滚"，评测全部委托给 `agent-evaluation` 子 agent | penguin `packages/skills/skills/agent-optimization/SKILL.md:1-60`（frontmatter `:1-9`，访问边界 `:36-40`，循环 `:42-60`） | wudao 有 evals 但无"用评测反写 agent 配置自身"的闭环；该 skill 把污染防护（禁看 rubric/gold）、快照回滚、严格高分才接受都写成协议，可直接移植为 wudao skill | partial | L |
| 18 | DeepCode：Agent Plugins 规范 1.0.0 适配器——`https://agent-plugins.org/schemas/1.0.0` manifest（plugin.json + skills/ + mcp.json）严格字段/名称校验后装配为内部组件 | DeepCode `core/plugins/formats/agent_plugins_v1.py:1-38`（schema 常量 `:25-27`，名称正则 `:30`） | 与 #13 同一生态的另一种打开方式：中立规范（非 Claude 专属），适配器模式让外部包成为 skills+MCP 的统一导入源 | lacks | M |
| 19 | DeepCode：OS 级私有存储原语——`ensure_private_directory`/`open_private_file`/`harden_private_tree`：0700、Windows icacls 收紧、拒绝目录链接、私有 fd 打开 | DeepCode `core/private_storage.py:26-138`（含 `_restrict_windows_acl:111`）、`:263-296` | 钱包/密钥/审计等本地敏感文件的跨平台加固，比裸 chmod 多了 Windows ACL 与 symlink 防护；wudao 多平台分发（桌面 Tauri）时需要 | partial（credentials.ts 仅 chmod） | S |
| 20 | MiMo：markdown 记忆库 + SQLite FTS5 索引——指纹(size-mtime)增量 reconcile、BM25 相对分地板（`floorRatio` 0.15，第一名永远保留）、惰性搜索前 reconcile、可选跨索引 `~/.claude/projects/*/memory`、写入闸门单点 | MiMo `packages/opencode/src/memory/service.ts:19-33`（接口）、`:39-49`（cc_index）、`:66-137`（FTS5+分数地板）；`reconcile.ts:31-60`；`write-gate.ts:33-45`；`fts.sql.ts:1-20` | 文件即真相 + 索引可重建的持久记忆：无向量库依赖、BM25 相对地板解决小语料塌缩、cc_index 示范了"读别家 agent 的记忆"互操作；与 #7（写入策略）拼成完整记忆系统 | lacks | M |
| 21 | MiMo：QuickJS 沙箱 workflow 引擎——脚本内 `agent()/phase()/workflow()` 宿主钩子、持久 journal、12h deadline、1000 agent 上限/16 并发缺省、straggler 超时哨兵、结构错误标记上抛 | MiMo `packages/opencode/src/workflow/runtime.ts:18-46`（常量与哨兵），内置件 `src/workflow/builtin/{compose,deep-research,fact-check,research-experiment}.js` | 把多 agent 编排写成可持久化、可恢复的脚本（deep-research 等内置件即示例）；相比子 agent 命令式调用，这是声明式 fan-out/fan-in + 预算护栏的形态 | partial（有 run-script/js-bin 工具与子 agent，无编排脚本引擎） | L |

## 每项目 top-1~2 推荐

- **OpenHands**：① `launch_child_conversation`（#1）——一行理由：把 wudao 的子 agent 升级为"agent 可自主发起、可事后追溯的顶层委托"，local/cloud+worktree 隔离参数化设计直接照抄。② backend registry 的 `connectionRevision`（#2）——远程 server 接入时的缓存失效语义。
- **qm**：① keychain grant/ask + 物化脚本（#5）——补上 wudao 除 provider key 之外完全缺失的工具凭证治理。② 记忆策略 + consolidation（#7）——记忆系统里最可独立落地的写入侧。
- **openwork**：① `skill://index.json` 远程技能目录（#12）——S 级成本拿到"一个 MCP 分发全部技能"的标准格式。② Claude 插件包导入（#13）。
- **penguin**：① ToolCallIdAllocator（#15）——几十行修掉多提供商并行同名工具调用互相覆盖的正确性洞。② Agent vault（#16）。
- **DeepCode**：① Agent Plugins v1 适配器（#18）——中立插件规范导入，生态兼容面最广。② 私有存储原语（#19）。
- **MiMo**：① FTS5 记忆库 + reconcile（#20）——文件为源、索引可重建、可跨 harness 读，是 wudao 记忆系统的最佳起点。② QuickJS workflow 引擎（#21，长线）。

## 负发现（避免重复调研）

- OpenHands 本仓库无 microagents/condenser/sandbox 实现——它们在运行时经 `uvx` 拉取的 Python software-agent-sdk 中（见 `docs/architecture.md` Runtime services 节）；前端仅有 condensation 事件类型（`src/types/agent-server/core/events/condensation-event.ts`）。若要挖 condenser 策略插拔需另取 software-agent-sdk 仓库。
- DeepCode 的 `core/network/safe_http.py`（SSRF 防护、重定向复验、响应限额）与 wudao `packages/core/src/tools/web-fetch.ts` 已有能力重叠（wudao 已做 per-hop 重解析+私网拒绝+端口/内容型门），不列为候选。
- DeepCode workflows/ 的论文→代码编排（`workflows/agent_orchestration_engine.py`）是领域专用流水线，可移植性低，仅 `planning_runtime.py` 的 plan-shape 校验思路（REQUIRED_PLAN_SECTIONS）值得记一笔。
- qm 的 harness 抽象（`src/harness/harness-router.ts` + pi/opencode/claude/codex 四实现）与 wudao "harness 本体即自研"定位不同，未列入；但其"一个 core 多 harness"的接口切分在考虑 ACP（#3）时可作参照。
