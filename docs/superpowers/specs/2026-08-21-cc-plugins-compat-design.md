# CC 生态技能/插件安装与兼容 — Design

> 2026-08-21。来源：用户令「skill 和 plugin 的安装是很重要的环节，实现并兼容」+ Claude Code skills/plugins/marketplace 官方文档 + superpowers 多 harness 安装范式。两项裁决：**三入口（slash + CLI + Web 设置页）**；**验收=真装 superpowers 跑通**。

## 现状与缺口

已有（M27/M36/M53/M63-C）：`.claude/skills`+`.agents/skills` 工作区发现；`.claude-plugin/plugin.json` 插件布局（skills/commands($ARGUMENTS/$N)/.mcp.json/hooks/agents 只读映射到 wudao 机制）；`context: fork`；技能位钩子；渐进披露清单。
缺口：市场+安装层；个人级技能层；frontmatter 超集；`${CLAUDE_SKILL_DIR}` 等替换与 `` !`cmd` `` 动态注入；`/name` 与 `/plugin:skill` 调用形态；插件钩子事件名映射（现仅 4 个 v1 名）。

## A. 市场与安装引擎（cli 层，核心）

### 市场格式与源

CC 兼容 `.claude-plugin/marketplace.json`：`{ name, description?, plugins: [{ name, description?, source, version? , …}] }`（未知字段忽略）。源四形态：
- GitHub `owner/repo`（clone 默认分支）
- git URL（https/ssh，可 `#<ref>` 附分支/tag）
- 本地目录（含 `.claude-plugin/marketplace.json` 的根）
- 本地 `marketplace.json` 文件直指
（纯远程 JSON URL 市场不做 v1——git+本地覆盖 superpowers。）

### 存储与作用域

- 市场本体：clone/copy 到 `<globalHome>/marketplaces/<market-name>/`；注册表 `<globalHome>/marketplaces.json`（`[{name, source, addedAt}]`）。
- 插件安装：**复制**插件目录到作用域根——user 级 `<globalHome>/plugins/<dir>/`（新发现根）、project 级 `.wudao/plugins/<dir>/`（现有根）。local 作用域不做 v1。
- 启停：全局设置 `enabledPlugins: { "<name>@<market>": true|false }`；disabled = 不参与发现。卸载=删目录+注销记。
- **安装绝不执行代码**：无 postinstall、无脚本；复制即完成（信任决策=用户选择安装；Web/CLI 安装时展示「将安装内容」明细——skills/commands/agents/hooks/MCP 计数——再确认）。

### 引擎操作（单一实现，三入口共用）

`marketplaceAdd(source, name?) / marketplaceList / marketplaceUpdate(name) / marketplaceRemove(name)`（remove 提示将连带卸载其装出的插件）；`pluginInstall(name, market, scope) / pluginUninstall / pluginEnable / pluginDisable / pluginList`。
- `pluginInstall` 解析市场条目 → 复制 → 登记（记录来源市场与版本/commit）→ **热重扫**。
- **热重扫缝**：技能/插件加载本在 boot 走 index.ts 的装配函数；抽出 `rescanExtensions()`——重跑加载、交换 driver 选项引用（skills/hooks/mcp/plugins 数组新引用即生效，append-only 历史与缓存前缀不动——技能清单在系统提示尾部，重扫后新清单随下一次请求生效，符合 M24 尾部追加语义）。
- `--plugin <path>` 一次性挂载照旧。

## B. 斜杠 + CLI 入口

- `/plugin <sub> [args]`：REPL/TUI 共用（slash 路由表新条目，help 列入）；子命令=引擎操作名；输出为 notice（中文文案家族）。
- `wudao plugin <sub>` / `wudao plugin marketplace <sub>`：同引擎，exit code 表成败；`--json` 输出机器可读形态（Web/脚本用）。
- 安装类操作完成后调用 `rescanExtensions()`；REPL/TUI 即时生效，one-shot 提示「下次会话包含」。

## C. Web 设置页「插件」页签

- SettingsPage 新页签：市场上（添加框=源字符串；已注册市场列表+update/remove）、Discover（选中市场的插件列表：名称/描述/版本/「将安装」明细计数）、已装列表（作用域分组；enable/disable/uninstall 按钮；busy 安全——安装类操作不触碰会话）。
- WS op 组（UiDriverPort，settings-ops 模式）：`pluginList` / `pluginMarketList` / `pluginMarketAdd(source)` / `pluginMarketUpdate` / `pluginMarketRemove` / `pluginInstall(name, market, scope)` / `pluginEnable` / `pluginDisable` / `pluginUninstall`。安装确认在 web 侧（明细已展示），op 即执行。
- 协议镜像 + PROTOCOL.md 行；旧服务器兼容（op 缺失→页签降级提示「升级 wudao 后可用」）。

## D. 技能兼容升级（skills.ts）

### 发现层级（first-wins）

`.agents/skills` > `.wudao/skills`（项目原生）> **`~/.claude/skills`（个人级，新增）** > `.claude/skills`（项目 CC）> 插件 skills（命名空间隔离，不参与同名遮蔽）。与 CC「个人覆盖项目」一致。嵌套 `.claude/skills` 子目录发现不做 v1。

### frontmatter 超集（手解析扩展，保持零 yaml 依赖）

解析 CC 全字段：`name / description / when_to_use（并入清单描述）/ argument-hint / arguments（行式 `[a, b]` 与 `- item` 列表）/ disable-model-invocation / user-invocable / allowed-tools / disallowed-tools / context / agent / paths / model / effort / shell`。
- 有机制的映射：`context: fork`→子代理执行（已有）；`agent:`→fork 时选 roster 角色；`paths`→glob 门控自动清单（仅处理匹配路径时列入）；`allowed-tools`→技能激活期权限白名单（复用 M8 管线 allow 注入）；`disallowed-tools`→激活期剔除。
- 无机制的（`model / effort / shell`）：**装/扫时警告一次，优雅忽略**（CC 对未知字段同样忽略）。
- 现有 wudao 字段（`hooks:` 等）不动；解析失败按现状回退正文首段。

### 替换与动态注入（调用时预处理）

- 替换集：`$ARGUMENTS`、`$ARGUMENTS[N]`/`$N`、`arguments` 声明的 `$name`、`${CLAUDE_SESSION_ID}`、`${CLAUDE_SKILL_DIR}`、`${CLAUDE_PROJECT_DIR}`（= agent 工作根）；`\$` 转义规则照 CC。插件 commands 已有 `$ARGUMENTS/$N` 路径统一到同一替换器。
- 动态注入：行首/空白后 `` !`cmd` `` 与 ```` ```! ```` 围栏块——发送给模型前执行并内联输出（一次替换、不重扫输出）。执行走 run_command 同一 shell 边界；**个人级与 user 级来源免审批，plugin 来源首次执行走正常权限提示**（信任决策=安装；明细已展示）。

### 调用形态

- `/name`：内置命令优先，其次技能名（工作区/个人），冲突时最近优先并在 help 标注来源。
- `/plugin-name:skill-name`：插件技能命名空间调用（现 `/skill:name` 保留为别名）。
- 模型自动调用：现有 `<available_skills>` 清单机制不变（description+when_to_use 进清单）。

## E. 端到端验收

### 钩子事件名映射扩展

plugins.ts 的 hooks.json 事件名映射从 4 个 v1 名扩到 **CANONICAL_HOOK_EVENTS 全 21 名**（CC 事件名↔wudao canonical 名映射表；superpowers 的 `SessionStart`（matcher `startup|resume`…）直接命中 wudao M63-A 面——其「压缩后重注入」= wudao `SessionStart("compact")`）。

### det-52（确定性 eval，本地夹具）

- 市场：本地目录市场 add/list/update/remove；marketplace.json 解析（含未知字段忽略、坏条目剔除）。
- 安装：install（user/project 作用域落位）→ 发现清单含插件技能（命名空间）→ disable 后消失 → uninstall 清空；remove 市场连带卸载提示。
- 技能：frontmatter 超集解析矩阵；替换集（含转义）；`` !`echo` `` 注入；`/name` 与 `/plugin:skill` 调用；`paths` 门控。
- 钩子：CC 名映射后 SessionStart 夹具钩子在 startup/compact 触发。
- 缓存断言：重扫后系统提示前缀字节不变（仅尾部清单变化）。

### 真装验收（live 清单，交用户）

1. `wudao plugin marketplace add obra/superpowers-marketplace`
2. `wudao plugin install superpowers@superpowers-marketplace`
3. 会话内：superpowers 技能进清单；SessionStart 自举注入首提示；`/superpowers 技能`（如 brainstorming）可调；压缩后再注入。

### 收口

全链 `pnpm -r --workspace-concurrency=1 build && test` 绿 → `desktop:build`（核对 sidecar 时间戳）→ dmg 交验收。

## 不做（v1）

远程 JSON URL 市场 · 嵌套 `.claude/skills` 子目录限定名 · local 作用域 · 插件 `monitors/ .lsp.json bin/ settings.json` 组件（warn+skip，登记后续）· 企业层 · 自动更新 · `model/effort/shell` frontmatter 生效 · 双向导出（wudao 打包成 CC 插件）。

## 实施切分

A（引擎+市场+安装）→ B（slash+CLI）→ C（Web 页签+op）→ D（技能兼容升级）→ E（钩子映射+det-52+真装清单）。A/B 可并行为一批；C 依赖 A 的 op 面；D/E 随后。
