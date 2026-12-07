# Persona 层设计 — wudao-harness 客户端角色扮演

**日期**: 2026-08-23 · **状态**: 用户已批（brainstorm 三节逐节通过）
**目标**: wudao-harness 可"变成"任意 harness 客户端（claude-code / codex / cursor / opencode / deepseek-harness / 用户自定），按层自由控制指纹深度（只改请求头 / 加请求体参数风格 / 连系统提示词一起改）。

## 1. 需求（用户裁决记录）

| 决策点 | 裁决 |
|---|---|
| 用途 | 全包：过中转客户端识别、直连官方端点扮演、不同指纹对模型行为的研究对比 |
| 层控制 | 使用中可选：只改头，或头+体+提示词——"随意修改客户端指纹" |
| 切换粒度 | provider 配置携带默认 persona 兜底（含层配置）；会话中 `/persona` 随时切、次轮生效 |
| 协议面 | v1 一合全包：OpenAI chat/completions（现有）+ **Anthropic messages（新适配器）** + **OpenAI Responses（新适配器，Codex 官方端点所需）** |
| 内置 persona | claude-code、codex、cursor、opencode、deepseek-harness + 用户自定 JSON |

## 2. 架构（方案 A：Persona 变换层）

core **零改动**（Core≠Provider 边界不破）。providers 包新增 `persona/` 模块；persona 是 decorator 挂在 ModelClient 之上：

```
driver/REPL ──切换──> PersonaRuntime.current（可变持有器，providers 内部）
                          │ 逐调用读取（非构造时烘焙）
                          ▼
        ┌─ withPersona(client, runtime) decorator：层3 改 ModelInput（协议无关）
        ▼
   ┌────────────────────────────────┐
   │ 三家协议适配器（ModelClient 端口） │ fetch 入口读 runtime.current：
   │ openai-compatible(现有)         │   层1 头模板解析 + 层2 体白名单合并
   │ anthropic(新)  responses(新)    │ （共享 helper applyWirePersona）
   └────────────────────────────────┘
```

**穿线机制（审查钉定）**：`ModelClient` 接口与 `ModelInput` 均为 core 类型，persona **不经接口穿线、不塞 ModelInput**（两者都会破 core 零改动）。机制 = providers 内部 `PersonaRuntime`（`{ current: { definition, layers } | null }` 可变持有器）：① 构造适配器时作为可选参数注入；② 适配器在 fetch 入口调共享 helper 读取并做层 1/2；③ `withPersona(client, runtime)` decorator 在每次 `generate`/`stream` 前读取并做层 3（返回变换后的 ModelInput 再委托）；④ driver/REPL 在 `/persona` 校验通过后原子替换 `current`（fail-closed：校验失败不动旧值）。次轮生效 = 各层逐调用读 `current` 的自然结果。

两轴正交：加 persona = 注册表添条目；加协议 = 加适配器。层开关 = runtime 内层标志，OFF 的层零接触。

## 3. 数据模型（providers/src/persona/types.ts）

```ts
type ProtocolId = "openai-chat" | "anthropic" | "responses";
interface LayerFlags { headers: boolean; body: boolean; prompt: boolean; }

interface PersonaDefinition {
  /** 未提供时默认 { headers: true, body: true, prompt: false }。 */
  defaultLayers?: Partial<LayerFlags>;
  id: string;                      // kebab-case 唯一
  displayName: string;
  source: {
    kind: "workspace-source" | "external-research";
    provenance: string;            // 每个指纹条目可回答"从哪来"：file:line 或 URL
    pinnedVersion: string;         // 如 "claude-cli 2.x @ sourcemap <commit>"、"codex-rs <tag>"
  };
  headers: Partial<Record<ProtocolId, HeaderTemplateMap>>;   // 按协议分套
  body?:    Partial<Record<ProtocolId, BodyStyleOverlay>>;   // 声明式参数风格
  prompt?:  PromptStyle;                                      // 协议无关
  confidence?: "byte-verified" | "community-reverse-engineered";
}
```

- **HeaderTemplateMap**: `Record<string, string>`，值含模板槽 `{{sessionId}}`/`{{uuid}}`/`{{iso8601}}`，请求期解析；测试用种子化 resolver。`authorization` 永不用模板（恒为我们自己的 key 池）。
- **BodyStyleOverlay**: 纯数据，schema 白名单键（采样参数、reasoning 参数风格、instructions 形态等）才允许进 body 构建——**persona 是数据不是代码**，无法注入任意字段。
- **PromptStyle**: ①system 快照（整替）或前缀（叠加）；②可选工具**显示名映射表**（如 `read_file→Read`，仅改名字符串，工具语义/schema 仍是我们的——语义等价性由使用者自负；不做工具语义模仿）。**映射必须双向**：decorator 出向改请求中的工具名，入向把响应 `tool_calls` 里的名字逆映射回我们的原名（否则 core loop 收到未知工具名）。

**注册表解析顺序**：内置（五家，代码内）→ `~/.wudao/personas/*.json` → `<workspace>/.wudao/personas/*.json`（同 id 覆盖，工作区胜）。自定义 JSON 与内置同待遇。严格 schema 校验，未知键 **fail-closed**（加载即错，不静默忽略）。

## 4. 三层变换语义

### 层 1 — headers（协议相关，wire-style 注入）
每协议一个落点：anthropic 包（`anthropic-version`、`anthropic-beta`、`user-agent: claude-cli/x.y.z (…)` 等——**清单以 doc 90 提取为准**；已核：sourcemap 应用层发 user-agent/anthropic-beta，`x-stainless-*` 属 SDK 层非应用层）、responses 包（`originator`、`session_id`、User-Agent 等——已核 `originator: codex_cli_rs` 与 `session_id` 头）、openai-chat 包（通用注入，服务 cursor/opencode/dsh 过中转场景）。**persona 未定义某协议头套时（`Partial`），该协议的头层为空操作，不报错**——如 CC persona 在 openai-chat 端点上仅 body/prompt 层可用。注入 = 适配器 fetch 入口读 `PersonaRuntime` 调共享 helper（§2 机制）；key 池、429 冷却、溢出分类逻辑不动。

### 层 2 — body（声明式叠加）
adapter 的 body 构建器做一次确定性深合并（persona 键 ⊂ 该协议白名单）。白名单**按协议枚举**，加载时 schema 拒绝白名单外键（fail-closed，不留"等"）：

| 协议 | 白名单键 |
|---|---|
| openai-chat | `temperature` `top_p` `top_k` `max_tokens` `reasoning_effort` `reasoning` `stop` `metadata` |
| anthropic | `temperature` `top_p` `top_k` `max_tokens` `thinking` `stop_sequences` `metadata` |
| responses | `temperature` `top_p` `max_completion_tokens` `reasoning` `instructions` `store` `metadata` |

（v1 键集冻结于此；扩键 = 改本表 + schema，走正常评审。）

### 层 3 — prompt（协议无关，改 ModelInput）
decorator 在 ModelClient 之上变换 system/工具命名。硬约束：
- **默认 OFF**（侵入最大）；
- **M24 缓存代价显式化**：会话中途**开/切/关** prompt 层均 = system 前缀变更 = 前缀缓存全断。**对齐 M24 纪律而非复用 core 机制**（core 的 `coldTurnExpected`/`cacheBreakAttribution` 在 `ModelUsage` 上由 loop 于 compaction 后设置，归因域是 compaction 触发词——persona 够不到也不该复用）：切换在 **cli/session 层**落一条记录，携带 `coldTurnExpected: true` + 归因 `persona:<id>:<层集>`；evals 以既有字节前缀断言机械验证断裂。

## 5. 协议适配器（v1 全三家）

| 协议 | 文件 | 状态 | 原生 persona | 备注 |
|---|---|---|---|---|
| OpenAI chat/completions | `openai-compatible.ts` | 现有 | deepseek-harness / cursor / opencode | 只加头/体注入缝 |
| Anthropic messages | `anthropic.ts` | **新** | claude-code | SSE 流式 + thinking 块；流式范式对齐 `claude-code/packages/@ant/model-provider` stream-adapter；复用 key-pool/溢出分类/usage 锚定；鉴权 = 池内 key 映射为 `x-api-key` 头（非 Bearer） |
| OpenAI Responses | `responses.ts` | **新** | codex | 事件流式；同上复用 |

三家都实现 `ModelClient` 端口；reasoning_content/前缀缓存稳定的既有纪律对新适配器同等适用（anthropic thinking 块 ↔ reasoning 追踪）。

## 6. 切换接线

- **Provider 兜底**: `ProviderConfig` 增可选 `persona: { id: string; layers?: Partial<LayerFlags> }`，启动即生效。
- **会话中切换**: REPL `/persona`：
  - `/persona` — 列注册表 + 当前生效（层开关、来源、confidence）
  - `/persona <id>` — 切换（该 persona 默认层集）
  - `/persona <id> --headers-only` / `--with-prompt` / `--off` — 层级覆写
  - 次轮模型调用生效（各层逐调用读 `PersonaRuntime.current`，非构造时烘焙；同会话可多 persona 对比）
- **headless**: 环境变量 `WUDAO_PERSONA`，语法钉定：`<id>`（用默认层集）或 `<id>:<层列表>`，层列表 = `headers,body,prompt` 的非空逗号子集（重复/未知项报错）。
- **事件**: 每次切换在 **cli/driver 层**发类型化事件 `{ persona, layers, coldTurnExpected }` 并落 session JSONL 记录（§4 层3）——非 core LoopEvent（core 零改动约束）；可观测 + 可 pin。
- 解析失败（id 不存在、文件坏）fail-closed：报错并保持上一个有效 persona，不静默回裸客户端。

## 7. 合法性注记

发什么头是客户端自由，但对官方端点伪装他家客户端**可能违反其服务条款**。本功能定位：用户自有 key 的兼容性/测试/研究。spec 与 README 写明自担风险；**不做**任何规避服务商检测的设计（不伪装来源 IP、不做证书指纹欺骗——那些超出 HTTP 客户端身份的范畴且性质不同）。

## 8. 指纹调研纪律（D6 血统）

| persona | 来源 | 纪律 |
|---|---|---|
| claude-code | `claude-code-sourcemap/` | 源码逐头提取，条目带 file:line，钉 sourcemap 版本 |
| codex | `codex/codex-rs/` | 同上，钉 tag/commit |
| deepseek-harness | 工作区参考项目 | 同上 |
| opencode | 官方开源仓库 | **先拉取入参考区（只读）**，升格为源码级 |
| cursor | 闭源 | 社区逆向文档 + 溯源 URL，标 `community-reverse-engineered`，随时可精修（纯数据） |

调研产出：`docs/research/90-persona-fingerprints.md`（五家各一节：头/体/提示词清单 + 逐条出处 + 钉定版本）。

## 9. 验收测试（确定性，无真模型）

1. **注册表**: 加载/合并/三级覆盖优先级；schema fail-closed（未知键、坏文件）；内置条目 provenance 非空 pin。
2. **头注入**: fake fetch 捕获，**已定义头套的 (协议, persona) 对**精确头集断言（模板槽种子化解析、authorization 不被模板化）；**未定义对显式无操作断言**（如 CC@openai-chat 头层零注入）。
3. **体叠加**: 白名单合并正确；白名单外键加载即拒。
4. **prompt 层**: ModelInput 变换断言（快照/前缀/工具命名）；**切换记录的 coldTurnExpected 存在性 pin**（中途开/切/关 prompt 层必带，cli/session 层记录——见 §4 层3）。
5. **`/persona`**: 次轮生效；`--off` 回 provider 兜底；层开关逐组合；坏 id fail-closed 保旧。
6. **新适配器**: scripted-model 冒烟（anthropic SSE 流/thinking、responses 事件流），对齐 openai-compatible 现有测试范式；溢出分类与 usage 锚定各一测。
7. **行为 pin**: packages/evals 增确定性 suite——persona 全层开/关的请求字节对照（同输入，仅 persona 差异）。
8. **回归网**: providers 全量 + core 全量 + cli（REPL 命令面）+ evals。

## 10. 里程碑分期（供实施计划排任务）

- **P1**: 数据模型 + 注册表 + 三级覆盖 + schema fail-closed（纯 providers，无行为变化）
- **P2**: 层 1 头注入（openai-chat 缝 + 模板解析）+ 层 2 体叠加 + 5 persona 数据（调研并行）
- **P3**: anthropic 适配器 + CC persona 全层
- **P4**: responses 适配器 + codex persona 全层
- **P5**: 层 3 prompt（cold-turn 记录）+ `/persona` 命令 + PersonaRuntime 接线 + 事件
- **P6**: evals 行为 pin + 调研报告落盘 + README/合法性注记

## 11. 非目标

- 不做 IP/证书层伪装（超出客户端身份范畴）。
- 不做 persona 自动更新/在线拉取指纹（钉版本，人工精修）。
- 不做 GUI 配置界面（REPL 命令 + JSON 文件足矣）。
- 不改 core（Core≠Provider 边界是本设计的构成性约束）。
