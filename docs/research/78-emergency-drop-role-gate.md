# 78 — ω-2b carry: emergencyDrop idempotence role gate (core)

> Ticket: doc 40 line 109 范围外注记工单 — `core compaction.ts:499 emergencyDrop 幂等检查缺角色门（assistant 引用前缀也会缴械）`。与 ω-2b R1 persist 过滤器修复同族（producer 侧）。
> Provenance: 实施者代理 429 中死于启动（acbe7b4f75204f185 worktree 仅留 fix+tests 草稿）；控制器收养补完（fixture 修正 + 突变验证 + 报告）。scoped review 等 API 配额恢复后补。

## 1. 变更

**`packages/core/src/compaction.ts:499`**（一行谓词）：

```diff
- if (messages.some((m) => m.content.startsWith(EMERGENCY_DROP_PREFIX))) return null;
+ if (messages.some((m) => m.role === "user" && m.content.startsWith(EMERGENCY_DROP_PREFIX))) return null;
```

对齐同文件 `emergencyPinned`（:490-491）的 `m.role === "user"` 模式。只有我们自己拼接的 user 角色 count-marker 是真正的"one-shot 已触发"信号；assistant 回显/引用前缀（内容以前缀开头）不再缴械梯子。

## 2. 测试（`packages/core/tests/compaction.test.ts` 新 describe，2 测）

1. **regression guard**：user-spliced 真标记仍在 → `null`（合同不变）。
2. **role gate 判别**：
   - (a) user 标记 + assistant 回显同时在场 → user 胜 → `null`。
   - (b) 仅 assistant 回显（无 user 标记）→ 梯子必须仍尝试 drop：`res != null`；恰好产出 1 条 user 角色 count-marker；assistant 回显原样存活于 kept tail（它是内容不是标记）。

### 实施者草稿的两处缺陷（控制器修正，披露）

- **fixture keepRecent**：草稿用默认 keepRecent=6，7 条消息 → droppable 区 `[1,1)` 空 → `cutoff<=1` null 路径，断言 (b) 恒红于错误路径。修：`keepRecent: 2`。
- **空转断言**：草稿 assistantEcho 把前缀放句中（`Heads up — I noticed a marker like [emergency…`），`startsWith` 不命中 → 修不修都绿（突变暴露）。修：回显内容以前缀开头——这是角色门唯一判别的形状。
- **计数断言**：修后 kept tail 里 assistant 回显（内容以前缀开头）与新增 count-marker 都过 `startsWith` 过滤 → `toHaveLength(1)` 红。修：过滤器加 `role === "user"` 门 + `toContainEqual(assistantEcho)` 显式钉存活。

## 3. 确定性验收

- 突变：还原裸 `startsWith`（去角色门）→ 断言 (b) 红（`expected null not to be null`）；恢复 → 绿。
- `npx vitest run tests/compaction.test.ts` 39/39 ×3 稳。
- `npx tsc --noEmit` 0 错。
- 整包 `npx vitest run`：**core 944/944**（942+2）零回归。

## 4. 边界

- 仅触 `compaction.ts:499` 一行 + `tests/compaction.test.ts`。无其他文件。
- 语义方向安全：收紧的是"谁有权缴械梯子"，放宽方向不存在——user 真标记行为逐字节不变。
- M24：emergencyDrop 输出仅进 ModelInput 投影，不改写持久化历史；本变更加严了幂等检查的触发条件，不触碰序列化。
