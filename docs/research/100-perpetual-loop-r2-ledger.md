# 100 — 永续迭代测试回路 R2 台账（2026-09-17）

> 深度测试循环：给 wudao-harness 派真实开发任务 → 评价执行质量（不只看输出，
> 还看提示词/上下文/缓存等中间状态）→ 只修真正的 bug/技术债/架构问题。
> 方法：wire 级抓包（/tmp/wudao-wire-proxy.mjs 本地转发代理，tee 请求体与
> 原始 SSE）+ 会话 JSONL 考古 + 复现对照。

## R2 任务裁定

| 任务 | 内容 | 裁定 | 备注 |
| --- | --- | --- | --- |
| R2-T004 | 递归栈溢出 bug 修复（→迭代实现） | ✅ 优 | 迭代实现 + 语义回归钉（对拍原递归 −5..200 + 非整数）+ 百万级压测；接口契约不变注释 |
| R2-T005 | 多文件 TODO 应用（7 源文件+测试） | ✅ 优 | DI 模式、防御性拷贝、22 测试全绿；一次会话完成，缓存 95.5% |
| R2-T006 | 安全代码审查（3 注入点，只析不修） | ⚠️ 见下 | 任务提示词自相矛盾（"给出修复"vs"不要修复"），模型推理空转 ~5.9k 字符后终判"只析"；终答被 provider 早停截断 |

## R2-T006 截断定谳（不是 harness bug）

现象：单次模型调用，reasoning 5904 字符完整，content 60 字符处戛然而止
（"## 1. 命令注入 —— `runCommand` 直接执行传"），stopReason="stop"，8.2s。

证据链：
1. 引擎哨兵在场（openai-engine ω99-44）：EOF 无终止语义会抛
   TruncatedStreamError 走重试梯——JSONL 里有真实 finish_reason="stop"，
   说明 wire 上到达了合法终止标记，不是断流。
2. 同提示词复现（wire 代理抓包对照）：5 次调用、完整分析、正常落盘
   （22.9s，review 0 建议）——非确定性 → provider 侧瞬时异常（deepseek-v4-flash
   服务端早停），harness 按协议正确处理。
3. 结论：不修引擎。记为指纹数据点（门控自改进回路的 failure fingerprint
   素材：`reasoning 长 + content 极短 + 中途断词 + stopReason=stop`）。

## 冷提示词解剖（wire 抓包 req2，真请求）

一次性 run 首调 77,169 字符 ≈ 19.3k token（provider 实计 ~23.3k）：

| 成分 | 字符 | 占比 | 说明 |
| --- | --- | --- | --- |
| tools JSON（78 个） | 106,410 | ~75% | 浏览器 22 + computer 12 + 文档套件 16 + MCP 5 + cron/watch/monitor/agents/memory… |
| system prompt | 9,562 | ~9% | 含 MCP/peer/computer 尾节 + skills 清单 |
| superpowers SessionStart 注入 | 3,702 | ~3.5% | 插件钩子（using-superpowers 全文） |
| 用户消息 | 447 | <1% | 任务本体 |

裁定：**架构裁决项，不今晚动刀**。buddy 产品面（内置 Excel/PPT/computer）
是主线，全量挂载是产品决策；但 schema 膨胀（task 4607 字符、computer_drag
3942、replace_xlsx 3816…）是真实技术债——瘦身需 A/B 评行为回归，走队列。
可先行项（后续弧）：(a) 旁路降级 preset 已缩小 side-lane 面（MD-A 已落）；
(b) schema 饮食弧（去冗余 description 例句，保行为契约）；(c) 前端分层
（one-shot/CI 可选精简面）。M24 注记：tools 前缀会话内字节稳定，缓存后
边际成本≈0，主成本=每会话一次冷转 + 工具选择稀释。

## 本轮修复

- ✅ **one-shot run_stats 不落盘**（真 bug，已修 @91556acc）：one-shot 结算
  只打 stdout，TUI/web 走 driver settle 落 run_stats_receipt——两套结算
  不一致，resume/考古/探针监督对 one-shot 全盲。修法：同形泛型条目
  await 落盘（防 exit 竞速），不受 --quiet 门（数据层完整原则）。
  E2E 钉真 CLI spawn（WUDAO_E2E=1 门）2 例全绿 + 邻域 4 文件 98 例全绿。

## 已知未修（池）

- 工具面 schema 饮食（见上，需 A/B）。
- 探针基础设施 gate pin 迁移未完（brand 串/泳道路由），0.4.1 发版阻塞项。
- helper 侧调（会话命名）每次 run 2 次 ~800 token（max_tokens=256）——
  可缓存化/合并，收益小，观察。

## R3-T003 执行记录（自我分析=监督回路首收，2026-09-17）

任务：glm-5.3 审计自家会话 JSONL（T006 原始截断会话），4m53s/8 调用。

**回路成立**：模型审计者独立复现了人工定谳的同一根因族——「一次零交付
run 被记录成了成功」（60 字符截断 + 5904 字符 reasoning 倒挂 +
stopReason 失真 + 零工具调用解释不了工作区文件），并归纳为「记录层缺
少载荷完整性的诚实标注」。这正是门控自改进回路（指纹→提案→回放门→
人准）的提案流素材——监督 agent 盯 wudao 的终极形态首证可行。

**六项提案的初裁**（入池待正裁）：
1. 截断显式化（truncated:true + contentOriginalLength）——T006 案里
   provider 亲发 finish_reason=stop，重标 provider 事实不可行；但
   「stop+极短 content+长 reasoning」指纹检测器可做（探针面）。
2. 交付完整性守门（承诺 N 条实际 0 条）——启发式脆，先走指纹池。
3. **消息行补 ts/usage/runId**——真数据层缺口（现 JSONL 消息行无时间
   戳），涉 formatVersion/M24 序列化，独立弧正裁。
4. 上限常量入 wudao_meta（contentCap 等）——小弧。
5. 提示词消歧——测试方（我）的 T006 提示词自相矛盾所致，非 harness。
6. 导出可回放性自检（工具产物集 vs 磁盘终态）——cmd-footprint/217 收
   据已盖大半，缺「覆盖不了打标」面，池。

## R3 计划（复杂度升级）

1. 长会话压缩（100+ 轮 / 塞满上下文）→ 验证 cheapest-first 管线与
   M24 断裂归因标注（cold turn expected 是否如约出现）。
2. 并发多泳道（主+brother 同时跑任务）→ 验证 lane 隔离/租约不互踩。
3. 自我分析任务（让 wudao 分析自己的会话 JSONL）→ 闭环监督回路素材。

## R3-T001 执行记录（2026-09-17，压缩压力）

方法：沙箱 global home 把 deepseek-v4-flash contextLength 钉 40k
（触发阈 0.8×40k=32k），五份 17KB 密文中文章节的任务。

**管线面全部按设计工作**：
- autocompact 两次触发，stdout 如约打 ♻️ compacted context
  (cold turn expected)，缓存命中率下探 65.1%/59.8% 且归因标注
  [冷：boundary]——M24 断裂归因纪律可观察、可审计。
- 压缩死亡螺旋断路器（CompactionThrashError）正确止损：上下文两次
  在 ≤2 轮内回填即停自动压缩，exit 1——不烧死循环。
- 收据新可见：cacheDebtTokens 355.3k——压缩经济学首次按 run 落盘。

**揪出真 bug（已修 @075a0557）**：run 中途异常时 one-shot 跳过全部结算
——已执行工具结果丢失（JSONL 留孤儿 tool_use，resume 修成 UNKNOWN
结局）、run_stats_receipt 不落、搜索索引不 flush。修法：runPass 武装
emergencySettle 闭包，调用点 catch 持久化+aborted 收据+rethrow。
真模型复跑实证：ch5 结果落盘（6→7 tool 行）、aborted:true 收据在场、
exit 1 不变。

**模型侧观察（非 harness）**：模型声称 chapter-3.md 夹带 system_note
注入（夹具 grep 证明干净）——上下文高压下的混淆/幻觉，行为正确
（拒执行不可信内容）但归因错误；记指纹素材。

## Provider 面（2026-09-17 用户令）

用户给了智谱 key：kimi/minimax/glm 三家可用（anthropic wire），
**全部必须 claude-code:headers persona**（minimax 原缺失已补）。三家
冒烟全绿（glm 10.0s / minimax 2.3s / kimi 13.5s）。观察：anthropic
线缓存数字缺面（"缓存 --"）——cache_read/cache_creation 字段映射待查，
入池。R3 起测试矩阵可跨 provider 撒。

## R3-T002 执行记录（并发+provider 矩阵，2026-09-17）

方法：同工作区两并发 one-shot（deepseek + glm-code）。

**并发数据面干净**：两会话文件互不缠绕，deepseek 侧正常完成。B 侧 404
定谳（solo 复现推翻并发假说→真根因三层）：
1. 仓库树 .env 三钉（WUDAO_API_KEY/BASE_URL/MODEL）从 cwd 向上自动加载，
   静默劫持 --provider 切换：glm-code·deepseek-v4-flash 打到 DeepSeek
   URL → 404 零归因。
2. **已修 @398838de**：① 选型哨兵——旗标/env 钉的模型 ∉ 所选 provider
   目录且无网关覆盖 → 选型时刻 fail-fast（网关豁免/空目录自定义/profile
   缺省三形零触，钉守住）；② --model 旗标——显式越过 .env 劫持（旗标 >
   env > profile 缺省），端到端验证 glm-5.3-flash 可用。
3. .env 端点钉在 dev 树内无法用旗标越过（env-URL 是文档化网关模式）——
   本树测试用 /tmp 工作区或 env -u；产品用户树无此 .env，无此坑。

**顺带收口（0.4.0 欠账）@420710cc**：断点续跑/重试横幅退役弧只删了
JSX 留下死代码与五份红钉（286/289/202/204/276）——死件全清+钉件迁移，
web 全套 2067/2067 绿。文件行数棘轮随迁（index.ts 2162→2193 外提
one-shot-settle.ts；agent-driver 6545→6559 workspace 恢复弧 +14）。
