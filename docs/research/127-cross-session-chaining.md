# 127 — 跨会话链（cross-session chaining / baton pass）：零件审计 + continue_task 设计（不实现）

> 日期：2026-09-27。弧背景：125 号五层合同的「生命周期层」收口件。会话内轮转（new_context，
> 125 项 1）已 10/10 验证——单会话可以无限活；剩下的最后一块是**任务跨会话边界**：app 重启、
> 会话切换、quota 窗口之后，任务在新会话里继续。本仓已有六个零件（弧 17 origin / 弧 14
> LaunchAgent / 弧 18 notes / 弧 16 search_history / 弧 3 quota-park / ω99-242 恢复协调器），
> 本文先逐一审计它们的**真实接线方式**（读源码，不读注释的乐观面），再设计把它们串成链的
> `continue_task` 工具。红线：只审计 + 设计，不实现代码；参考仓只读（dsh durable child、
> codex 消息板的借鉴点在 125/126 已锚，本文引用不重复论证）。

---

## 0. 一句话总览

**审计**：六零件中四个已达到「跨重启 durable」的成色（origin-resume / LaunchAgent / notes 文件 /
schedules 存储），但拼接处有五个真缺口——最致命的是 **origin spawn 车道没有占用探测**（对端会话
开着时火必撞租约、白烧熔断计数）与 **quota-park 唤醒走旧 cron.json 车道**（不进 LaunchAgent 的
最近唤醒面，app 关闭时停泊唤醒会搁浅到下次开 app）。

**设计**：`continue_task` 不是新引擎，是**给现有车道加一个编排面**——baton 文件
（`.wudao/task-chain/<id>.md`，任务的事实工件）+ 一发 `at` one-shot schedule（默认 origin-resume
车道，fresh 车道为二线）+ 跨会话检索的三件现成/半现成桥。配套五个审计缺口的修复与工具同弧落地
（约 4–5.5 天，其中工具本体 1–1.5 天）。

---

## 1. 零件审计（逐个：接线方式 + 诚实边界）

### 1.1 DurableTask.origin：fire 时的完整路径

**存储**（`packages/cli/src/schedules-model.ts:133-147,262-265`）：`origin = {sessionId, contextHint?}`
骑在 `.wudao/schedules.json` 的任务行上；加载侧 normalize-not-reject（坏形状整字段丢，任务不死于
加载）；`side-` 前缀副链被 `validScheduleOriginSessionId` 挡在门外。**章在工具面自动盖**
（`schedules-tools.ts:109-128`）：`schedule_add` 在 kind=task 时读 `face.liveSessionId()`（ui 宿主
晚绑到 `driver.getSessionId()`，`ui.ts:386`）——执行时读取，resume 后的轮转也会被尊重。

**fire 时的三车道**（`schedules.ts:693-857` launchRun，tick/事件/手动/补跑共用）：

1. **reminder 轻路径**：零模型调用，纯通知。
2. **bound-session continue 车道**（`task.sessionId` + 宿主 seam）：`opts.continueRun` →
   `driver.continueSession(id)`（`ui.ts:381` 晚绑）——**in-process**。采纳链 =
   resume 载入（租约 + 链投影 + 孤儿修补）→ `isUnfinishedTail`/错误尾判据 → `startRun` 断口续跑
   （`agent-driver.ts:6421-6471`）。settled 尾**一发模型调用都不花**地拒绝；宿主忙则跳过（消耗本次
   火 + 通知，不排队）。**只在 app 开着时存在**（seam 是进程内晚绑）。
3. **spawn 车道**：`spawnScheduleRun`（`schedules.ts:226-280`）——**headless 子进程**。带 origin 的
   argv 是 `node <cli> "[定时续跑] {hint ?? prompt}" --resume <origin.sessionId> [runtime flags]`
   （注意：无 `-p`，prompt 走位置参数）；不带 origin 是字节不变的旧形 `node <cli> -p <prompt>`。
   子进程 env 带 `WUDAO_SCHEDULE_RUN=1`（权限闸 ASK 档全部拒答——无人值守 fail-closed），
   30 分钟超时 kill，输出截 2000 字回台账。

**`--resume` 的跨重启 durable 性**：子进程的 `resolveSession`（`cli-main-helpers.ts:279-327`）按
`--resume <id>` 从盘上 JSONL 重水化（分支链投影 + 摘要链 + 孤儿修补），**采纳同一 session id**
——所以 fire 落在哪个进程、宿主死没死都无所谓：会话文件即真相。**审计结论：跨 app 重启真的能
工作**（`defaultOriginSessionExists` 在 spawn 前探一次文件存在性，丢了 origin 降级为全新 spawn 并
如实回执，`schedules.ts:772-787`）。

**三个诚实边界**：

- **占用冲突未探测（缺口 A，§2.1）**：origin fire 无 isBusy/租约预检。若 origin 会话正开着（桌面
  某车道持有 `.wudao/sessions/.leases/<id>.json`），子进程 boot 直接 throw「会话正被进程 N 占用」
  （`session-engine.ts:193-198`）→ 该次火记 ok:false → **连败 3 次熔断停用任务**。bound-session
  车道有忙跳过门，origin 车道没有——这是同一问题的两半只修了一半。
- **continue 拒绝的降级丢上下文（缺口 B）**：`task.sessionId` 绑定任务的 continue 被 refused（settled
  尾/租约占用/不可读）时 lane 落回 spawn——但 spawn 用的是 `-p` 全新会话 argv，**没有 resume**
  （`schedules.ts:712-720` 的 lane 判定 + `:241-243` 的 argv 分支只认 `origin`）。用户「绑定会话」
  的意图在降级路径上静默变成「全新开跑」。
- **`at` 无最小距离**：门只查「在未来」（`schedules.ts:1023-1025`）；daemon tick 30s，所以 N 秒后的
  火实际在 N..N+30s 间落。链式接力设计要按 tick 粒度取整（≥60s 才有意义）。

### 1.2 LaunchAgent 的 --schedule-wake 路径

**plist**（`schedules-launchagent.ts:76-104`）：`~/Library/LaunchAgents/com.feiaojin.wudao-harness.
schedules.plist`，`ProgramArguments = open -a 悟道Harness --args --schedule-wake`，日历格 =
`nearestWakeAt` 的下一整分钟（min-wake 单 plist——表上「下一次有任何火」这一格）。

**唤起后如何找到该跑的 schedule**：**不找——由 daemon boot 的既有补跑机制决定**。链条是：
launchd 到点 → `open -a` 拉起 Tauri 壳 → 壳把 argv 里的 `--schedule-wake` 译成
`WUDAO_SCHEDULE_WAKE=1` 递给 sidecar（`main.rs:57-63,473-476`；argv 会被 sea-entry 重写、env 存活）
→ sidecar boot schedules daemon → `applyMissedFire` 把离线期间到龄的任务钳到 now（一 gap 一火，
`schedules-logic.ts:125-137`）→ 立即 tick → launchRun 走 §1.1 的三车道。`--schedule-wake` 旗标本身
只用于打一行诚实回执（`ui.ts:375-377`）——「不发明第二条补跑路径」是 122 设计的明文纪律。

**关键事实**：`nearestWakeAt`（`schedules-sleep.ts:32-44`）**只看 schedules.json 的 DurableTask 行**
（nextRunAt + 武装中的 missRetryAt）。旧 cron.json 的任务（见 §1.5）不进这个面。reconcile 在
persist/boot/tick 尾部幂等跑（设置 `schedules.launchAgent` live 读，**缺省关**；非 macOS =
零足迹 unsupported）。

### 1.3 notes 的存储结构与 scope

**存储**（`packages/core/src/tools/notes.ts:216-234`）：`<workspace>/.wudao/notes/<sessionId>/
<timestamp>-<slug>.md`，一 note 一文件，wx 独占创建（只增不改），正文头一行是不可见元数据注释
（at + tag）。目录锚在 **boot workspace root**（agent-root 切换不移动）。

**note_read 限定当前会话**：`dirFor()` 读 `options.sessionId()`——live 会话 id 一个目录，
**别的会话（含副链）的目录这个工具对永不触碰**（模块头注明「sidechains and other sessions are
separate directories this pair never touches」）。接线面（`session-engine.ts:641`、`index.ts:1246,1633`）
都传 live id。

**但文件本身不设防**：`resolveWorkspacePath`（`core/src/tools/workspace.ts:8-61`）不特殊对待
`.wudao`；read_file 是 READ_TOOLS 自动放行；glob/grep 的 `dotDirsAllowed` 从 pattern 的字面点段派生
（显式写 `.wudao/notes/<sid>/*` 就能列，`workspace.ts:81-108`）。**所以「新会话读旧会话 notes」
今天就能做——只是没有 note_read 的 tag 过滤面，模型需要知道路径**（这正是 baton 文件要携带的
信息）。**审计结论：跨会话可读（经 read_file），不可检索（note_read 无 session 参数）**。

### 1.4 search_history 的 scope

**单会话**：loader 契约 `() => corpus`（`core/src/tools/search-history.ts:74`），CLI 侧
`historySearchCorpus(store, sessionId)` 读**一个**会话的 JSONL（`cli/src/history-search.ts:74`，
模块头明示「SIDECHAINS ARE NOT SEARCHED」）；接线处绑 live 会话 id。**不能搜其他会话**。

**跨会话检索已存在但是用户面**：`/search` 与 `wudao sessions search` 走 BM25 倒排索引
（`cli/src/session-search.ts`，`.wudao/search-index.json`，增量维护 + 自愈重建），覆盖工作区
**全部**会话——**没有模型工具面**。memory_search 是另一个语料（memory 系统），不覆盖会话
ledger。

**审计结论**：链式腿要「查回旧会话发现」有两条路——(a) read_file 读 notes（现成）；
(b) 给 search_history 加可选 `session` 参数（小改，语料构建器已经按任意 sid 工作，
`historySearchCorpus(store, sid)` 本来就是参数化的——缺的只是工具面的参数与形状门）。

### 1.5 quota-park（弧 3）：停泊与唤醒的真实车道

停泊（`driver/agent-driver.ts:2883` 附近）：模型调用抛类型化 QuotaParkError → 会话 JSONL 追加
`quota_park` 归因行（泛型车道，永不进模型上下文）→ **在旧 cron 运行时（`.wudao/cron.json`，
`o.cron.createTask`）上排一发 `at` 任务**，prompt 是机器标记 `quota-wake <sessionId>`
（`quota-park.ts:70-86`，尾锚定解码防劫持）。

唤醒：**必须在某个活着的会话进程里被 drain**。cron 空闲缝（15s 轮询）`takeInjection` →
标记被解码 → `continueParkedSession(id)` = `driver.continueSession`（断口续跑，暖前缀）；被拒
（忙/压缩窗/不可读）则重排 +2min（帽 5 次）。进程死了标记不丢（cron.json durable +
foreign-task adoption：到龄时归属会话已死则被活进程收养，`cron.ts:203+`），**但要等下一个活
进程出现**。

**缺口 C**：cron.json 的火**不进 `nearestWakeAt`**（§1.2 只看 schedules.json）→ **不武装
LaunchAgent**。app 关闭时停泊的会话，quota 重置点的唤醒会搁浅到用户下次打开 app。停泊语义在
「app 开着」的前提下是完备的；跨 app 关闭它只有 best-effort 的下次开app补跑。

### 1.6 恢复协调器（ω99-242）

boot 时观察-分类-认领-限流地续跑被中断的托付会话（journal = `.wudao/recovery.jsonl`，append-only
单文件；`ui.ts:487-495`）。它管的是**崩溃现场的进程内恢复**，与会话链正交：链管「任务未完、
主动交棒」，协调器管「没来得及交棒、把现场摆出来」。二者衔接点：协调器认领后跑的是 resume +
verify-first submit——若被恢复的会话带着活跃 task-chain（baton 文件 status=active 且有 pending
schedule），恢复的第一轮应优先读 baton（§3.5 的 prompt 约定天然覆盖——不新增机制）。

---

## 2. 审计发现的拼接缺口（设计必须回应的清单）

| # | 缺口 | 证据锚点 | 后果 | 设计回应 |
| --- | --- | --- | --- | --- |
| A | origin spawn 车道无占用探测 | `schedules.ts:712-720`（continue 车道有 isBusy 门）vs `:772-787`（origin 只探文件存在） | origin 会话开着时火必撞租约（`session-engine.ts:193-198` throw）→ ok:false → 3 连败熔断 | §3.6-F1：origin 车道补「占用即跳过重排」（+2min、帽 5，quota-park 同款有界性） |
| B | sessionId 绑定任务降级丢上下文 | `schedules.ts:712-720` refused → lane=spawn → `-p` 全新 argv | 「绑定续跑」的意图静默变「全新开跑」 | §3.6-F2：bound 任务的 spawn 降级也带 `--resume`（与 origin 车道同 argv 形）或至少回执明示 |
| C | quota-park 唤醒不进 LaunchAgent 面 | `agent-driver.ts:1270,2883`（旧 cron 车道）+ `schedules-sleep.ts:32-44`（nearestWakeAt 只看 schedules.json） | app 关闭时停泊唤醒搁浅 | §3.6-F3：宿主有 daemon 面（`o.schedule`）时停泊唤醒改排 durable `at` + sessionId 绑定（自动进 LaunchAgent + continue 车道语义） |
| D | spawn 子会话没有 schedule_add | `session-engine.ts:590`（schedules 三件套仅 `props.schedule` 接线的宿主有；`index.ts` one-shot 不接线） | 链式腿（headless）不能再排下一棒——链只能从桌面主线发起点延长 | v1 接受（链从 daemon 宿主会话发起；headless 腿收尾时**直接编辑 baton 文件** + 依赖原 schedule 已排好的下一棒或不排）；§3.7 phase 2 用 stderr 类型化章让 daemon 代排 |
| E | 引擎内 notes/historySearch/sessionResult 绑 boot id | `session-engine.ts:421`（`const sessionId = sessionId0`）+ `:628-641` 闭包；REPL 有 `replSidLive`（`index.ts:1240-1246`）引擎没有 | continueSession/恢复协调器在主线**进程内采纳**别的会话后，这三个工具仍读 boot 会话的目录/账本——续跑的模型看不到刚恢复会话的 notes | §3.6-F4：引擎补 live-sid 盒（loadHistoryFn 的 setSessionId 已有真相，工具读盒即可），REPL 同款纪律 |
| F | launchAgent 缺省关 + 仅 darwin | `ui.ts:332-338`（settings 缺省关）；`schedules-launchagent.ts:177`（非 darwin unsupported） | 链的「app 关了也到点」承诺依赖设置开启 | continue_task 回执如实披露（「应用关闭时需开启离线唤起，否则打开应用后补跑」）——不静默承诺 |

另有两件小事实入设计参数：`at` 无最小距离但 tick 30s（接力延迟下限取 60s 才诚实）；一发 `at`
fire 后自删（`schedules.ts:622-649`），所以**每一棒是一次新排程**——链的幂等性要靠 task-id去重
（§3.4）。

---

## 3. 设计：continue_task（跨会话交棒工具）

### 3.0 设计公理（从审计 + 125 公理直接推出）

1. **resume 优于 fresh（125 公理 1 的跨会话版）**：跨会话边界的首选是 origin-resume（同会话 id →
   notes 目录、可搜账本、暖前缀全部免费）；**fresh 会话是二线**——只有当会话本身是问题（轮转
   救不回的污染、用户明示要新会话）才开新会话。上下文极限的**第一**手段仍是 new_context
   （会话内，已 10/10），continue_task 是它的上级出口，不是替代。
2. **baton 是事实工件，不是摘要转述（125 公理 2）**：`.wudao/task-chain/<id>.md` 记录**状态 +
   指针**（目标/进展/下一步/引用清单/链史），不复述内容——细节留在 notes 文件与会话账本里，
   靠指针回取（检索优于保留）。
3. **链的调度永远归 daemon（单宿主法则）**：绝不旁路直写 schedules.json（daemon 持内存表整表
   快照持久，外部直写必被覆写）——一切排程经 schedule_add 的工具面/daemon 面。
4. **链必须有界、可观测、幂等**：一条链同一时刻至多一发 pending 火（重排=替换）；每棒进
   schedules 台账（`createdFrom: "continue_task"`）与 baton 链史；失控有帽。
5. **降级诚实**：origin 丢了/占用着/唤起没开——每一级降级都有一行回执说明实际行为，绝不静默
   变道（缺口 B 的教训反过来用）。

### 3.1 语义与触发面

模型在**任务未完但必须跨会话边界**时调用：

| 触发 | 语义 | delay 取法 |
| --- | --- | --- |
| quota 窗口 | 配额将尽/已停泊，等重置 | resetAt + 30s（对齐 QUOTA_PARK_WAKE_MARGIN_MS） |
| app 将关/要切会话 | 用户要走，现场交棒 | 60–300s（重开后即接） |
| 上下文极限 | new_context 额度耗尽/轮转无效 | 60s（新窗/新会话立刻接） |
| 显式换会话 | 用户明示「换个会话继续」 | 60s + mode=fresh |

不在触发面内（红线见 §6）：常规压缩（new_context 的事）、子代理扇出（task 工具的事）、
提醒（schedule_add reminder 的事）。

### 3.2 baton 文件：`.wudao/task-chain/<task-id>.md`

```markdown
<!-- wudao-task-chain id="a1b2c3d4" createdAt="…" updatedAt="…" hops="2" status="active" -->
# 任务链 a1b2c3d4：<goal 一句话>

## 目标
（完成判据写清楚——终态可验证）

## 当前进展
（本棒做到哪；引用 notes/文件，不复述内容）

## 下一棒
（下一棒的第一动作，可直接执行的具体步骤）

## 引用
- 前任会话: 01a0de64-bac5…（search_history 可查其全量账本；notes 在 .wudao/notes/<sid>/）
- notes: .wudao/notes/<sid>/20260927T…-finding.md
- 文件: src/…, docs/…

## 链史
- [1] 09-27T14:02 session 01a0de64 reason=quota → 60s 后 resume
- [2] 09-27T15:11 session 01a0df0e reason=app-exit → 120s 后 fresh
```

- **task-id**：8 字符（schedule id 同字符集），工具铸造或调用方指定；**链的身份不是会话身份**
  ——多棒可以跨多个会话 id（fresh 棒），id 稳定才能幂等去重与人工追踪。
- **头注释**是机器面（同 note 的 `<!-- wudao-note -->` 纪律）：id/hops/status（active|done|
  abandoned）/时间戳。**模型可直接用 edit_file 更新本文件**（.wudao 是 harness 运行时数据，
  plan.md 律；这是 D 缺口下 headless 腿更新链面的通道——不需要工具）。链完成时改
  `status="done"`（不再排下一棒即终链）。
- **每棒新增一条链史行 + 重写「当前进展/下一棒」两节**——链史 append-only，其余节是最新的
  投影（这正是「状态+指针」的形状）。

### 3.3 工具面

```
continue_task({
  goal: string            // 任务一句话（进 baton 标题与 schedule prompt）
  progress: string        // 当前进展（进 baton）
  next: string            // 下一棒第一动作（进 baton 与 fired prompt）
  references?: string[]   // 关键文件/notes 路径清单（进 baton 引用节）
  task_id?: string        // 既有链续棒时指定；缺省铸造
  delay_seconds?: number  // 缺省 60，下限 60（tick 粒度诚实），上限 86400
  mode?: "resume"|"fresh" // 缺省 resume
  reason?: "quota"|"app-exit"|"context"|"explicit"   // 归因，进链史与台账
  runtime?: …             // 透传 schedule 的 runtime 档位（113-C1 现成面，fresh 腿降档跑夜景）
})
```

- **实现落点**：`packages/cli/src/continue-task.ts`（与 schedules-tools.ts 同层——它组合 CLI 的
  daemon 面与纯 fs；buildTool 自 core）。注入面 = ScheduleToolFace 扩一个结构化
  `list()`（daemon 内部 tasks 数组 / agent-driver 的 `schedulesList` 行已有）。
- **接线**：`buildTools` 的 append-only 尾，**紧跟 schedules 三件套之后**（session-start 注册，
  M24 冷点声明：工具定义加入工具列表是一个跨版本冷点，绝不 mid-session 变化）。仅 daemon 宿主
  会话（`opts.schedules !== undefined`）注册；one-shot/REPL/pet/子代理不注册（fail-closed 家族
  ——D 缺口的 v1 边界如实化为「本工具仅桌面主线可用」）。
- **权限**：写面（建 schedule + 写 .wudao 运行时文件）；与 schedule_add 同档进 WORKSPACE_TOOLS
  （workspace 档自动放行；ask 档询问）。风险标注 `isReadOnly:false`、`isConcurrencySafe:false`、
  `isDestructive:false`。
- **回执**（收益语，一行事实 + 一行诚实边界）：

  ```
  🔗 已交棒：任务链 a1b2c3d4 · 60 秒后在原会话继续（resume）· 接力档案 .wudao/task-chain/a1b2c3d4.md
  （若届时应用已关闭：开启「离线唤起」可到点自动唤起，否则打开应用后立即补跑）
  ```

### 3.4 两车道与幂等

- **mode=resume（缺省）**：`schedule_add({kind:task, trigger:{type:"at", at:now+delay},
  prompt:"[接力] 继续任务 <id>：先读 .wudao/task-chain/<id>.md 的「下一棒」", origin:{sessionId:
  <live sid>, contextHint:"继续任务 <id>：先读 .wudao/task-chain/<id>.md"}})`。fire 走 origin-resume
  车道——同会话 id 意味着 **notes 目录、search_history 账本、文件历史全部原样可用**（§1.1/§1.3
  审计结论），baton 在这条车道上是**冗余保险**（origin 丢失时的降级面 + 人工可读工件）。
- **mode=fresh**：不带 origin 的同形 `at` 任务；fired prompt 里额外带前任会话 id 与检索指引
  （「旧会话细节：read_file(.wudao/notes/<predecessor>/…) 或 search_history(session="<predecessor>",
  …)」）。baton 在这条车道上是**主 continuity 工件**。
- **幂等（一链一 pending 火）**：task_id 已有未 fire 的 continue_task 排程 → 先 rm 再 add（回执
  明示「已重排」）；同 workspace 活跃链（pending 火 + status=active baton）> 3 条拒绝
  （防失控自链——唤醒链不设默认上限是 dsh 教训，**排程链**必须有帽，两回事）。
- **取消**：`schedule_remove`（既有工具）+ 模型自行把 baton status 改 abandoned。不新增面。

### 3.5 跨会话检索桥（链式腿的「查回旧发现」）

| 桥 | 状态 | 说明 |
| --- | --- | --- |
| read_file(.wudao/notes/<sid>/…) | **现成**（§1.3 审计） | baton 引用节已列路径；glob `.wudao/notes/<sid>/*` 合法（dot 段点名放行） |
| search_history 增可选 `session` 参数 | **小改**（§1.4 审计：语料构建器本就按 sid 参数化） | 形状门复用 `validScheduleOriginSessionId`（主会话 id，side- 拒）；M24 声明：既有工具 schema 加可选参数=跨版本冷点，绝不 mid-session；缺省不传=字节不变 |
| note_read 增可选 session 参数 | **不做**（v1） | notes 已可经 read_file 跨会话读；note_read 的会话内定位是有意边界，等真需求再开 |

### 3.6 配套修复（与工具同弧落地；审计缺口的机械收口）

- **F1 origin 车道占用探测**（缺口 A）：spawn 前读 `.wudao/sessions/.leases/<origin sid>.json`
  的活持有者（或复用 `opts.isBusy` + 宿主「该会话开着吗」读数）→ 占用则**跳过 + 重排 +2min**
  （帽 5，quota-park re-arm 同款），台账 mode="skipped"（ω99-321 语义），不喂熔断。
- **F2 bound 任务降级带 resume**（缺口 B）：`task.sessionId` 绑定任务 continue refused 落 spawn 时，
  argv 改 `[cliEntry, prompt, "--resume", task.sessionId, …]`（与 origin 车道同形）——「绑定」的
  意图降级不丢；会话不可读再退全新 spawn（回执两级如实）。
- **F3 quota-park 唤醒 durable 化**（缺口 C）：驱动停泊重排处，`o.schedule` 面在场（桌面宿主）时
  改排 durable `at` 任务 + `sessionId` 绑定（continue 车道语义 + 自动进 nearestWakeAt/
  LaunchAgent），标记车道保留为 one-shot/无 daemon 面宿主的回落。有界性：continue 车道忙跳过门
  已有；重排帽沿 QUOTA_PARK_REARM_CAP 语义记在任务行（missRetry 复用或 consecutiveFailures 前
  的独立计数，实现弧定）。
- **F4 引擎 live-sid 盒**（缺口 E）：引擎的 notes/historySearch/sessionResult 三闭包改读
  live-sid 盒，`loadHistoryFn → setSessionId` 处同步写盒（REPL `replSidLive` 同款单绑定纪律）。
  这件与链正交但被链放大（continue 车道采纳后模型立刻要用被采纳会话的 notes）。

### 3.7 Phase 2（后续弧，v1 不做）：headless 腿的自续链与停泊代排

- **stderr 类型化章（α3 marker 家族扩展）**：spawn 子进程以
  `WUDAO_TASK_PARKED=1`/`WUDAO_TASK_CHAIN_NEXT=…` 章（类型化行，绝不散文解析）向 daemon 表达
  「我停泊了/我需要 N 秒后的下一棒」；daemon（父进程，活着）解析后代排 schedules.json——
  单宿主法则不破（写者仍是 daemon），D 缺口闭合，spawn 腿的 quota 停泊也自然走这条（替代
  cron.json 标记车道）。这是 dsh durable child「激活序列」的 wudao 形：**激活的排程权在
  supervisor（daemon），子代只有申请面**——与 126 一期「重启决策归父模型/daemon 摆现场」同律。
- **与 126 durable child 的合流点**：continue_task 的链棒（resume 车道）本质是「以 schedule 为
  supervisor 的单会话激活序列」；126 的 durable sidechain 是「以父会话为 supervisor 的子会话激活
  序列」。两者共用「激活=一次 run、账本持久、冷恢复从 transcript」三律，实现弧若 126 一期先行，
  continue_task 的 spawn 腿可复用其 descriptor/台账纪律（不强制）。

### 3.8 超越参考点（design-beyond-reference 红线）

- vs **codex notes/消息板**：codex 的连续性工件绑定 rollout（会话）且协调面是独立 SQLite 板；
  wudao 的 baton 绑定**任务链**（跨会话身份），协调面复用 schedules daemon——不新增持久设施，
  「链」作为一等公民（id/链史/幂等/帽）是 codex 没有的形态。
- vs **dsh durable child**：dsh 的持久单位是子会话 + ActivationPool 驻留名额；wudao 不引入新池——
  「激活的排程权归既有 daemon」+「baton 是任务级工件」把同一需求压进现有四零件，代价是 headless
  腿 v1 无自排程权（phase 2 的章机制补）。
- vs **prime-agent/goose 的定时再注入**：它们是「agent 自己排 cron」；wudao 的差异在降级矩阵的
  诚实性（占用/丢失/离线唤起未开的三级如实回执）与 origin-resume 的暖前缀语义（缓存法则延伸到
  跨会话火）。

---

## 4. 实现分解（依赖序）

| # | 件 | 落点 | 依赖 | 估 |
| --- | --- | --- | --- | --- |
| 1 | F4 引擎 live-sid 盒 | `session-engine.ts`（三闭包改盒 + setSessionId 写盒） | 无 | 0.5 天 |
| 2 | F1 origin 占用探测 + 跳过重排 | `schedules.ts` launchRun origin 段 + `.leases` 读 | 无 | 0.5 天 |
| 3 | F2 bound 降级带 resume | `schedules.ts` spawn argv 分支 | 无 | 0.25 天 |
| 4 | baton 纯层（id 铸造/文件渲染/头解析/hop 追加） | 新 `cli/src/task-chain.ts`（纯函数 + fs，同 notes 纪律） | 无 | 0.5 天 |
| 5 | continue_task 工具 + 面接线 + 幂等/帽 | 新 `cli/src/continue-task.ts` + `tools.ts` 尾 + ScheduleToolFace.list | 4；schedule_add（已有） | 1 天 |
| 6 | search_history `session` 参数 | `core/src/tools/search-history.ts` 参数 + loader 形状门 + 两前端接线 | 无（可并行） | 0.5 天 |
| 7 | F3 quota-park durable 重排 | `agent-driver.ts` 停泊/重排两处 + `o.schedule` 分支 | 2（同语义复用） | 0.5–1 天 |
| 8 | 测试钉（§7 验收口径全套） | 各件同弧 | 全部 | 含在上 |
| — | **合计（v1）** | | | **3.75–4.25 天** |
| 9 | Phase 2：stderr 章 + daemon 代排 + spawn 腿停泊改道 | `index.ts` main catch/退出路径 + `schedules.ts` 章解析 | v1 全部 | 1–1.5 天（后续弧） |

## 5. 工作量与风险

- **v1 合计约 4 天**（含测试）；最大不确定件是 F3（停泊重排的有界性语义要和既有
  QUOTA_PARK_REARM_CAP 对齐，实现弧先写测试钉再动）。
- **顺序建议**：1→2→3（修复先行，它们独立可发）；4→5（工具本体）；6 随时可并行；7 收尾。
- **回滚面**：每件独立开关——工具注册跟着 `opts.schedules` 走（缺席=零面），F1/F2 是 spawn 车道
  行为修正（有字节钉），F3 有 daemon 面在场判断，F4 是引擎内部盒（REPL 形为不变量钉死）。

## 6. 红线（不做什么）

- **不做常驻链管理器/新进程**：链的 supervisor 是既有 schedules daemon（125 红线：无 per-session
  进程树；126 红线：无新注册表面）。
- **不旁路直写 schedules.json**（单宿主法则；daemon 内存表整表快照会覆写外部写入）。
- **baton 不做摘要转述**：不复述文件内容/对话——只记状态与指针（125 公理 2）。
- **不自动复活被熔断/被弃的链**：链终止（done/abandoned/熔断）的复活是用户/模型的显式决策
  （手动 resume 或重新 continue_task）。
- **不给 headless 腿排程权（v1）**：spawn 腿不接 schedule_add/continue_task（D 缺口如实化为边界，
  phase 2 用章机制开申请面，不开直写面）。
- **不碰 prompt 前缀**：fired prompt 是任务行的 prompt 文本（suffix 注入），system prompt/工具列表
  前缀字节不动（M24）。

## 7. 验收口径（确定性测试锚）

1. **origin-resume 跨重启**：app「关闭」（杀 sidecar）状态下到龄的 origin 任务 → LaunchAgent 假件
   唤起 → daemon boot 补跑 → spawn argv 断言 `[cliEntry, "[定时续跑] …", "--resume", <sid>]` →
   子进程写同一 session JSONL（字节级：fire 前后文件只增）。
2. **占用跳过**：origin 会话持有活租约时 fire → 台账 mode="skipped" + 重排任务行 nextRunAt=+2min
   （断言 consecutiveFailures 不变——熔断不吃跳过）。
3. **continue_task 端到端（resume 车道）**：调用 → baton 文件字节断言（头注释 + 四节 + 链史行）+
   schedules.json 出现 `createdFrom:"continue_task"` 的 at 行且带 origin；假钟到龄 → fired prompt
   含 task-id 与 baton 路径。
4. **幂等**：同 task_id 二次调用 → 旧 pending 行被替换（表内同 origin 的 continue_task 行数=1）；
   第 4 条活跃链被拒（回执 isError）。
5. **fresh 车道检索桥**：新会话内 `search_history {query, session:<predecessor>}` 命中前任会话
   ledger 的已知片段；不传 session 的行为/字节与现行为完全一致（回归钉）。
6. **F4**：引擎内 `driver.continueSession(other)` 采纳后 `note_read` 列出的是 other 的 notes
   （假件目录断言）；REPL 路径字节不变（回归钉）。
7. **quota durable 重排**：daemon 面在场时停泊 → schedules.json 出现 sessionId 绑定的 at 行
   （cron.json 不再新增标记行）；nearestWakeAt 把它算进 LaunchAgent 面（纯函数钉）。
8. **红线钉**：spawn 腿的工具列表 grep 不到 continue_task/schedule_add；baton 渲染函数对超长
   progress 拒绝（帽与 note 同族）。

---

## 8. 收尾

审计的净结论：**「无限任务」的跨会话半场，零件比预期更齐——origin-resume 已是真 durable（盘上
JSONL 即真相），LaunchAgent 唤起已通到 sidecar，notes 是明文文件天然跨会话可读**；真正缺的是五处
拼接（占用探测/降级丢上下文/quota 唤醒车道/引擎 live-sid/离线唤起缺省关的披露），加上一个把
「任务」升格为跨会话一等公民的编排面。continue_task 的设计刻意做小：一个事实工件 + 一发排程 +
三级降级回执——不新引擎、不新进程、不新持久格式，链的每一步都落在既有法线上（单宿主、
append-only、M24 冷点、fail-closed）。v1 约 4 天；phase 2 的 stderr 章机制再给 headless 腿自续链
与停泊代排补上最后一块（1–1.5 天，后续弧）。
