# ω-1 · 正确性修复批（B-track）— cron 脏标持久化 / subagent 收据 cacheHitTokens / CJK 感知估算器

> 2026-08-22。参考项目调研清出的三个 bug，TDD（先红后绿）。基准 HEAD `24848e38`，分支 `worktree-agent-a9a25800e0bea9c69`。每项先读码核对现场，与调研结论相符才动手；偏差单列（见 BUG 2 路径偏差）。

## BUG 1 — cron fire-and-forget 持久化在崩溃后可能重放已执行的任务

**现场核对**（与调研一致）：`packages/cli/src/cron.ts`
- `persist()`（原 ~:135-140）：先推进内存 `tasks = [...next]`，再 `await save(next).catch(warn)` —— 保存失败只 warn，内存照常前进。
- `recordFire()`（原 ~:176-187）：`void persist(...)` fire-and-forget。
- 后果：保存失败 + 崩溃 + 重启 → 从盘上读到陈旧 `lastFiredAt` → 到期日重放 → 任务重复执行。

**修复**（nanobot `cron/service.py:173,312,358` 的脏标模式）：
- dirty 在内存 fire 状态变更**之前**置位；只有本次或更新快照的成功保存才清除（`saveSeq` 守卫：整表快照单调，后来者的成功合法覆盖先前失败留下的 dirt；陈旧成功不得清掉新尝试的 dirt）。
- 保存串行化（`saveTail` promise 链）：旧快照永不后落于新快照。
- `tick()` 顶部：发现 dirty 先 `await persist(tasks)` 落盘**该确切快照**，再扫描到期 / arm / poke。
- 新增 `CronRuntime.isDirty()` / `reload()`：reload 在 dirty 时保留内存快照（盘上旧副本永不复活已触发的到期日），干净时才重读盘；inert runtime 加了对应桩。
- 写失败降级：warn + 继续调度，绝不 crash。

**测试**（`packages/cli/tests/m61-cron.test.ts`，describe `ω-1 — dirty-flag persist (crash-safe fire recording)`；失败注入 = `chmod 0500 .wudao`（EACCES、读不受影响））：
- `(a) a failed save after a drained fire still advances in-memory lastFiredAt and keeps the store dirty`
- `(b) reload while dirty keeps the in-memory snapshot; a clean reload re-reads disk`
- `(c) a dirty store is persisted BEFORE the tick executes due work (the flush lands before the onDue poke)` — 顺序观测：`onDue` 回调里同步 `readFileSync`，断言盘上已有 `lastFiredAt`
- `(c') a failing flush degrades: the warn precedes the due poke and the scheduler keeps running` — 顺序日志 `[warn, due]`

**RED 记录**：3 × `rt.isDirty/rt.reload is not a function` + `(c')` 的 `expected 'due' to be 'warn'`（现 tick 不先冲刷）——失败原因正确。

## BUG 2 — subagent 收据丢 cacheHitTokens

**路径偏差**：任务书说 `packages/cli/src/subagent.ts` —— 实际文件在 **`packages/core/src/subagent.ts`**（仓库中不存在 cli 版）。按实际路径修复（同一模块语义，仍在"subagent.ts + 其测试"边界内）。

**现场核对**（一致）：`packages/core/src/subagent.ts`
- `track()`（原 :279-286）：`usage` 事件只累加 `promptTokens` / `completionTokens`。
- `SubagentRunInfo.usage`（原 :151）：`{ promptTokens, completionTokens }`。
- `onResult`（原 :414-419）：原样透传 —— 子 agent 的 `cacheHitTokens` 被丢弃，父侧缓存核算/遥测少报。

**修复**：`track` 累加 `event.usage.cacheHitTokens`，`SubagentRunInfo.usage` 增加必填 `cacheHitTokens`（命名沿用 `ModelUsage.cacheHitTokens`（`model-client.ts:28`，必填）的既有命名与 omit-never-null 纪律；无舍入 —— 整数和）。

**证据**：AWS Strands 跨多 agent 节点累加缓存计数器（多 agent 运行的缓存账本按节点求和）。

**测试**：`packages/core/tests/subagent-grace.test.ts` → `propagates the child's cacheHitTokens into the run receipt`（脚本模型两轮 onUsage：冷 100 + 热 1900 → 收据 2000；prompt 3000 / completion 50 同时钉住）。**RED**：`expected undefined to be 2000`。

**边界注记**：`packages/core/src/agents/registry.ts` 的 `synthesizeWorkerReport`（[WORKER_REPORT] 文本）未加对应行 —— 该文件不在本批边界内；`SubagentRunInfo` 已暴露字段，后续在 registry 加一行 `tokens_cache_hit` 即可接上。

## BUG 3 — CJK 盲 token 估算器低估 2–4×

**现场核对**（一致）：`packages/core/src/compaction.ts` `estimateTokens`（原 :161-169，`Math.ceil(chars/4)`）。中文文本真实比率 ≈ 1 token/字，chars/4 低估 2–4×，压缩比设计意图晚 2–4× 触发 —— 悟道目标模型中文优先，这是主路径缺陷。

**修复**（脚本感知，签名不变）：
- 导出 `CJK_TOKENS_PER_CHAR = 1`（注释引用 hive `e418363d` 窗口推导上限）与 `NON_CJK_CHARS_PER_TOKEN = 4`。
- `countChars()`（CJK_RE：BMP 各 CJK 块 + ext-B..H 代理对按**码点**计一次）+ `messageCharCount()`（与 `messageCharLength` 同字段集：content / 序列化 toolCall arguments / tool name）。
- 纯 ASCII 输入与旧公式**逐字节等价**（单 ceil 合并三池）；宁可高估（压缩门限的安全方向）。
- 同文件连带一致性（M76-ux2 不变量 "`total` 是 estimateTokens verbatim"，测试活断言）：`estimateTokensBreakdown` 与 `occupancyBreakdown`（ctx_inspect / /context 的数据源）同步脚本感知 —— 否则 CJK 会话里 hover 与 ctx watermark 打架（ctx-inspect.ts 头注承诺三者永不分歧）。

**调用方盘点**（全仓 grep，无人需要旧行为）：`loop.ts`（压缩门限 / 占用锚 :541,:877,:889）、`compaction.ts` 内部（clearTier / manualCompact）、`agent-driver.ts`（状态栏 :1649,:3764）、`ctx-inspect.ts`（经 `occupancyBreakdown` 间接）。`packages/cli/src/tokenize.ts` 是词法搜索分词器（word-runs/bigrams），不是计数估算器，无关。全部调用方都在"高估更安全"方向。

**测试**（`packages/core/tests/compaction.test.ts`，表驱动、期望值由常量构建）：
- `ω-1: counts CJK at ~1 token per char, non-CJK at chars/4, mixed as the sum`（纯 ASCII=旧值 / 纯 CJK 9 字=9 / 混合=和 / astral ext-B 4 码点=4）
- `ω-1: counts CJK across the same fields messageCharLength sums (tool name, tool result content, toolCall arguments)`（含 JSON 脚手架按 chars/4 的钉住）
- `ω-1: the breakdown stays estimateTokens verbatim for CJK payloads`（2402 CJK 字 → total 2402）

**RED 记录**（先只导出常量再跑，失败原因即估算器之盲）：`expected 3 to be 9` / `expected 2 to be 6` / `expected 601 to be 2402`。

**evals 影响**（边界要求核查）：`packages/evals` 无 `estimateTokens` / 压缩字节桩引用；CJK 仅出现在 session 名派生与文本回执断言（deriveSessionName / long-output 省略标记 —— 走字符数不走估算器）。纯 ASCII 下新旧估算逐字节相等，det 套件全部 ASCII。`pnpm --filter @wudao-org/evals test`：首跑 det-49-m63-hooks2 `asyncRewake` 一例 flake（异步 hook 计时，"got undefined"，与本改动无语义交集），复跑 **86/86 全绿**。

## 验证与提交

- `pnpm -r build` ✅（注：冷 dist 下 slack 与 cli 的 pnpm 并发竞态是仓库既有现象 —— slack 先于 cli dist 产出即 TS2307；先 `--filter wudao-harness build` 或重跑即绿，与本批无关）。
- `pnpm -r test` 全绿（core 749、cli 全量、providers 246、evals 86 等，详见最终汇报）。
- 提交（每 bug 一笔，按文件名暂存，测试与修复同笔）：
  1. `fix(cron): dirty-flag persist so a crashed scheduler can't re-fire recorded tasks — nanobot cron/service.py:173,312,358 …`
  2. `fix(subagent): receipts carry the child's cacheHitTokens into parent usage accounting — AWS Strands accumulates cache counters across multi-agent nodes …`
  3. `fix(compaction): script-aware token estimator counts CJK at ~1 token/char — hive e418363d window-derived ceilings …`（本报告随该笔提交）
