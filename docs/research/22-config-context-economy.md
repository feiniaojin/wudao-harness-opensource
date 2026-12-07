# CC《探索 .claude 目录》差分 — 配置/上下文经济选摘（只取高价值）

> Date: 2026-08-18。来源:用户粘贴的 CC 官方目录探索文档。**用户令:只选非常有价值的开发,禁止一股脑照搬。**
> 方法:逐项对照现状 + 探针证实(grep 已排除假缺口)。

## ✅ 已覆盖(探针证实,不重做)

| CC 特性 | 我们的状态 |
| --- | --- |
| skills `$ARGUMENTS`/`$1..` 参数展开 | 已有:`packages/cli/src/plugins.ts:744`(expandCommandTemplate) |
| skills 捆绑支持文件 | 已覆盖:skills 按需 `read_file` 整个 SKILL.md(`skills.ts:14` 零驻留),路径含目录 → 同目录文件模型天然可读 |
| 两层配置(~/.claude ↔ ~/.wudao) | M57 在飞:settings/mcp/keybindings/agents/skills 全局发现 + 提权信任门 |
| `CLAUDE_CONFIG_DIR` | ≡ `WUDAO_GLOBAL_HOME`(M57) |
| 自动记忆 projects/<p>/memory | M49(.wudao/memory.jsonl,带写评估) |
| checkpoints / file-history | /rewind(M37,编辑前快照) |
| /memory /config /model /cost /permissions 等 | M55 全套 15 命令 |
| CLAUDE.md 项目+全局 | M54b(git 界上溯 + ~/.wudao 全局,字母序) |

## 🎯 选取(高价值缺口)

| # | 特性 | 价值论证 | 量级 | 排期 |
| --- | --- | --- | --- | --- |
| 1 | **rules/ 路径门控规则**(`.wudao/rules/*.md` + 全局层;无 `paths:` 会话启动加载,**有 `paths:` 在匹配文件进入上下文时注入**) | 上下文经济的核心机制——测试约定只在读测试文件时加载。我们的 **MetaNote 投影通道(M32)天然缓存安全**:注入是轮内追加,不动持久历史、不断前缀。递归发现子目录。 | M | **M62** |
| 2 | **应用数据生命周期**(`cleanupPeriodDays` 默认 30,启动扫描删过期 sessions/工具结果溢出/checkpoint 快照/debug;**memory 与 settings 永不清理**)+ **`wudao purge`**(dry-run 计划→确认→`--yes`/`--all`)+ 纯文本落盘隐私说明 | 磁盘卫生 + 隐私(明文转录含凭据风险,CC 同样明文,我们至少给保留期与清除工具)。确定性可测(utimes 造旧文件)。 | S/M | **M62** |
| 3 | **跨会话提示历史**(`~/.wudao/history.jsonl` 带 project 字段;上箭头跨会话回溯;永久保留) | 现在历史仅会话内;跨会话回溯是高频 UX。文件极小。 | S | **M58 追加小件** |
| 4 | **local 覆盖层**(`.wudao/settings.local.json` 最高**用户可编辑**层 + 根 `WUDAO.local.md`;首次写入自动加 .gitignore) | settings-layer.ts 两层→三层,顺滑扩展。**信任裁决:local 文件物理在项目目录内,克隆仓库可携带 → 按项目层信任规则,不得提权**(比 CC 更严,CC 无此区分) | S | **M62** |
| 5 | **output-styles**(`.wudao/output-styles/*.md` + 全局;settings `outputStyle`;会话启动选定,系统提示**尾部稳定区**追加——字节稳定不断缓存) | 把 harness 适配到编码之外(教学/评审模式)的官方扩展面。**默认保留编码指令**(与 CC 相反——编码 harness 安全第一),frontmatter `replace-coding-instructions: true` 可替换。 | S | **M62** |
| 6 | **子代理持久记忆 agent-memory/**(roster frontmatter `memory: project\|local\|user`;首页 200 行/25KB 注入 subagent 系统提示;写回) | fleet/委派代理跨会话积累(我们主会话 M49 已有,子代理无)。与 Agent Notes/fleet 池协同。 | M | **M63** |

缓议(记录不排期):stats-cache 跨会话 /cost 总计;shell-snapshots(启动捕获别名/函数注入 bash);`.worktreeinclude`(等 in-product worktree,暂无计划)。

## ❌ 明确不做(防照搬裁决)

| 项 | 不做理由 |
| --- | --- |
| `!`cmd`` SKILL.md 内 bash 注入(prompt 时执行 shell) | **文件即 RCE 面**——任何提交进仓库的 skill 文件都能在调用时执行任意 shell。模型已有 run_command 走权限网关,省一轮工具调用不值得开这个无门控口子 |
| themes/ + /theme、keybindings/themes 热重载 | 纯美化;theme token 已有,自定义主题是 polish 不是能力 |
| agents/*.md 迁 markdown | roster JSON schema 已定且已测,迁移纯 churn |
| workflows/*.js 动态工作流 | M50 PTC run_script 已覆盖确定性编排(且带每调用权限网关),不重复造 |
| managed-settings 企业策略层 | M57 spec 已裁 |
| ~/.claude.json 式应用态/设置态拆分 | .wudao 布局已定,无拆分收益 |
| CLAUDE.md 200 行 lint | 文档建议,非功能 |

## 排期落位(并入 21 号总表)

- **M58 追加 1 小件**:#3 跨会话 history.jsonl。
- **M62 = 配置/上下文经济包**:#1 rules 门控 + #2 生命周期/purge + #4 local 层 + #5 output-styles。
- **M63**:#6 agent-memory(与 Agent Notes、fleet 池同批)。
- M57(在飞)/M59 Web 工具/M60 Slack 不变。

## 验收要点(确定性)

- rules:无 paths 规则在系统提示稳定区出现且**字节稳定**;有 paths 规则在 read_file 匹配 glob 后经 MetaNote 注入、不匹配不注入;持久历史无改写(缓存断言)。
- 生命周期:utimes 造 31 天旧 session/溢出 → 启动扫描删除;memory.jsonl 与 settings.json 保留;`purge --dry-run` 只打印不动文件。
- history:跨两次进程启动,上箭头回溯到前一会话输入;含 project 字段。
- local:三层优先级矩阵;local 层提权键被拒;首次写入后 .gitignore 出现条目。
- outputStyle:选定后系统提示含样式节且**会话内字节不变**(前缀缓存命中不降)。
