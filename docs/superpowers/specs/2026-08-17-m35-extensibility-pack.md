# M35 pi 扩展包 — defer 工具加载 + appendEntry + 键绑定注册表

> Date: 2026-08-17. 来源:docs/research/07 候选 7/9/12。自主决策。

## §1 defer 工具加载(pi 7,实现 DNA `shouldDefer`)
- Tool 接口已有 `shouldDefer` 判断;落实:`shouldDefer(): true` 的工具**不进** system prompt 的 tools 数组与请求,注册为 `<name>: (args) => full definition` 的**轻量占位** —— 请求 tools 数组尾部追加一条 `deferred_tools` 元工具(名称 `load_tools`,参数 `{names: string[]}`,描述列出可延迟工具的一句话摘要);模型调用它 → 该 run 后续请求把所选工具的定义**追加进 tools 数组尾部**(append-only,KV 安全:tools 段长度变化在 tools 尾,消息前缀不变 —— 注意:tools 在 system 之后,追加会破坏其后前缀,故**只在 run 首次 defer-load 时一次性变化**,与 Pi 语义一致,README 记缓存代价)。
- 内置 defer 候选:`task`/`agent_*`/`workflow` 类(MCP 工具不 defer);`WUDAO_DEFER_TOOLS=off` 全量加载回退。
- 权限/门控不变(工具执行仍走管线)。

## §2 appendEntry(pi 9)
- session store 增 `appendEntry(id, entry: {type: string, data: unknown})`(非消息,已过滤);CLI 导出简单封装供未来扩展(本期仅 API + 测试 + 在 TUI 状态条读取 `deferred_loaded` 条目计数)。

## §3 键绑定注册表(pi 12)
- `tui/keybindings.ts`:命名注册表(`app.submit/abort/history-up/…` 各默认键) + `.wudao/keybindings.json` 覆盖(unknown 名警告);app.tsx 的 useInput 分支改查注册表;README 键位表。

## 验收
- 单测:defer 占位/加载追加/一次性变化/off 回退/子集不含 defer 工具;appendEntry 持久+过滤;键绑定覆盖/未知警告/默认回退。
- det-25:确定性 —— 带 defer 工具的会话首次请求 tools 无 task,模型 load_tools 后第二次请求含之;off 模式 tools 全量。
- live:`@README 概述` 无 defer 感知;让模型 spawn 后台 agent,观察 load_tools 一次后继续。
- 全量绿(det 28)。

## 不做
每工具 defer 策略配置(内置白名单);键绑定冲突解决(首胜+警告);appendEntry 的 UI 编辑器。
