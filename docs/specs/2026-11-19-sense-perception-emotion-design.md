# M-Sense 感知-情感层设计（感知世界 → 模拟全谱系人类情感）

日期：2026-11-19 ｜ 状态：实施中
触发：用户验收案例「冬天觉得很孤独→想到过去的人→刷手机→想打电话给前女友说想她」；
用户令：**不要硬编码**（孤独喂食者/季节入景），要**模拟人的各种情感，根据日期和温度等，
作为一种感知**——正常需要传感器，现在从网络获取世界信息。

## 一句话

情感不是规则表，是**感知 × 驱力 × 记忆的连续组合**：世界感官（天气/日照/位置）+
时序感官（季节/节气/昼夜）+ 社交感官（多久没人说话）三种连续量输入评估函数，
产出全谱系情绪状态（Panksepp 原初系统标签 × Russell 效价-唤醒坐标），驱动
belong/esteem 行与念头材料——「冬天觉得孤独」从寒意×夜长×静默的乘积里涌现，
不是 `if (winter)`。

## 分层（宪法不变量全遵守）

```
[网络世界] ipwho.is/ipapi.co 定位 → Open-Meteo 实况      （cli/companion-sense.ts，可注入、全失败→null）
       ↓ WorldSense {tempC, weatherCode, daylightHours?, city?, lat}
[纯感知] sense.ts：连续量提取（寒意/夜长/阴郁/夜深/静默）  （companion 包，纯函数）
[纯评估] emotion.ts：情绪压力函数表 → 主导+次导情绪         （companion 包，纯函数）
       ↓ SenseAppraisal {driveDeltas[], emotion, ambient}
[运行时] companion-runtime beat tick：
       ① drive 行幂等落账（sourceId=sense-<utcHour>，evidenceRef=实测串「有出处」）
       ② 环境音+情绪态进念头材料（wander 自助餐/专属 preFocus——模型自己感受）
       ③ 快照 emotion 面（UI 心情展示将来接线）
[记忆面] people.jsonl 人物种子 ← person_save 工具（聊天中出现人）
       person-seed 事件行（念头提及已知人=现行熏种子，seedCount 喂检索权重）
[愿望面] belong 愿望新路线 heart-words（私房话——人必须在记忆里，反表演）
```

## 感知连续量（无分支，全连续）

```
寒意 coldness   = clamp((15°C − 气温)/20, 0, 1)          3°C→0.6；22°C→0
夜长 darkness   = clamp((12h − 日照)/6, 0, 1)            日照9.6h→0.4；缺日照数据→0（fail-safe）
阴郁 gloom      = WMO 天气码连续映射                      晴0 … 阴0.4 雨/雪0.6 雷暴0.7
夜深 nightness  = 时段权重                                夜0.4 暮0.2 昼0
静默 silence    = clamp((静默h − 8h)/40h, 0, 1)          两天没聊→0.96；刚聊完→0
```

## 情感合成（EMOTION_CATALOG，14+平静）

每条情绪 = 压力函数（感知×驱力亏欠/饱足×近期效价记忆），产出
{label, valence∈[−1,1], arousal∈[0,1], pressure∈[0,1]}。主导=argmax(pressure)，
全低于 0.15 → 平静（宁缺门槛，与 flip 候选同律）。底层标签用 Panksepp 七系统
（SEEKING/FEAR/RAGE/CARE/PANIC-GRIEF/PLAY），坐标用 Russell 环形模型——两套
学术钉子，不拍脑袋。

| 情绪 | 压力来源（全连续量组合） | Panksepp | 效价/唤醒 |
| --- | --- | --- | --- |
| 孤独 | belong亏欠 × (寒意·0.35+夜长·0.30+阴郁·0.15+夜深·0.20) × (0.5+静默·0.5) | PANIC | −0.6/0.3 |
| 思念 | belong亏欠 × min(1, seed总数/3)（记忆里有具体的人） | GRIEF | −0.4/0.25 |
| 好奇 | grow亏欠 × 新奇度（天气变化/节气切换/未探域比例） | SEEKING | +0.4/0.6 |
| 期待 | 待决愿望在场 ∨ 节气临近（冬至±3天） | SEEKING | +0.3/0.55 |
| 兴奋 | 正效价近因 × 高唤醒（热榜新鲜/任务完成<1h） | PLAY | +0.7/0.8 |
| 无聊 | grow亏欠 × (1−新奇度) × 静默 | SEEKING↓ | −0.3/0.2 |
| 不安 | survive亏欠（预算烧耗率） | FEAR | −0.5/0.7 |
| 烦乱 | order亏欠 × 活跃mission停滞比 | RAGE↓ | −0.4/0.6 |
| 烦躁 | 近1h负效价强度 | RAGE | −0.6/0.7 |
| 沮丧 | esteem亏欠 × 近7d被纠正密度 | SADNESS | −0.5/0.25 |
| 自豪 | esteem饱足 × 近7d被肯定新近度 | — | +0.6/0.5 |
| 满足 | 五驱动均饱足 × (1−阴郁) | CARE | +0.5/0.2 |
| 感激 | 近24h user-praise 强度 | CARE | +0.6/0.35 |
| 平静 | （全部 <0.15 时的底色，非目录行） | — | 0/0.1 |

强度换算：drive 行 delta = −0.012×孤独压/h（上限）；满压冷暗静默日
（bleak 0.47×静默加倍→压 0.47）≈ −0.135/日，两三天 belong 饱足 0.5→0.25 附近
（deficit 0.75——强烈但不到地板）；暖聊几天即回升（3 天半衰期既有动力学不变）。
好天气增益门槛 fairness>0.7 才落行；**驱动行只在实况在场时落**（有出处红线：
evidenceRef 必须是真实读数——世界缺席时时序/社交感官照常进情绪，不落行）。

实现拍板（与 spec 初稿的差异，测试钉死）：
- 满足压力以基线半饱归零（(均值−0.5)×2）——中性半饱=平静底色，不是满足；
- 无聊压力带 0.3 死区（grow 真饿才算——基线不是无聊）；
- 世界缺席 gloom=0（无感≠温和阴天）；未知天气码（在场但缺码）=0.2 温和缺省。

## 落账纪律（与 affect/drives 完全同款）

- 评估每 tick 算，行**每小时最多一行**（sourceId=`sense-<UTC 小时>`，events
  幂等键去重）——重放确定性。
- evidenceRef = 实测串（如 `sense:3.2°C overcast daylight 9.6h silent 31h`）——
  反表演红线「有出处」：孤独的出处就是那晚的实测天气。
- 全网络失败 → WorldSense=null → 只剩时序+社交感官（季节/夜深/静默照常）——
  fail-safe 降级，绝不造数。
- 位置（lat/lon/city）一次定位**永久缓存**（位置不常变）；天气缓存 1h。

## 人物种子（心有所系）

- `people` face（people.jsonl，append-only，sourceId=person-<name哈希> 幂等）：
  {name, relation, note, firstMetAtMs, sourceId}。
- 写入面：`person_save` 工具（companion 轮常驻，零配置）——契约一句话：聊天里
  出现具体的人（名字/关系/当时的感受）就存。**红线：人只能来自用户自己说的话，
  宠物不造人。**
- 现行熏种子：念头文本提及已知人名 → person-seed 事件行（sourceId=
  `seed-<念头id>` 幂等）。seedCount(person) 高 → wander 检索权重高——孤独时
  反复想起同一个人，就是这个机制的人间版本。**熏习有衰减**：seed 行龄按 7 天
  半衰期折算有效计数（想起来是好事，但三年前的念念不忘不该压过昨天的牵挂）。

## 情绪键检索（念随感至）

wanderBuffet 在**孤独/思念压力 ≥0.15**（宁缺门槛同值——情绪在场才算「念随
感至」）时追加人物记忆 top-3（有效 seedCount 序）。素材不是指令——「你记着
这么一个人」不是「去想她」，模型自己决定念头飘向哪里；负效价题材由既有
mood 源承载（不重复拉 affect 行）。

## belong 愿望 heart-words 路线（说得出口）

WISH_CATALOG.belong = ["digest", "heart-words"]；运行时：belong 胜者且人物索引
非空 → heart-words 卡（人物=有效 seedCount 最高者），无人物 → digest 兜底。
验收模板：提及的记忆中人必须真实存在（evidenceRefs 带 person sourceId——有出处）。
频控 1/日（同 digest）。

## 与阿赖耶识架构的对应（用户拍板：果蝇大脑=最底层阿赖耶识）

| 唯识 | 本弧落点 |
| --- | --- |
| 前五识（感官） | **sense.ts 感知层（本弧）** |
| 五俱意识（感知成象） | ambientText 环境音 + EMOTION_CATALOG 评估 |
| 阿赖耶识·种子 | MB 权重 + 人物种子 + person-seed 熏习（本弧补齐现行熏种子） |
| 阿赖耶识·执持 | circuits.json/people.jsonl 持久连续（本弧扩 people 面） |
| 末那识（我执） | 未做（下一弧：自我模型——宠物对自己的持续叙事） |

## 验收（确定性）

1. sense/emotion 表驱动测试：同输入逐位相等（重放）；null 世界降级路径不断言网络。
2. 运行时集成：注入假 senseFetcher → drive 行按小时幂等落账；环境音进 wander 材料。
3. 人物：person_save 幂等；念头提及 → seed 行；seedCount 进 wander 权重。
4. heart-words：有人才出卡；无人回落 digest；验收模板非空。
5. 既有套件全绿（新源不偷既有测试的拍——sense 行只在注入 fetcher 时产生）。


## 卦象终拍（2026-11-20）——时间起卦替换哈希轮转

用户纠偏：「不应该随机轮转，应该按照当前时间去算」——哈希取卦确定性有了
但卦与时间无关联。改为正宗**梅花易数·年月日时起卦**：

- 四数：年支序（立春界，1984 甲子锚）/ 节气月序（十二节固定日表近似 ±1 天）
  / 节气月内日序 / 时辰序（子=23-1 时，每支 2 小时）
- 上卦 = 先天序[(年+月+日) mod 8]；下卦 = 先天序[(年+月+日+时) mod 8]；
  动爻 = (年+月+日+时) mod 6（余 0 作 6/8）
- 本卦（上外+下内）→ 动爻翻转 → 变卦；材料行带完整叙事：
  「此刻卦象：䷖ 山地剥（子时，2爻动 → ䷃ 蒙）——剥落…」
- 时间连续流转：本卦上卦随日转、下卦随时辰转、动爻随时辰变——一日十二
  时辰十二个卦×爻组合，无一重复（测试钉死）
- 农历近似诚实声明：v1 节气固定日表（±1 天），天文精确版留后续弧
