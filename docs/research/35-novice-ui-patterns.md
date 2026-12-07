# 新手友好桌面界面 — 参考挖掘(deepseek-harness Web UI / pi TUI / hermes-desktop2)

> Date:2026-08-19。委托 Explore 代理挖掘,证据 file:line。用户裁决:双模式界面(简洁默认+高级切换)、新手向导 P0、供应商切换 CLI+桌面一次到位 → **M63**。

## 采纳的 Top 模式(按新手价值排序)

| # | 模式 | 出处 | M63 落点 |
| --- | --- | --- | --- |
| 1 | **审批接管输入框位而非弹窗**:琥珀"等待批准"条 + **模型自己的理由作标题** + 命令弱化代码体 + `拒绝/允许一次`右对齐常驻(长内容滚动,按钮永可达) | DSH ApprovalPanel.tsx:41-87, locales.ts:305-309 | 简洁模式权限卡(替代 PermissionModal) |
| 2 | **工具=折叠单行,展开为限高类型卡**:diff/read/search 8 行硬上限,长内容卡内滚动;**错误首行即折叠摘要**(错误色);未知工具回退 IN/OUT 双栏卡 | DSH ToolRow.tsx:1-19,159-173; diff-card-model.ts:22 | 简洁模式活动卡(替代完整工具流) |
| 3 | **编辑参数流式期间即算 diff 预览**(args-hash 防陈旧)+ **行内词级高亮**(1 删 1 增时 diffWords,缩进不标) | PI edit.ts:369-391; diff.ts:26-66 | DiffView 升级(两模式共享) |
| 4 | **三档盾牌权限选择器**(只读/工作区可写/完全访问)挂在输入框;危险档**勾选确认框**解锁(具体风险文案) | DSH PermissionSelect.tsx:10-62; RiskConfirmation.tsx:53-57 | 简洁模式输入区(映射我们 default/acceptEdits/auto) |
| 5 | **Key 向导=readiness join 而非强制流程**:任一供应商可用即自动跳过;**嵌入与设置页同一个 ProviderEditor**(学一次) | DSH DeepSeekOnboardingDialog.tsx:50-118 | 新手向导 C |
| 6 | **每个等待都说清是什么+怎么取消**:重试带倒计时"(2/5),7 秒后…(ctrl+c 取消)";轮级状态不闪相,15s 后才出现计时钟 | PI status-indicator.ts:42-91; DSH ChatView.tsx:106-130 | 简洁模式状态区 |
| 7 | **运行中可排队追问,一键注入当前轮(steer)** | DSH InputBar.tsx:326-332; PI session-handle.ts:12-35(prompt/steer/abort 契约) | 已有 steering——简洁模式显式 UI |
| 8 | **错误态内嵌恢复指令**:"回复被截断…发送'继续'让模型续写";失败工具行错误首行直接可见 | DSH locales.ts:295; PI assistant-message.ts:177-195 | 简洁模式错误卡 |
| 9 | **空态 hero 教心智模型**:"用大白话描述你想构建什么"占位 + 建议任务入口 + 输入框跨 hero→会话翻转不重挂 | DSH EmptyHero.tsx:41-65; ConversationRoot.tsx:66-80 | 简洁模式首屏 |
| 10 | **桌面壳**:hiddenInset+vibrancy 原生窗框;更新流(自动下载开关+进度+退出时装);**连接向导内联测试-才可继续** | HD2 start.ts:160-180; updater.ts:48-80; Welcome.tsx:20-46 | Tauri 壳打磨 + 向导 C 的测试按钮 |

荣誉提名:ContextMeter 环(系统/工具/消息分段图例,DSH ContextMeter.tsx:1-36)→ 高级模式状态栏旁;紧凑可展开帮助头+"问 agent 怎么用"(PI interactive-mode.ts:910-958);项目信任对话框带决策来源"继承自 /path"(PI trust-selector.ts:22-30)。

## 不采纳
- DSH 三栏布局(我们的高级模式=现有双栏,不重排)
- PI 把权限排除在内核外的路线(我们权限管线是核心资产)
- DSH trajectory 3074 行表(高级模式已有工具流,缓存观察走 /context)
- HD2 的 Screen-per-concern 全套导航(我们页面少,设置+会话即可)

## 排期
→ **M63 = 供应商切换 + 桌面友好界面**(四批 A/B/C/D,spec 见 superpowers/specs/2026-08-19-m63-provider-desktop.md);原 M63-M68 顺延一号。
