// Extract the exported TYPE surface needed by engine from providers source.
// Emits a self-contained mirror file (engine/src/ports/provider-types.ts).
// Types referencing @wudao-org/core types keep importing them from core.
import ts from "typescript";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PSRC = join(ROOT, "packages/providers/src");

const SEEDS = [
  "ProviderConfig", "ProviderName", "BuiltinProviderName", "ReasoningEffort",
  "PersonaRegistry", "PersonaRuntime", "ResolvedPersona", "ProtocolId",
  "EffectiveProfile", "KeyPool", "RegistryLoadResult", "ProviderBalance",
  "ProviderModelEntry", "UserProviderConfig", "PersonaDefinition", "LayerFlags",
  "AttachmentResolver", "ReasoningReplay", "StreamIdleWarningInfo",
  "ProviderSelection", "WindowMode", "ModelPrices", "ReasoningFormat",
  "WirePersona", "CredentialsMap", "ProviderConfigResult", "KeyPoolOptions",
  "PersonaRuntimeSlots", "PriceSource", "CachePricing", "ProviderRegistryFile",
  "ProviderProfile", "ProviderOptions", "InputModality", "CachePricing",
  "ModelCompanionParams", "SanitizedModelSelection", "RetiredModelAliases",
];

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.ts$/.test(e.name) && !/\.d\.ts$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const files = walk(PSRC);
// name -> { file, node }
const types = new Map(); // interfaces & type aliases
const consts = new Map(); // const declarations (for typeof refs)
for (const f of files) {
  const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.ES2022, true);
  for (const st of sf.statements) {
    const exported = st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
      if (!types.has(st.name.text)) types.set(st.name.text, { file: f, node: st, sf });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name)) consts.set(d.name.text, { file: f, node: st, sf });
      }
    } else if (ts.isEnumDeclaration(st)) {
      types.set(st.name.text, { file: f, node: st, sf });
    }
  }
}

// which names does @wudao-org/core export? (for unresolved refs)
const coreIndex = readFileSync(join(ROOT, "packages/core/src/index.ts"), "utf8");
const coreExported = new Set();
for (const m of coreIndex.matchAll(/\b(?:type\s+)?([A-Za-z_$][\w$]*)\s*(?:,|}|;|$)/g)) coreExported.add(m[1]);
// Also scan core index export-from statements crudely: re-exported names via `export { X }` / `export type { X }`
const coreDts = join(ROOT, "packages/core/dist/index.d.ts");
if (existsSync(coreDts)) {
  for (const m of readFileSync(coreDts, "utf8").matchAll(/export (?:declare )?(?:type|interface|class|const|function|enum) ([A-Za-z_$][\w$]*)/g)) coreExported.add(m[1]);
}

// walk seeds, collect closure
const collected = new Map(); // name -> source text
const neededConsts = new Map();
const unresolved = new Set();
const externalPkgs = new Set();
function refNames(node) {
  const names = new Set();
  const visit = (n) => {
    if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) names.add(n.typeName.text);
    if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
      externalPkgs.add(n.argument.literal.text);
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(node, visit);
  return names;
}
const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });
function collect(name) {
  if (collected.has(name) || neededConsts.has(name)) return;
  const t = types.get(name);
  if (t) {
    collected.set(name, { file: t.file, text: printer.printNode(ts.EmitHint.Unspecified, t.node, t.sf) });
    for (const r of refNames(t.node)) resolveRef(r);
    return;
  }
  const c = consts.get(name);
  if (c) {
    neededConsts.set(name, { file: c.file, text: printer.printNode(ts.EmitHint.Unspecified, c.node, c.sf) });
    for (const r of refNames(c.node)) resolveRef(r);
    return;
  }
  if (coreExported.has(name)) { externalPkgs.add("@wudao-org/core"); return; }
  unresolved.add(name);
}
function resolveRef(r) {
  if (["readonly", "string", "number", "boolean", "unknown", "any", "never", "void", "object", "null", "undefined", "Record", "Partial", "Readonly", "Pick", "Omit", "Array", "Promise", "Map", "Set", "Awaited", "ReturnType", "Parameters"].includes(r)) return;
  collect(r);
}
for (const s of SEEDS) collect(s);

// group by source file to preserve order & detect cross-file needs
const byFile = new Map();
for (const [name, info] of [...collected, ...neededConsts]) {
  if (!byFile.has(info.file)) byFile.set(info.file, []);
  byFile.get(info.file).push(name);
}
let out = `// @wudao-org/engine — provider model type mirror (kernel-architecture P4).
//
// 镜像来源：@wudao-org/providers 的公开类型面（spec §2 规则 3：engine 不得
// import adapters——providers 的类型也不行，depcruise tsPreCompilationDeps 把
// import type 同样计边）。镜像与本尊的结构一致性由装配点
// (packages/cli/src/kernel-bindings.ts) 的 tsc 结构检查兜底：漂移即红。
// 收窄路径（P5+）：这些类型应上收到 core/src/ports（spec §3 端口表），
// providers 届时从 core re-export——本镜像随之退役。
// 生成方式：scripts/extract-provider-types.mjs（TS compiler API 抽取，勿手改）。
`;
const coreTypeNames = new Set();
for (const r of unresolved) {
  if (coreExported.has(r)) coreTypeNames.add(r);
}
for (const forced2 of ["CachePricing"]) if (!coreTypeNames.has(forced2)) {};
if (unresolved.size > coreTypeNames.size) {
  console.error("UNRESOLVED (not in providers src nor core):", [...unresolved].filter((n) => !coreExported.has(n)));
}
const importNames = [...coreTypeNames].filter((n) => !types.has(n) && !consts.has(n) && !collected.has(n) && !neededConsts.has(n));
if (importNames.length) out += `import type { ${importNames.sort().join(", ")} } from "@wudao-org/core";\n`;
for (const forced of ["ImageAttachmentRef", "ModelInput"]) if (!importNames.includes(forced)) importNames.push(forced);
importNames.sort();
if (importNames.length) out += `import type { ${importNames.join(", ")} } from "@wudao-org/core";\n`;
if (externalPkgs.has("@wudao-org/core") && !importNames.length) { /* referenced but all resolved locally */ }
out += "\n";
for (const [file, names] of byFile) {
  out += `// —— from packages/providers/src/${relative(PSRC, file)} ——\n`;
  for (const n of names) {
    const info = collected.has(n) ? collected.get(n) : neededConsts.get(n);
    const body = info.text.replace(/^(\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*)export\s+/, "$1");
    out += "export " + body + "\n\n";
  }
}
if (!collected.has("InputModality")) out += "export type InputModality = \"text\" | \"image\";\n";
writeFileSync(join(ROOT, "packages/engine/src/ports/provider-types.ts"), out);
console.log("types:", collected.size, "consts:", neededConsts.size, "files:", byFile.size);
console.log("core imports:", importNames.join(", ") || "(none)");
console.log("external import-types seen:", [...externalPkgs].join(", ") || "(none)");
