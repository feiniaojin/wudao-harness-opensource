# ω-2a 终审 · reasoning-replay 加固对（gate review）

> 审查对象：`git diff 24848e3..95bd76e`（7c63107 effort-aware gate + 95bd76e capped-tail handling & 报告）。
> 实现报告：`docs/research/42-omega-2a-reasoning-replay.md`。研究证据：`36-reasonix-dsh-increment-2026-08-22.md` §R5（机制与两处缺口，与本 diff 的动机逐条对上）。
> **总结论：CLEAN** —— 6 项 claim 全部成立，无正确性缺陷。Critical 0 / Important 0 / Minor 2（均为观测性与理论边角的加固建议，非阻塞）。

## 验证方式与可信度

- 本 session 被 hook 隔离在兄弟 worktree（inkline-craft-polish），git 经共享对象库直接读 `24848e3..95bd76e`；**工作树漂移检查**：agent worktree（agent-a5bae1569bd229123）中 src 与两个测试文件均与 `95bd76e` 提交 blob 逐字节一致（`git show 95bd76e:<path>` vs 工作树 diff 为空），因此下述测试结果反映的是**已提交状态**，非未提交改动。
- 实跑（经 `pnpm --dir` 于 agent worktree）：`terminal-repair.test.ts` + `reasoning-replay.test.ts` 30/30；providers 整包 **256/256**（与报告声称一致）。未跑全仓套件（报告已载证据）；未复核 cli 时序 flake（与本 seam 无关，接受报告说法）。

---

## Claim 1 — effort-aware gate（GAP 1）：CORRECT

**(a) 单一来源成立。** `effectiveReasoningEffort(input, config)`（`openai-compatible.ts:275-279`）是修复路径与请求体构造**唯一**的 effort 读取点：修复门在 `:320`，请求体在 `assembleOpenAIBody` 的 `const effort = effectiveReasoningEffort(input, config)`（~`:1226`，替换了原先 M58 的内联三元）。对 `packages/providers/src` 全量 grep `reasoningEffort`：仅剩 `config.ts:363-364`（配置解析）、`validatedInputEffort`（`:242-245`，公共边界一次性解析，`:138`/`:176` 两个入口都先走它再把 `valid` 传入修复路径——所以 `:277` 的 `as ReasoningEffort` cast 是被解析背书的）。修复路径没有任何残留的 config-only 读取。

**(b) none-effort 无 reasoning 的 tool 轮确实不重放（逐步 traced）。** `terminalRepairKind`（`:288-325`）：capped 分支不适用（reasoning 为 undefined）→ reasoning-only 分支要求 `!hasToolCalls` 不适用 → missing-reasoning 分支在 `:320` 被 `effectiveReasoningEffort(...) !== "none"` 拦下 → 返回 `undefined` → `generateWithRepair:344` `return first`（非流式）/ `streamWithRepair:389-391` 照常 `yield done`（流式）。无重放、无重试，有效 tool call 原样 settle。

**(c) M48 行为在应保留处保留。** 控制组测试存在且绿：`terminal-repair.test.ts:245`（effort "high" + 无 reasoning tool 轮 → `repairs === ["missing-reasoning"]`、`bodies` 恰为 2）。结构上恰好一次：`generateWithRepair:350-353` 对重放腿的返回值**不再重新分类**，直接 return；旧 M48 块（无 effort 配置 → effective 为 undefined → `!== "none"` 为 true）20/20 全绿，无回归。

**(d) request 级覆盖 config 级。** `:276-278`：input 非空即胜出。构造案例 config `"high"` + request `"none"`：门读到 `"none"` → 不重放；同时请求体 `effort === "none"` → `reasoningFormatBody`（`config.ts:153-185`）产出禁用形状（deepseek: `reasoning_effort:"none"`；qwen: `enable_thinking:false`）。**门与线上字节由同一函数决定，不可能不一致**——这正是单一来源的意义。测试 `:222` 钉住该案例（bodies 1）。

## Claim 2 — capped ≠ complete（GAP 2）：CORRECT（附 Minor 观测性关切）

**机制核实。** `isCappedReasoning`（`:34-36`）用 `endsWith(TRUNCATED_MARK)`；全部 cap 站点确实统一追加同一标记：非流式 reasoning/content/args 经 `capAccumulated`（`:449/:455/:459`），流式在 done 缝合处追加（reasoning `:662`、content `:660`、args `:649`）——检测器与写入端逐一对上。`terminalRepairKind:297-299` 返回 providers-local `"overflow"`；reasoning-only 分支加 `!capped`（`:304`，**不限 replay 模式**，与报告说法一致）；missing-reasoning 分支天然不可达（capped 蕴含 reasoning 有定义）。`replayReasoning`（~`:1404-1407`）对 capped 尾巴返回 `undefined`（省略可选的 `reasoning_content`）；`replayedReasoningTokens`（~`:1192`）跳过 capped。

**设计审查（settle-as-is vs Reasonix typed error）。** 实现者的论证在代码层面成立：
- `reasoning_content` 在 OpenAI-compatible wire 上确为可选追加字段，省略后即 pre-M47 的常规形状（`replayReasoning` 注释亦如此声明），请求保持 wire-valid；
- 流式路径的 `reasoning_delta` 已实时下发（`:609`），抛错无法回收已发字节，只会销毁一个 tool call 完整、finish 正常的有效轮次；
- 对 capped 的 reasoning-only finish，settle 与旧代码"重放后再退化也 settle"的终态相同（空 content 的 assistant 轮交给 loop 的 stop 语义），但省掉了必然再截断一次的 2M 下载——严格不劣于旧行为。

**是否有 silently-lost information？** 逐一排查：
- *accounting 消费者*：`reasoningReplayTokens` 全仓 grep 仅 4 处——core 声明（`model-client.ts:33`）、providers 生产（`openai-compatible.ts:1178`）、两处测试。**不存在任何按回放 token 记账的运行时消费者**；且跳过是**准确**计量（未发出的字节不计费），不是 under-report。
- *debug 面*：这是真缺口（见 Minor-1）——providers src 内零 log/零 telemetry（grep `console.|logger|telemetry` 无命中），overflow settle 也不经 `onTerminalRepair`。capped 事件在运行时**完全静默**；唯一持久痕迹是带内标记本身留在 session JSONL 的 reasoning 字符串里（事后可 grep `[truncated at 2M chars]` 诊断，不可实时观测）。

## Claim 3 — 标记误检边角：CONCERN（Minor，方向保守，可接受）

真实 reasoning 恰以 `[truncated at 2M chars]` 结尾才会误检（mid-string 已被 `endsWith` 排除，测试 `reasoning-replay.test.ts:168` 钉住）。**误检的爆炸半径**：该轮不 freeze-replay、后续请求省略其 `reasoning_content`、不计入回放估算——全部是"少做修复/少送上下文"方向：不崩溃、不出 wire-invalid 请求、不销毁有效 tool call，最坏是**那一轮**的推理上下文在后续请求中缺失（纯质量退化）。反向错误（真 capped 被当完整回放）才是 Reasonix 515026e11 修的 400 类断裂。**所以这是保守方向，选对了。**
结构化标记是否更便宜？——不：(i) `AssistantMessage` 加布尔要改 core（越本次边界）且**对已存储的旧 session 仍需标记检测做向后兼容**，净增代码；(ii) JSON envelope 破坏 "replayed bytes equal stored bytes"（`replayReasoning` 的存在理由）并波及所有 reasoning 消费者；(iii) 转义方案破坏字节保真。带内 `endsWith` 在约束下是正确取舍。对抗视角：prompt injection 诱导模型以标记结尾可压制该轮 reasoning 回放——仅质量旋钮，非安全边界。

## Claim 4 — 边界与提交卫生：CORRECT

`git diff --stat 24848e3..95bd76e` 恰 4 个文件：providers src + 两个测试文件 + `docs/research/42-*`。无 web/core/cli/server。逐提交：7c63107 = 2 文件（src + terminal-repair.test，42/70 行）；95bd76e = 4 文件（src + 双测试 + 报告，49/128 行）。文件集合与提交语义一一对应，与按名 stage 一致，无 `-A` 痕迹。evals 的 `reasoningReplay` 引用只是 lane 配置透传（`deterministic.ts:3944/4011`），"2MB" 命中是请求体 cap 的另一标记字符串（`:7137`），均不 pin 本次语义——报告说法核实。

## Claim 5 — 测试质量：CORRECT

10 个新测试（5 + 3 + 2），实测 30/30 绿。抽查 3 个，全部钉**行为**（wire 调用数 `bodies.length`、审计回调 `repairs`、settle 后的消息形状、第二跳请求的**线上 JSON** 断言），非内部实现细节；回退敏感（把门/守卫删掉，断言值翻转变 RED）：
1. `terminal-repair.test.ts:200`（none-effort 请求不重放）：旧代码会重放 → bodies 2 → RED。✔
2. `reasoning-replay.test.ts:125`（端到端 2M+1 截断尾不回出）：两跳真实 provider 调用，第二跳抓包断言 tool 轮无 `reasoning_content`、tool_calls 完整、usage 无 `reasoningReplayTokens`；回退 `replayReasoning` 守卫 → 字段出现 → RED。✔
3. 控制组 `terminal-repair.test.ts:245` 存在且有效（见 Claim 1c）。✔
一处如实标注：`terminal-repair.test.ts:285`（capped tool turn settle）在旧代码下同样 settle（无可达分支），是**钉住所选分支**的 pin 而非 RED 测试——报告措辞（"钉住所选分支"）如实，未夸大。

## Claim 6 — core 审计词表未扩展：CORRECT（正确的作用域划分）

core `TerminalRepairKind = "reasoning-only" | "missing-reasoning"`（`core/src/model-client.ts:123`）未动（diff 无 core 文件）。overflow 到不了 `onTerminalRepair`：`generateWithRepair:344` / `streamWithRepair:389` 的守卫在 `input.onTerminalRepair?.(kind)`（`:345`/`:393`）**之前**返回，TS 窄化使调用点类型即 core 词表。**判定：正确 scoping，不是损失。** 该回调的契约是"重发**之前**审计"（`:265-266` 注释；loop 在 `loop.ts:1030-1032` 停车并发射 `terminal_repair` 事件 `:380`）——overflow 根本不重发，为一个非修复发射修复审计既违背契约语义、又要为核心污染 providers-local 概念。真正的损失与 Claim 2 的 telemetry 缺口是同一件事（见 Minor-1），应留给专用观测字段而非修复词表。附注：`terminalRepairKind` 经 `providers/src/index.ts:34` 导出，加宽后的 union 是 providers 公共 API 的一部分——当前仓内无外部消费者，可接受。

---

## 缺陷与关切清单

| # | 级别 | 内容 | 建议 |
| --- | --- | --- | --- |
| M-1 | Minor | capped-tail 事件运行时静默：无 log/事件/usage 标志，唯一痕迹是存储历史里的带内标记（事后可诊断，不可实时观测）。发生率极低（单响应 >2M reasoning 字符）但恰是"模型后续轮次质量悄然退化"那类难归因事件 | 后续在观测 seam（如 usage 行加 `reasoningCapped: true`，或专用 observer）补一个信号；不必动 `onTerminalRepair` 词表 |
| M-2 | Minor | 标记碰撞理论边角：真实尾巴恰以标记结尾会被误判（方向保守：只损失该轮回放）；对抗性注入可借此压制 reasoning 回放（质量旋钮，非安全边界） | 接受。若未来要消除，可在存储 seam 记录 capping 布尔（届时带内检测转为旧数据兼容路径） |

**计数：Critical 0 · Important 0 · Minor 2。**

## settle-as-is 设计问的最终回答

**sound（机制与边界论证成立、无线信息丢失给现存消费者）——但 needs-telemetry**：capped 尾巴的 settle 在生产中目前只能靠事后翻 session JSONL 才能发现，补一个观测信号后该设计即完整。不采用 Reasonix typed error 是对 wudao wire 形状（可选 `reasoning_content`）与流式不可回收性的正确适配，不是偷懒。

---

*落盘说明：本 review 由隔离在 inkline-craft-polish worktree 的 gate reviewer 产出（hook 禁止跨 worktree 写文件），写在 `inkline-craft-polish/docs/research/51-omega-2a-review.md`，UNCOMMITTED；目标位置为 agent worktree `agent-a5bae1569bd229123/docs/research/51-omega-2a-review.md`，由调度方一条 `cp` 即可归位。*
