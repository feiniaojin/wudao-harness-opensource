# Task C1 — 顶栏双击最大化

## 交付物

- `packages/web/src/tauri-invoke.ts`：`tauriToggleMaximize(): Promise<boolean>` —
  `plugin:window|toggle_maximize` **无 label**（= 调用方所在窗口；workspace-* 多窗
  同享 topbar，写死 `"main"` 会在子窗上切错主窗；与 start_dragging 同一约定）。
  无桥/拒绝 → false（缺 capability 静默回退，不炸调用方）。
- `packages/web/src/components/App.tsx` topbar `onMouseDown`：`e.detail === 2` →
  toggle；否则 drag。按钮子元素经既有 `closest("button")` 排除。
- `apps/desktop/src-tauri/capabilities/main.json`：`"core:window:allow-toggle-maximize"`。

## 设计偏差（相对计划的 onDoubleClick，已论证）

计划写的是 topbar `onDoubleClick`。实现在 **同一个 mousedown handler** 里按
`detail===2` 分派，不用 DOM dblclick 事件：双击的第一击先起拖拽会话（M76 的
startDrag 兜底在 macOS Overlay 上真实生效），原生拖拽会话可能吞掉后续 dblclick
事件——Tauri 自带 core.js 的 zoom 也是走 mousedown detail，同一理由。这样还
保住了 §1 既有测试原样绿（detail:0 → drag 分支不变）。

## 测试

- `tauri-invoke.test.ts` +1：命令形状（无 label）+ 无桥 → false + 拒绝 → false。
- `workspace-switcher.test.tsx` §1b：detail=1→drag、detail=2→toggle 顺序钉死
  （两次 mousedown 后恰 `["start_dragging","toggle_maximize"]`）；按钮子元素与
  聊天区不触发。

## 验证

- 红：实现前 2 例新测试失败（函数不存在/detail=2 仍 drag）。
- 绿：tauri-invoke + workspace-switcher 16/16；web 全量 37 文件 523/523；build ✓。

## 已知边界（记录，不处理）

- 若某平台 Tauri 内建 drag-region 脚本（core.js）也在 detail===2 时自行 toggle，
  会与本实现双重翻转（净零）。本产品目标平台 macOS Overlay 上 M76 已实证内建
  脚本不触发（正因此才有 startDrag 兜底），故不设防；非 mac 移植时需复查。
