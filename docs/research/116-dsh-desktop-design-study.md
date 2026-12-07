# 116 — dsh desktop 深度对比调研：功能引进面 + 界面设计语言对标

> 对象：`deepseek-harness`（dsh）0.1.7-rc.2 的 desktop 形态 vs 我们的 `wudao-harness`（packages/web 三模式 + apps/desktop Tauri 壳）。
> 本弧主问题（用户原话）：**"我们现在的界面太低端太Low了，总给我一个廉价的感觉"** —— 找出 dsh 看起来高级而我们显得廉价的**具体设计差异**，附可执行改造方向。
> 方法：双侧只读源码审计。dsh 侧所有结论带 `deepseek-harness/` 内锚点；我方带 `wudao-harness/` 内锚点。

---

## 0. 结论摘要（先读这个）

dsh 高级感不是某个单点技巧，而是**三层 token 架构 + 五条工艺纪律**的复利：

| # | dsh 的做法（我们缺什么） | 一句话诊断 |
| --- | --- | --- |
| 1 | 边框全部是**黑色/白色 alpha 叠层**（`rgba(255,255,255,.06~.2)`），且中性边一律 0.5px 发丝线 | 我们用**实色 hex 边框**（`--line:#2E2E2C`）+ 1px，硬线框出"网页卡片感" |
| 2 | 浮层 = **0.5px 描边画进 box-shadow + 两层 0.02~0.05 极淡柔光**（elevation 三件套） | 我们 = 单层 `0 6px 20px rgba(0,0,0,.45)` 重投影，Web 2.0 廉价感最大单一来源 |
| 3 | 全局 `superellipse(1.5)` 曲线 + 28px 面板圆角；圆角 6 档角色制 | 我们 6/8/12/22 四档 + 16 种散值，22px 封顶，方硬 |
| 4 | 品牌色（DeepSeek 蓝）**只出现在发送钮/链接/选中态**，用户气泡是中性灰 | 我们 accent 绿 = 用户气泡实底 + 芯片 + 进度条 + 左栏 inset 条……色彩能量到处泼 |
| 5 | macOS **窗口级 vibrancy 玻璃**（sidebar 材质 + 透明窗底 + 渐变洗色） | 我们 Tauri 不透明 `#171716` 实底窗口，"Electron 网页壳"既视感 |

另有两个结构性事实：**dsh 把 assistant 回复画在裸底上（无卡片），用户气泡是中性灰**；我们每条 assistant 回复都是 1px 边框卡片、用户气泡是实心绿——"满屏都是框"是我们与 dsh 观感差距里最容易被用户感知的一条。

功能引进 TOP3（详见 §2）：① 轨迹（trajectory/ledger）回望视图；② 交付物（deliverables）面板；③ 内嵌终端面板。廉价感 TOP5 排序见 §4。

---

## 1. dsh desktop 结构摸底

### 1.1 壳技术栈

| 维度 | dsh desktop | 我们 |
| --- | --- | --- |
| 壳 | **Electron 44**（`apps/desktop/package.json`，electron-builder 打包，dmg notarize + win NSIS） | Tauri（`apps/desktop/src-tauri/tauri.conf.json`） |
| 前端 | **就是 apps/web**（`@deepseek-ai/dsh-web-frontend` 的 dist），经自定义特权协议 `dsh-app://app/` 从盘加载；动态数据代理到本地 Host（127.0.0.1:19387，desktop-host Node 子进程跑 Cordis desktop profile） | packages/web 静态产物由 `wudao ui` 伺服 |
| 主窗口 | 1280×820（min 520×600）；macOS `titleBarStyle:'hiddenInset'` + `trafficLightPosition:{16,18}` + **`vibrancy:'sidebar'`** + `visualEffectState:'active'` + **`backgroundColor:'#00000000'`**（`apps/desktop/src/main.ts:202-234`）；Windows `titleBarStyle:'hidden'` + 40px overlay，颜色随主题实时同步 `setTitleBarOverlay` | 1000×700（min 640×420），`titleBarStyle:'Overlay'`+hiddenTitle+trafficLightPosition{14,14}，不透明 `#171716` |
| 窗口清单 | 主窗 / 欢迎 600×700（mac `vibrancy:'menu'`，win **`backgroundMaterial:'acrylic'`**）/ 更新对话框（透明无框子窗）/ 强制更新窗 / policy 登录窗 / 平台页 `WebContentsView` | 主窗 + 宠物窗（220×320 transparent alwaysOnTop） |
| 托盘 | 仅 Windows 托盘；macOS 无（Dock 即可） | 宠物窗承担常驻角色 |
| 深链 | `dsh://` 协议 | 无 |
| desktop-host | Node 子进程：webserver + **office-engine（libreoffice-kit 离线 Office 创作能力）** + platform-session + 更新任务检查 | 无对应（sidecar 直跑） |

### 1.2 前端组成

dsh 的桌面 UI = `packages/client/*` 的 40+ 个 UI 包组合（ui-theme 令牌 → ui-primitives 控件库 → ui-layout AppFrame → ui-sidebar/ui-chat/ui-conversation 等功能面），182 个 CSS Module 文件、**281 个自绘 SVG 图标**（`ui-primitives/src/icons/index.tsx`）。有权威样式规则书：`deepseek-harness/docs/web-styling.md` + `docs/ui-radius.md`（圆角角色制标准）——**dsh 的设计语言是成文法，我们的散在注释里**。

---

## 2. 功能引进候选（对比裁决制，TOP5）

对比基线（我们已有面）：多会话/分支面板/回收站（SessionPicker 内）/文件搜索 palette/记忆审查/定时任务面板/改动面板/电脑操作回望/宠物/侧问 lane/后台任务计数/StatusBar goal 段/工作区切换/三模式/插件·人设·Provider 设置。已有等价直接跳过。

| # | dsh 能力 | 锚点 | 我们现状 | 裁决与超越点 |
| --- | --- | --- | --- | --- |
| 1 | **轨迹回望（trajectory ledger）**：会话完整事件账本 + **交互式耗时总览**（墙钟 vs 空闲压缩两视图、TTFT 占比、虚拟化表格、内置搜索索引） | `packages/client/ui-trajectory/src/client/TrajectoryView.tsx`、`TrajectoryTimeline.tsx`、`trajectory-search-index.ts` | 历史只有聊天流 + resume picker；无"这一轮 agent 到底做了什么"的结构化回望 | **引进**。buddy 模式的核心承诺是"看得懂"，一条可展开的轨迹账本（工具耗时·token·分支点）比聊天流更适合回望。超越点：我们的轨迹页可叠加**分支树导航**（dsh fork 是列表操作，我们已有 BranchPanel 数据，树形可视化是真超越） |
| 2 | **交付物面板（deliverables）**：改动文件卡（逐文件对比 tab + Review 审阅）+ 交付卡 + 可点文件引用 | `packages/client/ui-deliverables/src/client/Deliverables.tsx`、`ReviewTab.tsx` | ChangesPanel 只看 git diff 视角，无"本轮产出"独立视图 | **引进**。产品主线是 Excel/PPT 组件交付，"交付物"应是一等公民面板而非 diff 副产品。超越点：交付物卡片直接内嵌 **office 预览**（dsh 只有通用 document preview；我们的内置组件场景要求更高） |
| 3 | **内嵌终端面板**：侧栏多 tab 交互终端（xterm），与工具调用共享终端状态 | `packages/client/ui-sidebar-terminal/src/client/terminal.tsx`；`packages/terminal/` | 无终端面（advanced 有 FileTree/Viewer，无 PTY 面） | **引进（advanced 模式优先）**。harness 的信任感来自"我能看到并亲手摸到同一个 shell"。超越点：终端行可**与工具卡互链**（点击工具卡的命令→终端跳到该行回放），dsh 未做 |
| 4 | **消息级反馈（thumbs + 结构化 feedback 通道）** | `packages/client/ui-message-feedback/src/client/MessageFeedbackActions.tsx`、`packages/feedback/` | 无任何评价回路 | **引进（低成本高价值）**。为后续 evals/persona 调优提供真实用户信号。超越点：反馈直接落我们的 benchmark 队列（用户点踩→带会话上下文进改进池） |
| 5 | **"Present" 文件呈现 + 文档预览管线**：工具行把产出文件直接路由进侧栏预览器（Office/Excel/PDF/图片/HTML/代码，带缩放控件） | `packages/client/ui-deliverables/src/client/PresentRow.tsx`、`present-open.ts`、`ui-sidebar-documentpreview/` | FileViewer 只有代码/文本视角；产出文件无"打开看"直达动线 | **候选**。注意：dsh 的 present **不是演示模式**，是"产出文件→预览面板"的路由协议。与 Excel/PPT 主线天然契合——buddy 模式交付后一键预览。超越点：预览内嵌**轻交互**（Excel 单元格高亮引用），dsh 只读 |

明确**不引进**：MCP/skill/插件管理（已有）、subagent 会话视图（我们尚无 subagent 产品面）、office-engine 离线套件（重依赖，等交付物面板落地后再评估）、auto-review 拒绝模型（实验级）、Pin/Archive 会话行（回收站+分支已覆盖）、语音输入（等 WKWebView 权限模型理清）。

---

## 3. 七维设计语言对比（核心章）

> 每维四段：dsh 做法 / 我们做法 / 差距诊断 / 改造建议（落到 tokens.css / styles 的具体改动方向）。

### 3.a 色彩体系

**dsh 做法**（`packages/client/ui-theme/src/styles/design-platform.css`）：
- **三层架构**：`--dsw-static-*` 静态色板（neutral 纯灰 16 档 + **neutral-bluish 蓝调灰 19 档** + deepseek 品牌蓝 11 档 + blue/green/red/amber 语义各 5~10 档，约 90 个）→ `--dsw-alias-*` 语义别名（约 120 个：bg-layer-1/2/3、border-l1~l4、button-*、label-primary/secondary/tertiary/caption、interactive-bg-hover/active、markdown-*、scrollbar-*、state-*）→ `--dsw-specific-*` 组件面（sidebar-fill、bubble、input-major、menu）。
- **暗色基底是蓝调灰**：bg-base = neutral-bluish-950 `rgb(21,21,23)`，三层表面 875/850/800 逐级 +1~2 亮度的**极小步长分层**；侧栏用 900（比基底亮一档）。
- **边框一律 alpha**：亮色 `rgba(0,0,0,.04~.16)` 四档、暗色 `rgba(255,255,255,.06~.2)` 四档——同一条边框在任何表面上自动协调，且天然半透明。
- **hover 也是 alpha 洗色**：暗色 `rgba(255,255,255,.08)`/active `.14`；亮色是**带蓝调的** `rgba(38,49,72,.06~.14)`（不是纯灰）。
- 品牌蓝 rgb(65,118,230)（暗色提亮为 400 档 122,170,255 保对比度）只承担 link/button-info-fill/active-accent/focus-ring；**用户气泡 `--dsw-specific-bubble` = neutral-bluish-50（近白浅灰）**，暗色为 850 灰——气泡不用品牌色。
- diff 增删底色 alpha 仅 8%~12%（`green-500-a12`），语义色大面积永远低透明度。

**我们做法**（`wudao-harness/packages/web/src/tokens.css`）：单层 28 个颜色令牌：3 表面（#171716/#202020/#2A2A28）+ 3 文本 + 2 实色线（#2E2E2C/#3A3A37）+ accent 绿 #12A874 家族 + ok/warn/danger + 5 个 `-rgb` 通道 + 5 个语法色。无中性色阶、无分层别名；hover = 换 surface-2 实色；用户气泡 = **accent 实底绿**。

**差距诊断**：
1. **表面步长过大**。我们 bg→surface→surface-2 是 23→32→42（8bit 值差 9~10/档），dsh 暗色表面层间差 3~5。大步长让"浮起"动作粗糙，像换了块料子而不是升高了一层。
2. **实色边框 vs alpha 边框**。#2E2E2C 在 #171716 上是一条清晰可见的硬线——1px 实线框是我们"卡片感/廉价感"的直接来源；dsh 的白 alpha .06~.12 边在暗底上是若隐若现的轮廓光。
3. **暖灰 vs 蓝调灰**。我们 #171716/#2A2A28 偏暖（R=B+2 左右），dsh 蓝调灰偏冷。冷调在深色 UI 里显"电子/精密"，暖调显"米黄/廉价塑料"——尤其与青蓝渐变主题混用时会互相打架。
4. **accent 能量分配失衡**。绿 = 气泡实底 + accent-weak 芯片底 + 进度线 + inset 左栏条 + focus ring + send 钮，一处品牌色出现在 ~6 类角色上；dsh 的蓝只占 3 类角色且从不做大面积底色。

**改造建议**（tokens.css 具体方向）：
1. **补一条 9 档蓝调灰中性阶**（cold-50…cold-950，B=R+2~4），暗色基底迁到 `#16171A` 一类的冷调；现有 3 表面改为从该阶取 950/875/850（层间亮度差 ≤5）。
2. **边框全面 alpha 化**：`--line` → `rgb(255 255 255 / .07)`、`--line-2` → `rgb(255 255 255 / .12)`（复用现有 `-rgb` 通道令牌模式，`--white-rgb: 255 255 255` 一枚即可，WKWebView 安全——`rgb(var()/α)` 从 Safari 12.1 就支持）。中性边框降为 0.5px（见 3.d）。
3. **hover 令牌化**：新增 `--hover: rgb(255 255 255 / .07)`、`--active: rgb(255 255 255 / .12)`，替换所有"hover→surface-2"实色切换。
4. **用户气泡去品牌色**：`--bubble-user-bg` 改为中性浅灰（暗色 `rgb(255 255 255 / .08)` 或灰阶 750），accent 只留在发送钮、链接、选中态、进度线。这一条是**性价比最高的单点改造**。

### 3.b 字体与排版

**dsh 做法**（`ui-theme/src/styles/base.css` + `gradient-shadow-text.css`）：
- 双字体族：正文 = 系统栈（-apple-system…PingFang SC…）；**品牌字 Montserrat 300/400/500**（本地 woff2，SIL 授权），只用于品牌字/欢迎页标语——"普通 UI 用系统字，品牌时刻才用品牌字"。
- **完整字号·行高·字重三元组令牌**（Figma 插件导出）：UI 阶 24/20/16/14/13/12/11 七档，每档配死行高（24→32、20→28、16→28、14→22、13→20、12→18、11→14）；Markdown 阶 h1~h3 = 700 21/30、19/28、18/26，h4=600，正文 400，strong=600。
- **字重只用 300/400/500/600/700**，且注释里写明"Figma 510 一律渲染为 500"——非可变字重的中间值被制度性禁掉。
- **正文字号可调 12~17px 且整套阶梯随动**（`--dsh-content-font-delta` 钉在同一 px 增量上，次级文本用 -1/-2 派生阶梯）——用户改字号，层级比例永不破。
- 数字一律 `font-variant-numeric: tabular-nums`（统计胶囊）。

**我们做法**：5 档字号令牌（11/**12.5**/14/16/20）+ 5 行高；无字重令牌（散用 400/500/600）；`--fs-ui:12.5px` 是**半像素字号**（部分屏上发虚）；caption 11px 被 109 处消费——12px 以下的小字占绝对多数，整体字号重心比 dsh 低一档（dsh 正文 14、次级 13；我们 ui 层 12.5、caption 11）。无品牌字。

**差距诊断**：
1. 半像素 12.5px 与大量 11px 小字 = "设置面板/后台工具"气质；dsh 的 13/14 重心是"消费级产品"气质。
2. 我们没有字重规范，加粗随手 600/700 混用；dsh 的层级靠**字号+字重双轴**且每个组合都是令牌。
3. tabular-nums 缺失：我们的计数/ctx 数字会随数字变化抖动宽度。

**改造建议**：
1. 砍掉 12.5px：`--fs-ui: 13px`，caption 11→12px（保留 11px 仅用于角标）；正文 14 不动。整体重心 +1px，立竿见影地"贵"。
2. 增加字重令牌 `--fw-regular:400 / --fw-medium:500 / --fw-strong:600`；正文层级用"字号升一档"替代 700 粗体（dsh 的标题层级 = 字号 × 500/600，从不用 700 以下支撑层级）。
3. 数字场景（ContextMeter、StatusBar 计数、token 统计）统一 `font-variant-numeric: tabular-nums`。
4. 考虑引入一款品牌字（中文场景可用 HarmonyOS Sans / MiSans 的 300 档做 hero 标题，仅 EmptyHero/向导/设置页头使用），日常 UI 仍系统栈。
5. 排版阶梯做"随动 delta"改造前先不做（我们的字号设置尚未成为产品面）。

### 3.c 间距与圆角

**dsh 做法**（`docs/ui-radius.md` 成文标准 + `base.css`）：
- 圆角 **6 档角色制**：xs4（≤H20 细节）/ sm8（H20-28 紧凑控件）/ md12（H32-40 标准控件与导航行）/ lg16（大控件/代码块/diff 卡）/ xl20（独立内容卡/气泡）/ panel28（composer/对话框/主面板）。有**嵌套数学**：内圆角 = max(0, 外圆角 − inset)；菜单外 16 内 12；SegmentedControl 外 12 内 8。全库 319 处消费令牌 vs ~30 处字面量。
- **全局 `corner-shape: superellipse(1.5)`**（`corner-shape.css`，@supports 守卫，圆/胶囊显式 opt-out 回 round）——macOS 方圆连续曲率，所有圆角都是"squircle 质感"。
- 间距无全局 scale（各组件持有契约值），但节奏统一：4/8/12 三小步。

**我们做法**：4 档 6/8/12/22 + 组合气泡档 16/16/4/16；散值 16 种（pet.css 为主）；**无嵌套规则**；无 corner-shape。composer 用 22px pill。间距反而比 dsh 更纪律（--sp-1..8 全令牌）。

**差距诊断**：
1. **最大圆角 22px vs 28px**：差 6px 正是"药丸"与"面板"的分界——dsh composer 是 28px 超椭圆大板，我们是 22px 胶囊，胶囊天然更"输入框"，面板更"舞台"。
2. 卡片 12px vs dsh 20px：我们的卡片（reply-card 8px！）圆角明显偏小。8px 圆角 + 1px 实线边框 = 经典 Bootstrap 卡。
3. 无 corner-shape：圆角是标准圆弧，在 20px+ 的大圆角上与 squircle 的差异肉眼可辨（squircle 边更"满"）。
4. 我们没有嵌套圆角规则，子面板/悬浮行的圆角与父容器随手搭配。

**改造建议**：
1. tokens.css 扩为 6 档：`sm6→xs4 / md8→sm8 / lg12→md12 / 新增 lg16（代码块/diff/大控件）/ 新增 xl20（卡片/气泡）/ pill22→panel28`。迁移按角色映射不按数值映射：reply-card 8→20（升两级到"内容卡"）、composer 22→28。
2. 加一条嵌套规则注释进 tokens.css（内 = 外 − inset）并给 `.pop .menu`（外 16 内 12）打样。
3. 评估 `corner-shape: superellipse(1.5)` 全局接入：目标引擎是 WKWebView（随 macOS 12 → 无 corner-shape 支持，会自动回落圆弧，**零风险**）；现代 Chrome/Safari 26 用户获得 squircle。注意全程 50%/999px 配 `corner-shape: round`（dsh 的成文配对律）。

### 3.d 组件质感（边框/投影/hover/动效/图标）

**dsh 做法**：
- **边框律**（`docs/web-styling.md` 成文）：中性 `--dsw-alias-border-*` 一律 **0.5px**（Chromium 画成一个物理像素）；虚线与状态色边保持 1px；**禁止 neutral 边框与 elevation 投影同用**。
- **Elevation 三件套**（`gradient-shadow-text.css`）：`--dsw-elevation-stroke: 0 0 0 0.5px <可重绑描边色>` 画在 box-shadow 里（`border:0` 不占布局），叠两层极淡柔光：panel = stroke + `0 3px 8px rgba(0,0,0,.03)` + `0 0 16px rgba(0,0,0,.02)`；soft（composer）= 更大 blur 更低 alpha；prominent 略强。暗色下柔光几乎不可见、由描边承担分离——**dsh 的"浮起"是描边+微光，不是投影**。
- **菜单玻璃**：`--dsw-menu-backdrop-filter: blur(40px) saturate(150%)` + 半透明 fill（`rgba(67,69,74,.45)` 暗色）；模态遮罩反而**不 blur**（只压暗）。
- **动效**：单一缓动 `cubic-bezier(.4,0,.2,1)` + 三档 100/200/300ms（100~180ms 占绝对多数）；~40 个 @keyframes；**42 个文件带 prefers-reduced-motion 分支（100% 覆盖动画文件）**。**零动效库**：不用 framer-motion、无 spring 配置——CSS keyframes + WAAPI（workspace 行重排用 WAAPI FLIP：`ui-workspace/src/client/rows/AnimatedRows.tsx`）。Toast 用 lv3 影 + 1000ms 定时淡出。
- **图标**：**281 个自绘 SVG + 1px 描边**（`ui-primitives/src/icons/index.tsx`，`ICON_REGULAR_STROKE=1`、强调档 1.3，currentColor，16×16 viewBox，圆帽圆角）——零图标库依赖、细线图标是"高级感"的关键一笔；品牌鲸鱼标有 hover 游泳微动画；另有 FileTypeIcon/PermissionIcon/SiteGlyph 专用集。
- 按钮（`Button.module.css`）：无投影、无发光；primary = 实底+hover 换色；ghost = hover alpha 洗色；outline = 0.5px 边。发送钮 34px 圆、品牌蓝、白箭头。

**我们做法**：实色 1px 边框 + 单档重投影 `0 6px 20px rgba(0,0,0,.45)`（×8 处）；无玻璃材质（菜单/弹层全是实底 surface）；动效纪律其实不错（三档时长 + 单缓动，95% 令牌化）但只有 19 个 keyframes 且 pet.css 独立王国；图标 = 25 个 lucide 风 SVG + **残留 emoji 图标（📋×12、📎×6、⏰×5、⏸×4…）** + 大量排版字符（→×277、✕×32）；无 elevation 概念——浮层与卡片共用同一个 shadow-2。

**差距诊断**：
1. **投影重且单一**是廉价感最大单一来源：.45 alpha 的 20px 大阴影在任何 Retina 屏上都是一团灰雾；dsh 等效物 alpha .02-.05。
2. **描边+投影同时上**（composer：1px 边 + shadow-2）：双重轮廓 = "描了边的投影卡"，正是 dsh 明文禁止的组合。
3. **emoji 当图标**：emoji 是彩色位图，与单色细线 SVG 混排时风格断裂，且各平台渲染不一致（Windows 上 📋 是另一张脸）——这是"工具感/玩具感"的直接来源之一。→×277 的箭头字符同理（字重随字体走）。
4. 菜单/浮层无玻璃 blur：dsh 的 blur(40px) saturate(150%) 让浮层"浮在内容上"，我们的实底浮层"贴在内容上"。

**改造建议**：
1. tokens.css 引入 **elevation 三件套**（通道令牌安全形式）：
   ```css
   --hairline: 0 0 0 .5px rgb(var(--white-rgb) / .10);
   --elev-1: var(--hairline), 0 2px 8px rgb(0 0 0 / .18);
   --elev-2: var(--hairline), 0 8px 24px rgb(0 0 0 / .22);
   ```
   消费面：pop 菜单 elev-1、composer/模态 elev-2；**上 elevation 的组件同时删 border**（消灭双轮廓）。--shadow-2 退役。
2. 浮层玻璃：`.pop .menu` / 右键菜单加 `backdrop-filter: blur(24px) saturate(150%)` + 半透明底 `rgb(var(--bg-rgb) / .72)`（WKWebView macOS12 支持 backdrop-filter，无碍）。
3. **emoji 图标清零**：📋→icons.tsx 补 IconList/IconClipboard、⏰→IconClock、📎 已有 Paperclip、⏸→IconPause……全部走 25 个 SVG 集的扩展；箭头字符 → 替换为 IconArrowRight 或 CSS。这是一次纯替换工程，无风险。
4. keyframes 补齐品质件：reasoning 行扫光（见 3.f）、卡片入场 `scale .98→1`（我们已有 pop，扩到菜单）、composer 发送钮按压反馈。

### 3.e 布局骨架

**dsh 做法**（`ui-layout/AppFrame.module.css`、`ui-sidebar/SidebarRoot.module.css`、`ui-conversation/ConversationRoot.module.css`）：
- 三列 grid：侧栏（**264~420px 可拖，默认 280；折叠成 56px rail**，`ui-layout/src/client/columns.ts`；**8px 拖拽条**）/ 中列（min 400）/ 右栏（min 300，最大占 45%，可全屏）；视口 <1024 自动折叠侧栏；列分隔线 = 0.5px alpha。
- **macOS vibrancy 融合**：窗口透明 + sidebar 材质，侧栏列只叠**渐变洗色**（顶部 8~10% 蓝洗、底部 7~9% 蓝紫洗 + 40~50% 主题 tint）——玻璃上有极淡的色彩流动；中央列保持不透明底承载正文。
- **内容宽度自适应**：`--dsh-chat-content-width: clamp(680px, 64%×列宽, 920px)`，且**用户可拖**（列边拖拽条带跟随指针的 2px 渐变辉光指示）；composer 卡 = 内容宽 +32px。
- 侧栏节奏：rail 56px（36×36 控件盒）、面板行 min-height 36 / 圆角 12、New Session 38px elevated 按钮；折叠动画 = 150ms 冻结宽度淡出 + 滑入（不 reflow）。
- 对话流：16px 流间距；用户气泡 max-width 70% 右对齐；**assistant 无卡片直接在底面上**；统计胶囊居中悬于 composer 下方。

**我们做法**：advanced 三列 `220px/1fr/360px`、buddy 两列 `260px/1fr`、simple 单列；顶栏 34px 全宽实底 + 1px 底线；内容 720px 定宽；侧栏与对话列可拖；窗口不透明。

**差距诊断**：
1. **720px 死宽 vs clamp 自适应**：大屏（桌面 app 主场景）上 dsh 正文随窗口舒展到 920px，我们永远 720——大屏留白两侧大块空区，"窄"就是"小气"的直接来源。
2. **34px 全宽顶栏**是 Electron 网页壳时代的产物：dsh 没有顶栏，标题行融进对话列（顶空 48px 让位红绿灯），整个界面少一条横贯的"工具带"。
3. 不透明窗口 + 全宽顶栏 = 三段式"软件框"；dsh 玻璃窗 + 无顶栏 = 一体"画布"。
4. 我们的 assistant 卡片化（见 3.a/0）在布局维度再次放大：列内全是框中框。

**改造建议**：
1. `--content-max: 720px` → `min(92vw, clamp(680px, 62%, 880px))`（composer 同步 +32px）；顺带把"用户可拖内容宽"列入 backlog（dsh 的拖宽指示器是好交互，但不先做）。
2. 顶栏瘦身：34px→0（红绿灯让位已由 Tauri Overlay 处理），会话名/计数迁入对话列首行（dsh 模式）；保底方案 28px + 透明底无边线。此项改动面大，可与三模式视觉重构合并成一个弧。
3. Tauri 窗口玻璃化评估：`macOSPrivateApi: true` 已开，可试验 `window.setVibrancy('sidebar')`（tauri-plugin-decorum / wry 透明窗 + NSVisualEffectView）。若不可行，**退而求其次做"假玻璃"**：侧栏底改 2~3 层极淡渐变洗色（复刻 dsh 的蓝洗 8%），成本一天、收益立现。

### 3.f 微交互与状态

**dsh 做法**：
- **加载**：`TextShimmer` —— 渐变扫过**文字本身**（background-clip:text，1.5s，专用缓动），reduced-motion 优雅降级为实色；骨架屏底 `rgba(255,255,255,.08)` + 2s 呼吸脉冲；StateDot 转圈是**双动画对**（1.5s linear 旋转弧 + 1.5s ease-in-out 虚线呼吸）。
- **推理中**：reasoning 行 300px 渐变横扫（2.6s ease-out 循环）+ 折叠摘要滚动；推理正文用顶部渐隐遮罩（`--dsw-linear-gradient-think`）。
- **滚动条**：5px、透明轨、胶囊 thumb、**按表面重绑色**（菜单/浮层用更亮的 l2 对）；侧栏指针不在时 thumb 变透明（安静滚动条）。
- **焦点**：`:focus-visible` 2px 品牌蓝环，**pointer 模态下自动隐藏**（`data-input-modality` 区分键盘/鼠标——鼠标点击不出环，键盘导航才出）；编辑控件例外。
- 防闪白：boot-theme 在 HTML 注入期内联首帧底色脚本（dark #151517 先于 JS 画上）。
- 首帧空白态 hero：鲸鱼标 hover 游泳动画 + 26px 标题 + 模型/工作区 chip——空会话不是"空的"。

**我们做法**：spin/tree-spin-pulse 加载；无文字 shimmer；滚动条 6px thumb=--line-2（simple 模式干脆隐藏）；focus 全局 1px accent 环 + 2px 光晕（有 pointer kill-switch，方向与 dsh 一致但环更花哨）；无 boot 防闪注入（Tauri backgroundColor 兜底了窗口色，但 web 内主题切换有闪烁窗口）；EmptyHero 有 sprite logo。

**差距诊断**：加载/推理状态是"廉价感"高发区——dsh 的文字 shimmer 和扫光是 LLM 产品的"呼吸感"语言（Claude/ChatGPT 同款），我们的 spinner 转圈是 2010 年代 AJAX 语言。

**改造建议**：
1. 给流式等待/标题行加 **text shimmer**（纯 CSS，30 行，可拷贝 dsh 方案思路：`background-clip:text` + 双 stop 渐变 + 1.5s 循环 + reduced-motion 降级）。
2. reasoning 折叠行运行态加横扫渐变（我们已有 `tree-spin-pulse` 的位置直接换）。
3. 滚动条 thumb 改用 alpha 白（`rgb(var(--white-rgb)/.14)` hover .22），侧栏实现"指针不在则透明"。
4. focus 环简化为 2px 实线 accent、去掉 box-shadow 光晕（双环是"网页感"）。

### 3.g "大气感"专项

dsh 制造高级感的**克制手法清单**（按可抄性排序）：

1. **负空间叙事**：assistant 内容直接铺在底色上（无边框卡片），只有用户气泡有"形状"——对话页 90% 的面积是无框的，呼吸感由此而来。*我们：全部内容框卡片化。*
2. **玻璃与洗色**：窗口 vibrancy + 侧栏 8% 蓝洗渐变（非装饰渐变，是"材质上的光"）；菜单 blur(40px)。*我们：零玻璃零洗色。*
3. **hairline 哲学**：0.5px alpha 边 + 描边入影。所有分隔都是"一线光"，不是"一根条"。*我们：1px 实色线。*
4. **品牌色配给制**：蓝色只在发送钮/链接/选中/focus-ring 四类角色出现；onboarding 才放三色渐变（violet/blue/cyan 多停靠渐变留给"仪式时刻"）。*我们：绿色全界面泼洒。*
5. **一次性大圆角**：composer/对话框 28px + squircle——大圆角是"器物感"，小圆角是"控件感"。
6. **微动效只做小而贵**：鲸鱼 hover 游泳、reasoning 扫光、文字 shimmer、150ms 折叠淡出、账户 onboarding 的 conic 旋转描边（`borderSweep` 90°→450°）——没有一处大位移动画；速度带（100~300ms）压得很紧。
7. **字体分层**：Montserrat 300 只给品牌时刻（欢迎页标语/账户 onboarding），正文系统栈——"平时低调，出场惊艳"。

**我们已有的大气感资产**：三模式信息架构、宠物窗口（情感化设计 dsh 完全没有）、pet 的 12 个 transform 动画（品质不低）。**廉价感不是能力问题，是材质语言问题**。

---

## 4. 廉价感 TOP5 来源（按贡献度排序）

| 排名 | 来源 | 证据锚点 | 修复成本 |
| --- | --- | --- | --- |
| **1** | **实色边框卡片 + 满屏框化**：1px #2E2E2C 实线、reply-card/工具卡/面板全部框中框；assistant 内容也框 | `packages/web/src/tokens.css`（--line）、`styles/00-base.css:261`（.reply-card） | 中（一弧可完成：边框 alpha 化 + reply-card 去框） |
| **2** | **重投影**：`0 6px 20px rgba(0,0,0,.45)` 单档重影到处用，且与边框叠加 | `tokens.css`（--shadow-2）、`styles/20-composer.css:23` | 低（elevation 三件套替换 + 消费面改写） |
| **3** | **accent 能量失控 + 暖灰底**：绿色用户气泡实底 + 芯片 + 进度条 + inset 条 + focus 双环；#171716 暖黑与青蓝主题打架 | `tokens.css`（--accent 家族/--bubble-user-bg/--bg） | 低（气泡去色一天内可见效；冷调迁移一个发版） |
| **4** | **emoji/字符图标混排**：📋📎⏰⏸…彩色位图与细线 SVG 同屏；→×277 | `packages/web/src/components/*.tsx`（图标用量见 §3.d） | 中（纯替换工程，25→45 个 SVG） |
| **5** | **窄死宽 + 顶栏带 + 不透明窗**：720px 定宽、34px 全宽顶栏、#171716 实底窗口——三件事合成"Electron 网页壳"轮廓 | `styles/00-base.css:87-98`、`app-consts.tsx`、`tauri.conf.json` | 中高（布局弧：自适应宽 + 无顶栏 + 假玻璃洗色先行） |

（第 6 名候补：11/12.5px 小字重心——随 §3.b 改造顺带解决。）

---

## 5. 落地路线建议（两个弧）

**弧 A「材质升级」（纯 CSS，不动布局，1~2 天）**：
1. tokens.css：蓝调灰中性阶 + alpha 边框 + hover/active 令牌 + elevation 三件套 + tabular-nums 工具类。
2. 消费面替换：border 1px→0.5px alpha（或转 elevation）、shadow-2 退役、reply-card 去框（assistant 平铺）、用户气泡中性化。
3. 滚动条/focus 环/文字 shimmer 三件小活。
4. 验收：`tokens-conformance` 套件更新 + WKWebView computed-style 探针（吸取 0.3.78 教训：jsdom 不证画面）。

**弧 B「骨架升级」（布局弧，与三模式视觉重构合并）**：
1. content 自适应宽（720→clamp 680/62%/880）。
2. 顶栏退役（标题入列），simple/buddy/advanced 三模式统一骨架。
3. 侧栏假玻璃洗色（或 Tauri vibrancy 试验）。
4. emoji 图标清零（25→45 SVG 扩充）。

功能面（§2 TOP3）另立弧，不与视觉弧混跑。

---

## 附：两侧关键锚点速查

| 主题 | dsh | 我们 |
| --- | --- | --- |
| 令牌架构 | `deepseek-harness/packages/client/ui-theme/src/styles/design-platform.css`（static→alias→specific 三层 ~210 令牌） | `wudao-harness/packages/web/src/tokens.css`（133 行 ~40 令牌单层） |
| elevation | `ui-theme/src/styles/gradient-shadow-text.css`（hairline-in-shadow 三件套） | tokens.css `--shadow-2` 单档 |
| 圆角标准 | `deepseek-harness/docs/ui-radius.md`（6 档角色制 + 嵌套数学） | tokens.css 4 档 + 组合气泡档 |
| 样式成文法 | `deepseek-harness/docs/web-styling.md` | 散于各 css 注释 |
| 布局 | `ui-layout/src/client/AppFrame.module.css`（三列 grid + vibrancy 洗色） | `styles/50-ide.css`（三列/两列/单列） |
| composer | `ui-conversation/src/client/skeleton/InputBar.module.css`（28px 面板 + elevation-soft） | `styles/20-composer.css`（22px 胶囊 + shadow-2 + 1px 边） |
| 侧栏 | `ui-sidebar/src/client/SidebarRoot.module.css`（rail 56 ↔ 展开，150ms 折叠淡出） | `styles/50-ide.css` + `components/SessionSidebar.tsx` |
| 图标 | `ui-primitives/src/icons/`（自绘 1px stroke） | `components/icons.tsx`（25 SVG）+ emoji 残留 |
| 微动效 | `ui-primitives/src/TextShimmer.module.css`、`ui-chat/.../ReasoningRow.module.css`（扫光） | `styles/*.css` 7 个 keyframes + `pet/pet.css` 12 个 |
| 壳 | `apps/desktop/src/main.ts:202-234`（vibrancy:'sidebar' 透明窗） | `apps/desktop/src-tauri/tauri.conf.json`（Overlay 不透明窗） |
