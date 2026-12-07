# HarnessX + OpenHarness(Python) inventory（夜移波次 4）

> 来源：read-only agent 调研，父会话原样提取。HarnessX：Python 3.11+ ~42k LOC，
> `ModelConfig(...).agentic(HarnessConfig)` 组合模型，"harness foundry"（面向 SFT/RL 训练回路）。
> OpenHarness(Py)：~46k LOC（包 openharness-ai，bin `oh`），Claude-Code 式交互 harness，
> 另有 ohmo 个人 agent 网关（Feishu/Slack/Telegram/Discord 骑 Claude/Codex 订阅）。

## HarnessX

### 1. 类型化 processor 钩子契约 + 结构不变量（warn/strict）
每个 pipe 步骤对成文契约校验：`step_start` 不得改 system window、不得只微调最后一条消息；
`before_model` 每链至多**加一条**消息（必须 role=user、且仅当最后一条不是 user；跨 processor 计数器
强制总量 1）、永不可删；链后不变量：≤1 条 system 且在 index 0、`len(raw_track)==len(effective_track)`、
逐 index role 与 tool_call_id 相等。缺省 log，`HARNESSX_CONTRACT_MODE=strict` 抛
ContractViolationError（7 类标号违约）（core/processor.py:55-310）。
**wudao 对照**：无机器检查的 mutation 不变量（方法论级）。

### 2. hash 检测的 SegmentBoundary —— compaction 成为可审计、轮换 run_id 的事件
`compute_history_hash()` SHA-256 历史窗口确定性序列化；RunLoop 在每条 step_start 链前后 hash，
结构变化而 processor 未声明 `SegmentBoundaryEvent` → 自动生成（reason 来自 BoundaryHint，新 run_id，
compacted 快照）；processor 声明了边界而 hash 未变 → "Invariant 7: spurious_boundary"。
跨 task 的 system prompt 变更也强制边界 + run_id 轮换（core/events.py:101-408、runloop.py:39-369）。
**wudao 对照**：B3 detectCacheBreak 是实时归因（更优）；"未声明的上下文手术被 harness 自己抓到"
是互补角度。

### 3. 双轨状态（raw vs effective）+ 崩溃安全会话唤醒
State 携带 raw_messages（事实轨）与 messages（生效轨）；journal 只持久化数字计数/槽位，resume 时
从 segment JSONL 重建双轨（raw 走 raw_* 锚点记录，effective 走 latest-delta-override-else-raw），
重建后逐 index 校验长度/role/tool_call_id；`wake_config()` 用内容寻址 `{config_hash}.yaml` 重放
确切 harness 配置（tracing/journal.py:1303-1721）。

### 4. MetaHarness —— 自演化过验证闸
agent 读自己的 benchmark 轨迹产出演化 HarnessConfig.yaml；过闸：canonicalize → novelty（对
prior/reverted 尝试的签名备忘匹配）→ evidence → contract/dry-fire（dummy schema 实例化每个
processor/tool 证可导入可履约）→ 成本/时间帽下 replay 冒烟；墙钟超时整轮拒绝而非晋升半验证写入
（meta_harness/agent.py:538-678、validate_workflow.py）。

### 5. 预声明 sub-agent worker（反 "expert-mode" spawn）
`spawn_reflect_worker` 工具只暴露 `kind` 选择器，每类 worker 硬编码工具白名单（绝不 artifact-writer）、
固定 system prompt、固定步数/成本预算；刻意不提供自由 `tools`/`system_prompt`/`model` 覆写——
reflect agent 无法 spawn 一个带写权限的复制品（meta_harness/workers/trajectory_digester.py:1-40）。
**威胁模型不同**：限制的是**父 agent** 经 spawn 提权。

### 6. ProviderGroup 错误分类重试 → 跨 provider 回退 + 模型级冷却
7 类 ErrorClass 各有策略：rate-limit（5 退避 5/15/30/60/120s + fallback+cooldown）、server/timeout
（2 次后 fallback）、auth（0 重试，`mark_entry_failed` 毒化整个 ProviderEntry 的兄弟模型）、
context-exceeded（**永不回退**——上抛让 compaction 反应）（providers/spec.py:17-97、group.py:30-120）。
**wudao 对照**：007 key-pool 分级冷却有；context-exceeded 不回退上抛的纪律需核对。

### 7. RunLoop 退出/延续状态机
thinking-only 响应（有 reasoning 无 content/tools）→ 注入 "Please continue"；`finish_reason=length`
无 tools → 截断续写 nudge；首轮空 `end_turn` → 恰好一次带诊断槽的重试；`interrupt_on` 工具名pre-execution
退出带 resume_state；预算/循环退出的产出抢救按优先梯（FINAL ANSWER: → 当前 → 最后实质 assistant →
最后 tool result）；Ctrl-C 把终局 "user actively interrupted" assistant 消息写进事实轨；
成本 ≥70% 预算一次性注入收尾警告；`_validate_messages` 修孤儿 tool result、剥不匹配 tool_calls、
合并连续 user、断言非 assistant 结尾（runloop.py:455-994）。
**wudao 对照**：中断终局化（001）与 dangling 修复已有；**thinking-only/length 续写 nudge、首轮空
end_turn 单次重试、退出时产出抢救梯** 是缺口。

### 8. 行为控制 processor 套件（13 个）
`SycophancyDetector`（双语迎合标记 regex，N 连续 → 注入一回合 CONTRARIAN 块/反方 sub-prompt）；
`ToolCallCorrection`（schema 驱动参数修复："true"/"1"→bool、数字串→int、path 类参数 expanduser/
abspath、enum 大小写折叠）；`ParseRetryProcessor`（结构校验 + 按 run_id 容忍 N 连坏响应）；另有
repeated_edit_detector / tool_failure_guard / bg_install_guard / todo_check / self_verify。
**wudao 对照**：schema 驱动参数 coercion 是高价值小件，可直接移植。

### 9. compaction 细节
双触发（token 或消息数）；保留窗 + 按比例逐出；孤儿 tool-result 跨分割点搬移保 tool_use/result 成对；
可重注入 task-anchor 消息；嵌套子 harness 摘要（bounded 无 LLM 兜底：末 15 条 × 150 字）；
`force_compact` 走 `BeforeModelEvent.skip_model + synthetic_output`（"不调模型就作答"的通用原语）；
`enforce_turn_budget` 步聚合超 200k 字符时把最大 tool result 溢写 mcp_results/ 并就地重写已追加消息
（processors/control/compaction.py、tools/mcp.py:28-126）。

## OpenHarness (Python)

### 10. bypass 免疫敏感路径 deny + 目录根模式匹配
硬编码 fnmatch 凭证路径 denylist（`*/.ssh/*`、`*/.aws/credentials`、`*/.gnupg/*`、`*/.kube/config`、
自身凭证库）**最先求值**——先于工具 allow/deny、path rules、mode，且不可被 settings/full_auto/
--dangerously-skip-permissions 覆盖。`_policy_match_paths` 同时匹配规范路径与**尾斜杠形式**——
目录根 scope 工具（grep /home/u/.ssh）也命中 `*/.ssh/*` 类 glob（permissions/checker.py:18-200）。
**wudao 对照**：5 层管线 + bypass 免疫（.git/.claude/shell-rc）有；**凭证物 denylist 与尾斜杠目录根
匹配**需核对是否覆盖（~/.ssh、~/.aws、credentials 等）。

### 11. 跨进程 swarm 权限代理（worker → leader 文件协议）
子进程队友无法答交互 prompt → 权限请求落为持久文件：worker flock+tmp+os.replace 原子写
`pending/{id}.json`；交互 leader 呈现并解决（approve/reject、可编辑 `updated_input`、拒绝 feedback、
`permission_updates`=worker 侧应用的 always-allow 规则）；解决落 `resolved/`，worker 轮询。
带 worker 本地权限系统的 suggestions、`resolved_by` 首解者胜、并行的 sandbox-* 通道
（swarm/permission_sync.py:102-996）。**M11+ 产品基建**。

### 12. compaction carryover 附件（任务态跨压缩重建）
`tool_metadata` 边车持续策展工作态：task_focus_state（goal/近期用户目标/活跃 artifacts/verified
state/next step）、read_file_state（末 6 文件行跨+预览）、invoked_skills、async_agent_state（从工具
输出/元数据解析的 agent id/task_id）、recent_work_log、recent_verified_work。压缩后重渲染为结构化
附件前置于压缩上下文——**plan mode、活跃 artifacts、后台 agent 句柄在摘要化后存活**；固定 key 白名单
也进会话快照（engine/query.py:56-510、services/compact/__init__.py:566-733、session_storage.py:16-115）。

### 13. 逐轮升档压缩梯 + reactive prompt-too-long 重试
每 turn：auto-compact 检查 → microcompact（清旧可压缩 tool-result 内容）不够 → context-collapse
（非 LLM 结构塌缩，tool-pair-aware）→ session-memory compaction → 全量 LLM compact。独立地：
provider 抛 prompt-too-long → **一次强制 reactive 压缩（trigger="reactive"）后重试本 turn**；
`truncate_head_for_ptl_retry` 为最后非 LLM 手段；连续压缩失败帽（MAX_CONSECUTIVE_AUTOCOMPACT_
FAILURES）强制放行防死循环；每阶段 CompactProgressEvent 流给 UI
（services/compact/__init__.py:808-1660、engine/query.py:711-777）。
**wudao 对照**：cheapest-first 前四档有；**reactive 通道在 M7 留了接口未实现** —— 本次波次高价值候选。

### 14. Autopilot：持久 repo 任务卡队列 + 修复环 + 验证闸
RepoAutopilotStore 持久任务卡（registry.json + journal.md + 每次运行 markdown 报告），状态机
queued→preparing→running→verifying→waiting_ci→repairing→done/failed；卡来自 GitHub issues/PRs/
本地候选；每卡独立 git worktree；尝试失败 → repairing，**下一次尝试 prompt 内嵌上次 assistant
总结、失败阶段、失败命令摘要**（模型可见的跨尝试失败记忆）；本地验证闸；对 linked issue 评论进度、
装 cron tick、导 dashboard（autopilot/service.py:226-1195）。**产品级，M11+**。

### 15. 队友 mailbox 协议 + 双信号 abort
per-agent 文件邮箱（locked 原子写 + 类型化消息：user/shutdown/idle 通知/权限请求响应/sandbox 变体）；
队友播报 idle 供 leader 派活；TeamFile 成员含颜色/tmux pane/AllowedPath，`set_member_mode`/
`sync_teammate_mode` 全队同步模式切换（含进出 plan mode）；TeammateAbortController 双取消信号：
graceful（当前工具做完）与 force（立即）（swarm/mailbox.py:102-403、team_lifecycle.py:58-534、
in_process.py:52-101）。

### 16. query-loop provider 适配
max_tokens 钳到安全帽（128k 或窗口）；provider 仍拒 → **解析错误文本**（"supports at most N
completion tokens"）以 provider 极限透明重试本 turn（turn_count 回滚）；空 assistant 消息丢弃并出
解释事件；API 层 {429,500,502,503,529}+网络错指数退避+jitter 且尊重 Retry-After；bridge/ 以子进程
骑 Claude/Codex **订阅** CLI 会话（免 API key）（engine/query.py:90-126,753-799、api/client.py:35-113）。

### 17. 非多模态模型的视觉预处理
调用前检测 ImageBlock；模型非多模态且有 vision_model_config → 并行 image_to_text（侧视觉模型）描述，
就地替换为 TextBlock，流式状态事件（engine/query.py:560-630）。

### 18. dry-run 就绪门（静态预检判决）
`oh --dry-run` 无模型/工具/MCP/子代理解析全运行时：settings、auth 态、prompt 装配、命中 skills/
工具、斜杠命令分类（read-only vs stateful）、MCP 配置问题 → `ready|warning|blocked` 判决 +
具体 next actions（"run oh auth login" 等）（cli.py:124-592）。
**wudao 对照**：有 `doctor`；判决式（含斜杠命令预演）覆盖度需核对。

## 方法论备忘
- 机器检查的 mutation 不变量（双轨对齐、单插入/链、窗口 scope）比口头纪律强。
- "未声明的上下文手术被 hash 差分抓住" —— 审计互补于实时归因。
- 预声明 worker 种类杜绝父 agent 经 spawn 提权（威胁模型：模型自己）。
- 错误分类里 context-exceeded 永不跨 provider 回退（上抛给 compaction 反应）。
- skip_model + synthetic_output = "不调模型就作答"的通用原语（force_compact 等管理操作）。
- 事故态跨尝试传播（repairing prompt 内嵌上次失败）是 autopilot 类系统的关键。
