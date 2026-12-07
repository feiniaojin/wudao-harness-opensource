# P1 诊断：宠物车道侧车常态 100% CPU——空闲清理 1Hz 全量历史重扫

> 2026-12-07 取证（0.5.70 装机 / 本仓 dist 复现）。本文是诊断结论；
> 修复见后续提交。数值台：`scripts/bench/p1-idle-hotloop.mjs`。

## 症状与复现

- 装机 0.5.70 侧车 idle CPU 98-100%、RSS 372MB 恒定；侧车响应全挂（GET / 超时）。
- 本机复现（临时工作区副本 + 真 pet.jsonl，无任何客户端连接）：**idle CPU 74.4%**、RSS ~334MB。
  （`/tmp/p1-ws` 干净副本；真工作区全程只读，未动用户会话数据。）

## 真凶调用链（profile 证据）

给定的 `/tmp/pet-spin-profile.cpuprofile`（33,622 样本 / 46.3s）按「触发时机」分两族：

### 族一：周期性重复（CPU 常驻真凶）——占全部样本 30.99%，时间轴 20 个桶均匀分布

```
processTimers → listOnTimeout → (anon)@wudao-server.cjs:112635   ← 30.83%
  = packages/engine/src/driver/lanes.ts:417 的 setInterval(..., CRON_POLL_MS=1000)
  ├─ usagePrefixFingerprint @63494            3.49%（canonicalJson 全量 1.49% + FNV 折叠）
  ├─ estimateTokens @1190                    13.72%（messageCharCount→countChars 逐字符 CJK 正则 11.73%）
  └─ planCompaction @1291 → tokensOf @1288   13.21%（内部再调 estimateTokens 全量 ×2 + headKeep 逐条）
```

**触发时机：每 1 秒一次，无条件**。`packages/engine/src/driver/lanes.ts:417-499` 的空闲
microcompact 定时器，在 `idleMs < IDLE_MICROCOMPACT_AFTER_MS`（60 分钟）分支里，
`compactionOpportunity(...)` 的**实参**先被求值（`lanes.ts:453-454`）：

- `usagePrefixFingerprint(core.state.messages, core.state.messages.length)`（:453，信任门前缀指纹）
- `estimateTokens(core.state.systemPrompt, core.state.tools.map(toModelToolDefinition), core.state.messages)`（:454）

即：**即使决策是「不压」，每秒也先付两次全量历史遍历**；而 pet 车道用量恒过压缩线
（估算 1,716,073 tokens ≫ 200k 窗口阈值）→ `decision.compactNow` 恒真 → 再付
`before = estimateTokens(...)`（:470，与 :454 同参同值，纯重复）＋
`planCompaction(...)`（:475，内部 `tokensOf(messages)`/`tokensOf(slice)` 又是全量）＋
`microcompact`（:473）。末次清理已把旧工具结果换桩 → `compacted` 与原数组逐元素相同 →
`:481` 把 `lastSettleAt` 重置为当下后 return——**窗口被重臂，60 分钟门槛永远到不了，
下一秒再来一遍**。这是自续的热循环：输入未变，输出必同，成本照付。

pet 车道实测规模（driver 真值）：**5,907 条链消息 / 100 个工具 / 20,852 字符系统提示**。
单 tick 成本（本仓 dist 实测，`scripts/bench/p1-idle-hotloop.mjs`）：

| 调用 | 成本 | 次数/tick |
| --- | --- | --- |
| `usagePrefixFingerprint` | 43.5 ms | 1 |
| `estimateTokens` | 88.1 ms | 2（决策 :454 + before :470） |
| `planCompaction` | 167.5 ms | 1 |
| `microcompact` | 3.7 ms | 1 |
| **合计** | **~391 ms @ 1Hz ⇒ 39%/核/车道** | |

### 族二：一次性重活（开机瞬时）——占全部样本 5.68%，仅出现在时间轴第 0 桶

```
startUiSession → resumeChain → activeChain → chainEndingAt → parentIndex   1.51%
  └─ messageEntryId @3316                                                 4.00%（全内容哈希）
```

`packages/core/src/session/branch.ts:37 parentIndex` 对链上每个节点做**向后线性扫描**
（实测 4,442,635 步 uuid 比对 + 10,161 步指纹回退扫描）→ O(N²)。这是开机成本，不是
CPU 常驻真凶——按任务书「区分一次性与周期性」的定性，**后者（族一）才是**。

## 因果钉（A/B）

| 配置 | idle CPU（30s 窗口，同工作区副本） |
| --- | --- |
| 默认（定时器在跑） | **74.4%** / 核 |
| `WUDAO_DISABLE_IDLE_MICROCOMPACT=1` | **0.2%** / 核 |

既有 kill switch 一关，热循环全消——真凶就是 `lanes.ts:417` 这只 1Hz 定时器的全量重扫，
**不是** pet 车道自动轮次无退避（profile 中无任何模型调用/网络栈热点；关掉自动轮次的
证据面为零）。按任务书「按证据改」，修增量化，不加退避。

## 修复方向（任务书 3a：周期性重算 → 增量化）

三次遍历都是**消息列表的纯函数**（append-only JSONL 天然可增量：逐条 token 计数缓存 +
前缀和账本；索引建一次复用）：

1. **逐条字符计数缓存**（`messageCharCount` 按消息对象身份 WeakMap）——AgentMessage 全字段
   `readonly`、仓内唯一「改写」是整体替换元素对象（新身份→新条目），恒等变换。
   杀 `estimateTokens`/`planCompaction` 的 O(总字符) CJK 扫描。
2. **前缀指纹折叠账本**（`usagePrefixFingerprint` 按消息数组身份 WeakMap，逐位身份校验的
   增量 FNV 折叠）——数组 push 只延长前缀，元素整体替换从该位起重折。
3. 逐条图片 token 缓存（`totalImageTokens` 同 1 的纪律）。

行为零变化红线：所有输出值按 `scripts/bench/p1-idle-hotloop.mjs --golden` 逐字钉
（修复前后同一份 10,373 行 pet.jsonl 比对，见修复提交的测试）。

## 附：开机成本（族二，实测）

链走 O(N²) 在本机（5,907 消息）冷启动 ~95ms（`resumeChain` 实测），`startUiSession`
整体在 profile 里占 5.68%/46.3s ≈ 2.6s——属一次性重活，修复方向为降本（uuid 索引一次
建复用），不在本 P1 的常驻 CPU 验收线上。
