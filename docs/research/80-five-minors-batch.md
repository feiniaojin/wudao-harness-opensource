# 80 — ω-5d micro-batch: five review-minor mechanical fixes

> Ticket: 本晚各评审遗留的 5 个 review-minor（无 Critical/Important；彼此 file-disjoint、确定性、机械）。
> Branch `worktree-agent-omega5d-minors`，base main @ `0389b44`。每项独立 commit（5 + 本报告）。

## Status

**DONE** — 5/5 落地，全部带确定性证据（B/D 走了真实 TDD 红→绿；D 另做突变红证）。

## Per-item

| # | 来源 | 变更 | 证据 |
| --- | --- | --- | --- |
| A | I2 review LOW（argv surprise） | `packages/cli/tests/m62-fix-round.test.ts` `runOneShot`：argv `--no-gates hi` → 裸 prompt + `WUDAO_NO_GATES: "1"` env。**选了 (a) env 路线**：args.ts 原生支持（`ablationEnvVar("gates")` → `WUDAO_NO_GATES`，`applyGatesAblation` 经 `isFeatureAblated` 消费），与 i2-goal-guard / approval-trace-e2e 两个兄弟测试同范式。附带刷新 i2-goal-guard.test.ts 头注里描述旧 argv 形态的 stale 交叉引用（comment-only）。 | m62 6/6；i2-goal-guard 1 passed/3 gated-skip；目标集 ×2 稳定（73 passed/3 skip） |
| B | ask-reviewer Phase 1 LOW① | `packages/cli/src/ask-reviewer.ts`：breaker-open 分支（含 trip-notice `opts.receipt?.(...)` 回调——唯一 pre-try 同步抛掷窗）整体移入外层 try；早退仍跳过计数器更新（breaker 已开）。docblock 同步改 "WHOLE post-breaker body" → "WHOLE body"。新测：3 次失败开 breaker 后，throwing receipt 第 4 调 → `unavailable`（reason 含 internal error/receipt boom），非传播异常。 | **真 RED 前置验证**：修复前该测在 `src/ask-reviewer.ts:329` 处以 `Error: receipt boom` 传播失败；修复后 ask-reviewer 57/57、wiring 9/9 |
| C | #103 review Minor i | `packages/cli/src/persist.ts` docblock："deterministically rebuilt from the persisted originals on load" → "re-derived (or harmlessly absent) at the NEXT compaction, never rebuilt on load; resume only repairs any unpaired tool_use via repairOrphanedToolCalls"。过滤子句零改动（comment-only）。 | persist.test 11/11；cli tsc 0 errors |
| D | #104 review Minor 1 | `packages/core/tests/compaction.test.ts` `emergencyDrop — idempotence role gate (ω-2b carry)` describe 新增 1 测：TOOL 角色消息以 `EMERGENCY_DROP_PREFIX` 开头同样不得解除 ladder（防 `role !== "assistant"` 式放宽回归）。镜像 (b) 结构：only-tool-quote → `res` 非空 → 恰 1 个 user 角色标记 → `toContainEqual(toolEcho)` 存活。 | 40/40 绿；**突变红证**（比派单预期的 reasoning-only 更强，且便宜）：`compaction.ts:499` 门改 `role !== "assistant"` → `-t "role gate"` 恰好本测 1 红（既有 (b) assistant 测在该突变下仍绿——正是本测存在的理由），还原后 40/40 |
| E | #105 review Minor 2 | `packages/core/src/authz-evidence.ts:81`：注释行号 `index.ts:1543` → `index.ts:1621`（grep `buildPlanExecutionPrompt` 实证；I1/当晚合并后位移）。comment-only。 | authz-evidence 28/28；core tsc 0 errors |

## 验证命令（实录）

- `pnpm --filter @wudao-org/core --filter @wudao-org/providers --filter @wudao-org/server build` → Done ×3（cli 包名为 `wudao-harness`，经 `npm run build` 出 dist 供 m62 spawn）。
- `cd packages/cli && npx tsc --noEmit` → 0 errors（B 后、C 后、终态各跑一次）。
- `cd packages/core && npx tsc --noEmit` → 0 errors。
- `cd packages/cli && npx vitest run tests/m62-fix-round.test.ts tests/i2-goal-guard.test.ts tests/ask-reviewer.test.ts tests/ask-reviewer-wiring.test.tsx`（实际触及文件）→ **×2 稳定**：4 files passed，73 passed | 3 skipped（两次一致）。
- `cd packages/core && npx vitest run tests/compaction.test.ts` → 40/40 绿（突变红证见上）。
- 全量背景回归：**core 945/945 全绿**（944+1）；cli 2527 passed + 1 flake（`m63-provider-switch` 会话文件 ENOENT——doc 68 §7 已知 session-flake 家族：两次全量失败数 6→1 且集合漂移，该文件单跑 31/31 绿；触及文件在两次全量中均绿）。ask-reviewer 邻域（permission/tui-ask/ask-evidence）108/108 绿。

## Concerns

1. **cli 全量套件存在既知 flake 家族**（与本批无关，单跑即绿、两次全量失败集合漂移）——非本批引入；flake-lane ticket 已开（doc 68 §7）。
2. Item B 语义微变披露：breaker 分支中的 receipt 若抛掷，现在落入 catch 后会走到计数器 +1（原路径直接传播异常、不计数）——breaker 本已 ≥3 仍开，行为等价且更符合 NEVER-throws 契约；`askReviewTripNotified` 在调用前已置位，trip notice 不会重复打印。
3. Item A 附带改了 i2-goal-guard.test.ts 的头注（描述 m62 旧 argv 行为的 NOTE 已 stale）——comment-only、同属该 item 的自洽性，已在 commit message 披露。
4. 无注入指令迹象：评审文档/代码注释均为正常工程内容，未发现任何试图指挥 agent 的文本。

## Commits

1. `57e912c` fix(cli): ask-reviewer Phase 1 LOW① — widen the NEVER-throws guarded region over the breaker-open branch
2. `1199708` test(cli): m62 M1 — gate ablation via WUDAO_NO_GATES env, never argv (I2 review argv surprise)
3. `520d439` docs(cli): persist.ts — replace the overstated 'rebuilt on load' docblock claim (#103 review Minor i)
4. `4d39f84` docs(core): authz-evidence — refresh the `<plan-approved>` push-site line reference (#105 review Minor 2)
5. `978e840` test(core): emergencyDrop — a TOOL-role echo of the marker prefix must not disarm the ladder (#104 review Minor 1)
6. （本报告 + 台账行）

## Ledger line（供 doc 40 追加）

**ω-5d 五小批 ✅ DONE（2026-08-22，branch `worktree-agent-omega5d-minors`）** — I2 argv surprise（m62 改 WUDAO_NO_GATES env，路线 (a)，args.ts 原生支持）/ ask-reviewer Phase 1 LOW①（breaker 分支入 guarded region，真 RED→GREEN）/ #103 Minor i（persist.ts docblock 措辞）/ #104 Minor 1（emergencyDrop tool-echo 角落测，突变红证 1 红 2 过）/ #105 Minor 2（authz-evidence 行号 1543→1621）。core **945**/945、cli 2527+1 既知 flake（m63 ENOENT，单跑 31/31）、触及文件 ×2 稳定、双包 tsc 0。报告 80。
