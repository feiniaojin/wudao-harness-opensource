# 永久改进循环 · 第 2 轮:pi 扩展性架构可移植候选

> Date: 2026-08-16. 完整报告:`.superpowers/pi-extensions-research.md`。对象:`pi/` 的扩展/Skills 体系(缓存已另见于 04)。

## TOP 候选(按 价值 × 可行性)

| # | 项 | 机制要点 | 成本 | 去向 |
| --- | --- | --- | --- | --- |
| 1 | **Skills**(我们:无) | `SKILL.md` frontmatter(name/description/位置);`<available_skills>` XML 块**追加 system prompt 尾部**(仅当有 read 工具);模型用 read 按需加载全文;`/skill:name args` 展开为 `<skill>` 包裹 user 消息。单文件实现:`core/skills.ts` 488 行 | 3-5 天 | **M27 主菜** |
| 2 | **原生 `.agents/skills` 位置** + settings 路径 | 免费复用 Claude Code/Codex/Anthropic 的 skills 生态 | +0.5 天 | M27 一并 |
| 5 | **模型状态作会话条目** | `model_change`/`thinking_level_change` JSONL 条目;路径遍历叶→根解析当前模型;fork 自动继承历史模型;无需元数据存储 | 0.5-1 天 | M28 候选 |
| 6 | **`compat.reasoningFormat` 枚举** | 一个字段覆盖 deepseek/zai/qwen/qwen-chat-template/openrouter/together/baseten 的 thinking 参数形状 + `thinkingLevelMap` + URL 嗅探 `supportsReasoningEffort` —— CN 推理模型目标的直接弹药,省数周端点试错(`packages/ai/src/types.ts:550-620`) | 低 | **M28 候选(优先)** |
| 7 | **动态工具加载(defer)** | 追加式检测 + 结果上记录 added;Anthropic `defer_loading`/OpenAI `tool_search` 原生惰性;懒加载工具**不得带 promptSnippet**(否则重建 system prompt 破缓存)—— 实现我们 DNA 里的 `shouldDefer` | 中 | M29+ |
| 9 | **`appendEntry` 自定义条目** | 扩展状态持久化 JSONL 但不投影进上下文 | 1 天 | 随 ExtensionAPI |
| 3 | **ExtensionAPI 模式** | 默认导出工厂 `pi: ExtensionAPI`;~40 类型化事件 + 注册器(tool/command/shortcut/provider/renderer);顺序链式 handler、类型化结果合并;handler try/catch 隔离 | 5-8 天 | 大项,单列 M3x |
| 8 | **`agent.transformContext`** | `structuredClone` 副本上链式改写投影 —— 扩展编辑模型可见而不动持久历史(我们"模型可见≠运行时已知"的实现化) | 中 | 随 ExtensionAPI |
| 10-12 | provider 注册扩展 / `resources_discover` + ResourceLoader(SourceInfo+冲突诊断)/ 键绑定 `app.*` 注册表 + JSON 覆盖 | 各自独立小项 | 低-中 | M29+ |

**确认优势(我们已领先)**:MCP 一等公民(pi 无);五层权限管线(pi 故意不做内置 —— 我们保留信任控制);fail-closed 工具工厂。

**不移植**:pi 的无权限默认与同进程未沙箱扩展模型 —— 与我们 DNA 冲突。

## 对 M26+ 排程的影响

- M26(CC 低风险包:P1 系统提示词架构 + P3 LLM 友好错误 + P4 TodoWrite 契约 + P11 重试阶梯)维持不变,先行。
- **M27 = pi Skills(候选 1+2)** —— 单文件、生态兼容、用户可见价值最高。
- **M28 = reasoningFormat 枚举(候选 6)+ 模型状态条目(候选 5)** —— CN 推理模型深适配。
