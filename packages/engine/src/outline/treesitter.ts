// 2026-12-31 读文件 token 效率弧（M4）：tree-sitter 解析器加载器（懒加载 +
// 按语法缓存；任何失败 = undefined → 调用方落回启发式，绝不抛到工具层）。
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { Language } from "web-tree-sitter";
import { OUTLINE_NODE_RULES, OUTLINE_WASM_FILE, type OutlineGrammar } from "./languages.js";
import { outlineFromTree, type OutlineSymbol } from "./symbols.js";

type WebTreeSitter = typeof import("web-tree-sitter");
let runtimePromise: Promise<WebTreeSitter> | undefined;

function loadRuntime(): Promise<WebTreeSitter> {
  runtimePromise ??= (async () => {
    const mod = await import("web-tree-sitter");
    await mod.Parser.init();
    return mod;
  })();
  return runtimePromise;
}

const languageCache = new Map<OutlineGrammar, Promise<Language | undefined>>();

/** Load one grammar wasm (lazy, cached). undefined = grammar unavailable. */
export function loadOutlineLanguage(grammar: OutlineGrammar): Promise<Language | undefined> {
  const cached = languageCache.get(grammar);
  if (cached !== undefined) return cached;
  const p = (async (): Promise<Language | undefined> => {
    try {
      const mod = await loadRuntime();
      const require = createRequire(import.meta.url);
      const pkgDir = dirname(require.resolve("@vscode/tree-sitter-wasm/package.json"));
      return await mod.Language.load(join(pkgDir, "wasm", OUTLINE_WASM_FILE[grammar]));
    } catch {
      return undefined;
    }
  })();
  languageCache.set(grammar, p);
  return p;
}

/** Parse with tree-sitter and extract symbols. undefined = fall back. */
export async function treeSitterOutline(
  text: string,
  grammar: OutlineGrammar,
  loadLanguage: (g: OutlineGrammar) => Promise<Language | undefined> = loadOutlineLanguage,
): Promise<OutlineSymbol[] | undefined> {
  const language = await loadLanguage(grammar);
  if (language === undefined) return undefined;
  try {
    const mod = await loadRuntime();
    const parser = new mod.Parser();
    parser.setLanguage(language);
    const tree = parser.parse(text);
    if (tree === null) return undefined;
    return outlineFromTree(tree.rootNode, OUTLINE_NODE_RULES[grammar]);
  } catch {
    return undefined;
  }
}
