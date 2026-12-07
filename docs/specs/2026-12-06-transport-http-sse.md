# 传输改形规范（transport-http-sse v1 · 后续弧册 A0）

> 用户令（2026-12-05）：「只有流式输出才用 ws，其他地方 http 不就行了」——
> 方向定谳：**普通 op 走 HTTP 一问一答，下行推送走 SSE**，webview 内不再
> 养任何应用生命周期的长命双向连接。
> 状态：设计稿，实施前权威 spec。

## 0. 动机与事实基线

### 0.1 病史（为什么必须改形）

| 版本 | 事故 | 处置 |
|---|---|---|
| 0.5.65 | 切后台→切回，WS 半开，op 全进黑洞（「/provider 失败：not connected」） | 判据 A 帧流停摆检测 |
| 0.5.66 | 短失活（<45s）判据 A 不触发 | 判据 B 活性探测 |
| 0.5.67 | 判死成功但**重连依赖 close 事件投递——半开 socket 永不投递**，应用永久掉线 | kill 后直调 onClose（0.5.68） |

三连修都在**同一条长命连接**上打补丁。类别性根因：WS 是应用生命周期的
常开连接，住在会被 macOS 挂起的 webview 里——挂起→半开→事件不投递是
WKWebView 的固有行为，修不完。0.5.68 的自愈重连保留为治标；本弧治本：
**让「半开」这个类别无处发生**。

### 0.2 现协议盘点（2026-12-05 实测）

- 上行：`{t:"op", id, op, cid}` → `{t:"result", id, ok|err}`——**天然请求/响应形状**（当年按幂等/重放设计，映射 `POST /op` 近乎机械）
- 下行（server 单一 `send()` 扇出，L340/L2047/L2087 三源）：`state`（status+lanes+pet）、`history`（追加+reset 重放）、`event`（loop 事件）、`result`
- 下行里**不可丢的主动推送**：pendingPermission/ask 弹窗（运行中途服务器找客户端）、车道帧、pet 车道（果蝇大脑自主轮次——**推送可发生在任何时刻，不与主会话轮次同步**）
- 心跳：ping/pong 30s + 死连接清扫——SSE 后由 SSE 自身的注活/重连取代

## 1. 目标 / 非目标

**目标**
1. `POST /op`：全部客户端 op 走 HTTP 一问一答（信封字节不变）。
2. `GET /events`：SSE 单下行通道，state/history/event/pet/权限推送全量承载。
3. webview 内零应用生命周期 WS；SSE 重连交 **EventSource 原生机制** + 回前台重臂。
4. WudaoClient 公共面（快照/ops/replay 语义）不变——web 与 engine 业务代码零改动。

**非目标**
- 多窗口扇出、远程部署加固（仍 127.0.0.1 单用户）、HTTP/2、压缩。
- 轮询降级模式（EventSource 原生重连已足够；观察项 §6）。

## 2. 设计

### 2.1 服务端（packages/server）

```
POST /op?t=<token>        信封 {id, op, cid} → 响应即 result JSON（200/4xx）
GET  /events?t=<token>    SSE：data: <frame JSON>\n\n；Last-Event-ID ↔ 帧序号
```

- **op 路由抽取**：现有 handleFrame 的 switch（L483 起）本体抽成
  `dispatchOp(o, ctx)`，WS 与 HTTP 两入口共用（改形期）；弧末 WS 入口退役。
  幂等 vault（cid+id+digest）原样——HTTP 重试同享防重放。
- **SSE 扇出**：`send()` 改为向「当前 SSE 订阅者」多播。**前提事实（核实）**：
  宠物窗刻意无 WudaoClient（`web/src/pet/main.tsx:2` 自述），经主窗 relay
  收数——**全应用恒单连接**；SSE 沿用单订阅者顶掉语义（新订阅者顶旧者），
  改形不得破坏 relay 单连接架构。
- **分类补发**（帧序号单调递增作 `id:` 行，重连带 `Last-Event-ID`——
  但不同帧类的缺口语义不同，不能一律补发）：
  - `state`：高频幂等快照——**只补最新一帧**（缺口内陈旧快照回放会让 UI
    倒退）；订阅建立时无条件首发全量。
  - `history`：append 日志——缺口补发；环形缓存溢出（缺口 > 窗口）降级为
    `reset:true` 全量重放（复用 historyEpoch 语义做裁决）。
  - `event`：监督者时序面——缺口补发，同环形窗口，溢出丢弃并注明 gap。
- **result 不上 SSE**：POST `/op` 的响应即 result（vault 命中缓存同路返回）；
  SSE 下行只有 state/history/event 三类。
- **鉴权**：token 仍走 URL fragment 进页面；页面发起时转 query 参数
  （EventSource 不能设 header）。localhost 单用户，可接受；不做 cookie。
- **注活与清扫**：SSE 每 15s 一条 `: ping` 注释行（客户端 EventSource 零
  感知）。服务端写失败（挂起端 TCP 缓冲最终满）即断开清扫——取代今日 WS
  的 pong 清扫；断线期间的权限询问**不丢**（pendingPermission 是 state 帧
  字段，重连后的最新 state 帧天然恢复）。

### 2.2 引擎传输层（engine/src/transport）

- 新 `http-sse-client.ts`：**公共契约与 WudaoClient 逐面相同**
  （subscribe/getSnapshot/submit/…/onForegroundResume）——web/App 消费面零改动。
- 端口注入沿用零浏览器 API 纪律：`fetchLike` 与 `eventSourceLike` 两个端口
  （web 注入原生实现；测试注入假件——spec §6.5 engine 测法不变）。
  `SocketFactory` 端口随 WS 退役而退役。
- **重连语义**：EventSource 原生 `readyState reconnecting` 为主；回前台
  `visibilitychange` 时若 readyState ≠ OPEN 则 `close()+重建`（重臂，0.5.68
  教训的文明版——浏览器网络栈负责连接，JS 只负责别挡路）。
- **op 重试**：POST 网络错误时，retryable mutation 按既有 vault 语义重试
  （cid+id 不变——服务端防重放兜底）；只读 op 失败即上抛。

### 2.3 web 侧

- `protocol.ts` 薄壳换芯：`domFetch`/`domEventSource` 进；`domWebSocket`
  **保留至 WS 退役弧**（逃生阀 `WUDAO_TRANSPORT=ws` 需要——本弧只增不删，
  退役弧一并清理）；`attachResumeGuard` 保留事件面（策略面改为重臂 SSE
  而非判死 WS）。
- 主窗与宠物窗同待遇（同一 bundle 同一装配）。

## 3. 关键裁决（为什么这样拆）

| # | 裁决 | 依据 |
|---|---|---|
| 1 | 下行必须**常开** SSE，不能全按轮次开流 | pet 车道/后台轮次/定时任务的推送与主会话轮次不同步；权限询问可在任意时刻到。「无长命通道」做不到，做到的是**把连接所有权交给浏览器网络栈**——EventSource 重连是浏览器原生行为，不依赖 JS 事件投递（0.5.67 病灶正是 JS 事件不投递） |
| 2 | 流式输出**不单独开流**，riding SSE | 流式 token 就是 state 帧的 live 字段（现状）；单独 per-turn 流会让两条下行通道做序，复杂度买不回什么。SSE 单通道 + 单调序号即全序 |
| 3 | WS 改形期保留为逃生阀（`WUDAO_TRANSPORT=ws`），下一弧删 | 0.5.68 的 WS 修复已绿，作为回退路径零成本；两传输共存一个版本周期即退役 |
| 4 | HTTP/SSE 都用 query token，不做 header/cookie | EventSource 不能设 header；localhost 单用户，攻击面不变 |

## 4. 分期（2–3 天）

| 步 | 内容 | 验收 |
|---|---|---|
| H1 服务端 | `dispatchOp` 抽取 + `POST /op` + `GET /events`（SSE 扇出/序号/补发）+ 注活 | curl 驱动全 op 面绿；SSE 断线重连补发缺口正确 |
| H2 引擎 | `http-sse-client` + `fetchLike/eventSourceLike` 端口 + 快照/replay 语义迁移 | engine 单测（假 fetch/假 ES）全绿——transport-client 套件同形重写 |
| H3 web | 薄壳换芯 + 双窗装配 + 默认走新传输（flag 保 WS） | web 单测 + e2e（connection/resume 系重写为 SSE 语义）全绿 |
| H4 真机 | **挂起复原验证**（0.5.68 取证方法固化为测试脚本：后台 70s→前台→N 秒内帧流恢复，无需手动刷新）+ 出包装机 | 本机（macOS 12 WKWebView——病理环境即测试台）连续 5 轮挂起循环零失联；**挂起期间发起 op → 快速失败反馈（非黑洞）** |

## 5. 风险

| 风险 | 缓解 |
|---|---|
| WKWebView 对 EventSource 亦有挂起怪癖 | H4 真机验证是弧的验收核心；重臂兜底（§2.2）；观察项留轮询降级后路 |
| SSE 补发窗口内存增长 | 帧缓存定长环形（≥ 退避上限 × 帧率峰值；溢出降级为 reset 重放） |
| 双传输共存期语义分叉 | dispatchOp 单点共用，传输层只差搬运；e2e 两传输各跑一遍核心面 |

## 6. 观察项

- 轮询降级模式是否最终需要（EventSource 在更老 macOS 的表现）。
- `WUDAO_TRANSPORT=ws` 逃生阀的退役版本（默认为 A0+1）。
- SEA bundle 体积变化（ws 模块退役的净减）。

## 7. 与既有弧的关系

- 取代 0.5.68 自愈重连的「治标」地位（该修复保留于 WS 逃生阀路径）。
- 依赖 P5 已建的 transport 端口缝（SocketFactory→新端口同构替换）——
  内核架构弧的红利兑现点。
- 排序：可与 A1（shim 收缩）并行立项；建议 A0 先行（消除最高频用户可见故障类）。
