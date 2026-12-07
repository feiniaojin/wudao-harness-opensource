# M43-A AgentDriver + WS 协议 Implementation Plan

> **For agentic workers:** Execute task-by-task with TDD; commit per task; whole-branch review follows. Spec: `docs/superpowers/specs/2026-08-17-m43a-driver-protocol.md`(含 review 修正,binding)。**§0 时序:必须在 M42 合并后开工**(基线含其 mode 活值与斜杠联想)。

**Goal:** 框架无关 AgentDriver(useAgent 逻辑下沉,TUI 变适配器,零行为变化)+ `@wudao-org/server`(localhost WS 首帧鉴权 + 两通道状态协议 + PROTOCOL.md)+ `wudao ui` 子命令。

**Global Constraints**
- **等价性 oracle**:现有全部 cli 测试(含 TUI)与 det 32/32 **零断言改动**通过 —— 这是硬门,任何"顺手改断言"都违规。
- 两通道状态:history 追加式(条目落定发一次,重连全量回放)/ status 全量小快照(不含历史);`assistant_delta` 只触发 status。
- WS 首帧鉴权 `{t:"auth",token}`(5s 超时);Host 白名单;仅 127.0.0.1;token 仅存 fragment + 内存。
- 新运行时依赖仅 `ws`(只进 server 包);core 零依赖不变;M38 显式构建链追加 server。
- stage 只列出的文件;绝不 `git add -A`。

---

### Task 1: AgentDriver 骨架与状态机(cli `src/driver/`)
- `createAgentDriver(opts)`:搬移 use-agent 的全部非 React 逻辑(loop 驱动、事件→HistoryEntry 映射、steering 队列、门控通知、abort 修复、持久化 onRunComplete、registry/bg 计数、ctx/cache 统计、pendingPermission 挂起、mode 活值)。
- 订阅模型:`subscribe(cb)`(status 变更)+ `onHistory(cb)`(追加);`getState()/getHistory()` 快照读。
- TDD:driver 级复刻 use-agent 既有测试场景(直接搬测试主体,断言不变,仅换驱动面)。
- Commit `feat(cli): AgentDriver — framework-agnostic extraction of the agent frontend logic`。

### Task 2: useAgent 变适配器(零断言改动)
- use-agent.ts 重写为 `useSyncExternalStore` 适配(driver 实例 useRef 持有);公共 API(history/live/busy/queued/boardProgress/ctxTokens/submit/interrupt/clear/notify)签名不变。
- **门禁:全量 cli 测试 + det 零改动通过**(TUI 测试即等价证明)。
- Commit `refactor(cli): useAgent as a React adapter over AgentDriver (zero behavior change)`。

### Task 3: 斜杠命令下沉(driver 可执行类)
- `/plan` `/skill:` `/rewind` 与 @-mentions 展开迁入 driver 的 submit 路径;`listSlashCommands()`/`sessions()` 数据面;TUI/repl 的对应处理改为调 driver(呈现型命令留在前端)。
- Commit `feat(cli): slash-command routing + mentions in the driver`。

### Task 4: @wudao-org/server 包
- `packages/server`:node:http(静态+占位页)+ `ws`;首帧鉴权、Host 白名单、ping/pong;协议实现(下行 state/history/event,上行 op↔result);`PROTOCOL.md` 契约表。
- TDD:拒绝矩阵(错 token/无 auth 帧/超时/坏 Host)、往返(scripted driver)、重连回放(history 全量)。
- Commit `feat(server): localhost WS server — first-frame auth, two-channel state, protocol doc`。

### Task 5: `wudao ui` 接线 + 构建链 + 冒烟
- cli dispatch(argv[2]==="ui")复用 buildRunPlan/resolveSession;打印 URL(+macOS open);`--ui-port`。
- 根 build 显式链追加 server;README UI 章节(占位说明)。
- 冒烟:`wudao ui` → 浏览器占位页 → WS 连接 → `w node -v` 经 driver 真跑(scripted 或真 key)。
- Commit `feat(cli): wudao ui subcommand + build chain + smoke`。

---

## Final review gate
全量 `pnpm build && pnpm test && pnpm eval` 绿(det 32/32 零改动);opus 审(重点:等价性证据、协议流式安全、鉴权矩阵、useAgent 适配无行为漂移);finishing-a-development-branch。
