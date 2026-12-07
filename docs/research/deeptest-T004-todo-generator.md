# 深测 T004 — todo 板生成器（工作集生成治理）审计（2026-09-30）

> 模型口径：minimax-code / MiniMax-M3（用户令：深测不用 deepseek 用 minimax）。
> 运行：11m44s · 61 次模型调用 · 57 次工具。审计员写了三族探针（判定序矩阵 /
> settle-arm 状态机 / 边界），在仓库内迭代到全绿后于 goal.ts 挂载位审查中途
> 到达轮帽——挂载位三问由开发侧设计审查收口（见 §3）。

## 1. 审计对象

| # | 文件 | 面 |
|---|---|---|
| 1 | `packages/core/src/todo-generator.ts` | 治理四闸（frontier 帽 / 新完成门槛+首扩豁免 / 轮数帽 / 无增长熔断→显式封盘） |
| 2 | `packages/cli/src/goal.ts`（"133 #4" 块） | not-yet 组装 + lastBoardCensus + closeGoal 重置 |
| 3 | `packages/core/src/tools/todo.ts` | 板契约参照（头行权威 + marks 行） |

## 2. 探针结果（48 断言全绿，已收编为永久钉）

- `arc133-todo-gen-matrix.test.ts` — 判定序穷举（census × state × policy 关键
  组合）：五类 suppressed 与 expand 互斥、优先级正确（封盘帽先于资源闸）。
- `arc133-todo-gen-statemachine.test.ts` — settle/arm 两步归约：armed 的每条
  转移、未武装结算恒等、计数器无泄漏。**观察（非缺陷）**：裸 API 允许连续
  arm 不 settle（plannerRuns 单调增、armed 恒真）——goal.ts 的调用序恒为
  settle→闸→arm，不触发；裸暴露是纯函数面的诚实形状，已由断言钉住。
- `arc133-todo-gen-boundary.test.ts` — done>total 腐数据、负数、极大值、
  policy NaN/0/负数、首扩豁免与各帽的边界值。全绿（审计员自记：中途 4 处
  红 are its own wrong expectations——修正后 21/21）。

加上开发侧的 13 钉（core 治理）+ 5 钉（goal 缝集成），本弧共 **66 钉**。

## 3. 挂载位三问（审计员未达，开发侧设计审查收口）

1. **多板时取哪块？** lastBoardCensus 从消息链尾向前扫，第一个可解析板胜
   ——append-only 历史里最后写入的板即当前板，确定性成立。
2. **STOP_BLOCK_CAP 停滞守卫与生成器的交互？** 两守卫正交合成：模型完全不
   响应（无工具轮）→ loop 的 block cap（3 轮）先停 run（goal 保留暂停）；
   模型干活但不扩板（有新完成、total 不变）→ 生成器的无增长熔断接管。前者
   m61 钉住，后者本弧钉住。
3. **重置完备性？** closeGoal 是唯一终态写手（met/impossible/clear/budget/
   failed 全走它），生成器状态挂在 closeGoal 里重置；set() 直替换路径
   （goal.ts:397 `if (replaced) closeGoal(...)`）同样经过——无漏网路径。
   （集成测试"goal 关闭后生成器状态重置"钉的就是这条链。）

## 4. 已知设计事实（非缺陷，钉住防再立项）

- **默认帽下 error_threshold 难触发**：frontier 3 时在飞<3 最多 2 轮新完成
  （done 追平 total 后 no-new-completions 闸先挡）——熔断是安全终态，须可
  调（GoalControllerOptions.generatorPolicy 旋钮即为此存在；集成测试用
  紧治理策略 {frontier 5 / noGrowth 2} 验证封盘路径）。
- **封盘不写板字节**：ZCode 在图上标 exhausted(reason)；wudao 的板是模型
  所有权（todo_write 契约不动），封盘走 notice 车道（一次性通知）。

## 5. 裁决

治理模块经 61 断言（13 开发 + 48 审计探针）无缺陷；挂载位三问设计审查
闭环。无待修项。T004 探针三文件已改名收编（arc133-todo-gen-{matrix,
statemachine,boundary}.test.ts）。
