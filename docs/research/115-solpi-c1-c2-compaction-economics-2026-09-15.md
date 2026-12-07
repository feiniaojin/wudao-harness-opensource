# 115 — 借鉴弧 B：SoL-Pi C1+C2（压缩经济学门 + 边界时机压缩与同 run 续跑）

来源 digest：`.superpowers/sdd/2026-09-14-perpetual-v6/digest-solpi.md` §C1/C2（NVlabs/SoL-Pi OCC，
`src/sol-pi/extensions/online-context-compact/`）。裁决三件套齐备（问题定义/优缺点/超越点），
纯 parity 不收——本文档同时是 M24 缓存代价声明与比较裁决记录。

## 比较裁决表（用户 2026-09-14 裁决标准升级后的对垒）

| 项 | wudao 在位者 | SoL-Pi 方案 | 谁赢 | 引进决定 |
| --- | --- | --- | --- | --- |
| 压缩触发时机 | 纯占用压力（0.8×window 阶梯 + immediate/boundary 两档延时）——时机从未给前缀断裂定价 | 边界信号（plan 步完成）+ 盈亏平衡闭式 + 窗口保护 | SoL-Pi（时机维度确缺失；但我们的多级 cheapest-first 管线、warm replay 摘要、M24 不变量都更强） | **部分引进**：经济学门 + 边界时机收进；tier 次序零改动 |
| ratio 来源 | 无（不定价） | 用户配置常量 12.5（抄 GPT-5.6 定价） | 都不满 → 我们的做法 | **超越**：providers 价目自动推导（catalog pin > `WUDAO_PRICE_*` env > 保守缺省 10），来源类型化，零用户配置面（N7 负裁决正面侧） |
| 边界信号 | parseTodoBoard 只用于重锚定（ω-5b），不用于时机 | update_plan 工具（模型自报 status） | 我们（board 迁移是机械判定的、钩子门控的、既有信号） | **复用自有信号**：gateTodoTransition 的完成 transition（display-text+positional 双层匹配原样外提 todo-transition.ts），不加新工具 |
| 压缩后继续 | 轮边界压缩后 loop 天然同 run 继续（无 barrier 需求）；但模型漂/停靠 stop gates 事后救 | settlement barrier + abort-marker 假消息 + 隐藏消息 triggerTurn（三件 hack 绕 Pi API 形状） | 我们（自有 loop） | **超越**：压缩点=轮边界原生操作；board 有剩余项时 ONE 条重锚定注记（SoL-Pi POST_COMPACTION_PLAN_REMINDER 的思想、wudao 的形状）；N4 负裁决照持 |
| 缓存债 | /cost 有 token 账、无「压缩溢价」概念 | cache debt 进 OCC 状态（持久 custom entry） | SoL-Pi（记账维度缺失） | **部分引进**：run 级内存账（替换语义、每请求偿还、连本带息门），入 compacted/compact_deferred 事件回执 + run-stats「缓存债」行；不做跨 run 持久化（wudao 的 run 边界由 SessionRuntime 协调，跨 run 边界统计无稳定语义） |
| progress summary | M47/ω-5b riders（taskFocus/fileOps/verifiedWork/board restore）已随摘要存档 | ProgressSummary 专用 schema | 我们 | **零新 schema**（digest C2 超越点照办） |
| CORRECTION 重置 | steering 队列（M10 规划） | `CORRECTION:` 魔法前缀 | 我们 | 负裁决照持（N10）；v1 不做纠正重置 |

**边际收益如实声明**：SoL-Pi 的 token −45~49% 是对**原生 Pi**（无缓存纪律、全量重发）测的；wudao
基线已有 warm-replay 摘要、M24 不变量、/cost 账本。本弧的收益边界是：①压力带内的过早压缩被经济学
推迟（暖前缀多活若干轮）；②压缩落在子任务边界（被再次引用概率最低的时刻）；③每次前缀断裂有账
（债连本带息自我限制）。不是 token 减半级收益，是时机的定性改善 + 记账闭环。

## M24 声明：压缩时机变化的前缀代价

1. **本弧没有改写任何历史字节的新路径**。tier 管线（clear → microcompact → tier-2/dual →
   emergency）与既有序完全一致；变化的只有「何时让管线跑」。
2. **边界压缩的前缀代价**：在任何轮边界压缩（含经济放行的边界压缩）打碎暖前缀，与既有压力
   压缩同价——一次冷重读。差异在**可规划性**：边界压缩发生在子任务刚闭合处，其上下文被再次
   引用的概率最低（digest C2 的立论）；且经济学门只有在「盈亏平衡 ≤ 剩余请求期距」时才放行
   ——即重读溢价能在剩余 run 内挣回。被推迟的决策（deferred_*）反而是**保住**暖前缀的净收益。
3. **同 run 续跑注记**（`[system note: context was compacted at a task boundary …]`）是压缩
   边界后的纯尾部追加：压缩后的下一请求本就 cold-expected（coldAttribution 已有归因通道），
   注记不新增缓存代价。
4. **补偿四件套照走**（M24 教义）：轮界时机（本弧强化的正是这一件）+ 暖前缀重放（tier-2
   warm replay 不变）+ `cold turn expected` 标注（coldAttribution=trigger 不变）+ 断裂归因
   （compacted 事件的 trigger/reason/economics 回执，本弧更细）。
5. **缓存债的语义**：`writeTokens × (ratio − 1)` 的 token 记账（非美元）；债在下次压缩时**替换**
   不累积（旧债摊销的前缀已不存在——SoL-Pi 同款语义）；每请求按归档节省偿还；后续压缩需连本
   带息（combined breakeven）过线。免费缓存（cacheRead=0，DeepSeek 2024 真实存在过）时
   ratio=∞：归档节省 $0，主动压缩永不经济，只剩窗口保护兜底——这是正确的经济学，不是 bug。

## 落地形状

### B1 压缩经济学门（SoL-Pi C1）
- `packages/core/src/compaction-economics.ts`（新，~450 行）：`CompactionEconomicsTracker`
  （run 级：请求数/边界期距统计/占用增量均值/缓存债）+ `decide()` 纯决策（盈亏平衡/期距/债
  三门）+ 类型化 reason 九种（economic/window_protection/pressure_fallback/deferred_economic/
  deferred_subsequent_margin/deferred_carried_debt/horizon_unavailable/native_not_compactable/
  non_positive_saving）+ 面板回执 `economicsReport`。
- 决策序：native 预检 → **窗口保护**（occ ≥ window−16384，覆盖一切）→ 压力无边界统计
  **fail-open**（ω-2b 已钉死的压力语义不动，reason=pressure_fallback）→ 经济学（首压 2× 期距、
  后续 1.5× 裕度 + 连本带息）。
- 与 SoL-Pi 的三点差异：①ratio 自动推导不手填；②writeTokens 用压缩后实际重读前缀
  （occ − span + memo）非压缩前全量；③摘要回填估计封顶 span/2（tier-0/1 桩没有摘要成本，
  固定 1000 的裸估会在小 span 上把节省估成负数——微压缩钉测出的）。
- `packages/providers/src/pricing.ts`（新，~100 行）：`ModelPrices` 目录 schema（registry
  `models[].prices`，fail-visible 校验）+ `deriveCachePricing`（catalog > env > 缺省，免费缓存
  → ∞）+ 空字段继承（inheritBuiltinPins 对称扩展）。builtin 不钉价（只钉文档核实数字的既策）。
- CLI 接线：`resolveRunCachePricing`（cost.ts）+ `resolveSessionCachePricing`（provider-registry.ts，
  三个前端一行接线）；`compaction.cachePricing` 进 loop options（显式值优先）。
- 面板：`compacted`/`compact_deferred` 事件带 `economics` 回执（reason/盈亏平衡/期距/ratio/
  来源/存量债）；run-stats 收据追加「缓存债 ~Nk」（omit-when-zero，driver + 一次性两路径），
  `run_stats_receipt` 数据面 additive 带 `cacheDebtTokens`。

### B2 边界时机压缩 + 同 run 续跑（SoL-Pi C2）
- 边界信号：`gateTodoTransition` 判定出的完成 transition（原样外提纯 halves 到
  `todo-transition.ts`——parseTodoItems/lastBoardItems/todoTransitionDelta/consultTaskHook）；
  被钩子拦下/出错的写不算边界（结果落地且非 error 才兑现）。
- 时机升级（loop.ts 轮边界原生操作）：`pendingCompaction`（压力）∨ 边界信号（占用 ≥
  0.5×threshold 时为主动候选，以下静默只记统计）→ 同一经济学门裁决；放行 → 既有 tier 管线
  （trigger="boundary"、reason="economic"）；不放行 → `compact_deferred`（reason 前缀
  `economics:` + 中文明细）。
- 同 run 续跑：压缩后 loop 天然继续（无 barrier hack）；board 有剩余项时 ONE 条重锚定注记
  （`boundaryContinuationNote`，纯尾部追加）。board 空尽/无 board 不打扰。
- progress summary 骑既有 riders（taskFocus/fileOps/verifiedWork/board restore），零新 schema。

### 附带拆分（文件行数棘轮的「把压力推向拆分」）
- `compaction.ts` 498→412：dualSummaryPartition/DUAL_TURN_PREFIX_CHARS 原样外提
  compaction-tier2-static.ts（economics 的 span 估计要读它；保持域族无环）。
- `loop.ts` 3275（=棘轮帽）：todo 迁移匹配外提 + 本地 isAbortError 孪生退役（共用
  compaction-summarizer 的）+ 经济学审议体收窄。
- `agent-driver.ts` 6381（=帽）：死 export `defaultSessionsDir` 退役 + 重复 import 归并。
- `index.ts` 2161（=帽）：5 条死 import 退役（readFileSync/createInterface/forkSessionFile/
  formatAskUserPrompt+mapAskUserLine/loadMcpConfig——tsc noUnusedLocals 验证零引用）。
- `repl.ts` 2954（<帽）：5 个死 import 名退役。

## 验收（确定性）
- `packages/core/tests/compaction-economics.test.ts`：22 项表驱动（盈亏平衡闭式/期距窗口封顶/
  债三门/免费缓存 ∞/缺省来源/小 span memo 封顶/board 未完成数）。
- `packages/core/tests/compaction-boundary-economics.test.ts`：7 项 loop 级（边界放行压缩+
  续跑注记+同 run 继续/经济学推迟暖前缀原样/压力 fail-open/窗口保护/占用下限以下静默/被钩子
  拦下不算边界）+ 事件回执可见性。
- `packages/providers/tests/pricing.test.ts`：11 项（推导链优先级/免费缓存 ∞/isModelPrices
  fail-closed/registry 行校验）。
- `packages/cli/tests/cost-registry.test.ts` +4（resolveRunCachePricing 优先级）；`run-stats.test.ts`
  +1（缓存债行）。
- 既有钉全绿：core 13 件（221 测，含 ω-2b 压力语义/m52 dual/loop 微压缩钉）+ 相邻 9 件（140
  测）+ providers 5 件（77 测）+ cli 5 件（53 测）+ evals contracts + file-size-discipline。
- contracts.json 守卫：compaction-economics.ts → det-11-compaction-survival；pricing.ts →
  det-56-provider-registry。
