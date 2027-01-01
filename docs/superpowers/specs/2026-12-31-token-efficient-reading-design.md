# 读文件的 token 效率（上下文收集二期）设计

- **日期**：2026-12-31
- **状态**：设计已获用户批准（两节逐节确认），待写实施计划
- **前情**：0.6.11「上下文收集」弧补齐了 grep/glob/list_dir/read_file 工具面与探索纪律（spec `2026-12-28-context-gathering-design.md`）。本弧回答用户的下一个问题：**整文件读太贵**——如何在保证准确性与上下文完整的前提下，尽量减少 input token。

## 0. 北极星（用户原话）

> 要作为效率最高，最省 token，准确率最高的 harness agent，输入要精准，输出要精简（直击问题），kv cache 要高效，任务规划、推理的时候要准确、要直接、不走弯路。

落到三条硬约束：
- **输入精准**：少读（窄读 / outline）、不重复读（已读登记）、读了能取回（spill）。
- **输出精简**：回答直击问题，不复述工具输出，引用只给 `file:line` 不抄大段代码。
- **KV cache 高效**：每条机制必须声明缓存代价（提示词/工具描述字节变化 = 一次冷轮；新工具进 tools 数组 = 每请求字节 + 冷轮；tool result 内容变化不动前缀）。

## 1. 调研（跨 15+ 开源 harness，全文 `.superpowers/research/read-tools-1..4.md`）

| 维度 | 主流做法 | 证据 |
| --- | --- | --- |
| 读窗口 | 都有窗口化：CC 25K token/256KB；Kimi 100K 字符；Qwen 1000 行+25K 字符；pi/dsh 2000 行+50KB；CodeWhale 500 行/16KB | 各仓 read 工具源码 |
| 超限 | **给可执行续读参数**（不是"自己想办法"）：Kimi `Next Read: {line_offset,n_lines}`；Qwen `nextLineOffset`；CodeWhale `next_start_line`；dsh `offset=N` | `kimi-code/.../readTool.ts:595-627` 等 |
| 行号前缀 | 是成本项：CC 的 `     1→` = 9 bytes/行，实测占 fleet 输入 2.18%；CC 另有更短的 `N\t` 变体；**Qwen 不加行号** | CC `utils/file.ts:270-318`；Qwen `fileUtils.ts:1666` |
| grep 默认 | 最小结果 + 长行截断 + 超量外置：CC 默认只回路径、head_limit 250、max-columns 500、>20K 字符落盘（2KB 预览） | CC GrepTool；dsh `grep.ts:221-223` |
| read 落盘 | **不落盘**——4 仓独立得出「read 豁免 spill/剪枝」（窗口就是边界，落盘会成 read→persist→read 循环） | dsh `spill-policy:135`、CC `FileReadTool:339`、deepagents、nanobot |
| 重复读 | 返回桩而非重发全文；**桩必须校验「原结果仍在上下文里」**（压缩后正文被清时不能误判） | Qwen `fileReadCache.ts:154-176`、nanobot `file_state.ts:80-97` |
| 结构代替实现 | **aider 符号地图**：tree-sitter 只抽符号名+行号，PageRank 排序，二分逼近 token 预算（默认 1024 token，无候选文件时 ×2~8）——只服务理解/选文件，**编辑仍要整文件** | aider `repomap.py:29,365-573,629-704` |
| 反面 | langroid 整文件无窗口；codex 纯 shell `cat`；Qwen grep 无 `-C`（命中后必须再读一次）；aider wholefile 编辑整文件注入 | 各仓 |

**我们的实测基线**（本仓文件）：

| 动作 | 实测 | ≈ input token |
| --- | --- | --- |
| `read_file` 499 行 TS（`core/src/tools/grep.ts`） | 28,997 字符（行号前缀 3,492 = 13.7%） | **8,055** |
| `read_file` 855 行（`engine/src/services/tools.ts`） | 51,623 字符（触 50KB 顶） | **14,340** |
| grep 命中一条 5,000 字符长行 | 无长行截断，整行进上下文 | ≈1,400 |
| grep 命中 100 条 × 200 字符 | 20,000 字符，截断后不可取回全文 | ≈5,500 |

## 2. 目标与非目标（奥卡姆剃刀版）

**做（四个真改动 + 一行修正 + 两条 prompt + 度量）**：
- **D 行号瘦身**：`N\t` 前缀（无开关）。
- **A 窄读纪律 + 可执行续读参数**（prompt + trailer）。
- **C `read_file` 单行截断** + **grep 超量落盘**（grep 的 500 字符长行截断**已存在**，不重做）。
- **B `outline` 工具**（tree-sitter 必选 + 启发式兜底；固定符号上限，不做二分预算）。
- **elision 比对修正**（去掉 trailer 参与比对）——替代「已读区间登记」新表。
- **四拍两条 prompt 增量 + 探索委派单点化**（同批冷轮）。
- **M0 度量**：`modelCalls / toolCalls / toolErrors / loopDetected / repeatReads`（全从现有 LoopEvent 算，零埋点）。

**已剃掉（Occam，勿再提）**：
| 剃掉 | 理由 |
| --- | --- |
| A3 已读区间登记（新 registry） | 现有 elision 已覆盖；只差一个 trailer 导致的 includes 失败 → 改一行比对即可 |
| 3.5 重复调用轻提醒 | `repetition.ts` 熔断（连续同参 3 次拒执行）+ `loop-safety.ts` 四形态 MetaNote 已覆盖 |
| 3.6 `think` 工具 | 候选、默认 OFF 却要占 tools 数组（冷轮+每请求字节）+ env + 上限 + 整套接线面；等度量证明需要再说 |
| 3.6 计划门（新 LoopGates 选项 + 新 seam） | `LONG_TASKS_SECTION` 已有「FIRST call todo_write」+ 收尾 `gateTodo` 已有 |
| 3.7 (b) 搜索无新增检测 | 又一个 detector/nudge；loop-safety 四形态 + 无进展守卫已覆盖「打转」 |
| C3 压缩后暖文件回填 | 动 compaction、复杂度最高、无实测需求 → 延后 |
| B 的 LSP documentSymbol 路 | tree-sitter 必选已覆盖 TS；LSP 第三路重复 |
| `line_numbers` 开关 | 每请求 schema 多一参数字节；默认 `N\t` 已省；关了模型拿不到行号 |
| `outline` 的 `max_tokens` 参数与二分裁剪 | 单文件符号表用固定上限即可（aider 的二分是给全仓地图用的） |

**非目标**：不做读结果落盘（4 仓共识）；不做 PageRank 排序；不改 LSP 现有三动作；不改 compaction 层级语义。

## 3. 机制设计（剃刀版）

### 3.1 D 行号瘦身：`N\t`（无开关）

- 前缀 `${String(n).padStart(6," ")}→` → **`${n}\t${line}`**。
- **省量（重算）**：499 行文件 3493 字符 → 1888 字符，省 **1,605 字符 ≈ 400 token**（不是早先写的 750）。
- 消费面：生产者 `core/src/tools/read-file.ts` 的 `addLineNumbers`；消费者 `engine/src/services/taint.ts:56` 的 `stripLineNumbers` 正则（`^\s*\d+→` → 同时接受 `\d+\t`）；测试与 det-82 的行号断言。
- 不动 grep 的 `path:line: text` 格式、不动 `file:line` 引用语义。

### 3.2 A 窄读纪律 + 可执行续读参数

- **A1 提示词纪律**（`TASK_DISCIPLINE_SECTION`，与 §3.6 同批冷轮）：
  - 窄读：「先 grep 定位 → `read_file {path, offset, limit}` 只读命中区间；不要为了理解而整文件读；`outline` 可先看符号表再定位区间。」
  - 输出精简：「回答直击问题：先给结论/动作；不复述工具输出、不抄大段代码；引用只给 `file:line`。」
  - `promptGuidelines` 同步：`read_file` 加窄读一条；`grep` 加「命中后用 read_file 读该行附近」。
- **A2 可执行续读参数**：trailer 从 `… — call again with offset=X)` 改成
  `… — next: read_file {"path": "<path>", "offset": X, "limit": <limit>}`（参数写进返回值）。

### 3.3 elision 比对修正（替代「已读区间登记」）

- 现状（探针实测）：full 读之后读子区间**不会** elide —— 因为 `out` 含分页 trailer，`messages.includes(out)` 失败。
- 修法：比对对象改为**编号窗口文本（不含 trailer）**：`windowText = addLineNumbers(...)`；`out = windowText + trailer`；`present = contextProbe().some(m => m.content.includes(windowText))`。
- 三条判据（测试钉住）：**full→sub 读 elide**；**sub→full 不 elide**（更大窗口不是子串）；**压缩后正文被 stub → 不匹配 → 重读**。
- 既有缺陷记录不修：跨文件完全相同内容会误 elide（`includes` 子串语义，本来就有）。

### 3.4 C 长行截断 + grep 超量落盘

- **C1 `read_file` 单行截断**：单行 > 2000 字符 → 截到 2000 + 标记 `…(+N chars)`。**grep 的 500 字符长行截断已存在**（`truncateSafe(...,500)`，`grep.ts:229/335/350`）——不重做。
- **C2 grep 超量落盘**：格式化结果 > 20KB 字符 → 全文落盘（复用 shell 的 `spillDir` 缝 `<root>/.wudao/spill/<session>/<hash>.txt`；无 `spillDir` 时保持现状），返回**首尾对半**预览（各 2KB）+ 路径 + `retrievalHint`（"全文在 X；用 read_file {path, offset} 或 sed -n 读某段"）。**未超限时逐字节不变**。
- read 结果**不落盘**（4 仓共识）。

### 3.5 B 结构化读法：`outline` 工具

```
outline { path: string }
→ 符号表：<line>\t<kind>\t<signature>   按行号排序；固定上限（如 200 个符号，超出尾部省略并注明）
```
- **provider 链**：① **tree-sitter**（`@vscode/tree-sitter-wasm` 22MB + `web-tree-sitter` 4.7MB，**必选依赖**，放 cli 包）→ ② **启发式**（零依赖兜底：括号配平 + 正则找 `function|class|def|fn|func` 头 + 起止行）。
- **不做 LSP documentSymbol 路**（tree-sitter 已覆盖 TS）；**不做 max_tokens 参数/二分预算**（固定上限）。
- 诚实边界：`outline` 只服务「理解/定位」，编辑前仍要 read_file 要改的那几行。

### 3.6 四拍两条 + 探索委派单点化（prompt，同批冷轮）

插进 `TASK_DISCIPLINE_SECTION`（只写现有 prompt 没覆盖的）：
1. `Before a risky step, state what you expect to see (an internal expectation, not a message to the user). If the result contradicts it, stop and revise your model of the problem instead of pushing on.`
2. `When debugging, form a hypothesis first and look for the evidence that would confirm or refute it — do not change code because you saw something.`
3. 委派单点化：「同一片区域的搜索交给一个子代理做到底（可 resume 其会话），主循环不要反复搜同一片。」

（Frame 的「验收标准用用户原话」已在 `LONG_TASKS_SECTION`；Decide 的「2-3 个选项+推荐」已在 `TASK_DISCIPLINE` exploratory 条；Map 的「先读再动」已在 `CORE_PRINCIPLES`——**不重述**。）

### 3.7 M0 度量（先行）

- **五指标，全从现有 LoopEvent 算，零埋点**：`modelCalls`（usage）/ `toolCalls`（tool_call_started）/ `toolErrors`（tool_call_finished.isError）/ `loopDetected`（loop_detected）/ **`repeatReads`**（同一 path 的 read_file 调用数 − 1，从 `tool_call_started.input` 算——"重复读一圈"的直接证据；`loopDetected` 健康跑里几乎恒 0，区分度不够，故加它）。
- 加进 live-07 metrics；**ablation 不再单立 live 任务**——用 `--runs N`（n≥5）看指标分布；看不出差异就停。

## 4. 里程碑

| # | 内容 | 验收（确定性） |
| --- | --- | --- |
| **M0 度量** | 五指标进 live-07 metrics | 可从 LoopEvent 算；live-07 多出 5 个指标键 |
| **M1 读得少** | D 行号 `N\t`；A1 窄读+输出精简；A2 可执行续读参数；C1 read 单行截断 | 499 行文件读输出省 ~1,605 字符；格式/truncation 单测；冷轮声明 |
| **M2 elision 修正** | 比对用 windowText（不含 trailer） | 三条判据单测：full→sub elide / sub→full 不 elide / 压缩后重读 |
| **M3 grep 落盘** | C2 首尾对半预览 + retrievalHint（复用 spillDir） | 超限落盘、预览、路径可读回；未超限逐字节不变 |
| **M4 outline** | tree-sitter（必选）+ 启发式兜底；固定符号上限；接线面 | 夹具单测：TS/Python 符号表、上限裁剪、grammar 缺席回退启发式 |
| **M5 prompt 两条 + 委派** | 3.6 三条（同批冷轮） | prompt 单测断言文案 |

## 5. KV cache 代价声明

| 机制 | 对前缀缓存的影响 |
| --- | --- |
| D 行号格式 | tool result 内容（不动前缀） |
| A1/3.6 提示词 | `TASK_DISCIPLINE_SECTION` 字节变化 = **一次跨版本冷轮**（会话内冻结） |
| A2 续读 trailer / elision 比对 / C1/C2 | tool result 内容，不动前缀 |
| B `outline` 新工具 | 进 tools 数组 = **每请求字节 + 一次冷轮**（与提示词同批声明） |
| 全部改动 | 合并为**一批**冷轮声明 |

## 6. 风险与约束

- `@vscode/tree-sitter-wasm`（22MB）+ `web-tree-sitter`（4.7MB）必选依赖 → `wudao-harness` npm 包体积上升；只放 cli 包，**core 保持零依赖**。
- `outline` 新工具的接线面：`readOnlyTools` 顺序、`READ_TOOLS`、`PLAN_MODE_TOOLS`、`NATIVE_AGENT_TOOL_NAMES`、角色 `toolNames`、`DEFAULT_ROLE_TOOLS`、det-25 `wantFirst` 钉等（0.6.11 弧踩过的清单）。
- 长行截断/落盘阈值要有确定性单测钉住（未超限时逐字节不变）。
- 改行号格式要同步：`taint.ts` 的 strip 正则 + 全部 `     N→` 断言 + det-82。
