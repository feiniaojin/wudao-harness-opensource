# R5 · pi / open-harness / CodeWhale / hermes-agent 最新更新

> 2026-08-21 拉取最新后挖掘。与前四轮（M0-M78 基线）不重叠的新功能。

## pi（earendil-works/pi，HEAD 2026-08-20）

1. **选择器内 Ctrl+S "设为默认"** — `pi/packages/coding-agent/src/modes/interactive/components/model-selector.ts:62,401`：Enter=会话级选择；Ctrl+S=持久为默认。配套 `/thinking` 命令 + 可搜索默认思考档（`thinking-selector.ts`）；模型/思考改动默认会话级。不离开 picker 的"试用 vs 提交"两级选择。
2. **启动诊断在 TUI 重放** — `interactive-mode.ts:339,1122`：boot 期 `AgentSessionRuntimeDiagnostic[]`（error/warning/info）渲染为带出错 settings 文件路径的横幅 —— 非法配置不再静默。
3. **JSON/RPC 流的 tool-call-start 元数据** — `modes/json-event.ts` + `docs/rpc.md`：headless 消费者在执行前拿到工具身份，而非完成时。
4. **无 provider usage 的自动压缩** — `core/agent-session.ts:2099-2119`：纯消息大小估计即可驱动阈值压缩；只有 usage 背书的估计才做过期检查。省略流式 usage 的 provider 不再跳过压缩。
5. **`scripts/auto-pi.sh` 开发包装** — symlink 解析 shim 以 `PI_EXPERIMENTAL=1` 跑本地构建。
6. **Copilot 登录限流规避** — `packages/ai/src/auth/oauth/github-copilot.ts`：先取账号目录再更新策略、只更新未配置的 tool-capable 模型、尊重 retry-after；thinking 签名保留 reasoning-detail；全文本配置输入 UTF-8 BOM 归一。
7. **分支摘要记录被放弃的源叶** — `core/session-manager.ts:1388-1402`：`fromId`=导航前叶、`parentId`=目的地 —— 树历史记录你从哪离开，不只到哪去。

## open-harness（MIT AI-SDK 框架）

8. **一等 todo 工具 + UI 流部件** — `packages/core/src/todos.ts:1-71`、`tools/create-todo-tools.ts`：`TodoStore` 接口、status/priority 枚举、`parseTodoUpdate`，新 `OHTodoPart` 流部件 + `isTodoEvent` 守卫使 React/Vue 响应式绑 todo 状态。
9. **可恢复流协议** — `packages/react/src/transport.ts` + `apps/docs/ui-integration/server-streaming.mdx:53-64`：POST 启动/附加到服务端持有的 run；客户端断开只掉订阅者；`GET {endpoint}/{id}/stream` 返回活动流或 204；取消是独立 action。客户端用 `resume:true` + `prepareReconnectToStreamRequest`。
10. **ChatGPT OAuth provider 包** — `packages/provider-chatgpt/src/`（auth/pkce/jwt/fetch）：独立消费方 OAuth provider 模板。
11. **子代理可恢复会话 + 分页 grep/list** — core + React/Vue 的 resumable subagent sessions；core list/grep 工具分页。

## CodeWhale（Rust TUI）

12. **渐进式 setup = 运行时推导修复指南** — `crates/tui/src/tui/setup/mod.rs:1-10,199,316`（+677 行）：裸 `/setup` 从 `SetupRuntimeFacts` 的第一个缺失决策开始；power 工具仅在"已配置或已坏"时加入；健康用户得到紧凑就绪摘要。测试：`partial_setup_skips_the_ready_provider_and_asks_for_permissions`、`stale_complete_receipts_reopen_the_real_broken_surface`。
13. **权威带外压缩取消** — `crates/tui/src/core/engine.rs:591,714`：专用 `CompactionCancellationState` 带有界（64）待处理队列 —— 取消不依赖排空被取消操作所排队的同一 mailbox。
14. **compact rail 最小高度守卫** — `settings.rs:23-29`：`work_surface_top_height` 钳 2→5，rail 永不塌成"不可见键盘态"；旧值载入时内存迁移。
15. **真实生命周期批** — 诚实工作流生命周期；取消的 web runtime 项 settle 而非挂起；首跑从 Welcome 而非 provider 列表开始；前台 bash 有界超时；i18n en+zh 词典脊柱（16 locale 回退英文）；发布需 feature-note 回执。

## hermes-agent（NousResearch）

16. **正向进程身份：spawn 台账 + job objects** — `hermes_cli/process_identity.py:52,111,125,299`：机器级 `spawn-ledger.json` 以 `(pid, create_time)` 为键（"PID 重用无法伪造该对"）、`HERMES_SPAWN` env 标、Windows 关闭即杀的 job-object 自挂、损坏台账隔离。`_ledger_reapable_backend_pids()` 给 reaper 一个先于 PPID 启发式的凭据级台阶。
17. **群聊 clarify 镜像** — `apps/desktop/src/plugins/hermes-bots/plugin.js:205-212`：隐藏群成员会话的 `pending_clarify` 镜像进 `$groupClarify`；房间渲染应答卡（选择/自由文本/批量）、turn 截止保持打开、答案经成员自己的连接路由、需要你时 roster 徽标。
18. **drive_preview / annotate_preview** — `tools/drive_preview_tool.py:54`、`annotate_preview_tool.py:40`：可见的应用内浏览器 pane 变双向 —— 页内元素清单 + 真实动词（click/type/scroll/press、back/forward/reload）、持久元素句柄带 delta 而非全页、用户可见的 agent 动作 overlay、复用用户已登录会话的真实输入事件 —— 对比隐藏 Chromium 的 browser_* 工具。
19. **Ctrl+P 模糊命令面板** — `cli.py` `_open_command_palette`：面板插入精确命令串、绝不自动执行；`/help <text>` 过滤。
20. **/status 显示推理/审批模式/上下文用量** — effort + 显示开关、审批模式 + "YOLO bypass active"、`N / M tokens used`；每会话一次的轮换 composer 占位符（`hermes_cli/tips.py:495`）。
21. **`resolve_turn_limit()` 一等无限** — 'none'/'unlimited'/'infinite'/'∞'/'-1'/'0'/null → `sys.maxsize` 哨兵；默认翻转为无限。
22. **更新流健壮性** — `--keep-stash`（autostash 但绝不回放本地编辑，带恢复指引）；`_purge_stale_hermes_modules()` 在重启阶段 import 前驱逐缓存的 Hermes 前缀模块（新拉代码不对旧 `sys.modules` 图解析）；GUI 交接期收割泄漏 serve 后端。

## Top 6 采纳

1. **渐进式 setup/修复指南**（CodeWhale）— setup 旅程从运行时事实推导：从第一个缺失决策开始、power 特性仅在已配置或已坏时纳入、健康时紧凑就绪摘要。
2. **正向进程身份台账**（hermes）— `(pid, create_time)` 键 spawn 台账 + job-object 自挂；先于启发式的凭据级孤儿收割。
3. **可恢复流契约**（open-harness）— 服务端持有的 run 与 HTTP 订阅者解耦、重附或 204 GET、取消为独立 action。
4. **带外压缩取消**（CodeWhale）— 取 cancel 不得依赖排空被取消操作排在其后的同一 mailbox。
5. **agent 驱动可见浏览器**（hermes）— 元素清单 + 真实输入 + 持久句柄/delta + 用户可见动作 overlay，复用登录会话。
6. **隐藏代理 clarify 镜像进房间**（hermes `$groupClarify`）— 不可见子代理会话的 clarify/审批请求浮出为可应答卡片、保持 turn 截止、roster 徽标。

**廉价快赢**：picker 内 Ctrl+S 设默认（pi）、JSON 模式 tool-start 元数据（pi）、todo 工具作流部件（open-harness）、每会话一次轮换 composer 占位符（hermes）、启动诊断重放带文件路径（pi）。
