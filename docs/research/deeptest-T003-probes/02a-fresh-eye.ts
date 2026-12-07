// T003 新鲜眼探针 part A：formatUsd/fresh-eye N1-N4
// 维度：formatUsd 在 NaN/Infinity/负数时的渲染、F4 跨字段残留实际后果、
//      cacheIdentityEqual 空 model 双侧等、policy NaN/Inf fail-open 整链路

import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
  type CacheClockPolicy,
  type CacheClassification,
} from "./_core.ts";
import {
  formatIdle,
  ledgerCacheIdentity,
  renderColdCacheNotice,
  coldCacheResumeDecision,
} from "./_cache-clock-ledger.probe.ts";

let fails = 0;
const newFindings: { id: string; severity: string; note: string; repro: string }[] = [];
function ok(name: string, cond: boolean, detail: string) {
  if (!cond) fails++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name} :: ${detail}`);
}
function finding(id: string, sev: string, note: string, repro: string) {
  newFindings.push({id, severity: sev, note, repro});
  console.log(`[${sev.toUpperCase()}] ${id} :: ${note}`);
  console.log(`           repro: ${repro}`);
}

console.log("=== FRESH EYE A ===\n");

// N1: formatUsd 在 NaN/Infinity/负数 — 通过 renderColdCacheNotice 间接验证
console.log("--- N1: formatUsd boundary (renderColdCacheNotice 间接) ---");
{
  const cls: CacheClassification = {reason:"idle", confidence:"may_be_cold", idleSeconds:600};
  // 强行传畸形 estimate（core 路径不会产生，但 render 不校验）
  const cases: Array<[string, any]> = [
    ["NaN", {prefixTokens:100, coldCostUsd: NaN, warmCostUsd: 0, incrementalCostUsd: NaN}],
    ["+Inf", {prefixTokens:100, coldCostUsd: Infinity, warmCostUsd: 0, incrementalCostUsd: Infinity}],
    ["-Inf", {prefixTokens:100, coldCostUsd: -Infinity, warmCostUsd: 0, incrementalCostUsd: -Infinity}],
    ["neg", {prefixTokens:100, coldCostUsd: 0.005, warmCostUsd: 0.01, incrementalCostUsd: -0.005}],
    ["0", {prefixTokens:100, coldCostUsd: 0.005, warmCostUsd: 0.005, incrementalCostUsd: 0}],
  ];
  for (const [label, est] of cases) {
    const out = renderColdCacheNotice(cls, est, undefined);
    const sane = out === undefined
      || !(out.includes("NaN") || out.includes("Infinity") || /-\$/.test(out));
    console.log(`  ·  est=${label} -> ${JSON.stringify(out)}  (sane=${sane})`);
    if (!sane) finding(`N1_${label}`, "low", `renderColdCacheNotice 渲染畸形 estimate 时含 NaN/Infinity/负价`, `est=${label}`);
  }
}

// N2: F4 跨字段残留 → identity_changed 实际误判
console.log("--- N2: F4 cross-field residue actual consequence ---");
{
  const ledger = [
    {type:"model_change", model:"m1", provider:"p1", at:"t1"},
    {type:"model_change", model:"m2", at:"t2"}, // 缺 provider
  ] as any;
  const ledId = ledgerCacheIdentity(ledger);
  const curId: CacheIdentity = {model:"m2", provider:"p2"};
  console.log(`  ·  ledgerIdentity = ${JSON.stringify(ledId)}`);
  console.log(`  ·  currentIdentity = ${JSON.stringify(curId)}`);
  const eq = cacheIdentityEqual(ledId, curId);
  console.log(`  ·  cacheIdentityEqual -> ${eq}`);
  if (!eq) {
    const now = Date.now();
    const cls = classifyCacheClock(now, now-1000, ledId, curId);
    console.log(`  ·  classification = ${JSON.stringify(cls)}`);
    if (cls.reason === "identity_changed") {
      finding("N2", "med",
        "F4 跨字段残留 + provider 切换：model_change 缺 provider 行被误拼成「{新model, 旧provider}」，与 current「{新model, 新provider}」比较触发 identity_changed——而 session 从未显式发过 provider 切换。",
        "ledger=[m1/p1, m2]; current={m2, p2}");
    }
  }
}

// N3: cacheIdentityEqual 双侧空 model 的可疑等值
console.log("--- N3: cacheIdentityEqual both-empty model ---");
{
  const eq = cacheIdentityEqual({model:""}, {model:""});
  console.log(`  ·  eq({model:\"\"},{model:\"\"}) = ${eq}`);
  if (eq) finding("N3", "low",
    "cacheIdentityEqual({model:\"\"}, {model:\"\"}) === true — 两个「未设模型」被当相等。语义可疑（应该不等或视作未知），且与 `eq(\"\", {model:\"a\"}) === false` 不对称（空模型既当缺失又当合法值）",
    "cacheIdentityEqual({model:\"\"}, {model:\"\"})");
}

// N4: policy NaN/Infinity 整链路 fail-open
console.log("--- N4: policy NaN/Infinity fail-open across full chain ---");
{
  const clsCold: CacheClassification = {reason:"idle", confidence:"may_be_cold", idleSeconds:600};
  const clsWarm: CacheClassification = {reason:"idle", confidence:"warm", idleSeconds:60};
  const est = {prefixTokens:100_000, coldCostUsd:1, warmCostUsd:0.3, incrementalCostUsd:0.7};
  const cases: Array<[string, CacheClockPolicy]> = [
    ["NaN_minPrefix", {...DEFAULT_CACHE_CLOCK_POLICY, minimumPrefixTokens: NaN}],
    ["NaN_threshold", {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: NaN}],
    ["Inf_minPrefix", {...DEFAULT_CACHE_CLOCK_POLICY, minimumPrefixTokens: Infinity}],
    ["Inf_threshold", {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: Infinity}],
    ["0_minPrefix", {...DEFAULT_CACHE_CLOCK_POLICY, minimumPrefixTokens: 0}],
    ["0_threshold", {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: 0}],
    ["neg_minPrefix", {...DEFAULT_CACHE_CLOCK_POLICY, minimumPrefixTokens: -1}],
    ["neg_threshold", {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: -1}],
    ["NaN_floor", {...DEFAULT_CACHE_CLOCK_POLICY, idleFloorSeconds: NaN}],
    ["Inf_floor", {...DEFAULT_CACHE_CLOCK_POLICY, idleFloorSeconds: Infinity}],
  ];
  for (const [label, p] of cases) {
    // 测 classification：用 cold + policy
    const clsC = classifyCacheClock(Date.now(), Date.now()-600, undefined, undefined, p);
    // 测 offer：用 coldCls + est + policy
    const off = coldCacheOffer(clsC, est, p);
    console.log(`  ·  ${label.padEnd(16)}  classify=${JSON.stringify(clsC)}  offer=${JSON.stringify(off)}`);
  }
  // 重点确认 NaN 阈值：coldCacheOffer 在 NaN 阈值下仍 offer（fail-open）—— T002 §7.15 已钉
  const offNaN = coldCacheOffer(clsCold, est, {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: NaN});
  if (offNaN.offer) finding("N4a", "low",
    "policy.costThresholdUsd=NaN 时 coldCacheOffer fail-open（NaN < x 为 false，落到 offer:true）——已 T002 §7.15 钉住",
    "coldCacheOffer(coldCls, est, {...DEFAULT, costThresholdUsd: NaN})");
  // NaN floor：classify idle < NaN 为 false —— 跳过 warm 检查
  const clsNaNfloor = classifyCacheClock(Date.now(), Date.now()-600, undefined, undefined,
    {...DEFAULT_CACHE_CLOCK_POLICY, idleFloorSeconds: NaN});
  console.log(`  ·  NaN_floor classify=${JSON.stringify(clsNaNfloor)}`);
  // Inf threshold：incremental < Inf 为真 → offer false
  const offInf = coldCacheOffer(clsCold, est, {...DEFAULT_CACHE_CLOCK_POLICY, costThresholdUsd: Infinity});
  console.log(`  ·  Inf_threshold offer=${JSON.stringify(offInf)}`);
  if (!offInf.offer) finding("N4b", "info",
    "policy.costThresholdUsd=Infinity 时 coldCacheOffer 永 false（每次都被阈值拒）——语义安全但保守",
    "coldCacheOffer(coldCls, est, {...DEFAULT, costThresholdUsd: Infinity})");
}

console.log("\n=== part A done ===\n");