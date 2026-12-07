# 设置页回执改 Toast Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 设置页的操作回执（切供应商/保存 Key/测试失败等）不再内联输出在面板顶部，改为自动消失的浮动 toast 消息。

**Architecture:** 纯 web（packages/web）。SettingsPage 的 `notify()` 签名不变（六个 tab 零改动），内部 state 从 `receipts: string[]` 换成带 id 的 toast 列表，渲染层换成 `.settings-toasts` 浮动容器；CSS 一处新增。零 ops/协议改动。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- **`notify(text: string): void` 签名不变**——ProviderTab/PermissionsTab/AppearanceTab/PreferencesTab/PersonaPanel/PluginTab 六个消费方零改动。
- **零行为变更**：ops 请求/回执文案一字不动；`loadError` 保持内联 `.entry-error`（持久错误态，不适合自动消失）；`Wizard.tsx` 的 `settings-receipts` 是独立用法，**不动**。
- **toast 语义**：每条 `{id, text}`；自动消失 ~4s（`setTimeout`，卸载时清理）；点击可立即关闭；可视堆叠上限 3 条（超出丢最旧）；容器 `role="status"` + `aria-live="polite"`；`⚠️` 开头的错误条用错误色变体（`data-variant="error"`）。
- 样式扁平主题（既有 var tokens，无渐变），与 `.settings-receipts` 旧样式一致的配色语言；旧 `.settings-receipts` 规则从 styles.css **删除**（settings 页不再用；Wizard 若共用该类名则**保留规则**并注明共享）。
- 既有测试不弱化：settings-page.test.tsx 的 textContent 断言天然兼容（toast 在同一容器内渲染）；新增 toast 行为测试（出现/自动消失/点击关闭/堆叠上限/错误变体）。
- 测试在 `packages/web/tests/`，聚焦 only。

---

### Task 1: SettingsPage 回执 → toast

**Files:**
- Modify: `packages/web/src/components/SettingsPage.tsx`（receipts state → toast 列表 + 定时器 + 渲染）
- Modify: `packages/web/src/styles.css`（`.settings-toasts` 浮动容器 + toast 条样式 + 错误变体；处理 `.settings-receipts` 规则去留）
- Test: `packages/web/tests/settings-page.test.tsx`（追加 toast describe）

**Interfaces:**
- Produces: DOM 结构 `.settings-page > .settings-toasts[role="status"][aria-live="polite"] > .settings-toast[data-variant="ok|error"]`，每条含文本与关闭按钮；无障碍树与视觉与主题一致。

**Steps:**
- [ ] 1. RED：追加测试——
  - 保存 Key 成功后：`.settings-toasts` 出现，条目文本含既有回执文案，`role="status"` 在容器上。
  - `vi.useFakeTimers()`：notify 后 advance 4000ms → 条目消失；点击关闭按钮 → 立即消失。
  - 连续 5 次 notify：容器内 `.settings-toast` 计数 ≤ 3（最旧被丢）。
  - `⚠️` 开头文本 → 条目 `data-variant="error"`。
  - 卸载（unmount）不报错（定时器清理）。
- [ ] 2. GREEN：实现（id 用自增 ref；`useEffect` 清理全部定时器；`loadError` 渲染保持内联原位）。
- [ ] 3. styles.css：`.settings-toasts` 固定在 `.settings-page` 右下（`position:absolute; right/bottom` 于 relative 页容器内，不遮左侧导航），toast 条扁平主题、圆角、轻微阴影、进出动画（`@keyframes` fade/slide，尊重 `prefers-reduced-motion`）；`.settings-receipts` 若 Wizard 共用则保留规则并在注释注明共享，否则删除。
- [ ] 4. 聚焦测试（settings-page + provider-tab + settings-tabpanel-a11y）绿 + `tsc --noEmit` → 提交 `feat(web): settings notices as auto-dismissing toasts`。

---

## 版本与交付（controller）

- bump **0.2.4**（9 manifests + cli version.ts + desktop Cargo/tauri）→ desktop:build + smoke + 4 tarball → 快评 → 交付。
