# 永久改进循环 · 第 1 轮:claude-code-sourcemap(真 CC 源码)可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/cc-sourcemap-research.md`(377 行,20 项排序 + 已有能力对照 + 证据附录)。本文是提炼与 M26+ 规划输入。

## TOP 10 可移植项(按 用户价值 × 可行性)

| # | 项 | 机制要点(证据) | 预估成本 |
| --- | --- | --- | --- |
| P1 | **系统提示词架构** | 分节 + 静态/动态边界 + memoized section(`constants/prompts.ts:444-577`、`systemPromptSections.ts:20-68`);行为契约补充:被拒调用处理、注入防御职责、最小改动、爆炸半径、并行工具契约 | 低 |
| P2 | **Edit 硬化** | 读状态 LRU + mtime 新鲜度守卫(`fileStateCache.ts`、`FileEditTool.ts:441-473`);引号归一化模糊阶梯(`utils.ts:73-657`);replace_all;教学式错误;±4 行编号片段结果 | 中 |
| P3 | **LLM 友好错误** | 人性化参数校验消息 + 头/尾中截断(`utils/toolErrors.ts:5-132`)—— 一次自纠 instead of 错误汤 | ~80 行 |
| P4 | **TodoWrite 契约** | `content`+`activeForm` 双字段;唯一 in_progress;测试不过不标完成;8 个 `<example>`+`<reasoning>` 块(`TodoWriteTool/prompt.ts:3-184`) | 极低 |
| P5 | **权限丰富度** | Yes / 不再询问(可编辑前缀) / No+反馈回填 tool result;`PermissionUpdate` 规则 allow\|deny\|ask × session/project/user 三落点;Bash `description` 参数进提示 | 中 |
| P10 | **Attachment 框架** | `<system-reminder>` 元用户消息**并入最后一条 tool_result** —— 动态上下文不破缓存前缀(`messages.ts:1835-1873`);1s 超时、getter 错误隔离 | 中 |
| P11 | **重试阶梯** | `withRetry` 生成器产出 UI 进度事件;500ms×2ⁿ+25% 抖动,上限 32s;529 按消息串;3× 过载→回退模型(映射到我们的 provider profiles);上下文溢出 `max_tokens` 自愈。**我们目前零重试** | 低-中 |
| P13 | **外部变更 diff 注入** | 每轮 mtime 探测重读变更文件,只注入 8KB 上限 diff hunks(`attachments.ts:2063-2161`)—— 模型永远编辑磁盘真相 | 低-中 |
| P14c | **Stop-hook 语义 + hook 面** | exit-2/`{"decision":"block","reason"}` → reason 变元消息继续,`stop_hook_active` 守卫 + API 错误跳过;补 PreToolUse/PostToolUse 事件(我们只有 2 个观察位) | 低-中 |
| P14d | **Resume 选择器打磨** | LogOption 元数据(首 prompt 跳过压缩摘要、messageCount、gitBranch、懒 isLite);JSONL 内 `{type:'summary', leafUuid}` 分叉点摘要;AI kebab-case 会话命名(`sessionStorage.ts:2479-2524`) | 低-中 |

**次级梯队**:plan mode 5 阶段 + allowedPrompts(P9)、AskUserQuestion(P8)、microcompact `[Old tool result content cleared]` 档(P12)、Bash git 安全协议 + 后台化(P6)、Read 双上限设计(P7)、@-mentions(P13b)、文件历史/rewind(P14b)、skills 预算列表(P14)。

**已确认不重复移植**(我们已有):读省略、spill+caps、压缩/KV 纪律、子代理/fork、steering 基础、沙箱、MCP、JSONL resume、todo board、TUI gates。

## M26+ 规划建议(自主决策)

- **M26(高价值低风险打包)**:P1 系统提示词架构 + P3 LLM 友好错误 + P4 TodoWrite 契约 + P11 重试阶梯 —— 全部低/中低成本,行为收益大。
- **M27**:P2 Edit 硬化 + P5 权限丰富度(交互较重,单列)。
- **M28**:P10 attachment 框架 + P13 外部变更 diff 注入(两者同根:动态上下文不破缓存)。
- **M29**:P14c hook 面扩展 + P14d resume 打磨。
- 之后:次级梯队按需;并行推进其它参考项目研究(pi extensions/skills、CCB workflow-engine、open-harness runner、CodeWhale、hive)。
