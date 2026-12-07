# ω-2a · reasoning-replay 加固对（provider seam 两处修复）

> 来源：DeepSeek-Reasonix commits `4de837d9a`（Responses 工具轮缺 reasoning 修复）+ `515026e11`（DeepSeek Anthropic reasoning replay fail-safe）。wudao M48 引入 terminal-repair 对时遗留两个缺口，本报告即对其补齐。
> 站点：`packages/providers/src/openai-compatible.ts`。核心证据：Reasonix `internal/agent/reasoning_replay.go:61-69`（overflow ≠ missing 的分类次序）。
> 提交（一修一提交）：`fix(providers): effort-aware missing-reasoning gate — Reasonix 4de837d9a evidence`；`fix(providers): capped reasoning tail never replayed as complete — Reasonix 515026e11 evidence`（含本报告）。

## GAP 1 — effort-aware gate（reasoning 显式关闭时不做 wasted replay）

**Before**：`terminalRepairKind(msg, config)` 只从 config 级状态判断。一个实际以有效 effort `"none"` 发出的请求，若返回不带 reasoning 的 tool call，会命中 `missing-reasoning` 分类，在**每个 tool 轮**触发一次浪费的 frozen replay —— 模型本来就合法地没产 reasoning（Reasonix 4de837d9a 修的正是"replay contract kept enabled when reasoning was explicitly disabled"，并用 strip reasoning 的 localhost proxy 验证过该语义）。

**After**：修复决策改为 request-level。新增 `effectiveReasoningEffort(input, config)`（per-input effort 覆盖 config effort —— 与请求体构造完全相同的优先级，从 `assembleOpenAIBody` 抽出为单一实现，请求字节与修复门永远不能不一致）。有效 effort 为 `"none"` 时，reasoning-less tool 轮走 empty-reasoning fallback：消息按原样 settle（有效 tool call 保留），不重放、不重试。`terminalRepairKind` 增加可选第三参 `input`，两个调用点（`generateWithRepair` / `streamWithRepair`）都传入。

**测试**（`packages/providers/tests/terminal-repair.test.ts`，块 `terminal repair — effort-aware missing-reasoning gate (ω-2a)`，全部先 RED 后 GREEN，失败原因均为"重放确实发生了"）：

- `a none-effort REQUEST returning a reasoning-less tool turn does NOT replay`
- `a CONFIG-level effort 'none' gates the same way (the effective effort decides)`
- `a per-request effort BEATS a reasoning-enabled config (effective effort is request-level)`
- `a none-effort STREAMING tool turn without reasoning does not replay`
- `an explicit reasoning effort (high) still replays a reasoning-less tool turn — the gate is none-specific`（控制组，全程绿：门是 none 专属，不是"有任何 effort 就关"）

## GAP 2 — capped ≠ complete（客户端截断的 reasoning 尾巴绝不当作完整回放）

**Before**：`capAccumulated`（及流式 cap，2M 字符）截断 reasoning 并在带内追加 `[truncated at 2M chars]`，但回放契约仍把这条尾巴当完整有效的 reasoning：

1. `reasoning-only` 修复分支会对被截断的 finish 触发 frozen replay —— 而"endpoint 在预算内想完没作答"这个修复前提为假（是我们客户端截的；byte-identical 重放最好情况是再下载一遍同样的 2M pump）；
2. 存进历史后 `replayReasoning` 把它原样作为 `reasoning_content` 发回 —— 即 Reasonix 515026e11 修的 "the byte guard silently retained an incomplete reasoning tail"（不完整尾巴进入后续请求，是 400 类断裂的根源）。

**After**（三件套）：

1. **completeness 跟踪**：`isCappedReasoning(reasoning)` —— 尾部带内标记即截断信号（所有 cap 站点统一追加同一标记，因此 `endsWith(TRUNCATED_MARK)` 与内部布尔跟踪等价，零管道成本；核心字段无需改 core 的 `AssistantMessage`）。`replayedReasoningTokens` 估算同步跳过截断尾巴（没发回的字节不计入回放估算）。
2. **overflow ≠ missing 分类**：`terminalRepairKind` 返回类型加 providers-local `"overflow"`（core 的 `TerminalRepairKind` 审计词表不动，overflow 永不进 `onTerminalRepair`）。被截断且该消息在回放契约覆盖内（`always`，或 `toolCallTurns` 且带 tool calls —— 与 `replayReasoning` 自己的门完全一致）→ 分类 `overflow`；`reasoning-only` 分支同时要求非截断（不完整的尾巴绝不 freeze-replay，不限 replay 模式）。分类处一行理由注释引用 Reasonix `reasoning_replay.go:61-69`：先判 complete→overflow，再判 empty→missing，被截断的永远不是健康可回放尾巴。
3. **fail-closed 分支：settle as-is**（现有 terminal-repair idiom 里最保守的分支，与"第二次退化 finish 原样 settle、loop 的 stop 语义接管"一致）：消息原样返回 / 照常 yield done，标记留在带内，不做 frozen replay；`replayReasoning` 拒绝截断尾巴（省略可选的 `reasoning_content` —— 即 pre-M47 每个 never 模式会话都在发的常规 wire 形状，请求保持 wire-valid）。
   **为什么选 settle-as-is 而非 Reasonix 的 typed error**：Reasonix 对 overflow+tool calls 且协议无 empty-fallback 时抛 `ReasoningReplayError`，语义根源是 Anthropic preserved-thinking 协议"下一请求缺完整 reasoning 即非法"，且其 delta 缓存在 deferred sink 可整体 Discard；wudao 的 OpenAI-compatible wire 形状里 `reasoning_content` 是可选追加字段，省略后每个后续请求仍合法，而流式路径的 `reasoning_delta` 已实时下发、无法回收 —— 抛错只会销毁一个 tool call 完整、finish_reason 正常的有效轮次。settle-as-is + 拒绝 wire 回放同时满足：契约侧 fail-closed（不完整永不作为完整回放），用户侧最保守（有效工作不销毁）。

**测试**：

- `packages/providers/tests/terminal-repair.test.ts`，块 `terminal repair — capped reasoning tail (ω-2a)`：
  - `a capped reasoning-only finish does NOT freeze-replay the incomplete tail`（RED→GREEN）
  - `a capped reasoning-only STREAM does not freeze-replay at the done seam`（RED→GREEN）
  - `a capped reasoning tool turn settles as-is — the valid tool call survives, no replay`（钉住所选分支）
- `packages/providers/tests/reasoning-replay.test.ts`，块 `reasoning replay — capped tail is never replayed as complete (ω-2a)`：
  - `a tail capped by the accumulator never rides back out as reasoning_content`（端到端：2M+1 字符响应 → 截断带标记 → 历史回放请求断言无 `reasoning_content`、tool_calls 完整、usage 无 `reasoningReplayTokens`；RED→GREEN）
  - `a stored tail that merely CONTAINS the marker mid-string still replays verbatim`（防过匹配：只有**尾部**标记才意味着客户端截断）

## 边界与验证

- 只改 `packages/providers`（src + tests）+ 本报告；未动 core / cli / evals / web / desktop（core 的 `TerminalRepairKind` 词表因此未扩 —— overflow 作为 providers-local 分类存在）。
- `packages/evals` 不 pin terminal-repair / reasoning-replay 语义（grep 仅命中 snapshot record/replay 机制与 workloop rubric id `failure-repair`，均无关）；快照 fixtures 为正常补全，不含退化 finish，故无需改 eval 语义。
- `pnpm -r build` exit 0（首跑撞已知 cold-dist race：slack 先于 cli dist 出 TS2307 —— 先 build cli 再整体重跑即过；pre-existing，与本改动无关）。
- 测试（提交时点实测）：providers 256/256（原 246 + 新 10，两个 RED→GREEN 循环各自独立验证）；core / server / web / slack / evals 全绿（evals 9 文件 86/86）；cli 142 文件 2300/2300。注意：并行全仓 `pnpm -r test` 首跑中 cli 有 4 个**时序 flake**（`agent-root-switch` 的 notice 竞态、`hooks-config-m63b/m63c` 的 5s hook 超时），单独重跑该 3 文件 36/36、整包重跑 2300/2300 全绿 —— 均不触 provider seam，与本改动无关。
