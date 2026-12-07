# M33 权限丰富度 + Hook 面扩展 + Resume 打磨 — Design Spec(CC P5/P14c/P14d)

> Date: 2026-08-17. 来源:docs/research/06。自主决策。

## §1 权限丰富度(P5)
- 询问菜单升级:`y`(本次)/ `a`(本会话不再问此工具)/ `n`(拒绝)。`a` → 会话级 allowlist(工具名,或"工具名:path 前缀"当输入含 path);REPL/TUI 同步;一次性非交互路径不变(fail-closed)。
- **No 反馈回填**:拒绝时注入可选用户理由(`n <reason>` 输入)→ 作为 tool 结果的一部分回给模型(`permission denied by user: <reason>`),模型可改道。
- `PermissionUpdate` 规则:`.wudao/settings.json` 增 `permissions: {allow: string[], deny: string[], ask: string[]}`(模式 `tool` / `tool:path-prefix`),会话 allowlist 之上、内置模式之下;变更即时生效并打印回执。

## §2 Hook 面扩展(P14c)
- `AgentHooks` 增 `onPreToolUse?(name, input) => void | {block:true, reason}` 与 `onPostToolUse?(name, input, result)`(观察不拦截 / 拦截 fail-closed);loop 在 canUseTool 之前/工具完成后调用;throw 安全(观察者隔离 / 拦截降级放行+警告)。
- hooks-config 支持新事件(`preToolUse`/`postToolUse` 命令式,载荷 JSON stdin;block 语义 = exit≠0 或 stdout 首行 `{"block":true,"reason":…}`)。

## §3 Resume 打磨(P14d)
- `--list-sessions` 升级:表格 `id · 时间(mtime)· 消息数 · 首条用户消息前 50 字(跳过 marker/note)· model`。
- 会话命名:首条用户消息派生 kebab-case 短名(≤6 词),存 JSONL `session_name` 条目;`--list` 与 TUI 头部显示。
- TUI `/resume` 交互选择器:列出最近 10 个,数字选择载入(新命令,复用 list 数据)。

## 验收
- 单测:菜单三键语义/会话 allowlist 优先级/No 理由回填/PermissionUpdate 三向矩阵即时生效;两 hook 的拦截/观察/throw 语义 + 配置桥;list 行格式/命名派生(中英文首条)/`/resume` 选择。
- det-23:确定性 —— deny 规则拒绝、session-allow 放行、onPreToolUse block 注入理由、resume 列表行形状。
- live:`n 需要先看测试` 拒绝后模型改道;`/resume` 走一遍。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿(det 26)。

## 不做
跨会话持久 allowlist(项目级 settings 已覆盖);hooks 的 JSON 出参改写工具输入(P14c 只观察/拦)。
