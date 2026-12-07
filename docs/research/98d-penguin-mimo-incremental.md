# 98d — penguin-harness / MiMo-Code 本周上游增量 digest（2026-09-02）

## 区间概述

- **penguin-harness** `9ad71b55..9d219c7d`（+6 commits）。核心两笔：#539 per-rotation context assembly（三级运行参数规则）、#571 静默超时 + 梯子重置。其余 4 笔为 server 静态压缩 / 有序 schema 迁移 / web-dist 启动检查 / CI，运维向。
- **MiMo-Code** `75190e25..3282b34c`（+16 commits）。核心：#2294 compaction-projection 三连提交（f551822a 投影 + 893d7e83 冻结前缀快照 + 6080a114 tool_choice auto）、#2308/#2309 voice_input 强制工具调用协议、#2306 defaultModel 稳定回退、#2307 compose-next spec 落 worktree、eb6766d5 prompt Tools 段重写、ceaf172b llm-server 地址通告。MCP OAuth branding / codex 模式按指示跳过。
- 本地两仓均停在区间基线（未 pull），全部证据经 `git show <sha>:<path>` 读取；只读纪律未违反。

---

## P1. penguin #539 — per-rotation context assembly（三级规则）

**机制**（读自 `git show 9d219c7d:packages/core/src/agent.ts` 等）：
- `Agent.assembleContext(spec)`（agent.ts:336-437）：每次"开 context"都从磁盘重读全量 Agent State（system_config.yaml 完整解析、AGENTS.md、vault、Skills 元数据、Memory 索引、排程表、日期），组装出 systemPrompt + toolConfig + commandPolicy + compaction + maxTokens。**三个 opener 走同一过程**：createSession、压缩完成后的 `openNextContext`（agent.ts:1069-1082：`assembleContext → environment.reconfigure → openAssembled`）、resume 到已关闭 context。会话中途改 AGENTS.md / 加 MCP server / 改 vault，在**下一次压缩轮换**生效，运行中 context 永不变。
- 三级规则：**strict**（system prompt、工具集含 MCP、compaction 设置、模型引用 = request prefix，整个 Trace 文件字节固定，只在轮换点变）；**soft**（thinking level：纯 per-request 参数、任何位置不落盘，`ContextEngine.setThinkingLevel`（context-engine.ts:584-586）从下一个 LLM 请求生效，每个变更点提醒"建议先压缩"——Anthropic 系 thinking 块参与缓存前缀，变 level 会断缓存）；**unrestricted**（approval mode 每次决策从 DB 重读；命令策略与每工具权限归 strict，context 打开时读一次，"no approval decision reads a file"）。
- 失败安全：opener 抛错（yaml 解析失败）→ run 带错失败，engine 保持旧 context、无 pending rotation，下次触发从一致状态再压（context-engine.ts:1862-1866）。
- MCP 连接按配置身份缓存（`McpToolProvider.reconfigure`，mcp/provider.ts:212-231）：resolved server JSON 串作为身份，未变的保留活连接与已发现工具（不重拉起），删除/变更的关闭，仅新增/变更/上次失败的懒连接。
- `pumpOpener`/`MergeQueue`（internal/merge-queue.ts:58-78）：opener 的 emit 记录（mcp_connect_begin/end、tool_list_ready）边产边 yield，轮换期间慢连接不是静默间隙。

**解决什么**：配置编辑只在下一 Session 生效的僵化；把"配置可变点"对齐到"缓存本来就要断的点"（压缩轮换），消除额外缓存代价。

**wudao 对照**（已有大部分等价物，粒度不同）：
- wudao 在 **run settle**（轮间边界）落配置变更：`pendingProviderApply` / `pendingExtSwap` / `pendingTools`（agent-driver.ts:1402-1433），in-flight run 的 prompt/tool 字节冻结（within-run M24 不变量）；`state.systemPrompt` readonly + 唯一豁免重写缝 `replaceSystemPrompt`（core/src/state.ts:13-25，尾部字节不变契约）。→ wudao 是"急切、细粒度（每 run）"；penguin 是"惰性、粗粒度（每压缩轮换）"。wudao 响应更快但每次落变更即付一次缓存断裂；penguin 免费但编辑要等下一次压缩。
- 三级分类 wudao 已隐式成立：prompt/tools=类 strict；reasoningEffort 走 per-request override（agent-driver.ts:2294-2299、compaction.ts:1091）且国产模型前缀缓存只按消息字节键控（采样参数不断缓存——penguin soft 级的"断缓存提醒"是 Anthropic 特有，对 wudao 目标模型不成立）；permission 每决策判定。缺的是**显式 doctrine 文字**与"压缩边界=免费配置变更点"这条对齐。
- MCP reconfigure 对账：wudao MCP 是 append-only 延迟加载（`landTools` agent-driver.ts:1427-1435），不支持会话中删改 server，故 keep/close/reconcile 机制暂无适用面。

**差距假设与成本**：核心可借的是一条**调度规则**而非代码：当 `pendingExtSwap`/`pendingTools` 积压期间恰好发生压缩，可在压缩边界（缓存已断）一并落地，省一次 mid-session 断裂。适配成本低（driver settle 逻辑加一个压缩边界旁路）；收益随 run 长度增长，CLI 短 run 场景收益小。MCP 配置身份对账留作未来 live-MCP-edit 的参考机制，现在不引进。

---

## P2. penguin #571 — 静默超时语义 + "收到过内容就重置"的梯子（★ 本区间最重要）

**机制**：
- 静默看门狗语义修正：`timeoutMs` 一直量的是"距下一个上游事件的等待"，只在 `await it.next()` 期间武装、每个事件重置、不含消费侧时间（generative-model.ts:1141-1148 armTimer/clearTimer，:1194-1203 仅 race 上游）。文档与默认值改为承认这一点：120s→300s（default-config.ts:948-958），因为 GPT-5/Gemini 思考阶段完全不上 wire，整个思考期落在首事件前的单一间隙里，120s 等于"思考不得超过两分钟"。
- 配套：每个请求都带 `thinking_summary: true`（generative-model.ts:1419-1425）——网关有此能力则映射、无则丢弃，思考过程变成可见事件流，看门狗持续被喂。
- **双计数器梯子**（context-engine.ts:331-357 `TurnRetryState{attempts,consecutive}` + `receivedContent`）：`attempts` 计本 turn 全部尝试（单调、不回退，事件里的 "attempt N" 用它）；`consecutive` 只计"尾部连续一无所获"的尝试。**收到过任何流消息（receivedContent）就把 consecutive 清零**（:835-849）——建立过连接且模型在写，掉线是新的传输故障而非"第 n 次证据"。绝对上限 `maxTurnAttempts=20`（:187-195、:549）兜底"每次都流一点然后掉"的端点。`[turn_retried]` 把已产出的所有内容带进每次重试的输入，turn 持续前进而非重复自己。
- 边界纪律：compaction 循环**共享预算但不借重置**（:448-457 注释）：committed-but-unusable（空摘要/调了工具的摘要）不算进度——"产出了内容"在那里恰是循环出错的证据。

**解决什么**：两类真实故障——(a) 思考不上 wire 的模型被 idle timer 腰斩；(b) mid-response 掉线（`UND_ERR_SOCKET`）把 5 次重试梯子一次烧光，且重试从头来过、已生成内容全丢。

**wudao 对照**：
- (a) 已覆盖：M58 §B 流静默看门狗（providers/src/openai-compatible.ts:635-670，armed-only-while-read-pending、每读重置、typed StreamIdleError 走梯子；anthropic.ts:266-291 同款）。默认 45s（:1089）。wudao 目标模型（DeepSeek/GLM/Qwen）reasoning_content 边想边流，首事件间隙小，45s 成立；风险仅在未来接入"思考不上 wire"的模型（GPT-5/Gemini 类）时——届时需要 penguin 的"默认值覆盖思考期"校准与（若网关支持）thinking summary 标志。一行警示即可，非现在的活。
- (b) **真缺口**：wudao 的 `withRetryStream` 只在**首个事件之前**重试（`produced` 守卫，openai-compatible.ts:1311-1347——理由是重放会复制已交付输出）；模型腿 fallback 链同样 post-delta 拒绝（model-fallback.ts:80-88）。已流出 delta 后的传输失败 → loop.ts:1895 `throw err` → run 终止；部分输出只在 abort 时持久化（`finalizeInterruptedStream`，loop.ts:1651-1667，仅在 isAbortError 分支调用），StreamIdleError/掉线的已流文本**不落历史、全部丢弃**。
- 缓存兼容性证据：引擎级重试若把已产出内容作为**尾部追注**（`[turn_retried]` 标记消息 append 到同一前缀之后）重发，前缀字节不变、仅后缀增长——与 M24 追加式不变量同构（对照 cold-cache.ts:333-380 的 append-only 检测只看 firstDivergentLine>0，后缀追加不触发）。

**差距假设与成本**：候选——loop 级"mid-stream 掉线恢复臂"：catch 可重试传输错（receivedContent=true 时），把部分输出落为合成标记消息，附 `[turn_retried]` 上下文重发；配套 consecutive-reset + 绝对上限（wudao 已有 `maxRetries` 概念，加 per-turn 绝对 ceiling 一行）+ 尝试序号单调事件。成本中（loop 重试臂 + 部分持久化 + 事件 + 测试），不动 provider 层 `produced` 守卫（它防复制输出的理由仍成立，恢复上移到 loop 层正是 penguin 的结构）。

---

## P3. penguin 运维四笔（快速过）

- **ebb3e1f9 静态压缩**：server 出口 brotli/gzip + 预压缩资产（packages/server/src/app.ts）。wudao server 是 localhost WS + 静态占位前端（server/src/index.ts:1-9），环回流量压缩无收益。**否**——仅当 desktop server 将来走 LAN/远程再翻出。
- **3fcfca60 有序迁移**：PRAGMA user_version 盖章 + 冻结 DDL（migration 不 import 活 schema）+ `swapSafe` 轴（热更新回滚前代不碰新增列）+ 幂等收编（declarative 双轨期每条迁移容忍已应用）。wudao 持久层是 JSONL+文件，无 schema 库。**否**——wudao 桌面端若长出 SQLite/设置库，这套（尤其 swapSafe 与"down 不是热回滚机制"两段 doctrine）是现成蓝本。
- **786b7a0c web-dist 启动检查 / 85d59558 CI 桌面包带 Web**：纯 ops。**否**。

---

## P4. MiMo #2294 compaction-projection 三连（投影 + 冻结前缀 + tool_choice）

**机制**：
- **f551822a 投影**：`CompactionPart.projection v1`（message-v2.ts:278-310）持久化 `{summary_message_id, summary, manifest, trigger, tail_start_id, tail_end_id, compacted_tool_calls}`；`compactionProjection()`（message-v2.ts:634-690）在 `toModelMessages` 时纯投影：保留 boundary + 把持久化的 assistant 摘要**重角色为 user 消息**（`<conversation-summary trigger=...>` + 文件清单）+ 压缩期间到达的**整 API round 尾巴**（40k token 预算内从尾往前收，`buildTail` compaction.ts:180-197；尾内 >8k token 工具结果替换为"重跑此工具"桩，:159-177）。原始消息留在库里不动。
- **893d7e83 冻结前缀快照**：SQLite `SessionPrefixSnapshot`（prefix-snapshot.ts:1-130）：`profileKey` = stableStringify(sha256)({provider,model,agent,agentID,harness,systemMode,system,permission})，pin 时存 system 数组 + **完整工具 JSON schema 快照**（`snapshotTools`，:59-73）；压缩请求用 `prebuiltSystem: frozen.system + restoreTools(frozen.tools)` 还原逐字节相同的前缀，摘要模型看到与主对话同形的对话（不再 stripMedia/换 compaction 模型，仅 overflow 路径保留旧法）。
- **6080a114**：`toolChoice: "none" → "auto"`（compaction.ts:496）——摘要请求保留冻结工具表，摘要模型需要时可调工具（如查文件确认）。

**解决什么**：压缩请求此前换模型+剥媒体=冷前缀+对话变形；尾巴选取此前拿压缩前的逐字轮次，预算不稳。

**wudao 对照（基本全覆盖，两处更强）**：
- 冻结前缀：wudao `summarizeSpan`（core/src/compaction.ts:1054-1098）本就是**字节级暖重放**——同一 systemPrompt + 同一 tools + 跨消息（24000 字符帽、尾截、pairing-safe）+ 一条尾部 user 指令，摘要调用**骑着已暖缓存**；loop 传参即 `state.systemPrompt / toolDefsNow`（loop.ts:1013-1015）。MiMo 需要 SQLite 快照是因为它的 compaction 会换 agent/model；wudao 结构上不换，无需快照层。**覆盖且更优**。
- 文件清单：wudao 文件台账（夜移 030，compaction.ts:700-830）`<read-files>/<modified-files>` 随 tier-2 摘要、机械提取、recency 序、50 条帽、从冻结摘要字节可重解析（resume 可再导出）。MiMo manifest（5 文件 + 事件标签"read: lines 1-120, then edited"）信息略丰但同族。**覆盖**。
- 压缩期尾巴：wudao 压缩在 loop 内同步执行（turn 顶部、模型调用前），steering 消息排队到 turn 边界之后，结构上不存在"摘要生成期间并发到达"的竞态。**不适用**。
- 摘要重角色为 user：wudao 摘要本来就是 user 消息 + SUMMARY_MARKER（pi 形）+ SUMMARY_END_MARKER 防续写（compaction.ts:626-696）。**覆盖**。
- 摘要模型可调工具：wudao 摘要请求带 tools（compaction.ts:1080）但走 `generate` 单发；若模型回 tool_calls 只读 content，空文则 static 兜底（loop.ts:1031-1042）。够用，无需跟进。

**结论**：#2294 无引进项。唯一可记录的架构注记：MiMo 选择"原始历史持久保留 + 读取时投影"，wudao 选择"冻结摘要字节一次、历史即投影结果"——后者正是 M24 确定性序列化所需，不要反向学习。

---

## P5. MiMo #2308/#2309 — voice_input 强制工具调用协议

**机制**（voice.ts/voice-edit.ts @ 0bf62bf4、3282b34c）：
- 音频→单次 chat/completions，**强制恰好一次** `voice_input` 工具调用（描述里写死"Do not answer in plain text"，voice.ts:281-301）；zod 判别联合 schema 三臂编辑原语：`insert`（光标处插精确片段/替换选区，默认臂）/ `set`（整文重写）/ `set_with_cursor`（before_cursor/selection/after_cursor 三段拼接定位最终光标），外加 `send`（:304-331）。
- 解析严格校验（恰好一次、名字匹配、JSON 有效、schema 通过，:447-497）；协议错最多重试 2 次，重试体携带**前次 assistant 原消息回放 + 具体协议错误**（:499-560）。
- 光标/选区：编辑器显示宽度偏移 ↔ UTF-16 索引互转（voice-edit.ts:26-33），上下文文本以三段 TextPlacement 供给，应用侧纯函数 `applyVoiceTarget`（:59+）。
- #2309 教训：`z.toJSONSchema` 只输出 zod 字段上的 `.describe()`；判别联合要 `.meta({type:"object"})` 才发 type——从 zod 派生工具 schema 时的两个实坑。

**解决什么**：语音→编辑需要精确光标落位而无完整编辑器协议；强制工具调用把自由文本变成可校验结构化操作。

**wudao 对照与裁决素材**：repl.ts Ink REPL 无音频通路，特性本身无落点。可借的是**机制范式**（对 wudao 未来任何"模型驱动 UI 控制"面——desktop steering、表单回填、PR 模板填写——都适用）：强制单工具调用 + exactly-once + schema 严格校验 + 有界协议重试回放前次输出 + 三段文本定位。zod→JSON-schema 两坑仅当 wudao 改为 zod 派生工具 schema 时相关（现状手写 JSON schema，不适用）。候选取"范式登记"，不排工。

---

## P6. MiMo 其余四笔（快速过）

- **#2306 defaultModel 稳定回退**：cfg.model 先对活注册表校验（失效则 warn 一次并落穿）、废除菜单优先级子串排序、末位兜底要求 toolcall+text+非零 context 按 id 升序、逐 provider 走。wudao 形态不同：每 provider 目录 curated `defaultModel` 常量 + `fallbackModels` 有序链（M62 §7，config.ts:526-532）+ 未编目模型 fail-closed 回退——没有动态注册表可排错。**否**；保留一句：wudao 若未来做模型自动发现，MiMo 的"能力过滤 + 稳定序 + 失效警告一次"是现成 checklist。
- **#2307 compose-next spec 落 worktree**：技能流水线排序修正（Workspace 先于 Spec、spec 路径锚 worktree 根、文档型 turn 也过 Workspace 门）。wudao 无 compose 流水线。**否**；泛化教训一句：产出文档的多阶段流程必须把落盘路径锚在 worktree 根并有显式门控，否则 agent 会写进主仓。
- **eb6766d5 prompt Tools 段重写**：删工具清单（注册表复述，会漂移）改行为规则（优先专用工具、task 工具 3+ 步 start/done 即时、actor spawn 默认/run 例外、独立调用同响应并发、"你的工具面因模型而异——用列出的，别假设名字"）。wudao 对照：`TOOL_USAGE_SECTION`（cli/src/prompt.ts:28-36）是"清单+纪律"混合体，8 行小、含工具描述没有的策略语义（"edit old_string 必须唯一"），且 MCP 走两行指针不进清单——漂移风险低。**基本否**；唯一可偷一行：MiMo 的"Your exact tool surface varies — use what's listed, don't assume a name"对 wudao 的 deferred-MCP/禁用工具面是廉价防御（prompt 尾部加一行，尾部字节区，缓存安全）。
- **ceaf172b llm-server 地址通告**：serve/TUI 在地址注册表按 cwd 发布/撤销 loopback 地址（0.0.0.0 改通告 127.0.0.1、关停先撤、pid 活性兜底），`llm-server issue` 据此解析 base_url；跨 host 通告因 token 校验会 401 而明确不做。wudao 无 llm-server 面。**否**——机制（按目录键的本地服务发现 + 通告与鉴权一致性论证）留作 wudao server 若暴露 OpenAI 兼容端点时的参考。

---

## 建议带进裁决的候选

| # | 候选 | 来源 | 一句话 | 成本/收益 |
|---|---|---|---|---|
| 1 | loop 级 mid-stream 掉线恢复臂：部分输出落史 + `[turn_retried]` 尾部追注重发 + consecutive-reset + per-turn 绝对尝试上限 + 单调 attempt 事件 | penguin #571 | wudao 已流 delta 后掉线=run 死+输出全丢（loop.ts:1895、withRetryStream produced 守卫）；重试走后缀追加，M24 同构 | 中 / 高（弱网长任务韧性） |
| 2 | "压缩边界=免费配置落地点"规则：pendingExtSwap/pendingTools 若遇压缩先行边界可提前落地 | penguin #539 | 把配置变更点对齐缓存已断点，省 mid-session 断裂 | 低 / 中低（短 run 收益小） |
| 3 | 运行参数三级 doctrine 文字化（prefix 字节 strict / per-request 采样参数 soft / 权限每决策），写进设计文档而非代码 | penguin #539 | wudao 已隐式全部成立，缺显式命名；防未来特性破坏隐式契约 | 极低 / 中（文档性） |
| 4 | 强制工具调用协议范式登记（exactly-once + schema 校验 + 有界重试回放 + 三段文本定位）供未来 UI 控制面复用 | MiMo #2308 | 无现行落点，机制优秀 | 0（登记）/ 远期 |
| 5 | prompt 尾部加一行"工具面以实际列出为准，勿假设名字" | MiMo eb6766d5 | 对 deferred-MCP/禁用工具面的廉价防御，尾部字节区缓存安全 | 极低 / 低 |

## 已否项（一句话）

- penguin 静态压缩：localhost 环回无收益（server/src/index.ts:1-9）；有 LAN 场景再翻。
- penguin 有序 schema 迁移：wudao 无 schema 库；桌面端长出 SQLite 时该 doctrine（frozen DDL + swapSafe + 幂等收编）是蓝本。
- penguin web-dist 检查 / CI 桌面包：纯 ops。
- MiMo #2294 冻结前缀快照 + 文件清单 + 压缩期尾巴：wudao `summarizeSpan` 暖重放（更强）+ 夜移 030 台账 + 同步压缩结构分别覆盖/不适用。
- MiMo #2306 defaultModel：wudao curated 目录 + fallbackModels 链无此问题类；自动发现若做再查其 checklist。
- MiMo #2307 compose-next：无对应流水线；泛化教训已记于 P6。
- MiMo ceaf172b llm-server 通告：无 llm-server 面；机制参考已记于 P6。
- penguin thinking_summary 恒置 true / 300s 默认：国产模型 reasoning 边想边流，M58 45s 成立；接入"思考不上 wire"的模型时再启用该校准。
