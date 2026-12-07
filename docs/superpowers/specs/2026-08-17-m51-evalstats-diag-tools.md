# M51 eval 统计学 + 诊断 baseline-diff + Tool 接口扩展 — Spec(第三轮 · 首包)

> Date: 2026-08-17。来源:docs/research/14 #1/#2/#3 + 15 #4/#7/#8/#11(三批最高杠杆合流)。自主决策。

## §1 eval 统计学(book Ch6)
- `packages/evals/src/stats.ts` 纯函数:`summarize(results: number[], {runs})` → mean/SE/95% CI(Wilson 或 t 近似)/Pass^k(k=1..3);`pairedDelta(a, b)` 配对差值 + CI。
- runner 支持 `--runs N`(默认 1;N>1 时 live/det 各跑 N 遍,报告含 CI 与 Pass^k;det 幂等应全同 —— 若不同即抓到非确定性,显式标注 `NON-DETERMINISTIC`)。
- `pnpm eval --runs 3` 端到端;JSON 报告带 stats 节。

## §2 诊断 baseline-diff(CC LSP 便宜步)
- `cli/src/diagnostics.ts`:`captureBaseline(paths[])` —— 按扩展名跑 tsc(项目级一次)/node --check 等(复用 M46 checker 探测),得 `Map<path, string[]>`(每文件诊断行);edit/write 成功后 `newOnly(path)` = 现诊断 − 基线(集合差);**只把新增项**(≤10/文件、≤30/轮)附进工具结果(与 write-verify 的结构化行同格式)。
- 防抖:同文件 5s 内复用缓存;基线 LRU ≤50 文件。与 write-verify 关系:verify 管"这文件还合法吗",diagnostics 管"你新引入了什么错"—— 两层都进结果,标注来源。

## §3 Tool 接口扩展(CCB)
- core `Tool` 增可选标注:`interruptBehavior?: "cancel" | "block"`(默认 cancel;block = 中断时该工具不可取消,Esc 提示"等待工具完成")、`isDestructive?: () => boolean`(DNA 声明落地)、`isOpenWorld?: () => boolean`(MCP/网络类默认 true)、`inputsEquivalent?: (a, b) => boolean`(sidecar/去重缓存的自定义等价)、`outputSchema?(结果 JSON 校验,子集校验器复用)`。
- 接线:interruptBehavior 进 driver 中断路径(block 时 interrupt 显示提示且该 run 等工具);isDestructive/isOpenWorld 进 sidecar 输入结构化字段(分类器可见);inputsEquivalent 进 sidecar 判定缓存键(修 M49 Minor #5);outputSchema 在 buildTool 校验且 loop 对结果应用(违例 = isError + 标注)。
- 内置工具补标:run_command{isDestructive: 依命令}、write/edit{isDestructive:true}、MCP{isOpenWorld:true}。

## §4 顺手三小件
- **diff 边沿**(A7):computeDiff 的 `$`/`&` 转义(模板替换用函数替换器)、5s 超时保护。
- **压缩后用量诚实**(A8):driver ctxTokens 在 compacted 后置 null(unknown)直到下一次真实 usage —— 状态栏显 `ctx …/M` 而非陈旧值。
- **fork 记录审计**(A11):核查 shareContext fork 是否携带内容省略/替换记录 —— 若 fork 后 resume 解冻全文会导致缓存 miss+超量;审计报告进 spec 附录,有问题则修。

## 验收
- 单测:stats 公式(对拍已知值)/runs 非确定性检测/diag 基线差与上限/缓存;接口标注矩阵;interrupt block 路径;diff 转义;ctx null 窗口;fork 审计结论。
- det-36:runs=3 统计输出形状;edit 引入新错 → 结果含 diag 新增行(基线过滤旧错)。
- live:真实改错文件看两层反馈;`pnpm eval --runs 3` 输出 CI。
- 全量绿(det 36 + live)。

## 不做
真 LSP 语言服务器(tsc/eslint 源已覆盖 80% 价值);Pass^k 的统计图表;outputSchema 的 JSON Schema 全集(子集复用)。

## 附录:A11 fork 记录审计结论(2026-08-17,M51 实施)

**结论:未发现 un-freeze 缺陷 —— shareContext fork 携带省略/替换记录,无需修复。**

证据链(全部由 `packages/core/tests/m51-fork-audit.test.ts` 钉死):

1. **省略记录在消息本身里。** read_file 的 B1 零重复省略(`[elided] <path> unchanged … sha256:<8>`)与 microcompact/tier-0 的替换桩(`COMPACTION_STUB_PREFIX …`)都是写进 `state.messages` 的工具结果内容 —— 也就是 provider 实际看到的字节。省略/替换不是投影(MetaNote 才是投影)。
2. **fork 重放的就是这份 state。** `runSubagent` 的 fork 分支以 `forkFrom.messages`(`trimUnansweredToolCalls` 后)构造子状态;cli 侧 `getForkContext: () => state`(live 闭包,取值于调用时)传的就是父会话当前 `state.messages`。因此 fork 的首个请求字节 = 父会话最后一次请求的省略/压缩形态,**前缀缓存命中、无超量**。测试:fork 重放 `[elided]` 桩与 COMPACTION 桩时,子模型输入包含桩、不包含全文;未省略的对照仍包含全文。
3. **fork 不存在 resume 路径。** `session !== undefined && forkFrom !== undefined` 在 `runSubagent` 入口直接 throw(`child sessions are not supported for shareContext forks`),"fork 后 resume 解冻全文"结构上不可达。已由测试钉死该守卫。

相邻事实(记录,非缺陷):
- **isolated 子会话的 JSONL resume 会回到原始(未省略/未替换)工具结果** —— JSONL 是 append-only 事实,增量持久化发生在压缩改写之前;resume 重建的是原始前缀(与压缩前 provider 见过的字节一致,前缀缓存甚至可能命中更早的前缀),代价是 token 高于崩溃时的压缩形态。这是 M24 既有设计,不是 fork 缺陷。
- task tool 若同时传 `session` 与 `shareContext`,`runChild` 会把两者都透传,由 `runSubagent` 的守卫 throw(经 loop 的 executeToolCall 捕获为 isError 工具结果)。fail-closed 成立;报错文案对模型稍不友好,可后续在 task-tool 前置校验。
