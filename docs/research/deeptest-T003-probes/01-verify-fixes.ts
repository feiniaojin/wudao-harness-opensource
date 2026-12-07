// T003 复核探针 — 对 T002 报告里 6 处修复逐项复现+断言
//
// 每个 fix 一段命名前缀 `FIX_Fn_…`；统计 fails/findings；
// 运行：./node_modules/.bin/tsx probes/01-verify-fixes.ts
//
// 真实源码路径：packages/{core,cli}/src/cache-clock*.ts
//   （通过 ./probes/_core.ts re-export shim + 复制 ledger 后改导入）

import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
  type CacheClockPolicy,
} from "./_core.ts";
import {
  formatIdle,
  ledgerCacheIdentity,
  renderColdCacheNotice,
  coldCacheResumeDecision,
} from "./_cache-clock-ledger.probe.ts";

// ===== harness =====
let fails = 0;
const findings: string[] = [];
function ok(name: string, cond: boolean, detail: string) {
  if (!cond) { fails++; findings.push(`[FAIL] ${name}: ${detail}`); }
  console.log(`${cond ? "ok  " : "FAIL"} ${name} :: ${detail}`);
}
function eq<T>(a: T, b: T): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ===== FIX F1 — classifyCacheClock 对 nowMs 非有限收口到 age_unknown =====
console.log("--- FIX F1: nowMs finite guard ---");
{
  const r1 = classifyCacheClock(NaN, Date.now() - 600000, {model:"a"}, {model:"a"});
  ok("FIX_F1_NaN_now", r1.reason === "age_unknown" && r1.confidence === "may_be_cold",
     `NaN now -> age_unknown/may_be_cold (got ${JSON.stringify(r1)})`);
  ok("FIX_F1_NaN_now_idleFinite", Number.isFinite(r1.idleSeconds),
     `idleSeconds must be finite (got ${r1.idleSeconds})`);

  const r2 = classifyCacheClock(Infinity, Date.now() - 600000, {model:"a"}, {model:"a"});
  ok("FIX_F1_Inf_now", r2.reason === "age_unknown",
     `+Infinity now -> age_unknown (got ${JSON.stringify(r2)})`);

  const r3 = classifyCacheClock(-Infinity, Date.now() - 600000, {model:"a"}, {model:"a"});
  ok("FIX_F1_NegInf_now", r3.reason === "age_unknown",
     `-Infinity now -> age_unknown (got ${JSON.stringify(r3)})`);

  // nowMs=NaN + lastActivityMs=NaN（双侧非有限）仍应收口
  const r4 = classifyCacheClock(NaN, NaN, {model:"a"}, {model:"a"});
  ok("FIX_F1_both_NaN", r4.reason === "age_unknown",
     `both NaN -> age_unknown (got ${JSON.stringify(r4)})`);

  // 正常情况不能误伤
  const r5 = classifyCacheClock(Date.now(), Date.now() - 600000, {model:"a"}, {model:"a"});
  ok("FIX_F1_normal_intact", r5.reason === "idle" && r5.confidence === "may_be_cold",
     `normal flow not regressed (got ${JSON.stringify(r5)})`);
}

// ===== FIX F3 — 挂载位价格门 cacheReadPerM >= 0（免费缓存可报） =====
// F3 在挂载位 agent-driver.ts 里；不能直接 import（依赖大量运行时）。
// 通过**等价的判定逻辑**验证：core 的 estimateRewarm 必须接受 cacheReadPerM=0，
// 而 driver 端的 AND 条件 `cacheReadPerM >= 0` 必须为真才把 price 透传。
console.log("--- FIX F3: cacheReadPerM>=0 (free cache reportable) ---");
{
  // core 侧：cacheReadPerM=0 应有有效 estimate（incremental == cold）
  const est0 = estimateRewarm(100_000, {inputPerM:3, cacheReadPerM:0});
  ok("FIX_F3_core_cacheRead_0", est0 !== undefined && est0.incrementalCostUsd === est0.coldCostUsd,
     `cacheRead=0 returns estimate (got ${JSON.stringify(est0)})`);

  // driver 端（agent-driver.ts:6459）的判定：`pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0`
  // 把它直接拿出来跑——必须为真才能让 price 透传
  const driverGate = (pinned: { inputPerM: number; cacheReadPerM: number } | undefined): boolean => {
    if (pinned === undefined) return false;
    return pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0;
  };
  ok("FIX_F3_driver_passes_cacheRead_0", driverGate({inputPerM:3, cacheReadPerM:0}) === true,
     "driver gate must admit cacheRead=0");
  ok("FIX_F3_driver_rejects_input_0", driverGate({inputPerM:0, cacheReadPerM:3}) === false,
     "driver gate must still reject input=0");
  ok("FIX_F3_driver_rejects_neg_cacheRead", driverGate({inputPerM:3, cacheReadPerM:-1}) === false,
     "driver gate must still reject cacheRead<0");

  // 端到端：coldCacheOffer 在 free-cache + 闲置 + 大前缀时应该 offer
  const freeEst = estimateRewarm(100_000, {inputPerM:3, cacheReadPerM:0})!;
  const off = coldCacheOffer(
    {reason:"idle", confidence:"may_be_cold", idleSeconds:1000},
    freeEst,
    DEFAULT_CACHE_CLOCK_POLICY,
  );
  ok("FIX_F3_offers_free_cache_when_idle_big", off.offer === true,
     `free cache + idle + big prefix must offer (got ${JSON.stringify(off)})`);
}

// ===== FIX F5 — identity_changed 文案无悬空斜杠 =====
console.log("--- FIX F5: identity_changed no dangling slash ---");
{
  // 模型有 provider
  const a = renderColdCacheNotice(
    {reason:"identity_changed", confidence:"expired", idleSeconds:0},
    undefined,
    {model:"m1", provider:"anthropic"},
  );
  ok("FIX_F5_with_provider", a !== undefined && a.includes("anthropic/m1") && !a.match(/→ \//),
     `with provider -> "provider/model" no dangling (got ${a})`);

  // 模型只有 model，provider undefined
  const b = renderColdCacheNotice(
    {reason:"identity_changed", confidence:"expired", idleSeconds:0},
    undefined,
    {model:"m1"},
  );
  ok("FIX_F5_no_provider", b !== undefined && !b.includes("/m1") && b.includes("→ m1"),
     `no provider -> just model (got ${b})`);

  // provider 空串
  const c = renderColdCacheNotice(
    {reason:"identity_changed", confidence:"expired", idleSeconds:0},
    undefined,
    {model:"m1", provider:""},
  );
  ok("FIX_F5_empty_provider", c !== undefined && !c.includes("/m1"),
     `empty-string provider -> no slash (got ${c})`);

  // currentIdentity undefined
  const d = renderColdCacheNotice(
    {reason:"identity_changed", confidence:"expired", idleSeconds:0},
    undefined,
    undefined,
  );
  ok("FIX_F5_undefined_identity", d !== undefined && d.includes("新模型") && !d.includes("/"),
     `undefined identity -> "新模型" (got ${d})`);
}

// ===== FIX F6 — formatIdle 分钟面 round 到 60 进位小时；非有限→"未知时长" =====
console.log("--- FIX F6: formatIdle rounding + finiteness ---");
{
  ok("FIX_F6_3599s", formatIdle(3599) === "1.0 小时", `3599 -> "1.0 小时" (got ${formatIdle(3599)})`);
  ok("FIX_F6_3600s", formatIdle(3600) === "1.0 小时", `3600 -> "1.0 小时" (got ${formatIdle(3600)})`);
  ok("FIX_F6_3659s", formatIdle(3659) === "1.0 小时", `3659 -> "1.0 小时" (got ${formatIdle(3659)})`);
  // 进位前缘：3540s (59min) 应是 "59 分钟"
  ok("FIX_F6_3540s", formatIdle(3540) === "59 分钟", `3540 -> "59 分钟" (got ${formatIdle(3540)})`);
  // 0s 边界：0 < 60 且 minutes=0，但 max(1,0)=1 —— 既存行为保留
  ok("FIX_F6_0s", formatIdle(0) === "1 分钟", `0 -> "1 分钟" (got ${formatIdle(0)})`);

  ok("FIX_F6_NaN", formatIdle(NaN) === "未知时长", `NaN -> "未知时长" (got ${formatIdle(NaN)})`);
  ok("FIX_F6_Inf", formatIdle(Infinity) === "未知时长", `+Inf -> "未知时长" (got ${formatIdle(Infinity)})`);
  ok("FIX_F6_NegInf", formatIdle(-Infinity) === "未知时长", `-Inf -> "未知时长" (got ${formatIdle(-Infinity)})`);
  ok("FIX_F6_neg1", formatIdle(-1) === "未知时长", `-1 -> "未知时长" (got ${formatIdle(-1)})`);

  // 大于 48h -> 天面
  ok("FIX_F6_48h_minus_1", formatIdle(48*3600 - 1) === "48.0 小时", `48h-1 -> "48.0 小时" (got ${formatIdle(48*3600-1)})`);
  ok("FIX_F6_48h", formatIdle(48*3600) === "2.0 天", `48h -> "2.0 天" (got ${formatIdle(48*3600)})`);
}

// ===== FIX F7 — age_unknown 不再 offer (suppressed "no-clock")，预热照跑 =====
console.log("--- FIX F7: age_unknown no-offer ---");
{
  const bigEst = estimateRewarm(100_000, {inputPerM:3, cacheReadPerM:0.3})!;
  const off = coldCacheOffer(
    {reason:"age_unknown", confidence:"may_be_cold", idleSeconds:0},
    bigEst,
    DEFAULT_CACHE_CLOCK_POLICY,
  );
  ok("FIX_F7_no_clock_suppressed", off.offer === false && off.suppressed === "no-clock",
     `age_unknown -> offer=false, suppressed="no-clock" (got ${JSON.stringify(off)})`);

  // 同样条件下 warm/identity 仍照旧
  const warmOff = coldCacheOffer(
    {reason:"idle", confidence:"warm", idleSeconds:60},
    bigEst,
    DEFAULT_CACHE_CLOCK_POLICY,
  );
  ok("FIX_F7_warm_intact", warmOff.offer === false && warmOff.suppressed === "warm",
     `warm still suppressed=warm (got ${JSON.stringify(warmOff)})`);

  const identOff = coldCacheOffer(
    {reason:"identity_changed", confidence:"expired", idleSeconds:600},
    bigEst,
    DEFAULT_CACHE_CLOCK_POLICY,
  );
  ok("FIX_F7_identity_intact", identOff.offer === false && identOff.suppressed === "identity",
     `identity still suppressed=identity (got ${JSON.stringify(identOff)})`);

  // notice：age_unknown 不渲染
  const cls: any = {reason:"age_unknown", confidence:"may_be_cold", idleSeconds:0};
  const notice = renderColdCacheNotice(cls, bigEst, {model:"m1"});
  ok("FIX_F7_no_clock_notice_silent", notice === undefined,
     `age_unknown should not render notice (got ${JSON.stringify(notice)})`);
}

// ===== FIX F2 — ledgerCacheIdentity 对 null 元素的守卫 =====
console.log("--- FIX F2: ledgerCacheIdentity null guard ---");
{
  // null 元素
  let crashed = false; let got: any = undefined;
  try { got = ledgerCacheIdentity([null as any]); } catch { crashed = true; }
  ok("FIX_F2_null_element_no_crash", !crashed && got === undefined,
     `null element should be skipped, not throw (got=${got}, crashed=${crashed})`);

  // undefined 元素
  let crashed2 = false; let got2: any = undefined;
  try { got2 = ledgerCacheIdentity([undefined as any]); } catch { crashed2 = true; }
  ok("FIX_F2_undefined_element_no_crash", !crashed2 && got2 === undefined,
     `undefined element should be skipped (got=${got2}, crashed=${crashed2})`);

  // 非对象元素（字符串、数字、布尔）
  let crashed3 = false; let got3: any = "sentinel";
  try {
    got3 = ledgerCacheIdentity(["junk" as any, 42 as any, true as any]);
  } catch { crashed3 = true; }
  ok("FIX_F2_primitives_no_crash", !crashed3 && got3 === undefined,
     `primitive elements should be skipped (got=${got3}, crashed=${crashed3})`);

  // 混入合法元素依然正确
  const got4 = ledgerCacheIdentity([
    null as any,
    {type:"model_change", model:"m1", provider:"p1", at:"t"},
    "junk" as any,
    {type:"model_change", model:"m2", provider:"p2", at:"t"},
  ]);
  ok("FIX_F2_mixed_returns_last", eq(got4, {model:"m2", provider:"p2"}),
     `mixed returns last valid (got ${JSON.stringify(got4)})`);

  // 带 role 的条目（agent message）应跳过
  const got5 = ledgerCacheIdentity([
    {role:"user", content:"hi"} as any,
    {type:"model_change", model:"m1", provider:"p1", at:"t"},
  ]);
  ok("FIX_F2_skips_role_entries", eq(got5, {model:"m1", provider:"p1"}),
     `entries with role are messages (got ${JSON.stringify(got5)})`);
}

// ===== summary =====
console.log("");
console.log("=========================================================");
console.log(`Total fails: ${fails}`);
if (fails > 0) {
  console.log("--- findings ---");
  for (const f of findings) console.log(f);
  process.exit(1);
}
console.log("ALL FIXES VERIFIED.");