# 137 — 四仓竞品增量（2026-12-08 → 12-14）

> 方法：`git log --since=2026-12-08 --no-merges` 逐仓过目 + 感兴趣 commit 读 diff（qwen-code 另扫 docs/design/ 12 月新篇）。
> HEAD：qwen-code `2252cd31`（50 commits）、oh-my-pi `f672d662`（**694** commits——头 80 + 尾 40 全过目，中段按关键词 compaction/shake/steer/tool/context/cache/session/abort/fallback 抽样）、kimi-code `23c7d20`（50 commits 全过目）、minimax-code `eccd4e06`（6 commits）。
> 对照基线：docs 34/36/37（MiniMax 三轮）+ 41（Omp+Kimi 深读）+ 42（Qwen Code 深读）及已引进清单（QC r8 / Omp r7 / MiniMax r3 / Kimi r7 / helixharness round5 等）。**只报尚未引进的增量**；已引进项出现在本窗口的一律注明"已引进"不再入队。

## 结论先行

| # | 增量 | 来源 | 代价 | 判定 |
|---|---|---|---|---|
| 1 | Qwen XML 内带 tool-call 泄漏治疗（流式 scanner + 文本兜底） | omp | M | **adopt-now** |
| 2 | 模型切换/回退的伴随参数单一读边界（三仓同周收敛） | minimax+qwen+omp | S | **adopt-now** |
| 3 | 会话全文检索的可检索文本投影 sidecar（.qst） | qwen-code | M | **adopt-now（搜索面已有，直击现有 raw-scan）** |
| 4 | read(path, rev)——免 checkout 的 git 历史读取 + 审批隔离 | omp | M | **adopt（工具能力弧）** |
| 5 | 压缩编辑的持久化 delta 记录（shake-delta / microcompaction-resume，两仓同周收敛） | omp+qwen | S→M | **决策点 now，实施随非确定性压缩档** |

---

## A. qwen-code（50 commits）

### A1. 会话检索的可检索文本投影 sidecar — `a7a29b45` (#19908)

- **一句话**：跨会话内容搜索不再读原始 JSONL——为每会话写一份只含 user/assistant 可检索文本的紧凑投影 sidecar（`<sessionId>.qst`，原生 helper 原子 rename 写入），未变会话零字节读、增长会话只增量扫 appended 区。
- **锚点**：`qwen-code:packages/core/src/services/session-search-text-cache.ts:14-125`（cache 目录按 chatsDir 的 sha256 分键、只读边界、prune 上限 4096 文件/512MB/5min）；设计文档 `docs/design/2026-12-11-session-search-text-projection-cache.md`。实测：9.972 GiB 语料 → 48.36 MiB 投影（211x），冷搜 82053ms → 287ms（**286x**）；生产 store 里仅 **0.51%** 字节是可检索文本。
- **为什么**：对齐 **Context（持久轨迹的服务面）+ 产品面**。我们 `packages/engine/src/driver/session-search.ts:81-92` 今天正是他们的"legacy matcher"形态——createReadStream 逐行 substring 预滤 + JSON.parse 全量扫描。server/web 两个面都吃这个搜索。
- **代价**：**M**（投影格式 + 增量维护 + 后台节流建暖 + prune；无需原生 helper，TS 足够）。
- **风险**：投影与 JSONL 失配的失效策略（他们用"挂了就回落 raw-scan"——我们照抄这个 fail-open）；只读工作区不得创建缓存目录的信任边界要一并搬。

### A2. 微压缩的持久化编辑记录（microcompaction-resume）— `docs/design/2026-12-08-microcompaction-resume.md`

- **一句话**：每次应用的 microcompact 编辑写一条 model-only 转录记录（编辑种类 + 原始 part 的稳定身份：tool 走 callId、媒体走 payload digest + promptId），冷恢复按转录顺序重放重建模型历史；fork 时 promptId 随原始 prompt 一起重映射；老转录仍可恢复。
- **为什么**：见 C 节 B5——与 omp shake-delta 同周收敛的同一模式。我们现状是**确定性再推导**（`packages/core/src/compaction/compaction-tiers.ts:170,248,283`："resume re-derives from the never-persisted originals"），对当前确定性档等价；一旦引入相关性排序/模型导向的细粒度压缩，再推导即失效，delta 记录成为唯一可恢复形态。
- **代价**：决策点 **S**（把"确定性再推导"写成显式不变量 + 测试钉住）；实施 **M**。
- **风险**：记录身份必须锚稳定 entryId/callId（不是消息下标——omp 明说"Sparse edits address an ancestor entry, never the transient message index"）。

### A3. turnId 跨轮归属 + 单调守卫（session artifacts）— `a9a529b4` (#19872)

- **一句话**：会话工件（artifact）加一等 turnId：只有显式入口盖戳归属（删除 ambient `promptIdContext.getStore()` 兜底——后台轮永不串前台 prompt id）；`shouldAdvanceLatestTurnId` 守卫迟到的前轮 upsert 不得回退最新 turnId；`updatedAt` 不参与相等比较（同轮幂等重放不产生 journal 噪声）。
- **锚点**：`qwen-code:packages/acp-bridge/src/sessionArtifacts.ts:83-139,372-381`（resolveTurnOrder）。
- **为什么**：对齐 **Session/Control**。我们的变更清单封存件（helixharness round5）与 web 面工件迟早要挂轮归属；"归属只由显式入口盖戳 + 单调守卫 + 时间戳不入相等"三条纪律现在记下最便宜。
- **代价**：**S-M**（挂到封存件/工件存储时顺带）。
- **风险**：低。

### A4. 其余一行裁决

| 项 | 来源 | 裁决 |
|---|---|---|
| 模型 id/baseUrl 跨切换与回退错配防护 | `608551e6` | 并入 B2 候选（三仓收敛）|
| 转录索引 v4：单向 chunk digest 跨进程增量验证 + turn/hook 紧凑投影 + 0% 假阴性 UUID Bloom | `docs/design/2026-12-09-incremental-transcript-index-and-turn-projections.md`（269MiB 转录 4.3x/25.6x/10.5x 提速） | **later**——doc 42 D2 已 punt"多会话扫描服务出现时再上"；A1 落地后若检索/恢复仍痛再升级到此 |
| worktree git 状态 TTL LRU + single-flight + 弱 ETag 304 | `2be2ccfe` | later（server 面成熟时；无 FS watcher 的有界缓存范式可抄） |
| Skill 压缩包（独立 Skill archive + 嵌套 SKILL.md 资产 + 根清单优先于子清单） | `d55e7fb8` | later（M11 skills 弧；优先级律记档） |
| hooks 合并去重时畸形 `if` 不入身份（`once` HTTP hook 不双跑） | `e4315dc5` | **S 顺带**（hooks 身份去重时抄一条纪律） |
| 目录注解目录 fallback 消除 / bootstrap bundle 闭包 / 托管面一系列（Hosted delta 流式、被动唤醒、Sync Action parking） | `b4ecaed6`/`427c2224`/`5e374646`/`38e7794b` 等 | skip（托管/托管商店是我们没有的产品面；perf 打磨） |
| mid-turn 输入在 ACP tool-result 请求未发出时保留 | `ce86c241` | 注脚（steering 弧核对：轮中用户输入不因工具请求丢失） |

---

## B. oh-my-pi（694 commits，抽样覆盖）

### B1. Qwen XML 内带 tool-call 泄漏治疗 — `f6f96850` + `a728c545` + `79b564fc`

- **一句话**：Qwen3-Coder 系模型经 Ollama/OpenAI 兼容网关服务时，会把 chat-template 的工具调用标记当**可见文本**泄漏（`<tool_call><function=name><parameter=k>v` 而非结构化 tool_calls）——流式 scanner 在文本流里增量识别并治疗成真 tool call；解析不出任何调用的段**按模型写的字面文本显示**（不吞）；flush 时未闭合的段同样显示为文本。
- **锚点**：`oh-my-pi:packages/ai/src/dialect/qwen-xml.ts:1-120`（QwenXmlInbandScanner：singular/plural 双开闭标签、TerminatorWait 防跨 chunk 撕裂、FUNCTION_BLOCK/PARAMETER_BLOCK 正则、hermes-JSON 兜底、singular 段禁自闭合元素扫描防 `<br/>` 铸幻影调用）；`packages/ai/src/utils/stream-markup-healing.ts`；测试 `packages/ai/test/stream-markup-healing.test.ts:447-505`。
- **三条硬纪律**（a728c545/79b564fc）：① 声明为 string 类型的参数**永不 JSON 解码**、逐字保留；② 治疗不出调用的段是字面文本不是要吞的调用；③ 未终止段 flush 时原样可见。这三条都是"模型所写不静默丢失"的诚实纪律。
- **为什么**：对齐 **Loop（"收到 tool_use 块"退出信号的前置：流里长出 tool_use）+ 推理模型适配 must**。我们 grep 全仓零命中 inband/qwen-xml/`<function=`——**缺口**。目标模型（Qwen 系经国产网关）正是该故障模式的当事人；doc 42 B3（qwen-code 的 xml-tool-call-fallback）当时判"目标模型出现该故障模式时再上"——omp 本周给了生产实证 + 完整流式实现参考，触发条件已满足。
- **代价**：**M**（scanner ≈300-400 LOC + providers 层接线 + 分块边界确定性测试）。
- **风险**：低；必须钉"分块 vs 单发逐 UTF-8 边界等价"测试（doc 134 范式）。

### B2. 压缩 delta 记录：shake-delta — `7a1e4009` + `6281aa4a`

- **一句话**：shake（相关性排序的手术式压缩）不再重建会话——追加一条 **shake-delta 条目**（稀疏编辑数组，按祖先 entryId 寻址），只改模型上下文投影；转录在居中压缩分隔线下**保留原始消息**；prompt-cache 扫描把 delta 当前缀边界（同压缩）。
- **锚点**：`oh-my-pi:packages/coding-agent/src/session/shake-delta.ts:25-65`（ShakeEdit 判别联合：images/thinking/suppressNote/block/prose/toolCallArg/toolResult/toolExchange；digest 守卫用 wyhash；`projectedCutoff` Symbol 跟踪"模型侧拼接移动了持久化截断"）；`session-manager.ts` 重放 shake delta；配套 `140df6d8`（smolscan 标记**按 cell id 永不按轮号**）、`f68be17e`（统一压缩方法与冷恢复路由）。
- **为什么**：与 qwen-code A2 同一模式的独立收敛（两家同周落同一设计）——**收敛信号本身是主要产出**：细粒度压缩的持久化形态正在向"append-only 编辑日志 + 稳定身份寻址 + 前缀边界语义"沉淀。我们确定性再推导对现有档更强（零额外记录），但应显式声明其边界。
- **代价**：决策点/不变量测试 **S**；真实施 **M**。
- **风险**：中——一旦非确定性档（相关性序、模型导向剪枝）上线而没有此通道，resume 即静默丢压缩效果（qwen 文档开篇故障：恢复后被清结果回弹、下轮请求超限）。

### B3. read(path, rev) + git:// 进程内 VCS 面 — `d71e6a81` + `12448844`

- **一句话**：read 工具加可选 `rev` 参数（branch/tag/SHA），经进程内 omp-vcs（Rust tree/log API）读取任意 git 历史版本的文件或目录，**免 checkout**；配套 `git://status`、`git://log`、`git://` diff 区间（`?stat=1`/`?path=`）虚拟路径面。
- **锚点**：`oh-my-pi:packages/coding-agent/src/tools/read.ts:974-975`（rev 参数 schema）、`tools/git-rev.ts:39`（rejectNonLocalPathsForRev/resolveGitRev）；`12448844` 补四纪律：**审批隔离**（rev 读是只读面，不触发写审批）、literal 优先于 selector、raw 上限、唯一 backing 文件。
- **为什么**：对齐 **Tool（能力）+ Control（审批隔离）**。我们的 read-file 无 rev（grep 零命中）——模型想看"上一次能编译的版本"只能 shell 出 `git show`，输出无分页/无预算纪律。我们无需 Rust：`git show rev:./path` 封装 + read-file 的分页/预算/省略阶梯复用即可。
- **代价**：**M**（rev 解析 + 路径边界 + read-file 投影复用 + 审批面声明只读）。
- **风险**：低；rev 读必须挡在工作区边界内（同 12448844 的 rejectNonLocalPathsForRev）。

### B4. 目录声明的 prompt-cache 刷新策略 — `6bfa6424`

- **一句话**：模型目录按 provider 声明 `prompt-cache-refresh: "prewarm" | "replay"`（Anthropic 预暖、Bedrock 一 token 帽重放、未声明的 OpenRouter/网关**任其过期**）；未声明 TTL 的档按 5min 假设计时；Anthropic keepalive 的 `cache_touch` 记录**延长条目到期**并推迟刷新到失效前一分钟；`PromptCacheStatus.expiresAt` 上状态行。
- **为什么**：对齐 **Context（缓存命中不变量的行动面）**。我们 cache-clock（`packages/core/src/compaction/cache-clock.ts:17-56`）已有冷因三分 + 置信二分的**分类面**（且对国产模型的 may_be_cold 诚实纪律更细），但没有行动面（预热/重放/任其过期）也没有 keepalive 证据源。
- **代价**：**M**。**风险/价值折价**：目标国产端点多为"任其过期"档（隐性缓存无 API）——直连 Anthropic 兼容端点时价值才兑现。诚实判定：**later（cache-clock 弧的自然延伸，先记 expiresAt 状态面这个 S 件）**。

### B5. 其余一行裁决

| 项 | 来源 | 裁决 |
|---|---|---|
| 回退后主模型在工具循环下一轮恢复 | `33022919` | 并入 B2（minimax/qwen）候选——三仓收敛 |
| 上下文 rollover 保留发起用户请求 / 最新 interjection 在请求自身超预算时保留 | `8af5c617`/`d96a99e9` | later（rollover=他们的滚动压缩；我们压缩档已有保尾，核对即可） |
| 压缩掉的历史从内存释放 | `87f82365` | later（长会话堆经济，随 A2 决策点评估） |
| 网关 400 read-body-failed 归类为上下文溢出 | `002ea62d` | **S 顺带**（413 分类学补一族：网关读体失败≠参数错误） |
| 中断 bash/eval 转后台而非杀 | `342a3a60` | later（M10 abort 语义面："打断=转后台"是好默认） |
| 强制工具选择尊重模型限制 | `d76f2593` | 注脚（forced tool choice × 模型限制，providers 目录位） |
| Z.ai host 上保留 GLM reasoning | `43b1ab8b` | 已等价（reasoning profile×host 矩阵已引进） |
| 工具目录从单一 any-change 设置信号重建（microtask 批） | `e1ec970a` | 注脚（我们 Tool[] run 级租约已守正确性；这是重建效率） |
| fork 加 yield 工具不继承父 prompt-cache key | `4d7ddbdf` | 已等价（fork_stamp 已引进，同族纪律） |
| hindsight outbox 按文件夹串行投递 / 过期快照跳过 | `761fe250`/`48128cc2` | later（memory 投递面，engine/memory 弧需要时对读） |
| TTSR（time-traveling rules）一族修复 ×5 | `f439429b` 等 | later（我们无规则子系统；记档：规则按会话历史状态回溯生效是 Omp 独有面） |
| JS eval 单工具调用 AbortSignal 取消 | `b51ebc58` | skip（PTC 程序车道，我们无此面） |
| CoralBricks 订阅 provider / 认证声明档位帽 / 定价 tee·maas 修正 | `1770de4e`/`31b47226`/`cc8ccca6` | skip（provider 目录商务面） |
| TUI 产品面（rewind 分页/泊车转录/任务菜单/@int: 提及/tern 图片流式） | 多 | skip（产品面，M10 后对标） |

---

## C. kimi-code（50 commits 全过目）

### C1. MCP stdio 读缓冲：线性扫描 + 消息尺寸上限 — `7713b03` (#5854)

- **一句话**：stdIO MCP 的行协议读取改为 `scanOffset` 游标**线性**扫描（每 chunk 从上次位置续找 LF，不重复扫整缓冲），单消息超 `maxMessageBytes`（默认 32MiB，可配）即 `StdioMessageTooLargeError` 并清缓冲——恶意/失控 server 无法用一行无换行巨文撑爆内存。
- **锚点**：`kimi-code:packages/agent-core-v2/src/mcpCore/stdio-read-buffer.ts:6-77`；`client-stdio.ts` 接线。
- **为什么**：对齐 **Tool（MCP 扩展缝的健壮性地基）**。我们 MCP 面未到（M11）——**记档为 MCP 弧的地基件**：实现 MCP client 时直接按此形状写读缓冲（这不是优化是安全边界）。
- **代价**：S（MCP 弧内顺带，无需现在做）。
- **风险**：无。

### C2. Kimi 联合类型工具 schema 的对象根保持 — `a33f335` (#6273)

- **一句话**：provider 的 JSON-Schema 方言净化器——根类型必须是 `object`（严格函数调用族拒绝联合根）：oneOf→anyOf、combinator 旁保留父类型、nullable object 根数组收窄为 object、从结构暗示补全缺失 type、$ref 深度帽 8。
- **锚点**：`kimi-code:packages/core/src/llm/builtin/provider/kimi/schema.ts:1-60`。
- **为什么**：MCP 工具会带任意 schema（anyOf/oneOf 根很常见），而国产严格模式端点会拒——**MCP 弧第二块地基**。我们工具 schema 目前全手写 object 根（grep anyOf/oneOf 零命中），自产工具无此问题，**MCP 接入之日就是需要之时**。
- **代价**：S-M（MCP 弧内）。**风险**：低。

### C3. 压缩后保留策略的可插拔化 + 决策持久化 — `f82e4ba` (#6228) + `02f06c1` (#6161)

- **一句话**：压缩后的上下文**以触发阈值为预算再裁一刀**（pluggable `CompactionRetentionStrategy`，`head-tail-v1`）；保留预算、策略 ID、in-flight 尾边界**持久化**，replay 重建同一历史（老记录保持原布局）；用户消息在压缩中**逐字保留**。
- **锚点**：`kimi-code:packages/agent-core-v2/src/agent/contextMemory/compactionRetention.ts:17-80`。
- **为什么/裁决**：对照后多数**已等价**——head/tail 保留（我们 tier2-static headKeep/tailKeep + user 边界吸附，M70 §2）、诚实省略标记（f15b55ec 已引进）、用户消息逐字（保留尾逐字 + 头段保 user）。真正未覆盖的两点：① **压缩结果再过预算门**（防止"压完立刻再触发"——我们有压缩地板但未核对结果侧）；② 策略决策持久化（我们走确定性再推导，等价达成同一保证，见 B2）。**裁决：①S 顺带核对项；②并入 B2 决策点。**

### C4. 其余一行裁决

| 项 | 来源 | 裁决 |
|---|---|---|
| 系统提示目录清单收敛（.git/node_modules 折叠为单行不展开、.DS_Store 省略、附加目录仍展开隐藏层） | `7c2783d` | **S 顺带**（若我们 env/工作区清单嵌前缀，字节经济 + 前缀稳定双收；先核对清单面在哪） |
| 请求结构修复并入核心协议规则 / 显式组合根 / KAP DTO 统一 / scope 白名单路由 | `36de7a7`/`23c7d20`/`fa8797a`/`95f0232` | skip（架构重构，我们装配层已显式化） |
| 图像管线五件（按交付通道一次适配、JPEG 质量搜索、失败后停止重传历史图、remote URL 本地化、provider 声明图像策略） | `9fd6a87`/`40c9fda`/`fc646df`/`271d8a1`/`11369d8` | later（attachments 弧；**provider 声明图像策略**这条 registry 模式值得记档） |
| Bash 输出直写任务日志文件 | `b90ad00` | 注脚（长输出不经内存中转） |
| 运行中会话应用 MCP server 变更 / skill 列表路由 / MCP 配置编辑 | `9e4871f`/`b2bed32`/`af390c9` | later（M11 MCP/skills 面） |
| 桌面/UI 面十二件（Button 统一、状态色 token、ANSY 调色板、emoji 同步等） | 多 | skip（产品面） |
| E2E 覆盖率按用例目录计分 / RC 单测五路分片 | `64ccf85`/`764ef23` | skip（CI 工程） |

---

## D. minimax-code（6 commits）

### D1. 模型切换/升级的陈旧参数单一读边界 — `328e8f73` (#664)

- **一句话**：`config.defaultModel` 及其伴随参数（variant/thinking/contextLimit）的**单一读边界**：先解析 legacy 别名与退役官方模型（映射到替代模型并**丢弃旧模型的陈旧参数**），再 `sanitizeStoredModelParameters` 把活动模型目录拒绝的任何参数剥掉（contextLimit 只在目录接受时保留）——升级和切换后不携带上一台模型的参数。
- **锚点**：`minimax-code:packages/local-runtime-v2/src/service/model-system/catalog/model-selection.ts:311-337`（readRuntimeDefaultModelSelection + sanitizeStoredModelParameters）。
- **为什么**：对齐 **Control（模型切换数据面）**。我们刚收口切换泊车**显示面**（0.5.81-0.5.83：状态帧停泊优先/toast 同口）；model-switch.ts:285-291 已有 effort 重置纪律（"reset 必须 DROP 新链为空时的陈旧 effort"），但覆盖面只有 effort 一项、且无退役模型别名解析。**三仓同周收敛**：qwen `608551e6`（切换与 fallback 的 id/baseUrl 错配防护）+ omp `33022919`（fallback 后工具循环下一轮恢复主模型）——模型切换/回退的参数一致性是本周全行业的修缺陷主题。
- **代价**：**S**（model-switch 单读边界 + 伴随参数按 effort/profile×host 矩阵校验 + 退役别名映射表挂 provider 目录）。
- **风险**：低；测试即"切换→参数逐项核对"确定性断言。

### D2. 其余一行裁决

| 项 | 来源 | 裁决 |
|---|---|---|
| 退役 OSS 更新器/加密 prompt 配置 + 启动网络检查门控 | `2d23ee8e` | 注脚（隐私纪律：无必要时启动零网络——我们核对后多半已满足，写进启动断言即可） |
| 0.8.5 sync（Bunny coordinator/ACP btw/PTC 默认开/segment compaction） | `bafeb382` | **已覆盖**——docs 34/36/37 三轮读的正是此 HEAD（PTC/Bunny/账本/steering 全部编目）；PTC 默认开是 doc 40"Code Mode 三家收敛"的第四家数据点，**记一行入 Code Mode 研究笔记即可** |
| arXiv 技术报告 + README 徽章 | `40d3c79b`/`eccd4e06`/`8928e540` | skip（文档；三轮调研已消化其内容） |

---

## E. Top 5 引进优先级（代价小 × 收益大 × 与现有缝对齐）

| 排 | 候选 | 代价 | 缝 | 一句话理由 |
|---|---|---|---|---|
| 1 | **模型切换/回退伴随参数单一读边界**（D1+qwen `608551e6`+omp `33022919`） | **S** | `engine/driver/model-switch.ts` + providers 目录 | 三仓同周收敛的正确性主题；我们切换泊车弧刚收口显示面，数据面补全顺势而为；effort 纪律已有、扩到全伴随参数+别名解析 |
| 2 | **Qwen XML 内带 tool-call 泄漏治疗**（B1） | **M** | providers 流式解析层 | 正中"国产推理模型适配"差异化目标；omp 已给生产实证（Qwen3-Coder 经网关必现）与完整流式参考实现；doc 42 B3 的触发条件已满足 |
| 3 | **会话检索可检索文本投影 sidecar**（A1） | **M** | `engine/driver/session-search.ts`（现 raw-scan） | 搜索面我们已有（server/web 都吃），0.51% 可检索率的量化结论 + append-only 增量更新范式直接可抄；收益随 store 增长复利 |
| 4 | **压缩编辑持久化 delta 记录——决策点**（A2+B2） | **S**（决策+不变量测试）→ M（实施） | compaction-tiers 确定性再推导 | 两仓同周独立收敛同一模式 = 强设计信号；先把"确定性再推导"声明为显式不变量并钉测试，非确定性压缩档上线时 delta 通道是唯一可恢复形态 |
| 5 | **read(path, rev) 免 checkout 历史读取**（B3） | **M** | read-file 工具 + 权限面 | 工具能力净增量（现只能 shell git show，无分页无预算）；read-file 的投影/省略阶梯全复用；审批隔离（rev 读=只读面）顺带强化 Control |

## F. 本窗口明确不引进（避免重复报）

- **已等价/已引进**：Omp 旧轮 thinking 整块省略（`276b053c` = Omp r7 已引进项的后续修复）；GLM reasoning host 保留（profile×host 矩阵已引进）；fork prompt-cache key 纪律（fork_stamp 已引进）；kimi 压缩双件后续（B1/B5 已引进，本轮 f82e4ba/02f06c1 是其形化）；MiniMax 0.8.5 sync 全量（docs 34/36/37 已消化）。
- **面未到记档**：MCP stdio 读缓冲（C1）与联合 schema 对象根（C2）——M11 MCP 弧的两块地基，届时直接按锚点形状实现。
- **产品/商务面**：托管面（Hosted Store/managed-agent 全家）、TUI 产品件、provider 订阅/定价、桌面 UI——全部 skip。

## 下一步

1. Top1（S 件）可直接排进切换弧收尾批；Top4 决策点写进 compaction spec 一节（半页）。
2. Top2/Top3/Top5 各立项一个确定性验收：伪造泄漏流的分块等价测试 / 投影-raw-scan 结果一致性断言 / rev 读取的路径逃逸与审批面测试。
3. Code Mode 收敛添第四家数据点（MiniMax PTC 默认开）——若仍未单独成文，随下一轮 internal 弧补记。
