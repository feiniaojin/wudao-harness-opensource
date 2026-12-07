# 三模式会话精修 · 设计 spec

> 日期：2026-08-26 ｜ 状态：待用户审阅
> 视觉权威基准：`.superpowers/brainstorm/24118-1787722102/content/` 下的 brainstorm mockup（`assistant-container-v2.html` 方案 1 = 容器形态定稿；`advanced-geometry-v2.html` 方案 2 = 几何定稿；`simple-streaming.html` 方案 2 = 流式定稿）。
> 范围：**仅 packages/web**。零请求序列化改动；不碰 core/protocol/driver/providers。

## 0. 背景与病根

用户反馈：buddy 模式观感精致，高级模式与简洁模式"像把回答直接打印到屏幕，缺乏审美"。代码级探索结论：

1. **三模式共享同一套条目渲染器**（HistoryList/HistoryItem）。助手回复 `.msg-a` = 署名行 + 裸 markdown 铺在背景上，无容器——工具卡（`.act`）有边框卡、用户消息有 accent 气泡，唯独助手回复没有边界。这是"打印到屏幕"观感的首要来源，三模式同病。
2. **直播回答（LiveAnswer）是纯文本直接打印**：无容器、无署名、markdown 语法（`##`、`| |`）以字符形式裸奔，定稿后才换成渲染结果。该组件为简洁 turnlive 与高级 LiveArea 共享。用户盯得最久的时刻恰是观感最差的时刻。
3. **高级模式几何**：同一棵会话树被压在 IDE 三栏（240px/1fr/400px）最右 400px 窄栏，表格折行、卡片挤扁。而高级模式的产品定位（用户明示）是"**编写变审查**"——查看器（diff/预览）是主角，会话是配角，预览栏应更大。

## 1. 目标 / 非目标

**目标**：
- G1 助手回复获得容器（三模式一致，含直播态）：署名行在卡外、正文入卡。
- G2 直播回答边流边渲染 markdown，直播卡与定稿卡同构，切换零跳变。
- G3 高级模式默认几何再平衡（预览更大），并新增「审查专注」档位（预览吃满、会话驻留 320px）。
- G4 窄会话栏的内容适配：markdown 表格/代码块横滚不折行。

**非目标**（明确不做）：并排 diff；容器查询；ReasoningBlock/EmptyHero/_simple-composer 重设计；buddy/simple 的布局几何改动；直播半成形表格抖动的消除；TUI 侧任何改动；会话流间距/节奏调整。

## 2. 决策记录（已裁定，含被否备选）

| 决策点 | 裁定 | 被否备选 |
| --- | --- | --- |
| 助手回复容器形态 | **卡身 + 卡外署名行**（工具卡同视觉家族，全宽） | 全卡头式（署名进卡头）；聊天气泡式（85% 限宽，表格折行）；信笺式（投影重）；IM 侧头像式（列内两种左缘） |
| 直播回答 | **流式即时渲染**（卡内节流 ~150ms 渲 markdown） | 流式入卡但语法裸奔到定稿；维持现状流式 |
| 高级几何 | **默认再平衡 + 审查专注档** | 对话栏提宽 400→480（与"预览为主"相反，作废）；审查感知自动收窄（宽度自变让人意外） |
| 快捷键 | **Ctrl+Shift+\\**（与既有 Ctrl+\\ 折叠中心栏成家族） | — |
| 卡身内边距 | `10px 14px`（挂靠既有光学例外白名单） | `12px` 入 4px 网格档 |
| 高级直播卡位置 | 工具流面板**下方**独立呈现（结论位） | 留在 timeline 列表内 |

## 3. 设计

### 3.1 助手回复容器（G1）

新组件 **`AssistantReply`**（`packages/web/src/components/AssistantReply.tsx`）：

```
<div class="msg-a">
  <div class="msg-sig">…悟 悟道…</div>      ← 既有署名行原样提出（共用）
  <div class="reply-card"><Markdown …/></div>
</div>
```

- HistoryItem 的 assistant 分支与直播态（§3.2）都经由 `AssistantReply` 渲染——**直播卡与定稿卡同一实现**。
- `.reply-card`：`background: var(--surface)`；边线走 **longhand 三行**（`border-width:1px; border-style:solid; border-color:var(--line)`，同 `.act` 的既有教训：CSSOM pin 读不了带 var() 的 shorthand）；`border-radius: var(--radius-md)`；`padding: 10px 14px`。
- **排版职责迁移**：现 `.msg-body`（`font-size:14px` 字面量 / `--lh-body` / `--text-1`）的职责由 `.reply-card` 承接，且升级为 `var(--fs-body)`（旧类是 CSSOM pin 的字面量写法，新类直接走 var）；`.md` 根自身不设字号（已核：`.md` 只有 flex/gap），不迁移会掉排版。`.msg-body` 随迁移退役，引用它的 pin 等价 re-pin。
- 全宽（无 max-width），左缘与 `.act` 工具卡对齐；`.md` 正文排版不变。
- tokens 门：`10px 14px` 挂靠 `.msg-user .bub` 同一光学例外家族，白名单声明级扩一条（`.reply-card`），注释写明理由；其余一律走 var()。
- 既有断言 `.msg-a`/`.msg-body` 结构的视觉 pin 允许**等价 re-pin**，禁止弱化。

### 3.2 流式即时渲染（G2）

- **`useThrottledText(text, intervalMs=150)`**（位置随既有 hook 惯例）：leading 即吐首帧；期间每 ≤150ms 一拍；trailing 收尾必冲（source 定稿时最终字节一定上屏）。
- `LiveAnswer` 重构：`AssistantReply` 包裹（署名 + `.reply-card`）+ `<Markdown source={throttled}/>` + 末尾 `.caret ▌`（保留 aria-hidden 与既有闪烁动画）。
- 定稿交接：driver 落 assistant 历史条目 → HistoryItem 渲染同构 `AssistantReply`，直播区卸载。两侧 chrome 完全一致，无布局跳变；内容从"流式末帧"到"完整渲染"的差异属内容差异，接受。
- **高级模式 LiveArea**：`.panel-list` 内保留 reasoning、busy 工具行、steering；`LiveAnswer` 移出列表，作为 `.panel` 的**下一个兄弟**独立渲染（结论位）。
- **简洁模式 turnlive**：顺序不变（SimpleTurnStatus → ReasoningBlock → LiveAnswer 卡 → BusyToolRow），仅 LiveAnswer 换卡。
- Markdown 组件（`src/markdown.ts`）复用不改动；**半成形 markdown（未闭合代码围栏/表格）不得崩溃**，验收有专测。

### 3.3 高级模式几何（G3）

**默认再平衡**：
- 文件树默认宽 240→**220**；对话栏默认宽 400→**360**（M74-ide 常量 + M76-ux2 §5 双击重置基线同步；注释同步改）。
- 拖拽 clamp（≥180px / ≤40% 窗口）不变；已持久化的用户拖拽宽度照旧生效，**不做存储迁移**。

**审查专注档**：
- 新状态：`reviewFocus: boolean` + 进入时快照 `{ leftCollapsed: boolean; chatW: number }`。
- 进入：置 `leftCollapsed=true`（复用既有折叠机制，树整体收起，不做 26px 细条）+ `chatW=320`（临时）；查看器 1fr 吃满剩余。
- 退出：按快照完整复原。专注档内用户拖拽 chat 宽度可用但视为档内临时调整，退出时丢弃。
- 入口两处：顶栏 icobtn（仅 `uiMode==="advanced"` 渲染；`aria-pressed` 反映状态；title「审查专注 (Ctrl+Shift+\)」）；快捷键 **Ctrl+Shift+\\**（挂进既有 ctrl-only keydown 块，与 :1191 的 Ctrl+\\ 相邻；仅 advanced 模式生效）。**判定用 `e.code === "Backslash" && e.shiftKey` 为主**（美式布局下 Shift+\ 的 `e.key` 是 `|` 不是 `\`，按 key 匹配会静默失效），同时**既有 Ctrl+\\ 分支补 `!e.shiftKey` 守卫**（部分布局 Shift+\ 仍产 `\`，不守卫会同击两支）。
- **不做 Esc 复原**（与 mockup v2 屏文案的差异，有意为之）：Esc 已被权限卡/弹层/设置页占用，全局语义冲突；复原只有再按快捷键/再点按钮。
- 树在专注档中被手动展开属合法混合态；退出仍按快照复原（幂等无害）。
- **持久化语义**：`reviewFocus` 本身不持久化；档内对 `leftCollapsed`/`chatW` 的改动会经既有 savedLayout 效应落盘——档中退出应用，下次启动即"树折叠 + 会话 320"的裸几何（无档位态）。接受此行为（与所见即所得一致）：树有常驻 ▸ 展开钮，会话宽双击重置可回默认。

### 3.4 窄栏适配（G4）

- `.md` 域 `table` 与 `pre`：加滚动包裹处理（`overflow-x:auto`），窄栏内横滚不折行；720px 内容宽下无溢出即无感知。
- 不引入容器查询、不做按栏宽的分档样式。

## 4. 验收（确定性）

1. `pnpm -C packages/web build` 绿；web vitest 全绿（基线 56 文件/858 用例，等价 re-pin 与纯新增允许）。
2. 判别测试：
   - HistoryItem assistant → DOM 含 `.msg-a > .msg-sig` + `.reply-card`；
   - `useThrottledText` 假时钟三段验（leading 即时 / 中间节流 / trailing 冲尾）；
   - LiveAnswer → 卡内渲染 markdown（`## x` 出 h2）、caret aria-hidden、含 `.reply-card`；
   - 高级 LiveArea → 直播回答不在 `.panel-list` 内、reasoning/工具行仍在；
   - 简洁 turnlive 顺序 pin（status → reasoning → 回答卡 → busy 行）；
   - reviewFocus：开 → leftCollapsed 且 chatW=320 且快照记录；关 → 复原；icobtn `aria-pressed`；
   - 快捷键判别：Ctrl+Shift+\（`e.code==="Backslash"` + shiftKey）翻审查档且**不**触发中心栏折叠；裸 Ctrl+\（无 shift）仍只折叠中心栏——两支互不串扰（仅 advanced）；
   - `.reply-card` 承接排版（`var(--fs-body)`/`--lh-body`/`--text-1`），`.msg-body` 无残留引用；
   - 默认宽 220/360 常量与双击重置一致；未闭合围栏/表格渲染不崩；
   - `.reply-card` padding 白名单声明级放行、radius 经 var()；`.md table/pre` 横滚规则存在。
3. diff 不越界（packages/web 之外零改动）。

## 5. 红线

- 仅 `packages/web`；零请求序列化改动；不碰 core/protocol/driver/providers/cli。
- token 纪律：新样式只经 var() 消费档位；`10px 14px` 是白名单声明级例外（扩条目 + 注释理由），不开新的裸 px 通道；radius 门/rem-em 门照旧执法。
- 既有测试等价 re-pin 可以，弱化/删除不可以。
- 机制论断以代码为证；报告每处 X→Y 有 diff 佐证。
- 提交纪律：按任务分 commit，禁止 `git add -A`。

## 6. 实施切分（转 writing-plans 的输入）

单计划三任务：**T1 容器化+窄栏适配 → T2 流式即时渲染 → T3 高级几何**。T1/T2 共享 `AssistantReply`（T1 交付组件 + 历史侧消费，T2 交付直播侧消费 + 节流 hook）；T3 独立。串行实施（同文件 styles.css/HistoryList 有交叠），每任务独立 SDD 门。
