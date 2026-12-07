# CC 官方文档索引盘点 — 剩余页面价值序(供后续筛选)

> Date: 2026-08-18。来源:code.claude.com/docs/llms.txt 全量索引(150+ 页)。用途:用户逐份粘贴→逐份"取/舍"裁决(22-24 号先例);本文件预排优先序,避免低价值页浪费轮次。**原则不变:只取高价值,禁止照搬。**

## 已消化(不再重复)
how-claude-code-works(→21)· claude-directory(→22)· context-window(→23)· prompt-caching(→24)· memory 大部(→18/M54b/M49)· output-styles(→M62)· github-actions(→M58#9)· slack(→M60 已排期,届时细读 slack.md+claude-tag.md)。

## 用户已裁决排除
云执行全系(web-quickstart/cloud-environments/self-hosted-environments*/claude-code-on-the-web)· IDE 扩展(vs-code/jetbrains)· Chrome· 企业网关全系(llm-gateway*/claude-apps-gateway*/server-managed-settings/managed-mcp/admin-setup/corporate-launcher/network-config)· 平台 provider 页(bedrock/vertex/foundry)· fast-mode/advisor(Anthropic 模型专有)· mobile/desktop(我们=Tauri+wudao ui)· artifacts(claude.ai 专有)· computer-use(缓议)。

## 🎯 高价值队列(建议粘贴序)

| # | 页面 | 为什么值得 | 对接里程碑 |
| --- | --- | --- | --- |
| 1 | **hooks.md + hooks-guide.md** | hook 事件全集/匹配器/退出码语义;WorktreeCreate 等 hook 在 22 号只露了一角;M62 additionalContext 的权威参照 | M62 |
| 2 | **tools-reference.md** | 内置工具完整语义:Bash 后台/前台化/超时参数/shell 快照、Read 分页——工具层细节我们最该逐条 diff | M62+/独立小批 |
| 3 | **permissions.md + permission-modes.md** | 工具名通配符、**工具参数级匹配**(w25 新)、mcp__* 规则——我们 5 层管线的精细化参照 | M62+/独立小批 |
| 4 | **interactive-mode.md** | 键位/输入模式全集、**命令历史搜索**(w19)、shell 模式——TUI parity 直接素材 | M58-B 后续/M63 |
| 5 | **skills.md** | frontmatter 全矩阵(user-invocable/argument-hint/)$0/$1/context)—我们 skills 实现的完整对照 | M58-B#4 参照 |
| 6 | **cross-session-messaging.md + agent-teams.md** | 会话间消息/团队协同——fleet(M63)的核心新面,我们完全空白 | M63 |
| 7 | **routines.md + scheduled-tasks.md + goal.md** | 定时/触发自动化 + /goal 完成条件持续工作——M61"持久调度"的官方参照 | M61 |
| 8 | **statusline.md** | 用户可脚本化状态栏(json 输入)——现成扩展缝设计,我们 statusline 是内置的 | M62+ |
| 9 | **sandboxing.md + sandbox-environments.md** | 沙箱 Bash 的文件系/网络隔离语义——run_command/--sandbox 加固参照 | 独立小批 |
| 10 | **sessions.md + checkpointing.md** | resume/branch/switch + rewind 细节——M53/M37 校验式对照,找尾巴 | 校验 |

## 中价值(快扫即可)
model-config(effort/extended-context/auto-compact window 配置)· settings+env-vars(漏键扫描)· mcp.md(tool search 配置细节,大部分已排)· plugins*.md(M26/M36 兼容层对照;marketplace 缓议)· workflows.md(M50 已覆盖,看 /workflows 保存 UX)· terminal-config(Vim 模式/Shift+Enter 细节)· fullscreen(无闪烁渲染+鼠标,Ink TUI 相关)· costs+monitoring-usage(M56 成本+OTel M11 按需)· agent-sdk/observability+session-storage(Runtime API M61 素材)· large-codebases(monorepo 配置)· whats-new 周报(快扫新特性防漏)。

## 低价值(跳过)
quickstart/overview/features-overview/common-workflows/prompt-library/best-practices(用户教程)· troubleshooting/errors/debug-your-config(已修 OOM/已排 thrash;快扫 errors 表可留)· glossary/deep-links/voice-dictation/accessibility(缓)· desktop-*全系· legal/compliance/communications-kit/champion-kit· authentication/setup(装机)· whats-new 旧周报逐篇。

## 维护
每消化一份 → 在此划掉并链接新的 NN 号研究文档;新里程碑入队时同步"对接里程碑"列。

**2026-08-18 更新(用户睡眠授权,自主拉取):** slack.md + channels.md → research 26(M60 spec 已备);scheduled-tasks.md + goal.md → research 27(M61 spec 已备);hooks.md + hooks-guide.md → research 28(M63 Hooks 2.0 spec 已备,M61 增 Stop 前置)。tools-reference+permissions → research 29(M65);interactive-mode+skills → research 30(M66/M67);cross-session-messaging+agent-teams → research 31(M64 fleet)。下批候选:#8 statusline → #9 sandboxing。
