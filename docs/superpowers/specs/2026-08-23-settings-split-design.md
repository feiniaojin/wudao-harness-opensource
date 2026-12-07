# 设置页拆分设计（Settings Page Split）

- 日期：2026-08-23
- 状态：已批（方案 A 由用户选定；设计细节按 auto mode 自主锁定，用户已明示不再逐项审批）
- 范围：`packages/web` 的 SettingsPage 拆分；不改任何后端 op、不改设置存储

## 1. 背景与目标

`packages/web/src/components/SettingsPage.tsx`（525 行）现为 2-tab（"常规"|"插件"），"常规"下堆 5 个 section（供应商卡片、默认模型/推理档、权限档、外观、偏好）。用户需求：**供应商、权限、外观、偏好各自独立成 tab，与"插件"并列**。

## 2. 决策（已锁）

| 决策点 | 选择 | 理由 |
| --- | --- | --- |
| 拆分方式 | 每 tab 一个组件文件（PluginTab 模式推广，方案 A） | 文件小而专注；与已验证的 PluginTab 缝同构；行为可逐字节等价 |
| 默认模型/推理档归属 | 并入「供应商」tab（用户选定） | 模型 chips 就在供应商卡片里，hint 引用"上方模型名"；拆开即孤立 |
| tab 顺序 | 供应商 → 权限 → 外观 → 偏好 → 插件 | 按常用度；插件保持末位不变 |
| 默认激活 tab | `provider` | 原"常规"首屏主体就是供应商卡片 |
| tab id | `provider \| permissions \| appearance \| preferences \| plugins` | 沿用 `settings-tab-{id}` / `settings-panel-{id}` / `data-settings-tab` 约定 |
| settingsStatus 拉取 | 页级一次，`settings` 下传 | 保持现有行为；懒挂载下不重复拉取 |
| pending | 各 tab 局部 | 现状本就是 per-key 禁用，不跨 section 冻结，语义不变 |
| envKey hint | 从页级移入供应商 tab | Key 相关信息出现在其它 tab 属附带 |

## 3. 组件契约

```
SettingsPage（壳）: 原有 props 不变（client/status/onClose/onModeApplied/onAccentPicked）
  state: settings, loadError, receipts, tab
  打开时拉一次 settingsStatus；提供 notify(text) 与 refresh() 下传

ProviderTab({ client, settings, status, notify, refresh })
  内部: keyDrafts, testResults, pending
  内容: 供应商卡片矩阵（dot/状态/端点/模型 chips/默认徽标/keyrow/测试连接）
        + 默认模型/推理档（当前模型 hint、effort chips 点击 + Ctrl+S 设默认、已设默认 hint）
  cardModels 导出随迁至此；Wizard.tsx 导入路径更新

PermissionsTab({ client, notify, status })
  内容: ShieldSelector（值取 status?.mode 实时档）+ hint

AppearanceTab({ client, notify, onAccentPicked })
  内容: 主题/主色 pickers；apply-live → settingsSet 持久化 → 失败回滚；
        themePick/accentPick 渲染期派生（readTheme/readAccent）

PreferencesTab({ client, settings, notify, refresh, onModeApplied })
  内容: 记忆开关 + 默认界面 chips；ui.defaultMode 成功时回调 onModeApplied
```

## 4. 数据流

- 页面打开 → 一次 settingsStatus → settings 下传激活 tab
- 写操作各 tab 内直走 client → notify 进页级 receipts；需要刷新的调页级 refresh()
- onModeApplied / onAccentPicked 由页转传对应 tab
- status（DriverStatus）由页 props 下传（供应商/权限用）

## 5. 行为不变清单（验收基准）

懒挂载（仅激活 panel 挂载）、ARIA tabs 双向 wiring（id/aria-controls/aria-labelledby）、Esc 关闭、useFocusReturn、receipts 保留 5 条、key 输入成功即清、`cardModels` 导出、PluginTab 及其懒加载经济性。

仅三处变化：① tab 2→5，"常规"消失；② envKey hint 移入供应商 tab；③ 默认 tab = 供应商。

## 6. 测试策略

- `settings-tabpanel-a11y.test.tsx`：tabs 2→5；逐 tab 断言激活 panel 双向 wiring + 其余未挂载
- `settings-page.test.tsx`：section 断言改为先点对应 tab
- `ui-review-r3/r4/r5`、`wizard`、`plugin-tab`：实施时盘点逐个适配（定位方式可改，断言不删）
- 每个新组件配直接挂载的组件级测试（不经壳），使并行任务各自有独立测试环

## 7. 验收

- 全仓库测试绿（`pnpm -r --workspace-concurrency=1 build` + 各包 vitest，串行门禁）
- 5 tab 并列、懒挂载、ARIA 契约、行为不变清单逐项成立
