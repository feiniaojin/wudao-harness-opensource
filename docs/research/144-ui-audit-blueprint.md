# 144 — UI 全面审计与分阶段重构蓝图（2026-12-16）

> 用户裁定：当前界面粗糙、像粗制滥造的 demo、不是成熟产品、交互不人性化。
> 本册 = 五维审计（每维现状证据 file:line + 粗糙度评分 1-5 + 问题清单）+
> P1→P4 分阶段蓝图。**本轮不动代码。** 审计对象：`packages/web`（React，
> 桌面端内嵌同一 web 面）。

## 0. 审计方法与总量事实

- 样式总量：`src/styles/` 13 片 **6016 行** + `src/pet/pet.css` **1291 行** +
  `src/tokens.css` 225 行 ≈ **7300 行 CSS**。
- 组件总量：`src/components/` 65 个 tsx 共 **18318 行**；另有 `src/pet/` 独立面。
- 测试总量：`tests/` **220 个测试文件、~2540 个 it/test**（行首口径 2531），
  另有 `tests/e2e/` 15 个真浏览器 e2e（`vitest.config.e2e.ts`，@e2e @slow 档）。
- 面（faces）事实：**不是双面，是三面 + 宠物窗**——`uiMode: "simple" | "buddy"
  | "advanced"`（App.tsx:224），宠物窗是完全独立的第四面（ω99-97 JS 隔离）。

**审计总立场（先说结论）**：这套 UI 的**地基（令牌层）远比「demo」裁定所暗示的
成熟**——五档字号、六档间距、圆角/海拔/z-index/动效全部成 token，且有一整套
CSS 执法门（tokens-conformance / tokens-contrast / orphan-css-gate /
flow-visual 关键词门）。粗糙感**不来自地基，来自四个上层结构**：

1. 三面 + 宠物窗的**接缝**（polish 按弧逐面落地，面与面不一致）；
2. **动效与即时反馈的密度过低**（7300 行 CSS 只有 ~22 处 transition）；
3. **密度一刀切**（IDE 密度压到新手面）+ 组件基建缺位（无共享控件层，
   1322 行 App 单体让整体 pass 不可能）；
4. **文案语言不统一**（slash 术语入用户文案、标点全半角混用）。

「成熟产品感」的差距主要在 2/3/4，不在 1。因此蓝图的优先级哲学与任务书一致：
**CSS/token 层先行、DOM 重构殿后；最大视觉收益/最小钉破坏优先。**

---

## 1. 五维审计

### 1.1 设计令牌层 —— 粗糙度 **2 / 5**（五维里最好的一维）

**现状证据（好的部分，直接继承不重做）**：

| 维度 | 证据 | 状态 |
| --- | --- | --- |
| 颜色阶梯 | tokens.css:10-13（墨玉玉灰 bg/surface/surface-2 + text 三档，色相 150-165° 有算值脚本 `scripts/arc116-ladder.mjs`） | 成熟 |
| 对比度门 | tokens.css:11-12（text-3 双主题 4.5:1 由 `tokens-contrast.test.ts` 钉）；ω99-303 全套 accent-as-text 补对（tokens.css:207-222） | 成熟 |
| 发丝线 | tokens.css:19（hair-1/2/3 黑白 alpha 三档，任何表面自动协调） | 成熟 |
| 字号 | tokens.css:78（fs-caption/ui/body/title/display = 11/12/14/16/20，五档单文件调值） | 成熟 |
| 字重 | tokens.css:86（fw-regular/medium/strong 三档） | 成熟 |
| 间距 | tokens.css:98（sp-1..8 = 4/8/12/16/24/32 六档） | 成熟 |
| 圆角 | tokens.css:120/129（sm6/md10/lg14 + bubble 复合角语义档） | 成熟 |
| 海拔 | tokens.css:149-150（elev-2/elev-3 两档，dsh gradient-shadow 配方，边框与投影不同用律） | 成熟 |
| z-index | tokens.css:137-138（九档层级表，禁裸数字——实测 styles/ 里 z-index 裸字面量 **0 处**） | 成熟 |
| 动效 | tokens.css:103（dur-fast/med + 单一 ease）+ shimmer/sweep/breathe 节拍（:104-112） | 令牌在，消费薄（见 1.3） |
| 暗色完整性 | 暗/亮成对 + `[data-accent]` 三主色 × 两主题全覆盖（tokens.css:157-222），conformance 门钉 light⊆dark | 成熟 |
| 悬浮玻璃 | tokens.css:88（glass-fill/blur 双主题成对，:194-195 浅色补全） | 成熟 |

**游离值实测（比预期好得多）**：

- styles/ + pet.css 裸 hex：**4 处**，其中 2 处是 pet 域自有通道 token 定义
  （pet.css:20-21）、2 处在注释里（pet.css:601/872）。flow-visual.test.tsx:285
  有门：「styles.css declares no raw hex, rgb()/hsl()/hwb() literals, or bare
  named-color keywords」。
- fs-* 体系外 font-size 字面量：**1 处**（pet.css:1021 `0.92em`）。
- 间距 token 采纳率：var(--sp-*) **663 次** vs 全部 padding/margin/gap 声明 567
  条（含多值复用）；px 字面量 ~80 处且多为白名单光学例外（00-base.css:304
  `9px 14px`、:626 `1px 5px`，声明级锚定进 conformance 门）。
- 圆角字面量 8 处：6 处是 50% 圆档（dot/avatar，合法）、2 处直角 0（全出血
  容器，设计律允许）。

**问题清单**：

1. **无语义别名层**：token 直接是物理值名（surface-2/hair-1），没有
   `--surface-raised/--tone-positive` 这类语义角色层。组件族各自认领物理档，
   换主题皮肤时语义漂移风险靠注释纪律而非结构保证。这是「能用」与「设计系统」
   的分界，但属于 P4 级议题，不是粗糙感来源。
2. **pet.css 是第二套系统**：1291 行、16 处 animation、自有 accent 通道变量。
   119b 弧已把中性面/文本/圆角迁到主窗 token（pet.css:5-10 注释），隔离本身
   有测试钉（omega99-235-pet-isolation）。残留风险是**节奏漂移**：pet 的动效
   节拍与主窗 dur-* 不共享表（pet.css 自持多组 keyframes 时长）。
3. **12.5px 白名单**（tokens-conformance.test.ts:29 FONT_OK 含 "12.5px"）：
   五档体系存在一个档外值通行证——档位纪律的小裂缝。
4. **令牌注释即文档**：225 行 tokens.css 里约 40% 是决策注释（很好的传统），
   但没有机器可读的「token → 消费面」索引；改值时影响面靠人脑。

**评分理由**：地基齐全、执法门齐全、游离值近乎零。扣分在语义层缺位与 pet
第二系统的协调成本。**任何「重做 token 层」的建议都是倒退**；P1 只做补强。

### 1.2 组件品质 —— 粗糙度 **3 / 5**（分布极不均匀：头部组件成熟，长尾散）

**好的部分（直接继承）**：

- **ToolCallCard（三行卡，刚落）**：ToolCallCard.tsx:1-20 自述契约完整——头行
  状态符+工具名+耗时 / 常驻入参行 / 折叠出参行；8→50 行帽 + CapToggle
  （:51-70）；#455 平衡 diff 折叠（:113-125）；err 纪律（红律、耗时省略、
  sr-only 状态词 :200/:232）；权限引导卡嵌入（:318-348）；run 态同壳
  （RunToolCallCard :365-402，sparkle 呼吸星两面一个等待符）。这是**全仓组件
  品质的上限**。
- **弹窗家族已统一**：omega99-301-modal-unify（tests/omega99-301-…:3-5）——
  全站唯一词汇 `.scrim > .modal-card.pop-in`，legacy `.overlay/.modal` 零残留
  （CSSOM 断言），z-index 走 var(--z-modal)。
- **图标系统统一**：Icon.tsx + icons.tsx（arc116c），emoji 位图退役
  （ToolCallCard.tsx:74-76 有弧令记录）。
- **a11y 基数**：components/ 里 aria-* 248 处、role= 134 处；settings tablist
  走 WAI-ARIA tabs（SettingsPage.tsx:114-116，selection follows focus）。
- **加载语言**：shimmer 呼吸替代转圈（00-base.css:667-684 设计律）+
  sb-skeleton 骨架行（60-filetree.css:226-233）+ reduced-motion 灭灯
  （80-provider.css:358-359）。

**问题清单（粗糙感的组件层来源）**：

1. **无共享控件层**：没有 Button/Field/Select 组件——控件是裸元素 + CSS 类
  （`.ctl` 基座 40-settings.css:218-219：28px 高、hair 边、radius-sm、fs-ui）。
   后果一：**四态齐全度逐类手工维护**，`.ctl` 只有 hover 一态
   （:219 border-color），focus/disabled 靠 00-base.css:73-76 全局补——全局补
   的是「有」，不是「每个控件族调过」。后果二：**类名短缺导致的权宜**——
   ToolCallCard.tsx:143-146 「打开」按钮故意复用 `.act-file-reveal` 类，注释
   自述「styles.css is OUTSIDE this arc's whitelist」；这是弧白名单机制与组件
   需求冲突的化石证据。
2. **两个 composer 体型差 8 倍**：InputBox.tsx **956 行** vs SimpleComposer.tsx
   **121 行**。同一产品两个输入框，长尾功能（图片/文件/chip/历史召回）只在
   大的那个里长；简洁面的能力面是高级面的子集**靠手抄同步**，不是结构保证。
3. **单体文件群**：App.tsx **1322 行**（三面分支 + 全部 modal 编排都在里面）、
   ProviderDetail.tsx 998、PersonaPanel.tsx 965、app-panels.tsx 747、
   HistoryList.tsx 692、SessionSidebar.tsx 660。单体 = 任何整体视觉 pass 都要
   动巨石 = 只能以点状「弧」落地 = 面上呈现「逐点修补过的 demo」质感。
4. **死面**：55-dashboard.css 145 行里 **0 处 :hover、0 处 transition、0 处
   animation**（只有 cursor:pointer ×4：:101/:130/:136/:143）——dashboard 是
   「看得见但摸不动」的面。05-glass.css（41 行）与 80-provider.css（653 行）
   同样 0 transition。
5. **会话列表双形**：buddy 面的 SessionSidebar（660 行）与 ResumePicker 是
   两个物种，行密度/标题梯子/时间格式各自实现（buddy-mode.test.tsx:5-8 有
   三级标题梯子，picker 另一套）。
6. **状态覆盖是「清单式」而非「矩阵式」**：空态（EmptyHero 优秀——EmptyHero.tsx:
   46-52 收益向文案）、加载态（shimmer/skeleton）、错误态（SimpleErrorCard/
   RecoveryBanner/ComputerPermGuide 三种各管一段）都有，但**按组件族排列的
   四态×各族矩阵没有**；错误恢复路径只在被专项弧修过的位点存在。

**评分理由**：头部组件（toolcard/modal/hero/icons）达到生产级；长尾（表单
族、dashboard、双 composer、双会话列表）是 demo 级完成度。平均即 3。

### 1.3 交互人性化 —— 粗糙度 **3 / 5**（可达性超预期，动效与反馈是短板）

**好的部分**：

- **键盘焦点环**：全局 :focus-visible 唯一规则（00-base.css:52-56，1.5px
  accent + 2px offset）+ 指针上下文门（00-base.css:58-72，ω99-312 解决
  WKWebView 程序性聚焦画粗框的 456 号报障二度复发）。
- **快捷键面**：use-panel-layout.ts:325-468——w/Tab 面板折叠、Ctrl+P 文件
  面板、Cmd+, 设置、Ctrl+B、Ctrl+\、方向键/Home/End 面板宽调。IME 组合键
  保护（ime-guard.ts + omega99-309 覆盖）。
- **焦点归还**：use-focus-return.ts（ui5-focus-return）。
- **弹层焦点**：omega99-305-overlay-focus。
- **主题切换 crossfade**：body 级 transition（00-base.css:28-33）。

**问题清单（「交互不人性化」裁定的具体落点）**：

1. **动效密度过低——这是「生硬」的第一来源**：全部 styles/ 13 片共 **22 处
   transition**（00-base:4、40-settings:5、50-ide:5、其余 0-1 处/片）。大量
   面板开合、列表出现、卡片落位是**瞬时跳变**。token 层明明有 dur-fast/med
   + ease（tokens.css:103），消费面没跟上。对比：宠物窗 1291 行 CSS 有
   16 处 animation——**动效最丰富的面是最边缘的面**，主对话面几乎不动。
2. **反馈通道单一**：全局反馈 = notify() 字符串通道；toast 栈只存在于设置页
   （.settings-toasts，40-settings.css:167）。主会话面的操作回执（切会话被
   拒、发送失败）没有自己的浮层语言，与设置页不一致。
3. **文案口吻三处不统一（demo 感的直接文本证据）**：
   a. **slash 术语入用户文案**：App.tsx:665「⚠️ 运行中无法 /clear（任务进行
   中）」、:676、:698——用户点的是按钮，看到的却是内部命令名；
   b. **标点全半角混用**：notify 文案里全角括号 11 处 vs 半角 116 处
   （App.tsx:151「(已取消清空)」半角 vs :665「（任务进行中）」全角，同类
   语境两种写法）；
   c. **⚠️/✅ emoji 前缀**：~100 个调用点写死在字符串里（App.tsx:60-770 十余
   处），渲染面 notice-variant.ts:38-44 识别剥离转译为语义变体——用户看不到
   emoji，但**源码约定与新变体制并存**（notice-variant.ts:12-14 自己声明
   「新代码不要再写 ⚠️/✅/ℹ️ 前缀」），双轨制本身就是漂移源。
4. **模式切换要整窗重载**：App.tsx:1091-1097——偏好页切简洁/Buddy/高级后
   notify「重载后完全生效」。壳层结构按模式预挂载，live 切换只换一半。这是
   「装配体」而非「产品」的最强单一证据。
5. **错误恢复路径不均**：ComputerPermGuide（权限失败给修复步骤+重试钮）、
   RecoveryBanner、SimpleErrorCard 是三个好样板，但只覆盖各自弧的位点；
   大量 err toast 是「报告即终点」——用户知道失败了，不知道下一步。
6. **无快捷键帮助层**：快捷键散在 use-panel-layout 单文件，没有 ? 呼出的
   cheat sheet（成熟桌面产品标配）。

**评分理由**：可达性/IME/焦点纪律在同类产品里偏上；动效密度、反馈通道、
文案语言三项拉低到 3。

### 1.4 信息架构 —— 粗糙度 **3.5 / 5**（密度失衡 + 面间接缝）

**好的部分**：

- 终端式布局铁律：页面永不滚动，滚动只在各容器（00-base.css:19-27，有
  no-page-scroll.test 钉）。
- 内容宽自适应 clamp(680px, 64%, 920px)（tokens.css:51-57），窄窗不死宽。
- EmptyHero 收益向文案 + 单一 CTA + 点名行（EmptyHero.tsx:46-84）——空态
  IA 是对的。
- 顶栏经济：按面裁剪 chrome（TopBar.tsx:87-91 简洁面无运行徽章；:97-101
  buddy 面无重复的新对话钮）——**方向正确**。

**问题清单**：

1. **密度一刀切——「demo 感常来自密度失衡」在本仓的具体形态**：全局控件
   28px（40-settings.css:218）、顶栏 34px（TopBar.tsx:13）、侧栏行 32px
   （50-ide.css:201 .sb-i）、caption 11px。这套 IDE 密度**无差别压到新手
   简洁面**——novice 面与 power 面共享同一套密度常数，没有「阅读面松、
   工具面紧」的双密度节奏。用户在简洁模式看到的仍是一台工作台。
2. **三面 chrome 契约靠注释维护**：顶栏按钮按 uiMode 增减的三处条件
   （TopBar.tsx:87/102 + App.tsx:1266 `uiMode !== "simple"` 状态栏分支），
   没有一张「每面有什么」的矩阵表；每次加钮要人脑过三面。ui-parity 测试
   存在但钉的是旧双面语义。
3. **会话历史的组织只有时序列表**：三级标题梯子 + 40 字预览（buddy-mode
   test :5-8），无分组/无 pin/无搜索入口在主列（搜索在 ω99-277 有实现但
   埋在侧栏）。信息量随会话数线性堆叠。
4. **设置页六 tab 的层级是平的**：供应商（默认 tab，SettingsPage.tsx:111-
   113）/外观/偏好/插件/Persona/权限平铺；供应商表单族（ProviderDetail
   998 行）内部又是多级抽屉——深度全花在最常用的一个 tab，其余 tab 单屏
   即尽。密度与重要度不匹配。
5. **宠物窗的信息架构独立演化**：自有 toolbar/输入框/markdown 渲染
   （Bubble.tsx 1122 行）——第四套信息架构，与三主面零共享组件。

**评分理由**：单面内部的层级/留白纪律尚可（arc116/119 多轮修过）；失分在
面间接缝与密度节奏缺失。

### 1.5 测试钉地形 —— 钉破坏成本 **4.5 / 5**（重构的最大约束，必须先拆弹）

**总量与构成**：220 文件 / ~2540 用例。

| 类别 | 实测 | 迁移含义 |
| --- | --- | --- |
| DOM/class 钉（querySelector/classList/className） | test.tsx 里 **3404 处命中**、test.ts 里 49 处；按文件浓度前列：provider-tab **170**、simple-mode **149**、flow-visual **111**、tool-call-card **102**、buddy-mode **93**、pet-root **88**、file-viewer **85**、components **82**、settings-page **76** | DOM 重构 = 逐文件迁移 |
| testing-library 角色/文本查询 | **0 处**（getByText/getByRole/findByText 全仓为零——测试体系手搓 createRoot + 原生 DOM 查询，buddy-mode.test.tsx:25-33 即范式） | 没有「语义查询」层可借力，需自建 |
| CSS 文本/CSSOM 钉 | **41 个文件**消费 tests/styles-source.ts（styles.css 拼接文本 + CSSOM 解析），含 tokens-conformance（字号五档 + 间距白名单 + FONT_OK 含 12.5px）、tokens-contrast（WCAG 算值）、flow-visual:285（禁裸色）、orphan-css-gate（死类零容忍）、omega99-302（死规则清扫）、inkline 关键词门、arc116/117/119 面体系断言 | **CSS 层改动也会红**——改值/改类名/加规则都可能触门 |
| 文本钉（textContent/innerHTML） | 156 个文件 | 对视觉重构稳，对文案改动红（ω99-202/204 等把 notify 串逐字钉死——notice-variant.ts:8-11 自述） |
| 纯行为测试 | input-machine、file-fuzzy、protocol(-wire)、pet-state/pet-chat、diff、board、各 store、tauri-invoke、transport 等约 **25-30%** | 重构应零改动 |
| 真浏览器 e2e | tests/e2e/ 15 文件（@e2e @slow，连接/核心流/面板/供应商页/简洁面） | DOM 重构的安全网——但也在 e2e 档位里查 selector，需抽查 |

**结构判断**：约 **65-70% 的用例钉 DOM/class/CSS 字节**，25-30% 纯行为。
**没有任何一层「用户视角」查询**。这个测试堡垒同时解释了两件事：为什么 UI
能保持高纪律（每条视觉律都有门），以及为什么 UI 演进只能以「弧」为单位
缓慢点状推进（任何 DOM 触碰都要连坐一片 receipts 重录）。

**迁移成本估计（抽样推算）**：一个组件族的 DOM 重构（以 tool-call-card 102
钉为参照）≈ 该族 receipts 测试 30-60% 用例需改写锚点；纯 CSS 值改动（不动
类名不动 DOM）≈ 只触 CSS 门测试（tokens-conformance/flow-visual/各 visual
test），通常 <10 文件且断言语义明确、可预期地改。**这直接支持任务书的
优先级哲学：CSS/token 先行的钉破坏面小一个数量级。**

---

## 2. 最伤「成熟产品感」的三个根因

1. **四面分裂（simple/buddy/advanced + 宠物窗），polish 按「弧」落地而非按
   产品落地**。模式切换整窗重载（App.tsx:1091-1097「重载后完全生效」）；
   顶栏 chrome 按面手工增减（TopBar.tsx:87/102）；会话列表/composer/错误卡
   各有双份实现且体型悬殊（InputBox 956 vs SimpleComposer 121）。用户感知
   的「拼装 demo 感」主要来自**面与面的接缝**，而非任何单面内部的质量。
2. **动效与即时反馈密度过低**。7300 行 CSS 仅 ~22 处 transition；dashboard/
   provider/glass 面零动效零 hover（「看得见摸不动」）；全局反馈只有 notify
   字符串通道（toast 栈仅设置页有）；面板开合与卡片落位多为瞬时跳变。成熟
   产品的「活」感 = 每次交互都有物理回应，本仓只在被专项弧修过的位点有。
3. **密度一刀切 + 无共享控件层的长尾磨损**。IDE 密度（28px 控件/34px 顶栏）
   无差别压到新手面；控件四态逐 CSS 类手工维护，出现「借类名绕白名单」的
   权宜（ToolCallCard.tsx:143-146）；App.tsx 1322 行单体使整体 pass 结构上
   不可能——修补只能点状落地，长尾组件（表单族/dashboard）停在 demo 完成度。

（文案语言不统一——slash 术语入文案、标点全半角混用、emoji 双轨——列为
第 4 根因的强候补，P1 一并收口，成本极低收益直接。）

---

## 3. 分阶段重构蓝图

> 优先级哲学（贯穿）：**最大视觉收益/最小钉破坏先行；CSS/token 层改动优先
> 于 DOM 重构**。每阶段有确定性验收（grep 门/CSSOM 门/既有测试套绿）。
> 编号沿用弧惯例；每阶段开弧前先在 CLAUDE.md 记白名单。

### P1 — 令牌地基补强 + 全局节奏基线（零 DOM 改动）

**目标**：不动任何 tsx 的 DOM 结构，让「动效薄、反馈文案糙、死面」三个最廉
价的粗糙源消失。这是收益/钉破坏比最高的一步。

**任务**：
1. **动效基线**：所有可交互族（button/.chip/.icobtn/.ctl/.sb-i/菜单行/tab/
   dashboard summary）补齐 transition（fast 档，复用 00-base.css:79 的全局
   交互基线模式扩展）；55-dashboard.css 补 :hover 态（summary/图卡行）；
   80-provider.css 表单族补 focus/hover 过渡。token 不新增（dur-fast/med +
   ease 够用），只补消费。
2. **文案规整（纯字符串改动）**：
   - slash 术语出用户文案：App.tsx:665/676/698 的「/clear」「/resume」「/edit」
     改为用户语言（「清空对话」「恢复会话」「编辑上一条」）；
   - 标点统一：notify 文案括号全半角归一（建议：面向用户的说明性括注全角，
     代码/路径半角——定一条写进注释）；
   - ⚠️/✅ 前缀源码清退：100 个调用点改走 notice-variant 的显式 variant
     参数（notice-variant.ts:12-14 已预告的路线），识别层退为兜底。
3. **12.5px 白名单清退**（tokens-conformance FONT_OK 收紧到纯五档）。
4. **dashboard 起死**：hover + 卡片进场（可延后到 P3，但 hover 属 CSS 本体）。

**涉及文件**：`src/styles/*.css`（00-base/40-settings/55-dashboard/80-provider
为主）、`src/components/App.tsx`（仅 notify 字符串）、各 tab 组件的 notify 串、
`src/notice-variant.ts`（variant 参数扩展）、`src/tokens.css`（零改或仅注释）。

**测试迁移策略**：CSS 门（tokens-conformance/flow-visual/orphan-css-gate）
预期小改——动效补齐不动色值与类名，flow-visual:285 不触；文案钉
（omega99-202/204/310 等 receipts）**成批重录**，作为独立「copy receipts」
弧一次性收口（沿用 0.5.84 工具面变更重录 evals 的先例纪律）。e2e 档不受
影响（行为不变）。

**验收（确定性）**：
- grep 门：`grep -c ':hover'` 在 55-dashboard.css ≥ 5；每片 styles/*.css 的
  可交互类至少 1 处 transition（新 orphan-css-gate 式静态扫描入 CI）；
- grep 门：src/**/*.tsx 用户可见字符串零「/clear|/resume|/edit」；
- notify 串全/半角括号单一写法（静态扫描门）；
- FONT_OK == 五档精确集合；
- 全量 vitest（build 后单跑，遵守 dist 门纪律）+ tokens-contrast 绿。

### P2 — 组件逐族精修（DOM 重构开始，按「收益/钉破坏」排序推进）

**目标**：把 1.2 的长尾拉到 ToolCallCard 的水位。顺序（每族一弧，可独立验收）：

1. **弹层/回执统一**（钉破坏最小、感知最强）：把 ω99-301 的 `.scrim >
   .modal-card` 家族推广为全局唯一浮层词汇——settings-toasts（40-settings:
   167）与主面 notify 浮层合流为一套 toast 系统（severity 用 notice-variant
   三态）；Confirm 家族（ClearConfirm 等）入 `.modal-card`。
2. **设置表单族**（最大粗糙面，钉最重——provider-tab 170 钉先行迁锚）：建立
   `Field/SegmentedControl/Switch` 共享基元（薄封装 .ctl/.segctl，CSS 类文化
   保留），ProviderDetail（998 行）/PersonaPanel（965）/PluginTab（473）按
   基元重排；`.ctl` 四态（hover/focus-visible/active/disabled）矩阵化。
3. **会话列表统一**：SessionSidebar 与 ResumePicker 合一族（行高/标题梯子/
   时间格式单一事实源），buddy 与 advanced 共享。
4. **Composer 合流**：SimpleComposer 成为 InputBox 的投影层（同一状态机两种
   密度渲染），消掉 8 倍体型差的复制语义。

**涉及文件**：`src/components/SettingsPage.tsx` + 六 tab、`ProviderDetail.tsx`、
`PersonaPanel.tsx`、`SessionSidebar.tsx`、`ResumePicker.tsx`、`InputBox.tsx`、
`SimpleComposer.tsx`、`AppModals.tsx`、`src/styles/40-settings.css`、
`80-provider.css`、`95-panel-tail.css`。

**测试迁移策略**：**先迁锚后动 DOM**——每族开弧第一步把该族 receipts 测试
的 class 锚改写为 `data-*` 锚（沿用 omega99-2xx receipts 系列已有形态），
类名退为样式实现细节；orphan-css-gate 在类名删除时同步清规则。e2e 档抽查
selector 稳定性。**每弧收口必跑仓库级门**（web-arc 教训：只跑包级 vitest
漏 cli 棘轮——v0.5.78/79 实踩）。

**验收**：每族（a）四态矩阵测试存在且绿（CSSOM 断言每族 focus/disabled/
hover 规则在场）；（b）该族 receipts 测试 data-锚化率 100%；（c）orphan-css
零死类；（d）a11y-names 对该族的可达名覆盖；（e）全量绿。

### P3 — 交互人性化（动效系统 + 反馈回路 + 错误恢复标准化）

**目标**：把「点上去是活的」做成系统而非点位。

1. **进场/退场语言**：toolcard 落位、面板开合（50-ide 的侧栏/查看器）、
   toast 出入、气泡追加——统一 fast/med 两档 + 既有 ease；列表虚拟追加不做
   动画（会话流 append-only，缓存命中律优先，动效只做 transform/opacity，
   遵 pet.css:12-15 已验证的 GPU 友好契约）。reduced-motion 全灭灯。
2. **错误恢复路径标准化**：以 ComputerPermGuide 为模板定「错误卡三件套」
   （发生了什么/怎么修/重试钮），SimpleErrorCard/RecoveryBanner 并轨；
   notify warn 类必须携带下一步动作或指引文案（静态扫描门可测）。
3. **快捷键注册表 + ? 帮助层**：use-panel-layout 的散键收编为单一注册表，
   ? 呼出 cheat sheet（.scrim 家族）。
4. **模式切换去重载**：重构 App 壳为「面按需挂载/卸载」而非预挂载
   （App.tsx:1091-1097 的「重载后完全生效」退场）——这是把「装配体」变
   「产品」的标志性一步，放 P3 是因为它动 App 单体结构，钉面大。
5. **App.tsx 瘦身**（配合 4）：三面壳拆 `SimpleShell/BuddyShell/AdvancedShell`
   + 共享 modal 编排层，为 P4 的面矩阵铺路。

**涉及文件**：`src/components/App.tsx`、`AppModals.tsx`、`use-panel-layout.ts`、
`SimpleErrorCard.tsx`、`RecoveryBanner.tsx`、`ComputerActionsPanel.tsx`、
`src/styles/00-base.css`（motion 基线）、各面板 css。

**测试迁移策略**：动效用 ui4-motion 式 CSSOM 断言扩展（keyframes/transition
在场 + prefers-reduced-motion 灭灯）；去重载的验收直接断言「切换路径无
window.location.reload」；错误三件套走 receipts。

**验收**：（a）ui4-motion 扩展套绿；（b）grep：src/ 无 `location.reload()`
于模式切换路径；（c）每个 warn/err notify 文案含动作词（扫描门）；（d）
快捷键注册表 ↔ cheat sheet 单一事实源测试；（e）全量绿 + e2e 核心流绿。

### P4 — 三面统一与宠物面协调（产品级收口）

**目标**：面与面之间共享同一套契约，宠物面作为独立视觉语言与主面协调而非
孤立。

1. **双密度节奏**：token 层引入 `--density`（或成对 sp/fs 消费档）——简洁/
   buddy 面走「阅读密度」（控件 32px 档、行距放宽），advanced 走现有 IDE
   密度；同一组件族两档密度由 CSS 变量消费切换（P2 的共享基元在此兑现）。
2. **面矩阵表**：「每面有什么 chrome」一张机器可读矩阵（面 × 顶栏钮/状态栏/
   侧栏），ui-parity 测试改为消费矩阵断言三面一致性（允许显式豁免项列席）。
3. **宠物面协调**：pet.css 动效节拍表与主窗 dur-* 对齐（同语义同节奏），
   accent/ink 对继续走 tokens.css（119b 已完成中性面）；Bubble 的输入区
   affordance 与 SimpleComposer 语言对齐（同 placeholder/同发送语义）。
4. **语义别名层（可选、最后做）**：在物理 token 之上加
   `--surface-raised/--tone-positive` 语义层，组件族只认语义档——这是把
   「能用」升级为「设计系统」的一步，仅在 P1-P3 全绿后评估。

**涉及文件**：`src/tokens.css`、`src/styles/*.css`（密度消费点）、
`src/pet/pet.css`、`src/pet/Bubble.tsx`、三 Shell 组件、`tests/ui-parity.test.tsx`。

**测试迁移策略**：密度档用 CSSOM 断言（同族选择器在两密度下计算值差）；
面矩阵测试全新写（不迁旧钉，旧 ui-parity 语义重录）；宠物面节奏对齐走
pet 系 receipts 重录。

**验收**：（a）面矩阵测试：三面 chrome 差异全部显式豁免、零隐式分歧；
（b）双密度：简洁面控件计算高度 ≥ advanced 同族 +4px（CSSOM 断言）；
（c）pet.css 每个动效时长可映射到 dur-* 表（静态扫描门）；（d）全量绿。

---

## 4. 排期与门纪律备忘

- 每阶段可独立发版（0.5.x 逐弧），**P1 全程零 DOM 改动**——可最快落地见效；
- 收口全量门排晚上后台跑（~55min 门不挡交付，既有纪律）；改 engine 源码
  先重建 dist 再跑 cli 测试（跨包 dist 陈旧假红教训）；
- 文案 receipts 重录参照 evals 快照重录先例：红了 record 重录，但**预检红
  = 断言跟不上契约演进**要先判性质再重录；
- P2 起每弧开白名单进 CLAUDE.md（弧白名单机制是既有文化，ToolCallCard:143
  的借类名化石正是白名单缺位的代价）。

## 附：审计证据索引

| 主题 | 位置 |
| --- | --- |
| 令牌全表 | packages/web/src/tokens.css:1-225 |
| 字号五档/间距白名单门 | packages/web/tests/tokens-conformance.test.ts:29,47-60 |
| 禁裸色门 | packages/web/tests/flow-visual.test.tsx:285-308 |
| 死类门 | packages/web/tests/orphan-css-gate.test.ts:1-30 |
| 弹窗统一 receipts | packages/web/tests/omega99-301-modal-unify-receipts.test.tsx:3-40 |
| 三面定义 | packages/web/src/components/App.tsx:224,1113,1191-1199 |
| 模式切换重载 | packages/web/src/components/App.tsx:1091-1097 |
| 借类名权宜 | packages/web/src/components/ToolCallCard.tsx:143-146 |
| ctl 基座单 hover | packages/web/src/styles/40-settings.css:216-221 |
| dashboard 死面 | packages/web/src/styles/55-dashboard.css（全片 0 hover/0 transition） |
| 动效密度 | 各 styles 片 transition 计数（00-base:4 / 40-settings:5 / 50-ide:5 / 其余 0-1） |
| 通知变体双轨 | packages/web/src/notice-variant.ts:8-44 |
| slash 术语入文案 | packages/web/src/components/App.tsx:665,676,698 |
| 测试钉地形 | tests/ 220 文件；3404 处 class 钉；41 文件消费 styles-source；0 处 testing-library |
