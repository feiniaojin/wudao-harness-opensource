# 活体系统 Plan 2：显化放大器 + 记忆整合（纯函数弧）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `packages/companion/` 内实现 M-Amplify（beam/gain/directive/feedback）与 M-Remember 的纯函数部分（context-features/recall-features/sleep-distill）——潜意识→思维→行动通路的映射与放大机制，全部纯函数、零依赖、确定性。

**Architecture:** 全部新代码在 `packages/companion/src/{amplifier,remember}/`，纯函数 + 显式状态/数据对象，输入输出都是数据（stores 与运行时接线属 Plan 3+；companion 保持零 npm/workspace 依赖）。消费 Plan 1 的 `SubconsciousQuantities`/`ContextTuple`/`canonicalContext`/`projectContext`/`createRng`。

**Tech Stack:** 同 Plan 1（TS 5.6 strict/ESM/NodeNext；vitest 2.1.8；零依赖）。

## Global Constraints（每个任务隐含遵守）

- 继承 Plan 1 全部红线：零 npm/workspace 依赖；确定性（无 Math.random/Date.now，时间只经参数，时区口径 **UTC** v1 并注释声明）；相对导入 `.js` 后缀；测试放 `tests/*.test.ts`；commit `feat(companion): 中文摘要`。
- **潜意识主权**：feedback 只产出事件描述符（供 runtime 转 MB 训练），绝不直接改电路状态。
- **无因拒绝**：beam 缺 contextRef 或 eventRefs → typed 拒绝（`NoCauseRejection`）。
- **缓存法则**：directive 是纯字符串格式化（轮尾注入的**内容**）；注入机制属 Plan 3。
- 文件头注释引用 M-Amplify（`docs/specs/2026-11-16-amplifier-design.md`）或 M-Remember（`docs/specs/2026-11-16-memory-integration-design.md`）。
- 常量集中在各模块顶部 `as const`（等效 wiring/literature.ts 的参数纪律）。

---

### Task 1: `remember/context-features.ts` — 纯上下文元组构建器

**Files:**
- Create: `packages/companion/src/remember/context-features.ts`
- Test: `packages/companion/tests/context-features.test.ts`

**Interfaces:**
- Consumes: `ContextTuple`（`../circuits/wiring/index.js`）
- Produces:
  - `type HourBand = "morning" | "afternoon" | "evening" | "night"`
  - `type DaysSinceBucket = "d0" | "d3" | "d7" | "d30" | "older" | "none"`
  - `buildContextTuple(input: { workspace: string; domain: string; actionClass: string; outcomeBand: string; nowMs: number; lastEventMs?: number; recalledMemoryTag?: string; workingHook?: string }): ContextTuple`
  - 时间特征全部从 nowMs/lastEventMs 以 **UTC** 推导（dayOfWeek=UTC 周几 0-6；hourBand：UTC [5,11)早/[11,17)午/[17,23)晚/其余夜；daysSinceBucket：无 lastEventMs→"none"，<3d→"d0"，<7d→"d3"，<30d→"d7"，<90d→"d30"，否则 "older"）。

- [ ] **Step 1: 写失败测试**（表驱动：固定 epoch 值断言每个桶；dayOfWeek 用 2026-11-19T04:00:00Z（周四=4）与 2026-11-19T18:30:00Z（evening）等 ≥6 个用例；lastEventMs 各桶界值 2.9d/6.9d/29d/89d/90d；无 lastEventMs→none；recalledMemoryTag/workingHook 透传；确定性：同输入两次调用 deep-equal）

```ts
// Plan2 T1 — 上下文元组纯构建器：UTC 时间特征、桶界、透传、确定性。
import { describe, expect, it } from "vitest";
import { buildContextTuple } from "../src/remember/context-features.js";
import { canonicalContext } from "../src/circuits/wiring/index.js";

const D = 86400_000;
const THU_EVENING = Date.UTC(2026, 10, 19, 18, 30); // 周四 18:30 UTC → evening, dow=4

describe("buildContextTuple (UTC v1)", () => {
  it("时间特征：UTC 周几+时段（表驱动）", () => {
    const cases: Array<[number, number, string]> = [
      [Date.UTC(2026, 10, 19, 4, 0), 4, "night"],
      [Date.UTC(2026, 10, 19, 6, 0), 4, "morning"],
      [Date.UTC(2026, 10, 19, 12, 0), 4, "afternoon"],
      [THU_EVENING, 4, "evening"],
      [Date.UTC(2026, 10, 22, 12, 0), 0, "afternoon"], // 周日
    ];
    for (const [nowMs, dow, band] of cases) {
      const t = buildContextTuple({ workspace: "w", domain: "d", actionClass: "a", outcomeBand: "ok", nowMs });
      expect(t.dayOfWeek, String(nowMs)).toBe(dow);
      expect(t.hourBand, String(nowMs)).toBe(band);
    }
  });
  it("daysSinceBucket 桶界（表驱动，边界含头不含尾）", () => {
    const base = { workspace: "w", domain: "d", actionClass: "a", outcomeBand: "ok", nowMs: THU_EVENING };
    const cases: Array<[number | undefined, string]> = [
      [undefined, "none"],
      [THU_EVENING - 2.9 * D, "d0"],
      [THU_EVENING - 3 * D, "d3"],
      [THU_EVENING - 6.9 * D, "d3"],
      [THU_EVENING - 7 * D, "d7"],
      [THU_EVENING - 29 * D, "d7"],
      [THU_EVENING - 30 * D, "d30"],
      [THU_EVENING - 89 * D, "d30"],
      [THU_EVENING - 90 * D, "older"],
    ];
    for (const [ev, bucket] of cases) {
      const t = buildContextTuple(ev === undefined ? { ...base } : { ...base, lastEventMs: ev });
      expect(t.daysSinceBucket, String(ev)).toBe(bucket);
    }
  });
  it("召回/钩子透传；确定性重放字节相等", () => {
    const input = { workspace: "w", domain: "d", actionClass: "a", outcomeBand: "ok", nowMs: THU_EVENING, recalledMemoryTag: "demo-friday", workingHook: "mission-x" };
    const a = buildContextTuple(input);
    expect(a.recalledMemoryTag).toBe("demo-friday");
    expect(a.workingHook).toBe("mission-x");
    expect(canonicalContext(a)).toBe(canonicalContext(buildContextTuple({ ...input })));
  });
});
```

- [ ] **Step 2: 跑测试确认失败**（模块不存在）
- [ ] **Step 3: 实现**（纯函数：UTC 除法取整；`new Date(nowMs)` 只作 epoch→UTC 字段读取是确定性的，允许；或纯算术自实现——二选一，注释声明 UTC 口径）
- [ ] **Step 4: 跑测试确认通过**；**Step 5: Commit** `feat(companion): 上下文元组纯构建器——UTC 时间特征+距事件桶（M-Remember Plan2 T1）`

---

### Task 2: `remember/recall-features.ts` — 确定性召回特征

**Files:**
- Create: `packages/companion/src/remember/recall-features.ts`
- Test: `packages/companion/tests/recall-features.test.ts`

**Interfaces:**
- Produces:
  - `interface MemoryRow { readonly id: string; readonly kind: "fact" | "preference" | "lesson" | "skill"; readonly text: string; readonly tags: readonly string[] }`
  - `interface PreferenceRule { readonly id: string; readonly topic: string; readonly multiplier: number }`（来自 M-Memory preference 行的投影，runtime 供给）
  - `recallTopTags(rows: readonly MemoryRow[], contextKeywords: readonly string[], k: number): string[]`（tag 词面交集计分 + tags 字典序平决，取前 k，去重；纯函数）
  - `attenuateSalience(salience: number, preferences: readonly PreferenceRule[], topic: string): number`（`salience × Π(multiplier of matching topic)`，钳 [0,1]；无匹配原样返回）

- [ ] **Step 1: 失败测试**：
  - recallTopTags：构造 4 行不同 tags（含一行双 tag 命中）+ contextKeywords ["go","refactor"] → 命中多者前、平分按字典序、k=2 截断、结果确定（重放相等）；空行集→[]。
  - attenuateSalience：无偏好→原值；单匹配 ×0.4；双匹配连乘；不相关 topic 原值；结果钳 [0,1]（0.9×0.4×0.4=0.144；1×0=0）。
- [ ] **Step 2-4: 红→实现→绿**（实现：计分 Map + 排序 key `[score desc, tag asc]`；纯算术无 Date/Random）
- [ ] **Step 5: Commit** `feat(companion): 召回特征+偏好音量衰减——确定性 tag 匹配（M-Remember Plan2 T2）`

---

### Task 3: `amplifier/beam.ts` — 注意力束组装（含无因拒绝）

**Files:**
- Create: `packages/companion/src/amplifier/beam.ts`
- Test: `packages/companion/tests/beam.test.ts`

**Interfaces:**
- Consumes: `SubconsciousQuantities`（`../circuits/decoder.js`）、`ContextTuple`/`canonicalContext`、`attenuateSalience`/`PreferenceRule`（T2）
- Produces:
  - `type BeamSource = "drive" | "mood" | "pressure" | "wish" | "memory" | "wander"`
  - `interface AttentionBeam { readonly source: BeamSource; readonly topic: string; readonly salience: number; readonly contextRef: string; readonly eventRefs: readonly string[]; readonly memoryRefs: readonly string[]; readonly budgetAskPermil: number; readonly preFocus: readonly string[] }`
  - `class NoCauseRejection extends Error`（构造参数 `{ missing: Array<"contextRef" | "eventRefs" | "topic"> }`）
  - `assembleBeam(input: { source: BeamSource; topic: string; rawSalience: number; tuple: ContextTuple; eventRefs: readonly string[]; memoryRefs?: readonly string[]; preferences: readonly PreferenceRule[]; preFocus: readonly string[] }): AttentionBeam`——`salience = attenuateSalience(clamp01(rawSalience))`；`contextRef = canonicalContext(tuple)`；`budgetAskPermil = Math.round(1000 × salience²)`（幂律双档的下档基）；**缺 topic/contextRef（空串）/eventRefs（空数组）→ throw NoCauseRejection**（typed，message 列缺失项）
- 测试要点：无因拒绝三情形（空 topic/空 eventRefs/…）各自抛出且 missing 正确；正常组装字段齐全（含 memoryRefs 默认 []）；偏好衰减接入断言（带偏好 vs 不带）；budgetAskPermil 幂律（0.5→250，1→1000，0→0）；确定性重放 deep-equal。

- [ ] **Step 1-5: 红→实现→绿→Commit** `feat(companion): 注意力束组装——三引用无因拒绝+偏好衰减+幂律预算请求（M-Amplify Plan2 T3）`

---

### Task 4: `amplifier/gain.ts` — 增益定档

**Files:**
- Create: `packages/companion/src/amplifier/gain.ts`
- Test: `packages/companion/tests/gain.test.ts`

**Interfaces:**
- Produces:
  - `type ActionTier = 0 | 1 | 2 | 3 | 4`（0 静默/1 自续/2 表达/3 提案/4 直行）
  - `GAIN_PARAMS = { t1: 0.25, t2: 0.5, t3: 0.75, t4: 0.9 } as const`
  - `gainTier(salience: number): ActionTier`（<0.25→0；<0.5→1；<0.75→2；<0.9→3；≥0.9→4）
  - `budgetForTier(tier: ActionTier, salience: number): number`（permil：tier0→0；其余 `Math.round(200 + 800 × salience)` 上取整到 50）
- 测试要点：表驱动全桶+边界值（0.24/0.25/0.49/0.5/0.74/0.75/0.89/0.9/1.0）；**单调性**（salience 升 tier 不降）；tier0 零预算；档位是政策不是模型自决的注释存在性（grep 断言头注释含「档位由确定性政策定」）。

- [ ] **Step 1-5: 红→实现→绿→Commit** `feat(companion): 增益定档——salience→行动档/预算（表驱动单调，M-Amplify Plan2 T4）`

---

### Task 5: `amplifier/directive.ts` — 显化指令（canonical 字节）

**Files:**
- Create: `packages/companion/src/amplifier/directive.ts`
- Test: `packages/companion/tests/directive.test.ts`

**Interfaces:**
- Consumes: `AttentionBeam`（T3）
- Produces: `formatDirective(beam: AttentionBeam): string` —— 精确模板：

```
[脉搏·显化] 你心里有个念头在长大：
- 念头：{source}:{topic}
- 强度：{salience 两位小数}（档位由确定性政策定，模型不自决）
- 证据：ctx={contextRef}；events={eventRefs 逗号连接}；memories={memoryRefs 逗号连接或"-"}
- 预聚焦：{preFocus 分号连接}
请显化为：① 这念头到底是什么 ② 值不值得行动 ③ 若值得给行动提案。
产出三选一：沉淀（silent）/ 说出（speak）/ 申报（arm）。工具面=只读族+schedule_wakeup。
```

- 测试要点：快照断言（构造固定 beam → 整串精确相等，含空 memoryRefs→"-"、多 eventRefs 逗号序）；**纯函数**（同 beam 两次调用 `===`）；前缀 `[脉搏·显化]` 存在；不含行为档词汇（断言输出不含「马拉松/疲惫带」）。
- [ ] **Step 1-5: 红→实现→绿→Commit** `feat(companion): 显化指令格式化——canonical 字节模板（M-Amplify Plan2 T5）`

---

### Task 6: `amplifier/feedback.ts` — 回流调教（话题个体化）

**Files:**
- Create: `packages/companion/src/amplifier/feedback.ts`
- Test: `packages/companion/tests/feedback.test.ts`

**Interfaces:**
- Produces:
  - `type FeedbackKind = "adopted" | "ignored" | "vindicated" | "reality-check"`
  - `interface FeedbackEvent { readonly kind: FeedbackKind; readonly topic: string; readonly contextTag: string; readonly atMs: number }`
  - `interface FeedbackState { readonly topicThresholds: Readonly<Record<string, number>> }`（缺省 1.0）
  - `FEEDBACK_PARAMS = { adoptedFactor: 0.8, ignoredFactor: 1.25, vindicatedFactor: 1.5, floor: 0.5, cap: 3 } as const`
  - `applyFeedback(state: FeedbackState, event: FeedbackEvent): { state: FeedbackState; circuitIncentive?: { sign: -1 | 1; strength: number; contextTag: string } }`
    - adopted：阈值 ×0.8（下钳 0.5）+ 产出 `circuitIncentive { sign: 1, strength: 1, contextTag }`（陪伴驱动奖励相的事件描述符——runtime 转 mbTrain，本模块不碰电路）
    - ignored：阈值 ×1.25（上钳 3），无 incentive
    - vindicated（被打脸）：阈值 ×1.5（上钳 3）+ `circuitIncentive { sign: -1, strength: 1 }`
    - reality-check：阈值不变 + 无 incentive（衰减/增强由 runtime 依据证据有无另发 adopted/vindicated）
- 测试要点：四类各自系数与钳位（0.5×0.8=0.4→钳 0.5；2.5×1.25=3.125→钳 3）；**话题个体化**（topic A 调整，topic B 与全局缺省不动）；不可变（原 state 不变）；adopted/vindicated 的 incentive 字段；确定性。
- [ ] **Step 1-5: 红→实现→绿→Commit** `feat(companion): 回流调教——话题个体化阈值+电路事件描述符（潜意识主权：只出描述符，M-Amplify Plan2 T6）`

---

### Task 7: `remember/sleep-distill.ts` — 睡眠整理（宠物日记蒸馏）

**Files:**
- Create: `packages/companion/src/remember/sleep-distill.ts`
- Test: `packages/companion/tests/sleep-distill.test.ts`

**Interfaces:**
- Produces:
  - `interface PulseThought { readonly id: string; readonly topic: string; readonly text: string; readonly createdAtMs: number; readonly adoptedCount: number; readonly ignoredCount: number; readonly vindicated: boolean }`
  - `DISTILL_PARAMS = { survivorCap: 50, importanceThreshold: 0.35 } as const`
  - `importanceOf(t: PulseThought): number`（基 0.5 + 0.3×min(adoptedCount,2) − 0.15×min(ignoredCount,2) − (vindicated ? 0.4 : 0)，钳 [0,1]——元认知打分：采纳↑忽略↓打脸↓↓）
  - `distillThoughts(thoughts: readonly PulseThought[], nowMs: number): { readonly survivors: readonly PulseThought[]; readonly journal: readonly { dayUtc: string; topic: string; merged: number; headline: string; importance: number }[]; readonly forgotten: readonly string[] }`
    - 同 topic 合并（保最新一条作 headline，merged=count）；合并后按 importance 降序、平分按 createdAtMs 降序；importance ≥ 0.35 的合并组进 journal（dayUtc=UTC YYYY-MM-DD）；其余进 forgotten；survivors = 合并后最新 survivorCap 条（按 createdAtMs）
- 测试要点：60 条同/异 topic 混合 → 合并组数正确、survivors ≤50、journal 行含 dayUtc/headline/merged、importance 表驱动（采纳 2 次=1.1→钳 1；打脸真→0.1 进 forgotten）、确定性重放 deep-equal、边界（空输入→全空）。
- [ ] **Step 1-5: 红→实现→绿→Commit** `feat(companion): 睡眠整理——同题合并+元认知重要度+日记蒸馏（M-Remember Plan2 T7）`

---

### Task 8: 公共面导出 + 全量绿

**Files:**
- Modify: `packages/companion/src/index.ts`
- Test: `packages/companion/tests/exports.test.ts`（扩展名单）

**Steps:**
- [ ] 扩展 exports 测试名单：`buildContextTuple, recallTopTags, attenuateSalience, assembleBeam, NoCauseRejection, gainTier, budgetForTier, formatDirective, applyFeedback, importanceOf, distillThoughts`（值导出；类型按需）。
- [ ] index.ts 增补导出（amplifier/remember 两目录）。
- [ ] 全量 `pnpm vitest run && pnpm build` 绿（预期 12 个测试文件）。
- [ ] Commit `feat(companion): Plan2 公共面——放大器+记忆整合导出收口（M-Amplify/M-Remember Plan2 T8）`

---

## Plan 2 完成定义

- 12 个测试文件全绿、构建绿、零依赖棘轮照跑（T8 扩展后）。
- 通路贯通（纯函数层）：quantities+记忆+驱动 → beam（无因拒绝）→ gain（档位/预算）→ directive（canonical 字节）→ feedback（调教回流）。
- 落盘 journal 的**持久化**（journal.jsonl 读写）与 directive 的**注入**均属 Plan 3 运行时——本计划不建任何 store。
