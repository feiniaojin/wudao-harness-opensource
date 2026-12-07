# M24 Cache-First 设计 Spec —— 度量、瘦身、前缀定理、压缩经济、制度(含五项超越)

> Date: 2026-08-15. Status: 范围确认(用户:"都做,必须比他们做得更好");调研输入:`docs/research/04-kv-cache-pi-analysis.md`(Pi)、`05-kv-cache-integration.md`(dsh + 三家对照)。

## 目标(可验证)

长会话**缓存命中率 ≥99%**(度量落地后以 live eval 断言);**重读零成本**(B1);**fork 子代理前缀全共享**(B2,shareContext 模式);**每次前缀断裂可归因**(B3);压缩触发与时机**由真实数据驱动且最小化浪费**(B4/B5)。

## §1 度量与归因(含 B3)

**providers**:`openai-compatible.ts` 解析 `usage` —— `prompt_cache_hit_tokens` 与 `prompt_tokens_details.cached_tokens` 取**互斥合并**(dsh 规则:两者按不相交计数,避免双计);非流式直接读;流式在请求体加 `stream_options: { include_usage: true }`,最后一个 chunk 携带。**usage 通道**:`ModelInput` 增加可选回调 `onUsage?: (u: { promptTokens, cacheHitTokens, cacheMissTokens }) => void`(additive、非破坏 —— `generate` 返回类型与 `AssistantMessage` 均不变,流式/非流式统一走回调,loop 在回调里发事件)。注意:请求体新增 `stream_options` 字段不改变 prompt token 内容(缓存安全),但 **M16 的字节 pin 测试需同步更新**(它断言的是请求体 key 序)。

**core loop**:新增 LoopEvent `{ type: "usage"; turn; usage }`(additive);`runAgentLoop` 原样转发。CLI:
- 一次性/REPL:每轮 info 行 `cache 94.2% (hit 45.2k / miss 2.7k)`;run 结束打会话汇总(加权命中率)。
- TUI:页脚常驻 `cache N%`(分母 = 本会话累计 prompt tokens;不足 1KB 忽略噪声)。

**归因(B3)**:CLI 维护上一轮请求的序列化前缀(provider 暴露 `serializeRequest(input): string` 纯函数,或 core 侧统一序列化器 —— 取 provider 侧导出,core 不依赖 provider 则由 cli 注入比较器)。当本轮 hit 率显著下跌(阈值:miss tokens > 2×近 3 轮均值 且 > 4k),diff 两次序列化,定位**第一条分歧消息**,报告其 role、产生工具(tool 消息的 name 字段)、轮次(按消息序回溯)→ `⚠️ cache break at <tool> result (turn N)` warning。实现为 cli 层诊断模块(纯函数 + 注入,易测)。

**live eval 门(det-12)**:3+ 轮真实工具链任务,断言第 3 轮起命中率 ≥80%(首两轮含首写;阈值保守起步,后续收紧)。

## §2 后缀瘦身(含 B1)

**read_file 改造**:参数增 `offset?: number`(1-based 行号)、`limit?: number`、`force?: boolean`;默认**头部截断 2000 行 / 50KB 双上限**(先到者),截断时尾部附 `… (N more lines / M more KB — call again with offset=<next>)`;`offset` 越界返回友好错误。描述更新说明分页用法。

**零重复省略(B1)**:`createReadFileTool` 增注入依赖 `contextProbe?: () => readonly AgentMessage[]`(cli 传入 `() => state.messages`;core 保持零依赖 —— probe 由调用方提供,缺省则不省略)。执行时:读文件 → 若 `!force` 且内容(逐字节)在 probe() 返回的任何消息 content 中存在 → 返回 `{content: "[elided] <path> unchanged — identical content already in your context (pass force=true to re-read)", isError: false}` + 首行哈希前 8 位。构造保证:压缩替换掉旧内容 → 在场检测失败 → 自动回退全文。`run_command` 同理不做(输出天然时效性)。工具 description 同时写明 `force` 用法。

**spill 落盘**:run_command 超限输出全量写 `.wudao/spill/<sessionId>/<hash>.txt`,结果尾部附 `(full output: <path>)`;`createRunCommandTool` 增可选 `spillDir`(cli 按 session 注入 `<root>/.wudao/spill/<sessionId>`;缺省不落盘 —— core 不感知 session)。read_file 截断的剩余部分不 spill(offset 分页足够)。glob/grep 对齐 2000 行/50KB 双上限(现有 200 条上限保留)。

## §3 前缀定理(含 B2)

- **det-06 升级**:断言从元素级改为**序列化字节前缀**(用 provider 导出的同一序列化函数):第 N+1 次请求的完整前缀字节串以第 N 次为前缀(工具轮/普通轮/压缩轮分别断言;压缩轮断言"summary 前的 system+tools 段一致 + 压缩后重建")。
- **重建一致性测试**:同一 messages 数组两次构建请求(新对象、乱序 key 输入)序列化字节相同(序列化器内部固定 key 序)。
- **B2 fork 模式前缀共享**(review 修正:子代理独立 system prompt 会让前缀在第 1 个 token 分歧,仅对齐 tools 序毫无价值 —— 真正有效的共享形态是 dsh 式 fork):`task` 工具参数增 `shareContext?: boolean`。`shareContext: true` 时,子代理**不再用独立 system prompt**,而是复用父会话的 `systemPrompt + 完整工具数组 + 当前消息快照(state.messages 副本)**,在尾部追加一条 user 任务简报 `[subagent task] <prompt>` —— 子代理请求是父会话上一请求的**字节级延长**,共享段全部命中父会话已付的缓存,子代理只付自己的增量。隔离性声明:fork 模式子代理可见父上下文(适用于调研扇出/并行验证);默认 `shareContext: false` 保持现有隔离语义(coder 隔离不变)。`runSubagent` 增 fork 分支(直接用传入 state 构造);`BUILTIN_SUBAGENT_TYPES` 增加 `fork` 描述(工具集 = 父集减 task 自身,防递归)。新增测试:fork 子代理的 ModelInput 序列化以父请求序列化为字节前缀;隔离模式不受影响。

## §4 压缩经济(含 B4/B5)

- **阈值**:`contextWindowTokens - reserveTokens`(现 64k−16k=48k)改为 `0.8 × contextWindowTokens`(51.2k);`WUDAO_CONTEXT_WINDOW` 语义不变。
- **B4 真实 usage 触发**:loop 若当 run 已收到 usage 事件,以 `max(estimateTokens(...), lastPromptTokens)` 判定压缩触发(真实值更准);无 usage(测试/脚本模型)回退估算。
- **B5 轮界时机**:tier-1/tier-2 触发分两档:估算/真实占用 ≥ 阈值但 < 阈值+8k("逼近")→ **延迟到本轮结束、下一轮模型调用前**执行(在 turn 边界,不浪费当前轮后缀);≥ 阈值+8k 或 provider 413(reactive 已有接口)→ 立即压。实现:loop 在 turn 结束点检查 pendingCompaction 标记。
- **暖前缀摘要重放(dsh 式)**:tier2Compact 的摘要调用不再构造独立短请求,而是**字节级重放**当前请求的 system+tools+被压区间消息,尾部追加 user 指令("summarize the conversation above…")。命中原理:被压区间是上一真实请求消息序列的**前缀**,故摘要调用的输入是上一真实请求的字节前缀 → 摘要调用以近零边际成本取得全量上下文(其自身 prompt 费用几乎全命中)。`summarizeSpan` 改造为接受完整 ModelInput 构造;输入上限沿用 24k(对被压区间超出部分仍先截断 —— 截断发生在重放尾部,不破坏前缀)。
- 压缩后 emit 的 `compacted` 事件已有 before/after;CLI 汇总行标注 `(cold turn expected)`。

## §5 制度

- README 增 `#### KV Cache effect` 章节:本包哪些行为影响缓存、如何验证(det-06/det-12)。providers/cli/core/evals 四个包各一段(合并进各包 README 或根 README 分节 —— 取根 README 分节,现有包无独立 README,不新增文件)。
- `../CLAUDE.md`(容器根)§3.3 增一条 DNA:"缓存命中是架构不变量:append-only、确定性序列化、后缀最小化;任何改写历史的特性必须声明其缓存代价与补偿"。
- det-06/det-12 + 重建一致性测试进 CI(已在 CI 跑 pnpm eval)。

## 边界与不做

- reasoning 回放维持不回放(真机验证兼容;dsh 的 null 陷阱文档化进 README KV 章节)。
- 不做自适应自动调参(B1-B5 落定后观察;命中率数据先行)。
- 不做 Anthropic 式 cache_control 断点(OpenAI 兼容端点无此语义;DeepSeek 自动前缀缓存)。
- spill 仅 run_command;read 靠 offset 分页。

## 测试与验收

- core 单测:省略探针(在场/不在场/force)、read 分页与双上限、压缩阈值/两档时机、暖前缀摘要调用的请求形状(捕获 ModelInput 断言前缀重放)、usage 触发合并逻辑。
- providers 单测:流式 include_usage 解析、双字段互斥合并、序列化函数导出的字节稳定性。
- cli 单测:页脚/每轮行渲染、归因 diff(构造分歧 → 定位工具+轮次)、fork 子代理字节前缀断言(B2)。
- evals:det-06 升级、det-12(live 命中率门)、det-13(deterministic:B1 省略 —— scripted 重读同文件,断言第二次 read 结果为 elided 且模型可见上下文仍含原文)。
- live 验收:真实长会话(≥10 轮工具链)命中率报告 ≥99%(或给出与基线的量化对比);`.wudao/evals/last.json` 含 cache 字段。
