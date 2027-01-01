// 2026-12-31 读文件 token 效率弧（M4）：outline 工具——先看结构（符号名+行号
// +签名）再决定读哪几行，替代「为了理解而整文件读」。强度诚实的边界写在
// 描述里：outline 只服务理解/定位，编辑前仍要 read_file 要改的几行。
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import type { Language } from "web-tree-sitter";
import { buildTool, resolveWorkspacePathProbing } from "@wudao-org/core";
import { formatOutline, heuristicOutline, type OutlineSymbol } from "./symbols.js";
import { OUTLINE_GRAMMAR_BY_EXT, type OutlineGrammar } from "./languages.js";
import { loadOutlineLanguage, treeSitterOutline } from "./treesitter.js";

export type OutlineLanguageLoader = (grammar: OutlineGrammar) => Promise<Language | undefined>;

/** Extract a file's symbols: tree-sitter when the grammar for this extension is
 *  available, the line heuristic otherwise (or when the loader fails). */
export async function outlineContent(
  text: string,
  filePath: string,
  loadLanguage: OutlineLanguageLoader = loadOutlineLanguage,
): Promise<OutlineSymbol[]> {
  const grammar = OUTLINE_GRAMMAR_BY_EXT[extname(filePath).toLowerCase()];
  if (grammar !== undefined) {
    const fromTree = await treeSitterOutline(text, grammar, loadLanguage);
    if (fromTree !== undefined) return fromTree;
  }
  return heuristicOutline(text);
}

export function createOutlineTool(options: { workspaceRoot?: string }) {
  return buildTool({
    name: "outline",
    promptSnippet: "list a source file's symbols with line numbers (no bodies)",
    // 2026-12-31 读文件 token 效率弧 M4：M24 declaration — NEW tool: name +
    // description + parameters schema + promptSnippet + promptGuidelines（guide
    // 节按名字排序：list_dir 与 read_file 之间）= ONE cross-version cold turn
    // (cold turn expected) + 每请求 tools 数组字节增加（与 M1/M5 同批冷轮）。
    // 2027-01-01 A/B 度量后压缩：description/parameters/promptGuidelines 字节
    // 瘦身（每轮都进请求；outline 实测 5 跑仅 1 次被调用）——字节变化 = ONE
    // cross-version cold turn（cold turn expected）。
    promptGuidelines: [
      "Use outline to see a file's structure before reading only the range you need — outline never replaces reading code you will edit.",
    ],
    description:
      "Outline a source file's symbols instead of reading its body: one line per symbol as '<1-based line>\\t<kind>\\t<signature>', sorted by line (kinds: function, method, class, interface, type, enum, namespace, const/let/var, struct, trait, impl, mod, record, property, constructor, module). Tree-sitter when a grammar is available (TS, JS, Python, Go, Rust, Java, Ruby, C#, C/C++, PHP, Bash), a line heuristic otherwise; at most 200 symbols. Do NOT use it to read a body (read_file with offset/limit) or to search across files (grep).",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Source file to outline." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    isReadOnly: () => true,
    isConcurrencySafe: () => true,
    async execute(raw) {
      try {
        const pathArg = raw.path;
        if (typeof pathArg !== "string" || pathArg.trim() === "") throw new Error("path must be a non-empty string");
        let absPath = pathArg;
        if (options.workspaceRoot !== undefined) {
          const r = await resolveWorkspacePathProbing(options.workspaceRoot, pathArg);
          if (!r.ok) return { content: `outline failed: ${r.error}`, isError: true };
          absPath = r.path.absPath;
        }
        const content = await readFile(absPath, "utf8");
        if (content === "") return { content: "(empty file)" };
        const symbols = await outlineContent(content, absPath);
        if (symbols.length === 0) return { content: "(no symbols found)" };
        return { content: formatOutline(symbols), provenance: "user-file" };
      } catch (err) {
        return { content: `outline failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
  });
}
