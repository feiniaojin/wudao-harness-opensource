# 活体系统 Plan 8：车道级接入——小精灵默认陪伴、主窗口默认纯净

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development.

**Goal:** 用户令：活体系统是**单独模块，启动即默认运行**；接入与否**按车道可独立选择**——小精灵车道（pet lane）**默认接入**（提供陪伴），主窗口车道（main lane）**默认不接入**（保障任务质量），隔离必须做好。

**Architecture 拍板（对用户令的工程翻译）：**
- **模块层（默认起来）**：事件记录层（companion-producer 三观察者）+ 共享 store 照旧全局单份——一个工作区一个小精灵，一份内心。记录≠激活（宪法已证字节零污染），主窗任务照常喂数据，**这就是"启动之后默认起来"**。
- **接入层（车道可独立选）**：注入/表达进哪条车道的**会话**，由 settings 按车道控制：`companion.lanes = { pet: true（默认）, main: false（默认） }`。pet=true → pet 车道挂 companion runtime（tick/beats 注入 pet 会话——精灵主动说话）；main=false → 主车道**零注入零表达**（现状即如此，钉死并断言）。
- **mode 语义升级**：全局 mode 拆为 `mode.main`（默认 off）/ `mode.pet`（默认 signal）。`/pulse on` 默认改 pet 车道（小精灵陪伴即开即用）；`/pulse main on` 显式给主车道开（高级）。
- **表达面归位**：pet 车道就是小精灵的嘴——beats/心愿/speak 全部经 pet 会话流向宠物窗；主窗永远看不到 [脉搏] 轮。

## Global Constraints
- 宪法全套照旧；主车道字节全等断言扩展为「pet 车道 companion 满负荷时主车道字节仍全等」。
- pet 车道已有降配清单（ui.ts #2）——companion 注入不得破坏任何一条（auto 权限/无进程单例工具/inert cron 照旧）。
- companion think-turn 工具面白名单对 driver 路径同样生效（补 Plan 3 遗留的 driver 侧过滤）。
- commit 风格 `feat(cli|companion): 中文摘要`。

---

### Task 1: settings 车道扩展 + mode 拆分（面先行）
**Files:** companion-runtime.ts（settings 面）、commands/pulse.ts; tests。
- settings.json 形状升级：`{ mode?: …→ 废弃读取兼容, modes?: { main?: BeatMode; pet?: BeatMode }, lanes?: { pet?: boolean; main?: boolean } }`——**读兼容**：旧 `mode` 字段映射为两车道同值（一次性迁移写回新形状）；缺省 `modes={main:"off",pet:"signal"}`、`lanes={pet:true,main:false}`。
- runtime 拆双 mode 面：`getMode(lane)` / `setMode(lane, mode)`（RMW 保其余字段；串行链）；producer 门按 `modes.main`（记录层跟随 main 车道 mode——**拍板：记录层只在 modes.main≠off 或 modes.pet≠off 时活跃，即模块总开关 = 任一车道非 off**）。
- /pulse 扩：`/pulse`（状态卡显示两车道 mode/接入态）、`/pulse on`（=pet signal）、`/pulse off`（=两道 off）、`/pulse main on|off`、`/pulse pet on|off|signal|always`。
- Tests: 迁移兼容（旧 mode 单值档→新形状）、缺省值、双道独立切换、命令回执。
- Commit `feat(cli): companion 车道配置——mode 拆分 main/pet+默认 pet 陪伴 main 纯净（Plan8 T1）`

### Task 2: pet 车道挂 companion runtime（注入进精灵会话）
**Files:** ui.ts（petLane 块）; tests。
- petLane=true 且 lanes.pet 时：创建 pet 专属 CompanionRuntime（同 workspace=同 store/电路——一个小精灵一份内心；tick 15s unref 沿 REPL 范式；readSignals/readActivity/isRunInFlight 接 pet driver 的 busy 面——勘察 ui.ts petPort/driver 的 busy 判定）。
- 注入路径：**用 agent-driver 既有 `o.companion` 车道**（Plan 3 预留 seam，agent-driver.ts:1353 takeInjection 链）——pet 会话的 driver opts 传 `companion: { takeInjection: petRuntime.takeInjection }`；beats 以 steering 注入 pet 会话（轮尾追加，缓存法则继承）。
- pet 收口：companion 轮产出落 pulse_thought/spoken 事件（沿 repl 收口等价面——勘察 pet driver 的轮收口钩子；缺则用 driver 的 run-settled 回调面接）。
- Tests: pet runtime tick→injection→pet driver drain（mock 最小 pet driver 面沿 companion-lane 范式）；lanes.pet=false→零注入；off→零文件。
- Commit `feat(cli): pet 车道接入活体系统——精灵会话心跳注入（Plan8 T2）`

### Task 3: driver 路径 companion turn 工具面过滤（补 Plan 3 遗留）
**Files:** agent-driver.ts / tools 装配处; tests。
- driver 车道 drain 到 `[脉搏·显化]` 前缀注入时：companion turn 标记 + 只读白名单工具面（COMPANION_TURN_TOOL_NAMES 沿用——含 memory_save）——勘察 driver 的 run 装配/工具数组落位，移植 repl 的 state.tools 交换+恢复范式或 driver 等价缝（三路径恢复纪律照搬）。
- 用户让位：pet 会话在途 companion 轮 + 用户 petSubmit → abort（沿 repl 让位范式移植 driver 侧）。
- Tests: 白名单快照（driver 路径）、恢复三路径、让位一次。
- Commit `feat(cli): driver 路径 companion 工具面+让位——Plan3 遗留补全（Plan8 T3）`

### Task 4: 生产者车道归因 + 主车道纯净断言
**Files:** companion-producer.ts; tests。
- 事件行增 `lane: "main"|"pet"` 字段（mission/rewind/纠正生产点可知来源车道——session-engine 主装配 vs pet 装配传参）；缺省 "main"（读兼容旧档）。
- **主车道纯净宪法断言**：byte-equality 加第五态——pet 车道 companion 满负荷（pet mode=always+pending 注入停泊）→ **主车道**任务轮字节全等 + 主车道零 [脉搏] 前缀。driver-producers 主车道记录照常（记录≠激活钉死）。
- Tests: lane 字段落行、第五态字节全等、lanes.main=false 时主车道生产者仍记录（模块默认运行）但主车道会话零注入。
- Commit `feat(cli): 生产者车道归因+主车道纯净宪法第五态（Plan8 T4）`

### Task 5: 收口——/pulse 状态卡车道化 + 交付指南更新 + 全量
- /pulse 状态卡显示两车道（精灵：signal·已接入 / 主窗：off·纯净）；delivery.md 增车道节（默认行为说明：小精灵开箱即陪伴；主窗永远纯净，想要再开）。
- 全量：companion+cli 套件+repl+root check；宪法五态全绿。
- Commit `feat(cli): Plan8 收口——车道化状态卡+交付指南（Plan8 T5）`

## 完成定义
- `wudao ui` 开箱：小精灵窗有心跳陪伴（signal 默认）、主窗任务零干扰（字节级断言）；`/pulse off` 全静默；`/pulse main on` 可给主窗开（高级）。
