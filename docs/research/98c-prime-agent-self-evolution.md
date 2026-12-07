# prime-agent 自进化（Self-Evolution）机制深挖

## 项目身份

Prime Agent 是 Prime Intellect 出品的开源 "Self-Improving RLM Harness"（README.md:12）：TS 宿主（packages/coding-agent，daemon/worker/kernel 三层）+ 常驻 Python REPL 内核（prime-agent-runtime/src/rlm）。其「自进化」= Continual Harness：把 prompt notes / memory / skill 描述 / subagent 规格存为**可版本化、可回滚的持久状态**，由 `/refine` 用 LLM 对当前轨迹做小幅、带证据的 CRUD 更新，并重建系统提示词使其生效。README.md:42 引用论文 arXiv:2605.09998（Continual Harness）；主论文 arXiv:2608.23552。

## 核心裁决：自进化的本质

**不是权重训练。** 全仓库（TS src + Python runtime）搜索 rollout/reward/GRPO/finetune 无任何训练代码；"rollout" 仅指子代理轨迹的只读观察（prompts/rlm.ts:166）。README 链接的 verifiers / prime-rl 训练设施是**兄弟项目，不在本仓库内**。所谓 self-improving 是**上下文层的进化**：LLM 提议 → 校验 → 落盘 → 快照 → 回滚 → 重注入提示词的单谱系增量循环，没有种群/变异/奖励模型，本质是「可审计的自动化记忆-提示词策展回路」。价值恰恰在工程纪律（不可变基座提示词、before/after 快照、双门控、scope 隔离），不在 "进化算法"。

## 自进化机制解剖（数据流）

```
输入 ──► 处理 ──► 存储 ──► 生效

[输入] 当前会话轨迹序列化(末80k字符, refinement.ts:906)
       + 当前 harness state 概览(每kind前40条, refinement.ts:522-546)
       + 历史精炼记录(全局refinements.jsonl + 会话custom entries去重合并, refinement.ts:406-419)
       + scope策略指令 + 用户/refine instructions
[触发] ① 手动 /refine [instructions] [--global] [rollback <id>] (slash-commands.ts:159, agent-session.ts:6105-6120)
       ② agent自呼 await refine.run(instructions, global_) — Python内核经host bridge调度,
          turn结束才执行,从不mid-cell (skills/refine/src/refine/__init__.py:28-58;
          agent-session.ts:3021-3083, 7636-7656)
       ③ auto-refine: 每25个assistant turn 或 compaction后触发, 先过廉价LLM评审门
          (shouldRefine JSON裁决) + 20分钟cooldown (agent-session.ts:7864-7975;
          settings-manager.ts:893-906: enabled=true默认开, turnInterval=25, compact=true)
[处理] planRefinement: LLM(REFINEMENT_SYSTEM_PROMPT, refinement.ts:123-173)输出JSON提案
       {summary, rationale, expectedOutcome, edits[{action=create/update/delete, kind,
       title, content, reference, arguments...}]} (refinement.ts:880-948)
       → 截断感知JSON抽取(refinement.ts:570-631) → validateEdit(refinement.ts:673-714):
         拒绝编辑base_system_prompt、skill必须带python reference+arguments契约
       → applyRefinementProposal逐条应用, 记before/after快照, version+1
         (refinement.ts:716-811); baseline冲突检测拒绝"规划期间被改"的条目(refinement.ts:735-749)
[存储] 双层JSON store: 会话本地 <session-artifacts>/<id>/harness/harness_state.json +
       全局 ~/.prime/agent/harness/harness_state.json (docs/rlm-runtime.md:193-199;
       refinement.ts:269-279)。原子写(tmp+rename+mode保留, refinement.ts:345-359)
       全局精炼追加refinements.jsonl(refinement.ts:374-379); 本地精炼记入会话JSONL
       custom entry "prime-agent.refinement"(refinement.ts:21, agent-session.ts:8363)
       Python内核侧同一文件, mtime检测跨进程重载防互相覆盖(harness.py:187-197)
[生效] _applyRefine后立刻重建系统提示词(agent-session.ts:8373-8374),
       注入mergeHarnessStates(全局+本地)后的"# Continual Harness State"段
       (agent-session.ts:4391, 8029-8035; system-prompt.ts:108-109,147-148;
       refinement.ts:429-520 — 每kind限6条、内容截180字符控token)
       → 下一turn即生效。内核内还可直接 rlm.harness.create_memory(...) CRUD
       (prompts/rlm.ts:47; harness.py:531-675; 懒解析代理 __init__.py:184-230)
[回滚] /refine rollback <id>: 由before/after快照生成逆提案(refinement.ts:813-845,
       892-904), 全局精炼可跨会话回滚(refinements.jsonl)
[反射性] RefinementEvent(trigger/changes/evidence/outcome)本身持久化
       (refinement.ts:792-799; harness.py:113-122)并作为下次refine的输入
       (prompt中的"recent refinements"段, refinement.ts:508-517)
```

## 关键证据清单

- `README.md:12,42,48` — "Self-Improving RLM Harness"；Continual Harness 定义；/refine 概述
- `packages/coding-agent/src/core/refinement/refinement.ts:123-173` — 精炼器系统提示词（4 种 kind、最小编辑、禁止改基座提示词、scope 策略全文）
- `refinement.ts:175-185` — auto-refine 评审门提示词（shouldRefine JSON 裁决）
- `refinement.ts:30-32` — RefinementKind = prompt|memory|skill|subagent
- `refinement.ts:673-714` — validateEdit：`base_system_prompt is not editable`(680-682)、skill 需 python reference+arguments
- `refinement.ts:716-811` — applyRefinementProposal：逐条应用、快照、version+1、记 RefinementEvent
- `refinement.ts:813-845` — rollbackProposal：before/after 快照逆推
- `refinement.ts:880-948` — planRefinement：轨迹末 80k 字符 + 状态概览 + 历史 → JSON 提案（906 行截断；921-926 强制非 reasoning 模式保证 JSON 预算）
- `refinement.ts:963-1012` — reviewAutoRefine：第二级 LLM 门控
- `refinement.ts:429-520` — formatHarnessStateForPrompt：注入格式与 token 预算控制
- `refinement.ts:326-343, 345-359, 374-379` — 双 store 合并 / 原子写 / refinements.jsonl 全局历史
- `packages/coding-agent/src/core/agent-session.ts:8182-8269` — _planRefine：scope 解析、baseline 捕获、扩展可替换提案器(8227-8253)
- `agent-session.ts:8294-8402` — _applyRefine：LLM 调用后**重读目标状态防覆盖**(8330-8332)、落盘、写审计 entry、**重建系统提示词**(8373-8374)
- `agent-session.ts:7864-7975` — _maybeAutoRefine：门控+cooldown+pending/branch 版本管理
- `agent-session.ts:3021-3083` — `refine.status`/`refine.run` host bridge（agent 自调度精炼）
- `agent-session.ts:7636-7656, 3704-3712` — refine.run 在 turn 边界被消费（从不 mid-cell）
- `packages/coding-agent/src/core/settings-manager.ts:893-906` — autoRefine 默认值（enabled true / 25 turns / compact true / cooldown 20min）
- `packages/coding-agent/src/core/system-prompt.ts:108-109,147-148` — harness 状态注入系统提示词
- `packages/coding-agent/src/core/prompts/rlm.ts:47,178-181` — 内核侧 CRUD 调用契约 + `await refine.run()` 使用时机指引
- `prime-agent-runtime/src/rlm/harness.py:94-122` — HarnessEntry/RefinementEvent dataclass（version、scope、source 字段）
- `harness.py:187-197` — mtime 跨进程重载（内核与宿主 /refine 共写一文件）
- `harness.py:677-720` — record_refinement + plan_refinement（"诊断→改最小条目→下个动作验证→记录结果"四步协议）
- `prime-agent-runtime/src/rlm/__init__.py:184-230` — _HarnessProxy：解析失败降级 in-memory、无本地 store 时写报错读为空
- `packages/coding-agent/skills/refine/src/refine/__init__.py:28-58` — refine.run 薄封装（仅调度，返回 {"scheduled": True}）
- `packages/coding-agent/src/core/kernel/bootstrap.ts:42-53` — 内核就绪自检：断言全部 harness CRUD 方法+reference/scope 签名存在
- `packages/coding-agent/docs/rlm-runtime.md:193-199` — Continual Harness State 官方文档（存储位置、回滚、基座不可变）
- `packages/coding-agent/docs/extensions.md:439-464, 2581` — session_before_refine/refine_complete 钩子（可用便宜模型替换提案器）
- `prime-agent-runtime/test/test_harness.py`（30 个用例）— CRUD、scope 路由、外部写重载、损坏容错、in-memory 降级全覆盖

## 基础设施依赖：核心 vs 配套

**机制核心（极轻）**：任意 LLM chat API（`completeSimple`，pi-ai 抽象）、JSON 文件存储、会话持久化（JSONL）。无训练集群、无向量库、无环境 hub、无奖励模型——这些都在 Prime Intellect 的兄弟项目（verifiers/prime-rl）里，本仓库一行都没有。

**工程配套（重但非本质）**：turn 边界调度与 agent-idle 屏障、AbortController/branchVersion 并发控制、cooldown 与 pending 状态机、headless 串行模式、双进程 mtime 同步、Python 内核↔TS 宿主 bridge、扩展钩子。这些解决的是"精炼发生在多进程长会话中"的一致性问题；单进程实现可大幅简化。

## 可移植性裁决表（面向 wudao-harness：本地、无训练、推理 API、TS）

| 子机制 | 依赖 | wudao 可落线性 | 落地形态建议 | 成本 |
|---|---|---|---|---|
| 四类条目版本化 ledger（prompt/memory/skill/subagent，version/scope/source 字段） | JSON 文件 | 可 | `HarnessStore`：会话级 + 全局级两个 JSON，条目带 version 与 updated_at；与现有 Agent Notes 体系区分（Notes 是人策展，这个是 LLM 策展） | S |
| /refine 提案器（轨迹→JSON edits） | 一次 LLM 调用 | 可 | 会话末 80k 字符序列化 + 状态概览 + 历史作为 user prompt，固定 system prompt 要求最小编辑；照抄其截断感知 JSON 抽取（refinement.ts:570-631 很值得抄） | S-M |
| 评审门（shouldRefine 两段式）+ turn/compact 触发 + cooldown | 廉价 LLM 调用 + 计时器 | 可 | turn 计数器 + 压缩事件钩子；门用便宜模型（国产模型成本优势明显），20min cooldown 防骚扰 | M |
| before/after 快照回滚 | 无 | 可 | 每次 refine 存 AppliedEdit 快照；`/refine rollback <id>` 生成逆编辑 | S |
| 基座提示词不可变守卫 | 无 | 可 | validateEdit 拒绝 `base_system_prompt` id——防自进化污染人格/安全基座，wudao 多 persona 场景尤其必要 | S |
| 系统提示词重注入（merged 状态 + 概览限流） | 无 | 可 | 每类前 N 条、每条截断展示、"+k more"；refine 后立即重建 prompt | S |
| scope 策略（本地默认/全局显式，全局只收跨会话稳定教训） | 无 | 可 | wudao 桌面多会话场景天然需要；全局写要显式 flag | S |
| 内核内 CRUD（`rlm.harness.*`）+ mtime 跨进程同步 | Python 常驻内核 | 改造后可 | wudao 无 Python 内核：改为暴露 `harness_memory` 工具（TS 实现 CRUD），agent 在会话中直接读写；单进程则 mtime 同步可整体省略 | M |
| skill 条目强制 python reference/arguments 契约 | Python 技能体系 | 改造后可 | wudao skills 是 markdown/prompt 型：reference 改为指向技能文件路径或工具名+参数 schema；契约校验保留（防 LLM 发明不存在的技能） | S |
| subagent 规格条目 | 子代理体系 | 改造后可 | 若 wudao 有 subagent/persona 分身，规格条目渲染成"可匹配的任务模板名册"（refinement.ts:474-478 的做法） | M |
| refine.run turn 边界调度（agent 自呼、turn 末生效） | 会话循环钩子 | 改造后可 | 工具只置 pending 标志，turn 结束后消费并重建 prompt——避免 mid-turn 改提示词的一致性问题 | M |
| 可执行 Python 技能（skill 即 kernel 可 import 的包） | 常驻 Python REPL | 不值得 | wudao 是 TS；为可进化性引入 Python 执行面属安全/工程双输，技能进化到"描述+调用契约"层即可 | L |
| daemon 多进程状态同步/串行 headless 屏障 | daemon/worker 架构 | 不需要 | wudao 桌面单进程为主，直接省略；仅保留"refine 期间不并发写 store"的简单互斥 | — |

**不值得搬的**：权重训练类一切（本来就没有）；以及把 "进化" 夸大成种群/变异算法的想象——prime-agent 自己也没做，它的诚实设计（最小编辑+证据+回滚+不可变基座）才是该学的。

## 其余亮点（简）

- **子代理用量/成本归账**：子代理 usage 异步折入发起它的父 turn，持久化 `child_usage_attributed` entry，重载后重放（docs/rlm-runtime.md:180-189）——多代理成本核算的干净做法。
- **agent 间直接通信**：`agent_message.send(..., receiver_role=...)`，运行中代理可互相发现/Steering（src/core/agent-messages.ts；调用契约见 harness.py:730-735）。
- **prompt-as-a-variable / RLM 递归**：常驻 Python REPL 中 `rlm('sub-task')` 生成真子代理，深度受控（src/core/rlm-max-depth.ts；docs/rlm.md）。
- **结构化 compaction**：阈值+溢出双触发、结构化摘要、累积文件追踪、迭代摘要承接（docs/compaction.md；src/core/compaction/）。
- **精炼扩展钩子**：`session_before_refine` 可跳过或用便宜模型替换提案器（docs/extensions.md:439-464, 2581 的 custom-refinement.ts 示例）。
- **内核就绪自检**：bootstrap 用一段 Python assert 链校验宿主↔内核 API 契约版本（kernel/bootstrap.ts:53）。
- **goals/heartbeats/schedules**：跨 turn 持久目标 + 周期重入（src/core/goals.ts、cron-jobs.ts、skills/rlm-heartbeat）。

---

**「自进化本质」结论**：prime-agent 的自进化 = Continual Harness：一个版本化、可回滚的 prompt/memory/skill/subagent JSON 状态账本，由 /refine（手动、agent 自调 `refine.run()`、每 25 turn/压缩后自动三级触发）用 LLM 对当前轨迹产出最小、带证据的 CRUD 编辑，经校验落盘后重建系统提示词下一 turn 生效。完全没有权重训练（无 reward/rollout 训练代码，verifiers/prime-rl 是仓库外兄弟项目）。它是"可审计的上下文层策展回路"，不是进化算法——真正值钱的是工程纪律：不可变基座提示词守卫、before/after 快照回滚、二级 LLM 评审门 + cooldown、本地/全局 scope 隔离。

**可落地 top-2**：
1. **双层层 + 快照回滚 + 提示词重注入**（成本 S）：HarnessStore（会话级/全局级 JSON、version 字段、快照、`base_system_prompt` 不可编辑守卫）+ refine 后重建系统提示词，直接复用 refinement.ts:716-811 的应用/校验逻辑与 429-520 的注入限流格式。
2. **三级触发 + 两段式门的 auto-refine 循环**（成本 M）：turn 计数（默认 25）+ compaction 事件触发，先由便宜国产模型出 shouldRefine JSON 门控，过门再用主模型出 edits 提案，20min cooldown + 轨迹末 80k 截断输入——这是把「会话经验进化」全自动化的最小闭环。
