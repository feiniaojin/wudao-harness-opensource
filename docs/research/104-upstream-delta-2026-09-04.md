# 104 — 上游增量 digest（2026-09-04）

> 永续循环重启后的第一轮上游同步产物。范围：#349 拉取的 24 仓增量（基线→新 HEAD 全表在
> `.superpowers/sdd/2026-09-01-newref/upstream-pull-2026-09-04.log`），mover 级关键词三检
> （/tmp/wudao-mover-scan.log，16 仓命中），Tier-1 深读 6 提交跨 4 项目。裁决标准同 99/100/102
> 号队列（用户方法令）：问题定义/优缺点/超越点必填，纯 parity 不算完成。
> dsh（984 commits）与 pi（447 commits）两支增量调研**已完成**，产出在
> `.superpowers/sdd/2026-09-01-newref/upstream-2026-09-04-{dsh,pi}-findings.md`（§6 已回填；
> 候选裁决与弧序见队列 105 号）。

## 0. 拉取台账（基线 → 新 HEAD）

| 仓 | 基线 | 新 HEAD | Δ |
| --- | --- | --- | --- |
| DeepSeek-Reasonix | f3c7fd8fe | cdbf6d1da | 235（main-v2） |
| deepseek-harness | cd5ef81481 | d347e70390 | 984（master） |
| pi | 853a80d26 | dd7e816b5 | 447 |
| hermes-agent | 4209d371aa | 63279301bc | 1413（objects fetched；工作树 1653 文件本地漂移系历史遗留，按只读纪律不动） |
| codex | 2161ec272a | a1294e57f1 | 550 |
| CodeWhale | 20e957406 | 9b2eeca89 | 310 |
| deepagents | 23b83ad50 | 632f2c941 | 218 |
| nanobot | 83440666 | e93b92c2 | 139 |
| opencode | 03bba46 | 31afdd5 | 137（dev） |
| openwork | 214c32b8c | 153b34da4 | 118（dev） |
| qm | 23e5373 | 6e8264f | 65 |
| harness-sdk | 9062527ee | 24bc5c3d5 | 43 |
| better-harness | 19c9716 | 7cd26e9 | 46 |
| goose | 7d650ebd7 | 09589cca5 | 34 |
| MiMo-Code | 75190e25 | e93a49cd | 31 |
| hermes-desktop | 3aaadb0 | 3f74497 | 28 |
| ai-agent-book | a18a5f76 | 2c9dc5fb | 27 |
| OpenHands | 3469b769c | 0c194180a | 15 |
| penguin-harness | 9ad71b55 | 8276f296 | 15 |
| langroid | 9df108ef | 3ac3afc2 | 14 |
| DeepCode | 9b832713 | c0a6a3cb | 12 |

（其余 3 仓无移动；重复项目按 CLAUDE.md 纪律直接跳过。）

## 1. Tier-A：reasoning-400 修复家族 —— 四项目同窗收敛

**问题定义（wudao 视角）**：wudao 明确目标国产推理模型（悟道/DeepSeek/GLM/Qwen）。强制思考
端点（GLM-5.3 经 Nous/OpenRouter、部分 DeepSeek 路由）对「思考被显式关闭」的请求直接 400。
wudao 已有 effort `"none"` 的发送面（`config.ts:33` `ReasoningEffort` 含 `"none"`；
`openai-compatible.ts:297/:325` 在 `"none"` 时关掉 reasoning 参数），**但没有任何
mandatory-reasoning 400 的识别与修复路径**（providers/core 全源码 grep `mandatory` 为空）——
用户关思考打这类端点 = 确定性失败，且错误以泛型 4xx 面目出现，无从自愈。

**四项目证据（各自独立撞墙、各自修法）**：

| 项目 | 提交 | 机制 |
| --- | --- | --- |
| Reasonix | 1590e189c | **per-provider 回放谓词**：`RequiresAssistantReasoningReplay`——zhipu 只回放「真正吐过 reasoning 的轮」，deepseek 连全部 tool 轮都要带（`len(ToolCalls)>0 \|\| reasoning != ""`） |
| Reasonix | 49f528d44 | **400-repair 自愈**：把不成对的旧 tool 历史从 provider 可见请求中剥掉（canonical 保留）；会话钉死在稳定的剥离投影上；empty-reasoning fallback **只**对显式修复投影放行 |
| Reasonix | 8c06413f1 | **修复投影只作用于被修复的前缀**——session 级强投影曾把后续新生成的 tool call 也剥掉；新轮照常走正常回放路径 |
| hermes | 63279301bc | **缓存键保持重试**：mandatory-400 后重发**用户的 effort 原值**（与此前每次请求同 cache key）；只有配置本身是 disable（omitted→路由默认）才丢弃 |
| hermes | f6bd1633f7 | **`reasoning_mandatory` 类型化可重试错误类**（不走 fallback、不走压缩）；one-shot 恢复置 `_reasoning_disable_rejected` + 排队 catalog 刷新；根因含 per-process 能力缓存过期 |
| opencode | 517ee73 | **回放谓词与 cache-point 布点共用一个谓词**：不可回放的 Bedrock reasoning 先过滤再分配缓存点，否则空消息/纯缓存点消息毒化缓存前缀 |

**wudao 现状亲验（方法令：先查 wire 再立缺口）**：

- ✅ **谓词单一权威已在**：`toOpenAIMessage` 的回放分支（`openai-compatible.ts:1654-1661`，
  shape-based：`toolCallTurns`→tool 轮带 reasoning / `always`→全带）同时喂三处——wire 序列化
  （:1451）、usage 记账（`replayedReasoningTokens` :1436→`reasoningReplayTokens` :1424，ω99-33
  观测链依赖它）、冻结重放检查（:271-:325）。opencode 的教训 wudao 结构上已满足。
- ✅ **effort 感知 + 合法缺省旗已在**（夜移 022：`omitsReasoningOnToolTurns` 对齐 zhipu 事实；
  `"none"` 时 missing-reasoning 判定关闭）。
- ✅ **回归熔断已在**（夜移 023：三健康轮重武装）。
- ❌ **mandatory-400 修复路径缺失**（上述 grep 空）。hermes 的类型化错误类 + 缓存键保持重试是
  最贴合 wudao 分层（provider 层修复→loop 兜底）的形状。
- ⚠️ **不成对 tool 历史 400**（Reasonix 49f528d44 的病）：wudao 的冻结重放只覆盖
  missing-reasoning 形状；resume/rescue 路径是否可能造出不成对 tool 历史，本 digest 未验——
  **留给弧内 T0 取证**（wire 级先诊断后归因，ω99-33 教训入律）。

**弧向（队列 105 拆分裁定）**：per-provider 回放关断保持 ω99-39 原案 brief 不重写；
mandatory-400 类型化修复独立成 **ω99-42**（hermes 形状：`reasoning_mandatory` 可重试错误类 +
缓存键保持重试 + disable-only-config drop + one-shot 恢复旗）。详见队列 105 号 §0/§1。

## 2. Reasonix 2b7c65227：session-context 快照

动态目录（workspace/env/memory/skill catalogs）移出 system prompt，进**确定性 v1
session-context 快照**；按角色逐轮活注入；digest 去重；resume/compaction 投影；Anthropic cache
边界；**内容无关诊断**（只报 Digest/Chars/Version/TargetRole，不报正文）。113 次有界真实请求验证。

**wudao 对照**：动态内容（记忆召回/技能 fork/mission 台账）走 MetaNote 投影通道而非 system
prompt——前缀稳定性本就是 M24 立场，**结构性已收敛**。候选增量只有一点：**内容无关诊断**
（注入体积的 digest 级观测，替代现在的 info 预览全文依赖）。属小观测弧素材，不单独立案。

## 3. Tier-B 候选（每项三件套齐才准入队列）

### 3.1 子代理持久审批（CodeWhale 2dbd085dd，+167 行）
- **问题定义**：父进程重启后子 agent 的待审批决定丢失——重启即重新问或静默 fail，长程战役的
  审批连续性断档。收据库（receipt store）+ 决定前重放（replay-before-decision）+ fail-closed
  `WaitOutcome::Unavailable` + `parent_can_prompt:false`（headless 宿主保持 fail-closed 拒绝）。
- **优缺点**：+长程战役审批不因重启断；−新持久层与信任门交互面。wudao 有 mission 战役 +
  sidechain JSONL，天然有落点。
- **超越点**：wudao 的 sidechain JSONL 已是 append-only 收据语义——审批收据进 sidechain 而非
  新起存储；headless fail-closed 对齐 wudao 既有 deny-by-default（不新造概念）。

### 3.2 压缩存活契约（CodeWhale b3e00004b + MiMo-Code 893d7e83/f551822a/6080a114）
- **问题定义**：压缩边界上「最近一轮工作」的信息丢失/冻结前缀被改写。CodeWhale 发布
  「keep last round」存活契约；MiMo-Code 用**冻结前缀快照**压缩（而非剥离）、压缩期允许工具使用。
- **优缺点**：+契约可测试；−冻结快照有存储代价。
- **wudao 对照**：cheapest-first 管线 + `<verified-work>` 遗留桶（夜移 #39）+ 文件账本（夜移 030）
  已覆盖大部分；**MiMo 的「压缩期允许工具使用」**是 wudao 没有的形态（wudao 压缩是同步阻塞轮）。
  超越点：wudao 的压缩骑在 run 边界（M24 轮界时机），工具并行需要重新论证缓存代价——
  **先 wire 级量化压缩阻塞的实际墙钟占比再决定是否立案**（无证据不立）。

### 3.3 重启后 tool-call 身份持久（CodeWhale 208ce7182）
- **问题定义**：重启回放历史时 tool call 的身份（id↔结果配对）重建，配错即 400/语义漂移。
- **优缺点**：+resume 正确性；−需在 JSONL 里持久配对证据。
- **wudao 对照**：JSONL 本就持久 toolCalls + 结果条目；**待验证点**：resume 路径重建的
  provider 可见历史是否保配对（弧内 T0）。与 §1 的「不成对 tool 历史」是同一取证面。

### 3.4 流取消时的 reasoning 收口（nanobot bfe041de/5afdffff）
- **问题定义**：取消/中断时 reasoning 流没 settle/close——悬挂的流状态污染下一轮。
- **wudao 对照**：中断流终局化（夜移 001，dsh 范式）已把已流出 delta 落 `interrupted` 助手消息；
  reasoning 流同缝处理（同一条流上的两个字段）。**待验证**：wudao 的 abort 路径 reasoning
  是否同样终局化（大概率是，同代码路径）——T0 一查即知，不预立。

### 3.5 流式文本线性累积（hermes 7caee2898c + 390c27c6db + nanobot 同族）
- **问题定义**：每 delta `live.answer + ev.text` 字符串拼接 = O(n²)；hermes 同年同修
  （"stop rebuilding the streamed reply text on every delta" + "accumulate streamed tool
  arguments linearly"）。
- **wudao 亲验**：`packages/cli/src/driver/agent-driver.ts:2556`
  `live = { ...live, answer: live.answer + ev.text, thinking: false }` —— **每 delta 既拼串又
  spread 新对象**，双重 O(n²)。长回复（推理模型万字正文是常态）下实测可感。
- **优缺点**：+纯性能，零语义变化；−无（替换为 chunk 数组 + 终态 join）。
- **超越点**：wudao 的 LiveState 是节流广播的快照源——累积缓冲与广播快照分离后，节流窗口内
  的 N 次 delta 只碰缓冲一次 join。比 hermes 修法多省一层（hermes 只修了累积侧）。
- **定性：S 弧，宜作首弧热身**（确定性验收：大数据量下广播次数/拼接次数断言）。

### 3.6 penguin-harness 三Tier 组装 + 静默超时（9d219c7d + 88562f9c）
- **问题定义**：每轮请求的三类上下文时效不同——严格请求前缀（不可动）/软思考档/活权限与策略；
  penguin 按轮组装三档。静默超时：请求无输出挂死，**有部分进展的重试从头计预算**。
- **wudao 对照**：三档语义 ≈ wudao 的四层 context + MetaNote 投影（已分层）；静默超时——
  wudao 有 idle watchdog（responses 流）与 maxRunMs，**「部分进展重试重置预算」**是增量：
  当前 maxRunMs 是 run 级墙钟，重试烧同一预算。**判缓**：等真实「长静默+重试」病例（O1
  boot 挂死同族观察）再立案，无野外证据不动。

### 3.7 bash 输出 token 预算截断（MiMo-Code c2cf9b8f）
- **问题定义**：工具输出按字符截断 vs 按 token 预算统一。
- **wudao 对照**：已有 `maxResultSizeChars` 预算族（字符计量）+ spill 落盘。**非缺口**——
  计量单位之争无实证收益，不立。

## 4. 非候选（记录在案，防重扫）

- **goose 5f6423270 尾锚 cache breakpoints**：wudao 目标服务端前缀缓存（DeepSeek/GLM 系），
  无显式 breakpoint 概念；opencode 教训（§1）已覆盖「谓词一致性」的本质。
- **hermes GLM 文本通道 XML tool-calls**：真缺口但更大的面——wudao 无 in-band tool-call
  解析器（只有 in-band `<think>` 切分，夜移 011）。parked 观察：若某网关开始把 tool-call
  XML 塞正文，再立「in-band 工具调用解析」整弧（协议级，非补丁）。
- **CodeWhale fleet→role 层简化（21f1c54cc）/computer-use bundle/skills 三层预算索引**：
  wudao 无对应面或已有等价（skills 搜索=夜移 029 阈值门控）。
- **openwork/qm/openhands 的 UI/会话管理族**：桌面 UI 弧不在本循环范围（用户令：先补 harness
  内核能力）。

## 5. 弧序裁决（已被队列 105 号取代——以 `105-import-queue-2026-09-04.md` §0 为权威）

1. **ω99-41 流式线性累积**（S，Tier-B 3.5）——已派，在飞。
2. **39 拆分裁定**（队列 105 §1）：ω99-39 保持原案 brief（per-provider 回放关断，发送面）
   不重写；mandatory-400 修复独立成 **ω99-42**（错误面）。T0 双取证（mandatory-400 复现 +
   resume 不成对 tool 历史）仍搭 39 顺风车。
3. **三 P0 插队**：pi C1 SSE EOF（**ω99-44**）/ pi C2 compaction abort（**ω99-45**）/
   dsh egress 代理（**ω99-46**）——正确性 bug 与用户相关度优先于 M-L 弧。
4. **ω99-40 boot 时空壳结算**（brief 停泊）→ **ω99-43 子代理持久审批**（M，Tier-B 3.1，
   审批收据进 sidechain 需 39 投影语义先稳定）。
- 终序：41 → 44 → 45 → 46 → 39 → 42 → 40 → 43。3.2/3.3/3.4 的 T0 取证搭 39 顺风车；
  3.6/3.7 判缓。

## 6. dsh / pi 增量调研（已完成，2026-09-04）

- [x] dsh（984 commits）— 完成：`.superpowers/sdd/2026-09-01-newref/upstream-2026-09-04-dsh-findings.md`
  （10 候选：P0 egress 代理 → ω99-46；P1×4；P2×4；P1-raised 失败尝试结算 ×1）。
- [x] pi（447 commits）— 完成：`.superpowers/sdd/2026-09-01-newref/upstream-2026-09-04-pi-findings.md`
  （11 候选：P0×2 → ω99-44/45；P1×4；P2×5；另有 11 项 not-gap 核对表 + durable/Chord 实验
  轨道观察——整体不移植，盯 operation 原子性/deferred redemption/两阶段配对三件）。

（两支 findings 的候选裁决与 P1/P2 池全量见队列 105 号 §2/§3/§4。）
