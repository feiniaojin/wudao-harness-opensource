# 权限申请改会话窗内联卡 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 权限申请不再全屏弹窗（`.scrim` 遮罩 + 居中 modal），改为像「切换工作空间」确认卡（AgentRootCard）一样——渲染在会话窗内、composer 位置上方的内联确认卡；页面其余部分保持可看可滚动，不再有全局暂停感。

**Architecture:** 纯 web（packages/web）。PermissionModal 组件去掉 scrim/modal 外壳改渲染内联卡（更名或保留组件名由实现者按改动面择小）；挂载点从 App 根层移进 chatColumn（advanced 与 buddy 共用该列，一次移动两模式受益）。语义层（键盘/一次性守卫/答案 op）零改动；SimpleMode 本就是就地确认卡，不动。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- **语义零改动红线**：y/a/n 键、Enter/Esc 一律 DENY（fail-closed）、reason 输入流（Enter 带理由/Esc 无理由）、single-shot `resolved` 守卫、settingsFile 降级 y/N（无 session 按钮）、warning/sidecar 行、容器自持焦点（无按钮 autofocus）——全部逐字保留。
- **答案 lane 零改动**：`client.answerPermission(allow, reason)` 调用点与吞错注释原样。
- **呈现变更**：去掉 `.scrim` 全屏遮罩与 `.modal-card`/`.pop-in` 居中卡；新 `.permission-card` 内联卡——AgentRootCard 同族视觉（会话列内全宽、边框/圆角/主题 token、无遮罩、无渐变）；`role="dialog"` + `aria-label="permission ask"` 保留。
- **挂载位置**：chatColumn 内、AgentRootCard 槽位之下 / composer 槽位之上（ask 挂起时 InputBox 本就不挂载——现状保持）。App 根层的旧挂载点删除。
- **SimpleMode 零改动**；buddy 模式经 chatColumn 自动继承。
- **会话可滚动**：ask 挂起时 `.chat` 历史区可滚动查看上下文（这正是本迭代的目的）；不做焦点陷阱。
- 既有测试更新不弱化：钉 `.modal-card` 的选择器迁到 `.permission-card`，语义断言（DENY fail-closed/焦点持有/理由流）逐条保留；用 PermissionModal 当「modal 外观」替身的测试改用仍是 modal 的组件（ResumePicker/ClearConfirm）或按新现实更新。
- 测试在 `packages/web/tests/`，聚焦 only。

---

### Task 1: PermissionModal → 会话列内联卡

**Files:**
- Modify: `packages/web/src/components/PermissionModal.tsx`（scrim/modal-card → .permission-card 内联卡；组件语义与键盘逻辑不动）
- Modify: `packages/web/src/components/App.tsx`（挂载点从根层 :2329-2336 移进 chatColumn，AgentRootCard 槽位之后）
- Modify: `packages/web/src/styles.css`（.permission-card 卡片样式，AgentRootCard 同族；scrim/modal 相关规则若仅 PermissionModal 消费则不动——ResumePicker/ClearConfirm 还用 modal，规则保留）
- Test: `packages/web/tests/ui-review-r2.test.tsx`（I3 选择器迁移）、`packages/web/tests/components.test.tsx`（若有结构选择器）、`packages/web/tests/session-picker.test.tsx`（:259 PermissionModal 视觉替身改用）

**Interfaces:**
- Produces: DOM——chatColumn 内 `.permission-card[role="dialog"][aria-label="permission ask"]`，内容结构与今日 modal-card 相同（warning/sidecar/h3/提示行/btnrow 或 reason 输入态）；无 `.scrim`、无 `.modal-card`。

**Steps:**
- [ ] 1. RED：先改测试到新 DOM——
  - ui-review-r2 I3：`.modal-card` → `.permission-card`；断言保持「Enter → DENY、零 allow op、焦点在容器非按钮」。
  - components.test.tsx 权限用例：textContent 断言不变（文案未动）；如有 `.modal-card`/`.scrim` 选择器一并迁移；**新增**断言：ask 挂起时 `.scrim` 不存在、`.permission-card` 在 `.chat` 列内（如 `h.container.querySelector(".chat ~ .permission-card")` 或按实际 DOM 结构的祖先/兄弟断言）。
  - session-picker :259：PermissionModal 替身改为仍是 modal 的组件（读该测试确认其断言的视觉类，等价迁移）。
  - 跑一遍确认 FAIL（组件还没改）。
- [ ] 2. GREEN：组件呈现层改造 + 挂载点移动；语义代码逐字保留。
- [ ] 3. styles.css：`.permission-card`（主题 token、无渐变、`prefers-reduced-motion` 若加进入动画则尊重既有全局块）；确认 AgentRootCard 视觉同族（边框/内边距/圆角一致）。
- [ ] 4. 聚焦测试（components + ui-review-r2 + session-picker + simple-mode + settings-page）绿 + `tsc --noEmit` → 提交 `feat(web): permission ask as an inline conversation card (no scrim)`。

---

## 版本与交付（controller）

- bump **0.2.7**（9 manifests + cli version.ts + desktop Cargo/tauri；先 build 后 pack，cli filter 名 `wudao-harness`）→ desktop:build + smoke + 4 tarball → 快评 → 交付。
