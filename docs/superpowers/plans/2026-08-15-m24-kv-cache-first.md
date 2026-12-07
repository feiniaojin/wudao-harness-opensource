# M24 Cache-First Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD; commit per task; a whole-branch review follows. Spec: `docs/superpowers/specs/2026-08-15-m24-kv-cache-first-design.md`(binding,含 review 修正)。调研:`docs/research/04|05`。

**Goal:** 缓存命中率 ≥99% 可度量可断言;重读零成本(B1);fork 子代理前缀全共享(B2);断裂可归因(B3);压缩由真实 usage 驱动、轮界时机、暖前缀摘要(B4/B5 + dsh 式重放)。

**Tech:** 不变(TS strict/ESM,pnpm,零新依赖)。

## Global Constraints

- 445+… 存量测试保持绿(当前 main:497 tests + det 11/11 + live 3/3);最终 `pnpm build && pnpm test && pnpm eval` 全绿(det 13/13)。
- `ModelInput.onUsage?` 回调是唯一 usage 通道(generate 返回类型与 AssistantMessage 不变)。
- 序列化统一:providers 导出 `serializePrompt(input: ModelInput): string`(固定 key 序;tools 序列化含其中)—— 所有字节前缀断言(det-06/fork/归因)都用它,别处不得手写比较。
- B1 探针 `contextProbe`、spill 的 `spillDir` 均为注入可选参,core 零依赖不变,缺省行为=现状。
- fork(`shareContext: true`)是显式 opt-in;默认子代理语义不变(隔离)。
- stage 只列出的文件;绝不 `git add -A`。

---

### Task 1 (providers+core): usage 通道 + 序列化器
`ModelInput.onUsage?`;流式 `stream_options:{include_usage:true}` + 末 chunk 解析;`prompt_cache_hit_tokens` 与 `prompt_tokens_details.cached_tokens` 互斥合并;**更新 M16 字节 pin 测试**(body 新增字段);导出 `serializePrompt`(纯函数,固定 key 序);loop 新增 `{type:"usage";turn;usage}` 事件(onUsage 转发)。TDD:伪 fetch 回 usage 断言回调;serializePrompt 同输入两次字节相同、乱序 key 输入仍相同。Commit `feat: usage channel (onUsage callback) + canonical prompt serializer`。

### Task 2 (core): read_file 分页/上限 + B1 省略
`offset/limit/force` 参数;默认 2000 行/50KB 头截断 + `offset=<next>` 提示;description 更新(分页+force);`contextProbe` 注入 → 在场逐字节检测 → elided stub(含 hash 前 8 位);不在场/force/无 probe → 全文。TDD:分页窗口、双上限、elide/回退/force、压缩后回退(构造被 stub 化历史)。Commit `feat(core): read_file pagination + zero-repeat elision`。

### Task 3 (core): 压缩经济(阈值/B4/B5/暖前缀)
阈值 `0.8×contextWindowTokens`;触发值 `max(estimate, lastPromptTokens)`(run 内 last usage);两档:≥阈值 <阈值+8k → 置 pendingCompaction,**turn 边界**执行;≥阈值+8k → 立即。tier2 摘要调用改**字节级重放**(system+tools+被压区间 + 尾部 user 指令;24k 截断只发生在重放尾部)。TDD:阈值边界、两档时机(轮中 vs 边界)、暖重放请求形状(捕获 ModelInput,断言为其上一请求的 serializePrompt 前缀)、压缩事件 cold 标注。Commit `feat(core): compaction economics — 0.8×window, usage-driven, turn-boundary timing, warm-replay summary`。

### Task 4 (core): B2 fork 模式
`runSubagent` fork 分支(systemPrompt/tools/messages 全取父快照 + 尾部 `[subagent task] <prompt>`);`task` 工具参数 `shareContext?: boolean`;`BUILTIN_SUBAGENT_TYPES` 增 `fork`(工具集 = 父集减 task,防递归)。TDD:fork 的 ModelInput serializePrompt 以父请求为字节前缀;隔离模式回归;fork 子代理无 task 工具。Commit `feat(core): fork subagents share the parent's byte prefix (shareContext)`。

### Task 5 (cli): 观测 + B3 归因
每轮 info `cache 94.2% (hit 45.2k / miss 2.7k)`;run 汇总;TUI 页脚 `cache N%`(会话累计,1KB 噪声底线);归因模块:miss > 2×近3轮均值且 >4k → serializePrompt diff → 首条分歧消息 → `⚠️ cache break at <tool> result (turn N)`。TDD:渲染、归因定位(构造分歧)、无 usage 静默。Commit `feat(cli): cache observability + miss attribution`。

### Task 6 (cli): spill + caps + 接线
`run_command` `spillDir` 注入(超限全量落 `<root>/.wudao/spill/<sessionId>/`,结果附 path);glob/grep 2000行/50KB 双上限;`buildToolSet` 接 `contextProbe`(read_file)与 `spillDir`(run_command),三入口传参。TDD:spill 文件+路径提示、caps、接线。Commit `feat(cli): command spill + glob/grep caps + probe/spill wiring`。

### Task 7 (evals): det-06 升级 + det-12/13
det-06 → serializePrompt 真·字节前缀断言(普通轮/工具轮/压缩轮三态);det-12(live):3+ 轮工具链,第 3 轮起命中率 ≥80%;det-13:scripted 重读同文件 → 第二次结果为 elided 且上下文含原文。Commit `feat(evals): byte-prefix det-06, live hit-gate det-12, elision det-13`。

### Task 8: 制度 + live 验收
README `#### KV Cache effect`(含 reasoning-null 陷阱文档)+ 里程碑表行;`../CLAUDE.md` §3.3 DNA 条目("缓存命中是架构不变量…");live 验收:真实 ≥10 轮工具链长会话,报告命中率(目标 ≥99%,否则给出与改造前基线的量化对比并归因)——**先跑一次基线(当前 main 构建)再跑改造后**,两份 transcript 存 `.superpowers/m24-acceptance.md`。Commit `docs: M24 cache-first — README KV section + acceptance`。

---

## Final review gate
`pnpm build && pnpm test && pnpm eval`(det 13/13);whole-branch opus review(重点:B1 回退正确性、fork 字节前缀、暖重放形状、两档时机、归因准确性);finishing-a-development-branch。
