# M30 编排原语大满贯 — Design Spec(open-harness × CodeWhale × hive 三源集成)

> Date: 2026-08-17. 来源:docs/research/09(open-harness 1-3)、10(CodeWhale 1-4/7/11/14)、11(hive 1/2/4/5/7/8)。自主决策。这是"模型即编排器"的完整落地。

## A 角色档案(Roster)
- **文件化角色**:`.wudao/agents/<role>.json` — `{description, systemPrompt?, toolNames?, provider?, model?, reasoningEffort?, maxTurns?, sandbox?, frozen?}`;发现序 BuiltIn < Workspace(单层起步,CodeWhale 四层中的两层);重名遮蔽打 `ShadowedProfile` 警告。
- **内置角色升级**:`BUILTIN_SUBAGENT_TYPES` 迁移为同 schema 内置档案;新增 manager / adversarial-reviewer / consultant(CodeWhale 教义 prompt 适配 + hive 身份无关 worker prompt 精华;consultant 默认 reasoning high)。
- **钉死与天花板**:`frozen: true` 时 task 调用不得覆盖 provider/model/effort(违者 fail-closed 报错);权限 = 角色声明 ∩ 会话模式。
- **reasoning 回执**:task 结果附 `reasoning: {requested, effective}` 双记录(providers 已归一化,直接回填)。

## B 后台子 agent(AgentRegistry)
- `task({background: true})` 即返 `bg-N`;注册表工具:`agent_await({ids, mode: all|allSettled|any|race})`、`agent_status()`、`agent_cancel(id)`;maxConcurrent 默认 3(硬顶 16);timeout/autoCancel 可配;父 abort 联动灭全部。
- **宽限迭代**(hive 1):子 agent 预算耗尽 → 翻转最后一轮,工具受限 {todo_write, task(report 语义)} —— 不再静默死;**结构化报告**(hive 2):宽限轮产出 `[WORKER_REPORT]`(完成数/用量/budget_limited + "提额续跑"提示)。
- **回执契约**(hive 5):spawn 携 `reportSchema`(复用 M29 子集校验器),worker 侧强制;父端不对已完成结果按形状重试。
- **pilot-first 门**(hive 7):`background: true` 且父会话本轮尚未持久化任何亲做单元时,首轮响应劝导先自做一个单元(nudge,非硬拒)。
- TUI:状态栏 `bg 2/3` 计数;在飞 agent 每用户轮回列一次(防双派)。

## C 可续子会话
- `task({session: {mode: "new"|"resume"|"fork", id?}})`(open-harness 3):child 会话走同一 JSONL store(sidechain 文件 `<id>.jsonl`);resume 经与 spawn **字节一致**的构建路径 + continue 前注入一条 steering(hive 4);单写者守卫(同 id 并发拒);tool description 写明 session 用法让模型学会复用。
- 子转录**不进**父上下文,父只收最终报告(CodeWhale 14 原则)。

## D 每 child git worktree 隔离(CodeWhale 4)
- 角色档案 `worktree: true` → child 的 workspaceRoot = `.wudao/wt/<sessionId>/<role>-<n>`(`git worktree add -b wudao/<run>/<role>-<n>`);结果回填以 diff/文件清单形式;TTL 清理用 `git worktree remove` + `branch -d`(绝不 `-D`);无 git 仓库时降级警告并留在主工作区。

## E Runner/Middleware 缝(open-harness 2)
- core 导出 `Runner = (history, input, {signal}) => AsyncGenerator<LoopEvent, Terminal>` 类型 + `pipe(...middlewares)(runner)` 组合器(外先洋葱);`AgentMiddleware = (runner) => runner`。CLI 暂不消费(纯库缝 + 单测),为遥测/预算/持久化第三方扩展安家。

## 验收
- 单测:roster 加载/遮蔽/frozen 拒覆盖/权限交集;registry 语义(all/allSettled/any/race、maxConcurrent、父 abort 联动、宽限轮、reportSchema 强制、pilot nudge);可续会话(字节一致 resume、单写者、steering 注入);worktree 隔离(创建/回填/`-d` 清理);pipe 组合序。
- evals:det-18(确定性:后台 2 agent + agent_await all + 宽限轮报告形状)、det-19(roster frozen 拒覆盖 + 角色钉死请求形状断言)。
- live 冒烟:真实"3 角色协作"任务(manager 派发 coder + reviewer[GLM 无 key 则 deepseek+effort high],并行后台,回执汇总);worktree 隔离跑一次真实改动。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 22)。

## 工程按文件所有权双支并行
- **M30-α(core)**:roster schema+加载、registry、宽限轮、可续会话、worktree、Runner/pipe(+ tests)。
- **M30-β(cli)**:task 工具参数扩展、工具注册(agent_await 等)、TUI bg 计数/回列、内置角色档案与 prompt、det-18/19、README。
