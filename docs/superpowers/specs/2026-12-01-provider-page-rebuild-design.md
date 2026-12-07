# 供应商页重建 + 本地服务 + Key 删除生效 — 设计 spec

- 日期：2026-12-01
- 状态：用户逐节确认（六轮问答，每节获批）
- 用户原话（三项问题原文）：

> ① 主界面供应商管理页面做得很烂。点击供应商弹出的卡片，有一个「配置模型」和「编辑」按钮，用户很奇怪该点哪一个，**操作入口必须唯一**；
> ② 默认也要提供 Ollama 和 vLLM 的本地服务提供者，尤其是 Ollama，很多新手用户都会使用；
> ③ 供应商卡片展示时看起来**非常陈旧和脆弱**，整体 UI 没有简洁和专业性。
>
> 追加一：**Ollama 可能有多个，vLLM 也可能有多个**，需要一起考虑。
> 追加二：用户反馈**凭据或 API Key 被删除了，还能发起请求继续使用 token**，这个比较严重，一起修。

## §0 现状取证（设计依据，逐条可查）

### 0.1 双入口为什么存在

| 事实 | 坐标 |
| --- | --- |
| 弹窗底部读态只有一个「编辑」按钮，进表单态 | `packages/web/src/components/ProviderDetail.tsx:741` |
| 模型区的唯一编辑门是「配置模型」，另开 `ModelConfigModal` | `ProviderDetail.tsx:527-528` |
| 两个门各有一套保存/回写：面板 `save()` 走 `settingsSaveProvider`，模态 `onSaved` 经 RAW `setDraft` 镜像回面板 | `ModelConfigModal.tsx:20-27`（clobber defense 注释） |
| 两套各有独立的 clean 标记与 F4 重播种守卫 | `ProviderDetail.tsx:97-145` |
| 创建表单 `NewProviderDetail` 没有编辑态——创建与编辑形态不同，而代码注释声称"同一个交互" | `NewProviderDetail.tsx:1-3` |

**结论**：双入口是两个补丁轮次叠加的产物（round 5 引入读/写两态，round 6 把模型编辑抽成独立模态）。根因不是布局，是**同一份数据有两个编辑世界**。

### 0.2 卡片"陈旧脆弱"的机制

`packages/web/src/styles/40-settings.css:367-380` 的 `.provider-card` 是 `display:flex; flex-wrap:wrap`，五段内容（头/状态/端点/模型数/动作）随内容折行：

- 卡片高度随内容变化 → 列表参差
- `.card-actions { justify-content: flex-end }` → 「应用」按钮孤悬右下
- `.card-endpoint { overflow-wrap: anywhere }` → URL 在中间断行

### 0.3 内置供应商清单（无本地服务）

`packages/providers/src/config.ts` 的 `PROVIDER_PROFILES` 共 10 条：deepseek / glm / qwen / wudao / anthropic / kimi / minimax / glm-code / kimi-code / minimax-code。**没有 ollama，没有 vllm。**

`BuiltinProviderName` 是 `Object.keys(PROVIDER_PROFILES)` 推出的编译期并集（`config.ts:361`）——**一个 id 只能有一张卡**，撑不住"多个 Ollama 实例"。

### 0.4 Key 删除不生效——三个独立缺陷

| # | 缺陷 | 坐标 |
| --- | --- | --- |
| ① | 会话把 Key 从凭据文件拷贝进 `liveConfig.apiKeys`；`createLiveKeyPool` 的 getter 每次请求读**这份内存副本**，不读文件 | `packages/cli/src/driver/session-engine.ts:286` |
| ② | `keyRefreshPending` 只在「文件有、池子没有」时 true——只认新增，不认删除 | `packages/cli/src/commands/provider.ts:265-273` |
| ③ | 全链路没有删除 Key 的 op；UI 空 Key 时 `save()` 直接跳过 Key 分支，空值既不写也不删 | `packages/cli/src/driver/settings-ops.ts:901` / `ProviderDetail.tsx:246` |

`key-pool.ts:151` 的注释声称 "the live pool HAS no independent key list… structurally cannot serve a key the current config does not carry" —— 这条不变量被 `liveConfig` 这层拷贝打破了。注释描述的是理想，不是现状。

### 0.5 免 Key 的硬障碍

- `resolveProviderConfigResult`：`if (!apiKey) return { ok: false, reason: NO_KEY_REASON }`（`config.ts:773`）
- `createKeyPool` / `createLiveKeyPool`：空池直接 throw（`key-pool.ts:80`、`:181`）

本地推理服务默认不要 Key，所以"默认提供 Ollama"必须先让无 Key 路径成立。

---

## §1 供应商列表：定高一行的密集列表

### 1.1 形态

`.provider-cards` 从卡片堆改为**发丝线分隔的行列表**。每行固定高度、单行不折行：

```
供应商                                  [搜索]  ＋ 添加
──────────────────────────────────────────────────────────
● ollama      本地·免Key    localhost:11434       6 模型
● ollama-lab  本地·免Key    192.168.1.9:11434     离线
● vllm-gpu0   本地·免Key    localhost:8000        4 模型
● deepseek    云端·已配      api.deepseek.com      3 模型   ✓ 当前
● glm         云端·缺Key     open.bigmodel.cn      1 模型
──────────────────────────────────────────────────────────
╌ ＋ Ollama   ╌ ＋ vLLM
```

### 1.2 行的信息结构（固定 5 列）

| 列 | 内容 | 约束 |
| --- | --- | --- |
| 状态点 | 8px 圆点，颜色沿用现有 `.dot` 令牌 | 固定宽 |
| 名称 | 供应商 label | `max-content`，超长省略 |
| 类型徽标 | `本地·免Key` / `云端·已配` / `云端·缺Key` / `未配 Key` | 固定宽，`max-content` |
| 端点 | mono，单行省略，`title` 带全文 | `minmax(0,1fr)` 吃掉剩余空间 |
| 尾列 | 模型数 / 离线 / `✓ 当前` | `max-content` |

**布局方式**：`display:grid; grid-template-columns: auto max-content max-content minmax(0,1fr) max-content`。不用 flex-wrap——这是"脆弱"的直接来源。

### 1.3 删掉的东西

- 每行右对齐的「应用」按钮（切换搬到弹窗，见 §2.5）
- 状态词与类型徽标的重复（`卡状态` 与 `DOT_TEXT` 说的是同一件事）
- `.provider-card` 上所有 `flex-wrap` 相关规则

### 1.4 保留的东西

- 搜索框：跨字段（名称 / id / baseUrl / 端点 / 模型名），逻辑不变（`ProviderTab.tsx:161-170`）
- 无效条目行（`invalidReason`）：灰显 + 从行内删除，规则不变
- 点击整行 → 打开详情弹窗

### 1.5 不做的事

**不做后台探活**（用户裁定）。列表只显示端点和已存事实，在线与否在弹窗里点「测试连接」或「拉取模型」时才知道。零后台网络请求。

---

## §2 供应商弹窗：单一表单

### 2.1 核心决定

**删掉「编辑」和「配置模型」两个门，弹窗打开即表单。** 所有字段常驻可改，模型就是可增删的行列表（内嵌 `/models` 拉取）。底部唯一主按钮「保存」。

删除的代码：
- `ProviderDetail` 的 `editing` 状态与读写两态渲染分支
- `ModelConfigModal` 组件文件及 `90-provider-rounds.css` 中 `.mcm-*` 规则
- `modelsPayload` / `RowDraft` 从模态迁回详情组件

**测试迁移（独立工作量，不是顺手删）**：

| 文件 | 行数 | 处置 |
| --- | --- | --- |
| `packages/web/tests/model-config-modal.test.tsx` | 557 | **改写**为 `provider-detail-form.test.tsx`，覆盖：手填模型名+添加 / 「拉取 ▾」下拉选择 / 行删除 / 保存时模型列表进 payload |
| `packages/web/tests/provider-tab.test.tsx` | — | 11 处「编辑」「配置模型」相关断言改写为新表单形态 |
| 另有 6 个文件引用 `ModelConfigModal` / 「配置模型」 | — | 同步改写或删除对应断言：`omega99-204-fullwidth-colon-receipts`、`provider-detail.test`、`flow-visual.test`、`arc116c-icon-system.test`、`omega99-301-modal-unify-receipts`、`omega99-309-ime-guard-coverage` |

改写后的测试必须保留原覆盖的三条模型编辑路径（手动添加、`/models` 拉取、行删除）——它们是新表单的核心交互，覆盖不能变薄。

### 2.2 弹窗结构

```
供应商 · ollama                              ✕
─────────────────────────────────────────────────
 [ 切换到该供应商 ]        ← 仅当该供应商不是当前时出现

接入
  名称     [ ollama                ]
  端点     [ http://localhost:11434/v1 ]
  协议     [ OpenAI Chat          ▾ ]
  API Key  [ 可选，本地服务可空     ] [ 测试连接 ] [ 删除 Key ]

模型
  qwen3:8b          128K        ☆ 使用   ✕
  llama3.3:70b      128K        ☆ 使用   ✕
  [ 输入模型名…           ] [ 拉取 ▾ ]  ＋
─────────────────────────────────────────────────
                                [ 取消 ]  [ 保存 ]
```

### 2.3 字段分组

| 组 | 字段 | 说明 |
| --- | --- | --- |
| 接入 | 名称 / 端点 / 协议 / API Key | 全部常驻可编辑 |
| 模型 | 模型行列表 + 添加行 | 手动输入与 `/models` 拉取并列 |
| 行为 | Persona 绑定 / 推理档绑定 | 从旧「行为」组原样保留 |

### 2.4 保存语义

**一次「保存」提交全部：** Key（若有输入）+ 注册表配置（含模型列表）。沿用现有 `save()` 的双 lane 并行（`ProviderDetail.tsx:238-247`），Key 失败不阻塞配置保存。

**创建与编辑同一组件。** `NewProviderDetail` 并入 `ProviderDetail`，由 `card === null` / 草稿态区分。创建时「保存」即创建。

### 2.5 切换入口

弹窗顶部「切换到该供应商」，仅在该供应商不是当前供应商时**且该供应商有可运行模型时**渲染/启用。它提交 `/provider <id>`，是原卡片「应用」按钮的孪生——**同一 lane，同一收据文案**。

**模型列表为空时按钮禁用**，`title` 说明原因：「该供应商还没有模型——先添加模型再切换」。理由：解析层对无模型的 custom 条目会 throw `needs-model`（"custom provider has no model to run"），若按钮可点，新手会撞一个看不懂的报错。禁用把错误挡在源头。

这直接影响本地服务的新建流程：预设建出的实例初始无模型（§3.3），用户必须先拉取或手填模型，才能切换到它。这是正确的顺序——先有模型，再切过去。

模型行上的「使用」（`modelPickCommand`）保持行内即时生效。

### 2.6 行内即时动作（不参与保存）

这些写的是别的 store，点了立刻生效，与「保存」无关：

| 动作 | 写入目标 |
| --- | --- |
| 模型行 ☆ | `model.defaultModel` |
| 模型行「使用」 | `/model` 或 `/provider` 会话切换 |
| 「测试连接」 | 无写入，只探测 |
| 「切换到该供应商」 | 会话切换 |

### 2.7 删除供应商

仅自定义条目（`custom === true`）显示「删除供应商」，红色，二次确认。内置条目无此按钮。

---

## §3 本地供应商：Ollama / vLLM 多实例

### 3.1 为什么不是内置 supplier

`BuiltinProviderName` 是编译期唯一 id，**一个 id 只能有一张卡**。多实例意味着每个实例必须是注册表里一条独立记录。因此 Ollama / vLLM 是**注册表条目**，不是 `PROVIDER_PROFILES` 成员。

### 3.2 注册表新字段

`~/.wudao/providers.json` 的 `UserProviderConfig` 增加两个字段（`packages/providers/src/registry.ts`）：

```jsonc
{
  "version": 1,
  "providers": {
    "ollama": {
      "label": "Ollama",
      "baseUrl": "http://localhost:11434/v1",
      // defaultModel 省略 —— 建时还没有模型；见 3.3 的说明
      "reasoningFormat": "none",
      "wire": "openai-chat",
      "keyless": true,        // ← 新：允许无 Key 解析
      "preset": "ollama"      // ← 新：来源标记
    }
  }
}
```

| 字段 | 类型 | 语义 |
| --- | --- | --- |
| `keyless` | `boolean?` | true 时无 Key 也判为可用；请求不带 `authorization` 头。用户显式填了 Key 则照常发送（覆盖 vLLM `--api-key` 形态） |
| `preset` | `"ollama" \| "vllm" \| undefined` | 来源标记。仅用于展示徽标与预设行状态，不参与解析语义 |

**两个字段都只在注册表层，不进 `ProviderProfile` 编译期常量。** `validateUserProviderEntry` 增加对应校验：`keyless` 必须 boolean；`preset` 必须是枚举值之一或 undefined，其他值拒绝该行（fail-visible，与现有字段同规则）。

### 3.3 预设行

列表末尾固定渲染：

```
╌ ＋ Ollama   ╌ ＋ vLLM
```

点击 → 建一条注册表记录：

| 预设 | id 基名 | baseUrl | label |
| --- | --- | --- | --- |
| Ollama | `ollama` | `http://localhost:11434/v1` | `Ollama` |
| vLLM | `vllm` | `http://localhost:8000/v1` | `vLLM` |

id 去重规则：基名已存在则递增后缀 `-2` / `-3` …（沿用 `ID_RE = /^[A-Za-z][A-Za-z0-9_-]*$/`，`ollama-2` 合法）。建完后立即打开该实例的详情弹窗，焦点落在端点输入框——用户下一步通常是确认端口。

**创建的 payload 必须省略 `defaultModel`，不能写空串。** `validateUserProviderEntry` 明确拒绝 `defaultModel === ""`（"defaultModel must be a non-empty string"）。新建的实例因而暂时没有可运行的模型，直到用户添加模型或拉取 `/models`。这是正确状态，不是缺陷——本地服务本来就要先 `ollama pull`。弹窗打开后模型区应直接聚焦在「拉取 ▾」上，让下一步成为顺手动作。

**模型解析（2026-12-02 修订）**：解析层在 `defaultModel` 缺省时**回落到 catalog 第一条**（声明顺序即偏好顺序）。最初的实现只读 `defaultModel`，于是「加完模型 → 点切换」被 `needs-model` 拒绝——而拒绝文案还写着「add a models list」，正好是用户刚做完的事；把它设为 ★ 默认还会在 boot 时直接抛错。两条解析腿（`resolveProviderConfigResult` 与 `resolveProviderSwitch`）现在同规则：`defaultModel` 非空优先，否则第一条模型；两者都空才拒绝。表单保存时也会把第一行落成 `defaultModel`，让表单里的行序真正成为偏好序。

**预设行永远可用**，不因已有实例而隐藏——这就是"多个 Ollama"的入口。

### 3.4 状态判定

`buildProviderMatrix`（`packages/cli/src/driver/settings-ops.ts:222-233`）的状态计算增加 keyless 分支：

```
if      (keyless && endpoint === null)      → "missing-endpoint"
else if (keySource === null && !keyless)    → "missing-key"      ← 非 keyless 保持现状
else if (endpoint === null)                  → "missing-endpoint"
else                                          → "ready"
```

**只有 keyless 条目把端点判据提到前面；非 keyless 条目保持 Key 优先。**

原因：`wudao` 这类 `requiresBaseUrl: true` 且无 `defaultBaseUrl` 的内置档，无 Key 时端点必然也为 null。若一律端点优先，它就从 `missing-key` 变成 `missing-endpoint`——对新手是更差的指引（他们真正缺的是 Key），也会让现有测试 `settings-ops.test.ts:86-87`（钉着 "missing-key wins as the primary blocker"）变红。

keyless 是唯一需要端点优先的情形：免 Key 条目若没端点，报"缺端点"才是有用的提示。

列表徽标据 `preset` + `keyless` + `status` 组合渲染：`本地·免Key` / `云端·已配` / `云端·缺Key`。

### 3.5 Key 解析链（单一权威定义）

**本节是 Key 解析的唯一权威描述。§4 引用本节，不另行定义。**

一条链路，四个消费者（主请求引擎、两个探针、状态矩阵）共用同一语义：

```
1. env 池 —— 仅当 provider === 当前选中的 provider 时生效
                （WUDAO_API_KEY / WUDAO_API_KEYS / OPENAI_API_KEY；最高优先，CI 不可被遮蔽）
2. 凭据文件[当前 provider]        ← 每次调用实时读盘，不缓存
3. 借用池（仅当 1、2 皆空且该池非空；见 §4.1a）
4. 若仍为空：
     该 provider 声明 keyless → 空池是合法状态，请求不带 authorization 头发出去
     否则                     → 拒绝，返回 NO_KEY_REASON
```

### 3.5.0 env 池的 provider 门控（不可省略）

第 1 步的 `provider === 当前选中` 是这个链条里**唯一**的 provider 归属判据，必须原样保留。

原因：env 池本身**没有 provider 区分**——`WUDAO_API_KEY` 是一个全局单值，无法知道它属于哪家。现有代码因此只把 env Key 算给当前选中的 provider：

```ts
provider === selected && envPool.length > 0 ? "env" : (credentials[provider] ?? "").trim() !== "" ? "credentials" : null
```

去掉这个门控的后果：只要设了 `WUDAO_API_KEY`，deepseek / glm / qwen / anthropic / kimi / … 十张卡全部变成 `ready`，点任何一个都拿同一个 Key 去发——既是功能错误（Key 会发到不相干的端点），也是安全问题。

**保持现状，不改。** 并加测试钉死（T27）。

### 3.5.0b `resolveProviderConfigResult` 是 config 的产地，必须一起改

这是 §4 能成立的前提，上一稿遗漏了。

现有事实：`resolveProviderConfigResult` 在无 Key 时返回 `{ ok: false, reason: NO_KEY_REASON }`（`config.ts:773`），**因此它产出的每个 `ProviderConfig` 都带着非空 `apiKey`**。整条链的正确定义依赖于这条不变量。

- `liveConfig.apiKey` 因而恒非空 → `WIZARD_PLACEHOLDER_KEY` 恒非空
- `session-engine.ts:826` 的 `liveConfig.apiKey !== WIZARD_PLACEHOLDER_KEY` 恒为 true
- `commands/provider.ts:116` 的 `.filter(k => k !== "" && k !== WIZARD_PLACEHOLDER_KEY)` 只滤空串和哨兵，滤不掉 `undefined`

keyless 条目要产出"没有 Key 的 config"，这层必须改：

| 环节 | 改动 |
| --- | --- |
| `ProviderConfig.apiKey` | 类型放宽为 `string \| undefined` |
| `resolveProviderConfigResult` | keyless 且无 Key → **返回 `ok: true`**，`apiKey: undefined`（不再是 `{ok:false}`） |
| `ProviderConfig.apiKeys` | 同上；keyless 无 Key 时为空数组或 undefined |
| `commands/provider.ts:116` | 过滤条件补 `k !== undefined`（否则 `[undefined]` 会被当成"有一个 Key"） |
| `session-engine.ts:826` | 显式判断 `apiKey !== undefined && apiKey !== WIZARD_PLACEHOLDER_KEY` |

**非 keyless 路径字节不变**：无 Key 仍返回 `{ok:false, NO_KEY_REASON}`。这是回归红线（R7）。

### 3.5.0c 探针的 endpoint 门控保持现状

`settingsTestConnection` 与 `settingsListModels` 的 endpoint 解析同样是"env 覆盖只对选中的 provider 生效"：

```ts
const endpoint = (id === selected ? (env.WUDAO_BASE_URL ?? env.OPENAI_BASE_URL) : undefined) ?? profile.defaultBaseUrl ?? null;
```

**§3.5.2 只改 Key 部分，endpoint 门控保持原样不改。** 否则非选中的本地实例会拿 env 的 `WUDAO_BASE_URL` 去探测一个毫不相干的端点。

### 3.5.1 空池是一条贯穿路径，不是条件分支

这是本节最重要的实现约束。`createKeyPool` / `createLiveKeyPool` **在空池时直接 throw**（`key-pool.ts:80`、`:181`），`KeyPool.select()` 也在为空时 throw。所以 keyless 支持不是"在发请求处加个 if"——空池要能作为合法状态贯穿到引擎。

需要改的四处：

| 位置 | 改动 |
| --- | --- |
| `createKeyPool` / `createLiveKeyPool` | 新增 `allowEmpty` 选；为 true 时不 throw 构造 |
| `KeyPool.select()` | 空池 + `allowEmpty` 时返回 `null`（而非 throw）；非 `allowEmpty` 时保持 throw |
| `openai-engine.ts` | `select()` 返回 null → 不设 `authorization` 头 |
| `anthropic.ts` | 同上；`x-api-key` 与 `bearerAuth` 的 `authorization` 同理 |

**`select()` 返回 null 是唯一的新语义。** 把所有 `const apiKey = keyPool.select()` 的消费点改成可空检查——这是编译期能强制的事（返回类型从 `string` 变 `string | null`），漏掉的地方 tsc 直接报错。

**回归红线**：`allowEmpty` 缺省为 false，静态池非空时的行为、`select()` 的返回类型窄化行为必须逐字节不变（`key-pool.test.ts` 现有断言全绿）。

### 3.5.2 两个探针

`settingsTestConnection`（`settings-ops.ts:914`）与 `settingsListModels`（`provider-registry-ops.ts`）当前在无 Key 时返回 `bad("no-key")`——文案「请先保存或粘贴 Key 再测试」。对 keyless 条目这是错误的提示：本地服务本来就不要 Key，用户没做错任何事。

两处都改为：**keyless 且无 Key 时不返回 `no-key`，照常发请求（不带 `authorization`）**。失败分类逻辑不变（连不上仍是 `network`，模型不存在仍是 `model`）。

这是本地服务可用的前提——新手打开 Ollama 详情的第一个动作就是点「测试连接」或「拉取 ▾」。

### 3.6 id 不可改，删除后复用基名

系统**没有改 id 的操作**：`settingsSaveProvider(id, config)` 只改该 id 下的配置，`settingsDeleteProvider` 是整条删除。用户能改的只有 label（显示名），`preset` 不受影响。

因此不存在"重命名后两条同类型实例并存"的问题。真实行为是：**删除预设条目后再点预设行，id 会复用基名**（`ollama` → 删除 → 再建仍是 `ollama`）。这是正确的——删除已经释放了该标识。

---

## §4 Key 删除立即生效

### 4.1 核心：Key 不再是内存快照

`session-engine.ts:286` 的 key pool getter 从读 `liveConfig.apiKeys` 改为**每次请求走 §3.5 的解析链**：

```
env 池 → 凭据文件[当前 provider]（实时读盘） → 借用池 → keyless 空池 / 拒绝
```

**凭据文件是权威。** 文件里删了，下一笔请求立刻拿不到 Key（除非 env 或借用池仍提供）。

**代价**：每笔请求多一次同步文件读（凭据文件几百字节，约 0.1ms）。换来"删除立即生效"的硬保证。

**覆盖面（2026-12-02 修订）**：最初的实现只改了 `session-engine`（web / `wudao ui`）。
最终 review 指出用户的原始报告并没有限定界面——`wudao`（默认 TUI）、
`wudao --no-tui`（REPL）、`wudao "<prompt>"`（one-shot）以及 auto 模式的
sidecar 分类器仍从 boot 时的内存副本取 Key，删了 Key 照样扣 token。
四个界面已全部改为走**同一个**构造（`createFrontendKeySurface`）：活体池 +
解析 deps + 借用槽，一份拼写。以后的界面若自建池，`tests/live-key-surfaces`
的接线钉会红。

### 4.1a 借用池：一个必须保留的兜底，且必须与文件联动

现有设计有一个刻意行为：**切到一个没有自己 Key 的供应商时，沿用当前会话的 Key 池**。

- `resolveProviderSwitch`：`borrowedKeyPool = crossProvider && fileKey === "" && pool.length > 0`（`commands/provider.ts:140`）
- 用户可感知的形态：`borrowedKeyPoolNote` 提示「没有 kimi 的独立密钥——沿用当前会话的密钥池」（`provider.ts:298`）
- 测试钉着：`m63-provider-switch.test.ts:238`、`effort-tiering.test.ts:332`

**这个行为必须保留。** 直接改成"只读文件"会静默摧毁它——切到无 Key 的目标后每一笔请求都拿不到 Key，是比原 bug 更严重的回退。

**但借用池不能存在 `liveConfig.apiKeys` 里** —— 那正是缺陷①的载体。设计如下：

| 属性 | 决定 |
| --- | --- |
| 存储位置 | `keyPool` 自身的独立槽（`borrowKeys`），**不是** `liveConfig` |
| 何时设置 | `/provider` 切换时，若目标无自有 Key 且来源池非空 |
| 何时清空 | ① 下一次带自有 Key 的切换；② **借用的 Key 在凭据文件中被删除时** |
| 失效判定 | 每次解析借用池时，与凭据文件比对：借用的那些 Key 必须仍能在文件或 env 中找到；找不到的剔除 |

最后一条是"删除立即生效"覆盖借用的关键：借 kimi 用了 deepseek 的 Key，用户把 deepseek 的 Key 删了 → 借用池里的它也消失 → 请求被拒。**不留后门。**

> 实现注意：比对"借用的 Key 是否仍在文件里"需要按 **Key 值**而非 provider id 查——文件是按 id 存的，要扫全表看该值是否还被任何 id 持有。这是 O(id 数) 的字符串比对，凭据文件量级下可忽略。

### 4.2 新增删除 op

`SettingsOps` 端口新增（`packages/cli/src/driver/settings-ops.ts`）：

```ts
settingsDeleteKey(provider: string): Promise<{ readonly provider: string; readonly deleted: boolean; readonly keyCount: number }>
```

行为：读凭据文件 → 删除该 provider 的键 → 原子写回（沿用 `writeCredentialsFile` 的 0600 契约）→ 返回新计数。id 未知或原本无 Key 时 `deleted: false`，不报错。

协议三触点同现有 op 纪律：`web/src/protocol.ts`（ClientOp + reply 类型 + client 方法）→ `server/src/index.ts`（port 可选方法 + dispatch case）→ `cli/src/driver/settings-ops.ts`（handler）。

### 4.3 状态：维持三态，只改文案

**不引入第四态。** 用户删除 Key 后，`status` 就是既有的 `missing-key` —— 文件事实如此，无需额外状态。

`missing-key` 的展示文案可改为两段式，把"刚删除也已生效"这个事实说清楚：

```
未配置 Key（若刚删除，删除已生效）
```

理由：`deletedKeyIds` 这类进程内状态跨重启即丢失，反而让人困惑（`Key 已删除` 重启后退回 `缺 Key`，像是删除没成功）。**删除是否生效由 §4.1 的实时解析保证，不需要靠状态显示兜底。**

> 文案**不进验收测试**——它不是可验证契约，措辞可随 UI 迭代调整。测试只钉 `status` 值（T20/T21）。

- `status` 仍只有 `ready` / `missing-key` / `missing-endpoint` 三个值，wire 协议不变。
- keyless 条目无 Key 时是 `ready`（§3.4）。

### 4.4 请求被拒时的提示

Key 消失后请求发不出去。**不静默失败**，给出明确提示。文案不能说死"被删除"——Key 消失的成因不止一种（删除 / 借用池失效 / 环境变量变更），文案应覆盖全部：

```
供应商 ollama 当前没有可用的 Key —— 在设置页保存 Key，或用 /provider 切换
```

若进程内**确实**是经 `settingsDeleteKey` 触发（该调用点自己知道），可在该次操作的收据里说"已删除，下一笔请求即失效"——**由操作点陈述事实，不由请求失败点猜原因**。

该提示走现有 notice/error 通道（`agent-driver.ts:4170` 的 browse-only 守卫是同类先例）。

**关键实现约束**：这个检查必须发生在**发请求之前**（解析链返回空时），而不是等 HTTP 401 再解释。否则每笔失败请求都可能已经产生了计费副作用。

### 4.5 env Key 边界（用户已确认）

env 里的 Key 删不掉——那是环境变量，不归应用管。同时存在 env Key 和文件 Key 时，删文件 Key 不会让请求失败，因为 env Key 还在（env 本来就优先）。**这是正确行为，不做特殊处理。**

### 4.6 keyRefreshPending 的整体退役

§3.5/§4.1 落地后，Key **不再从 `liveConfig` 读取**，新存的 Key 在下一笔请求时已被解析链自动看到。于是 `keyRefreshPending` 存在的理由全部消失：

| 它原来解决什么 | 落地后 |
| --- | --- |
| 文件有 Key、池子没有 → 提交 `/provider` 让新 Key 进池 | 不需要——解析链每次都读文件 |
| 删除检测 | 从未有过（它只认加法，缺陷②） |
| 向导占位 Key 的完成 | 仍需重建 client——但那是 `isPlaceholderLive` 的职责，与 Key 刷新无关 |

**决定：删除 `keyRefreshPending` 函数**，其占位腿并入 `isPlaceholderLive`。

- `configRefreshPending`（端点 / wire 漂移）**不受影响**，继续走同名 `/provider` 刷新。
- 调用点同步收敛：`agent-driver.ts:5937`、`:6687`、`:6696`、`commands/provider.ts:137`、`repl.ts:3071`、`tui/app-model.ts:284`、`driver/session-engine-switch.ts:67`。
- **不要在删除时顺手删掉借用池逻辑**（§4.1a）——`commands/provider.ts:134-140` 附近的 `fileKeyPreferred` / `borrowedKeyPool` 要完整保留，它们和 `keyRefreshPending` 只是恰好相邻。

> 初稿曾把这条留给"编译器裁决"，现已定为删除。

---

## §5 验收测试

每条对应一个确定性断言，全部走现有测试基座。

### 5.1 列表与弹窗

| # | 文件 | 断言 |
| --- | --- | --- |
| T1 | `packages/web/tests/provider-tab.test.tsx` | `decl(".provider-row", "display") === "grid"` 且 `grid-template-columns` 钉住五列（**不用 `getBoundingClientRect`**——jsdom 不计算布局，恒返回 0，是假绿；真实高度只能走 e2e） |
| T2 | 同上 | 行内不存在「应用」按钮 |
| T3 | 同上 | 点击任意行 → 弹窗打开，且弹窗内无「编辑」「配置模型」两个按钮 |
| T4 | 同上 | 弹窗内所有输入框在打开时即可编辑（无 readonly/disabled 的门） |
| T5 | 同上 | 修改端点后点「保存」→ `settingsSaveProvider` 收到的 baseUrl 为新值 |
| T6 | 同上 | 非当前供应商的弹窗顶部有「切换到该供应商」；当前供应商的弹窗无此按钮 |
| T7 | 同上 | 点「切换到该供应商」→ `submit("/provider <id>")` |
| T8 | 同上 | 创建流程与编辑流程渲染同一组字段名 |

### 5.2 本地供应商

| # | 文件 | 断言 |
| --- | --- | --- |
| T9 | `packages/providers/tests/registry.test.ts` | `keyless` 非 boolean 拒绝该行，reason 具名 |
| T10 | 同上 | `preset` 非枚举值拒绝该行 |
| T11 | `packages/cli/tests/settings-ops.test.ts` | `keyless:true` 且无 Key → `status === "ready"`，`keySource === null` |
| T12 | 同上 | `keyless` 缺省且无 Key → `status === "missing-key"`（现状不变） |
| T12b | 同上 | `keyless:true` 且**无端点** → `status === "missing-endpoint"`（端点优先于 keyless） |
| T13 | `packages/providers/tests/openai-compatible.test.ts` | keyless 无 Key → 请求头**不含** `authorization` |
| T14 | 同上 | keyless 有 Key → 请求头**含** `authorization: Bearer <key>` |
| T15 | `packages/web/tests/provider-tab.test.tsx` | 点「＋ Ollama」两次 → 注册表出现 `ollama` 与 `ollama-2` 两条 |
| T16 | 同上 | 预设建立后立即打开该实例弹窗，焦点在端点输入框 |

### 5.3 Key 删除

| # | 文件 | 断言 |
| --- | --- | --- |
| T17 | `packages/cli/tests/session-engine-keypool.test.ts` | 会话启动后删除凭据文件中的 Key → 下一笔请求的 pool 为空（getter 实时读文件） |
| T18 | `packages/cli/tests/credentials.test.ts` | `settingsDeleteKey` 删除后文件不含该 id，其他 id 不变 |
| T19 | 同上 | 删除不存在的 id → `deleted: false`，不抛错 |
| T20 | `packages/cli/tests/settings-ops.test.ts` | 删除后 card 的 `status === "missing-key"`（三态不变），`keySource === null` |
| T21 | 同上 | env Key 存在时删文件 Key → `status` 仍为 `ready`、`keySource === "env"`（env 仍优先） |
| T22 | `packages/web/tests/provider-tab.test.tsx` | 弹窗 Key 行有「删除 Key」按钮；点击后二次确认；确认后调 `settingsDeleteKey` |
| T23 | `packages/cli/tests/session-engine-keypool.test.ts` | 借用池：切到无自有 Key 的供应商后仍能取到借用 Key；把该 Key 从凭据文件删除 → 下一笔解析拿不到它 |
| T24 | `packages/providers/tests/key-pool.test.ts` | `allowEmpty:true` + 空池 → 构造不 throw、`select()` 返回 `null`；`allowEmpty` 缺省 + 空池 → 仍 throw（现状不变） |
| T25 | `packages/cli/tests/settings-ops.test.ts` | keyless 条目无 Key → `settingsTestConnection` **不**返回 `no-key`，按实际网络结果分类 |
| T26 | `packages/cli/tests/provider-registry-ops.test.ts` | keyless 条目无 Key → `settingsListModels` 发请求且不带 `authorization` 头 |
| T27 | `packages/cli/tests/settings-ops.test.ts` | env 池的 provider 门控：设 `WUDAO_API_KEY` 且选中 deepseek 时，glm/qwen 仍是 `missing-key`（不得全部变 ready） |
| T28 | `packages/providers/tests/config.test.ts` | keyless 条目无 Key → `resolveProviderConfigResult` 返回 `ok:true` 且 `apiKey === undefined`；非 keyless 无 Key → 仍返回 `ok:false, NO_KEY_REASON` |
| T29 | `packages/web/tests/provider-tab.test.tsx` | 模型列表为空时「切换到该供应商」禁用；加一个模型后启用 |
| T30 | `packages/cli/tests/provider-registry-ops.test.ts` | 探针的 endpoint 门控：非选中 provider 探测时不使用 env 的 `WUDAO_BASE_URL` |

### 5.4 回归红线（必须保持绿）

| # | 断言 |
| --- | --- |
| R1 | `packages/providers/tests/config.test.ts` 的 10 条内置档案 `toEqual` 全钉不动 |
| R2 | 有 Key 时的请求头/请求体与改动前逐字节相等（`omega99-64-registry-headers-wire.test.ts` 等） |
| R3 | `key-pool.test.ts` 的静态池语义不变 |
| R4 | 内置档案（非 keyless）无 Key 时仍报 `missing-key`，行为与改动前一致 |
| R5 | 跨供应商借用 Key 的兜底行为不回退（`m63-provider-switch.test.ts`、`effort-tiering.test.ts` 全绿） |
| R6 | `KeyPool.select()` 在非 `allowEmpty` 池上的返回类型与用法不变（非空池无 `null` 分支） |
| R7 | 非 keyless 条目无 Key 时 `resolveProviderConfigResult` 仍返回 `{ok:false, NO_KEY_REASON}`，错误路径与文案不变 |
| R8 | env 池的 provider 门控行为不变（`WUDAO_API_KEY` 只算给选中 provider） |

---

## §6 非目标

- **不做后台探活**（用户裁定，§1.5）
- **不把 Ollama / vLLM 加进 `BuiltinProviderName`**（多实例约束）
- **不做模型下载/管理**（Ollama 的 `ollama pull` 不接管）
- **不改压缩、权限、session 持久化**
- **不动现有的 Persona / 推理档绑定语义**
- **不引入 `[1m]` 后缀机制**
- 不改 `wudao` 内置档案的 `requiresBaseUrl` 行为

## §7 实施顺序

依赖关系决定顺序，每步落地即可独立验证：

**注意：§3.5 与 §4.1 是同一件事（Key 解析链），必须一起做。** 分开做会得到一个半成品——比如改了主引擎却没改探针，或改了文件读取却弄丢借用池。

1. **Key 解析链（§3.5 + §3.5.0b + §4.1 + §4.1a）** —— 一次做完：
   - `ProviderConfig.apiKey` 放宽为可空 + `resolveProviderConfigResult` 的 keyless 分支
   - `key-pool.ts` 的 `allowEmpty` + `select(): string | null`
   - 四个消费点（openai-engine / anthropic / 两个探针）
   - `session-engine.ts` 的 getter 改实时解析 + 借用池独立槽
   - `commands/provider.ts:116` 的 undefined 过滤 + `session-engine.ts:826` 的显式判空
   - `settingsDeleteKey` op + 协议三触点
   先修安全缺陷。这一层改动最广（横跨 providers 与 cli 两包），但每一处都有测试钉着，可独立验证。**env 门控（§3.5.0）在这步保持原样，不要顺手改。**

2. **本地供应商数据层（§3.2–§3.4）** —— 注册表字段 `keyless` / `preset` + 校验 + 状态判定。依赖第 1 步的解析链已能表达"无 Key 合法"。

3. **列表重做（§1）** —— 纯 CSS + 行结构。可与第 2 步并行。

4. **弹窗合并（§2）** —— 依赖第 3 步的行点击入口和第 2 步的预设行，是最大的一块。含 §2.1 的测试迁移（557 行模态测试改写 + 6 个文件同步），这部分**单独排期**，别当成顺手活。

5. **测试补齐（§5）** —— 跟随各步落地，不留到最后。
