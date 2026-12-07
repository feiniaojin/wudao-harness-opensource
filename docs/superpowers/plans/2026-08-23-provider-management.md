# Provider 管理升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 provider 体系从"编译期 4 家闭合并集"升级为"运行时注册表"：自定义 provider、百级规模交互、模型手工+/models 拉取、每模型 contextLength 接入上下文预算（spec `docs/superpowers/specs/2026-08-23-provider-management-design.md` @11718f2，R1-R4）。

**Architecture:** `~/.wudao/providers.json` 全局注册表（overlay∪自定义，逐字段 `??` 合并）+ `ProviderName` 放宽为 string（`BuiltinProviderName` 保留内置并集）+ 3 个新 settings op + ProviderTab master-detail。波次：W1=T1（providers 包地基）→ W2=T2（cli 闸门/接线）→ W3=T3（wire op；BASE=T2 合并后）→ W4=T4∥T5（UI ∥ 校验收口，文件不相交）→ W5=T6（evals pins）→ fable 终审。**T2 与 T3 必须串行**——两者都改 `settings-ops.ts` 的矩阵区，并行必撞。

**Tech Stack:** TypeScript/ESM strict、vitest、既有 mock-ws harness（`packages/web/tests/mock-ws.ts`）、settings-ops 注入模式（`SettingsOpsDeps.fetchImpl`）。

## Global Constraints

- **spec 为准**：`docs/superpowers/specs/2026-08-23-provider-management-design.md`（§3 注册表语义、§5 op 表、§7 解析序、§9 不做清单）。冲突时停下来问控制器，不自作主张。
- **key 永不进注册表**——只落 `~/.wudao/.credentials.yaml`（现有 `saveProviderKey`，文件层零改动）。
- **overlay = 逐字段 `overlay ?? base` 全字段合并**（含 reasoningFormat/thinkingLevelMap/supportsReasoningEffort/acceptsReasoningOnlyFinish）；内置 id 不可删除；自定义必须有 baseUrl。
- **fail-visible**：注册表 load 返回 `{entries, invalid:[{id,reason}]}`；非法条目跳过但带原因进 `settingsStatus`；读取失败绝不阻断 boot（内置永远可用）。
- **contextLength 解析序**（spec §7，已读码定论）：`settings.autoCompactWindow`（显式旋钮，clamp 100k–1M）> per-model > provider 默认 > `WUDAO_CONTEXT_WINDOW` > 64_000。per-model 值不走 clamp。loop 的 `min(learnedWindow, baseWindow)` 与 413 calibrate **不动**。
- **evals 隔离**：evals 在隔离 home 跑、不读用户注册表；det 套件用显式注入的 registry fixture。
- 请求序列化零改动（前缀缓存字节稳定不受影响）；providers 包 ModelClient **不加** GET/listModels（探测请求留 settings-ops，经 `fetchImpl` 注入）。
- git：按文件名 stage（禁 `git add -A`）；一律 `git -C <绝对路径>`；每 task 独立 commit。
- 门禁：task 级 `pnpm --filter <pkg> exec vitest run`；终门/合并门 `(pnpm -r --workspace-concurrency=1 build && pnpm -r --workspace-concurrency=1 test)`，flake 按 solo 复跑裁定。
- 参考项目（工作区其余目录）只读。auto mode：不向用户提问，歧义问控制器（通过报告）。

---

### Task 1: providers 包 — 注册表 + 类型放宽 + 窗口解析（地基，其余全依赖）

**Files:**
- Create: `packages/providers/src/registry.ts`
- Create: `packages/providers/tests/registry.test.ts`
- Modify: `packages/providers/src/config.ts`（类型拆分 + resolver 参数）
- Modify: `packages/providers/src/index.ts`（导出）

**Interfaces（Produces，T2/T3 消费，签名逐字）：**
```ts
// registry.ts
export interface ProviderModelEntry { readonly name: string; readonly contextLength?: number }
export interface UserProviderConfig {
  readonly label?: string; readonly baseUrl?: string; readonly defaultModel?: string;
  readonly reasoningFormat?: ReasoningFormat; readonly windowMode?: WindowMode;
  readonly defaultContextLength?: number; readonly models?: readonly ProviderModelEntry[];
  readonly thinkingLevelMap?: ProviderProfile["thinkingLevelMap"];
  readonly supportsReasoningEffort?: boolean; readonly acceptsReasoningOnlyFinish?: boolean;
  readonly requiresBaseUrl?: boolean;
}
export interface ProviderRegistryFile { readonly version: 1; readonly providers: Record<string, UserProviderConfig> }
export interface RegistryLoadResult { readonly entries: ReadonlyMap<string, UserProviderConfig>; readonly invalid: readonly { id: string; reason: string }[] }
export type EffectiveProfile = ProviderProfile & { readonly models: readonly ProviderModelEntry[]; readonly defaultContextLength?: number; readonly custom: boolean };
export function readProviderRegistrySync(path?: string): RegistryLoadResult          // 容错：缺文件→空；畸形→invalid 条目
export function writeProviderRegistrySync(path: string, file: ProviderRegistryFile): void  // 原子 tmp+rename 0600
export function effectiveProfiles(userEntries: ReadonlyMap<string, UserProviderConfig>): ReadonlyMap<string, EffectiveProfile>  // 内置⊕overlay⊕自定义
export function validateUserProviderEntry(id: string, cfg: unknown): { ok: true; value: UserProviderConfig } | { ok: false; reason: string }
export function resolveContextWindowTokens(profiles: ReadonlyMap<string, EffectiveProfile>, providerId: string, model: string, envValue: number): number
// config.ts
export type BuiltinProviderName = "deepseek" | "glm" | "qwen" | "wudao";
export type ProviderName = string;                      // 放宽；PROVIDER_PROFILES: Record<BuiltinProviderName, ProviderProfile> 不动
export function isBuiltinProviderName(v: string): v is BuiltinProviderName;
// resolveProviderConfigResult 增加第 4 参 providers?: ReadonlyMap<string, EffectiveProfile>：
// 命中注册表 → 按 EffectiveProfile 构造 ProviderConfig（自定义缺 baseUrl → 与 wudao 同型的 requiresBaseUrl 报错）
// 既非内置也非注册表 → throw，文案枚举内置四家 + "或注册表中的自定义 provider（~/.wudao/providers.json）"
```
**Consumes:** `config.ts` 现有 `ProviderProfile`/`PROVIDER_PROFILES`/`resolveProviderConfigResult`/`REASONING_FORMATS`/`WindowMode`；`credentials.ts` 的 `ID_RE` 语义（本包内重声明同 regex，勿跨包 import cli）。

**实现要点：**
- 校验规则（validateUserProviderEntry）：id 匹配 `/^[A-Za-z][A-Za-z0-9_-]*$/`；`baseUrl` 为 http(s) URL（有则验）；`defaultContextLength`/`contextLength` 正整数 ≤ 10_000_000；模型名非空字符串且无重复；`reasoningFormat ∈ REASONING_FORMATS`；未知字段忽略（前向兼容）。
- `effectiveProfiles`：对 `ProviderName`(key) 命中 `isBuiltinProviderName` → `{...builtinProfile, ...definedFields(overlay), custom:false}`；否则要求 `baseUrl` 存在（无 → 该条目不进 entries，由调用方在 invalid 里体现——read 时校验、merge 时防御性跳过）且 `custom:true`、`requiresBaseUrl:true`。overlay 的 `models` 是**整体替换**（非拼接）。
- `resolveContextWindowTokens`：`profile.models.find(m=>m.name===model)?.contextLength ?? profile.defaultContextLength ?? envValue`（envValue 由调用方传已解析的 env/64k 值）。
- config.ts 改动最小化：`ProviderName` 别名化后全包 tsc 必须仍 0 error（`Record<ProviderName,...>` 处若报错改 `Record<BuiltinProviderName,...>`）。

- [ ] **Step 1: 红测** `tests/registry.test.ts`：①overlay 逐字段合并（含 reasoningFormat 覆盖 deepseek）②自定义缺 baseUrl → invalid ③畸形 JSON → entries 空 + invalid 带原因 + 不 throw ④写读往返（0600 权限、原子性不测）⑤`resolveContextWindowTokens` 四级序 5 个 case ⑥`resolveProviderConfigResult` 命中自定义（带 key、baseUrl 进 ProviderConfig）与 unknown throw 文案 ⑦`isBuiltinProviderName` 边界。跑红：模块不存在。
- [ ] **Step 2: 实现 registry.ts + config.ts 改动 + index.ts 导出** → 跑绿（新测试 + `pnpm --filter @wudao-org/providers exec vitest run` 全量 + `tsc --noEmit`）。
- [ ] **Step 3: 全仓冒烟** `pnpm -r --workspace-concurrency=1 build` 必须过（ProviderName 放宽可能暴露下游类型错误——**若有，属本任务修复范围**，只改类型不改行为）。
- [ ] **Step 4: Commit**（按名 stage 三文件 + 受波及的类型修复文件）`feat(providers): runtime provider registry + name widening + context-window resolution`

---

### Task 2: cli — 闸门 registry-aware + contextWindowTokens 接线（依赖 T1）

**Files:**
- Modify: `packages/cli/src/run.ts`（`bootSelectedProvider` :88-91 去硬编码）
- Modify: `packages/cli/src/commands/model.ts`（`availableModels` :28-47 + `ModelChoice` + `resolveModelArgument`）
- Modify: `packages/cli/src/commands/provider.ts`（`validateProviderName` :29-37、`providerRows`）
- Modify: `packages/cli/src/driver/settings-ops.ts`（`PROVIDER_MATRIX` :65 → 合并视图；`settingsSaveKey` :521 与 `settingsTestConnection` :532 放闸；`settingsStatus` 矩阵含 invalid 徽标数据）
- Modify: `packages/cli/src/plugins.ts:532`（persona/model 简写 gate）
- Modify: `packages/cli/src/index.ts`（boot 两处 env 读点 :534-536/:1196）、`packages/cli/src/repl.ts`（`buildModel` :603 前的窗口解析）、`packages/cli/src/driver/session-engine.ts`（构建点 :242 + `onProviderSwitch.build` :574）、`packages/cli/src/agents/index.ts`（`createProviderModelResolver` :88-103）、`packages/cli/src/workflow/cli.ts`（:378/:512）
- Create: `packages/cli/tests/provider-registry-cli.test.ts`

**Interfaces:**
- Consumes (T1): `readProviderRegistrySync`/`effectiveProfiles`/`resolveContextWindowTokens`/`isBuiltinProviderName`。
- Produces (T3/T4 消费): cli 侧 helper `loadEffectiveProfiles(): ReadonlyMap<string, EffectiveProfile>`（进程内一次读盘 + 传入路径可覆写，测试用 tmp home）；`ModelChoice` 增 `contextLength?: number`；`availableModels(env)` 返回含注册表模型（source: `"profile"|"env"|"registry"`）。

**实现要点：**
- 三个硬编码点统一改走 `loadEffectiveProfiles()`；`bootSelectedProvider`：`profiles.has(raw) ? raw : "deepseek"`。
- `/provider` 校验：`isBuiltinProviderName(id) || profiles.has(id)`；切换 resolve 走 T1 的 resolver（传 profiles）。
- `settingsSaveKey`/`settingsTestConnection`：`!isBuiltinProviderName(id) && !profiles.has(id)` 才 throw（放闸自定义）。testConnection 的 `contextWindowTokens=64_000` 硬编码**保持不动**。
- 窗口接线：各构建点在构造 liveConfig 处 `resolveContextWindowTokens(profiles, providerId, model, envNumber)` 得值替换原 `Number(env ?? 64000)` 读点；`resolveAutoCompactSettings` 调用形状不变（per-model 值从 envWindowTokens 参数侧进入，clamp 逻辑零改动）。**provider/model 切换路径（onProviderSwitch.build、/model 后的重建）必须重算**。
- 测试：`WUDAO_GLOBAL_HOME` 指 tmp，写 providers.json fixture（overlay+自定义+invalid 各一）→ 断言 `/provider my-gw` resolve 成功、`availableModels` 含 registry 条目与 contextLength、缺 baseUrl 条目不出现、boot 窗口 = per-model 值、`settingsTestConnection` 对自定义 id 不再 throw（mock fetchImpl）。

- [ ] **Step 1: 红测**（上述 fixture 断言）→ 跑红
- [ ] **Step 2: 实现** → `pnpm --filter wudao-harness exec vitest run`（cli 包名以 package.json 为准）全绿 + tsc 0
- [ ] **Step 3: Commit** `feat(cli): registry-aware provider gates + per-model context window threading`

---

### Task 3: wire — 3 新 op + ProviderCard 扩展 + server relay（依赖 T2 合并；BASE=T2 之后）

**Files:**
- Modify: `packages/web/src/protocol.ts`（ClientOp :159-162 增 3、reply 类型 :234-302、`ProviderCard` :235-243 扩展、client 方法 :1023-1048、mutation-vault 分类 :631-660）
- Modify: `packages/server/src/index.ts`（UiDriverPort :52-61 增可选方法、dispatch :616-686 增 3 case、stripSecrets 覆盖新 op）
- Create: `packages/cli/src/driver/provider-registry-ops.ts`（handler 实现：saveProvider/deleteProvider/listModels）
- Modify: `packages/cli/src/driver/settings-ops.ts`（`withSettingsOps` :811-885 组合新 handler；`settingsStatus` 的 ProviderCard 扩展字段由 T2 已就位的 `loadEffectiveProfiles()` 数据源补齐——本任务只加字段映射，不动矩阵构建逻辑）
- Create: `packages/web/tests/provider-registry-ops.test.ts`（协议往返）+ `packages/cli/tests/provider-registry-ops.test.ts`（handler 单测）

**Interfaces（op 契约，逐字）：**
```ts
// ClientOp 增：
| { kind: "settingsSaveProvider"; id: string; config: unknown }   // unknown=server 侧再校验
| { kind: "settingsDeleteProvider"; id: string }
| { kind: "settingsListModels"; provider: string; key?: string }
// reply：
type SaveProviderResult = { ok: true; provider: string } | { ok: false; error: string };
type DeleteProviderResult = { ok: true } | { ok: false; error: string };   // 内置 id 删除 → ok:false "内置 provider 不可删除"
type ListModelsResult =
  | { ok: true; models: readonly { name: string; contextLength?: number }[] }   // context_length 预填，仅 OpenRouter/models.dev 形状存在时
  | { ok: false; state: TestConnectionState; message: string };                  // 失败分类复用 testConnection 状态机
// ProviderCard 扩展（现有字段不动）：
{ baseUrl?: string; custom: boolean; models: readonly { name: string; contextLength?: number }[]; defaultContextLength?: number; invalidReason?: string }
// settingsStatus 的 providerCards 由合并视图生成；invalid 条目以 card（id+invalidReason，其余字段最小化）出现
```
**实现要点：**
- `settingsSaveProvider`：server 侧 shape 校验（id string、config object）→ handler `validateUserProviderEntry` → 通过才写盘（read-modify-write providers.json，原子写）；拒绝时 error 带原因。
- `settingsDeleteProvider`：`isBuiltinProviderName(id)` → 拒；删除后若 `model.defaultModel.provider === id` → 该默认回落（删除内置引用同 §5 spec）。
- `settingsListModels`：endpoint 解析复用 testConnection 逻辑（env 覆盖仅选中 provider ?? profile/registry baseUrl）；key 三级梯子（粘贴 → env（仅选中）→ 凭据文件）；`GET ${endpoint}/models`、`Authorization: Bearer`、10s abort（经 `SettingsOpsDeps.fetchImpl`）；解析 `body.data[].id`（非数组 → `{ok:false, state:"error", ...}`）；每条顺手取 `data[].context_length`（正整数才带）。
- mutation-vault：`settingsSaveProvider` 归 vaulted（同 settingsSet）；另两个非 vault。
- `stripSecrets`：确认新 op reply 无 key 字段（listModels 的请求 key 不回显）。
- 协议测试用 mock-ws：op 往返 + vault 分类 + secret 不回显 pin。

- [ ] **Step 1: 红测**（协议往返 + handler 单测，含 OpenAI/OpenRouter/畸形三形状与内置删除拒绝）→ 跑红
- [ ] **Step 2: 实现** → web + server + cli 三包 task 级测试绿 + tsc 0
- [ ] **Step 3: Commit** `feat(protocol,server,cli): provider registry wire ops + listModels fetch`

---

### Task 4: web — ProviderTab master-detail 重排（依赖 T3 契约；与 T5 并行）

**Files:**
- Modify: `packages/web/src/components/ProviderTab.tsx`（内部重排；`cardModels` 导出签名不变）
- Create（如超 400 行则拆）：`packages/web/src/components/ProviderDetail.tsx`
- Modify: `packages/web/tests/provider-tab.test.tsx`（扩展，不删既有断言）

**Interfaces:**
- Consumes (T3): `ProviderCard` 扩展字段、`settingsSaveProvider`/`settingsDeleteProvider`/`settingsListModels` client 方法；`cardModels(card, status)` 契约不变（Wizard 零改动）。
- props 契约不变：`ProviderTab({ client, settings, status, notify, refresh })`。

**实现要点（spec §6 布局图为准）：**
- 结构：搜索框 + 添加按钮 / 左列表（单列滚动，dot + label + id，`aria-current="true"` 选中态）/ 右详情（keyrow、测试连接、baseUrl（custom 可编辑，内置只读展示）、模型表、删除按钮（custom only））/ 底部「默认模型 / 推理档」section **逐字节保留**。
- 搜索跨字段：label/id/baseUrl/模型名（搜模型名浮出其 provider——CodeWhale 先例）。
- 模型表：每行 name + contextLength 数字输入（占位 = 继承 provider 默认）+ 默认徽标（status.model 命中）+ 行删除；「从 /models 拉取」→ `settingsListModels` → **差集追加**（不覆盖已有行 contextLength），失败就地展示 state+message；「手工添加」空行。
- 保存：模型表/baseUrl/label 变更 → `settingsSaveProvider(id, config)`（内置 id = overlay 载荷；自定义 = 全量）→ notify receipt → refresh。
- 添加供应商：内联表单（id/label/baseUrl/reasoningFormat 下拉 8 值/默认 "none"）→ saveProvider → 选中新卡。
- invalid 条目：列表灰显 + 原因徽标（不可选中编辑，可删除）。
- 语义类沿用（`.set-sec`/`.ctl`/`.chip` 等），新列表区样式最小增量加在 styles.css（仅新增类，不改既有）。
- 测试新增：100 条 fixture 过滤、拉取差集追加、保存 op 载荷断言、内置无删除按钮、invalid 徽标。

- [ ] **Step 1: 红测**（新断言先写）→ 跑红
- [ ] **Step 2: 实现** → `pnpm --filter @wudao-org/web exec vitest run` 全绿（含 wizard 回归）
- [ ] **Step 3: Commit** `feat(web): provider tab master-detail — registry scale, model manager, contextLength`

---

### Task 5: 校验收口 + 文档（依赖 T2+T3；与 T4 并行）

**Files:**
- Modify: `packages/cli/src/driver/settings-ops.ts`（`settingsSet("model.defaultModel")` :618-629 校验 registry-aware）
- Modify: `packages/cli/src/driver/agent-driver.ts`（status.model.choices :1245 带上 `contextLength`——`DriverStatus.model.choices` 类型 `:266-270` 同步）
- Modify: `packages/web/src/protocol.ts`（choices 类型补 `contextLength?: number`）
- Modify: `README.md`（设置节一句：自定义 provider 与 providers.json 说明）

**要点：** `model.defaultModel.provider` 校验改 `isBuiltinProviderName || profiles.has`；choices 的 contextLength 供 UI 占位显示（T4 已按此契约开发，本任务只打通数据）。README 不展开字段表，一句指引 + 文件路径。

- [ ] **Step 1: 红测**（defaultModel 指向自定义 id 被接受；指向不存在 id 被拒）→ **Step 2: 实现 + 三包测试绿** → **Step 3: Commit** `feat(cli,web): registry-aware default-model validation + choices contextLength`

---

### Task 6: evals 行为 pin（依赖全部；收尾）

**Files:**
- Create: `packages/evals/src/suites/det-XX-provider-registry.ts`（编号取当前最大+1）
- Modify: `packages/evals/src/suites/deterministic.ts`（注册新 suite）

**Pin 内容（确定性断言，无网络）：** ①registry fixture 三态（overlay 合并/自定义缺 baseUrl→invalid/畸形行）②`resolveContextWindowTokens` 四级序（含 settings 旋钮最高级——用 misc-config 的 resolveAutoCompactSettings 组合断言）③listModels 解析三形状（OpenAI/OpenRouter context_length/畸形）④`ProviderName` 放宽后内置四家 resolve 全链不回归。用注入的 registry/fixture 路径，**不读真实 home**。

- [ ] **Step 1: 写 suite（红）** → **Step 2: 跑绿** `pnpm --filter @wudao-org/evals exec vitest run` + 行为 pin 缝全量重跑 → **Step 3: Commit** `test(evals): provider registry behavior pins`

---

## 完成后

- fable 终审整分支（2f36401 起点改为本分支 base）→ 一轮修复 → 本地合并 main → 全仓串行门禁 → 清理
- 合并后可选积压（沿用终审分诊惯例记录在 SDD ledger）：settings-split 的 T4-M2/T3-F2/M1-new 三条 + 本分支终审遗留
