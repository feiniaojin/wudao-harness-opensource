# CC《tools-reference》《permissions》差分 — 工具/权限面精化筛选(只取高价值)

> Date: 2026-08-18。来源:code.claude.com/docs tools-reference.md + permissions.md(自主拉取)。两页几乎整页是可直接对照的硬化语义。→ **M65 工具与权限面精化包**。

## A. run_command 2.0(tools-reference Bash 节)

| # | 语义 | 我们现状 | 裁决 |
| --- | --- | --- | --- |
| 1 | **cwd 跨命令延续**:cd 在项目目录/additional dirs 内则延续;出界→重置+`Shell cwd was reset to <dir>` 通知;子代理永不延续;`CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` 关闭延续 | 无(每命令独立) | ✅ 取——高频真实需求 |
| 2 | **环境变量不延续;`CLAUDE_ENV_FILE`** 指向脚本供 source(或 SessionStart hook 注入) | 无 | ✅ 取(小) |
| 3 | shell 启动文件 source(别名/函数/选项捕获应用到每条命令) | 22 号缓议 | 维持缓议(中成本),M65 不做 |
| 4 | **模型自管 timeout**:`timeout` 参数模型按需传;`WUDAO_BASH_DEFAULT_TIMEOUT_MS`(2min)与 `WUDAO_BASH_MAX_TIMEOUT_MS`(10min)兜底封顶 | 固定超时 | ✅ 取——把控制权给模型、边界给环境 |
| 5 | **输出限流分级**:流式落工作文件(>5GB 杀);**成功→30k 内联+文件路径(64MiB 截断)+预览;失败→10k 头尾摘录、无文件**;`BASH_MAX_OUTPUT_LENGTH` 30k 默认/150k 顶 | spill+caps 有(M24),**失败头尾摘录与分级没有** | ✅ 取 |
| 6 | **良性 exit-1 白名单**:grep/rg/egrep/fgrep/find/diff/test/[ + git diff/git grep 视为有效结果(拿成功限额而非失败限额) | 无 | ✅ 取(便宜且高频) |
| 7 | **后台命令**:`run_in_background` 参数 + /tasks;**超时→自动转后台而非杀**(结果明示"未在 120s 内完成,已转后台"+task id+输出文件);**永不自动转后台清单**(sleep 开头/含 git/解析不了的复合命令);后台命令的 cd 不延续(结果明示);前台子代理结束即终止其后台命令;`-p` 模式收尾清理;禁用 env | 后台 agent 有(M30),**命令后台化没有** | ✅ 取——dev server/watch 工作流的核心缺口 |
| 8 | Linux/WSL 内存 cgroup 上限(session 级单帽) | 无 | ❌ macOS 为主无 cgroup;缓议 |

## B. permissions 2.0(permissions.md)

| # | 语义 | 我们现状 | 裁决 |
| --- | --- | --- | --- |
| 9 | **`dontAsk` 模式**:未预批准即自动拒绝(allow 规则仍生效);AskUserQuestion 类硬交互即使 allow 也拒 | 无(模式 default/acceptEdits/auto/read-only) | ✅ 取——headless/无人值守的正名(我们非交互 deny 语义提为显式模式;CLI flag,不进 shift+tab 循环) |
| 10 | **参数级匹配 `Tool(param:value)`(仅 deny/ask)**:直接顶层字段;一规则一参数;值支持 `*` 通配;**模型省略的参数永不匹配**;对字面输入(规范化前)比较;冒号空白忽略 | 无(仅 Bash 前缀 specifier) | ✅ 取——`Agent(isolation:worktree)`、`Bash(run_in_background:true)` 这类门 |
| 11 | **主内容字段不可参数匹配**(command/file_path/path/url)——尝试则**启动警告并忽略**(可绕过性防御) | 无 | ✅ 取(配套告警) |
| 12 | **工具名通配**:deny/ask 接受全名 glob(`*`、`mcp__*`,bare-glob=从上下文移除);**allow 仅接受 `mcp__<server>__` 字面前缀后的 glob**;不锚定 allow glob 跳过+警告;规则匹配零工具→启动警告防笔误 | 部分? | ✅ 取(含 lint 联动) |
| 13 | **只读命令内建集**(ls/cat/echo/pwd/head/tail/grep/find/wc/which/diff/stat/du/cd + git 只读形):全模式免问;**边角硬化**——写能力 flag+未引号 glob→问;docker 换 daemon flag→问;file 的 -m/-f→问;UNC 路径→问;解析不了/>10k 字符→问;**cd+git 跨目录→问(hook 执行面);cd+重定向无法解析→问**;cd 目标=当前目录是 no-op 不问 | 部分(grep/sorted 等 M12/M14 零散) | ✅ 取——整套硬化边角是我们的权限 lint 应有水平 |
| 14 | **复合命令逐段判定**(cd X && ls:每段各自合格才免问) | ? | ✅ 取(与 13 配套) |
| 15 | `WebFetch(domain:example.com)` specifier | M59 spec 已有 allowDomains | 已覆盖 |
| 16 | URL 过滤靠 Bash 前缀模式的脆弱性警告(选项顺序/协议/重定向/变量/空格绕过)→推荐 deny curl + WebFetch(domain:) 组合 | — | ✅ 进 README/docs 教育 |
| 17 | additionalDirectories 授文件访问不授配置;workspace trust 前置 | 已有 | 已覆盖 |

## 排期
**M65 = 工具与权限面精化包**(M64 fleet 之后):批 A = run_command 2.0(#1/2/4/5/6/7);批 B = permissions 2.0(#9-#14/16)。det-52(顺延计数)。
