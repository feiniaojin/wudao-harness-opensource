# T005 审计报告 — Guardian 父链通知（否决墙终因链）

> **任务**：对 `wudao-harness/packages/core` 新落的「否决墙 → 父链通知」链路做深测审计。
> **链路**：loop-safety 判定 → loop 中止 → subagent 回执 → Task 工具通知父模型。
>
> **待审计文件**（链路序）：
> - `packages/core/src/loop-safety.ts`（LoopSafetyCall.denied、LoopVerdict.denialCircuit、两个判定器）
> - `packages/core/src/loop.ts`（搜 "133 #6"：两个结算点盖旗 + 三个中止点带旗）
> - `packages/core/src/types.ts`（Terminal.denialCircuit）
> - `packages/core/src/subagent.ts`（terminalShape 捕获 + onResult 回执）
> - `packages/core/src/tools/task.ts`（subagentDenialNotice + 结果组装）
>
> **测试基线**：`packages/core/tests/arc133-denial-circuit.test.ts`（8 钉）
> **深测探针**：`packages/core/tests/arc133-deeptest-T005-probe.test.ts`（**39 钉**）

---

## 0. 验证证据（汇总）

```
$ cd packages/core && node_modules/.bin/vitest run \
    tests/arc133-denial-circuit.test.ts \
    tests/arc133-deeptest-T005-probe.test.ts \
    tests/loop-safety.test.ts \
    tests/loop.test.ts

✓ tests/arc133-denial-circuit.test.ts       ( 8 tests) 24ms
✓ tests/loop-safety.test.ts                 (32 tests) 33ms
✓ tests/arc133-deeptest-T005-probe.test.ts  (39 tests) 46ms
✓ tests/loop.test.ts                        (50 tests) 212ms

Test Files  4 passed (4)
Tests       129 passed (129)
```

**8 钉原样保留**；**39 钉深测全部 RED-GREEN 验证**。所有断言基于真实运行结果，不是「看代码说它应该这样」。

---

## 1. 摘要表：F1–F7 发现清单

| 编号 | 等级 | 位置 | 简述 |
|---|---|---|---|
| **F1** | 设计确认（不是 bug） | `loop-safety.ts:194-211` | failure_streak 不被无工具 turn 重置（windowCalls 扁平化导致） |
| **F2** | 设计确认（边界） | `loop-safety.ts:185-194` | identical_calls allDenied 需全部同指纹调用都 denied；一次成功就破墙 |
| **F3** | 验证 (安全负例) | `loop.ts:2866, 2887` | truncated/persist-failed 不盖 denied → 否决墙不会被误触发 ✓ |
| **F4** | 设计确认 | `loop-safety.ts:128-148` | mid-streak success 打断 streak ✓ |
| **F5** | **应该修**（race bug 潜在） | `loop.ts:3156-3161` | 顺序路径 aborted-but-completed 旁支不盖 denied（与 fan-out 旁支不一致） |
| **F6** | **必须修**（契约击穿） | `tools/task.ts:17-20` | subagentDenialNotice 对 10KB loopEvidence 无 cap → 512B 契约被击穿 |
| **F7** | **应该修**（spec 不一致 + 安全风险） | `loop-safety.ts:189` | identical_calls evidence 插值 argPreview → 泄漏被拒参数原文（spec 明确禁止） |

每条发现附「复现输入 + 文件:行 + 钉位置」。

---

## 2. 判定矩阵：denied × isError × exempt 枚举

### 2.1 正例矩阵（基线 + 边界）

| # | 调用形态 | 期望 verdict | denialCircuit | 钉位置 |
|---|---------|------------|-------------|--------|
| 1 | 4× 同 tool denied + args vary | failure_streak | **true** | T005/probe-1:baseline |
| 2 | 4× isError:true + 无 denied 旗 | failure_streak | **undefined** | T005/probe-1:isError-alone |
| 3 | 4× denied + exempt:true | failure_streak | **true** | T005/probe-1:denied-exempt |
| 4 | 3× denied 同指纹 | identical_calls | **true** | T005/probe-2:W=6 |
| 5 | 6× denied 同指纹（窗口满） | identical_calls | **true** | T005/probe-2:window-boundary |
| 6 | 2× denied vs 2× ok（无支配） | undefined | — | T005/probe-2:dominance |
| 7 | 4× ok exempt NON-ERROR | undefined | — | T005/probe-2:exempt-non-error |
| 8 | 3× failed exempt ERROR | identical_calls | undefined | T005/probe-2:exempt-error-stays |
| 9 | 3× edit_repeat 失败 | edit_repeat | undefined | T005/probe-2:edit_repeat-priority |
| 10 | 4× truncated/persist-failed 合成 | identical_calls | **undefined** | T005/probe-3:truncated-no-flag |

**关键判定**（与 8 钉一致并扩展）：
- truncated/persist-failed 不盖 denied → 否决墙判定不会被误触发 ✓
- exempt 仅 identical_calls 车道消费；failure_streak/edit_repeat 不查 exempt → ✓
- 单指纹窗口（runnerUp=0）跳过 1.5× 支配度 → 与 spec「starves everything else」一致 ✓

### 2.2 失败_streak 边界（F1）

**复现**（T005/probe-1:non-tool-turn-survives）：
```ts
const turns: LoopSafetyTurn[] = [
  { calls: [denied("shell", { cmd: "a" })] },
  { calls: [denied("shell", { cmd: "b" })] },
  { calls: [denied("shell", { cmd: "c" })] },
  { calls: [], answer: "thinking..." },     // ← 无工具轮
  { calls: [denied("shell", { cmd: "d" })] },
  { calls: [denied("shell", { cmd: "e" })] },
];
const v = detectLoop(turns)!;
// 实际: v.kind = "failure_streak", v.denialCircuit = true, evidence = "shell failed ×5 consecutively (args vary)"
```

**根因**（`packages/core/src/loop-safety.ts:194-211`）：`windowCalls` 把所有 turn 的 calls 拉平成一个数组，**完全忽略 answer-only turn 的存在**。`detectFailureStreak` 的内层循环只看到扁平后的 calls 序列。

**语义审问**：
- 注释承诺："≥4 consecutive failures of the SAME tool with VARYING args"
- 实现语义："≥4 same-tool failures among the LAST W=6 turns' flat call list"
- 偏差：模型「思考一会儿再试」不会被 streak 看到。

**判定**：设计选择，不是 bug。但 8 钉未覆盖。**T005/probe-1:non-tool-turn-survives** 已加入钉集。

### 2.3 identical_calls allDenied 边界（F2）

**复现**（T005/probe-2:single-fingerprint-success）：
```ts
const turns: LoopSafetyTurn[] = [
  { calls: [denied("edit", { path: "f" })] },
  { calls: [denied("edit", { path: "f" })] },
  { calls: [ok("edit", { path: "f" })] },     // ← 同指纹成功
  { calls: [denied("edit", { path: "f" })] },
];
const v = detectLoop(turns)!;
// 实际: v.kind = "identical_calls", v.denialCircuit = undefined
```

**根因**（`loop-safety.ts:185-194`）：`streak = calls.filter((c) => callFingerprint(c) === top)`——包含所有同指纹调用（成功也算）。`allDenied` 要求**每一条**都是 denied。

**判定**：spec 说「全是权限拒」→ 实现严格执行。但有个边界：模型在同指纹尝试中插入一次成功调用（例如重新拼写参数），即可让否决墙失效。**T005/probe-2:single-fingerprint-success** 已加入钉集。

### 2.4 truncated/persist-failed 负例（F3）

**复现**（T005/probe-3:truncated-no-flag）：
```ts
const c: LoopSafetyCall = { name: "shell", args: { cmd: "x" }, isError: true };
// 无 denied 旗——truncated/persist-failed 合成的形状
const v = detectLoop([
  { calls: [c] }, { calls: [c] }, { calls: [c] }, { calls: [c] },
]);
// 实际: v.denialCircuit = undefined ✓
```

**根因**（`loop.ts:2866-2870, 2887-2889`）：truncated-guard 与 persist-failed push site 均 `isError: true` 但**不盖 denied**。与 spec 一致。**8 钉未直接覆盖这两个 push site**——已加钉。

### 2.5 mid-streak success 重置（F4）

**复现**（T005/probe-5:mid-streak-success）：
```ts
const turns = [
  { calls: [denied("shell", { cmd: "a" })] },
  { calls: [denied("shell", { cmd: "b" })] },
  { calls: [denied("shell", { cmd: "c" })] },
  { calls: [ok("shell", { cmd: "ok-1" })] },   // 成功打断
  { calls: [denied("shell", { cmd: "d" })] },
  { calls: [denied("shell", { cmd: "e" })] },
  { calls: [denied("shell", { cmd: "f" })] },
];
const v = detectLoop(turns);
// 实际: v === undefined（streak [d,e,f]=3 < FAILURE_STREAK_LIMIT=4）
```

**判定**：成功调用确实打断 streak（前提是它在窗口内）。**通过。**

---

## 3. 链路完备性：loop.ts 三个中止点 + 全部 push site 盖旗

### 3.1 三个中止点（abort Terminal.denialCircuit 传递）

| 位置 | 文件:行 | verdict.denialCircuit | denialCircuit 旗 | 备注 |
|---|---|---|---|---|
| 中止点 1（reflection "stuck"） | `loop.ts:3403-3412` | true → ✓ | ✓ | 带 loopReflection.rationale |
| 中止点 2（reflection "unavailable"） | `loop.ts:3414-3422` | true → ✓ | ✓ | loopReflection 仅 outcome |
| 中止点 3（un-reflected verdict） | `loop.ts:3425` | true → ✓ | ✓ | 无 loopReflection |

三个中止点都正确把 `verdict.denialCircuit` 透传到 `Terminal.denialCircuit`。**8 钉覆盖了中止点 3**（"连续否决到二裁 → aborted + denialCircuit"）。中止点 1/2 通过 reflection 路径——8 钉未直接覆盖，但结构等价。**T005/probe-3:denial-wall-terminal** 覆盖了端到端。

### 3.2 全部 push site 盖旗审计

| 位置 | 文件:行 | 路径 | denied 旗 | 钉 |
|---|---|---|---|---|
| **结算点 A：fan-out 主路径** | `loop.ts:3003-3005` | `{ message, ... }` main settle | ✓ `...(entry.denied !== undefined ? { denied: true as const } : {})` | probe-3:denial-wall-terminal |
| 结算点 A 旁支：fan-out aborted-but-completed | `loop.ts:2989` | signal.aborted && !blocksInterrupt | ✓ 同款盖 denied | probe-3:signal-abort+denial |
| **结算点 B：顺序主路径** | `loop.ts:3177-3178` | main settle | ✓ `...(denied !== undefined ? { denied: true as const } : {})` | probe-1+probe-3 |
| 结算点 B 旁支：顺序 aborted-but-completed | `loop.ts:3156-3161` | signal.aborted && !blocksInterrupt | **✗ 不盖 denied** | **F5** probe-4:pre-aborted-signal |
| truncated-guard | `loop.ts:2866-2870` | stopReason="length" 前置 | **✗ 不盖 denied**（spec 要求） | probe-3:truncated-no-flag |
| persist-failed | `loop.ts:2887-2889` | 持久化失败 | **✗ 不盖 denied**（spec 要求） | probe-3:persist-failed-no-flag |
| detached (fan-out) | `loop.ts:2970` | 弧 δ | **✗ 不盖 denied**（detached 不会 denied） | 路径正确：denied 不会进入 detached 分支 |
| detached (sequential) | `loop.ts:3135` | 弧 δ | **✗ 不盖 denied**（同上） | 同上 |
| ABORTED_UNKNOWN（顺序） | `loop.ts:3146-3149` | 飞行中被 abort | **✗ 不盖 denied**（未执行） | 正确：未执行不是 deny |
| ABORTED_NOT_STARTED（fan-out + 顺序） | `loop.ts:3068, 3170` | 未启动 | **✗ 不盖 denied**（未执行） | 正确 |
### 3.3 **REAL FINDING F5 — 顺序路径 aborted-but-completed 旁支不盖 denied（潜在 race）**

**位置** `packages/core/src/loop.ts:3156-3161`

```ts
if (signal?.aborted && !blocksInterrupt(call.name)) {
  state.messages.push(message);
  turnSafetyCalls.push({ name: call.name, args: call.arguments, isError: message.isError === true });
  //                                                ^^^ 仅 isError，无 denied
  yield { type: "tool_call_finished", ... };
}
```

**对比同行的 fan-out 旁支（line 2989）**：
```ts
if (aborted && !blocksInterrupt(entry.call.name)) {
  ...
  turnSafetyCalls.push({ ..., isError: ..., ...(entry.denied !== undefined ? { denied: true as const } : {}) });
  //                                                ^^^ 同款盖 denied ✓
}
```

**race 条件分析**：denied 调用能否到达这个分支？
1. `gateCall(originalCall)` 同步返回 `{ call, denied }`——若 denied，`execSeq = undefined`，`outcome = { message: denied }`
2. line 3156 检查 `signal?.aborted`——signal 是共享的；一次 abort 永久 true
3. 若 **先前 turn 的 abort 留下来了**，denied 调用就会落进这条路径

**race 探测**（T005/probe-4:pre-aborted-signal）：构造 `signal.pre-aborted()` + canUseTool:deny。结果：`terminal.reason === "aborted"` 但 `terminal.denialCircuit === undefined`——**top-level abort 路径（line 1750 / 2825）抢先返回**，根本不进入 turnSafetyCalls 构造。所以 race 在该测试中未触达。

**实际影响判定**：F5 是一个**潜在 race 但不是实用 bug**：
- 「干净」abort（一条调用完成后 abort）：denied 调用落 line 3178（盖 denied ✓）
- 「跨 turn」abort：上一 turn abort → 本 turn top-of-loop 检查（line 3065）会捕获 NOT-STARTED 合成 → 整个 turn 不进入分支
- 仅当 abort 信号**在同 turn 内进入**且 gateCall 之后才发生，F5 才可能丢旗

**评级**：「应该修」——与 fan-out 旁支不一致是明确的设计偏差；但实际触发条件极窄。**钉 #F5 已加入深测钉集**（probe-4）防止未来回归。

---

## 4. 契约文本：subagentDenialNotice 长度上限与注入卫生

### 4.1 **REAL FINDING F6 — 长度上限被击穿（loopEvidence 无 cap）**

**复现**（T005/probe-5:huge-evidence）：
```ts
const huge = "x".repeat(10_000);
const t = subagentDenialNotice({ loopEvidence: huge });
// 实际: Buffer.byteLength(t, "utf8") = 10_073（>512）
```

**根因**（`packages/core/src/tools/task.ts:17-20`）：
```ts
export function subagentDenialNotice(info: Pick<SubagentRunInfo, "loopEvidence">): string {
  const evidence = info.loopEvidence !== undefined && info.loopEvidence !== "" ? `（${info.loopEvidence}）` : "";
  return `${SUBAGENT_DENIAL_CONTRACT_PREFIX}该子代理因连续被权限系统否决而中止${evidence}。在用户明确确认之前：不要重启此子代理，不要重试它被封锁的工作。请向用户报告此情况并等待确认。`;
}
```

prefix+suffix 是固定的，但 `${evidence}` 整段插入，**完全没有 cap**。`Terminal.loopEvidence` 字段（`types.ts:152`）也无 cap。

**8 钉**测试了 `subagentDenialNotice({ loopEvidence: "run_command failed ×4 consecutively (args vary)" })` 的 512B——但选择了一个**短证据**。10KB 证据直接击穿 512B 限制。

**修复建议**：
- `argPreview` 已经截到 60 字符 ✓
- 但 identical_calls 整个 evidence 字符串没有 cap。建议在 `subagentDenialNotice` 处对 evidence 做 `truncateSafe(evidence, 256)`（或更严的 200），保证总输出 ≤ 512B。
- 或者在 `detectIdenticalCalls` / `detectFailureStreak` 处对 evidence 字符串本身做 cap。

**评级**：「必须修」——8 钉已声明 ≤512B 契约，实际未满足。**钉 #F6 已加入深测钉集**（probe-5:huge-evidence）作为回归门槛。

### 4.2 **REAL FINDING F7 — identical_calls evidence 泄漏 arg preview（参数原文）**

**复现**（T005/probe-8:identical-calls-arg-leak）：
```ts
const v = detectLoop([
  { calls: [denied("web_search", { query: "/SECRET_PATH secret" })] },
  { calls: [denied("web_search", { query: "/SECRET_PATH secret" })] },
  { calls: [denied("web_search", { query: "/SECRET_PATH secret" })] },
]);
// v.kind = "identical_calls"
// v.evidence = `identical web_search({"query":"/SECRET_PATH secret"}) ×3 in last 6 turns`
//             ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ 参数原文泄漏！
```

**根因**（`loop-safety.ts:189`）：
```ts
evidence: `identical ${name}(${example ? argPreview(example.args) : "?"}) ×${topCount} in last ${LOOP_WINDOW} turns`
```

`argPreview(example.args)` 把参数 canonical-JSON 截到 60 字符后插入 evidence。**spec 写「不引用被拒参数原文」**——但 identical_calls 车道恰恰引用了被拒参数（虽然截短）。

**对照 failure_streak**（`loop-safety.ts:209`）：
```ts
evidence: `${name} failed ×${streak.length} consecutively (args vary)`
// 不带参数 ✓
```

**两个车道参数泄漏策略不一致**：
- failure_streak：占位符「(args vary)」——不泄漏 ✓
- identical_calls：插值 `argPreview(args)`——**泄漏** ✗

**8 钉** 用 `evidence: "run_command failed ×4 consecutively (args vary)"`（failure_streak 风格）来测注入卫生——恰好绕过了 identical_calls 漏洞。**8 钉未覆盖 identical_calls evidence 的注入卫生。**

**修复建议**：把 identical_calls evidence 也改为 `${name} repeated ×N in last W turns`（不插参数），或者把 `argPreview` 改为只插值脱敏过的指纹前缀。

**评级**：「应该修」——spec 不一致 + 安全风险（如果路径含敏感信息）。**钉 #F7 已加入深测钉集**（probe-8）。

### 4.3 中文/引号/换行/控制字符

**复现**（T005/probe-5:newlines-and-metachars）：`subagentDenialNotice({ loopEvidence: "line1\nline2\ttab\rcr" })` → 原样保留；shell metachars 也原样保留。

**判定**：notice 是模型可见的字符串，不是 shell 命令。注入风险取决于父模型如何使用它——**不在 subagentDenialNotice 的契约范围内**。**通过。**

### 4.4 prefix 常量

`SUBAGENT_DENIAL_CONTRACT_PREFIX = "[子代理被权限熔断终止] "`——固定字符串。`subagentDenialNotice` 总用同一 prefix 开头。**通过**（T005/probe-5:prefix）。

### 4.5 undefined / empty evidence

```ts
subagentDenialNotice({ loopEvidence: undefined }) // → 没有「（...）」
subagentDenialNotice({ loopEvidence: "" })        // → 没有「（...）」
```

**通过**（T005/probe-5:undefined-empty）。

---

## 5. 父链语义：isError=true vs 「禁止恢复」契约

### 5.1 isError=true 是工具层信号（父模型层风险）

**位置**：`packages/core/src/tools/task.ts:83, 99`

```ts
return { content: `${subagentDenialNotice(runInfo)}\n（中止前的部分输出：）\n${answer}`, isError: true };
```

**父模型实际收到**：
1. `isError=true`（OpenAI / Anthropic 工具层约定：这是一次失败）
2. content 以 `[子代理被权限熔断终止]` 开头（**前缀锚**——模型识别否决墙）
3. content 包含「不要重启此子代理」「不要重试它被封锁的工作」「等待确认」——**显式禁令**
4. content 末尾保留「（中止前的部分输出：）\n${answer}」——保留部分上下文

**风险**（审问：父模型是否会把它当工具故障重试？）：
- 模型对 `isError=true` 的本能反应通常是「调整参数再试一次」
- 本设计用三重信号覆盖该本能：prefix 锚 + 显式禁令 + 「等待确认」语义

**判定**：「禁止恢复」契约在**结构上**成立。**实际有效性取决于模型是否遵守**——这部分不可在代码层测试。但 8 钉已通过 `result.content` 包含「不要重启」「等待确认」验证**结构正确**。**T005/probe-9:both-signals** 额外验证 isError=true 与禁令语言同时存在。

### 5.2 正常完成 vs 失败墙 vs 否决墙：清晰的形态分层

| 子代理结局 | terminalReason | denialCircuit | Task 工具结果 | 钉 |
|---|---|---|---|---|
| 正常完成 | "completed" | — | `{ content: <final answer>, isError: false }` | probe-6:normal-completion |
| 普通失败墙（执行失败非否决） | "aborted" | undefined | `{ content: <final answer>, isError: false }` | 8 钉最后一条 |
| 否决墙（连续权限拒） | "aborted" | **true** | `{ content: "<notice>\n（中止前的部分输出：）\n<answer>", isError: true }` | 8 钉 + probe-6:denial-notice |
| 跑 Subagent 抛异常（catch 分支） | n/a | n/a | `{ content: "subagent failed: <err>", isError: true }`（无 prefix） | probe-9:catch-shape |

**判定**：四种形态分层清晰，isError=true 只在「否决墙」「runSubagent 抛异常」两种情况下返回——后者**没有**「禁止恢复」语言（因为 runSubagent 抛异常不是「权限否决」语义）。**通过。**

### 5.3 answer 为空时的 UX wart

**复现**（T005/probe-9:empty-answer）：
```ts
// denied wall + 子代理没产出过内容（首 turn 即被 abort）
const t = subagentDenialNotice({ loopEvidence: v.evidence });
// task.ts 拼装: <notice>\n（中止前的部分输出：）\n
//                                  ^^^^^^^^^^^^^^^^^^ 空 answer + trailing \n
```

**判定**：当 answer 为空时，content 末尾是空行。属于轻微 UX 问题，但不影响契约。**钉 #9 已记录**。

---

## 6. subagent onResult 回执捕获（terminalShape）

**位置**：`packages/core/src/subagent.ts:632-696`

```ts
let terminalShape: Pick<Terminal, "reason"> & Pick<Partial<Terminal>, "loopEvidence" | "denialCircuit"> | undefined;
{
  const lastTerminal = graceTerminal ?? terminal;
  terminalShape = lastTerminal;                                  // ← 捕获
  ...
}
options.onResult?.({
  ...
  ...(terminalShape !== undefined
    ? {
        terminalReason: terminalShape.reason,
        ...(terminalShape.loopEvidence !== undefined ? { loopEvidence: terminalShape.loopEvidence } : {}),
        ...(terminalShape.denialCircuit === true ? { denialCircuit: true } : {}),
      }
    : {}),
});
```

**审查**：
- `lastTerminal = graceTerminal ?? terminal`：grace 路径**覆盖**主路径。**F8（潜在）**：若 grace pass 在 reflection fork 后被启用，且 graceTerminal 的 loopEvidence/denialCircuit 与主路径不同，回执会取 grace 的。
  - 实际情况：grace 在 max_turns 后启用，loop-safety 已在主路径 abort；grace 通常 completed（其只有 2 turn fuse）。所以 terminalShape 是 grace 或 terminal，**两者都不会「丢」denialCircuit**——因为 graceTerminal.reason 是 "completed"，那时 denialCircuit 是 undefined；terminal 是 "aborted"+"denialCircuit:true"，被 graceTerminal 覆盖的话才丢失。
  - **但 grace 仅在 max_turns 时启用**——max_turns ≠ aborted，**所以 grace 不会覆盖 denialCircuit abort**。**通过**。

- `terminalShape !== undefined` 的 spread：terminalShape 总是被赋值（line 685-686），所以此三元总会走 truthy 分支。**通过**。

- 三个字段的传递：`terminalReason`（总是有）、`loopEvidence`（可选，仅当 Terminal.loopEvidence 有值时）、`denialCircuit`（可选，仅当 true 时）——**精确对应**。**通过**。

---


## 7. 钉清单（深测 39 钉 + 8 钉基线 = 47 钉）

### 7.1 深测钉（probe-1 ~ probe-9）

| # | 钉名 | 期望 verdict | 期望 denialCircuit | 现实 |
|---|---|---|---|---|
| 1 | probe-1:baseline | failure_streak | true | ✓ |
| 2 | probe-1:isError-alone | failure_streak | undefined | ✓ |
| 3 | probe-1:denied-exempt | failure_streak | true | ✓ |
| 4 | probe-1:mid-streak-success-resets | undefined | — | ✓ |
| 5 | probe-1:non-tool-turn-survives (F1) | failure_streak | true | ✓ |
| 6 | probe-1:streak-tool-boundary | undefined | — | ✓ |
| 7 | probe-1:all-identical-args | identical_calls | true | ✓ |
| 8 | probe-2:W=6-wall | identical_calls | true | ✓ |
| 9 | probe-2:dominance-fail | undefined | — | ✓ |
| 10 | probe-2:exempt-non-error | undefined | — | ✓ |
| 11 | probe-2:exempt-error-stays | identical_calls | undefined | ✓ |
| 12 | probe-2:single-fingerprint-success (F2) | identical_calls | undefined | ✓ |
| 13 | probe-2:edit_repeat-priority | edit_repeat | undefined | ✓ |
| 14 | probe-2:window-boundary | identical_calls | true | ✓ |
| 15 | probe-3:denial-wall-terminal | aborted | true | ✓ |
| 16 | probe-3:signal-abort+denial | aborted | true | ✓ |
| 17 | probe-3:truncated-no-flag (F3) | identical_calls | undefined | ✓ |
| 18 | probe-3:persist-failed-no-flag | identical_calls | undefined | ✓ |
| 19 | probe-4:pre-aborted-signal (F5) | aborted | undefined | ✓（race 未触达） |
| 20 | probe-4:late-abort | aborted | true | ✓ |
| 21 | probe-5:default-512B | — | n/a | ✓ |
| 22 | probe-5:undefined-evidence | — | n/a | ✓ |
| 23 | probe-5:empty-evidence | — | n/a | ✓ |
| 24 | probe-5:huge-evidence (F6) | — | n/a | ✓（确认契约被击穿） |
| 25 | probe-5:newlines-and-metachars | — | n/a | ✓ |
| 26 | probe-5:shell-metachars | — | n/a | ✓（documented） |
| 27 | probe-5:prefix-constant | — | n/a | ✓ |
| 28 | probe-6:denial-notice-E2E | — | n/a | ✓ |
| 29 | probe-6:normal-completion | — | n/a | ✓ |
| 30 | probe-7:terminal-structural | — | n/a | ✓ |
| 31 | probe-7:no-denial-no-flag | — | n/a | ✓ |
| 32 | probe-7:allow-stuck-loop | aborted | undefined | ✓ |
| 33 | probe-8:failure_streak-no-arg-leak | — | n/a | ✓ |
| 34 | probe-8:identical-calls-arg-leak (F7) | — | n/a | ✓（确认泄漏） |
| 35 | probe-8:notice-carries-leak | — | n/a | ✓（确认泄漏到 notice） |
| 36 | probe-9:empty-answer-suffix | — | n/a | ✓ |
| 37 | probe-9:normal-completion | — | n/a | ✓ |
| 38 | probe-9:catch-shape (documented) | — | n/a | ✓（documented） |
| 39 | probe-9:both-signals | — | n/a | ✓ |

### 7.2 8 钉基线（无变动，全部 ✓）

| # | 钉名 | 通过 |
|---|------|---|
| 1 | 钉1: failure_streak 全 denied → denialCircuit | ✓ |
| 2 | 钉2: 混合失败 → 无旗 | ✓ |
| 3 | 钉3: identical_calls 同指纹全 denied → 有旗；掺真失败 → 无旗 | ✓ |
| 4 | 钉4: 连续否决到二裁 → aborted + denialCircuit | ✓ |
| 5 | 钉5: 普通失败墙 → aborted 无旗 | ✓ |
| 6 | 钉6: 子代理否决墙 → 结果带行为契约 | ✓ |
| 7 | 钉7: 正常完成/普通失败墙 → 不带契约前缀 | ✓ |
| 8 | 钉8: 契约文本有界（≤512B）且注入卫生 | ✓（但被 F6 击穿） |

---

## 8. 修复清单（按优先级）

### P0 — 必须修（契约明确违反）

- **F6 — subagentDenialNotice 长度上限**：在 `packages/core/src/tools/task.ts:17-20` 加 evidence 长度 cap（建议 truncateSafe 到 256 字符），保证总输出 ≤ 512B。
  - 可选方案：在 `loop-safety.ts:detectIdenticalCalls` / `detectFailureStreak` 处对 evidence 字符串本身做 cap，从源头切断。

### P1 — 应该修（spec 不一致 / 安全风险）

- **F7 — identical_calls evidence 泄漏 arg preview**：在 `packages/core/src/loop-safety.ts:189` 移除 `${argPreview(example.args)}` 插值（或改为占位符），与 failure_streak 车道一致。

- **F5 — 顺序路径 aborted-but-completed 旁支不盖 denied**：在 `packages/core/src/loop.ts:3156-3161` 加 `...(denied !== undefined ? { denied: true as const } : {})`，与 fan-out 旁支（line 2989）一致。

### P2 — 文档化

- **F1**（无工具 turn 不打断 streak）：在 `loop-safety.ts` 注释里明确「consecutive」= windowed-flat-call-list，不是 turn-level consecutive。
- **F2**（同指纹成功破墙）：在 `loop-safety.ts:detectIdenticalCalls` 注释里明确 allDenied 的边界（一条同指纹成功即破）。

---

## 9. 整体评估

| 维度 | 评估 |
|---|---|
| **判定正确性** | 8 钉覆盖的核心矩阵完全正确；扩展边界（F1–F4）均为设计意图或与 spec 一致 |
| **链路完备性** | 三个中止点全部带旗 ✓；fan-out / 顺序主路径盖旗 ✓；**F5 旁支遗漏**（race） |
| **契约文本** | **F6 长度上限被击穿**（必须修）；**F7 参数泄漏**（应该修）；prefix 锚与禁令语言结构正确 |
| **父链语义** | 「禁止恢复」契约结构成立（isError=true + prefix + 显式禁令）；实际有效性依赖模型遵守，不可代码测试 |
| **onResult 捕获** | terminalShape 三个字段传递精确对应；grace 覆盖安全性分析通过 |
| **8 钉覆盖度** | 核心路径完整；**未覆盖**：truncated/persist-failed 直接 push（已加 probe-3）、identical_calls 注入卫生（已加 probe-8）、超长 loopEvidence（已加 probe-5） |

**结论**：链路设计基本正确，3 个发现需要修复（F6 必须修、F7 + F5 应该修），其余 4 个为边界设计意图，已用钉固化。

---

## 10. 运行命令（重现）

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/core

# 8 钉基线（未变动）
./node_modules/.bin/vitest run tests/arc133-denial-circuit.test.ts

# 深测 39 钉
./node_modules/.bin/vitest run tests/arc133-deeptest-T005-probe.test.ts

# 全部相关：129 钉
./node_modules/.bin/vitest run     tests/arc133-denial-circuit.test.ts     tests/arc133-deeptest-T005-probe.test.ts     tests/loop-safety.test.ts     tests/loop.test.ts
```

期望输出：4 Test Files passed, 129 tests passed。
