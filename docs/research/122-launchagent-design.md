# 122 · 缺口 2 探针 — 应用完全关闭时的准时唤起：macOS LaunchAgent 方案设计（不做实现）

> 日期：2026-09-26。弧背景：定时任务「一定能唤起执行」保证（用户令）。本弧主修的缺口 1（睡眠冻结——
> app 开着但 Mac 入睡）已由临火睡眠守卫闭合（`packages/cli/src/schedules-sleep.ts` + 守护接线 +
> `schedules.sleepGuardMs` 可配）。本文件处理**缺口 2：应用完全关闭**——desktop app 退出后无任何进程
> 在跑，火不可能准时触发；boot 后 `applyMissedFire` 会按「一次不重复」法则补跑，但那已是迟到，不是
> 用户要的「3 点准时」。红线遵守：本文只做调研与设计裁决，**不实现代码**。

---

## 1. 问题定义

| 场景 | 现状 | 是否已闭合 |
| --- | --- | --- |
| app 开着，Mac 醒着 | daemon 每 30s tick，准时 | 已有（M61） |
| app 开着，Mac 火前入睡 | 计时器冻结，火延迟到唤醒 | **本弧项 1 闭合**（临火守卫持 caffeinate） |
| app 完全关闭，Mac 醒着 | 无进程；用户打开 app 后补跑一次（迟到） | **缺口 2——本文件** |
| app 完全关闭，Mac 入睡 | 同上，且唤醒前连补跑都不会发生 | 缺口 2 的极端形（见 §6 边界） |

缺口 2 的 macOS 正解是 **launchd LaunchAgent**：系统级的 `StartCalendarInterval` 定时器，到点把
app 拉起来——「app 没开着也能准时跑」。

## 2. 机制事实核对（设计的前提，先钉死语义）

- **plist 位置**：`~/Library/LaunchAgents/com.feiniaojin.wudao-harness.schedules.plist`（用户域、
  GUI 会话可用；`/Library/LaunchDaemons` 是登录前系统域，不适合 GUI 应用，排除）。label 沿应用
  identifier `com.feiniaojin.wudao-harness-desktop` 派生。
- **`StartCalendarInterval` 语义**（launchd 手册）：到点触发；**睡眠中的机器不会被 launchd 唤醒**
  ——错过的 calendar 触发在**唤醒时合并补发一次**（每个 job 至多一次，不是每错过一分钟一次）。
  这与本仓 daemon 的既有法则天然咬合：LaunchAgent 把 app 拉起 → sidecar 的 daemon boot →
  `applyMissedFire` 把到龄任务**补跑一次**（ω99-313「一 gap 一火、绝不按错过次数」）。两个「补一次」
  叠加不会双跑——daemon 的表前进（`lastFiredAt`/`nextRunAt` persist）就是幂等门。
- **真正唤醒硬件**（关盖/睡眠中开机）需要 `pmset repeat wake` 或 `IOPMSchedulePowerEvent`——前者
  要管理员权限、是系统级副作用；后者私有 API。**超出本弧**，记为不做（见 §6）。
- **粒度**：`StartCalendarInterval` 只到分钟（`{Hour, Minute, Weekday?}`）。本仓调度面最细是
  分钟级（weekly/every/at 均可物化为「下一次发生的分钟时刻」），无损。
- 现代装载 API：`launchctl bootstrap gui/$UID <plist>` / `bootout gui/$UID/<label>`（旧的
  `load/unload` 仍可用）。均为普通用户权限，**无需额外签名/entitlement**。

## 3. 本仓的宿主事实（设计落点）

- desktop app = Tauri 外壳（productName **悟道Harness**），自身**不是**调度宿主：它 spawn 一个
  sidecar（`wudao-server`——SEA 单文件可执行，或 bundled-runtime 的 node + server bundle，
  `apps/desktop/src-tauri/src/main.rs` 的 `resolve_sidecar`），sidecar 里 `startUiSession` →
  `createScheduleDaemon` 才是宿主。窗口关闭≠sidecar 退出（main.rs 注记：隐藏而不终止）；**app 退出
  = sidecar 死 = 无宿主**。
- daemon 的 next-wake 语义已有单一真值点：`nearestWakeAt`（项 1 新增的纯函数，min over
  `nextFireOf` + 武装中的 `missRetryAt`）——plist 的「下次唤起时刻」直接复用它，不另立账本。
- 单宿主法则（M61 起就在）：`.wudao/schedules.json` 的写入没有跨进程锁（进程内 saveTail 串行化）。
  任何「第二个常驻进程」方案都要新引入宿主锁——这是方案取舍的硬约束。

## 4. 方案空间

### 4a. 唤起路径（LaunchAgent 到点后拉起什么）

| 路径 | 形 | 优 | 劣 |
| --- | --- | --- | --- |
| A. `open -a 悟道Harness --args --schedule-wake` | plist `ProgramArguments=["/usr/bin/open","-a","悟道Harness","--args","--schedule-wake"]`；Tauri main 读 argv，可压制窗口/只进托盘 | 与用户手点同路径（权限/焦点/通知上下文全对）；实现最薄 | 到点弹窗（3am 亮屏）——须 main.rs 识别 `--schedule-wake` 走「隐藏窗口 + sidecar 起来 + 跑完不退」分支；`open` 对未安装（非 /Applications）报错要如实兜 |
| B. deep link `wudao://wake` | Tauri deep-link 插件注册 scheme；plist `open "wudao://wake"` | 路由语义干净（唤醒 vs 正常启动在 URL 层分清）；可带 `?task=` | 同样拉起完整 app；多一层 scheme 注册（安装期一次性）；3am 弹窗问题同 A |
| C. 直接跑 sidecar 二进制 | plist `Program=/Applications/悟道Harness.app/Contents/MacOS/.../wudao-server` | 全无 GUI——真正的无头唤起 | **破坏单宿主法则**：用户随后打开 app → 两个 daemon 同表竞写（需新宿主锁）；notify 落 history 无 UI 消费；路径对两种 shipping 模式（SEA/bundled）不稳 |

**裁决：A。** B 是 A 的语法糖（deep link 注册是额外一次性安装面，收益仅路由清晰）；C 的宿主竞写
违背单宿主法则，除非引入跨进程锁，成本反超收益。A 的「3am 弹窗」用 `--schedule-wake` argv 分支
压成「托盘常驻」——v1 甚至可以先不压（弹窗也是诚实回执），压窗作为 A 的收尾项。

### 4b. plist 同步策略（add/rm 的同步成本——本探针的关键问题①）

| 策略 | 形 | add/rm 成本 | 劣 |
| --- | --- | --- | --- |
| 镜像（每任务一 entry/一 plist） | N 个 `StartCalendarInterval` entry（或 N 个 plist） | **每次** add/rm/pause/unpause/snooze/熔断/火后前进都要重写 + bootstrap | 写频高；`every 45min` 类无法直接表达（要预物化 N 个未来时刻）；同分钟多任务浪费 |
| **最小唤醒时刻（min-wake，单 plist）** | 一个 plist，`StartCalendarInterval` = `nearestWakeAt()` 的下一个整分钟 | **只在 min 变化时重写**：add 仅当新任务的火更早；火后前进必然重写一次（每日 3am 的 cron = 每天一次）；rm 仅当删的是 min 持有者 | 两次火之间若插进更早的火要改写（正确行为，非缺陷） |

**裁决：min-wake。** 关键洞察：LaunchAgent 的职责只是「到点把 app 拉起来」，**谁该跑由 app 内的
daemon 自己决定**（`applyMissedFire` 已有成熟的一次性判定）——plist 不需要任务级保真，只需要
「下一次有任何火」这一格。同步成本从「每次表变更」塌缩到「min 变化时」。自愈：app 每次 boot /
每次 persist 后 reconcile（重算 min、与 plist 现值比对、漂了才写）——崩溃遗留的 stale plist 在下
次打开 app 时自动纠正。

### 4c. 用户 opt-in 面（关键问题③）

- **默认关**（fail-closed 家族，同 `terminal`/`lsp`）：向 `~/Library/LaunchAgents/` 写文件是用户
  可见的系统足迹，必须用户明示同意。settings 面加一档：「定时任务离线唤起——应用没开着，到点也
  能自动拉起运行」（**收益语**，不写 LaunchAgent/plist 词汇，遵守对外文案律）。
- 打开：写 plist + `launchctl bootstrap`；失败（如 app 不在 /Applications、`open` 找不到）→ ⚠️
  如实行 + 该档回落关。关闭：`bootout` + 删 plist。**卸载清理**：Tauri 卸载没有可靠钩子——plist
  残留的后果只是「到点 open 一个不存在的 app」失败即静默（launchd 报错进系统日志，无弹窗），
  可接受并记档。
- `/doctor` 加一行：离线唤起（开/关）+ 下次系统级唤起时刻（plist 现值）——「今晚 3 点谁叫醒我」
  在医生面可查。
- 任务面回执（add 时若 opt-in 开）加一句：「应用没开也会到点唤起」；未 opt-in 且 app 常关的用户
  在 add 回执里提示一次可选档（不做反复唠叨）。

## 5. 推荐方案与工作量

**推荐**：`open -a 悟道Harness --args --schedule-wake`（唤起）+ 单 plist min-wake（同步）+
settings 默认关的 opt-in 档（面）+ daemon persist/boot 的 reconcile（自愈）。分四步落地：

1. **plist 读写器**（写/bootstrap/bootout/读回解析，spawn 可注入假件测）——约 0.5 天
2. **daemon 接线**：persist/tick 尾部 + boot 处调 reconcile（复用 `nearestWakeAt`，向上取整到
   分钟；空表 = 删 plist）——约 0.5 天
3. **Tauri 唤起分支**：main.rs 识别 `--schedule-wake` → 隐藏窗口/托盘 + 正常起 sidecar（不退
   出）——约 0.5–1 天（Rust 面 + 手测）
4. **opt-in 档 + `/doctor` 行 + 回执**（settings 面 + 文案）——约 0.5 天

**合计 MVP ≈ 2–3 个工作日**（含聚焦测试；plist 读写器与 reconcile 是 JS 面可确定性测，Tauri 分支
是手测面）。若 v1 接受「弹窗即回执」不做压窗，第 3 步缩到 0.5 天内。

## 6. 边界与风险（如实记档）

- **「app 关着 + Mac 睡着」仍不保证准时**：launchd 不唤醒硬件，唤醒后 LaunchAgent 才补发 → app
  拉起 → applyMissedFire 补跑一次（迟到但可查、不重复）。要把这一格也变准时需要 `pmset repeat
  wake`（管理员权限、系统级副作用）——**明确不做**；组合矩阵里这格的承诺是「唤醒后立即补跑，
  台账可查」，不是「准时」。
- 两个「补一次」的叠加（launchd 唤醒补发 + daemon applyMissedFire）已论证不双跑（§2）；但实现
  时必须加一条聚焦测试钉死：LaunchAgent 拉起 → daemon boot → 恰好一次 fire。
- `open` 的中文 app 名（悟道Harness）在 plist 里是 UTF-8 plist 字符串，`launchctl` 无碍；但「app
  被改名/移动」使唤起静默失败——`/doctor` 的现值行 + settings 档的失败如实兜是唯一防线。
- Linux/Windows 对应物（systemd user timer / Task Scheduler）不在本探针范围；plist 读写器接口
  设计成平台分支可扩展（macOS 首发其余返回「不支持」）。
