# 112 — polyglot 六语言 3 道败题重跑取证（2026-09-21）

> 输入=**polyglot 基准 222/225=98.7%** 的 3 道败题逐案重跑+取证。六语言成绩：
> JS 49/49、Python 33/34、Go 38/39、Rust 29/30、Cpp 26/26、Java 47/47。
> 败题=Python `paasio`、Go `robot-simulator`、Rust `doubly-linked-list`。
> 方法=原结果文件定位 → 保留 run 目录会话转录逐条读 → 同配置基线重跑（复现）→
> 修复变体重跑（验证）。**结论先行：三题同一根因，通用可修，不是模型纵深天花板。**

## 0. 一句话裁决

| 题目 | 原跑 | 基线重跑 | 定性 |
| --- | --- | --- | --- |
| Python `paasio` | 0/25 | 0/25（**确定性复现**，历史 4 次全败） | **(d) harness/provider 配置缺陷**：glm-5.3 经 anthropic wire 默认 `max_tokens=4096`，推理模型在首个工具调用前烧满 4096 token 纯推理被 `stop=length` 切断；恢复梯无升级（escalateTo 未接线）、截断推理不回放 → 3 次 nudge 全部同样死法 → 零写入，桩未动 |
| Go `robot-simulator` | 0/0（构建失败） | 2 次重跑 1 过 1 病理（11/0 过；1200s 打顶+终态 Room3 挂死） | **(d) 同一机制的随机形态**：原跑 11 次 length-stop 里侥幸挤出 1 次写入，文件带类型错误（`cannot use c (byte) as Command`），后续修复轮再陷截断死循环 → `go test` 构建失败计 0/0；含原跑共 3 次同配置 1 过 2 病理——通过/挂死/超时三态皆可能，截断税吃掉迭代预算后的赌命题 |
| Rust `doubly-linked-list` | 0/1 | 2 次基线均 1/0 过（7 次 length-stop / 664-765s） | **(d) 同一机制的随机形态**：原跑 21 次模型调用零写入，`is_generic` 踩 `todo!()` panic 计 0/1；重跑 2/2 过但每次都交 5-7 次截断税 |

三题都不是 (a) 判分器误判、不是 (c) 语言惯用法错误；判分器三题全部工作正常。
主定性是 (d)+(e)（环境/配置缺陷 → 恢复重试耗尽仍败）。robot-simulator 附带少量
(b) 成分——它侥幸挤出的那份写入本身带真缺陷（类型错误+残缺 Room3）——但基线重跑
证明这些缺陷在轮次不被截断烧掉时模型自己就能修掉，(b) 不是致死原因。

## 1. 取证路径与证据源

- 跑分器：`scripts/bench/polyglot-multi.py`（逐题 agent 回路，探针审计 + resume 冲顶重试 1 轮）。
- 原结果：`wudao-bench/poly-python-results-1-34.json`（paasio 0/25，探针：8 次模型调用、
  read 4/glob 1/memory 1、**零写入工具**）、`poly-python-results-15-16.json`（单独重跑仍 0/25，
  16 次调用仍零写入）、`poly-go-results-0-39.json`（robot-simulator 0/0，1 次
  `model.err:This operation was aborted`）、`poly-rust-results-0-30.json`（dll 0/1，零写入）。
- 原跑会话转录：`wudao-bench/poly-go-runs/robot-simulator/.wudao/sessions/01a0b160-*.jsonl`
  （**原跑本体**，410KB 完整保留）；paasio/dll 的原跑会话被后续 run 目录重建覆盖，
  但 09-20 有人工重跑会话（同样死法）+ 探针零写入证据 + 本次基线复现三方互证。
- 本次重跑：`/tmp/poly-forensics/`（跑完即清），runner 逐字复刻跑分器流程
  （同 prompt 构造、同 `--provider glm-code --model glm-5.3`、同 WUDAO_NO_GATES/NO_COLOR、
  同 1 轮 resume 冲顶、同判分命令），变体仅追加 `--reasoning-effort high`。

## 2. 根因机制（三题共用，全部代码可指认）

### 2.1 默认输出帽 4096，无任何用户面旋钮

glm-code profile 走 anthropic wire（`providers/src/config.ts:268`）。anthropic 适配器：

```ts
// packages/providers/src/anthropic.ts:166
let maxTokens = input.maxTokens ?? config.maxTokens ?? 4096;
```

跑分环境未设 effort（无 thinking 字段）也未设 maxTokens → **每次请求 `max_tokens=4096`**。
且 `resolveProviderConfigResult`（`config.ts:681` 起）**从不把 registry 行的 maxTokens
拷进生效配置**——主回路输出帽今天没有任何 env/旗标/settings 面，4096 是唯一值。

### 2.2 glm-5.3 对最难题的"先全盘推理再动手"超过 4096

三个最难题（paasio=Exercism 10/10 难度、mock 协议纠缠；DLL=Rc/RefCell/Weak 全盘设计；
robot-simulator step3=多 goroutine channel 终止协议）都触发模型在**首个工具调用前**
产出 14–17k 字符（≈4–5k token）连续推理。paasio 基线复现（本次）逐条
`stop=length` 的 reasoning 长度：16147/15974/15705/16381/16528/15714/15893/16098 字符，
**8 连断，2 个工具轮，零写入**。被切断处是句子中间（原话尾部："But wait — if
`__next__` calls `super().readline()`, and"——戛然而止）。

**原跑探针铁证**（robot-simulator 保留的 `.wudao/probe-audit.jsonl`，23 次 model.call）：
`tokensOut` 直方图 = **4096×11**、980/914/765/682/529-token 各一、若干小轮——11 次
一字不差撞死在 4096 帽上，每次白烧 62–77s；这 11 次合计 **740.6s，占该题全部模型
时间 835.8s 的 89%**——近九成算力花在产出为零的截断轮上。4096 帽不是推测，是账本。

### 2.3 恢复梯救不回来：三重叠加

`stop_reason=max_tokens → "length"`、零工具调用时，loop 走夜移 013 输出上限梯
（`core/src/loop.ts:3029-3049`）：注入 `OUTPUT_LIMIT_NUDGE`（"从中断处继续写"）
最多 3 次（`DEFAULT_OUTPUT_LIMIT_NUDGES=3`），然后 `TerminalReason:"output_limit"` 收场。三个失效点：

1. **escalateTo 没接线**：loop 支持 `outputLimitRecovery.escalateTo`（续写调用抬帽，
   `loop.ts:1719-1721`），CLI 渲染层连提示文案都写好了（"输出上限提升至 N"，
   `cli/src/index.ts:1967`），evals 里甚至有 `escalateTo:8192` 的确定性测试
   （`evals/src/suites/det-60-night-porting-3.ts:166`），但主回路装配处**从不传
   `outputLimitRecovery`**（全仓 grep 只有 side-question.ts 传了 `{maxNudges:0}`）。
   于是每次 nudge 重发同样 4096 帽的请求——同题同死法，纯活锁。
2. **截断的推理不回放**：anthropic wire 的 `toAnthropicMessages`
   （`anthropic.ts:61-80`）只序列化 text/tool_use 块，thinking 永不回发。nudge 让模型
   "从中断处继续"，但请求里根本没有那个"中断处"——模型每次从零重规划，再撞同一堵墙。
3. **nudge 文案对推理截断语义为空**："继续写"引导的是续写推理/散文，不是"立即发起
   小工具调用"。三题转录里模型对 nudge 的响应全部是重新长篇规划。

### 2.4 每题的死法差异（为何 paasio 必死、Go/Rust 赌命）

- **paasio**：读完全部测试+test_utils 后，模型要一次性想清 SuperMock 补丁协议
  （`paasio.super` 替换、`__enter__` 不调 mock、`NonCallableMagicMock(wraps=…)` 委托
  语义…），推理需求远超 4096 且每次重规划路径相同 → **确定性死**。历史 4 跑
  （bench 两跑 + 09-20 人工 + 本次基线）4/4 全灭，桩文件 mtime 始终是拷贝时刻。
- **robot-simulator（原跑）**：读完题后 7 连 length-stop（转录 entry 20-35），第 8 轮
  侥幸挤出一个完整 `write_file`（entry 37），但内容带类型错误且 Room3 是残缺实现；
  模型自我察觉开始规划修复 → 又 4 连断（entry 40-46）→ 梯耗尽/超时收场；bench 段
  合计 **11 次 length-stop，与探针 11 个 tokensOut=4096 调用一一对应**。终态
  `go vet` 编译错（`cannot use c (byte) as Command value`）→ `go test` 零输出 → 判 0/0。
  **重跑三态**：base1 11/0 过（3 次 length-stop，较早逃进工具调用）；base2 交了
  10 次 length-stop 税后 1200s 打顶被杀，终态 Room3 死锁（`TestBadRobot` 挂在
  channel receive）——**同配置下通过/挂死/超时皆可能，纯赌命**。
- **doubly-linked-list（原跑）**：21 次模型调用零写入，`is_generic`（唯一非 ignore
  测试）踩 `todo!()` panic → 0/1。重跑 2/2 过但每次都交 5-7 次 length-stop 税
  （28/19 个工具轮、664-765s）——原跑是同一赌局输掉的抽样。

**判分口径注记**：rust 题 `cargo test` 默认只跑非 ignore 用例（16 个被 `#[ignore]`），
故"0/1"严重低估工作量——但跑分器 enable_all_tests 只处理 javascript 的 skip 形态，
六语言口径一致，不构成误判。

## 3. 修复验证：抬输出帽 → 3/3 翻绿（paasio 确定性死题也翻）

唯一不改代码可用的抬帽途径是 `--reasoning-effort high`：anthropic wire 的
effort→thinking budget 映射（`anthropic.ts:110-116`：high=8192）触发
`maxTokens = budget+1024 = 9216`（`anthropic.ts:175`）。注意其起效机制不是"推理变短"
——effort-high 下单轮 reasoning 反而更长（31–35k 字符 ≈8–9k token，thinking budget
内）——而是**推理+工具调用能在 9216 窗口内交错落地**：要么完整调用直接落进窗口，
要么调用被截断→fail-closed 拒收→下一轮模型改小步写入（两处转录均观察到此恢复路径）。

| 运行 | 结果 | length-stop | 工具轮 | 墙钟 |
| --- | --- | --- | --- | --- |
| paasio base（同原跑配置） | **0/25 败**（4/4 历史全败） | 8 | 2（全读） | 492s |
| paasio `--reasoning-effort high` | **25/25 过**（独立复跑 `25 passed in 0.34s`） | 3 | 7（含写入+自测） | 462s |
| robot-simulator base | 11/0 过 | 3 | 46 | 638s |
| robot-simulator base2 | **败**（终态 Room3 挂死，agent 1200s 打顶被杀；见 §5 †） | 10 | 41 | >1200s |
| robot-simulator `effort-high` | **11/0 过**（独立 `go test ./...` 复核 ok） | 6 | 14 | 1124s |
| doubly-linked-list base | 1/0 过 | 7 | 28 | 765s |
| doubly-linked-list base2 | 1/0 过 | 7 | 19 | 664s |
| doubly-linked-list `effort-high` | **1/0 过**（独立 cargo 复核 1 passed/16 ignored） | 5 | 16 | 1075s |

paasio effort-high 转录还顺带验证了两件好事：(1) entry 17 模型在 length 截断处挤出的
**半个工具调用被 harness fail-closed 拒收**（"参数被截断，内容不完整，无法安全执行"）
——截断参数守卫按设计工作；(2) 模型随即改策略**分两段写文件**（paasio.py +
socket_part.py cat 合并）一次过——证明该模型只要拿到输出空间与一次有效反馈，
执行路径完全成熟。

## 4. 通用杠杆判定：**有，且不止一个**（非模型天花板）

模型纵深不是瓶颈：同模型同题，输出空间给够即过（paasio 25/25）。瓶颈在
harness 对推理模型经 anthropic wire 的输出预算管理。按性价比排序：

1. **给主回路接 `outputLimitRecovery.escalateTo`**（改动最小、零常态成本）。
   CLI 装配处为 anthropic-wire/independent-window 的 provider 传
   `outputLimitRecovery: { escalateTo: 16384 }`（loop 已支持；只作用于"已截断后
   的续写调用"，未截断的请求字节不变，前缀缓存无扰；UI 文案已就位）。
   预期收益：paasio 型确定性死题直接消灭；Go/Rust 型随机败题把"截断后恢复"
   从赌命变成机制性。
2. **anthropic wire 默认帽 4096 → 提到 16K 档**（更根本，常态成本≈0：max_tokens
   是上限不是目标，只有真产出长输出的轮才多花钱）。4096 对编码 agent 本身偏紧：
   200 行文件写入+推理就会顶穿。本次 8 个取证运行 length-stop 合计 **49 次**
   （8/3/3/6/7/5/10/7，见 §5），全是在 4096/9216 帽下发生的隐性损耗——每次≈一轮
   40–90s 的废模型调用（原跑 robot-simulator 一题就白烧 740.6s，见 §2.2）。
3. **nudge 分型**：零工具调用+有 reasoning 的 length 截断，"从中断处继续"语义为空
   （thinking 不回放）。这类截断的 nudge 应改为行动指令（"输出预算有限：立即发起
   一个小的工具调用（如分段写文件），不要继续长篇推理"）。paasio effort-high 里
   模型被拒收半个工具调用后正是自发切换到这条路——nudge 可以把这个自发行为
   变成机制。
4. （可选）registry 行 `maxTokens` 接进 `resolveProviderConfigResult`，给用户面
   一个旋钮；现状是配置字段存在但永不生效。

单题修改（改题目/改判分）不需要，也不存在 Python/Go/Rust 语言特定的短板——
败题分布（每语言恰 1 题、且都是该语言最难档）与"输出预算撞墙"解释完全吻合。

## 5. 附：全部取证运行明细

2026-09-21，glm-code · glm-5.3，与原跑同 CLI 二进制
（`packages/cli/dist/index.js`，09-18 02:11 构建）。8 次运行（base=原配置逐字复刻；
base2=第二次基线；effort-high=追加 `--reasoning-effort high`）：

| # | 题 | 变体 | 结果 | length-stop | 工具轮 | 墙钟 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | paasio | base | **0/25 败**（复现原跑） | 8 | 2 | 492s |
| 2 | paasio | effort-high | **25/25 过** | 3 | 7 | 462s |
| 3 | robot-simulator | base | 11/0 过 | 3 | 46 | 638s |
| 4 | robot-simulator | base2 | **败（终态挂死）**† | 10 | 41 | 1200s 打顶 |
| 5 | robot-simulator | effort-high | **11/0 过** | 6 | 14 | 1124s |
| 6 | doubly-linked-list | base | 1/0 过 | 7 | 28 | 765s |
| 7 | doubly-linked-list | base2 | 1/0 过 | 7 | 19 | 664s |
| 8 | doubly-linked-list | effort-high | **1/0 过** | 5 | 16 | 1075s |

基线通过组（#3/#6/#7）的 length-stop 计数本身就是证据：**通过也是在截断税下
赌命通过**（3-7 次不等的废轮）；effort-high 组（#2/#5/#8）截断仍偶发但全部恢复。

† **#4（robot-simulator base2）死法与两个附带发现**：agent 在 1200s 预算内写到
41 个工具轮仍未收敛，被 runner 超时杀死（死时最后一轮还在执行 shell 修 bug）；
终态 Room3 死锁——`TestBadRobot` 阻塞在 `robot_simulator_step3_test.go:195` 的
channel receive，`go test` 全挂。附带发现两个 bench 侧缺陷：
(a) `polyglot-multi.py:78` 的 `TimeoutExpired` 处理 `e.stdout` 是 bytes，字符串拼接
直接 TypeError——**挂死的题会把整条语言跑分链崩掉**（后续题全丢）；(b) 若不崩，
挂死题按流式部分输出解析为 7 过/0 挂——**挂死会被误记为部分通过**。两个都不影响
本次 38/39 的历史记录（原跑是编译错，没走到挂死分支），但重跑前应修。

## 6. 会话证据索引（原跑+复现）

- robot-simulator 原跑（09-17/18）：bench 段 11×length-stop（探针 tokensOut=4096
  与之一一对应）vs 极少工具轮；entry 37 唯一 write_file；entry 40-46 自我察觉
  Room3 残缺再陷截断；终态构建失败。整个会话文件（含 9/20 人工续跑）累计
  23×length-stop vs 9 工具轮。
- paasio 复现（09-21 base）：entry 14 起 8 连 length-stop（reasoning 15.7-16.5k 字符），
  桩零改动，bench retry 轮同样死法。
- paasio effort-high（09-21）：entry 17 半个 write_file 被 fail-closed 拒收 →
  entry 19-23 分段写+合并+pytest 全绿 → entry 30 `stop=stop` 收官"All 25 tests pass"。
- doubly-linked-list 09-20 人工重跑（run 目录残留会话）：4 连 length-stop 零写入
  （与原跑探针"零写入"互证）。
