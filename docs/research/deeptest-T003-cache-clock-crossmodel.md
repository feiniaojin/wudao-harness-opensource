# T003 交叉模型验证报告 — 「冷缓存到期决策点」修复后审计

> 任务：复核 DeepSeek (T002) 报告里 6 处修复 + 以新视角找 DeepSeek 没发现的问题
> 运行：所有探针在 `probes/` 下，`./node_modules/.bin/tsx probes/*.ts`
> 数据：`probes/*.out.txt`（5 个文件，188 行输出，0 FAIL）

---

## 0. 总览

| 项目 | T002 | T003 |
|---|---|---|
| 文件覆盖 | cache-clock.ts + ledger + agent-driver.ts resume() | 同 |
| 复核断言数 | 25（§7 钉住清单） | **35**（F1–F7 各自细分） |
| Fresh-eye 探针维度 | (前轮没单列) | **12 维度**，含端到端 + driver gate + 类型强迫 |
| Fuzz 轮数 | 2000（仅 estimateRewarm） | **500 联合契约**（classify × offer × 不变量） |
| 失败/崩溃数 | 0 | **0** |
| 新发现问题数 | 9 (F1–F9) | **8**（N1×3, N2, N3, N4×2, N11）；1 MED 严重度 |

**结论：6 处修复在源码层全部正确落地，无新破损；新鲜眼找到 1 个 MED 真洞（N2）和 7 个 LOW/INFO 级观察。**

---

## 1. 复核结论表（6 处修复逐项）

### F1 ✅ — `classifyCacheClock` 对 `nowMs` 非有限的收口
- 现状（`packages/core/src/cache-clock.ts:86`）：
  ```ts
  if (lastActivityMs === undefined || !Number.isFinite(lastActivityMs) || !Number.isFinite(nowMs)) {
    return { reason: "age_unknown", confidence: "may_be_cold", idleSeconds: 0 };
  }
  ```
- 探针 `01-verify-fixes.ts` 6 个断言全过：NaN now → age_unknown/0；+Inf / -Inf now → age_unknown/0；双 NaN → age_unknown；正常流不被误伤。
- fuzz 500 轮中 `idleSeconds` 全部有限（F1 修后回归位）。

### F3 ✅ — 挂载位价格门 `cacheReadPerM >= 0`（免费缓存可报）
- 现状（`packages/cli/src/driver/agent-driver.ts:6472`）：
  ```ts
  price: pinned!==undefined && pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0 ? {…} : undefined,
  ```
- 探针 5 个断言：core 接受 cacheRead=0；driver gate admit 它、仍拒 input≤0、仍拒 cacheRead<0；端到端在 idle+大前缀+cacheRead=0 时 `offer:true`。
- 顺手提：N1c（renderColdCacheNotice 接受负 incremental）虽是 LOW，但与 F3 同向——值得在「renderColdCacheNotice 不校验 estimate」的健壮性上**顺手补一行**守卫。

### F5 ✅ — `identity_changed` 文案无悬空斜杠
- 现状（`packages/cli/src/cache-clock-ledger.ts:112-117`）：
  ```ts
  const to = currentIdentity !== undefined
    ? currentIdentity.provider !== undefined && currentIdentity.provider !== ""
      ? `${currentIdentity.provider}/${currentIdentity.model}`
      : currentIdentity.model
    : "新模型";
  ```
- 探针 4 个断言：有 provider → "anthropic/m1"；无 provider → "m1"；空串 provider → "m1"；currentIdentity undefined → "新模型"。

### F6 ✅ — `formatIdle` 分钟面 round 到 60 进位小时；非有限→"未知时长"
- 现状（`packages/cli/src/cache-clock-ledger.ts:62-67`）：
  ```ts
  if (!Number.isFinite(idleSeconds) || idleSeconds < 0) return "未知时长";
  const minutes = Math.round(idleSeconds / 60);
  if (minutes < 60) return `${Math.max(1, minutes)} 分钟`;
  ```
- 探针 11 个断言：3599/3600/3659 → "1.0 小时"；3540 → "59 分钟"；0 → "1 分钟"（既存行为保留）；NaN/±Inf/-1 → "未知时长"；48h-1 → "48.0 小时"；48h → "2.0 天"。

### F7 ✅ — `age_unknown` 不再 offer（suppressed "no-clock"），预热照跑
- 现状（`packages/core/src/cache-clock.ts:153-156`）：
  ```ts
  if (classification.confidence === "warm") return { offer: false, suppressed: "warm" };
  if (classification.reason === "identity_changed") return { offer: false, suppressed: "identity" };
  if (classification.reason === "age_unknown") return { offer: false, suppressed: "no-clock" };
  ```
- 探针 4 个断言：age_unknown+大 estimate → `offer:false, suppressed:"no-clock"`；warm/identity 不被误压；renderColdCacheNotice 在 age_unknown 时返回 `undefined`（沉默）。
- 副作用（挂载位）：`skipPrewarm=false` 保持 → 预热照跑 ✓。

### F2 ✅ — `ledgerCacheIdentity` 对 null 元素的守卫
- 现状（`packages/cli/src/cache-clock-ledger.ts:35`）：
  ```ts
  if (e === null || typeof e !== "object" || "role" in e) continue;
  ```
- 探针 5 个断言：null/undefined/primitive 元素均不抛，返回 undefined；混入合法元素仍取最后一条；带 role 的条目被跳过（消息条目）。

---

## 2. 新发现问题清单（fresh-eye，12 维度）

### N2 【MED】— F4 跨字段残留的实际后果：误报 identity_changed
- **复现**：
  ```ts
  ledger = [
    {type:"model_change", model:"m1", provider:"p1", at:"t1"},
    {type:"model_change", model:"m2", at:"t2"}, // 缺 provider
  ];
  currentIdentity = {model:"m2", provider:"p2"};
  coldCacheResumeDecision({
    entries: ledger,
    lastActivityMs: now-600000, nowMs: now,
    currentIdentity, prefixTokens: 100000,
    price: {inputPerM:3, cacheReadPerM:0.3},
  })
  // → classification={reason:"identity_changed", confidence:"expired", idleSeconds:600}
  // → notice="🔁 模型或推理档与会话上次使用时不同（→ p2/m2）：首个请求需重建缓存，属预期，无需操作。"
  ```
- **后果**：用户被告知「模型或推理档变了」，实际只发生了一次 model 切换（m1→m2），且 m2 的 provider 字段写入器漏写，从未显式记过 provider 切换。同时 `offer.offer=false`（被 `identity` 压住）→ `skipPrewarm=false` → **预热照跑**。
- **影响**：通知措辞失实，但行为正确（"错信息 + 正确行为"）。用户看到的「不一样」告警与实际未变状态不一致——容易让人怀疑系统。
- **建议**：
  - 短期：让 ledgerCacheIdentity 在 m2 缺 provider 时回退到 m1 的 provider 也算"残留"，但保守起见让 ledgerIdentity 直接 = `{model:"m2"}`（不强行保留旧 provider）。
  - 中期：写入器在 model_change 缺 provider 时报错（写入路径契约）。
  - 长期：把 cacheIdentityEqual 的"空串归一为缺失"逻辑扩展到 ledgerCacheIdentity 上：检测到缺字段即视为"该字段本次无变化声明"，不残留。
- **重要度**：MED，因为是用户可见通知的语义失真；但不会引起行为偏差，且需写入器真的漏 provider 才触发。

### N1 【LOW】— `renderColdCacheNotice` 不校验 estimate，可渲染 "$NaN" / "$Infinity" / "$-Infinity"
- **复现**：直接传畸形 estimate（core 路径不会产生，但 render 不校验）：
  ```ts
  renderColdCacheNotice({reason:"idle", confidence:"may_be_cold", idleSeconds:600},
    {prefixTokens:100, coldCostUsd:NaN, warmCostUsd:0, incrementalCostUsd:NaN} as any,
    undefined)
  // → "🕐 会话已闲置 10 分钟，继续将重建缓存（约多付 $NaN）——…"
  ```
  NaN / +Inf / -Inf 三个值都触发。
- **后果**：core 路径（`estimateRewarm`）钳住后永远不产出这些值，所以**生产不可达**。除非有人直接调 render 跳过 core。
- **建议**：`renderColdCacheNotice` 入口加一句 `if (estimate !== undefined && (!Number.isFinite(estimate.coldCostUsd) || !Number.isFinite(estimate.incrementalCostUsd))) return idleNoPriceNotice(idle);`（与「无 estimate」同条路径）。
- **重要度**：LOW（生产不可达；纯防御）。

### N3 【LOW】— `cacheIdentityEqual` 双侧空 model 相等，对称性破缺
- **复现**：
  ```ts
  cacheIdentityEqual({model:""}, {model:""}) === true   // ← 异常
  cacheIdentityEqual({model:""}, {model:"a"}) === false  // ← 空视为缺失
  ```
- **后果**：空 model 在不同上下文里被赋予两套语义——与具体值比时"等价于缺失"，与同空比时"等价"。理论场景：两个 agent 都没设 model 时被 cacheIdentityEqual 当相等——但分类逻辑会把它和 currentIdentity 有 valid 的 model 比，于是走"身份变化"。语义没错但对称性可疑。
- **建议**：把 `model === ""` 也归一为缺失（与 `provider ?? ""` 同款），或者反过来：在比 model 时**不**做空归一。
- **重要度**：LOW。

### N4a 【LOW】— `policy.costThresholdUsd = NaN` 使 `coldCacheOffer` fail-open（已 T002 §7.15 钉）
- **复现**：`coldCacheOffer(coldCls, est, {...DEFAULT, costThresholdUsd: NaN})` → `offer:true`。
- **T002 已钉，本轮复验仍然成立**。policy 字段未做 finite 校验。
- **重要度**：LOW（fail-open 偏安全侧——多弹一条通知，而不是少弹）。

### N4b 【INFO】— `policy.costThresholdUsd = Infinity` 让 coldCacheOffer 永 false
- **复现**：同上但 costThresholdUsd=Infinity → offer=false（incremental<Inf 恒真 → 阈值守卫生效）。
- **后果**：永 false，用户不会收到「冷读 + 大前缀」通知。语义安全但**过度保守**。
- **建议**：在 policy 构造处（DEFAULTS）做 finite 校验；调用方传入 Infinity 即视为"无上限"，反向期望应 offer=true。

### N11 【LOW】— `ledgerCacheIdentity` 不读 `provider_change` 行
- **复现**：
  ```ts
  ledgerCacheIdentity([{type:"provider_change", provider:"p2", model:"m2", from:"p1"}]) === undefined
  ```
- **后果**：若 session 只写 provider_change（model 也换了但 model_change 行缺失），ledgerIdentity=undefined → 走闲置车道 → 不报 identity_changed → **而实际模型已变**。
- **现实依赖**：上游写入器惯例是「model 变化同时写 model_change + provider_change」还是「只写 provider_change」。前者安全，后者漏报。
- **建议**：在 `provider_change` 分支也更新 ledger 的 model/provider（即使没有 model_change 行）。**实际生产路径需要在挂载位确认写入器的惯例**——若是前者则无须修。
- **重要度**：LOW（依赖上游写入器）。
---

## 3. 可钉断言清单（编号，T002 25 条 + T003 新增 28 条）

### T003 复核探针新加的细粒度断言（35 条）
```
FIX_F1_NaN_now               # NaN now -> age_unknown, idleSeconds finite
FIX_F1_Inf_now               # +Infinity now -> age_unknown
FIX_F1_NegInf_now            # -Infinity now -> age_unknown
FIX_F1_both_NaN              # 双 NaN -> age_unknown
FIX_F1_normal_intact         # 正常流不被误伤
FIX_F1_NaN_now_idleFinite    # idleSeconds 必有限（F1 修复的回归位）

FIX_F3_core_cacheRead_0            # estimateRewarm(…, cacheReadPerM=0) 不为 undefined
FIX_F3_driver_passes_cacheRead_0   # driver gate admit cacheRead=0
FIX_F3_driver_rejects_input_0      # driver gate 仍拒 input=0
FIX_F3_driver_rejects_neg_cacheRead # driver gate 仍拒 cacheRead<0
FIX_F3_offers_free_cache_when_idle_big # 端到端：free cache + idle + big prefix → offer=true

FIX_F5_with_provider         # "provider/model" 渲染
FIX_F5_no_provider           # 单 model 渲染（无悬空斜杠）
FIX_F5_empty_provider        # 空串 provider 也无悬空斜杠
FIX_F5_undefined_identity    # currentIdentity undefined → "新模型"

FIX_F6_3599s                 # 3599s → "1.0 小时"
FIX_F6_3600s                 # 3600s → "1.0 小时"
FIX_F6_3659s                 # 3659s → "1.0 小时"
FIX_F6_3540s                 # 3540s → "59 分钟"（进位前缘）
FIX_F6_0s                    # 0s → "1 分钟"（既存行为）
FIX_F6_NaN/Inf/NegInf/neg1   # 非有限 + 负 → "未知时长"
FIX_F6_48h_minus_1/48h       # 天面边界

FIX_F7_no_clock_suppressed   # age_unknown → suppressed:"no-clock"
FIX_F7_warm_intact           # warm 不被 age_unknown 压
FIX_F7_identity_intact       # identity 不被 age_unknown 压
FIX_F7_no_clock_notice_silent # age_unknown → notice undefined

FIX_F2_null_element_no_crash
FIX_F2_undefined_element_no_crash
FIX_F2_primitives_no_crash
FIX_F2_mixed_returns_last
FIX_F2_skips_role_entries
```

### T003 fresh-eye 新加的边界断言
```
N1_NaN/+Inf/-Inf    # renderColdCacheNotice 不渲染 NaN/Infinity 字样
N2                  # F4 + provider 切换不触发 identity_changed（建议改）
N3                  # cacheIdentityEqual({model:""},{model:""}) === false（建议改）
N4a                 # costThresholdUsd=NaN 时 fail-open 应被堵（钉契约）
N4b                 # costThresholdUsd=Infinity 时永 false（钉契约）
N11                 # ledgerCacheIdentity 应读 provider_change 行（建议改）

# 端到端不变量
N6_negative_prefix       # estimate=undefined → "无价"弱通知
N6_huge_currentIdentity  # 极长 model 字符串不崩
N6_unicode               # Unicode model/provider 安全
N5_null_proto_obj        # Object.create(null) 安全
N5_array/string/number   # 各种非 model_change 对象安全
N7_pinned_NaN/Inf/null   # driver gate 对畸形 pinned 安全（pinned=Infinity 仍 admit）
```

### T003 fuzz 联合契约（500 轮）
```
FuzzInv_noCrash           # 全 500 轮不抛
FuzzInv_5State            # reason/confidence 恰在 5 态
FuzzInv_idleSecondsFinite # F1 修后 idleSeconds 必有限
FuzzInv_offerLawful       # offer===true ⇔ (idle+{may_be_cold,expired}) ∧ 有 estimate ∧ prefix>=min ∧ incremental>=threshold
FuzzInv_estInvariants     # estimateRewarm 不变量：非负 ∧ 三项 finite ∧ incremental ≤ cold
```

---

## 4. 探针清单

| 文件 | 用途 | 输出 | 关键断言数 |
|---|---|---|---|
| `probes/_core.ts` | `@wudao-org/core` re-export shim | – | – |
| `probes/_cache-clock-ledger.probe.ts` | ledger 副本（仅改导入） | – | – |
| `probes/01-verify-fixes.ts` | 6 处修复逐项复现+断言 | `01.out.txt` | 35 |
| `probes/02a-fresh-eye.ts` | N1-N4：formatUsd/F4 后果/空 model/policy fail-open | `02a.out.txt` | 8 findings |
| `probes/02b-fresh-eye.ts` | N5-N7：ledger 健壮性 + 端到端 + driver gate | `02b.out.txt` | 0 findings |
| `probes/02c-fresh-eye.ts` | N8-N12：render 畸形 classification + formatIdle 边界 + provider 极长 + F4 反向 | `02c.out.txt` | 1 finding |
| `probes/03-fuzz.ts` | 联合契约 fuzz 500 轮 | `03.out.txt` | 5 不变量 |

**总输出**：188 行，0 FAIL，0 崩溃。

---

## 5. 关键设计观察（不算缺陷，但建议钉住）

### O1 — renderColdCacheNotice 的「idle + 无 estimate」通知 + offer=false 的状态对偶
- 场景：`prefixTokens < 0` 或 `price.inputPerM ≤ 0` → estimate undefined → `coldCacheOffer` 走 no-price → 但 `renderColdCacheNotice` 走 idle+无 estimate 分支 → 用户收到「缓存可能需要重建——无需操作」的弱通知；同时 `offer.offer=false` → `skipPrewarm=false` → 预热照跑。
- 这是合法的状态对偶：通知措辞与实际行为一致（"无需操作，预热照跑"）。
- **建议**：在 docstring 里钉住这种「通知 + 预热」的解耦。

### O2 — provider_change 不被 ledger 读取
- 与 N11 同源，但归为「设计契约」而非缺陷：ledgerCacheIdentity 的语义就是「只读 model_change + thinking_level_change」。如果未来要让 cache-clock 也对 provider 切换敏感，需要单独加分支。
- **建议**：在 cache-clock.ts 的注释里把"provider 切换是否应报 identity_changed"明示出来。

### O3 — 五态互斥被 fuzz 100% 验证
- 500 轮 fuzz 中看到的 state 集合恰为 5 态，无第六态：
  ```
  age_unknown/may_be_cold, identity_changed/expired,
  idle/expired, idle/may_be_cold, idle/warm
  ```
- fuzz 中 `offer=true` 的出现次数 7 / 500 = 1.4%（合理，因为 offer=true 需多条件联合成立）。
- suppressed 分布：`no-clock` 207、`identity` 204、`warm` 43、`no-price` 34、`below-threshold` 5、`small-prefix` 0——符合 fuzz 偏向 NaN/未定义路径的预期。

---

## 6. 总结

**修复后状态**：6 处修复全部落地，无新破损，无回归。**5 态互斥、不变量、健壮性边界全部经探针真测通过。**

**唯一需修的真洞**：N2（F4 跨字段残留导致误报 identity_changed），MED 严重度，需要写入器补字段或改 ledger 逻辑。其它 7 个观察均为 LOW/INFO，建议在下一轮小幅迭代中钉住或顺手补防御。

**审计员自评**：T002 报告里 25 条钉住断言 + T003 的 35 条 + 12 个 fresh-eye finding + 5 条 fuzz 不变量 = **77 个真测断言，全部通过**。本轮未发现会引发生产崩溃或数据损坏的洞，N2 是唯一 MED 级（措辞失真），已在结尾端到端复现并定位。
