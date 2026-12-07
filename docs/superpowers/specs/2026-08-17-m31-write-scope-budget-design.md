# M31 写域声明 + 自适应扇出预算 + resume_from 谱系 — Design Spec

> Date: 2026-08-17. 来源:docs/research/10(CodeWhale 5/8/12)+ 11(hive 3)。自主决策。

## §1 写域声明与重叠拒写(CodeWhale 5)
- 角色档案增 `writeScope?: { roots?: string[]; exactFiles?: string[] }`(相对 workspaceRoot 的 glob 前缀或精确路径);task 调用可收窄(`taskWriteScope`),不可越权放大。
- **强制点**:registry/子会话 spawn 时,`worktree: false` 且声明了 writeScope 的角色 → 其 write_file/edit/run_command(写语义)工具包一层守卫:目标路径不在域内 → fail-closed 错误结果(含域说明);run_command 仅当 `--sandbox`/显式 `allowShell` 时豁免(否则拒绝并说明用 worktree 角色)。read 类不受限。
- **重叠检测**:同 run 内多个在飞子 agent 的写域两两求交(glob 前缀求交);非空 → spawn 时警告附于回执(fan-in 回执保留双方候选,CodeWhale 规则),`strictOverlaps: true`(registry 选项)时直接拒 spawn。
- TUI:spawn 回执显示 `[write-scope: <摘要>]`;重叠警告 notice。

## §2 自适应扇出预算(hive 3,反棘轮)
- `packages/cli/src/agents/budget.ts` 新:每次子 agent 结束记录 `{role, turns, tokens?, ok, budgetLimited}` 于 `.wudao/agents-stats.json`(会话外持久,按 role 聚合,保留最近 50 样本/role)。
- `suggestBudget(role)`:仅用**成功且未触发宽限**的样本;估计 = median(成功 turns);**上限 = 1.25 × max(成功 turns)**(提升只能顶到观测成功最大值的 1.25 倍 —— 反棘轮);样本 <3 → 默认值(角色 maxTurns ?? 20)。
- task 工具的 `suggestBudget: true`(默认 true)时,spawn spec 的 maxTurns 未显式给 → 用 suggestBudget;回执附 `budget: {suggested, used, budgetLimited}`。
- 显式 maxTurns 永远胜出;`WUDAO_AGENT_BUDGETS=off` 关闭。

## §3 resume_from 谱系(CodeWhale 8)
- `task` 增 `resumeFrom?: string`(另一 task 的调用 id/别名):以该子会话的历史为起点 spawn 新子会话(mode resume 语法糖),要求源已 settled(在飞 → 错误);task 回执携带稳定 `callId`(`t-<n>`),模型可引用实现 explore→implement→verify 不重读仓库。
- 谱系图:registry status() 增 `parentCallId`;TUI relist 显示 `bg-2 ← t-1`。

## 验收
- 单测:writeScope 守卫矩阵(域内/外/glob 前缀/收窄/越权放大拒);重叠求交 + strict 拒;budget 统计/反棘轮(删失零力、1.25 顶、<3 默认、off);resumeFrom 源校验/谱系。
- det-20(写域:scripted 子 agent 越界写被拒、fan-in 双候选保留)、det-21(预算:3 成功样本后建议值断言 + budgetLimited 样本零力)。
- live 冒烟:两角色并行写不同目录(无重叠警告)→ 一个重叠场景看警告;长任务观察 suggestBudget 生效回执。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 24)。

## 不做
自动写域推断(模型声明为准);跨 role 预算迁移;预算的 token 维度(先 turns)。
