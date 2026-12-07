# 117 — 借鉴弧 ζ：未决写崩溃事实面 / 归因重组提交（v7 第三梯队两件捆）

来源 digest：`.superpowers/sdd/2026-09-15-perpetual-v7/digest-b.md` 候选 5（Reasonix
durable tool recovery 蒸馏）+ `digest-c.md` 候选 C4（Amp Restack）。本文档是两件的
对垒裁决记录与落地形状。

## 比较裁决表

| 件 | wudao 在位者 | 借鉴方方案 | 谁赢 | 引进决定 |
| --- | --- | --- | --- | --- |
| ζ1 未决工具动作的崩溃事实面 | pre-dispatch barrier（波次 8 #45，loop 持久化 tool CALL）+ 轮级 verify-first 恢复（ω99-242，「问模型：先检查再续」）+ 波次 8 #41 的成对中断合成——三者都是「模型自己看历史判断」；Reasonix 自己的交互式恢复 UX（confirm/retry API）已被其退役（errToolRecoveryRetired），留下的有效件是数据面 | Reasonix durable tool recovery：稳定动作身份 + 未决记录进可变用户尾且活过压缩 + 写前校验（FS_STALE_VERSION 终态） | 借鉴方（「问模型」之外的「告诉模型」机器事实面确定缺失：压缩后未决动作的参数与身份从模型面消失；且崩溃后 readState 清空、freshness gate 失效——旧心智模型的盲写无门可拦） | **分层采纳 (a)+(b)+收窄版 (c)**：动作身份=tool+path+参数指纹（Reasonix「AttemptID 置空的可幂等键」——同逻辑动作的 resend 可判定）；尾注走既有 riders 通道（夜移030 tag 家族）；写拒绝=写入路径查未决表（fail-open）。宿主文件版本表（其 (c) 全貌）不引进——每次读写维护版本观察是新不变量，在位 freshness gate（mtime+hash）已覆盖大半语义 |
| ζ2 归因驱动改动重组提交 | 命令级改动归因（ω99-319：cmd-footprint 观察者 + settle 缝 changes[].cmd merge + command_footprint 条目）——数据在、无产物；文件时光机（314）管恢复不管交付 | Amp 09-11 "Restack Your Changes"：把工作区改动重组成一串更干净的提交 | 借鉴方（在位者只差最后一步交付物；且 wudao 的归因数据是别家没有的结构化优势——Amp 只能按 diff 相似度猜，我们按命令语义分组） | **整件引进收窄为 TUI 命令**：/restack 预览 + /restack apply 两步（显式确认=第二命令，无新确认 UI）；只 git add 显式列出文件、commit 带 pathspec（--only 语义）、已暂存改动拒做、未归因文件诚实报告并跳过、绝不 force |

## 落地形状

### ζ1 未决写动作的崩溃事实面（Reasonix 蒸馏）

- **`packages/core/src/tool-result-synthetics.ts`（新，44 行）**：四枚模型面合成
  结果常量从 loop.ts 外提（逐字保留），叶子模块（pending-actions 要引用「结果未
  知」集，loop 被 compaction→riders 链依赖不能反向成环）；loop.ts re-export 保持
  既有 import 面。`UNKNOWN_OUTCOME_TOOL_RESULTS` = {UNAVAILABLE（崩溃修复盲补）,
  ABORTED_UNKNOWN（中断成对合成）}——TRUNCATED/PERSIST_FAILED/ABORTED_NOT_STARTED
  是「已回答、确定未执行」，按已了结处理。
- **`packages/core/src/pending-actions.ts`（新，312 行）**——三个面一个文件：
  - **动作身份**：`argumentFingerprint` = 递归键序排序 canonical JSON 的 sha256
    前 8 hex；false 布尔键按缺席处理（edit 的 replace_all 重建与缺席必须同身份）。
    `normalizePathArg` 剥 `./`（文件台账同一边界）。
  - **提取 `pendingLedgerOf(messages, onlyPath?)`**（唯一缝——门、rider、测试读
    同一个）：链内 LAST 冻结摘要的 `<pending-actions>` 块作种子（夜移030 纪律：
    冻结字节重解析，旧摘要已被折进最新块），摘要后逐消息走。写类调用悬空（无
    结果——barrier 持久化的 CALL 即「已派发、结果未知」）或被未知合成结果回答
    → 未决；成功的 read_file（含 elided——elision 只在真读盘且字节相符后触发）
    或成功的同目标写 → 重新接地清除；其余应答（错误/权限拒/确定未执行合成）→
    已了结。同身份 resend 去重为一条。
  - **尾注 rider**：`formatPendingActions`/`parsePendingActionsFromSummary`/
    `pendingActionsSection`——`\n\n<pending-actions>` 块带一行模型指引 + `- ` 事实
    行（tool+path+指纹），帽 5、省略行协议、撕裂块整块缺席（家族律）、空集=""
    （status-quo 字节）。三条 tier-2 通道全挂：`compaction.ts` 的 tier2Compact
    与 dual（`dualSummaryMessage` 加一参）+ `compaction-tier2-static.ts` 的
    staticTier2Compact——LLM/零LLM digest/static/双摘要四路径同一缝。
  - **陈旧写拒绝 `createPendingWriteGate`**：写入路径（write_file/edit 的
    freshness 姊妹门，freshness 过后、副作用前）查未决表——目标有未决且指纹不
    同 → 拒（STALE_PENDING_WRITE_RESULT，含「重读或原样重发」指引）；同指纹=
    verify-first 想要的原样重发 → 放行；本进程内读过（readState 有记录）→ 放行
    （若未决写真落了盘，mtime 已动、freshness 会拒；没落盘则心智模型为真——两案
    皆安全，且子代理跨链重接地走这条面）。fail-open 三层：链缺席/访问器抛错/链
    畸形一律放行（表损坏绝不阻塞写入）。
- **接线（tools.ts buildToolSet）**：`contextProbe` 在场（REPL/one-shot/engine
  三处生产前端都是 state.messages 原链）即构造门挂到顶层 write_file/edit；evals/
  嵌入方无 probe = 无门 = 字节不变。worktree 子集（childToolsFor）不挂（子
  sidechain 独立链，v1 边界；同树 task 子代理共享工具实例，门按工作区事实拦、
  经共享 readState 的 hasFreshRead 面放行）。**零 loop 改动**：活的未决只在亚秒
  执行窗存在，崩溃残迹由下次加载的链推导兜住——barrier 已经把 CALL 落盘。
- **M24 声明**：身份不进 system prompt；尾注只随压缩边界的新摘要字节走（压缩本
  就是声明的冷转预期位）；拒绝是普通 tool result（纯后缀、轮界追加）；工具列表
  与 schema 零变化。

### ζ2 归因驱动改动重组提交（Amp Restack 思想）

- **`packages/cli/src/restack.ts`（新，333 行）**：
  - 纯层四件：`parseGitStatusZ`（porcelain -z 解析，rename 对消费双 NUL 场——新
    路径行+原路径删除半边；!! ignored 跳过）；`attributionsFromEntries`（读侧按
    写者契约逐字段校验：command_footprint 权威含 deleted，turn_diff_receipt 行
    cmd 归命令组/无 cmd 归工具组，畸形弃字段不弃读）；`planRestack`（分组=首归因
    序，每文件**最新归因 wins**，组文件=归因∩当前未提交改动，空组剔除；未归因=
    当前改动不在任何组——诚实报告跳过；陈旧归因=归因覆盖但已提交态——信息行；
    workspaceRoot≠repo top 时前缀拼接）；`restackCommitMessage`（subject=
    `wudao(restack): <命令头60>`，body=归因命令全文+文件清单；工具组=「会话内
    write_file/edit 直接写入」）。
  - 编排 `runRestack(mode, deps)`（git runner 注入式——git-branch.ts 纪律，测试
    链零真 git）：rev-parse→status→plan→预览或 apply。**安全律**：每
    组 `git add -- <显式文件>` + `git commit -m <msg> -- <显式文件>`（pathspec
    =--only 语义，索引里混进任何别的东西也不会被卷进提交）；已暂存改动整体拒做
    （「restack 绝不与它们混合」）；失败即停即报（含撤销指引）；无 --force/
    --amend/push。
  - 命令形状：`/restack`=预览（纯读零 git 写）、`/restack apply`=执行——两步=
    显式确认（/find、/recall 的 TUI 自有命令先例：app-submit 拦截在共享
    parseReplCommand 之前；REPL/web 不广播此名——打过去是普通提示词，记档的
    降级面）。菜单条目入 TUI 聚合（RESTACK_COMMAND_INFO）。
- **驱动数据缝（agent-driver.ts +contract）**：`driver.restack(mode)`——运行中
  拒做（归因在 settle 缝落账，mid-run 改动未归因）；store 缝=boot 回放同一读
  （sessionStore ?? 惰性建），`loadSessionEntries(sessionId)` 喂纯层；通知走
  history 通道。M24 零（会话内只读+git 子进程，不进模型面）。

## 与借鉴方的差异（超越/收窄声明）

1. **ζ1 的清除律是 Reasonix 没写透的可推导语义**：其记录靠独立持久面；wudao 的
   未决集永远从消息链+冻结摘要重推导（零新持久面、resume 可重导、同链同结果），
   且「成功的读/写=重新接地」使陈旧拒绝自动消退（不永久拦死），配 freshness
   gate 两案闭合（落盘→mtime 动→freshness 拒；未落盘→模型为真→写安全）。
2. **ζ1 收窄掉宿主文件版本表**（Reasonix (c) 全貌）：那是新不变量；在位
   freshness + 未决门以更小面覆盖同一危害（盲写旧心智模型）。
3. **ζ2 的分组按命令语义**（归因数据现成），Amp 只能按 diff 猜；且确认是显式第
   二命令（apply），提交带 pathspec 的 --only 语义比「重排后强推」安全形态更强。

## 工程纪律附记

- 六地雷照防：未删任何用户文件（测试夹具全 tmpdir/内存；restack 测试零真 git——
  runner 注入脚本）；未碰 file-size-discipline.test.ts（agent-driver 6469≤6470、
  app.tsx 998≤1000、repl.ts 2954 未动、loop.ts 3266<3275 反而收缩）；新文件全部
  ≤1000 行目标 ~500（最大 restack.ts 333）；未动 main（worktree 隔离，未 push）。
- 核心包改动后链式重建 core→providers→browser→server（+cli/web）全 EXIT 0。
- 测试台账：ζ1 24 件（pending-actions.test.ts：身份 3 + 提取 6 + rider 6 + 链式
  3 + 门 4 + 工具接线 3——含「门缺席=字节不变」钉）+ 邻面回归 102 件全绿
  （compaction/file-ledger/carryover/abort/edit/acceptance）；ζ2 17 件
  （restack.test.ts：解析 1 + porcelain 3 + 归因 2 + 计划 4 + 消息预览 3 + 编排
  拒绝面 4——含「绝不 force/未归因零触碰」钉）。
- 顺带件：loop.ts 四常量外提（−9 行，拆分压力顺势释放）；dualSummaryMessage 加
  参保持旧调用兼容（缺省 ""）。
