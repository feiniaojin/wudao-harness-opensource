# 消息按钮忙碌图标 + 权限弹框紧凑化 设计

日期：2026-12-24 · 状态：已获用户批准（两节原案）

## 1. 发送按钮忙碌图标（四方圈 → 实心四角星 + 固定频率缩放）

现状：`assets/icons/sparkle.svg` 为 lucide 描边四角星（fill="none"+stroke），
13px 下读作"四方的圈"；`BreathingStar`（InputBox.tsx）rAF 动画带 ±12° 旋转
+ scale 0.6→1.4 + opacity 0.3→1.0——小尺寸下旋转更添怪相。

修：
1. sparkle.svg 换**实心四角星**（fill="currentColor"、无 stroke——✦ 形）。
   全局统一「正在工作」符（LiveArea/ToolCallCard 同款 Icon）一并变实心。
2. BreathingStar 改**纯缩放、固定频率**：1.2s 周期、scale 0.75→1.15、
   去 rotation、去 opacity 闪。Reduce Motion 档同频不灭灯（既有语义）。
3. `.breathe` CSS 动画（30-activity.css Task7）核对为纯缩放，如有旋转/透明
   度分量一并收敛为纯缩放（频率保持 CSS 侧既有值，与 rAF 侧视觉一致即可）。

## 2. 权限弹框紧凑化（30-activity.css `.permission-card`）

现状：`max-height: calc(100dvh - var(--sp-8))`（近全屏）；`.btnrow` 排在
DOM 尾部——长文本时按钮在卡片最底部，需滚到卡底才可点。

修：
1. 高度帽收紧：`max-height: min(calc(100dvh - var(--sp-8)), 55dvh)`——
   长内容经 `.pc-scroll` 内滚，卡片永不占屏 55% 以上。
2. **按钮行上移**：PermissionModal.tsx 的 DOM 序改为
   `strip → h3 标题 → btnrow → pc-scroll(warn/键道说明/cmd/SpoofReveal)`——
   四个决定钮紧跟标题，任何文本长度下都在卡片顶部一眼可点。
   （`inputHidden`/键盘焦点契约不动——仅 JSX 顺序与 CSS 调整。）
3. 理由视图（拒绝输入）同构：标题 → 输入框 → 按钮行（短内容本就无滚动，
   仅保持同款紧凑序）。

## 测试

- sparkle SVG 形状钉（Icon 渲染 fill 无 stroke）+ BreathingStar 周期/纯缩放
  钉（无 rotate/opacity 断言）。
- PermissionModal DOM 序钉：btnrow 在 pc-scroll 之前；卡片 max-height 含 55dvh。
- 既有 PermissionModal/SimpleApprovalCard 测试族全绿（键盘 y/a/p/n 契约不动）。

## 非目标

- SimpleApprovalCard（极简壳审批卡）的布局——同族病但本次只修用户报障面
- `.breathe` 频率精调/主题变体
