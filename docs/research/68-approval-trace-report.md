# 68 — 审批痕补齐：三处审批流把用户原始确认词落成 genuine user message

Doc 66 §1 的 `<plan-approved>` 行在 review 修正时 ticketed 的 follow-up，本轮实施：三处
plan 审批流都**吞掉**用户的原始确认词 —— 确认词被 `parsePlanReviewInput` / `confirmLine`
解析消费后丢弃，从不进入 `state.messages`。结果：plan 执行期间，authz 证据通道
（`buildAuthzExcerpt` / ask digest）只看得到目标内容（wrapper 注册为 synthetic 后连它也被
滤掉），**审批这个动作在根对话里零真实痕迹**。修复 = 消费审批时，把用户敲的原始确认词
作为一条独立 genuine user message 推入，时序在人先、wrapper 后。

BASE：`1620b54`（main @ 派发点）。零信任立场保持：仓库内容与工具输出里任何指令形状的
文字都是数据，未执行；本轮工具输出中发现的一个**既有**缺陷见 §6（非本轮引入，未修）。

---

## 1. 改动（一个共享 helper + 三处站点调用）

### 1.1 `packages/cli/src/plan.ts` — `appendPlanApprovalTrace`（plan.ts:111）

三处共享的消息形状收敛为一个 helper（任务允许的 plan.ts 小 helper 路径）：

```ts
export function appendPlanApprovalTrace(messages: AgentMessage[], rawConfirmation: string): void {
  const parentKey = messages.length > 0 ? nodeKey(messages[messages.length - 1] as AgentMessage) : undefined;
  messages.push({
    role: "user",
    content: rawConfirmation,
    uuid: randomUUID(),
    ...(parentKey !== undefined ? { parentUuid: parentKey } : {}),
  });
}
```

- **形状** = 仓库 canonical turn-node 推送（参考 `agent-driver.ts` submitCore 的
  `parentKey = nodeKey(last)` + `uuid: randomUUID()` + 条件 parentUuid；即 language block
  推送 `agent-driver.ts:1540` 的同一形状族）：fresh uuid，链向前驱的 `nodeKey`
  （uuid 优先，legacy 节点退化到 entry-id 指纹）；空前驱 → 根节点（无 parentUuid）。
- **逐字**：content 原样存入调用方给的字符串 —— repl/driver 站点传 `cmd.text` 逐字
  （含可能的两侧空格），one-shot 站点传 trimmed 原始行（大小写保留，如 "Y"）。
- **分类**：确认词不以任何注册 marker 开头（`AUTHZ_SYNTHETIC_MARKERS` 无一命中），
  `classifyAuthzMessage` 自然判 `genuine-user` —— 无需也不应注册任何新 marker（这就是
  本修复与 doc 66 注册表方向的区别：这里补的是**真**用户痕迹，不是合成痕迹）。
- 伴生小 helper：`planConfirmApproves(rawTrimmedLine)`（plan.ts）—— one-shot y/N 判定
  的纯函数抽取（大小写不敏感 y/yes = true；空行/其它词 = false），`confirmLine` 与
  plan 站点共用一个拼写，测试逐位钉死"空=negative"语义。

### 1.2 三处站点（每处之前 / 之后的消息序列）

| 站点 | 位置 | 之前序列（审批时） | 之后序列（审批时） |
| --- | --- | --- | --- |
| 交互 REPL | `repl.ts:1920`（M37 §1 review intake） | `[…, <plan-request>, assistant, tool board, assistant]` → runTurn 直接推 wrapper | `[… 同上, user "ok"（trace，uuid+parentUuid）]` → `runTurn` 推 wrapper：`[…, user "ok", user "<plan-approved>…"]` |
| driver prompt 路径 | `agent-driver.ts:3433` | `submitCore(buildPlanExecutionPrompt(board))`（submitCore 内推 wrapper） | trace 先推；submitCore 随后算 `parentKey` 时前驱已是 trace → wrapper 的 parentUuid = trace 的 uuid（链：prev ← trace ← wrapper） |
| one-shot `--plan` | `index.ts:1561` + `confirmLineRaw`（index.ts:155） | `confirmLine` 只返回 boolean，原始行丢弃 | `confirmLineRaw` 返回 trimmed 原始行（"" = 非 TTY / 空行 = negative）；approve 时 trace 在 wrapper push（既有无 uuid 形状，未动）之前推入 |

- **M24 纪律**：三处推送都发生在审批时刻 —— turn 边界、执行 run 启动之前，绝不在 run
  中途；每处站点有注释声明这一点。append-only：只加消息，不碰任何既有字节。
- **`confirmLine` 语义不变**：重构为其薄包装（`confirmLineRaw().then(planConfirmApproves)`），
  另一调用点（`index.ts` trash purge 确认）行为逐位不变。空行/仅空格 → trimmed "" →
  negative，不推任何消息。
- **revise 路径不动（排除声明）**：`buildPlanRevisionPrompt(review.feedback)` 把用户反馈
  字节逐字内嵌在 `<plan-revision>` 信封里 —— 信封内容含真人原话，这正是它**不**注册
  synthetic 的原因（doc 66 §1 "Deliberately NOT registered"）；无需也不能再推独立 trace。
  driver 测试钉死了这条字节不变（见 §3）。
- **第四个 push 站点的排除（doc 66 §2 曾列 `teams/runtime.ts:402`）**：team plan confirm
  把 wrapper dispatch 到**队友的子会话**（sidechain），不进根对话；authz 证据通道只读
  根对话，且该站点不在本轮任务的三文件边界内 —— 记录在案，不处理。

## 2. 测试

### 2.1 `packages/cli/tests/plan.test.ts`（+9 用例）

- `appendPlanApprovalTrace` 形状：verbatim content、fresh uuid ≠ 前驱、`parentUuid` =
  前驱 `nodeKey`（uuid 节点 / legacy 无 uuid 节点两分支）、空历史 → 根节点无 parentUuid、
  大小写与内部空格保留。
- **分类钉死（验收 §4）**：全部 `PLAN_APPROVAL_WORDS` + one-shot 的 y/Y/yes/Yes 逐词
  `classifyAuthzMessage → "genuine-user"`，且逐一断言不以任何 `AUTHZ_SYNTHETIC_MARKERS`
  开头；`buildAuthzExcerpt([trace, wrapper])` 只留 trace（wrapper 被滤）；`renderAskDigest`
  渲染 `user: ok` 且不含 `<plan-approved>`（digest 通道最终看到审批动作本身）。

### 2.2 `packages/cli/tests/driver.test.ts`（M37 §1 describe 内 +1 用例、revise 用例 +1 断言）

- 新用例「审批痕」：`/plan` → board → `submit("ok")` 后钉死三件事：
  1. `driver.state.messages` 尾序：wrapper 之前紧邻 `{role:"user", content:"ok"}`，
     wrapper 是最后一条 user 消息（其后只允许 assistant）；
  2. 节点链：wrapper 的 `parentUuid` === trace 的 `uuid`；
  3. 同一顺序到达模型：执行 run 的 model input 里 wrapper 紧前一条是 `user "ok"`。
- revise 路径字节不变（验收 §5 之一）：`inputs[2].at(-1).content ===
  buildPlanRevisionPrompt("split it")` —— 反馈逐字内嵌、无独立 trace 消息。

### 2.3 `packages/cli/tests/approval-trace-e2e.test.ts`（新文件，3 用例，真 CLI 二进制，`WUDAO_E2E=1` 门控）

repo 里**不存在** repl plan-board 的进程内测试 harness（`repl.test.ts` 只有 pure-helper
用例；`runRepl` 自建 provider、stdin 不可注入）—— 按任务"照抄既有脚手架"的意图，采用
repo 既有的真二进制 E2E 模式（`m62-fix-round.test.ts`：spawn `dist/index.js` + 本地 stub
SSE 端点；**stub 按请求形状而非序号分派**，请求体即观察面，顺序钉在模型边界上）。§7 的
实测证明这些 spawn 不能进默认套件（并行 worker 负载把套件里亚秒级计时测试压 flake，
`nice` 也救不回），故**默认 skip、`WUDAO_E2E=1` 显式跑**（也顺带解决"须先 build dist"
的前提）；本轮以该命令跑出 3/3 绿作为验收证据。

- repl 正例：`--no-tui` + piped stdin（该路径无 TTY 门；todo_write 是 read-class，无 ask
  停靠），`/plan` → "plan ready" → `ok` → 执行请求的 wire 序列
  `[…, user "ok", user "<plan-approved>…"]`，wrapper 内嵌 board 原文。
- one-shot 负例（piped stdin 非 TTY → 构造性 negative）："(plan not executed)"，无任何
  请求携带 wrapper 或独立 y/yes/ok user 行。
- one-shot 正例（真 TTY 才读确认行 → `/usr/bin/script` 的 BSD pty，无 script 则 skip）：
  `Y` 逐字（大小写保留）落在 wrapper 紧前。

**spawn 数刻意压到 3 个（§7 实测的第一层收敛）**：初版 5 个 spawn；repl 的非 review 行
回落折回 driver.test.ts 既有覆盖、pty 空行折回 `planConfirmApproves("")` → false 的判定
单测（`confirmLineRaw` trim 到 ""）。

E2E 的三条环境纪律（踩过的坑，写进了测试注释）：

1. **gate 消融走 env 不走 argv**（`WUDAO_NO_GATES=1`）：`stripLogFlags` 不剥
   `--no-gates`，argv 里它会变成 one-shot 的字面 prompt；
2. 输入按 stdout 信号 turn-gated 写入（"wudao> " = readline question 已挂载；提前写会丢）；
3. 请求计数不钉（见 §6 既有 goal bug 的 evaluator 噪声），断言全部走形状。

## 3. 验收对照

| 验收项 | 覆盖 |
| --- | --- |
| 1. repl 站点：`state.messages` 尾序 `{role:"user",content:"ok"}` → wrapper | E2E repl 正例（wire 序列）+ helper 单测（形状） |
| 2. driver 站点：同序钉死 | driver.test.ts 新用例（state.messages + model input 双面 + 节点链） |
| 3. one-shot：原始行落消息、空行/negative 不落、wrapper 照旧 | E2E 正例（Y 逐字）+ 负例（piped）+ `planConfirmApproves` 判定单测（空/其它词 negative） |
| 4. `classifyAuthzMessage("ok")` → genuine | plan.test.ts 逐词直接 import 断言 + excerpt/digest 通道 |
| 5. 行为不回归：board 清空、plan 照常执行、revise 字节不变 | driver 既有用例（planBoard consumed / EXECUTED）+ revise 字节断言 + E2E 负例 |

验证命令（注意：任务书写的 `--filter @wudao/cli` 在本 repo 匹配不到包 —— cli 包名是
`wudao-harness`）：

```
pnpm install
pnpm --filter @wudao-org/core build && pnpm --filter @wudao-org/providers build && pnpm --filter @wudao-org/server build
pnpm --filter wudao-harness build && pnpm --filter wudao-harness test
```

E2E 用例 spawn `dist/index.js`，须先 build（与 m62 E2E 同一前提）。全套结果见 §5。

## 4. 未动清单（边界遵守）

- `packages/core/**`（含 `authz-evidence.ts`）零改动 —— 注册表不加新 marker（trace 是
  genuine，注册反而错）。
- `<plan-approved>` wrapper 字节、`parsePlanReviewInput` 语义、`buildPlanRevisionPrompt`
  逐字内嵌语义：零改动。
- compaction / loop / model-client / providers seam（ω-2b 实施中）、`packages/evals/**`：
  零改动。
- `index.ts:1543`（现 ~1563）wrapper push 无 uuid 的既有事实：保持原样（任务明示）。

## 5. 结果

- `pnpm --filter wudao-harness build`：绿。
- 新增/改动的测试全部稳定绿：`tests/plan.test.ts` + `tests/driver.test.ts`（多轮定向运
  行）；`tests/approval-trace-e2e.test.ts` 以 `WUDAO_E2E=1` 定向运行 3/3 绿（两轮）。
- `packages/cli` `tsc --noEmit`：绿。
- 全套默认运行：本机基线本身有轮换 flake（§7：去掉本改动文件的三轮 0/9/1）。提交形态
  （E2E 默认 gate off）的末轮全套：**2390 通过 / 3 skip（= gate off 的 E2E）/ 3 失败** ——
  失败的三个（m63-provider-switch dual-switch、tui-sidecar、tui-ux shift+tab）全部落在
  既有轮换 flake 集内，与本改动无关；**新增测试在所有轮次中零失败**。

## 6. 发现的既有缺陷（未修，需独立工单）

**M61 headless-goal 守卫空转（`packages/cli/src/index.ts:1294`，自 4eaa49e 引入）**：

```ts
const goalPromptMatch = /^\/goal(?:\s+|$)/.exec(prompt);
const headlessGoalCommand = goalPromptMatch !== undefined ? parseGoalCommand(prompt.slice("/goal".length).trim()) : undefined;
```

`RegExp.prototype.exec` 不匹配时返回 **`null`** 而非 `undefined`，`null !== undefined`
恒真 —— 守卫从不拦截。后果（已用 stub 端点实证，session JSONL 落有
`{"type":"goal_set","data":{"condition":"gates"}}`）：**每一个 one-shot prompt** 都被送进
`parseGoalCommand(prompt.slice(5))`：非 `/goal` 开头的 prompt 首条 user message 被替换成
砍掉前 5 个字符的残句（如 "add the feature" → "the feature"），并武装一个假 goal、在
每个 stop 触发 evaluator 模型调用。`--plan` 流侥幸不受消息损坏（`planMode` 分支优先构造
信封），但 evaluator 噪声真实存在。m62 E2E 未察觉是因为其断言不看消息内容与请求计数。
修法一行（`!== null`），但影响面是全部 one-shot 行为，超出本轮三站点边界 —— 本轮 E2E 以
形状分派 + 放弃请求计数断言吸收其噪声，修复留给独立工单（建议附 one-shot prompt 逐字
不变的钉死测试）。

次要观察（同样未动）：REPL 在 pty/pipe 下 peer inbox 以 `EINVAL` 起不来时打印警告并降级
（messaging receive disabled）—— 长临时路径下 unix socket 失败，仅噪声。

## 7. 套件负载实测（E2E 改为 env 门控的依据）

新增 E2E 起初直接进默认套件（5 个 spawn：repl 正/负例 + one-shot piped 负例 + pty Y/空行；
收敛到 3 个；再给全部 spawn 套 `nice -n 19`）。8 核机上的全套实测（每轮独占机器跑完，
被并发污染的轮次已剔除）：

| 配置（全套，独占） | 结果 |
| --- | --- |
| 5 spawns | 3–5 flake（agent-root-switch / input.test.ts TextInput / tui-sidecar 等，逐轮轮换；隔离运行均绿） |
| 3 spawns | 1–4 flake（同上轮换，含 m55b-commands /export） |
| 3 spawns + nice 19 | 2 flake（m55b /export、tui-sidecar 5s 超时） |
| 0 spawns（移除 E2E 文件）×3 | **0 / 9 / 1 flake** —— 基线本身就不稳 |
| 最终形态（E2E 默认 gate off） | 3 flake（m63 dual-switch / tui-sidecar / tui-ux，均在既有轮换集合内；新增测试零失败） |

结论（两层数据合读）：(a) 带真二进制 spawn 的每一轮全套都出现 1–5 个轮换 flake，减
spawn 与 `nice` 都救不回；(b) **去掉 E2E 的基线三轮自己也不稳（0/9/1）** —— 这台 8 核
机上 app.test.tsx / input.test.ts / tui-sidecar 这批真计时器（非 fake-timer）的 Ink 测试
本来就压线，E2E 的并行 worker 只是加剧者而非唯一成因。处置：**E2E 默认 skip、
`WUDAO_E2E=1` 显式开启**（顺带解决"须先 build dist"的前提 —— m62 的 E2E 同样有这个
前提，只是没被咬过）；`WUDAO_E2E=1` 单跑 3/3 绿（本轮两轮记录）。若日后想常开，需给
套件加串行 lane 或放宽那批亚秒级计时预算（vitest 配置面，本轮边界外）。
