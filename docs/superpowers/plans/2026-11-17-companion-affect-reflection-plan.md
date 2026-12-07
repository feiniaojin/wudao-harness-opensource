# 活体系统 Plan 4：心绪引擎 + 反思管线（P4/P5）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Goal:** M-Within P4/P5 落地：affect 事件目录→MB 电路接线（情绪=电路读出，连续量）、反思 beat（三产物：心情/教训/speak 线）、睡眠整理接线（宠物日记落盘）。companion 保持零依赖纯库 + cli 适配。

**Architecture:** companion 新增 affect.ts（事件→激励映射+聚合读出）与 reflection.ts（题材拣选+三产物草案）纯模块；cli 扩展事件摄取（mission/file-history/记忆提炼器→store）、circuits.json 承载 MB 状态、tick 扩展 mood 源反思 beat、白名单加 memory_save、安静时段首 tick 触发睡眠蒸馏。

**Tech Stack:** 同 Plan 3。集成锚点：companion-runtime tick 面、store events/thoughts、repl 白名单（tools.ts）、mission controller、file-history 工具面。

## Global Constraints

- 宪法+连续量原则（不变量 13）逐字有效：具名情绪=渲染标签非行为门；情绪必带出处+去处。
- **教训是情绪进任务的唯一门**（boot 召回）；companion 轮白名单加 `memory_save`（写域限 M-Memory 记忆文件——它自身权限面已限）。
- 确定性红线在 companion 纯模块；cli 决策时钟可注入。off 零痕迹语义扩展到 affect/reflection（mode off 时不摄取不反思）。
- commit 风格 `feat(companion|cli): 中文摘要`。

---

### Task 1: `companion/src/affect.ts` — 情绪事件目录与聚合读出（纯）

**Files:** Create `src/affect.ts`; Test `tests/affect.test.ts`

**Interfaces:**
- `AFFECT_PARAMS = { decayHalfLifePermilUnusedMs: ... }` 不引入独立衰减——**情绪=MB 电路读出**（per-synapse 半衰期已内建），本模块只做目录+读出：
- `type AffectEventKind = "gate-red" | "ratchet-red" | "user-correction" | "action-reverted" | "task-complete" | "user-praise" | "mission-abandoned"`
- `AFFECT_CATALOG: Readonly<Record<AffectEventKind, { sign: -1 | 1; strength: number; note: string }>>`（gate-red −0.6 / ratchet-red −0.8 / correction −0.8 / reverted −0.7 / complete +0.6 / praise +1.0 / abandoned −0.5；注释=Aso 激励映射面口径）
- `interface AffectEventRow { sourceId: string; kind: AffectEventKind; contextTupleFields: { workspace: string; domain: string; actionClass: string; outcomeBand: string }; atMs: number; evidenceRef: string }`
- `affectIncentiveOf(kind): { sign; strength }`（查表；未知 kind → { sign: 0, strength: 0 } fail-closed）
- `readAffect(events: readonly AffectEventRow[], tuple, mbState, nowMs): { valence: number; labels: string[] }`——valence=对 tuple 的 readValence 复用（import readValence——**companion 包内跨模块 import 允许**）；labels=渲染标签按连续量阈值（|valence|≥0.15→"低落"/"满足"（负/正）；挂念=events 含未了 pending kind（"user-correction" 未配对教训——v1 简化：最近 24h 有 correction 即挂念）；懊悔=同窗有 ratchet-red/reverted 且 |valence|≥0.1；疲惫=由调用方传 dfbPressure≥0.6）——**全部注释声明"渲染标签非行为门"**。
- 测试：目录七 kind 全枚举符号强度、未知 fail-closed、readAffect 标签阈值表驱动（构造训练过的 mbState+事件行）、重放相等。

- [ ] TDD 红→绿→Commit `feat(companion): 心绪引擎——事件目录+电路读出+渲染标签（M-Within Plan4 T1）`

### Task 2: `companion/src/reflection.ts` — 反思题材与三产物草案（纯）

**Files:** Create `src/reflection.ts`; Test `tests/reflection.test.ts`

**Interfaces:**
- `interface ReflectionSubject { id: string; kind: "task-red" | "corrected" | "reverted" | "big-green" | "decision"; title: string; spanRefs: readonly string[]; atMs: number }`
- `pickReflectionSubject(subjects, nowMs): ReflectionSubject | null`——优先级 red>corrected>reverted>decision>big-green；同级取最近；空→null（无反思）
- `buildReflectionDirectiveInput(subject): { source: "memory"; topic: string; rawSalience: number; eventRefs: string[]; preFocus: string[] }`——topic=`reflect:${subject.kind}:${subject.title}` 截 60 字符；rawSalience 按类（red 0.8/corrected 0.75/reverted 0.7/decision 0.5/big-green 0.4）；eventRefs=[subject.id, ...spanRefs 前二]；preFocus=spanRefs——喂给 assembleBeam。
- `draftLessonFromAnswer(answerText: string, subject): { text: string } | null`——从 think-turn 产出文本抽教训行：v1 纯启发（行前缀 "教训：" 的首行截 300 字；无→null，不造）。
- 测试：拣选优先级表驱动+空、directive 输入构造（含截断）、draftLesson 抽取/无标记 null/不造。

- [ ] TDD 红→绿→Commit `feat(companion): 反思题材拣选+三产物草案构造（M-Within Plan4 T2）`

### Task 3: cli affect 事件摄取适配

**Files:** Create `packages/cli/src/companion-affect.ts`; Test `packages/cli/tests/companion-affect.test.ts`

**Interfaces:**
- `createAffectIngest(deps: { store; now: () => number; missionEvents?: ... })` 简化为纯适配函数集：
  - `ingestMissionOutcome(store, { missionId, outcome: "gate-red" | "ratchet-red" | "task-complete" | "mission-abandoned", domain, nowMs })` → events.append kind:"affect"/payload {affectKind, evidenceRef:`mission:${missionId}`}（sourceId=`affect-mission-<id>-<outcome>` 幂等）
  - `ingestCorrection(store, { source: "memory-refiner" | "manual", text60, domain, nowMs })`（sourceId=`affect-corr-<hash(text60)>`——同文本去重）
  - `ingestRevertedAction(store, { fileRef, domain, nowMs })`
- 消费面在 T4（tick 读新 affect 行→mbTrain）。测试：三入口幂等/字段完整/未知 outcome 拒（typed）。

- [ ] TDD 红→绿→Commit `feat(cli): affect 事件摄取——mission/纠正/回退幂等落行（M-Within Plan4 T3）`

### Task 4: runtime tick 消费 affect 行→MB 训练 + circuits.json 承载 MB

**Files:** Modify `packages/cli/src/companion-runtime.ts`; Test 扩展 `companion-runtime.test.ts`

**要求：** tick 内（signal 态）：读 store.events 增量（上次 tick 水位存 runtime 状态/文件）取 kind:"affect" 新行→`affectIncentiveOf`→`mbTrain`（tuple 用 buildContextTuple(now, domain…), sign/strength 入参）→ circuits.json 序列化扩展（mb weights Float64Array→Array；载入还原；版本字段防旧档错读）。readAffect 在 tick 组 mood 源 beam 时调用（source "mood"，rawSalience=|valence|，挂念/懊悔行进 topic 修饰）。off 零摄取（早退已在）。
- 测试：新 affect 行→mb 权重非零+circuits 往返；水位幂等（同 tick 二次不重复训练）；旧 circuits.json 兼容载入。

- [ ] TDD 红→绿→Commit `feat(cli): tick 消费 affect 行→MB 训练+电路状态扩展承载（M-Within Plan4 T4）`

### Task 5: 反思 beat 接线 + 白名单加 memory_save + 教训沉淀

**Files:** Modify `packages/cli/src/companion-runtime.ts`、`packages/cli/src/tools.ts`（白名单）；Test 扩展

**要求：**
- tick 组 beam 分支扩展：除 pressure/wander 外，`pickReflectionSubject`（subjects 由 cli 适配：近期 session 的红/纠正/回退——**v1 从 store.events affect 行构造 subjects**（evidenceRef 反推），session span 反查留 Plan 6 审计面）非空且距上次反思>4h → reflection directive（buildReflectionDirectiveInput→assembleBeam→formatDirective，source "memory"）。
- think-turn 结束（收口处，勘察 repl runTurn 收口已有缝）：companion 轮产出落 pulse_thought（silent 产物——已有 T7 证据缝可挂）；若 directive 是反思类（前缀识别 topic "reflect:"）→ 从产出文本 `draftLessonFromAnswer` 抽教训非空→调用记忆面写 lesson（勘察 M-Memory 的 save API（grep memory_save 工具实现处的底层函数），cli 直接调底层（不走模型工具），kind lesson + source 标 companion-reflection）。
- 白名单 `COMPANION_TURN_TOOL_NAMES` += `memory_save`（教训沉淀是反思三产物之一；memory_save 自身权限面已限写域）+ 测试更新。
- 测试：反思 beat 触发条件（新红行+冷却）、教训抽取落盘（mock 记忆面断言一次调用、无"教训："标记不落）、白名单快照更新。

- [ ] TDD 红→绿→Commit `feat(cli): 反思 beat 接线+教训沉淀+白名单纳 memory_save（M-Within Plan4 T5）`

### Task 6: 睡眠整理接线（安静时段→journal.jsonl）

**Files:** Modify `companion-runtime.ts`；Test 扩展

**要求：** tick 检测进入安静时段的**首 tick**（上次 tick 非 quiet 本次 quiet，或当日首个 quiet tick）→ `distillThoughts(store.thoughts.list(), now)`→journal 行 append 到 `.wudao/companion/journal.jsonl`（store 扩展 journal 面）→thoughts 裁剪为 survivors（重写文件=临时+rename；**不删 journal/历史行**——never-delete：thoughts 是工作记忆有界 N=50 的声明语义，蒸馏入 journal 即归档，重写=执行归档非删除）。off 不整理。
- 测试：构造 55 条 thoughts+quiet 边界 tick→journal 行落+survivors≤50+重放；非 quiet 不触发；同夜二 tick 不重复蒸馏。

- [ ] TDD 红→绿→Commit `feat(cli): 睡眠整理——安静首 tick 蒸馏入宠物日记+工作记忆归档（M-Within/M-Remember Plan4 T6）`

### Task 7: 宪法回归扩展

**Files:** 扩展 `companion-byte-euality.test.ts`（注意文件名既有）与 runtime 测试

**要求：** 字节全等冒烟扩展第三态：off vs signal+affect 行存在+反思 pending 停泊——任务轮字节仍全等（affect 摄取不触任务轮）；off 零痕迹断言扩展（无 affect 摄取发生——events.jsonl 不因 affect 而出现在 off 态）。全量（companion+cli companion 套件+repl 回归+root check）绿。

- [ ] 红→绿→Commit `feat(companion): 宪法回归——affect/反思态字节全等+off 零摄取（M-Within Plan4 T7）`

### Task 8: demo [6] 心绪段 + 收口

**要求：** demo.mjs 增 [6]：构造两条 affect 事件（一次踩坑+一次被夸）→mbTrain→readAffect 打印 valence 与标签；`pickReflectionSubject` 小演示。全量绿+build。
- [ ] Commit `feat(companion): demo 心绪段——事件到情绪到反思题材（M-Within Plan4 T8）`

---

## Plan 4 完成定义
- 全部测试绿；root check 绿；宪法回归（三态字节全等+off 零痕迹）绿；demo 六段可试用。
- 情绪从事件到电路到标签全链确定性；教训经 memory 底层落盘（boot 召回门生效留给 M-Memory 既有面）。
