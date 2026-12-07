# `compactableSpan` 边界条件分析

分析对象：`packages/core/src/compaction-tier2-static.ts` 第 44–77 行，其中 JSDoc 在 44–52、签名 53–56、函数体 57–77。
依赖：`floorCutoff(messages, keepRecent)` = `Math.min(alignedCutoff(...), stubFloor(...))`，
定义在 `packages/core/src/compaction-tiers.ts`（`alignedCutoff` 见 158–165 行，`stubFloor` 见 186–191 行，`floorCutoff` 见 196–198 行）。
**所有行号已用 `grep -n` 对工作区当前文件逐一核对。**

---

## 0. 函数的契约与三个返回点

签名（`:53` 声明，参数 `:54–:55`，返回类型 `:56`）：`compactableSpan(messages: readonly AgentMessage[], keepRecent: number)`
→ `{ span: AgentMessage[]; rest: AgentMessage[]; prior: AgentMessage[] } | null`。

三个返回语句，逐条列出：

| 行号 | 语句 | 触发条件 |
|---|---|---|
| **:63** | `return null` | `cutoff <= 0` |
| **:74** | `return null` | `span.length === 0` |
| **:76** | `return null` | span 中不含任何「非 SUMMARY_MARKER 的 user」消息 |
| **:77** | `return { span, rest: messages.slice(cutoff), prior: messages.slice(0, start) }` | 以上都不成立 |

关键：**成功分支只有 :77 一个**，失败分支有三个（:63 / :74 / :76），且三个 null 的语义互不相同——

- `:63` 是「fit 判定失败」：keep-recent 窗口已装下全部消息（或窗口越界），压根没东西可压。
- `:74` 是「链边界吞掉了整个 span」：cutoff 与最后一个 marker 之间是空的。
- `:76` 是「非空但无可压缩内容」：span 里每一条都是已冻结的 summary marker。

注意区分：`:74` 与 `:76` 都不是 fit 失败。调用方如果只在 `:63` 分支之外假定「有东西可压」，就会踩到这两个分支。

---

## 1. 空数组 `messages = []`

- `:59` `floorCutoff([], keepRecent)`：`alignedCutoff` 中 `cutoff = 0 - keepRecent = -keepRecent`（tiers:159），`<= 0` → 返回 `Math.max(-keepRecent, 0) = 0`（tiers:160）；`stubFloor([]) = 0`（tiers:190 的兜底 `return 0`）；`Math.min(0, 0) = 0`（tiers:197）。
- `:63` `cutoff <= 0` → **`return null`（:63）**。
- `:66–:72` 的 marker 回扫循环、`:73` 的 `messages.slice(...)` 都不会执行，`:68` 的 `messages[i]?.` 可选链也没机会被用到。

**结论**：空数组 → `null`，不抛异常。`keepRecent` 取任何值（含负数、NaN 之外的值）结果都一样，因为 `alignedCutoff` 在 `cutoff <= 0` 时提前 `return Math.max(cutoff, 0)`（tiers:160）。

---

## 2. `keepRecent = 0`

`cutoff = floorCutoff(messages, 0)`：

- `alignedCutoff`：`cutoff = messages.length - 0 = messages.length`（tiers:159）。此时 `cutoff <= 0` 仅在 `messages.length === 0` 时成立，否则进入 `while`（tiers:161–163）——但循环条件是 `cutoff < messages.length`，`cutoff === messages.length` 直接不成立，故 `alignedCutoff = messages.length`。
- `stubFloor`：返回最后一条 assistant 的下标（tiers:187–189），无 assistant 时返回 `0`（tiers:190）。
- `floorCutoff = Math.min(messages.length, stubFloor)`（tiers:197）= `stubFloor` ≤ `messages.length - 1`（存在 assistant 时）或 `0`。

所以 `keepRecent = 0` **不等于**「cutoff = 长度、什么都不保留」：桩下限（ω-3b）把它压到了最后一条 assistant 的位置。一切在最后一条 assistant 之后的消息（该 assistant 尚未被模型回应的工具结果、以及用户输入）永远留在 `rest` 里，不会被压进 span。

- 若列表里**没有任何 assistant**：`stubFloor = 0`（tiers:190）→ `cutoff = 0` → **`return null`（:63）**。这是「零 assistant 会话永不压缩」的硬保证，由 `floorCutoff` 的实现决定，而不是 `compactableSpan` 自己写的。
- 若有 assistant 且 `stubFloor >= 1`、且 `cutoff - 1 >= start`（见 §3 的 marker 回扫）：成功 → `rest = messages.slice(cutoff)`，`rest` 必然**非空**（`cutoff <= 最后一条 assistant 下标 < messages.length`）。

**调用方注意**：`:60–:62` 注释里说的「nothing to compact」判定（`:63`）在这里是**在配对循环之前**做的，其注释明确解释了原因——若先跑配对循环，一条孤立的开头 tool 消息会把 cutoff 从 0 推到 1，从而在「本该 fit」的情况下误判为可压缩。`keepRecent = 0` + 开头是孤立 tool 结果 + 无 assistant 的场景正落在这条防线内：`stubFloor = 0` 直接让 `:63` 短路，`alignedCutoff` 的 `while`（tiers:161–163）加一根本没有机会生效。

---

## 3. `keepRecent` 超长度（`keepRecent > messages.length`）

- `alignedCutoff`：`cutoff = messages.length - keepRecent < 0` → tiers:160 返回 `Math.max(cutoff, 0) = 0`。
- `floorCutoff = Math.min(0, stubFloor) = 0`（tiers:197）。
- `:63` `cutoff <= 0` → **`return null`（:63）**。

**结论**：`keepRecent >= messages.length` 一律返回 `null`（`:63`），边界比较用的是 `<=` 而不是 `===`，所以「恰好等于长度」也走 null 分支（保留全部 = 无东西可压）。`Infinity` 同理（`length - Infinity = -Infinity <= 0` → 0）。负数 `keepRecent` **不**归到同一分支：`alignedCutoff` 里 `cutoff = length + |keepRecent| > messages.length`，`while (cutoff < messages.length)`（tiers:161）不执行，返回该 `cutoff`；此时 `stubFloor <= length - 1 < cutoff`，故 `Math.min` 取 `floorCutoff = stubFloor`（tiers:197）——**负数不会返回 null**，它会退化成「以最后一条 assistant 为界」的正常压缩（负数与 0 在这一层行为相同）。这是 `Math.min` 夹取带来的一个隐性行为，值得单测钉住。

---

## 4. 单元素数组

按该元素的 role 分三种（`floorCutoff` = `Math.min(alignedCutoff, stubFloor)`）：

| 场景 | alignedCutoff | stubFloor | cutoff | 结果 |
|---|---|---|---|---|
| `[]`（对照） | 0 | 0 | 0 | `return null`（:63） |
| 单条 user | `1 - keepRecent`，keepRecent≥1 → 0 | 0（无 assistant） | 0 | `return null`（:63） |
| 单条 tool | 0（keepRecent≥1） | 0 | 0 | `return null`（:63） |
| 单条 assistant | 0（keepRecent≥1） | **0**（最后一条 assistant 就是下标 0） | 0 | `return null`（:63） |

**单元素数组永远返回 `null`**，且永远从 `:63` 返回。原因统一：`keepRecent >= 1` 时 `alignedCutoff = 1 - keepRecent <= 0`，tiers:160 提前夹到 0；即便读满到 `stubFloor`，单条 assistant 的 floor 也是 0。此处 `:60–:62` 的注释正是为此而写，避免孤立 tool 消息把 cutoff 推到 1（tiers:161–163 的 `while` 会把下标 0 的 tool 一路加到 1，这正是注释所警告的「fit 情况下仍被压缩」）。

---

## 5. 成功路径 `:63–:77` 的逐步边界

命中成功分支时（`:77`），三段的精确切法：

1. **`:66–:72` 链边界回扫**：从 `i = cutoff - 1` 向下找最后一条 `role === "user" && content.startsWith(SUMMARY_MARKER)` 的消息（`SUMMARY_MARKER` 来自 `compaction-markers.js`）。找到则 `start = i + 1`（`:69`），`break` 在 `:70`，否则 `start = 0`（`:66` 初始化）。
   - 关键：marker 本身落在 `prior` 里，不落在 `span` 里——「prior summaries + 它们覆盖的前缀逐字节原地冻结」。
   - 边界：`messages[i]?.` 用了可选链（`:68` 两处），越界 / undefined 不会崩；同行的 `content.startsWith` 也没有可选链，但因为前半句已用 `messages[i]?.role === "user"` 做了守卫（role 存在意味着 content 必然是可读字段）而依赖类型系统——若传入的 `AgentMessage` 对象缺 `content`，这里会抛 TypeError，函数不做输入防御。
2. **`:73`** `span = messages.slice(start, cutoff)`。
3. **`:74` 空 span**：当 `start === cutoff`（cutoff 紧邻最后一个 marker 之后，例如 `[marker, assistant]`、`keepRecent = 1`）→ `span.length === 0` → **`return null`（:74）**。这在语义上「确实没有可压缩内容」，但调用方从返回值无法把它与 `:63` 的 fit 失败区分开。
4. **`:75–:76` 可压缩性探测**：`span.some(m => !(m.role === "user" && m.content.startsWith(SUMMARY_MARKER)))`；若 `some` 为 false → `!compactable` 成立 → **`return null`（:76）**。这是「只有 marker 的 span 不产生 summary-of-summary」的守卫。
5. **`:77` 成功**：`span = messages.slice(start, cutoff)`，`rest = messages.slice(cutoff)`，`prior = messages.slice(0, start)`。
   - 三者**恰好划分**整个输入：`prior.length + span.length + rest.length === messages.length`，且不重叠（前提是 `0 <= start <= cutoff <= messages.length`）。
   - **边界不变量**：`rest` 的第一条永不是「其 assistant tool_call 落在 span 里」的 tool 消息——由 `alignedCutoff` 的 `while`（compaction-tiers.ts:161–163）保证；`rest` 的第一条也不晚于最后一条 assistant——由 `stubFloor`（tiers:186–191）保证。
   - `span.length >= 1`（`:74` 已排除 0），`rest.length >= 0`（`keepRecent` 大时可能为 0，虽然那种情况通常已被 `:63` 拦下；`floorCutoff` 夹在 `stubFloor` 上时，`rest` 至少含最后一条 assistant 之后的内容）。

---

## 6. 汇总表：`cutoff` 如何决定结果

| 输入 | `floorCutoff` | 走哪个返回 |
|---|---|---|
| `messages = []` | 0 | `:63` null |
| `keepRecent >= messages.length` | 0 | `:63` null |
| 单元素数组 | 0 | `:63` null |
| `keepRecent = 0`，无 assistant | 0 | `:63` null |
| `keepRecent = 0`，有 assistant | `stubFloor` | 正常路径 `:63–:77` |
| `keepRecent` 为负 | `stubFloor`（`Math.min` 夹取） | 正常路径（非 null），行为同 0 |
| cutoff 前紧邻 SUMMARY_MARKER 且 `start === cutoff` | > 0 | `:74` null |
| span 只含 SUMMARY_MARKER | > 0 | `:76` null |
| 其他 | > 0 | `:77` 成功 |

---

## 7. 值得钉单测的具体断言（对照上面的行号）

1. `compactableSpan([], 6) === null`（:63，空数组）。
2. `compactableSpan([user], 6) === null`（:63，单元素）。
3. `compactableSpan(messages, messages.length) === null` 且 `compactableSpan(messages, messages.length + 1) === null`（:63，`<=` 的边界）。
4. 无 assistant 的列表（全是 user / tool）→ `null`（:63，经 `stubFloor = 0`，tiers:190）。
5. `keepRecent = 0` + 末尾有 assistant + 后面跟 tool 结果 → 返回非 null，且 `rest[0]` 就是最后一条 assistant（`stubFloor` 生效，`rest` 非空）。
6. 开头为孤立 tool 结果的「本就 fit」列表 → `null`（:63 早于配对循环，正是 :60–:62 注释所防的场景）。
7. 列表形如 `[...先前的 summary marker..., assistant, tool...]` 且 `keepRecent` 使 cutoff 恰在 marker 之后 → `start === cutoff` → `null`（:74）。
8. span 中每条都是 `content.startsWith(SUMMARY_MARKER)` 的 user 消息 → `null`（:76）。
9. 成功路径的划分不变量：`prior.length + span.length + rest.length === messages.length`，`prior.length === start`，`rest.length === messages.length - cutoff`（:77）。
10. `messages[i]?.role` 与 `messages[i]?.content.startsWith`（:68 两处）对含 `undefined` 空洞的稀疏数组不抛异常（可选链）——但缺 `content` 字段的畸形消息仍会抛 TypeError（输入契约不做防御）。
