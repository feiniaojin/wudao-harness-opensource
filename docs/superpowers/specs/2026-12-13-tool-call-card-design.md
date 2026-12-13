# 工具调用卡片统一（三行卡片 + 端到端一致性）— 设计 Spec

- 日期：2026-12-13
- 来源：用户真机反馈（长入参换行破相；实时流与历史重开渲染不一致）+ 方案讨论（方案 1「统一卡片 + 会话流合流」获批）
- 状态：已拍板（用户 2026-12-13 逐节批准 §1–§3）
- 范围：`packages/web`（协议零改动）

---

## §0 问题陈述（为什么改）

1. **长入参换行破相**：高级面会话流的工具卡头行是 `工具名(参数摘要)` 内联排布（`HistoryList.tsx` 的 `ToolCard`，`(` 与 `)` 是独立文本节点）。摘要一长，`(` 挂行尾、内容换行、`)` 独占一行——括号孤儿，视觉断裂。
2. **端到端形态不一致**：同一个工具调用，进行中渲染为时间线面板行（`BusyToolRow`：呼吸星 + 中文动词 + 摘要 + 尾部 3 行），完成后变成另一副卡片（`name (params)` + `↳ 输出`）；极简面又是第三套（`.act-row` 动词卡）。用户看到的三种形态，根因是**两套组件树 × 两条渲染位**。

用户拍板的目标形态：**一种三行卡片，从进行中到历史重开全程同形**；两个面（极简/高级）都换。

## §1 组件结构

新组件 `ToolCallCard.tsx`（唯一工具卡实现，预计 ~350 行）：

```
┌──────────────────────────────────────────────┐
│ ✓  read_file                        · 1.2s   │  头行：状态符 + 工具名 + 右缘耗时
│ 入参  src/foo/bar.ts                          │  入参行：summary（line-clamp 2 + title 悬浮）
│ 出参  ⋯8 行帽⋯            [展开 ▾ (37 行)]    │  出参行：类型化渲染（见下）
│ 📄 report.xlsx  12.4 KB  [打开][在访达中显示]  │  交付物行（仅携带 file 的条目）
└──────────────────────────────────────────────┘
```

- **头行**：状态符（`ok`=✓ / `run`=呼吸星 / `err`=✕）+ 工具名（原名，非动词）+ 右缘 `· Ns` 耗时（`durationMs` 缺席则空，`<0.1s` 如实）；`run` 态头行带「转入后台」钮（自 `BusyToolRow` 迁来，走 `onDetach` 缝）与 **gating 指示**（`LiveBusyTool.gating`——盾牌 + 状态词，「等待授权」，自 BusyToolRow 迁来）。
- **入参行**：`entry.summary`；无摘要 → `(无参数摘要)`（run 态同规则——旧 BusyToolRow 用工具名兜底，本弧统一为无参数摘要文案）。shell 保留 `TokenSpans` 语法高亮；`write_file`/`read_file` 保留可点击 `fv-chip`（`onOpenFile` 缝——**两面都必须接线**：`onHistoryOpenFile` 现只在高级面（ChatColumn），极简面（SimpleMode/SimpleHistoryList）本弧补接，否则 fv-chip 两面不同形，§3 一致性断言必红）。超长摘要 CSS `line-clamp: 2` + `title` 全文悬浮——无括号后换行不再破相。
- **出参行**：`entry.resultPreview` 类型化渲染：
  - 普通文本：8 行帽 + 展开/收起（8→50，`CapToggle` 机制原样）；
  - `shell`：拆出首行 `$ 命令` 回显与尾行 `[exit N]`，退出码挂块标签（`出参 · exit 0`）；
  - `edit`/`write_file`（edit 条目）：diff 体（`DiffView`，保留 #455 平衡两符号折叠与展开全量 hunk）。
- **交付物行**：`entry.file` 在场且非 err 时渲染（`FileCardRow`：类型图标 + 文件名 + KB + 打开/在访达中显示）。
- **分组保留**：M72 语义不动——连续同类观察工具（`read_file/grep/glob/web_search/web_fetch`，非 err）折叠为 `✓ name ×N` 组行，组行换新头行皮，展开见各卡。
- **退役**：`SimpleActivityCard` 的 ToolCard/ActHead/动词表（读取/搜索/…）、`HistoryList` 的 `ToolCard`/`ToolResult`（`↳` 前缀与 `(params)` 头）。三处实现收敛为一处；`HistoryList`（781 行）预计降至 ~600。`SimpleActivityCard.tsx`（352 行）整文件退役——edit diff 体归入 `ToolCallCard` 后无剩余职责，共享 helper（`capLines`/`CARD_LINE_CAP`/`EXPAND_LINE_CAP`/`CapToggle`/`fileIconOf`/`FileCardRow`）随迁 `ToolCallCard.tsx`。**连带改写**：`SimpleErrorCard.tsx` 的 `capLines`/`CARD_LINE_CAP` import 指向新家；`LiveArea.tsx` 的 `activityKindOf`/`activityVerbOf` import 随 BusyToolRow 退役而消失。
- **样式落点**：新行类进 `10-toolcards.css`（现 648 行）；退役的 `.act` 工具卡样式缩 `30-activity.css`（现 648 行）——两文件距 1000 帽均有余量。

## §2 数据流与归位

- **已完成条目**：`HistoryList`（高级）与 `SimpleHistoryList`（极简）都渲染 `ToolCallCard`（settled 态）。数据同源（`view.history`），组件同源——重开前后零差异。
- **`SimpleTurnStatus` 不动**：极简面 turnlive 区的回合级安静标签（M63 §D6）不是工具卡，留任原位。
- **进行中**：两个面的 turnlive 区里 `BusyToolRow` → `ToolCallCard(run 态)`：
  - 出参行显示实时尾部（`tool.tail` 末 3 行；无尾部则出参行省略，头行呼吸星已表明进行中）；
  - 完成时条目落史，卡片原地翻 settled 态（同位置、同结构，只翻状态符与出参内容）；
  - `busyToolHasCard` 去重推广：卡已在史中的运行工具（edit 条目先落卡的既有机制），运行态直接骑卡（`isEditRunning` 不动），绝不一卡 + 一行双渲染。
- **时间线面板**（`LiveArea`）：只留思考块/回答/steering；`BusyToolRow` 与其工具计数退役。
- **协议零改动**：入参用现有 `summary`，实时尾部用现有 `tool.tail`，耗时用现有 `durationMs`。

## §3 测试与边界

**新增**
- `tool-call-card.test.tsx`：三行结构钉；8→50 帽/展开；shell exit 拆分；edit diff 体；交付物行；run 态（呼吸星 + 转入后台 + 实时尾部）；err 纪律（✕ + 红边 + 首行文案优先于时长）。
- **一致性验收**（本弧灵魂）：同一 entry 分别经 `HistoryList` 与 `SimpleHistoryList` 渲染，断言卡片子树 DOM 同形；run→settled 原地翻转测试——同卡只翻状态符，结构不变。

**返工**（钉旧 markup）：`flow-visual`、`ui-parity`、`simple-mode`、`omega99-125/129`、`ui4-motion`、`arc136c-icon-system`、`m72-history-collapse`、`history-tool-chips`、`arc136-live-thinking-pin`（BusyToolRow 期待移除）等。

**边界裁定**
- 入参：空 → `(无参数摘要)`；超长 → line-clamp 2 + title。
- 出参：ok 且空 → 整行省略；err 且空 → `[error]`；run 且无尾部 → 省略。
- 状态推导不变（M3 规则）：`isError` 单独决定 err；完成但空结果 = ✓。
- 三条交互缝保留：`onOpenFile`（文件 tab）、`onAction`（重试，ω99-212 权限引导卡）、`onDetach`（转入后台）。
- `styles.css` 新行类随弧更新，orphan-CSS 门同步；收尾跑仓库级门（含 cli 行数棘轮——v0.5.78/79 两踩教训）。

## §4 非目标

- 入参显示完整 JSON（需动协议，用户裁定摘要即可）。
- 思考块/回答流形态改动（时间线面板保留其职责）。
- pet 窗、Slack 面等其它渲染面（本弧只收敛 web 两面）。
