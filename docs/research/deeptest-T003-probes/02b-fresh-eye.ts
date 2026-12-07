// T003 新鲜眼 part B：ledgerCacheIdentity 健壮性边界 +
//              coldCacheResumeDecision 端到端 + 挂载位等效判定
import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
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

console.log("=== FRESH EYE B ===\n");

// N5: ledgerCacheIdentity 处理 Object.create(null)/数组/Proxy/JSON.parse 怪结果
console.log("--- N5: ledgerCacheIdentity on exotic objects ---");
{
  const cases: Array<[string, any]> = [
    ["null-proto obj", Object.assign(Object.create(null), {type:"model_change", model:"m1", provider:"p1", at:"t"})],
    ["array", [1,2,3] as any],
    ["Proxy pass-through", new Proxy({type:"model_change", model:"m1", provider:"p1", at:"t"}, {})],
    ["number-as-entry", 42 as any],
    ["string-with-typo", "{type:'model_change',model:'m1'}" as any],
    ["Symbol-keyed obj", {[Symbol.toPrimitive]() { return "x"; }} as any],
    ["empty obj", {} as any],
    ["nested obj with type", {type:"model_change", model:{toString:()=>"x"}, provider:"p1", at:"t"} as any],
  ];
  for (const [label, entry] of cases) {
    let crashed = false, got: any = "sentinel";
    try { got = ledgerCacheIdentity([entry]); } catch (e) { crashed = true; console.log(`  ·  ${label.padEnd(20)} THREW: ${(e as Error).message}`); }
    if (!crashed) console.log(`  ·  ${label.padEnd(20)} -> ${JSON.stringify(got)}`);
    if (crashed) finding(`N5_${label.replace(/\W/g,"_")}`, "med",
      `ledgerCacheIdentity 在 entry=${label} 时抛错`, `entry=${label}`);
    // 关键：空对象 entry 不应当崩溃；如果 accept 了空 obj，则 ledgerIdentity 行为未知
    if (!crashed && got !== undefined && label === "empty obj") {
      finding(`N5_empty_obj`, "low",
        `ledgerCacheIdentity 接受空对象 entry 后返回了非 undefined（type 不匹配但未跳过）`, `entry={}`);
    }
  }
  // nested obj with type — model 是对象，typeof model !== "string" → 跳过 model 更新
  // ledgerIdentity 应当是 undefined（因为 model 始终没被合法设置）
}

// N6: end-to-end coldCacheResumeDecision 各种坏组合
console.log("--- N6: coldCacheResumeDecision end-to-end ---");
{
  const baseNow = Date.now();
  const cases: Array<[string, any]> = [
    ["all undefined", {
      entries: [],
      lastActivityMs: undefined,
      nowMs: baseNow,
      currentIdentity: undefined,
      prefixTokens: 100_000,
      price: undefined,
    }],
    ["NaN now", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: NaN,
      currentIdentity: {model:"m1"},
      prefixTokens: 100_000,
      price: {inputPerM:3, cacheReadPerM:0.3},
    }],
    ["NaN price.inputPerM", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"m1"},
      prefixTokens: 100_000,
      price: {inputPerM:NaN, cacheReadPerM:0.3},
    }],
    ["cacheRead=0 free cache", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"m1"},
      prefixTokens: 100_000,
      price: {inputPerM:3, cacheReadPerM:0},
    }],
    ["huge prefix + idle", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"m1"},
      prefixTokens: 10_000_000,
      price: {inputPerM:3, cacheReadPerM:0.3},
    }],
    ["negative prefix", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"m1"},
      prefixTokens: -1,
      price: {inputPerM:3, cacheReadPerM:0.3},
    }],
    ["huge currentIdentity model string", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"x".repeat(1_000_000)},
      prefixTokens: 100_000,
      price: {inputPerM:3, cacheReadPerM:0.3},
    }],
    ["unicode in identity", {
      entries: [],
      lastActivityMs: baseNow - 600_000,
      nowMs: baseNow,
      currentIdentity: {model:"🤖-模型-α", provider:"提供者-1"},
      prefixTokens: 100_000,
      price: {inputPerM:3, cacheReadPerM:0.3},
    }],
  ];
  for (const [label, input] of cases) {
    let crashed = false, out: any = "sentinel";
    try { out = coldCacheResumeDecision(input); } catch (e) { crashed = true; console.log(`  ·  ${label.padEnd(28)} THREW: ${(e as Error).message}`); }
    if (!crashed) console.log(`  ·  ${label.padEnd(28)} reason=${out.classification.reason} conf=${out.classification.confidence} offer=${out.offer.offer} sup=${out.offer.suppressed ?? "-"} notice=${out.notice === undefined ? "undef" : "set"}`);
    if (crashed) finding(`N6_${label.replace(/\W/g,"_")}`, "med",
      `coldCacheResumeDecision 在 ${label} 时抛错`, JSON.stringify(input).slice(0, 200));
    // 注意：unicode/huge 都应通过；NaN now 应给 age_unknown+no-clock offer false
  }
}

// N7: 挂载位的「畸形 pinned 价格」会怎样？
// driver 的判定：`pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0` —— 对 NaN 都是 false。
// 但若 catalogPricesFor 返回 `{}`（无字段）或 `{inputPerM:undefined}`，TS 会爆运行时？
console.log("--- N7: driver-side pinned boundary (re-implement gate) ---");
{
  const driverGate = (pinned: any): { inputPerM: number; cacheReadPerM: number } | undefined => {
    if (pinned === undefined || pinned === null) return undefined;
    if (pinned.inputPerM > 0 && pinned.cacheReadPerM >= 0) return {inputPerM: pinned.inputPerM, cacheReadPerM: pinned.cacheReadPerM};
    return undefined;
  };
  const cases: Array<[string, any]> = [
    ["{inputPerM:3,cacheReadPerM:0}", {inputPerM:3, cacheReadPerM:0}],
    ["{inputPerM:3,cacheReadPerM:undefined}", {inputPerM:3, cacheReadPerM:undefined}],
    ["{inputPerM:3} (no cacheRead)", {inputPerM:3}],
    ["{inputPerM:NaN,cacheReadPerM:0}", {inputPerM:NaN, cacheReadPerM:0}],
    ["{inputPerM:Infinity,cacheReadPerM:0}", {inputPerM:Infinity, cacheReadPerM:0}],
    ["{inputPerM:3,cacheReadPerM:NaN}", {inputPerM:3, cacheReadPerM:NaN}],
    ["{} empty", {}],
    ["null", null],
    ["undefined", undefined],
    ["string '3'", "3"],
  ];
  for (const [label, pinned] of cases) {
    let crashed = false, out: any = "sentinel";
    try { out = driverGate(pinned); } catch (e) { crashed = true; }
    if (crashed) console.log(`  ·  ${label.padEnd(34)} THREW: ${(e as Error).message}`);
    else console.log(`  ·  ${label.padEnd(34)} -> ${JSON.stringify(out)}`);
    if (crashed) finding(`N7_${label.replace(/\W/g,"_")}`, "med",
      `driver 价格门在 pinned=${label} 时抛错`, `pinned=${label}`);
  }
}

console.log("\n=== part B done ===\n");