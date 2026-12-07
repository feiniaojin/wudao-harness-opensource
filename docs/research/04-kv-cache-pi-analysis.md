# KV-cache 调研 · 一:Pi 为什么 99.9%(对照 wudao-harness 反思)

> Date: 2026-08-15. 方法:直接读 `pi/` 参考项目源码(60+ 文件,file:line 证据在 `.superpowers/pi-cache-research.md`)。外部报道:开发者 Evan Kim 实测 DeepSeek 接入 Pi 缓存不命中率 0.07%(≈99.93% 命中);Composio 横评 8 款 harness,Pi 平均任务成本最低($0.028,约为 Claude Code 的 1/7)。

## Pi 的五个核心机制(按对命中率的影响排序)

1. **严格 append-only** — 第 N 轮请求是第 N-1 轮的**字节级延长**(`pi/agent-loop.ts:186-312`):历史只 push 不改写,每轮重建请求时从完整日志序列化。每轮新增后缀(未命中 token)只有"最后一条 assistant 消息 + 它的工具结果(+ steering)"。
2. **后缀极小** — 工具结果硬上限 **2000 行 / 50KB**(`truncate.ts:11-12`);`read` 头部截断并附 `Use offset=N to continue` 提示(`read.ts:295-321`);`bash` 尾部截断 + 全量输出落盘临时文件、结果里只给路径(`bash.ts:333, 413-420`)。
3. **前缀零扰动** — system prompt 单字符串、无时间戳/git 状态,唯一变量 cwd 放**最末尾**(`system-prompt.ts:159`);默认仅 4 工具(read/bash/edit/write)且数组顺序固定(`sdk.ts:247`、`openai-completions.ts:1338-1373`);工具集变化才重建 prompt。**序列化确定性**:参数 key 固定序、`store:false`、surrogate 清洗在首发与重放一致、assistant content 恒为纯字符串(`:1160-1184`)。
4. **压缩极克制 + 缓存卫生** — 只在 `contextTokens > window - 16384` 才压(`compaction.ts:235-238`);压缩触发的**摘要调用**使用 `cacheRetention:"none"` + 全新 uuidv7 sessionId,避免挤占主会话的缓存槽(`:570-575`,commit 241431c69);保留最近 20k token。
5. **度量内建** — `cache-stats.ts`:解析 usage 的 hit/miss,5 分钟 TTL 缓存模型,1KB 噪声底线,空闲间隙/换模型导致的 miss 单独归因。

补充细节:
- 中止/出错的 assistant 轮次在重放时**整轮丢弃**而非改写(`transform-messages.ts:189-197`);孤儿 tool_call 补 "No result provided" 合成结果。
- V4 兼容位 `requiresReasoningContentOnAssistantMessages`:deepseek-v4* 给缺 reasoning 的 assistant 消息补 `reasoning_content: ""`(commit 9b103e5e4,修 V4 回放 400);thinking 带 signature 只在同模型回放(`transform-messages.ts:93-117`)。
- Provider 亲和:OpenAI `prompt_cache_key`=sessionId、session-affinity 头(`:656-666, 700-705`);Anthropic 式 `cache_control` 断点(system + 最后工具 + **最后一条消息**,随轮前移)(`:941-989`)。
- 无默认子 agent 工具 —— 主上下文靠"上限纪律"保持小,不是靠委托;session fork 与父会话共享字节前缀(`session-manager.ts:1579`)。

## 对照反思:wudao-harness 三真两伪

**真差距(按代价排序):**

| # | 差距 | 我们的现状 | 代价 |
| --- | --- | --- | --- |
| 1 | **不度量** | providers 完全未解析 `usage`,`prompt_cache_hit_tokens/miss_tokens` 丢弃 | 盲飞:命中率不可见 → 无法归因任何退化 |
| 2 | **read_file 无界** | 全文返回,无 offset/limit/截断;重读同一文件 = 重复全额后缀 | 每轮后缀(未命中 token)被文件内容主导,成本大头 |
| 3 | **tier-1 微压缩过早破前缀** | 48k(64k−16k reserve)即开动 stub 改写历史;Pi 在 window−16k 但其后缀小、极少触发 | 每次 stub 化 = 前缀断点一次冷启动;根因是 ② → 逼近窗口太快 → 压缩太频 |

**不是差距(已对齐):** append-only 消息骨架;门控/steering/todo 看板全部尾部追加;system prompt 字节稳定 + 尾部追加 section;工具序固定;请求 key 序有 pin 测试(det-06);reasoning 不回放(真机大量 tool-call 轮无 400,与 Pi 的补空方案等价兼容——其补空主要防 NIM 镜像 bug)。

## 结论

Pi 的 99.9% 不是单点黑科技,是**纪律总和**:后缀小到极致(2000 行/50KB + offset 分页)+ 前缀永不动(append-only + 静态 prompt + 确定性序列化)+ 压缩极克制(且不污染缓存槽)+ 一直盯着表(usage 解析)。wudao-harness 骨架相同,可修的是三件事:**加表(usage 观测)、瘦身(read_file 分页/截断 + 全工具统一上限)、推迟破prefix时机(压缩阈值)**。

## 待办(本文件是调研系列第一份)
- [ ] 调研 `deepseek-harness/` 参考项目(传闻 KV-cache 纪律优于 Pi)——同样问题清单
- [ ] 整合两份调研 → M24 设计(度量 + 后缀瘦身 + 前缀断言升级 + 压缩阈值)
