# 审核 sidecar 跟随会话模型身份 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: executing-plans / subagent-driven。spec：
> `docs/superpowers/specs/2026-12-24-sidecar-follows-provider-design.md`（b89ffcdf）

**Goal:** sidecar 实例会话级化 + 所有模型身份落地点同步重建审核器（方向 A / 作用域 B / 方案一）。

## Global Constraints
- ADR-009 输入面零变化；settings 面恒进程级；禁用路径字节不变。
- 每任务：红测先行 → 绿 + tsc → 提交；引擎源码改后重建 dist 再跑 cli 测试。

### Task 1: sidecarFactory 选项面 + session.ts 构造自建
- Files: `packages/engine/src/driver/session-types.ts`（**加性**：保留 sidecar?，新增
  sidecarFactory?，同给工厂优先）、`packages/engine/src/driver/session.ts`（构造
  `sidecar: sidecarFactory?.(config) ?? sidecar`）、`packages/engine/src/driver/types.ts`
  （AgentDriverOptions 透传）、`packages/cli/src/index.ts`（772/866 两处生产面
  `sidecar: buildSidecar(boot.config)` → `sidecarFactory: buildSidecar`；66 处测试
  直注用法**零迁移**——加性设计的点）
- 红测：同 factory 构造两个 driver → 两实例互不相等（经 checks 计数隔离断言）；
  仅实例直注（测试形状）→ 原样使用不炸。

### Task 2: 重建缝四点 + rebuildSidecar helper
- Files: `packages/engine/src/driver/agent-driver.ts`（`rebuildSidecar(config)` 内部 helper：
  factory 成功→换 o.sidecar；抛错→保留+警告）、`packages/engine/src/driver/model-switch.ts`
  （applyProviderSwitch idle + settleParkedSwitches provider 落地 + applyModelSwitch finish）
- /model 缝的 config 来源（review 定案，零新缝）：`rebuildSidecar` 内部经既有
  `o.onProviderSwitch.resolve(modelLive.provider ?? 当前)` 取该家 landed config，
  合成 `{...res.config, model: modelLive.model ?? res.config.model}` 传入工厂。
  seam 缺席（modelOverride 测试桩）→ no-op（测试直注实例自担）。
- 红测：① provider 落地后工厂收到新 config（截获断言 provider/apiKeys）② /model 后
  unpinned 模型串=新值、pinned=钉死值 ③ 重建后熔断清零 ④ 抛错保留旧实例。

### Task 3: 车道 + pet 自建（去共享）
- Files: `packages/engine/src/driver/lane-manager.ts`（preset `sidecar: base.sidecar` →
  随 base 透传 factory，构造经 session.ts 自建）、`packages/cli/src/ui.ts`（pet 装配
  `sidecar: props.sidecar` → `sidecarFactory: props.sidecarFactory`；props 面同步）
- 红测：主车道熔断后车道实例 breakerOpen=false（互不串）；pet 自持实例。

### Task 4: 采纳重放缝 + 收口门
- agent-driver 构造尾（Bug2 同缝）：client 重建旁加 `rebuildSidecar(res.config)`。
- 红测：车道 open 带 provider_change 的会话 → 分类器落新端点。
- 收口：engine/providers/cli/web 全测 + `pnpm tsc` 全绿 → 提交 → 装机（desktop:build）
  → 实机验证（切 provider 后 auto 档工具调用审计跑新端点——boot log/notice 佐证）。

## Self-Review
- spec §3.2 四缝全覆盖（T2×3 + T4）；§3.1 选项面在 T1；车道/pet 在 T3；测试 §5 六钉分布各任务。
- 依赖序：T1→T2→T4；T3 依赖 T1，可与 T2 并行。
