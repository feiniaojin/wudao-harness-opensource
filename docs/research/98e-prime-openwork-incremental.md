# 98e. prime-agent / openwork 周增量 Digest（2026-09-02）

> 子代理 B 增量调研。区间证据均来自本地 git 只读（log/diff/show，未 pull 未 checkout；openwork 工作树停在区间基点 214c32b8，源码经 `git show e16e1211:<path>` 读取）。对照锚点：wudao-harness 本地仓库。

## 区间概述

- **prime-agent** `c718bf3c..81ae3cb3`（+22 commits，136 files +10732/-945，v0.9.0/v0.9.1 两 release）：全部增量集中在 RLM 常驻子代理生命周期群——删除不被 trace upload 阻塞（#1954）、roster seed 按注册 worker 家族收窄（#1951）、删除语义 prompt 一小时往返（#1952→#1955）、kernel snapshot 单次落盘（#1945）、rlm_child_update 未变抑制（#1944）、empty draft 驱逐（#1946）、TUI 进程原地替换（#1631）。
- **openwork** `214c32b8..e16e1211`（+25 commits，227 files +13785/-6339）：eval 基建重构主线——声明式 world 全删换 script worlds（#4261）、stage 隔离 receipt + plan + 幂等 up（#4275）、E2E 清单→spec-impact 契约覆盖守卫（#4268）；其余 UI/CI/snapshot 类按约跳过。
- **锚点修正**：任务书说"确定性脚本轨仓库尚无（M11 规划中）"——已过时。`packages/cli/src/workflow/`（M29 已上线）就是 script-over-DSL 轨：vm.ts:1-10 明写"plain JavaScript program, not a DSL"，journal.ts:152-154 内容寻址 `sha256(prompt+"\n"+canonicalOpts)`。script worlds 的对照应锚定在这里，不是"尚无"。

## 逐项分析 — prime-agent

### P1. 删除不阻塞于 trace upload / 必死 snapshot：exit barrier（#1954, 3da8c5a1c）

- **机制**：删除常驻子代理原本要等整段会话 trace 上传（15s×3 重试；HTTP 429 无 retry-after 时 flat 60s sleep）——实测 3024ms/60120ms。修复分三轮演化（同一 PR 内）：① 给 `dispose()` 加 per-caller 选项（`traceFlush:"detach"` / `kernelSnapshot:false`）→ ② review 发现策略沿 close 调用树传播会漏（嵌套 close、closingSessions join 继承了 passivation 的 awaited flush、startup-abort）→ ③ **结构性反转：dispose 永不 await 上传**；模块级 `pendingUploadControllers: Set`（agent-traces.ts:955）登记所有 scheduled/in-flight 上传，四个**exit owner**（daemon shutdown、update restart、worker archive-and-shutdown、in-process connection dispose）经唯一 barrier `flushAllPendingAgentTraceUploads()`（agent-traces.ts:975-978，`Promise.allSettled`）排空，且放在 `finally` 里防 teardown 抛错跳过（daemon-mode.ts:7304-7308）。`kernelSnapshot:false` 仍沿 closeSession 级联下传（daemon-mode.ts:6349 起）——删除路径的 artifact 目录毫秒级后被清扫，终局 snapshot 是必死写。实测 3024ms→10ms、429 场景 60120ms→9ms。
- **解决什么**：常驻子代理删除延迟 3-60s（用户可感知的"删不掉"）；以及"策略参数沿动态调用树传播"这一类 bug 的根除法。
- **wudao 是否已有**：无此危险面——wudao 持久化全部 inline await（subagent.ts:361/469 每事件 flush sidechain；无批量后置上传）。server close 只 terminate peers 不等 ACK（packages/server/src/index.ts:1293-1304），同样因为没有 deferred IO 需要排空。
- **差距假设与成本**：不构成当前弧。价值在**设计规则**：未来任何"延迟/批量持久化"特性（telemetry 上送、workspace 同步、journal 批写）必须自带 exit-owner 清单 + 单一 barrier（且在 finally），禁止把 flush 策略当参数沿调用树传。这是 prime-agent 用三个 review 轮买来的教训，记为规则零成本。

### P2. 删除语义一小时往返（#1952 3d639f7ba → #1955 48c69d412）——证据项

- **事实**：#1952（Sep 1 15:54 UTC）把 rlm.ts:172 的一行 prompt 从"不再需要时显式删除子代理"改为"**仅当用户要求时**才删除"；56 分钟后 #1955（16:50 UTC）整体 revert 回自治清理，且补了"prompt coverage for the intended cleanup policy"测试。
- **说明什么**：常驻子代理的删除语义在两个失败模式间无免费解——agent 囤积常驻子代理（成本泄漏）vs agent 删掉用户还想要的子代理（数据丢失）。团队当天在两极间翻转并回滚，说明这不是实现 bug 而是**策略未定型**；回滚后的补丁方向是给清理策略上 prompt coverage 测试（把 prompt 政策当受测契约）。
- **wudao 对照**：wudao 子代理是 task-scoped（subagent.ts：child loop 随 task 调用生灭；registry.ts 会话级、只管 live agents），无删除语义问题面——**这组 churning 是支持 wudao 现有设计的负空间证据**。wudao 已有的常驻面只有 bg-N 后台 spawn（task-tool.ts:233-239），但有时限（timeoutMs clamp [30s,1h]）且必须被 agent_await 收割，不跨进程常驻。**若将来做跨会话常驻 agent，删除政策（自治清理 vs 用户请求）必须先定型并配 prompt coverage 测试再动手**——记为裁决证据，非弧。

### P3. roster seed 收窄到注册 worker 家族（#1951, 0749e0667）+ 连带回归（#1960）

- **机制**：boot seed 只灌注册 worker 的**后代家族**；判定函数 `rosterFamilyDescendsFrom`（daemon-supervisor.ts:437-457）做父链步进式成员检查——worker 可在树中途注册（如 resume 一个子代理 transcript），所以任一步命中即算，不能只比 ultimate root。死家族（纯磁盘历史、树内无任何注册 worker）由 `list --all` 从 spawn ledger 按需补行，**逐个顺序水合**（注释明说：boot seed 刻意避免 Promise.all 扇出，大会话 ledger 会耗尽 fd）。
- **连带证据（#1960, v0.9.1 首个修复）**：#1900 的惰性 catalog 加载前提是"boot seed 会带着Inactive 行"，#1951 收窄 seed 后该前提失效→agents 视图 Inactive 区空白直到键入搜索。两个各自正确的优化在组合处回归。
- **wudao 是否已有**：不适用——registry 是会话级 live-only（registry.ts:47 只 hardCap queued+running），无 boot 扫描、无磁盘家族巡游；roster 指角色 profile（.wudao/agents/<role>.json）非活体清单。仅当 wudao 做跨进程常驻 agent 时此模式（家族判定 + 死家族按需水合）才入面。**"优化×优化组合回归"教训入 general knowledge**。

### P4. rlm_child_update 未变快照抑制（#1944, 6179a608f）

- **机制**：child 流式在每个 assistant delta 上重emit 父侧 child 快照；预览封顶+活动平稳后重复是字节级相同。修复三行：per-run `lastEmittedUpdate?: string`（agent-session.ts:916），emit 前 `JSON.stringify(child)` 相等即 return（:10468-10473）。
- **wudao 对照**：LoopEvent（usage/tool_call_finished…）是逐事件事实非快照，无重emit 面（loop.ts:501-555）。但 agent_status 工具与未来任何"状态推送"面（server/web SSE）若改为快照推送，同问题必现。**零成本备忘**：快照推送前先做序列化相等门。不构成弧。

### P5. kernel snapshot 单次落盘（#1945, 1b5830f0f）

- **机制**：原管线先整段 pickle 进内存 buffer 再 getvalue() 拷出写文件，叠加 per-variable blob = ~3.9× payload 瞬时内存（250MB namespace 实测 963MB 开销）。`_CappedWriter`（repl.py）直接 pickle 进 staged 临时文件、带尺寸帽；largest-fitting-prefix 回退靠 `fh.seek(0)+truncate()` 在前缀尝试间倒带。实测 253MB（~1×）。
- **wudao 对照**：无大状态 dump 面（workflow state.json/journal 远小于此量级）。**模式备忘**：大状态序列化用"直写文件+限幅 writer+倒带重试前缀"，不要 buffer-then-copy。一句话级，不入弧。

### P6. empty draft 最后直连 viewer 驱逐（#1946, 23e551522）

- **机制**：直连 client 在 worker socket 上 attach/detach，supervisor 自己的 socket 清理看不见其最后一次 detach。修复不在 detach 路径打补丁，而是把 worker 的 roster flush 当共享真值：roster write funnel 里检测 `directAttachedClients` 从 >0 → 0 的迁移即触发既有 last-detach 驱逐（daemon-supervisor.ts），干净 detach 与 socket 掉线同路径；候选检查对 routed+direct 两类 viewer 求和。范式：**多通道事件收敛到单一真值源的状态迁移上做决策，不在各通道口各写一份清理**。
- **wudao 对照**：无多 viewer 常驻 draft 模型，不入弧；范式一句话记录。

### P7. TUI 进程原地替换（#1631, 083c68dc0）

- **机制**：`tryExecUpdateRelaunch`（interactive-mode.ts:~780-820）用 `process.execve` 原地替换 TUI 进程（保 shell job + 前台终端）；版本门控 `execveFailureThrows`（Node≥26.1 execve 失败才 throw，更早版本直接 abort 进程）、win32/os400 关闭；throw 路径恢复先前 cwd 再落回 child-spawn 兜底。
- **wudao 对照**：无自更新/原地重启面，否。备忘：若做 CLI 自更新，execve + 版本探测 + cwd 恢复三件套是现成参考。

## 逐项分析 — openwork

### O1. 声明式 worlds 全删 → script worlds（#4261, d388bd0e3）★ 本周最大重构

- **机制**：world 从声明式 topology 对象改为**普通可执行 TS 文件**：用 `AsyncDisposableStack` 组合既有原语（server/createAdmin/createOrg/liteLlmPerMemberProvider），结尾调 `hold()` 挂机。核心原语（e16e1211 版，下同）：
  - `hold()`（packages/world/src/hold.ts:49-100）：写 0600 snapshot JSON `{version,kind:"script",name,pid,sourcePath,outputs,stage?,recipeHash?,place?}` → 打印 outputs → 阻塞在 SIGINT/SIGTERM 的 Promise 上，停止时 unlink snapshot。重名启动防护：读旧 snapshot → `process.kill(pid,0)` 活性探测 → 活着就带可执行命令报错、死了顺手清扫。
  - `launchScriptWorld`（script-world.ts:165-230）：前台模式父进程忽略 SIGINT（Ctrl-C 经终端进程组直达 child）；detach 模式 `spawn(detached:true)` + stdio→0600 log + `child.unref()`，然后**轮询 snapshot 文件作为就绪信号**（500ms 间隔、默认 10min 帽）——child 在建快照前退出则倒出最后 40 行日志返 1；超时对进程组 `-pid` 与 `pid` 双杀。快照解析（:33-66）对每个字段做手写运行时校验（version/kind/pid 整数性/outputs 字符串记录），不信任磁盘。
  - **发现不导入**：loader 把 `worlds/*.ts` 分类为 definition|script 时不 import（discovery 保持 import-free），才有了 `if (import.meta.main)` 的 import-safe 脚本形态。
  - 删除面：topology.ts / world-adapter.ts / presets.ts / world.ts 及其测试整体删除——**声明式 DSL 层不留双轨**，66 文件一次性切换。
- **解决什么**：声明式 topology DSL 表达不了真实环境搭建的控制流（条件、重试、按成员构造 provider）；DSL 解释器+适配层成为每次新 world 的税。script world 让"写环境"="写程序"，生命周期交给语言自带设施（AsyncDisposableStack）+ 一个 hold 原语。
- **wudao 是否已有**：**哲学已有、物件没有**。M29 workflow 引擎（packages/cli/src/workflow/vm.ts:1-10）已是同款哲学——"plain JavaScript program, not a DSL; loops/conditionals/matrices come free from the language"——但作用面是**任务管线**（模型任务+journal 重放），不是**环境 fixture**。evals 侧（packages/evals/src/env.ts 只是 .env 加载器；det 套件全用进程内 scripted model；live 套件单次短跑）**没有任何 fixture-world 生命周期原语**。
- **差距假设与成本**：wudao 现在没有需要长驻环境的 live E2E，缺口暂无消费方。当 live evals 升级为"多 agent fleet 在真实 provider/工具环境里跑场景"时，`hold()`+pid-receipt+disposable-stack 就是现成机制蓝本（约 200 行核心）。成本 M，触发条件=live evals 扩面。**注意超越点（用户方法令）**：openwork 的 hold 靠 pid 存活探测判活性，wudao 若引入应考虑 receipt 带 `startedAt`+心跳戳而非裸 pid（pid 复用误判），这是明确的超越面。

### O2. stage 隔离 receipt + plan + 幂等 up（#4275, ce2153331）

- **机制**：
  - **stage**：`sanitizeStage`（stage.ts:4-20）字符集坍缩+**线性**前后缀裁剪（原 anchored regex 被 CodeQL 判 polynomial-ReDoS，长 `-` 串二次复杂度；改索引循环+10k-dash 回归测试），帽 32；`receiptName(w,s)`=`<w>--<s>`；receipt v2 增 `{stage,recipeHash,place}`，v1 仍可读。
  - **recipe**：`recipe(name, build)`/`runRecipe`（evals/packages/env/src/recipe.ts:19-39）——build 收 `{stack: AsyncDisposableStack, place, stage, stageName(base)}`，`stageName(base)=`${base} (${stage})`` 给**实际云资源**按 stage 命名隔离；runRecipe 末尾 `hold({name, outputs})`。stage 解析 env `OPENWORK_WORLD_STAGE` → 默认 `dev_<username>`——多人共用一个云账号互不踩踏。
  - **plan/up 四态**：`planUpState`（cli.ts:175-183）分类 `create`（无 receipt）/`running`（pid 活+recipeHash 同）/`changed|stale`（pid 活、hash 异）/`orphaned`（receipt 在、pid 死）。`up` adopt-or-refuse（cli.ts:215-226）：running+同 recipe →"adopted"（**幂等 up**）；running+recipe 变 → 拒绝并给出 down 命令；orphaned → 清 receipt 重建。`recipeHash`=sha256 **只哈希 recipe 文件字节**（script-world.ts:69-73 注释明言 imported files 不含）——已知取舍：改 import 不改 recipe 文件 = 检测盲区。
- **wudao 对照**：同**目标**的机制已有且更细——workflow journal key=`sha256(prompt+canonical opts)`（journal.ts:152-154），resume 命中=零模型调用，key 不匹配=edit-point 截断；这和 adopt-or-refuse 同构，且把**所有影响模型的输入**都进了 hash（比 recipeHash 的文件字节-only 更完备，可作为超越点对照）。缺口：receipt 四态分类（create/running/stale/orphaned）与 plan 干跑在 wudao 无对应物——journal 命中/截断是二态的。stage/place 隔离对单人开发暂无面。
- **差距假设与成本**：若 O1 触发（live fixture），四态 receipt 分类应一并设计；单独不构成弧。

### O3. E2E 清单→spec-impact 契约 + 覆盖守卫（#4268, 6488f33f5）

- **机制**：`contracts.snapshot.json` 28 个契约，每个 `{id, description, implementation:[文件/目录 glob], specs:[e2e 测试文件]}` + `unmapped` 白名单（带 reason）。三层：
  - **报告器**（spec-impact.mjs）：输入 `--changed-file` 列表 → 契约 implementation 命中但 specs 未变 → `::warning` "Needs attention"+已匹配测试清单；无契约命中 → 可执行建议"add `evals/specs/<feature>.e2e.test.ts`"；`--matched-tests` 为 PR 回归道选测试（**变更的 E2E 测试永远入选**，即使无契约映射）。
  - **守卫测试**（spec-impact.test.ts:115-137）：磁盘上每个 E2E spec 必须被映射或进白名单；映射/白名单不得有死引用；不得既映射又白名单。
  - **契约质量门**（:141-152）：implementation 模式必须解析到真实路径；**forbidden-roots 检查**——契约不得认领 `apps/`、`packages/` 等顶层整目录（强制窄契约，防止"一个契约罩全仓库"让守卫失效）。
  - 附带：`evidence.recordAssertionEvidence(...)` 让测试自证"我证明了什么"。
- **解决什么**：E2E 清单变大后双向失察——改了实现不知道该跑哪个 E2E；新增 E2E 不知道自己在守护哪块实现。契约把两条腿钉在一起且守卫防漂移。
- **wudao 是否已有**：**半有**。`tests/suites.test.ts` 钉死套件数（README："pins the count so it can never drift silently"）——有清单防漂移，但**没有 implementation→suite 方向的映射**：改了 compaction/权限/前缀稳定代码，没有任何东西告诉你"必须看 det-06/det-05/det-xx"。det 套件已 81+，映射缺口随套件数线性变贵。
- **差距假设与适配成本**：可构成弧——`packages/evals` 加 `contracts.json`（src 区域 glob → det 套件清单 + unmapped 白名单）+ 一个守卫测试（复用既有 snapshot/compare 设施）。成本 S-M，收益=评审与夜移回归时"改 X 必跑 Y"从人肉变机械；forbidden-roots 思想直接抄（禁 `packages/core/src/**` 级宽契约）。**超越点**：wudao 的映射可双向生成报告（改 det 套件 → 反查守护的实现域），openwork 只有单向。

## 建议带进裁决的候选

| # | 项 | 类型 | 一句话 | 成本 |
| --- | --- | --- | --- | --- |
| C1 | O3 contracts 覆盖守卫 | **弧候选** | src 区域→det 套件契约映射+守卫测试+forbidden-roots，"改 X 必测 Y"机械化 | S-M |
| C2 | O1+O2 hold()/四态 receipt | 机制蓝本 | live evals 扩面时的 fixture 生命周期蓝本；超越点=心跳 receipt 替代裸 pid、全输入 hash 替代文件字节 hash | M（挂触发条件） |
| C3 | P1 exit barrier | 设计规则 | 未来任何延迟持久化特性自带 exit-owner 清单+finally barrier，禁止策略参数沿调用树传播 | 0（规则） |
| C4 | P2 删除语义 churning | 负空间证据 | 支持 wudao task-scoped 子代理；若做跨会话常驻 agent，删除政策先定型+prompt coverage 测试再动手 | 0（证据） |
| C5 | P4 快照 emit 相等门 | 备忘 | 状态推送面（SSE/agent_status 若改推送）先做序列化相等抑制 | 0（备忘） |

## 已否项（一句话）

- prime-agent：#1945 单次落盘（无大 dump 面，模式一句话已记 P5）；#1946 draft 驱逐（无多 viewer 常驻 draft）；#1631 execve 替换（无自更新面）；#1956/#1961 release 编排（chore）；#1960（并入 P3 作交互回归证据）；#1948/#1920/#1918 等 UI/可见性修复（无 wudao 映射面）。
- openwork：#4273/#4253 Working 计时器验证租约（hosted 产品 UI 状态概念，wudao 本地 server 无此面）；#4267/#4269/#4278 CI 道编排；#4277/#4257 snapshot 保留窗；#4263/#4237/#4249 等 web UI 修复；#4220 CodeQL 修复（细节并入 O2 的 ReDoS 教训）；#4260/#4233 等服务端修复；docs ×2。
