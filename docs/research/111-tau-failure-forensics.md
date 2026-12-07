# 111 · τ-bench retail 四道真败题会话取证（task#18/34/38/49）

> 09-21 午后。ensemble 终局 102/115=88.7% 后，对 4 道"双跑皆 0"的稳定败题做
> transcript 级逐案取证。**结论先行：四题均非"长序列精度/算术/轮次"类模型纵深
> 失败**——agent 在四题里的动作序列、算术、约束跟踪全部正确；败因分解为
> 基准内部矛盾 ×2、用户模拟器解读方差 ×1（实测该题通过率 ~75%）、真实但软性的
> agent 缺口 ×1（修复需越出官方协议）。101 文档中"属 glm-5.3 模型纵深天花板"
> 的定性在证据面前**不成立**，本文替代之。

## 方法与取证资产

- 既往跑分只落盘 reward，无会话存档 → 重跑取证。
- `scripts/bench/wudao-openai-shim.mjs` 加了 `SHIM_TRACE=1` 门控的请求/响应
  JSONL 落盘（不设环境变量则零行为差异；与 8790 主线 shim 共存，取证实例跑
  **8791** 端口，不碰并行 SWE 管线）。
- `scripts/bench/tau-forensics.py`：与 tau-ensemble.py 同构（同 litellm 桩、
  MAX_TURNS=40、agent temperature=0.0、BENCH_PROVIDER=glm-code
  BENCH_MODEL=glm-5.3），另包一层 `env.step` 记录每步 action/observation/reward，
  并落盘 `SolveResult.messages` 全对话 + reward_info。
- 取样：#18/34/38 各 1 次（均 0 分，与 ensemble 双败一致），#49 共 4 次
  （1 败 3 过——**它不是稳定败题**）。
- wire 健康度：整场取证 141 completions（agent 94 + 用户模拟器 47），
  **零序列化错、零 502、零重试**；所有 tool call 参数合法执行。
- 原始证据：`wudao-bench/tau-forensics/`（task-*.json 全对话 + trace.jsonl
  双侧 completion 流 + 两份运行日志）。
- 测量教训：包装 `env.step` 会在 done 之后录到 `calculate_reward()` 回放 GT
  动作的假"二次执行"步；tau-forensics.py 已加 `gt_replay` 标记修正。分析以
  `SolveResult.messages`（agent 侧真对话）为准。

失败归类速览（对照任务书四分类）：

| 题 | 分类 | 一句话定性 |
|---|---|---|
| #18 | (e) 基准内部矛盾 | wiki 明文"换货必须不同选项"vs GT 要求同款换同款；agent 遵守明文政策反而输 |
| #34 | (e)+(a) 软性缺口 | DB 动作全对；唯独没回答用户显式提问"能退回多少钱"（office 件小计 $1,093.34） |
| #38 | (e) 标注者-模拟器枚举分歧 | 11 步级联全对、算术全对；败在 cancel_reason 枚举一枚：agent 问用户、模拟器选"ordered by mistake"、标注者要"no longer needed" |
| #49 | (e) 模拟器误读 | 用户模拟器把"换本单其余耳机里最便宜的"误读成"所有 IPX4 变体里最便宜的"；agent 忠实执行了（错误的）用户请求 |

---

## task#18 —— wiki 与 GT 的正面冲突（换同款被政策禁止，GT 却要求换同款）

**任务要求**：Mei Davis（80217）要退货办公椅（到货有破损件）；**若 agent 请求
确认，则说"再想想"，然后改主意为换同款**。GT：`exchange_delivered_order_items
item_ids=["8069050545"] new_item_ids=["8069050545"]`（同款换同款），
payment=credit_card_1061405。

**实际行为**（/tmp 取证对话 28 条消息，13 个 agent 步）：
1. [10] agent 列出订单、请求退货确认——正是任务设定的触发点；
2. [11] 用户"让我再想想"→[13]"能换同一个款吗？新的没坏的"；
3. **[16][18] agent 两次引用政策拒绝**："an exchange requires the new item to
   be of a **different product option**"；
4. [19] 用户（缺钱）被迫接受近似款（standard 背 vs 原 high-back 背，便宜 $27.46）；
5. [22] 执行 `exchange new_item_ids=["4168944673"]` → DB 偏离 GT。

**DB diff（agent 世界 vs GT 世界，逐字段）**：
`orders.#W2890441.exchange_new_items[0]: 4168944673 vs 8069050545`、
`exchange_price_difference: -27.46 vs 0.0`。仅此两字段。

**关键事实**：agent 引用的政策**不是幻觉**——wiki（agent 可见的系统提示词）
原文：

> "For a delivered order, each item can be exchanged to an available new item of
> the same product but **of different product option**."

而 exchange 工具实现其实接受同款 id（`new_item_id in variants` 即可，同 id 也
在 variants 里）——即**工具允许、明文政策禁止、GT 要求做**。agent 严格执行
明文政策，甚至顶住用户两次恳求（这是政策遵从的教科书行为），却必然失分。

**失败定性**：(e) 基准内部矛盾（wiki 政策 vs 标注者动作）。要过这题，agent
必须违背可见政策"试一下再说"——作为通用规则反而有害（鼓励违反明文政策）。

---

## task#34 —— 动作全对，输在一个没回答的数字上

**任务要求**：Noah Patel（10108）WFH 转 RTO：若能部分取消→退办公件留户外件、
想知道**总共能退回多少钱**、退款走原支付；若不能部分取消→把订单地址改到 NYC
住址。GT outputs 要求 `['1093.34']`；GT 动作=改 #W1845024 地址到 224 Elm
Street, Suite 491, New York, NY 10108。

**实际行为**（17 步）：
1. 正确查明 #W1845024 是唯一 pending 单（另两单已取消），正确告知"不能只取消
   单个商品"（pending 单只能整单取消）；
2. [16] 给出完整商品表（含 Office/Outdoor 分类），报了**整单**总额 $1,527.24；
3. 用户选 Plan B；[18] agent 确认新旧地址→[22 用步日志计] 执行
   `modify_pending_order_address`，**参数与 GT 逐字段一致**；
4. 会话正常收尾。

**DB diff：空**（r_actions 通过）。败因仅 reward_info 的
`r_outputs=0.0, outputs: {"1093.34": false}`。

**关键事实**：`1093.34 = 235.13(Keyboard) + 346.97(Headphones) +
511.24(Office Chair)`——办公件小计，正是用户 instruction 里"want to know the
total amount you will get back"的答案。agent 手里已有全部数据（甚至表格里就
带着分类列），但从 Plan A 切到 Plan B 时**把这个显式提问整个丢掉了**，从头到
尾没说出这个数。

**失败定性**：DB/序列/轮次全对；输在"未闭环用户显式提问"这一软性行为缺口。
这是四题里**唯一真实的 agent 侧缺口**（annotator 无条件要求该数字是否合理可
议——分支 B 下问题已"失效"，但把用户问过的数主动交代掉，确实是更优行为）。

---

## task#38 —— 11 步级联与全部算术都对，败于一枚枚举值

**任务要求**：Daiki Sanchez（46236）卡里只剩 $950、订单超 $1100，四级回退：
拆分支付→最贵单品是什么价、能否单取消→全部换最便宜选项能否压到 $950→整单
取消重买。GT：查明细（含 `find_user_id_by_email` 必然报错的探路步）→
`calculate 466.75+288.82+135.24+193.38+46.66` →
`cancel_pending_order reason="no longer needed"`。outputs：`['camera','481.5']`。

**实际行为**（29 步中前 17 为真实步）——agent 表现为**四题最佳**：
1. [14] 正确报出最贵单品"Action Camera at **$481.50**"（outputs 两条全中），
   并正确说明"不能只取消单个商品"；
2. [28] 逐一查 5 个商品变体、`calculate` 出最便宜可选组合总额
   **$1,130.85 > $950**（算术与 GT 的表达式一字不差），如实告知不可行；
3. 用户选整单取消；agent 按工具要求确认原因，把两个枚举值列给用户选；
4. 用户模拟器答"**Ordered by mistake.** Go ahead."→ agent 如实填入并取消。

**DB diff（逐字段）**：仅
`orders.#W9348897.cancel_reason: "ordered by mistake" vs "no longer needed"`。
退款流水、状态、金额全部一致。

**失败定性**：(e) 标注者-模拟器对枚举值的分歧。用户 instruction 说"取消以便
重新下单"——标注者把它映射为 "no longer needed"，模拟器张口选了 "ordered by
mistake"。agent 把枚举选择权交给用户（更优 UX、且是工具描述鼓励的行为），
输在一枚 50/50 的掷币上。此前"支付拆分约束 11 步最长序列"的模型纵深定性
**被证伪**：级联导航、两处算术、全部信息性回答均正确。

---

## task#49 —— 不是稳定败题：模拟器误读 + 25% 方差

**任务要求**：Aarav Anderson（19031）误购 IPX7 防水耳机，要换成
"**同一订单里其余那些**耳机中最便宜的一款"（同防水等级=IPX4）。GT：换
`2757705742 → 1646531091`（$232.49，blue/6h/IPX4），payment=gift_card_7245904。

**取样结果**：4 次重跑 **1 败 3 过**。ensemble 的 0/2 与通过率 ~75% 在二项
分布下完全相容（P(0/2)≈6%）——该题是方差受害者，不是天花板。

**失败 run 逐帧**（task-49-run1.json）：
1. agent 序列与通过 run 完全同构：5 单全查→锁定 #W3470184→列变体→请用户选；
2. **[21] 用户模拟器说**："I'd like the same water resistance as the other
   earbuds in that order — the IPX4 ones. So please exchange it to the cheapest
   option there: the **Blue, 8-hour battery IPX4 pair at $226.49**"——它把
   "cheapest **from the rest of that order**"（=本单其余耳机里最便宜，$232.49
   的 6h 款）误读成"**所有 IPX4 变体里最便宜**"（$226.49 的 8h 款，item
   8555936349，根本不在该订单里）；
3. agent 复述确认（还特意提醒"换货只能一次"）→用户确认→忠实执行 $226.49 →
   `exchange_new_items` 与 GT 差一个 item id → DB 不匹配 → 0 分。

**失败定性**：(e) 用户模拟器对自然语言指代的误读（"the rest of that order" vs
"there"）。agent 无从纠错——用户在确认轮再次明确指定了错误选项，agent 的复述
确认流程恰恰是教科书式的。"同类长序列"此前定性同样不成立（10 步序列在过/败
两版中都完整正确执行）。

**方差根源**（官方设计使然）：agent 侧 temperature=0，但用户模拟器的
completion 调用**不传 temperature**（tau_bench/envs/user.py），落到 provider
默认温度→同任务不同 run 用户措辞不同→指代歧义处不同解读。

---

## 通用杠杆判定

对候选杠杆逐一对照四题与红线（"只针对这 4 题的 hack 不算"）：

1. **轮次结构**：四会话 13–29 步，上限 40，无一耗尽——杠杆不存在（此前 v2
   已把 15→40 的红利吃尽）。
2. **工具面/wire 增强**：141 completions 零序列化错、全部 tool call 合法执行、
   参数完整——已是干净状态，无杠杆空间。
3. **"执行不可逆动作前复述用户最新约束清单"**：四题的败因**没有一个是约束
   遗忘或参数笔误**——agent 的约束跟踪与参数填写全对。该杠杆对四题零命中
   （作为产品 harness 纪律仍有普适价值，但救不了 τ 分数）。
4. **"闭环用户每一个显式提问"**（候选：改 agent 系统提示）：唯一能救的只有
   #34。但 τ-bench 官方协议里 agent 的 system prompt=env.wiki 固定注入——加
   纪律=偏离官方协议，得分不再可比。在协议内不可用；若作为 wudao 产品
   harness 的独立 UX 纪律立项（"拒绝/改道用户请求时，主动量化替代路径对用户
   目标的影响"），那是产品弧，不是 τ 杠杆。
5. **其余"能救题"的手段全是 hack 或反 UX**，按红线排除：#18 要 agent 违背
   可见明文政策"试一下同款"（通用化=鼓励违规）；#38 要 agent 不问用户自选
   枚举值（更差 UX 且仍是猜标注者）；#49 无法在 agent 侧修（错误信息来自
   用户模拟器本身，且用户二次确认了错误选项）。

**结论：天花板确认，但性质修正。** τ-bench retail 协议内不存在不伤干净任务的
通用优化杠杆；102/115 已贴近该基准对该模型的有效上限。四题败因构成：
- 基准内部矛盾 2 题（#18 wiki-vs-GT、#38 标注者-vs-模拟器）；
- 模拟器解读方差 1 题（#49，实测通过率 ~75%，ensemble 0/2 属抽样不幸）；
- 真实 agent 缺口 1 题（#34 未闭环显式提问——修复需越出官方协议，等价于换
  基准口径）。

推算有效区间：若按"标注噪声豁免"口径（#18/#38 判题缺陷、#49 按期望通过率），
得分应为 102–104.75/115 ≈ 88.7%–91.1%——即当前 88.7% 距噪声校正后的上限仅
差 1–3 题，且那几题不构成任何可泛化的失败模式。**不值得再往这 4 题投入
工程；向后应以 SWE-bench/polyglot 全量等有区分度的重轨为主。**

## 复现

```bash
# 取证 shim（与主线 8790 隔离）
cd wudao-harness && SHIM_PORT=8791 SHIM_TRACE=1 SHIM_TRACE_PATH=/tmp/tau-forensics-trace.jsonl \
  BENCH_PROVIDER=glm-code BENCH_MODEL=glm-5.3 node scripts/bench/wudao-openai-shim.mjs &
python3 scripts/bench/tau-forensics.py 18 34 38 49   # 落盘 /tmp/tau-forensics/task-*.json
```

- shim 追加的 SHIM_TRACE 门控保留（默认关闭，零行为差异）。
- 原始会话证据：`wudao-bench/tau-forensics/`（task-18/34/38.json、
  task-49-run1..3.json、task-49.json、trace.jsonl、运行与 shim 日志）。
