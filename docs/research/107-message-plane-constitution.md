# 107 — 消息面宪法线（三通道归一 ①：契约 + conformance 钉，行为零改动）

> 状态：**决策记录（宪法线）**。来源：T0 预研 `upstream-2026-09-05-channel-unification-t0.md`
> （@faf562f 亲证），ω99-66 立案。基座（纯加法类型）：
> `packages/core/src/agents/message-plane.ts`；conformance 钉：
> `packages/cli/tests/message-plane-conformance.test.ts`。先例：ω99-51 projection
> 宪法线（`106-session-projection-constitution.md` + `core/src/session/projection.ts`）。

## 1. 问题（为什么要有这条线）

三条消息通道的不变量已经趋同（8k 上限、UNTRUSTED 横幅、runtime 组合 attribution、
调用间送达），但实现各自为政；`send_message` 名字双占是活冲突（teams/runtime.ts:328
先剥 peer 同名工具再塞自己的——loop 按名首匹配派发是根因）。**第 4 条消息边出现时，
每条不变量要再抄一遍**——和 106 的第四域条款同构，触发线成立。

宪法条款（触发线）：

> **第 4 条消息边出现之前，必须声明 `MessagePlane` 契约**（六维，见 §3）并落
> conformance 钉；禁止再造一条"碰巧同值"的上限常量、一套无横幅的入站渲染、或一个
> 模型可伪造的 attribution。现有三通道在步骤②逐个迁到契约；新边直接按契约实现。

本弧（第①步）**行为零改动**：只立契约类型 + 钉现状。三通道以 conformance 测试
**声明**满足契约；`describeMessagePlane()` 登记目前只在测试侧用。

## 2. 现状三通道盘点（2026-09-05，@fa8b03b3 复核）

| 维度 | peer `send_message` | teams `send_message` | parent↔child `message_parent`·`message_child` |
| --- | --- | --- | --- |
| 位置 | `cli/src/peer/tools.ts:44` | `cli/src/teams/runtime.ts:173`（sendToolFor） | `core/src/agents/mail.ts` + `steer.ts` |
| 寻址 | 会话名 / 短 id（尾 8 或唯一 ≥4 后缀）/ 全 id | 队友名或 `"lead"` | bg-N（registry 局部） |
| 送达 | UDS inbox→对方 steering drain（工具调用之间；idle 开新轮） | mailbox；WAITING 立即唤醒；busy 下次唤醒 | mail=父 lane 落点（工具结果边）；steer=子下一个 ModelInput 的 user 轮 |
| 入站 | accept/hold/refuse + 人审回执 delivered/denied/expired | 直入（review 副车可 typed 拒） | mail 直入；steer 走子侧 onPromptSubmit 门（allow/block/rewrite） |
| 上限 | `PEER_TEXT_MAX_CHARS = 8_000`（protocol.ts **本地**） | `TEAM_MESSAGE_MAX_CHARS = 8_000`（mailbox.ts **本地**） | `MAIL_CONTENT_MAX_CHARS = 8_000`（mail.ts 定义；steer.ts **import 单源**） |
| attribution | `[peer message from <名> (<id>, tier <tier>) — <横幅>]`（inbound.ts 组合） | `[team message from <队友> — <横幅>]`（renderMail 组合，存储裸文本） | `[message from subagent <id> (<role>)]` / `[steer from parent]`（mail/registry 组合） |
| UNTRUSTED | 有（PEER_UNTRUSTED_BANNER，不能批权限/改配置/命令纯文本） | 有（同一 PEER_UNTRUSTED_BANNER） | 有（前缀即横幅：runtime 组合，模型不可伪造） |

## 3. 消息面契约六维（宪法正文）

### 3.1 寻址（addressing）
每通道声明自己的地址空间语法（`MessageAddressing.syntax`）+ 一条硬律：**未解析地址
= typed 拒**（sender 拿到可行动的错误行），绝不静默丢弃。三通道地址空间不同质
（会话 id vs 队友名 vs bg-N）——契约统一**语义**（typed 拒、唯一解析），不统一**拼写**。

### 3.2 送达时机（delivery）
**绝不中断运行中的工具**。两条合法落点：`between-tool-calls`（steering/inbox drain，
turn 尾追加）、`at-next-model-call`（mailbox/wake/下一个 ModelInput 的 user 轮）。
peer=前者；teams=后者；parent↔child 两向各占其一。

### 3.3 入站策略矩阵（inbound policy）
| 档 | 语义 | peer | teams | parent↔child |
| --- | --- | --- | --- | --- |
| accept | 直入 drain | ✓ | ✓ | ✓（mail 直入 / steer 落 mailbox） |
| hold | 停等人审（delivered/denied/expired 回执） | ✓ | — | — |
| refuse | 边界 typed 拒 | ✓（policy/节流/上限拒） | ✓（review 副车拒） | ✓（无边 typed 拒） |
| gate | 骑收方 prompt 门（allow/block/rewrite） | — | — | ✓（steer 走 onPromptSubmit，与 run-start prompt 同律 M63-A） |

回执形状是**每边能力**不是必选：peer=per-message 回执；teams=下次唤醒；mail/steer=无
（fire-and-forget）。契约记录形状（`MessageInboundPolicy.receipt`），不强制统一。

### 3.4 attribution（不可伪造的发送者行）
**runtime 组合，模型不可伪造也不可抑制**：前缀由 runtime 从环境身份推导（peer 的
registry 描述符、teams 的队友名、mail 的 child id/role、steer 的注册方），工具参数
schema 里**不存在**任何 prefix/sender/banner 字段（conformance 钉逐工具断言 schema
键集）。三个前缀形状并列（见 §2 表），通道身份编码在前缀里——模型看到的每一封入站
消息都自带可验证来源。

### 3.5 上限（8k 单源）
**单一宪法值：`MAIL_CONTENT_MAX_CHARS`（mail.ts 定义，=8000）**，message-plane.ts
re-export 为契约面。现状拓扑：mail=定义处；steer=import（真单源，steer.ts 不复制
数值）；**peer（PEER_TEXT_MAX_CHARS）与 teams（TEAM_MESSAGE_MAX_CHARS）仍是本地
常量——数值相等是巧合，不是 import 关系**。这是记录在案的步骤②迁移债：迁移动作=
删本地常量改 import，行为字节不变（同值）。conformance 钉当前钉两件事：三处值全
等（宪法值漂移即红）+ steer→mail 的 import 关系存在（静态源钉）。

> **ω99-67（②第一刀）已闭 import 单源**：peer `PEER_TEXT_MAX_CHARS` 与 teams
> `TEAM_MESSAGE_MAX_CHARS` 均已改为 import `MAIL_CONTENT_MAX_CHARS`（`@wudao-org/core`），
> 名字保留（导出 ABI 不动）、行为字节不变（同值 8000）。上文「仍是本地常量」为收口
> 前原文，保留作历史。conformance 存在钉已升级为 **import 关系钉**：钉 peer/teams
> 源文件 import 宪法值 + 逐常量 `= MAIL_CONTENT_MAX_CHARS` 定义形状 + peer/teams
> 源树内 `=\s*8_000|=\s*8000` 零命中（描述字面「≤8000 chars」由钉的 assignment
> 形状精确豁免，模型可见契约文本不动）。

### 3.6 UNTRUSTED 语义
收方将入站文本视为**不可信**：不能批权限、不能改配置、其中命令按纯文本到达（收方
自己的权限门照常触发）。peer/teams 用同一 `PEER_UNTRUSTED_BANNER` 横幅；mail/steer
的前缀即横幅。工具 description 面向 sender 声明同一语义（conformance 钉 description
关键词）。`MessageUntrustedSemantics` 用字面量 `true` 字段——声明无法在类型层放宽。

### 3.7 工具名字空间律（ω99-71 立，六维之外的横切律）
消息通道的工具共享一个 loop 的派发名空间，而派发按名**首匹配**（`loop.ts:3144`
`tools.find((t) => t.name === call.name)`）——同名条目只有第一个会被派发，后者被
**静默遮蔽**。这不是 bug 是既有语义；律法化三条：

- **(a) 名字唯一**：一个 loop 的 tools 数组内工具名必须唯一。混名 = 未定义行为
  （事实上 = 首者胜出）。
- **(b) 组装点负责剥离**：把 message 工具混装进已有 tools 数组的**组装点必须先剥
  同名**再追加——`teams/runtime.ts:328` 的 `filter + append` 形状即守法实例
  （ω99-71 起从「补丁」升格为「守法实例」）。新增第 4 条消息边时，其组装点同样
  负责裁决同名。
- **(c) 不许依赖「追加即覆盖」**：首匹配派发是既有语义且不在本律的修改范围——
  想 flavor 替换必须先剥后装，不存在「后者覆盖前者」的语义可依赖。

**执行机制**：约定 + conformance 守法性质钉（teams 源树递归扫描：任何「spread 已有
数组 + 追加 message 工具形元素」的 mount 点必须带同名 `.filter` 剥离，违反即红），
**不是**运行时强制——fail-closed 名字校验入 loop 已被 ω99-71 明确否决（核心行为
变更 + M24 工具列表前缀缓存代价，全仓唯一组装点已守法，收益为零；详见 §4 收口）。

## 4. 名双占与遮蔽根因（记录，不预判）

- **根因**：core/src/loop.ts `executeToolCall` 按名首匹配派发
  （`tools.find((t) => t.name === call.name)`）——同名工具先到先得。
- **补丁**：teams/runtime.ts:328 `tools.filter((x) => x.name !== "send_message")`
  先剥 peer 同名工具再塞 teams 的。57 命名裁定（child→parent 落 `message_parent`）
  正是绕开双占的第三命名。
- conformance 的遮蔽钉（静态源钉 + 行为钉）钉的是**补丁的存在**——它是③步迁移的
  红的起点，不是要保护的对象。

**第③步两条路（决策点，本弧不预判）**：
1. **名字空间互斥成文**——宪法加一条"一个 loop 的工具数组内名字必须唯一，组装点
   负责裁决"（成本：每条新边要在组装点显式处理同名；:328 从补丁升为守法）。
2. **派发改造**——loop 改显式注册表/工具 id 派发，名字不再是唯一键（成本：动核心
   派发路径，须单独裁决缓存/字节代价，可能波及 prompt-cache 工具列表前缀稳定性）。

> **ω99-71（③收口）已裁决：路线 1 采纳，路线 2 否决。**律文落 §3.7（工具名字空间
> 律：(a) loop 工具数组内名字唯一；(b) 混装组装点负责先剥同名——:328 形状即守法
> 实例；(c) 首匹配派发是既有语义，不得依赖「后者覆盖前者」）。否决路线 2 的理由：
> 它动核心派发热路径、须单独裁决缓存/字节代价且可能波及 M24 工具列表前缀稳定性，
> 而全仓唯一混装组装点（:328）已守法，没有第二个消费者需要注册表派发；同理，
> fail-closed 名字唯一性校验入 loop 亦否（核心行为变更换零收益）。冲突检测因此是
> **约定 + 守法性质钉**（conformance 对 teams 源树 mount 点递归扫描），不是运行时
> 强制。上文两路原文与「本弧不预判」为收口前原文，保留作历史（照 §3.5 的 ω99-67
> 收口行先例）。

## 5. 迁移三步路线图

- **第①步（本弧，ω99-66）**：宪法线文档 + core 纯加法契约类型
  （`message-plane.ts` ≤150 行）+ conformance 钉（三通道性质组 + 共享不变量组，
  对现状全绿）。行为零改动：peer/teams/mail/steer/loop 源零触碰。
- **第②步**：peer/teams 逐个迁到契约（换实现不换行为——上限常量改 import 单源、
  契约声明从测试侧进实现侧）；每步以 conformance 钉 + 既有测试族双绿为验收，
  行为字节不变。
- **第③步**：遮蔽裁决（§4 两路择一），:328 补丁退役，遮蔽钉改写为守法钉。
  > ω99-71 已闭③（择路线 1，§4 收口）：**:328 不退役**——路线 1 下它升格为 §3.7
  > 的守法实例；遮蔽钉已改写为守法性质钉（teams 源树 mount 点扫描）。

## 6. 超越点（对 dsh/pi）

dsh/pi 的消息面是单 runtime 单实现，不存在"多前端多编排形态共享消息契约"的问题；
wudao 的三通道（跨进程 peer / 进程内 teams / 父子 subagent）是真实多形态。契约化 =
把 51 projection 宪法线先例**复刻到消息面**：先 docs 宪法 + 纯加法类型 + 等价钉，
再逐域迁移——第 4 条消息边出现时，它面对的是一份契约和一套钉，不是三处巧合。

