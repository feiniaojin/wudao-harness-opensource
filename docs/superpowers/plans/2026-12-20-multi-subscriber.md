# A1 多订阅者实施计划

> REQUIRED SUB-SKILL: executing-plans（本弧小，内联执行）。

**Goal:** 同服务器多 SSE 客户端平权共存（不互踢）；权限卡先答先得端到端钉。

**Spec:** `docs/superpowers/specs/2026-12-20-multi-subscriber-design.md`（e31c6e38）

## Global Constraints
- WS 逃生阀单订阅原样；跨进程 lease 原样；web 客户端零改动。
- 单订阅者既有 SSE 测试字节不变（回归族）。
- 每任务：红测先行 → 绿 + tsc → 提交。

### Task 1: 订阅者集 + 每订阅者卫生（server）
- Files: `packages/server/src/index.ts`；tests: `packages/server/tests/multi-subscriber.test.ts`（新）
- Steps:
  - [ ] 红测：双 SSE 订阅同帧到达、互不顶掉（二订阅后一连仍活）；断一连只清一连；停滞只杀该订阅者；Last-Event-ID 各自补发；authedConnections 2→1→0
  - [ ] `sseRes` → `Set<ServerResponse>`；删 handleEventsGet 顶掉块（add/close-delete）；`sseWrite`/`sseBroadcast`/`sseBootstrap`/心跳/清扫遍历集合；`sseStallTicks` → 每订阅者 Map
  - [ ] 绿 + tsc + 既有 server 全测 → 提交 `feat(server): SSE 多订阅者——订阅者集替代单槽顶掉（A1）`

### Task 2: 先答先得钉 + 收口
- Steps:
  - [ ] 红测（server 级）：双订阅收同一 pendingPermission 帧；A 答后两连接下一帧均 pendingPermission:null；B 迟答回 false 零副作用
  - [ ] 全仓 `pnpm test` + 双客户端实机验证（浏览器标签 + app 同开不互踢）
  - [ ] 提交收口；装机（dist+sidecar 不涉 web——server 包重打进 sidecar 需 desktop:build）
