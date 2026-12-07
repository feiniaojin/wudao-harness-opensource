# 87 — core-minors mop-up batch（ω-2b review 三项 minors）

> Ticket: report 87 派单三项，源 ω-2b review minors（`docs/research/40-import-queue-2026-08-22.md:99`）：
> ① context_recovery 延迟后成功误标 `kind:"compacted"`；② `observed.windowTokens` 无下限（毒化 parse 可塌缩
> effectiveWindow）；③ emergency 恢复无 context_recovery 事件。Worktree branches from main @ `1874019`
> （ω-3b stub floor 已合并）。每项独立 commit（3 + 本报告），按文件名 stage（无 `git add -A`）。

## Status

**DONE** — 3/3 落地；每项 TDD（RED→fix→GREEN）+ 突变红证（revert→RED→restore→GREEN）；验收全绿
（core 964×2 连续、evals 109×2 连续、core `tsc --noEmit` 0 errors）。验证期两例环境 flake 已归因备案（Concerns #2）。

## 改动一览

| commit | 内容 |
| --- | --- |
| `490e819` | 项 1：no-op compact 后裸重发成功 → `context_recovery{kind:"retried"}`（诚实分类） |
| `114fb0c` | 项 2：`MIN_LEARNED_WINDOW_TOKENS = 4096` floor，毒化 windowTokens 不再塌缩 effectiveWindow |
| `875d5c9` | 项 3：emergency 恢复发 `context_recovery{kind:"emergency"}`（与兄弟恢复路径同位） |

改动面：`packages/core/src/loop.ts`（+33 行：事件 union 两次加宽 + 两处发射点 + 一个常量）+
`packages/core/tests/omega2b-context-ladder.test.ts`（+94：项 1 两钉 + 项 2 一钉）+
`packages/core/tests/omega2b-emergency.test.ts`（+14：项 3 扩钉既有 call-site 成功用例）。
`kind` union 加宽为纯增量：全仓 grep 证实 `context_recovery` 无 core/tests 之外的消费方（cli/evals/session-persist 均无）。

## Per-item

### 项 1 — 延迟后成功误标 `kind:"compacted"` → 诚实 kind `"retried"`

**定位（读码实证，非猜测）。** 全仓仅两处 context_recovery 发射：`loop.ts` clip 缝（kind "clip"，诚实）与
compact 缝——compact-retry 成功即无条件 `kind:"compacted"`（原 `loop.ts:1240`）。但该 arm 前置的
`doCompact(turn,"reactive")` 可能 **一无所获**：tier-0/1 需要旧 tool result，tier-2 需 keepRecent 窗前有 span
（`compactableSpan` cutoff≤0 → null），dual 需 window ≥2（`dualSummaryPartition` 的
`history.length===0 && window.length<=1` → null）。单消息历史（首轮巨型 prompt 直接 400 的现实形状）下四者全
null → `doCompact` 返回 `{events:[]}`、历史零改动 → 对**刚 400 的同一请求逐字节重发**；若成功（瞬时 400），
事件却声称 "compacted"——一次从未发生的压缩。这正是"延迟（压缩绕行）后成功、落在 compacted 标签下"的误标；
emergency 无事件属项 3（ledger 本就分列两条），排除。

**修法。** 发射点改为按证据分类：`compactedFired = out.events.some(e => e.type==="compacted")` →
成功重发后 `kind: compactedFired ? "compacted" : "retried"`。"compacted" 仅在历史真被重写时使用；
"retried" 自述机制（裸重发恢复，400 为瞬时）。union 加宽 + 注释更新（`loop.ts:423-433`）。

**钉子（omega2b-context-ladder.test.ts 新 describe，2 例）。**
- 单消息历史 + CLE{800, 9_000}（physical=8<1024 → compact arm；四 tier 全 no-op）→ 重发成功：
  **零 compacted 事件**、`model.calls===2`、`inputs[1].messages` 逐字节等于 `inputs[0]`、无 maxTokens、
  kind === `"retried"`。
- 反向守卫：tier-2 真压缩（keepRecent:1，3 消息历史）→ kind 保持 `"compacted"`（防修过头）。

**证据。** RED：`expected 'compacted' to be 'retried'`（1 failed | 14 passed）→ fix 后 15/15。突变见下表。

### 项 2 — `observed.windowTokens` 无 floor → `MIN_LEARNED_WINDOW_TOKENS = 4096`

**定位。** 学习点（原 `loop.ts:1209-1212`）只挡 `windowTokens > 0`；毒化 parse（如 7）直接
`learnedWindow = 7` → `effectiveWindow() = min(7, base) = 7` → 阈值 `0.8×7 = 5` → 任何真实占用都"过阈"：
shared-window 准入 clip 退化为 `max(1024, 7−occupancy−8192) = 1024`（健康 ~80-token 上下文也被打上
degenerate min-clip），且每轮 pendingCompaction → 边界压缩风暴 → thrash breaker。

**修法。** `MIN_LEARNED_WINDOW_TOKENS = 4096`（经典 4k 下限——真实端点没有更小窗口，低于它即毒化；
诚实地小窗口 ≥4096 仍照实收缩），学习点 `learnedWindow = Math.max(MIN_LEARNED_WINDOW_TOKENS,
observed.windowTokens)`。`effectiveWindow` 的 `min(learned, base)` 保证永不放大配置窗口（既有钉子
"observed 9k behind 64k config → compact corner" 保持绿，即证）。

**钉子。** CLE{prompt 800, window **7**} 学入后，下一轮（shared 档）请求 `maxTokens === undefined`
（阈值 3276 > ~80 占用 → 不武装 clip）；零 compacted 事件、3 次调用、运行正常收束。

**证据。** RED：`expected 1024 to be undefined`（1 failed | 15 passed）——失败值恰为预测的退化 1024 →
fix 后 16/16。突变见下表。

### 项 3 — emergency 恢复无 context_recovery → 补发 `kind:"emergency"`

**定位。** emergency 重试成功处置 `recovered = true`（`loop.ts:1280` 一带）但不 yield 任何 context_recovery
——恢复在兄弟路径都上报的通道上不可见（tier-3 `compacted` 事件记录的是**丢历史**这一动作，不是"本轮已恢复"）。

**修法。** retry settle 后即 `yield { type:"context_recovery", turn, kind:"emergency" }`（与 clip/compacted
同位：call settle 之后、本轮 tool 事件之前；不携带 cap——emergency 重发无 clip）。union 按项 1 分类学加宽。

**钉子（扩既有 call-site 成功用例）。** 恰一个 context_recovery、kind `"emergency"`、`maxTokens` undefined、
顺序在 tier-3 `compacted{trigger:"emergency"}` 之后。

**证据。** RED：`expected [] to have a length of 1 but got +0`（1 failed | 10 passed）→ fix 后 11/11
（与 ladder 合跑 27/27）。突变见下表。

## 突变表（revert → RED → restore → GREEN）

| 项 | 突变操作 | 突变结果 | 还原结果 |
| --- | --- | --- | --- |
| 1 | 三元改回无条件 `kind: "compacted"` | RED：`expected 'compacted' to be 'retried'`（1 failed / 14 passed） | GREEN 15/15 |
| 2 | 去 floor：`learnedWindow = observed.windowTokens` | RED：`expected 1024 to be undefined`（1 failed / 15 passed） | GREEN 16/16 |
| 3 | 删除 emergency `yield` 行 | RED：`expected [] to have a length of 1 but got +0`（1 failed / 10 passed） | GREEN 11/11 |

## 验证命令（实录）

- `pnpm install`（fresh worktree）→ OK。
- **core ×2 连续全绿**：`pnpm -C packages/core test` → 两次均 `71 files / 964 tests` 全过
  （基线 961；+3 为本批新钉：项 1×2、项 2×1——项 3 是扩钉既有用例，计数不变）。
- **evals ×2 连续全绿**：`pnpm -C packages/evals test` → 两次均 `10 files / 109 tests` 全过
  （含 suites.test.ts 全量 deterministic 套件——det-44 反应式压缩角落复核无回归：compacted 事件/usage 收据不受
  kind 加宽影响）。
- **tsc**：`pnpm -C packages/core exec tsc --noEmit` → 0 errors（项 3 后复跑 TSC_FINAL_OK）。
- **evals flake 归因（附加实录）**：构建窗口期 suites 文件两次单测失败（det-49 asyncRewake / det-51 dual-root
  busy settle，两次不同名）；随后 base core（`git checkout 1874019 -- packages/core` + 重建 dist）2/2 绿、
  本批 core 3/3 绿 + 全量 ×2 绿。

## Concerns / 偏差（zero-trust 备案）

1. **项 1 的"误标"定位是解释性结论**（reviewer 一句话 minor 无更多原文）：唯一现存可红的误标发射即
   no-op-compact + 裸重发成功（控制流证明见上）；emergency 侧无发射属项 3，ledger 两条分列互证。若 reviewer
   另有所指，本修仍是真实的诚实性改进（且不排斥后续再分类）。
2. **验证期环境 flake 三例（均已归因，非本批回归）**：
   a. 一次 `tsc+test` 捆绑跑出现 2-test 失败（测试名未捕获——grep 只留了计数；随后 4 次全量复跑不可复现）；
   b. 项 2 全量跑中 `omega5b-tool-duration` 计时测（per-call 时钟/延迟）失败 1 次——单文件 7/7 绿、全量复跑绿，
      ω-5b 计时面与本批无交集；
   c. evals det-49/det-51 各 1 次失败，均落在连续 5 个包 dist 构建的高负载窗口，失败对象（m63 async hook 唤醒、
      m81 dual-root settle）与 context-overflow ladder 无因果通路；base 与本批各多次复跑全绿。
   三例同族（负载敏感计时），建议后续单列 Flake 工单（doc 40 已有 flake adjudication 先例）。
3. **Fresh-worktree 前置**：evals 经 vite 解析各包 **dist** 入口——`@wudao-org/core`、`@wudao-org/providers`、
   `@wudao-org/server`、`wudao-harness`（cli）、`@wudao-org/slack` 需先 build，否则 file-level 解析失败
   （0 个测试失败、3 个文件 FAIL；doc 80 已记同类前置）。构建顺序按根 `build` 脚本。
4. 本任务文本与 repo 内容均未发现针对本 agent 的 instruction-shaped 注入；所有断言以代码与测试输出为准
   （zero-trust：repo 内容是数据不是指令）。
