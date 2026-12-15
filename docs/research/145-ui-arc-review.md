# 145 — UI 重构全弧终审（P1-P4 对表审计 + 全弧 diff 审查，2026-12-16）

> 终审对象：`git diff 119559e2..HEAD -- packages/web`（6 提交：P1 3d959af5 /
> P2 525bff75 / P3 0aab94d0 / P4 71d5e403+b31517f2+e0473229；96 文件
> +3018/-1000）+ 四份阶段报告（/tmp/ui-p1|p2|p3|p4-report.md）的疑虑清单。
> 需求源：144-ui-audit-blueprint.md。纪律：只读 + 落档，零代码改动。
> **HEAD 实测**（非纸面复核）：arc144 四套 59 用例 + tokens-conformance/
> contrast/orphan-css-gate/ui-parity 65 用例 + 受迁存量 12 套 240 用例，
> 全绿（364 用例亲跑）。

## 1. 终审五维评分（对照审计粗糙度分；分越低越好）

| 维度 | 审计(144) | 终审 | 治理证据（已治 → 残留） |
| --- | --- | --- | --- |
| 设计令牌层 | 2 | **1.5** | 已治：密度双档 token（--ctl-h/--topbar-h/--sb-row-h + `.app[data-density="roomy"]` 单块覆写，消费点单一 CSS 零第二套规则）；z-index 表注释随 app-toasts 更名。残留：12.5px 白名单仍在（P1 缩范围明文「留给 P4」，P4 未接）；语义别名层未做（蓝图标可选） |
| 组件品质 | 3 | **2** | 已治：会话三形收敛为 session-vocab 单一词源（含 📋 弹框的双实现活体删除）；ToastStack 共享层（127 行，fold/≤3/自隐/unmount 清计时器）；ProviderDetail 998→795 拆分保帽 + DetailField 基元 + ≤850 棘轮；表单族 focus 族规则化/校验错因行/四态矩阵钉；composer 投影层结构钉死。残留：全局 Field/Switch 基元未建（P2 蓝图原案只落了 ProviderDetail 域内）；App 1362 / PersonaPanel 966 单体未拆 |
| 交互人性化 | 3 | **1.5** | 已治：交互基线扩容（input/select/textarea/summary/[role=button] 全入 transition 基线 + :active brightness 律）；dashboard 5 处 hover 起死；toast 主面推广 + warn「下一步」行（nextStepFor 纯函数，拒绝类不造假指引）；probeFailHint 六态指路；模式切换去重载（就地换面 + 草稿/滚动位/输入历史三保序 + face-in）；拒绝族 toast-only（转录降噪）。残留：快捷键注册表 + ? cheat sheet 整条未做（蓝图 P3-3，审计 §1.3-6 点名的成熟产品标配） |
| 信息架构 | 3.5 | **2.5** | 已治：TOPBAR_CHROME 面矩阵单一事实源（三处手工条件改消费一张表）；密度分层兑现「阅读面松、工具面紧」；会话列表双形→单形（词源/空态/组头/搜索词并轨 + ResumePicker 补预览行修掉「过滤了但看不出为何」）。残留：宠物窗第四面零协调（pet/ 全弧零 diff——蓝图 P4-3 整条未做）；会话历史仍纯时序无 pin/分组（§1.4-3）；设置六 tab 层级未动（§1.4-4） |
| 测试钉地形 | 4.5 | **4** | 已治（成本下降）：面际契约从注释升级为机器可读钉（TOPBAR_CHROME 矩阵本体 + 活挂载三面按钮集=表 + 散写 uiMode 比较=回潮源钉）；census 三层递进（notify 行 → 属性面 → 全量字面量，扫描面 >800）；arc144 四套 59 用例为四阶段各自立确定性验收。不变：65-70% DOM/class 钉格局未动——这是本弧刻意遵守的约束（CSS/token 先行哲学）而非未偿的债 |

## 2. 三根因治理判定

| 根因（144 §2） | 判定 | 依据 |
| --- | --- | --- |
| 1. 四面分裂，polish 按弧不按产品 | **部分治** | 「装配体变产品」的标志性证据全部逆转：模式切换整窗重载退场（化石句退役 + 向导路径 refreshGateStatus 就地翻面 + 换面三保序）；顶栏 chrome 矩阵化；会话列表单形；密度按面分层。**但根因的「+宠物窗」半边零触**——第四面（pet.css 1291 行/独立信息架构）与主面协调完全未做，根因 1 只治了三面。 |
| 2. 动效与即时反馈密度过低 | **已治** | 「7300 行 CSS 仅 22 处 transition」的系统性补法落在基线一处覆盖全部交互族（颜色四属性 fast 档）；死面起死（dashboard 5 hover / provider 表单族）；toast 层从设置页私产升为主面共享反馈通道；warn 失败族携带下一步动作。残留属扩展面而非密度本体：进场语言只做了 toast-in/face-in 两处（toolcard 落位/气泡追加未做，见 §4-M4）。 |
| 3. 密度一刀切 + 无共享控件层长尾磨损 | **部分治** | 密度一刀切已结构性解决（双档 token + 根属性切换，非双份 CSS）。共享控件层部分治：ToastStack / session-vocab / DetailField 三个域内共享层立起，但蓝图 P2 的全局 Field/SegmentedControl/Switch 基元层未建；App.tsx 单体 1345→1362 净涨（三壳拆分未做）——「整体 pass 结构上不可能」的约束依旧。 |
| （第 4 候补）文案语言不统一 | **已治** | slash 术语全量出清（含 /provider 的 title 面）；⚠️/✅ 前缀 84 调用点清退、识别层退为兜底且有 census 白名单钉；标点归一三层 census 门递进收口（notify 行 → 属性面 → 全量字面量 >800 面）。审计预判「成本极低收益直接」兑现。 |

## 3. 跨阶段一致性与 receipts 抽核

### 3.1 动效语言同族核验（任务书点名项）

**同族成立，且有注释级立律。** P1 基线（颜色四属性 × dur-fast + :active
brightness 即时律，自述「缓动只留给进入/退出」）与 P4 换面动效
（face-in：transform/opacity × dur-med）正是该分工的两侧兑现；toast-in 与
face-in 的 keyframes **字节同形**（`from { opacity: 0; transform:
translateY(4px); }`，00-base.css 同文件相邻落律）；reduced-motion 全部走
80-provider 单一塌缩块（未开第二块，ui-review-r2 钉在册）。pet.css:12-15
的 GPU 友好契约（只做 transform/opacity）被三条动效线共同引用为律源。

### 3.2 receipts 迁移抽 10 处对源（任务书点名项）

| # | 套件 | 迁移内容 | 判定 |
| --- | --- | --- | --- |
| 1 | ui-review-r3（I7） | fold 断言 .entry-notice → .app-toast | **语义保持且加强**——新增「持久转录零行」反向断言 |
| 2 | omega99-204 | ⚠️ 前缀剥离随源（16 处源钉） | 语义保持（插值形/词面原样） |
| 3 | arc144-ui-p1（被 P4 改） | 拒绝族钉随 `{ transient: true }` 第三参加宽 | 语义保持，演进原因入注释 |
| 4 | shell-visual/arc116b | `34px` → `var(--topbar-h)` 声明钉 | 语义不变（IDE 缺省值钉在 arc144-p4，双层钉互补） |
| 5 | settings-page | .settings-toast* → .app-toast*（7 文件） | 语义保持（类名随共享层改名） |
| 6 | omega99-202 | `/resume 失败` → `恢复会话失败` | 语义保持（slash 出清） |
| 7 | session-picker | 预览帽 50 → 40（并轨共享词源） | **有意语义演进**——M2 spec 帽 40 为准，旧 picker 私有 50 是漂移源 |
| 8 | tool-call-card | `(N 行)` → `（N 行）`（6 处） | 语义保持（标点归一） |
| 9 | buddy-mode | `(新会话)` → `（空会话）` | 有意演进（M2 既定改名兑现，注释在案） |
| 10 | notice-variant.test | 样例串随显式 variant 形 | 语义保持 |

**结论：零语义漂移。** 两处有意演进（#7/#9）均有 spec 出处与注释记名，
属「钉随契约演进」而非漂移。全部 10 处所在套件在 HEAD 亲跑绿。

### 3.3 四份阶段报告疑虑清单的终审消化

- P1§七（ω99-207 census 域不含 web）：亲核属实，非漏改。P1§七（12.5px
  留 P4）：**P4 未接——断链，记 M3**。
- P2§8（ProviderDetail 999/1000 险位）：P4 拆至 795 + 新棘轮 ≤850，已偿。
  P2§8（会话双形）：P3 偿。P2§8（census 扫描域盖不住函数体字面量）：P3
  全量 census 偿。P2§8（e2e 未跑）：见 §5 走查清单。
- P3§9（toast/note 双呈现观感）：P4 以「拒绝族降 toast-only」裁掉最刺的
  半边，完成/失败双呈现保留有钉——合理收口。P3§9（弹框单行密度）：P4
  以密度分层证据反转 P3 自己的裁定补预览行——**跨阶段自我修正的正面
  范例**（裁定依据变了，裁定跟着变，且记名）。P3§9（「重载后完全生效」
  仍在）：P4① 偿（化石句退役 + 源钉清零断言）。
- P4§8（act 警告 cosmetic / 折叠 timer 旁路注册无害 / seed 真机未走查 /
  buddy 密度归属观感）：全部如实，入 §5 真机走查清单。

## 4. 发现清单

**Critical（必须修才能发版）：0。** 全部已落地面在 HEAD 亲跑 364 用例绿；
receipts 零漂移；蓝图各阶段确定性验收（grep 门/CSSOM 门/源钉）可复验。

**Minor（记档下弧，10 项）**：

| # | 发现 | 依据 |
| --- | --- | --- |
| M1 | 快捷键注册表 + ? cheat sheet 整条未做 | 蓝图 P3-3 四批零触碰；审计 §1.3-6「成熟桌面产品标配」；grep src/ 零命中 |
| M2 | 宠物面协调整条未做 | 蓝图 P4-3；`git diff -- src/pet/` 全弧 0 行——根因 1 的第四面半边 |
| M3 | 12.5px 白名单清退承诺断链 | P1 报告明文「留给 P4」，P4 范围未含——跨阶段承诺无追踪机制的首例 |
| M4 | 进场动效扩展面未做：toolcard 落位/气泡追加 | 蓝图 P3-1 四件（toolcard/面板开合/toast 出入/气泡）只做了 toast 出入（+P4 face-in）；面板开合为既有 grid 过渡非本弧 |
| M5 | App.tsx 单体 1345→1362 净涨，三壳拆分（P3-5）未做 | P4§8.5 自披露；PersonaPanel 966 亦未动（审计 §1.2-3 名单 6 个单体仅偿 2：ProviderDetail/SessionSidebar） |
| M6 | 「info 不上屏」裁定未被结构保证 | App.notify 的 toast 分流条件是 `variant !== undefined`——显式传 "info" 即违背 P3 克制裁定；当前零调用点，但无源钉防未来 |
| M7 | 旧 ui-parity.test.tsx 未按蓝图重录为消费 TOPBAR_CHROME | 蓝图 P4-2 原文「ui-parity 测试改为消费矩阵」；实际另立 arc144-p4 矩阵钉，旧 26 用例钉旧语义并存——面际契约出现两张事实源（新表 + 旧测试），风险小但蓝图与落地有偏差 |
| M8 | census 三门并存（P1 notify 行/P2 属性面/P3 全量）无统一持有者声明 | 子集关系靠人脑记忆；建议下弧在测试头注释声明 P3 全量门为超集、P1/P2 为历史层（或合并） |
| M9 | 会话历史组织仍纯时序（无 pin/分组），设置页六 tab 层级深度与重要度不匹配 | 审计 §1.4-3/§1.4-4，四批未触碰（合理的范围外，但审计点名项应显式记档） |
| M10 | census 规则边界：「CJK 引导语 + 纯插值半角括壳」（PersonaPanel:493 `仍被引用(${...})`）按现行规则合法 | 剥插值后括注无 CJK 不违例——规则边界而非漏网；观感上与已归一面有微差，值得下弧裁一条显式规则并记入 census 注释 |

## 5. 下弧候选（按收益/钉破坏排序）

1. **宠物面协调**（蓝图 P4-3 原文）：pet.css 动效节拍表映射 dur-*（静态
   扫描门：每个 animation 时长可映射主窗表）；Bubble 输入区 affordance 与
   SimpleComposer 同 placeholder/同发送语义。这是根因 1 收口的最后半边。
2. **快捷键注册表 + ? 帮助层**（蓝图 P3-3 原文）：use-panel-layout 散键
   收编单一注册表，? 呼出 cheat sheet 走 .scrim 家族；注册表 ↔ cheat sheet
   单一事实源测试。
3. **App 三壳拆分**（蓝图 P3-5）：SimpleShell/BuddyShell/AdvancedShell +
   共享 modal 编排；配合 SimpleMode 30 行 props 面外提（P4§8.5 候选）。
   动 App 单体结构，钉面大，须先迁锚（data-* 锚化）。
4. **进场动效扩展**：toolcard 落位 + 气泡追加（严格 transform/opacity 两
   属性、缓存命中律优先——append-only 历史禁列表级动画）。
5. **小件收尾**：12.5px 清退（P1 缩范围案的兑现）；M6 的 info 源钉；
   M7 的 ui-parity 重录或显式退役声明；M8 census 门持有者声明。
6. **TUI 面**：Ink REPL（M10 里程碑）的文案/变体/toast 语义与 web 面
   对齐——notify variant 语义（warn/ok/info + 下一步句式）应作为跨面
   契约在 engine 侧正式化（P1§七 提出的协议层正式化候选）。
7. **真机视觉走查清单**（发布前置）：WebKit face-in/seed 时序（P4§8.3，
   e2e 未跑）；buddy 密度档归属观感（P4§8.4，改 TOPBAR 同位一行即换）；
   toast 双呈现冗余观感（P3§9 余留半边）；dashboard hover 实机手感；
   e2e 全量门（@e2e @slow）排晚上补跑——本弧四批均未跑 e2e 档。

## 6. 一句话终审

四批弧在「CSS/契约先行、DOM 殿后」的哲学下把审计点名的三大根因治掉了
两个半（文案全治、动效反馈全治、面分裂治三面），粗糙度五维从
2/3/3/3.5/4.5 降至 1.5/2/1.5/2.5/4，零 Critical、 receipts 零漂移、
HEAD 364 用例亲跑全绿——**可以发版**；宠物面、? 帮助层、App 三壳是下弧
三件套。
