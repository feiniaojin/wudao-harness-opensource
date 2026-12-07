# 活体系统 Plan 6：表达面（P3/P6）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans.

**Goal:** M-Pulse P3 + M-Within P6 落地：companion 的用户可见面——CLI 侧 `/pulse` 命令族（状态/模式/安静时段）、`[脉搏]` 通知渲染、`/journal` 日记查看；**driver/TUI 通道生产者接线补全**（终审遗留：桌面是主产品形态，引擎不能只在 repl 转）；mode 运行时开关面（signal/always/off——目前只能装配处改）。

**Architecture:** cli 命令族沿 /wish 四缝范式；通知沿 onNotification 既有面；driver 生产者=把 T1 的三个观察者接到 driver 路径（session-engine/agent-driver 的 mission 面）；不动 desktop app（Tauri 面属产品弧，不在本计划）。

## Global Constraints

- 宪法照旧（连续量、off 零痕迹、字节全等——任何新面不得触碰任务轮字节）。
- 桌面 app（apps/desktop）**不动**——表达面 v1 落 CLI/TUI 文本面，桌面宠物心情态留产品弧。
- 用户面文案写收益不写实现术语（文案红线：pulse_thought/affect_state 类词汇不出现在输出）。
- commit 风格 `feat(cli): 中文摘要`。

---

### Task 1: `/pulse` 命令族（状态面 + mode 开关）

**Files:** Create `packages/cli/src/commands/pulse.ts`; 注册四缝（沿 /wish 范式）; Test `packages/cli/tests/pulse-command.test.ts`

**要求：**
- `/pulse`——状态卡：当前 mode、今日 beats/上限、预算余量 permil、五驱动 satiety 条形（文本 `■■■□□ 0.62`）、心情标签（readAffect 当前读出——无则"平静"）、愿望冷却剩余、安静时段配置。数据源：直接调 store/runtime 读面（勘察 runtime 需暴露的只读快照面——加 `snapshot()` 方法返回上述字段，signal/off 均可读——off 下读最后落盘状态，无则全零+提示）。
- `/pulse on` / `/pulse signal` / `/pulse off`——mode 运行时切换（runtime.setMode 已有）+回执（off 提示"完全静默——不留文件不跳心跳"）。
- `/pulse quiet 23:00-08:00`——安静时段设置（写 `.wudao/companion/settings.json`，runtime tick 读取——勘察 runtime 的 isQuietHours 注入点改为读 settings，缺省 23-08）。
- 测试：快照面（mock store/runtime）、三 mode 切换回执、quiet 设置持久化+格式校验（HH:MM-HH:MM，非法拒）、命令注册源码钉。

- [ ] TDD 红→绿→Commit `feat(cli): /pulse 命令族——状态卡/模式开关/安静时段（M-Pulse P3 Plan6 T1）`

### Task 2: `[脉搏]` 通知渲染 + speak 线

**Files:** Modify repl 收口处（companion turn 产出的渲染缝——勘察 T5 教训沉淀同块）; Test 扩展

**要求：**
- companion turn 收口：产出文本若以 `[脉搏]` 行首标记（directive 已要求三选一产出——模型说出口的 speak 线）→ REPL 输出面渲染为通知卡样式（`💓 [脉搏] <文本>` + 证据链提示"详情 /pulse"）；同时落 pulse_thought（已有）+ kind:"pulse-spoken" 事件行（采纳率观测面）。
- 无标记 → 照常 silent（thought 行已有）。
- 测试：决策函数（标记识别/无标记 silent）+ 源码钉；不破字节全等（companion turn 内部面，任务轮无涉）。

- [ ] TDD 红→绿→Commit `feat(cli): [脉搏] speak 线——通知卡渲染+spoken 事件（M-Within P6 Plan6 T2）`

### Task 3: `/journal` 日记命令

**Files:** Create `packages/cli/src/commands/journal.ts`; 注册; Test

**要求：**
- `/journal`——近 7 日 journal.jsonl 条目渲染（日期/主题/merged 数/重要度）；`/journal <n>` 看第 n 条全文（headline）。空→友好提示（"它还没有日记——安静时段过后第一次整理会写下第一篇"）。
- 只读命令（零写入）。
- 测试：渲染决策函数（多条/单条/空）+ 注册钉。

- [ ] TDD 红→绿→Commit `feat(cli): /journal 宠物日记——安静整理的产物可读（M-Within/M-Remember P6 Plan6 T3）`

### Task 4: driver/TUI 通道生产者接线补全（终审遗留必办）

**Files:** Modify `packages/cli/src/session-engine.ts`（mission 面）/ agent-driver rewind/correction 路径; Test 扩展

**要求：**
- 勘察 driver 路径的 mission controller 创建处（session-engine.ts ~1096 附近终审点名未接 onAffectOutcome）→ 接 T1 的 missionAffectSink 同款（或共享 sink 模块提出——勘察最小侵入）；rewind/correction 若 driver 路径有独立实现点，同款接线；**driver 路径无 companion runtime 的现实**：生产者只写 store（events 落盘不需要 runtime 在场——store 是纯文件面）——off 门从哪读？勘察：driver 无 runtime 实例 → off 门退化为读 settings.json 的 mode 字段（T1 的 settings 面正好承担）——设计：mode 真源= settings.json，runtime 内存缓存对齐它。
- 测试：driver 路径 mission 完成→events 行落（mock 最小面）；off（settings mode=off）→零落。

- [ ] TDD 红→绿→Commit `feat(cli): driver 通道生产者接线——桌面形态引擎同转（Plan6 T4）`

### Task 5: mode 真源统一 + 宪法终检

**Files:** Modify runtime（setMode 写 settings.json 对齐）; Test

**要求：**
- runtime.setMode 与 settings.json 单一真源（命令/driver 两入口一致）；重启后 mode 从 settings 载入（不再是出厂 off 一刀切——首次无 settings 仍 off）。
- 宪法终检：四态字节全等复跑 + off 零痕迹（含 driver 生产者面）+ root check。
- [ ] Commit `feat(cli): mode 真源统一 settings.json+宪法终检（Plan6 T5）`

### Task 6: demo 收口 + 全弧交付说明

**要求：** demo 不动（已达七段）；写 `.superpowers/sdd/<plan>/delivery.md`——用户试用说明（三条命令怎么用/怎么开 signal/预期看到什么/文件都在哪）；全量绿。
- [ ] Commit `docs(companion): Plan6 交付说明——试用指南（Plan6 T6）`

---

## Plan 6 完成定义
- 全部测试绿；root check 绿；宪法四态复跑绿。
- 用户可试用：`/pulse on` 开启后正常使用 cli——红线任务会真实驱动反思/情绪/愿望；`/pulse` 看状态卡；`/wish` 处置愿望卡；`/journal` 读日记。
