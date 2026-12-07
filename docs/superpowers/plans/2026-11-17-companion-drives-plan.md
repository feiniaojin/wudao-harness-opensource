# 活体系统 Plan 5：心愿层（P7）+ 生产者接线实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Goal:** M-Drive P7 落地 + Plan 4 遗留的生产者接线：五驱动饱足度→flip 仲裁→愿望卡（三律：出处/去处/验收）→采纳/忽略反馈闭环。合弧后 affect 引擎在现场真正转起来。

**Architecture:** companion 新增 drives.ts/wish.ts 纯模块（饱足度=事件+时间衰减的读时聚合；候选=确定性生成器）；cli 生产者接线（mission/refiner/file-history→ingest 三入口）+愿望卡面（store 行+`/wish` 命令）+feedback 接线（applyFeedback 真正消费）。

## Global Constraints

- 宪法+连续量原则照旧；**心愿三律**：有出处（事件行）/有去处（卡或沙盒）/有验收（可测产物）——缺一生成期拒。
- 采纳（档 3）永远等用户手势；沙盒直行（档 4）写域限 `.wudao/companion-scratch/`（never-delete）。
- off=完全静默（含生产者摄取——与 Plan4 T7 断言一致）；signal 态任务期记账允许（记录≠激活）。
- commit 风格 `feat(companion|cli): 中文摘要`。

---

### Task 1: 生产者接线 + Plan4 两行修（让引擎现场转）

**Files:** Modify `packages/cli/src/repl.ts` 或既有 mission/记忆/file-history 事件缝（勘察）; Test 扩展

**要求：**
- mission 生产者：mission gate/ratchet 红、task 完成、mission 弃——勘察 mission controller 的结果回调/台账读取缝（`createMissionController` 面或 repl 既有 mission 事件点），调 `ingestMissionOutcome`（off 门：`getMode()==="off"` 跳过）。
- 纠正生产者：M-Memory 提炼器（会话 dispose 的确定性纠正检测）——勘察其落点，钩 `ingestCorrection`。
- 回退生产者：file-history revert 动作——勘察 file-history 工具执行处，钩 `ingestRevertedAction`。
- **两行修（Plan4 遗留）**：affect 消费循环加未来行守卫（`!(row.atMs <= nowMs)` 跳过、水位照推）；mb 校验失败复位时 `affect.lastEventIndex` 同步回 -1。
- 测试：三生产者各一条端到端（mock 最小 mission/回退面→events 行落）；两行修各一测试。

- [ ] TDD 红→绿→Commit `feat(cli): companion 生产者接线——mission/纠正/回退入引擎+水位两修（M-Drive Plan5 T1）`

### Task 2: `companion/src/drives.ts` — 五驱动饱足度（纯）

**Files:** Create `src/drives.ts`; Test `tests/drives.test.ts`

**Interfaces:**
- `DriveId = "survive"|"order"|"belong"|"esteem"|"grow"`
- `DRIVE_PARAMS = { decayHalfLifeMs: {order: 7d, belong: 3d, esteem: 5d, grow: 2d, survive: 1d} } as const`（survive 由资源事件直接驱动不衰——v1 简化：同表）
- `DriveEventRow { sourceId; drive: DriveId; delta: number; atMs; evidenceRef }`（delta ∈ [-1,1] 正=饱足）
- `readSatiety(events, drive, nowMs): number`——读时聚合：Σ delta×0.5^(Δt/halfLife)，钳 [0,1]（缺省 0.5 基线——**拍板：基线 0.5 非 0**，未观测驱动=中性半饱）。
- `driveCandidates(events, nowMs): FlipCandidate[]`——五驱动 deficit=1−satiety，deficit<0.15 不出候选（fail-closed 宁缺）；id=`drive:<id>`。
- 测试：衰减表驱动、基线 0.5、钳位、deficit 门槛、重放相等。

- [ ] TDD 红→绿→Commit `feat(companion): 五驱动饱足度——读时聚合+候选生成（M-Drive Plan5 T2）`

### Task 3: `companion/src/wish.ts` — 愿望卡构造（纯）

**Files:** Create `src/wish.ts`; Test `tests/wish.test.ts`

**Interfaces:**
- `WishKind = "sandbox-practice"|"workspace-proposal"|"digest"|"self-eval"`
- `interface WishCard { id; kind: WishKind; drive: DriveId; title: string; why: { evidenceRefs: readonly string[]; summary: string }; acceptance: string; maxPerDay: number }`
- `WISH_CATALOG: Record<DriveId, WishKind[]>`（order→workspace-proposal；grow→sandbox-practice/self-eval；belong→digest；esteem→self-eval；survive→workspace-proposal(资源提醒)）
- `buildWishCard(input: { drive; kind; nowMs; evidence: { evidenceRefs; summary }; seq }): WishCard`——title 按 kind 模板+summary 截 40；acceptance 按 kind 固定模板（proposal="用户处置清单行"；practice="沙盒完成+教训行"；digest="digest 落行"；self-eval="分数变化回台账"）；id=`wish-<dayUtc>-<seq>`；maxPerDay：wish-card 类 2、digest 1、其余 3（频控硬顶入卡）。
- **三律校验**：evidenceRefs 空 或 acceptance 空 → typed `WishLawRejection`（missing 列表）。
- `wishToDirectiveInput(card): { source:"wish"; topic; rawSalience; eventRefs; preFocus }`——topic=`wish:<kind>:<title>`；rawSalience=0.55+0.3×(deficit−0.5)（调用方传 deficit——夹 [0.3,0.85]）；preFocus=[acceptance]。
- 测试：目录映射、三律拒绝、模板截断、salience 夹、重放。

- [ ] TDD 红→绿→Commit `feat(companion): 愿望卡构造——三律校验+目录+频控硬顶（M-Drive Plan5 T3）`

### Task 4: cli 愿望接线（drives store→仲裁→卡 directive）

**Files:** Modify `companion-runtime.ts`/store; Test 扩展

**要求：**
- drives 事件落 store（events kind:"drive"，payload {drive, delta, evidenceRef}——生产者：采纳/忽略反馈（T6）、任务完成→esteem+0.3、mission 弃→belong−0.2、digest 被读→belong+0.3 等 v1 最小集）。
- tick 消费 drive 行→readSatiety 五驱动→flipArbitrate(driveCandidates) 胜者（非 null 且解锁条件：距上次 wish 事件>2h）→WISH_CATALOG 取 kind→buildWishCard→wishToDirectiveInput→assembleBeam→directive（source "wish"——**源序更新：reflection>wish>mood>wander>pressure**）；落 kind:"wish" 事件（sourceId wish-<day>-<seq> 幂等）。
- 频控：卡类 wish 事件计数对 maxPerDay 硬顶。
- 测试：驱动事件→satiety→仲裁→wish directive 全链；频控顶；2h 冷却；off 零动作。

- [ ] TDD 红→绿→Commit `feat(cli): 愿望接线——驱动仲裁到卡 directive+频控（M-Drive Plan5 T4）`

### Task 5: 采纳面 `/wish`（CLI 命令族）

**Files:** Modify repl 命令注册处（勘察既有斜杠命令注册面，如 repl-commands.ts）；Test

**要求：**
- `/wish` 命令：`/wish`（列出近 3 日 wish 事件行渲染为卡——title/why/acceptance）；`/wish adopt <id>`（标记 kind:"wish-adopted" 事件 + 提示用户以既有 mission 命令立项——v1 不自动建 mission）；`/wish ignore <id>`（kind:"wish-ignored" 事件）。
- 手势事件→T6 feedback 消费。
- 测试：命令注册源码钉+决策函数单测（adopt/ignore 各落对应事件行、幂等）。

- [ ] TDD 红→绿→Commit `feat(cli): /wish 命令族——卡列表/采纳/忽略（M-Drive Plan5 T5）`

### Task 6: feedback 接线（调教闭环）

**Files:** Modify runtime; Test 扩展

**要求：**
- tick 消费 wish-adopted/wish-ignored 行→`applyFeedback`（topic=wish 卡 drive；adopted→incentive {sign:+1}→mbTrain 驱动语境；ignored→阈值上浮）→ FeedbackState 持久化（circuits.json 或独立 feedback.json——拍板：并入 circuits v3 或独立文件均可，注释声明）。
- digest 落行→belong 驱动事件（T4 生产者面的补全）。
- 测试：adopted→threshold 0.8×+incentive 训练；ignored→1.25×；持久化往返；off 零动作。

- [ ] TDD 红→绿→Commit `feat(cli): 回流调教接线——采纳/忽略到阈值与电路（M-Amplify Plan5 T6）`

### Task 7: 宪法回归四态 + 全量

**要求：** byte-equality 加第四态：signal+drive 行+wish 停泊→任务轮字节全等；off 零愿望。全量（companion+cli companion 套件+repl+root check）绿。
- [ ] Commit `feat(companion): 宪法回归四态——愿望态字节全等+off 零愿望（M-Drive Plan5 T7）`

### Task 8: demo [7] 愿望段 + 收口

**要求：** demo [7]：驱动事件→readSatiety→flipArbitrate→buildWishCard→打印卡（title/why/acceptance）+ wish directive 首 3 行。全量绿+build。
- [ ] Commit `feat(companion): demo 愿望段——驱动到卡到指令（M-Drive Plan5 T8）`

---

## Plan 5 完成定义
- 全部测试绿；root check 绿；宪法四态字节全等绿；demo 七段可试用。
- **引擎现场转动**：生产者接线后，真实 cli 会话中 mission 红线/用户纠正/文件回退会真实落 affect 行并驱动 mood/reflection/wish。
