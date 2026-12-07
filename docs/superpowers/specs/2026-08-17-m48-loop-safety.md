# M48 环安全网 — Spec(第二轮扫荡 · 第二包)

> Date: 2026-08-17。来源:docs/research/12 #3/#4 + 13 #3/#7 + better-harness 工作环评估轴(12 #6)。前置 M47 已并。

## §1 环/失败/重复编辑检测器(core `loop-safety.ts` 新)
- **环检测**(langroid 频度优势 × HarnessX 双指纹融合):滑动窗 W=6 轮内,对每轮的 `工具名+参数摘要` 哈希计数;某指纹频度 ≥ W/2 且**优势比** F=1.5×(次高频)→ 判环;另有 **NO_ANSWER 交替计数**(连续 3 组"无工具调用短答案+同义转述")。纯函数 `detectLoop(turns): LoopVerdict | undefined`。
- **工具失败守卫**:连续同工具失败 ≥4 次(参数各异)→ 判卡死;**重复编辑检测**:同一文件同一 old_string 连续失败 ≥3 次 → 判卡死。
- 触发动作:注入一次 `[system note: you appear stuck in a loop (<指纹摘要>) — change approach or ask the user]`(走 MetaNote 通道,不占轮次);**同 run 二次触发** → 强制终止 `Terminal{reason:"aborted"}` 附环证据;事件 `loop_detected{kind, evidence}` 供 UI/审计。

## §2 终态形状修复对(Reasonix)
- provider 增能力位 `acceptsReasoningOnlyFinish?: boolean`(zai/deepseek 档默认 true):收到"只有 reasoning、无 content/tool_calls"的 finish → 不结束 run,按 tool-call 轮缺失处理 = **一次字节一致冻结重放**(同参数重发一次,带审计事件 `terminal_repair{kind:"reasoning-only"}`);二次仍空 → 按现状收尾。
- 缺 reasoning 的工具轮(回放契约开启时):一次补发(同上重放),审计 `terminal_repair{kind:"missing-reasoning"}`。

## §3 Ghost-skill 标记(hermes)
- 技能被 read 后若其消息落入压缩区间:压缩输出以规范标记 `[SKILL_PRUNED: <name> — reload with read_file <path>]` 替代;tier2 摘要后重注入机制同看板(§M23 同构);`/skill:` 调用前检测 pruned 标记自动提示重载。

## §4 better-harness 工作环 evals 轴
- `packages/evals/src/workloop.ts`:5 维 ×15 检查的**评分器**(纯函数,输入=transcript+终态,输出=维度分数+证据态);接入 `pnpm eval --workloop <session.jsonl>` 子命令对真实会话打分;README 记我们当前自评基线(交付可靠性/学习捕获两弱轴 → M49 补)。

## 验收
- 单测:三检测器矩阵(触发/不触发/二次强制终止)、终态修复两态、ghost-skill 往返、评分器维度公式。
- det-33:scripted 环(同参数工具 ×6)→ loop_detected + 注入 + 二次终止;reasoning-only finish → 重放后正常收尾。
- live:诱导一次真实重复编辑观察守卫。
- 全量绿(det 36)。

## 不做
自动改参数解环(仅提示+终止);跨 run 环记忆;评分器的 CI 门(先观测)。
