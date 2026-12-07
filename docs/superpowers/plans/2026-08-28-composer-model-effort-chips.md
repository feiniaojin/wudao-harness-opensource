# Composer Model/Effort Chips 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 输入框下方常驻模型 + 推理强度两个 chip，任意时刻（含运行中）可切，简洁/高级两模式覆盖。

**Architecture:** 纯 UI 暴露——模型 chip 打开现有 ModelPicker 弹窗（`/model` `/provider` 链零改动）；强度 chip 是新 EffortSelector（ShieldSelector 式上拉菜单）提交 `/effort`。5 个可选 prop 穿三层（App→SimpleMode→SimpleComposer→InputBox / App→InputBox）。

**Tech Stack:** React 19 + vitest jsdom（`@vitest-environment jsdom` + createRoot/act 惯用法）、既有 `.pop/.menu/.mi/.chip` CSS 族。

**Spec:** `docs/superpowers/specs/2026-08-28-composer-model-effort-chips-design.md`（本计划的唯一需求源；全局约束 = spec §3 语义 + §4 无 hex CSS 门 + §6 非目标）。

**Global Constraints:**
- 回执文案逐字：`effort → ${level} — 下一轮生效`（ProviderTab:394 同款）。
- busy 不禁用；只 `disabled={!connected}`。
- `modelLabel == null` 不渲染模型 chip；`efforts` 空不渲染强度 chip。
- CSS 新增无任何 `#` 字符（shell-visual hex 门连注释都拦）。
- 旧 InputBox 测试零改动（新 props 全可选）。
- 不动 StatusBar / ModelPicker 本体 / ProviderTab / TUI。

---

### Task 1: IconBolt + EffortSelector 组件（TDD）

**Files:**
- Modify: `packages/web/src/components/icons.tsx`（加 IconBolt）
- Create: `packages/web/src/components/EffortSelector.tsx`
- Test: `packages/web/tests/effort-selector.test.tsx`

**Interfaces:**
- Produces: `IconBolt(props: { size?: number; className?: string }): React.JSX.Element`；`EffortSelector({ efforts, current, disabled?, onPick }): React.JSX.Element`（DOM 结构照抄 ShieldSelector：`.pop > .chip + .menu > .mi`）。

- [ ] **Step 1: 写失败测试** `tests/effort-selector.test.tsx`（@vitest-environment jsdom；mount 惯用法照抄 tests/ui-review-r3.test.tsx:23-58）：

```tsx
// 4 例：文案、开菜单+选中行、点行提交并关闭、Esc/外点关闭。
// chip = .pop 下第一个 button；菜单 = .menu role="menu"；行 = .mi。
// 断言点行后 onPick 恰一次 + .menu 不在文档；Esc 后焦点回 chip（chip === document.activeElement）；
// 外点 = document.dispatchEvent(new PointerEvent("pointerdown")) 在 pop 外元素上 → 菜单关且焦点不抢回。
```

（实际代码在实现时按 ui-review-r3 惯用法展开——vi.fn() 断言 + createRoot mount/unmount helper。）

- [ ] **Step 2: 跑测试确认 RED**：`pnpm exec vitest run tests/effort-selector.test.tsx` → 模块不存在的失败。
- [ ] **Step 3: 实现** icons.tsx 加 IconBolt（zap path，见 spec §2.5）；EffortSelector.tsx 全文（ShieldSelector 骨架去掉 confirm 门，props 换 efforts/current/onPick；chip 内 IconBolt + `{current ?? "强度"}` + caret ▾；`current` 非空加 `.sel`）。
- [ ] **Step 4: 跑测试确认 GREEN**。
- [ ] **Step 5: Commit** `git add packages/web/src/components/icons.tsx packages/web/src/components/EffortSelector.tsx packages/web/tests/effort-selector.test.tsx` → `feat(web): EffortSelector 组件 + IconBolt（输入框强度切换菜单）`。

### Task 2: InputBox 渲染两 chip（TDD）

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`（:553 `.composer-tools` ShieldSelector 后插两 chip + 5 个可选 props）
- Test: `packages/web/tests/composer-chips.test.tsx`

**Interfaces:**
- Consumes: Task 1 的 EffortSelector。
- Produces: InputBox 新 props `{ modelLabel?: string | null; onPickModel?: () => void; effort?: string | null; efforts?: readonly string[]; onPickEffort?: (level: string) => void }`。

- [ ] **Step 1: 写失败测试** `tests/composer-chips.test.tsx`：挂最小 props 的 InputBox（照抄既有 InputBox 测试的 fixture；commands=[] 等必填项）——
  1. `modelLabel="deepseek-v3.2"` → 存在 `.chip.model` 且点击触发 `onPickModel`；`modelLabel={null}` → 不存在。
  2. `efforts={[]}` → 不存在强度 chip；`efforts={["off","high"]}` → 存在；`busy={true}` + `connected={true}` → 两 chip 都 `disabled === false`。
  3. 强度 chip 的菜单点行 → `onPickEffort("high")`（复用 Task 1 组件语义的集成断言）。
- [ ] **Step 2: RED**（chip 不存在断言失败）。
- [ ] **Step 3: 实现**：destructure 新 props；ShieldSelector（InputBox.tsx:590）后插：
  - 模型 chip：`{modelLabel != null ? (<button type="button" className="chip model" onClick={() => onPickModel?.()} disabled={!connected} title="切换模型" aria-label="切换模型">{modelLabel}</button>) : null}`
  - 强度 chip：`{efforts != null && efforts.length > 0 ? (<EffortSelector efforts={efforts} current={effort ?? null} disabled={!connected} onPick={(l) => onPickEffort?.(l)} />) : null}`
  - `import { EffortSelector } from "./EffortSelector.js";`
- [ ] **Step 4: GREEN + 回归**：`pnpm exec vitest run tests/composer-chips.test.tsx tests/effort-selector.test.tsx` + 既有 InputBox 套件（`grep -l "InputBox" tests/*.tsx` 跑一遍）。
- [ ] **Step 5: Commit** `feat(web): InputBox 模型/强度 chips（可选 props，busy 可切）`。

### Task 3: 三层装配 + CSS + 收尾验证

**Files:**
- Modify: `packages/web/src/components/App.tsx`（高级线 InputBox + 简洁线 SimpleMode 传参 + onPickEffort submit/notify）
- Modify: `packages/web/src/components/SimpleMode.tsx`、`packages/web/src/components/SimpleComposer.tsx`（5 prop 透传）
- Modify: `packages/web/src/styles.css`（`.chip.model` 省略，无 hex）
- Test: 既有套件回归（装配是机械穿层，tsc 静态保证 + 全 web 套件兜底）

**Interfaces:**
- Consumes: Task 2 的 InputBox props。

- [ ] **Step 1: App 高级线**（App.tsx 渲染 InputBox 处）：接 5 prop（取值见 spec §2.6；`onPickEffort` 回执逐字 `effort → ${level} — 下一轮生效`，失败 `⚠️ /effort failed: ${msg}`）。
- [ ] **Step 2: 简洁线穿层**：SimpleMode.tsx props 增 5 个（App→SimpleMode 处传值同上）；SimpleComposer.tsx 透传给 InputBox（onShield 同款）。
- [ ] **Step 3: CSS**：`.chip.model` max-width 12rem + 省略（先看 .chip 是否已有 ellipsis，有则只加 max-width）。检查 styles.css 无新增 hex。
- [ ] **Step 4: 验证**：`pnpm exec vitest run tests/composer-chips.test.tsx tests/effort-selector.test.tsx` + `grep -cl "InputBox\|SimpleComposer\|SimpleMode" tests/*.tsx` 相关套件 + `pnpm exec tsc --noEmit`。全绿后跑 web 全量（60 文件）。
- [ ] **Step 5: Commit + push** `feat(web): 输入框下方模型/推理强度切换 chips（双模式覆盖，下一轮生效）`。
