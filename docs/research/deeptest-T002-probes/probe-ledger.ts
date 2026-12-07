// T002 probe — cache-clock-ledger.ts (source via tsx): ledger identity + notice/format.
import {
  ledgerCacheIdentity,
  formatIdle,
  renderColdCacheNotice,
  coldCacheResumeDecision,
} from "../src/cache-clock-ledger.probe.ts";
import { estimateRewarm, type CacheClassification, DEFAULT_CACHE_CLOCK_POLICY } from "../src/cache-clock.ts";

let fails = 0;
const findings: string[] = [];
function expect(name: string, cond: boolean, detail: string) {
  if (!cond) { fails++; findings.push(`${name}: ${detail}`); }
  console.log(`${cond ? "ok  " : "FAIL"} ${name} :: ${detail}`);
}
function show(name: string, v: unknown) { console.log(`  ·  ${name} = ${JSON.stringify(v)}`); }

const msg = (...p: unknown[]) => p;
const mc = (model?: unknown, provider?: unknown) => ({ type: "model_change", model, provider });
const tlc = (level?: unknown) => ({ type: "thinking_level_change", level });
const userMsg = { role: "user", content: "hi" };
const asstMsg = { role: "assistant", content: "yo" };

console.log("========================================================");
console.log("G. ledgerCacheIdentity — last-wins & fail-safe");
console.log("========================================================");
const cases: [string, unknown[]][] = [
  ["empty", []],
  ["only messages", [userMsg, asstMsg]],
  ["one model_change", [mc("m1", "p1")]],
  ["two model_change (full rows)", [mc("m1", "p1"), mc("m2", "p2")]],
  ["model_change model-only x2", [mc("m1"), mc("m2")]],
  ["model then provider-only row (SKEW?)", [mc("m1", "p1"), mc("m2", undefined)]],
  ["provider retracted to undefined (SKEW?)", [mc("m1", "p1"), { type: "model_change", model: "m2" }]],
  ["empty-string model ignored", [mc("m1", "p1"), mc("", "p2")]],
  ["non-string model ignored", [mc("m1", "p1"), mc(123, "p2")]],
  ["non-string provider ignored", [mc("m1", "p1"), mc("m2", 42)]],
  ["thinking last-wins", [tlc("low"), tlc("high")]],
  ["thinking empty ignored", [tlc("low"), tlc("")]],
  ["mixed interleaved", [userMsg, mc("m1", "p1"), asstMsg, tlc("low"), mc("m2", "p2"), tlc("high"), userMsg]],
  ["model_change with role field skipped", [{ role: "user", type: "model_change", model: "x" }]],
  ["unknown type ignored", [{ type: "other", model: "x" }, mc("m1")]],
  ["null element (bad line)", [mc("m1", "p1"), null]],
  ["undefined element (bad line)", [mc("m1", "p1"), undefined]],
];
for (const [name, entries] of cases) {
  try {
    const r = ledgerCacheIdentity(entries as never);
    show(name, r);
  } catch (e) {
    console.log(`  ·  ${name} = THROW: ${(e as Error).message}`);
  }
}

expect("G-only-messages=>undefined", ledgerCacheIdentity([userMsg] as never) === undefined, "no model_change => undefined");
const twoFull = ledgerCacheIdentity([mc("m1", "p1"), mc("m2", "p2")] as never);
expect("G-last-full-wins", twoFull?.model === "m2" && twoFull?.provider === "p2", JSON.stringify(twoFull));
const skew = ledgerCacheIdentity([mc("m1", "p1"), mc("m2", undefined)] as never) as { provider?: string } | undefined;
expect("G-provider-skew-observed", skew?.provider === "p1", `provider carried over from earlier row => ${JSON.stringify(skew)} (model m2 pairs with stale provider p1)`);
const mix = ledgerCacheIdentity([userMsg, mc("m1", "p1"), tlc("low"), mc("m2", "p2"), tlc("high")] as never);
expect("G-mixed-final", mix?.model === "m2" && mix?.provider === "p2" && mix?.reasoningEffort === "high", JSON.stringify(mix));
let threw = false;
try { ledgerCacheIdentity([mc("m1", "p1"), null] as never); } catch { threw = true; }
expect("G-null-element-fail-safe", threw === false, threw ? "ledgerCacheIdentity THROWS on null element ('role' in null)" : "survives null element");
let threwU = false;
try { ledgerCacheIdentity([mc("m1", "p1"), undefined] as never); } catch { threwU = true; }
expect("G-undefined-element-fail-safe", threwU === false, threwU ? "THROWS on undefined element" : "survives undefined element");

console.log("\n========================================================");
console.log("H. formatIdle boundaries");
console.log("========================================================");
for (const s of [0, 1, 30, 59, 60, 3599, 3600, 5400, 47.9 * 3600, 48 * 3600, 1e9, NaN, Infinity, -Infinity, -10]) {
  console.log(`  ·  formatIdle(${s}) = ${JSON.stringify(formatIdle(s))}`);
}
expect("H-nan-renders-NaN", !formatIdle(NaN).includes("NaN"), `formatIdle(NaN)="${formatIdle(NaN)}" (NaN clock -> "NaN 天")`);
expect("H-inf-renders-Inf", !formatIdle(Infinity).includes("Infinity"), `formatIdle(Infinity)="${formatIdle(Infinity)}"`);

console.log("\n========================================================");
console.log("I. renderColdCacheNotice — text / leakage / cosmetic");
console.log("========================================================");
const cls = (reason: string, confidence: string, idleSeconds: number): CacheClassification =>
  ({ reason, confidence, idleSeconds }) as CacheClassification;
const notices: string[] = [];
function nt(name: string, c: CacheClassification, e: ReturnType<typeof estimateRewarm>, cur?: { model: string; provider?: string }) {
  const n = renderColdCacheNotice(c, e, cur);
  const s = n ?? "(undefined)";
  notices.push(s.replace(/[^ -~\u{1F000}-\u{1FAFF}\u2600-\u27BF]/gu, ""));
  console.log(`  ·  ${name} = ${JSON.stringify(s)}`);
  return n;
}
nt("identity_changed w/ provider", cls("identity_changed", "expired", 100), undefined, { model: "m1", provider: "openai" });
nt("identity_changed no provider", cls("identity_changed", "expired", 100), undefined, { model: "m1" });
nt("identity_changed no currentIdentity", cls("identity_changed", "expired", 100), undefined, undefined);
nt("warm", cls("idle", "warm", 10), undefined);
nt("age_unknown", cls("age_unknown", "may_be_cold", 0), undefined);
nt("idle no price", cls("idle", "may_be_cold", 600), undefined);
nt("idle w/ price", cls("idle", "may_be_cold", 600), estimateRewarm(50000, { inputPerM: 3, cacheReadPerM: 0.3 }));
nt("idle w/ tiny price $0.00004", cls("idle", "may_be_cold", 600), estimateRewarm(4, { inputPerM: 10, cacheReadPerM: 0 }));
nt("idle w/ $0.0141", cls("idle", "may_be_cold", 600), estimateRewarm(14100, { inputPerM: 1, cacheReadPerM: 0 }));
nt("idle NaN idleSeconds", cls("idle", "may_be_cold", NaN), estimateRewarm(50000, { inputPerM: 3, cacheReadPerM: 0.3 }));
nt("idle Infinity idleSeconds", cls("idle", "may_be_cold", Infinity), undefined);
const bad = /\b(buildTool|AgentState|SessionEntry|cache-clock|ledgerCacheIdentity|model_change|thinking_level_change|CacheIdentity|prefixTokens|systemPrompt|toolDef|estimateTokens|prewarm|mtime|JSONL)\b/i;
for (const n of notices) {
  const m = bad.exec(n);
  expect(`I-no-impl-term(${n.slice(0, 18)})`, m === null, m ? `leaks impl term "${m[0]}": ${n}` : "clean");
}
const noProviderNotice = renderColdCacheNotice(cls("identity_changed", "expired", 100), undefined, { model: "m1" });
expect("I-no-provider-leading-slash", !/→ \//.test(noProviderNotice ?? ""), `notice shows a dangling "/" when provider missing: ${JSON.stringify(noProviderNotice)}`);

console.log("\n========================================================");
console.log("J. coldCacheResumeDecision — end-to-end composition");
console.log("========================================================");
const t0 = 2_000_000_000_000;
function dec(name: string, input: Parameters<typeof coldCacheResumeDecision>[0]) {
  const d = coldCacheResumeDecision(input);
  console.log(`  ·  ${name} => class=${d.classification.reason}/${d.classification.confidence} offer=${d.offer.offer}${d.offer.suppressed ? "/" + d.offer.suppressed : ""} notice=${d.notice ? JSON.stringify(d.notice) : "undefined"}`);
  return d;
}
dec("cold big priced", { entries: [mc("m1", "p")] as never, lastActivityMs: t0 - 3600_000, nowMs: t0, currentIdentity: { model: "m1", provider: "p" }, prefixTokens: 100_000, price: { inputPerM: 3, cacheReadPerM: 0.3 } });
dec("price undefined", { entries: [mc("m1", "p")] as never, lastActivityMs: t0 - 3600_000, nowMs: t0, currentIdentity: { model: "m1" }, prefixTokens: 100_000, price: undefined });
dec("NaN nowMs (leak)", { entries: [mc("m1", "p")] as never, lastActivityMs: t0 - 3600_000, nowMs: NaN, currentIdentity: { model: "m1" }, prefixTokens: 100_000, price: { inputPerM: 3, cacheReadPerM: 0.3 } });
dec("NaN prefixTokens", { entries: [mc("m1", "p")] as never, lastActivityMs: t0 - 3600_000, nowMs: t0, currentIdentity: { model: "m1" }, prefixTokens: NaN, price: { inputPerM: 3, cacheReadPerM: 0.3 } });
dec("identity changed", { entries: [mc("old", "p")] as never, lastActivityMs: t0 - 3600_000, nowMs: t0, currentIdentity: { model: "new", provider: "p" }, prefixTokens: 100_000, price: { inputPerM: 3, cacheReadPerM: 0.3 } });

console.log("\n========================================================");
console.log(`SUMMARY of ledger probe: ${fails} expectation(s) failed`);
console.log("========================================================");
for (const f of findings) console.log("  ! " + f);
process.exit(0);
