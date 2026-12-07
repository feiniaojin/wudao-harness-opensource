# 136 — hermes 服务端运行机制引进裁决（服务端部署 / 多租户 / 沙箱隔离）

> 用户令（2026-11-04）：「实现 hermes 的服务端运行机制，可以在服务端部署，
> 然后多租户运行；服务端运行时采用 sandbox 机制，不同用户的 Agent 实例
> 运行时要隔离，不管是权限还是数据。」
> 引进纪律：不照搬。每项必答——问题定义 / 优点 / 缺点 / 超越点。

## 一、hermes 服务端机制盘点（读了什么）

参考源：`hermes-agent/`（gateway/ · tools/env_probe.py · tools/terminal_scope.py ·
docker/）。核心五件：

| # | 机制 | hermes 的做法 | 判读 |
| --- | --- | --- | --- |
| 1 | **Gateway 网关进程** | 单进程承载多平台适配器（api_server/webhook/signal/qqbot/weixin…），统一 `API_SERVER_KEY` 鉴权 | 取其形：单服务进程多适配器。**不取**它的平台广度（我们只要 HTTP） |
| 2 | **OpenAI 兼容 API 面** | `/v1/chat/completions`（无状态）+ `/v1/runs`（202 立返 + SSE 生命周期事件 + approval/steer/stop）+ `/api/sessions`（fork/历史） | 取。runs 的「202 + SSE + approval 回注」形态比长轮询干净，且与我们 LoopEvent/probe 帧天然同构 |
| 3 | **multiplex_profiles** | 一个监听器 URL 前缀 `/p/<profile>/` 复用多 profile | **不取**。它是「一套代码跑多配置」，不是多租户隔离——租户数据/权限不因 URL 前缀而隔离 |
| 4 | **Room grants** | 签名 room 成员授权 + `execution_policy_digest`（策略变更强制重授权） | 取其「策略摘要防篡改」一念：租户的执行策略（权限档/预算）变更时旧 token 失效 |
| 5 | **终端后端族** | local/docker/singularity/modal/daytona/ssh/managed_modal/vercel_sandbox；`env_passthrough` 在沙箱内剥离 secrets | 取**抽象**（terminal backend 可插拔）不取七个后端。首发只做 local + docker |

hermes 明确**没有**的：租户间的 OS 级数据隔离——它的 gateway 是单 bot 多平台
投递，不是多租户 SaaS。我们要的东西在它那里只有零件，没有整机。

## 二、wudao 现状对照（已有底座）

- `@wudao-org/server`：localhost WS、**单用户**、首帧 token、单 driver。
- 已有可复用件：
  - 多 driver 并发（lane-manager / supervisor lane——会话车道已是多实例形态）
  - 五层权限管线（deny→ask→check→安全检查→mode）——**harness 层隔离已存在**
  - per-workspace 数据布局（`<ws>/.wudao/` 会话/记忆/历史，凭据独立于工作区）
  - LoopEvent / probe / OTLP 可观测（服务端监控可直接复用 139/140 仪表盘）
  - persistent shell / browser runtime / schedules

缺的：HTTP 面（现仅 WS）、租户概念、每租户进程隔离、沙箱执行后端、生命周期管理。

## 三、引进裁决（取什么、怎么超越）

### 3.1 隔离模型：每租户一个 agent 实例进程（进程级，不是线程级）

- **问题定义**：不同用户的 agent 运行时，权限（凭据/许可/预算）与数据
  （工作区/会话/记忆）都不得互相可见或互相影响。
- **为什么不线程级**：driver 的权限面与文件系统访问是进程全局的（settings
  单例、longtermMemoryRuntimeFor 全局句柄）；线程级复用=改造每一个全局态，
  且一次进程逃逸=全员沦陷。
- **裁决**：`wudao serve` 为每个租户 spawn 一个**独立 wudao 实例进程**（子进程
  driver，workspace 根 = `<serve-root>/tenants/<id>/ws`），服务进程只做路由与
  生命周期。实例进程内沿用全部现有 harness 机制。
- **超越点（对 hermes）**：hermes 的沙箱只在**执行面**（terminal backend）；
  我们把 wudao 的五层权限管线缝进实例本身——**双层防御**（harness 权限管线 ×
  OS 进程/容器边界）。hermes 换后端不换权限语义；我们实例即边界。

### 3.2 数据面：租户根目录 + 凭据永不入工作区

- 每租户一棵完整树：`tenants/<id>/ws`（工作区）与 `tenants/<id>/.wudao`
  （会话/记忆/历史）。
- 凭据：每租户独立的凭据文件（服务进程注入 `WUDAO_CREDENTIALS_PATH` 指向
  `tenants/<id>/credentials.yaml`），**永不**落进租户工作区——沿用现有
  凭据/工作区分离。
- 迁移：无（新概念新树；单机用户完全不受影响）。

### 3.3 API 面：runs + SSE + OpenAI 兼容（复用既有帧）

- `POST /v1/runs` → 202 + run_id；`GET /v1/runs/:id/events` → SSE（LoopEvent
  `{t:"event"}` 帧与 probe `{t:"probe"}` 帧原样上链——139/140 仪表盘不改就能接）。
- approval/steer/stop：permission ask 事件 + `POST /v1/runs/:id/approval`。
- OpenAI 兼容 `/v1/chat/completions`（无状态代理到租户实例）只做**薄壳**：
  有状态 runs 才是一等公民，兼容面只为接第三方 UI。
- 鉴权：租户 token（服务进程持有注册表 `serve.yaml`：tenant id → token 摘要
  → 实例参数）。token 采用 hermes 的 policy-digest 一念：注册表记下实例执行
  策略（权限档/预算）摘要，策略变更即拒绝旧 token。

### 3.4 沙箱执行后端：terminal backend 抽象（local | docker 首发）

- **问题定义**：租户的 shell/文件操作发生在哪里。本机 local 对服务器部署
  不可接受（租户可写服务进程可见的整个文件系统）。
- **裁决**：新 `packages/core` 端口 `TerminalBackend`（spawn/cwd/env 剥离），
  首发两实现：`local`（现行为，单机默认）与 `docker`（每租户实例一个容器，
  工作区 bind-mount 只挂该租户目录，`env_passthrough` 式 secret 剥离——
  凭据注入靠显式白名单 env）。
- **不取**：modal/daytona/vercel_sandbox（serverless 保活是我们的后话，且各家
  SDK 依赖重）；singularity/ssh（场景不重叠）。
- **超越点**：hermes 的后端选择是**全局一个**（bot 跑在哪）；我们是**每租户
  一个容器**，隔离边界=租户边界，与数据面同构。

### 3.5 生命周期：空闲回收 + 预算闸

- 空闲 N 分钟的实例优雅停机（复用 stopTree 停止协调器）；启动=按需 spawn
  （首请求冷启动）。
- 每租户预算（token/时长/并发 run 数），超限=拒绝并计审计（复用 ω99-249
  mission 的 budgetTokens 形）。

## 四、里程碑（每步确定性验收）

- **M1 租户实例管理器**：`wudao serve` 起 HTTP；`serve.yaml` 注册租户；
  按需 spawn 实例进程（workspace/凭据/数据树三隔离）；租户 token 路由。
  验收：两租户并跑，A 的文件工具读不到 B 的树；A 的记忆/凭据不出现在 B。
- **M2 runs/SSE + approval 面**：三端点 + 事件上链 + 权限回注。
  验收：外部脚本起 run、收 SSE、远程批一个 permission ask。
- **M3 docker terminal backend**：容器执行 + secret 剥离 + bind-mount 约束。
  验收：容器内 shell 的 `ls /` 看不到服务进程的宿主树；凭据 env 缺席。
- **M4 生命周期与预算**：空闲回收 / 冷启动 / 预算闸 + 审计行。
- M24 声明：每实例独立进程=独立前缀缓存，互不污染；兼容面（OpenAI 壳）
  逐请求新会话，缓存代价如实标注（每请求冷前缀）。

## 五、风险与不做清单

- 不做：网页版多租户管理 UI（先 API + yaml）；K8s 编排（docker 足够首发）；
  计费。
- 风险：docker-in-服务器 的逃逸面（依赖 docker 自身边界，文档明示「容器级
  隔离≠VM 级」）；实例冷启动延迟（首 run 秒级，可观测面如实披露）。
