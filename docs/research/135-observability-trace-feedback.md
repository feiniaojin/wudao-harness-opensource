# 135 — 智能体监控 / trace / 反馈：引进裁决

> 任务：给 wudao-harness 加监控、trace、反馈；调研 Langfuse / LangSmith / OTLP /
> didi helixharness（含 helixharness-platform），裁决「基于开源项目」还是「从 0 开发
> 监控评测平台」。
>
> 方法：先读本地四个真实代码基线（`helixharness/helixharness-platform` 57.7k 行
> Python、`claude-code/src/services/langfuse` 1.2k 行 TS、`wudao-bench/harbor` 的
> `harbor-atif2otel` + `harbor-langsmith`、以及 wudao 自己的 `packages/core`），再对齐
> 厂商官方文档（Langfuse OTLP 页、LangSmith self-hosted / OTel 页），最后按仓库红线
> 令写「问题定义 / 优缺点 / 超越点」。凡引用机制均给出 `文件:行`。

---

## 0. 结论先行

**不从 0 开发平台，也不把 helixharness-platform 拿来改；分三层，各层用不同的答案。**

| 层 | 是什么 | 裁决 | 理由（一句话） |
|---|---|---|---|
| **L1 语义层**（进程内） | 把 harness 的 LoopEvent / usage / 压缩 / 权限裁决投影成 span 树 | **自建**（约 1.2–1.8k 行 TS） | 这是 wudao 自己的语义，外部无人能替；且必须零字节影响 M24 |
| **L2 传输格式** | OTLP/HTTP（protobuf 或 JSON） | **采用标准，不自创** | 一次实现，Langfuse / LangSmith / 任意 OTel 后端免费通吃 |
| **L3 平台**（存储+UI+评测+反馈） | 默认后端 + 产品内观测面 | **Langfuse 自部署（可选）+ 产品内只读观测面自建 + 从 helixharness 只取 4 条机制** | 平台的通用件（存储/查询/UI/评分）已饱和；我们缺的是**可导出的语义**，不是又一个看板 |

一句话：**"基于开源"和"从 0"是错层的问题。** trace 语义必须在 harness 里长出来
（自建、薄），平台必须站在标准协议上（引进、不重写）。真正要自研的是**别人做不了的
那一段**：前缀缓存取证、压缩梯、权限裁决、评测晋升闭环。

---

## 1. 问题定义（先分清四件被混为一谈的事）

"加监控"在智能体场景下其实是四个诉求，混着做必然做出一个谁都不满意的系统：

| 诉求 | 回答的问题 | 时效 | 数据规模 | 归属层 |
|---|---|---|---|---|
| **监控（metrics）** | 现在健康吗？错误率/延迟/成本多少？ | 秒–分 | 聚合后极小 | L1 事件 → 指标 |
| **trace（链路）** | **这一次**为什么慢/为什么错/模型看到了什么？ | 事后 | 单次会话 MB 级 | L1 span 树 |
| **反馈（feedback）** | 用户觉得好不好？哪一轮不满意？ | 事后 | 稀疏、价值高 | L1 标注 + 队列 |
| **评测（eval）** | 改完是变好还是变差？ | 发布前 | 批次 | 已有：`packages/evals` |

四条诉求共用一件底层事实：**一次运行到底发生了什么**。所以顺序必须是
**先有可靠的事实源（trajectory）→ 再有投影（span/metric/报告）→ 最后才是平台 UI**。
反过来做（先买平台再想埋点）是行业里最常见的失败路径：平台装上了，里面没有能回答问题的字段。

wudao 的实际情况恰好相反——**事实源已经很完整，缺的是"导出面"和"查询面"**（见 §2）。

---

## 2. 现状盘点：wudao 已经有的观测缝（决定成本的关键）

| 缝 | 位置 | 已经产出什么 | 缺口 |
|---|---|---|---|
| **LoopEvent** | `packages/core/src/loop.ts:747-900` | **29 类类型化事件**：turn/model_call/reasoning_delta/assistant_delta/tool_call/usage/compacted/loop_detected/reflection_fork/terminal_repair/steered/gate_injected/… | 只在进程内；**事件不带时间戳**；无父子关系（span 树要自己拼） |
| **ProbeBus** | `packages/core/src/probe.ts:1-60` | 标准形状 `ProbeEvent{ts,cat,name,data,dur}`；五类 cat；**缺省全关**（`WUDAO_PROBE=on`）；fail-silent；环形缓冲 1000 条。**四个挂载点已接线**：`probeModelClient`（`packages/providers/src/openai-compatible.ts:248`、`anthropic.ts:622`）、`probeTools`/`probeAgentLoop`（`packages/core/src/loop.ts:904,934`）、`startSystemProbes`（定义有、调用面无）| **事件不带 `sessionId`/`lane`**（loop 的两处挂载调用未传 `ProbeMountOpts`，故 wire 上恒缺）；无父子关系；无 OTLP 导出 |
| **探针审计 sink** | `packages/cli/src/probe.ts:184-212`、`setupProbeAudit` 在 `index.ts:1167` / `ui.ts` 接线 | **已有持久化**：`probe.auditFile` 设置项开启后，每条 ProbeEvent 追加一行 JSON（失败静默吞、首事件才建文件、写链有序）| 缺省关；只是平铺事件流，没有 span 语义 |
| **探针中继** | `packages/server/src/probe.ts:1-45` | `probeStream/probeRecent/probeStats` 三个 op，`PROBE_RECENT_LIMIT_CAP=1000` | 只给 UI 看"最近发生了什么"，不是 trace 存储 |
| **turn-profile** | `packages/core/src/turn-profile.ts:1-40` | **六桶延迟归账**：beforeFirstSampling / sampling / compaction / toolBlocking / betweenSamplingOverhead / afterLastSampling，六桶恒重加 = total | 只在 CLI 内部消费（`packages/cli/src/index.ts:1816`），未导出、未聚合 |
| **ModelUsage** | `packages/core/src/model-client.ts:30-45` | 缓存四元组（prompt/cacheHit/cacheMiss/cacheWrite）+ `reasoningTokens/reasoningReplayTokens` + **`coldTurnExpected` + `cacheBreakAttribution`** | 只在 UI 的 cache 行与 receipts 里；未进任何 trace |
| **Session JSONL** | `packages/core/src/session/store.ts:17-76` | append-only 事实源；`uuid`+`parentUuid` 分支树；`{type,data}` 通用 entry | **`AgentMessage` 没有任何时间戳字段**（见 §5.6）；无 span 语义 |
| **evals receipts** | `packages/evals/src/receipts.ts:1-40` | 每 trial 的失败证据：failureClass/errors/duration/toolCalls 顺序/usage 逐行 | 只落本地 `receipts/`，无查询面 |
| **model-table** | `packages/evals/src/model-table.ts:1-30` | Pass@1 × `costPerRunUsd` 的模型×任务类别表 | 依赖价格目录，而**代码库当前没有价格表**（`packages/cli/src/cache-report.ts:27` 自述） |

**已验证的硬事实**：`package.json` / `packages/*/package.json` / `apps/*/package.json`
里**零 OpenTelemetry 依赖**（grep 无命中）。也就是说 OTel 导出是从零加，但加的是"薄投影"，
不是重写。

**结论**：wudao 的观测语义密度高于多数开源 harness（尤其缓存取证与压缩梯），
**缺的只有三样：统一时间戳、span 父子关系、导出通道**。这三样都不需要平台。

---

## 3. 竞品：四个项目分别在解哪道题

### 3.1 Langfuse（最接近"默认后端"的选项）

**它是什么**：LLM 应用可观测 + 评测平台。OSS 主体 MIT（`ee/` 目录除外），自部署跑的是
和 Cloud 同一套代码。

**接入方式（关键：原生支持 OTLP）**：
- 端点 `/api/public/otel`（traces 为 `/api/public/otel/v1/traces`），**Basic Auth**
  （`pk-…:sk-…` base64），**只支持 HTTP/JSON 与 HTTP/protobuf，不支持 gRPC**。
- 直连 OTLP 时要带 `x-langfuse-ingestion-version: 4`，否则新数据可能延迟最多 10 分钟
  才进 v4 数据模型；自部署需 ≥ v3.22.0。
- 属性映射有 `langfuse.*` 专有命名空间，且**优先级高于**通用 `gen_ai.*`：
  `langfuse.observation.type`（span/generation/event/embedding/agent/tool/chain/retriever/
  guardrail/evaluator）、`langfuse.observation.input|output`、`langfuse.observation.usage_details`、
  `langfuse.session.id`、`langfuse.user.id`、`langfuse.trace.metadata.*`、`langfuse.trace.tags`。
- **重要工程约束**：`userId/sessionId/metadata/tags` 要能被筛选聚合，必须传播到 **每一个 span**，
  只设在 root 上不够；官方推荐 Baggage + BaggageSpanProcessor。
- 缺失时间戳会被补齐（复制另一端，时长 0）；缺 `input/output` 会被 `gen_ai.prompt`/`gen_ai.completion`
  等回退填充。

**自部署架构**（四个组件，官方自述）：Web + Worker 两个应用容器，Postgres（事务）、
**ClickHouse**（traces/observations/scores 的 OLAP 主存）、Redis/Valkey（队列+缓存）、
S3/Blob（原始事件与多模态）。写入路径是 **Web 先落 S3、Redis 只存引用，Worker 再批量入 ClickHouse**
——所以天然是"异步最终一致"，不是"写完即查"。

**评测能力**：score 对象统一承载 LLM-as-judge / 人工标注 / 用户反馈 / 自定义 API
（`POST /api/public/scores`）；datasets 做离线实验。

**它不解决的问题**：它不认识"前缀缓存命中率"这种 harness 语义，除非你把它作为自定义
usage_details 指标塞进去；它也不认识"压缩梯"——那只能是一条普通 span。

### 3.2 LangSmith

**它是什么**：LangChain 的商业 agent 工程平台（观测 + 评测 + 部署）。

**接入方式**：OTLP 走 `https://api.smith.langchain.com/otel`（自部署为 `…/api/v1/otel`），
header `x-api-key`，项目名用 `Langsmith-Project`。属性映射以 `langsmith.span.kind`
（`llm/chain/tool/retriever/embedding/prompt/parser`）为主，同时兼容 `gen_ai.*`、
OpenInference、Traceloop、Logfire 四套约定——**兼容面比 Langfuse 更宽**。

**自部署门槛**：官方文档明确写"**Self-hosted LangSmith is an add-on to the Enterprise plan**"，
交付形态是 **Kubernetes + Helm**（Terraform 模板另给），存储同样 ClickHouse + Postgres +
Redis + Blob，2026 起还有自研列存 SmithDB。**它不是开源软件**——这条决定了它在
"wudao 开源发行版"里的位置：可作可选出口，不能作默认底座。

**一个必须知道的坑**：**父 span 没被导出到 LangSmith，子 span 会被丢弃**（缓冲期默认 12h，
`REDIS_RUNS_EXPIRY_SECONDS`），且因为 OTLP 端点是"先 200 再后台物化"，你**不会收到错误**。
这直接推出我们的导出不变量：**root span 必须在同一批次或更早批次可靠发出**。

### 3.3 OpenTelemetry GenAI 语义约定

- GenAI 约定已从主 semconv 仓**迁出**到独立仓 `open-telemetry/semantic-conventions-genai`
  （Apache-2.0，2026 年仍在活跃演进，main 上 664 commits）。
- 覆盖 spans / metrics / events / MCP / provider-specific（OpenAI、Anthropic、Bedrock 等）。
- 现实状态：**"still evolving"**——Langfuse 官方文档原话。这意味着**不能把
  `gen_ai.*` 当唯一事实源**，必须"标准属性 + 厂商专有属性"双写（Langfuse 的
  `langfuse.*` 优先级更高就是这个原因）。
- 对我们的价值：`gen_ai.operation.name / gen_ai.request.model / gen_ai.usage.input_tokens|output_tokens /
  gen_ai.tool.call.arguments|result` 是**跨后端的最小公约数**；超出部分放
  `langfuse.observation.metadata.*` 或 `wudao.*` 自定义命名空间。

### 3.4 didi helixharness Platform（用户点名的那个）

**它是什么**：`didi/helixharness` 仓库里的 `helixharness-platform/`，v1.0.0，
**Apache-2.0**，Python 3.10+，FastAPI + Jinja2 + HTMX 单服务。

**规模实测**（本机检出）：`eval` 13,042 行 / `bench` 25,774 行 / `evolution` 6,201 行 /
`web_ui` 12,556 行，合计 **约 57.7k 行**，**66 个测试文件**。

**架构（`AGENTS.md` 原文）**：

```
web_ui/  FastAPI composition root, routes, templates
  ├── eval/       Git eval-log sync, consumer quality Gate, actual-usage dashboard
  ├── bench/      Case, immutable Run, execution, Judge, score, trusted report
  └── evolution/  capability catalog, hypothesis, cycle, Candidate, promotion bundle
```

三条铁律：`web_ui → eval/bench/evolution` 单向；**三个后端模块彼此禁止 import，也不能跨模块查库**；
`web_ui` 是唯一组合层。

**它到底在度量什么（这是关键判断）**：不是通用的 LLM trace，而是**它自己那套
Propose → Apply → Archive 工作流的证据账本**：

- 事实源是业务仓库里的 `docs/eval/<feature>/eval-log.json`
  （`eval/telemetry_ledger.py:41`：`LEDGER_SCHEMA = "helixharness-eval-ledger/1.0"`），
  另有 `.helixharness/telemetry-v2/traces/<entry-id>.json` 存**私有的、有界的** workflow trace
  （`scripts/telemetry_trace.py:1-25`：`MAX_EVENTS = 256`，EVENT_KINDS 只有 gate/fallback）。
- 异步补充走 `POST /report`（`web_ui/routes/telemetry_report.py`）：gzip，**压缩 ≤2MB、
  解压 ≤10MB、单批 ≤100 条**，逐条 ack（accepted/duplicate/rejected/retryable），
  storage 故障返回 `retryable` 让客户端退避——**这条协议设计得比大多数团队好**。
- 反馈走独立通道 `POST /feedback/report`（`eval/feedback_store.py` +
  `eval/schemas/feedback-schema-v1.json`）：`feedback_id` 形如 `fbk-<16 hex>`，
  `category ∈ {bug, docs_unclear, process_stuck, suggestion, uncategorized}`，
  `related_entry_ids` ≤5，`transcript_md` ≤512KB，**统计授权与反馈发送互相独立**。
- `bench` 才是"评测平台"：Case / 不可变 Run / Attempt / Turn 四层，
  **硬门禁（Hard Gate）**、可比较覆盖率、不伪造零分；综合分 = 结果 60% + 工作流 20% + 效率 20%
  （结果内部 需求达成 90% + 实现质量 10%），权重在任务创建时冻结
  （`bench/docs/concepts.md`）。
- `evolution` 是自进化：capability catalog（Git 版本化、人工拥有）+ hypothesis + cycle +
  隔离 worktree 里的 Candidate + **不自动发布**。

**优点**：
1. 证据纪律强：**不可变 Run + 硬门禁 + "证据缺失不伪造零分"**，这是评测平台最容易做错的地方。
2. 双通道 + consent epoch：统计与反馈彻底分离，且带有效期与提醒周期（`telemetry_consent.py`）。
3. 协议健壮：逐条 ack、可重试/永久拒绝分流、幂等（`INSERT OR IGNORE` + 冲突检测）。
4. 模块边界用测试钉死（`tests/test_module_boundaries.py`）。

**缺点 / 与我们的错配**：
1. **语言断裂**：57.7k 行 Python。我们是 TS monorepo（core/server/web），引入即长期双运行时。
2. **语义绑死**：它的数据模型是"feature × stage × eval-log"（STAGE_ORDER =
   requirement/coding/archive），不是"session × turn × model call × tool call"。我们的 29 类
   LoopEvent 映射不进去，硬接就是写一层翻译器 + 长期失配。
3. **bench 绑 Codex**：`bench/codex_execution.py`、`bench/codex_runtime_launcher.py`、
   `bench/runtime_secrets.py` 都是 Codex 运行器的形状；换成我们的 driver 等于重写执行侧。
4. **演进目标不同**：它服务"用 HelixHarness 干业务活"的团队看板，我们要的是
   "harness 自身可观测 + 评测晋升闭环"。后者是产品能力，前者是运营看板。

**裁决**：**不嵌、不改、不 fork**；**只取 4 条机制**（§6）。

### 3.5 附加参考：Harbor 的 ATIF → OTel（和我们处境最像）

`wudao-bench/harbor`（Terminal-Bench 作者方）做了两件**几乎就是我们该做的事**：

- **`rfcs/0001-trajectory-format.md`**：定义 **ATIF**（Agent Trajectory Interchange Format，
  当前 v1.8）——一个 JSON 格式的"agent 完整轨迹"，显式服务调试 / 可视化 / SFT / RL 四种用途。
  有 `session_id` + `trajectory_id` 两级身份、`subagent_trajectories` 内嵌子轨迹、
  `llm_call_count`、`context_management` 约定。
- **`packages/harbor-atif2otel`（1,129 行）**：把 ATIF **纯函数**转成 OTel
  `ResourceSpans` protobuf。映射是：Trajectory → root **AGENT** span；conversational turn →
  嵌套 AGENT span；`source:"agent"` 的 step → **LLM** span；`tool_calls[]` → **TOOL** span（LLM 的兄弟）；
  子代理 → 嵌套 AGENT 子树。trace/span id 由 `session_id`/`trajectory_id` **确定性哈希**得出
  （`ids.py`：`sha256_trace_id` / `sha256_span_id`），`max_attribute_bytes` 默认 10240。
- **`packages/harbor-langsmith`**：trial 生命周期 → trace 的嵌套桥，用 **`context_id`（trial 的 UUID）**
  做进程内注册表，**只存非密的不透明句柄**，trial 结束即清。这正是"平台插件不碰 agent 核心"的写法。

**给我们的两条直接结论**：
1. **"轨迹是事实源，OTel 是导出投影"** 是被生产验证过的分层——我们的 Session JSONL 就是
   wudao 的 ATIF 等价物，**不需要引入 ATIF**。
2. **确定性 ID**（由 session id 哈希）而不是随机 UUID：让 `trace_id` 可以和本地 JSONL、
   eval receipt 做**可复现 join**。这条我们直接采用。

### 3.6 附加参考：CCB 的 Langfuse 集成（本地可读的完整实现）

`claude-code/src/services/langfuse/`，共 1,216 行 TS（`client.ts` 86 / `tracing.ts` 447 /
`convert.ts` 352 / `sanitize.ts` 103 / `index.ts` 23 + 文档 205）。可复用的骨架：

- `client.ts`：`BasicTracerProvider` + `LangfuseSpanProcessor`，**无 key 时全 no-op**，
  `mask` 回调挂脱敏，batch（`flushAt=20` / `flushInterval=10s`）与 `timeout=5s` 可配。
- `tracing.ts`：root 是 **agent** 类型 span；每次 LLM 调用一个 **generation**；每次工具一个
  observation；子 agent 独立 trace。带 TTFT 的 `completionStartTime`。
- `sanitize.ts`：家目录正则替换成 `~`、敏感 key（`api_key|token|secret|password|credential|auth_header`）
  → `[REDACTED]`、工具输出截断到 **500 字符**、文件/Shell 类工具整段替换。

**它做得好的**：no-op 纪律、脱敏在 processor 层而不是调用点、子 agent 独立 trace。
**它的短板（我们的超越点）**：**500 字符截断 + 整段丢弃**——为了不发敏感数据牺牲了可调试性，
而这恰好和用户"LLM 返回的任何内容都应该展示出来"的既有指令冲突。我们用**内容寻址引用**
解决这个矛盾（§5.4）。

---

## 4. 对比矩阵

| 维度 | Langfuse | LangSmith | helixharness Platform | 自建（从 0） |
|---|---|---|---|---|
| 许可 | MIT（`ee/` 除外） | 商业；自部署=Enterprise 附加 | Apache-2.0 | — |
| 自部署形态 | Docker Compose / VM / Helm | **仅 K8s + Helm（企业版）** | 单进程 FastAPI | — |
| 基础设施 | Postgres + ClickHouse + Redis + S3 | ClickHouse + Postgres + Redis + Blob(+SmithDB) | SQLite + Git 仓库 | 取决于你 |
| OTLP 接入 | ✅ `/api/public/otel`（HTTP，无 gRPC） | ✅ `/otel` | ❌ 自定义 `/report` | 要自己写 |
| 通用 LLM trace | ✅ 强 | ✅ 最强（4 套约定兼容） | ❌ 不是它的目标 | 从 0 写 |
| 评测/数据集 | ✅ scores + datasets | ✅ 强（Insights/Polly） | ✅ 但绑 Codex + 自己工作流 | 从 0 写 |
| 用户反馈 | ✅（Browser SDK / API） | ✅（annotation queue） | ✅ 独立通道 + 离线队列 | 从 0 写 |
| 认识"前缀缓存"/"压缩梯" | ❌ 只能当自定义字段 | ❌ 同左 | 部分（token/时长） | ✅ 可以 |
| 与 wudao 的语言一致性 | JS/TS SDK ✅ | Python/TS ✅ | ❌ Python | ✅ |
| 引入成本 | 中（deploy + 埋点） | 高（企业版） | **高（语言+语义双断裂）** | **极高（>6 人月且做不出差异化）** |

---

## 5. 裁决与设计

### 5.1 为什么不从 0 建平台（三条硬理由）

1. **通用件已饱和，边际价值≈0。** trace 存储（ClickHouse 宽表）、查询 DSL、span 瀑布图、
   评分/数据集/标注队列、RBAC/审计——Langfuse 用 16k+ star、90B observations/月 的规模在生产里磨过。
   我们从 0 写这些，等于用 6+ 人月复刻一个功能更少的 Langfuse，同时**推迟真正的差异化**（§7.3）。
2. **从 0 会把"事实源"和"平台"焊死。** 一旦自建存储 schema，LoopEvent 的演进就会被 schema 绑架；
   而 OTLP 是"弱契约 + 属性袋"，语义演进不必改协议。
3. **维护成本是长期的、隐形的。** 平台一旦有自己的数据库、迁移、鉴权、部署，
   它就变成一个**必须持续运维的产品**，而不是 harness 的一个可选出口。

### 5.2 为什么也不直接"基于 helixharness-platform 开发"

四条，按杀伤力排序：**语义绑死**（feature×stage 而非 session×turn）> **语言断裂**（Python 57.7k 行）
> **bench 绑 Codex** > **演进目标不同**（运营看板 vs 产品能力）。详见 §3.4。

### 5.3 三层架构

```
                       ┌───────────────────────────────────────────────┐
  L1 语义层（自建, TS）  │ loop.ts 29 类 LoopEvent                      │
  in-process            │   + ModelUsage(缓存四元组/coldTurn/break归因) │
                        │   + turn-profile 六桶                        │
                        │            ↓ 纯函数 projectEventToSpans()    │
                        │        span 树（root agent.run → turn → …）   │
                        └───────────────┬───────────────────────────────┘
                                        │ OTLP/HTTP (protobuf)
              ┌─────────────────────────┼──────────────────────────┐
              ↓                         ↓                          ↓
     ┌────────────────┐      ┌──────────────────┐      ┌────────────────────┐
     │ Langfuse       │      │ LangSmith        │      │ 产品内观测面（自建）│
     │ 自部署/Cloud   │      │ （可选出口）      │      │ 读本地 JSONL，零基础设施│
     │ 通用 trace/评分 │      │                  │      │ 桌面端"本次运行"面板 │
     └────────────────┘      └──────────────────┘      └────────────────────┘
              ↑                                                  ↑
              └──────── 同一份 span 事实，两个消费面 ─────────────┘
```

**关键不变量：OTLP 导出是"单向投影"。** 关掉导出，harness 行为**零字节变化**；
打开导出，也不许任何字段回流进模型请求（M24）。这与 `probe.ts` 的既有宪法一致：
缺省全关、fail-silent、监听器异常被吞。

### 5.4 内容策略：不截断，用"内容寻址引用"（本设计的超越点）

CCB 的做法是截断 500 字符/整段丢弃——简单，但把"为什么错"的证据也一起丢了。
helixharness 的做法是发送前 `sanitize_text` + 高风险模式（diff/私钥/SQL/代码）整体判废——
安全，但大段正常内容也被拒。

**我们的方案（三档，默认中间档）**：

| 档位 | span 里放什么 | 本地放什么 |
|---|---|---|
| `off` | 只有模型名、token、时长、状态、错误码 | 全量（JSONL） |
| `hash`（默认） | 内容 SHA-256 前 16 字节 + 前 512 字符预览 + 长度 + `wudao.session.entry_uuid` | 全量（JSONL） |
| `full` | 全文（仍过脱敏：家目录→`~`、敏感 key→`[REDACTED]`、私钥块整段） | 全量 |

**超越点**：`hash` 档让远程 trace 只存**指纹 + 指针**，本地 JSONL 存全量；平台侧点开
一条 span 能看到"这段内容指纹是 X，长度 Y"，开发者用 `wudao trace show <uuid>` 在本地
取回原文。**既不泄露，也不丢证据**——这是比"截断"和"整段丢弃"更干净的解法，
也直接满足"LLM 返回的任何内容都应该展示出来"（展示发生在本地，不是发到云端）。

### 5.5 span 树形状（直接对应 29 类 LoopEvent）

```
agent.run                       (root; trace_id = sha256(sessionId+runStart) 前 16B)
├── turn[0]
│   ├── model.call              (gen_ai.* + wudao.cache.*)
│   ├── tool.call[name]         (gen_ai.tool.name / arguments / result)
│   └── compact                 (wudao.compact.tier / trigger / before / after / economics)
├── turn[1] …
├── loop_guard                  (wudao.loop.kind / evidence，仅命中时)
├── reflection.fork             (仅 ω-4b 触发时)
└── terminal                    (wudao.terminal.reason)
```

- `reasoning_delta` / `assistant_delta` **不建 span**，作为 model.call span 的**累积属性**
  （`wudao.model.reasoning_bytes` / `wudao.model.output_bytes` + TTFT）。
- `usage` 事件**并入最近的 model.call span**，不单独成 span。
- `compacted` **必须单独成 span**：它解释了"这一轮为什么冷"（把 `coldTurnExpected` +
  `cacheBreakAttribution` 挂上去，因果就闭合了）。

### 5.6 时间戳缺口（必须先解决，否则 trace 不可用）

实测：`AgentMessage`（`types.ts:33-121`）**没有任何时间戳字段**，`LoopEvent` 也**不带 ts**
（`loop.ts:747-900` 全 union 无 ts 字段；只有 `tool_call_finished.durationMs` 与
`compacted` 的计数）。所以"这一轮耗时多少"今天只能靠 `turn-profile` 在 CLI 侧旁路记账。

**三种补法对比**：

| 方案 | 做法 | 代价 | 判定 |
|---|---|---|---|
| A. 给 `AgentMessage` 加 `ts` | 直接改消息类型 | **改 wire 契约与 JSONL 字节** → M24 风险 + 全量历史迁移 | ❌ 否决 |
| B. LoopEvent 加 `ts` | 每个 `yield` 点加时间戳 | 29 类事件的构造函数全要改；但**不碰模型输入**（事件不是历史） | ✅ 采纳（但只在 exporter 侧做） |
| C. exporter 收到即打点 | 消费者侧 `Date.now()` | 零侵入；缺点是有消费延迟（微秒–毫秒级） | ✅ 默认 |

**裁决：C 为主，B 只对"需要精确落点"的三处（model_call_started/finished、
tool_call_started/finished、compacted）在 loop 内补 `at`**——因为这几处要算跨进程可比的时长，
而消费侧打点会引入 UI 背压误差。**诚实边界**：会话**回放**（读历史 JSONL）没有逐条时间戳，
只能用文件 mtime + 相邻 entry 的 Δ 估计；这一点**必须在 UI 上标注**，不许伪装成精确值。

---

## 6. 从 helixharness Platform 引进什么（只取机制，不取代码）

| # | 机制 | 它的实现 | 我们的落地 | 为什么值得 |
|---|---|---|---|---|
| 1 | **不可变 Run + 硬门禁** | `bench/scoring.py`：`SideEvaluation` 带 `case_hard_gates`/`global_hard_gates`；业务失败**先触门禁，不调 Judge**；证据缺失 → `INCONCLUSIVE` 而非 0 分 | `packages/evals` 的 report 增加 `hardGate` 字段与 `INCONCLUSIVE` 状态 | 防"用平均分掩埋严重回归"，与我们"冻结配置全量净测 Pass@1"红线同构 |
| 2 | **feedback 文档 schema** | `eval/schemas/feedback-schema-v1.json`：`fbk-<16hex>` id、5 类 category、`related_entry_ids` ≤5、`transcript_md` ≤512KB | 产品内反馈：`feedback_id` + `turn_uuid` + `category` + 可选截断转录 | 已在生产校验过形状；**我们加 `turn_uuid`**（它只有 session 级） |
| 3 | **双通道 + consent epoch** | `telemetry_consent.py`：统计与反馈**两次独立授权**；`enabled_at/disabled_at/last_prompted_at/next_prompt_after` | 设置页两个独立开关，默认都关；反馈按钮**不隐含**统计授权 | 隐私合规最省事的分法，且交互上不会"点一次全开" |
| 4 | **逐条 ack + 可重试分流** | `web_ui/routes/telemetry_report.py`：每条返回 `accepted/duplicate/rejected(retryable:false)/retryable(true)`；客户端按类退避 | 我们只做**客户端侧**：outbox 指纹去重 + 30 天保留 + 指数退避 | 这是"网络差也不丢数据"的最低成本实现 |

**明确不取**：`evolution`（自进化调度）、`bench` 的 Codex 执行器、`eval-log.json` 账本模型、
HTMX 模板。它们与 wudao 的语义/技术栈不匹配，照搬就是 §3.4 的错配。

---

## 7. 必填三件套（红线令：引进不许照搬，纯 parity 不算完成）

### 7.1 引进 Langfuse（作为可选后端）

- **问题定义**：把"一次运行发生了什么"变成可查询的树，并让非开发者（产品/运营）也能看懂
  一次失败运行。
- **优点**：MIT 可自部署、OTLP 原生、评分/数据集/标注齐全、生态成熟；一次埋点通吃多后端。
- **缺点**：四个基础设施组件（ClickHouse 是真实运维负担）；属性需要传播到每个 span 才可筛选；
  **不认识 harness 语义**（缓存/压缩/门禁），只能当自定义字段。
- **超越点**：我们导出的 span 带 `wudao.cache.hit_ratio`、`wudao.cache.break_attribution`、
  `wudao.compact.tier`、`wudao.gate.hard` 四组**一等属性**，并在产品内面板把这些做成
  首屏指标——Langfuse 的"通用 trace 观"变成"harness 观"。

### 7.2 引进 OTLP

- **问题定义**：让导出面与后端解耦，避免把某个厂商写进 harness 核心。
- **优点**：标准、跨语言、Collector 可扇出（一次实现多目的地）；属性是"弱契约"，可增量演进。
- **缺点**：GenAI 约定**仍在演进**（semconv 已迁独立仓）；不同后端映射不一致
  （Langfuse 用 `langfuse.*` 优先、LangSmith 用 `langsmith.span.kind` 优先）；无 gRPC。
- **超越点**：**双写纪律**——每条 span 同时写 `gen_ai.*`（跨后端最小公约数）与
  `wudao.*`（我们的语义），并用 `wudao.schema_version` 钉版本；测试断言"换后端不改 span 构造代码"。

### 7.3 若将来自建平台（有条件才做，且只做这一段）

- **问题定义**：多租户/托管场景需要"账号 + 项目 + 配额 + 可分享的 trace 链接"，
  这是 Langfuse 之外的产品面。
- **优点**：可做**评测晋升闭环**（trace → 失败聚类 → 自动生成 eval case → 冻结配置复跑），
  这是 Langfuse/LangSmith 都不做的（它们的数据集是手工建的）。
- **缺点**：一旦做就必须长期运维；多租户会引入鉴权/审计/数据合规。
- **超越点（明确）**：**"从真实失败自动长出新评测题"**。做法：trace 打 `wudao.outcome`
  （completed/failed/aborted + 用户反馈分），按 `failure signature`（错误码 + 工具序列指纹）
  聚类，簇 ≥N 且无覆盖 → 生成候选 case → 人工确认 → 进 `packages/evals` 的 heldout 集。
  这是我们已有 `receipts.ts` + `model-table.ts` + 硬门禁的直接延长线。

---

## 8. 分阶段路线（每阶段都有确定性验收）

### P1 — trace 语义层 + OTLP 导出（建议先做，1 个弧）

产出：
- `packages/core/src/trace/`：`TraceEvent`（= LoopEvent 的 span 投影，纯函数）+ `buildSpanTree()`
  + `toOtlp()`（protobuf 手写序列化或 `@opentelemetry/otlp-transformer`）
- `packages/core/src/trace/attrs.ts`：`gen_ai.*` / `wudao.*` 双写映射表（**单一事实源**）
- 出口：`packages/cli` 的 `--otel-export` / 环境变量 `WUDAO_OTEL_ENDPOINT`（缺省关）

验收（确定性测试，不打网络）：
1. 29 类 LoopEvent 各一条夹具 → 投影出的 span 树**结构快照**逐一断言；
2. **零字节不变量**：导出开/关两种模式下，发给模型的请求字节**完全相等**（复用 M24 的
   canonical serializer 做字节比对）；
3. `toOtlp()` 输出能被 `opentelemetry-proto` 反解（用 Python 侧 `ResourceSpans.ParseFromString`
   做一次交叉校验，只在 CI 的 `det-parity` 套件里跑）；
4. root span 必发：构造"子 span 先完成、root 后完成"的顺序，断言同一批次内 root 在前。

### P2 — 产品内观测面（本地，零基础设施）

- `packages/server` 新增 `traceRecent` / `traceDetail` / `traceStats` 三个只读 op
  （与 `probeStream` 同一条单连接车道，不另开 WS）；
- `packages/web` 新增"运行"面板：turn 瀑布 + 每轮 token/缓存/时长 + 压缩标记 + 门禁标记；
- 数据源：本地 Session JSONL + 新增的 `trace` 旁路 entry（**不改 AgentMessage**）。

验收：给定一份固定 JSONL 夹具，面板渲染的字段值与夹具逐项相等（DOM 形断言 + 数值断言）；
`traceDetail` 对损坏 JSONL 行返回"跳过 N 行"计数（对齐 `store.ts` 的 `lastLoadSkipped` 语义）。

### P3 — 反馈通道

- 产品内：每条回答一个"这次不对"入口 → 选 category → 可选附 `turn_uuid` + 截断转录；
- outbox：`~/.wudao/feedback/outbox.jsonl`，指纹去重、30 天保留、指数退避；
- 终端默认**只落本地**（不上传）；用户显式配置 endpoint 才发送。

验收：断网时写入 outbox 且 UI 显示"待发送"；恢复后补投一次且不重复（幂等 key）；
30 天后过期条目被清理；`category` 枚举与 schema 校验双向钉。

### P4 — Langfuse 自部署接入（可选，文档 + 一条 e2e）

- 提供 `docker compose` 片段与 `.env` 示例；**不把 Langfuse 带进发行包**；
- e2e（默认 skip，`WUDAO_E2E_LANGFUSE=1` 时跑）：真实发一批 span，断言 `/api/public/otel`
  返回 2xx 且 Langfuse API 能按 `sessionId` 查回。

### P5 — 价格表（监控的前置，独立小弧）

`cache-report.ts:27` 已自述"无价格表"。加 `packages/providers/src/pricing.ts`：
模型 × 输入/输出/缓存读/缓存写 单价（per M USD），带 `measuredAt` 与来源 URL。
验收：`model-table.ts` 的 `costPerRunUsd` 从 `undefined` 变为有值且可追溯；未知模型返回 `undefined`
（**永不猜**）。

---

## 9. 风险与"不做"清单

| 风险 | 缓解 |
|---|---|
| OTLP 导出拖慢热路径 | 异步批量 + 有界队列 + 满即丢（fail-silent，绝阻塞 loop） |
| 属性膨胀（tool result 全文入 span） | `hash` 档 + `max_attribute_bytes`（参考 harbor 的 10240） |
| GenAI 约定变动 | 双写 `gen_ai.*` + `wudao.*`；`wudao.schema_version` 钉住；映射表单文件 |
| 隐私泄露 | 三档策略 + 默认 `hash` + 脱敏在 processor 层 + 端点必须显式配置 |
| 回放时间戳不精确 | UI 标注"估算"；不使用它做 SLA 判定 |

**不做**：① 不在 core 里依赖任何厂商 SDK（只用 OTLP transformer 或手写 protobuf）；
② 不改 `AgentMessage` 形状；③ 不把 Langfuse/LangSmith 打进发行包；④ 不做"全自动埋点一切"
（只导 29 类事件里有语义的那部分，噪声 span 比没有更糟）；⑤ 不在 P1 之前做任何 UI。

---

## 附录 A — 不变量（可钉测试）

1. **导出零影响**：`WUDAO_OTEL_ENDPOINT` 未设时，代码路径与今天**完全相同**（同一引用/同一字节）。
2. **单向投影**：span 字段**永不**回流进 `ModelInput`；测试用 canonical serializer 做字节前缀断言。
3. **事实源唯一**：本地 JSONL 是唯一事实；span 是它的投影，删除 span 不丢事实。
4. **root 必发**：一个 run 的 root span 必须在任何子 span 之前进入同一批次（LangSmith 丢子 span 教训）。
5. **确定性 ID**：`trace_id = sha256(sessionId ‖ runStartedAt)` 前 16 字节；同一 run 重放得同一 id。
6. **可重试 vs 永久拒绝**：协议错误 → 丢弃并计数；网络/5xx → 退避重试；绝不无限重试。
7. **缺证据不伪造**：没有 usage 的 turn **省略** token 字段，不写 0（沿用 `ModelUsage` 的
   omit-never-null 纪律）。

## 附录 B — 证据清单

| 结论 | 证据 |
|---|---|
| wudao 有 29 类 LoopEvent，无 ts | `packages/core/src/loop.ts:747-900` |
| ProbeBus 缺省全关 + fail-silent + 环 1000 | `packages/core/src/probe.ts:1-60,80-120,172-195` |
| 模型探针确已接线（providers 工厂缝） | `packages/providers/src/openai-compatible.ts:248`；`packages/providers/src/anthropic.ts:622` |
| loop 侧探针挂载未传 sessionId/lane | `packages/core/src/loop.ts:904,934`；`probe.ts:195-201`（`ProbeMountOpts.sessionId` 可选） |
| 已有 JSONL 探针审计 sink（缺省关） | `packages/cli/src/probe.ts:184-232`；接线 `packages/cli/src/index.ts:1167`、`packages/cli/src/ui.ts:525` |
| model.call 探针已带 token/缓存/延迟/retry/ok | `packages/core/src/probe.ts:254-275` |
| probe 中继 cap=1000 | `packages/server/src/probe.ts:40,89-90` |
| 六桶延迟归账已实现 | `packages/core/src/turn-profile.ts:1-40`；接线 `packages/cli/src/index.ts:1816` |
| ModelUsage 含 coldTurnExpected / cacheBreakAttribution | `packages/core/src/model-client.ts:30-45` |
| AgentMessage 无时间戳 | `packages/core/src/types.ts:33-121` |
| SessionEntry 仅 model_change/provider_change 带 `at` | `packages/core/src/session/store.ts:17-76` |
| 无价格表（自述） | `packages/cli/src/cache-report.ts:27` |
| 仓库零 OTel 依赖 | `node -e` 扫全部 package.json，无命中 |
| evals receipts 形状 | `packages/evals/src/receipts.ts:1-40` |
| model-table 的 Pass@1×$/run | `packages/evals/src/model-table.ts:1-30` |
| helixharness 三模块边界 | `helixharness-platform/AGENTS.md` |
| helixharness eval-log schema | `helixharness/scripts/telemetry_ledger.py:41` |
| helixharness /report 上限 | `helixharness-platform/web_ui/routes/telemetry_report.py:18-20` |
| helixharness feedback schema | `helixharness-platform/eval/schemas/feedback-schema-v1.json`；`eval/feedback_store.py` |
| helixharness 评分 60/20/20 + 硬门禁 | `helixharness-platform/bench/docs/concepts.md`；`bench/scoring.py` |
| helixharness 规模 | `eval` 13,042 / `bench` 25,774 / `evolution` 6,201 / `web_ui` 12,556 行，66 个测试文件 |
| Langfuse OTLP 端点/Basic Auth/无 gRPC/v3.22.0 | Langfuse 官方 OTLP 文档 |
| Langfuse 四组件自部署 | Langfuse 官方 self-hosting 文档 |
| Langfuse `langfuse.*` 属性优先级 + 需传播到每 span | Langfuse 官方 OTLP 文档（属性映射表 + Baggage 段） |
| LangSmith 自部署=Enterprise+K8s | LangChain 官方 self-hosted LangSmith 文档 |
| LangSmith 父缺失→子丢弃（12h） | LangChain 官方 Trace with OpenTelemetry 文档 |
| ATIF v1.8 + 确定性 trace id + 10240 字节帽 | `wudao-bench/harbor/rfcs/0001-trajectory-format.md`；`packages/harbor-atif2otel/src/{convert,ids}.py` |
| LangSmith 插件用 context_id 注册表、只存非密句柄 | `wudao-bench/harbor/packages/harbor-langsmith/src/harbor_langsmith/nesting.py:1-40` |
| CCB Langfuse 骨架 + 500 字符截断 | `claude-code/src/services/langfuse/{client,tracing,sanitize}.ts` |
| GenAI semconv 已迁独立仓、仍在演进 | `open-telemetry/semantic-conventions-genai`（664 commits）；Langfuse 文档原文 "still evolving" |
