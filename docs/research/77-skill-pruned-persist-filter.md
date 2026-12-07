# 77 — ω-2b carry #1: SKILL_PRUNED marker persist filter

> Ticket: ω-2b 评审员实证记档（doc 40）——persist 过滤器漏 `[SKILL_PRUNED:` 标记族，与 R1 已修的 CLEARED_MARKER + EMERGENCY_DROP_PREFIX 同族。
> Provenance: 实施者代理 429 中死于 TDD 红测写完、修复未写（worktree 仅留 tests 草稿）；控制器收养补完（persist.ts 两处 + 验证 + 报告）。scoped review 等 API 配额恢复后补。

## 1. 缺陷

`packages/cli/src/persist.ts` 的 `selectMessagesToPersist` 排除了 4 种运行时再衍生标记（identity / SUMMARY_MARKER / COMPACTION_STUB_PREFIX+CLEARED_MARKER / EMERGENCY_DROP_PREFIX），但漏了第 5 种 `SKILL_PRUNED_PREFIX`（core/compaction.ts:70）。SKILL_PRUNED 标记有两种形状：

- **tool 形**（microcompact 衍生，compaction.ts:404）：content 为 `[SKILL_PRUNED: name — reload with read_file path]`。落盘会在保留的原件旁重复 toolCallId → resume 重建含重复 tool id 的历史（provider 400），且 reload 指针烤进标记浪费（标记只是确定性再衍生的清缓存桩）。
- **user 形**（tier-2 边界衍生，compaction.ts:970）：每条 distinct skill 一条。落盘会在 tier-2 边界旁重复（标记消费方按前缀键，不按 identity；persist 破坏 resume 对等性）。

## 2. 变更（`packages/cli/src/persist.ts`，+2 处）

```diff
- import { SUMMARY_MARKER, COMPACTION_STUB_PREFIX, CLEARED_MARKER, EMERGENCY_DROP_PREFIX, type AgentMessage } from "@wudao-org/core";
+ import { SUMMARY_MARKER, COMPACTION_STUB_PREFIX, CLEARED_MARKER, EMERGENCY_DROP_PREFIX, SKILL_PRUNED_PREFIX, type AgentMessage } from "@wudao-org/core";

-       && !(m.role === "user" && (m.content.startsWith(SUMMARY_MARKER) || m.content.startsWith(EMERGENCY_DROP_PREFIX)))
-       && !(m.role === "tool" && (m.content.startsWith(COMPACTION_STUB_PREFIX) || m.content.startsWith(CLEARED_MARKER))),
+       && !(m.role === "user" && (m.content.startsWith(SUMMARY_MARKER) || m.content.startsWith(EMERGENCY_DROP_PREFIX) || m.content.startsWith(SKILL_PRUNED_PREFIX)))
+       && !(m.role === "tool" && (m.content.startsWith(COMPACTION_STUB_PREFIX) || m.content.startsWith(CLEARED_MARKER) || m.content.startsWith(SKILL_PRUNED_PREFIX))),
```

角色门保持既有纪律：user 形进 user 臂，tool 形进 tool 臂；assistant 引用前缀照旧持久化（真内容）。docblock 同步（4→5 种标记 + skill-pruned 两种形状的落盘后果）。

## 3. 测试（`packages/cli/tests/persist.test.ts`，2 新测）

1. **tool 形排除**：microcompact 精确形状（role tool + toolCallId + `[SKILL_PRUNED: foo — reload with read_file /tmp/x]`）+ fresh assistant → 输出仅 fresh。
2. **user 形排除**：tier-2 精确形状（role user 同 content）+ fresh assistant → 输出仅 fresh。

（实施者草稿即含此二测，RED 状态被 429 打断于修复前；控制器补修后转绿。）

## 4. 确定性验收

- TDD 红→绿：修复前 2 测红（实施者死时状态）→ 修复后 11/11 绿。
- 突变：还原两处 SKILL_PRUNED 子句 → 2 新测红（`Tests 2 failed | 9 passed`）；恢复 → 11/11 绿 ×3 稳。
- `npx tsc --noEmit`（依赖包先 build 后）0 错。
- 邻域回归：`tests/persist.test.ts` 全量含既有 9 测零回归。

## 5. 边界

- 仅触 `persist.ts`（import 行 + filter 两臂）+ `tests/persist.test.ts`（2 新测）。无其他文件。
- 方向安全：纯收紧落盘面（多排除一种再衍生标记），不放行任何此前被拒的消息；SUMMARY/STUB/CLEARED/EMERGENCY 四族行为逐字节不变。
- M24 无关：本函数在持久化边界，不在 ModelInput 投影路径。
