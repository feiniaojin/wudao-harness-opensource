// cjk-punct.ts — 中文文案里的半角标点（census / 就地改全角）。墨玉 §G 的执法工具。
//
// 规矩：中文句子用全角标点（，；：（））。半角逗号混进中文是「开发者顺手打的」
// 的第一眼特征——2026-11-25 census：packages/web/src 311 处（Wizard 45 /
// PersonaPanel 38 / PluginTab 38…）。文案被测试逐字钉着，只能增量清偿：
// 本模块给出「还剩多少处」（ratchet 门用）与「按词法边界安全改写」（清偿用）。
//
// 为什么用 TypeScript 编译器 API 而不是正则：只有解析器知道哪一段是字符串/
// 模板段/JSX 文本——正则会把代码里的括号逗号、注释、正则字面量一起卷进去。
// 括号必须**成对**判（「(权限 0600)」的右括号前是数字，按相邻汉字判会漏成
// 「（权限 0600)」）；模板里括号可以跨 ${} 配对（`${x}（默认档）`）。
//
// 判定（只对文案区间）：
//   · 括号：成对的一对，若「(」前一个字是汉字，或括号内含汉字 → 两头都改全角。
//     不成对的（表情 :） 、代码样例 foo(bar) 汉字）不动。
//   · 逗号/分号/冒号：左邻是汉字或全角右括号，或右邻是汉字 → 改全角。
//     （"12:30"、"https://"、"a,b" 两侧无汉字 → 不动。）
//
// 纯函数、零 IO（读文件由调用方做）。用法：
//   convertSource(text, fileName) → { out, changed }   changed = 仍待改写的处数
//   censusText(text, fileName)    → 同 changed（门的口径）
import ts from "typescript";

const CJK = /[一-鿿]/;
const FULL_PUNCT: Readonly<Record<string, string>> = { ",": "，", ";": "；", ":": "：" };
/** 左邻可视为「中文语境」的字符：汉字、全角右括号、中文右引号。 */
const CJK_LEFT = /[一-鿿）」』]/;

/** 一个「文案单元」：字符串字面量的内部区间，或同一模板表达式各文本段的区间
 *  （按序排列——括号可跨 ${} 配对）。JSX 文本自成单元。 */
type Unit = readonly (readonly [number, number])[];

function collectUnits(sf: ts.SourceFile): Unit[] {
  const units: Unit[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      units.push([[node.getStart(sf) + 1, node.getEnd() - 1]]);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      const parts: Array<[number, number]> = [[node.head.getStart(sf) + 1, node.head.getEnd() - 2]];
      const spans = node.templateSpans;
      for (let i = 0; i < spans.length; i += 1) {
        const lit = spans[i]!.literal;
        const tail = i === spans.length - 1;
        parts.push([lit.getStart(sf) + 1, lit.getEnd() - (tail ? 1 : 2)]);
      }
      units.push(parts);
      // 模板的 ${} 里还能嵌字符串字面量/嵌套模板（`${a ? "accept(默认档)" : b}`）——照常下访。
      for (const span of node.templateSpans) visit(span.expression);
      return;
    }
    if (ts.isJsxText(node)) {
      units.push([[node.pos, node.end]]);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return units;
}

/** 单元内的改写点（绝对偏移 → 替换字符）。两遍：先括号配对，再标点邻判。 */
function unitEdits(source: string, unit: Unit): Map<number, string> {
  const edits = new Map<number, string>();
  // 拼出单元文本与「单元下标 → 绝对偏移」映射。
  let text = "";
  const abs: number[] = [];
  for (const [from, to] of unit) {
    for (let i = from; i < to && i < source.length; i += 1) {
      text += source[i]!;
      abs.push(i);
    }
  }
  const chars = Array.from(text);
  const charAbs: number[] = [];
  { let k = 0; for (const ch of chars) { charAbs.push(abs[k]!); k += ch.length; } }
  const at = (i: number): string => chars[i] ?? "";

  // ① 括号配对。
  const stack: number[] = [];
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < chars.length; i += 1) {
    if (at(i) === "(") stack.push(i);
    else if (at(i) === ")" && stack.length > 0) pairs.push([stack.pop()!, i]);
  }
  for (const [open, close] of pairs) {
    const inside = chars.slice(open + 1, close).join("");
    if (CJK.test(inside) || CJK.test(at(open - 1))) {
      edits.set(charAbs[open]!, "（");
      edits.set(charAbs[close]!, "）");
    }
  }
  // ② 逗号/分号/冒号（在①的结果上判——「）:」的左邻是全角右括号）。
  const eff = (i: number): string => edits.get(charAbs[i]!) ?? at(i);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = at(i);
    if (FULL_PUNCT[ch] === undefined) continue;
    if (CJK_LEFT.test(eff(i - 1)) || CJK.test(eff(i + 1))) edits.set(charAbs[i]!, FULL_PUNCT[ch]!);
  }
  return edits;
}

export interface ConvertResult {
  readonly out: string;
  /** 改写处数（= census 口径：还剩多少处半角标点）。 */
  readonly changed: number;
}

export function convertSource(text: string, fileName = "x.tsx"): ConvertResult {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const edits = new Map<number, string>();
  for (const unit of collectUnits(sf)) {
    for (const [k, v] of unitEdits(text, unit)) edits.set(k, v);
  }
  if (edits.size === 0) return { out: text, changed: 0 };
  const offsets = [...edits.keys()].sort((a, b) => b - a);
  let out = text;
  for (const off of offsets) out = out.slice(0, off) + edits.get(off) + out.slice(off + 1);
  return { out, changed: offsets.length };
}

export function censusText(text: string, fileName?: string): number {
  return convertSource(text, fileName).changed;
}
