# R4 综合取舍 — 跨三项目 24 候选的裁决与排期

> Date:2026-08-20。来源:research 36(dsh)/37(pi)/38(CC)。原则:不与已有排期重复、按价值/成本比、多 worktree 并行。

## 🎯 R4 采纳(组成新里程碑)

### M70 = 内核强化包(pi 三件 + CC 重试深度)
| # | 特性 | 来源 | 量级 |
| --- | --- | --- | --- |
| 1 | **截断工具调用守卫**:stopReason=length 时全部工具调用标错(解释性错误结果+重发指令),绝不执行抢救解析的参数 | pi 3 | S |
| 2 | **溢出 compact-and-retry-once + 三守卫**(陈旧压缩前 usage/异模型/零 usage 回退字符估算)+ retainedTail 携带 | pi 2 | M |
| 3 | **仅前台重试白名单**:按"人是否阻塞"分类 API 调用;后台(摘要/标题/分类器)过载立即退避 | CC 1 | S |
| 4 | **max_tokens 溢出自修**:正则解析 400 取 inputTokens/contextLimit;retryContext.maxTokensOverride=max(3000, ctx-in-1000, thinking+1) 重试 | CC 5 | S |

### M71 = 无 key 快照回放 evals + 负注入断言(dsh 8)
| # | 特性 | 来源 | 量级 |
| --- | --- | --- | --- |
| 5 | **录一次(带 key)→ 永远无 key 回放**:真实子进程路径,diff 组装请求/规范化输出/持久日志;DSH_SNAPSHOT=record 录制/refresh 重放 | dsh 8 | M |
| 6 | **负向提示注入断言**:挂一段"此文本必须不达模型"标记,断言请求头无它 | dsh 8 | S |

### M72 = 渲染性能包(CC 渲染管线)
| # | 特性 | 来源 | 量级 |
| --- | --- | --- | --- |
| 7 | **Markdown LRU + 语法快路 + 流式边界推进**:词法 token LRU(max 500);前 500 字符正则探测无语法即跳;流式只重词法不稳定后缀 | CC 6 | M |
| 8 | **变换管线与渲染切片分离**:O(n) useMemo 排除 renderRange,滚动不重建 | CC 1.3 | S |
| 9 | **语义塌缩层**:读/搜/写分组+同标签钩子摘要合并(时长 max 非求和) | CC 1.4 | S |

### M73 = Agent Notes 冻结档案(dsh 1)
| # | 特性 | 来源 | 量级 |
| --- | --- | --- | --- |
| 10 | **RFC 级决策语料**:lifecycle×class 路径;每非平凡 PR 必加一条;取代审计;Alternatives considered 必填;sha256 append-only manifest;价值策展技能 | dsh 1 | M |

## 🔄 已有排期覆盖/增强(不重复立项)
- steering/followUp 队列(pi 1)→ **已有 M18 steering**;增强项:QueueMode one-at-a-time+followUp 边界=入 M70 顺带
- 条目树+分支(pi 4)→ **已有 M53 分支**;LLM 分支摘要=入 M67(TUI+会话)增强
- 扩展事件门控(pi 5)→ **已有 M63 Hooks 2.0 spec**(M64 顺延号);pi 的 input 三值/before_* 取消补进该 spec
- 可嵌入线协议(pi 6)→ **M61 Runtime API 排期中**;CBOR 帧+attach/detach+快照优先=该 spec 补强
- SQLite 写者租约(pi 7)→ M62 已有 JSONL;SQLite 后端入远期
- 溢出恢复→ M70 #2 覆盖
- 工具结果持久化+强制重读(CC 3)→ **M46 已有**;每消息聚合预算+严格指令补入 M70 顺带
- 缓存范围分层(CC 4)→ **M24 cache-first 已并**;边界标记精化=M70 顺带评估
- MCP 内部(CC 3.x)→ M62 defer auto 已排;重连退避/描述截断/输出梯补进 M66(工具/权限面)
- 确定性审批缝(dsh 4)→ **已有 sidecar M45**;封闭词表+审计对=对照精化(研究级,暂不动)
- 状态线契约(CC 5)→ TUI 已内置;脚本化 statusline=M67 排期中

## ❌ 裁决不做
- Cordis 全插件架构(dsh 2)——我们的 Trust-Laddered Hybrid Kernel 已定;vm 沙箱教学 trap 单独考虑入 M69 sandbox-v2
- CBOR 线协议完整复制——我们 WS+JSON 已定,取 attach/detach 语义即可
- SQLite FTS——搜索当前无性能痛点

## 执行计划
四个新里程碑(M70-M73),**两两并行**(文件所有权:M70=core+providers,M71=evals,M72=web,M73=docs+scripts),每批经审后合并。
