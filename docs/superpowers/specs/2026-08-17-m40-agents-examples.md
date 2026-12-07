# M40 扩展超时 + Plugin Agents 翻译 + 示例集 — Spec

> Date: 2026-08-17. 自主决策。三项:M39 parked minor、研究 06/07 遗留、文档收尾。

## §1 扩展 handler 超时(parked minor)
- 扩展事件 handler 包 `withTimeout`(默认 10s,`WUDAO_EXTENSION_TIMEOUT_MS`);观察事件超时 → 警告跳过;拦截事件超时 → 降级放行(与 throw 同路径)。配置 hooks 已有 timeoutMs 先例,对齐。

## §2 CC plugin agents/ 翻译
- 插件的 `agents/*.md`(frontmatter `name/description/tools?/model?` + 正文 prompt)→ 翻译为 AgentRoleProfile:systemPrompt=正文、toolNames 按 `tools` 字段映射(逗号列表,未知名忽略+警告)、model/provider 钉死映射到我们的 profile 字段(仅同名 provider 有效,否则警告忽略);注册进 roster(优先级:内置 < 工作区 .wudao/agents < **插件 agents**?反 —— 工作区应胜:内置 < 插件 < 工作区,ShadowedProfile 回执)。`plugin list` 计数含 agents。
- 不支持的 frontmatter 字段警告列出。

## §3 示例集(`examples/`)
- `examples/extensions/`:`01-echo-tool.mjs`(工具+命令)、`02-guard.mjs`(pre_tool_use 拦截 + 时段限制演示)、`03-session-notes.mjs`(appendEntry/readEntries);
- `examples/agents/` 补 `reviewer.json`(frozen GLM 钉死)与 `explorer.json`(只读)已在 M30 —— 补 README 索引;
- `examples/plugins/demo/` 完整 CC 插件样例(skills+commands+agents 三资产);
- README Examples 章节索引全部样例并给一键复制命令。

## 验收
- 单测:超时矩阵(观察/拦截/正常/关);agents 翻译(frontmatter 各形、工具映射、优先级遮蔽、坏字段警告);示例文件全部可加载(smoke:loader 循环 examples/extensions 真加载注册)。
- det-29:确定性 —— 带超时慢 handler 的扩展被跳过;插件 agents 翻译后 roster 查询命中。
- live:examples/02-guard 演示拦截。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 32)。

## 不做
agents/ 的 orchestration 字段(whenToUse 等)语义化;示例的 npm 分发。
