# Buddy 模式 — Spec(双栏对话式界面)

> Date:2026-08-21。用户需求:第三种模式,参照 Claude.ai/ChatGPT 桌面端——左栏会话列表+右栏当前对话。定位:日常多任务切换,介于简洁(单栏)与 Cursor(三栏 IDE)之间。

## §1 布局

```
┌──────────┬────────────────────────────┐
│ 会话列表  │  当前对话                    │
│ 260px    │  flex-1                    │
│          │                            │
│ [+ 新对话]│  › 用户消息                  │
│ ───────  │  悟道回复                    │
│ · 修bug  │  ⏺ read_file(a.ts)         │
│ · 写页面  │  ⏺ edit_file(b.ts)         │
│ · 解释代码│                            │
│ · ...    │  [输入框]                   │
│          │  statusbar                  │
└──────────┴────────────────────────────┘
```

- 双栏 grid: `260px 1fr`;左栏可折叠(同 Cursor 模式的左栏);<700px 自动折叠。
- 顶栏不变(◐ ⚙ + 拖拽区);无 IDE 文件树/文件预览面板。

## §2 左栏:会话列表(SessionSidebar.tsx)

- **顶部**:[+ 新对话] 钮(accent 底白字,全宽,36px 高,圆角 8px)→ 走现有 /clear 确认流程。
- **列表**:走现有 `client.sessions()` op;每条显示:
  - 标题(session name 或 id 前 8 位)
  - 最后一条消息摘要(截 40 字符,--text-3)
  - 相对时间("5 分钟前"/"2 小时前"/"昨天")
- 当前活跃会话高亮(accent-weak 底+accent 左竖线);点击= `client.resume(id)`。
- **底部**:设置链接(⚙ 图标+「设置」文字)+ 模式提示(「Buddy 模式」小字)。
- 列表按 mtime 倒序,最多显示 50 条;滚动。

## §3 右栏:当前对话

- 复用现有 SimpleMode 或 advanced 模式的对话组件(不带 IDE 面板):
  - HistoryList(消息气泡/活动卡)
  - InputBox(输入框+工具行)
  - StatusBar(底部状态行)
- 与简洁模式的区别:有左栏导航(可切换会话),有状态栏。
- 与 Cursor 模式的区别:无文件树/文件预览/标签页。

## §4 模式通道

- `ui.defaultMode` 扩为 tri+1: `"simple" | "buddy" | "advanced" | null`(null=advanced 默认)。
- settings-ops allowlist 增 `"buddy"` 值。
- SettingsPage 偏好段增第三个芯片「Buddy 模式」。
- 向导首跑默认=简洁(不变);用户可随时在设置切换。
- App 渲染:`uiMode === "buddy"` 渲染双栏;`"simple"` 渲染单栏;`"advanced"` 渲染三栏。

## §5 文件

- Create: `packages/web/src/components/SessionSidebar.tsx`
- Modify: `packages/web/src/components/App.tsx`(buddy 双栏渲染+mode 联动)
- Modify: `packages/web/src/styles.css`(sidebar 样式)
- Modify: `packages/cli/src/driver/settings-ops.ts`(allowlist 增 "buddy")
- Modify: `packages/web/src/components/SettingsPage.tsx`(第三芯片)

## §6 验收

- buddy 模式:左栏渲染(新对话+会话列表+底部);右栏渲染对话+输入+状态栏。
- 点击会话→resume;+ 新对话→/clear 确认。
- 三模式切换即时生效;偏好持久化。
- 简洁/Cursor 不受影响(回归)。
- 全量绿。

## 不做
会话重命名/删除(后续)、会话搜索、标签页、文件树(Buddy 无 IDE 面板)。
