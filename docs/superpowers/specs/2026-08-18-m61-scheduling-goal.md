# M61 调度与目标 — Spec

> Date: 2026-08-18。范围锁定自 docs/research/27(scheduled-tasks + goal 语义近乎整页可对照)。三个子系统:会话内调度器、/goal 条件驱动、持久守护。

## §1 会话内调度器
- **模型工具三件套**(模型自己可调度):`cron_create`(5 字段 vixie-cron;不支持 L/W/?/别名;DOM 与 DOW 双约束时 OR 语义;recurring 布尔)/`cron_list`/`cron_delete`;8 字符 ID;每会话上限 50,超出报错。
- **触发语义**:仅在 turn 之间(空闲)入队,走 steering 队列低优先通道;忙碌时到期**不追赶**(空闲后补一次,不按错过次数);本地时区。
- **确定性抖动**:偏移 = hash(taskId) 派生(同任务同偏移);循环任务迟至 min(30min, interval/2);:00/:30 单发早至 90s。
- **7 天过期**:循环任务过期后最后一次触发并自删;单发到时自删。
- 存储:`.wudao/cron.json`(会话作用域任务表带 sessionId);路径为 symlink 时拒绝并报错;`WUDAO_DISABLE_CRON=1` 全禁;resume 恢复未过期循环 + 未到时单发。

## §2 /loop
- **间隔语法**:裸 token(`30m`)或从句(`every 2 hours`);单位 s/m/h/d;秒进位到分;不整齐间隔(7m/90m)取整到最近的整齐档并**告知所选**。
- **固定模式**:按 cron 跑到 7 天过期或停止;Esc 只清 /loop 的 pending 唤醒(不影响显式任务)。
- **动态模式**(省略间隔):代理每轮末自选 1m-1h 延迟,打印所选延迟+理由;自调度经 `schedule_wakeup` 模型工具(delaySeconds clamp [60,3600];`stop:true` 即止);一轮既不续也不止 → ~20 分钟兜底唤醒,再不续则结束。
- **裸 /loop = 内置维护提示词**(纪律语义逐字继承):①续未完成工作 → ②照料当前分支健康(评论/CI/冲突) → ③无事发时做清理清扫(bug 猎捕/简化);**不开新倡议;不可逆动作仅限延续转录中已授权的工作**。
- **loop.md 覆盖**:`.wudao/loop.md` > `~/.wudao/loop.md`(项目赢);25KB 截断;编辑下轮生效。
- 技能作提示词:仅模型可调用技能执行;disable-model-invocation 的以纯文本到达(M58-B #4 联动)。

## §3 /goal 条件驱动(前置:prompt-based Stop 钩子,见 research 28 #1)
- **Stop 钩子前置项(本批先建)**:onRunStop 扩展为**可阻断**——prompt 型 Stop 钩子输出 `continue:false` 即续跑一轮;**block cap**:连续 N=3 次续跑无工具使用即停(停滞守卫官方语义);此原语同时是 Hooks 2.0(M63)的首件。
- `/goal <condition>`(≤4000 字符)设置(已有则替换),**设置即开局**(条件本身作为首 turn 指令);单会话单目标;`/goal` 裸 = 状态(条件/时长/已评轮数/token 花费/最近评估理由);`/goal clear|stop|off|reset|none|cancel` 清除;`/clear` 连带清除。
- **评估器**:每轮末(有子代理/后台命令在跑则跳过本轮)由小模型判**转录**(无工具):三值裁决——`not-yet`(理由注入为下轮指引)/`met`(清目标,转录记 achieved 条目)/`impossible`(清目标,记 failed 条目+理由)。评估器模型 = provider 矩阵最便宜模型,无则当前模型 effort=low;评估 token 计入 turn_usage(单列 evaluator 字段)。
- **停滞守卫**:连续 N=3 轮无任何工具使用 → 暂停循环、交还控制、**目标保持**;下个用户提示后恢复评估。
- resume:恢复仍 active 的目标,轮数/计时/token 基线重置。headless:`-p "/goal …"` 跑到裁决终态,stream 输出逐条。
- 实现位:挂在 run-stop 钩子位(prompt-based stop hook 语义),受工作区信任门与 disableAllHooks 约束(不可用时命令解释原因而非静默)。

## §4 持久守护
- **调度宿主 = `wudao ui` 常驻进程**:`.wudao/schedules.json` 持久(durable 任务:{cron|at, prompt, workspace, createdFrom});到点在对应 workspace 以 headless one-shot 运行,结果追加到专属会话日志(`schedules` 会话),web 状态栏出通知;TUI `--doctor` 报守护状态。
- durable 任务管理:`/schedule` 命令组(list/add/rm)+ web UI 列表(可选项,排在 C 批)。守护进程不在线时任务不追赶(与 §1 同语义),下次在线补跑一次。
- 安全:durable 提示词运行于 auto 以下权限档(默认 ask 档,无人在场时 ask 超时=拒绝,fail-closed)。

## 验收(det-48)
- 空闲触发/忙碌不追赶补一次;抖动确定性(同 ID 同偏移)与边界(:30 单发早 90s);7 天过期终触发自删;resume 恢复矩阵;/loop 间隔解析全语法+取整告知;维护提示词纪律(不开新倡议——用 scripted model 断言未发起新任务型工具);/goal 三裁决+停滞守卫+恢复;评估器 token 单列;durable 离线不追赶、在线补跑;symlink 拒绝;WUDAO_DISABLE_CRON。
- 全量绿;缓存门不回归(调度注入走 steering 通道=轮间,前缀不变断言)。

## 不做
云 routines、GH Actions schedule(已有 action)、Monitor 工具(事件推入 → M63+ 候选)、desktop 独立面板。

## 批次
A(§1 调度器+工具三件套)→ B(§2 /loop)→ C(§3 /goal)→ D(§4 守护+det-48)。
