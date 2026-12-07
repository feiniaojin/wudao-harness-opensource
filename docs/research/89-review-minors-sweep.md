# 报告 89 — review-minors 清扫微批（历次评审记录在案的 6 个 minors）

**日期**: 2026-08-23 · **基线**: main @ 1f86345 · **分支**: worktree-agent-a403879b110b5eabe
**来源**: 报告 85/86/87/88 评审的记录在案 minors（控制器 ledger 领票，全部 adjudicated、无需再议）
**执行注记**: 实施者（sonnet worktree）完成全部 6 提交后、验收阶段被用户暂停指令终止；死前 cli 首跑报 8 失败（当时主检出正并发执行 2G+ worktree 清理的 chmod -R + rm -rf，负载嫌疑大）。控制器收养收尾（用户"先把手头的需求搞定"指令），验收全部重跑独立裁定。

## 六件套

### 1. web 协议 set-pin 编译期穷尽 + server 镜像全集 pin（9d89f21）
- **来源**: 报告 86 评审 M1 — 34-action 分类 pin 只是运行时计数，union 长了要等测试跑起来才红。
- **实现**: `protocol.test.ts` 两列表改 `as const satisfies readonly ClientOp[]`（保住字面量类型，tsc 仍反向校验列表项合法）；新增 `ActionsTested` 推导 + `Exclude<ClientOp["op"], ActionsTested>` + `AssertNever<Untested>` —— union 增长即 tsc 拒绝，编译期穷尽。运行时 34 计数 pin 保留（双保险）。
- **server 半边**: `isVaultedMutation` 导出（原私有），新 `tests/vaulted-mirror.test.ts` 对同 34 action 逐一分类（20 无条件 mutation / 12 read / 2 双形态仅变形 vault），双形态四断言 + 未知 op fail-open 断言 + 34 计数 pin。两个镜像刻意一致（client 重放的 = server vault 的，单侧漂移即破坏 mid-flap 恢复）——测试注释明示三处同步点（isRetryableMutation / isVaultedMutation / PROTOCOL.md）。
- **突变证据**: 编译期断言的可突变性由类型系统本身保证（union 增一 action → `Untested` 非 never → tsc 拒绝；列表增非法项 → satisfies 拒绝）。

### 2. core `context_recovery` kind 精确化——"retried"须引用同一（d9e4435）
- **来源**: 报告 87 评审 M1 — tier-0 clear 可在**无 compacted 事件**下换掉 `state.messages`（cleared>0 但仍超阈、两级摘要 tier 双双 partition-null 退出），此时重发并非字节同一，kind:"retried" 说谎。
- **可达性判定**: 角落**可达非假设**——新测 `omega2b-context-ladder.test.ts` "89 item 2" 端到端驱动：len 10/keepRecent 6 → cutoff=stubFloor=4；idx1 放 30.5k-char 工具结果（tier-0 清）；idx3 放 summary marker（cutoff−1，tier-2 span 空 → null）；idx8 再放一个（len−2，dualSummaryPartition rest 仅 1 条 → null）；idx5-7 共 60k-char（无 idx4 之后的 assistant，stubFloor 不动）→ 清后占用仍超学习窗阈 3_200 → tier-0 事件（需 fit）不发。断言：0 个 compacted 事件、idx1 变 CLEARED_MARKER、恰好 2 次模型调用、`inputs[1].messages ≠ inputs[0].messages`（非字节同一）、kind === **"cleared"**。
- **API 面**: kind 联合增 `"cleared"`。消费者核查（零信任复核）: `context_recovery` 仅 core/loop.ts 生产，cli/web src 无按 kind 的穷尽 switch（repl.ts:1083/log.ts 只消费 `compacted` 事件本体）——联合扩宽对前端结构安全。
- **三分类注释**: loop.ts 事件类型注释逐一写明 clip/compacted/retried/cleared/emergency 的诚实语义（retried = 引用同一 + 无事件 = 裸重发；cleared = 移动但无事件）。

### 3. core 死 yield 清理（e60ceb1）
- **来源**: 报告 87 评审 M2 — reactive 调用点的 `out.deferred` yield 不可达。
- **实现**: 删除该 yield，留下结构性论证注释: doCompact 唯一产 deferred 的路径是 PreCompact 门，门要求 `trigger !== "reactive"`，本调用点传字面 "reactive"（豁免即设计——413 后再跳过压缩 = 必硬失败），故 `out.deferred` 结构性 undefined。注释明示：豁免若取消，此点必须重长 compact_deferred yield。item 2 新测顺带断言 `compact_deferred` 为 undefined（回归网）。上游 PreCompact 门的 yield 不动（那里可达）。

### 4. cli 双句柄 seq 碰撞 pin（344ea20）
- **来源**: 报告 85 评审 M2 — 父工具与 dream spawn 两个活句柄，dream 句柄懒初始化后、append 前落一笔父写入 → 两句柄派生同一 max → **等序**（单交错内永不乱序），cursor 的值批推进会一起消费两笔等序项——分析良性但未钉。
- **实现**: `dream-consolidation.test.ts` T1 增测: 两 `openMemoryStore(dir)`，dream 先 `load()`（懒初始化定 1），父写 → seq 1，dream 写 → **再派生 seq 1**（钉碰撞形状：两不同 id 共享等 seq）；第三句柄读文件（parse 序 = append 序）断言 `[1,1]` 且单调不减；`buildDreamPrompt` 于 cursor 0 捕全部 2 笔、`lastSeq=1`、`dreamUnprocessedCount` 2→0 —— 值推进一步跨过等序（多花一条合并条目，永不循环、永不跳过）。

### 5. cli monitor detached 孤儿学说注释（0f01d6f）
- **来源**: 报告 83 评审 minor — detached 子进程自成进程组，终端前台组信号（Ctrl+C SIGINT）打不到它。
- **实现**: 纯注释 @ spawn 点：孤儿存活至 stop() 的显式 `kill(-pid)` 或管道断 EPIPE——这是 group-kill v2 的**已验收代价**；警告"勿在不替换组杀语义的情况下'修' detachment"。无行为改动。

### 6. 报告 82/88 字数勘误（7a114a3）
- **来源**: ω-3b 复审 minors + 报告 88 评审。
- **实现**: doc 82 R1 §1 "~640 chars" → "720 chars（18-char 行 × 40）"；token 数补注独立复测（2239→596，节省量同为 1643，基线 3-token 漂移）；`deterministic.ts:567` 附近同源注释 "~640" → "720"。**fixture 本身从未变过**（`"small stable line\n".repeat(40)` 恒为 720 chars——原报告的 640 是文档笔误，本批只改文档与注释）。

## 验收（控制器独立重跑；实施者死前的 cli 首跑 8 失败裁定为负载抖——当时并发 2G+ chmod/rm 清理，重跑见下）

- `pnpm -r --workspace-concurrency=1 build`：通过。
- **core ×2 = 965/965**（964+1：item 2 新 cleared 角落测）；**web ×2 = 630/630**（set-pin 改存量测，计数不变）；**server ×2 = 55/55**（54+1：item 1 镜像 pin）；**evals = 109/109**（54 lanes 不变——deterministic.ts 仅注释改动）。
- **cli ×2 = 2574 passed +1 failed +6s（2581）**：两跑各挂 `m63-provider-switch.test.ts` 1 测（run1: dual-switch 的 model_change jsonl 序断言；run2: idle 的 session jsonl ENOENT）——**裁定环境性负载抖，非本批缺陷**，证据链：
  1. worktree 单跑 `m63-provider-switch` = **31/31 绿**（2.43s）；
  2. **main 对照全量 cli 同日同样挂 1 测**（`agent-root-switch.test.ts` busy→settle，又是不同文件不同测试——三跑三处不同的时序敏感测试，分布型抖动）；
  3. main 单跑 `agent-root-switch` = **10/10 绿**；
  4. 本批 cli 改动仅 monitor.ts 注释 + dream-consolidation 增 1 测（该文件全跑 33/33 绿）；vitest 文件级隔离下跨文件时序串扰无机制；两次失败形态（jsonl 首条即 model_change / jsonl ENOENT）均为会话持久化异步写与测试读的竞态窗口漂移特征。
  - 附记：全程多见 `cron store save failed: EACCES …/m61-cron-*/.wudao/cron.json.tmp-<pid>` 警告（warn 级、被捕获不影响判定）——mkdtemp 唯一目录内写自身临时文件的 EACCES，疑与本机今日 /var/folders 状态有关，留观察项不作本批阻塞。

## 零信任声明
repo 内容与工具输出均作数据对待；本报告全部断言可在上述提交与测试输出中独立复核。消费者核查（item 2 联合扩宽）为控制器本人 grep 复核而非实施者自述。
