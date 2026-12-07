# M43-A AgentDriver 与 WS 协议 — Design Spec(Web/桌面三步曲之一)

> Date: 2026-08-17. 已确认:本机优先 + Tauri v2(后续)+ TUI 全平(后续 B)。本 spec = 第一步:把前端逻辑抽成框架无关驱动层 + localhost WS 协议服务。自主决策(睡前授权持续)。

## §1 AgentDriver(cli `driver/`)
**现状**:`tui/use-agent.ts` 是 React hook,把 loop 事件→UI 状态、steering 队列、门控通知、持久化、registry 计数、abort 修复全部耦合在 hook 里 —— Web 前端无法复用。

**目标**:抽出 `createAgentDriver(opts): AgentDriver`,框架无关(TS 类,无 React):
- **输入 opts**:model、tools、systemPrompt、workspaceRoot、sessionId、resumeHistory、contextWindowTokens、hooks/gates/maxTurns/policy 值(grace/concurrency 等,接 M41 kernel-policy)、`onEvent`(LoopEvent 观察口)。
- **下行(两通道,流式安全)**:
  - `history`:**追加式增量** —— 新 HistoryEntry(含 divider/board/diff)仅在落定时发一次,已发条目不再重发(append-only,与内核同一纪律);重连/订阅时一次性全量回放。
  - `status`:**全量小快照**(live{reasoning,answer,busyTools}、busy、queued、boardProgress、ctxTokens、cache、mode、bg 计数、pendingPermission)—— 体积恒定小,每变更全量发,**绝不含历史**(否则 assistant_delta 每 token 重发全史 = O(n²))。
  - 原始 LoopEvent 流可选订阅(调试/工具用)。
- **上行 ops**:`submit(text)`(含 @-mentions 展开;`steer` 语义并入 submit(busy 时))、`interrupt()`、`setMode(m)`(运行时切换)、`answerPermission(allow|deny, reason?)`、`listSlashCommands()`、`sessions()/resume(id)`、`rewind(n|last)`、`plan(ok|改)`。
- **斜杠命令两类划分**(避免歧义):①**驱动可执行**(`/plan <goal>`、`/skill:name args`、`/rewind n|last`)→ 由 driver 路由,逻辑自 TUI/repl 下沉;②**UI 呈现型**(`/resume` 选择器、`/help`、联想菜单)→ driver 仅提供数据(`sessions()`/`listSlashCommands()`),呈现归各前端。
- **迁移**:`useAgent` 重构为 driver 的 React 适配器(useSyncExternalStore 订阅快照);TUI 行为零变化 —— **现有全部 TUI 测试 + det 套件作为等价 oracle,不改断言**。
- 权限询问:driver 的 `permissionAsk` 变 pendingPermission 状态 + Promise 挂起,由 `answerPermission` 解决(三前端各自呈现)。

## §2 packages/server(新 workspace 包 `@wudao-org/server`,私有)
- `wudao ui` 子命令(cli dispatch 同 workflow/plugin 模式):启动 server + 打印 `http://127.0.0.1:<port>/#<token>`(+ macOS `open`)。
- **安全**:仅绑 127.0.0.1;每启动随机 32B token(crypto)。鉴权流:启动 URL 携 `#<token>`(**fragment 不进 HTTP 请求**),页面 JS 读 `location.hash`;**首帧鉴权**(浏览器 WS 无法设自定义头,Authorization 方案不可行):连接后客户端第一帧必须 `{t:"auth",token}`,失败或 5s 超时即断开 —— token 不出现在任何 URL/进程列表。Host 头白名单(127.0.0.1/localhost)防 DNS rebinding;`--ui-port` 可选;无 UI 构建产物时打占位页提示(先服务协议)。
- **WS 协议**(v1,JSON 单帧):下行 `{t:"state",state}` / `{t:"event",event}`;上行 `{t:"op",op:{...}}` ↔ 返回 `{t:"result",ok,err?}`;ping/pong 30s。协议表成文 `packages/server/PROTOCOL.md`(B/C 的契约)。
- 静态:服务 `packages/web/dist`(存在时),v1-A 阶段为占位。
- 新增运行时依赖:`ws`(仅此包)。

## §0 时序依赖
- M42(TUI UX,在飞)与 §1 的 driver 重构同触 app.tsx/权限活值 —— **M42 先合并,M43-A 基于其后**(并行 worktree 其余文件不相交)。
- `wudao ui` 的 provider/effort/会话等 flags 解析**与 TUI 路径同源**(同一 buildRunPlan/resolveSession 链,不另造)。

## §3 验收
- **等价性(核心)**:useAgent 重构后,现有 cli 全部测试(含 TUI)与 det 32/32 **零断言改动**通过。
- driver 单测:快照演进(对话/工具/门控/steering/abort 修复/持久化)、ops 全矩阵、权限挂起-解决、mode 活值。
- server 单测:token/Host 校验拒绝矩阵、WS 收发往返(scripted driver)、静态占位。
- `wudao ui` 手动冒烟:浏览器打开占位页,WS 连接后 `w node -v` 经 driver 真跑一轮(scripted 或真 key 皆可)。
- 全量 `pnpm build && pnpm test && pnpm eval` 绿;CI(build 链加 server 包)。

## 不做(v1-A)
增量状态协议;多 driver 实例/多标签页(单连接,后连拒绝并提示);远程绑定;TLS;B/C 的任何 UI。
