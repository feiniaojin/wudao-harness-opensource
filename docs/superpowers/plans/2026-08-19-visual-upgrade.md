# 视觉升级实施计划 — DSH 令牌 · 暗色默认 + 绿主色

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 两模式(简洁/高级)全面令牌化改造,消灭常驻铬——权限收进输入卡芯片、发送变 34px 圆形弱化钮、暗色+绿主色默认、红仅点缀。

**Architecture:** 新 `tokens.css` 为单一真源(:root 暗色默认 + [data-theme="light"] 覆写);`theme.ts` 的 T 映射从 `--t-*` 改指新令牌;组件 CSS 全量迁移;InputBox 重构为胶囊卡+工具行;SimpleComposer 去 shield-row;settings 扩 `ui.theme`。

**Tech Stack:** React 19 + 手写 CSS(无样式库)、vitest+jsdom。

**视觉真源:** `.superpowers/brainstorm/mockup-visual-upgrade-v2.html`(令牌值以此为准,已在 spec §1 固化)。

## Global Constraints

- 令牌值一律用 spec §1 表格值,不新造 hex;红(--danger)只用于:错误活动卡/diff 删除行/需确认徽标/拒绝路径。
- 出厂默认:**暗色主题 + 绿主色**(#0E9F6E 两主题同值;黑/蓝为设置可选项,暗色下墨黑=浅墨 #E8E8E4)。
- 不动:WS 协议、driver 逻辑、组件数据流;TUI 端不套此令牌。
- 测试纪律:**选择器/类名断言随结构更新,数据流断言不变**;每任务绿后再下一任务。
- 提交纪律:显式路径 git add,禁 `git add -A`。

---

### Task 1: tokens.css 双主题令牌 + --t-* 一次性迁移 + theme.ts 重指

**Files:**
- Create: `packages/web/src/tokens.css`
- Modify: `packages/web/src/styles.css`(:root 块 + 186 处 --t-* 引用)
- Modify: `packages/web/src/main.tsx`(import tokens.css;根节点 data-theme 默认 dark)
- Modify: `packages/web/src/theme.ts`(T 的值改指新令牌名)

**Interfaces:**
- Produces: CSS 变量集 `--bg/--surface/--surface-2/--text-1/--text-2/--text-3/--line/--line-2/--accent/--accent-ink/--accent-weak/--ok/--warn/--danger/--radius-card/--radius-pill/--radius-chip/--shadow-1/--shadow-2/--content-max`;`[data-theme="light"]` 覆写;`documentElement.dataset.theme` 为运行时开关;`theme.ts` 导出 `applyTheme(t:"light"|"dark")` 与 `readTheme(): "light"|"dark"`(absent→"dark")。

- [ ] **Step 1: 写 tokens.css**(完整令牌,值抄 spec §1;含两主题)

```css
/* packages/web/src/tokens.css — M64-visual §1. 暗色默认;light 覆写。
   红色律:--danger 只用于错误卡/diff 删除/需确认徽标/拒绝。 */
:root, [data-theme="dark"] {
  --bg: #171716; --surface: #202020; --surface-2: #2A2A28;
  --text-1: #EAEAE6; --text-2: #A6A6A0; --text-3: #70706A;
  --line: #2E2E2C; --line-2: #3A3A37;
  --accent: #0E9F6E; --accent-ink: #FFFFFF; --accent-weak: #0E9F6E1A;
  --ok: #4ADE80; --warn: #FBBF24; --danger: #F87171;
  --radius-card: 12px; --radius-pill: 22px; --radius-chip: 8px;
  --shadow-1: 0 1px 2px rgba(0,0,0,.3);
  --shadow-2: 0 6px 20px rgba(0,0,0,.45);
  --content-max: 720px;
}
[data-theme="light"] {
  --bg: #F7F7F5; --surface: #FFFFFF; --surface-2: #F1F1EF;
  --text-1: #1A1A18; --text-2: #52524E; --text-3: #8A8A84;
  --line: #E6E6E2; --line-2: #D9D9D4;
  --ok: #15803D; --warn: #92600A; --danger: #DC2626;
  --shadow-1: 0 1px 2px rgba(0,0,0,.05);
  --shadow-2: 0 4px 16px rgba(0,0,0,.09);
}
[data-accent="black"][data-theme="dark"]  { --accent: #E8E8E4; --accent-ink: #171716; --accent-weak: #E8E8E41A; }
[data-accent="black"][data-theme="light"] { --accent: #111111; --accent-ink: #FFFFFF; --accent-weak: #11111114; }
[data-accent="blue"]  { --accent: #2F54EB; --accent-ink: #FFFFFF; --accent-weak: #2F54EB1A; }
[data-accent="green"] { --accent: #0E9F6E; --accent-ink: #FFFFFF; --accent-weak: #0E9F6E1A; }
```

- [ ] **Step 2: styles.css 迁移**——删旧 :root 的 --t-* 定义;全文件 --t-line→--line、--t-text/--t-dim→--text-2、--t-accent→--accent、--t-err→--danger、--t-ok→--ok、--t-warn→--warn、--t-board→--accent(逐类映射,不留别名);main.tsx 顶部 `import "./tokens.css"`。
- [ ] **Step 3: theme.ts 重指**——T 各值改 `var(--text-2)/var(--accent)/var(--ok)/var(--warn)/var(--danger)`;新增:

```ts
export type ThemeName = "light" | "dark";
export function readTheme(): ThemeName {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}
export function applyTheme(t: ThemeName): void {
  document.documentElement.dataset.theme = t;
}
```

- [ ] **Step 4: 测试**——新 `tests/tokens.test.ts`:断言 getComputedStyle(document.documentElement).getPropertyValue("--accent") 在默认(dark)="#0E9F6E"、切 light 后 --bg="#F7F7F5";theme.ts 单测 readTheme 默认 dark。跑 `pnpm --filter @wudao-org/web test` 修因类名/变量名迁移而红的测试(只改选择器与变量名,不改行为断言)。
- [ ] **Step 5: Commit** `feat(web): token system (dark-default + green accent, light override) + --t-* migration`

### Task 2: 输入区重构 — 胶囊卡/权限芯片/34px 圆形发送/批准卡

**Files:**
- Modify: `packages/web/src/components/InputBox.tsx`(容器改胶囊卡+工具行)
- Modify: `packages/web/src/components/SimpleComposer.tsx`(去 shield-row;权限芯片进工具行)
- Modify: `packages/web/src/components/ShieldSelector.tsx`(改弹菜单模式,26px 芯片触发)
- Modify: `packages/web/src/components/SimpleApprovalCard.tsx`(批准卡套新令牌)
- Modify: `packages/web/src/styles.css`(composer/chip/send/approval 样式段)

**Interfaces:**
- Consumes: Task 1 令牌。
- Produces: `ShieldSelector` 新 props 形态 `{value: ShieldMode; onChange(m): void; disabled?: boolean}`(内部自渲染触发芯片+菜单);InputBox 新增 props `{controlsPrefix?: ReactNode; controlsSuffix?: ReactNode}`(工具行左右插槽——SimpleComposer 用 controlsPrefix 放权限/排队芯片);`.composer/.composer .row/.chip/.chip.sel/.send/.send.dim/.pop/.approval` 类名集。

- [ ] **Step 1: 失败测试**——更新/新增 jsdom:①SimpleComposer 不再渲染 `.shield-row`;权限入口为 `.chip` 触发 `.pop .menu`(点击展开三档,危险档含"需确认"徽标文本);②InputBox 在空 draft 时 send 钮有 `.dim` 类,有字移除;③SimpleApprovalCard 渲染 `.approval` 卡(amber 条+理由+mono 命令块+拒绝/允许一次),按钮在滚动区外。
- [ ] **Step 2: 跑测确认红**
- [ ] **Step 3: 实现**——InputBox 外壳改 `.composer`(22px 胶囊、surface 底、shadow-2、max-width calc(var(--content-max) + 32px) 居中;textarea 自动增高);工具行 `.row`(左 controlsPrefix 右 controlsSuffix+ContextMeter+发送);发送钮 `.send`(34px 圆、accent 底、accent-ink 箭头、空 draft 加 `.dim` opacity .4);ShieldSelector 改芯片+受控弹菜单(菜单项三档,auto 档带红"需确认"徽标;Esc/外点关闭;Tab+Enter 键盘可达);SimpleComposer 删 shield-row,权限芯片经 controlsPrefix 挂入;SimpleApprovalCard 换 `.approval` 样式(warn 7% 底/warn 30% 边,色值用 color-mix 于 --warn)。
- [ ] **Step 4: 绿**——修全部输入区相关既有测试(选择器更新,行为断言不动:审批三路径/排队/steer)。
- [ ] **Step 5: Commit** `feat(web): pill composer w/ in-card toolbar (permission chip menu, 34px dimmed circular send, approval card)`

### Task 3: 会话流 — 气泡/活动卡/diff 红绿/错误卡/hero

**Files:**
- Modify: `packages/web/src/components/HistoryList.tsx`、`SimpleActivityCard.tsx`、`SimpleErrorCard.tsx`、`EmptyHero.tsx`、`DiffView.tsx`
- Modify: `packages/web/src/styles.css`(msg/act/hero/diff 段)

**Interfaces:**
- Consumes: Task 1 令牌(--danger 只在 diff 删除/错误)。
- Produces: 类名 `.msg-user .bub/.msg-ai .who/.act .head/.act .body/.act.err/.hero .logo/.hero .task`;DiffView 词级高亮删除行 `--danger`、增加行 `--ok`。

- [ ] **Step 1: 失败测试**——用户气泡 accent 底/accent-ink 字/16-16-4-16 圆角/右对齐;活动卡折叠单行(状态符+动词+mono 文件+▾)、展开 8 行上限卡内滚动(max-height 132px 级)、err 卡 --danger 边;DiffView 删除/增行色;EmptyHero 渲染 logo"悟"+三任务芯片且点击预填。
- [ ] **Step 2: 红 → 实现 → 绿**(样式+结构按 mockup §3;既有行为断言不动)
- [ ] **Step 3: Commit** `feat(web): conversation flow restyle (bubbles, activity cards, diff red/green, hero)`

### Task 4: 壳与高级模式 — 顶栏/双栏/状态线/Settings/Wizard 令牌化 + ui.theme 通道

**Files:**
- Modify: `packages/web/src/components/App.tsx`(顶栏:◐ 主题钮)、`StatusBar.tsx`、`SettingsPage.tsx`(主题+主色选择)、`Wizard.tsx`
- Modify: `packages/web/src/styles.css`(topbar/dual/toolpane/statusline 段)
- Modify: `packages/cli/src/driver/settings-ops.ts`(allowlist 扩 `ui.theme`;status payload 增 `uiTheme:"light"|"dark"|null`)+ 对应测试

**Interfaces:**
- Consumes: Task 1 的 applyTheme/readTheme;settingsSet 通道。
- Produces: settings 键 `ui.theme`(tri-state:absent=dark);settingsStatus.settings.uiTheme;App 启动读 uiTheme → applyTheme;◐ 钮即时切换并 settingsSet 持久;SettingsPage 新"外观"段(主题二选 + 主色三选芯片,写 `ui.theme`/`ui.accent`)。

- [ ] **Step 1: cli 失败测试**——settings-ops:settingsSet("ui.theme","dark"/"light") 允许;status 回读 uiTheme(null=未写);allowlist 拒 `ui.accent` 之外的未知键仍拒。
- [ ] **Step 2: 红 → 实现 allowlist/payload → 绿**
- [ ] **Step 3: web 失败测试**——App 挂载后 documentElement.dataset.theme==="dark"(默认);settingsStatus 返回 uiTheme:"light" 时为 "light";◐ 点击切换且发出 settingsSet("ui.theme",...);SettingsPage 外观段渲染两主题+三主色芯片。
- [ ] **Step 4: 红 → 实现 → 绿**(顶栏 36px 重排:红绿灯+会话名+右缘 简洁/高级开关+◐+⚙;工具流面板/状态线全令牌;Wizard 全页面套令牌)
- [ ] **Step 5: Commit** `feat(web+cli): theme channel (ui.theme tri-state) + shell/advanced-mode tokenization`

### Task 5: Tauri 壳暗色 + 令牌快照测试 + 全量验证

**Files:**
- Modify: `apps/desktop/src-tauri/tauri.conf.json`(windows[].transparent 若有则保;增 background 色 #171716 或等效配置防白闪)
- Test: `packages/web/tests/tokens.test.ts` 扩(两主题×关键组件 vars 解析快照)

**Interfaces:**
- Consumes: 全部前置。
- Produces: 打包壳与 web 默认视觉一致;全绿。

- [ ] **Step 1: tauri.conf.json 壳暗色**——conf 已有 `"theme": "Dark"`(apps/desktop/src-tauri/tauri.conf.json:22);给 appWindows 配置增 `backgroundColor: "#171716"`(Tauri v2 window 字段)防启动白闪;检查 icons/ 在暗色 dock 下的观感,若浅底图标刺眼则出暗底变体(icons/icon-dark.png + conf 引用),否则记录不动。
- [ ] **Step 2: 快照测试**——对 composer/activity/approval/hero/statusline 各渲染一次,断言关键 computed 样式引用令牌(如 send 钮 background=rgb(14,159,110)、dim 时 opacity .4;两主题下 --bg 值正确)。
- [ ] **Step 3: 全量** `pnpm build && pnpm test && pnpm eval`(53/53 不动);真机 `open` Tauri app 目测(mockup 对照):暗色默认/权限芯片/发送弱化/红仅点缀。
- [ ] **Step 4: Commit** `feat(desktop+web): dark shell + token snapshot tests`
