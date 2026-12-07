# Persona 设置页与 per-provider 绑定 — 设计 spec

- **日期**：2026-08-23
- **状态**：已评审待实现（brainstorm 定稿：方案 1 + A——独立 Persona tab + 结构化表单）
- **前置**：persona 层（feature/persona-layer@a6b2349）、Phase A（main@865a872）、Phase B wire 路由（main@f12d0f3）、#146 Provider 管理升级（main@1ab3287）

## 0. 背景与问题

persona 层已交付 runtime（`packages/providers/src/persona/`：registry + runtime + withPersona + 三层注入）与 `/persona` 命令，但用户可见面有一道刻意留下的缝：

- `/persona` 处理器只在 readline REPL（`wudao --no-tui`）。TUI/Web 把该行提交给 driver，driver 的 `case "persona"` 只回一条英文 notice「persona switching unavailable in this frontend」（agent-driver.ts:2831，注释明言"TUI/Web 的 /persona 处理器是后续工作"）。
- `PersonaRuntime` + 注册表只在 `runRepl` 构造（repl.ts:592-623）；TUI 的 `onProviderSwitch.build`（tui/app.tsx:674-690）与 web 侧 session 构造点裸 `createProvider`，无 `withPersona` 包裹。
- settings 页（5-tab：供应商/权限/外观/偏好/插件）没有任何 persona 入口。

用户需求（2026-08-23，三点已澄清确认）：
1. **全界面打通**：settings 页可切换 persona，TUI/Web 的 `/persona` 命令修活。
2. **per-provider 绑定**：可给某个 provider 配置具体 persona；会话中切 provider 时 persona **自动跟随绑定**。
3. **settings 内 CRUD**：自定义 persona 的增删改（结构化表单），不只选择。

## 1. 解析链（权威语义）

会话任一时刻的生效 persona：

```
会话内手动切换             ← /persona <id>；持续到 provider 切换或 --off
  > WUDAO_PERSONA env      ← 进程级层（ProviderConfig.persona，支持 <id>:layers 语法，既有）
  > 当前 provider 的绑定    ← providers.json 卡片 persona 字段（三态，见 §2）
  > 全局默认               ← settings.json global tier persona.id
  > 无（裸客户端）
```

事件语义：

- **provider 切换**（回合边界热切，`onProviderSwitch` 缝）：**只清手动层**（env 层是进程级意图，不清——无头可复现性），按新 provider 重走 env > 绑定 > 全局默认 > 无，通知 + persona_change 记录 + 冷缓存标注。例：glm（无绑定，走全局默认 codex）→ deepseek（绑定 deepseek-harness）热切，persona 自动变为 deepseek-harness。
- **`/persona <id>`**：设手动层（覆盖一切，直到下次 provider 切换或 --off）。
- **`/persona --off`**：清手动层，重走链（沿用既有 --off 语义——今天它就回落到 config.persona/env，本链向后兼容：回 env > 绑定 > 全局默认，不是强制 null）。
- 生效时机：**次轮模型调用**——`PersonaRuntime.current` 字段替换，无 client 重建（/model 先例）；运行中允许切换，下一调用生效。
- 冷缓存：`personaSwitchBreaksCache(old, new)` 沿用——headers/body 层变化即断前缀缓存，通知带冷标注（persona 切换冷归因，区别于 PROVIDER_SWITCH_COLD_ATTRIBUTION）。
- wire 语义不变：persona headers/body 只在匹配 wire 的适配器生效（applyWirePersona，Phase B）；绑定的 persona 若对当前 wire 无 overlay → 沿用 mismatch note。
- 持久化边界：persona 是**运行时状态**。会话重启/resume 后按链重新解析（绑定 > 全局默认）；会话内手动切换不跨重启（persona_change JSONL 仅是轨迹记录）。

persona_change JSONL 条目新增**可选** `reason` 字段：`"manual" | "provider-switch" | "off"`（additive，append-only 兼容，旧条目无 reason 合法）。

## 2. 存储设计

| 项 | 位置 | 形态 |
| --- | --- | --- |
| provider 绑定 | `~/.wudao/providers.json` 卡片 `persona` 字段 | **三态**：键缺省（undefined）= 跟随全局；`"deepseek-harness"` = 绑定该 id；`null` = 强制无（覆盖全局默认，裸客户端——兼容性测试用） |
| 全局默认 | `~/.wudao/settings.json` global tier `persona.id` | settings-ops 白名单加键；值缺失 = 链中无此层 |
| 自定义 persona | `~/.wudao/personas/<id>.json`（既有全局目录） | PersonaDefinition JSON；schema.ts 校验既有 |
| 内置 5 个 / 工作区 `.wudao/personas/` | 只读 | UI 来源徽章（内置/自定义/工作区）；不可编辑、不可删除 |

- **校验时机**：绑定 id 与全局默认 id 在**解析时**校验（保存不卡）：失效 → 启动/切换警告通知 + 该层按不存在处理（fail-closed，坏兜底 id 先例：警告 + 裸客户端）。
- JSON round-trip：卡片 `persona` 字段三态可序列化（缺省键 = 跟随全局；显式 `null` = 强制无）——T4b 卡片字段 round-trip 先例。
- 自定义 persona 文件内容：`{ id, displayName?, headers?, body?, prompt? }`（schema.ts 全量校验；source/confidence 为内置专属字段，用户文件可省）。
- **字段消歧**（三个 persona 字段勿混）：`ProviderConfig.persona`（providers/config.ts:338）= WUDAO_PERSONA env 解析产物，运行时构造入参，**不落盘**；providers.json 卡片 `persona` = 绑定（本 spec 新增，三态落盘）；settings.json `persona.id` = 全局默认（本 spec 新增）。

## 3. Runtime 下沉（driver 侧）

- **构造**：`PersonaRuntime` + 注册表（`loadPersonaRegistry`：内置 > 全局 > 工作区三级合并，既有）从 REPL 下沉为各前端共用的构造：
  - TUI：`tui/app.tsx` 启动构造（镜像 repl.ts:592-623），`onProviderSwitch.build` 的 `createProvider(...)` 统一 `withPersona(createProvider(liveConfig, { keyPool, attachments, personaRuntime }), personaRuntime)` 包裹——**保持在 cache tracker 之内**（repl.ts:609 注释的不变量：tracker 前缀断言看规范输入）。
  - Web：server 进程内 session 构造点同样构造与包裹（session-engine 构造缝）；**runtime 实例归 session**（web 每 session 一个；TUI 单实例；REPL 既有）。
- **driver `/persona` 处理器**：替换 agent-driver.ts:2831 的 unavailable notice——复用纯函数层（`parsePersonaArgument`/`resolvePersonaSwitch`/`resolveBootstrapPersona`/`formatPersonaList`），输出走 `appendHistory({kind:"notice"})`，切换写 runtime.current + recordPersonaChange（含 reason）。REPL 处理器与 driver 共享同一纯函数层（repl.ts 的 handler 逻辑收敛为共享实现或直接调用 driver 路径，REPL 行为字节不变）。
- **provider 切换重解析**：`onProviderSwitch`（resolve/build 缝）追加 persona 步骤——清手动层 → 按目标 provider 解析链（env > 绑定 > 全局默认 > 无）→ 通知（`persona → X (env)` / `(provider binding)` / `(global default)` / `(off)`）+ persona_change（reason="provider-switch"）+ 冷标注。
- **bootstrap**：会话启动按链解析一次（手动层为空；env WUDAO_PERSONA 若设则停在第 2 层，否则 startup provider 绑定 > 全局默认）。`listSlashCommands` 的 persona 行已注册（slash-commands.ts:72），driver 接通后 TUI/Web 菜单即活。
- `/persona`（list）输出扩展：当前 persona 行标注**来源**（`[manual]` / `[bound:deepseek]` / `[default]` / `[env]`），沿用 formatPersonaList 既有格式风格。

## 4. Settings UI（方案 1 + A）

settings 页新增第 6 个 tab「Persona」，顺序：供应商 · 权限 · 外观 · 偏好 · **Persona** · 插件。

**Persona tab 结构**（自上而下）：
1. 提示行：「当前会话即时切换请用 `/persona` 命令（本页管理的是配置默认值）」。
2. 「全局默认 persona」选择器：无 / 内置 ids / 自定义 ids（写 settings.json persona.id）。
3. master 列表：persona 卡（displayName、id、来源徽章 内置/自定义/工作区、层摘要如 `headers+prompt`）→ 点开 detail。
4. 结构化表单（创建 + 编辑，仅自定义可写；内置/工作区只读展示同布局）：
   - `id`：仅创建时可填，kebab 校验（ID_RE），与内置/工作区/现有自定义撞 id 拒绝；
   - `displayName`：文本；
   - **prompt 层**：system 前缀文本区（表单只产 `mode:"prefix"`——v1 表单简化；文件若含其他 mode，只读展示原样）；
   - **headers 层**：wire 三分页（openai-chat / anthropic / responses）× 键值行（增删行）；键禁用集合客户端镜像 FORBIDDEN_HEADER_KEYS（即时拒绝）；值文本框 + 模板槽提示 `{{sessionId}} | {{uuid}} | {{iso8601}}`；
   - **body 层**：同 wire 三分页；键从该 wire 的 BODY_WHITELIST 下拉选；值按 JSON 解析输入（number/string/boolean/object，非法 JSON 即时提示）；
   - 保存 → 服务端 personaSave（schema.ts 全量校验）→ 字段级错误回显（如 `headers.anthropic.user-agent: unknown template slot ...`）；删除 → 确认对话框 + 引用检查（列出绑定了它的 provider、是否全局默认）→「解绑并删除」（绑定的卡片 persona 置回缺省、全局默认清空）。

**供应商 tab（ProviderDetail）**：新增一行「Persona 绑定」三态选择器——跟随全局（缺省）/ 指定 persona（下拉列全部可选用 persona）/ 强制无（null）。保存走既有 provider 卡片保存链路（带上 persona 字段）。

## 5. Server ops（协议扩展）

| op | 语义 |
| --- | --- |
| `personaList` | 注册表行：`{ id, displayName?, source: builtin\|global\|workspace, layers: "headers+body+prompt" 摘要, editable: boolean }` |
| `personaGet` | 单个 PersonaDefinition 全文（表单回填） |
| `personaSave` | 全局目录写 `<id>.json`，schema.ts 校验，错误带字段路径返回；撞内置 id 拒绝 |
| `personaDelete` | 删全局目录文件；拒绝删内置/工作区 |

- `settingsSet` 白名单加 `persona.id`（值校验：存在或空）。
- provider 保存链路（providers.json 读写 + settings-ops 卡片映射）带上三态 `persona` 字段。
- `packages/server/PROTOCOL.md` 与 `packages/web/src/protocol.ts` 镜像同步；README 配置参考补 `persona.id`、卡片 `persona`、persona 目录三行。

## 6. 错误处理

| 情形 | 行为 |
| --- | --- |
| 绑定/默认 persona id 在注册表缺失 | 解析时警告通知 + 该层按无处理（fail-closed；不崩、不卡保存） |
| 注册表文件坏 | 启动警告 + 跳过该文件（既有 loadPersonaRegistry.errors） |
| personaSave 校验失败 | 400 + 字段路径错误列表，表单回显 |
| 删除被引用的 persona | 引用清单警告 + 解绑并删除（不静默破坏配置） |
| 表单禁用键/白名单外键/坏模板槽 | 客户端即时拦截 + 服务端二次校验（双层，客户端拦截仅为体验） |
| 会话运行中 /persona 切换 | 允许，次轮生效（既有语义） |

## 7. 测试与验收（确定性）

- **cli/driver**：/persona 三态处理器测试（notice 文本、runtime.current 迁移、persona_change JSONL 含 reason）；provider 切换跟随链测试（手动层清空、三态绑定各一例、通知与冷标注）；bootstrap 链测试（env > 绑定 > 默认 > 无，四例）；列表来源标注测试；settings-ops `persona.id` 白名单测试。
- **providers**：persona 文件 CRUD 帮助函数（与 `loadPersonaRegistry` 同包落位）单测；三态卡片字段 round-trip。
- **web**：PersonaPanel 列表渲染/表单校验回显/禁用键拒绝/删除引用流程；ProviderDetail 三态绑定行；settings-ops persona.id 白名单测试。
- **evals**：det-55-persona 扩展——**绑定跟随行为 pin**：provider 热切后 anthropic wire 的请求 headers 捕获断言（绑定 persona 的 header 出现/消失）。
- **红线**：无 persona / 无绑定 / 无默认路径**字节等价**（既有 ~2.6k cli 测试 + field-omission pin 先例；openai 兼容缺省路径不回归）。

## 8. 范围外（YAGNI，明示不做）

请求级 persona 预览 diff、workspace persona 的 UI 编辑（只读展示）、persona 导入/导出/分享、TUI 内 CRUD 界面（TUI 用 /persona 命令，CRUD 在 web settings）、per-model persona（只做 per-provider）、persona 启用层 flags 的 UI 开关（--headers-only/--with-prompt 仍是命令行旗标）。

## 9. 分期建议（供实施计划取用）

- **P1 runtime 下沉 + driver /persona**：构造点包裹 + driver 处理器 + reason 字段 + 来源标注（cli/providers 测试）。
- **P2 绑定链**：卡片三态字段 + 解析链（含 env 进程级层）+ provider 切换重解析（含 evals pin）。
- **P3 server ops**：personaList/Get/Save/Delete + settingsSet 白名单 + provider 保存链路 + PROTOCOL.md/protocol.ts。
- **P4 PersonaPanel**：tab + 全局默认 + master-detail + 结构化表单 + 删除流程（web 测试）。
- **P5 ProviderDetail 绑定行 + README**（web 测试 + 文档）。

P1+P2 合并后即可交付"TUI/Web /persona 全通 + 绑定跟随"；P3-P5 交付 settings 管理面。

## 10. 迭代 2（2026-08-23 晚，用户试用反馈）

用户三点反馈 → 范围修订：

1. **「选 claude-code 但不要它的提示词，只用 header」** —— §8 YAGNI 的「层 flags UI 开关」一项**撤销**，改为：层限定引用贯通两个引用点。
   - 语法复用 env 的 `<id>[:layers]`（parsePersonaSpec 既有）：`claude-code:headers` = 只启用 headers 层。层集：`headers|body|prompt`，多选 `+` 连接（如 `headers+prompt`）。
   - **providers.json 卡片 persona 字段**（三态不变：缺省=跟随全局 / 字符串=绑定[可带限定] / null=强制无）与 **settings.json global tier persona.id** 的字符串值均接受限定形式。
   - 解析（resolveActivePersona）：binding/default 经 parsePersonaSpec 解析——坏 spec / 未知 id → 警告 + fail-closed 回落（沿用既有语义）；解析出的 layers 随 resolved 传递到 runtime.current（resolvePersona(definition, layers) 既有）。
   - 校验（保存侧）：settingsSet persona.id 与 provider 保存链路的值校验接受 `id[:layers]`（id 存在 + 层名合法）。
   - persona_change 记录 effective spec（含限定）。
   - 手动 `/persona <id:layers>` 与 env 语义对齐（既有 parsePersonaSpec 路径）。
2. **「header 是空的」** —— 显示 bug：PersonaPanel wire 页签固定默认 openai-chat，而 claude-code 的 headers 只在 anthropic wire。修复：选中 persona 时 wire 页签自动跳到**第一个有内容**的 wire（headers/body 任一）；页签加行数徽章（如 `anthropic 5`），空 wire 徽章灰显。
3. **「下拉列表、整个 Persona 设置界面很丑」** —— 视觉打磨（纯 CSS/布局，零行为变更）：与设置页既有 tab 的观感对齐（同一套 set-sec/标签/间距体系）；master 列表、detail 表单、wire 页签条、全局默认与绑定行的下拉统一风格。

**红线不变**：无 persona / 无绑定 / 无默认路径字节等价（纯 id 解析为无 layers 限定，行为与今日一致）；卡片三态 round-trip 不变（限定只是字符串值的语法扩展）；请求序列化零改动。
