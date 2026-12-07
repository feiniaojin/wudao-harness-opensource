# CC《hooks 参考页》差分 — Hooks 2.0 筛选(只取高价值)

> Date: 2026-08-18。来源:code.claude.com/docs hooks.md + hooks-guide.md(自主拉取,授权推进)。CC 暴露 **31 个 hook 事件**;我们现有 ~4 个(beforeToolCall/afterToolUse/onPromptSubmit/onRunStop)+ 4 后端(command/prompt/http/agent)。差额巨大但按价值狠筛。

## 🎯 选取(→M63 Hooks 2.0 + M61 前置)

### 事件面(14 个新增,按价值排序)
| # | 事件 | 语义要点 | 价值 |
| --- | --- | --- | --- |
| 1 | **Stop**(可阻断) | 轮末评估,`continue:false` 即续跑;**block cap**(无进展循环自动停——/goal 停滞守卫的官方同款) | **M61 /goal 的前置原语** |
| 2 | **SessionStart**(matcher: startup/resume/clear/compact/fork) | 会话边界注入/校验 | 高 |
| 3 | **PermissionRequest**(JSON decision allow/deny) | hook 作为**确定性策略引擎**回答权限——sidecar(LLM)的确定性补集,capability≠policy 教义的完整落地 | 高 |
| 4 | **UserPromptSubmit + block/blockReason** | 提交前提示词守门(审计/注入防御) | 高(便宜) |
| 5 | **PreCompact/PostCompact**(matcher: manual/auto) | 压缩梯前后用户控制(压缩前落盘摘要/压缩后重注入) | 中高(我们压缩梯最丰富,却无钩子面) |
| 6 | **TaskCreated/TaskCompleted**(可阻断) | todo 板(M23)变迁自动化 | 中 |
| 7 | **FileChanged**(字面文件监听) | watch .env/fixtures → 事件推进(与 steering 联动) | 中 |
| 8 | **SubagentStart/Stop**(可阻断) | fleet 可观测(M64 前置) | 中 |
| 9 | **PostToolUseFailure** / **PostToolBatch**(可阻断) | 失败单独面 + 并发批次批级钩子 | 中低 |
| 10 | **Notification** | 等待输入/完成 → 用户通知后端(TUI 桌面通知) | 中 |
| 11 | **ConfigChange**(matcher: user/project/local/skills;可阻断) | 配置热变更审计(M57 watcher 已有数据面) | 中低 |
| 12 | **InstructionsLoaded**(matcher: session_start/nested_traversal/**path_glob_match**/compact) | 上下文注入可观测——与 M62 §1 rules 加载事件天然配对 | 中低 |
| 13 | **SessionEnd**(matcher: clear/resume/logout/…;**全部 SessionEnd 钩子共享 1.5s 预算**) | 快杀清理语义值得照抄 | 中低 |
| 14 | **StopFailure** | 错误轮可观测 | 低 |

### 契约与类型
- **JSON 输出全表**:`continue/stopReason/suppressOutput/systemMessage/decision/reason/additionalContext/updatedInput/hookSpecificOutput` + 按事件的 `block/blockReason/permissionDecision/replacementPrompt/retry`。我们已有 additionalContext(M62 §5);补 `decision/updatedInput/systemMessage/block` 四件。
- **新增后端类型 `mcp_tool`**(hook 处理器=MCP 工具调用,`${path}` 取值注入)——4 后端→5 后端,与 MCP 客户端对称。
- **位置扩展**:skill frontmatter 钩子(调用后会话余下时段生效)+ subagent frontmatter 钩子(子代理运行期间)——扩展纯净度好。
- **per-hook 字段**:`once`(单次)、`if: 权限规则模式`(条件钩子)、`async+asyncRewake`(后台钩子 exit 2 时唤醒)、`statusMessage`(运行中状态文案)、显式 `timeout`。
- **matcher 规则**:纯 `字母数字_-空格,|` = 精确/列表;含其它字符 = JS RegExp(不锚定)——一条干净规则照抄。
- **公共输入字段对齐**:`session_id/prompt_id/transcript_path/cwd/permission_mode/effort/hook_event_name/agent_id/agent_type`(我们 stdin 载荷补齐)。

## ❌ 不做
- WorktreeCreate/Remove(无 in-product worktree)· TeammateIdle(fleet 期再说)· Elicitation/ElicitationResult(随远端中继里程碑)· MessageDisplay(显示期变换,10s 超时,TUI 化妆品)· Setup(--init-only)· CwdChanged/DirectoryAdded(低值,/add-dir 已有)· 企业 policy 位置。

## 排期落位
- **M61 补前置项**:prompt-based Stop 钩子(阻断+block cap)提前到 M61(它是 /goal 评估器的挂点)。
- **M63 = Hooks 2.0**(事件面 14 + 契约四件 + mcp_tool 后端 + skill/subagent 位置 + once/if/async);agent-memory fleet 顺延 **M64**。
