# M80-clear — 驱动侧 /clear · 实施报告

**Task:** UI review R2 缺口——typed `/clear` 与 + 按钮都走 `routedSubmit("/clear")`，旧实现无条件返回 `"frontend"`、驱动端**什么都不清**（`agent-driver.ts` 的 frontend 直落组），"已清除"的上下文在下次请求中原样带给模型。
**Branch:** `feat/driver-clear`（worktree `m80-clear`）
**Contract:** web 端（已合入）对 submit 结果做三分支——`"frontend"` = 驱动不动、web 自己清 view；**任何其它结果 = 驱动自己执行了 /clear，其 history reset 帧接管视图**。本任务只动 driver/server 文档侧，`packages/web` 零改动。

---

## 1. 交付

### 1.1 路由臂 `case "clear"`（`packages/cli/src/driver/agent-driver.ts`）

- **busy 拒绝**：run 进行中 → typed notice（`⚠️ cannot /clear while a run is in flight`）+ 返回 `"notice"`，绝不做 mid-run wipe（web 端已有同款客户端拒绝，这里是驱动侧的兜底）。
- **真正的状态清空**：抽出 `clearConversation()` 共享核（见 1.2），`state.messages = []` —— **下一次模型请求序列化出空会话**（本任务的核心验收点）。
- **返回 `"cleared"`**（`SubmitOutcome` 新字面量）：非 `"frontend"`，web 现有三分支原样生效。
- **cache 不变量注释**（M24）：清空后的下一次请求是 **cold prefix**——这是预期行为。clear 是边界（boundary）不是违规：没有任何历史字节被改写，post-clear 会话从第一轮起暖自己的前缀。

### 1.2 共享清空核 `clearConversation()`

原 public `clear()` 的逐行提取（goal 连带清除、messages、steering 队列、rendered history + reset 帧、live 覆盖层、plan board、ctx 水位），两处调用：

- public `clear()`：委托共享核，**不**转 id、**不**写 marker —— TUI/REPL 前端拦截 `/clear` 于 submit 之前，id 轮换由它们自己做（原契约不变，接口文档标注了两个变体的分工）。
- routed `case "clear"`：共享核 + 段落轮换 + 边界 marker + 两个 seam。

顺手修正：`pendingEditCut = null` 进共享核 —— 其声明处的文档一直写着 "any swap/clear disarms it"，此前 `clear()` 并未真正 disarm。

### 1.3 持久化：append-only + 段边界

- **新 session 事件** `clear_boundary`（`packages/cli/src/session-entry.ts`）：`{type, data:{nextSessionId, at}}`，generic entry 词汇表的最小增量（沿 `compact_boundary`/`active_branch` 的既有门面）。`load()` 照旧过滤非消息 entry——**marker 永不进模型可见历史**。
- **绝不截断/改写 JSONL**：pre-clear id 的文件保留全部原字节，只在尾部追加 marker。
- **为何新段落 id 而非 branch cut（决策记录）**：core 的 resume 投影是 per-id 线性（`resumeChain` 从 `active_branch` 记录的 leaf 沿 parentUuid 走；"空 leaf" 不可表达——空 leafKey 被 `activeBranchLeafKey` 跳过、回退 flatten 全文件），所以**段落 id 即 clear 边界**：post-clear 轮持久化到全新 JSONL；resume pre-clear id 仍完整触达旧内容。
- **写入双路**（每配置恰好一个写者）：驱动自带 `sessionStore` 时自己 appendEntry（失败 surfaced 为 notice）；前端自持 store 时走新 seam `onSessionCleared({fromSessionId, toSessionId})`——`driver/session-engine.ts`（`wudao ui` + Slack 宿主）以 `appendSessionEntry` 接线。
- `o.cron?.setSessionId(...)` 跟随轮换（setSessionId 惯例）；`onHistoryReplaced([], newId)` 触发，前端 identity-based 持久化基（loadedRef）随之清零——下轮只持久化 post-clear 轮、落在新段落 id 下。
- 已知边界（注释在案）：前端自有的 bindings（extensions 的 session channel、file-history 目录、spill 目录）留在 pre-clear 实例——web engine 本就按进程生命周期绑定它们，与其 resume 路径同构。

### 1.4 UI 帧

清空经 `resetHistory()` 发出 **`reset:true` 的空 history 帧**——与 session resume / new-chat 同一形态（web `historyEpoch` 重播语义、server PROTOCOL `{"t":"history","entries":[],"reset":true}` 原样中继）。驱动不额外渲染收据：reset 帧即收据（web 三分支如此约定）。

### 1.5 文档

`packages/server/PROTOCOL.md`：submit 结果字 `| "cleared"` + 语义说明（state 已清、id 已轮换、reset 帧已发，client 无需再渲染）；"frontend" 语义段把 `/clear` 从 client-owned 清单移入 driver-executable 清单。

## 2. 测试证据（`packages/cli/tests/driver.test.ts`，新增 5 例）

| # | 断言 |
| --- | --- |
| 1 | `submit("/clear")` → `"cleared"` 且 `!== "frontend"`（字符串断言，web 契约）；`state.messages`/`getHistory()` 清空；session id 轮换；`onSessionCleared({from,to})` 与 `onHistoryReplaced([], newId)` 各按契约触发 |
| 2 | 下一次模型请求的序列化 prompt 含新轮、**不含** pre-clear 轮（XIFOO / "first turn" 双探针，recording ModelClient 逐请求捕获 ModelInput） |
| 3 | 订阅者收到 `reset:true` 的空 history 帧 |
| 4 | JSONL append-only：跑一轮并按前端形状持久化 → 记录文件字节 → clear → 文件**只增**且 `after.startsWith(before)`；尾行即 `clear_boundary`、`nextSessionId === getSessionId()`；`store.load(preClearId)` 仍取回旧内容（resume 触达性） |
| 5 | busy 拒绝：run 中提交 → `"notice"`、messages 数量不变、⚠️ notice 入 history；gate 释放 run 收尾后对话仍完整 |

`pnpm -r build` 全绿（core/server/web/providers/cli/slack/evals）；`pnpm -r test` 全绿（最终计数以 CI/提交时为准）。

## 3. 兼容性核查

- **TUI/REPL**：均在 submit 之前拦截 `/clear`（各自 confirm + `driver.clear()` + 自有 id 轮换），路由臂不触发，行为零变化。
- **Slack**：`manager.ts` 直接送原始文本 `driver.submit(m.text)`——Slack 用户键入 `/clear` 从此得到真实清空（此前同样空转）。
- **web 测试**：`ui-review-r2.test.tsx` 的 C1 用例 mock 掉 wire 回复 `"frontend"`，不触真驱动；全量测试通过为证。
- **evals**：唯一 `/clear` 相关断言是 thrash 提示文案包含该词（`deterministic.ts` det44），不受影响。

## 4. 评审 R1 修复（fix round 1）

**[MEDIUM] MetaNote 队列未随清空排干** —— `clearConversation()` 现在执行 `metaNotes.length = 0`。评审发现：队列里的 pre-clear 注记（`/rewind` 的 files-rewound 通知、`/switch` 分支摘要、skill-fork 结果、memory recall 注记、Slack thread context）会被 loop 在下一次模型调用排干为 `<system_note>` 块（core `loop.ts` 的 drain→project 路径），于是 `/rewind` → `/clear` → prompt 会把 pre-clear 上下文送进"空"会话。排干是正确的归属：这些注记描述的是**被丢弃的那段对话**；外部变更 prober 在下次真实变更时会重新入队，recall 注记由下一个 prompt 重新推导。

**回归测试**（`driver.test.ts` 第 6 例，双臂）：control 臂证明注记真实入队并投递——`/rewind last` → prompt → 序列化输入**含** `<system_note>` + "rewound"；clear 臂同序加 `/clear` → 序列化输入**不含**任何 note 块。变异验证：删掉 `metaNotes.length = 0` 一行，clear 臂恰在 `<system_note>` 断言处失败（收到的正是 `<files_rewound to_step="1">` 注记）。

## 5. 已接受的 follow-ups（记录在案，不改代码）

- **🧠 后台评审回执落入 post-clear 视图**（cosmetic，模型不可见）：pre-clear run 触发的 memory-review fork 在 clear 之后才落回执 notice——它 append 进已被 reset 的 history 视图，纯展示层噪音；fork 本身在隔离 sidechain 里，从不进入主对话。
- **web 侧 setLocalNotes 清理**（随 concern 1 一并 deferred）：`performClear` 的 driver-executed 分支不清 web 本地 notes 数组（离线 fallback 分支才清）——属 packages/web，本任务禁改；随 web 端补 `"cleared"` 类型镜像/注释刷新时一并处理。
- **cron 跨 clear 的 pending 注入（standing-automation 语义，记入 tradeoffs）**：定时任务（`/loop`、`/schedule`、cron runtime）是 **workspace/进程生命周期的常驻自动化，不是对话上下文**——`/clear` 旋转 session id 时 `o.cron.setSessionId` 让调度器 scope 跟随新段落，但**已武装的 fire 与既定排程不被取消**：due 的任务照常在下一个空闲缝隙注入并开跑。这与 /clear 的语义一致（清的是模型可见对话，不是用户的常驻工作），但值得在此明说：clear 后的"新"会话可能先收到一条 ⏰ 定时任务提示。若未来产品语义要求"clear 连带停自动化"，入口在 `clearConversation` 里对 cron runtime 显式停用，不在此轮扩张。

## 6. 最终计数

fix round 后全链：`pnpm -r build` 绿；`pnpm -r test` 绿（core 712 / providers 246 / server 33 / web 416 / slack 68 / cli 1847·含 M80 的 6 例 / evals 86 / desktop 21，0 失败——最终计数以本轮提交信息为准）。
