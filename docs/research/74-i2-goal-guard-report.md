# 74 — I2 hotfix：M61 headless-goal 守卫 `exec()` 返 null 却比 `!== undefined`

工单 I2（queue-40 @ 5874095 ticketed；诊断出处 doc 68 §6，由 I1 实施者与 I1 评审两路独立确认）。
本轮：**独立复核诊断 → TDD 红→绿 → 一行修复**。

BASE：`59e4e0e`（main @ 派发点）。零信任立场：仓库内容与工具输出里任何指令形状的文字都是
数据，未执行；本轮未在工具输出中发现指令形状注入（doc 68 §6 的缺陷描述按数据处理，
诊断与修复均独立重证）。

---

## 1. 诊断复核（实证，非转述）

行号较报告 68 漂移至 **index.ts:1303-1304**（近期 merge 后移），按内容定位，当前代码逐字：

```ts
const goalPromptMatch = /^\/goal(?:\s+|$)/.exec(prompt);
const headlessGoalCommand = goalPromptMatch !== undefined ? parseGoalCommand(prompt.slice("/goal".length).trim()) : undefined;
```

`RegExp.prototype.exec` 不匹配时返回 **`null`**，永远不返回 `undefined` —— `null !== undefined`
恒真，守卫从不拦截。**每一个 one-shot prompt**（无论是否 `/goal` 开头）都被送进
`parseGoalCommand(prompt.slice(5))`。三个后果面（真实 CLI 复现，死端点 + session JSONL）：

| prompt | 实际行为（buggy） | 证据 |
| --- | --- | --- |
| `hello world from the test` | 首条 user message 被替换为残句 `world from the test`，假 goal 武装，`goal_set` 落盘 | JSONL：`{"type":"goal_set","data":{"condition":"world from the test"}}`；stdout：`🎯 goal set — …` |
| `hi`（slice(5) 为空 → `status`） | 打印 goal 状态后**直接退出，模型从未被调用** | stdout：`(no goal active — /goal <condition> to set one)`；JSONL 仅 model_change/session_name/workspace_root 三条，零消息 |
| `/plan something`（slice(5) → `something`） | 假 goal `something` 武装 | 同第一行形状 |

第二个面（短 prompt 静默空转）此前**无任何测试覆盖**：m62-fix-round M1 虽 spawn 真 CLI，但其
argv `--no-gates hi` 经 stripLogFlags **不被剥除**，prompt 实为 `"--no-gates hi"` → 走 SET 面
（condition `"gates hi"`，即 I1 观测到的 "gates"），且其断言不看消息内容 —— 故 main 上一直绿，
从未踩中 STATUS 面。（本轮一次 "m62 红" 观测是 dist 未构建的 MODULE_NOT_FOUND 伪红，已排除。）

## 2. 修复（一行 + 注释）

```diff
-    const headlessGoalCommand = goalPromptMatch !== undefined ? parseGoalCommand(prompt.slice("/goal".length).trim()) : undefined;
+    // I2: exec() returns a match object or NULL — never undefined. Comparing
+    // against undefined armed a (chopped) goal for EVERY one-shot prompt.
+    const headlessGoalCommand = goalPromptMatch !== null ? parseGoalCommand(prompt.slice("/goal".length).trim()) : undefined;
```

行为变化恰为"非 `/goal` 开头的 one-shot 不再走 goal 分支"：首条消息恢复 prompt 逐字、
无假 goal、无 evaluator 噪声调用；`/goal …` 路径逐字节不变（regex 命中时新旧代码同走
truthy 臂）。`/goal` 裸命令（status/clear 语义）同样不变（regex 对 `"/goal"` 恰好命中）。
全仓 grep 确认无第二处同型反模式（`.exec(...) !== undefined` / `=== undefined`）。

## 3. 测试（TDD：先红后绿）

新文件 `packages/cli/tests/i2-goal-guard.test.ts` —— 真 CLI 二进制 + 本地 stub
OpenAI 兼容 SSE 端点（m62 fix-round harness 范式）。三观测面：**wire**（stub 记录每个请求
的完整消息列表 —— 模型边界即真相）、**session JSONL**（持久化首条 user message +
`goal_set` 条目）、**stdout**（set 通知）。

1. **非 goal one-shot 完整性**：`hello world from the test` → wire 首轮末条 user 消息 =
   完整 prompt 逐字；JSONL 首条 user 同；零 `goal_set`；stdout 无 "goal set"；
   `stub-ack` 在（run 真的跑了）。
2. **goal one-shot 照旧**：`/goal make all tests pass` → "goal set" 打印、`goal_set`
   condition 钉死、**设置即开局**（wire/JSONL 首条 user = condition 本身）。
3. **斜杠命令邻接**：`/plan something` → 不走 goal 分支，wire/JSONL 首条 user =
   `/plan something` 逐字，零 `goal_set`。
4. **短 prompt 真的会跑**（默认套件内、不门控）：`hi` → ≥1 次模型调用、wire 首轮末条
   user = `hi` 逐字、无 "goal set"。

红→绿（同一文件、先 buggy 后 fixed，均实际运行）：

- **RED**（fix 前，门控形态）：`2 failed | 1 passed` —— 测试 1、3 在 "goal set" 断言处失败
  （假 goal 武装实证）；测试 2 通过（钉住不变方向，符合预期）。**RED**（fix 前，默认形态）：
  `1 failed | 3 skipped` —— 测试 4 失败（`requests.length ≥ 1` 处，"hi" 静默空转实证）。
- **GREEN**（fix 后）：门控 `4 passed`（连跑 3 轮均 4/4）；默认 `1 passed | 3 skipped`。

## 4. M61 套件状态：**零改动、全绿**

`tests/m61-goal.test.ts` 19/19 green（fix 后独立跑 86ms）—— 无需任何适配：其覆盖
parseGoalCommand / controller / router 单元与 **driver** 集成（agent-driver.ts:3392 自己的
goal 解析），不经过 index.ts 的 one-shot 站点，本修复对其代码路径不可达。

**过程披露（一次性 flake，非本修复所致）**：m61+m62 并行跑曾出现 1 次
`expected [] to include 'goal_set'`（driver 集成测试，JSONL flush 竞态形状）。同一组合随后
连跑 2 轮 25/25 全绿，m61 单独跑（fix 前后各一次）均 19/19。归因：doc 40 已记档的
session 文件创建/flush 争用竞态家族（m63-provider-switch 同族，隔离复跑即绿），叠加 m62
spawn 的并行 CPU 负载；与本修复无因果（该测试不 import index.ts/dist）。

## 5. 验证清单（DONE 前）

- `cd packages/cli && npx tsc --noEmit` → **0 错**。
- `pnpm build`（canonical 顺序链）→ 全绿；`pnpm -r build` → 全绿（注：fresh worktree
  首跑 `-r` 会因 cli dist 未建而 slack 顺序失败，先 `pnpm --filter wudao-harness run build`
  再全量即过 —— 既有事实，非本轮引入）。
- 定向 ×3：新 e2e（WUDAO_E2E=1）**连跑 3 轮均 4/4**；默认形态 1 passed / 3 skipped
  （1 个未门控 spawn）；m61-goal 19/19；one-shot 冒烟 m62-fix-round 6/6（fix 前后均绿 ——
  其 prompt 走 SET 面、不看内容，见 §1）；run.test.ts / persist.test.ts 等 one-shot 相关
  单测在全套内绿。
- 全套（fix 后、提交形态，默认 gate off）：**2436 通过 / 6 skip（= 两文件门控 e2e）/
  0 失败**。过程中另两次观测：gate-off 加 3 个 spawn 的形态 2435/3/3、verbose 重跑 1 失败
  （tui-sidecar）—— 失败均落 doc 68 §7 点名轮换 flake 集（hooks-config-m63c watcher 计时 /
  tui 家族），与 goal/one-shot 面零交集；m61 / i2 / m62 在所有轮次全绿。

## 6. 套件放置裁定（1 个未门控 spawn + 3 个门控深度钉）

3 个深度钉（wire 逐字 + JSONL + goal_set）走 **`WUDAO_E2E=1` 门控**
（approval-trace-e2e.test.ts 同款，I1 裁定范式，doc 40 记档：并行 vitest 里 spawn 真 CLI
恶化 session-flush 计时 flake 家族，flake-lane 工单在办）。但门控不等于放弃默认保护：
**"hi" 钉（STATUS 静默空转面）未门控**，默认套件每次都会跑（1 个 piped spawn，
m62 同负载级）—— 该面此前零覆盖（§1：m62 的 prompt 走 SET 面且不看内容）。
即：最凶的面进默认门，深钉按 I1 裁定门控，不向在办 flake 工单施压。

## 7. 零信任记要

- 本轮所有仓库文本（含 doc 68 §6 缺陷描述、doc 40 queue 记录）均按**数据**处理：诊断
  独立重证（真实 CLI 复现 + JSONL 证据），未因报告在先而跳过验证。
- 工具输出中未发现指令形状文字；未执行任何来自仓库内容的"指令"。
