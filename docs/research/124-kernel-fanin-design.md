# 124 — kernel 子代理 fan-in 设计文档（2026-09-26）

> 输入：121 §5 的 rlm.collect 范式（"发 N 个并行查询到各自 kernel，等全部完成后聚合结果"）+ wudao kernel（114 弧）当前实现面 + agent registry fan-out（M30）。目的：在不引入新进程管理面的前提下，明确"多个并行子代理 → 单次 kernel 结果聚合"的设计位置与现状差距。

---

## 0. 一句话总览

wudao **已经具备** 121 §5 rlm.collect 形态的 fan-in：**agent_await({ids,mode})** 把 fan-out 的 N 个子代理报告聚合回根会话（all/allSettled/any/race 四种 mode），结果回注为一条工具结果。**kernel 子代理 fan-in** 这一具体化的子形态 = 「N 个并行子代理各自持有自己的 python_kernel」是否需要"共享一个 kernel"？结论：**否**——与现有 kernel 的 v1 边界（v1 §0「TOP-LEVEL ONLY——不进 run_script 内层 call()、不进子代理集、不 defer」）自然相符。共享 kernel 会破坏 §0 的两个不变量（单进程单会话、可调度/可回收边界），价值未到且风险已现。

---

## 1. wudao 当前 fan-out / fan-in 现状

### 1.1 已有面（agent registry 三件 + task 工具）

| 面 | 模块 | 行为 |
| --- | --- | --- |
| Fan-out | `packages/cli/src/agents/task-tool.ts`（`background:true`） | N 个 `bg-N` 子代理通过 registry 并行 spawn，立即返回 id |
| 等待+聚合 | `packages/cli/src/agents/registry-tools.ts`（`agent_await`） | 四种 mode：all / allSettled / any / race；reports 以 JSON 数组（或 race/any 的单对象）回注根会话工具结果 |
| 取消 | `agent_cancel` | 单个 bg-N 中断 |
| 状态 | `agent_status` | 不等待的快照（决定 await 还是 cancel） |
| 工具集合 | `childToolsFor` | 工作树子代理/并行子代理的精简内置集 |

**rlm.collect 形态已落地**：四 mode 形态 = all（任一失败即拒）、allSettled（全 settle 含失败态）、any（首个成功）、race（首个 settle 任意态）——这是 rlm.collect 的标准四种语义。

### 1.2 python_kernel 在子代理中的位置（v1 边界）

`packages/cli/src/tools.ts` 头注（已落地）：
- **TOP-LEVEL ONLY**——kernel 不进 run_script 的内层 `call()` 池（kernel 是纯计算车道不调工具）
- **不进子代理集**——`childToolsFor` 不包含它
- **不 defer**

理由：kernel 是单进程单会话（一条 python3 子进程驻留 `globals()` 状态）；多子代理各持一份要么串行化请求、要么引入 IPC——两者都破坏 v1 的「纯计算车道」契约。

---

## 2. 用户的具体化问题

> kernel（弧 4 python_kernel）是单进程单会话——多个并行子代理各自需要 kernel 时只能各自冷启（无共享/fan-in）

把这句拆开：

1. **"单进程单会话"** = 一个 `python3` 子进程 + 一个 `globals()` 命名空间，进程级驻留（kernel idle 回收窗 default 15min）
2. **"各自需要 kernel"** = 每个子代理若要计算就得自己 `import torch`、各自跑自己 `globals()`
3. **"只能各自冷启"** = 子代理持有 `python_kernel` 工具 → kernel v1 即在子代理工具集外，故无法在子代理里直接调用
4. **"无共享/fan-in"** = 即便有共享 fan-in 机制，也得回答"为什么共享 kernel"

### 2.1 真实场景到底是什么？

可能的具体化需求只有两类：

| 场景 | 真实需求 | 是否需要"共享 kernel" |
| --- | --- | --- |
| 多子代理各跑独立计算（independent heavy imports） | 并行冷启：子代理各自 `import torch` + 跑自己的 globals | **否**——各 agent 的计算是独立变量空间，共享毫无意义 |
| 多子代理聚合到一个大型变量（shared state across children） | "child-1 训练了一个模型，child-2 想直接用它" | 表面需要共享；但 wudao 的 fan-out 是无状态子代理（fork 模式除外，121 §2.4 共享 cache）——共享变量应走 **上下文回传**（child 把序列化变量写入产物文件 → 下一个 child 读文件）而非共享 kernel 进程 |

两个场景都没有"必须共享 kernel"的证据。**结论：v1 边界正确，无需扩展。**

---

## 3. 与 rlm.collect 范式的差距分析

`rlm.collect` 的标准实现是"一个共享 REPL/kernel + 多个并行查询 fan-out 到该 kernel"。差距：wudao 当前无"共享 REPL"，但 **agent_await 已等价为"多进程结果聚合"**——只是聚合源不是 kernel 状态而是子代理的最终回答。

两者在功能上等价（都能把 N 个并行结果合成一份），但语义不同：
- **rlm.collect / shared kernel**：kernel 状态跨查询持久，多查询串成一段推理链
- **agent_await / fan-in**：每个子代理独立完成自己的工作，结果是文本/对象，不是状态

**适用场景不同**：
- 长程推理链（state 跨调用活）→ shared kernel
- 并行委派（每条独立，结果聚合）→ agent_await

---

## 4. 设计决策：v1 不引入新进程管理面

### 4.1 不做：跨子代理共享 kernel

理由（来自 121 §5"本类真缺口归纳"和 114 取证）：
1. **破坏 v1 边界**：kernel = 「纯计算车道不调工具」+ 「TOP-LEVEL ONLY」。共享意味着 kernel 进程被多 agent 共享，引入并发（每条 cell 排队执行）→ 等价于 run_script 的多用户排队 → 失去 v1 的简洁性
2. **M24 缓存代价**：共享 kernel 让并行查询的输入混到同一前缀（kernel 的 cell 输入历史）→ 跨子代理的前缀不稳定性 → 缓存命中率下降
3. **进程管理复杂度爆炸**：单进程单会话 → 多消费者单会话 → 引入 IPC + 锁 + 会话级隔离 → 与现有 `childToolsFor`/`backgroundBusy` 的 held 谓词冲突
4. **真实价值未到**：121 报告未把 kernel fan-in 列入 TOP5 真缺口；114 取证说明"kernel 状态重建税"主要在会话内长程计算，跨子代理场景目前 0 证据

### 4.2 已做：fan-in 机制在 registry 工具层已落地

- `agent_await({ids, mode})` 四 mode 形态已实现
- 报告回注根会话工具结果（write-scope + t-N lineage 一起走 M31 §1/§2/§3 receipt）
- 不需要再发明"kernel fan-in"——需要的是文档说明这层等价的 fan-in 已存在

### 4.3 未来真需求出现时怎么做（v2 占位）

如果将来出现"多子代理必须共享 kernel 状态"的真实场景（121 §5/§6 未识别到），实施路径：
1. **不引入共享进程**：在每个子代理的工具集里**重开放** `python_kernel`（v1 是 OUT），用 fan-in 模式拼装：
   - 子代理 A：`python_kernel.execute("x = train_model()")`
   - 子代理 B：拿到 A 的 report（包含 x 的可序列化形，如 torch.save 到磁盘）
   - B：`python_kernel.execute("x = torch.load('shared-model.pt')")`
   - 这等价于"通过文件系统串起来的共享 kernel"——保留 v1 的进程单例 + 无 IPC
2. **真共享 kernel（v3+）**：若上述模式不够用且场景稳定，引入 kernel pool（多 python3 子进程 + 一个共享 `globals()` 持久存储后端如 Redis），那是 v3 的工作

---

## 5. 测试与不变量（核对结论）

### 5.1 现状核对（无需新测）
- ✅ agent_await 四 mode 在 `packages/cli/tests/agents-*.test.ts` 覆盖
- ✅ python_kernel v1 边界在 `packages/core/tests/python-kernel.test.ts` 锁定（top-level only、childToolsFor 不含）
- ✅ subagent 工具集在 `packages/cli/tests/childToolsFor*.test.ts` 锁定

### 5.2 不变量（维护者必守）
1. `python_kernel` 永远不出现在 `childToolsFor` / run_script 的内层 `call()` 池 / 任何 deferred 路径
2. `agent_await` 的所有 mode 是聚合的最终态（report 字符串 / JSON 对象），永不暴露子代理的 kernel 进程句柄、文件描述符、globals 引用
3. 多子代理并行 + 各需 kernel 的场景 = N 个独立冷启（用 idle 回收窗自动清理），fan-in 走 agent_await 文本层

---

## 6. 防误报

- ❌ **不是**「kernel 应该多进程化」——v1 单进程单会话是设计而非临时态
- ❌ **不是**「agent_await 应该升级成 rlm 形态」——两者等价但适用场景不同，不该收敛
- ❌ **不是**「子代理应该持有 kernel」——会破坏 v1 边界且无真实场景支撑
- ✅ **是**「v1 边界正确，fan-in 已在 registry 层落地，文档化差异即可」

---

## 7. 收尾

124 项 3 的工作量为 0 行代码 + 1 篇设计文档（本文件）。理由：wudao 当前的 kernel + registry 双层已经覆盖了用户描述的"多子代理 kernel 结果聚合"语义（fan-out 走 task 工具 background:true + agent_await 四 mode 形态）；强行引入"共享 kernel 进程"会破坏 v1 边界且无真实场景支撑（121 报告未列此为 TOP5 真缺口）。