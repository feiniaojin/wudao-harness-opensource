# 研究代理终报：HarnessX/dsh/hive/hermes 四项目

> 提取自 09-19 三路调研代理会话（任务 ada0d9b9b50ccc687），永续迭代基准冲刺期间防丢底稿。

研究完成。已核对 wudao-harness 现状（0.3.43，core/cli/providers/server/web/slack/browser/evals，含 mission 战役、memory auto-refine、key-pool、OTel、terminal/pty、scheduler/cron、LSP v1、monitor watch、Docker 沙箱、PTC run-script、断流恢复等）与 6 个仓库最新源码（deepseek-harness 09-10 / hive 09-13 / hermes 08-29 / HarnessX 07-29 / open-harness 07-17 / OpenHarness 06-04）。

## 候选引进项（8 项）

**1. RL 训练轨迹导出 + episode 指标（HarnessX `harnessx/rl/` + `processors/observability/episode_metrics.py` + `recipe/verl_harnessX`）**
- 问题：wudao 有 evals（评估回路）但没有训练回路——无法把真实运行轨迹（逐步 token/成本/工具成败/exit_reason）导出为微调/RL 样本喂给 verl 类训练框架。
- 优点：append-only ledger 本就是全息轨迹，旁路读取零改内核；契合“悟道”生态（自产训练数据）。缺点：奖励函数设计、轨迹 schema 需与训练侧对齐，维护面扩大。
- M24：纯旁路读 ledger，请求字节零改动，零缓存代价。
- 超越点：从“评估 harness”到“生产训练数据”的闭环，evals 完全不覆盖。

**2. ACP 标准协议双端（dsh `packages/acp/` server + `subagent/subagent-acp` client）**
- 问题：wudao 的 server/web 是私有 API，外部编辑器（Zed 等）与第三方 harness 既不能驱动 wudao，wudao 也不能把别的 harness 当子代理用。
- 优点：server（会话管理/MCP 附加/权限应答/取消）+ client（out-of-process 子代理）双向收益；hermes 也有 ACP 佐证其成为事实标准。缺点：多养一个协议面、版本兼容负担。
- M24：ACP 会话是独立 session ledger，不影响主会话前缀，零代价。
- 超越点：生态互操作，私有 server API 无法替代。

**3. 运行时不变量自检（dsh `packages/runtime-diagnostics/invariants`）**
- 问题：wudao 的不变量（字节稳定、append-only、pairing）只在测试期由 det-06 等钉死 + 加载期 validate.ts 修复；live 运行中若扩展/插件破坏了数据关系无人发现。
- 优点：每个包声明并自检自己的持久关系，violation 归因到 owning package，全局开关+按包过滤。缺点：检查器本身要防误报，需区分“破坏”与“合法迁移”。
- M24：只读 ledger 断言，不改请求字节，零代价。
- 超越点：把不变量从“构建期防线”扩展到“运行期活体防线”，validate.ts 只覆盖加载修复。

**4. park 哨兵分类器（hive `framework/sentinel/`）**
- 问题：长任务 agent 常在目标未完时停下来问“要继续吗？”——多数是伪请示该直接续推，少数是真阻塞（登录过期/需求歧义）需人到场；现在只能靠人盯着。
- 优点：便宜一次性 LLM 分类 continue/done/needs_human（硬阻塞先于分类器短路），真阻塞经 Telegram/Slack 升级；wudao 已有 slack 通道可复用。缺点：分类器误判会自动放行或误打扰，需要保守校准。
- M24：分类器是独立小调用（自己的短前缀）；续推=追加新 user turn，append-only 零断裂。
- 超越点：ask-user/slack 只是管道，没有“停顿语义分类+自动续推”决策层。

**5. turn 级 verify-on-stop（hermes `verification_stop.py` + HarnessX `self_verify.py` 双项目佐证）**
- 问题：wudao 验收在 mission 级（棘轮）和 run 级（goal gate）；单回合内模型编辑代码后直接收尾、无新鲜验证证据时无人拦截。
- 优点：被动验证台账变有界 follow-up（合成 keepalive 工具调用防 stall guard 误杀）；只碰代码文件的回合才触发（md/log 白名单豁免）。缺点：每回合可能多 1-N 轮调用，须防验证递归。
- M24：nudge 以追加尾注/合成调用注入，不改写历史；额外轮次即缓存代价（可接受，前缀不破）。
- 超越点：粒度下探到回合级，mission/goal 门不覆盖短任务。

**6. 可移植执行世界（dsh `packages/e2b/`：fs/subprocess/terminal 三 seam 整体换远端沙箱）**
- 问题：wudao 沙箱仅 shell 工具走 Docker，read/write/edit 仍在宿主——文件工具与命令看到的文件系统不一致，且无法整体搬到云端。
- 优点：harness/模型调用/会话留本地，整个执行世界（fs+命令+终端）迁入一个远端 Linux 沙箱，一致性由构造保证。缺点：e2b 依赖+延迟， ephemeral 语义要处理会话内文件持久。
- M24：执行世界不影响请求字节，零缓存代价。
- 超越点：从“命令级沙箱”到“世界级沙箱”，现有 Docker 沙箱只是其本地特例。

**7. meta-agent 演化 harness 配置 + 合成回放门（HarnessX `meta_harness/`）**
- 问题：wudao 的 improve/ 演化的是记忆，constitution 是用户手写规则——harness 自身配置（工具集/processor 参数/prompt 模板）没有“用 agent 改进 + 防退化”的机制。
- 优点：changeset 浅 diff（可审计）+ 每轮合成冒烟任务过真实 run loop 才采纳 + journal 跨轮记忆。缺点：回放门只防崩溃不防质量回退，需配 benchmark 才闭环。
- M24：配置变更走 constitution 同纪律——轮界重启生效，会话中字节不动。
- 超越点：配置成为可演化资产，improve/constitution 均不覆盖此对象。

**8. 逢迎检测 + contrarian 注入（HarnessX `sycophancy_detector.py`）**
- 问题：对话型场景（wudao 的 slack/桌面端）模型连续多轮附和用户，无人挑战；constitution 只是静态规则注入，不检测行为。
- 优点：中英双语逢迎模式正则（中文模式现成）+ 连续 N 轮同意后注入单轮 contrarian 指令（只影响该轮），低成本行为矫正。缺点：正则启发式有误报，contrarian 可能过刚。
- M24：contrarian 块追加该轮 user 消息尾部，历史不改写；但它是动态尾注，须计入该轮缓存预期（一次性冷点）。
- 超越点：从“规则存在”到“行为闭环检测+干预”，wudao 无任何等价物。

## 已有等价物，不引进
- **spill 落盘**（dsh spill）→ 已有 output-caps/long-output/tool-result-budget。
- **持久终端**（dsh terminal）→ 已有 `cli/src/terminal/`（pty manager+tools）。
- **session 内 reminder/cron**（dsh schedule）→ 已有 `core/scheduler.ts`（vixie-cron、fire/no-catch-up、跨重启）+ schedules 全家桶。
- **凭证池 failover**（hermes credential_pool）→ 已有 `providers/key-pool.ts`。
- **代码执行 runtime**（dsh code-runtime）→ 已有 run_script PTC（更强：逐调用权限门）。
- **后台 job + 完成通知**（dsh jobs）→ 已有 monitor watch（steering 低优先通道、回合边界批量消费）+ bg agent registry，语义基本覆盖。
- **断线续传流**（open-harness resumable streams）→ 已有 0.3.41 断流重发 + server recovery/session-restore。
- **会话搜索/side-question/LSP/OTel/Docker 沙箱** → 均已有（LSP v1 单语言，dsh 的多语言 provider 化仅是渐进扩展非新设计）。

关键文件：`HarnessX/harnessx/{rl,meta_harness,processors}/`、`deepseek-harness/packages/{acp,e2b,runtime-diagnostics,guard}/`、`hive/core/framework/sentinel/`、`hermes-agent/agent/{verification_stop,turn_liveness,background_review}.py`。