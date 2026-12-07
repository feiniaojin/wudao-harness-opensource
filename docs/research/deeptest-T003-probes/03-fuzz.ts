// T003 fuzz 探针：classifyCacheClock + coldCacheOffer 联合契约
// T002 跑 estimateRewarm 2000 轮（pre 修）；T003 跑联合契约 500 轮（post 修）
//
// 断言：
//   1. 不抛异常
//   2. reason/confidence 五态互斥：只能落在 (age_unknown/may_be_cold)|(identity_changed/expired)|(idle/warm)|(idle/expired)|(idle/may_be_cold)
//   3. idleSeconds 必有限（修 F1 后）
//   4. offer===true 当且仅当 classification 是 idle+{may_be_cold,expired} + 有 estimate + 大前缀 + 过阈
//   5. estimateRewarm 的不变量：非负、三项 finite、incremental ≤ cold（已 T002 验证；此处再 spot-check）

import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
  type CacheClockPolicy,
  type CacheClassification,
  type ColdCacheOffer,
  type RewarmEstimate,
} from "./_core.ts";

// ===== RNG =====
function mulberry32(seed: number) {
  return function() {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(0xC0DEC0DE);
function pick<T>(arr: T[]): T { return arr[Math.floor(rand() * arr.length)]; }
function randFloat(): number {
  // 偏向「真实场景」的对数分布 + 极端值
  const r = rand();
  if (r < 0.05) return NaN;
  if (r < 0.10) return Infinity;
  if (r < 0.15) return -Infinity;
  if (r < 0.20) return 0;
  if (r < 0.25) return -1;
  if (r < 0.30) return Number.MAX_SAFE_INTEGER;
  if (r < 0.35) return -Number.MAX_SAFE_INTEGER;
  if (r < 0.40) return 1e300;
  if (r < 0.45) return 1e-300;
  // 否则均匀 [0, 1e9]
  return rand() * 1e9;
}
function randInt(): number {
  const r = rand();
  if (r < 0.10) return Math.floor(rand() * 1e6); // 0..1e6（模拟 token 估算）
  if (r < 0.15) return Math.floor(rand() * 1e12);
  if (r < 0.20) return Math.floor(rand() * 1e6) - 1e6; // 负
  return Math.floor(rand() * 1e9);
}
function randIdentity(): CacheIdentity | undefined {
  const r = rand();
  if (r < 0.10) return undefined;
  const opts: CacheIdentity[] = [
    {model:"m1", provider:"p1", reasoningEffort:"low"},
    {model:"m1", provider:"p1"},
    {model:"m1"},
    {model:"m2", provider:"p1"},
    {model:"m2", provider:"p2"},
    {model:"", provider:""},
    {model:"x".repeat(100)},
  ];
  return pick(opts);
}
function randPolicy(): CacheClockPolicy {
  const r = rand();
  if (r < 0.10) return {
    idleFloorSeconds: pick([0, 60, 300, 3600, 86400, NaN, Infinity, -1] as any),
    minimumPrefixTokens: pick([0, 100, 8192, 1e6, NaN, Infinity, -1] as any),
    costThresholdUsd: pick([0, 0.001, 0.01, 1, NaN, Infinity, -1] as any),
  };
  if (r < 0.20) return {
    idleFloorSeconds: 300,
    documentedWindowSeconds: pick([undefined, 60, 600, 3600, NaN, Infinity] as any),
    minimumPrefixTokens: 8192,
    costThresholdUsd: 0.01,
  };
  return DEFAULT_CACHE_CLOCK_POLICY;
}

let crashes = 0;
let viol5State = 0; // reason/confidence 不在五态
let violIdleFinite = 0; // idleSeconds 非有限（修 F1 后应 0）
let violOfferInvariant = 0; // offer=true 但条件不充分；或 offer=false 但条件全满
let violEstInvariants = 0; // estimateRewarm 不变量违例

const SEEN: Set<string> = new Set(); // 五态组合出现集合
const OFFER_TRUE_COUNT = { total: 0, bySuppressed: { warm:0, identity:0, "no-clock":0, "no-price":0, "small-prefix":0, "below-threshold":0 } };
const OFFER_FALSE_COUNT = { total: 0 };

const N = 500;
console.log(`=== FUZZ ${N} rounds ===`);

for (let i = 0; i < N; i++) {
  const now = randFloat();
  const last = (() => {
    const r = rand();
    if (r < 0.10) return undefined;
    if (r < 0.13) return NaN;
    if (r < 0.16) return Infinity;
    if (r < 0.19) return -Infinity;
    return randFloat();
  })();
  const ledId = randIdentity();
  const curId = randIdentity();
  const policy = randPolicy();

  // 价格：输入前缀
  const prefixTokens = randInt();
  const price = (() => {
    const r = rand();
    if (r < 0.15) return undefined;
    if (r < 0.20) return { inputPerM: 0, cacheReadPerM: 0 }; // 全免费
    return { inputPerM: randFloat(), cacheReadPerM: randFloat() };
  })();

  let crashed = false;
  let cls: CacheClassification, est: RewarmEstimate | undefined, off: ColdCacheOffer;
  try {
    cls = classifyCacheClock(now, last, ledId, curId, policy);
    est = price === undefined ? undefined : estimateRewarm(prefixTokens, price);
    off = coldCacheOffer(cls, est, policy);
  } catch (e) {
    crashed = true;
    crashes++;
    console.log(`[CRASH round ${i}] ${(e as Error).message}`);
    console.log(`  now=${now} last=${last} ledId=${JSON.stringify(ledId)} curId=${JSON.stringify(curId)} policy=${JSON.stringify(policy)} prefix=${prefixTokens} price=${JSON.stringify(price)}`);
    continue;
  }

  // 1. 五态互斥
  const state = `${cls.reason}/${cls.confidence}`;
  SEEN.add(state);
  const validStates = new Set([
    "age_unknown/may_be_cold",
    "identity_changed/expired",
    "idle/warm",
    "idle/expired",
    "idle/may_be_cold",
  ]);
  if (!validStates.has(state)) {
    viol5State++;
    console.log(`[5STATE round ${i}] ${state} :: now=${now} last=${last}`);
  }

  // 2. idleSeconds 必有限（F1 修后）
  if (!Number.isFinite(cls.idleSeconds)) {
    violIdleFinite++;
    console.log(`[IDLE_NONFINITE round ${i}] idleSeconds=${cls.idleSeconds} state=${state}`);
  }

  // 3. offer 不变量：offer=true 必须 (idle+{may_be_cold,expired}) ∧ 有 estimate ∧ prefix>=min ∧ incremental>=threshold
  const preCond = (cls.reason === "idle" && (cls.confidence === "may_be_cold" || cls.confidence === "expired"))
    && est !== undefined
    && est.prefixTokens >= policy.minimumPrefixTokens
    && est.incrementalCostUsd >= policy.costThresholdUsd;
  if (off.offer !== preCond) {
    violOfferInvariant++;
    console.log(`[OFFER round ${i}] offer=${off.offer} pre=${preCond} state=${state} est=${est === undefined ? "undef" : JSON.stringify(est)} min=${policy.minimumPrefixTokens} th=${policy.costThresholdUsd}`);
  }
  if (off.offer) OFFER_TRUE_COUNT.total++;
  else if (off.suppressed) OFFER_FALSE_COUNT_BY_SUP(off.suppressed);

  // 4. estimateRewarm 不变量 spot-check（仅在定义时）
  if (est !== undefined) {
    if (!(est.coldCostUsd >= 0 && est.warmCostUsd >= 0 && est.incrementalCostUsd >= 0)) {
      violEstInvariants++;
      console.log(`[EST_NEG round ${i}] est=${JSON.stringify(est)}`);
    }
    if (!(Number.isFinite(est.coldCostUsd) && Number.isFinite(est.warmCostUsd) && Number.isFinite(est.incrementalCostUsd))) {
      violEstInvariants++;
      console.log(`[EST_NONFINITE round ${i}] est=${JSON.stringify(est)}`);
    }
    if (!(est.incrementalCostUsd <= est.coldCostUsd + 1e-9)) {
      violEstInvariants++;
      console.log(`[EST_INCR_GT_COLD round ${i}] est=${JSON.stringify(est)}`);
    }
  }
}

function OFFER_FALSE_COUNT_BY_SUP(s: "warm"|"identity"|"no-clock"|"no-price"|"small-prefix"|"below-threshold") {
  OFFER_TRUE_COUNT.bySuppressed[s] = (OFFER_TRUE_COUNT.bySuppressed[s] ?? 0) + 1;
  OFFER_FALSE_COUNT.total++;
}

console.log("");
console.log("=== FUZZ SUMMARY ===");
console.log(`rounds: ${N}`);
console.log(`crashes: ${crashes}`);
console.log(`5-state mutex violations: ${viol5State}`);
console.log(`idleSeconds non-finite (F1 修后应 0): ${violIdleFinite}`);
console.log(`offer invariant violations: ${violOfferInvariant}`);
console.log(`estimateRewarm invariant violations: ${violEstInvariants}`);
console.log(`seen states: ${Array.from(SEEN).sort().join(", ")}`);
console.log(`offer=true count: ${OFFER_TRUE_COUNT.total}`);
console.log(`offer=false by suppressed: ${JSON.stringify(OFFER_TRUE_COUNT.bySuppressed)}`);
console.log(`offer=false total: ${OFFER_FALSE_COUNT.total}`);

const allViolations = crashes + viol5State + violIdleFinite + violOfferInvariant + violEstInvariants;
console.log("");
console.log(allViolations === 0 ? "FUZZ PASS" : `FUZZ FAIL: ${allViolations} total violations`);

// 断言
if (crashes > 0) { console.error("FAIL: crashes > 0"); process.exit(1); }
if (viol5State > 0) { console.error("FAIL: 5-state violations"); process.exit(1); }
if (violIdleFinite > 0) { console.error("FAIL: idleSeconds non-finite (F1 regression!)"); process.exit(1); }
if (violOfferInvariant > 0) { console.error("FAIL: offer invariant violations"); process.exit(1); }
if (violEstInvariants > 0) { console.error("FAIL: estimateRewarm invariant violations"); process.exit(1); }
console.log("ALL FUZZ ASSERTIONS PASS.");