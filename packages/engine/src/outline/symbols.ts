// 2026-12-31 读文件 token 效率弧（M4）：outline 符号提取的纯函数面——
// tree-sitter 树 → 符号表，以及零依赖的启发式兜底（两条 provider 链输出
// 同一形状：`<line>\t<kind>\t<signature>`，同夹具逐字节一致）。
export interface OutlineSymbol {
  readonly line: number;
  readonly kind: string;
  readonly signature: string;
}

export const OUTLINE_MAX_SYMBOLS = 200;
export const MAX_SIGNATURE_CHARS = 120;

/** Minimal structural view of a tree-sitter node — the walker needs only
 *  these members (web-tree-sitter's Node is structurally assignable). */
export interface OutlineNode {
  readonly type: string;
  readonly text: string;
  readonly startIndex: number;
  readonly startPosition: { readonly row: number };
  readonly namedChildren: readonly OutlineNode[];
  childForFieldName(name: string): OutlineNode | null;
  readonly parent: OutlineNode | null;
}

export type OutlineNodeRules = Readonly<Record<string, string>>;

const CONTAINER_KINDS = new Set(["class", "interface", "namespace", "trait", "impl", "mod", "struct", "enum", "record", "module"]);

/** 签名归一化：折空白、去尾部 `{ : ;`、帽 120 字符（超出以 ... 结尾）。 */
export function normalizeSignature(raw: string): string {
  let s = raw.replace(/\s+/g, " ").trim();
  s = s.replace(/[{:;]\s*$/, "").trim();
  if (s.length > MAX_SIGNATURE_CHARS) s = `${s.slice(0, MAX_SIGNATURE_CHARS - 3)}...`;
  return s;
}

/** 符号表渲染：每行 `<line>\t<kind>\t<signature>`；超上限尾部省略并注明。 */
export function formatOutline(symbols: readonly OutlineSymbol[]): string {
  const kept = symbols.slice(0, OUTLINE_MAX_SYMBOLS);
  const body = kept.map((s) => `${s.line}\t${s.kind}\t${s.signature}`).join("\n");
  if (symbols.length <= OUTLINE_MAX_SYMBOLS) return body;
  return `${body}\n… (${symbols.length - OUTLINE_MAX_SYMBOLS} more symbols omitted — outline cap is ${OUTLINE_MAX_SYMBOLS}; read_file the rest)`;
}

function nodeHead(node: OutlineNode): string {
  const body = node.childForFieldName("body");
  const raw = body !== null && body.startIndex >= node.startIndex
    ? node.text.slice(0, body.startIndex - node.startIndex)
    : (node.text.split("\n")[0] ?? "");
  const prefix = node.parent?.type === "export_statement" ? "export " : "";
  return normalizeSignature(prefix + raw);
}

/** 从 tree-sitter 根节点抽符号：命中规则表 → 记符号；容器（类/命名空间等）
 *  向下递归找成员；函数/方法体不递归（不列局部符号）；其余包装节点（export /
 *  decorated_definition 等）透传递归。 */
export function outlineFromTree(root: OutlineNode, table: OutlineNodeRules): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  walkOutline(root, table, false, out);
  out.sort((a, b) => a.line - b.line);
  return out;
}

function walkOutline(node: OutlineNode, table: OutlineNodeRules, inClass: boolean, out: OutlineSymbol[]): void {
  for (const child of node.namedChildren) {
    const rule = table[child.type];
    if (rule !== undefined) {
      if (rule === "variable") {
        // const/let/var 声明：每个 variable_declarator 一个符号，签名 = 声明头 + 名字。
        const decl = child.parent;
        const m = /^(?:export\s+)?(?:declare\s+)?(const|let|var)\b/.exec(decl?.text ?? "");
        const name = child.childForFieldName("name")?.text ?? "";
        if (name !== "") {
          const kw = m?.[1] ?? "var";
          const exp = decl?.parent?.type === "export_statement" || /^export\s/.test(decl?.text ?? "") ? "export " : "";
          out.push({ line: child.startPosition.row + 1, kind: kw, signature: normalizeSignature(`${exp}${kw} ${name}`) });
        }
        continue;
      }
      const kind = rule === "function" && inClass ? "method" : rule;
      out.push({ line: child.startPosition.row + 1, kind, signature: nodeHead(child) });
      if (CONTAINER_KINDS.has(kind)) walkOutline(child, table, kind === "class", out);
      continue;
    }
    // 未命中规则表的节点：包装节点（export_statement / decorated_definition …）→ 透传递归。
    walkOutline(child, table, inClass, out);
  }
}

interface HeuristicRule {
  readonly re: RegExp;
  readonly kind: string | ((m: RegExpExecArray, inClass: boolean) => string);
  readonly nameIdx?: number;
  readonly cutAtEq?: boolean;
  readonly classHeader?: boolean;
  /** 终审 I2：只在顶层 / 类与命名空间体（无 block 作用域）内接受。 */
  readonly topLevelOnly?: boolean;
}

const HEURISTIC_RULES: readonly HeuristicRule[] = [
  { re: /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?function\*?\s+([A-Za-z_$][\w$]*)/, kind: "function" },
  { re: /^(\s*)(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, kind: "class", nameIdx: 2, classHeader: true },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?interface\s+([A-Za-z_$][\w$]*)/, kind: "interface" },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?type\s+([A-Za-z_$][\w$]*)\b[^=]*=/, kind: "type" },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)/, kind: "enum" },
  { re: /^\s*(?:export\s+)?(?:declare\s+)?namespace\s+([A-Za-z_$][\w$]*)/, kind: "namespace" },
  { re: /^\s*(?:export\s+)?(const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/, kind: (m) => m[1] ?? "const", nameIdx: 2, cutAtEq: true, topLevelOnly: true },
  { re: /^\s*(?:pub\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/, kind: "function" },
  { re: /^\s*func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/, kind: "function" },
  { re: /^\s*(?:pub\s+)?(struct|enum|trait|type)\s+([A-Za-z_]\w*)/, kind: (m) => m[1] ?? "type", nameIdx: 2 },
  { re: /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/, kind: (_m, inClass) => (inClass ? "method" : "function"), nameIdx: 2 },
  { re: /^(\s*)class\s+([A-Za-z_]\w*)/, kind: "class", nameIdx: 2, classHeader: true },
];

const HEURISTIC_METHOD_RE = /^(\s*)(?:public\s+|private\s+|protected\s+|static\s+|async\s+|readonly\s+|override\s+|get\s+|set\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/;
const HEURISTIC_CONTROL = new Set(["if", "for", "while", "switch", "catch", "return", "function", "else", "do", "try", "with", "throw", "new", "typeof", "await", "yield", "super", "import", "export"]);

function heuristicSignature(line: string, cutAtEq: boolean): string {
  let head = line;
  if (cutAtEq) {
    const eq = head.indexOf("=");
    if (eq >= 0) head = head.slice(0, eq);
  } else {
    const brace = head.indexOf("{");
    if (brace >= 0) head = head.slice(0, brace);
  }
  return normalizeSignature(head);
}

type BraceScope = "class" | "namespace" | "block";

/** 终审 I2（round 2）：跨行扫描状态——块注释 + 模板字面量/`${…}` 插值上下文栈。
 *  `"template"` = 模板字面量正文（`{`/`}` 不是代码）；number = 当前 `${…}`
 *  插值的花括号深度（插值内是代码，花括号照常计深度）。跨行保持：多行模板
 *  字面量里插值的收尾 `}` 行不再被当成真实块的闭合。 */
interface BraceScanState {
  inBlockComment: boolean;
  stack: Array<"template" | number>;
}

/** 正则字面量可出现的上一显著字符（`= /…/`、`( /…/`、`{ /…/` …）。 */
const REGEX_PREV_CHAR = /[(,=:[!&|?{};+*%<>~^]/;
/** 正则字面量可出现的上一关键字（`return /…/`、`case /…/` …）。 */
const REGEX_PREV_WORD = new Set(["return", "case", "throw", "typeof", "void", "delete", "in", "of", "yield", "await", "new", "else", "do"]);

function isIdentChar(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch);
}

/** 终审 I2：单行花括号扫描——忽略字符串字面量（' "）、模板字面量正文、
 *  `//` 行注释与块注释（JSDoc 里偶发奇数引号，如 `{"continue":true,"feedback}`
 *  会让纯行扫描失配 → 永久 block 作用域），并跳过正则字面量里的 `{`。
 *  返回净 `{` 数（正=开，负=闭）；模板/块注释状态跨行保存在 `state`。 */
function scanBraceNet(line: string, state: BraceScanState): number {
  const stack = state.stack;
  let net = 0;
  let quote: string | null = null; // ' or "（单行字符串）
  let prev = ""; // last significant char outside strings/comments
  let prevWord = ""; // last complete word before the current position
  let word = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (state.inBlockComment) {
      if (ch === "*" && line[i + 1] === "/") { state.inBlockComment = false; i += 1; }
      continue;
    }
    const top = stack[stack.length - 1];
    if (top === "template") {
      if (ch === "\\") { i += 1; continue; }
      if (ch === "`") { stack.pop(); prev = "`"; continue; }
      if (ch === "$" && line[i + 1] === "{") { stack.push(0); i += 1; prev = "{"; continue; }
      continue;
    }
    if (quote !== null) {
      if (ch === "\\") { i += 1; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (isIdentChar(ch)) { word += ch; prev = ch; continue; }
    if (word !== "") { prevWord = word; word = ""; }
    if (ch === "/" && line[i + 1] === "*") { state.inBlockComment = true; i += 1; continue; }
    if (ch === "/" && line[i + 1] === "/") break;
    // 正则字面量（`= /…/`、`return /…/` 等）里的 `{` 不是块开——跳到收尾 `/`。
    if (ch === "/" && (prev === "" || REGEX_PREV_CHAR.test(prev) || REGEX_PREV_WORD.has(prevWord))) {
      i += 1;
      let inClass = false;
      for (; i < line.length; i += 1) {
        const c = line[i]!;
        if (c === "\\") { i += 1; continue; }
        if (c === "[") { inClass = true; continue; }
        if (c === "]") { inClass = false; continue; }
        if (c === "/" && !inClass) break;
      }
      prev = "/";
      prevWord = "";
      continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; prev = ch; continue; }
    if (ch === "`") { stack.push("template"); prev = "`"; continue; }
    if (ch === "{") {
      if (typeof top === "number") stack[stack.length - 1] = top + 1;
      else net += 1;
      prev = "{";
      continue;
    }
    if (ch === "}") {
      if (typeof top === "number") {
        if (top === 0) stack.pop();
        else stack[stack.length - 1] = top - 1;
      } else {
        net -= 1;
      }
      prev = "}";
      continue;
    }
    if (ch !== " " && ch !== "\t") prev = ch;
  }
  return net;
}

/** Zero-dependency fallback: line-regex symbol heads + a small indent stack so
 *  Python `def` inside a `class` is reported as a method. 终审 I2：再加一个
 *  花括号作用域栈（class / namespace / block）——函数体与嵌套块里的
 *  `const/let/var` 与方法形态行不再冒充文件级符号。 */
export function heuristicOutline(text: string): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  const lines = text.split("\n");
  const classIndents: number[] = [];
  const braceScopes: BraceScope[] = [];
  const braceScan: BraceScanState = { inBlockComment: false, stack: [] };
  // 终审 I2（round 2）：Allman 风格类头（`class C` 与 `{` 不同行）——记住待认领
  // 的 class/namespace 作用域，交给下一个开括号。
  let pendingScope: BraceScope | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim() === "") continue;
    const indent = line.length - line.trimStart().length;
    while (classIndents.length > 0 && indent <= classIndents[classIndents.length - 1]!) classIndents.pop();
    const inClass = classIndents.length > 0;
    // 终审 I2：只有顶层 / 类与命名空间体内（栈里没有 block）才接受局部形态规则。
    const atTopScope = !braceScopes.includes("block");
    let matched = false;
    let matchedScope: BraceScope | null = null;
    for (const rule of HEURISTIC_RULES) {
      const m = rule.re.exec(line);
      if (m === null) continue;
      const name = m[rule.nameIdx ?? 1];
      if (name === undefined || name === "") continue;
      if (rule.topLevelOnly === true && !atTopScope) continue;
      const kind = typeof rule.kind === "function" ? rule.kind(m, inClass) : rule.kind;
      out.push({ line: i + 1, kind, signature: heuristicSignature(line, rule.cutAtEq === true) });
      if (rule.classHeader === true) classIndents.push(indent);
      if (kind === "class") matchedScope = "class";
      else if (kind === "namespace") matchedScope = "namespace";
      matched = true;
      break;
    }
    if (!matched) {
      const mm = HEURISTIC_METHOD_RE.exec(line);
      if (atTopScope && mm !== null && !HEURISTIC_CONTROL.has(mm[2] ?? "")) {
        out.push({ line: i + 1, kind: "method", signature: heuristicSignature(line, false) });
      }
    }
    const net = scanBraceNet(line, braceScan);
    if (net > 0) {
      const scope = pendingScope ?? matchedScope ?? "block";
      pendingScope = null;
      for (let k = 0; k < net; k += 1) braceScopes.push(scope);
    } else if (net < 0) {
      for (let k = 0; k < -net; k += 1) braceScopes.pop();
    } else if (matchedScope !== null) {
      pendingScope = matchedScope;
    }
  }
  return out;
}
