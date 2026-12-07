# Provider 管理升级设计（Provider Management Upgrade）

- 日期：2026-08-23
- 状态：已按 auto mode 自主锁定（用户需求原文见 §1；细节决策不再逐项审批，用户可随时推翻）
- 依赖：设置页拆分（`2026-08-23-settings-split-design.md`）合并后的 ProviderTab 为 UI 基底
- 前置调研：本 spec 的代码坐标来自 2026-08-23 全量探索（六面地图，控制器持有）；关键事实在文中内联引用

## 1. 用户需求（原文拆解）

> "provider的设置，交互方式你得完善，假如我有100个模型服务提供者怎么办，我想自定义模型提供者怎么办？我现在需要手工输入模型，也要支持从/models接口获得模型，此外有的模型上下文长度是1M，是否需要在配置provider的时候进行设置，都需要优化。"

| # | 需求 | 落点 |
| --- | --- | --- |
| R1 | 规模：~100 个 provider 时的交互 | §6 UI（搜索 + master-detail 列表） |
| R2 | 自定义 provider | §3 注册表 + §4 类型放宽 |
| R3 | 模型来源 = 手工输入 + `/models` 拉取 | §7 模型管理 + §5 wire op |
| R4 | 每模型上下文长度（如 1M）参与预算 | §8 contextLength 解析链 |

## 2. 现状关键事实（探索结论，实施时以此为准）

- `ProviderName = "deepseek"|"glm"|"qwen"|"wudao"` 闭合并集，被 ~15 处消费；其中 3 处**独立重复硬编码成员表**：`run.ts:88-91`、`commands/model.ts:38-39`、`settings-ops.ts:65 PROVIDER_MATRIX`。
- `PROVIDER_PROFILES`（`packages/providers/src/config.ts:66-91`）编译期常量，profile 含 `defaultBaseUrl/defaultModel/reasoningFormat/thinkingLevelMap/supportsReasoningEffort/acceptsReasoningOnlyFinish/windowMode/requiresBaseUrl`。
- `resolveProviderConfigResult`（`config.ts:350-357`）对未知 provider **直接 throw**——自定义 id 的第一道闸门。
- 凭据文件 `~/.wudao/.credentials.yaml` 的 id 规则 `ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/`（`credentials.ts:41`）**已是矩阵 id 的超集**——自定义 provider 的 key 落盘无需改文件层；但 `settingsSaveKey`/`settingsTestConnection`（`settings-ops.ts:521,532`）被 `isProviderName` 闸住。
- 模型枚举 = `availableModels()`（`commands/model.ts:28-47`）：每 profile 一条 `defaultModel` + 一条 env 覆盖；`ModelChoice` 无 contextLength 字段。`packages/providers/src/models.ts` 是输入模态目录，**与模型清单无关**；providers 包**没有任何 GET 请求**（唯一 HTTP = chat POST + settingsTestConnection POST）。
- `contextWindowTokens` **仅来自 env**（`WUDAO_CONTEXT_WINDOW`，默认 64000；`index.ts:534-536` → `resolveAutoCompactSettings`（`misc-config.ts:60-82`，clamp 100k–1M）→ session-engine → tools/compaction → `loop.ts:517` baseWindow；`effectiveWindow = min(learnedWindow, baseWindow)`，413 时 `calibrate` 学习回写是误配安全网）。`--context-window` flag **不存在**（`settings-ops.ts:680` 注释引用它属陈旧注释）。
- wire op 链每 op 四触点：`web/protocol.ts`（ClientOp + reply 类型 + client 方法）→ `server/index.ts`（UiDriverPort 可选方法 + dispatch case + `stripSecrets`）→ `settings-ops.ts` handler → `withSettingsOps` 装配（`ui.ts:195`）。
- reasoning 格式并集 `ReasoningFormat`（8 值，`config.ts:17-25`）；`ProviderConfig.reasoningFormat` 手工 pin 已是现成缝——自定义 provider 的格式选择走它。

## 3. Provider 注册表（核心新概念）

**文件：`~/.wudao/providers.json`**（全局层，机器级；workspace 层**不**提供 provider——YAGNI，与凭据同级而非与设置同级）。

```jsonc
{
  "version": 1,
  "providers": {
    // key 命中内置 id → overlay（叠加修改内置 profile，不可删除内置本体）
    "deepseek": { "models": [{ "name": "deepseek-chat", "contextLength": 128000 }] },
    // 其它 key → 自定义 provider（id 需满足 ID_RE，不与内置冲突）
    "my-gateway": {
      "label": "My Gateway",
      "baseUrl": "https://gw.example.com/v1",
      "defaultModel": "m-x",
      "reasoningFormat": "openrouter",       // ReasoningFormat 8 值之一，自定义必填、默认 "none"
      "defaultContextLength": 1000000,        // 可省略
      "models": [
        { "name": "m-x", "contextLength": 1000000 },
        { "name": "m-lite" }                  // 省略 → 继承 provider 默认
      ]
      // windowMode 可省略；如需覆盖，取 WindowMode 三值 "shared"|"independent"|"unknown"（学习窗口共享语义，非单位字段）
    }
  }
}
```

语义与守卫：

- **合并视图** `readProviderRegistry()`：内置 `PROVIDER_PROFILES` ⊕ overlay ⊕ 自定义 → `Map<id, EffectiveProfile>`。纯函数合并，读取处传入（与 `resolveProviderConfigResult(credentials?)` 同款注入模式，不做模块级缓存状态）。
- **overlay 字段面（r7 修订）**：逐字段 `overlay ?? base` 合并，**全 profile 字段可覆盖**——含 `reasoningFormat/thinkingLevelMap/supportsReasoningEffort/acceptsReasoningOnlyFinish`（pi `compat` 合并 / dsh `reasoningEfforts` 覆盖 / CodeWhale `reasoning_stream_style` 三家先例，方向一致；原白名单排除推理字段**零先例**，且会逼用户"OpenAI 兼容但 reasoning 格式不同"的网关整卡自建）。evals 冻结面不受影响：evals 在隔离 home 跑、不读用户注册表，内置默认行为不变。UI 只暴露 reasoningFormat 下拉；thinkingLevelMap 覆盖走文件级编辑（schema 完整、UI 从简）。
- **fail-visible（r7 修订）**：文件缺失/畸形 → 内置永远可用、**绝不阻断 boot**；但单条非法**不再静默跳过**——load 返回 `{entries, invalid: [{id, reason}]}`，`settingsStatus` 把 invalid 条目带进 ProviderCard（列表中灰显 + 原因徽标），CLI boot 打 fail-loud warn（dsh/pi 先例：错误可见优于静默降级）。
- 写入：原子 tmp+rename、0600，模式抄 `saveGlobalSettings`（`settings-layer.ts:414-430`）。
- **key 永不进注册表**——仍走 `.credentials.yaml`（`saveProviderKey` 文件层已接受任意 `ID_RE` id，零改动）。
- 校验：`baseUrl` 必须 http(s) URL；`contextLength` 正整数；模型名非空字符串；`reasoningFormat ∈ REASONING_FORMATS`。

## 4. 类型放宽（ProviderName 去闭合）

- `packages/providers/src/config.ts`：`type BuiltinProviderName = "deepseek"|"glm"|"qwen"|"wudao"`（保留并集与 `PROVIDER_PROFILES: Record<BuiltinProviderName, ProviderProfile>` 不动）；**`ProviderName` 改为 `string` 别名**——所有现消费点（`ProviderConfig.provider` 等）照常编译，闭合一并放开。
- `isProviderName(v)` 语义拆两层：
  - `isBuiltinProviderName(v)`（纯，编译期表）——providers 包内部与 evals 用；
  - cli 层 `isKnownProvider(v, registry)`（内置 ∪ 注册表）——所有闸门点改用这层。
- **消灭三处硬编码成员表**：`run.ts bootSelectedProvider`、`commands/model.ts availableModels`、`settings-ops.ts PROVIDER_MATRIX` 全部改为从合并视图取（boot 处读一次注册表文件传入）。
- `resolveProviderConfigResult` 增加 `providers?: ProviderRegistry` 参数：命中注册表 id → 按 EffectiveProfile 构造 ProviderConfig（自定义要求 `baseUrl`，否则与 wudao 同样的 requiresBaseUrl 报错）；`config.ts:353-355` 的 unknown-provider throw 只对"既非内置也非注册表"触发。**报错文案保持枚举内置四个 + 提示注册表 id**。
- `settingsSet("model.defaultModel")` 的 `isProviderName` 校验、`/provider` 的 `validateProviderName`、`plugins.ts:532` 简写 gate 同步换成 registry-aware 校验。

## 5. Wire op（3 个新 op + 1 个扩展）

沿四触点链新增（全部经 `stripSecrets`；`key` 已在 `SECRET_FIELDS`）：

| op | 载荷 | 语义 |
| --- | --- | --- |
| `settingsSaveProvider` | `{id, config}` | 创建/更新自定义或 overlay；id 校验 `ID_RE` + 非内置冲突规则；写 `providers.json` |
| `settingsDeleteProvider` | `{id}` | 仅自定义与 overlay 可删；内置 id 报错；连带清理该 id 的 `model.defaultModel` 引用（如指向则回落默认） |
| `settingsListModels` | `{provider, key?}` | GET `${endpoint}/models`，`Authorization: Bearer <key>`；key 复用 testConnection 三级梯子（粘贴 key → env（仅选中 provider）→ 凭据文件），10s abort；解析 OpenAI 形状 `{data:[{id}]}` 返回 `string[]`；**顺手解析每模型可选 `context_length`（OpenRouter/models.dev 形状）预填 contextLength**（pi codegen / opencode discoverModels 先例，仅对新增行生效，不覆盖已填值）；失败分类复用 `classifyTestResponse` 风格 |
| 扩展 `ProviderCard` | — | `+{ baseUrl?: string; custom: boolean; models: readonly {name; contextLength?}[]; defaultContextLength?: number }`；`settingsStatus` 的矩阵改从合并视图生成 |

`settingsSaveKey`/`settingsTestConnection` 的矩阵闸（`settings-ops.ts:521,532`）改为 registry-aware——自定义 provider 可存 key、可测试。testConnection 的 `contextWindowTokens=64_000` 硬编码维持不动（探测请求与窗口无关）。

**不新增** GET 能力到 providers 包的 ModelClient——`settingsListModels` 是 settings-ops 的探测型请求（与 testConnection 同类），经 `SettingsOpsDeps.fetchImpl` 注入，不进 agent 数据面。

## 6. Web UI（ProviderTab 内部重排，master-detail）

拆分后的 `ProviderTab` 保持"模型/推理档 section 在底部"不变，卡片矩阵升级为：

```
┌─ 供应商 ────────────────────────────────────────────┐
│ [搜索框（名称/label 过滤）]      [＋ 添加供应商]      │
│ ┌─────────────┐ ┌────────────────────────────────┐ │
│ │ 列表(可滚动) │ │ 详情面板                        │ │
│ │ ● deepseek   │ │  状态 dot / label / id          │ │
│ │ ○ glm        │ │  keyrow（输入→保存→凭据文件）    │ │
│ │ ○ qwen       │ │  测试连接（既有交互）            │ │
│ │ ○ wudao      │ │  baseUrl（自定义可编辑）        │ │
│ │ ○ my-gateway │ │  ── 模型表 ──                   │ │
│ │   (100 个    │ │  name │ contextLength │ 默认徽标 │ │
│ │    同样滚动) │ │  [手工添加模型行] [↻ 从 /models] │ │
│ │              │ │  （自定义可整卡删除）            │ │
│ └─────────────┘ └────────────────────────────────┘ │
│ ── 默认模型 / 推理档（原样保留） ──                   │
└─────────────────────────────────────────────────────┘
```

- **R1 规模**：列表单列滚动 + **跨字段搜索**（名称/label/baseUrl/模型名——搜模型名浮出其 provider，CodeWhale picker 先例），前端过滤，选中态高亮；不虚拟化（百级 DOM 无压力，CodeWhale/dsh 同判）。
- **R3 模型表**：每行 `name` + `contextLength` 数字输入（占位 = 继承 provider 默认）；「从 /models 拉取」按钮 → `settingsListModels` → 差集追加（不覆盖已有行的 contextLength），失败就地展示分类错误；「手工添加」空行提交即存（`settingsSaveProvider`）。
- 自定义 provider 表单（添加供应商弹层或内联）：id/label/baseUrl/reasoningFormat 下拉（8 值）/默认 windowMode 隐含。
- ARIA/懒挂载/语义类沿用拆分后的既有契约；新列表区加 `role="listbox"`/`option` 或简化为按钮列表（plan 阶段定，倾向按钮列表 + `aria-current`）。
- 状态徽标 dot 语义不变（可用/缺 Key）；`cardModels` 导出改为以详情面板数据源实现（签名不变，Wizard 不受影响）。

## 7. contextLength → contextWindowTokens 解析链（R4）

**新解析函数**（providers 包，纯函数），产出值**从 `envWindowTokens` 输入侧**喂给 `resolveAutoCompactSettings`：

```
resolveContextWindowTokens({ registry, providerId, model })
  = registry.models[model].contextLength
    ?? registry.defaultContextLength
    ?? env.WUDAO_CONTEXT_WINDOW
    ?? 64_000

最终窗口（已读码定论，misc-config.ts:60-82）：
  settings.autoCompactWindow（显式覆盖旋钮，clamp 100k–1M）
    > resolveContextWindowTokens(...)      ← 本设计的新值从此进入
```

**clamp 交互结论（已核）**：100k–1M clamp 只作用于 settings 显式 `autoCompactWindow` 旋钮（`misc-config.ts:71-72`：未设置时 `windowTokens = envWindowTokens` 原样透传）——64k 默认与 per-model 值都不会被 clamp 抬升/截断；显式旋钮保持最高优先。

- 接入点 = 现在所有读 env 默认 64000 的**模型构建上游**：`index.ts` boot（runReal 默认与 startUiSession props）、`repl.ts buildModel`、`session-engine.ts` 构建、`onProviderSwitch.build`（provider/model 切换时**必须重算**——这是"切模型即切窗口"的关键）、`agents/index.ts createProviderModelResolver`。workflow/cli 的三处 env 读点同步换。
- **loop 不动**：`effectiveWindow = min(learnedWindow, baseWindow)` 与 413 `calibrate` 学习保留——1M 误配时实际窗口由 learned 收敛，这是既有安全网（spec 明确不削）。
- defer 门（10% 窗口规则 `tools.ts:106`）与 ctx 水位（`agent-driver.ts:1756` `updateCtxTokens` 的 window 来源）自动随新值；`DriverStatus.ctxTokens` 的 window 显示随切换更新。

## 8. 分期（P1–P6，每期独立可测可合并）

| 期 | 包 | 内容 | 验收锚 |
| --- | --- | --- | --- |
| P1 | providers | 注册表类型 + 读写（原子 0600）+ 合并视图 + `BuiltinProviderName`/`ProviderName` 拆分 + `resolveProviderConfigResult(providers?)` + `resolveContextWindowTokens` | 单测：overlay 白名单、fail-closed、解析链四級 |
| P2 | cli | 三处硬编码表改合并视图；boot/`/provider`/`/model`/plugin 简写 registry-aware；`settingsSaveKey`/`settingsTestConnection` 放闸；contextWindowTokens 接线六个构建点（§7 已定论的解析序） | `/provider my-gateway` 全链路（resolve→build→switch 记录）；det pin |
| P3 | server+web protocol | 3 新 op + ProviderCard 扩展 + client 方法 + stripSecrets | 协议往返测试；密钥不回显 pin |
| P4 | web | ProviderTab master-detail + 搜索 + 模型表（手工+拉取+contextLength）+ 添加/删除 | 组件测试：100 条列表过滤、拉取差集追加、保存 op 断言 |
| P5 | cli+web | `model.defaultModel` 校验放宽 + cardModels 数据源切换 + Wizard 回归 | 全 web 套件绿 |
| P6 | evals+docs | det 行为 pin（注册表解析/listModels 解析/contextLength 序）+ README 设置节补一句 | evals 绿；行为 pin 缝重跑 |

P1–P3 可与 P4 部分并行（P4 依赖 P3 的 op 契约冻结，不依赖其实现——mock ws 即可）。

## 9. 明确不做（YAGNI）

- 不做 workspace 级 provider 层、不做 provider 启用/禁用开关、不做注册表 schema 版本迁移（v1 起步，畸形即弃）。
- 不在 UI 暴露 `thinkingLevelMap` 编辑（schema 允许覆盖、文件级编辑；r7 修订后自定义/overlay 均可携带该字段，UI 从简）。
- 不做 /models 结果缓存与定时刷新（按需拉取）。
- 不新增 `--context-window` flag（env + 注册表已覆盖；陈旧注释顺手清理）。
- providers 包 ModelClient 不加 GET/listModels（§5 已述，探测请求留 settings-ops）。

## 11. 调研印证（r7 → docs/research/92）

r7 扫 8+2 个参考（pi/@ant model-provider/CodeWhale/open-harness/dsh/hermes/HarnessX/OpenHarness + opencode/真 CC），核心结论：

| spec 决策 | 印证 |
| --- | --- |
| 运行时 keyed-dict 注册表（内置 id=overlay、新 key=自定义） | 多厂商 harness 全部此形态（pi/CodeWhale/OpenHarness/opencode/dsh/hermes）；仅单厂商真 CC 停留闭合并集 |
| 手工 + /models 拉取并存 | 常态非妥协（hermes fetch_models 三级端点解析最像 settingsListModels；真 CC models.list 落盘缓存；opencode discoverModels） |
| contextLength 四级解析序（model > provider > env > 64k） | 与 dsh `catalog.ts:851` 逐字段同构；无一家把 env 放 per-model 之上 |
| 百级不虚拟化 | CodeWhale/dsh 同判 |
| master-detail + 搜索 | CodeWhale picker 为最佳实现（跨字段搜索） |

据 r7 挑战修订三处：①§3 overlay 对推理行为字段放开（原白名单零先例且方向相反）②§3 静默跳过改 fail-visible（dsh fail-loud 先例）③§5 /models 顺手解析 `context_length` 预填（pi/opencode 先例）。

## 10. 风险与对策

| 风险 | 对策 |
| --- | --- |
| `ProviderName` 放宽丢编译期拼写检查 | 内置路径仍走 `BuiltinProviderName`；registry-aware 校验集中在少数闸门点 + det pin 全 id 集 |
| 注册表与 evals 冻结面互扰 | overlay 白名单排除推理行为字段；evals 矩阵显式只取内置 |
| 1M 误配导致 defer/compaction 失准 | learned-window `min()` 安全网保留（§7）；contextLength 输入做上限校验（≤ 10M） |
| /models 端点非 OpenAI 形状 | 解析 fail-closed 返回分类错误，不半写注册表 |
| settings-ops 体积（885 行）继续膨胀 | 新 op handler 放独立 `provider-registry-ops.ts`，`withSettingsOps` 组合装配 |
