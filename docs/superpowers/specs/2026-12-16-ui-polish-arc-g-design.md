# UI 打磨弧 G：会话流一体化 + 工具行稳定 + Provider 页职责净化 设计文档

> 日期：2026-12-16 · 来源：用户真机反馈四件（摘要条割裂感 / 工具行折行 /
> 停止钮凭空出现 / Provider 页职责越界）+ 追加「chip 定宽」指令。
> 前置：146-148 走查弧与 0.5.93 摘要条三修（限宽/去重/融合）已完成——本弧
> 是其延续，不推翻已定形。

## 目标

四件互相独立但同属「界面成熟度」的收口：

1. 启动摘要条并入会话流（消除独立卡的割裂感）
2. composer 工具行永不折行 + chip 定宽（消除窄窗两行与行内 reflow 抖动）
3. 发送钮两态（busy 变停止，消除凭空多出的 chip）
4. Provider 页纯 CRUD（使用/切换决策归会话面，职责单一）

## ① 摘要条并入会话流

**现状**：BootSummaryBar（`packages/web/src/components/BootSummaryBar.tsx`）
挂在 composer 区——简洁面在 `.simple-composer` 首位（SimpleMode 的
`summaryBar` 缝），高级/buddy 面在 ChatColumn 片段（InputBox 之前）。
视觉是 surface 卡（surface-2 头 + surface 明细 + 圆角 + toast-in 动效）。

**新形**：会话流末尾的一条**安静系统行**：

- 折叠态：一行灰色小字（`--text-3`）——图标 + 摘要句（「已加载 MiniMax
  联网搜索等 N 个工具 · M 条注意」）+ 展开符 ▾。无卡底、无边框、无圆角。
- 展开态：同一行下方缩进展开明细（既有明细项结构保留：人话句/工具名等宽
  小字/信任行动钮），无卡框，明细行间细线分隔（发丝线）。
- 动效：toast-in 卡入场退役；展开/收起可保留轻量高度过渡或无动效。
- 挂载位迁移：从 composer 区迁到会话流渲染位——欢迎态（history 空）在
  hero 之下作为流首条。非欢迎态摘要条本就不存在（普通通知走史区既有
  平铺，`hidePlainNotices` 只在欢迎态真）——迁移只动欢迎态挂载位。
  三面（简洁/高级/buddy）同律。
- 限宽：随流内行（不再需要独立的 max-width 居中——流容器已限宽）。
- 0.5.93 去重语义保留：展开态头行换中性短题「系统状态」，摘要句只在
  明细首条出现一次。

**组件改造**：BootSummaryBar 更名语义不变（内部样式类 `.bootbar` 全族
改造为流内行形态；挂载缝从 SimpleComposer.summaryBar / ChatColumn
composer 片段迁到 SimpleHistoryList / HistoryList 的渲染序列）。

## ② 工具行永不折行 + chip 定宽

**现状**：`.composer-tools { flex-wrap: wrap }`（20-composer.css）。
窄窗时 7+ chip 折两行；模型/强度/工作区值变化时 chip 宽度变化引起整排
reflow。

**新形**：

- `.composer-tools` 去 `flex-wrap`（值 `nowrap`），子项收缩机制接管：
  label `min-width: 0` + 省略号（既有）。右侧 `.composer-right`（⋯ 更多/
  上下文表/发送钮）与附件图标钮 `flex: none` 恒不被压缩。
- **chip 定宽**（值变宽度不变）：
  - 附件：图标钮固定；计数徽标绝对定位右上（不占行宽）。
  - `/`、顺便问：文案恒定，天然固定。
  - 权限档（ShieldSelector）：定宽，按最长档名取齐，短名居中。
  - 模型（ModelSelector chip）：定宽约 11rem，mono，超长省略号 +
    悬停 title 全名。
  - 思考强度（EffortSelector chip）：定宽，按最长档名取齐。
  - 工作区 chip（buddy 面 controlsLead）：现 12rem max-width 帽改定值，
    省略号 + 悬停全路径（既有 title 语义保留）。
- 右侧 ContextMeter（controlsSuffix）不在定宽范围（百分比自然伸缩是
  其语义）。

## ③ 发送钮两态

**现状**：busy 时工具行插入独立「停止 (Esc)」chip（InputBox.tsx 的
`busy ?` 分支），撑爆行宽引发换行。

**新形**：

- busy 时右侧主钮**从「发送」变「停止」**——但排队语义不丢：
  - busy 且输入空（无文本无附件）→ 主钮 =「停止」：图标 ■，onClick 走
    `onInterrupt`，aria-label「停止」。
  - busy 且输入非空 → 主钮保持「排队发送」（呼吸星，既有语义——打字
    插话的按钮入口不能被停止挤掉；Enter 排队的键盘路径两态都在）。
- 工具行的独立 interrupt chip 退役（连同其渲染分支）。
- Esc 快捷键路径不动（InputBox textarea keydown 的 `Escape && busy`
  分支既有，646 行）。
- 与 ② 叠加后：busy 起始工具行宽度零变化。

## ④ Provider 页纯 CRUD

**现状**：ProviderDetail 明细弹窗的模型行带「当前」徽标（live 会话模型
标识）、「使用」钮（立即切换 live 会话模型）、「☆ 设为默认」（启动默认）
——维护页混入了使用决策（provider-detail-form.tsx 的 ModelManagerSection）。

**新形**：

- **删除**「当前」徽标、「使用」钮、「☆ 设为默认」——模型行只留
  名称/上下文长度/✕ 删除 + 添加行 + 拉取。
- 「设为默认」的入口已常驻在会话面模型选择器底部（ModelSelector 的
  「设为默认(下次启动)」footer，`onPersistDefault` 既有道）——零新建。
- Provider 页保留：供应商增删改查、模型增删、拉取模型、密钥、端点、
  上下文长度、状态点——纯信息维护。
- 使用/切换的唯一入口 = 输入框模型选择器（busy 可切、下一轮生效，
  语义不变）。
- live 身份的呈现（当前在用什么模型）归会话面（模型 chip 本身即答案），
  Provider 页不再呈现。

## 测试策略

- ①：DOM 钉（挂载位在流渲染序列、非 composer 区）+ CSS 钉（卡底/
  圆角/阴影退役，`--text-3` 色阶）+ 既有弧 A/D 钉随迁。
- ②：`flex-wrap` 缺席钉 + 各 chip 定宽声明钉（decl）。
- ③：busy+空输入 → 主钮「停止」DOM 钉（aria-label + onInterrupt 接线）；
  busy+非空输入 → 主钮「排队发送」语义保持钉；工具行 interrupt chip
  缺席钉。
- ④：ProviderDetail 源缺席钉（「当前」/「使用」/「☆」字符串族不出现）
  + ModelSelector ☆ footer 仍在钉 + 既有 ProviderTab 测试随迁。
- 收口：web 全量 + 三扫描钉族（ω99-165/207/文件体量）+ 普查钉
  （content-max/圆角/行数棘轮）随源演进。

## 非目标

- 不改 composer 之外的流内卡片形态。
- 不动 ContextMeter。
- 不做 Provider 页信息结构的重新设计（只做职责减法）。
