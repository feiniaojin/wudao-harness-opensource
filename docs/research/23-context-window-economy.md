# CC《探索上下文窗口》差分 — 上下文经济语义选摘（只取高价值）

> Date: 2026-08-18。来源:用户粘贴的 CC 官方上下文窗口模拟文档。**用户令(沿用 22 号):只选高价值,禁止照搬。**
> 这份文档的价值:把源码难读出的**精确语义**写成了文——压缩存活矩阵、技能重注入上限、hook 的 context 通道、defer 阈值模式。

## ✅ 已对齐(探针证实)

| CC 语义 | 我们的状态 |
| --- | --- |
| skills 零驻留(描述列表+按需读体) | 同款设计:`skills.ts:14`(模型按需 read_file 整个 SKILL.md) |
| MCP 工具 defer(schema 按需加载) | M35 `shouldDefer` + `load_tools`(`core/src/defer.ts`) |
| 子代理独立上下文+工具裁剪 | M29 child ToolUseContext + sidechain JSONL;`agents/contract.ts:26` roleToolNames 排除 |
| 自动记忆注入上限 | M49(≤4 条/2400 字符,严于 CC 200 行/25KB) |
| 压缩后技能不消失 | **M48 幽灵技能标记**(`[SKILL_PRUNED:…]` 重载指令)——CC 无此机制,我们更省 |
| /context 分类分解 | M55 已有 |
| `/compact focus` | 已排 M58(#3) |
| git 状态注入(分支/未提交概要) | 已排 M58(#9);本档确认"系统提示尾部块"=尾部追加,与缓存不变量一致 |
| 系统提示/CLAUDE.md/记忆压缩后重注入 | 我们稳定前缀天然存活,无需特判(CC 的 skill 列表特例对我们不适用——列表在前缀里) |

## 🎯 选取(高价值缺口)

| # | 特性 | 价值论证 | 量级 | 排期 |
| --- | --- | --- | --- | --- |
| 1 | **压缩后调用技能混合重注入**:CC 重注入调用过的技能体(cap 5k/技能、总 25k、oldest-first 逐出)保依从性;我们 M48 幽灵标记 ~0 成本但要求模型重读。**混合式:只重注入最近 1 个调用技能(截 5k),更早的保持标记** | 依从性与 token 成本的折中;与 M24 补偿教义一致(压缩改写历史须声明补偿) | S | **M58** |
| 2 | **Hooks `additionalContext` 通道**:hook 输出 JSON `hookSpecificOutput.additionalContext` 进入模型上下文;**plain stdout ≠ context**(仅 debug log);exit 2 → stderr 作为错误 surfaced;带 cap(CC 无截断是坑,我们加 8k 上限,轮内追加注入,缓存安全) | 文档化的 hook→模型 信息回馈通道;CC 明示"stdout 不进上下文"这个语义本身就该有 | M | **M62** |
| 3 | **TUI bang `!command` 模式**:shell 输出前缀进下一条用户消息(用户主动 grounding,零工具调用) | 高频 UX;探针证实无此功能 | S | **M58** |
| 4 | **defer auto 阈值模式**:启动时估算 schema tokens,≤ 窗口 10% 直载、否则 defer(CC `ENABLE_TOOL_SEARCH=auto` 同义) | M35 的精细化:小工具集不必付 defer 往返 | S | **M62** |
| 5 | **压缩摘要继承 reasoning_effort**:tier-2 摘要调用透传会话 effort(探针:compaction.ts 无) | 一行透传,思考模型的摘要质量 | Tiny | **M58 顺带** |

## 📐 设计注记(写进对应 spec,不单列)

- **M62 rules 语义定案**(本档给出权威参照):paths 规则在**首次匹配读取时追加进消息历史**(非投影常驻);压缩后随历史被摘要掉,**再次匹配读取时重载**(CC 同款——简单且缓存安全);**子目录 WUDAO.md = 同机制特例**(规则 paths 指向自己所在子树)。
- **压缩存活矩阵**收录进 docs/ARCHITECTURE.md 附录(教学+对齐我们的补偿教义):稳定前缀区(系统提示/上下文文件/记忆)不变;消息历史区(文件读取/paths 规则/调用技能)被摘要;幽灵标记区(M48)主动补偿。

## ❌ 不做 / 缓议

| 项 | 裁决 |
| --- | --- |
| 1M token `[1m]` 窗口变体 | provider 侧能力,非 harness 工作 |
| 可视化上下文模拟器 | 文档产物;/context 已有真实数据 |
| skill 列表压缩后不重注入的特判 | 我们列表在稳定前缀,天然存活 |
| 子代理结果 usage trailer(token+时长) | **缓议**——budget.ts 内部已跟踪,/agents 已展示 |
| 摘要继承 extended-thinking 的完整开关矩阵 | 只取 reasoning_effort 透传(#5),其余不做 |

## 排期落位(并入 21 号总表)

- **M58 再追加 3 小件**:#1 技能混合重注入、#3 bang 模式、#5 effort 透传(均为 S/Tiny,compaction/体验批次内聚)。
- **M62 再追加 2 件**:#2 hooks additionalContext 通道(M)、#4 defer auto 阈值(S)。
- M57(在飞)/M59 Web 工具/M60 Slack 不变。
