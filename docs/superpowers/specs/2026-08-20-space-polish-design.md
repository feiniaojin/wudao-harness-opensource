# 空间与简洁优化设计(视觉升级第二轮) — 五刀

> Date:2026-08-20。用户实测反馈四条+截图指认一条;裁决:简洁/高级→仅设置页、简洁模式隐藏状态栏。mockup:`.superpowers/brainstorm/mockup-space-v3.html`(P3 为问题标注图)。

## 五刀

1. **双窗口钮** — 删自绘假红绿灯(--traffic-* 令牌与 .lights DOM);Tauri `titleBarStyle: "hiddenInset"` + `trafficLightPosition: {x:14,y:14}`(macOS 原生红绿灯内嵌);**84px 左让位仅在桌面壳生效**:Tauri 入口给 `<html>` 加 `data-shell="desktop"`,css 按 `[data-shell="desktop"] .topbar { padding-left: 84px }`;浏览器端(wudao ui,无红绿灯)顶栏左距 12px 照常。
2. **顶栏重设计** — 移除 简洁/高级 胶囊(设置页"外观"段承担);顶栏=空左(红绿灯让位)+右缘 ◐ ⚙ 两钮;**整条顶栏 -webkit-app-region: drag**(窗口拖拽区);窗口标题走原生 title(会话名变更时同步 document.title);顶栏 36px。
3. **贴边** — `.app` 零外距;流 padding 26/20 → 6/16;composer-wrap 底距 16→12;背景满铺(bg 即窗体色),720 阅读列居中但无第二背景色带;`--win-radius` 不适用于无边满窗(浏览器端保留 body padding 由 css 处理)。
4. **常驻提示行删除** — InputBox 的 connected 提示("Enter send · / commands · esc interrupt" 长短两版)删除;保留两个条件提示:@ 提及说明(仅 mention 展开时)、离线状态(仅断连时);`.hint` 样式保留给这两者。
5. **简洁模式状态栏隐藏** — StatusBar 仅高级模式渲染;简洁窗口到输入卡即止(12px 底距);高级保留 26px 状态行不变。

## 范围
- packages/web:App.tsx(顶栏/StatusBar 条件/InputBox hint)、InputBox.tsx(删常驻 hint)、styles.css(顶栏/贴边/hint 清理)、SettingsPage(外观段已有,增 简洁/高级 选择——复用 ui.defaultMode 通道,仅 UI 位置)。
- apps/desktop:tauri.conf.json(titleBarStyle/trafficLightPosition)。
- 测试:选择器断言更新(hint 行消失、StatusBar 条件渲染、顶栏无 mode-toggle),行为断言不变;jsdom 模拟红绿灯让位不做(native 层)。

## 不做
自定义标题栏按钮(用原生)、会话名进顶栏(走原生 title)、高级模式布局变化(仅令牌已在第一轮完成)。
