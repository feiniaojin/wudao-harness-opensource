# 供应商/模型详情第五轮：读态优先 + 模型两级详情（spec）

日期：2026-08-30 ｜ 状态：已批（用户 「ok」，会话内）
前史：0.3.23 视觉重排 → 0.3.24 分组收缩 → 55b723b 单行表格 → 9903d77 结构性去重。
用户第五轮反馈（全选项 + 六条具体指正）选定病根：**面板是「配置表单」，要的是「产品页面」**。

## 痛点 → 设计映射

| 用户原话 | 落点 |
| --- | --- |
| 表单感太重 | A 读态默认 + 编辑态显式进入 |
| 模型没有自己的详情 | B 模型行点击展开详情卡（两级） |
| 布局/密度不对 | F 主列等高网格 + 卡片加高 |
| 视觉风格仍丑 | F 配套收口（弱组标题/统一节奏） |
| 模型名/上下文输入框应固定长度 | C 编辑态固定列宽 |
| 「设为默认」文本太多、每行都有 | D ★/☆ 图标钮 |
| 「当前」应有更好展示（选中态） | D 行选中样式 |
| 默认模型/推理档太靠下看不到 | E 全局条上移至工具栏下方 |
| 供应商列表高度太小、没与详情对齐 | F stretch 网格 |

## A. 读态 / 编辑态分离

- **读态（默认渲染）**：名称/baseUrl/协议 = 文本行（协议走 `wireLabel`，内置 baseUrl 走现有只读分支）；API Key = keySource 状态徽章 + 「测试连接」（无 key 参数——探针用已存 Key）；行为两行 = 文本（跟随全局 / 绑定 id / 强制无）。**零输入框、零 select**。
- 「编辑」按钮（detail-actions 区，读态唯一主动钮）：进入编辑态 = 现行表单全量（草稿从 card 重播种）。
- **编辑态底部**：「未保存的修改」（clean=false）+「保存修改」+「取消编辑」（新：草稿回滚到最后快照、退出编辑、clean=true；F4 语义不变——编辑期间的外部 refresh 仍不回滚脏草稿）+ 删除供应商（custom）。
- 保存成功：clean=true + 退出编辑（回读态）。
- NewProviderDetail（创建表单）不设读态——创建本身就是编辑。

## B. 模型两级详情（读态核心）

- 读态模型行 = `名称(mono) · 窗口(数字) · 状态区`，固定列宽；**点行展开**内嵌详情卡（无弹窗铁律）：
  - 生效窗口：行覆写值 ?? 继承 `fallbackWindow`（两值都示：覆写 `131072（继承 65536）`）
  - 状态：默认/当前
  - 操作：「使用」（原 modelPickCommand 双道原样迁移）/ ★设为默认 / （编辑态才有的 ✕ 删除不在此）
- 展开卡 aria：`aria-expanded` 于行钮，卡内容 role="region" + aria-label `模型详情 ${name}`。
- 编辑态模型行保持可编辑表（现行交互），按 C 固定宽度；「使用」按钮只在读态展开卡（编辑态行内不再有使用钮）。

## C. 固定列宽

- 读态：name 列 `max-width` 截断省略号；窗口列右对齐定宽。
- 编辑态：`input.model-name` 固定 `22ch`（不再 `flex:1` 撑满）；`input.model-ctx` 固定 `10ch`。窄面板（<720px）回退堆叠沿用。

## D. 状态符号化

- 「设为默认」文本钮 → `★`（当前默认，实心，disabled no-op + title 说明）/ `☆`（设为默认，编辑态行内与读态展开卡都有）。aria-label 保留语义（`设为默认 ${name}` / `已是默认 ${name}`）。
- 「当前」徽章 → **行选中态**：`.model-row.live` 左侧 2px 强调色脊 + 淡底 + 状态区小 chip「当前」。`isLiveModel` 语义不变（L5 live 身份）。

## E. 全局「默认模型 / 推理档」上移

- ProviderTab 底部第二 section（effort chips + 三段 hint）→ 工具栏（搜索+添加）正下方**一条紧凑横条**：
  `默认 deepseek/deepseek-chat · low [medium] [high] [max]`
  - 默认模型段：`settings.defaultModel`（未写 = 「默认 未设置」+ title 说明）；点击默认模型段无操作（信息态）。
  - effort chips 行为原样（点击 /effort 会话生效；Ctrl+S 设默认）；hint 说明收进 title/aria。
- 底部原 section 删除；「当前:」信息行并入横条 title。

## F. 主列对齐 + 密度 + 视觉收口

- `.provider-master`：`align-items: start` → `stretch`；`.provider-cards` 去固定 `max-height:30rem`，改为列内自适应（与详情列同高，超出滚动）。
- 卡片内容加一行「N 个模型」摘要（cardModels 计数），min-height 提升与详情节奏匹配。
- 组标题（接入/模型/行为）字号进一步弱化；读态行距统一 `--sp-2` 节奏；编辑态输入去框化规则沿用。

## 测试计划（TDD）

新钉：
1. 读态默认：mount 无 `input`/`select`（编辑按钮存在）；点击编辑后表单控件在。
2. 取消编辑：改草稿 → 取消 → 值回滚 + 退出编辑；保存成功回读态。
3. 读态展开卡：点行 → 展开卡有生效窗口/使用钮；使用双道（/model 与 /provider + 冷缓存收据）原 lane 断言迁至此。
4. ★默认：☆点击走 settingsSet model.defaultModel + 收据；实心★ disabled。
5. live 行选中态：`.model-row.live` 存在 + 状态区「当前」chip。
6. 全局条：渲染于 master 之前（DOM 序断言）；chips 点击/Ctrl+S 原断言迁移。
7. 主列 stretch/卡片模型数行：CSS 断言最小化（存在性 + class）。

契约反转（改钉）：所有先交互后断言的表单类测试加 `enterEdit()` 前置；「使用」lane 族从编辑态行迁到读态展开卡；「设为默认」按钮名改 `设为默认 ${name}`（★ 的 aria-label）；commit-edge 族在编辑态内。测试头注明「第五轮 契约反转」。

## 非目标

- 不动保存 payload 语义（overlay/full、F1 echo、persona/effort 三态）。
- 不动 NewProviderDetail 创建流。
- 不动 /models 拉取选择器（staged picker 原样，仅随编辑态）。
- 不引入 per-model 推理档（仍是供应商级绑定）。
- 不做价格/能力字段（协议无此数据）。
