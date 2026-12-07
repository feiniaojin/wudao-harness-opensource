# CC 官方文档《How Claude Code Works》差分 — 缺口与排期

> Date: 2026-08-18。方法:逐节对照用户粘贴的官方文档,探针确认(grep 无 web_search/acceptEdits/compact focus)。原则:参考 CC 源码思路,**不照搬**。

## ✅ 已对齐/领先(不重做)
代理循环(类型化 transition/门控/steering/环检测,超 CC)· 模型矩阵 + /model /effort · 文件/搜索/执行工具 · ask_user · subagents · todo · CLAUDE.md(M54b git 界上溯+全局)· 自动记忆(M49,带写评估,优于盲存)· MCP/skills/subagents 扩展 · **远程控制 = wudao ui(本机+浏览器,正是 CC 的第三环境)** · 桌面应用(M43-C Tauri)· JSONL 会话 · checkpoints(/rewind + 编辑前快照)· 恢复/分叉(M53 /edit /tree /switch)· 多档自动压缩 · MCP 延迟加载(M35 defer)· /context /mcp 成本 · 权限模式 + settings 允许清单 + sidecar auto(超 CC)· 对话式/Esc/中途引导/具体性/验证/plan/委派。

## ❌ 真实缺口(探针确认)

| # | 缺口 | CC 对应 | 工作量 | 排期 |
| --- | --- | --- | --- | --- |
| 1 | **Web 工具**(web_search / web_fetch) | 网络类别全部 | M | **M59(主菜)** — agent 目前完全无网;搜索走 SearXNG/Brave API 可配,fetch 走抓取+读链式转 markdown |
| 2 | **Accept-edits 权限模式**(编辑不问、其它仍问) | Shift+Tab 四档之一 | S | **M58 小件** |
| 3 | **/compact focus \<query\>** + **AGENTS.md "Compact Instructions" 节**被压缩器遵守 | 压缩控制 | S | **M58 小件** |
| 4 | **压缩抖动熔断**(几次压缩后仍立即满 → 显式报错不循环) | thrashing error | S | **M58 小件**(我们已有静态兜底+链式,补显式 thrash 检测) |
| 5 | **skill 可见性控制**(disable-model-invocation / skillOverrides) | skills 设置 | S | **M58 小件** |
| 6 | `--fork-session` 标志(resume 时复制到新会话 ID) | 会话连续性 | S | **M58 小件** |
| 7 | **双击 Esc = 回退上次编辑**(绑定到 /rewind last) | checkpoints UX | S | **M58 小件** |
| 8 | **/resume 按 worktree 过滤** + 快捷键扩大范围 | 会话选择器 | S | M58 小件 |
| 9 | **git 状态注入上下文**(分支/未提交概要,会话开始+变更时) | "Claude 可以访问 git 状态" | S | **M58 小件**(MetaNote 通道,天然缓存安全) |
| 10 | **VS Code/JetBrains 扩展** | IDE 界面 | L | **暂不做(用户裁决 2026-08-18)** |
| 11 | **Slack 界面**(机器人入口) | Slack | M | **M61** |
| 12 | **GitHub Action**(官方 action + headless 文档) | CI/CD | S(docs+action yaml) | **M58 小件**(我们 headless one-shot 已可跑,只差封装与文档) |
| 13 | 云执行环境 | Anthropic VM | L | **暂不做(用户裁决 2026-08-18)** |
| 14 | 浏览器控制(Chrome) | Claude in Chrome | M | 缓议 |
| 15 | LSP 全量(跳转定义/引用) | code-intelligence 插件 | L | M62+(M51 baseline-diff 已覆盖诊断 80% 价值) |

## 排期总表(更新)
- **M57(在飞)**:全局配置层 + 模型选择器。
- **M58 = 可靠性与体验包**:dsh 413 反应层 + 流空闲看门狗(原 M58 主体)+ 上表 #2-#9、#12 八个小件 + **跨会话 history.jsonl**(22 号 #3)+ **技能混合重注入 / bang `!` 模式 / 摘要 effort 透传**(23 号 #1/#3/#5)+ **切换缓存成本标注**(24 号 #1)。
- **M59 = Web 工具**(web_search/web_fetch,可配 provider,fetch→markdown,权限门)。
- **M60 = Slack**;M61+ = Agent Notes 持久调度、Runtime API、LSP 全量(原 M59-M60 顺延并入)。
- **M62 = 配置/上下文经济包**(22+23+24 号研究):rules/ 路径门控(历史内追加、压缩后重载语义)+ 数据生命周期/wudao purge + local 覆盖层 + output-styles + **hooks additionalContext 通道** + **defer auto 阈值 + alwaysLoad 豁免**。
- **M63 = Hooks 2.0**(28 号研究):14 新事件(SessionStart/Compact 对/PermissionRequest 策略引擎/UserPromptSubmit 守门/Task 对/Subagent 对/FileChanged…) + 契约四件(decision/updatedInput/systemMessage/block)+ mcp_tool 后端 + skill/subagent 钩子位置。
- **M64 = fleet 包**(31 号研究):UDS 对等消息(list_agents/send_message+入站三态+不可信语义+节流)+ agent-memory + 最小团队(共享任务表+邮箱 JSON+teammate 生成/计划审批/in-process 面板)。
- **用户裁决(2026-08-18):云执行、IDE 扩展(VS Code/JetBrains)暂不做。**Chrome 控制同缓。
- **用户令(2026-08-18,22 号研究):只选高价值开发,禁止照搬**——bash `!` 注入(RCE 面)、themes、agents 迁 markdown、workflows/*.js、managed-settings 均裁决不做。
- **M65 = 工具与权限面精化包**(29 号研究):run_command 2.0(cwd 延续/模型自管超时/输出分级/良性 exit-1/后台化)+ permissions 2.0(dontAsk 模式/参数级 deny-ask/工具名通配/只读集硬化边角)。
- **M66 = TUI 输入与可观测包**(30 号研究):Ctrl+R 历史搜索、Ctrl+O transcript viewer(含 `[` scrollback 导出与 `v` 编辑器)、Ctrl+S 暂存、外部编辑器、@ 文件补全、/recap、键位小件。
- **M67 = Skills 2.0**(30 号研究):allowed/disallowed-tools 回合期授权、user-invocable:false、context:fork 子代理运行、model/effort 回合覆盖(带冷轮提示)、paths 激活(复用 M62)、命名矩阵、1536 截断。
- **M68 = sandbox-v2**(32 号研究):run_command OS 执法后端(macOS Seatbelt/Linux bubblewrap)+ 可写区保护路径执法层 + 本地网络代理域白名单;依赖 M65 先行。statusLine 脚本缝并入 M66。
- **M66 扩容(33 号研究)**:更名"TUI 与会话体验包",并入会话尾巴(--continue/按名 resume/bypass-plan 恢复守卫/中点双向摘要+引导指令/rewind 跨 clear/跨项目 id 检索/AI 标题/resume-from-summary 对话框)。
- **34 号研究(settings 漏键)**:M62 +6 键(autoCompactWindow/Enabled、claudeMdExcludes、memory 键、mcpEnabled/Timeouts、fallbackModel、purge 改软删+softDeletePeriodDays);M65 +1(maxSubprocessOutputSize);M66 +4(editor/viewer、suggestionCommands、awaySummary、askUser 超时)。
