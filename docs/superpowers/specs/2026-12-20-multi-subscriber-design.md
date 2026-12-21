# A1 多订阅者（同服务器多客户端平权共存）设计

日期：2026-12-20 · 状态：已获用户批准（写权=A 平权多写 / 范围=A 同服务器）

## 1. 问题

A0 传输改形裁定「一连接一客户端」（单订阅者槽 + 顶掉语义：新订阅 destroy 旧的）。多客户端共存场景全部被它挡死：桌面多窗口、浏览器多标签、桌面+web 同开、E2E 工具连活 app。2026-12-20 实测事故：E2E 标签连用户正在用的 app → 互踢 → 用户窗口无限重连。

## 2. 用户裁定（约束）

1. **平权多写（tmux 式）**：每个窗口/标签都是完整客户端——都能看、都能发；ops 进同一队列串行执行；权限卡**先答先得**，答完全员卡片消失。
2. **范围=同服务器多客户端**：同一 sidecar 上任意数量客户端平权；跨进程仍走既有 lease 占用拒绝。
3. 竞品共识范式：一个会话 = 一个权威 run-loop（单写者 driver）+ N 订阅者（状态广播）+ 输入合流 + 权限卡先答先得。

## 3. 现状盘点（实现者必读）

**已多订阅就绪（零改动）：**
- SSE 广播底座：全局单调帧序 + 补发环（history/event 类）+ Last-Event-ID 重连补发——全按订阅者参数化（`sseBootstrap(res, id)`）
- `authedConnections` 已是计数器（孤儿清扫多连接感知）
- op 走 POST /op（无连接态）+ vault 幂等——多客户端天然可排
- **权限卡先答先得**：`driver/permission.ts` answerPermission 在 `pendingResolve===null || pendingPermission===null` 时返回 `false` 空转——第二答干净 no-op（已验证）

**单订阅落点（本弧改）：**
- `server/src/index.ts:365` `sseRes: ServerResponse | null`——唯一单槽
- `handleEventsGet`（~2462）：顶掉逻辑（新订阅 destroy 旧的）+ `sseStallTicks` 单计数
- `sseWrite`/`sseBroadcast`/`sseBootstrap`/心跳注活 tick 全部只写 `sseRes` 单槽

## 4. 设计

### 4.1 订阅模型
`sseRes` 单槽 → `Set<ServerResponse>`（订阅者集）。`handleEventsGet`：删顶掉块，新订阅 `add`；`close` 时 `delete`。广播对集合全员写。

### 4.2 每订阅者卫生
- 停滞清扫：`sseStallTicks` 单计数 → 每订阅者状态（`Map<res, {stallTicks, lastSeen}>` 或 WeakMap）；注活 tick 遍历全员，连续 `SSE_STALL_TICKS` 拍排不空只 destroy **该订阅者**（不连坐）
- 背压上限：`res.writableLength > 64MiB` destroy 该订阅者（现行单点逻辑平移到循环内，语义不变）
- 退避 retry 首行、错误清理照旧

### 4.3 权限卡先答先得
零新代码：状态帧广播全员展示卡；任一客户端 answerPermission → driver 解除挂起（第二答 driver 层已返回 false 静默）→ 下一状态帧 `pendingPermission:null` 全员卡片消失。**测试钉住**这个端到端序。

### 4.4 边界
- WS 逃生阀（`?transport=ws`）保持单订阅（CLOSE_SINGLE_CLIENT=4000 原样）——SSE 是全端默认，阀门路径文档注明
- 跨进程 lease 占用拒绝原样（裁定 2）
- 重连：Last-Event-ID 按订阅者补发已就绪，零改动
- 客户端（web/pet relay）：零改动——它们只见「自己的连接不再被踢」

## 5. 测试

1. **server 单测**（multi-subscriber.test.ts 新）：双 SSE 订阅——同帧到达两个连接、互不顶掉（第二订阅后第一连接仍活）；断开一个只清一个；单订阅者停滞只杀它（另一订阅者帧流继续）；Last-Event-ID 各自补发（一断一在途场景）；孤儿清扫计数（authedConnections=2→1→0）
2. **权限先答钉**：双订阅者收到同一 pendingPermission 帧；A 答 → 两连接的下一帧都 pendingPermission:null；B 后答 → op 回 false 空转零副作用
3. **回归**：单订阅者全部既有 SSE 测试字节不变；WS 阀单订阅钉原样

## 6. 非目标

- 跨进程多客户端共享会话（lease 模型不动）
- WS 阀多订阅
- 客户端间的操作可见性/存在感（谁在线、谁发了什么标注）
- 协作编辑语义（CRDT 等）

## 7. 风险

- **广播放大**：N 订阅者 × 全量史帧（reset 不进环 + 私有引导各自投递——设计已隔离；大史只在订阅引导时各投一次，可接受）
- **顶掉语义的隐含依赖**：搜遍 server 无其他 sseRes 消费者（仅广播/清扫/引导三处）——迁移面封闭
- **web 重连判死**（attachResumeGuard）：不再被踢 = 不再误判死——只会更稳
