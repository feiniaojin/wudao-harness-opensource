# M23 长任务执行引擎 Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD; commit per task; a whole-branch review follows. Spec: `docs/superpowers/specs/2026-08-15-m23-long-task-engine-design.md`(binding)。

**Goal:** todo_write 双写看板 + 压缩确定性重注入 + 待办/验证双门控 + 保险丝(200,可关)+ 长任务协议 prompt + TUI 呈现 —— 长任务由待办驱动,不再提前收工/中途迷失/撞上限/不验而收。

**Architecture:** core 增量(新工具 + compaction/loop 改造,全部走既有扩展缝);cli 配置与呈现;evals 三个新确定性套件。零新依赖。

## Global Constraints

- TS strict `noUncheckedIndexedAccess`;`import type`;零新依赖;每任务跑触达包测试 + `tsc --noEmit` 后提交。
- 445 存量测试 + 11 evals 保持全绿;最终 `pnpm build && pnpm test && pnpm eval` 全绿(det 11/11)。
- 看板消息契约(binding):todo_write 的 tool result 内容**第一行**必须是 `[todo board N/M done]`,正文每行一项:`☑ `/`◐ `/`☐ ` 前缀。所有识别点(loop 门控、compaction 重注入、TUI 渲染)统一用导出的判断函数,不散落字符串比较:
  ```ts
  // packages/core/src/tools/todo.ts
  export const TODO_BOARD_PREFIX = "[todo board";
  export function parseTodoBoard(content: string): { done: number; total: number; incomplete: number; lines: string[] } | undefined;
  ```
- 重注入用 **user 角色**(避开孤儿 tool_call);门控注入统一 `[system note: …]` 前缀。
- stage 只列出的文件,绝不 `git add -A`(repo 根有用户个人未跟踪文件)。

---

### Task 1 (core): todo_write 工具

**Files:** Create `packages/core/src/tools/todo.ts`;Modify `packages/core/src/index.ts`(export);Test `packages/core/tests/todo.test.ts`

- [ ] TDD:全量替换幂等;恰好 0/1 个 in_progress(违者 isError);content ≤200 字符、≤50 项(违者 isError);result 首行 `[todo board N/M done]` 且逐项行前缀正确;plan.md 双写(tmpdir 断言文件内容含头部 `# plan · updated` 与 `N/M done`);磁盘写失败(只读目录)→ 结果含警告前缀且 isError 不置;`parseTodoBoard` 解析/非看板返回 undefined。
- [ ] 实现 per spec §1;`isReadOnly:false`、`isConcurrencySafe:false`;options `{ planFilePath?: string }`。
- [ ] Commit `feat(core): todo_write dual-write board tool`。

### Task 2 (core): 压缩确定性重注入

**Files:** Modify `packages/core/src/compaction.ts`;Test extend `packages/core/tests/compaction.test.ts`

- [ ] TDD:构造含看板 tool result 的长历史(看板在压缩区间内、非 keepRecent)→ `tier2Compact` → summary marker 之后紧跟 `{role:"user", content:"[todo board …](restored)\n<原看板全文逐字>"}`;无看板 → 行为不变(回归);幂等(对已含 restored 消息的结果再压,不重复注入);`summarizeSpan` 的摘要请求 prompt 追加 spec §2 要求的"Always mention…"句(测试:捕获 ModelInput 断言含该句)。
- [ ] Commit `feat(core): deterministic todo-board re-injection after tier-2 compaction`。

### Task 3 (core): loop 双门控 + 保险丝

**Files:** Modify `packages/core/src/loop.ts`(及类型导出);Test extend `packages/core/tests/loop.test.ts`

- [ ] TDD(spec §3 全部场景):
  - 待办门控:scripted model 第 1 轮建板(1 pending)、第 2 轮空手想收工 → 被注入 `[system note: todo board has 1 incomplete…` 且循环继续、state.messages 出现注入;更新板全 done 后再收工 → 放行(completed)。
  - insist 上限:模型连续无视 4 次 → 第 4 次放行(注入恰 gateMaxInsists 次)。
  - 验证门控:write_file 后无 run_command 想收工 → 拦("code changes were made but nothing was run");补 run_command 后收工 → 放。todo+verify 同时触发 → 合并为一条注入(todo 在前)。
  - gates 配置:`{todo:false}` → 不拦;默认 `{todo:true, verify:true, maxInsists:3}`。
  - 保险丝:默认 `DEFAULT_MAX_TURNS = 200`;`WUDAO_MAX_TURNS=0` → 不限(maxTurns=Infinity,末轮 nudge 不触发)。maxTurns 仍由 options 覆盖(env 解析在 cli,core 只认数值)。
- [ ] 实现:`LoopOptions.gates?: {todo?: boolean; verify?: boolean; maxInsists?: number}`;run 内轨迹 `lastWriteIdx`(最后一次 write_file/edit 的消息序)与 `ranSinceWrite`;门控检查点放在"最终答案判定"处(现 onRunStop 之前,门控注入优先于 onRunStop —— 注入后 continue,不计入 turn 语义变化:门控注入不消耗 turn 配额)。
- [ ] Commit `feat(core): todo/verify stop gates + turn fuse (default 200, 0=unlimited)`。

### Task 4 (cli): 协议 prompt + 权限路由 + longTask 配置

**Files:** Modify `packages/cli/src/prompt.ts`(Long tasks section,spec §4 逐字);`packages/cli/src/permission.ts`(todo_write 归免询问类);Create `packages/cli/src/long-task-config.ts` + 测试;Modify `packages/cli/src/tools.ts`(注册 todo_write,planFilePath=`<root>/.wudao/plan.md`)、`index.ts`/`repl.ts`/`tui/use-agent.ts`(读配置传 gates 与 maxTurns)

- [ ] TDD:配置解析(settings.json longTask 节默认值/缺省/env 总关 `WUDAO_LONG_TASK_GATES=off`);`decidePermission` matrix 增 todo_write;三入口都传 gates。
- [ ] Commit `feat(cli): long-task protocol, config, and wiring in all entry paths`。

### Task 5 (cli): TUI 呈现

**Files:** Modify `packages/cli/src/tui/use-agent.ts`(看板 tool result 识别 → 渲染条目;`[system note:` user 消息 → notice 样式;live `▣ N/M`)、`app.tsx`

- [ ] TDD(ink-testing-library):看板消息渲染含 ☑/◐/☐ 行;门控注入渲染为 notice(非 Markdown);busy 时 live 区显示 `▣ 3/7`。
- [ ] Commit `feat(cli): TUI board rendering, gate notices, progress indicator`。

### Task 6 (evals): det-09/10/11

**Files:** Modify `packages/evals/src/suites/deterministic.ts`(+3 套件,场景见 spec 测试节);Test extend evals 自身 runner 测试

- [ ] det-09 长任务清盘(建板→2 次门控注入→逐步完成→放行);det-10 验证强制;det-11 压缩存活。全部确定性(scripted)。
- [ ] Commit `feat(evals): long-task deterministic suites det-09..11`。

### Task 7: README + live 验收

- [ ] README:Long-task execution 章节(todo_write、双门控、保险丝配置、plan.md)。
- [ ] Live 验收(DeepSeek):任务 "Add a --version-json flag to packages/cli that prints {name,version} as JSON; update README; run the build and the cli tests"。验收:自主建板、逐步更新、每次改后 run_command 验证、看板清空、无人工干预;transcript 存 `.superpowers/m23-acceptance.md`。Commit `docs: M23 long-task engine`。

---

## Final review gate
`pnpm build && pnpm test && pnpm eval`(det 11/11);whole-branch opus review vs spec;finishing-a-development-branch(合并 main)。
