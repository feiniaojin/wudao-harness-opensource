# Settings Page Split Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 SettingsPage 的"常规"tab 拆成 供应商/权限/外观/偏好 四个独立 tab（每个一个组件文件），与"插件"并列，行为逐项等价。

**Architecture:** 方案 A（spec `docs/superpowers/specs/2026-08-23-settings-split-design.md`）：SettingsPage 退化为壳（5-tab 栏 + 页级 settings/receipts/refresh），各 section 提取为独立 tab 组件（PluginTab 模式推广）。T1/T2/T3 并行（各自 worktree、各自组件级测试），T4 壳重写 + 壳级测试适配（依赖 T1-T3）。

**Tech Stack:** React 19 + vitest(jsdom) + 既有 mock-ws harness（`tests/mock-ws.ts` 的 `fakeServer`/`authOk`）。

## Global Constraints

- 只改 `packages/web`（组件 + 测试）与 `Wizard.tsx` 的一行 import；不改任何后端 op、protocol、CSS 语义类（`.set-nav`/`.sb-i`/`.set-body`/`.set-sec`/`.ctl`/`.chip.pick` 全部沿用）。
- **搬移而非重写**：从 SettingsPage.tsx 搬出的 JSX/文案/注释保持逐字节等价（`e.message` 文案、title 提示、hint 文字都不动）；仅状态来源改为 props、`setPending` 等改为组件内部。
- 行为不变清单（spec §5）为验收基准：懒挂载（仅激活 panel 挂载）、ARIA 双向 wiring、Esc、useFocusReturn、receipts 保留 5 条（`[...rows.slice(-4), text]`）、key 输入成功即清、`cardModels` 导出。
- tab id：`provider | permissions | appearance | preferences | plugins`；id 约定 `settings-tab-{id}` / `settings-panel-{id}` / `data-settings-tab="{id}"`；默认激活 `provider`；顺序 供应商→权限→外观→偏好→插件。
- 测试纪律：现有断言不删，只改定位方式（经壳的测试先点 tab）；新组件测试直接挂载组件（不经壳）。
- git：按文件名 stage（禁 `git add -A`）；一律 `git -C <绝对路径>`；每 task 独立 commit。
- 门禁：`pnpm --filter @wudao-org/web exec vitest run`（task 级）；合并/终门 `pnpm -r --workspace-concurrency=1 build` + 全仓测试（串行）。
- 参考项目（工作区其余目录）只读。

---

### Task 1: ProviderTab 组件（供应商卡片 + 默认模型/推理档）

**Files:**
- Create: `packages/web/src/components/ProviderTab.tsx`
- Create: `packages/web/tests/provider-tab.test.tsx`
- Modify: `packages/web/src/components/Wizard.tsx`（`cardModels` 的 import 路径 `./SettingsPage.js` → `./ProviderTab.js`，仅此一处）

**Interfaces:**
- Produces（T4 壳消费）：`export function ProviderTab({ client, settings, status, notify, refresh }: { client: WudaoClient; settings: SettingsStatus | null; status: DriverStatus | null; notify: (text: string) => void; refresh: () => void }): React.JSX.Element`
- Produces（Wizard 消费，签名不变）：`export function cardModels(card: ProviderCard, status: DriverStatus | null): readonly string[]`
- Consumes: `../protocol.js` 的 `WudaoClient`/`SettingsStatus`/`DriverStatus`/`ProviderCard`/`TestConnectionResult`、`isSwitchableModel`/`modelPickCommand`、`./ShieldSelector.js` 不需要。

**搬移清单（源 = 当前 main 的 SettingsPage.tsx，按名字定位，内容逐字节等价）：**
1. `cardModels`（含其 doc 注释，注释里 "Exported for the M63 §C wizard's model step" 保留）
2. `DOT_TEXT`、`KEY_SOURCE_TEXT` 两个常量
3. 组件内 state：`const [keyDrafts, setKeyDrafts] = useState<Record<string,string>>({})`、`testResults`、`pending`（局部化，逻辑不变）
4. 回调：`saveKey`、`testConnection`、`submitCommand`（三者内部 `client`/`notify`/`refresh` 来源改为 props；`saveKey` 成功后的 `refresh()` 调用保留）
5. Ctrl+S 设默认：`setPref` 的局部版（仅 `model.defaultEffort` 用途）——`settingsSet → notify(receipt) → refresh()`，**无** onModeApplied 分支；`effort-row` 的 onKeyDown、effort chips、两条 hint 原样搬
6. `currentProvider`/`currentModel`/`currentEffort` 派生（L5 注释保留；`status?.model?.provider ?? settings?.current.provider` 等）
7. 两个 section 的 JSX：「供应商」section 全部（provider-cards 矩阵、keyrow、测试结果、凭据文件 hint）+「默认模型 / 推理档」section 全部；外层 `<div className="settings-section set-sec">` 与 `h3.set-title` 保留
8. **envKey hint 移入**（spec 决策）：`{settings?.envKey === true ? <div className="hint">{"检测到环境变量 Key(WUDAO_API_KEY)……"}</div> : null}` 渲染在本组件顶部（section 之前），文案逐字节等价

**文件头注释**：模块级 doc 注释说明这是设置页「供应商」tab（卡片矩阵 + 默认模型/推理档，含 envKey hint 从页级移入的决策引用 spec §2）。

- [ ] **Step 1: 写组件测试**（红）：`tests/provider-tab.test.tsx`，jsdom + mock-ws harness（抄 `settings-tabpanel-a11y.test.tsx` 的 `mount`/`mountedPage` 骨架，STATUS 用它的四供应商版可简化为 2 张卡）。断言：
  ```tsx
  // ① 渲染：卡片 dot 文案（"可用"/"缺 Key"）、模型 chips 数量（cardModels 合并 choices+default）、
  //    默认徽标落在 status.model 的 provider（L5）；② envKey=true 时顶部出现"检测到环境变量 Key"
  // ③ key 流：input 填值 → 保存 → client 发出 settingsSaveKey op（server.clientFrames 断言）→ 回 result 后 input 清空
  // ④ effort chip 点击 → submit op "/effort high"；⑤ Ctrl+S 焦点在 chip 上 → settingsSet op "model.defaultEffort"
  ```
  组件直接挂载：`<ProviderTab client={client} settings={STATUS} status={null} notify={spy} refresh={() => {}} />`（notify 用 `vi.fn()` 收断言 receipt）。
- [ ] **Step 2: 跑红**：`pnpm --filter @wudao-org/web exec vitest run tests/provider-tab.test.tsx` → FAIL（模块不存在）
- [ ] **Step 3: 实现 ProviderTab.tsx**（按搬移清单）
- [ ] **Step 4: Wizard.tsx import 路径更新**；跑绿：provider-tab.test.tsx PASS + `tests/wizard.test.tsx` PASS
- [ ] **Step 5: 全 web 测试**（SettingsPage 此刻未动，应全绿）：`pnpm --filter @wudao-org/web exec vitest run` → PASS
- [ ] **Step 6: Commit**（文件名 stage：ProviderTab.tsx、provider-tab.test.tsx、Wizard.tsx）`feat(web): extract ProviderTab (provider cards + default model/effort)`

---

### Task 2: PermissionsTab + AppearanceTab 组件

**Files:**
- Create: `packages/web/src/components/PermissionsTab.tsx`
- Create: `packages/web/src/components/AppearanceTab.tsx`
- Create: `packages/web/tests/permissions-appearance-tabs.test.tsx`

**Interfaces:**
- Produces（T4 消费）：
  - `export function PermissionsTab({ client, notify, status }: { client: WudaoClient; notify: (text: string) => void; status: DriverStatus | null }): React.JSX.Element`
  - `export function AppearanceTab({ client, notify, onAccentPicked }: { client: WudaoClient; notify: (text: string) => void; onAccentPicked?: () => void }): React.JSX.Element`

**搬移清单：**
- PermissionsTab：「权限档」section 整块 —— `<ShieldSelector value={shieldValueOf(status?.mode ?? "default")} onChange={onShield} />` + hint「立即生效(运行时权限档)；read-only 档仍由主界面 shift+tab 切换」；`onShield` 回调（`client.setMode(mode).then(() => notify(\`权限档 → ${mode}\`)).catch(...)`）局部化。
- AppearanceTab：「外观」section 整块 —— 主题行 + 主色行 + hint；`pickTheme`/`pickAccent`（apply→settingsSet→notify，失败 `applyX(prev)` 回滚）局部化；`pending` 局部 state（`set:ui.theme`/`set:ui.accent` 两个 key）；`themePick`/`accentPick` 渲染期派生（`readTheme()`/`readAccent()`，M64-visual §5 注释保留）；`onAccentPicked?.()` 调用点保留（ui-review-r4 I2 注释保留）；`data-appearance-theme`/`data-appearance-accent` 属性保留。
- 两个组件的 section 外壳（`settings-section set-sec` + `h3.set-title`）保留；模块级 doc 注释按 PluginTab 风格写。

- [ ] **Step 1: 写组件测试**（红）：直接挂载（PermissionsTab 传 `status={null}` → 默认档高亮；点击目标档 → `client.setMode` op + notify receipt「权限档 → auto」）。AppearanceTab：`data-appearance-theme="light"` 点击 → documentElement 主题切换 + `settingsSet("ui.theme","light")` op + onAccentPicked 不触发；`data-appearance-accent="blue"` 点击 → `settingsSet("ui.accent","blue")` + `onAccentPicked` spy 触发；settingsSet 回 error result → applyX 回滚（readTheme 复原）。
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现两个组件**
- [ ] **Step 4: 跑绿**（新测试 + 全 web 测试，SettingsPage 未动应全绿）
- [ ] **Step 5: Commit**（三个新文件按名 stage）`feat(web): extract PermissionsTab + AppearanceTab`

---

### Task 3: PreferencesTab 组件

**Files:**
- Create: `packages/web/src/components/PreferencesTab.tsx`
- Create: `packages/web/tests/preferences-tab.test.tsx`

**Interfaces:**
- Produces（T4 消费）：`export function PreferencesTab({ client, settings, notify, refresh, onModeApplied }: { client: WudaoClient; settings: SettingsStatus | null; notify: (text: string) => void; refresh: () => void; onModeApplied?: (mode: "simple" | "buddy" | "advanced") => void }): React.JSX.Element`

**搬移清单：**
- 「偏好」section 整块：`MODE_LABELS` 常量（含 M78-buddy §4 注释）；记忆 checkbox（`memoryEnabled`，receipt「记忆已开启/关闭 —— 下会话生效」）；默认界面 chips（`data-default-mode` 属性、null→advanced 高亮的 M63 §D 注释）；末尾 hint。
- `setPref` 局部化（**含** onModeApplied 分支：`key === "ui.defaultMode" && value ∈ {simple,buddy,advanced}` → `onModeApplied?.(value)`；ui-review-r2 I8 注释保留）；`pending` 局部 state；成功后 `refresh()` 保留。

- [ ] **Step 1: 写组件测试**（红）：直接挂载 `settings={STATUS}`（memoryEnabled:true, uiDefaultMode:null）→ 高级 chip 高亮；点记忆 checkbox → `settingsSet("memoryEnabled", false)` op + notify；点「简洁模式」→ `settingsSet("ui.defaultMode","simple")` + `onModeApplied` spy 收到 `"simple"`。
- [ ] **Step 2: 跑红** → FAIL
- [ ] **Step 3: 实现**
- [ ] **Step 4: 跑绿**（新测试 + 全 web）
- [ ] **Step 5: Commit**（两文件按名 stage）`feat(web): extract PreferencesTab`

---

### Task 4: SettingsPage 壳重写（5-tab）+ 壳级测试适配

**依赖：T1、T2、T3 全部合并后执行。**

**Files:**
- Modify: `packages/web/src/components/SettingsPage.tsx`（525 行 → 壳，~180 行）
- Modify: `packages/web/tests/settings-tabpanel-a11y.test.tsx`
- Modify: `packages/web/tests/settings-page.test.tsx`
- Modify（按盘点结果，只改定位路由）：`packages/web/tests/ui-review-r3.test.tsx`（I5 key input aria-label —— 默认 tab 即供应商，预计无需改）、`ui-review-r5.test.tsx`（I2 无重启文案 —— 同前）、其余盘点后不动则不改
- Modify（如需）: `packages/web/src/styles.css`（仅当 5 个 tab 在 `.set-nav` 中溢出/挤压时加最小样式；不改既有语义类）

**壳的最终形态（新代码，其余为保留块）：**

```tsx
type SettingsTabId = "provider" | "permissions" | "appearance" | "preferences" | "plugins";

const SETTINGS_TABS: readonly { readonly id: SettingsTabId; readonly label: string }[] = [
  { id: "provider", label: "供应商" },
  { id: "permissions", label: "权限" },
  { id: "appearance", label: "外观" },
  { id: "preferences", label: "偏好" },
  { id: "plugins", label: "插件" },
];

// 组件内：
const [tab, setTab] = useState<SettingsTabId>("provider");
// 保留：settings/loadError/receipts/notify/refresh/pageRef/useFocusReturn/Esc/主题派生删除（移入 AppearanceTab）
// pageNotices = receipts 区 + loadError 行（envKey hint 已移入 ProviderTab）

// tab 栏（替换现有两按钮块）：
<div className="settings-tabs" role="tablist" aria-label="设置分区">
  {SETTINGS_TABS.map((t) => (
    <button key={t.id} type="button" role="tab" id={`settings-tab-${t.id}`} aria-controls={`settings-panel-${t.id}`} aria-selected={tab === t.id} data-settings-tab={t.id} className={`sb-i${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
      {t.label}
    </button>
  ))}
</div>

// panels（懒挂载，仅激活者渲染；每个都先 {pageNotices}）：
{tab === "provider" ? (
  <div role="tabpanel" id="settings-panel-provider" aria-labelledby="settings-tab-provider" className="set-body">
    {pageNotices}
    <ProviderTab client={client} settings={settings} status={status} notify={notify} refresh={refresh} />
  </div>
) : null}
// permissions / appearance / preferences 同构（props 按 T1-T3 契约）；
// plugins 分支保留现状：<PluginTab client={client} notify={notify} />
```

**删除**（已移入组件）：供应商/模型档/权限/外观/偏好五个 section 的 JSX 与回调、`keyDrafts`/`testResults`、`MODE_LABELS`/`DOT_TEXT`/`KEY_SOURCE_TEXT`、`cardModels`（转 ProviderTab）、theme/accent 派生与 pickers、模块头注释改为壳的说明（懒挂载/页级状态契约 + spec 引用）。**保留**：`onModeApplied`/`onAccentPicked` props 并转传对应 tab。

- [ ] **Step 1: 更新 a11y 测试**（先红）：`expectWiring` 的 `tabs.length` 2→5；既有两用例改写为：默认 `provider` 激活（其余 4 panel 未挂载）；逐一切到 permissions/appearance/preferences（断言激活 panel 双向 wiring + 非激活不挂载）；切 `plugins` 用例保留（pluginList/pluginMarketList 应答后断言）。
- [ ] **Step 2: 更新 settings-page.test.tsx**：经壳访问非供应商 section 的用例（shield setMode、memory/默认界面、外观相关的 T12 断言）在挂载后先 `click` 对应 `data-settings-tab`；供应商/模型档用例走默认 tab 不加步；T12「右列 stacks .set-sec」按 tab 分别断言。断言文案/数量不删。
- [ ] **Step 3: 重写壳**，跑 web 全测试 → PASS（含 ui-review-r3/r5、wizard、plugin-tab、tabs、shell-visual 等全部）
- [ ] **Step 4: 视觉核查**：`.set-nav` 5 tab + 返回按钮的布局（styles.css 里 `.set-nav` 的 flex/高度），溢出则加最小修复；`pnpm --filter @wudao-org/web exec vitest run` 复绿
- [ ] **Step 5: 终门**：`(pnpm -r --workspace-concurrency=1 build && pnpm -r --workspace-concurrency=1 test) > /tmp/settings-split-gate.log 2>&1; echo GATE_EXIT:$?` → 0
- [ ] **Step 6: Commit**（按名 stage 全部改动文件）`feat(web): settings page split — 5 tabs (供应商/权限/外观/偏好/插件)`

---

## 完成后

- fable 终审整分支 → 一轮修复 → 本地合并回 main（auto mode 先例）→ 全仓门禁 → 清理 worktree/分支
- README 未提及设置页 tab 结构，不改动（终审确认）
