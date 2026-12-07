# 内核架构规范（kernel-architecture v1）

> 用户令（2026-12-04）：架构三层（壳/内核/界面）没问题，**内核内部的分包要设计**；
> MVC/MVP/MVVM、面向接口开发、领域划分「该有的设计得补上」。
> 状态：设计稿，P1–P5 分期实施前的权威 spec。
> **2026-12-05 裁决**：四层结构与命名定谳——中层 = `@wudao-org/engine`，
> `core` 保留不动，「内核」一词保留口语整体义（core+engine+adapters）；
> 多租户暂缓（§0.5 整节降级为观察项）。

## 0. 事实基线（勘察定谳，2026-12-04）

| 指标 | 数值 |
|---|---|
| 内核 TS 行数（core 32,098 + cli 99,387 + providers 8,676 + server 3,875） | 144,036（79%） |
| 界面 TS（web） | 30,829（17%） |
| Rust 壳（src-tauri/src） | 3,669（2%） |
| `core/src` 根目录平铺文件 | **53 个**（含 compaction 家族 12 个平铺） |
| `cli/src/driver` | **16,807 行**，其中 agent-driver.ts **7,809 行** |
| 端口定义 | 仅 `server/src/ports.ts`（UI 侧）；core 有 ModelClient/StreamFn/Tool（唯一正确样板） |
| 分层守卫 | 仅 `core/tests/no-companion-import.test.ts`（一条宪法钉） |
| cli→web 依赖 | **仅静态资源目录解析**（非代码 import）——分层允许，但需标注为 asset-only |
| 口径注 | 上行「内核 144k」为勘察旧口径（cli 未拆）；目标口径见 §2 命名定谳——内核 = core + engine + adapters，入口与工具链在外 |

## 0.5 部署形态约束（2026-12-04 前瞻令 → 2026-12-05 暂缓）

> 用户令：未来要支持 **Web 部署 + 多租户**，分包现在就按这个设计，避免以后返工。
>
> ⚠️ **2026-12-05 用户裁决：多租户暂缓。** 本节整体降级为暂缓观察项——
> C1–C5 方案与用户的多租户理解不一致；重启前置 = 先调研 hermes 等参考项目
> 的真实设计（见 §8）。本节全部增量已从 P1–P5 撤回（原 T1.3b/T1.3c/T2.5/
> T4.2b/T4.2c/T5.5/T5.6，归档于 plan 的 P6 暂缓桶），仅两条以工程实践身份
> 保留：① P3 拆分块不引入新模块级状态；② Clock/IdGen 端口（§3 原有）。

**事实基线（勘察 2026-12-04）——三处单租户假设：**

| 假设 | 证据 | 多租户下的问题 |
|---|---|---|
| **进程级单例** | ≥10 个模块级 `let`：`mcpRuntime`、`docSuiteRuntime`、`longtermMemoryRuntime`、`extensionState`、`askReview*`、`reflectRuntimeCache`… | 第二租户 import 同一模块即共享状态——租户 A 的 MCP/记忆/扩展会覆盖租户 B |
| **HOME/`.wudao` 路径隐式取值** | 174 处 `homedir()` / `".wudao"` 拼接，多处 `?? process.cwd()` 兜底 | Web 部署无 per-user HOME；租户根目录必须显式注入 |
| **单客户端 + 单 token** | `server/src/index.ts`：「The one authenticated client slot (v1-A: single connection)」；`opts.token` 单一 | 多租户要 N 连接 × N 租户隔离，且 token 绑定租户 |

（`workspaceRoot` 参数化做得较好——`core/src/attachments.ts:266` 等已是显式入参，是正面样板。）

### 0.5.1 新增设计约束（并入 P1–P5）

**C1 · 租户上下文显式化**
- 新增 `core/src/ports/tenant.ts`：`TenantContext = { tenantId, rootDir, homeDir, envOverrides, secretsProvider }`
- **禁止**在 `kernel`/`core` 内直接调用 `homedir()`、`process.cwd()`、读 `process.env` 取业务配置——一律从 `TenantContext` 取（`process.env` 仅允许在 `application` 装配层读一次，填入 TenantContext）。
- 验收：ESLint `no-restricted-properties`（禁 `process.cwd`/`process.env` 在 core/kernel 内）+ 门内 grep 计数棘轮（174 → 逐期下降）。

**C2 · 无模块级可变状态（No module-level mutable state）**
- `kernel` 与 `core` 内**禁止** `let`/`Map`/缓存挂在模块作用域；状态必须是实例字段，经 `createXxx(deps)` 返回。
- 现有 ≥10 个模块级 `let` 是 **P4 的必清项**（列债务清单，逐项改实例化）。
- 验收：ESLint `no-restricted-syntax`（模块作用域 `let`）+ 存量清单只减不增。
- 理由：同一进程内 N 个租户 = N 个实例；模块级状态是「第二租户污染第一租户」的唯一来源。

**C3 · 每租户一个 Kernel 实例 + 连接多路复用**
- `createKernel(tenantContext, deps)` → 每租户一个实例，实例内持有自己的 store/记忆/车道。
- `server` 层从「单 client 槽」改为「连接 → 租户路由表」：每个 WS 连接在 auth 帧里带 `tenantId`（或由 token 映射），服务端按租户取对应 Kernel 实例。
- 验收：P4 新增 `kernel/registry.ts`（租户 → 实例注册表，带 LRU/空闲回收）+ server 双租户并发 e2e（两连接互不可见）。

**C4 · 存储路径全部经由 TenantContext**
- `SessionStore` / `AttachmentStore` / `MemoryStore` / `CircuitsStore` 的构造参数从 `workspaceRoot: string` 改为 `tenant: TenantContext`（或至少收一个 `rootDir` + `homeDir` 二元组）。
- 桌面形态：`TenantContext` 由 `sidecar` 入口构造（单租户，rootDir=`~/.wudao-desktop/workspace`）。
- Web 形态：由鉴权中间件构造（每请求/每连接解析租户 → rootDir）。

**C5 · 副作用端口化**
- 网络出口、时钟、随机数、文件系统、进程信号——全部已有或补端口（`Clock`/`IdGen`/`Net`/`Fs`）。
- 多租户 = 多实例共享进程资源；任何直接 `fetch`/`setTimeout`/`process.exit` 都要经端口，才能做配额、限流、审计。

### 0.5.2 对 P1–P5 的修订（⚠️ 已全部撤回，归档见 plan P6 暂缓桶）

| 期 | 原内容 | 增量 |
|---|---|---|
| P1 | 依赖规则 | **+ C1/C2 的 ESLint 规则**（租户上下文 + 模块级状态）+ 债务清单含「174 处隐式路径」「≥10 个模块级 let」 |
| P2 | core 目录化 | `ports/` 下**必须**含 `tenant.ts`；存储类 factory 签名评估改造（只改契约，不改实现） |
| P3 | driver 拆分 | 拆出的块**不得引入新模块级状态**（C2 硬约束） |
| **P4** | 抽 kernel 包 | **+ `createKernel(tenant, deps)`**、**+ `kernel/registry.ts`**、+ 模块级单例清零（必清项） |
| **P5** | VM + 连接下沉 | **+ server 多租户路由**（auth 带 tenantId、连接→Kernel 实例）、双租户隔离 e2e |
| **P6（新）** | Web 部署形态 | 鉴权中间件、租户注册/生命周期、逐租户配额与限流、租户数据目录策略 | 

**P6 不在本弧范围**，但 P1–P5 的契约必须让它**不需要返工**——这是本节存在的意义。

## 1. 目标 / 非目标

**目标**
1. 内核分包：`core`（领域）→ `engine`（引擎）→ 入口（cli/server/sidecar），依赖单向。
2. 面向接口：全仓端口集中在 `core/src/ports/`，实现只在 `adapters`/`application`。
3. 领域划分：消除 53 个平铺文件；`compaction/`、`context/`、`attachments/` 成目录。
4. MVVM 落地：补 ViewModel 层（视图状态投影为纯函数），WebView 只做 View。
5. 规则可执行：`dependency-cruiser` + ESLint `no-restricted-imports` + 现有宪法钉。

**非目标（本 spec 范围外）**
- 换语言（Rust/其他）——已论证 3,669 行壳承担不了 144k 行内核，且换语言不解决分包问题。
- 重写 UI/功能；任何行为变化。

## 2. 目标分层

```
┌──────────────────────────────────────────────────────┐
│ 入口层（已有包，只定角色不起新名）                   │
│   cli(REPL/TUI) · server(WS) · slack(第三入口)       │
│   · desktop/sidecar                                   │
└───────────────┬──────────────────────────────────────┘
                │ 只依赖 engine 的公共面
┌───────────────▼──────────────────────────────────────┐
│ engine（引擎层）★新包 @wudao-org/engine              │
│   driver/ lanes/ runtime/ viewmodel/ wiring/         │
└───────────────┬──────────────────────────────────────┘
                │ 只依赖 core 的端口与领域类型
┌───────────────▼──────────────────────────────────────┐
│ core（领域层，零 IO、零上层依赖）                    │
│   loop/ tools/ session/ context/ compaction/ ports/  │
└──────────────────────────────────────────────────────┘
        ▲
        │ 实现 core 的端口
┌───────┴──────────────────────────────────────────────┐
│ adapters（端口实现）                                 │
│   providers（ModelClient）· storage（Store 族）      │
│   browser（BrowserPort+六工具）· mcp/lsp/telemetry  │
│   builtin-tools · companion（私有，经注入缝）        │
└──────────────────────────────────────────────────────┘
```

**依赖规则（可被工具强制）**
1. `core` 不依赖任何 `@wudao-org/*` 包（现有宪法钉扩展覆盖面）。
2. `adapters` 只依赖 `core` 的 `ports/` 与领域类型，不依赖 `engine`/入口包。
3. `engine` 只依赖 `core`；**不得** import `adapters` 的具体实现——只经端口与注入。
4. 入口包（cli/server/slack/desktop）只依赖 `engine` 公共面 + 装配注入 `adapters`。

> 图外上下文：`web`（含宠物窗）= 界面层 View，`apps/desktop`（Rust）= 壳层——
> 二者不画入本图（本图是内核内部分层），归属见 §2.5 归类表。
5. `web`（View）只依赖 `engine/viewmodel` 的**输出类型**（只读快照），不依赖 engine 内部。

> **命名定谳（2026-12-05）**：中层不叫 kernel——「内核」在本项目口语里指
> core+engine+adapters 的整体（Node 引擎），层名占用它会造成永久歧义。
> `engine` 取「驱动核心逻辑运转」之义（游戏引擎/规则引擎先例）；`core` 为
> 在役包名，含义自洽（最纯的零 IO 中心），不随 DDD 改名。

### 2.2 术语表（全 spec 与日常对话的统一词汇）

| 术语 | 定义 | 反例（它**不是**什么） |
|---|---|---|
| **壳** | apps/desktop 的 Rust 层：窗口/托盘/边车生命周期，3.7k 行 | 不含任何 agent 逻辑 |
| **内核** | 口语整体义 = core + engine + adapters（Node 引擎全部） | 不是某个包名（命名定谳） |
| **引擎（engine）** | @wudao-org/engine 包：编排循环/会话/车道的服务层 | 不是内核整体，不含纯领域规则 |
| **核心（core）** | @wudao-org/core 包：纯领域，零 IO | 不含任何 fs/网络/进程调用 |
| **入口** | cli / server / slack / desktop-sidecar：进程形态与传输 | 不拥有领域状态（server 只代理） |
| **适配器（adapters）** | 端口实现：providers/browser/mcp/lsp/telemetry/builtin-tools/companion | 不是「工具层」（工具的接口在 core） |
| **View** | web（含宠物窗）与 cli 的终端视图面（repl/tui） | 不做业务推导、不做连接决策 |
| **端口（port）** | core/ports（或 engine 层、自带缝）里的纯接口 | 不是 HTTP 端口；不是具体实现 |
| **车道（lane）** | engine 的编排概念：main / pet / 副车道，各有装配与记忆库 | 不是进程、不是窗口（窗口属壳/View） |
| **会话（session）** | core 的持久轨迹（append-only JSONL） | 不是内存里的运行态（那是 state） |
| **轮（turn）** | 一次模型调用循环（user→…→tool…→assistant 收口） | 不是一条消息 |
| **op** | View → 引擎的意图（发消息/切模型/删会话…），协议类型归 engine/transport | 不是函数调用（跨进程时是帧） |
| **帧（frame）** | 引擎 → View 的增量状态广播（流式 token/状态变迁） | 不是全量快照（快照只在握手/恢复时） |
| **投影（projection）** | viewmodel 纯函数：状态树 → ViewModel | 不产生副作用、不进协议 |

### 2.5 职责判定（拿到新逻辑，放哪层——零模糊裁定）

**三问判定流**（顺序问，第一个命中即停）：

```
Q1 离开浏览器/终端 API 就跑不了？（DOM、WKWebView 事件、Ink/TTY）
   → 界面层 View（web，或 cli 的终端视图面）。
     View 只准做两件事：把 ViewModel 画出来；把用户输入转发成 op。
Q2 它的存在就是为了对接一个外部系统/IO？（模型 API、fs、MCP、浏览器、OTel）
   → adapters（端口实现）。端口接口在 core/ports（或自带端口缝如 BrowserPort）。
Q3 它编排「一轮循环 / 一次会话 / 一条车道」的生命周期？
   → engine（driver/lanes/runtime/wiring）。
其余（纯规则：状态转移、压缩算法、投影函数、领域类型）
   → core。
```

**总则**：依赖方向就是职责方向——core 不知道 engine 存在，engine 不知道
View 长什么样，View 之间互不知道。任何「下层想调上层」的冲动都是放错了层。

**六条裁死的缝**（历史混淆点，永久裁定）：

| # | 缝 | 裁定 |
|---|---|---|
| 1 | 连接：事件面 vs 策略面 | 事件监听（visibilitychange/pageshow/socket 事件）留 View；判死/退避/重放策略全在 `engine/transport`。View 报事件，永不决策 |
| 2 | 草稿状态 | 未发送草稿 = View 本地态（丢了不该影响会话）；「发送」成 op 才进 engine。跨端同步需求出现时才上升 |
| 3 | 压缩：算法 vs 触发 | 算法（cheapest-first 管线）在 core/compaction；触发策略（预算阈值/时机）在 engine 的 persistence 块 |
| 4 | 权限三分 | 决策接口（PermissionPolicy 端口）在 core；管线挂载/应答编排在 engine；弹窗渲染在 View |
| 5 | transport 三名归一 | 客户端连接状态机与协议类型 = `engine/transport`（唯一真相）；server = 入口层 WS 服务器；adapters **无** transport 目录（§2 图已同步修正） |
| 6 | companion（果蝇大脑）注入缝 | 公开仓的 engine/cli **不得静态 import 私有包**（现状 driver 直 import companion-wiring，开源即断）：engine 定义 CompanionPort（伴侣轮工具面/脉搏裁决），companion-wiring（私有）实现之，入口装配期可选注入，缺席 = 无伴侣功能优雅降级。P4 落地 |

**全量归类表**（P3/P4 迁移的权威依据；现状实测 2026-12-05）：

| 现存 | 体量 | 归属 | 判据 |
|---|---|---|---|
| core/src 53 平铺文件 | 32k 行 | core（P2 目录化） | 纯领域 |
| cli/src/driver/ | 16.8k 行（agent-driver 7.8k） | → engine/driver（P3 拆五块、P4 迁包） | Q3 |
| cli/ agents·peer·teams·workflow·memory·improve·extensions/ | — | → engine（runtime/services） | 各编排一类生命周期 |
| cli/ commands/ + tools.ts + ui.ts + session-engine.ts + skills/marketplace/hooks-config/schedules | — | → engine（driver/commands、wiring、runtime、服务） | Q3 |
| cli/ mcp·lsp·telemetry·computer/ + doc-replace* 等工具实现 | — | → adapters | Q2 |
| cli/ meta/journal.ts | — | 算法（journal 模型 + Wilson 聚合）→ core；读写触发 → engine（improve 服务编排），fs 走 adapters | 纯规则/编排分裁 |
| cli/ constitution/ | — | 工具链（门守卫），非运行时 | 治理测试 |
| cli/ repl.ts(3.6k)·terminal/·tui/·index.ts(2.4k) | — | **留 cli** = 入口 + 终端 View | Q1（TTY） |
| web/ App.tsx + 组件 + md-lex/highlight/relay | — | View（P5 瘦身至 ≤800） | Q1 |
| web/ protocol.ts·protocol-core·protocol-wire | 3.1k 行 | 状态机+协议类型 → engine/transport；socket API/事件面留 web 薄壳 | 缝 1/5 |
| providers/ | 8.7k 行 | adapters | Q2（模型 API） |
| browser/ | 0.6k 行 | adapters（自带 BrowserPort 缝 + 六工具） | Q2 |
| slack/ | 0.8k 行 | **入口层**（第三入口：Slack 线程↔会话映射） | inbound channel |
| server/ | 3.9k 行 | 入口层（WS 服务器；不拥有领域状态，只代理 op ↔ engine） | 传输入口 |
| evals/ | — | 工具链，非运行时 | 评估 |
| wudao-brain（私有仓） | — | 私有 engine 扩展（经 CompanionPort 注入，缝 6） | 缝 6 |
| apps/desktop（Rust） | 3.7k 行 | 壳层（窗口/托盘/边车生命周期） | 已定谳 |

## 3. 端口设计（`core/src/ports/`）

| 端口 | 现状 | 归位 |
|---|---|---|
| `ModelClient` / `StreamFn` | ✅ core 已有 | 移入 `core/src/ports/`（纯搬家） |
| `Tool` / `ToolSet` | ✅ core/tools | 保留，补 `ToolResult` 归一 |
| `SessionStore` | ⚠️ core/session 具体实现（fs） | 接口进 `ports/session-store.ts`；fs 实现移 `adapters/storage` |
| `EventSink`（loop 事件） | ⚠️ 散在 driver | 新建端口，engine 只发事件 |
| `PermissionPolicy` | ⚠️ driver 内部 | 新建端口（决策与执行分离） |
| `Clock` / `IdGen` | ⚠️ 散用 Date.now/randomUUID | 新建端口（可测性） |
| `UiDriverPort`（现 server/ports.ts） | ✅ 已接口化 | 协议类型归 `engine/transport`（缝 5 唯一真相）；server 作为入口实现传输，import engine 的协议类型 |

**硬规则**：`engine` 内**任何** `new XxxStore()`/`createXxxProvider()` 都是违规——只允许构造期注入。

> 两个不在 core/ports 的端口（防误找）：`BrowserPort` 自带缝在 browser 包内
> （§2.5 Q2）；`CompanionPort` 在 **engine 层**定义（缝 6，私有仓实现之）。

## 4. 领域划分（`core/src` 目录化）

```
core/src/
├── loop/          loop.ts · state.ts · transition.ts
├── tools/         （已有）tool.ts · build-tool.ts · new-context.ts
├── session/       （已有）store.ts（接口）· jsonl.ts（实现→adapters）
├── context/       四层：session/state/agent-context/model-input（53 个平铺文件中的 context 族）
├── compaction/    12 个 compaction-*.ts 收目录
├── attachments/   attachments*.ts 收目录
├── ports/         ★新建：所有端口接口
└── *.ts           少量真正的顶层类型（≤10 个）
```

验收判据：`core/src` 根目录直接文件 **≤ 10**。

## 4.5 engine 包内部结构（P3 拆块与 P4 迁包的落位图）

```
engine/src/
├── driver/       ★P3 拆五块：commands / model-switch / permission /
│                    persistence / lanes-装配（agent-driver 瘦身后迁入）
├── lanes/        车道定义与装配差异（main/pet/副车道：记忆库、工具面、人格）
├── runtime/      会话与代理生命周期：session-engine、agents、peer、teams、workflow
├── services/     支撑服务：skills、marketplace、hooks、schedules、
│                    memory(LTS 编排)、improve、meta-journal 触发
├── viewmodel/    ★P5：三个投影纯函数（客户端本地跑，见 §5）
├── transport/    ★P5：客户端连接状态机 + 协议类型（op/帧/UiDriverPort）
├── ports/        engine 层端口：CompanionPort（缝 6）、SocketFactory（T5.2）
└── wiring/       createEngine(deps)——装配根，入口唯一调用面
```

**判据**：runtime 编排「活着的会话/代理」，services 提供「被调度的能力」；
二者犹豫时问——它拥有并发生命周期吗（是→runtime）还是被顺时调用（→services）。
验收判据：`engine/src` 根目录直接文件 **= 0**（全部落目录）。

## 5. MVVM 落地

| 层 | 归属 | 内容 |
|---|---|---|
| **Model** | core 领域 + engine 服务 | 会话/循环/工具/模型的真实状态 |
| **ViewModel** | `engine/viewmodel/` ★新建 | 纯函数：`ViewModel = projectModel(snapshot)`；无 IO、可单测、确定性 |
| **View** | `web/` | React 组件只消费 `ViewModel`（只读快照）；不推导业务状态、不做连接决策（socket API 与事件监听的薄壳除外，缝 1） |

**ViewModel 契约**（每个视图面一个投影器）：
```ts
projectSessionView(session, lanes) : SessionView   // 会话流 + 车道
projectComposerView(status, model) : ComposerView  // 输入框 chips/模型/强度
projectPetView(snapshot)          : PetView        // 精灵态
```
验收：`App.tsx` ≤ 800 行；`protocol.ts` 的连接状态机移入 engine 后，web 侧只剩「发 op / 收状态流」。

**投影位置（2026-12-05 定谳：客户端投影）**：`engine/viewmodel` 是零 IO 纯函数
包，**web 引用它、在渲染进程本地对状态流跑投影**——线上跑的仍是增量帧
（流式输出逐 token，服务端每帧全量快照既费带宽也费渲染）；engine 侧不做
投影下发，「输出类型」约束照常成立。

## 5.5 engine 公共面与 op↔帧数据流

**公共面 = `@wudao-org/engine` 的 exports 全集**（入口与 View 只准依赖这些）：

| 出口 | 消费者 | 内容 |
|---|---|---|
| `createEngine(deps)` | 入口装配（cli/slack） | 装配根；deps = 端口实现集 |
| 协议类型（op/帧/UiDriverPort） | server、web | 归 engine/transport（缝 5） |
| `engine/viewmodel` 出口 | web、cli 终端 View | 投影函数 + ViewModel 类型（只读） |
| `engine/ports` 出口 | 入口装配、私有仓 | CompanionPort / SocketFactory（注入缝） |

**op↔帧全链路**（一次「用户发消息」的数据流，P5 完成后）：

```
[web View] 用户输入 → op(submit)
[web 薄壳] socket.send(帧化 op)
[server]  鉴权 → engine.submitOp()          ← server 只代理，不拥有状态
[engine]  driver 起轮 → loop(core) 逐步转移
[engine]  每步产出 → EventSink(帧)
[server]  广播帧 → [web 薄壳] socket.onmessage
[web]     transport 状态树 apply(帧) → viewmodel 投影 → React 渲染
```

cli 终端 View 走同一条链的进程内形态：repl → `engine.submitOp()` 直调，
EventSink 直接订阅（无 socket）——两个 View 共享同一 engine 公共面。

## 6. 分期（P1–P5）

| 期 | 内容 | 交付物 | 验收 |
|---|---|---|---|
| **P1** | 立规矩 | `dependency-cruiser` 配置 + ESLint `no-restricted-imports` + `pnpm lint:layers` | 现有违规生成 debt 清单（不阻断），新违规红 |
| **P2** | core 目录化 | compaction/ context/ attachments/ ports/ | `core/src` 根文件 ≤ 10；测试全绿 |
| **P3** | agent-driver 拆分 | 按命令族拆 5–6 文件（纯搬家） | 7809 → 每文件 ≤ 1200；全量绿 |
| **P4** | 抽 engine 包 | `@wudao-org/engine`（driver/lanes/runtime/wiring） | cli 只留入口装配；依赖图无越层 |
| **P5** | VM 层 + 连接下沉 | `engine/viewmodel`（客户端投影）+ 连接状态机入 engine | `App.tsx` ≤ 800；e2e 全绿 |

### 6.5 分层测试策略（端口存在的意义）

| 层 | 测法 | 依据 |
|---|---|---|
| core | 纯单测：输入→输出确定性断言，零 mock | 零 IO 的直接回报 |
| engine | **假端口注入**单测：`createEngine(deps=fakes)`；driver 回归套件（m55b/m58/m63/rewind/lane-*）沿用 | 端口的直接回报 |
| adapters | 契约测试（对端口接口的行为契约）+ 少量真 IO 冒烟 | 实现可换、契约不可换 |
| 入口 | e2e（connection/lanes/model-chip 已有）+ 真机冒烟 | 传输与装配只有真形态可信 |
| 守卫 | depcruise 0 违规 + ESLint no-restricted-imports + 宪法钉扩展 | 规则可执行（§1 目标 5） |

## 7. 风险与回滚

| 风险 | 缓解 |
|---|---|
| P3 拆分引入行为变化 | 纯搬家 + 每步跑 `companion-runtime`/`agent-driver` 相关套件 + marathon |
| P4 新包影响构建链（SEA/dmg） | 构建清单加 engine；先在 worktree 出 dmg 验证 |
| P5 连接下沉破坏 e2e | 连接 e2e 先行（lanes/connection 已有），每步真机冒烟 |
| 存量债务太大 | P1 的 debt 清单分批清，不阻断交付 |

## 8. 观察项
- 已裁定并入 §2.5（2026-12-05）：静态资源解析归**入口层**（server/desktop
  装配期解析，P4 落地）；browser 包归 **adapters**（自带端口缝，不并入 core）。
- **多租户重启调研（暂缓桶）**：hermes-agent / OpenHarness / hive 等参考项目
  的多租户/部署形态真实设计——对比本 spec §0.5 的 C1–C5 后再定方案
  （2026-12-05 用户裁决暂缓，重启时执行）。
