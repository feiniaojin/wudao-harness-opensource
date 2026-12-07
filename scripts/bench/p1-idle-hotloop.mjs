// P1-hotfix 诊断台：对一份真实会话历史，量化「空闲清理 1Hz 全量重扫」的
// 三次 O(历史) 遍历成本，并产出修复前后逐字比对的确定值（签名/账本/摘要）。
//
// 用法:
//   node scripts/bench/p1-idle-hotloop.mjs <session.jsonl>          # 成本 + 数值
//   node scripts/bench/p1-idle-hotloop.mjs <session.jsonl> --golden # 只出数值（JSON）
//
// 证据链（2026-12-07 取证，10,373 行 pet.jsonl / 5,907 条链消息）：
//   1Hz 空闲清理每 tick 三次全量历史遍历——
//     usagePrefixFingerprint ≈ 41.5ms（canonicalJson 全量 + FNV 折叠）
//     estimateTokens         ≈ 81.6ms（逐字符 CJK 正则扫描）
//     planCompaction         ≈ 163.7ms（内部 tokensOf 再做 2 次全量估算 + headKeep 逐条）
//   A/B 钉（WUDAO_DISABLE_IDLE_MICROCOMPACT=1）：idle CPU 74.4% → 0.2%。
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const CORE = join(root, "packages", "core", "dist");
const { estimateTokens } = await import(join(CORE, "compaction", "compaction-estimation.js"));
const { usagePrefixFingerprint } = await import(join(CORE, "compaction", "compaction-usage.js"));
const { planCompaction } = await import(join(CORE, "compaction", "compaction-plan.js"));
const { microcompact } = await import(join(CORE, "compaction", "compaction-tiers.js"));
const { resumeChain } = await import(join(CORE, "session", "branch.js"));

const file = process.argv[2];
if (file === undefined) {
  console.error("usage: node scripts/bench/p1-idle-hotloop.mjs <session.jsonl> [--golden]");
  process.exit(1);
}
const golden = process.argv.includes("--golden");
const text = readFileSync(file, "utf8");
const all = [];
for (const line of text.split("\n")) {
  const t = line.trim();
  if (!t) continue;
  try { const e = JSON.parse(t); if ("role" in e) all.push(e); } catch { /* torn tail */ }
}
// driver 同款预处理：pet lane 的 resume 链（cli/ui.ts pet lane 形态）
const msgs = resumeChain(all, undefined);
// 真实量级的估算输入（pet driver 实测：sys 20,852 chars / 100 tools / 5,347 msgs）
const SYS = "系".repeat(10426);
const tools = [];
for (let i = 0; i < 100; i++) {
  tools.push({
    name: `tool_${i}`,
    description: "描述".repeat(40),
    parameters: { type: "object", properties: { a: { type: "string", description: "参数" } } },
  });
}

function timeIt(n, fn) {
  fn(); // 首遍建好 JIT/缓存
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}

const fpMs = timeIt(5, () => usagePrefixFingerprint(msgs, msgs.length));
const etMs = timeIt(5, () => estimateTokens(SYS, tools, msgs));
const planMs = timeIt(5, () => planCompaction(msgs, { targetTokens: 160_000 }));
const microMs = timeIt(5, () => microcompact(msgs, { headKeep: 173 }));
const tickMs = fpMs + 2 * etMs + planMs + microMs; // 决策面 + before + 计划 + 清理

if (golden) {
  const plan = planCompaction(msgs, { targetTokens: 160_000 });
  const micro = microcompact(msgs, { headKeep: plan.headKeep });
  console.log(JSON.stringify({
    rawLines: all.length,
    messages: msgs.length,
    fp_full: usagePrefixFingerprint(msgs, msgs.length),
    fp_minus1: usagePrefixFingerprint(msgs, msgs.length - 1),
    et: estimateTokens(SYS, tools, msgs),
    et_bare: estimateTokens("", [], msgs),
    plan,
    micro_len: micro.length,
    micro_same: micro.length === msgs.length && micro.every((m, i) => m === msgs[i]),
    micro_et: estimateTokens("", [], micro),
  }, null, 1));
} else {
  console.log(`session           ${file}`);
  console.log(`messages          ${msgs.length}（链）/ ${all.length}（原文）`);
  console.log(`usagePrefixFingerprint   ${fpMs.toFixed(1)} ms/次`);
  console.log(`estimateTokens           ${etMs.toFixed(1)} ms/次（×2/tick：决策 + before）`);
  console.log(`planCompaction           ${planMs.toFixed(1)} ms/次`);
  console.log(`microcompact             ${microMs.toFixed(1)} ms/次`);
  console.log(`---`);
  console.log(`idle tick 合计    ${tickMs.toFixed(0)} ms @1Hz ⇒ CPU 占空比 ${(tickMs / 10).toFixed(1)}%/车道`);
}
