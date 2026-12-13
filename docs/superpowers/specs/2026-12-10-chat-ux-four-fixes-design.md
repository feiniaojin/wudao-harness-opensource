# 会话流四修：空白思考/气泡动作链/排队发送/呼吸星 — 设计 Spec

- 日期：2026-12-10
- 来源：0.5.78 真机使用反馈（会话 `01a25f3a-94d3-7000-92db-eb823f2c10cc`）
- 状态：已拍板（用户四问四答），待实施计划
- 范围：web 面 + 少量 core/engine（③ 的提交语义）；不改压缩/权限/车道架构

## §1 空白 reasoning 修复（bug）

### 根因（实证）

- 会话 `01a25f3a` 中约七成带 `reasoning` 的助手条目为纯空白（实测样本值
  为单个空格 `" "`）。
- 链路：workbuddy 网关（deepseek-v4.1-flash）在无需思考的轮次回传空白
  `reasoning_content` → `packages/providers/src/openai-engine.ts`（流累积处）只判
  truthy，`" "` 被当真思考累积并 yield → 持久化为 `reasoning: " "`。
- 渲染：`packages/web/src/components/LiveArea.tsx` 的 `ReasoningBlock` 对任何非空
  字符串渲染 `思考过程 · ${text.length} 字` →「思考过程 · 1 字」刷屏。

### 设计

双层修复，任一层独立成立：

1. **写入侧归一**（providers 层，**共享 helper 铺满全部组装出口**）：一个
   blank-reasoning 判定 helper 落在四条出口——openai 流式（`streamOnce` 末尾）、
   openai 非流式（`generateOnce`）、anthropic、responses。纯空白 → 视为无
   reasoning（消息不带该字段）。流被中断时 `finalizeInterruptedStream` 落盘的
   delta 累积前缀不在本层管辖，由渲染门兜底。逐 delta 的
   `reasoning_delta` 事件不拦截。
2. **渲染侧门**（web 层，独立于数据治理）：
   - `ReasoningBlock`：`text.trim() === ""` → 整块不渲染（`null`）。放置注意：
     组件体首行的 early return 必须搭配**挂载点同样 trim 化**
     （`live.reasoning.trim() !== ""` 才挂载）——否则流式首 delta 为空白时
     挂载零 hooks、真内容到来再渲染会踩 Rules of Hooks 崩 React（终审
     修订，2026-12-10）。
   - live 态（`streaming`）同理：思考 UI 只在 `live.reasoning.trim() !== ""` 时
     出现；`turnPhaseOf` 的 `thinking` 相位判定与 `LiveArea` 的 `hasContent`
     面板判定同步加 trim（漏后者会出现空面板框）。

存量脏数据（已落盘的 `" "` 条目）由渲染侧门天然治愈，**不做会话迁移**。

### 验收

- 构造 `" "` reasoning 的钉测试：渲染侧 `ReasoningBlock` 返回 null；
  `turnPhaseOf` 空白 reasoning 不进 `thinking` 相位。
- providers 层：空白累积的流结束不产 reasoning 字段（单测，喂含 `" "` delta
  的假流）。
- 既有 reasoning 测试（真内容路径）全绿。

## §2 长消息气泡：尾部常显动作链

### 现状

`packages/web/src/components/HistoryList.tsx:105` 用户气泡渲染 `firstLine()`
（首行 + …，`packages/web/src/log.ts:21`）；全文在 `entry.text`。已有 ⑂
「开新线」（fork，原文带回输入框），无展开、无复制。

### 设计

- 气泡尾部**常显**小动作链（caption 档、text-3，不依赖悬停——触屏/触控板
  友好）：
  - 「展开/收起」：仅当 `entry.text` 被省略时出现；点击就地切换全文
    （展开态 = 白名单换行渲染，`white-space: pre-wrap`），再点收起。
  - 「复制」：**复用既有共享 helper** `copyToClipboard`（`ContextMenu.tsx`），
    为其加返回值（或成功变体）支撑失败分支；成功走既有 notify 回执
    （「已复制」），失败 notify 报错，不静默。
  - 「开新线」：现有 ⑂ fork 复用，迁入动作链（语义不变）。
- 短消息（无省略）不显示「展开」，「复制 · 开新线」仍常显。machinery 轮
  （`[` 开头，`editTargetAt` 返回 null 的用户轮）天然无 fork——验收不断言
  「所有用户气泡三件全在」。
- 「开新线」即 fork **分支**语义（append-only 会话下「重新编辑再发」的唯一
  路径），非原地重发——沿用现状，不新增编辑路径。
- 纯视觉/交互层，不改 fork/会话数据。

### 验收

- 钉测试：省略时动作链三件在、展开切换全文、复制回执通知、短消息无「展开」。
- 既有 fork/气泡测试同步。

## §3 busy 发送：默认排队 + 气泡级「立即/撤销」

### 根因（现状）

- `packages/engine/src/driver/agent-driver.ts:3487`：busy 提交**无条件**调用
  `streamPreemptRef.current?.request()`（`packages/core/src/loop/stream-preempt.ts`
  的流抢占通道）→ 在飞模型流立即被砍，用户体验为「一发消息就打断」。
- 文本本身先停泊 steering 队列（轮界 drain）、「等跑完再送」在架构上已有落点；
  缺的是选择权。逐条撤回缝已存在（driver contract 的 steer recall，⏳ 行 ↩）。

### 设计（用户拍板：默认排队，显式立即，旧排队退役统一）

1. **驱动语义**：busy-submit 不再无条件抢占。submit 语义分两档：
   - `queue`（**默认**）：文本停泊 steering 队列，当前回合跑完由 settle drain
     自然作为下一轮；不打断在飞流。
   - `now`：停泊 + 立即 `preempt.request()`（现行为）。
   - 协议：submit envelope 增加 `steer: "queue" | "now"`（缺省 `queue`）。
   - **波及声明（缺省翻转是有意的语义变更，非「零变化」）**：
     (a) TUI busy 回车同样默认排队（用户拍板：不加立即键位；打断走既有
     Esc/停止）——这推翻 124b「codex instant_interrupt」的即时打断缺省，
     web/desktop/tui 三面统一为排队缺省。
     (b) driver 内部 submitCore 调用方（/review 自动提示、plan 执行与修订、
     skill 替换、@-mention 展开）busy 时由「抢占后注入」改为「排队等本轮
     结束」——系统注入与用户消息同一队列语义，符合「用户意图优先级由
     时序表达」的一致性。
2. **气泡级操作**：排队消息渲染为带 ⏳ 状态的用户气泡，**未处理前**尾部挂
   「立即发送 · 撤销」：
   - 立即发送：**专用按条 op `steerNow`**。寻址与既有 `recallSteer` 同款：
     steering 队列是 `string[]`（无按条 id，存储形态不改——非目标），故
     `(index, text)` CAS：命中才 `preempt.request()`，miss 返回 false（消息
     已被 drain/撤销），UI 据回包收敛。
   - 撤销：走既有 `recallSteer`（(index, text) CAS 同款），迁到气泡动作链。
   - 已 drain（回合已吃进）后动作链消失；drain 与撤销的竞态由 CAS 收敛
     （气泡消失→下一条 user 条目入 history 之间存在一帧隙，容忍）。
   - **老服务器兼容**：新 op（steerNow）在老 server 得到类型化拒绝回包，
     按 detachToolCall 先例以通知呈现（typed refusal → notice，绝不静默
     no-op）；submit 的 `steer` 字段老 server 自然忽略（缺省即新缺省）。
3. **气泡的渲染面**：⏳ 气泡渲染于**主聊天列（HistoryList 尾部）**——排队
   消息就是用户消息的未送达态；车道视图下随所视车道（`queued` 挂在
   DriverStatus/车道快照上，随 lane sid 走）；pet 窗不渲染。React key 用
   `(index, text)` 复合键，避免 index 移位错绑动作按钮。
4. **既有面盘点与裁决（用户拍板：退役统一）**：
   - 简洁面已有一套**本地**排队：`useParkedQueue`（`use-side-lane.ts`，
   busy 时 `onPark(text)` 本地停车、idle 冲一条、parked chips 带 ✕ 撤销）
   与「注入当前轮」lane chip（`SimpleComposer.tsx`，立即注入语义）。
   - 本 spec 落地时**退役这套本地排队**：parked chips 与 lane 切换 chips
     退役，统一到服务端排队 + ⏳ 气泡（立即/撤销长在气泡上）；「注入
     当前轮」的立即语义由气泡「立即发送」（`steerNow`）承接。
   - advanced/buddy 面此前无任何排队（ChatColumn 直连 App onSubmit，busy
     即 preempt）——是本次的主受益面。
   - 同一停车消息的**重复展示去重**：既有「将在下一步前注入」⏳ 行
     （LiveArea `.steer` 行、SimpleTurnStatus queue-line）随气泡退役——
     一条排队消息同屏只出现一次（0.3.81 去重裁决同向）。
5. 「停止 (Esc)」（整轮中止）不变；companion 让道等既有仲裁不动。

### 验收（§3）

- engine：busy-submit 缺省不抢占（假流跑到自然结束、队列文本在 settle 后成轮）；
  `now` 档抢占语义与现状逐字节同形；`steerNow` CAS 命中抢占/miss 返回 false。
- web：忙碌态发送 → ⏳ 气泡 + 两动作；立即/撤销的协议回包驱动 UI 状态；
  简洁面 parked/lane chips 退役（源码零消费钉）；LiveArea/SimpleTurnStatus
  的注入行退役；老 server 下 steerNow 拒绝回包走通知。
- 既有 steering/抢占测试同步（含 stream-preempt 审计路径、内部调用方
  /review、plan、skill、@-mention 的排队语义随迁）。

## §4 四角星呼吸 = 全应用统一「正在工作」符号（用户拍板：全应用统一）

### 现状

- 发送钮忙碌时仅 `.off` 置灰，无「正在工作」表达。
- 「转圈」= `.spin` 旋转（`packages/web/src/styles/30-activity.css:144`），
  消费点为聊天列的 IconSpinner+`.spin` 族：SimpleActivityCard（工具/历史卡）、
  LiveArea、SimpleTurnStatus 状态行、ConnectScreen（连接中）、SessionSidebar
  （定时行）、app-consts/app-panels 导入面。
- **pet 窗无 `.spin` 消费**（审订：pet 的 busy 是 sprite 状态机动画
  pet-thinking/pet-working 等——用户所指「buddy 会话在转圈」实为聊天列
  spinner）。用户拍板：**pet 不动**。

### 设计

- 新增 `sparkle` 四角星图标（Gemini 风格四角星，单色 `currentColor`，进
  Icon 尺寸三档体系 16/13/11）+ **呼吸动画**：缩放+透明度脉动
  （`transform: scale` + `opacity`，周期走既有 `--dur-*` 档或新增长周期档，
  动效门白名单同步）；`prefers-reduced-motion` 降级为静态星。
- 替换范围（全应用统一 = 全部 `.spin`/IconSpinner 消费点迁移）：
  1. **发送钮忙碌态**：呼吸星。有输入 = 可点（点击 = 排队发送，即 §3，
     `aria-label="排队发送"`）；无输入 = 纯指示（不再死灰，
     `aria-label="正在处理"`）。
  2. SimpleTurnStatus 状态行、LiveArea、SimpleActivityCard（工具/历史卡）、
     ConnectScreen（连接中——等待工作开始的同族等待态）、SessionSidebar
     定时行、app-consts/app-panels 导入面。
- `.tree-spin`（filetree 的 tree-spin-pulse）**不纳入**：树局部脉冲，非
  IconSpinner/.spin 消费，语义是「子树加载」非「轮次工作」。
- `.spin` 旋转动画与 IconSpinner 在消费方迁移完毕后退役（防复活钉：
  源码零消费）。
- 忙碌指示的**语义分层**保留：星 = 正在工作（不分相位）；相位文字
  （正在思考/执行/回复）照旧由 SimpleTurnStatus 承担。

### 验收

- 动效门/时长档测试同步；`sparkle` 入图标门（尺寸三档）。
- `.spin` 退役钉（源码零消费）。
- reduced-motion 静态降级钉。

## 全局约束（承 UI 专业重设计方向 D）

- 四态纪律（.ctl 族）与令牌唯一事实源不破；新增动画走动效令牌。
- 纯交互层改动不碰组件行为语义（§3 例外：明确改的就是提交语义，按本 spec）。
- 每项收尾：web 全量 + **仓库级门**（`packages/cli` 行数棘轮等——0.5.78 的
  教训：只跑 web 全量会漏）。

## 非目标

- 不做会话数据迁移（§1 渲染门治愈存量）。
- 不改 steering 队列的存储/重放结构（只改触发时机与 UI）。
- 不引入新依赖/图标库（sparkle 手绘 SVG）。
