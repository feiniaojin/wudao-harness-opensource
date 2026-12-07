# ω-1 · 终审复核（final gate review）

> 2026-08-22。复核范围 `git diff 24848e3..9d50b02`（a019f03 cron / e6eb598 subagent / 9d50b02 compaction+report）。
> 方法：blob 级 diff 逐行走读 + 核心依赖（scheduler.ts 的 `nextFire`/store save 语义、model-client.ts 的 `ModelUsage`）核对 + 参考源引文核对（nanobot `cron/service.py`、hive `e418363d`）+ 本批三个测试文件与两个披露 flake 的实跑。
> 注：评审会话被沙箱隔离在 inkline-craft-polish worktree，无法写入 agent-a9a25800e0bea9c69 worktree——本文件落在隔离 worktree 的同相对路径，未提交；如需归档请移至目标 worktree。

## 总判定

**CLEAN** — 三个修复项机制全部按声明实现且经得起故障场景推演；测试钉行为（排序/快照/公式不变量）而非实现细节，逐条可回滚感知（reversion-sensitive）。发现 0 Critical / 1 Important CONCERN（cron 崩溃安全声明的边界表述）+ 4 Minor。无一要求改码即可合并。

---

## 1. Cron dirty-flag persist — CORRECT（附 1 Important CONCERN）

代码：`packages/cli/src/cron.ts:144-182, 203-206, 343-344`；store 语义：`packages/core/src/scheduler.ts:366-398`。

### 声明的五条机制逐条核对（全部属实）

1. **dirty 先于内存变更置位** — `persist()`（cron.ts:154-157）：`mine = saveSeq += 1` → `dirty = true` → `tasks = [...next]`。与 nanobot `cron/service.py:358`（`_save_store` 在序列化/写盘**之前**置 `_store_dirty = True`，注释 "Set this before serialization/write so every exceptional exit keeps the in-memory snapshot authoritative"）逐语义一致。✓
2. **仅成功保存清除，且带 seq 守卫** — cron.ts:165-173：成功处理器里 `if (mine === saveSeq) dirty = false`；失败处理器 `dirty = true` + warn。整表快照单调（每个调用方的 `next` 都从当前 `tasks` 派生），saveTail promise 链（:163-164）保证旧快照永不后落于新快照 → "后来者的成功合法覆盖先前失败留下的 dirt" 成立，"陈旧成功不得清掉新尝试的 dirt" 由 seq 守卫保证。✓
3. **reload 在 dirty 时保留内存快照** — cron.ts:178-182：`if (dirty) return`。与 nanobot service.py:312 的守卫（"Never replace state that a previous save failed to persist. Reloading the older on-disk snapshot here could make an already executed job due again and repeat its side effect"）逐句对应。✓
4. **tick 顶部先落盘再执行** — cron.ts:203-218：`if (dirty) await persist(tasks)` 在 due 扫描（:208-216）与 `onDue`（:217）之前；`persist` 返回的 promise 在成败两分支都 resolve（错误吞成 warn），tick 永不因冲刷失败而中断。✓
5. **写失败降级** — 失败仅 warn（:169-172），调度继续；测试 (c') 实证 `[warn, due]` 顺序且下一次 tick 仍产出 fire。✓

### 故障场景走查（review lenses 要求的三条）

- **(a) recordFire 持久化失败 → 崩溃 → 重启+reload**：同进程内无重复——内存 `lastFiredAt` 已推进且 dirty，reload 早退（:179），盘上旧副本被挡住。**但跨进程重启后**：新 runtime 在 createCronRuntime 里 `loadCronStore` 直读盘（cron.ts:136-137），dirty 从 false 起步，reload 无守卫可依；`nextFire`（scheduler.ts:276-283）取 `after = lastFiredAt ?? createdAt` 的下一个到期，陈旧 `lastFiredAt` 指向已触发 occurrence 之前 → 该 occurrence 重新 armed → **重复注入**。见下方 CONCERN-1。
- **(b) 失败后调度继续，下一 tick 先持久化再执行**：可证。tick:206 `await persist(tasks)` 先于扫描/onDue；persist 经 saveTail 排在先前失败尝试之后，整表快照含已记录的 fire。测试 (c) 用 `onDue` 回调内**同步** `readFileSync` 钉住该顺序——这是行为（落盘先于执行）而非实现细节。✓
- **(c) 两次 recordFire 其一失败**：saveTail 串行 ⇒ 盘上永远只有"前缀一致"的快照序列；seq 守卫 ⇒ dirty=false 当且仅当**最后注册**的快照已成功落盘（该快照包含此前全部变更，因调用方均由当前 `tasks` 派生）。**不存在 dirty=false 而盘比内存旧的状态**。处理器微任务顺序（先 persist 返回的 then，后 saveTail 吞错 then）也排除了"旧失败处理器在新成功清脏之后才跑"的倒序。✓

### CONCERN-1（Important）— "crashed scheduler can't re-fire" 只在进程内成立；崩溃重放窗口收窄而非关闭

- **具体场景**：`.wudao` 目录持续不可写（如 chmod 0500 / 磁盘满，恰是本批测试自己用的注入手段）→ fire 触发、save 失败、dirty 常驻（每 tick 重试每 tick 失败）→ 进程被 kill -9 → 权限修复后重启 → 新进程 dirty=false 直读陈旧盘 → 已触发的 occurrence 重放。
- **定性**：这不是实现缺陷——dirty 标是进程内存态，本质上不可能跨崩溃存活；引文 nanobot service.py 的守卫同样是 in-memory（其注释自证："a previous save failed to persist" 场景下 reload 保留内存态）。本批把旧的"失败一次 = 永久分歧直到重启"改为"每 tick 重试、执行前冲刷"，**瞬时写失败在一 tick（≤15s）内自愈，此后任何崩溃都安全**——这是实质改进。但 commit message 的"can't re-fire"与报告 BUG 1 的原始故障描述（保存失败+崩溃+重启→重放）会让读者以为该场景已根除，实际根除的只是"瞬时失败后崩溃"的子集。且 `reload()` 当前**无生产调用方**（仅测试；driver/repl/session-engine 均未接线），它对生产路径的贡献为零——生产保护全靠 tick 冲刷+重试。
- **建议（非阻塞）**：在 cron.ts:144-150 的 ω-1 注释里补一句"dirty 是进程内的；持续写失败期间的硬崩溃仍可能重放（degrade 而非根除）"，避免后续读者过度信任。

### Minor（cron）

- **M-1**：seq 守卫的"陈旧成功不清新脏"分支（`mine !== saveSeq` 的成功路径）无测试——需要两次 persist 交叠且先旧后新成功；"后来成功清掉先前失败脏"的方向已由测试 (c) 覆盖（失败记录 fire → tick 冲刷成功 → `isDirty()` 为 false）。
- **M-2**：`reload()` 与 `armed`/`queue` 不对账——外部在盘上删了任务、clean reload 后，其已 armed 的 id 与已排队 injection 仍在（会注入一条已删除任务的 prompt）；且 `reload` 会把 `CronStoreRefusedError`/IO 错误原样抛给调用方（接口注释未声明抛出）。因无生产调用方，暂为休眠面。

### 测试质量（m61-cron.test.ts 新增 4 例）

四例均**钉行为**且逐条可回滚感知：(a) 钉"失败后内存仍推进 + dirty 存活 + 盘确已陈旧"（回滚 → `isDirty` 不存在，RED 记录相符）；(b) 双向钉 reload（dirty 保留内存 / clean 拾取外部编辑——一个永远不读盘的退化 reload 会挂前半，一个永远不保留的会挂后半）；(c) 用同步 `readFileSync` 钉"冲刷先于 onDue"的**顺序**（若冲刷移到扫描后，`diskAtDue` 无 `lastFiredAt` → 挂）；(c') 钉 `[warn, due]` 事件序 + 调度器存活 + dirty 保持（回滚到无 tick 冲刷 → `order[0] === 'due'` → 挂，RED 记录相符）。失败注入（chmod 0500）确定性成立：save 的 `mkdir` 对已存在目录幂等、`writeFile` 到 tmp 必 EACCES、读不受影响。`wait()`（10ms setTimeout）足够让 saveTail 链上的真实 IO settle。

## 2. Subagent 收据 cacheHitTokens — CORRECT

代码：`packages/core/src/subagent.ts:150-152, 282-286, 423`。

- **路径偏差属实且判断正确**：`git cat-file -e 24848e3:packages/cli/src/subagent.ts` 报路径不存在（base 与 head 均无 cli 版）；`packages/core/src/subagent.ts` 才是唯一现场。修在 core 正确。
- **类型安全**：`cacheHitTokens += event.usage.cacheHitTokens`（subagent.ts:286）无 `?? 0` 守卫——安全，因为 `ModelUsage.cacheHitTokens` 是**必填**（model-client.ts:28），loop 的 usage 事件类型即 `ModelUsage`（loop.ts:357）。不匹配 `completionTokens` 的 optional 守卫（那个字段才 optional，model-client.ts:30）——处理正确地区分了两者。
- **命名惯例**：全仓 grep 证实 `cacheHitTokens` 是既有统一命名（model-client / openai-compatible / cli cache.ts、cost.ts / evals 四个套件），仓内不存在 cacheRead/cacheCreation 变体——新代码与惯例一致，无舍入（整数和）合理。
- **测试**（subagent-grace.test.ts `propagates the child's cacheHitTokens into the run receipt`）：脚本模型经**真实 seam**（`input.onUsage`）两轮发冷 100 / 热 1900，断言收据 2000 + prompt 3000 / completion 50 同钉。回滚 → `undefined to be 2000` 挂。行为级、非实现细节。✓
- **M-3（Minor，已披露）**：`synthesizeWorkerReport`（`packages/core/src/agents/registry.ts:162-173`）的 [WORKER_REPORT] 文本未加 `tokens_cache_hit` 行——budget-limited worker 给模型的回执仍缺缓存数；披露为边界外，收据已暴露字段，后续一行即接上。

## 3. CJK 感知 estimateTokens — CORRECT

代码：`packages/core/src/compaction.ts:157-200, 204-222, 241-278, 296-325, 1025-1060`。

- **覆盖面（逐区间解码 CJK_RE, :170）**：Hangul Jamo U+1100–11FF；U+2E80–9FFF 一段打包（CJK 部首/康熙部首/CJK 标点 3000–303F/平假名/片假名/注音/谚文兼容 jamo/CJK 兼容/包围/CJK 兼容表意/**Ext A 3400–4DBF**/易经卦符/**URO 4E00–9FFF**）；Hangul Ext-A U+A960–A97F；谚文音节 U+AC00–D7AF；兼容表意 U+F900–FAFF；竖排兼容 U+FE30–FE4F；全角/半角形式 U+FF00–FFEF；代理对类 `[\uD840-\uD888][\uDC00-\uDFFF]` = **U+20000–U+323FF**（Ext B/C/D/E/F/I/G/H 全覆盖，兼容表意增补 2F800–2FA1F 在内；区间内夹的未指派码位不可能出现在真实文本，多捕无害）。**Han 全系 + 假名 + 谚文 + CJK 标点 + 全角**都在。未覆盖：Yi 音节（A000–A48F）、假名增补（1B000+）——极边缘，且只在"低估回 chars/4"方向。✓
- **全角拉丁按 1 token/字**：方向为高估（安全侧）。谚文按 1/字相对韩语真实 1.2–1.5/字略低估，但仍是旧 /4 的 3–6×，且目标是中文优先模型——见 M-4 脚注。
- **确定性**：纯字符串函数；模块级 `/g` 正则**只**经 `text.matchAll(CJK_RE)`（:184）使用——matchAll 按规范克隆正则再迭代，原对象的 `lastIndex` 永不被推进（仓内无 `.test()/.exec()` 于 CJK_RE），无 locale/日期依赖。✓
- **ASCII 逐字节等价**：纯 ASCII ⇒ cjkChars=0 ⇒ `ceil(units/4)`，与旧公式恒等；测试表第一行钉住。混合输入单一合并 ceil（:200）保留"combined ceil"性质。✓
- **不变量保持**：`estimateTokensBreakdown.total`（:265-268）与 `estimateTokens`（:200）对相同输入公式恒等（同字段、同池、同单 ceil + imagesTokens 外置）——"total 是 estimateTokens verbatim" 在 CJK 载荷下成立，测试 2402 字 → 2402 直接断言 `b.total === estimateTokens(...)`。`occupancyBreakdown`（:1025-1060）逐段 `ceil(charCountTokens(count))` 与 breakdown 逐段一致；其 tools 池用 `join("")` 后一次计数，与逐 tool 求和因逐字符无跨界状态而恒等。ctx-inspect 头注的"三者永不分歧"承诺保持。✓
- **调用方盘点复核**：生产调用方 = loop.ts:541,556,579,585,655（压缩门限）+ :877,889（占用锚）+ compaction.ts 内部 :142,956,979,990,996 + agent-driver.ts:1649（状态栏）+ ctx-inspect（经 occupancyBreakdown）。全部是"高估更安全"的阈值/占用消费方，无人依赖旧行为。`messageCharLength` 仅剩两个调用方（:525 SUMMARY_SPAN_CAP_CHARS、:815 turnPrefixChars）是**字符预算**（缓存前缀切片），按字符计是正确度量，不需脚本感知——审计结论与报告一致。`packages/cli/src/tokenize.ts` 是搜索分词器，无关。✓
- **引文核对**：hive `e418363d`（"fix: reasoning bubbles"）真实存在，其 `compaction.py` docstring 明言 "CJK text, where chars/token is closer to 1" 且把 char limit 从常量改为窗口推导——代码注释 :157-160 的引用忠实。nanobot `cron/service.py:173,312,358` 三处引文亦逐处核实（见上文）。✓
- **测试**：三例表驱动、期望值由导出常量构建（无魔法数）：ASCII=旧值 / 纯 CJK 9→9 / 混合=分池和 / astral 4 码点→4；字段一致性（tool name+content=6、toolCall 参数含 JSON 脚手架按 chars/4 的分池自洽公式、system、toolDef）；breakdown verbatim。RED 记录（3 vs 9、2 vs 6、601 vs 2402）与逐条回滚感知吻合。✓

### M-4（Minor，脚注）— 谚文 1/字是标定近似

对纯韩文载荷，真实 1.2–1.5 token/字下 1/字仍略低估（但较 /4 改善 3–6×）。中文优先目标下无碍；若日后韩语成为主场景，可把 Hangul 段单独标定。

---

## 4. 边界与提交卫生 — CORRECT

- `git diff --stat 24848e3..9d50b02` = 恰好 7 个文件（cron.ts+m61-cron.test / subagent.ts+subagent-grace.test / compaction.ts+compaction.test / docs/research/41-omega-1-correctness-batch.md）。无 packages/web、无 apps/desktop、无 eval fixture。✓
- 逐笔 `git show --stat`：a019f03 仅 cli 2 文件；e6eb598 仅 core 2 文件；9d50b02 仅 compaction 2 文件 + 报告（与"报告随第三笔"声明一致）。三笔信息均符合 `fix(scope): 声明 — 来源/证据（要点）` 格式。✓
- 同文件连带（estimateTokensBreakdown / occupancyBreakdown 在 compaction.ts 内同步脚本感知）在边界内且为不变量所必需（否则 CJK 会话里 hover 与 watermark 分歧）——合规。

## 5. 披露 flake 复跑（本次实跑确认）

- evals det-49（含 asyncRewake 案例，`tests/suites.test.ts` 载全部 52 det 套件，最小可跑单元）：**1/1 通过**（37.6s）。
- cli `tests/hooks-config-m63c.test.ts`：**15/15 通过**（4.6s）。
- 本批自有测试实跑：cli `m61-cron.test.ts` **24/24**；core `subagent-grace.test.ts` + `compaction.test.ts` **42/42**。

## 6. 零信任核查

- 实现者报告的"现场核对"行号与 blob 内容相符（cron 原 persist/recordFire 语义、subagent track/onResult、compaction 原 :161-169 ceil(chars/4)）。
- 报告称 cli 版 subagent.ts 不存在——已验证属实（`git cat-file -e` 报路径不在 base）。
- 两处外部引文（nanobot 行号、hive commit）均实地核对，无虚构。
- 未发现任何 instruction-shaped 内容注入 diff 或报告。

## 结论

| 项 | 判定 |
| --- | --- |
| Cron dirty-flag persist | **CORRECT**（+CONCERN-1 Important：崩溃安全声明应限定为进程内/瞬时失败自愈） |
| Subagent cacheHitTokens | **CORRECT**（+M-3 已披露的 worker-report 缺行） |
| CJK estimateTokens | **CORRECT**（+M-4 谚文标定脚注） |
| 测试质量 | CORRECT — 行为钉住、逐条回滚感知 |
| 边界/提交卫生 | CORRECT |

计数：**Critical 0 / Important 1 / Minor 4**。总判定 **CLEAN**（CONCERN-1 建议补注释但不阻塞合并）。
