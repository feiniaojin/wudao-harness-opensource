# 大任务不中途停（task-completion auto-continue）设计

日期：2026-12-25 · 状态：用户裁定 C（护盾联动——更正自误选 A）

## 问题（调研实锤）

大任务只完成几个子任务就停：7 次停止全是 user-abort（手动），零次轮数/预算杀。
三模式：A 模型 end_turn 提问（"需要你确认"）run 自然结束、B 权限卡挂起、
C 用户看着"卡了"手动停。根因：**run 结束 ≠ 任务完成，harness 没有"任务未完
就续跑"的机器**——切片续跑只管 maxTurns，崩溃恢复只在重启触发。

## 用户裁定

**C 护盾联动**（用户裁定 12-25，更正自误选 A）：续跑激进度随护盾档位——
**auto 档**=全自动续跑：任务板有未完项 + 无 pendingPermission → run 自然
结束时自动注入内部续跑（internalContinuation 同款），预算窗重置续跑；
**workspace/ask 档**=只灭假停：空 end_turn（无实质提问无理由）且 board 未完
→ 续跑；有实质提问 → 停（用户回答）。**权限卡在两档都停**（安全边界）。
plan 档同 workspace。档位读 activeSession.mode（会话级——护盾档已是会话
级状态，不引入第二真源）。

## 设计

### 触发判据（run settle 处，纯函数可测）

run 以 end_turn 自然结束（非 abort/非 steer/非权限挂起/非错误）时：
1. 解析当前 todo board：存在 pending/in_progress 项（未完信号）
2. 无 pendingPermission（权限卡是合法停）
3. 用户原始指令是"大任务"形（board 项数 ≥ 3——小任务不触发）
4. 续跑计数 < TASK_CONTINUE_CAP（防真死循环，缺省 20——20 次续跑足够任何
   大任务，超过说明模型在打转，硬停+提示）

四条全中 → 注入 internalContinuation（文案含 board 首个 pending 项作为
续跑锚点）→ 新 run。

### 停止出口（不变）

模型 end_turn 且 board 全 done/无 board → 正常收工；权限卡 → 停等用户；
用户 abort → 停；错误 → 既有错误路径；cap 耗尽 → 硬停+中文提示
（「任务续跑已达上限——board 尚有 N 项未完，请检查是否需要新指令」）。

### 与既有机器的关系

- 切片续跑（maxTurns 边界）不动——两缝正交：轮次边界续跑 + end_turn 续跑
- crash-recovery 不动——那是进程级恢复，这是 run 级续跑
- 空末 guard（emptyFinal）不动——那防空白收尾，这管 board 未完

## 测试

1. auto 档：board 有 pending + end_turn → 注入续跑（internalContinuation 打标）
2. workspace 档：board 有 pending + 空 end_turn → 注入；实质提问 end_turn → 零注入
3. board 全 done + end_turn → 零注入（两档同）
4. pendingPermission → 零注入（权限卡优先，两档同）
5. board < 3 项 → 零注入（小任务）
6. 连续 cap 次 → 硬停+提示
7. abort/steer/错误 → 零注入

## 非目标

- 权限卡自动应答（安全边界，永不）
- 跨进程续跑（crash-recovery 已有）
- board 语义变更

## 关联报障（同弧收下，未实施）：steering 总结被吞

用户场景：任务执行中发 steer 指令「总结当前工作」→ 模型总结、用户看到了
→ 主任务续跑、新消息到来 → **总结内容看不到了**。

**已定位（B 实锤，12-25 grep）**：主 JSONL 里 steer 指令「总结当前工作」
**零命中**——steering 的 user 消息与模型的总结回答**都没落盘**，只在
live 流渲染过（帧覆盖后无处回看）。持久化缝丢数据，非 UI 沉没。

修法（下轮实施）：①steering user 消息按普通 user 条目落主 JSONL
（steer 注入是投影面——持久化不随投影走）；②模型对 steer 的回答按普通
assistant 条目落盘；③web 侧 steer 问答渲染为可折叠卡（常驻，不随帧冲）。
与 M24 前缀纪律的交互：steer 条目落盘=append-only 尾部追加，缓存代价=
一次冷轮（与切片续跑同账，可接受——数据不丢优先于缓存）。
