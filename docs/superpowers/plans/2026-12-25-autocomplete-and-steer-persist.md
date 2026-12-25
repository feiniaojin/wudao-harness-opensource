# task-autocomplete（裁定 C）+ steer 落盘 实施计划

Specs：docs/superpowers/specs/2026-12-25-task-autocomplete-design.md（含 steer 落盘节）

## Global Constraints
- 权限卡两档都停（永不自动应答）；cap 20 防打转；M24 声明冷轮账
- 每任务红测→绿+tsc→提交；改 core/engine 源码后重建对应 dist 再跑 cli/evals
- 收口清单：棘轮帽 + evals 快照 + 契约族（连环烧教训）

### Task 1: steer 落盘（数据丢失优先）
- 定位（已探 12-25）：steer 注入缝 = lanes.ts take()（queueRef.shift → loop 的
  steering drain「appends each text as a plain user message」）+ loop.ts 内 drain
  消费。**已探明（12-25 二轮）**：loop.ts:2372 steer drain 确实
  `state.messages.push({role:"user"})` ——普通 user 条目应经 persist 链落盘。
  剩余疑点收窄为三：①用户实际措辞≠grep 词（「总结当前/总结一下」零命中
  可能是措辞差）——重验时按时间段捞全量 user 条目；②steer_held 路径
  （回答已收口→持留→M14 fallback 新轮）的持久化；③web 的 ⌛ 排队气泡
  路径（busy 提交本地泊车→idle 重发）是否真重发。三路都要实锤再动手。**三轮实锤（12-25）**：真实会话
  （01a286ce）全量 user 条目核对——busy 期 steer 指令（「第15章呢，剪辑
  完成了吗？」×3 等）**全部在盘**——①措辞差排除，loop drain 持久化正常。
  剩余两路：steer_held（回答收口后持留→M14 新轮）与 web ⌛ 排队重发——
  且「总结类指令+回答消失」未在该会话复现（可能另一会话/另一措辞）——
  **需用户复现路径**（哪个会话、原话）或实机复现后再动刀，避免盲修
- 修：steer user 消息按普通 user 条目 append 主 JSONL；模型对 steer 的回答按普通
  assistant 条目 append；web 侧 steer 问答渲染为可折叠卡（CmdChangeReceipt 同款壳）
- 红测：busy 中 steer「总结」→ JSONL 含该 user 条目 + assistant 总结条目

### Task 2: autocomplete 判据纯函数（core）
- `shouldTaskContinue(messages, mode, pendingPermission, count)`：end_turn 形尾 +
  board 有 pending/in_progress（parseTodoBoard）+ 项数≥3 + 无权限卡 +
  count<CAP(20)；mode 语义：auto=真（含实质提问也续）；workspace/ask/plan=尾消息
  需为空 end_turn（无实质提问——文本非空但无问号/非「确认/需要你」形）
- 红测族：7 钉（spec §测试）

### Task 3: run settle 接线（engine）
- agent-driver 的 run 收束缝（切片续跑 continuation 同族位）：判据中 → 注入
  internalContinuation（文案含 board 首个 pending 项）→ 新 run；cap 耗尽 →
  硬停+中文提示（「任务续跑已达上限——board 尚有 N 项未完…」）
- 红测：auto 档 board 未完 end_turn → 第二 run 自动起（internalContinuation 打标）；
  workspace 档实质提问 → 零注入；权限卡 → 零注入

### Task 4: 收口
- 全包测试 + 棘轮 + evals + 契约族；装机实机验证（大任务不中途停 + steer 总结可回看）
