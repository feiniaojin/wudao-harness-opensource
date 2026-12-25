// ω99-324 文件行数规约（用户令 2026-09-14：「文件最大行数控制在 500 行左右，
// 硬性要求不超过 1000 行」）。机械执行=本 census；规约正文见 CONTRIBUTING.md。
//
// 纪律形状（棘轮）：
//   1. 白名单外任何 src 文件 > 1000 行 → 红（新增零宽限）。
//   2. 白名单内文件行数 > 记录帽 → 红（存量只收缩：拆分弧收尾时把帽改小或
//      删条目；确需加行的改动必须显式改帽并写明理由——把压力推向拆分）。
//   3. 白名单条目失效（文件 ≤1000 或已不存在）→ 红（拆分落地必须同步清条
//      目，防白名单变垃圾场）。
// 豁免注记：deterministic.ts=evals 名册数据表（注册表性质，独立运动项）；
// main.rs=冻结区（几何流触界需独立提交+用户肉眼验收双要件）。
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve, extname, relative } from "node:path";

const REPO_ROOT = resolve(process.cwd(), "../..");
const HARD_CAP = 1000;
const SRC_EXT = new Set([".ts", ".tsx", ".css", ".rs"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "target", "bundle", "coverage"]);

/** 白名单：路径（仓相对）→ 行数帽（=收录时实测）。按行数降序。 */
const WHITELIST: Readonly<Record<string, number>> = {
  "packages/evals/src/suites/deterministic.ts": 7986, // 7986=2026-12-25 det-37 锚点滚动随源演进 +1。 // 7985=2026-12-15 调研 141 #2（MiMo 128adcb7 技能目录 live 化）：det-15 帧字节钉 + det-26 渲染面钉随目录搬家语义迁移（+19）。7966=2026-12-15 调研 139 E17：det-25 wantFirst 钉随 wait 工具入表（+3，第十一期同族欠账注记）。 // 2026-12-13 0.5.79 发版红补帽：3a17b5e3 断言跟进 fork_stamp 契约——det-44 fork 副本「原字节+恰一行 fork_stamp」钉 forkIsTwinPlusStamp（+16；发版预检只跑 evals/web 包测试，漏 cli 棘轮门——同 v0.5.78 坑）。 // 2026-11-07 提示词弧收尾：det-25/det-38 钉子随 docs-only defer 与节清单同步（+9）。 // 名册数据表——注册表性质，独立拆分运动项。7902→7938=0.4.21 evals 三套件根治（det-25 第九期工具面随迁 + det-54 回滚环境包装的根因注释 +16）。7922=0.4.3 gate 随源演进（det-25 第八期 python_kernel 钉注 + det-41 model_change 轮询读——套件源自身的钉演进，非产品面增行）
  "packages/engine/src/transport/http-sse-client.ts": 1124, // 1124=2026-12-20 运行中切换会话 T2：answerPermission/agentRootSwitch 尾参 sid（+4）。 // 1120=P0-3（12-18 工作区=会话配置）：contextRootSet 转发面（+7）。1113=用户需求 12-17 全部会话出口 1113=用户需求 12-17 全部会话出口：sessions() scope 可选参透传（+2）。1111=2026-12-14 doc-138（promptHistory op 转发面 +9；读面一行 sendOp）。 1102=2026-12-10 会话流四修 Task4 收尾补帽（steerNow op 转发面 +7；驱动侧收尾漏改帽）。 1090=2026-12-07 合并帽（origin/main 并入：pet-spoke 帧分支/订阅面移植 SSE 路径，+21）。 1069=A0 H2 HttpSseClient（公共面与 WudaoClient 逐面同形）。拆分候选=帧合流 reducer/op 重试。
"packages/engine/src/transport/client.ts": 1102, // 1102=2026-12-20 运行中切换会话 T2：answerPermission/agentRootSwitch 尾参 sid（+4）。 // 1098=P0-3（12-18 工作区=会话配置）：contextRootSet 转发面（+7）。1091=用户需求 12-17 全部会话出口 1091=用户需求 12-17 全部会话出口：sessions() scope 可选参透传（+2）。1089=2026-12-14 doc-138（promptHistory op 转发面 +9；读面一行 sendOp）。 // 1080=2026-12-10 会话流四修 Task4 收尾补帽（steerNow op 转发面 +10；驱动侧收尾漏改帽）。 1065=2026-12-07 合并帽（origin/main 并入：pet-spoke 帧分支/订阅面移植 WS 路径，+20）。 1045=0.5.68 kill 直调 onClose（+11）；A0 期 WS 逃生阀路径保留。 // 1037=P5 T5.2 连接状态机自 web/protocol.ts 整体下沉（1217→薄壳 77；判死/退避/重放核心，缝 5 唯一真相）。拆分弧候选=重放缓冲/探测臂。
  "packages/engine/src/driver/agent-driver.ts": 6039, // 6039=2026-12-25 task-autocomplete settle 接线（续跑判决+计数闭包+CAP 提示 +23）。 // 6016=2026-12-25 resume 重建「端点已知」门 +36（v0.6.3 两红根因修）。 // 5980=2026-12-24 sidecar 弧：rebuildSidecar 上 core + 采纳重放缝 +22。 // 5958=2026-12-21 Bug2 修（车道构造期运行时重放）：构造尾同步 swap+跨 provider client 重建 +22。 // 5936=同 id 链轮换守卫补 8 行（currentSessionRuntime keep 缝——/switch 分支不换运行时，绝不闪断模型面）。5928=用户裁定 12-19（会话级状态架构收敛）：modelLive/mode/agentWorkspaceRoot 三散装 let 收进 activeSession（SessionRuntime，新文件 driver/session-runtime.ts 138 行）+swapSessionRuntime 统一换入缝+fresh/adopted 运行时构建+异步自读重放（loadHistoryFn 采纳路）+setSessionId(id, runtime?) 换血接线（+114；重放纯函数外提 session-runtime.ts，persistence.ts 同步 -99）。5814=用户裁定 12-19（所有输入框设置=会话级）：landMode 外提（setMode 与 resume 重放 restoreMode 共用落地纪律，record 位控 mode_change 条目写）+bootModelLive/bootMode 构造时快照 +PersistenceCore 四缝接线（+32）。5782=P0-5 用户裁定 12-19（护盾会话级）：setMode 全局 permissions.defaultMode 即时 read-modify-write 退役（-16：IIFE+0.3.75 注记拆除、P0-5 帽注、settings-layer import 移除——总原则「输入框设置只影响当前会话」，全局默认档唯一写口收归设置页）。5798=P0-4 用户裁定 12-18（会话切根不牵动上下文）：applyAgentRoot 上下文跟随拆臂（仅 contextAdopt/bootAdopt 两类合法缝）+bootRootAdopt op（boot 专用通道，+22）。5774=P0-3 用户裁定 12-18 工作区=会话配置：workspaceContextRoot 声明+applyAgentRoot 上下文跟随/contextAdopt 臂（空对话 chip 切换=boot-adopt 等价、不落 agent_root）+contextRootSet op+agentRootStatus/buildStatus 上下文根面+/clear 轮换活根对齐上下文根（+76）。5698=P0 二修 12-18 记账根随 agent 根 5698=P0 二修 12-18 记账根随 agent 根：buildStatus 增 agentRoot 镜像（切根后 web 侧栏重取的信号源，+10）。5688=用户需求 12-17 全部会话出口：sessions() scope 透传一行（+1）。5687=2026-12-15 调研 141 #2（MiMo 128adcb7 技能目录 live 化）：run IIFE 缝 beforeModelCall 轮界目录帧（refreshLiveSkillsAt + reconcileSkillCatalog + 账本声明，+13）+ M63-C 收据文案改 live 语义。5674=2026-12-15 调研 139 D15（deepseek ad9c7144d2）：todo stale 清单和解提醒——loopOptions 缝 todoStale 选项 + DEFAULT 双常量 import（+8；纯函数在 core/loop/todo-stale-reminder.ts 新文件 121 行）。 5666=2026-12-14 调研 137 A1（qwen 投影 sidecar）：sessionIo 装配换 searchSessionFilesWithProjection 投影优先路径（raw-scan 保留为 fail-open 回落腿，+4——纯装配面，机器在 engine/driver/session-search-cache.ts 新文件 394 行）。 5662=2026-12-13 清尾 TUI 泊车显示：snapshotForStatusline 模型段改停泊优先（parkedModelFace 单值源助手外提，buildStatus 与 TUI 状态行同值，+19）。 5643=2026-12-13 双修合流帽：收据窗口锚点换算（boot IIFE 与 loadHistory picker 换算接线，+21）+ 泊车显示律（buildStatus model 块停泊选择优先，+11）。 5608=2026-12-12 round5 采纳（helixharness 变更清单封存）：run 收束缝 change_manifest 封存落链臂（+21；s2-batch-report.md）。 5587=2026-12-12 Omp r7：reasoning_elided 事件通知臂（+9；m-batch-report.md）。 5578=2026-12-12 前缀账本评审修（run 收口声明过期 + /clear /memory 声明缝 + ctxDiff 文案分拆 +12）。 5566=2026-12-12 前缀账本 L3（/ctx-diff 命令面 +9）。 5557=2026-12-12 前缀账本 L2（压缩事件/steering 注入/run 流键声明缝 +17；spec 2026-12-12-prefix-ledger-design）。5540=2026-12-11 调研引入弧 R3（MiniMax Code r3 §1.3 ① 出口边界规则）：steering peekNext 注入（makeSteeringPeek 解构 + loopOptions 缝）+ steer_held 事件通知臂（+12；.superpowers/sdd/2026-12-10-chat-ux-four-fixes/minimax-adopt-batch1-report.md）。 5528=2026-12-11 三文件合并实测(守卫+12 与 ctx 快照+9)；5519=2026-12-11 三文件 spec §4.2 步骤 1：会话级无进展守卫盒子（声明+setSessionId 复位+compaction 接线，+12；docs/superpowers/specs/2026-12-11-session-three-file-store-design.md）。 5507=2026-12-10 会话流四修 Task4 收尾补帽（busy-submit 缺省排队 steer 档 + steerNow 按条抢占 +26；驱动侧收尾漏改帽）。 5481=2026-12-07 OSS 并入 PR#5 移植：revokeCredentialKeys 转发面（+7）。 5474=2026-12-07 合并帽（origin/main 并入：setSessionId 快照失效 + messagesProjection 直通，+8）。 5466=ω99-268 修复：记忆三面 wrapper 签名落地纪律回填（setCached/refresh ×3，+11）。// // P4 迁包（2026-12-05）：cli→engine 纯搬家 + 端口 import 改写（5452→5455）。原注：  // 5452=2026-12-05 内核架构弧 P3（T3.1–T3.5 拆五块）显式改小帽 7809→5452：model-switch/permission/persistence/lanes/commands 五族外提（纯搬家，-2357）。未达 plan 的 ≤1200 目标——五块各 ≤1200 帽下总容量(7,200)＜源体积(7,809)+外提开销，算术不可行；残余为 startRun 骨架(~1,900)/routedSubmit 余 case/状态声明/driverObj 壳，recipe 见 .superpowers/sdd/2026-12-04-kernel-architecture/task-D-report.md（待裁项）。 // 7809=0.5.63 显式改帽（+30——/provider <id> [model]：点位携带解析/矩阵校验/同名路由）。
  "packages/engine/src/driver/persistence.ts": 1447, // 1447=用户裁定 12-19（所有输入框设置=会话级）：resumeFn 根重放同块增模型/强度/护盾重放（最后一条 model_change/provider_change/thinking_level_change/mode_change 逐位落 modelLive+restoreMode，无记录回落 bootModelLive/bootMode 构造时快照；+58——PersistenceCore 增 set modelLive/bootModelLive/bootMode/restoreMode 四缝 +12、isMode import +1、重放块 +45；engine/tests/session-settings-resume-replay.test.ts 5 钉）。1389=用户报障 12-19（chip 随会话根刷新）：resume 根重放块补 moved-gate emit（+9——重放移动活根时状态帧必达，不再依赖 refreshGitBranch 的 branch 值变化；同根 resume 零多余帧）。1380=P0-5 用户裁定 12-19（resume 污染止血）：无记录兜底 contextRoot→bootRoot（不随切根漂移）+ensure 补记账加门（仅会话自身条目真命中才落盘，resumedRootFromRecord 三命中点+门；+17——事故链「B 上下文逐个点开老会话=逐个改写成 B」的双写点全关）。1362=P0-3 用户裁定 12-18 工作区=会话配置：过滤根 agentWorkspaceRoot→workspaceContextRoot（PersistenceCore 增只读活视图）+resume 归属根链落活根（agent_root→MetaNote→workspace_root→contextRoot，+27）。1335=P0 二修钉随迁 1335=P0 二修钉随迁：re-point 移到 resumeFn 尾（133 缓存时钟把 mtime 读作「上次缓存承载请求」，append 刷新 mtime 会把冷窗误读成刚用过——arc133 两红实踩；同根复跑 no-op 不二次刷新，+4）。1331=P0 二修 12-18 记账根随 agent 根：resumeFn 重放后 ensureWorkspaceRootEntry 归属 re-point（记账根=重放后当前 agent 根，+9）。1322=用户需求 12-17 全部会话出口：sessions() scope:"all" 不过滤分支 + interface 参型（+3）。1319=P0 用户报障 12-17（会话列表跟随当前 agent 根）：sessionListFilterOpts 过滤根助手 + sessions()/searchSessions()/trashSessions() 接线（过滤根=agentWorkspaceRoot、目录不动、recorded=undefined 归启动根，+11；纯机器在 services/session-list.ts 的 sessionOwnerRoot/sessionRootVisibility/driverSessionListFilter）。  1308=2026-12-15 调研 141 #4（goose 3f455b0fc）output-limit 的 reasoning-consumed 子分类：onOutputLimitRecovery 耗尽臂分类文案（+4，与 one-shot CLI 孪生）。  1304=2026-12-13 收据窗口锚点换算（压缩会话重开收据堆尾修复）：resumeFn 换算接线（sessionIo 袋两面 + 窗口起点/换算调用，+17）。 1277=2026-12-12 前缀账本评审修（manual_compact 声明 + loadHistory 漏斗 history_rewrite/链重置 +8）。 1269=2026-12-12 前缀账本 L2（replaceSystemPrompt 受戒改写声明缝 +5）。1264=2026-12-11 三文件合并：步骤 1 投影迁移 +3 与 §2.3/§3.2 ctx 直读/分支锚校验/治愈重建 +67 合并实测。 1195=2026-12-07 合并帽（origin/main 并入：loadHistoryFn id 轮换先于 reset 发射定序，+6）。 P4 迁包：+2（端口 import）。原注：  // 2026-12-05 内核架构弧 P3 T3.3 入册：会话存取/恢复/压缩触发族自 agent-driver 纯搬家（命令面+resume/continueSession+分支树助手+压缩事件收据）。设计 ≤1,200 内；拆分候选=resume 载入链与分支树两件。
  // 145 下弧③（2026-12-16 App 三壳拆分）：App.tsx 帽条目移除——拆分实到 593
  // （≤1000 白名单外合法位）。三壳（SimpleShell 148/BuddyShell 90/AdvancedShell
  // 240）+ 七外提族（use-app-actions 273/boot 160/notify 73/projections 80/
  // face-swap-scroll 50/session-face 165/chrome 52）+ 两渲染面（AppSettingsFace
  // 68/AppStatusBar 48）全部帽下。历史注记随删：2850=P5 T5.3 六族外提实到
  //（3401→2850：定时面板/草稿泊车/分支面/双根/旁问泊车/会话派生）。
  // 3418=0.5.11 车道化模型面（+14）。3403=0.5.1 M85（+29）。
  // 3305→3374=0.4.20 gate 显式改帽（139/140 仪表盘入口 + 会话解剖接线 +28；
  // ω99-327a：app-consts/app-panels 外提 1242 行）。
  "packages/cli/src/repl.ts": 3652, // 3652=2026-12-02 provider-page 弧：REPL 接入共用活体 Key 解析面（createFrontendKeySurface + 借用槽，+20） // 3632=0.5.51 门补帽（同批漂移清偿 +136） // 3496=M-Drive Plan5 T1 显式改帽：affect 三生产者接线——mission holder/onAffectOutcome、纠正 dispose 缝、rewind onReverted、off 门与 ingest（+67，观察回调纯挂缝不改既有语义）。 // 3429=Plan4 T6 R1 显式改帽：companion 反思接线（M-Within Plan4 T5）——教训沉淀/反思源/白名单（+134）；T5 前实测 3295 已越旧帽 3027，0.4.21 后存量漂移 +268 一并补帽（0.4.20 gate 同款先例）。原注：0.4.21 长程弧：REPL 启用无限切片 continuation + tools 入提示词渲染（+4）。原注：2994→3023=0.4.20 gate 显式改帽（0.4.5 之后的存量漂移补帽； ω99 拆分运动 batch2：repl-commands.ts 外提 474 行。2971→2994=0.4.3 gate 随源演进（125 轮转接线补缝 + 长程弧零星中文警语行）
  "packages/core/src/loop/loop.ts": 4479, // 4479=2026-12-15 调研 141 #4（goose 3f455b0fc）output-limit 的 reasoning-consumed 子分类：013 耗尽发射缝 additive 标注（判定纯函数在 loop-synthetics.ts，+15）。 4464=2026-12-15 调研 139 D15（deepseek ad9c7144d2）：todo stale 清单和解提醒——todoStale 选项缝 + run 内冷却锚 + 轮水位线发射臂（+37；判定纯函数在 loop/todo-stale-reminder.ts 新文件 121 行）。 // 4427=2026-12-15 调研 139 D13（opencode a735823acab4）：失败输出与成功输出同限额——executeGuardedToolCall 缝 isError 分支 + boundGateErrorText 构造位助手（hook/权限拒绝四处包裹）+ seam 头注更新（+24；纯函数在 tools/generic-result.ts boundFailureText）。 // 4403=2026-12-12 QC r8 §A2/§C1（Qwen Code）：回放守卫（replay-guard 接线 executeGuardedToolCall 缝 + replayGuard/replayGuardFingerprint 选项）+ 注入上下文重排（buildModelInput 缝 reorderInjectedContext）+80；.superpowers/sdd/2026-12-10-chat-ux-four-fixes/q1-batch-report.md。engine 四文件 +3/+12/+10/+6 为并发车道（usage-calibration/warm-prefix-guard 弧）随行改帽。 // 4323=2026-12-12 Omp 调研 r7 两 M 件（41-omp-kimi-code）：tier-reasoning 轮顶武装/回退声明/buildModelInput 投影 + shared 臂地板命中先压缩（+77；.superpowers/sdd/2026-12-10-chat-ux-four-fixes/m-batch-report.md）。 4246=2026-12-11 调研引入弧 R3（MiniMax Code r3 §1.3 ① 出口边界规则）：steering.peekNext 选项缝 + steer_held 事件联合 + finalAnswerSeen 旗标（声明/收口置位/工具轮复位）+ drain 持留臂（+40；.superpowers/sdd/2026-12-10-chat-ux-four-fixes/minimax-adopt-batch1-report.md）。 4206=2026-12-11 三文件 spec §4.2 步骤 1：压缩无进展守卫（noProgressGuard 选项 + doCompact 置位缝 + 轮顶/轮末跳过门 + 归因事件，+54）。 4139=2026-12-09 长程弧：工具截止时间受任务墙钟封顶（executeToolCall 透传 taskWallBudget + budgetCapped 超时文案 +17；根因：45/45 个零 stdout 会话都死在预算耗尽时的工具调用里，模型无交付机会；半程零写入交付节拍 +13）。 // 4122=2026-12-07 合并帽（origin/main 并入：buildModelInput 应用 messagesProjection +12，改名检测自动落位）。 4094=0.5.7 输出阶梯：分级升档 + 窗口自适应 + 压缩协同 + 阶梯回落（+106）。 // 3988=0.5.1 预算/检查点弧：taskWallBudget 提醒投影 + planCheckpoints 进度检查点 + windowSeq 提升（+31）。, // 2026-11-07 KV 缓存弧：tier-1 microcompact 接 planCompaction headKeep（+9）。 // 2026-11-06 压缩保留弧：tier-2 调用接 targetTokens（+3）。0.4.21 长程弧：无限切片进度刹车的 comparable 门（maxTurns=1 短窗不误杀）+24。原注：0.4.21 长程弧：切片边界 progress brake（sliceMadeProgress/resultFingerprint）+ 轮次水位线 note 发射（+47）。原注：3739→3878=0.4.20 gate 显式改帽（139/140 探针 sessionId 透传 +8； core 心脏——拆分=独立大弧，须跨切面 gate。3715→3739=0.4.8/0.4.9 批（133 #5 content_filter 分支+事件联合；133 #6 denied 旗两结算点+abort 旁支+三个中止点带终因）。3278→3715=0.4.3 gate 随源演进（0.4.2 后长程弧批 +437：124b 流抢占（settlePreemptedStream/归类面/MetaNote）、125 窗口身份链+WorldState 差分+new_context 即时轮转边界+预留感知触发、压缩摘要 rider 织入——各弧实现体外提在 compaction*/window-chain 等模块，loop 留缝与编排；拆分=独立大弧待立）
  "packages/engine/src/services/schedules.ts": 1374, // P4 迁包：+1（端口 import）。原注：  // 1315→1373=131 弧 defer 闲时车道（idle 触发族+空闲资格 tick 分支+lastActivityAt seam+[闲时任务] 前缀+add 门归一化——排程域第五触发族） // 定时任务域（121/127 弧后入帽）：DurableTask 引擎+LaunchAgent 唤起+事件源+回执面；下一步拆分候选=引擎/事件/回执三件
  "packages/engine/src/driver/session.ts": 1355, // 1355=2026-12-24 sidecar 弧：resolvedSidecar 工厂优先解析 +7。 // 1348=2026-12-21 Bug2 收口：带史构造必重放兜底补读 +15。 // 1333=P0-4（会话切根不牵动上下文）getLiveRoot 绑定时刻注记补武装段显式改绑形态（+3）。1330=P0-3（12-18 工作区=会话配置）getLiveRoot 语义注记（绑定时刻活根≡上下文根，「新会话默认落 contextRoot」经活根传递，-2 注记净收敛）。1332=2026-12-15 调研 139 E17  1332=2026-12-15 调研 139 E17：monitor opt 增 waitFace（runtime 实例直传，泊等+排队副本取消两面的装配，+7）。  1325=2026-12-15 调研 139 C10（qwen 2f76fb57）：MCP server instructions 尾段注入器装配（onChanged=账本声明缝 + hooks 双位点组合，+10）。 1303=2026-12-12 Omp r7：compactionOptions.reasoningElision 接线 + /provider 切换跟随（+12；m-batch-report.md）。 1291=2026-12-12 前缀账本评审修（noteCacheWaste 换组合通知器装配 + ambient effort，净 -1）。 1292=2026-12-12 前缀账本 L3（noteCacheWaste 联合归因/去重/法证落盘 +21）。 1271=2026-12-12 前缀账本 L2（账本构造 + 装饰挂载×2 + onModelSwitch/skills 声明缝 +15）。1256=2026-12-11 三文件存储 §1.2：sessionsDir 显式线程进持久化 seam ctx（+5）。 1251=2026-12-07 合并帽（origin/main 并入：messagesProjection 转发，+3）。 P4 迁包：session-engine→session 消结巴改名（T4.1）；1277→1248（迁包改写收缩）。原注：  // 1277=2026-12-02 provider-page 弧 §4.1：活体 Key 解析链接线（provenance 判定 + 借用槽 + boot provider 限定 + externalBootKeys 存活腿，+62） // 1215=0.5.51 门补帽 // 1215=0.5.51 门补帽（+35） // 0.4.21 长程弧：web/pet 车道 maxSlices 接线（+3）。原注：1138→1177=0.4.20 gate 显式改帽（0.4.5 之后的存量漂移补帽； 1118→1138=123-2 read_session 台账读取缝。 会话引擎（多 driver 弧后入帽）：boot 记账/恢复重放/deferred bookkeeping；拆分候选=记账与重放两件
  // 2026-12-07 合并注记：origin/main 的 cli/src/driver/{agent-driver,session-engine,types}.ts 与 cli/src/schedules.ts 帽条目随 P4 迁包 shim 化（≤1000）移除——实体在上方 engine 路径条目，远端增量（messagesProjection 家族/拍行定序）已按实测并入 engine 帽。repl.ts 3652 帽不变（合并后实测 3567，声音门 +7 已在帽内）。
  "packages/cli/src/index.ts": 2497, // 2497=2026-12-15 调研 141 #4（goose 3f455b0fc）output-limit 的 reasoning-consumed 子分类：one-shot 通知面 exhausted 臂分类文案（+4，与 driver persistence.ts 孪生）。2493=2026-12-15 调研 141 #2（MiMo 128adcb7）：one-shot beforeModelCall 首调缝 reconcileSkillCatalog 持久 entry 帧（+6）。2487=2026-12-15 调研 141 #1（request_secret 会话内凭据请求）：one-shot 顶层尾部挂载（TTY 门控不回显行式凭据卡）+ buildToolSet 的 sessionSecrets 注入缝 + REPL 车道密钥库实例与 runRepl 缝（+29）。 2458=2026-12-15 调研 140 #1（codex 97ba28085d）：定时运行 durable 闸的 deny 面接 symlink 别名双拼写解析器（createPathAliasResolver 一行接线 + 注记，+2——机器在 engine/services/permission.ts，纯接线面）。 2456=2026-12-15 调研 139 C10（qwen 2f76fb57）：one-shot 的 MCP server instructions 尾段注入（构造后首调前一次性 reconcile，+2）。 2454=2026-12-02 provider-page 弧：one-shot 与 auto 模式 sidecar 接入共用活体 Key 解析面（+12） // 2442=2026-12-02 存量补帽（origin/main 已漂移 +40 而帽未同步；与本弧无关，随批清偿） // 2402=0.5.1 M85/预算通道 // 2402=0.5.1 M85/预算通道：--task-budget/--plan-checkpoints 解析注入 + clock 条件常驻工具（+46）。, // 2350→2356=0.4.21 vitest 工人内 process.exit 守卫（m80 满载全绿退码 1 的根治，+6）。2316→2350=0.4.20 gate 显式改帽（0.4.5 之后的存量漂移补帽； 拆分 batch2 外提。2211→2311=0.4.3 gate 随源演进（125 new_context one-shot 接线（portBox/contextRotation 双达）+ 127 continue_task 注册 + 长程弧警语行——纯接线面）
  "packages/engine/src/services/tools.ts": 1294, // 1294=2026-12-15 调研 141 #1（request_secret）：buildToolSet 的 sessionSecrets 缝（顶层 shell 与 worktree 子集两处透传，+8）。 1286=2026-12-15 调研 139 E17：wait 工具挂载（持久 shell 三件后 append-only 尾位；createWaitJobs 组装 + createWaitTool import + 挂载注释，+26）。 P4 迁包：+3（端口 import）。原注：  // 1257=0.5.51 门补帽（+10） // 1247=Plan4 T6 R1 显式改帽：companion 反思接线（M-Within Plan4 T5）——白名单工具面（+3）；T5 前实测 1244 已越旧帽 1169，0.4.21 后存量漂移 +75 一并补帽。原注：0.4.21 TB2.1 取证：defer 判据补选择面宽度上限（EAGER_TOOL_COUNT_CEILING）（+12）。原注：0.4.21 TB2.1 取证：defer 候选集扩到全部大定义族 + 全工具集统一打标（+61）。原注：1047→1096=0.4.20 gate 显式改帽（0.4.5 之后的存量漂移补帽； 1018→1047=本批（123-3 critic 挂载+130-C1 稳定 ID 双形换算）。 131 弧入帽：defer 轮工具不可见律（WUDAO_DEFER_RUN 门控排程/交棒面挂载）；拆分候选=工具挂载分段
"packages/cli/src/tui/app.tsx": 1088, // 1088=2026-12-15 调研 141 #1（request_secret 凭据卡）：secretPending 停泊态 + onSecretRequest 缝（ref 密钥库）+ SecretPrompt 挂载与三处键盘所有权门（+51；卡本体在 tui/secret-prompt.tsx 新文件 60 行）。 1037=2026-12-14 doc-138 根因 2（重开会话历史 seed）：会话自身 user prompts 先入 + 项目级延伸段（useState 初始化器/loadSession 重建缝/projectPromptsRef，+25；纯函数 mergeLoadedHistory/sessionUserPrompts 在 engine viewmodel/services，本文件只接线）。
  "packages/web/src/styles/00-base.css": 1134, // +16=命令改动回执原位展开（方案C 加法块）。1048=用户裁定 12-18 系统消息弧（方案B 通栏行+展开态+指示）超千行入册；+1=开源形态同步变换行差（0.5.96 CI 净室实踩）。拆分候选=sys-note 族外提独立样式文件。
  "packages/web/src/components/InputBox.tsx": 1043, // 1043=2026-12-24 实心星弧：filled 旗+停止方块退役注释 +3。 // 1040=弧 Q（窄列预算释放：ResizeObserver 侦测 .composer-tools 实宽挂 data-narrow + sideqa/slash 退役逻辑，+51——web 侧 walkthrough-147 棘轮已随迁，本 cli 侧孪生帽漏随迁由 P0 收尾发现补帽）。拆分候选=use-tools-narrow hook 外提（弧 Q 审查已记）。
  "packages/web/src/pet/Bubble.tsx": 1122, // 1122=2026-12-10 UI 批4（D 对话语法收敛：宠物气泡类名/结构随 00-base 气泡语言对齐，+3 行） // 1119=2026-12-02 合并帽（本地 main 的 pet/v1.x 弧与 provider-page 弧同树并存，以合并后实测为准） // 1010=0.5.51 门入册（小精灵气泡面——L3-L72 念头/梦/脑迹渲染族；拆分候选=时间轴段与自我段两件）。
  "packages/web/src/pet/pet.css": 1291, // 1291=2026-12-10 UI 批4（D 对话语法收敛：19 处 px 字号归 --fs-* 五档 + :focus-visible 键盘环 + 删除注释留档，+13 行） // 1278=2026-12-02 合并帽（本地 main 的 pet/v1.x 弧与 provider-page 弧同树并存，以合并后实测为准） // 1188=0.5.51 门补帽（+34——L53 面板分组/L12 光点族；119b ②④ 修将 rgba 兜底形换品牌形零净增） // 1154=0.5.1 M85 入白名单（存量债：0.4.x 时 ~950，越线发生在精灵工具栏弧——弹层/收窄/浏览行样式与既有宠物视觉语言同文件）。拆分候选=toolbar 样式外提；发版前不拆（纯 CSS 无逻辑，风险低）。
  "apps/desktop/src-tauri/src/main.rs": 2906, // 2906=2026-12-04 显式改帽（+44——clippy 清零弧：main() 157→116 行与 handshake 122→84 行按阶段拆函数，接线函数外提的签名/文档行净增；换来每函数<100 行的 too_many_lines 全绿，cargo test 89/89） // 2862=2026-12-02 合并帽（本地 main 的 pet/v1.x 弧与 provider-page 弧同树并存，以合并后实测为准） // 2663=0.5.10 Windows 宠物窗流式根因修复：pet_layered 接线（mod 声明 + setup 首调 + 轮询每拍重申，+13；纯逻辑在独立模块 pet_layered.rs）。2593=0.5.3 Windows EISDIR 根因：dev 候选父目录守卫 + argv is_file 校验 + boot.log 多级兜底与错误页日志路径（+41）。原注： // 2552=0.5.2 Windows 卡死根因修复：resolve_sidecar 补平铺资源候选 + 构建期模式标记判定 + 握手全程 boot.log（exe/resource_dir/pid/stderr 尾巴/超时归因）+ show_boot_error 整页退化 + USERPROFILE 兜底 + 回归钉（+120）。原注： // 0.4.21 宠物弧：compact 窗随肤 84→120 + 形象缩至 88（+15，5798aa95 已提交而帽未同步，本次补帽）。原注：2385→2417=0.4.20 gate 显式改帽（139 弧 boot_workspace_env + 探针常开 +32； 冻结区——触界需独立提交+用户肉眼验收。2343→2385=0.4.3 gate 随源演进（LaunchAgent 定时唤起 --schedule-wake 面 +42；仍属冻结区，下批审计）
  "packages/server/src/index.ts": 2815, // 2815=2026-12-21 收口④（同会话双 driver 防御）：resume {id,sid} 主持有改道 +12。 // 2803=A1 多订阅者（12-20）：sseSubs 集合化 +1。 // 2802=2026-12-20 运行中切换会话 T2：agentRootSwitch case lane 化（+2）。 // 2800=P0-3 用户裁定 12-18（工作区=会话配置）：contextRootSet 分发 case（形状门+driver 端口 OPTIONAL 透传，+19）。2781=用户需求 12-17 全部会话出口 2781=用户需求 12-17 全部会话出口：sessions case 的 scope typed 门 + 透传（+10）。2771=2026-12-14 doc-138 根因 1（提交框历史接线）：submit 落账一行 + promptHistory 读 op 分发 case + UiPromptHistoryPort 可选端口（+42；分发面无纯函数可外提——recoveryStatus/petDriver 同款 OPTIONAL 端口先例）。 2729=2026-12-10 会话流四修 Task4 收尾补帽（steerNow 分发 case +26；驱动侧收尾漏改帽）。 2653=2026-12-07 合并帽（origin/main 24 提交并入：主车道史投影/pet-spoke 推送面 + mainReplayEntries 公共缝，+52）。 2601=A0 传输改形（POST /op + GET /events SSE + dispatchOp 抽取）。拆分候选=HTTP 面/SSE 面各自成文件。//, // 2200=2026-12-02 合并帽（本地 main 的 pet/v1.x 弧与 provider-page 弧同树并存，以合并后实测为准） // 2160=2026-12-02 provider-page 弧：settingsDeleteKey + settingsCreatePreset 分发与 vault 注册（+33） // 2127=0.5.51 门补帽 // 2127=0.5.51 门补帽（+10） // 2117=0.5.1 M85：pet 四 op 分发 + busy 稳定化 + 状态帧 workspace 对 + 帧链失败隔离（+154——分发面无纯函数可外提）。, // 1881→1963=0.4.20 gate 显式改帽（139/140 协议面 probeEnable/sessionAnatomy 分发 +17； 拆分运动 batch2：ports.ts 外提；1857→1859=UiDriverPort 等五名 re-export 门面 +2（cli 跨包 dist 类型链必需）。1859→1881=永续 v6 wave2 旗舰弧（reef C1 门控自改进）显式改帽：improvementFace 分发 case+形状门（+22）——纯分发面无纯函数可外提
  "packages/engine/src/driver/settings-ops.ts": 1801, // 1801=P0-3（12-18 工作区=会话配置）：wrapped port 增 contextRootSet 转发（+3）。1798=用户需求 12-17 全部会话出口 1798=用户需求 12-17 全部会话出口：sessions 转发面 scope 透传（+1）。1797=2026-12-07 OSS 并入 PR#5 移植：settingsDeleteKey wrapper 快照探针 + interrupt + liveSessionInvalidated 回执（+18）。 P4 迁包：startUiSession 注入改写（1780→1779）。原注：  // 1780=2026-12-02 合并帽（本地 main 的 pet/v1.x 弧与 provider-page 弧同树并存，以合并后实测为准） // 1766=2026-12-02 provider-page 弧：settingsDeleteKey 端口/处理器 + keyless/preset 状态矩阵（+70） // 1696=0.4.20 gate 显式改帽 // 1631→1696=0.4.20 gate 显式改帽（0.4.5 之后的存量漂移补帽； 1606→1631=0.4.3 gate 随源演进（122 LaunchAgent 弧：schedules.launchAgent 偏好开关面 +25——偏好页收益语行，纯接线）
  "packages/evals/src/suites/det-46-m62-config-economy.ts": 1077, // 2026-11-07 docs-only defer：断言从 task 换 make_docx（+7）。 // 名册套件族（同 deterministic 注记）
  "packages/engine/src/services/marketplace.ts": 1094, // 1094=2026-12-11 插件市场实测弧（list 版本优先级：市场清单 > 活体 plugin.json > 登记快照，+11；真机 3.0.5/3.3.0 错位）。P4 迁包（路径同步，帽不变）。原注：  // 0.4.20 gate 入白名单（存量债：0.4.5 时 902 行，越线发生在 CCB 家族插件兼容层弧——插件安装/目录索引/清单三域同文件）。拆分弧候选=安装执行面与目录索引两件；本次发版不拆（拆分会动插件安装主路径，发布前风险高于收益），显式入册留债。
  "packages/providers/src/config.ts": 1175, // 1175=2026-12-15 调研 140 #2（deepagents 524faea91）：systemPromptHasContent canonical 谓词（空/纯白白 system 槽位省略——openai-chat 两条构建路径 + anthropic/responses 四面同规则，+15）。 // 1160=2026-12-14 调研 137 B1：ProviderConfig.healInbandToolCalls 车道门字段（Qwen XML 内带 tool-call 泄漏治疗，+5；开关与机器在 split-inband-toolcalls.ts 新文件）。 // 1124=2026-12-12 显式改帽（opencode r4 DeepSeek 线约：ReasoningWireConvention 类型 + 纯折叠 resolveReasoningWireConvention + profile/ProviderConfig/解析缝三面接线，+50；.superpowers/sdd/2026-12-10-chat-ux-four-fixes/s-batch-report.md） // 1074=2026-12-02 provider-page 弧：catalog 第一条作模型缺省（预设行可切换，+12） // 1062=2026-12-02 provider-page 弧：apiKey 可选 + keyless 解析分支 + apiKeysOfConfig（+41） // 1021=0.5.7 输出阶梯入册 // 1021=0.5.7 输出阶梯入册（默认 32k + 48/64/96/128k 阶梯）。名册数据表——注册表性质（与 evals/deterministic.ts 同族豁免）；独立拆分运动项=profiles 表外提。
  "packages/engine/src/driver/types.ts": 1130, // 1130=2026-12-24 sidecar 弧：AgentDriverOptions.sidecarFactory +4。 // 1126=2026-12-21 Bug2：AgentDriverOptions 透传 resumeHistory/resumeRuntimeEntries +4。 // 1122=P0-3（12-18 工作区=会话配置）：DriverStatus/AgentRootStatusResult 增 contextRoot 镜像 + ContextRootSetResult（+18）。1104=P0 二修 12-18 记账根随 agent 根 1104=P0 二修 12-18 记账根随 agent 根：DriverStatus 增可选 agentRoot 镜像（+4）。 1094=2026-12-12 前缀账本 L2（AgentDriverOptions.prefixLedger 可选缝 +5）。1089=2026-12-11 三文件存储 §1.2：CompactedCtxInfo 接口 + onCompacted additive 第二参（+13）。 1076=2026-12-07 OSS 并入 PR#5 移植：onProviderSwitch.revokeCredentialKeys 类型面（+8）。 1068=2026-12-07 合并帽（origin/main 并入：messagesProjection 类型面，+6）。 P4 迁包（路径同步，帽不变）。原注：  // 1062=0.5.51 门补帽（+16） // 0.4.21 长程弧：maxSlices 默认语义注释（+3）。原注：0.4.21 长程弧：MaxSlices 类型面（+9）。原注：0.4.20 gate 入白名单（存量债：0.4.5 时 998 行，越线发生在 driver 类型面加字段批次；138/140 的 bootRoot+SessionAnatomyResult 再 +13）。拆分弧候选=工作区根与监控两块类型外提。
  // 2026-12-07 合并注记：origin/main 的 web/src/protocol-core.ts（已随 P5 下沉删除）、web/src/protocol.ts（薄壳化 144 行）、cli/src/driver/{settings-ops,types}.ts 与 cli/src/marketplace.ts（P4 迁包 shim 化 ≤1000）帽条目随之移除——远端增量已按实测并入 engine 侧对应条目。
};

// 2026-12-09 显式改帽 ×3（草稿探活弧）：settingsProbeDraft 的 op 分发与两条
// 传输面必须落在既有分发/客户端文件里（server 的 dispatchOp 是内部闭包、
// 传输面是封闭类），无可外提的纯函数——三处各 +5/+5/+44 行，均为参数校验与
// 一行 sendOp 的直接产物；server 再 +6 = provider/keyless 两个可选字段的校验与
// 转发（I4 鉴权阶梯要真的穿过 transport，不能只在引擎里成立）。
// 拆分候选：server 的 settings 分发族后续成文件。
function walkSrc(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walkSrc(full, out);
    } else if (st.isFile() && SRC_EXT.has(extname(name))) {
      // 只收「src/ 之下」的文件（apps 的 src-tauri/src 同构）。
      if (dir.split("/").some((seg) => seg === "src")) out.push(full);
    }
  }
  return out;
}

function lineCount(path: string): number {
  // 与 wc -l 同口径（换行符计数）——白名单帽按此口径收录。
  return (readFileSync(path, "utf8").match(/\n/g) ?? []).length;
}

describe("ω99-324 文件行数规约（目标 ~500 / 硬帽 1000；白名单棘轮）", () => {
  const files = [
    ...walkSrc(join(REPO_ROOT, "packages")),
    ...walkSrc(join(REPO_ROOT, "apps")),
  ].map((abs) => relative(REPO_ROOT, abs));

  it("白名单外零超限：任何 src 文件（ts/tsx/css/rs）不得超过 1000 行", () => {
    const offenders = files
      .filter((rel) => !(rel in WHITELIST))
      .map((rel) => ({ rel, n: lineCount(join(REPO_ROOT, rel)) }))
      .filter((f) => f.n > HARD_CAP)
      .sort((a, b) => b.n - a.n);
    expect(
      offenders.map((f) => `${f.rel}=${f.n}`),
      "超限且不在白名单——新文件零宽限；确属存量债请入白名单并写拆分弧注记",
    ).toEqual([]);
  });

  it("白名单棘轮：存量超限文件行数不得超过收录帽（拆分收尾改小帽/删条目）", () => {
    const grown = Object.entries(WHITELIST)
      .map(([rel, cap]) => ({ rel, cap, n: lineCount(join(REPO_ROOT, rel)) }))
      .filter((f) => f.n > f.cap)
      .sort((a, b) => b.n - a.n);
    expect(
      grown.map((f) => `${f.rel}: ${f.n} > 帽 ${f.cap}`),
      "白名单文件只许收缩——若确需加行，显式改帽并在弧记档写理由",
    ).toEqual([]);
  });

  it("白名单卫生：条目必须仍超限且存在（拆分落地同步清条目）", () => {
    const stale = Object.entries(WHITELIST).filter(([rel, cap]) => {
      try {
        return lineCount(join(REPO_ROOT, rel)) <= Math.min(HARD_CAP, cap);
      } catch {
        return true; // 文件已不存在（被拆掉）——条目必须删除
      }
    });
    expect(
      stale.map(([rel]) => rel),
      "白名单条目已不超限或不存在——拆分弧收尾时删掉它们",
    ).toEqual([]);
  });
});
