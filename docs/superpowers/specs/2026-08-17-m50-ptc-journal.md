# M50 PTC 程序化工具调用 + 元进化实验日志 — Spec(第二轮扫荡 · 收官包)

> Date: 2026-08-17。来源:docs/research/13 #8/#9。前置 M49 已并。

## §1 PTC 程序化工具调用(hermes,最高单特性价值)
- **机制**:模型不再逐个调工具,而是写一段 JS 脚本批量编排;脚本经**文件 RPC**(双向管道:请求文件+轮询结果文件,零新依赖)调用工具;**仅脚本的 stdout 进入上下文**(工具结果留在侧信道)—— 上下文成本与工具调用数解耦。
- **落地**:`run_script` 工具(core tools/run-script.ts):参数 `{code, description?}`;执行 = 临时目录写 `req-<n>.json`/读 `res-<n>.json`(每调用一文件,超时 10s);脚本内 API:`await call("read_file", {path})`→结果对象;沙箱约束:node `--experimental-permission`?不可靠 → **子进程 node + 只注入 call shim**(无 fs/net 直接 import —— 用 `--import` shim + `--eval` 包裹禁 require?诚实评估:v1 = 受信模型场景 + 超时 + 输出 50KB 上限 + 权限管线**逐调用**走(canUseTool 于每次 call(…));README 明示信任模型同 sidecar)。
- **与 workflow 互补**:workflow = 人写的确定性管线;PTC = 模型即席编排;描述互相指引。
- **det**:scripted 模型写脚本(3 个 read_file 合并输出)→ 上下文只见最终 stdout(断言 ModelInput 不含三个工具结果)。

## §2 元进化实验日志(HarnessX journal 可移植部分)
- `packages/cli/src/meta/journal.ts`:`.wudao/experiments.jsonl` append-only 条目 {id, lever(如 sidecar.breakerThreshold), from, to, task, outcome(ok|fail|worse), at};**变更钩子**:settings 里带 `experimental: true` 的字段在写时自动记条目;`wudao meta report`:按 lever 聚合 — 各取值胜负计数 + 简单 Wilson 下界排序 + 翻转归因(任务级 flip 计数)。
- **不做**:LLM 元代理自动改配置(仅日志+报告,人决策);Beta 后验(Wilson 够 v1)。

## 验收
- 单测:RPC 管道往返/超时/逐调用权限/输出上限;journal 记录/聚合/翻转;det-35(PTC 上下文纯度断言 + journal 端到端)。
- live:让模型用 run_script 合并读 3 文件总结;`wudao meta report` 真实输出。
- 全量绿(det 38)。

## 不做
脚本内 steering/abort 深集成(超时即止);journal 的自动回滚。
