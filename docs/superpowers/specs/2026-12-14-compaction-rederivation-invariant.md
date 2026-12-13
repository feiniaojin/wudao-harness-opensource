# 压缩「确定性再推导」不变量 — 声明与失效边界

- 日期：2026-12-14
- 来源：竞品调研 137 §A2（qwen-code microcompaction-resume）+ §B2（oh-my-pi shake-delta）——两仓**同周独立收敛**同一持久化模式；收敛信号本身是主要产出
- 状态：决策点落地（test+docs 弧，零产品代码改动）
- 钉测：`packages/core/tests/compaction-rederivation-invariant.test.ts`

---

## §1 不变量（今天成立，显式声明）

**确定性压缩档的投影是 `(messages, options)` 的纯函数：投影永不落盘，session JSONL 只存原始消息；冷恢复从原始重推导，重建投影与关机前投影逐字节相等。**

对当前全确定性档，这与 omp/qwen 的 delta 记录**等价且更强**——零额外记录：重推导即重放。

执行机制（三面合力，均有出处）：

| 面 | 机制 | 锚点 |
| --- | --- | --- |
| 投影侧 | 档函数纯函数 + 幂等；桩字节是历史的纯函数（sha256 恢复指针、冻结预览） | `packages/core/src/compaction/compaction-tiers.ts`（注释已自证 "deterministic — never persisted, re-derived on resume"） |
| 持久化侧 | `selectMessagesToPersist` 按标记前缀排除一切派生标记（stub/clear/emergency/skill-pruned）——派生态永不进 JSONL | `packages/engine/src/services/persist.ts`（钉测 `packages/cli/tests/persist.test.ts`） |
| 恢复侧 | 冷恢复 load 原始 → 下一次压缩/投影推导重放同一纯函数 | 钉测的三连钉：纯函数性 / 值语义 / 恢复等价（逐字节，canonicalJson） |

## §2 适用范围（仅确定性档）

| 档 | 确定性 | 恢复形态 |
| --- | --- | --- |
| tier-0 `clearTier` | ✓（纯最旧-最大） | 再推导 |
| tier-1 `microcompact`（stub 家族） | ✓（纯阈值 + headKeep） | 再推导 |
| ω-2b `emergencyDrop` | ✓（纯比例 + 预算扩展） | 再推导 |
| `elideReasoning`（compaction-reasoning.ts） | ✓（request-only 投影） | 再推导（持久化逐字节不动另有钉测：`omp-r7-output-budget-reasoning.test.ts`） |
| tier-2 LLM 摘要 | **✗（非确定性）** | **不在本不变量内**——其恢复形态是事件时落盘的 `SUMMARY_MARKER` 本身（`onCompacted` 事件时 append），这是既有的「摘要即记录」通道 |

## §3 失效触发器

**引入任何非确定性压缩档之日，本不变量即失效**：相关性排序剪枝、模型导向 microcompaction、omp shake 形态的任何移植。届时「从原始重推导」只能重放确定性部分，非确定性裁决丢失——resume 会**静默丢压缩效果**（qwen microcompaction-resume 文档开篇故障：恢复后被清结果回弹、下一轮请求超限）。钉测文件头的守门注释同日生效：改测试前必须先落 delta 通道。

## §4 届时形态（delta 记录通道——届时唯一可恢复形态）

omp shake-delta（`7a1e4009`+`6281aa4a`）与 qwen microcompaction-resume（`docs/design/2026-12-08-microcompaction-resume.md`）两仓收敛的同款四条：

1. **append-only 编辑日志**：每次应用的压缩编辑写一条 model-only 转录记录（编辑种类 + 原始 part 的稳定身份），只改模型上下文投影；转录保留原始消息。
2. **稳定身份寻址**：tool 走 callId、媒体走 payload digest + promptId——omp 原话 *"Sparse edits address an ancestor entry, never the transient message index"*。**永不按消息下标**（下标在后续编辑下是暂态的）。我们已有 `messageEntryId`（compaction.ts）可作 entry 侧身份源。
3. **前缀边界语义**：prompt-cache 扫描把 delta 当作前缀边界——与压缩分隔线同语义（一条 delta = 一次冷转，coldTurnExpected 归因照走）。
4. **冷恢复重放**：按转录顺序重放 delta 重建模型历史；fork 时身份随原始消息重映射；老转录仍可恢复。

## §5 为什么不现在就做

确定性档下 delta 记录是**纯开销**（零信息增益：再推导已逐字节重现投影，钉测即证）。等价声明的价值在于**边界清晰**：本档 + 本钉测在，等价成立；要引入非确定性档，§4 的通道是前置条件而非可选项。
