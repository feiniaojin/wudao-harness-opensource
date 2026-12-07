// T003 fresh-eye part C: render boundary, provider strings, F4 directions
import {
  cacheIdentityEqual,
  classifyCacheClock,
  estimateRewarm,
  coldCacheOffer,
  DEFAULT_CACHE_CLOCK_POLICY,
  type CacheIdentity,
  type CacheClassification,
} from "./_core.ts";
import {
  formatIdle,
  ledgerCacheIdentity,
  renderColdCacheNotice,
  coldCacheResumeDecision,
} from "./_cache-clock-ledger.probe.ts";

let newFindings: { id: string; severity: string; note: string; repro: string }[] = [];
function finding(id: string, sev: string, note: string, repro: string) {
  newFindings.push({id, severity: sev, note, repro});
  console.log(`[${sev.toUpperCase()}] ${id} :: ${note}`);
  console.log(`           repro: ${repro}`);
}

console.log("=== FRESH EYE C ===\n");

// N8: renderColdCacheNotice 自构造畸形 classification（绕过 core）
console.log("--- N8: render on hand-crafted malformed classification ---");
{
  const cases: Array<[string, CacheClassification, any, CacheIdentity | undefined]> = [
    ["reason='idle' conf='warm' (warm 沉默)", {reason:"idle", confidence:"warm", idleSeconds:0}, undefined, undefined],
    ["reason='idle' conf='expired'", {reason:"idle", confidence:"expired", idleSeconds:600}, undefined, undefined],
    ["reason='identity_changed' conf='may_be_cold' (规范说必须 expired)", {reason:"identity_changed", confidence:"may_be_cold", idleSeconds:600}, undefined, {model:"m1"}],
    ["reason='age_unknown' conf='warm' (规范说必须 may_be_cold)", {reason:"age_unknown", confidence:"warm", idleSeconds:0}, undefined, undefined],
    ["reason='age_unknown' idleSeconds=Infinity (修前副产物)", {reason:"age_unknown", confidence:"may_be_cold", idleSeconds:Infinity}, undefined, undefined],
    ["reason='idle' idleSeconds=1e15 (1万世纪)", {reason:"idle", confidence:"may_be_cold", idleSeconds:1e15}, undefined, undefined],
    ["reason='idle' idleSeconds=0 (即时)", {reason:"idle", confidence:"may_be_cold", idleSeconds:0}, undefined, undefined],
    ["reason='idle' idleSeconds=-100 (负值 — 不应进 idle 分支但 formatIdle 拒)", {reason:"idle", confidence:"may_be_cold", idleSeconds:-100}, undefined, undefined],
  ];
  for (const [label, cls, est, ci] of cases) {
    const out = renderColdCacheNotice(cls, est, ci);
    console.log(`  ·  ${label.padEnd(50)} -> ${out === undefined ? "undefined" : JSON.stringify(out).slice(0,80)}`);
    // 检查渲染结果不应含 NaN/Infinity 字样
    if (out !== undefined && (out.includes("NaN") || out.includes("Infinity"))) {
      finding(`N8_${label.replace(/\W/g,"_").slice(0,40)}`, "low",
        `renderColdCacheNotice 渲染时含 NaN/Infinity`, label);
    }
    // age_unknown 应该 undefined
    if (cls.reason === "age_unknown" && out !== undefined) {
      finding(`N8_age_unknown_${label.replace(/\W/g,"_").slice(0,30)}`, "low",
        `age_unknown 应当 silent (render 返回 undefined)`, label);
    }
  }
}

// N9: formatIdle 在 0~60s 之间的整数边界（max(1, round) 行为）
console.log("--- N9: formatIdle minutes-face < 60s boundary ---");
{
  // Math.round(x/60): 30s→round(0.5)=1, 60s→round(1)=1, ...
  // 0.5s→round(0.00833)=0, max(1,0)=1 → "1 分钟"
  // -0.5s→ !isFinite false 但 <0 true → "未知时长"
  // 0.001s→"1 分钟"
  const cases = [0, 0.001, 0.5, 1, 29, 30, 31, 59, 59.5, 60, 119, 120, 300, 599, 600, 1199, 1200, 1800, 3599, 3600];
  for (const s of cases) {
    const out = formatIdle(s);
    console.log(`  ·  formatIdle(${s}) = ${JSON.stringify(out)}`);
  }
  // 关键观察：30s 显示 "1 分钟" 而不是 "0 分钟"（因为 max(1, round(0.5))=max(1,1)=1）
  // 这意味着 <30s 显示 "1 分钟"。这是「不空着」的友好行为，但**意味着 1s 闲置也说"闲置 1 分钟"**——微小误差。
}

// N10: provider 极长字符串 / Unicode / 控制字符
console.log("--- N10: provider string boundary ---");
{
  const cases: Array<[string, CacheIdentity | undefined]> = [
    ["1MB provider", {model:"m1", provider:"x".repeat(1_000_000)}],
    ["emoji model", {model:"🤖α", provider:"🟢"}],
    ["RTL model", {model:"مرحبا", provider:"שלום"}],
    ["newlines", {model:"m1\nM2", provider:"p1\nP2"}],
    ["null bytes", {model:"m1\u0000M2", provider:"p\u0000P"}],
  ];
  for (const [label, ci] of cases) {
    let crashed = false, out: any = "sentinel";
    try {
      const cls: CacheClassification = {reason:"identity_changed", confidence:"expired", idleSeconds:0};
      out = renderColdCacheNotice(cls, undefined, ci);
    } catch (e) { crashed = true; console.log(`  ·  ${label.padEnd(20)} THREW: ${(e as Error).message}`); }
    if (!crashed) console.log(`  ·  ${label.padEnd(20)} notice len=${out === undefined ? 0 : out.length}`);
    if (crashed) finding(`N10_${label.replace(/\W/g,"_")}`, "med",
      `renderColdCacheNotice 在 currentIdentity=${label} 时抛错`, label);
  }
}

// N11: F4 反向 — provider 跨字段残留的不同方向
console.log("--- N11: F4 reverse (provider last-wins, model is older) ---");
{
  // ledger=[m1, m2/p2] → ledgerIdentity = {model:"m2", provider:"p2"}（正常）
  // ledger=[m1/p1, m2/p2] → {model:"m2", provider:"p2"}（正常）
  // 但若 JSONL 里**只有 provider_change**（model 也换了但 model_change 没写）：
  // ledgerCacheIdentity 不读 provider_change，所以没 effect — 那条线被忽略。
  // 看代码：line 38-39 的 model_change 处理 vs 没有 provider_change handler。
  const ledger = [
    {type:"provider_change", provider:"p2", model:"m2", from:"p1", at:"t1"},
  ] as any;
  const got = ledgerCacheIdentity(ledger);
  console.log(`  ·  provider_change only -> ledgerIdentity = ${JSON.stringify(got)}`);
  if (got === undefined) {
    finding("N11", "low",
      "ledgerCacheIdentity 不读 provider_change 行；当前 provider 切换（model 也变）若只有 provider_change 行，没有 model_change，ledgerIdentity=undefined → 走闲置车道，不报 identity_changed——而实际模型换了",
      "ledger=[{type:\"provider_change\", provider:\"p2\", model:\"m2\", from:\"p1\"}]");
  }

  // 反向：ledger=[m1/p1] 然后 m2 不带 provider 然后 m3/p3 → ledgerIdentity = {m3, p3}（最后 model 胜 + 最后 provider 胜）
  const ledger2 = [
    {type:"model_change", model:"m1", provider:"p1", at:"t1"},
    {type:"model_change", model:"m2", at:"t2"},
    {type:"model_change", model:"m3", provider:"p3", at:"t3"},
  ] as any;
  const got2 = ledgerCacheIdentity(ledger2);
  console.log(`  ·  m1/p1 → m2 → m3/p3 -> ${JSON.stringify(got2)}`);
  // 期望：{m3, p3}（正常）
}

// N12: 本地化 / 终端宽度 — emoji 和中文
console.log("--- N12: notice unicode / locale ---");
{
  // 已 N10 验证 unicode 安全。检查 emoji 字符在历史记录中是否正常
  const ci: CacheIdentity = {model:"🤖α", provider:"🟢"};
  const cls: CacheClassification = {reason:"identity_changed", confidence:"expired", idleSeconds:0};
  const out = renderColdCacheNotice(cls, undefined, ci);
  console.log(`  ·  emoji identity -> ${JSON.stringify(out)}`);
  // T002 §5 末尾：通知文案不应含实现术语。我们已通过；但**emoji 是 user-facing 视觉细节**——某些终端会把 "🕐" 渲染成多宽？非 ASCII 模型名是否要 quoted？
  // 这是产品决策，**不是洞**。
}

console.log("\n=== part C done ===\n");