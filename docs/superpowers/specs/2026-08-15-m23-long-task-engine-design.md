# M23 长任务执行引擎(Plan-Driven Execution)— Design Spec

> Date: 2026-08-15. Status: design approved in dialogue (四决策:双写看板 / 待办驱动无硬上限 / 硬门控 / 全失效形态覆盖). 上一里程碑:M22。

## 问题

实际编程任务(尤其超长任务)执行不成熟,任务通常只走几步。四种失效形态(用户确认全中):
1. **提前收工** —— 做一两步就总结/提问,缺持续推进结构;
2. **中途迷失** —— 压缩后丢失目标与进度,重复/偏离;
3. **撞轮次上限** —— maxTurns=30 对长任务是硬伤,被强制"answer now"截断;
4. **质量塌方** —— 改了不验、改一半,缺"改→验→修"强制循环。

根因:harness 没有持久化的任务状态(计划只活在模型脑子里,压缩即失忆),停止条件是轮次而非任务完成,验证纪律只靠提示词。

## 设计总览

```
任务下达 → 模型建待办(todo_write,双写) → 逐项推进(每步更新看板)
   ↑                                                      │
   │                                              改代码 → 验证门控拦"不验而收"
   │                                                      │
待办门控拦"未清而收" ← 模型想收工 ← 压缩发生(看板确定性重注入)←─┘
```

四件事互相咬合:看板是任务状态内存,压缩保它,门控盯它,停止由它驱动。

## §1 todo_write 工具(core 新增内置工具)

**位置**:`packages/core/src/tools/todo.ts`,导出 `createTodoTool(options: { planFilePath?: string })`,注册进 `BUILTIN_SUBAGENT_TYPES` 只读集之外的完整集(coder 可用;general-purpose 不需要)。

**接口**:
```ts
参数: { todos: [{ content: string, status: "pending" | "in_progress" | "done" }] }
约束: 全量替换语义(幂等);content ≤ 200 字符;最多 50 项;必须恰好 0 或 1 项 in_progress;
      校验失败返回 isError 结果(fail-closed,不执行写入)。
```

**执行**(双写):
1. **上下文写**:返回的 tool result 内容即格式化看板:
   ```
   [todo board 3/7 done]
   ☑ read workspace.ts
   ☑ add pathExists helper
   ◐ symlink walk tests
   ☐ dangling symlink deny test
   ...
   ```
   (tool result 本身就在对话上下文里,天然成为模型的任务状态;`◐` 唯一)。
2. **磁盘写**:options.planFilePath(默认 `<workspaceRoot>/.wudao/plan.md`)写入人类可读版本:头部 `# plan · updated <ISO> · N/M done`(session 归属由 JSONL 承担,文件头不冗余),正文同看板 + 每项完成时间。写失败(权限等)只降级为警告结果内容前缀,不置 isError(磁盘是副本,上下文才是权威)。

**工具风险标注**:`isReadOnly: () => false`(写盘)、`isConcurrencySafe: () => false`、`shouldDefer` 不需要。权限路由(cli permission.ts):todo_write 归入无需询问类(等同读,虽然写 .wudao/ 内部文件 —— 它是 harness 自身状态,不是用户代码)。

## §2 压缩确定性保留(core compaction)

`microcompact` 不动看板消息(它们是 tool result、体积小,天然在 keepRecent 内存活或在 minChars 之下)。

`tier2Compact` 改造:压缩完成后,**机械地**在 summary marker 之后追加压缩区间内最后一条看板 tool result 的**原样重注入**:
```
[compacted summary] <摘要>
[todo board 3/7 done](restored)
☑ ...
```
- 实现:tier2Compact 返回前,在 span(被压缩区间)中从后往前找 `content` 以 `[todo board` 开头的 tool 消息;找到则克隆一份(去 toolCallId/name 无关 —— 直接构造为等价 tool 消息保持 role 合法性:保留原 toolCallId/name 即可,因为其配对的 tool_call 已被摘要吞掉 → 用 user 角色承载看板文本更安全:`{role:"user", content: "[todo board …](restored)\n…"}`,避开孤儿 tool_call 问题)。
- **确定性优先**:不依赖摘要 LLM"记得"保留 —— 摘要提示词同时要求提及当前进行中的项与正在编辑的文件,但保底靠机械重注入。
- 摘要提示词(summarizeSpan)追加一句:"Always mention: the current in-progress todo item and the files currently being edited."

## §3 停止机制改造(core loop)

**3a maxTurns → 保险丝**:`DEFAULT_MAX_TURNS` 改为 200;语义不变(防失控),但不再是常态停止条件。`WUDAO_MAX_TURNS=0` → 不限(0 视为关闭保险丝;实现:0 时 maxTurns = Infinity)。末轮 answer nudge 只在保险丝临近时触发(turn === maxTurns - 1,现状逻辑不变)。

**3b 待办门控(todo gate)**:loop 在"模型给出无工具调用的最终答案"判定处(现 onRunStop 附近)增加检查:
- 找 state.messages 中最后一条看板消息(以 `[todo board` 开头);
- 存在且有未完成项(pending/in_progress)→ 注入 user 消息:
  `[system note: todo board has N incomplete item(s) — continue working through them, or explicitly update the board marking skipped items with a reason, then answer]`
- 计数器 `todoInsists`;达到 `gateMaxInsists`(默认 3)后放行(防死锁:模型执意收工/看板本身错误)。
- 注入后 continue 循环(不占 turn 配额之外的任何特殊路径,就是普通 continue)。

**3c 验证门控(verify gate)**:loop 维护本 run 的工具调用轨迹(`write_file|edit|todo_write 之外的可疑写盘`不追踪,只追 `write_file|edit`):
- 自最后一次 write_file/edit 之后没有 run_command → 模型想收工时注入:
  `[system note: code changes were made but nothing was run since — verify with run_command (tests/build/the program) before finishing]`
- 同样受 gateMaxInsists 上限(与 todo gate 各自独立计数)。
- 看板存在时:两项门控都触发则合并为一条注入(顺序:todo → verify)。

**3d 门控配置**:`LoopOptions` 增加 `gates?: { todo?: boolean; verify?: boolean; maxInsists?: number }`(默认 `{todo: true, verify: true, maxInsists: 3}`);CLI 从 `.wudao/settings.json` 的 `longTask` 节 + env 读取。

## §4 长任务协议(cli prompt)

system prompt 追加 "Working on tasks" 之后的独立 section(尾部追加,KV-cache 安全 —— section 顺序固定,内容静态):

```
# Long tasks
- For any task needing more than ~3 steps or touching multiple files: FIRST call todo_write with the full step list, then work items ONE at a time (exactly one in_progress), updating the board after each step.
- A code step is not done until verified: run the relevant command (test/build/program) after write_file/edit, then mark done.
- When finished, answer with a summary mapped to the board (what was done, verification evidence).
```

## §5 TUI 呈现(cli tui)

- 看板 tool result(以 `[todo board` 开头)在历史区渲染为清单样式(逐行,`☑`绿/`◐`黄/`☐`灰);不进 DiffView 路径。
- live 区增加进度指示:解析最后一条看板的 `N/M done`,busy 时显示 `▣ 3/7`。
- 门控注入的 `[system note: …]` user 消息渲染为黄色 notice(新规则:content 以 `[system note:` 开头的 user 消息 → notice 样式,不进 Markdown)。

## §6 配置

`.wudao/settings.json`:
```json
{ "longTask": { "todoGate": true, "verifyGate": true, "gateMaxInsists": 3, "maxTurnsFuse": 200 } }
```
env 覆盖:`WUDAO_MAX_TURNS`(已有)、`WUDAO_LONG_TASK_GATES=off`(应急总关)。CLI 读取处:hooks-config 同款加载模式。

## 测试与验收

**core 单测**:
- todo_write:全量替换/幂等、唯一 in_progress 校验、50 项/200 字符上限、双写(plan.md 内容断言)、磁盘写失败降级不 isError;
- 压缩保留:构造含看板的长历史 → tier2Compact → 重注入的 user 看板消息紧跟 summary marker、内容逐字一致、幂等(再压不再重复注入——按"span 内最后一条"天然满足);
- 门控:scripted model①想收工但看板有未完成项 → 被注入并继续、第二次收工(看板已清)→ 放行;②insist 上限:模型连续 4 次无视 → 第 4 次放行;③验证门控:write_file 后无 run_command → 拦;有 run_command → 放;④gates.todo=false → 不拦;
- 保险丝:默认 200、env 0 → 不限。

**evals 新增确定性套件**(det-09/10/11):
- det-09 长任务清盘:scripted model 三步任务(建板→逐步完成→收工),断言最终看板全 done 且中途每次想收工都被门控注入;
- det-10 验证强制:改码不跑命令 → 收工被拦 → scripted 补 run_command → 放行;
- det-11 压缩存活:超长历史触发压缩 → 看板重注入存在且内容正确。

**live 验收**(DeepSeek,`pnpm start` / 一次性):真实多文件任务,例:"给 packages/cli 加一个 --version-json flag,输出 JSON,更新 README,跑构建和相关测试"。判定:自主建板、每步更新、改后必验、看板清空、无人工干预完成。记录 transcript 为验收证据。

## 边界与不做

- 不做多 agent 编排(子 agent 已有);看板是单 run 任务状态,不做跨会话任务队列(§1 的 plan.md + JSONL 已可人工接续);
- 不做模型自动拆解质量的保证(弱模型可能建出烂板 —— 门控保证"不清不收",板的质量靠 prompt 协议与模型);
- verify gate 只认 run_command(沙箱模式也算);不解析测试结果(失败也算"验过" —— 由模型下一步自己修,这正是循环的一部分);
- TUI 看板渲染为样式优化,不阻塞验收(功能性在后端)。
