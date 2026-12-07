# M57 全局配置层 + Web 模型选择器 — Spec

> Date: 2026-08-17。来源:docs/research/20-config-layering.md(CC 精确分层语义 + 推荐;用户确认 `~/.wudao/` 方向)+ 用户 Web 模型选择器之问。前置 M56(在飞)。

## §1 全局层(`~/.wudao/`)
- **文件**:`settings.json`、`mcp.json`、`keybindings.json`、`agents/*.json`(角色档案)、`skills/*/SKILL.md` —— **与项目层同 schema**(CC 的 shared-schema 先例);`WUDAO.md` 上下文已有(M54b 最先加载)。
- **优先级**:defaults < **user(全局)** < **project**(项目)—— 项目赢。
- **合并语义**(照 CC):settings 深合并,permissions/hooks 等**数组拼接去重**(全层级累积);MCP 按 server 名替换(项目同名服务器覆盖全局);keybindings 按键覆盖;agents/skills 同名**项目赢** + `ShadowedProfile`/加载警告标注来源。
- **信任门(CC RCE 先例照搬)**:凡提权的键(**bypass/auto 类、protected-path 豁免、env 注入)**只认全局层或拒绝从项目层放宽 —— 项目 settings 不得引入提权;插件/扩展目录**不做全局**(代码执行信任边界,后续有 trust gate 再议);凭据永不进 settings(v1 无此需求,预留 `~/.wudao/.credentials.yaml` 0600 位)。
- **接线点**:`loadHooksSettings`/`loadSidecarSettings`/`loadLongTaskSettings`/`loadWriteVerifySettings`/`loadLongOutputSettings`/permissions watcher/`loadKeybindings`/`loadMcpConfig`/roster 加载/skills 加载 —— 统一走一个新的 `cli/src/settings-layer.ts`(读两层 + 合并;各 loader 从它取"有效配置")。`/config` 展示来源标注(global/project/flag)。
- 环境变量:`WUDAO_GLOBAL_HOME`(默认 `~/.wudao`,测试/CI 用)。

## §2 Web 模型/供应商选择器 + TUI 菜单化
- **Web StatusBar**:model 段可点击 → 弹出选择器(列出 provider 矩阵全部模型 + 当前 provider 标记;跨 provider 选项禁用并提示 `--provider` 重启,M56 后接池);点击 = 发 `/model <name>`。
- **TUI**:状态栏 model 段 Enter/点击(M-click 不可 → 快捷键 `M` 或 `/model` 菜单化:裸 `/model` 已列表,增数字选择);`/effort` 同理。
- 协议:statusline snapshot 已携带 model/provider;选择器纯前端基于 `/model` 裸列表数据。

## 验收
- 单测:两层合并矩阵(深合并/数组并集/同名覆盖/提权拒绝);`WUDAO_GLOBAL_HOME` 隔离;各 loader 从层取数;MCP 按名替换;skills/agents 同名项目赢 + 警告。
- det-43:全局 permissions + 项目 permissions 并集生效;项目层尝试提权被拒;全局 skill + 项目同名 skill → 项目赢(警告出现)。
- live:`~/.wudao/settings.json` 放全局 sidecar/权限,新项目直接生效;Web 点选切模型。
- 全量绿;/config 来源标注。

## 不做
扩展/插件全局化;managed/policy 企业层;`.local` 覆盖层(后续);凭据文件(预留位,不实现)。
