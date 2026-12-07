# 设置页下拉去渐变 + 供应商 Master-Detail 重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 设置页所有下拉扁平化去渐变（符合主题）；供应商页重构为严格 master-detail（卡片只读+应用按钮，配置全在右侧 detail + 保存）；修绑定行层下拉溢出。

**Architecture:** 纯 web（packages/web）。CSS 一处全局修（styles.css select 外观）；交互重构集中在 ProviderTab.tsx / ProviderDetail.tsx。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- 供应商卡片**零直接编辑面**：无 key 输入、无内联保存/测试按钮；只有：名称、key 状态徽章（已配/未配）、当前标记、「应用」按钮（会话内切到该供应商，走既有 submitCommand 切换 lane，复用 modelPickCommand/cross-provider 语义）。
- 右侧 ProviderDetail 承载全部配置：baseUrl、API Key 输入+保存+测试连接、模型列表（chips 可切）、persona 绑定三态+层选择、reasoningFormat；顶部/底部显式「保存」按钮（既有保存链路），未保存改动有指示（dirty 态）或直接沿用既有即时保存——**以现有 ProviderDetail 保存语义为准，不新造保存协议**。
- 下拉样式：`appearance: none` + 扁平主题背景（var tokens）+ 自绘 chevron；与 `.ctl` 28px 几何基一致；**全部设置页**生效（PersonaPanel/ProviderDetail/外观/偏好等所有 select）。
- 层选择下拉不溢出卡片：绑定行布局可换行/收缩（flex-wrap + min-width:0 或层下拉独占一行），任何视口宽度不超出 `.provider-detail` 边界。
- 字节红线：非 UI 行为零改动（ops 协议、保存 payload、切换命令语义不变）；除交互重构涉及断言更新外，不得删/弱化既有测试断言。
- 测试在 `packages/web/tests/`，聚焦 only。

---

### Task 1: 全局下拉扁平化 + 绑定行溢出修复

**Files:** `packages/web/src/styles.css`（select 外观）；`packages/web/src/components/ProviderDetail.tsx`（绑定行布局，仅 className/结构，不动逻辑）

**Steps:**
- [ ] 1. styles.css 加全局 select 规则：`appearance:none; -webkit-appearance:none`；背景/边框/文字色用既有主题 var；右内边距 + 自绘 chevron（inline SVG background-image，currentColor 主题色）；高度/radius 对齐 `.ctl` 基；hover/focus 态与 input 一致。确认无残留渐变（grep `-webkit-appearance` 前后对比）。
- [ ] 2. 绑定行：persona 下拉 + 层下拉布局改可换行（或层下拉次行），任何宽度不溢出 `.provider-detail` 卡片边界；`max-width:100%`。
- [ ] 3. 聚焦测试（persona-panel + provider-detail）绿（断言若因 DOM 结构微调失败：修断言到新结构，不弱化）→ 提交 `style(web): flat themed selects + binding-row overflow fix`。

### Task 2: 供应商 Master-Detail 重构

**Files:** `packages/web/src/components/ProviderTab.tsx`（卡片只读化 + 应用按钮）；`packages/web/src/components/ProviderDetail.tsx`（收编 key 输入/保存/测试连接/模型 chips）；`packages/web/src/styles.css`（卡片与 detail 样式微调）；测试 `packages/web/tests/provider-tab*.test.tsx`、`provider-detail.test.tsx`（交互断言更新）

**Steps:**
- [ ] 1. 卡片改造：移除 keyDrafts 输入/保存/测试连接/模型 chips；新增「应用」按钮（submitCommand 既有切换命令，通知文案沿用）；key 状态徽章（settings.credentials/keyCount 或既有 key 状态源）；选中态样式（aria-current/边框）点击卡片主体=选中（应用按钮 stopPropagation）。
- [ ] 2. ProviderDetail 收编：API Key 输入+保存+测试连接（keyDrafts 状态移入 detail 或提升共享——选改动最小路径）；模型 chips 迁入 detail（点击语义不变：同供应商切模型/跨供应商切端点）。
- [ ] 3. 测试更新：卡片无输入框断言（key 输入只在 detail）、应用按钮发切换命令、detail 保存链路不变；更新而非弱化。
- [ ] 4. 聚焦测试绿 + `tsc --noEmit` → 提交 `feat(web): provider tab strict master-detail (read-only cards + apply; config in detail)`。

---

## 版本与交付（controller）

- bump **0.2.3**（9 manifests + cli version.ts + desktop Cargo/tauri）→ desktop:build + smoke + 4 tarball → 快评 → 交付。
