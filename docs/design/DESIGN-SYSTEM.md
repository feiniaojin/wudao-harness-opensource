# wudao-harness 桌面端设计规范（DESIGN-SYSTEM）

> **地位**：本文件是 packages/web（Tauri 桌面壳 + web 前端）的**成文设计法**。此前设计决策散落在
> `tokens.css` 注释与 docs/research/116|117|119|120 各弧报告里（116 报告自己的诊断：「dsh 的设计语言是
> 成文法，我们的散在注释里」）——本文件把它们收编为单一权威源。
> **执法**：`packages/web/src/tokens.css` 是本文件 §2 的可执行形态；`tests/tokens-conformance.test.ts`
> `tokens-contrast.test.ts` `styles-source.ts` 是执法工具。改 token 必须两处同步（本文件 §2 表 + tokens.css），
> 迁移路线（§9）Phase 4 起由 conformance 门自动校验本文件与 tokens.css 一致。
> **适用**：主窗（简洁 / buddy / 高级三模式）、设置页、向导、宠物窗、连接态。不适用于官网（官网样式另冻结）。
> **红线**（继承既有教训，0.3.78/0.3.88）：禁 `color-mix()`（macOS 12 WKWebView 无效，静默回落
> currentColor）；透明度一律 `rgb(var(--X-rgb) / α)` 通道令牌；jsdom 只证 DOM 不证画面——任何视觉改动
> 验收必须含 WKWebView computed-style / 截图探针。

---

## 0.0 设计语言「墨玉」（2026-11-25，气质权威）

**本文件是施工细则；气质律在 [`DESIGN-LANGUAGE.md`](./DESIGN-LANGUAGE.md)（墨玉 · INK JADE），两者冲突以
该文件为准。** 起因：0.4.x 的视觉弧把「合规」做完了（令牌收编、圆角统一、间距入网格），但真机走查仍然
「塑料」——规范回答了「哪些值合法」，从没回答「悟道凭什么一眼认出来」。

墨玉替换的既有条款（细则里的旧值以下面为准，随弧逐步迁移）：

| 条款 | 旧 | 墨玉 |
| --- | --- | --- |
| §0.1/§2.1 中性阶梯 | 蓝调冷灰（B−R≥3，dsh 配方）：`#141519/#1C1D21/#25262A` 与 `#F5F6F8/#EEF0F3` | **玉灰**（G 恒为最高通道；品牌血统=官网纸色族）：`#141917/#1C2220/#242B28` 与 `#F7F9F7/#EEF3EF` |
| §2.3 accent 角色 | 五类（CTA/链接/选中/焦点/开关）+ 仪式豁免 | 五类但**收紧为「活信号」轴**：主 CTA、选中指示、键盘焦点环、活信号/进行中动作、仪式；**输入面聚焦不着色**、滚动钮/次级按钮/回执零 accent |
| §2.5 字号五档 | caption 12/ui 13/body 14/title 16/head 20 | **六档**：…/body **15**/title **17**/head **22**/**display 28**（每屏至多一个 display/head） |
| §2.5 字重 | UI 禁 700 | 同；署名降噪为 `--fw-medium` + text-3（名字只在会话首回合） |
| §2.8 elevation | 描边入影 + 两层柔光 | **每档前置 `--edge-hi` 顶光**（浮起=受光）；新增 `--inset-sh`（凹下面：单行输入/代码块） |
| §3 字体 | 代码面钉 mono；中文与英文随栈 | **CJK 人话一律比例栈**：mono 栈不承载中文（人话用人字、机器语用机字；model id/路径/命令才走 mono） |
| §4 F8 消息流 | 回合间留白 + 时间戳细线；MARKDOWN 未定块距 | **块节奏成文**：块间 12 / 标题上 20 / 列表项 4 / 表格与代码块外 12；段落之间必须为空 |
| §4 F9 回执 | 系统通知一律居中胶囊卡 | **回执（耗时/恢复/统计）= 安静 meta 行**（caption/text-3、无底无边），不是满宽卡 |
| §7.4 精灵 | 品牌绿通道、pet.css 独立王国 | **呈现四律**：落地接触影、气泡浮起、审批卡只一个青玉实底、脑光唯一常驻光（画稿不动——用户资产） |

**执法**：`packages/web/tests/design-language.test.tsx`（§L 的可执行形态，17 断言）；
`tests/arc116|117|119|120` 系钉随弧同步。**已收编的用户裁定**（不得回退）：大区同色（119）、圆角 6/8/12
（119）、行高 1.72（0.5.9）、简洁模式贴边（119c）、**欢迎页不设精灵图标**（09-15 用户令「这段文本上面的
小精灵图标去掉」——首屏的身份由 display 字号与行宽承担，不由 logo 承担）。

---

## 0.1 现状审计摘要（0.4.14 时点；后续弧已收口，仅作历史）

审计范围：`packages/web/src`（12 个 styles 文件 + tokens.css + pet.css，64 个组件文件）。方法：全文阅读 +
量化统计。**诚实结论先行：这套 CSS 的令牌化程度远高于「low」的主观印象——色值 100% 收编在 tokens.css
（styles/ 零裸 hex），间距/圆角/动效 95%+ 令牌化，!important 仅 2 处。廉价感的来源不是「乱」，而是
下面这五条尚未收口的系统性缺口。**

### 0.1 量化盘点（2026-10，v0.4.14）

| 维度 | 数据 |
| --- | --- |
| CSS 总量 | 12 sheets 5483 行 + tokens.css 175 行 + pet.css 965 行 + 入口 15 行 = **6638 行** |
| 裸 hex | styles/ **0 处**；tokens.css 47 个（合法：单一事实源）；pet.css 19 个（精灵品牌域） |
| 自定义属性 | tokens.css 32 个 + pet 域 2 个；组件内散落定义 0 |
| `var()` 消费 | ~2100 处；最高频：`--sp-2`×234、`--sp-1`×223、`--text-2`×131、`--fs-caption`×112、`--fs-ui`×96 |
| 字号消费 | caption(11px)×112 + ui(12.5px)×96 = **208/231 处（90%）在 12.5px 以下** |
| 字重 | 无令牌；散落 600×31、700×19、500×2、400×1 |
| 裸 px 字面量（styles/） | 1px×163（边框，白名单）、2px×55、16px×40、32px×28……多为尺寸类豁免值 |
| 组件 | 64 文件 19070 行；className 去重 **635 个**；行内 style 仅 11 处 |
| 渲染态 emoji | **⚠️×~100（notify() 通知前缀，系统性模式）** + ⏸×3（OS 通知标题）+ ☆★ 残留；注释里另有大量引用 |
| 渲染态文字字形 | →×55（回执句式「X → Y」）、✓✕▸▾◐×31（状态记号） |
| 幽灵令牌 | `--fs-mini` 被 95-panel-tail.css 消费 2 处但**从未定义**（静默回落继承） |
| 断点 | 仅 440/640/720 + pointer:coarse + reduced-motion，共 6 条 |
| index.html | `lang="en"`（全中文应用）、`<title>悟道Harness`（中英混排） |

### 0.2 「low」根因 Top5（按可感贡献度排序）

1. **字号重心过低（最大单项）。** UI 层 12.5px 半像素 + 90% 消费在 12.5px 以下 = 「后台工具面板」气质；
   dsh/claude.ai 消费级产品的 UI 重心是 13/14px。116 报告 §3.b 早已给出方案（ui 13 / caption 12），
   **至今未落地**。半像素 12.5px 在部分屏上字形发虚。
2. **⚠️ emoji 通知前缀 ×100。** 彩色位图 emoji 与 1.5px 细线 SVG 图标同屏 = 风格断裂（Windows 上 ⚠️ 还是
   另一张脸）。这是 116C 图标弧漏掉的最后一个系统性 emoji 位点——语义（警示）应由通知**变体制**（色 +
   前导 SVG 字形）承担，不该由文案里的位图字符承担。
3. **加载语言停留在转圈时代。** IconSpinner 转圈 + blink 硬闪光标是 2010 年代 AJAX 语言；LLM 产品的
   「呼吸感」语言（文字 shimmer、reasoning 行扫光）一件都没有。加载/等待态是廉价感高发区（116 §3.f）。
4. **焦点环双重处理 + 浮层无玻璃。** `:focus-visible` 同时画 outline + 2px 光晕 box-shadow（双环=网页感）；
   窗口级 vibrancy 已到（117 弧）但**层内浮层全是实底**——菜单「贴」在内容上而不是「浮」在内容上。
5. **层级信号单薄 + 文案混杂。** 无字重令牌（600/700 随手用）；计数数字无 tabular-nums（宽度抖动）；
   `--fs-mini` 幽灵令牌；设置页 tab「Persona/MCP」英文混排；`lang="en"`；标题「悟道Harness」中英混排。

### 0.3 已做对的资产（规范收编，禁止回退）

以下已由 116A/B/C、117、119、120 弧落地并配测试钉死，本规范**收编为成文法**，任何重构不得推翻：

- **色彩**：蓝调冷灰阶梯 `#141519/#1C1D21/#25262A`（暗）/`#F5F6F8/#FFFFFF/#EEF0F3`（亮）；发丝线三档
  黑白 alpha 叠层（`--hair-1/2/3`）；hover=alpha 洗色；accent 配给制（三主题色 × 亮暗，仅 CTA/链接/
  选中/焦点四类角色）；用户气泡中性化（去品牌色）。
- **elevation 三件套**（描边入影 + 双层极淡柔光）与「**边框与投影不同用**」律；重投影已全量退役。
- **圆角收敛 6/8/12**（119 用户裁定：与 116 报告建议的 4/8/12/16/20/28 大圆角体系**有意分岔**——用户
  点名「不统一」后收口为小圆角语言，本规范尊重该裁定）。
- **去框化**：assistant 正文平铺裸底、回合分隔=留白+时间戳细线；框只留给机器回执（工具卡/回执卡）。
- **图标**：Icon.tsx（vendored lucide 1.5px 细线，currentColor，0.9 光学缩放）+ icons.tsx 自绘 25 枚同规格。
- **间距 4px 网格** + conformance 门；**动效三档单缓动** + 全局 reduced-motion 开关；**z-index 九档表**。
- **弹层单一家族** `.scrim > .modal-card.pop-in`；**页面永不滚动**契约（滚动只在容器内）。
- **选择语言三件**（120）：分段选择=凹槽+浮起药丸（形态区分）、开关=on 才配 accent 实底、设置行=标题+
  说明+hairline。
- **对比度门**：全部文字色在所有表面上 ≥4.5:1（tokens-contrast.test.ts 执法）。

---

## 1. 设计原则（五条）

> 面向非技术用户的桌面 AI 助手（小精灵形象；场景=Excel/PPT 办公、聊天、问答）。每条原则向下约束
> §2–§8 的每一条规则；规则与原则冲突时，改规则。

**P1 · 一屏一事。** 任何一个画面只承担一个任务：简洁模式只有对话，buddy 只有会话列表+对话，高级模式
才是工作台。设置页是独立世界（左导航+表单列），绝不把设置项混进对话面。新功能想上屏，先回答「它属于
哪一屏」；答案只能是已有的一屏，否则不上屏。

**P2 · 对话即界面。** 对话流是产品本体，其余一切（工具卡、审批卡、通知、交付物）都是「到对话里做客的
卡片」。客人卡有边框（它是机器的回执），主人（正文）没有框。任何新组件先问：它是正文还是回执？
回执用卡语言（§4 F4），正文用排版语言（§4 F8）。

**P3 · 安静的容器，响亮的内容。** 容器（窗口、侧栏、面板、大区）用中性阶梯 + 发丝线，越安静越好；
内容（文字层级、状态、用户正在等的东西）靠字号/字重/语义色说话。品牌色是**配给制**稀有资源：只准出现在
主 CTA、链接、选中态、焦点环四类角色；「装饰」永远不配。大面积永远中性。

**P4 · 框是机器的回执，不是人的话。** 助手正文、用户气泡之外的一切「机器产出」（工具调用、审批请求、
错误、通知、diff）才拥有 hair-1 描边卡壳；语义染色永远低透明度（通道 α ≤ .12 底 / ≤ .45 边），文字承担
语义。全屏 90% 面积无框——呼吸感由此而来（116 §3.g 负空间叙事）。

**P5 · 状态要呼吸，动效要小而贵。** 等待/流式状态用「呼吸」语言（文字 shimmer、扫光、脉冲），不用
2010 年代转圈；一切交互动效 120–240ms、快出慢停、只动 opacity/transform；没有大位移动画，没有弹簧
物理，没有退出动画（挂载即入场，卸载即消失）。`prefers-reduced-motion` 一键塌缩全部动效。

---

## 2. Design Tokens（权威表）

### 2.0 令牌执法规则（不可违反）

1. **styles/ 与组件零裸色**：任何颜色只能经 `var(--X)` 或 `rgb(var(--X-rgb) / α)`。新色必须先进本表。
2. **通道同步律**：每个带透明度用法的颜色必须有 `--X-rgb` 三元组伴生令牌，改色两处同步（改色必检
   tokens-contrast 门：文字色在 bg/surface/surface-2 三面上 ≥4.5:1）。
3. **禁 `color-mix()`**（WKWebView macOS 12 红线）；`rgb(var()/α)` 现代空格语法（Safari 12.1+ 安全）。
4. **间距门**：间距只准 `--sp-*` 或 `calc()` 合成（2px 写 `calc(var(--sp-1)/2)`）；白名单字面量仅
   `0 / 1px / -1px` 及声明级光学例外（须注释锚定，如气泡 padding 10px/14px）。
5. **字号/圆角/时长门**：禁裸 px；一切经 `--fs-* / --radius-* / --dur-*`。
6. **主题律**：暗色=默认（`:root`），亮色=`[data-theme="light"]` 整块覆写；accent=`[data-accent]` 三选
   （black/blue/green）× 亮暗分叉（green 亮色有专值、blue 暗色有专值）。

### 2.1 色彩 — 中性阶梯与文本（暗色默认 / 亮色覆写）

**表面三级阶梯**（层间亮度步进 3–5，dsh 配方；大区同色画布，浮起小卡才用步进）：

| Token | 暗色值 | 亮色值 | 角色 |
| --- | --- | --- | --- |
| `--bg` | `#141519` | `#F5F6F8` | 窗口画布；页面级大区（会话流域、文件树域、侧栏）一律同色 |
| `--surface` | `#1C1D21` | `#FFFFFF` | 卡面 / **浮层专用底**（菜单、弹窗、toast、composer 卡） |
| `--surface-2` | `#25262A` | `#EEF0F3` | 卡内嵌面（+1 档）、行 hover、卡片内小条 |

**文本三级**（三档全表面 ≥4.5:1）：

| Token | 暗色 | 亮色 | 角色 |
| --- | --- | --- | --- |
| `--text-1` | `#EAEAE6` | `#1A1A18` | 正文、标题、强调数据 |
| `--text-2` | `#A6A6A0` | `#52524E` | 次级说明、工具卡正文、muted |
| `--text-3` | `#94948E` | `#6B6B65` | 时间戳、caption、占位符、组头 |

**发丝线三档 + hover 洗色**（黑白 alpha 叠层，同一条边在任何表面自动协调）：

| Token | 暗色 | 亮色 | 角色 |
| --- | --- | --- | --- |
| `--hair-1` | `rgba(255,255,255,.07)` | `rgba(0,0,0,.08)` | 静态分隔、卡片描边 |
| `--hair-2` | `rgba(255,255,255,.13)` | `rgba(0,0,0,.14)` | hover/强调边、输入框描边 |
| `--hair-3` | `rgba(255,255,255,.22)` | `rgba(0,0,0,.22)` | 滚动条 thumb、最强调分隔 |
| `--hover` | `rgba(255,255,255,.08)` | `rgba(0,0,0,.05)` | rest 已是 surface-2 时的再亮半档洗色 |

**画布律**（119 弧，成文）：bg 上的行/钮 hover 一律 `--surface`（+1 档）；surface-2 只留给卡内嵌面。
分界只靠发丝线，不靠色块。

### 2.2 色彩 — 语义色（红律 / 琥珀律 / 绿律）

| Token | 暗色 | 亮色 | 通道 | 用途（枚举制，别处禁用） |
| --- | --- | --- | --- | --- |
| `--ok` | `#4ADE80` | `#146C38` | `74 222 128` / `20 108 56` | 成功回执、diff 新增、完成态、就绪点 |
| `--warn` | `#FBBF24` | `#92600A` | `251 191 36` / `146 96 10` | 审批/确认卡、警示行、缺端点 |
| `--danger` | `#F87171` | `#C81E1E` | `248 113 113` / `200 30 30` | 错误卡、diff 删除、需确认徽标、拒绝 hover |

**染色纪律**：语义**文字**直接用 token；语义**底/边**一律通道弱形——底 `rgb(var(--X-rgb)/.07~.12)`、
边 `rgb(var(--X-rgb)/.3~.45)`；diff 行底 .1、词级高亮 .3。大面积满饱和语义色禁止。
`--bubble-user-bg/ink`：用户气泡中性对（暗 `rgba(255,255,255,.09)`/`#EAEAE6`；亮 `#E9EAEF`/`#1B1C22`）。

### 2.3 色彩 — accent（配给制，三选 × 亮暗）

默认 green。**角色配额（全枚举）**：① 主 CTA 实底（发送钮/允许/primary 按钮）② 链接色 ③ 选中态
（菜单行 .on、侧栏 inset 条、键盘选中描边）④ 焦点环 ⑤ on 态开关。第 ⑥ 类「仪式时刻」（向导进度条）
是唯一豁免。计数徽字、进度条、hover、装饰**一律不配**。

| data-accent | 主题 | `--accent` | `--accent-ink` | `--accent-rgb` |
| --- | --- | --- | --- | --- |
| green（默认） | 暗 | `#12A874` | `#141519` | `18 168 116` |
| green | 亮 | `#0B7A55` | `#FFFFFF` | `11 122 85` |
| blue | 亮 | `#2F54EB` | `#FFFFFF` | `47 84 235` |
| blue | 暗 | `#6C8CFA` | `#141519` | `108 140 250` |
| black | 暗 | `#E8E8E4` | `#141519` | `232 232 228` |
| black | 亮 | `#111111` | `#FFFFFF` | `17 17 17` |

`--accent-weak`（选中底染）= accent hex + `1A` 尾。swatch 身份通道：`--swatch-ink-rgb 17 17 17` /
`--swatch-royal-rgb 47 84 235` / `--swatch-jade-rgb 18 168 116`（选项自己的身份色，不随运行时漂移）。

### 2.4 色彩 — 代码语法 / 覆盖层 / 宠物域

| Token | 暗色 | 亮色 |
| --- | --- | --- |
| `--tok-key` | `#c678dd` | `#a626a4` |
| `--tok-str` | `#98c379` | `#41803E` |
| `--tok-com` | `#848e9a`（italic） | `#6f7076` |
| `--tok-num` | `#d19a66` | `#986801` |
| `--tok-fn` | `#61afef` | `#325FDE` |
| `--overlay` | `rgba(4,6,9,.72)` | `rgba(23,23,22,.5)` |
| `--shade` | `#000000`（向导毛玻璃混黑操作数） | 同 |
| `--bg-rgb` | `20 21 25` | `245 246 248` |
| `--pet-accent` / `--pet-accent-ink` | `14 159 110` / `20 21 25`（宠物域品牌绿，不随 data-accent 摆动） | 同 |

### 2.5 字号 / 行高 / 字重（★ 本规范的核心变更）

**字号五档**（整体重心 +1px，消灭半像素；caption 11→12、ui 12.5→13）：

| Token | 旧值 | **新值** | 行高令牌（新值） | 角色 |
| --- | --- | --- | --- | --- |
| `--fs-caption` | 11px | **12px** | `--lh-caption: 1.4`（旧 1.35） | 时间戳、徽标、meta、mono 数据行 |
| `--fs-ui` | 12.5px | **13px** | `--lh-ui: 1.4`（旧 1.35） | UI 控件、菜单行、设置行标题、次级正文 |
| `--fs-body` | 14px | 14px（不变） | `--lh-body: 1.55` | 对话正文、输入框、表单主文 |
| `--fs-title` | 16px | 16px（不变） | `--lh-title: 1.4` | 卡片 h3、区段标题、弹窗标题 |
| `--fs-head` | 20px | 20px（不变） | `--lh-head: 1.3` | hero 标题、向导 h2、页面大标题 |

- **`--fs-mini` 退役**（幽灵令牌，2 处消费迁 `--fs-caption`）。**不再新增档位**；五档不够时用字重/颜色分层。
- markdown 标题降档：h1/h2 = `--fs-title`（不再向上一档）；代码块/行内码 = `calc(var(--fs-body) - 2px)`。
- **字重三档（新增）**：`--fw-regular: 400` / `--fw-medium: 500` / `--fw-strong: 600`。UI chrome 禁 700；
  700 仅保留两处：`.md .bold`（markdown 强调）与错误首行。现状 19 处 700 迁 600（Phase 2）。
- **数字工具类（新增）**：`.num { font-variant-numeric: tabular-nums; }`——一切计数、token 统计、耗时、
  上下文水位、模型 ctx 值必须挂 `.num`（现状仅 3 处 provider 表在用）。

### 2.6 间距（4px 基，网格制）

`--sp-1:4px / --sp-2:8px / --sp-3:12px / --sp-4:16px / --sp-5:20px / --sp-6:24px / --sp-8:32px`
（sp-7 有意缺档）。档位语义：**组件内 1–2 档；组件间 2–3 档；区段间 6–8 档**。2px 轴距写
`calc(var(--sp-1) / 2)`。光学例外（气泡 `10px 14px`、chip 内文 `1px 5px`）维持声明级白名单，注释锚定。

### 2.7 圆角（三档 + 圆）

| Token | 值 | 角色 |
| --- | --- | --- |
| `--radius-sm` | 6px | chip / 小件 / 徽标 / 控件（.ctl/.fv-btn/钮） |
| `--radius-md` | 8px | 卡面：卡片、工具卡、输入条卡、气泡（`--radius-bubble` 同值语义档） |
| `--radius-lg` | 12px | **浮层专用**：菜单、弹窗、toast、命令面板、下拉 |
| 圆 | `50%` | 发送钮、跳底钮、状态点、头像（唯一合法「胶囊」，`999px` 禁用） |

**嵌套律**：内圆角 = max(`--radius-sm`, 外圆角 − inset)。**直角（0）仅全出血容器**（页面、侧栏、主列边界）。
（119 用户裁定维持小圆角语言；不引入 16/20/28 大圆角体系。）

### 2.8 阴影 — elevation 三件套（浮起=描边+微光，不是投影）

| Token | 值（暗色；亮色描边翻黑，配方同） | 角色 |
| --- | --- | --- |
| `--elev-1` | `0 0 0 .5px rgba(255,255,255,.09), 0 2px 6px rgba(0,0,0,.05), 0 0 12px rgba(0,0,0,.02)` | 小浮件：选中药丸、图例、开关 thumb |
| `--elev-2` | `…(.11) + 0 4px 16px(.05) + 0 0 24px(.03)` | 菜单、composer 卡、下拉、toast |
| `--elev-2-soft` | 去描边形态（focus/dragover 配 accent 环用） | composer 聚合态 |
| `--elev-3` | `…(.13) + 0 8px 24px(.05) + 0 0 40px(.04)` | 模态、向导、命令面板 |

**成文律**：①凡消费 `--elev-*` 的表面 `border: 0`（描边已在影里，双重轮廓禁止）；②**只有浮层配影**——
内容卡（工具卡、回执卡、provider 卡）用 hair-1 描边**不带影**；③禁一切自造 box-shadow 投影。

### 2.9 焦点环（唯一规则，★ 简化）

```css
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
:focus:not(:focus-visible) { outline: none; }      /* 程序性聚焦不出环 */
html.input-pointer :focus-visible { outline: none; } /* 指针上下文门（456 号报障）保留 */
```

**halo（box-shadow 光晕）退役**——双环是「网页感」残源。例外两条：①代码编辑器全窗输入面以光标为指示
（无环，现状保留）；②composer 卡以 `:focus-within` accent 环为指示（textarea 无环，现状保留）。

### 2.10 动效

| Token | 值 | 用途 |
| --- | --- | --- |
| `--dur-fast` | 120ms | hover/按压/显影/入场小件 |
| `--dur-med` | 180ms | 菜单/弹窗入场、进度线、面板折叠 |
| `--dur-slow` | 240ms | spin 循环、大浮层 |
| `--ease` | `cubic-bezier(.2,.8,.2,1)` | 唯一缓动（快出慢停） |

- 循环周期（whitelist）：spin 240ms / blink 1s / shimmer 1.5s / reasoning 扫光 2.6s / 骨架呼吸 2s。
- **入场=挂载即动画（pop/fade/toast-in），无退出动画**；只动 `opacity / transform`。
- 全局单块 `@media (prefers-reduced-motion: reduce)` 收编一切动画（表尾，inkline-global 钉）。
- 现有 keyframes 全集（主窗）：`fade / pop / spin / blink / toast-in / msg-ai-fade / tree-spin-pulse` +
  pet 域 12 枚（pet.css 独立王国，合法）。**新增（Phase 3）**：`shimmer`（文字渐变扫过，
  `background-clip:text`）、`sweep`（reasoning 行横扫）。

### 2.11 z-index 九档（新浮层必须入档，禁裸数字）

`--z-jump:4 < --z-float:5 < --z-toggle:6 < --z-legend:20 < --z-ws-menu:26 < --z-modal:30 <
--z-ctx-menu:36 < --z-palette:40 < --z-wizard:60`。同层 click-away backdrop = `calc(主层 - 1)`。

### 2.12 玻璃（浮层材质，★ 新增）

| Token | 值 |
| --- | --- |
| `--glass-fill` | `rgb(var(--bg-rgb) / .72)` |
| `--glass-blur` | `blur(24px) saturate(1.5)` |

应用于**层内浮层**（`.menu` / `.slashmenu` / `.search-pop` / `.mcm-drop` / `.settings-toast` /
`ctxmeter-legend`）：底改 `--glass-fill`，加 `-webkit-backdrop-filter: var(--glass-blur)` **和**
`backdrop-filter: var(--glass-blur)` 双写（WKWebView macOS 12 走 -webkit- 前缀）。`.modal-card` 家族
**保持实底 surface**（模态是「换世界」不是「浮在世界上」，且 scrim 已压暗）。窗口级 vibrancy（117 弧
`html.glass`）不动——性能律不变：会话流/composer/工具卡保持实底，60fps 重绘不落玻璃。

### 2.13 完整 `:root` 参考实现（权威值清单，可直接对拍 tokens.css）

```css
:root, [data-theme="dark"] {
  --bg:#141519; --surface:#1C1D21; --surface-2:#25262A;
  --text-1:#EAEAE6; --text-2:#A6A6A0; --text-3:#94948E;
  --hair-1:rgba(255,255,255,.07); --hair-2:rgba(255,255,255,.13); --hair-3:rgba(255,255,255,.22);
  --hover:rgba(255,255,255,.08);
  --accent:#12A874; --accent-ink:#141519; --accent-weak:#12A8741A;
  --bubble-user-bg:rgba(255,255,255,.09); --bubble-user-ink:#EAEAE6;
  --ok:#4ADE80; --warn:#FBBF24; --danger:#F87171;
  --accent-rgb:18 168 116; --ok-rgb:74 222 128; --warn-rgb:251 191 36;
  --danger-rgb:248 113 113; --bg-rgb:20 21 25;
  --swatch-ink-rgb:17 17 17; --swatch-royal-rgb:47 84 235; --swatch-jade-rgb:18 168 116;
  --content-max:clamp(680px, 64%, 920px);
  --shade:#000000;
  --font:-apple-system, "PingFang SC", "SF Pro Text", sans-serif;
  --tok-key:#c678dd; --tok-str:#98c379; --tok-com:#848e9a; --tok-num:#d19a66; --tok-fn:#61afef;
  --fs-caption:12px; --fs-ui:13px; --fs-body:14px; --fs-title:16px; --fs-head:20px;   /* ★ 改 */
  --lh-caption:1.4; --lh-ui:1.4; --lh-body:1.55; --lh-title:1.4; --lh-head:1.3;      /* ★ 改 */
  --fw-regular:400; --fw-medium:500; --fw-strong:600;                                  /* ★ 新 */
  --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px; --sp-5:20px; --sp-6:24px; --sp-8:32px;
  --dur-fast:120ms; --dur-med:180ms; --dur-slow:240ms; --ease:cubic-bezier(.2,.8,.2,1);
  --radius-sm:6px; --radius-md:8px; --radius-lg:12px; --radius-bubble:8px;
  --z-jump:4; --z-float:5; --z-toggle:6; --z-legend:20; --z-ws-menu:26;
  --z-modal:30; --z-ctx-menu:36; --z-palette:40; --z-wizard:60;
  --elev-1:0 0 0 .5px rgba(255,255,255,.09), 0 2px 6px 0 rgba(0,0,0,.05), 0 0 12px 0 rgba(0,0,0,.02);
  --elev-2:0 0 0 .5px rgba(255,255,255,.11), 0 4px 16px 0 rgba(0,0,0,.05), 0 0 24px 0 rgba(0,0,0,.03);
  --elev-2-soft:0 4px 16px 0 rgba(0,0,0,.05), 0 0 24px 0 rgba(0,0,0,.03);
  --elev-3:0 0 0 .5px rgba(255,255,255,.13), 0 8px 24px 0 rgba(0,0,0,.05), 0 0 40px 0 rgba(0,0,0,.04);
  --mono:ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
  --overlay:rgba(4, 6, 9, .72);
  --glass-fill:rgb(var(--bg-rgb) / .72);                                              /* ★ 新 */
  --glass-blur:blur(24px) saturate(1.5);                                              /* ★ 新 */
}
[data-theme="light"] {
  --bg:#F5F6F8; --surface:#FFFFFF; --surface-2:#EEF0F3;
  --text-1:#1A1A18; --text-2:#52524E; --text-3:#6B6B65;
  --hair-1:rgba(0,0,0,.08); --hair-2:rgba(0,0,0,.14); --hair-3:rgba(0,0,0,.22);
  --hover:rgba(0,0,0,.05);
  --ok:#146C38; --warn:#92600A; --danger:#C81E1E;
  --ok-rgb:20 108 56; --warn-rgb:146 96 10; --danger-rgb:200 30 30; --bg-rgb:245 246 248;
  --bubble-user-bg:#E9EAEF; --bubble-user-ink:#1B1C22;
  --elev-1:0 0 0 .5px rgba(0,0,0,.09), 0 2px 6px 0 rgba(0,0,0,.04), 0 0 12px 0 rgba(0,0,0,.02);
  --elev-2:0 0 0 .5px rgba(0,0,0,.11), 0 4px 16px 0 rgba(0,0,0,.05), 0 0 24px 0 rgba(0,0,0,.03);
  --elev-2-soft:0 4px 16px 0 rgba(0,0,0,.05), 0 0 24px 0 rgba(0,0,0,.03);
  --elev-3:0 0 0 .5px rgba(0,0,0,.13), 0 8px 24px 0 rgba(0,0,0,.05), 0 0 40px 0 rgba(0,0,0,.04);
  --tok-key:#a626a4; --tok-str:#41803E; --tok-com:#6f7076; --tok-num:#986801; --tok-fn:#325FDE;
  --overlay:rgba(23, 23, 22, .5);
}
/* accent 六块分叉（值见 §2.3 表，照抄现状 tokens.css 151–174 行，不改） */
```

---

## 3. 字体栈

```css
--font: -apple-system, "PingFang SC", "SF Pro Text", sans-serif;   /* UI 与正文 */
--mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; /* 代码/数据 */
```

规则：
1. **中文优先的系统栈**（macOS 主平台 PingFang SC；Windows 回落 Microsoft YaHei 由 sans-serif 兜底——
   如需显式，在栈尾追加 `"Microsoft YaHei"` 一次，Phase 4 评估）。不引入外部字体文件（零依赖红线；
   HarmonyOS Sans/MiSans 品牌字列为 Phase 4 可选实验，仅限 hero/向导仪式位，默认不做）。
2. **正文=proportion 栈，代码/数据=mono 栈**：body 骑 `--font`；一切代码面（工具卡、文件树、diff、
   editor、状态条、组头）**显式钉 `--mono`**，绝不靠继承（M64 §4 mono 审计律）。
3. 中英混排：产品名「悟道Harness」中的英文部分保留（品牌词）；**普通 UI 词一律中文**（§6）。
   数字与英文缩写（API/URL/MCP）随所在栈，不另设。
4. `html lang="zh-CN"`（index.html 现状 `en`——Phase 1 修正；影响 Han 字形选择与读屏发音）。

---

## 4. 组件规范（十个族）

> 现有 64 个组件文件 / 635 个 className 全部归入以下十族。新组件必须落族；族外新样式需先改本节。
> 每族给出：结构（DOM 骨架）→ 状态 → 令牌消费 → 禁令。

### F1 按钮

| 变体 | 类 | 结构/尺寸 | 状态 |
| --- | --- | --- | --- |
| 主 CTA | `button.wudao.primary` | surface 换 **accent 实底** + `--accent-ink` 字，radius-sm，padding `sp-1 sp-3` | hover `brightness(1.08)`；active `brightness(.88)`；disabled `opacity:.45` |
| 次级 | `button.wudao` | `--surface` 底 + hair-1 边 + text-1 | hover hair-2 边 + text-1；active 压暗 |
| 危险 | `button.wudao.danger` | danger 描边 + danger 字（不实底） | hover 底 `rgb(danger/.1)` |
| 圆形提交 | `.send` / `.jump-bottom` | 34/36px 圆，accent 实底 | 同主 CTA 三态；`.off` opacity .4 |
| 图标钮 | `.icobtn` / `.tb-changes` | 26px 方，radius-sm，text-3 | hover surface+text-1；无图标底色 |
| 幽灵动作 | `.recall` `.detach` `.sb-act` `.sb-follow` `.session-del` | 无底无边 text-3 caption | **hover 显影**（行 hover 常显）；hover 色升 text-1 或语义色 |

规则：按钮高度三档 24（chip 形）/ 28（.ctl 形）/ 34（主 CTA 圆）；**禁止第五种按钮壳**；全站唯一按压律
hover 亮 `brightness(1.08)` / active 暗 `brightness(.88)`；disabled 一律 `opacity .45~.55 + cursor:default`。

### F2 输入

| 变体 | 类 | 说明 |
| --- | --- | --- |
| 单行控件 | `.ctl` | 28px 高 + hair-1 边 + radius-sm + surface 底 + `--fs-ui`；hover hair-2；focus accent 边；disabled .5 |
| 密钥/路径 | `input.wudao-input.key-input` | `.ctl` 几何 + **mono**（粘贴的数据是代码） |
| 多行 | `textarea.composer-ta` / `.mem-edit textarea` | 无边框，卡壳承载 focus（composer `:focus-within` accent 环）；正文栈 |
| 开关 | `input.wudao-switch` | 36×20，appearance:none 保留语义；off=hair-3；**on=accent 实底**（状态才配颜色）；thumb 16px 圆 + elev-1 |
| 搜索行 | `.sb-search` / `.tree-filter` | 26px 安静行，hover 才浮出 surface |

规则：输入框 focus **永远 accent**（边或环，一者即可，禁双画）；placeholder=text-3；**表单控件必须显式
钉字体**（`font-family:inherit` 起步，数据面钉 mono）。

### F3 卡片（机器回执的容器）

| 形态 | 类 | 底/边/角 |
| --- | --- | --- |
| 工具卡/回执卡 | `.toolcard` `.act` `.toolgroup` | surface 底 + hair-1 边 + radius-md，**无影**；头行 32px（状态点+名称+mono 参数+chevron） |
| 语义染卡 | `.approval` `.permission-card`（warn 染）、`.ask-card` `.approval.agent-root`（accent 染） | 底 `rgb(X/.06~.07)` + 边 `rgb(X/.3)` + radius-md；列内居中，宽帽 `content-max+32` |
| 错误卡 | `.simple-error` | danger 弱边 .4；标题 danger、正文 text-1 |
| 设置卡 | `.provider-card` `.market-row` `.plugin-entry` `.sch-row` | surface + hair-1 + radius-md；invalid 整卡 opacity .55；draft 虚线边 |
| 数据面板 | `.panel` | 左发丝线列 + 34px panel-head + 发丝线分隔行列表（**非卡片堆**） |
| 大浮卡 | `.modal-card`（+ `.pvd/.mcm/…`） `.wiz` `.connect-card` | surface + radius-lg + **elev-2/3，无边** |

规则：卡内嵌面一律 surface-2（+1 档）；卡片 hover 只升边不升底；**语义染卡禁满饱和底**。

### F4 列表行

统一行语言：`.sb-i`（32px 侧栏行）/ `.menu-item`（26px）/ `.setrow`（设置行）/ `.act-row`（32px 工具行）/
`.pickrow` / `.search-item` / `.branch-row` / `.mem-row` / `.model-read-row`。

- 结构：`[状态点/图标] 主文（flex:1 + 三件套省略） [meta caption] [尾徽/动作]`。
- 状态：rest 透明底 text-2；hover `--surface`（画布律 +1 档）+ text-1；**选中 = accent-weak 底 + text-1 +
  （侧栏）inset 2px accent 条 / （菜单）accent 字重 600**；键盘选中 = accent 描边。
- 列表分隔 = 相邻发丝线（`> * + *`），**不是卡片堆**；行内动作 hover 显影（F1 幽灵钮）。

### F5 标签 / chip / 徽标

| 形态 | 类 | 规格 |
| --- | --- | --- |
| 控件 chip | `.chip`（+.on/.sel/model/interrupt/…） | 24px 高、radius-sm、hair-1 边、bg 底、600 字重 `calc(ui-1)`；选中=中性 surface-2+hair-2+text-1（**芯片不是状态墙**）；composer 内=无边安静形 |
| 状态徽标 | `.sb-unread` `.sb-await` `.sch-badge` `.mem-badge` `.wizard-badge` `.spoof-badge` | 16–18px、radius-sm、caption 600；语义对（text X + 边/底 `rgb(X/.1~.3)`）；**徽标不配 accent 实底**（未读/等待除外——恰一枚状态徽标律） |
| 文件 chip | `.hist-file-chip` `.file-card` `.img-thumb` | surface-2 + hair-1 + radius-sm + 名称省略 + 尺寸 caption |
| 分组头 | `.sb-g` `.mgroup` `.lang-head` `.session-pg` | caption + mono + letter-spacing .04em + text-3；非首组发丝线 |

### F6 弹层

**单一家族**：`.scrim > .modal-card.pop-in`（模态）与 `.menu`（轻浮层，Phase 2 起挂玻璃 §2.12）。
宽帽纪律：confirm 480px；宽卡（模型配置/改动/电脑操作/定时）620px；provider 详情 `min(46rem, 100vw-sp-8)`；
高帽 `calc(100dvh - var(--sp-8))`，卡内自滚（`.body/.pvd-body/.pc-scroll`）。菜单行 26px、min-width 180px
（ctx 菜单钉 224px）；kbd 提示右贴 `.menu-kbd`。入场：模态 `pop`（med）+ scrim `fade`；菜单/下拉 `pop`
（fast）。**无退出动画**。Esc 关闭；scrim 点击关闭；viewport 夹取（ctx 菜单 clamp 公式现状保留）。

### F7 导航 / 骨架件

- **顶栏 `.topbar`**：34px 拖拽条带，透明底 + hair-1 下缘；左 84px 桌面壳红绿灯让位；`tb-name`（ui 档 500）
  + `tb-run`（mono caption 徽行）+ 右缘 icobtn 簇（新对话/改动/电脑操作/定时/会话/主题/设置）。
- **状态栏 `.statusline`**：28px 底缘行，mono caption text-3，段间 `·` 分隔；缺数据的段**整体不渲染**；
  busy 段右贴 accent。
- **设置左导航 `.set-nav`**：180px；tab 行=侧栏行语言（选中 accent-weak + **字重 600**，无 inset 条）。
- **分段选择 `.segctl`**：凹槽轨道 surface-2 + radius-md + 选中浮起药丸（surface+elev-1+600）——**多选一
  的唯一形态**；二元状态用 `.wudao-switch`；两者不得互换。
- **中栏 tab `.tabbar`**：mono caption 标签行 + 激活 hair-2 下缘。

### F8 消息流（对话面四种形态）

| 形态 | 结构 |
| --- | --- |
| 用户气泡 `.msg-user > .bub` | 右对齐、宽帽 78%、`--bubble-user-bg/ink`、radius-bubble 8px、padding `10px 14px`（光学例外）、fs-body |
| 助手回复 `.msg-a` | **裸底平铺无框**：sig 头（16px 精灵肤帧 + 署名 600 text-2）+ `.reply-card`（纯排版）+ `.reply-meta` 回合收尾（hair-1 上缘 + 时间戳 caption） |
| 工具/回执卡 | F3（框是机器的语言） |
| 系统通知 `.notice-bub` | 居中 surface-2 小胶囊卡（radius-md），text-2 caption；语气由**变体制**（§6.4）承担 |

markdown（`.md`）：标题 data-level 1–2=title 档；表格=卡内横滚不折行；行内码=chip 五件套（surface-2+
hair-1+radius-sm+mono+tok-str）；引用=左 2px hair-1 线。回合分隔=**留白（回合间 ~36px > 回合内 ~24px）+
时间戳细线**，不是边框。

### F9 状态与反馈

- **横幅 `.banner`**：warn 染条带（`rgb(warn/.12)` + hair-1 下缘）；quiet 变体=mono caption 无底条（自愈型
  状态降级用）。
- **Toast `.settings-toast`**：右下角浮卡，surface + radius-lg + elev-2 + 玻璃（Phase 2）；`data-variant`
  三态 info/success/error（§6.4）；4s 自动消失 + 点击消失 + 上限 3 条。
- **回合状态 `.turnstatus`**：单行安静头（spinner/呼吸 + label 600 + 中性时钟）；Phase 3 起 spinner 位
  换 **shimmer**。
- **进度线 `.todo-bar`/`.wiz-bar`**：2px 线 + `--dur-med` 宽度过渡；完成度=**ok 语义色**；向导步进=accent
  （仪式豁免，全站唯一）。
- **等待光标 `.live-answer .caret`**：accent `▌` + 1s steps(1) 硬闪（终端节拍，保留）。
- **加载三档**：行内 spinner（现状，保留于非文本位）→ **文字 shimmer（Phase 3 新增，流式等待态唯一新语言）**
  → reasoning 扫光（Phase 3）。

### F10 空态与仪式

- **欢迎 hero `.hero`**：居中列——64×40 精灵整帧 logo（肤随 `data-pet-skin`）+ `fs-head` 标题 + text-3
  副文（收益向文案 §6）+ 幽灵双入口（继续上次会话/从历史会话提问，hair-2 描边静、hover accent）。
  **无预填 chips**（用户令 167）；「等你授权」点名行零噪音门（无等待零渲染）。
- **向导 `.wiz`**：唯一 accent 进度条仪式位 + mono 步进号 `01/06` + `pop-in` 入场；卡片=modal 家族。
- **连接态 `.connect-card`**：居中 surface+radius-lg+elev-2，三态（连接中 spinner/认证失败/断开）+ 底部
  mono meta 行。

---

## 5. 布局规范

### 5.1 窗口与滚动契约（铁律）

**页面永不滚动**（`html,body{overflow:hidden}`）。滚动只发生在命名容器：`.chat`（会话流）、`.set-body`
（设置列）、`.modal .body`（弹层内滚）、`.sb-list`（侧栏）、`.panel-list`（时间线）、卡片内滚区
（`.act-body`/`.cmd`/`.result` 帽）。新状态想顶出视口，自己开滚动区。

### 5.2 App 骨架（三段式）

```
.app（flex column, 100% 高）
├─ .topbar    34px  flex:none   透明拖拽条带 + hair-1 下缘；桌面壳左让 84px
├─ 内容区     flex:1 min-height:0   ← 三模式骨架（5.3）其一
└─ .statusline 28px flex:none   mono caption 底缘行 + hair-1 上缘
```

### 5.3 三模式骨架

| 模式 | 骨架 | 关键尺寸 |
| --- | --- | --- |
| 简洁 `.simple`（新手默认） | 单列：`.chat`（flex:1）+ `.inputarea` | chat/composer 满宽−左右 sp-4；chat 圆角 md、上下 hair-1 分界；滚动条隐藏（终端式）+ jump-bottom 兜底 |
| Buddy `.buddy` | 两列 grid：侧栏 + 主列 | `grid-template-columns: var(--buddy-w,260px) 1fr`；侧栏 hair-1 右缘；折叠钮骑线 16px；列宽可拖（grid 过渡 med）；侧栏/会话流常显 6px 细滚动条（thumb hair-3 圆帽） |
| 高级 `.ide` | 三列 grid：文件树 + 中栏预览 + 会话列 | `var(--tree-w,220px) var(--mid-w,1fr) var(--chat-w,360px)`；拖条 4px（hover=--hover 洗色）；中栏=tabbar+viewer；右列 hair-1 左缘 |

侧栏内部（buddy）：新对话钮 28px → 搜索行 26px → 日期分组行 32px（间隙 2px）→ 归档折叠组 → footer
（模式注记 + 设置钮 26px）。

### 5.4 内容列纪律

- 会话列/输入条/内联卡（审批/权限/追问）**同宽对齐**：`max-width: calc(var(--content-max) + 32px)`，
  `--content-max: clamp(680px, 64%, 920px)`（大屏舒展到 920，窄窗回落 680——「窄死宽」是廉价感主源，
  116B 已修，维持）。简洁模式例外：满宽−sp-4（新手贴边令 119c）。
- 设置表单列同帽 `content-max+32`，列内居中。
- **留白承担回合分隔**：回合间 `sp-8+sp-2` vs 回合内 `sp-2`（≈36 vs 24px 上下文）。

### 5.5 设置页骨架

`.settings-page > .set`：左 `.set-nav` 180px（hair-1 右缘）+ 右 `.set-body`（唯一滚动列，
`scrollbar-gutter:stable` 防 WIDTH 漂移，padding `sp-6 sp-8`）。区段 `.set-sec` 间 `sp-8` 节奏；
`h3.set-title` = title 档 600 + letter-spacing −0.2px。设置行 `.setrow` = 标题+说明（caption 次行）左 /
控件右 / 发丝线分隔。

### 5.6 响应式断点（桌面优先，仅兜底）

| 断点 | 行为 |
| --- | --- |
| ≤720px | 模型行降两列；provider 单列 |
| ≤640px | hint 长/短切换；provider master 满高 |
| ≤440px | 会话预览行隐藏 |
| `pointer:coarse` | 16px 图标钮命中区放大到 24px |
| `prefers-reduced-motion` | 全部动画塌缩（全局单块） |

---

## 6. 文案规范（中文为主）

### 6.1 语言与语气

- **界面文案 100% 中文**；保留原文的白名单：产品名（悟道Harness）、行业标准缩写（API / URL / MCP /
  Excel / PPT / token）、命令名（/resume 等斜杠命令本身）。设置 tab「Persona」改「人设」（Phase 2）。
- 语气：**亲切但克制**——像靠谱的同事，不像营销号。称呼用户为「你」；自称「我」。禁感叹号（错误提示
  尤其）、禁卖萌叠词、禁「抱歉给您带来不便」式客服腔。
- **收益向不露实现词**（产品令）：说「做成 Excel 表格」不说「调用 make_xlsx 组件」；说「岔开」不说
  「fork」；说「等你授权」不说「permission blocked」。

### 6.2 按钮动词表（全站封闭集）

| 语境 | 用词 | 禁用 |
| --- | --- | --- |
| 确认执行 | **允许 / 继续 / 保存 / 添加 / 应用** | 确定、OK、好的 |
| 取消 | **取消**（可带键注「取消 (Esc)」） | 关闭×（仅 toast/标签用图标钮） |
| 破坏性 | **删除 / 放弃 / 拒绝**（danger 变体 + 行内二次确认） | 确认删除 |
| 导航 | **上一步 / 下一步 / 跳过 / ← 返回** | back |
| 收执 | **知道了 / 稍后 / 用磁盘内容重开 / 转入后台 / ↩ 撤回** | — |

主按钮永远动词开头；成对按钮=动词对（允许/拒绝、保存/取消、覆盖保存/放弃）；**单按钮弹窗用「知道了」**。

### 6.3 句式

- **回执**（操作成功的短通知）：`X → Y —— 备注`。例：`模型 → deepseek-chat — 下一轮生效`。
  `→` 允许出现在句内（数据流语义）；不作为交互 affordance（affordance 用 SVG chevron）。
- **错误**：`X 失败：{原因}`；可行动时追加破折号下一步：`X 失败：{原因}——{怎么办}`。
  例：`保存失败：密钥格式不对——请检查后重试`。错误**永不用 ⚠️ 前缀**（§6.4）。
- **通知（toast）**：单句；info=陈述、success=回执句式、error=错误句式。上限 3 条并发。
- **占位/提示**：祈使或提问，不写功能说明。例：`想到什么，直接打字吩咐我就行。`
- **标题**：名词短语不带句号；正文完整句可带句号。

### 6.4 通知变体制（替代 ⚠️ 前缀，★ Phase 2 核心工程）

`notify(text)` 升级为 `notify(text, variant)`，variant ∈ `info | success | error`：

- `error`：文字 `--danger` + 前导 12px `triangle-alert` 细线字形（Icon.tsx 已有）。
- `success`：文字 `--ok` + 前导 `check` 字形；info：text-1，无前导。
- **文案里的 ⚠️/🎉/⏳ 等前缀全部删除**（~100 处）；OS 级通知标题的 ⏸ 同步去 emoji。
- 收益：三态一眼可辨、主题令牌自动成立、emoji 位图从 chrome 清零（P3 原则）。

### 6.5 术语表（全站统一用词）

会话（非「对话/聊天记录」）· 新对话 · 恢复会话 · 追问 · 岔开（branch）· 转入后台 · 等你授权 ·
上下文（非 ctx）· 供应商（非服务商/provider）· 模型 · 推理强度（非 effort）· 权限档 · 工作目录 ·
定时任务 · 改动 · 电脑操作 · 旁问 · 插件 · 人设（Persona）· 回执（receipt）。

### 6.6 数字与单位

- 一切数字挂 `.num`（tabular-nums）；token 量 `formatTokensK`（12.3k）；耗时 `2.1s`；文件尺寸 KB/MB。
- 中文与数字/英文之间**不手动加空格**（现状惯例，维持）；日期组头「今天/昨天/更早」相对词。

---

## 7. 图标规范

### 7.1 唯一体系：内联 SVG 细线集

- **两库一规格**：`Icon.tsx`（vendored lucide-static 子集，`assets/icons/` 19 枚）+ `icons.tsx`（自绘 25 枚）。
  统一规格：viewBox 24×24、**描边 1.5px**、圆帽圆角、`currentColor`、0.9 光学缩放、aria-hidden（无障碍名
  上按钮）。同屏零落差（116C 收据钉）。
- **着色律**：图标零自带颜色——继承消费面文字色；语义位由消费面类着 `--warn/--danger`（`.ic-warn/.ic-danger`）。
- **扩充流程**：优先 vendored lucide（`scripts/vendor-icons.mjs` MANIFEST 加名 → 归一脚本跑一遍）；lucide
  没有才自绘进 icons.tsx，规格照抄。**禁装图标库依赖**。

### 7.2 emoji 裁决：chrome 清零

- **UI chrome（一切非聊天正文的渲染位）禁 emoji**——包括 toast 前缀（§6.4）、按钮、标题、徽标、banner。
  遗留清理清单（Phase 2）：`⚠️`×~100（notify 前缀）、`⏸`×3（OS 通知标题）、`☆/★` 残留、`⏳/🔑/🗑/🎉`
  注释外渲染位复查。
- **聊天正文（模型输出）与用户输入不辖**——模型说什么就渲染什么。
- 宠物精灵皮肤位图是**角色资产**不是图标，不辖。

### 7.3 文字字形白名单（渲染位）

| 字形 | 允许场景 | 禁止场景 |
| --- | --- | --- |
| `→` | 回执/说明句内（数据流语义，§6.3） | 充当可点 affordance（用 SVG chevron） |
| `·` | statusline 段分隔、meta 列表 | — |
| `✓` | 文本流内完成标记（mono 数据位）；控件位一律 IconCheck | — |
| `▸/▾` | `details.reasoning` 披露三角（CSS content 生成） | 其他披露位（复用 CSS content） |
| `▌` | 流式光标（blink 律） | — |
| `◐` | 既有 busy 标记过渡保留；Phase 3 起迁 IconSpinner/shimmer | 新增使用 |
| `✕` | 标签关闭钮（tabbar tclose）；其余关闭位用 IconClose | — |
| `↑↓⏎⌘` | 键帽注记（kbd 说明行） | — |

### 7.4 精灵形象（pet）

宠物窗与主窗头像位使用 `pet/skin-*.png` 双帧 sprite（肤=产品资产：default/sakura/lake/honey，
`data-pet-skin` 驱动）。品牌绿 `--pet-accent` 是 pet 域变量，**不随 data-accent 摆动**。pet.css（965 行、
12 个 transform keyframes）为独立合法王国，但中性面已消费主令牌（119b）——新 pet UI 皮肤同样禁裸 hex。

---

## 8. 主题：暗色默认、亮色完整、玻璃分层

1. **暗色默认**（`:root` 即暗色；`color-scheme` 跟随 data-theme 切换）；亮色 `[data-theme="light"]` 整块
   覆写（§2.13）。主题切换 body 走 fast 过渡（bg/color crossfade），子元素即刻切换（mockup 契约）。
2. **accent 三选** black/blue/green × 亮暗六块分叉（§2.3）；green 暗色为出厂默认。
3. **对比度门**（tokens-contrast.test.ts 执法，改色必跑）：text-1/2/3、ok/warn/danger、accent 作为文字
   在 bg/surface/surface-2 全表面 ≥4.5:1；ink-on-accent ≥4.5:1。**新增颜色或表面必须进这门。**
4. **玻璃分层**：窗口级 vibrancy（`html.glass`，仅桌面壳）——侧栏/导航透材质 + accent 8% 顶部洗色渐变；
   **中央内容列永远实底**（性能律）；层内浮层玻璃（§2.12，Phase 2）。浏览器标签页打开=无 glass 类=
   实底降级，零 @supports 分支。

---

## 9. 迁移路线（现状 → 规范，四阶段）

> 每阶段独立可验收、可发版；**不破坏现有类名**（Phase 1–3 全程 additive/改值，类名不动）；全量测试套件
> 只在用户明示时跑（日常聚焦套件：tokens-conformance / tokens-contrast / arc 系钉 + 受影响组件套件）。

### Phase 1 · 令牌收编（纯 tokens.css + html 元数据，一弧完成）

**改动**：
1. §2.13 全量对拍：字号档升（caption 12 / ui 13）+ 行高（1.35→1.4 两档）+ 字重三令牌 + `.num` 工具类 +
   `--glass-fill/--glass-blur` 新令牌（先定义不消费）。
2. 焦点环简化：删 halo（§2.9），保留 pointer 门与两条例外。
3. `--fs-mini` 2 处消费迁 `--fs-caption`；幽灵令牌清零。
4. `index.html`：`lang="zh-CN"`、`<title>悟道 Harness`（空格分词）。
5. **行高回火**：26/28/32px 固定行高一律复测 13px 字号不裁字（重点：.menu-item/.sb-i/.act-row/.chip）。

**验收**：tokens-conformance 门更新（新字号/字重/`.num`）；tokens-contrast 全绿；arc119/120 系钉更新；
WKWebView computed-style 探针（12 处代表位点读 font-size/outline）+ 亮暗双主题截图对比；`.sb-i/.menu-item`
等 8 类行 no-clip 断言。
**风险与回退**：字号档升是唯一几何级改动——若某行溢出，该行 height 单独 +2px（4px 网格），不回滚档位。

### Phase 2 · 基础组件族统一（组件层，零新 CSS 文件）

**改动**：
1. **通知变体制**（§6.4）：notify API 加 variant；~100 处 `⚠️` 前缀清除；toast 前导字形接入。
2. **菜单玻璃**（§2.12）：`.menu/.slashmenu/.search-pop/.mcm-drop/.settings-toast/.ctxmeter-legend` 六类
   浮层换玻璃底（双前缀 backdrop-filter）；`.modal-card` 保持实底。
3. **按钮三态补全**：全站按钮对齐 hover/active/disabled 三态律（§4 F1 表）；700 字重 19 处迁 600/
   `--fw-strong`。
4. **图标清尾**：`☆/★/⏸` 渲染位清零；`Persona` tab→「人设」。
5. 字重令牌替换全部裸 `font-weight` 数字（31+19+2 处）。

**验收**：grep 门（styles/ 零裸 `font-weight: [0-9]`；components 零渲染位 ⚠️）；WKWebView 探针读
backdrop-filter 计算值（-webkit- 前缀生效）；toast 三态截图；a11y 名与读屏抽查（图标钮 aria-label 在位）。

### Phase 3 · 布局与状态语言（体验层）

**改动**：
1. **加载语言升级**：`@keyframes shimmer`（文字渐变扫过，background-clip:text，1.5s，reduced-motion
   塌缩）接入流式等待态（turnstatus 头行/LiveArea）；reasoning 折叠行加 2.6s 横扫；spinner 保留于
   非文本位（连接卡/侧栏运行标记）。
2. **密度与呼吸复核**：字号升档后的全屏走查——回合留白（36/24）、区段 sp-8、hero 仪式感；必要时
   `.chat` padding 上调一档。
3. **空态与首启**：hero/连接态/设置空态按 §4 F10 复核（收益向文案 + 零噪音门）。
4. **顶栏/状态栏减重评估**（可选项，独立小弧）：tb-run 徽行与 statusline 段的去重（buddy 变体已做，
   简洁模式对齐）；不动 34px/28px 骨架。

**验收**：reduced-motion 单块覆盖新 keyframes 断言；shimmer 三态截图（等待中/流式/完成）；回合密度
走查记录；hero 文案钉测试更新。

### Phase 4 · 清死代码与成文法收口

**改动**：
1. **className 审计**：635 个类名 vs CSS 覆盖扫描，孤儿类（DOM 有/CSS 无、CSS 有/DOM 无）分批清除
   （`.settings-section/.prefrow` 等遗留别名退役）。
2. **令牌表同步门**：conformance 测试新增「本文件 §2.13 与 tokens.css 逐值对拍」用例（文档即规格）。
3. pet.css 复核（19 个 hex 收口为 pet 品牌域注释锚定）；`.num` 覆盖复查（计数位全挂）。
4. Windows 字形评估：`--font` 栈尾加 `"Microsoft YaHei"` 与否的 WKWebView/Win 双引擎探针定谳。

**验收**：孤儿类清单清零；doc-sync 门上线；全量视觉回归（用户明示后跑）；发版走 wudao-pack 流程。

---

## 附录 A · 审计数据明细（2026-10-28，v0.4.14）

- CSS：`packages/web/src/styles/`（00-base 514 / 05-glass 41 / 10-toolcards 569 / 20-composer 529 /
  30-activity 604 / 40-settings 624 / 50-ide 494 / 60-filetree 412 / 70-viewer 446 / 80-provider 479 /
  90-provider-rounds 459 / 95-panel-tail 312 = 5483 行）+ `tokens.css` 175 + `pet/pet.css` 965 + `styles.css` 15。
- var() 消费 top：sp-2×234、sp-1×223、text-2×131、text-1×119、fs-caption×112、text-3×108、hair-1×104、
  fs-ui×96、sp-3×95、radius-sm×93、accent×87、surface×65、mono×64、surface-2×47、danger×47、ease×42、
  radius-md×40、sp-4×38、warn×33、dur-fast×33、hair-2×30、ok×26、font×17。
- 渲染 emoji：⚠️×~100（notify 前缀）、⏸×3、☆/★ 残留；字符：→×55、✓✕▸▾◐×31。
- 组件 64 文件（61 tsx + 3 ts）19070 行；最大 App.tsx 3346 行；行内 style 11 处（9 文件）。
- 既有视觉弧（本规范收编）：116A 材质 / 116B 骨架 / 116C 图标 / 117 玻璃 / 119 圆角统一 / 119b pet /
  119c 简洁贴边 / 120 选择语言。原始对比研究：`docs/research/116-dsh-desktop-design-study.md`。

## 附录 B · 组件 → 族 归类表

| 族 | 组件（components/） |
| --- | --- |
| F1 按钮 | ClearConfirm、PermissionModal（btnrow）、SimpleApprovalCard、AskUserCards、Wizard（actions）、各面板动作钮 |
| F2 输入 | InputBox、SimpleComposer、CodeEditor、ProviderDetail/NewProviderDetail（key-input）、mem-edit、搜索行 |
| F3 卡片 | SimpleActivityCard、LiveArea（act 家族）、AgentRootCard、SimpleErrorCard、AskUserCards、PermissionModal、ProviderTab/ProviderDetail、PluginTab、SchedulesPanel、BranchPanel、MemoryReviewCard、SideQaLane、ModelConfigModal |
| F4 列表行 | SessionSidebar、HistoryList、ResumePicker、FileSearch/palette 行、ChangesPanel、ComputerActionsPanel、TodoBoard |
| F5 chip/徽标 | ModelSelector、EffortSelector、ShieldSelector、LanguageSelector、WorkspaceChip、ContextMeter、RecapBanner、SpoofReveal |
| F6 弹层 | ModelConfigModal、ChangesPanel、ComputerActionsPanel、SchedulesPanel、ResumePicker、ContextMenu、Wizard、ClearConfirm、App（confirm/palette/session picker） |
| F7 导航/骨架 | App（topbar/ide/buddy/simple 骨架）、SettingsPage、app-panels、app-consts |
| F8 消息流 | HistoryList、AssistantReply、markdown.tsx、AttachmentImages、SimpleMode（流装配）、DiffView/DiffText |
| F9 状态反馈 | StatusBar、SimpleTurnStatus、LiveArea、RecoveryBanner、RecapBanner、settings-toast |
| F10 空态仪式 | EmptyHero、Wizard、connect 态（App）、AppearanceTab/PreferencesTab/PermissionsTab/McpTab（设置区段宿主） |
