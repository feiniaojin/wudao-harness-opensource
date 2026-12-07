# prime-agent 长程任务执行（"理论上可以一直执行"）深挖

用户点名（2026-09-02）：「有人说它的长程任务执行设计得特别好，理论上可以一直执行，我们有没有什么可以参考他们的」。来源 `packages/coding-agent/docs/long-running-agents.md` + `src/core/goals.ts`(290 行) + `src/core/autonomous.ts`(593 行) + `src/core/cron-jobs.ts`(1735 行)。

## 一、"一直执行"由哪些机制叠出来

| 支柱 | prime-agent 做法 | wudao 现状 | 裁决 |
| --- | --- | --- | --- |
| 常驻 worker（detach/attach） | daemon supervisor + session worker，关 TUI 不停 worker；restart 后 rehydrate 会话/调度/保留子代理（long-running-agents.md:45-67） | 桌面端 sidecar server 常驻 + 会话 JSONL 恢复；CLI headless | 已有等价面（产品形态不同），不搬 |
| 调度（heartbeat/schedule） | `/heartbeat`（用户）+ `rlm_heartbeat`（agent 多个）+ `schedule` cron/一次性；per-session 持久；due tick 先 claim 再投递（崩溃不重放）；missed 合并不积压（:112-171） | M61 scheduler：cron/at/interval、确定性 jitter、fire-on-idle、no-catch-up、7 天过期、.wudao/cron.json、agent 可经工具自建 | **已有/同构**（cron 重放崩溃安全 = 40 号队列 P0#1 已修） |
| 压缩连续性 | 溢出/阈值双触发结构化摘要；kernel 跨压缩持久；「压缩不是完成信号」（:228-239） | cheapest-first 管线 + compact 边界 resume（M7/M24） | **wudao 领先**，不搬 |
| agent 间通信 | `agent_message.send` steer/follow_up/auto 三态投递 | M64 fleet UDS 对等消息（99 号队列已勾销） | 已有 |
| 掉线恢复 | 无 | ω99-9/11/12 mid-stream 恢复 | **wudao 独有** |
| **持久目标** | `GoalState`：objective + tokenBudget + tokensUsed/timeUsedSeconds/continuationsUsed 记账；harness 在普通 turn 后自动注入 continuation prompt；`goal.complete()` 由 agent 自报（goals.ts:13-26,207-230）；预算尽 → `budget_limited` + 收尾提示（:232-251）；pause/resume/clear | M61 §3 `/goal`：stop-seam 便宜模型评估者三态判定（not-yet/met/impossible）+ stall guard（STOP_BLOCK_CAP=3）；**无预算、无资源记账、无 pause/resume 命令** | **部分缺口 → ω99-13** |
| **自治模式（确定性门）** | `--autonomous-gate "npm run check"`：完成判定 = 命令退出码；门失败输出有界回注续跑；**git worktree 快照去重**（同门失败且快照不变 → 不重跑、attempt++，输出 "workspace unchanged" 提示；attempt>maxRetries → retry_exhausted）（autonomous.ts:276-357）；四限：continuations/turns/tokens/墙钟（:257-273） | `/goal` 只有 LLM 评估者一条判定路 | **缺口 → ω99-13** |
| 自进化 | Continual Harness（98c 专析） | ω-3/ω-7 + ω99-6b/7b 已落地 | 已闭 |

## 二、两个被点名机制的解剖与优缺点

### 2.1 prime 的 Goal（goals.ts）

**机制**：状态机 idle→active→(paused\|budget_limited\|complete\|error)；active 时 harness 在每个普通 assistant turn 后注入 continuation prompt（含 objective + 用量状态 + "完成前逐条审计、不许因预算尽或想停就 complete" 的纪律）；预算尽注入收尾提示（进度/剩余/阻塞/下一步）；完成报告 tokens/time。

**优点**：目标跨 turn/跨压缩持久；**资源有界**（tokenBudget 是"一直执行"的安全阀）；用量记账完备（tokens/time/continuations 三计数）；预算尽的收尾提示是好语义——不是急停而是"体面收场"。

**缺点**：完成由 agent **自报**（`goal.complete()`），防早完成只有提示词纪律，无外部校验；无 stall 检测（依赖模型自觉）。

**wudao 对照**：评估者外部判定强于自报；stall guard 独有；但**无任何资源界**——不可达但貌似可成的条件 + 评估者持续 not-yet + agent 持续用工具 = 无界燃烧（stall guard 只拦无工具空转，工具狂用型死循环无人拦）。无 goal 级用量记账。

### 2.2 prime 的 autonomous 门（autonomous.ts:276-357）

**机制**：门 = shell 命令数组；stop 前逐个跑（exit 0 且无 error/超时 = pass）；失败 → 有界输出（截断）经 continuation prompt 回注"修它"；**快照去重**：门失败时记 `git status --porcelain -z + git diff --binary HEAD`（排除 verification/target 等目录）快照，下次先比对——快照未变则**不重跑**、attempt++、注入"workspace 未变，先改代码再试图完成"；attempt > maxRetries → retry_exhausted 终止。

**优点**：机器可验证目标上判定**确定**（退出码，无幻觉）；失败证据直接回注（模型拿到的是真实测试输出不是转述）；快照去重掐死"反复撞同一堵墙"的浪费；重试预算防无限门循环。

**缺点**：与 goals **不组合**（自治模式的门和 /goal 的 prose 目标是两个隔离特性，一个目标要么 prose 要么门，不能"门过且条件达成"双判）；shell 执行面需授权边界；依赖 git 仓库（快照去重在非 git 下退化）。

**wudao 对照**：`/goal` 判定单路（LLM 评估者）——机器可验证目标上引入两层浪费：评估者调用成本 + 最便宜模型幻觉判 met/impossible 的风险。

## 三、落地裁决（ω99-13「/goal 预算与确定性门」）

1. **`--gate "<cmd>"`**：/goal 附加确定性门。判定序：门红 → **确定性 not-yet**（失败输出为 reason，**不调评估者**——省钱+防幻觉）；门绿 → 再让评估者判 prose 条件（prose 条件存在时）。门命令由用户在 /goal 指令行给出（用户授权自足，同 prime CLI flag 形态）；超时 + 输出上限 + 非 git 仓库去重降级；快照去重 + attempt>maxRetries → retry_exhausted 清目标。
2. **`--budget N`**：goal 级主调用 token 预算（复用 ω99-8b querySource 恰一次分区，只计 main）；stop seam 先查预算再判定：预算尽 → **最后一轮收尾**（block 一轮注入 wrap-up：进度/剩余/阻塞/下一步，然后强制 allow + outcome=budget_limited）。
3. **记账**：GoalStateSnapshot 加 tokensUsed/continuationsUsed；status() 显示；outcome entry 带完成用量报告。

**明确不搬**：daemon/attach CLI 族（产品形态不同）；prime 的 agent 自报 complete（wudao 评估者判定更强，保持）；RLM heartbeats 双轨（wudao cron 工具单轨已覆盖）；四限全搬（wudao 已有 stall guard + 新预算界，墙钟/turn 限留 R 池按需）。

## 四、超越点（对 prime 全部相关特性）

1. **门 ∧ prose 双判组合**：prime 的 goals 与 autonomous 门隔离从不组合；wudao 一张 /goal 面上"门红=确定性 not-yet（零评估者调用）→ 门绿才升级到 prose 判定"。
2. **预算收尾轮的精确边界**：prime 只翻状态+注入提示（budget_limited 后仍可能继续跑）；wudao stop-hook 形态天然给"最后一轮收尾后强制 allow"的确定性边界。
3. **预算记账搭 ω99-8b 分区铁轨**：querySource 恰一次分区保证只计主调用（prime 无用量分区概念，child usage 归账是另一套）。
