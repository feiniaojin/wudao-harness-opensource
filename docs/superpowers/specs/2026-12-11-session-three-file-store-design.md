# 会话三文件存储（全量日志 + 当前上下文 + 元信息）— 设计 Spec

- 日期：2026-12-11
- 来源：真机事故（pet 车道 1172 次压缩死循环）+ 架构讨论（用户提出三文件模型）
- 状态：已拍板（用户 2026-12-11 决定按 1→2→3 执行）
- 关联：`docs/research/35-pet-lane-compaction-diagnosis.md`（根因诊断）、`docs/research/34-minimax-code-comparison.md`（同类机制调研）

---

## §0 问题陈述（为什么改）

pet 车道真机会话 `pet.jsonl` 出现 **1172 次 tier-2 压缩**，1073 次只压了 **1 条消息**。根因（诊断文档 §一，代码+数据双证）：

1. **resume 投影把历史撑回压缩前规模**：所有 resume 路径走 `applySummaryMarkers(…, {chain:true})`，而该模式是 `slice(第一条 summary)`（`packages/core/src/compaction/compaction-tier2-static.ts:396-398`）——保留**第一条**摘要之后的**全部**消息，包括已被后续摘要折掉的原文。实测 resume 后 live 上下文 ≈ **2.14M token**（阈值 800K = 0.8×1M 窗口）。
2. **压缩不收敛**：tier-2 只压「最后一条摘要之后」的尾巴，其前的 `prior` 逐字节冻结原样拼回（`:75-78, 314-321`），所以压完仍是 2.14M。
3. **无跨 run 护栏**：thrash 断路器是 run 局部变量（`packages/core/src/loop/loop.ts:1213-1250`），`turn` 每 run 归零（`:1880`）。每个心跳 run 的第 0 轮再压一次 → 死循环。

核心认识：**「模型看到的上下文」今天是由单文件上的一个投影函数算出来的——投影可以算错，且没有任何结构阻止它算错。** 本 spec 把「当前上下文」变成**物化的文件**，让「resume 后上下文过大」这一类 bug **不可表达**。

---

## §1 三文件模型

每个会话目录（`~/.wudao/sessions/` 或工作区 `.wudao/sessions/`）下：

| 文件 | 角色 | 写语义 | 事实源 |
| --- | --- | --- | --- |
| `<id>.jsonl` | **全量日志** | 严格 append-only（永不重写、永不删除既有行） | ✅ **唯一事实源** |
| `<id>.ctx.jsonl` | **当前上下文**（系统提示快照 + 当前窗口内全部消息） | 窗口内**追加**；压缩时**整份重建**（temp + rename 原子替换） | ❌ 可丢弃视图 |
| `<id>.meta.json` | **元信息** | 跟随写路径更新 | ❌ 缓存 |

### §1.1 `<id>.jsonl`（全量日志）——不变

现有语义逐字保留：`wudao_meta` 格式标记行、消息行、`model_change`/`provider_change`/`thinking_level_change`/`session_name`/`generic` 条目、`compact_boundary` 条目。**不删任何行、不改任何既有行**（CLAUDE.md §3.1「模型可见 ≠ 持久化」与「append-only」的现有纪律不变）。

### §1.2 `<id>.ctx.jsonl`（当前上下文）——新

- **内容**：当前窗口内模型可见的**全部消息**（按模型可见顺序），首行是本窗口的**系统提示快照**（见 §2.1），其后是消息行。行格式与全量日志**同构**（消息行用同一序列化器），因此两文件的行可互相定位。
- **窗口的边界**：= 上一次压缩的边界。窗口内容 = 「该次压缩的摘要消息 + 保留尾巴 + 之后追加的消息」。**不含**被摘要折掉的原文。
- **重建时机**：每次压缩成功后（摘要落地后）重建一次；**重建是整份替换**（不是增量改写）——tmp 写 + fsync + rename，读者永远看到完整的一份。
- **窗口内追加**：压缩后新产生的消息，与全量日志**同步 append**（同一批写漏斗写两个文件）。
- **不重建的情况**：未压缩过的会话没有 ctx 文件 → 视作「ctx = 全量」（回退路径见 §3）。

### §1.3 `<id>.meta.json`（元信息）——新

```json
{
  "v": 1,
  "fullLogBytes": 1694018,
  "fullLogLines": 780,
  "ctxBytes": 4096,
  "ctxLines": 12,
  "ctxLastEntryId": "user-463-1e0bfd08",
  "windowIndex": 3,
  "name": "审稿-书稿",
  "nameSource": "derived",
  "firstUser": "帮我审一下这份稿子",
  "model": "deepseek-v4.1-flash",
  "provider": "workbuddy",
  "messages": 767,
  "unfinished": false,
  "errored": false,
  "workspaceRoot": "/Users/.../wudao-agent"
}
```

- 字段缺失即省略（不写 `undefined`）。
- 用途（**两件事**，一起做才划算）：
  1. **列表快路径**：`sessions()` / `/resume` 选择器 / CLI 表格 / 回收站列表**只读 meta**，不再全量读 jsonl（实测当前 93 会话 = 9.9 MB / 17,950 行 / ~1100 ms；改后 ≈ 读 93 个小 JSON）。
  2. **ctx 一致性校验**：§3 的崩溃一致性判定要用 `fullLogBytes` 与 stat 对账。

---

## §2 精确契约

### §2.1 系统提示快照（ctx 首行）

- 内容 = **压缩发生那一刻**的 `state.systemPrompt` **字节**（不是重建的）。
- 格式：`{"type":"ctx_header","data":{"v":1,"systemPrompt":"…","windowIndex":N,"createdAt":"ISO","fullLogBytes":N,"ctxLastEntryId":"…"}}`。
- **为什么存字节**：resume 时系统提示要**逐字节复现**（前缀缓存纪律 M24：会话中途重建系统提示会让前缀在第 0 字节分叉，整个会话历史重新计费）。存字节 = 存事实。
- **例外**：会话中途 skills 变化走既有 `skillsDeltaNote`（projection-only 增量 note，不进持久历史）——它仍在 ctx 的消息序列里作为一条消息（与今天在模型输入里出现的方式一致），**不重写系统提示**。

### §2.2 写入漏斗

唯一写入口是 `packages/core/src/session/store.ts` 的 `writeEntry`/`writeLines`（同一 queue slot，含 torn-tail 修复与格式版本写门）。

- **压缩后重建 ctx**：压缩成功 → 读当前窗口的消息序列 → 写 `<id>.ctx.jsonl.tmp`（首行 ctx_header + 消息行）→ fsync → rename 覆盖 `<id>.ctx.jsonl` → 更新 meta。
  - **顺序纪律**：ctx 重建**必须先于**或**与**全量日志的边界行落盘之后；崩溃后由 §3 对账修复，不要求原子跨文件。
- **窗口内追加**：普通消息 append 时**同时**写全量日志与 ctx（同一 batch 写两个文件；ctx 缺失时跳过——回退路径下 ctx 会在下次压缩时重建）。
- **meta 更新**：全量日志 append 后更新 `fullLogBytes`/`fullLogLines`/`messages` 等派生字段。派生字段的**重算时机**允许滞后（列表用途，滞后一屏可接受），但 `fullLogBytes` 必须准确（§3 对账用）。

### §2.3 读路径

| 场景 | 读什么 |
| --- | --- |
| **resume（主/车道/fork 恢复）** | meta → ctx 文件（若有效）→ **直接作为 live 上下文**（含 ctx_header 的系统提示字节）。**不再有任何投影函数**。 |
| **列表 / 搜索 / 回收站** | meta（缺失或过期 → 回退全量读并补写 meta） |
| **审计 / 全量导出 / sessions search（内容检索）** | 全量日志（逐行；必要时分段读） |
| **分支树 / fork 视图** | 全量日志（分支链是全量日志的属性） |

### §2.4 明确不做

- **不删全量日志的任何行**（审计与「随时能查」是本设计的硬需求）。
- **不把 ctx 当事实源**——它丢了就丢了，从全量日志可重建（§3.3）。
- **不做 LSM 式的段回收**：ctx 是视图，可覆盖；全量日志永不回收。

---

## §3 崩溃一致性

### §3.1 两文件可能不同步的窗口

| 崩溃点 | 现象 | 修复 |
| --- | --- | --- |
| 全量 append 成功、ctx append 失败 | ctx 少尾部消息 | §3.2 尾部补齐 |
| 压缩摘要落全量成功、ctx 重建未做 | ctx 仍是旧窗口 | §3.2 尾部补齐（补到新边界） |
| ctx 重建完成、meta 未更新 | meta 与 ctx 不符 | meta 的 ctx 字段是**提示**，以 ctx 自身为准；下次列表时按 §3.2 校准 |
| ctx 写到一半 | ctx 截断/损坏 | §3.2 校验失败 → 回退全量读 + 重建 ctx |

### §3.2 对账算法（resume 时）

1. 读 meta（缺失 → 全量路径）。
2. 读 ctx 文件（缺失/解析失败/首行不是合法 ctx_header → 全量路径）。
3. 对账：`stat(fullLog).size === meta.fullLogBytes`？
   - **是** → ctx 可信，直接用。
   - **否** → 全量日志比 meta 记录的**新**（追加未同步）→ 从 ctx 的 `ctxLastEntryId` 起，在全量日志里**顺序找**该 entryId 之后的所有消息，追加到 ctx 尾部（尾部读：从 ctx 记录的行号/字节偏移往后读，不是从头）。找不到该 entryId → 全量路径。
4. 全量路径（旧行为兜底）：全量读 + **新投影语义**（§4.1）+ 重建 ctx + 写 meta。

**共享 entry id 是对账的前提**：两份文件用同一消息序列化器，行可按 entry id 定位。entry id 已在 `messageEntryId()`（`packages/core/src/compaction/compaction.ts`）存在。

### §3.3 ctx 重建（从全量日志）

- 输入：全量日志 + 目标窗口（= 最后一条 `compact_boundary` 之后，或压缩事件给出的窗口描述）。
- 重建步骤：定位最后一条 summary marker → 取「摘要 + 其后消息」→ 写 ctx_header（系统提示字节取自**压缩事件携带的快照**，不重建）+ 消息行 → 原子替换。
- 触发：压缩成功时（正常路径）、resume 对账失败时（修复路径）、ctx 缺失且会话已压缩过时（懒重建）。

---

## §4 语义修复（**先做，独立于三文件**）

### §4.1 resume 投影：只保留**最后一条**摘要

现状 `applySummaryMarkers(chain:true)` = `slice(第一条摘要)` → resume 回撑 2.14M。

**新语义**：resume 的 live 上下文 = 「**最后一条**摘要 + 其后消息」。实现为新模式（或新函数）`applyLatestSummaryWindow(messages)`：
- 找到**最后一个** summary marker 的下标 → `slice(lastIndex)`；
- 无 marker → 原样返回（未压缩过的会话不受影响）。

**改动点**（诊断文档已列全，全部改为新语义）：
- `packages/cli/src/ui.ts:594`
- `packages/engine/src/driver/lane-manager.ts:143`
- `packages/engine/src/driver/persistence.ts:562` 与 `:1004`
- `packages/cli/src/cli-main-helpers.ts:327`

**不变**：`countSummaryMarkers`（窗口编号来源）、`resumeChain`（分支链选择）、`chain:true` 在**上下文报告**（`context-report.ts:54`）等其他消费面的语义按需单独评估——**只改 resume 路径**，其余消费面逐个确认后再动（本次只改 resume/switch/fork 恢复路径）。

### §4.2 压缩「无进展」守卫

即便 §4.1 修好，也要防「任何上下文病态地卡在阈值上」再次死循环：

- **判定**：压缩完成后 `occupancyAfter ≥ effectiveThreshold()`（压了但没降下来）→ 本 run **不再压**，记一条归因（`cold turn expected` 家族）+ 事件面暴露。
- **落点**：`packages/core/src/loop/loop.ts` 压缩后段（`:1479` 一带发 `compacted` 事件处）与 turn 顶触发处（`:2011-2020`）。
- **跨 run 语义**：守卫状态随**会话**（driver 级）而非 run 局部——run 局部是死循环的帮凶之一（`:1213-1250`）。

---

## §5 验收测试（全部确定性，不依赖真实模型）

### §5.1 §4.1（resume 投影）
1. 构造含 3 条 summary marker 的消息序列 → resume 投影结果 = **最后一条** summary + 其后消息（断言第一条/第二条 summary **不在**结果里）。
2. 无 summary marker → 原样返回（字节相同）。
3. 真实文件复算：用 `pet.jsonl` 副本跑投影 → `estimateTokens(...)` **< 0.8 × 窗口**（现在 ≈2.14M ≫ 阈值）。
4. turn-0 不再产 `compacted` 事件（用 §4.2 的守卫或修好的投影各测一次）。

### §5.2 §4.2（无进展守卫）
5. 构造 `occupancy > 阈值` 且「压完仍 > 阈值」的历史 → 连跑 3 个 run → **只有第 1 个**产 boundary，后两个进入「无进展」降级并记归因。
6. 正常收敛路径不受影响：压完 < 阈值的会话照常每次压缩。

### §5.3 §1.3（meta + 列表快路径）
7. append 后 meta 存在且 `fullLogBytes` 与 stat 一致；列表结果与「全量读」的旧路径**逐字段相等**（golden 对比）。
8. meta 缺失 / 损坏 / `bytes` 不匹配 → 回退全量读，结果仍正确，并补写 meta。
9. 列表不再读 jsonl：断言第二次列表调用**未触碰** jsonl（spy 或 mtime 不变）。
10. 性能：造 N=200 会话 × M=200 行的夹具，列表耗时断言（目标 < 100 ms；现状 ~1.1 s/93 会话按比例外推）。

### §5.4 §1.2/§3（ctx 文件 + 崩溃一致性）
11. 压缩成功后：ctx 存在、首行是 ctx_header、系统提示字节 == 压缩时的 `state.systemPrompt`、消息 == 「摘要 + 尾巴 + 之后」。
12. 窗口内新消息同时出现在全量日志与 ctx（两侧 entry id 相同）。
13. **崩溃 A**：全量 append 成功、ctx append 丢失 → resume 时对账补齐（ctx 尾部 == 全量尾部），无消息丢失。
14. **崩溃 B**：ctx 截断损坏 → resume 回退全量路径 + 重建 ctx，结果正确。
15. **崩溃 C**：压缩摘要已落全量、ctx 未重建 → resume 补齐到新边界（读到摘要）。
16. ctx 缺失（未压缩会话）→ 全量路径，行为与今天一致。
17. 全量日志**逐字节不变**：任何上述场景后，全量日志的行数与内容不变（append-only 纪律的回归钉）。

### §5.5 端到端
18. 用 `pet.jsonl` 副本做完整 resume 流程：resume → 跑一轮 → 不产生多余 boundary。
19. 全量门：`packages/core` / `packages/engine` / `packages/cli` / `packages/web` 全量绿 + `pnpm check` exit 0。

---

## §6 实施顺序（用户拍板）

| 步骤 | 内容 | 依赖 |
| --- | --- | --- |
| **1** | §4.1 resume 投影修最后一条 + §4.2 无进展守卫 | 无（**今天就做**——止血） |
| **2** | §1.3 meta sidecar（列表快路径） | 与 1 独立 |
| **3** | §1.2 ctx 文件（三文件模型的最后一角） | 依赖 1 的投影语义 + 2 的 meta 骨架 |

**关键说明**：步骤 1 的新投影语义 = 步骤 3 的 ctx 文件语义（内存版 vs 物化版）——**做了不白做**；步骤 2 的 meta 是步骤 3 的一致性对账所需。

---

## §7 全局约束

- **append-only 不破**：全量日志任何行都不重写、不删除。
- **前缀缓存纪律（M24）**：系统提示**字节**存快照，不重建；压缩仍是唯一的缓存断点，且**声明其代价与补偿**（轮界时机 + 暖前缀重放 + 归因）。
- **模型可见 ≠ 持久化**（CLAUDE.md §3.1）：ctx 是模型可见的物化视图，全量日志是持久事实；两者分离是这个设计的核心。
- **平台**：macOS/Linux；无新依赖；文件布局与现有 `~/.wudao/sessions` 同级（工作区会话同）。
- **可审计**：任意两次压缩之间的窗口可从全量日志按 `compact_boundary` 切片查看（另附 `sessions windows` 工具，只读全量日志，与 ctx 无关）。
