# 106 — session projection 宪法线（ω99-51 试点落下）

> 状态：**决策记录（宪法线）**。来源：dsh 候选 5（session 投影 seam），队列 105 §3 池 12 立案，
> 控制器裁决先做 pilot（宪法线 + todo 单域）。基座：
> `packages/core/src/session/projection.ts`；首个注册单元：todo fold
> （`packages/core/src/session/todo-projection.ts`）。验收测试：
> `packages/core/tests/o99-51-session-projection.test.ts`。

## 1. 问题（为什么要有这条线）

每个需要「从日志派生的会话态」的域都在自造机器：todo 靠 `parseTodoBoard` 回扫
（plan-review 消费族），标题靠 `session_name` entry + `sessionNameSource`，goal 靠
专属 entry + `restoreFromEntries`。冷恢复/重连时各域各自全量重扫。dsh 的教训（RFC
逐句对应 wudao 现状）：**每域自造机器的累积成本在第三、四个域时爆发**——第四个域出现时
又要改第四次消费者代码、再发明一次订阅/通知/快照语义。

宪法条款（触发线）：

> **第四个「从日志派生的会话态」域出现之前，必须走 projection seam**
> （`defineProjection({key, init, apply})` + `createProjectionDriver`），
> 禁止再造回扫循环 / 专属加载入口 / 专属 entry 读取机器。第一个域（todo）已经迁移：
> 它是模板，不是特例。

## 2. 现状三域盘点（2026-09-05，@ω99-51）

| 域 | 现行机器 | 状态 |
| --- | --- | --- |
| **todo** | `parseTodoBoard` 回扫族：plan-review 消费（`lastTodoBoard(state.messages)`，3 调用点）+ resume 视图逐轮渲染 + loop 门内回扫 | **已迁 seam**（plan-review 3 消费点读 driver 快照；resume 逐轮渲染与 loop 门保持原样——见 §3 裁决） |
| **标题** | `session_name` generic entry + `sessionNameSource(await store.loadSessionEntries(...))` | 未迁；第四域条款生效前按需迁 |
| **goal** | goal controller 的专属 entry + `restoreFromEntries` | 未迁；同上 |

即时解析点（**永远不迁**）：`agent-driver.ts` 的 `parseTodoBoard(ev.result)`——
工具结果事件流上的即时消费，非回扫。迁移它会引入时序耦合，零收益（控制器 T0 已裁）。

## 3. wudao 对 dsh 的适配裁决（本仓实测，非照搬）

1. **fold 吃 live 消息链，不吃 raw JSONL entries**（T0 结构性裁决）。实测四类分叉使
   raw-entry fold 永远不可能与消费者逐字等价：(a) 消息持久化是前端所有
   （`tui/app.tsx → persist.ts selectMessagesToPersist → store.append`），driver 无统一
   消息写缝；(b) summary marker / microcompact stub / clear / emergency / skill-pruned
   标记**不落盘**（runtime 再导出）——文件 ≠ `state.messages`；(c) 分支
   （`resumeChain` + `activeBranchLeafKey`）与 rewind 只在投影后链上成立；
   (d) tier-2 压缩**原地整体替换** `state.messages` 为
   `[…prior, summary, restoredBoard?, …, …rest]`。因此接线原语是**数组引用同步**：
   引用变（加载/rewind/压缩替换/分支切换）→ `reset()` + 全量 refeed；同引用增长
   （loop 原地 push）→ 喂尾部。等价性由构造保证（fold 永远吃消费者实际扫描的同一序列）。
2. **无 Schema.parse / 无 stateVersion**：wudao 无 zod 文化，fold 内用 TS 类型 + 防御
   （非 string content / 不可解析 → 返回原引用，第一层门免费跳过）；格式换代走
   ω99-47 版本门，不占本缝。
3. **整值事件规则**：JSONL 消息天然整值；apply 返回**完整后态**（非增量），状态转移
   平凡便宜。
4. **双层 Object.is 门**：第一层——apply 返回同 state 引用 → 跳过（asOfSeq 不动）；
   第二层——快照引用不变 → 不发布。订阅通知携带完整后态快照。
5. **监听器失败隔离**（events ≠ hooks DNA）：订阅者是观察者，抛异常绝不影响 feed。

## 4. checkpoint / 缓存推迟的理由

resume 本就全量 `loadSessionEntries` + 链投影（O(n)），seam 的 reset+refeed 与今天
回扫同阶、常数更小（fold 是 O(1) 判定 vs 回扫平均扫半程）。**增量 checkpoint 等长会话
疼痛实测后再上**（YAGNI；且 checkpoint 绑定格式代的问题在 dsh 需要一整版迁移——wudao
先用 ω99-47 门，真需要时再设计）。当前消费点全部在 run 边界（plan run 落定、
resume 投影），无 mid-run 消费者，live 订阅的价值等第一个真实 UI 消费者出现再兑现。

## 5. 语义边界（红线，永久有效）

- 三消费点行为零变化：等价性对拍（acceptance 1）+ 既有测试零改动全绿（acceptance 4）
  钉死；即时解析点不动。
- 回扫语义逐字保留：压缩边界后的 board 保真 = tier-2 `restoreBoardFromSpan` 产出
  `(restored)` 后缀 user 消息（仍可解析）；microcompact stub（`[compacted …`）不可解析
  → 老板被 stub 后落到更早的板——fold 吃替换后链即自然复刻。
- 无新 env / 无新配置面 / 无新依赖：基座零 import（`projection.ts`），测试以行数 +
  import 断言钉死（≤150 行）。
- 基座不触碰 session store 读写路径：只读 feed 由 cli 接线，driver 永不持有 store。
