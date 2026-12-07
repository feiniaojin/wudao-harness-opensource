# Providers 加固 R1a（报告 93 §4.1 剩余缺口）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把报告 93 §4.1 加固清单的四个剩余缺口补齐——responses 适配器的 idle 看门狗、anthropic/responses 两适配器的 OOM 累积上限、模型 fallback 链抽成共享装饰器（三工厂共用）、429 Retry-After 尊重（retryAfterMs + 60s 上限）。

**Architecture:** 全部在 packages/providers 内。Phase A/B 已落地项（梯子接线、anthropic 看门狗、onRetry 透传、dispatcher 三路派发）不动。T1/T2 是把 openai-compatible.ts 的既有成熟机制对齐到另两个适配器；T3 是纯重构抽取（openai 工厂内联逻辑 → 装饰器，三工厂共享，anthropic/responses 新增 fallback 能力）；T4 在重试梯子内读响应头，向后兼容扩展。

**Tech Stack:** 既有栈。零新依赖。

## Global Constraints

- **前缀缓存字节稳定红线**：任何改动不得触碰请求序列化路径——Retry-After 只读响应头；OOM caps 只截断本地解析累积缓冲（响应侧）；fallback 只在失败路径生效。四项全部不进请求构造。
- **openai-compatible 既有行为零变**：T2/T3 对 openai-compatible.ts 是"导出既有常量/抽走内联逻辑"的纯重构，其请求/解析行为字节等价（既有 openai 测试套全绿即证）。
- **向后兼容**：`withRetry`/`withRetryStream` 的 options 扩展只加可选字段；`ProviderHttpError` 加 `retryAfterMs?: number` 可选字段，不破坏既有 instanceof/序列化。
- **fallback 语义保持**：sticky streak=2、`isModelFallbackEligible`/`isKeyClassFailure` 判据、冷启动归因（PROVIDER_SWITCH_COLD_ATTRIBUTION）——抽装饰器不改语义（93 §4.1-5 原文"语义（sticky streak=2）保持"）。
- **看门狗形态对齐 anthropic**：responses 的 idle 看门狗照 anthropic.ts 的 idleTimeoutMs 既有模式（每 chunk 重置、到时抛 StreamIdleError、走梯子），不自创第二种形态。
- **测试在 packages/providers/tests/**，scripted-fetch 模式沿用既有 provider 测试夹具；每任务 RED→GREEN；不弱化既有断言。
- git 一律 `git -C <worktree 绝对路径>`；禁止 `git add -A`；conventional commits。

---

### Task 1: responses 适配器 idle 看门狗

**Files:**
- Modify: `packages/providers/src/responses.ts`（流读取环内加 idle 看门狗，对齐 anthropic.ts 的 idleTimeoutMs 模式）
- Test: `packages/providers/tests/`（新 `responses-idle-watchdog.test.ts` 或并入既有 responses 测试文件——实施者按该目录现状择小）

**Interfaces:**
- Consumes: `StreamIdleError`（openai-compatible.ts 已导出，index.ts:22 已再导出）、anthropic.ts 的 idle 看门狗实现（idleTimeoutMs 选项、arm/clear/race 模式）。
- Produces: responses 流式路径在 `idleTimeoutMs`（默认与 anthropic 相同值）无 chunk 时抛 `StreamIdleError`，且该错误被梯子分类为可重试（anthropic 已有同款分类，照抄）。

**Steps:**
- [ ] 1. RED：scripted fetch 返回一个永不产 chunk 的流 body（挂起 reader），设小 idleTimeoutMs，断言 stream 抛 StreamIdleError 且按梯子语义可重试（或第二次 succeed 后整体成功——照 anthropic 看门狗测试的既有形状）。
- [ ] 2. GREEN：responses.ts 流读取环加 armIdle/clearIdle/race，逐字对齐 anthropic 模式。
- [ ] 3. providers 聚焦（responses 相关 + anthropic 看门狗测试回归）×2 绿 + `npx tsc --noEmit` → 提交 `feat(providers): idle watchdog for the responses stream (align anthropic)`。

---

### Task 2: anthropic/responses 两适配器 OOM 累积上限

**Files:**
- Modify: `packages/providers/src/openai-compatible.ts`（仅导出 `MAX_ACCUM_CHARS`、`capAccumulated`、`isCappedReasoning`——若已内部使用则加 export，逻辑零改）
- Modify: `packages/providers/src/anthropic.ts`、`packages/providers/src/responses.ts`（text/reasoning/tool-json 各累积点套用 capAccumulated）
- Test: `packages/providers/tests/`（两适配器各一组 cap 测试）

**Interfaces:**
- Consumes: openai-compatible.ts 的既有 cap 机制（MAX_ACCUM_CHARS×8 处使用的常量与 helper）。
- Produces: 两适配器累积缓冲超限时截断+标记（与 openai 行为一致：截断保尾/保头照既有实现，capped reasoning 的 finish 语义用 isCappedReasoning）。

**Steps:**
- [ ] 1. RED：scripted 超长 text/reasoning/tool-json 累积 → 断言缓冲被截到上限且流正常收尾（不 OOM、不抛）。
- [ ] 2. GREEN：导出+套用；openai-compatible.ts 除 export 关键字外零 diff。
- [ ] 3. providers 聚焦 ×2 + tsc → 提交 `feat(providers): OOM accumulation caps for anthropic/responses adapters`。

---

### Task 3: withModelFallback 装饰器抽取（三工厂共用）

**Files:**
- Modify: `packages/providers/src/openai-compatible.ts`（工厂内联的 fallback 逻辑 :120-164 附近抽出，工厂改调装饰器）
- Create: `packages/providers/src/model-fallback.ts`（`withModelFallback(client, config, options): ModelClient` 装饰器 + 判据复用 `isModelFallbackEligible`/`isKeyClassFailure`）
- Modify: `packages/providers/src/anthropic.ts`、`packages/providers/src/responses.ts`（工厂包装饰器——两适配器新增 fallback 能力）
- Modify: `packages/providers/src/index.ts`（导出 withModelFallback）
- Test: `packages/providers/tests/`（装饰器单测 + 三工厂接线 pin）

**Interfaces:**
- Produces: `withModelFallback(client: ModelClient, config: ProviderConfig, options: ProviderOptions): ModelClient`——sticky streak=2 语义与 openai 工厂现状逐字段等价；三工厂请求形状零变。

**Steps:**
- [ ] 1. RED：装饰器单测（eligible 失败→fallback 模型切换、sticky streak=2、非 eligible 失败→原样抛）+ anthropic/responses 接线 pin（构造后注入 scripted 失败序列，断言 fallback 发生）。
- [ ] 2. GREEN：抽取+接线；openai 既有 fallback 测试全绿（语义等价证明）。
- [ ] 3. providers 全套 ×2 + tsc → 提交 `refactor(providers): extract withModelFallback decorator, shared by three factories`。

---

### Task 4: 429 Retry-After 尊重

**Files:**
- Modify: `packages/providers/src/openai-compatible.ts`（`ProviderHttpError` 加 `retryAfterMs?: number`；`withRetry`/`withRetryStream` 梯子读错误的 retryAfterMs 覆盖指数退避；适配器抛 ProviderHttpError 处解析 `retry-after`/`retry-after-ms` 头，含 HTTP-date 形态；超 60s 上限按不可重试抛）
- Test: `packages/providers/tests/`（头解析矩阵：秒数/HTTP-date/缺失/超上限；梯子覆盖退避）

**Interfaces:**
- Produces: `ProviderHttpError.retryAfterMs?: number`；梯子 options 不新增必填项；`parseRetryAfterMs(headers): number | undefined` 导出供三适配器共用（anthropic/responses 抛错点同款解析）。

**Steps:**
- [ ] 1. RED：解析矩阵 + 梯子行为（retryAfterMs 存在时等待该值而非指数值；>60_000 → 抛不重试）测试先行。
- [ ] 2. GREEN：实现；三适配器抛 ProviderHttpError 点接 parseRetryAfterMs。
- [ ] 3. providers 全套 ×2 + tsc；然后全链 build 后 evals 109 回归（providers dist 消费方）→ 提交 `feat(providers): honor 429 Retry-After (retryAfterMs, 60s fail cap)`。

---

## 验收（controller）

- 四任务全绿 → scoped review（providers 全 diff）→ 全仓门（`pnpm -r build && pnpm -r --workspace-concurrency=1 test`）→ 合并 --no-ff。
- 顺序：T1 → T2 → T3 → T4（同一 worktree 串行，单实施者车道）。
