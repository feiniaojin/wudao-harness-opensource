# M29 JS Workflow 引擎 — Design Spec(CCB × CodeWhale 双源)

> Date: 2026-08-16. 来源:docs/research/08(CCB workflow-engine 1-6/8)+ docs/research/10(CodeWhale 6/9)。升级 M22 的声明式 JSON 为 **JS 即工作流语言**。自主决策。

## 目标
工作流 = 普通 JS 脚本(确定性沙箱内),循环/条件/矩阵/动态步骤免费获得;journal 内容寻址可重放;结构化输出做步骤数据流;并行管线;token 预算。M22 JSON 格式**继续兼容加载**(adapter 转为等价 JS),旧工作流不破。

## §1 脚本引擎(cli `workflow/vm.ts` 新)
- 脚本体经 `new AsyncFunction("task","parallel","pipeline","log","workflow","args","budget", body)` 执行(CCB `script.ts` 范式);**确定性沙箱**:注入的 `Date`/`Math.random` 均为抛错桩(脚本级),时间戳与随机性必须经 `args` 传入(CodeWhale/CCB 同规)。
- **原语**:
  - `await task(prompt, opts?)` → `{ok, text, toolsUsed, cost}`;opts:`{allowTools?, maxTurns?, responseSchema?, retry?}`。
  - `parallel([...fns], {limit})`(barrier,allSettled 语义:失败项→null + failures 数组)与 `pipeline(gen)`(无 barrier 流水);上限 limit 默认 3、硬顶 16。
  - `log(obj)`(进 journal 显示层);`workflow(name, args)` 子工作流(一层);`budget`(读余量,`{remaining, spent}`)。
- **responseSchema**(CodeWhale 9 + CCB 5):JSON Schema 轻量校验(手写子集校验器: type/required/properties/items/enum —— 零依赖);提取 fenced-first + 括号平衡;违例 = 步骤失败(分类 `invalid-structured-output`),不做语法修复。
- **确定性 scorers**(CodeWhale 9):`task` 结果附 `verify: {exitCode?/fileExists?/regexMatch?/jsonPath?}` 数组求值 → pass/fail/partial/skip/timeout 回执。

## §2 journal 升级(`workflow/journal.ts` 改)
- 条目键 = `sha256(prompt + canonical(opts))`(label/log 不入键);`seq` 把并行完成序重排为调用序;resume 时键不匹配 = 分叉 → **从编辑点截断**重放(脚本可中途改,前缀缓存与已跑步骤双保)。
- 条目增 `cost`(prompt/completion tokens)与 `verify` 回执;`state.json` 终态(原子写、schemaVersion、50-run GC)。

## §3 预算(`workflow/budget.ts` 新)
每工作流 token 预算(`budgetTokens`,默认 500k,flag 可调);跨子工作流共享;脚本读余量实现 loop-until-budget;超预算 = run 失败(分类 `budget-exhausted`),不静默截断。

## §4 CLI/兼容
- `wudao workflow run <file>`:文件 `.js` → 脚本引擎;`.json` → M22 adapter 编译为 JS(逐步翻译:steps→for/await task;expect→verify);`--resume <runId>` 沿用;`workflow list/status`(读 state.json)新子命令。
- 失败分类回执:{no-structured-output | invalid-structured-output | task-threw | budget-exhausted | verify-failed | aborted};abort 永不重试;`retry` 默认 once(CodeWhale 4 语义,预算只对最终 ok 计费)。

## 验收
- 单测:沙箱抛错(Date/Math.random/无参 new Date);parallel/pipeline 语义(含失败→null);hash 键稳定性与编辑点截断;responseSchema 子集校验矩阵;scorer 矩阵;预算耗尽分类;JSON adapter 等价性(同一 JSON 旧/新引擎结果一致,scripted model)。
- evals det-17:确定性 —— 脚本工作流(loop 3 步 + verify scorer + 结构化输出)全绿;journal resume 重放零模型调用;中途改脚本 → 编辑点截断正确。
- live 冒烟:真实两步工作流 + 一个并行扇出(3 任务) + 预算上限触发一次。
- README workflow 章重写(JS 优先,JSON 兼容注明)。

## 不做
HITL gate(M30 后单列);货币成本(CodeWhale 明示不做,仅 token);嵌套 >1 层子工作流;分布式 worker。
