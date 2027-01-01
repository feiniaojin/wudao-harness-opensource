// 2026-12-31 读文件 token 效率弧（M4）：outline 的语言表——扩展名 → 语法名、
// 语法名 → @vscode/tree-sitter-wasm 的 wasm 文件名、语法 → tree-sitter 节点
// 类型 → 符号 kind 的规则表。TS/JS/Python 是测试钉住的主路径，其余为尽力而为。
import type { OutlineNodeRules } from "./symbols.js";

export type OutlineGrammar =
  | "typescript" | "tsx" | "javascript" | "python" | "go" | "rust"
  | "java" | "ruby" | "csharp" | "cpp" | "php" | "bash";

export const OUTLINE_GRAMMAR_BY_EXT: Readonly<Record<string, OutlineGrammar>> = {
  ".ts": "typescript", ".mts": "typescript", ".cts": "typescript",
  ".tsx": "tsx", ".jsx": "tsx",
  ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
  ".java": "java",
  ".rb": "ruby",
  ".cs": "csharp",
  ".cpp": "cpp", ".cc": "cpp", ".cxx": "cpp", ".hpp": "cpp", ".h": "cpp",
  ".php": "php",
  ".sh": "bash", ".bash": "bash",
};

export const OUTLINE_WASM_FILE: Readonly<Record<OutlineGrammar, string>> = {
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  javascript: "tree-sitter-javascript.wasm",
  python: "tree-sitter-python.wasm",
  go: "tree-sitter-go.wasm",
  rust: "tree-sitter-rust.wasm",
  java: "tree-sitter-java.wasm",
  ruby: "tree-sitter-ruby.wasm",
  csharp: "tree-sitter-c-sharp.wasm",
  cpp: "tree-sitter-cpp.wasm",
  php: "tree-sitter-php.wasm",
  bash: "tree-sitter-bash.wasm",
};

const JS_TS_NODES: OutlineNodeRules = {
  function_declaration: "function",
  generator_function_declaration: "function",
  function_signature: "function",
  class_declaration: "class",
  abstract_class_declaration: "class",
  class: "class",
  interface_declaration: "interface",
  type_alias_declaration: "type",
  enum_declaration: "enum",
  namespace: "namespace",
  internal_module: "namespace",
  method_definition: "method",
  method_signature: "method",
  variable_declarator: "variable",
};

export const OUTLINE_NODE_RULES: Readonly<Record<OutlineGrammar, OutlineNodeRules>> = {
  typescript: JS_TS_NODES,
  tsx: JS_TS_NODES,
  javascript: JS_TS_NODES,
  python: { function_definition: "function", class_definition: "class" },
  go: { function_declaration: "function", method_declaration: "method", type_declaration: "type" },
  rust: {
    function_item: "function", struct_item: "struct", enum_item: "enum", trait_item: "trait",
    impl_item: "impl", mod_item: "mod", type_item: "type", const_item: "const",
    static_item: "static", macro_definition: "macro",
  },
  java: {
    class_declaration: "class", interface_declaration: "interface", enum_declaration: "enum",
    record_declaration: "record", method_declaration: "method", constructor_declaration: "constructor",
  },
  ruby: { method: "method", singleton_method: "method", class: "class", module: "module" },
  csharp: {
    class_declaration: "class", interface_declaration: "interface", struct_declaration: "struct",
    enum_declaration: "enum", record_declaration: "record", method_declaration: "method",
    constructor_declaration: "constructor", property_declaration: "property", namespace_declaration: "namespace",
  },
  cpp: { function_definition: "function", class_specifier: "class", struct_specifier: "struct", enum_specifier: "enum", namespace_definition: "namespace" },
  php: { function_definition: "function", class_declaration: "class", interface_declaration: "interface", trait_declaration: "trait", method_declaration: "method" },
  bash: { function_definition: "function" },
};
