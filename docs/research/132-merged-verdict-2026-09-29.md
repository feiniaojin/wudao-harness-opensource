# 132 — 四源增量调研合并裁决（zcode + codex + cua/Octop/deepagents + goose/OpenHands/MiMo/DeepCode）

> 2026-09-29。输入：123（zcode 深度）/128（codex +90）/129（四仓 +38）/130
> （三仓 +137）。本文是合并实现序——详细机制与出处见各 digest。

## 实现序（已定）

**P0 真 bug 与安全（已落 @本提交批）**
1. ✅ formatTokensK M 档（129-1，真 bug）
2. ✅ monitor 注入框架闭合标签中和（129-2，安全）
3. ✅ git 调用硬化 fsmonitor/diff.external（129-4，安全，7 调用点）

**P1 产品面（本批）**
4. **defer 闲时车道**（123-1 ★★★★★；设计 131 号已备；融合 130-D3「后台
   只读起源范围」：闲时轮对 origin 会话只读语义评估并入弧 C）
5. **/context-doctor 注入账单**（130-D1：按构成分列 token 账单——system/
   memory/skills/工具 schema 含 MCP/对话，与 canonical serializer 同口径；
   与 ctx meter 互补：meter 报水位，doctor 报构成）

**P2 长程任务纵深（下批）**
6. **read_session 整会话预算读取**（123-2：24k 预算分块选读+引用提取；
   continue_task 交棒后的全文通道）
7. **(调用,结果) 对级无进展台账**（129-3：A,B,A,B 同果交错停滞对轮级指纹
   盲——对级 resultKey 与 121 车道共用一条 MetaNote 互斥）
8. **resume 暖前缀**（128-2：无 generate:false 时 canonical 字节预组装+
   max_tokens:1 暖前缀缓存——「暖前缀重放」从压缩补偿泛化到 resume 车道）
9. **per-chain 压缩所有权**（128-3：压缩器只许压自己拥有的链，sidechain
   证据跨 autocompact 不丢）
10. **mailbox Notify≠Steer**（128-1：InterAgent 通信只记账不唤醒——
    LaunchAgent/quota 事件的输入分层）

**P3 评估/融合项（池）**
- Final Critic Loop（123-3：todo 板当工作项表，critic 验收维度吃长任务纪律
  弧的验收标准）— 需求实证后立项
- jev-use 有界决策环 + WalkBudget（130-C1/C3：电脑操作 AX 候选 ID+risk 集
  +oracle 验证）— computer-use 大弧，单独立项
- branchGeneration 迟到围栏（123-4）+ microcompact idle 触发（123-5）— 小修
- 懒加载工具 names-first 摘要（128-4）+ 大目录重注入纪律（128-5）— defer
  工具面落地时顺带评估
- idle 会话原子重建（130-C4）+ cron until/grace/GC（130-D2 部分）

**结构性免疫裁决（09-29 勘察定谳，不立项——记档防复勘）**：
- mailbox Notify≠Steer（128-1）：我们的五条 idle seam（cron/peer/monitor/
  childMail/detach）全部「idle-才-火 + 用户亲手武装」（定时任务/监听/子邮件
  都是用户显式托付的产品线，不是 spam 通知）；错过火在 boot 合并为一次
  （applyMissedFire）；后台完成走拉取式收集（agent_await）不推写对话。
  codex 的「纯通知永不再触发采样」在我们的产品语义下=破坏托付线——分层
  不引进。
- branchGeneration 迟到围栏（123-4）：完成回写走 registry onSettle（记账）
  + agent_await 拉取（模型在哪个 turn 调它就落在哪条链——结构上不可能写
  错）；detach 车道是会话域（fork 出的新会话不带旧车道）。围栏要防的竞态
  在我们的架构里没有对应的写路径。

**跳过（已等价，防再立项）**：129-5 的 16 项 + 130 的 C2/D6/O3/O4 等——各
digest 已列明。

## 分岔裁决记录

- **流抢占丢弃式 vs codex 保留式**（128 报告#8）：我们保留丢弃式（124b 的
  codex instant_interrupt 语义是有意引进——被弃 partial 不进模型上下文是
  M24 声明，MetaNote 告知模型）。不改。
