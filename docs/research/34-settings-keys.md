# CC《settings》漏键扫描 — 配置面校验(只取高价值)

> Date:2026-08-18。来源:code.claude.com/docs settings.md 全键表(两段拉取)。方法:逐键对照我们 20+ 里程碑有机生长出的 settings 面。

## ✅ 已覆盖/已排期(校验通过)
env · model · permissions · hooks · statusLine(M66 脚本缝) · outputStyle(M62) · cleanupPeriodDays(M62) · sandbox(M68) · crossSessionInbound/dialogExpiry(M64) · thinkingEnabled(≡ /effort) · availableModels(≈ M56 路由预检) · autoUpdates/telemetry/managed 系(裁) · uiTheme/uiColorScheme(themes 裁决维持)。

## 🎯 漏键(按落点分拣)

### → M62(配置/上下文经济包)追加
| 键 | 语义 |
| --- | --- |
| `autoCompactWindow`(100k-1M)+ `autoCompactEnabled` | 自动压缩触发阈值可配 + 总开关(我们 0.8×window 硬编码教义 → 保留默认,开放配置) |
| `claudeMdExcludes`(glob 跳过指定上下文文件) | 上下文经济控制面 |
| `memoryEnabled` + `autoMemoryDirectory` | 记忆开关/目录(M49 补面) |
| `mcpEnabled` + `mcpTimeouts`(连接/请求/关停) | MCP 运维键 |
| `fallbackModel`(有序模型回退列表) | 与 M56 key 池不同轴:模型故障≠key 故障;DeepSeek 挂→GLM |
| **purge 修正**:删除走**软删 + `softDeletePeriodDays`(默认 7 天)**,期满硬删——比 M62 原案的直接硬删安全 |

### → M65(工具/权限面)追加
| 键 | 语义 |
| --- | --- |
| `maxSubprocessOutputSize` | 子进程输出上限的 settings 面(与 run_command 2.0 输出分级配套) |

### → M66(TUI 与会话体验包)追加
| 键 | 语义 |
| --- | --- |
| `editor` / `viewer` | 外部编辑器/分页器偏好(覆盖 $VISUAL 探测) |
| `suggestionCommands` | @ 文件补全的自定义后端命令 |
| `awaySummaryEnabled` | 离开归来 recap(与 /recap 同批) |
| `askUserQuestionTimeout` | ask_user 空闲自动继续时限(headless/M60 配套) |

## 缓议
gitCheckoutPrompt(git 换分支提示 ask/continue/abort)· enforceAvailableModels · lspIntegrationMode(LSP 全量期)· attribution · apiKeyHelper · defaultShell。

## 维护
M62/M65/M66 spec 撰写/更新时把上表对应行并进各自 §小件;本文件为键级证据源。
