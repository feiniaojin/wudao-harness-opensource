# 空间与简洁优化实施计划 — 五刀

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 五刀砍掉桌面/网页 UI 的空间浪费:双窗口钮、低频顶栏占用、边缘空隙、常驻提示行、简洁模式状态栏。

**Architecture:** 纯 packages/web + tauri.conf 层面的结构与样式调整;无协议/数据流变化。一刀一任务,每任务独立可测。

**Tech Stack:** React 19 + 手写 CSS;Tauri v2 conf。

**视觉真源:** `.superpowers/brainstorm/mockup-space-v3.html`。

## Global Constraints

- 令牌制(styles.css 零新 hex);红 --danger 仅既有枚举位;行为断言不变(仅选择器更新);显式路径提交;TUI 不动。

---

### Task 1: 顶栏重设计 + 双窗口钮

**Files:**
- Modify: `packages/web/src/components/App.tsx`(顶栏:删 .lights 假红绿灯、删 简洁/高级 mode-toggle、加 data-shell 逻辑、document.title 同步)
- Modify: `packages/web/src/styles.css`(topbar 段:drag 区、[data-shell="desktop"] 84px 让位、删 --traffic-* 消费与 .lights)
- Modify: `packages/web/src/tokens.css`(删 --traffic-r/y/g 三令牌)
- Modify: `apps/desktop/src-tauri/tauri.conf.json`(titleBarStyle:"hiddenInset"、trafficLightPosition:{x:14,y:14})
- Modify: Tauri 入口(查 apps/desktop/src/sea-entry.cjs 或 index.html——设 document.documentElement.dataset.shell="desktop")

**Interfaces:**
- Produces: `<html data-shell="desktop">`(仅 Tauri 壳内);顶栏 DOM=空左+右缘两钮(.icobtn ◐ ⚙);`document.title = \`悟道 · ${sessionName||id8}\``;mode-toggle 从顶栏消失(设置页已有 ui.defaultMode 开关——确认 M63-D 的 SettingsPage 简洁/高级 toggle 存在且可达)。

- [ ] 失败测试:①顶栏无 .lights/.traffic 子节点;②无 mode-toggle(现 uiMode 切换只能经设置页);③[data-shell="desktop"] 时 .topbar computed padding-left ≥84px,无该属性时 ≤16px;④document.title 含会话名。
- [ ] 红 → 实现(tauri.conf 的 hiddenInset 是 native 层,jsdom 测 data-shell 门控即可)→ 绿
- [ ] Commit `feat(web+desktop): native traffic lights, drag-region topbar, settings-only mode switch`

### Task 2: 贴边 + 提示行删除 + 简洁无状态栏

**Files:**
- Modify: `packages/web/src/styles.css`(.app 零外距、.flow padding 6px 16px、composer-wrap 底 12px、.hint 清理)
- Modify: `packages/web/src/components/InputBox.tsx`(删 connected 常驻 hint,保留 @ 提及与 offline 两个条件 hint)
- Modify: `packages/web/src/components/App.tsx`(StatusBar 仅 uiMode==="advanced" 渲染)

**Interfaces:**
- Produces: 输入卡下永远无文本行(除 @ 提及/离线两条件态);简洁模式窗口底部=composer-wrap(12px 底距),无 statusline;高级不变。

- [ ] 失败测试:①默认(connected、无 mention)输入卡下无 .hint 文本;②mention 展开时 @ 提示出现、收起消失;③offline 时离线提示出现;④简洁模式无 .statusbar、高级有;⑤.flow computed padding = 6px 16px。
- [ ] 红 → 实现 → 绿(现有引用 hint 文本的测试更新为条件态断言)
- [ ] Commit `feat(web): edge-to-edge flow, no standing hint line, simple mode drops statusbar`
