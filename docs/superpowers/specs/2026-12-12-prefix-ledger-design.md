# 前缀账本（Prefix Ledger）— 声明式前缀差异器 — 设计 Spec

- 日期：2026-12-12
- 来源：MiniMax Code 三轮调研（`docs/research/34/36/37`）采纳队列 #1 的**重新设计**版——不做精简移植，做超越
- 状态：设计已过目（用户 2026-12-12 拍板「三层全要」+ 本设计 ok）
- 对标：`minimax-code/packages/local-runtime-v2/src/service/llm-context-inspector/prefix-comparator.ts`（329 行分类器 + ~2.4k 捕获层）

---

## §0 目标与超越点

**目标**：把「这轮为什么没命中前缀缓存」从 usage 数字归因（现状 `cache-report.ts`）升级为**字段级现场归因**，直接支撑国产推理模型前缀缓存这一核心卖点（M24）。

**对标设计（MiniMax）**：成对比较相邻调用的原始请求体 → 推断 EPOCH/IDENTICAL/APPEND_ONLY/DIVERGED + RFC 6901 首差异指针。全靠事后从字节**推断**原因；需要完整捕获层（流重组 + body 落盘 + revision 缓存）。

**我们的三个超越点（每个都有出处）**：

| # | 他们 | 我们 | 为什么更强 |
| --- | --- | --- | --- |
| 1 | 推断式：DIVERGED 把合法变更与 bug 混在一起报 | **声明式 + 字节验证**：改写面主动声明，比较器只验证 | 声明的变更 = 预期冷启动（安静挂 coldTurnExpected 回执）；**未声明分歧 = 不变量违规 = 真 bug 信号（响亮）**。信噪比严格更高 |
| 2 | 原始 body 解析 + 键序排序遍历 + 流重组捕获层（~2.4k 行） | **canonicalJson 唯一序列化器**（M24 既有）+ ModelClient 装饰器 | 比较精确（我们控制序列化）、provider 无关、零捕获层 |
| 3 | 报告无成本概念 | 分歧挂 **missedTokens + 估算成本**（cache-clock 定价面） | 归因直接连到钱 |

---

## §1 架构（三层）

```
① core 纯函数层     prefix-ledger.ts：指纹/增量比较/指针提取 + 声明戳类型
② providers 装配层  withPrefixLedger(client, ledger) 装饰器（零 loop 改动）
③ engine 消费层     CacheWasteMonitor 联合归因 + /ctx-diff 命令 + 法证落盘
```

### §1.1 ①核心层：哈希链 + 声明戳（`packages/core/src/loop/prefix-ledger.ts`，纯函数，无 I/O）

**指纹**：
```ts
interface PrefixFingerprint {
  // 二审修正 C（2026-12-12）：reasoningEffort 必须入 stable 段——它是请求参数，
  // 变更导致 provider 缓存全 miss 而 ModelInput 其它字节不变（CodeWhale #6540
  // 纪律：掉档丢 219K token 前缀）。不含它 = 未声明 effort 变化静默漏报。
  stableHash: string;        // sha256(canonicalJson({systemPrompt, tools, reasoningEffort}))
  messageHashes: string[];   // 逐消息 sha256(canonicalJson(message))
}
fingerprintOf(input: ModelInput): PrefixFingerprint
```
- 序列化全部走 `loop-safety.ts` 的 `canonicalJson`（唯一事实源——键序稳定是 M24 既有不变量）。
- **三审修正（指纹域 = 持久化前缀投影）**：loop 的合成注记投影（`<system_note>` 块——时间提醒/MetaNote/预算提醒，pure projection、never persisted）会让相邻调用的原始 ModelInput 在持久前缀完全 append-only 时也判 diverged。指纹前先归一：剔除 `<system_note>` 块；剥离后为空且命中合成注记清单（SYNTHETIC_USER_NOTE_PREFIXES）的整条消息丢弃。归一只发生在账本 canonical 投影里，wire 字节零变更。

**增量比较**：
```ts
type PrefixRelation = "identical" | "append_only" | "diverged";
interface PrefixDiff {
  relation: PrefixRelation;
  pointer?: PrefixPointer;       // diverged only
}
diffPrefix(prev: PrefixFingerprint, curr: PrefixFingerprint): PrefixDiff
```
- stableHash 不等 → `diverged`，指针段 `stable`（后续指针提取细分到 systemPrompt / tools[i]）。
- stableHash 等：messageHashes 前缀比对——curr 是 prev 的严格延伸 → `append_only`；否则找**第一个不等/插入/删除点** → `diverged`，指针段 `messages[N]`。
- **比较顺序采纳对标纪律**：stable 段先于 messages（过期的工具定义使整个前缀作废，必须排在任何消息差异之前）。

**指针**（我们自己的命名，不抄 RFC 6901——我们控制序列化域，更可读）：
```ts
type PrefixPointer =
  | { segment: "stable"; field: "systemPrompt" }
  | { segment: "stable"; field: "tools"; index: number; key?: string }   // key = 工具对象内首异字段
  | { segment: "messages"; index: number; field?: string };              // field = 消息对象内首异字段
```
- 指针提取只在 DIVERGED 时做（对保留的完整 canonical body 对）：stable 段逐字段/逐工具走；messages 段用哈希二分定位首异消息再字段级走。命名与 `summaryPrefixDrift`（M24 CI 报告器）的 drift 行同词表——同一族语言。

**声明戳**：
```ts
type DeclaredPrefixCause =
  | "session_start" | "compaction" | "manual_compact" | "ladder_cold_start"
  | "model_switch" | "provider_switch" | "effort_change"
  | "skills_delta" | "prompt_tail_append" | "steering_inject" | "history_rewrite";
interface LedgerRecord {
  fingerprint: PrefixFingerprint;
  declaredCauses: readonly DeclaredPrefixCause[];   // 改写面在调用时声明（多因并集，见下）
  at: number; streamKey: string; callSeq: number;
}
```
- **三审修正（2026-12-12 review）词表补全**：`manual_compact` = 手动 /compact（与自动压缩分开归因）；`history_rewrite` = 整段 messages 替换（/clear、/rewind、/switch、/edit 剪枝、loadHistory 挑选）——该缝同时**重置主链比较基点**（下一调用回到 first/session_start 语义；回溯环保留）。
- **声明不进 ModelInput 线上字节**——账本 API 的旁路元数据（零 wire 变更）。
- **流键（自审修正 A，2026-12-12）**：`streamKey` 区分并发流——主车道 `"main"`、压缩摘要器 `"summarizer"`、子 agent sidechain `"side:<id>"`、侧问 `"btw:<sid>"`、pet `"pet"`。**每个流独立指纹链与回溯环**；送达机制（二审修正 D）：实际调用 `model.generate` 的是 **loop**（driver 把 client 传进 runAgentLoop），故流键用**运行边界设盒**——driver 主车道与 subagent 工厂（side:<id>）在启动 run 时各设一次，loop 内所有调用自然继承；tier2Compact 是唯一直接调用点，前后 set-and-restore `"summarizer"`；AsyncLocalStorage 只作兜底不作主通道。**只有 main 流参与 L3 的浪费归因联合与未声明告警**；其余流可记录（/ctx-diff 可查）但永不告警——摘要器/子 agent 的输入差异是结构性的，不是 bug 信号。
- **多因并集（自审修正 B）**：声明戳是**集合**不是单值——同轮 skills_delta + steering 各自入集，盒子读取时返回全部。**三审修正：读取不清空**——「读取即清空」会把声明烧在非分歧调用上（skills_delta 打戳后下一调用恰为 append_only，真正落地的分歧就未声明了）；声明在 **run 收口过期**（expireDeclarations）。
- 声明来源（全部是既有缝，各自在调用点打戳）：压缩事件（tier 0/1/2/3）、手动 /compact、R1 阶梯的 declared cold start、/model /provider 路由、effort 切换（挂载点 ambient-effort 解析器让主车道指纹看到 ProviderConfig 上的 effort）、`skillsDeltaNote` 发射点、`replaceSystemPrompt`（尾缀追加）与 /memory refresh（同形尾缀换轨）、steering 队列注入、会话首调用、整段历史替换（/clear /rewind /switch /edit 剪枝 loadHistory）。

### §1.2 ②挂载点：ModelClient 装饰器（providers 装配层）

```ts
withPrefixLedger(client: ModelClient, ledger: PrefixLedger): ModelClient
```
- 包装任意 ModelClient——**零 loop 改动**，provider 无关（在 provider port 装配处包一次）。
- 每次调用前：`fingerprintOf(input)` + 调用点的 `streamKey` + 改写面传入的 `declaredCauses` → `ledger.record()`。压缩摘要器的调用点自带 `"summarizer"` 流键（tier2Compact 的 model.generate 处）。
- **常开成本（三审修正，实测口径）**：每调用一次全量 canonical 序列化 + 一次 stable 段序列化；**逐消息哈希按对象身份 memoize**（append-only 历史下 O(新增消息)——盲区：对已入账消息对象的原地字段改写不重算，槽位替换/数组重建全检出）；每流常驻一份上一次调用的完整 canonical body（指针提取的比较基点，几 KB～百 KB 级）；环记录 O(消息数) 哈希、保留对每流至多 8 份完整 body 对。原文「只存哈希链 / O(新增) 增量比较」对**比较**成立，对**序列化与保留**不成立——以本段为准。
- **完整 body 保留策略**：只有 DIVERGED 时才保留该次与上次的完整 canonical body 对（内存中，供指针提取与法证）；声明过的 diverge 不保留。

### §1.3 ③消费层（engine）

**实时归因（并入 CacheWasteMonitor）**：miss 发生且账本有该调用记录：
- `declaredCause` 存在（且该调用 relation==="diverged"）→ 挂到既有 `coldTurnExpected` 回执语义（安静——已声明的缓存代价纪律，零新通知面）。
- **未声明 diverged** → 通知从 `miss` 升级为 **`<pointer> 未声明变更（missedTokens=N，估算成本≈¥X）`**——每指针段一次会话内去重（沿用每因一次纪律，指针段为因）。这是要修的 bug 信号。
- **三审修正（组合语义）**：breach 路径**绕过 monitor 的 cause 去重**——analyze 先于「每 cause 一次」执行（一个已声明的良性 miss 不许吃掉本会话唯一的 miss 预算，让后来真正的未声明分歧静默）；breach 的真门是每指针段去重。既有标签通知（model_changed/effort_changed/idle）只在 first-of-cause 时发，不被声明戳吞掉。
- 成本估算走 `cache-clock.ts` 的定价面（`estimateRewarm` 同源；无定价表时省略金额只报 token）。

**法证落盘**：未声明 diverged 时自动把 body 对写入 `.wudao/debug/<session>/prefix/<seq>.json`（canonical、含两侧 + 指针 + 声明状态），保留最近 8 对（会话级 scratch，`.wudao/debug` 天然不入 git；purge 命令已有清理语义则并入）。

**`/ctx-diff [n]` 命令**（driver 路由的斜杠面）：
- 缺省比较最近两次调用；`n` 指定与第 n 次前比。
- 输出：relation + 声明方（「压缩边界(tier2) 声明」）+ 首差异指针 + 证据摘录（差异字段两侧各 ~3 行，截断走 `truncateSafe`）+ missedTokens/成本（usage 行存在时）。
- 历史：会话内存最近 **64 条 LedgerRecord 环**（哈希级，几 KB）；超过回溯窗诚实报「超出回溯窗」（NOT_COMPARABLE 的诚实纪律，对标同款）。

---

## §2 不变量（硬约束）

1. **零 wire 字节变更**：装饰器只观察 canonical 序列化，不改 ModelInput、不改请求。
2. **零持久历史写入**：唯一落盘是 `.wudao/debug/` 法证（会话 scratch，可丢）；账本本体在内存。
3. **M24 同向**：声明戳的语义与「任何改写历史的特性必须声明其缓存代价」逐字一致——本设计是那条纪律的**运行时执法者**。
4. **NOT_COMPARABLE 诚实纪律**：指纹缺失/回溯窗外/序列化失败 → 明确拒绝比较，绝不猜（对标 :81-83 同款）。
5. 装饰器故障**绝不影响调用**（观察者纪律，Events≠Hooks）：账本内部异常静默吞（记 debug 一次）。

## §3 与对标的逐项对照（差异表）

| 维度 | MiniMax | 我们 | 裁决 |
| --- | --- | --- | --- |
| 分类 | EPOCH_START(6 因)/IDENTICAL/APPEND_ONLY/DIVERGED/NOT_COMPARABLE | identical/append_only/diverged + declaredCause 旁路 + 诚实拒绝 | 声明式覆盖 EPOCH 语义且更准（改写面自证 vs 字段推断） |
| 首差异 | RFC 6901 指针 | 自命名指针（与 summaryPrefixDrift 同词表） | 可读性 + 族内一致 |
| 比较基元 | 原始 body 解析 + 键序排序遍历 | canonicalJson 哈希链 | 精确 + 增量 O(新增) |
| 捕获 | ~2.4k 行捕获层（流重组/revision 缓存） | ModelClient 装饰器 ~100 行 | 无捕获层 |
| cache_control 处理 | 内容比较剔除 + 多重集指纹另报 | **不适用**——我们序列化 ModelInput，不含 provider 侧 cache_control 装配 | 天然免疫 |
| 成本 | 无 | missedTokens + ¥ 估算 | 超越 |
| bug 信号 | DIVERGED 混报 | 未声明分歧单独响亮 | 超越（信噪比） |
| 消费 | 面板 + revision 轮询 | 实时通知（并入既有 Monitor）+ /ctx-diff + 法证 | 三层 |

## §4 验收测试（全确定性）

1. 指纹：同 ModelInput 双算一致；systemPrompt/tools/任一消息各改一字 → 对应哈希变。
2. diffPrefix：identical / append_only（纯追加）/ diverged 三态；stable 优先（tools 变 + messages 也变 → 指针落 stable.tools）；删除中间消息 → diverged 落 messages[N]；append 后再改旧消息 → diverged 落 messages[N] 而非 append_only。
3. 指针提取：tools[3].description 首异 → `{segment:"stable",field:"tools",index:3,key:"description"}`；messages[14].content 首异 → `{segment:"messages",index:14,field:"content"}`。
4. 声明戳：压缩事件声明 → 该调用 diverged 但**不产未声明通知**（挂 coldTurnExpected）；同一 diverge 无声明 → 响亮通知 + 指针在文案里。
5. 装饰器 e2e（scripted model）：正常三轮 → identical/append_only/append_only；中途偷改 state.messages[2].content → diverged + 未声明 + 指针正确；声明 skills_delta 后再变 → 安静。
6. Monitor 联合（三审修正：**组合测试**——经 makeAttributedWasteNotifier（session.ts noteCacheWaste 缝本体）驱动 monitor+join+dedup+spill，非单件拼合）：miss + declared → 无新通知；miss + undeclared → 通知文案含指针 + token 数；去重（同指针段第二次不重复通知）；**良性已声明 miss 先来，真未声明分歧后来 → breach 照常发出**（不被 cause 预算饿死）。
7. /ctx-diff：输出含 relation/声明方/指针/摘录；回溯窗外诚实拒绝。
8. 法证：未声明 diverged 落盘一对 JSON（含两侧+指针）；声明 diverged 不落盘；环只留 8 对。
9. 不变量：装饰器抛错注入 → 调用照常成功；wire 字节断言（canonical 序列化前后 ModelInput 深比较相等）。
10. 门：core/engine/cli 全量 + `pnpm check`；ω99-205 冒号门零命中。
11. **流隔离（修正 A 的验收）**：压缩触发的摘要器调用 + 随后的主车道调用——摘要器流记录自己的 diverged（声明 `compaction`）但**零告警**；主车道 post-compaction 调用声明 `compaction` 同样安静；子 agent 并发调用不污染主车道指纹链（主车道下一调用仍 append_only 正确判定）。
12. **多因并集（修正 B 的验收）**：同轮 skills_delta + steering_inject 两个声明 → 该调用记录两条 cause，均安静。
13. **effort 入指纹（修正 C 的验收）**：仅改 reasoningEffort（其它字节不动、无声明）→ diverged + 指针落 `stable`（key=reasoningEffort）+ 响亮告警；声明 effort_change → 安静。

## §5 实施切分

| 步 | 内容 | 依赖 |
| --- | --- | --- |
| L1 | ①核心层（指纹/diff/指针/声明类型）+ 单测 1-3 | 无 |
| L2 | ②装饰器 + 声明戳接线（七个既有缝打戳）+ e2e 4-5,9 | L1 |
| L3 | ③Monitor 联合 + /ctx-diff + 法证 + 测试 6-8 | L2 |

非目标：不做捕获面板、不做跨会话比较、不做 provider 侧 cache_control 装配的指纹（我们序列化域不含它）、不改 cache-report 的既有 cause 优先级。
