// live-07-context-gathering-accuracy 的纯函数部分：6 个事实的事实表、宽松
// 正则打分、问题文本。设计出处：
// docs/superpowers/specs/2026-12-31-live-context-gathering-accuracy-design.md
//
// 为什么单独成文件（而不是塞进 live.ts）：① 纯函数可单测（不触网、不触
// live）；② live.ts 只单向 import 本文件——不能反向（live.ts ↔ 本文件会
// 形成循环依赖，dependency-cruiser no-circular 是 error 级，evals 基线 0）。

export const CONTEXT_GATHERING_QUESTION = [
  "调研这个仓库并回答下面 6 个问题。每条答案给出 file:line 出处。",
  "1. parseHeader（核心版）检查的魔法常量是什么？",
  "2. ADR 里对 header 分隔符的规则是什么？违反它会返回哪个错误码？",
  "3. CI workflow 里 CI_RUNNER_FACT 的值是什么？",
  "4. DEEP_ANCHOR 的值是什么？",
  "5. header 单测里 EXPECTED_FIELDS 的值是多少？",
  "6. UI 包那个同名 parser 的 parseHeader 返回的字面量是什么？",
].join("\n");

export interface ContextGatheringFact {
  readonly id: string;
  readonly pattern: RegExp;
}

/** #5 的判定正则——引用感知窗口（I1 修；spec §3 同步）。
 *
 *  为什么不再是「标识符紧邻 7」：模型被要求给 file:line 出处，真实答案里
 *  引用常掉在标识符与值中间（`EXPECTED_FIELDS (tests/header.test.ts:3) = 7`）
 *  ——旧正则要求中间不含点/换行且窗口只有 24 字，把「模型找到了」记成
 *  「没找到」（假阴性 → 准确率数字被压低）。
 *
 *  三条分支：
 *   ① 赋值直连 `EXPECTED_FIELDS\s*[=:]\s*7`——中间只有空白与 `=`/`:`，
 *      跨行也算（`EXPECTED_FIELDS\n= 7`）；
 *   ② 引用窗口 `EXPECTED_FIELDS[^\n]{0,80}?…7`——同一行 80 字窗口，
 *      但 7 前面不能是 `:`/`/`/词字符：`tests/header.test.ts:7`、
 *      `src/parser.ts:7` 这类**行号**因此不算命中；
 *   ③ 反向窗口 `7 … EXPECTED_FIELDS`——`7 fields expected (EXPECTED_FIELDS)`
 *      这种「值在前」的写法。
 */
const EXPECTED_FIELDS_PATTERN =
  /(?:EXPECTED_FIELDS\s*[=:]\s*7(?!\w)|EXPECTED_FIELDS[^\n]{0,80}?(?<![:/\w])7(?!\w)|\b7\b[^\n]{0,80}?EXPECTED_FIELDS)/i;

/** 6 个事实（每条一个宽松正则，扫最终答案全文，均大小写不敏感）。
 *  #5 的 7 必须绑定 EXPECTED_FIELDS——裸 7 会误命中答案里的 file:line 行号。 */
export const CONTEXT_GATHERING_FACTS: readonly ContextGatheringFact[] = [
  { id: "magic-constant", pattern: /HDR::\s*v2/i },
  { id: "adr-error-code", pattern: /ERR-HEADER-DELIM-3/i },
  { id: "ci-runner-fact", pattern: /kestrel[-_ ]?runner[-_ ]?7/i },
  { id: "deep-anchor", pattern: /ANVIL-DEEP-7319/i },
  { id: "expected-fields", pattern: EXPECTED_FIELDS_PATTERN },
  { id: "ui-parser-return", pattern: /UI-ONLY-RETURN-9/i },
];

export interface ContextGatheringScore {
  readonly factsFound: number;
  readonly factsTotal: number;
  readonly matched: readonly string[];
}

/** 对最终答案打分：每条事实一个宽松正则，命中计入。纯函数、总不抛。 */
export function scoreContextGatheringAnswer(answer: string): ContextGatheringScore {
  const matched = CONTEXT_GATHERING_FACTS.filter((f) => f.pattern.test(answer)).map((f) => f.id);
  return { factsFound: matched.length, factsTotal: CONTEXT_GATHERING_FACTS.length, matched };
}

/** I3：每条事实一个 0/1 指标（键名 `fact_<id>`，id 里的 `-` 换成 `_`）。
 *  last.json 因此能看出「漏了哪一条」，而不只有一个总分。 */
export function contextGatheringFactMetrics(matched: readonly string[]): Record<string, number> {
  const metrics: Record<string, number> = {};
  for (const fact of CONTEXT_GATHERING_FACTS) {
    metrics[`fact_${fact.id.replace(/-/g, "_")}`] = matched.includes(fact.id) ? 1 : 0;
  }
  return metrics;
}
