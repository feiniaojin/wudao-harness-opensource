# 输入框下方的模型/推理强度切换器（composer chips）设计

**日期**: 2026-08-28（深夜弧；用户就寝前授权自动完成，免问）
**来源**: 用户需求「推理强度、模型切换，也需要在消息输入框下方提供，可以任意切换推理强度和模型」。交互形态经提问裁定 = **模型弹窗 + 强度小菜单**（Option A：模型 chip 打开现有 ModelPicker 弹窗，强度 chip 开 ShieldSelector 式上拉小菜单）。

## 1. 目标

- 输入框正下方（`.composer-tools` 条）常驻两个 chip：**模型 chip** + **推理强度 chip**，任意时刻可切（含任务运行中）。
- **简洁/高级两模式同时获得**：SimpleComposer 复用 InputBox，单点插入双模式覆盖；简洁模式由此**首次**获得模型切换入口（此前两头皆无）。
- **纯 UI 暴露**：全部走既有机器（`/model`、`/provider`、`/effort` 提交链 + ModelPicker 弹窗），零后端改动。

## 2. 组件与落点

### 2.1 插入点

`InputBox.tsx` 的 `.composer-tools`（:553 起），ShieldSelector 之后、busy interrupt 按钮之前。顺序：🛡 → **模型 chip** → **强度 chip**。

### 2.2 模型 chip（内联，不建新文件）

- `<button type="button" className="chip model">`，文案 = `modelLabel`（App 传 `status.model.label`），`title="切换模型"`，`aria-label="切换模型"`。
- 点击 → `onPickModel?.()`（App 端 = `setModelPicker(true)`，打开**现有 ModelPicker 弹窗**——键盘导航 / 跨供应商 `/provider` / Ctrl+S 存默认全复用，零新模型菜单代码）。
- `modelLabel == null` → 不渲染（与状态栏模型段的同款可选性）。
- `disabled={!connected}`；busy **不**禁用（下一轮生效语义，同 ShieldSelector）。
- 长标签省略：`.chip.model { max-width: 12rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }`（新增的唯一 CSS）。

### 2.3 强度 chip（新组件 `EffortSelector.tsx`）

- **逐行照抄 ShieldSelector 的 dropdown 机制**：`.pop` 容器（onKeyDown Esc）+ chip（`aria-haspopup="menu"` / `aria-expanded` + ▾ caret）+ `.menu role="menu"` + `.mi` 行（`menuitemradio` + `aria-checked`，当前档 `.on`）；外点 pointerdown 关闭（`refocus:false`）；Esc 关闭回焦 chip；每次重开复位（无 confirm 门——推理档无风险语义，不需要 ShieldSelector 的两段确认）。
- Props：`{ efforts: readonly string[]; current: string | null; disabled?: boolean; onPick: (level: string) => void }`。
- chip 文案：`<IconBolt size={14} />` + `current ?? "强度"`；`current` 非空时加 `.sel`（ShieldSelector 的「非默认即选中」视觉）。
- 菜单行：`efforts` 全列；点击 → `onPick(level)` + `close()`。
- `efforts.length === 0` → 整个不渲染（InputBox 守卫：`efforts != null && efforts.length > 0` 才挂 EffortSelector）。

### 2.4 InputBox 新 props（全可选，旧测试零破坏）

```ts
readonly modelLabel?: string | null;
readonly onPickModel?: () => void;
readonly effort?: string | null;                 // settings.current.effort
readonly efforts?: readonly string[];            // settings.efforts
readonly onPickEffort?: (level: string) => void;
```

### 2.5 icons.tsx 增 `IconBolt`

lucide zap 路径（`M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"`），同模块 stroke 风格（`base(props)` + 单 path）。**无 emoji**（0.3.15 用户设计裁定）。

### 2.6 装配链（onShield 先例：显式 prop 穿层）

三条线全部接上 5 个新 prop：

1. **高级模式**：App 直接渲染 InputBox 处。
2. **简洁模式**：App → `SimpleMode` → `SimpleComposer` → InputBox（SimpleMode/SimpleComposer 增同名透传 props，与 onShield 同款穿法）。

App 端取值：

- `modelLabel={status?.model?.label ?? null}`
- `onPickModel={status?.model != null ? () => setModelPicker(true) : undefined}`
- `effort={settings?.current.effort ?? null}`（App 内 settings 快照既有变量）
- `efforts={settings?.efforts ?? []}`
- `onPickEffort={(level) => void client.submit(`/effort ${level}`).then(() => notify(`effort → ${level} — 下一轮生效`)).catch((e) => notify(`⚠️ /effort failed: ${…}`))}` —— 回执与 ProviderTab:394 逐字一致。

## 3. 语义

- 均**会话内、下一轮生效**（既有 `/model` `/effort` 语义），运行中可切（不 disable busy；只 `disabled={!connected}`，因为要提交）。
- chip **不做持久化 UI**（YAGNI）：默认档仍在设置页 + ModelPicker Ctrl+S。
- StatusBar 模型段、ModelPicker 弹窗本体、ProviderTab、TUI 一律不动。

## 4. 样式

- EffortSelector 复用 `.pop` / `.menu` / `.mi` / `.chip` 既有类（ShieldSelector 同款视觉，菜单上开方向由既有 `.pop .menu` 定位规则吃到）。
- 新增 CSS 仅 `.chip.model` 省略一条（token 化、**无 hex**，CSS 门禁照过；若 `.chip` 已有 ellipsis 基建则只加 max-width）。

## 5. 测试（`@vitest-environment jsdom` + createRoot/act mount 惯用法）

新 `tests/effort-selector.test.tsx`：

1. chip 文案 = 当前档（current 非空 / null → "强度"）。
2. 点击 chip 开菜单；行数 = efforts 数；当前行 `.on` + `aria-checked="true"`。
3. 点行 → `onPick(level)` 恰一次且菜单关闭。
4. Esc 关菜单并回焦 chip；外点 pointerdown 关闭（refocus:false 语义——焦点不被抢回）。

新 `tests/composer-chips.test.tsx`（InputBox 层，用最小 props 挂载）：

5. `modelLabel` 传值 → 渲染 `.chip.model`，点击 → `onPickModel` 被调；`modelLabel=null` → 不渲染。
6. `efforts=[]` → 强度 chip 不渲染；`efforts=["off","high"]` → 渲染；`busy=true` 时两 chip 均**不** disabled（`!connected` 才 disable）。
7. 既有 InputBox 相关测试全绿（props 全可选，旧用例零改动）。

App 装配正确性：tsc strict + 既有 App 级测试兜底；InputBox 层断言回调链已覆盖语义。**不做 App 全树 jsdom mock**（裁定：成本 > 收益，装配是纯机械穿层，tsc 可静态保证）。

## 6. 非目标

不动 StatusBar / ModelPicker 本体 / ProviderTab / TUI；不做逐消息强度；不做 chip 持久化；不做供应商管理；简洁模式其余面板不动。
