# 供应商页收敛 + 三家 Coding Plan 内置供应商 — 设计 spec

> 2026-08-30，用户三项指令：
> ①「供应商页面的默认推理强度，可以去掉」
> ②「我切换供应商时，供应商详情页面的宽度发生了变化，正常来说，页面的宽度应该是固定的，但是现在变化了，优化」
> ③「增加智谱、miNimax、kimi这几家模型的code plan作为内置供应商」
>
> 随后追加：「完成这个需求之后，启动永续迭代优化」（本 spec 只覆盖三项；永续迭代是下一弧）。

## §1 供应商页去掉默认推理强度（①）

**范围：只动 ProviderTab（供应商 tab）工具栏下方 `.global-defaults` 条里的 effort chips 区。**

- 删除 `.global-defaults` 内整个 `.effort-row`（点击 `/effort` 的 chips + Ctrl+S 设默认的 keydown 分支）。
- 条上的「默认 provider/model」文本保留；条的 `title` 去掉 effort 段（保留当前身份 + 「使用」切换说明）。
- `setPref` 若因此成为死代码则一并删除（编译器裁决）。
- CSS：删除 `.global-defaults .effort-row { margin-left: auto }` 一行（`.effort-row` 基础规则 1976 行是 S5 共用底座——composer 的 EffortSelector 还在用，**不动**）。

**默认推理强度仍有三个入口，无孤儿设置**：composer 输入框下方的 EffortSelector（点击 /effort + Ctrl+S 持久）、偏好 tab 的「默认推理档」行（S5）、`/effort` 命令。本项只是把供应商页上的**第四份重复**拿掉。

**非目标**：不动 PreferencesTab 的默认推理档行；不动 composer EffortSelector；不动 `model.defaultEffort` 设置键与解析链。

## §2 切换供应商时详情页宽度漂移（②）

**根因（系统性排查结论）**：`.set-body` 是设置页唯一滚动列（round-5 F 拆掉 `.provider-cards` 的 30rem 滚动后）。供应商详情内容高度不同——模型多的供应商（deepseek 3 行 + 长表单）撑出纵向滚动条，模型少的（如无 overlay 的自定义）不撑——**经典滚动条 gutter 跳变**：滚动条出现 → 内容盒变窄 → 两列网格整体收窄；消失又弹回。`.provider-master` 自身是 `minmax(0,1.15fr) minmax(0,1fr)` 定比轨道，宽度本身与内容无关；唯一变量就是滚动条占位。

**修法（一行，标准解）**：`.set-body { scrollbar-gutter: stable; }` —— 永久预留滚动条 gutter，内容宽度不再随滚动条出现/消失跳变。滚动条为 overlay 形态（macOS 默认）时该属性零效果也无害。不放 `overflow-y: scroll`（强制常显轨道更重）。

**验收**：CSS 钉在视觉门测试里（styles.css 含该规则 + 挂在 `.set-body` 上）。

## §3 智谱 / Kimi / MiniMax Coding Plan 内置供应商（③）

### 3.1 事实表（2026-08-30 官方文档核verified）

| | 智谱 GLM Coding Plan | Kimi（Moonshot） | MiniMax Token Plan |
| --- | --- | --- | --- |
| Anthropic 端点 | `https://open.bigmodel.cn/api/anthropic` | `https://api.moonshot.cn/anthropic` | `https://api.minimaxi.com/anthropic` |
| 文档 | docs.bigmodel.cn/cn/coding-plan/quick-start | platform.kimi.com/docs/guide/claude-code-kimi | platform.minimaxi.com/docs/token-plan/other-tools |
| 默认模型 | `glm-5.3`（旗舰文本） | `kimi-k3`（默认思考开，无显式 thinking 要求） | `MiniMax-M3` |
| 目录 + 窗口钉 | glm-5.3 = 1_000_000；glm-5.3-flash = 1_000_000（官方模型卡：1M 上下文） | kimi-k3 = 1_048_576、kimi-k2.7-code = 262_144（官方 Claude Code 页 AUTO_COMPACT_WINDOW 表原数）；kimi-k2.7-code-highspeed = 262_144（同模型高速版）；kimi-k2.6 无窗口数**不钉** | MiniMax-M3 = 1_000_000（官方：最高 1M token） |
| 鉴权惯例 | Anthropic SDK 直连（x-api-key 可用） | 文档用 ANTHROPIC_AUTH_TOKEN（Authorization: Bearer） | 文档用 ANTHROPIC_AUTH_TOKEN（Bearer；Xcode 指南明确覆盖默认 x-api-key） |

三家都是 Anthropic messages 协议镜像（Anthropic SDK 惯例：base + `/v1/messages`——与现有 `anthropic` 内置同构，适配器 URL 拼接 `endsWith("/v1")` 分支天然兼容）。

### 3.2 内置档案（config.ts）

`BuiltinProviderName` 增补 `"glm-code" | "kimi-code" | "minimax-code"`，档案字段与 `anthropic` 内置同构（`reasoningFormat: "none"`、`acceptsReasoningOnlyFinish: false`、`windowMode: "independent"`、`wire: "anthropic"`）+ 各自 `models` 钉 + 新字段 `bearerAuth: true`（见 3.3）。id 风格沿用现有小写技术名；卡片上 endpoint 可见 coding plan 归属。

### 3.3 鉴权头：profile 级 `bearerAuth`（新字段）

- **问题**：anthropic.ts 现只发 `x-api-key` + `anthropic-version`。Kimi/MiniMax 官方走 `Authorization: Bearer`；真 Anthropic 端点历史形态是 x-api-key（**字节不变红线**）。
- **设计**：`ProviderProfile.bearerAuth?: boolean`（缺省 = 现状）。`resolveProviderConfigResult` 像 `windowMode` 一样把它折叠进 `ProviderConfig.bearerAuth`；anthropic 适配器在该旗为真时**加发** `authorization: Bearer <key>`（与 x-api-key 并存——三家网关两种都收，双发是最宽兼容面）。真 `anthropic` 内置不钉此字段 → 请求字节不变（现有测试钉住）。
- 不入 registry 列（用户无可操作语义，YAGNI）。

### 3.4 /models 探针线感知

`settingsListModels`（provider-registry-ops.ts）现在固定 `GET ${endpoint}/models` + Bearer——对 anthropic 线是错的（Anthropic 惯例是 `${endpoint}/v1/models` + x-api-key）。**这也顺带修正了现有 `anthropic` 内置的探针**（今天它在 api.anthropic.com 上探 `/models` 必 404）。

- profile.wire === "anthropic" → `GET ${endpoint}/v1/models`，头：`x-api-key` + `anthropic-version: 2023-06-01`，profile.bearerAuth 时**加发** `authorization: Bearer`。
- 响应仍按 `{data:[{id}]}` 解析（Anthropic list-models 与 OpenAI 同形），解析器零改动。
- 其余（openai 线）路径/头字节不变。
- 供应商网关若未实现 list-models → 现有失败态 UI（错误行 + 重试）照常兜底，手输通道不受影响——spec 不承诺三家都能拉列表。

### 3.5 已知边界（记录，不修）

- `kimi-k2.7-code` 要求请求显式开 thinking：effort 为 none（不发 thinking）时该模型会 400——默认模型是 kimi-k3 无此约束；错误按普通 400 呈现。
- `[1m]` 后缀式长上下文切换（Claude Code 生态惯例）不引入——wudao 的窗口走 contextLength 钉/overlay，语义等价物已存在。
- thinking 输出上限（128K 级）不单列——anthropic 线 effort→budget_tokens 映射已是现行机制。

## §4 兼容性红线（全部要有测试钉）

1. 真 `anthropic` 内置请求头字节不变（不因 bearerAuth 字段引入而加头）。
2. openai 线的 /models 探针 URL/头字节不变。
3. 现有 5 内置档案 `toEqual` 钉不变（config.test.ts 全表钉）。
4. `ProviderConfig` 新字段缺省路径 = 现状（resolve 对无 bearerAuth 的档案不产出该键）。
5. `.effort-row` 基础 CSS（S5 共用）保留；只删 `.global-defaults` 作用域那条。

## §5 测试表

| 面 | 文件 | 内容 |
| --- | --- | --- |
| 档案表 | providers/tests/config.test.ts | 三新档案 toEqual 全钉（端点/默认模型/wire/models 窗口/bearerAuth:true/windowMode）；现有 5 档案钉不动的回归 |
| 解析 | providers/tests/config.test.ts | `--provider glm-code` 解析出 wire:anthropic + bearerAuth:true；anthropic 内置仍无 bearerAuth 键 |
| 适配器头 | providers/tests/anthropic-*.test.ts | bearerAuth 配置加发 authorization 头（与 x-api-key 并存）；缺省时头集合与现状逐字节相等 |
| 探针 | cli provider-registry-ops 测试 | anthropic 线探 `/v1/models` + x-api-key + anthropic-version（+bearerAuth 加发）；openai 线 URL/头不变；`{data:[{id}]}` 解析 |
| ①条删除 | web provider-tab/settings-page | `.global-defaults` 内无 `.effort-row`/effort-chip；条仍含默认模型文本 + title（无 effort 段）；条上 Ctrl+S 无 settingsSet 逃逸 |
| ②gutter | web 视觉门 | styles.css 含 `.set-body` 的 `scrollbar-gutter: stable` |
| 迁移 | web 上述两文件 | 删除/改写钉旧条 effort 行为的用例（chips 点击→composer 侧已有覆盖；Ctrl+S→composer 侧已有覆盖） |

## §6 非目标

- 不动 PreferencesTab / composer 的 effort 入口。
- 不做 coding plan 套餐查询、余额、用量显示。
- 不引入 `[1m]` 后缀机制、不单列 thinking 输出上限。
- 不动 openai-compatible 引擎与 reasoning 矩阵。
- 不打包发版（0.3.27 待用户明示）。
