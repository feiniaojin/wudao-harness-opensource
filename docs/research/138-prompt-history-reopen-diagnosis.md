# 138 — 历史会话重开后 ↑/↓ 无法回溯指令：根因诊断（只读勘察）

> 来源：竞品挖掘 agent 的插话勘察（2026-12-14，120 次工具调用的定位结论）。
> 本文档只记诊断，不含修复——修复排进下一产品批。确定性验收（两处同一条）：
> **重开会话 → ↑ 逐条翻出该会话此前提交的指令**。

## 现象

打开历史会话后，输入框 ↑/↓ 翻不出该会话（或任何）此前提交过的指令。

## 根因 1：Web 面——prompt 历史从未接线（最可能）

- `packages/web/src/components/InputBox.tsx:248`：`const [history, setHistory] =
  useState(createInputHistory)` —— 纯内存、随组件挂载重置。重开会话/刷新页面/切会话
  都是新挂载 → 空历史 → 箭头无反应。
- `packages/web/src` 与 `packages/server/src` 全仓 grep `appendPromptHistory|
  loadPromptHistory` **零命中**：web 提交的指令从不写入
  `<WUDAO_GLOBAL_HOME>/history.jsonl`，也从不加载。TUI 那套 M58 §C#10 跨会话历史
  （`packages/engine/src/services/prompt-history.ts`）在 web 面完全没接。
- **修复形状（S-M）**：
  1. server 在用户提交消息的服务端入口调 `appendPromptHistory(text, workspaceRoot)`；
  2. 页面加载/会话打开时由 server 注入项目历史（或加 load 端点），InputBox 改受控对
     ——历史提升到 app 层，避免切会话时 InputBox 重挂载丢状态（TUI 同坑已解，见
     `packages/cli/src/tui/app.tsx:174` 注释 "held HERE not inside TextInput so it
     survives unmounts"）。

## 根因 2：TUI 面——机制在，但两个缝

- `packages/cli/src/tui/app.tsx:213-218`：挂载时只 seed 一次**项目级**历史（全项目
  最近 100 条），且 `cur.entries.length > 0 ? cur : …` —— 首条提交若抢在异步加载
  落地之前，本次会话永远不 seed（竞态，小）。
- 更本质：重开的"那个会话自己的指令"并不保证在项目级最近 100 条窗口内（活跃项目里
  很快被顶出去）。用户对"历史会话再打开"的自然预期是**该会话自己的历史指令可回溯**
  ——现在只有项目级通道，没有"从会话 JSONL 的 user 消息 seed 本会话历史"这一层。
- **修复形状（S）**：重开/resume 时从会话 JSONL 提取该会话 user prompts 先入历史，
  再并上项目级 history.jsonl（项目级作为更早的延伸段）；顺手把竞态改成"加载落地时若
  pointer 在 live 位则合并追加而非跳过"。

## 排期

不碰 core；两处各半天内可收口。按复现路径优先：网页端 → 根因 1 立项；终端 → 根因 2
的会话 seed 小件。与竞品引进批（137 的 Top5）串行推进，随 0.5.84+ 一并发版。
