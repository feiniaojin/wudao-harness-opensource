# 模型配置弹框（第六轮：配置模型 modal）设计 spec

日期：2026-08-30 · 状态：用户已批方向（「写spec」）+ 自审修订两轮（R1 clean 旗误翻 / R2 Esc 连坐等六项，见各节 review 注）· 前史：供应商/模型详情第一至五轮（0.3.23–0.3.25）

## 0. 背景与问题

第五轮（读态优先 + 模型两级详情）之后用户仍不满意，第六轮反馈核心：

> 模型详情页，还是不满意，重新设计。……配置 url 和 key 之后，点击「配置模型」按钮，弹框，可以自己输入模型名称、上下文等信息，也可以通过 /models 获得全部模型渲染下拉列表，选择下拉列表中的模型作为模型名称。你的设计，应该是行业通用的，不要搞成现在这样，根本不会用。

诊断：五轮都在**页面内**重排模型的呈现（chips → 表格 → 读态表格 + 行展开），而行业通用形态（Cherry Studio / LobeChat / OpenWebUI 一致）是——详情页放一个**管理入口按钮**，所有模型编辑发生在**弹框**里，弹框内「/models 拉取下拉 + 手动输入」双通道添加。问题不是排版，是交互形态。

**后端已齐备，协议层零改动**：`settingsListModels`（GET `${endpoint}/models`，测试连接同款密钥梯子 + 失败分类器 + OpenRouter 形状的 context_length 预填）与 `settingsSaveProvider` 均已存在且被现 UI 使用。

**一项旧规作废**：ProviderDetail.tsx 中「NOT a modal: 弹窗太丑, the workspace's standing rule」注释源自 0.3.19——用户当时否的是**会话内**模型选择器用弹窗。设置页的模型配置弹框本次由用户点名要求，该注释随本设计删除。

## 1. 详情页（ProviderDetail 读态）——模型区

- **接入**（端点 + 密钥 + 测试连接）与**行为**（Persona / 推理档）两节不动：读态 + 「编辑」切换照旧，面板级「保存修改 / 删除供应商」照旧（只是它们不再管模型）。
- **模型**节改为恒定形态（读态与编辑态相同，本节不再有编辑变体）：
  - 区头右侧一个 **「配置模型」** 按钮（本节唯一编辑入口）。
  - 只读行：模型名（mono）· 上下文窗口（暗字右对齐；无行覆盖时保留「继承 N / 继承供应商默认」回退显示——review R3）· ★默认/「当前」标记 · 「使用」（悬停/聚焦现）——即第五轮读态行**去掉行头展开**（两级详情卡删除；生效窗口本来就在行上以暗字呈现；行头不再是 role=button，回到普通行——嵌套禁用 ★ 的 invalid-HTML 规避随展开一起消失）。
  - ★ 设为默认（即时写 `model.defaultModel`，现有 lane）与「使用」（`modelPickCommand` lane）**留在页面行上**，不进弹框——它们写的是另一个存储、即时生效，不属于弹框的草稿世界。
- **删除**：编辑态模型表格（行内输入框 + 行级 设为默认/✕）、「手工添加模型」段、内联 chips 拉取器（pullPool/pullPicked 整套）、「编辑」对模型区的作用、`.model-detail-card` 展开卡。模型编辑从此**只有一个入口**：弹框。

## 2. 弹框（新组件 `ModelConfigModal`）

```
┌ 配置模型 · deepseek                                ✕ ┐
│  添加模型                                            │
│  [ 模型名称________________ ▾ ] [ 上下文______ ] [ 添加 ] │
│    ┌ 下拉（/models 全量，输入文字过滤，已配置项禁用标注）┐ │
│  （拉取失败行：分类器文案 + 重试；拉取中：▾ 禁用 + 状态字）│
│                                                     │
│  已配置（N）                                          │
│  [ 名称输入______ ] [ 上下文输入__ ]              ✕   │
│                                                     │
└──────────────────────── [ 取消 ]  [ 保存 ] ─────────┘
```

- **打开**：`配置模型` 点击挂载。复用现成弹窗语言 `.overlay` + `.modal-card pop-in`（ResumePicker / ClearConfirm 同款），`role="dialog"` + `aria-modal` + `aria-label="配置模型 <provider>"`，打开焦点落模型名称输入框。
- **Esc 语义（review R2）**：这是第一个嵌在设置页内的弹框——设置页根节点自带 `Esc → 返回会话`。弹框的 `onKeyDown` 处理 Esc 时必须 `e.stopPropagation()`（React 合成事件沿 React 树冒泡），关弹框不得连坐关掉整个设置页。
- **打开即自动拉取** /models；「刷新」可重拉。拉取参数与现 `pull()` 完全一致：`settingsListModels(card.provider, keyDraft 非空 ? { key } : undefined)`——keyDraft 只在面板编辑态存在（粘贴框是编辑态专属），**读态打开弹框走服务器侧已存密钥梯子**（env → 凭据文件，与测试连接同款）；**端点用已保存的接入配置**（端点改了没保存就先保存再拉，spec 非目标里明示）。失败 = 分类器 state+message 原地渲染 + 重试按钮，**不阻塞手动输入**。
- **添加模型行**（双通道一份表单）：
  - 模型名称 input 可手输；右侧 **▾** 开下拉列出拉取到的全部模型 id，**输入框文字即过滤词**（下拉开着时）；选中一项 → 回填名称（目录带 `contextLength` 就连上下文一起回填，可改）。下拉限高内滚（大目录如 OpenRouter 数百 id 不撑破弹框）。
  - 下拉中**已配置的模型禁用**并标「已配置」——「已配置」集合按**弹框当前行**实时计算（会话中途手加/改名的行同样生效），不是打开时的快照；手输名称 trim 后为空或与现有行重名 → 「添加」禁用 + 行内提示。
  - 「添加」→ 追加一行到已配置列表（`RowDraft { name, ctx }`，ctx 保持字符串，落盘时换算——现纪律）。上下文输入携带「留空 = 继承 N」提示（原模型区区头那条 hint 随输入迁入：title/占位，N = fallbackWindow）。
- **已配置列表**：行内可编辑名称/上下文输入框 + ✕ 删除行；空名称行在保存时静默丢弃（`modelsPayload` 现规则）；零模型空态 = 「已配置（0）」+ 一行引导（从上方添加模型）。
- **保存**：`settingsSaveProvider` 一次调用——**models-only 语义 + 全量回显纪律**：
  - 载荷 = 现有两条分支 verbatim（custom 全量：label/baseUrl/defaultModel/defaultContextLength/reasoningFormat/wire/persona/effort + models；builtin overlay：models + 变更字段 + 绑定回显），**唯一差别：所有回显字段源 = 打开时的 card（服务器真相，含 label——custom 现实现取 draft.label，弹框载荷必须取 card.label，面板未保存的 label 草稿不骑弹框的保存），models = 弹框草稿**。弹框不知道也不携带面板未保存的 接入/行为 草稿。
  - 成功：回执 + `refresh()` + 关弹框；**并把 panel draft 的 rows 同步为弹框草稿**（review R1：同步走**原生 `setDraft`**，绝不经 `editDraft`——那条通道每次变更 `setClean(false)`，干净面板会被误标「未保存的修改」；这是镜像真相的写，不是编辑），无论面板 clean 与否。防 clobber：面板若正处于编辑中，其稍后的「保存修改」携带的是**新** rows + 自己的字段草稿，而不是打开弹框前的旧 rows。
  - 失败：⚠️ 回执，弹框留着（草稿不丢）。
- **取消 / ✕ / Esc / 点遮罩**：直接关闭，全部丢弃（无脏确认，非目标）。
- 弹框期间面板的「编辑/保存修改」仍可操作（两份草稿独立；同步只发生在弹框保存成功的 rows 单向流动）。

## 3. CSS

- 弹框：`.modal-card` 既有骨架 + 模型配置专属列表样式（名称 1fr / 上下文 8rem / ✕ 固定列的行网格；添加行同网格 + 添加按钮）；全部走 tokens。
- **red-discipline 登记**：弹框行删除 ✕ 若用红色，须加入 red-discipline 枚举（0.3.24 教训：`expect(...).sort()` 字典序，插入位置错一字即红）。
- 页面模型区删除的类：`.model-detail-card`、编辑表格行类；新增「配置模型」按钮复用现有 primary 按钮类。

## 4. 数据与协议（零改动）

| 通道 | 用法 | 状态 |
| --- | --- | --- |
| `settingsListModels(provider, {key?})` | 弹框打开/刷新拉取 | 已存在，调用点从 `pull()` 迁到弹框 |
| `settingsSaveProvider(id, config)` | 弹框保存（§2 载荷纪律） | 已存在 |
| `settingsSet("model.defaultModel")` | 页面 ★（不动） | 已存在 |
| `submit(modelPickCommand)` | 页面 使用（不动） | 已存在 |

## 5. 测试（TDD）

新增 `packages/web/tests/model-config-modal.test.tsx`（或并入 provider-detail 新 describe）：

| # | 断言 |
| --- | --- |
| 1 | 读态模型区：无输入框/无展开；有「配置模型」按钮；行 = 名称 + ctx 暗字 + ★/当前 + 使用 |
| 2 | 点按钮 → 弹框挂载（role=dialog + aria-label），自动调 settingsListModels |
| 3 | 下拉渲染全部 id；输入文字过滤；选中回填 name + ctx |
| 4 | 已配置模型在下拉中 disabled + 「已配置」标注 |
| 5 | 手输名称 + 添加 → 行入列表；重名/空名 → 添加禁用 |
| 6 | 行内改名/改 ctx/✕ 删除生效 |
| 7 | 保存 → settingsSaveProvider 载荷钉死：models = 弹框行；custom 分支 label/baseUrl 等全部按 card 回显（含面板 label 草稿不骑弹框载荷的反向钉）；builtin overlay 分支不变；成功关弹框 + refresh |
| 8 | 保存成功后面板 draft rows 同步（原生 setDraft，clean 不误翻）；后续面板「保存修改」携带新 rows——clobber 防御钉（两步序列：弹框存 → 面板存 → 服务器 models 仍在） |
| 9 | 取消/Esc/遮罩 → 零 op 调用；Esc 不冒泡（设置页不连坐关闭——R2 钉：断言 settings onClose 未被调） |
| 10 | 拉取失败 → 分类器文案 + 重试再调；失败期间手动添加不受阻 |

迁移/删除：provider-detail（43 it）中模型编辑表格、pull-picker、手工添加、行展开相关 describe 删除或改钉新契约；provider-tab（51）、settings-page（32）、ui-review-r3/r5、settings-tabpanel-a11y 中涉模型行/编辑入口的断言同步迁移。全量 web 套件绿 + tsc。

## 6. 非目标

- ★ 设为默认、使用（切模型）**不进弹框**（页面行即时 lane）。
- 无拖拽排序、无多选批量导入、无关弹框脏确认。
- /models 拉取**不读面板未保存的端点草稿**（已保存接入 + 密钥框草稿）；改端点未保存时先保存再拉。
- 新增供应商表单（AddProvider）不加模型编辑——建卡后在详情页配模型（现状不变）。
- CLI/TUI 侧不动（弹框纯 web 面）。
