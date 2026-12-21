# 运行中切换会话（多任务并行）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 主车道 busy 时侧栏点击不再被拒——点开的会话在副车道展示并可继续对话，主任务后台照跑；车道视图的 composer/chips 全部按 sid 寻址。

**Architecture:** 见 spec `docs/superpowers/specs/2026-12-20-session-switch-during-run-design.md`。四路路由（view-main/view-lane/open-lane/main-switch）+ 车道快照全量直通（客户端合并函数扩展）+ composer/轮询视图化。12-19 的主车道跟随与 pet 隔离钉**全部保留**。

**Tech Stack:** pnpm monorepo TS/ESM strict；vitest（协议纯函数 + jsdom App 级）。

## Global Constraints

- 所有 composer 设置=会话级（12-19 裁定）：车道视图的模型/强度/护盾/工作空间只作用于该车道。
- 老 server（无 lanes 字段）路径字节不变——现行 busy 拒绝钉保留。
- 上下文根进程级不变（P0-3/P0-4）：`contextRootSet`/`panelRootSet` 永不带 sid。
- 每任务收口：定向测试绿 + `npx tsc --noEmit` 零红才提交。
- 引擎源码改动后跑 cli/web 测试前先重建对应 dist（跨包 dist 陈旧假红纪律）。

---

### Task 1: 车道快照全量直通（协议层）

**Files:**
- Modify: `packages/engine/src/protocol/core.ts`（LaneStatusWire 放宽 + LaneSnapshot 扩字段）
- Modify: `packages/engine/src/protocol/wire.ts`（mergeLaneStatuses/applyLaneHistory 携带新字段 + 值签名）
- Test: `packages/web/tests/protocol.test.ts` 或车道协议族既有文件（快照读取/身份稳定钉）

**Interfaces（后续任务依赖）:**
- `LaneSnapshot` 新增：`agentRoot?: string`、`mode?: string`、`pendingPermission?: DriverStatus["pendingPermission"]`、`live?: DriverStatus["live"]`（全部 optional，老 server/老 server 帧缺席=undefined）
- `LaneStatusWire` 新增同名字段（wire 已在传，类型补录）

**Steps:**
- [ ] 写红测：state 帧 lanes 带 agentRoot/mode/pendingPermission/live → 快照 lanes[sid] 可读；同值重推身份稳定；值变（agentRoot 换串/live.answer 追字）身份换。
- [ ] 跑红。扩 LaneStatusWire/LaneSnapshot 类型。
- [ ] mergeLaneStatuses：读 w.agentRoot/w.mode/w.pendingPermission/w.live；重建条件加四字段的值比较（agentRoot/mode 串等；pendingPermission 用 toolName+summary 签名；live 用 reasoning+answer+busyTools.length 签名）；applyLaneHistory 重建时随快照过桥（model 同款纪律，勿丢）。
- [ ] 跑绿 + tsc。提交 `feat(engine): 车道快照全量直通——agentRoot/mode/pendingPermission/live 进 LaneSnapshot（值签名身份稳定）`。

### Task 2: answerPermission/agentRootSwitch 的 sid

**Files:**
- Modify: `packages/engine/src/protocol/ops.ts`（两 op 形状加可选 sid）
- Modify: `packages/engine/src/transport/http-sse-client.ts` + `packages/engine/src/transport/client.ts`（WS 客户端同签名——搜 `agentRootSwitch(` 两处）
- Modify: `packages/server/src/index.ts`（agentRootSwitch case 若用 opts.driver 改走 lane.；answerPermission 已走 lane. 验证即可）
- Test: `packages/cli/tests/` 车道族或 server 路由既有测试扩

**Steps:**
- [ ] 写红测：`answerPermission(true, undefined, "session", sid)` / `agentRootSwitch(path, sid)` → 落对应车道 driver（mock lane driver 断言调用）；未知 sid 拒。
- [ ] 协议类型 + 两客户端方法签名（尾参 sid?: string，缺省不带字段）。
- [ ] server case 透传（核对两 case 都用 `lane.`）。跑绿 + tsc。提交 `feat(engine,server): answerPermission/agentRootSwitch 补 sid 车道寻址`。

### Task 3: 侧栏四路路由复活 + busy 门退役

**Files:**
- Modify: `packages/web/src/use-lane-view.ts`（pickLaneRoute 已有三 kind——确认四路语义注释更新）
- Modify: `packages/web/src/use-session-panels.ts`（onPickSession capable 分支重写四路）
- Test: `packages/web/tests/multi-driver-lanes.test.tsx`

**Steps:**
- [ ] 写红测（App 级）：主车道 busy + 点无人持有的会话 → `resume{id}` **带 sid**（string）；server 回执 ok + 车道状态/历史帧 → 视图切车道 history、主车道内容不渲染；已挂车道会话再点 → 零新 resume op 纯视图切换；主车道持有会话点 → view-main 零 op。**保留**：老 server busy 拒绝钉；idle 时 main-switch（resume 无 sid）钉。
- [ ] 实现：capable 分支删 busy 门；view-lane→setViewLane(route.laneId)；open-lane→client.resume(id, route.laneId)；idle 落穿→resume(id)。onNewChat busy 分支与 open-lane 判决合流（可共用 mintLaneId）。
- [ ] 跑绿 + tsc。提交 `feat(web): 侧栏四路路由复活——busy 门退役（只留老 server），运行中切换会话`。

### Task 4: 视图状态源 + composer/轮询 sid 化

**Files:**
- Modify: `packages/web/src/use-lane-view.ts`（view 扩为视图状态源：viewingMain?status:lanes[sid] 同构形状）
- Modify: `packages/web/src/use-workspace-roots.ts`（chip 轮询读视图源 agentRoot；确认卡 onAgentRootSwitch 带 view.sid）
- Modify: `packages/web/src/use-session-panels.ts` 或 composer 族（submit/interrupt/setMode/answerPermission 接 view.sid——搜调用点接缝）
- Test: `packages/web/tests/multi-driver-lanes.test.tsx` + chip 族测试

**Steps:**
- [ ] 写红测：车道视图下——工作空间 chip 显示车道 agentRoot（含轮询路径）；模型 chip 车道 model（既有 0.5.11 钉保留）；提交/护盾/权限应答/确认卡 op 全带该 sid；主车道从未收到。12-19 主车道跟随钉全绿。
- [ ] 实现 view 源与各接缝。轮询 tick：`viewingMain ? snap.status?.agentRoot : snap.lanes[sid]?.agentRoot`，回落占位镜像。
- [ ] 跑绿 + tsc。提交 `feat(web): 车道视图全量会话面——chips/提交/护盾/权限/确认卡按视图 sid 寻址，轮询车道化`。

### Task 5: 收口门 + 实机验证

**Steps:**
- [ ] `pnpm build`（全量）→ web 包全测 + engine 全测 + cli 定向（车道族/agentRootSwitch 族）。
- [ ] web dist 替换进 /Applications app，Chrome E2E 实机验证：busy 中点侧栏→车道视图 chip 跟随车道根/模型；主车道照跑（◐ 徽标）；切回主车道视图流还在。
- [ ] 提交收口 `chore: 运行中切换会话弧收口——实机验证记录`。

## Self-Review

- 覆盖：spec §4.1（T3）、§4.2（T1/T2）、§4.3（T4）、§4.4（T3/T5 老server钉保留）、§5 测试（各任务内嵌）。
- 类型一致：LaneSnapshot 新字段名与 Task 4 view 源读取一致（agentRoot/mode/pendingPermission/live）。
- 顺序依赖：T1→T4（view 源读 LaneSnapshot 新字段）；T2→T4（确认卡带 sid）；T3 独立可先行。
