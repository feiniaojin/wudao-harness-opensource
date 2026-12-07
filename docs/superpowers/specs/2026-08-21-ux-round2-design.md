# UX 第二轮 — Spec(8 件,清空审计余量)

> Date:2026-08-21。用户令"全修"。审计 22 项,第一轮已修 14,本轮修余 8。

## §1 Agent 修改文件标记(#12)
- FileTree 维护 `agentModified: Set<string>`;App 的 agent-refresh watcher 同时把 write_file/edit_file 的 summary(即目标路径)加入集合。
- 树上对应文件条目左侧加 2px accent 竖线 + 文件名 accent 色;标签页对应标签也加 accent 点。
- 手动刷新或切换工作区时清空。
- 纯前端状态,无需服务端改动。

## §2 长输出展开/收起(#16)
- SimpleActivityCard 现有 8 行截断处改为「展开 ▾」按钮;点击展开至 50 行;再点「收起 ▴」回到 8 行。
- 高级模式的 toolcard 同理(现有 truncated 标志)。
- 不改数据流,纯渲染层。

## §3 会话切换 UI(#17)
- 顶栏 + 钮旁加 📋 钮(或 /resume 的可视化入口);点击弹出 SessionPicker 浮层(样式同 FileSearch)。
- 数据走现有 `client.sessions()` op;列表=时间倒序前 20 条,每条显示 id 前 8 位+最后一条消息摘要+相对时间。
- ↑↓ 选择、Enter=client.resume(id)、Esc 关闭。

## §4 Agent 完成通知(#18)
- busy→idle 转变时:若 `document.hidden`(窗口不在前台),调 Tauri 通知 API(`notification.send()`;需 tauri.conf 加 notification 权限)发桌面通知「悟道 — 任务完成」。
- 若 Tauri 不可用(浏览器),`document.title` 闪动 3 次「✅ 悟道」。
- 通知不重复:同一个 turn 完成只通知一次。

## §5 面板双击重置(#19)
- 拖拽柄 double-click → 对应面板宽度重置为默认(left=240, right=400);中栏无默认宽度,不参与。

## §6 右键菜单(#20)
- FileTree 文件条目 contextMenu:「复制路径」「@-mention 到输入」「在 viewer 打开」。
- FileTree 目录条目 contextMenu:「复制路径」「在 viewer 打开目录列表」。
- 聊天消息 contextMenu:「复制文本」。
- 自绘菜单(绝对定位 div,同 FileSearch 的 scrim 模式),不用 native menu(浏览器/Tauri 不一致)。

## §7 菜单栏(#21)
- tauri.conf.json 加 `"macOSPrivateApi": true` + 基础菜单定义(File: 新对话/打开设置/退出;Edit: 复制/粘贴;View: 切换左栏/中栏/主题;Window: 标准)。
- 菜单项经 Tauri event 通知 web 端(web 端监听 `menu-action` 事件执行对应动作)。

## §8 Token 悬停详情(#22)
- StatusBar 的 ctx 段(title 属性)已存在;升级为自定义 tooltip:
  - hover 时显示分行:`系统提示 ~Xk · 工具定义 ~Xk · 消息历史 ~Xk · 可用 ~Xk`。
  - 数据源:现有的 ctxTokens(used+window)+ 一个新的 state 字段 `ctxBreakdown`(系统/工具/消息)——driver 已有这些数据(serialized prompt 长度),新增一个 WS op `ctxInfo` 或复用 status 帧扩展。
  - v1 最简:title 属性多行文本(CSS `white-space: pre-line`),不自绘 tooltip。

## 文件
- FileTree.tsx(标记+右键)、SimpleActivityCard.tsx(展开/收起)、App.tsx(通知+菜单+会话选择器+双击)、StatusBar.tsx(token 详情)、InputBox.tsx(contextMenu 复制)、tauri.conf.json(菜单+通知)、styles.css(全部新样式)
- protocol.ts+agent-driver.ts:ctxInfo op(§8)或 status 帧扩展

## 验收(det-56)
- §1:write_file 后树上对应文件 accent 标记;刷新后消失。
- §2:活动卡 8 行截断→展开 50 行→收起回 8。
- §3:📋 钮弹出会话列表;Enter 恢复选中会话。
- §4:busy→idle 且 document.hidden → 桌面通知(浏览器=title 闪动)。
- §5:双击拖拽柄→宽度重置。
- §6:文件右键=3 项;目录右键=2 项;消息右键=复制。
- §7:菜单栏出现;菜单项触发对应动作。
- §8:hover ctx 段显示分行明细。
- 全量绿;eval 不降。

## 不做
拖拽重排标签、多光标、代码折叠、文件编辑、分屏。
