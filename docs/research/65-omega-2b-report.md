# 65 — ω-2b 实施报告：Compaction Hardening Batch（context-400 ladder · per-tool retention · paged recovery）

基线 `03c6d01`（queue-40 ω-4e 合并后）。设计文档：`docs/research/52-omega-2b-design.md`。
实施顺序按设计 §3：A 观测管道 → B 校准/窗口 + ladder 重排 → C retention → D emergency → E session_result。

## 0. 提交清单

| commit | 内容 |
| --- | --- |
| `a8e8afa` | I1-a/b：trusted context-limit observation（`ContextLengthErrorShape.observed` + `parseContextLimitBody`）+ `ModelInput.maxTokens`（cache-neutral per-request cap）+ `windowMode` profile pin |
| `11ab724` | I1-c/d：calibRatio/learnedWindow 校准状态 + 动态阈值 + 分级 reactive ladder（clip → compact → hard error）+ `context_recovery` 事件 + shared-window 准入 clip + 前端 windowMode 布线 |
| `8dc47a5` | I2-a：per-tool retention targeting（`RetentionTarget`/`matchesRetention` + `Tool.compactionExempt` + `compactionRetentionFor` + loop/CLI 布线） |
| `89bdeda` | I2-b：emergency truncate tier（纯函数 + reactive 角落调用点 + tier 3 / trigger "emergency" / coldAttribution "emergency"） |
| `3d0657b` | I3：`session_result` 分页恢复工具 + marker-embedded 指针（stub/clear 两形态）+ occupancyBreakdown 前缀计数 + CLI top-level 注册 |
| （本提交） | det-24 / det-44 eval 适配（cleared 前缀计数 + reactive compact 角落窗口）+ 本报告 |

## 1. 设计对齐表（design §2 → 实现）

### I1 — Context-400 阶梯 + 估算器校准

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| (a) `ContextLengthErrorShape.observed?: {promptTokens, windowTokens}`（trusted-parse only） | ✅ duck-typed 可选字段，absent = opaque | `packages/core/src/model-client.ts` |
| (a) `parseContextLimitBody(body, maxTokens?)`：DeepSeek prose → window=N，prompt = M − maxTokens（带 cap 时）/ M（无 cap，保守方向） | ✅ 逐字实现；`requested ≤ maxTokens` 时回退 M（非正守卫） | `packages/providers/src/openai-compatible.ts` |
| (a) Trusted = pinned signatures + numeric parse，其余 opaque | ✅ zhipu EN/CN（无数值）、裸 413、junk → `undefined`，测试钉死 | 同上 + `tests/omega2b-context-observation.test.ts` |
| (b) `ModelInput.maxTokens` → body `max_tokens`（覆盖 `ProviderConfig.maxTokens`，byte-diff 只差该键） | ✅ `assembleOpenAIBody` 取 `input.maxTokens ?? config.maxTokens`；byte-diff 测试（删键后 deep-equal） | 同上 |
| (c) `calibRatio`（clamp [0.5,2.5]）+ `learnedWindow`（min of config+learned）+ `effectiveWindow/Threshold` | ✅ 状态块放在 usageAnchor 旁；read-time 模型守卫（guard (a) 形态）；usage row + trusted 400 双来源 | `packages/core/src/loop.ts` |
| (c) occupancy = max(ratio×estimate, anchor + trailing)；anchor 为真值不乘 ratio | ✅ 单一 `occupancyNow()`，trigger/clip/ladder 共用 | 同上 |
| (c) `ProviderProfile.windowMode`（deepseek=shared，其余 unknown），只 gate 准入 clip | ✅ profile + config 字段 + `resolveWindowMode`；CLI 四处布线（one-shot/REPL/session-engine/TUI），applyProviderSwitch 随 switch 更新 | `packages/providers/src/config.ts`、`packages/cli/src/*` |
| (d) ladder：observed → calibrate/learn → physical = window − prompt − 8192 → ≥1024 clip-retry once → else compact once → else hard error | ✅ 逐字实现（含 `!streamedDelta` 门、clip 失败仅 overflow 落穿 compact、非 overflow 原样上抛） | `packages/core/src/loop.ts` |
| (d) 准入 clip：shared-window 且 occupancy ≥ threshold → maxTokens = max(1024, window − occupancy − 8192) | ✅ 在 buildModelInput 读取、每轮重置、immediate-compact 之后按新 occupancy 测量 | 同上 |
| (d) `context_recovery{kind:"clip"|"compacted"}` 事件，consumed like terminal_repair | ✅ clip 带本次 cap | 同上 |
| 未导入清单（LimitMode 矩阵、auto output tokens、admission telemetry、跨会话 budget cache、dual char accounting） | ✅ 均未引入；校准仅内存态 | — |

### I2 — per-tool retention + emergency tier

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| `RetentionTarget{include?/exclude?}` + `matchesRetention`（include 胜、无 filter = 匹配） | ✅ 纯函数 | `packages/core/src/compaction.ts` |
| 两 cheap tier 候选过滤器内检查 `m.name` | ✅ clearTier 循环 + microcompact map（role 检查后、长度检查前/后） | 同上 |
| `Tool.compactionExempt`（beside shouldDefer） | ✅ opt-in，buildTool 缺省为 absent | `packages/core/src/tool.ts` |
| `LoopOptions.compaction` gains retention；doCompact 穿透两 tier | ✅ 经 `& MicrocompactOptions` 交集获得字段；doCompact 两处穿透 | `packages/core/src/loop.ts` |
| CLI 从 compactionExempt 工具构建 exclude set，一次传入 | ✅ `compactionRetentionFor(tools)`（core 纯函数）；one-shot/REPL/agent-driver（driver 覆盖 TUI/web）三处布线 | `packages/cli/src/*` |
| tier-2 span 选择不消费 retention（YAGNI） | ✅ 未动 | — |
| `emergencyDrop`：oldest 20%（all roles）、双边界 pairing-safe（prefixCallIds 技术）、head-pinned、SUMMARY_MARKER 永不丢、ONE frozen count-marker、幂等（marker 前缀）、确定性 | ✅ 全部语义落地；额外：不满足 fitsTokens 时按确定性扩展 drop（受 keepRecent 界），最小安全 drop 仍放不下 → null | `packages/core/src/compaction.ts` |
| 调用点：compact-retry 也溢出时（hard error 之前）→ drop → retry once → hard error；每 turn 模型尝试 ≤ 4；thrash breaker 不受影响 | ✅ tier-1 场景实测 3 次调用（tier-1 无 summary 调用，≤4 上界成立）；emergency 非 doCompact，breaker 不计数 | `packages/core/src/loop.ts` |
| 事件：`compacted{trigger:"emergency", reason:"overflow"}` + `EMERGENCY_DROP_PREFIX` 进 occupancyBreakdown（additive key） | ✅ trigger 联合扩 "emergency"；`compaction.emergency` 计数键 | 同上 + compaction.ts |
| coldAttribution = "emergency"（一次冷轮补偿） | ✅ 并在 usage receipt 上钉死（测试断言） | loop.ts |
| 未导入（strategy DSL、eager per-block offload、repairAlternation、per-block countTokens、retry-cap-3） | ✅ 均未引入 | — |

### I3 — session 分页 tool-result 恢复

| 设计条目 | 实现 | 位置 |
| --- | --- | --- |
| `SESSION_RESULT_PAGE_DEFAULT=16KB` / `MAX=24KB` | ✅ | `packages/core/src/tools/session-result.ts` |
| `toolResultRef(id, body)` = "tr-" + sha256(id‖0‖body)[:12] hex | ✅（分隔符用 NUL，见偏差 #2） | 同上 |
| `pageToolResult`：UTF-16 code units、全量 sha256（UTF-8 bytes）、surrogate 边界 snap、`{result_ref,offset,next_offset,total,sha256,complete}` 头 | ✅ 首/尾双向 snap，页拼接恒等（测试含 surrogate 语料） | 同上 |
| 工具形态：`session_result`、isReadOnly/isConcurrencySafe true、args 校验、结果 = 头行 + 页体 | ✅ | 同上 |
| 歧义：newest-first 扫描；>1 无 ref → 报全部候选 ref；ref 无匹配 → 报 not-found + 候选 | ✅ | 同上 |
| 注入 load，core 不感知 store；CLI 用 {store, sessionId} 构建；全文件扫描、无索引（非目标）；sidechain 不搜 | ✅ one-shot/REPL/session-engine 三处布线 | `packages/cli/src/tools.ts` 等 |
| `stubResult` 追加恢复指针（marker-embedded args，纯 sha256 确定性） | ✅ | `packages/core/src/compaction.ts` |
| tier-0：`CLEARED_MARKER + "\n" + 指针行`；occupancyBreakdown :1052 等值 → startsWith | ✅ 唯一消费者已切换，测试更新 | 同上 |
| `[SKILL_PRUNED]` 保持 read_file reload 语义 | ✅ skillReads 分支优先级未动（测试钉死） | 同上 |

## 2. 偏差披露

1. **clip cap 数值**：设计 §3-B(ii) 草图写 "call 2 got maxTokens === 16000"，但 §2.I1(d) 的公式（reserve=8192）给 64_000−40_000−8_192 = **15_808**。以公式（机制）为准，测试断言 15_808。
2. **ref 分隔符**：设计写 sha256(id‖0‖body)，"0" 按字面读会与 id/body 内容产生拼接歧义；实现用 **NUL（`\0`）** 分隔——同样确定性、无歧义（id 是 JSON 字符串，不可能含 NUL）。
3. **compacted 事件 tier 联合**扩为 `0|1|2|3`（3 = emergency drop）——设计只明说扩 trigger 联合；不扩 tier 则 emergency 事件无法诚实标注。`onCompactBoundary` 的三处消费端类型随之放宽（值透传，无逻辑分支）。
4. **emergency 落地时 onPostCompact 触发**（设计未明说）：与"每次 compaction 落地都通知"的既有约定一致；thrash breaker 确认不受影响（emergency 不走 doCompact）。
5. **emergency 的 drop 扩展阶段**：设计语义段只说 "drop the oldest dropRatio"；但 `fitsTokens` 选项 + "keep-recent tail alone over budget → null" 验收意味着需要"不够则继续扩"——实现为确定性扩展（上限 cutoff），最小安全 drop 仍放不下返回 null。
6. **zhipu EN/CN 语料无数值 → opaque（undefined）**：设计测试清单把它们列在 pinned bodies 里；按 trusted-parse-only 原则断言 undefined（无法解析出数对的 body 不产生观测）。
7. **parseContextLimitBody 同时接受 JSON 拼写**（`input_tokens` + `context_limit`，复用 M70 §4 的正则）——"第三种 parse 拼写"的解读；prose 优先。
8. **M58 旧测试/det-44 eval 的窗口改为 9_000**：ladder 上线后小占用溢出先走 clip-retry（设计预期行为），旧的"无观测 → 必 compact"剧本需要把窗口压到 clip 射程之外才能继续钉 compact 角落。行为变化本身由新 ladder 测试（ω-2b (ii)/(iii)）钉死。
9. **CLI 测试数不变（2383）**：验收项 "compactionExempt tool lands in the CLI-built exclude set" 由 core 的 `compactionRetentionFor` 纯函数测试覆盖（CLI 布线调用的正是它）；CLI 侧为编译检查 + 既有 driver 套件回归。未加 CLI 重复测试。
10. **workflow runner/engine 的 compaction 未接 windowMode/retention**：两处无 ProviderConfig/toolset 在手（独立 workflow 上下文），保持 unknown（准入 clip 关闭）——reactive ladder 仍然保护；按"非目标未列入设计布线清单"处理。
11. **flaky 基线披露**：core 全量套件在本机存在负载敏感的既有 flaky（write-verify 的 py_compile 500ms 预算、subagent-session 轮询；CLI 的 agent-root-switch/agents-scope/input TUI 计时）。已在基线 `03c6d01` 上复现同样失败（stash WIP + detached checkout 验证），与本次改动无关；单跑均绿。

## 3. 测试证据

| 套件 | 基线 | 本次 | 新增文件 |
| --- | --- | --- | --- |
| `@wudao-org/core` vitest | 857 | **910 全绿**（+53：ladder 13 + retention 10 + emergency 11 + session-result 19） | `tests/omega2b-{context-ladder,retention,emergency,session-result}.test.ts` |
| `@wudao-org/providers` vitest | 256 | **274 全绿**（+18） | `tests/omega2b-context-observation.test.ts` |
| `wudao-harness`（cli）vitest | 2383 | **2383**（2382 绿 + 1 已知负载 flaky，见偏差 #11；单跑 10/10 绿） | — |
| `@wudao-org/web` vitest | 628 | **628 全绿** | — |
| `@wudao-org/server` vitest | 52 | **52 全绿** | — |
| `@wudao-org/slack` vitest | 68 | **68 全绿** | — |
| evals `node dist/index.js` | 57/57 | **57/57**（det-12 M24 缓存不变量通过——无缓存回归） | det-24/det-44 适配见偏差 #8 |
| `pnpm run check`（tsc --noEmit × 全包 + scripts） | exit 0 | **exit 0** | — |
| `pnpm --filter wudao-harness build` + `pnpm -r build` | — | **exit 0**（环境附注见 §4） |

验收测试 → 设计 §3 对应：
- A：(i) `omega2b-context-observation.test.ts` 18 例——pinned bodies（prose 带/不带 max_tokens、JSON、zhipu、junk）、observed 盖章（generate/stream/优先级）、maxTokens byte-diff、windowMode pin。
- B：(i)–(iv) `omega2b-context-ladder.test.ts` 13 例——校准跨阈值（1.25 vs 1.0）、模型守卫、clamp 抗投毒、§5 ratio 跨 compaction 存活对（2 compacts vs 1）、clip-retry（无 compacted 事件、消息逐字节恒等、maxTokens=15_808、`context_recovery{clip}`）、clip 失败落穿 compact、observed 63k → compact、无 compaction → hard error、shared/unknown 准入 clip 矩阵。
- C：`omega2b-retention.test.ts` 10 例——include/exclude 矩阵（两 tier）、golden（absent retention ⇒ 与旧输出逐字节恒等）、`compactionRetentionFor` exclude set。
- D：`omega2b-emergency.test.ts` 11 例——20% 下限、summary/head 钉死、双边界 pairing、扩展阶段、最小-fit null、幂等、确定性、breakdown additive key、loop 位点（成功/第三次溢出 terminal/receipt coldAttribution="emergency"）。
- E：`omega2b-session-result.test.ts` 19 例——**独立重算 sha256**（不经 toolResultRef）验证 ref、分页拼接恒等、surrogate 双向 snap、参数错误、seeded JSONL 100KB 恢复端到端、歧义/错 ref/未知 id、stub 嵌入正确 tr- ref、clear 双行形态、SKILL_PRUNED 优先。

## 4. 突变自查清单

对关键机制逐一执行"改坏 → 红 → 还原 → 绿"（每个突变只跑对应测试文件；全部已还原，`git status` 干净）：

| # | 突变（人为改坏） | 结果 |
| --- | --- | --- |
| 1 | ladder 的 `physical` 去掉 `− OUTPUT_BUDGET_RESERVE_TOKENS` | ✅ 红：`omega2b-context-ladder` 2 例失败（(ii) 的 maxTokens=15_808 断言 + (iii) learned-window）→ 还原绿（13/13） |
| 2a | `matchesRetention` include 分支恒 true | ✅ 红：include-set 2 例失败（含"include targets exactly its members"两 tier 用例）→ 还原绿（10/10） |
| 2b | `matchesRetention` exclude 分支恒 true | ✅ 红：3 例失败（exempt read_file 在 tier-1 被 stub、tier-0 被 clear）→ 还原绿（10/10） |
| 3 | `toolResultRef` 换 md5 | ✅ 红：6 例失败（独立 sha256 重算、header ref、歧义/错 ref、stub 嵌入 ref）→ 还原绿（19/19） |
| 4 | `emergencyDrop` 的 `fixPairing` 短路（直接返回 end） | ✅ 红：loop 位点 pairing/孤儿断言失败（纯函数用例恰好整对同落，loop 位点的 toolHistory 才触发边界）→ 还原绿（11/11） |
| 5 | `parseContextLimitBody` 去掉 `requested > maxTokens` 非正守卫 | ✅ 红：`requested ≤ cap 不能产非正 prompt` 用例失败 → 还原绿（18/18） |

附注：worktree 里曾出现 stale `dist/.tsbuildinfo` 使 tsc composite 跳过产出（dist 为空 → slack 依赖解析失败）；删除 tsbuildinfo 后全量重建即恢复——环境现象，与源码无关，最终 `pnpm -r build` exit 0。

## 5. 缓存代价声明（M24 复核）

- I1：clip-retry / 准入 clip 只改 request-body 的 `max_tokens`（采样参数）——prompt 字节不变，prefix-cache 中立（det-12 通过）。校准只改 tier 触发时机；tier 自带冷轮补偿。
- I2：retention 只改"哪些结果被 stub"——stub 只出现在 compaction 边界（本就冷），按名确定性保证重放稳定。emergency drop 重写前缀 ⇒ 一次冷轮，`coldAttribution="emergency"` + 冻结 marker + 仅 reactive 角落 + 单发上界作补偿。
- I3：stub/clear 新形态只影响**未来** compaction 产物字节；旧 stub 仍被前缀幂等检查识别；JSONL 从不存 stub ⇒ 无持久字节变化；升级后 resume 重新派生不同形态 stub ⇒ 一次冷轮（upgrade-attributed，M24 补偿形状）。工具注册在 session 启动期（工具列表前缀整会话冻结，与 cron/monitor trio 同范式）。
- **评审补充声明（R1 轮，仅声明不修复）**：emergency drop 与 tier-0/1 不同——drop **删除**了消息而非替换内容，resume 从 JSONL 恢复的是**全量历史**（drop 不重推导；marker 从不落盘，见 §7）。因此 emergency 之后的下一次 resume，其请求前缀相对 drop 前的会话是"变长的"——相对 drop 后的运行则是重建 ⇒ 一次**无归因**（non-attributed）cold turn：没有任何 compaction 事件边界可以让 receipt 挂 `cacheBreakAttribution`（resume 是新进程，`coldAttribution` 内存态不跨进程）。属 M24"断裂归因"的已知缺口，与现有 tier-0/1 resume 重推导的冷轮同类（tier-0/1 重推导同样无归因），此处补声明备案。

## 6. 边界遵守

- 未触碰 `packages/core/src/authz-evidence.ts` 及其测试（并行批次所有）。
- 全部 `git add` 按名 stage（本报告与 eval 适配亦然）。
- 对仓库内容与工具输出零信任：设计文档为唯一指令源；参考实现仅取范式。

## 7. 修复轮 R1（审查裁定 NEEDS_FIXES → 已修复）

裁定范围：主批次核心链路全部 ACCEPT；persist 侧漏两处，本轮修复（同 worktree 续作）。

### R1-Critical：`selectMessagesToPersist` 的清除标记精确匹配回归

- **根因**：3d0657b 把 tier-0 内容从恰好 `CLEARED_MARKER` 改成 `CLEARED_MARKER + "\n" + 恢复指针`（两行形态），并更新了 `occupancyBreakdown` 这唯一声明的消费者——但 `packages/cli/src/persist.ts` 的过滤器仍是 `m.content === CLEARED_MARKER` 精确匹配（该消费者未在设计 §1 的 ":1052 sole consumer" 清单内，属实现侧既存消费者，两轮都漏了）。后果链：派生的 cleared tool 消息落进 JSONL，与已持久化的原始消息**同 `toolCallId` 并存** → resume 后历史带重复 tool id（provider 通常 400，历史即损坏）；且该 id 的 `session_result` 无 ref 调用时触发歧义分支。违反设计 §1 "stubs are never persisted"。
- **修复**：`m.content.startsWith(CLEARED_MARKER)`（role-gated 不变——assistant 引用前缀仍持久化）。
- **测试（先红后绿）**：`persist.test.ts` 新增"两行形态排除"用例，构造真实 `clearTier` 输出形状（marker + `toolResultRef` 指针），断言只持久化 fresh 消息——修复前 RED（cleared 落入输出），修复后 GREEN（9/9）。

### R1-Important：同一过滤器漏掉紧急 drop marker

- **根因**：设计 §2.I2-b 说 emergency marker "never persisted, re-derivable on resume like tiers 0/1"，但 persist.ts 只排除 `SUMMARY_MARKER` user 消息。一旦 emergency marker 落盘：(a) resume 恢复了全量历史而 marker 声称"已移除 N 条"——自相矛盾；(b) `emergencyDrop` 的幂等前缀检查（"已有 marker ⇒ null"）在 resume 后**永远**返回 null——终局角落余生直奔 hard error，emergency 通道被永久缴械。
- **修复**：user 消息按前缀排除 `EMERGENCY_DROP_PREFIX`（常量已从 core 导出）。
- **测试（先红后绿）**：`persist.test.ts` 新增"emergency marker 排除"用例——修复前 RED，修复后 GREEN。
- **覆盖面**：三条持久化路由（one-shot `index.ts:1597`、TUI `app.tsx:965`、driver `session-engine.ts:570`）全部经由此唯一函数，一处修复全覆盖；grep 证实仓库内无其他 `=== CLEARED_MARKER` 消费者。

### R1 顺带补声明（见 §5 末条）

评审员指出的未披露行为：resume after emergency drop 恢复全量历史（drop 不重推导）⇒ 一次**无归因** cold turn——已按"只补声明、不修"加入 §5（与 tier-0/1 重推导冷轮同类，属 M24 断裂归因的既有缺口）。

### R1 验证

- `persist.test.ts` 9/9（新增 2 例，红→绿过程如上）。
- 只动 `packages/cli/src/persist.ts` + `packages/cli/tests/persist.test.ts` + 本报告，按名 stage，单 commit。
