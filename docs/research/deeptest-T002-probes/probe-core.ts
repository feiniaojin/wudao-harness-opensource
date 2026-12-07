// T002 probe — cache-clock.ts (source, via tsx). Boundary + matrix + fuzz.
import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
  type CacheClockPolicy,
  type CacheClassification,
} from "../src/cache-clock.ts";

let fails = 0;
const findings: string[] = [];
function expect(name: string, cond: boolean, detail: string) {
  if (!cond) {
    fails++;
    findings.push(`${name}: ${detail}`);
  }
  console.log(`${cond ? "ok  " : "FAIL"} ${name} :: ${detail}`);
}
function show(name: string, v: unknown) {
  console.log(`  ·  ${name} = ${JSON.stringify(v)}`);
}

console.log("========================================================");
console.log("A. cacheIdentityEqual boundary");
console.log("========================================================");
show("eq(undefined,undefined)", cacheIdentityEqual(undefined, undefined));
show("eq({m:a},undefined)", cacheIdentityEqual({ model: "a" }, undefined));
show("eq(undefined,{m:a})", cacheIdentityEqual(undefined, { model: "a" }));
show("eq({m:a},{m:a})", cacheIdentityEqual({ model: "a" }, { model: "a" }));
show("eq({m:a,provider:''},{m:a})", cacheIdentityEqual({ model: "a", provider: "" }, { model: "a" }));
show("eq({m:a,effort:''},{m:a})", cacheIdentityEqual({ model: "a", reasoningEffort: "" }, { model: "a" }));
show("eq({m:a,provider:x},{m:a,provider:y})", cacheIdentityEqual({ model: "a", provider: "x" }, { model: "a", provider: "y" }));
show("eq({m:a},{m:b})", cacheIdentityEqual({ model: "a" }, { model: "b" }));
expect("A1 one-side-undefined => false", cacheIdentityEqual(undefined, { model: "a" }) === false, "undefined side must not claim equal");
expect("A2 provider ''==missing", cacheIdentityEqual({ model: "a", provider: "" }, { model: "a" }) === true, "empty provider normalizes to missing");
expect("A3 effort ''==missing", cacheIdentityEqual({ model: "a", reasoningEffort: "" }, { model: "a" }) === true, "empty effort normalizes to missing");

console.log("\n========================================================");
console.log("B. classifyCacheClock — boundary inputs");
console.log("========================================================");
const P = DEFAULT_CACHE_CLOCK_POLICY; // floor 300, no window, min 8192, thr .01
const now = 1_000_000_000_000;
const A: CacheIdentity = { model: "m1", provider: "p" };
function cl(name: string, nowMs: number, last: number | undefined, li: CacheIdentity | undefined, ci: CacheIdentity | undefined, pol?: CacheClockPolicy) {
  const r = classifyCacheClock(nowMs, last, li, ci, pol ?? P);
  show(name, r);
  return r;
}
cl("now=ok,last=undefined", now, undefined, A, A);
cl("now=ok,last=NaN", now, NaN, A, A);
cl("now=ok,last=Inf", now, Infinity, A, A);
cl("now=ok,last=-Inf", now, -Infinity, A, A);
cl("now=NaN,last=ok", NaN, now - 10 * 60_000, A, A);
cl("now=Inf,last=ok", Infinity, now - 10 * 60_000, A, A);
cl("now=-Inf,last=ok", -Infinity, now - 10 * 60_000, A, A);
cl("now<last (future activity)", now, now + 60_000, A, A);
cl("now=ok,last=0", now, 0, A, A);
cl("idle=exactly floor(300s)", now, now - 300_000, A, A);
cl("idle=floor-1(299s)", now, now - 299_000, A, A);
cl("identity differ", now, now - 10_000, { model: "old" }, A);
cl("identity differ + warm(10s)", now, now - 10_000, { model: "old" }, A);
cl("identity same + warm", now, now - 10_000, A, A);
cl("ledgerId undefined", now, now - 10_000, undefined, A);
cl("currentId undefined", now, now - 10_000, A, undefined);
cl("both id undefined", now, now - 10_000, undefined, undefined);
cl("provider differ only", now, now - 10_000, { model: "m1", provider: "q" }, A);
cl("effort differ only", now, now - 10_000, { model: "m1", provider: "p", reasoningEffort: "high" }, A);
cl("window=NaN", now, now - 400_000, A, A, { ...P, documentedWindowSeconds: NaN });
cl("window=Inf", now, now - 400_000, A, A, { ...P, documentedWindowSeconds: Infinity });
cl("window=0", now, now - 400_000, A, A, { ...P, documentedWindowSeconds: 0 });
cl("window=-5", now, now - 400_000, A, A, { ...P, documentedWindowSeconds: -5 });
cl("window=600,idle=400", now, now - 400_000, A, A, { ...P, documentedWindowSeconds: 600 });
cl("window=600,idle=700", now, now - 700_000, A, A, { ...P, documentedWindowSeconds: 600 });
cl("window<floor(100/300),idle=200", now, now - 200_000, A, A, { ...P, documentedWindowSeconds: 100 });
cl("floor=NaN,idle=10", now, now - 10_000, A, A, { ...P, idleFloorSeconds: NaN });
cl("floor=-1,idle=0", now, now - 0, A, A, { ...P, idleFloorSeconds: -1 });
cl("floor=0,idle=0", now, now, A, A, { ...P, idleFloorSeconds: 0 });
cl("idle huge(1e15 s)", 1e15 * 1000, 0, A, A);

// Key boundary checks
const nanNow = classifyCacheClock(NaN, now - 600_000, A, A);
expect("B-nannow-idleSeconds-not-NaN", Number.isFinite(nanNow.idleSeconds), `idleSeconds=${nanNow.idleSeconds} (NaN nowMs leaks into info field)`);
const infNow = classifyCacheClock(Infinity, now - 600_000, A, A);
expect("B-infnow-idleSeconds-finite", Number.isFinite(infNow.idleSeconds), `idleSeconds=${infNow.idleSeconds}`);
const fut = classifyCacheClock(now, now + 60_000, A, A);
expect("B-future-clamps-to-warm", fut.confidence === "warm" && fut.idleSeconds === 0, JSON.stringify(fut));
const floorNeg = classifyCacheClock(now, now, A, A, { ...P, idleFloorSeconds: -1 });
expect("B-floor-neg-idle0", floorNeg.confidence === "warm", JSON.stringify(floorNeg));

console.log("\n========================================================");
console.log("C. classifyCacheClock — exhaustive grid / mutual exclusion");
console.log("========================================================");
const reasonConf = new Map<string, number>();
const gridPolicies: CacheClockPolicy[] = [
  DEFAULT_CACHE_CLOCK_POLICY,
  { ...P, documentedWindowSeconds: 600 },
  { ...P, documentedWindowSeconds: 0 },
  { ...P, idleFloorSeconds: 0 },
  { ...P, idleFloorSeconds: 1000, documentedWindowSeconds: 300 },
];
const lasts: (number | undefined)[] = [undefined, NaN, now - 10_000, now - 300_000, now - 400_000];
const idents: [CacheIdentity | undefined, CacheIdentity | undefined][] = [
  [undefined, undefined],
  [{ model: "m1" }, { model: "m1" }],
  [{ model: "old" }, { model: "m1" }],
  [{ model: "m1" }, undefined],
  [undefined, { model: "m1" }],
];
for (const pol of gridPolicies)
  for (const last of lasts)
    for (const [li, ci] of idents) {
      const r = classifyCacheClock(now, last, li, ci, pol);
      const key = `${r.reason}/${r.confidence}`;
      reasonConf.set(key, (reasonConf.get(key) ?? 0) + 1);
    }
console.log("  observed (reason/confidence) combos over grid:");
for (const [k, n] of [...reasonConf.entries()].sort()) console.log(`    ${k}  x${n}`);
const allowed = new Set(["age_unknown/may_be_cold", "identity_changed/expired", "idle/warm", "idle/may_be_cold", "idle/expired"]);
expect("C-no-unexpected-combo", [...reasonConf.keys()].every((k) => allowed.has(k)), `combos=${[...reasonConf.keys()].join(",")}`);

// deterministic mutual-exclusion spot checks
const warm = classifyCacheClock(now, now - 1000, { model: "x" }, { model: "y" });
expect("C-identity-beats-warm", warm.reason === "identity_changed", JSON.stringify(warm));
const au = classifyCacheClock(now, undefined, { model: "x" }, { model: "y" });
expect("C-unknown-age-beats-identity", au.reason === "age_unknown", JSON.stringify(au));

console.log("\n========================================================");
console.log("D. estimateRewarm — boundary inputs");
console.log("========================================================");
function est(name: string, p: number, pIn: number, pCr: number) {
  const r = estimateRewarm(p, { inputPerM: pIn, cacheReadPerM: pCr });
  show(name, r);
  return r;
}
est("prefix=NaN", NaN, 3, 0.3);
est("prefix=Inf", Infinity, 3, 0.3);
est("prefix=-Inf", -Infinity, 3, 0.3);
est("prefix=0", 0, 3, 0.3);
est("prefix=-1", -1, 3, 0.3);
est("prefix=1", 1, 3, 0.3);
est("inputPerM=NaN", 1000, NaN, 0.3);
est("inputPerM=Inf", 1000, Infinity, 0.3);
est("inputPerM=0", 1000, 0, 0.3);
est("inputPerM=-1", 1000, -1, 0.3);
est("cacheRead=NaN", 1000, 3, NaN);
est("cacheRead=Inf", 1000, 3, Infinity);
est("cacheRead=0", 1000, 3, 0);
est("cacheRead=-1", 1000, 3, -1);
est("cacheRead>input (warm>cold?)", 1000, 3, 5);
est("overflow 1e300*1e300", 1e300, 1e300, 1e300);
est("tiny 1e-300", 1e-300, 1e-300, 0);
est("max safe * max safe", Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, 0);

const gtc = estimateRewarm(1000, { inputPerM: 3, cacheReadPerM: 5 });
expect("D-warm>cold-possible(warmCostUsd>coldCostUsd)", gtc !== undefined && gtc.warmCostUsd > gtc.coldCostUsd, `warm=${gtc?.warmCostUsd} cold=${gtc?.coldCostUsd} — estimate still returned, incremental clamped`);
const of = estimateRewarm(1e300, { inputPerM: 1e300, cacheReadPerM: 0 });
expect("D-overflow=>undefined", of === undefined, "Infinity after multiply must be rejected");

console.log("\n========================================================");
console.log("E. estimateRewarm — RANDOM FUZZ (>=200) invariants");
console.log("========================================================");
let fz = 0, defined = 0, viol = 0;
const violDetails: string[] = [];
const pool = [NaN, Infinity, -Infinity, 0, -1, 1e-9, 1, 3, 1000, 8192, 1e6, 1e12, 1e300, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE];
function rnd(): number {
  if (Math.random() < 0.35) return pool[Math.floor(Math.random() * pool.length)]!;
  return (Math.random() - 0.5) * Math.pow(10, Math.floor(Math.random() * 20) - 8);
}
for (let i = 0; i < 2000; i++) {
  fz++;
  const p = rnd(), pin = rnd(), pcr = rnd();
  let r;
  try {
    r = estimateRewarm(p, { inputPerM: pin, cacheReadPerM: pcr });
  } catch (e) {
    viol++; violDetails.push(`throw on (${p},${pin},${pcr})`); continue;
  }
  if (r === undefined) continue;
  defined++;
  const okNonNeg = r.incrementalCostUsd >= 0 && r.coldCostUsd >= 0 && r.warmCostUsd >= 0;
  const okFinite = Number.isFinite(r.incrementalCostUsd) && Number.isFinite(r.coldCostUsd) && Number.isFinite(r.warmCostUsd);
  const okIncr = r.incrementalCostUsd <= r.coldCostUsd + 1e-9;
  if (!(okNonNeg && okFinite && okIncr)) {
    viol++;
    if (violDetails.length < 10) violDetails.push(`(${p},${pin},${pcr}) -> ${JSON.stringify(r)} nonNeg=${okNonNeg} finite=${okFinite} incrLEcold=${okIncr}`);
  }
}
console.log(`  fuzz iterations=${fz}, defined results=${defined}, violations=${viol}`);
for (const d of violDetails) console.log("   ✗ " + d);
expect("E-invariants-hold(>=200)", viol === 0 && fz >= 200, `iterations=${fz} violations=${viol}`);
// also verify undefined-path is exactly the documented reject set
function shouldUndef(p: number, pin: number, pcr: number): boolean {
  if (Number.isNaN(p) || Number.isNaN(pin) || Number.isNaN(pcr)) return true;
  if (!Number.isFinite(p) || !Number.isFinite(pin) || !Number.isFinite(pcr)) return true;
  if (p <= 0 || pin <= 0 || pcr < 0) return true;
  const cold = (p / 1e6) * pin, warm = (p / 1e6) * pcr;
  if (!Number.isFinite(cold) || !Number.isFinite(warm)) return true;
  return false;
}
let mismatch = 0;
const mism: string[] = [];
for (let i = 0; i < 2000; i++) {
  const p = rnd(), pin = rnd(), pcr = rnd();
  const r = estimateRewarm(p, { inputPerM: pin, cacheReadPerM: pcr });
  const exp = shouldUndef(p, pin, pcr);
  if (exp !== (r === undefined)) { mismatch++; if (mism.length < 10) mism.push(`(${p},${pin},${pcr}) got=${r === undefined ? "undef" : "obj"} expectedUndef=${exp}`); }
}
console.log(`  undefined-decision mismatches vs spec: ${mismatch}`);
for (const m of mism) console.log("   ✗ " + m);
expect("E-undefined-set-matches-spec", mismatch === 0, `mismatches=${mismatch}`);

console.log("\n========================================================");
console.log("F. coldCacheOffer — decision gate boundary");
console.log("========================================================");
const warmCls: CacheClassification = { reason: "idle", confidence: "warm", idleSeconds: 10 };
const coldCls: CacheClassification = { reason: "idle", confidence: "may_be_cold", idleSeconds: 999 };
const expCls: CacheClassification = { reason: "idle", confidence: "expired", idleSeconds: 9999 };
const idCls: CacheClassification = { reason: "identity_changed", confidence: "expired", idleSeconds: 999 };
const auCls: CacheClassification = { reason: "age_unknown", confidence: "may_be_cold", idleSeconds: 0 };
const bigEst = estimateRewarm(20000, { inputPerM: 3, cacheReadPerM: 0.3 }); // incremental ~ 0.054
const smallEst = estimateRewarm(1000, { inputPerM: 3, cacheReadPerM: 0.3 }); // prefix<8192
const cheapEst = estimateRewarm(20000, { inputPerM: 3, cacheReadPerM: 2.999 }); // incremental tiny
function off(name: string, c: CacheClassification, e: ReturnType<typeof estimateRewarm>, pol?: CacheClockPolicy) {
  const r = coldCacheOffer(c, e, pol ?? P);
  show(name, r);
  return r;
}
off("warm", warmCls, bigEst);
off("identity", idCls, bigEst);
off("no-price", coldCls, undefined);
off("small-prefix", coldCls, smallEst);
off("below-threshold", coldCls, cheapEst);
off("offer true (may_be_cold)", coldCls, bigEst);
off("offer true (expired)", expCls, bigEst);
off("age_unknown+big+pricey", auCls, bigEst);
off("threshold=0", coldCls, cheapEst, { ...P, costThresholdUsd: 0 });
off("minPrefix=0", coldCls, smallEst, { ...P, minimumPrefixTokens: 0 });
off("threshold=NaN", coldCls, cheapEst, { ...P, costThresholdUsd: NaN });
off("minPrefix=NaN", coldCls, smallEst, { ...P, minimumPrefixTokens: NaN });
const auOffer = coldCacheOffer(auCls, bigEst, P);
expect("F-age_unknown-can-offer", auOffer.offer === true, `age_unknown yields offer=${auOffer.offer} (skips prewarm on unknown clock)`);
const thrNaN = coldCacheOffer(coldCls, cheapEst, { ...P, costThresholdUsd: NaN });
expect("F-thr-NaN => below-threshold false => offer", thrNaN.offer === true, `NaN threshold disables the guard: ${JSON.stringify(thrNaN)}`);
const minNaN = coldCacheOffer(coldCls, smallEst, { ...P, minimumPrefixTokens: NaN });
expect("F-minPrefix-NaN => offer", minNaN.offer === true, `NaN min prefix disables the guard: ${JSON.stringify(minNaN)}`);

console.log("\n========================================================");
console.log(`SUMMARY of core probe: ${fails} expectation(s) failed`);
console.log("========================================================");
for (const f of findings) console.log("  ! " + f);
process.exit(0);
