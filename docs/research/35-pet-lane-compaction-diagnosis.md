# 35 — Pet 车道 1172 次 tier-2 压缩诊断（根因分析）

> 诊断对象：`~/.wudao-desktop/workspace/.wudao/sessions/pet.jsonl`（9.4 MB / 11,783 行 / 7,791 条消息 / 1,172 条 `compact_boundary`，全部 `tier:2, reason:"threshold"`）。
> 只读诊断，不改任何代码。结论标注 **confirmed**（代码+数据双证）/ **hypothesis**（合理推断，缺直接观测）。

---

## 一、根因（一段话）

**resume 投影把已被后续摘要覆盖的历史全部重新展开，叠加 tier-2「冻结前缀」规则，使 live 上下文永远降不到阈值之下；此后每个心跳 run 在 turn 0 各压一次，形成 1172 次微型压缩的死循环。**

证据链：
1. pet 车道 resume 走 `packages/cli/src/ui.ts:594`：`applySummaryMarkers(resumeChain(petMessages, …), { chain: true })`。`chain:true` 的实现（`packages/core/src/compaction/compaction-tier2-static.ts:396-398`）是 **`messages.slice(第一条 summary 的下标)`** —— 保留「第一条摘要 + 其后全部消息」，**不丢弃**被后续摘要折进过的原文/尾巴。
2. 于是每次进程启动，`state.messages` 被重新撑成「首条摘要到 EOF」的全量轨迹。对 pet.jsonl 实测（用 `compaction-estimation.ts` 同款 CJK 加权估算复算）：**7,140 条消息 ≈ 2,140,656 tokens**。
3. 压缩触发线 `effectiveThreshold()`（`packages/core/src/loop/loop.ts:1131` → `compaction-threshold.ts:87-97`）：窗口 = workbuddy/glm-5.3 目录 `contextLength: 1,000,000`（`~/.wudao/providers.json`），windowMode=unknown → 无 outputReserve → **阈值 = 0.8 × 1,000,000 = 800,000 tokens**。2.14M ≫ 800K。
4. 压缩只从「**最后一条** summary 之后」起压：`compactableSpan`（`compaction-tier2-static.ts:75-78`）从 cutoff 往回找最后一个 summary marker，`start = 该 marker + 1`，其前全部进 `prior`（逐字节冻结）；`assembleTier2`（`:314-321`）又把 `prior` 原样拼回 `[...prior, summary, ...rest]`。所以一次压缩只把尾部 ~1-5 条折成 digest，**`prior` 仍 ≈ 2.14M**，水位几乎不动。
5. 每个压缩写一条新 summary 进 `prior` 的链头 → `prior` **单调不减**。压缩不但没缩小上下文，反而每轮把「一条旧尾巴 + 一条新摘要」并进冻结头。
6. 跨 run 无护栏：thrash 断路器（`loop.ts:1213-1214, 1247-1250`）是 **run 内局部变量**，`turn` 每个 run 从 0 重置（`loop.ts:1880`）。每个心跳是一次新 run → 计数器清零 → turn 0 又放行一次压缩。稳态因此是「**一次心跳 = 一次 tier-2 boundary**」。

---

## 二、触发链路

- **occupancy 来源**：`occupancyNow()`（`loop.ts:1149-1158`）= `max(校准比 × 脚本感知字符估算(systemPrompt + toolDefs + state.messages), usageAnchor + 尾部估算)`。它量的是**整份 `state.messages` 的 token**，不是「本窗口新增字节」。
- **阈值数值**：`effectiveThreshold()` = `resolveCompactionThresholdTokens({windowTokens: 1_000_000, thresholdRatio: 0.8, headroomTokens: 2048, outputReserveTokens: undefined})` = `floor(0.8×1e6)` = **800,000**（`compaction-threshold.ts:91-97`）。
- **什么会触发**：`loop.ts:2011-2020` 每轮顶部
  - `occupancy ≥ 800,000 + 8,192`（`COMPACT_DEFER_BAND_TOKENS`，`loop.ts:1050`）→ `doCompact(turn,"immediate")`；
  - 否则 `occupancy ≥ 800,000` → `pendingCompaction=true`，在轮边界压（`loop.ts:3983-3984`）。
  - 由于 resume 后 occupancy≈2.14M，**turn 0 直接走 immediate**。
- **压缩产物**：`prior(≈2.14M, 冻结)` + 新 digest summary + `rest`；`beforeTokens/afterTokens` 差值几乎为 0。1073/1172 是 `Deterministic context digest (zero-LLM … of 1 messages)`——**跨度只有 1 条消息**，是最直接的「没东西可压、硬压一次」证据。
- **下一个心跳**：新 run → `turn=0`、thrash 计数清零 → 再次 immediate → 循环。

---

## 三、为什么窗口只有 5KB 还会触发（真实算术）

「窗口」= 文件里两条 `compact_boundary` 之间的字节，即**边界之后新追加的消息**，实测中位数 **5,280 B**，1,099/1,172 个窗口 < 8 KB。稳态最后 5 个窗口各只有 **4-5 条消息 ≈ 1,500 token**：2 条注入注记（`[language: respond in Chinese]` 30B + `[reasoning-language: …]` 109B）+ 1 条 `[脉搏·显化]`（~2.8KB）+ 1 条 `（沉默。）` + 1 条新 summary（median 877B）。

但 occupancy **根本不看这个窗口**：

| 量 | 数值 | 说明 |
| --- | --- | --- |
| 窗口新增内容 | ~1.5K token | 文件两层 boundary 之间 |
| live `state.messages`（resume 后） | **≈ 2,140,656 token** | 首条 summary→EOF，7,140 条 |
| `state.systemPrompt` + 工具 schema | +数 K | 未计入上行的 messages-only 估算 |
| 触发阈值 | **800,000 token** | 0.8 × 1M 窗口 |
| 压缩后 `prior` | **≈ 2.14M** | 只折掉尾部 ~1-5 条 |

即：窗口 5KB 是「自上次边界以来追加了多少」，occupancy 2.14M 是「整份历史多大」，两者无关。只要 `prior > 800K`，**下一轮必然再压，且压完仍 > 800K**。

补充旁证：
- **`firstKeptEntryId` 1171/1172 次都是同一个 `tool-522-e3971cad`** —— 说明 `t2.messages` 里「第一条非 summary 消息」永远是那条早期 tool 结果，`prior` 头从未变过。
- 消息配比异常（5,927 user vs 1,719 assistant ≈ 3.4:1）：每个心跳注入 3 条 user（`[language]`、`[reasoning-language]`、`[脉搏]`），assistant 只回 1 条；这不是「话多」，是注入结构。

---

## 四、修复方向（按性价比排序）

### 方案 1（首选）：修 resume 投影，只保留最后一条 summary
- **改什么**：pet/所有 resume 路径不再用 `applySummaryMarkers(..., {chain:true})` 保留全链，而是「保留**最后一条** SUMMARY + 其后消息」（即 non-chain 语义，或给 chain 模式加「丢弃被后续 summary 覆盖区间」的裁剪）。涉及 `ui.ts:594`、`lane-manager.ts:143`、`persistence.ts:562,1004`、`cli-main-helpers.ts:327`。
- **为什么对**：resume 是冷前缀，逐字节冻结没有缓存收益；`windowIndex` 编号来自 `compact_boundary` 计数（`agent-driver.ts:2509` 一带，`baseWindowCount`），不依赖消息里保留几条 summary；链身份行（`[context window #N | chain…]`）仍写在新 summary 头里。只留最后一条恰好避免「摘要之摘要漂移」，且让 `prior` 只剩 ~1 条 summary，压缩后能真正降到阈值下。
- **blast radius**：中。所有 resume/switch/fork 路径共享 `applySummaryMarkers`，要统一改并跑回归；主车道 resume 后历史会「变短」（这是对的，但会改变现有 resume 快照测试）。
- **确定性验证**：拿 pet.jsonl 副本跑 resume 投影函数，断言 `estimateTokens(systemPrompt, tools, projected) < 0.8×window`；再跑一次 turn 0，断言**不产生** `compacted` 事件。

### 方案 2（次选）：加跨 run 的「压缩无进展」守卫
- **改什么**：把 thrash 计数从 run 局部提升到 session/driver 级，或在压缩后断言「occupancy 是否真的降到阈值下」；若压缩后仍 ≥ 阈值，本 run 不再压、给出 `cold turn expected` 归因并提示，而不是每 run 空压一次。
- **理由**：即便方案 1 修好，也要防「任何上下文病态地卡在阈值上」再次死循环。属于安全网。
- **blast radius**：小-中（driver 状态 + 事件面）。
- **确定性验证**：构造 `prior > 阈值、span≈空` 的 messages，连跑 3 个 run，断言只有第 1 个产生 boundary，后续进入「无进展」降级并记一条归因。

### 方案 3（兜底，暂不做）：允许整段重摘（summary-of-summary）
- **改什么**：当 `prior` 本身超阈值时，允许把旧 summary 一起纳入压缩，放弃「逐字节冻结」。
- **代价**：直接违反 M24 缓存不变量，需要声明并补偿（轮界时机 + 暖前缀重放 + 断裂归因）。
- **blast radius**：大。仅当方案 1/2 都不够时启用。

---

## 五、Confirmed vs Hypothesis

**Confirmed（代码 + 数据双证）**
- 1,172 条 boundary 全为 `tier:2 / reason:"threshold"`；窗口中位数 5,280B，1,099/1,172 < 8KB。
- `chain:true` 投影 = `slice(首条 summary)`（`compaction-tier2-static.ts:396-398`），pet resume 走它（`ui.ts:594`）。
- resume 后消息集 = 7,140 条 ≈ 2,140,656 token（用同款 CJK 估算在真实文件上复算）。
- 阈值 = 0.8×1,000,000 = 800,000（`compaction-threshold.ts:91-97`；workbuddy/glm-5.3 `contextLength: 1e6`）。
- 压缩从「最后一条 summary 之后」起压、`prior` 原样拼回（`compaction-tier2-static.ts:75-78, 314-321`）→ 压后水位不降。
- 稳态窗口只有 4-5 条消息，且 1073/1172 summary 是「1 条消息的 deterministic digest」。
- thrash 断路器是 run 局部变量、`turn` 每 run 归零（`loop.ts:1213-1214, 1247-1250, 1880`）→ 不跨 run。
- `firstKeptEntryId` 1171/1172 次为同一值。

**Hypothesis（推断，缺直接观测）**
- 「每次心跳是一个新 run、因此每 run 压一次」——由稳态窗口=一次心跳的消息量和 run 内 thrash 语义推出，但未抓到逐 run 的 driver 日志。
- 「2.14M 的膨胀发生在 2026-11-28T04:29 前后那次重启/恢复」——由窗口尺寸从几百条骤降为 4-5 条的时间点（boundary #5→#6）推断，未比对进程启动日志。
- 压缩后 `prior` 精确值「≈2.14M」是 messages-only 估算；真实 `occupancyNow` 还含 systemPrompt+工具 schema，只会更大，结论方向不受影响。
