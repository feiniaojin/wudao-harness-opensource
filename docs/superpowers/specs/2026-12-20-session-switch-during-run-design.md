# 运行中切换会话（多任务并行）设计

日期：2026-12-20 · 状态：已获用户批准（交互 A / 切换器 A / 方案一）

## 1. 问题

侧栏点击会话在主车道 busy 时被拒（「运行中无法 切换会话（任务进行中）」），用户无法同时推进多个任务。该 busy 门是 2026-12-19 chip 修复（5ff94ef7）的产物——当时为根治「A 会话切换工作空间不影响其他会话」的串道，把侧栏点击收敛为主车道切换并加了 busy 拒绝。

本设计恢复并行切换能力，同时**不回退** 12-19 的任何裁定。

## 2. 既有架构盘点（实现者必读）

底盘大半已在，缺的是呈现层根：

**已在（引擎/协议/server）：**
- 每条副车道 = 独立 `createDriverSession`（`engine/src/driver/lane-manager.ts` open()；`cli/src/ui.ts` laneFactory 接入 server）
- sid 寻址 op：`resume(id, sid?)`、`submit(text, {sid})`、`interrupt(sid?)`、`setMode(mode, sid?)`（`engine/src/transport/http-sse-client.ts`）
- server 通用 sid 路由门（`server/src/index.ts` ~660 行：`let lane = opts.driver; if (o.sid !== undefined) {...laneFactory 开车道...}`）+ 未知 sid 干净拒
- 状态帧 `lanes` 字段每帧直通每车道**全量 DriverStatus**（`server/src/lanes.ts` statuses() → `entry.status()`，字节含 live 流/agentRoot/mode/pendingPermission——web 的 `LaneStatusWire` 类型收窄把 model 以外的字段丢了，0.5.11 修 model 时同款先例）
- 侧栏 ◐ busy 徽标（busySessionIdsOf 含副车道）；busy 时「新对话」开车道（onNewChat）

**缺（本设计补）：**
1. 侧栏 busy 门 + view-lane/open-lane 路由被 12-19 移除（`web/src/use-session-panels.ts` onPickSession）
2. 车道视图无入口返回（车道挂载后 `viewLane` 只有 onNewChat 一个写点）
3. `LaneStatusWire` 类型缺 agentRoot/mode/pendingPermission/live
4. chip 的 1 秒轮询直写**主车道** agentRoot（`web/src/use-workspace-roots.ts`），车道视图会被它覆盖
5. `answerPermission`、`agentRootSwitch` 无 sid 参数
6. composer 的护盾/模型/确认卡未按视图车道寻址

## 3. 用户裁定（约束，不可违反）

- **所有 composer 设置=会话级**（12-19）：模型/强度/护盾/工作空间只影响当前视图的会话。
- **侧栏=「切到这个会话」的主入口**（12-19）：点击必须到达该会话；不得再出现「引擎没切、UI 停旧值」。
- **chip 跟随**（12-19 终修教训）：工作空间 chip 与 SSE 帧同拍；轮询直写 DOM 是保底通道，保留。
- **上下文根是进程级**（P0-3/P0-4）：会话切根不牵动列表过滤/新会话默认根。
- 老服务器（无 lanes 字段）路径字节不变。

## 4. 设计

### 4.1 交互模型

侧栏（及顶栏 📋 选择器，同一缝）点击会话 X，`pickLaneRoute(status, lanes, X)` 四路（`web/src/use-lane-view.ts`）：

| 路 | 条件 | 动作 |
|---|---|---|
| view-main | 主车道 status.sessionId === X | `setViewLane(null)`，零 op |
| view-lane | ∃ 挂载车道 L：lanes[L].sessionId === X | `setViewLane(L)`，零 op |
| open-lane | 无人持有 X 且主车道 busy | `resume(X, sid=新)` → server laneFactory 开车道 → 视图切过去 |
| main-switch | 无人持有 X 且主车道 idle | `resume(X)`（12-19 路径，原样） |

- 「运行中无法 切换会话」toast 仅保留老 server 分支。
- 车道视图=完整会话面：看历史、发消息（该车道 driver 自己的排队语义）、中断、改模型/强度/护盾/工作空间。
- 车道进程内常驻：v1 无关闭钮、无自动退役；busy 车道 ◐ 徽标照旧。
- 「新对话 busy 开车道」onNewChat 与 open-lane 合流（同一判决面）。

### 4.2 协议与引擎（小改）

1. `engine/src/protocol/core.ts` `LaneStatusWire` 放宽：直通车道全量 DriverStatus 的超集——至少补 `agentRoot?: string`、`mode?: Mode`、`pendingPermission?: DriverStatus["pendingPermission"]`、`live?: DriverStatus["live"]`。wire 字节零变更（字段已在）。**但客户端合并函数会丢**：`engine/src/protocol/wire.ts` `mergeLaneStatuses`/`applyLaneHistory` 重建车道快照时只保留 busy/sessionId/model/history——须扩为携带上述新字段，并沿 0.5.11 的值签名纪律做身份稳定（agentRoot/mode 串比较；live 与 pendingPermission 以值签名比较，流式更新才换身份）。老 server 缺席语义：消费端回落既有行为。
2. `answerPermission(allow, reason?, scope?, sid?)`、`agentRootSwitch(path, sid?)`：协议 op 加可选 sid；server 走既有通用 sid 路由门（透传到对应车道 driver 的同名方法，两 case 各加一行透传）；client 方法签名加尾参。
3. 工作空间切换链（车道视图）：
   - chip 选目录 → `panelRootSet(path)` + `contextRootSet(path)`（进程级上下文，**不带 sid**——P0-3/P0-4 语义不变）。
   - 确认卡「切换」答 → `agentRootSwitch(path, sid=viewLane)`（只改该车道会话的绑定根）。
   - 「保持现状」答语义不变。

### 4.3 Web 视图层（主要工作量）

1. **视图状态源**（`web/src/use-lane-view.ts`）：`view` 扩为唯一读取面——`viewingMain ? snapshot.status : { ...snapshot.lanes[viewLane], sessionId, history: lanes[viewLane].history }` 的同构 DriverStatus 形状。下游（chips/composer/live 流/权限卡）一律从 view 出，不再各自读主 status。
2. **侧栏路由复活**（`web/src/use-session-panels.ts` onPickSession）：按 4.1 四路；busy 门只留老 server 分支。resume 回执 occupied/not_found 提示不变。
3. **chip 轮询车道化**（`web/src/use-workspace-roots.ts`）：1 秒 tick 读「视图源」的 agentRoot（主车道视图=status.agentRoot，车道视图=lanes[sid].agentRoot），DOM 直写保留。视图源无该字段（老 server 车道缺席）→ 回落占位镜像现状。
4. **composer sid 化**：提交（submit {sid}）、中断（interrupt sid）、护盾（setMode sid）、模型菜单（/provider 经 submit 带 sid，既有）、权限应答（answerPermission sid）、确认卡（agentRootSwitch sid）——全部接 `view.sid`（null=主车道，op 缺省）。
5. **车道 live 流**：busy 车道视图直接渲染 lane 的 live 字段（流式渲染组件喂 view 源）。
6. **车道权限卡**：车道视图读该车道 pendingPermission；应答带 sid。主车道视图照旧。

### 4.4 边界与降级

- 老 server：无 lanes 字段 → `view.capable=false` → 现行 busy 门 + 主车道裸 resume，字节不变（既有回归钉保留）。
- 断线重连：lanes 每帧全量重读；车道视图自愈（history 客户端跨帧保留，既有纪律）。
- 车道开失败（laneFactory reject）：resume 回执错误文案提示，视图不动。
- 会话被另一进程持有：occupied 回执提示（既有）。

### 4.5 非目标（v1 明确不做）

- 车道 TAB 条 / 车道关闭 / 空闲车道自动退役
- 车道间消息转发、跨车道总结
- 移动端/多窗口

## 5. 测试

1. **协议**（web tests/protocol 既有族）：lane 全量字段进快照——agentRoot/mode/pendingPermission/live 读取与跨帧保留；无变化帧身份稳定。
2. **纯函数**：pickLaneRoute 四路钉（含 view-lane 优先于 open-lane、主车道持有优先一切）。
3. **App 级 jsdom**（multi-driver-lanes.test.tsx 扩）：
   - busy 时侧栏点击 → `resume{id,sid}`（sid 是 string）；server 车道帧 → 视图切车道 history；主车道内容不渲染
   - 车道视图 chip：工作空间/模型/护盾显示车道自己的值（agentRoot 轮询路径一并钉）
   - 车道视图提交/护盾/权限应答/确认卡切换全部带 sid；主车道从未收到
   - view-lane 二次点击零 op；view-main 回正零 op
   - **12-19 主车道跟随钉全部原样保留**（侧栏主车道切换/chip 跟随/pet 隔离——不重演的证据）
4. **引擎/server**：answerPermission、agentRootSwitch 的 sid 路由单测（未知 sid 拒、正确车道落点）。
5. **回归**：老 server busy 拒绝钉字节不变。

## 6. 风险与对策

- **chip bug 重演风险**（最高）：呈现在视图层根上车道化（4.3.1）——下游无一例外从 view 出；12-19 的全部钉保留为新架构的子集证明。
- **车道资源累积**：进程内常驻，桌面单用户场景可接受；非目标里记了退役为后续。
- **轮询与车道视图打架**：轮询读视图源后天然一致；测试钉之。
