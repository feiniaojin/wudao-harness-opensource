# 「缓存时钟」弧（cold-cache expiry decision point）边界审计 — T002

分析对象（按依赖序）：

| # | 文件 | 范围 | 作用 |
|---|---|---|---|
| 1 | `packages/core/src/cache-clock.ts` | 全文 1–160 | 纯函数基座：分类 / 估价 / offer 门 |
| 2 | `packages/cli/src/cache-clock-ledger.ts` | 全文 1–124 | 台账读取 + 决策组装 + 文案 |
| 3 | `packages/cli/src/driver/agent-driver.ts` | `resume()` 6442–6496（`async resume` 起于 6372，外层 `try` 6375，外层 `catch`→`not_found` 6501） | 挂载位 |

**行号已用 `grep -n` 对工作区当前文件逐一核对**（见每节引用）。上表行号取自本次运行。

## 0. 方法：探针脚本亲验，不读代码猜

- 探针脚本放在本目录 `probes/`：
  - `probes/probe-core.ts` —— 对 `cache-clock.ts` **全部导出**做边界探测 + 穷举矩阵 + 2000 轮 fuzz。输出：`probes/probe-core.out.txt`
  - `probes/probe-ledger.ts` —— 对 `ledgerCacheIdentity` / `formatIdle` / `renderColdCacheNotice` / `coldCacheResumeDecision` 探测。输出：`probes/probe-ledger.out.txt`
- 运行方式（tsx 直跑**源码**，非编译产物）：
  ```
  TSX=/Users/.../wudao-harness/workspace-test/task-003/node_modules/.bin/tsx
  $TSX probes/probe-core.ts
  $TSX probes/probe-ledger.ts
  ```
- 探针直接 `import` 复制来的源码 `src/cache-clock.ts` 与 `src/cache-clock-ledger.probe.ts`（仅把 `from "@wudao-org/core"` 改写成 `from "./cache-clock.ts"`，逐行 `diff` 确认只有 2 行导入差异）。
- **编译产物与源码一致性已核**：`packages/{core,cli}/dist/cache-clock*.js` 的守卫顺序与文案字符串与源码逐条一致（`grep` 对照，见 `dist/cache-clock.js:43/46/54/58/67/69/71/76/77`、`dist/cache-clock-ledger.js:37/38/43/44/61/71/73`）。**因此下述对源码的结论即对运行产物的结论。**

## 1. 契约速览（判定序 = 互斥性的来源）

`classifyCacheClock`（`cache-clock.ts:79`）判定序，逐条对应源码行：

1. `:86` `lastActivityMs === undefined || !Number.isFinite(lastActivityMs)` → `age_unknown / may_be_cold / idleSeconds:0`（**只校验 lastActivity，不校验 nowMs**）。
2. `:89` `idleSeconds = Math.max(0, (nowMs - lastActivityMs)/1000)`。
3. `:93–96` 身份比较（仅两侧都有值时才比）→ 不等 → `identity_changed / expired`。
4. `:99` `idleSeconds < policy.idleFloorSeconds` → `idle / warm`。
5. `:102–104` `documentedWindowSeconds` 在场且 finite 且 `idleSeconds >= window` → `idle / expired`。
6. 否则 → `idle / may_be_cold`。

`estimateRewarm`（`:123`）：`:128` NaN 先检（三项）→ `:129` finite 检 → `:130` `prefix<=0 || input<=0 || cacheRead<0` 拒 → 算 cold/warm → `:134` `incremental = max(0, min(cold-warm, cold))` → `:135` 结果三项 finite 检。

`coldCacheOffer`（`:149`）门序：`:154` warm→`warm`；`:155` identity_changed→`identity`；`:156` estimate===undefined→`no-price`；`:157` `prefix < minimumPrefixTokens`→`small-prefix`；`:158` `incremental < costThresholdUsd`→`below-threshold`；否则 `offer:true`。

---

## 2. 边界问题清单（每条给出复现输入）

### F1 — `nowMs` 未校验：非有限时钟泄漏进 `idleSeconds`，文案渲染出「NaN 天 / Infinity 天」　【中·契约缺口】

- 位置：`cache-clock.ts:86`（只检 `lastActivityMs`）、`:89`；渲染面 `cache-clock-ledger.ts:62–65`（`formatIdle` 无有限性守卫）。
- 复现输入（探针 `probe-core.ts` §B / `probe-ledger.ts` §H,I）：
  - `classifyCacheClock(NaN, <t-600000>, A, A)` → `{reason:"idle", confidence:"may_be_cold", idleSeconds:NaN}`（注意：NaN `< floor` 为 false，故直接落到 `may_be_cold`）。
  - `classifyCacheClock(Infinity, <t-600000>, A, A)` → `idleSeconds:Infinity`。
  - 端到端：`renderColdCacheNotice({idle, may_be_cold, idleSeconds:NaN}, est, undefined)` → `"🕐 会话已闲置 NaN 天，继续将重建缓存（约多付 $0.135）…"`；`idleSeconds:Infinity` → `"…已闲置 Infinity 天…"`。
- 影响：`formatIdle(NaN)` 两个 `<` 比较均假 → 落到天分支 → `"NaN 天"`。挂载位传 `Date.now()`（恒有限），故**生产不可达**；但纯函数契约不完整，任何非挂载调用方（或未来时钟源）传入坏 `nowMs` 即产出乱码通知。
- 对比：`lastActivityMs` 的 NaN/±Infinity **已**被 `:86` 正确挡成 `age_unknown`（探针 §B 全 ok）。同一函数两个时钟参数，一个守卫一个不守卫。

### F2 — `ledgerCacheIdentity` 对 `null`/`undefined` 元素抛错（`'in'` operator）　【低·上游已挡，非生产可达】

- 位置：`cache-clock-ledger.ts:35` `if ("role" in e) continue;`。
- 复现输入：`ledgerCacheIdentity([{type:"model_change",model:"m1",provider:"p1"}, null])` → 抛 `TypeError: Cannot use 'in' operator to search for 'role' in null`（`undefined` 同）。
- 可达性判定（已核上游）：唯一生产调用者是 resume，其 `entries` 来自 `store.loadSessionEntries`（`core/src/session/store.ts:310`）。该循环只在 `isValidSessionEntry(parsed)` 为真时 push，而 `isValidSessionEntry`（`validate.ts`）对 `null` 返回 false（`typeof v !== "object" || v === null` 守卫在前），`isValidAgentMessage(null)` 亦返回 false。**故 store 永不吐出 null/undefined 元素 → 本抛错在生产不可达。** 且 resume 挂载把整个决策包在内层 `try/catch`（见 §5），即便抛出也只是「放弃本次通知」，不致 resume 失败。
- 结论：这是**上游契约下的隐性假设**（「坏行已被 `isValidSessionEntry` 过滤」），并非现场缺陷；但若有人绕过 store 直接用未经校验的数组调它，就会崩。

### F3 — 挂载位价格门 `cacheReadPerM > 0` 与 core 估价器不一致：**免费缓存（cacheRead=0）场景被漏报**，恰好是最该报的场景　【中·语义不一致】

- 位置：挂载位 `agent-driver.ts:6472–6474`：`pinned !== undefined && pinned.inputPerM > 0 && pinned.cacheReadPerM > 0 ? {…} : undefined`；对上 `cache-clock.ts:130` 只要求 `cacheReadPerM >= 0`（即 `==0` 合法）。
- 事实链：`catalogPricesFor`（`providers/src/pricing.ts:91`）返回 `entry?.prices`；`ModelPrices` 由 `isModelPrices`（`pricing.ts:32–40`）校验，`nonNeg` 允许 `cacheReadPerM === 0`；且 `pricing.ts:53` 注释明写：**「cacheRead = 0 且 prefill > 0（免费缓存——DeepSeek 2024 真实存在过）」**。
- 复现输入：价格 `{inputPerM:3, cacheReadPerM:0}`。探针 `probe-core.ts` §D 证明 `estimateRewarm(1000,{inputPerM:3,cacheReadPerM:0})` = `{coldCostUsd:0.003, warmCostUsd:0, incrementalCostUsd:0.003}`（**incremental = cold，即理论最大节省**）。但挂载位把这个 price 映射成 `undefined` → `estimate` 为 `undefined` → `coldCacheOffer` 回落 `:156` `no-price` → **不 offer、不跳过预热、通知退化成「缓存可能需要重建——无需操作」（不报价）**。
- 影响：当 provider 的缓存读价为 0（文档化真实存在）时，用户本应收到「继续将多付全额前缀价」这条最强提醒，却一条都收不到。core 与挂载位对同一参数的口径不一致。

### F4 — `ledgerCacheIdentity` 的 provider 跨行残留（**per-field last-wins，非 per-row**）：新 model 配上旧 provider　【低·身份偏斜】

- 位置：`cache-clock-ledger.ts:36–39`（`model`/`provider` 各自独立地「最后一条非空胜」）。
- 复现输入：
  - `[{type:"model_change",model:"m1",provider:"p1"}, {type:"model_change",model:"m2"}]` → `{model:"m2", provider:"p1"}`（**m2 配到了旧 provider p1**）。
  - `[{…model:"m1",provider:"p1"}, {type:"model_change",model:"m2",provider:undefined}]` → 同上。
- 影响：若后来的 `model_change` 行只带 model（缺 provider），身份被拼成「新 model + 旧 provider」。`cacheIdentityEqual` 据此与 `currentIdentity` 比较，可能误判 `identity_changed`（当真实 provider 未变时把结果想成变了/未变），方向取决于 currentIdentity 的 provider 值。该值是否会经 `isValidSessionEntry`（`provider` 允许 undefined）进入台账：**是**（`validate.ts` 对 model_change 允许 `provider === undefined`）。
- 判定：文档注释写的是「最后一条 `model_change`（model+provider）」，但实现是**逐字段**最后胜；二者对「一条不完整的 model_change 行」给出不同身份。

### F5 — `identity_changed` 文案在 provider 缺失时渲染出悬空前导斜杠　【低·文案】

- 位置：`cache-clock-ledger.ts:112` `const to = currentIdentity !== undefined ? \`${currentIdentity.provider ?? ""}/${currentIdentity.model}\` : "新模型"`。
- 复现输入：`renderColdCacheNotice({identity_changed,expired,100}, undefined, {model:"m1"})` → `"🔁 …（→ /m1）：…"`（provider 缺省时 `""+" /"+"m1"` → `"/m1"`）。
- 影响：用户看到 `→ /m1` 这种断裂串；有 provider 时正常（`→ openai/m1`）。

### F6 — `formatIdle` 在 3599s 进位成「60 分钟」　【低·文案舍入】

- 位置：`cache-clock-ledger.ts:63` `idleSeconds < 3600 ⇒ max(1, round(s/60))`。
- 复现输入：`formatIdle(3599)` → `"60 分钟"`（`round(59.983)=60`，但分支仍留在「分钟」面；未进位到 `1.0 小时`）。

### F7 — `age_unknown`（mtime 读不到）也会 `offer:true` → 跳过自动预热　【中·设计确认项】

- 位置：`cache-clock.ts:154–158` 门序不区分 `age_unknown`；`coldCacheOffer` 文档注释自称处理「记录不明的冷缓存」。
- 复现输入：`coldCacheOffer({reason:"age_unknown",confidence:"may_be_cold",idleSeconds:0}, estimateRewarm(100000,{inputPerM:3,cacheReadPerM:0.3}))` → `{offer:true}`。
- 触发路径：挂载位 `stat(...).catch(()=>undefined)`（`agent-driver.ts:6452–6454`）→ `lastActivityMs=undefined` → `age_unknown` → 若前缀够大 + 有价 + 过阈 → `offer:true` → `skipPrewarm=true` → **跳过预热**。
- 影响：预热是优化，跳过不增加请求成本（「严格不劣于现状」仍成立）；但「读不到 mtime」这种**信息缺失**会改变预热行为，属需钉住的设计选择而非错误。注意 `age_unknown` 的渲染是**沉默**（`renderColdCacheNotice` 在 `:119` 对 age_unknown 返回 `undefined`）——即「跳过预热但连通知都不发」。

### F8 — policy 数值字段（`minimumPrefixTokens`/`costThresholdUsd`）不校验：NaN 使对应守卫失效（fail-open）　【低·健壮性】

- 位置：`cache-clock.ts:157–158`。
- 复现输入（探针 §F）：`coldCacheOffer(coldCls, cheapEst, {...DEFAULT, costThresholdUsd: NaN})` → `{offer:true}`（`incremental < NaN` 为假 → 阈值守卫失效）；`minimumPrefixTokens: NaN` → `small-prefix` 守卫失效（落到下一道门）。`minimumPrefixTokens:0` → 亦失效（`prefix<0` 恒假）。
- 另外：`estimateRewarm` 在 `cacheReadPerM > inputPerM` 时返回 **`warmCostUsd > coldCostUsd`** 的对象（探针 §D：`(1000, 3, 5)` → `warm=0.005 > cold=0.003`，`incremental` 被 `:134` 钳到 `0`）。声明的不变量「非负、有限、incremental ≤ cold」成立，但 **「warm ≤ cold」不是不变量** —— 消费方若假设它会被误导。

### F9 — 挂载位失败隔离：**正确**（正面结论，逐点枚举）　【无缺陷】

见 §5 详列。时钟/注册表/估算任一失败都只让本次通知与 skipPrewarm 失效，**resume 仍返回 `{ok:true}`，预热照跑**。

---

## 3. `classifyCacheClock` 判定序穷举矩阵（五态互斥性）

穷举维度：`policy`×5（默认 / 窗=600 / 窗=0 / 地板=0 / 地板=1000+窗=300）× `lastActivityMs`×5（undefined / NaN / -10s / -300s / -400s）× `identity`×5（双缺 / 相同 / 不同 / 只缺 current / 只缺 ledger）= **125 组**。观察到的 `(reason, confidence)` 组合**恰好**为下面 5 种，无越界组合：

| reason / confidence | 出现次数 | 触发条件 |
|---|---|---|
| `age_unknown / may_be_cold` | 50 | `lastActivityMs` undefined/NaN（`cache-clock.ts:86`） |
| `identity_changed / expired` | 15 | 两侧身份都在且不等（`:93–96`） |
| `idle / warm` | 24 | idle < 地板（`:99`） |
| `idle / expired` | 8 | 有文档窗且 idle ≥ 窗（`:103`） |
| `idle / may_be_cold` | 28 | 其余（无文档窗，或未及窗） |

- **互斥性未破**：五态两两互斥（`age_unknown` 在 `:86` 早返回；`identity_changed` 在 `:96` 早返回，故能压过 `warm`）。
- 钉住的判定优先级：`classifyCacheClock(now, now-1000, {model:"x"}, {model:"y"})` → `identity_changed`（**身份压过 warm**，即使只闲置 1s）；`classifyCacheClock(now, undefined, {model:"x"}, {model:"y"})` → `age_unknown`（**无记录压过身份**——绝不宣称一次没发生的换模型）。

## 4. `estimateRewarm` fuzz 不变量

- 随机 fuzz **2000 轮**（≥200 达标），池含 NaN/±Infinity/0/负数/1e-300/1e300/MAX_VALUE/MAX_SAFE_INTEGER 与 10^[-8,11] 随机数。
- 结果：得到定义对象 349 个，**违反数 = 0**（非负 ✓、三项 finite ✓、`incremental ≤ cold` ✓）。
- **undefined 判定集合与规范逐位吻合**（另跑 2000 轮比对 `shouldUndef` 预测）：**mismatch = 0**。即：NaN 三项、非有限三项、`prefix≤0`、`input≤0`、`cacheRead<0`、以及**乘后溢出为 Infinity**（`estimateRewarm(1e300,{1e300,1e300})===undefined`）都被稳定拒为 `undefined`。
- 边界确认：`cacheReadPerM===0` **接受**（返回定义对象）；`cacheReadPerM<0` 拒；`prefix=1`→定义对象；`prefix=0/-1/NaN/±Inf`→undefined。

## 5. 挂载位审查（`agent-driver.ts` `resume()` 6442–6496）

结构与行号：

```
6442  // 133 top1（…）— 缓存时钟决策点 … 注册表/估算失败静默——时钟永不破坏 resume
6450  let skipPrewarm = false;
6451  try {
6452    const lastActivityMs = await stat(...${id}.jsonl).then(s=>s.mtimeMs).catch(()=>undefined);
6456    const catalogModels = modelLive.provider!==undefined ? loadEffectiveProfiles().get(...)?.models : undefined;
6457    const pinned = modelLive.model!==undefined ? catalogPricesFor(catalogModels, modelLive.model) : undefined;
6458    const decision = coldCacheResumeDecision({ entries, lastActivityMs, nowMs: Date.now(),
6470         prefixTokens: estimateTokens(state.systemPrompt, tools.map(toModelToolDefinition), state.messages), … });
6472    price: pinned!==undefined && pinned.inputPerM>0 && pinned.cacheReadPerM>0 ? {…} : undefined,
6476    if (decision.notice!==undefined) appendHistory({kind:"notice", text: decision.notice});
6477    skipPrewarm = decision.offer.offer;
6478  } catch { /* 时钟是顾问性质的——任何失败都让 resume 原样，预热照跑 */ }
6485  if (!skipPrewarm) fireResumePrewarm(o.model, {…});
```

**Q：时钟/注册表/估算任一失败时 resume 是否仍成功？—— 是。** 逐点：

1. 内层 `try`（6451）/`catch`（6478）**完整包住**时钟块，且**嵌在** `resume` 的外层 `try`（6375）之内。外层 `catch`（6501）会把异常变成 `{ok:false, reason:"not_found"}`——即「一个时钟 bug 能让好会话无法恢复」。内层 `catch` 正是防这件事：任何时钟异常都被吞掉，**不会**升级成 `not_found`。
2. `stat(...).catch(()=>undefined)` → 文件读不到（`lastActivityMs=undefined`）→ `age_unknown`，**不抛**。
3. `loadEffectiveProfiles()` / `catalogPricesFor` / `estimateTokens` 若抛 → 被 6478 捕获。
4. `skipPrewarm` 初值 `false`（6450），且它是 `try` 块**最后一条**赋值（6477）；`try` 中途抛出时 `skipPrewarm` 保持 `false` → **预热照跑**（6485）。语义正确：失败 = 行为与「无此特性」逐位相同。
5. `appendHistory(notice)`（6476）在 `try` 内——写通知失败也被吞，不影响 resume。

**Q：通知文案是否有实现术语泄漏？（`buildTool`/`AgentState` 之类）—— 无。** 对全部渲染结果做正则扫描（`buildTool|AgentState|SessionEntry|cache-clock|ledgerCacheIdentity|model_change|thinking_level_change|CacheIdentity|prefixTokens|systemPrompt|toolDef|estimateTokens|prewarm|mtime|JSONL`），**11 条渲染串全部 clean**。三条对外文案（`cache-clock-ledger.ts:113/121/123`）只谈收益与选择（闲置时长、多付美元、可开新窗），符合「写收益不写实现」。

**挂载位潜在问题：** F3（价格门 `cacheReadPerM>0` 漏掉免费缓存）与 F7（`age_unknown` 静默跳过预热）都发生在这一层，见上。

---

## 6. 结论

- **缺陷 2 条**：F1（`nowMs` 无守卫 → `idleSeconds` 泄漏 NaN/Infinity → 「NaN 天」）、F3（挂载位价格门与 core 不一致 → 免费缓存场景漏报最强提醒）。
- **需钉住的设计/契约项 3 条**：F4（provider per-field 残留）、F7（`age_unknown` 也 offer+跳过预热且沉默）、F2（`ledgerCacheIdentity` 的 null 抛错属上游契约假设）。
- **文案小瑕 2 条**：F5（`→ /m1` 悬空斜杠）、F6（`60 分钟`）。
- **健壮性观察 1 条**：F8（policy NaN fail-open；`warm≤cold` 非不变量）。
- **正面结论 1 条**：F9 挂载位失败隔离正确、文案无实现术语泄漏。
- `classifyCacheClock` 五态互斥、`estimateRewarm` 不变量与 undefined 集合均**经 2000 轮 fuzz 与穷举矩阵验证无误**。

---

## 7. 可钉单测的具体断言清单（对照上面的行号）

1. `classifyCacheClock(NaN, t0-600000, A, A).idleSeconds` **应有限**（当前为 `NaN`）—— 或断言返回 `age_unknown`；`:86/:89` 缺 `nowMs` 守卫（F1）。
2. `Number.isFinite(classifyCacheClock(Infinity, t0-600000, A, A).idleSeconds)` —— 当前 `Infinity`（F1）。
3. `formatIdle(NaN)` **不**含 `"NaN"`；`formatIdle(Infinity)` **不**含 `"Infinity"`（当前为 `"NaN 天"`/`"Infinity 天"`，`:62–65`，F1）。
4. `classifyCacheClock(now, undefined, {model:"x"}, {model:"y"}).reason === "age_unknown"`（无记录压过身份，`:86` 早返回）。
5. `classifyCacheClock(now, now-1000, {model:"x"}, {model:"y"}).reason === "identity_changed"` 且 `confidence === "expired"`（身份压过 warm，`:93–96`）。
6. `classifyCacheClock(now, now-299000, A, A).confidence === "warm"`；`…(now, now-300000, A, A).confidence === "may_be_cold"`（`:99` 的 `<` 边界，地板 300s）。
7. `classifyCacheClock(now, now-400000, A, A, {...DEFAULT, documentedWindowSeconds:600}).confidence === "may_be_cold"`；`…(now, now-700000, …, 600).confidence === "expired"`（`:103` 的 `>=` 边界）。
8. `classifyCacheClock(now, now-400000, A, A, {...DEFAULT, documentedWindowSeconds:NaN|Infinity}).confidence === "may_be_cold"`（窗非有限视作无文档窗，`:103` 的 `Number.isFinite(window)`）。
9. `cacheIdentityEqual(undefined, {model:"a"}) === false`（任一侧未知不宣称相等，`:33`）；`cacheIdentityEqual({model:"a",provider:""},{model:"a"}) === true`（空串归一为缺失）。
10. `estimateRewarm(1e300, {inputPerM:1e300, cacheReadPerM:1e300}) === undefined`（乘后溢出被 `:135` 拒）。
11. `estimateRewarm(1000, {inputPerM:3, cacheReadPerM:0})` 返回定义对象且 `incrementalCostUsd === coldCostUsd`（`cacheRead==0` 合法，`:130`）—— 同时曝露 F3：挂载位却把它当无价。
12. `estimateRewarm(1000, {inputPerM:3, cacheReadPerM:5})` 返回对象且 `warmCostUsd > coldCostUsd`、`incrementalCostUsd === 0`（`warm≤cold` 非不变量，`:134`）。
13. fuzz ≥200 轮：`estimateRewarm` 的每个定义结果满足「非负 ∧ 三项 finite ∧ `incremental ≤ cold`」；且 `undefined` 集合恰为 `{NaN 三项} ∪ {非有限三项} ∪ {prefix≤0} ∪ {input≤0} ∪ {cacheRead<0} ∪ {乘后非有限}`（当前 2000 轮 0 违反）。
14. `coldCacheOffer({reason:"age_unknown",confidence:"may_be_cold",…}, 大前缀估价) === {offer:true}`（F7：无记录也会 offer 并跳过预热）。
15. `coldCacheOffer(coldCls, cheapEst, {...DEFAULT, costThresholdUsd:NaN}) === {offer:true}`（NaN 阈值使 `:158` 守卫失效，F8）；`minimumPrefixTokens:NaN` 使 `:157` 失效。
16. `ledgerCacheIdentity([]) === undefined`；`ledgerCacheIdentity([{role:"user",…}]) === undefined`（`:45`）。
17. `ledgerCacheIdentity([mc("m1","p1"), mc("m2","p2")])` 深等于 `{model:"m2",provider:"p2"}`（全行 last-wins）；`ledgerCacheIdentity([mc("m1","p1"), mc("m2")])` 深等于 `{model:"m2",provider:"p1"}`（**per-field 残留**，F4——若要改语义，此断言即回归位）。
18. `ledgerCacheIdentity([tlc("low"), tlc("high")])` 的 effort 为 `"high"`；`ledgerCacheIdentity([mc("m1","p1"), mc("","p2")])` 的 model 为 `"m1"`（空串 model 被忽略，model 取最后**非空**）。
19. `ledgerCacheIdentity([{role:"user", type:"model_change", model:"x"}])` 中带 `role` 的条目被跳过（`:35`）→ `undefined`。
20. `ledgerCacheIdentity([mc("m1","p1"), null]) **不抛**`（当前抛 `TypeError`，`:35`；生产不可达——上游 `store.loadSessionEntries` 经 `isValidSessionEntry` 过滤，F2）。建议加 `if (e == null || typeof e !== "object") continue;`。
21. `renderColdCacheNotice({identity_changed,expired,100}, undefined, {model:"m1"})` **不**含 `"→ /"` 悬空斜杠（当前为 `"→ /m1"`，`:112`，F5）。
22. `renderColdCacheNotice({idle,warm,10}, undefined) === undefined`；`…({age_unknown,may_be_cold,0}, …) === undefined`（`cache-clock-ledger.ts:118/119` 沉默面）。
23. 文案泄漏哨兵：对 `identity_changed` / `idle+有价` / `idle+无价` 三条渲染串断言**不匹配** `/(buildTool|AgentState|SessionEntry|model_change|thinking_level_change|prefixTokens|systemPrompt|prewarm|mtime|JSONL)/`（当前 clean，F9）。
24. `formatIdle(3599) === "59 分钟"`（或 `"1.0 小时"`）而非 `"60 分钟"`（`:63`，F6）。
25. 挂载位集成：mock 使 `loadEffectiveProfiles()` 抛异常 / `estimateTokens` 抛异常 → `resume(id)` **仍返回 `{ok:true}`**，且 `fireResumePrewarm` **被调用**（`skipPrewarm` 保持 `false`，`agent-driver.ts:6450/6477/6478/6485`，F9）。
