// Emit `declare` shapes for VALUE members (functions/consts) of a package's
// public .d.ts face, plus a `typeof`-based interface listing. Appends to a
// given port shape file. Used for engine's provider/browser/companion ports.
// Source of truth = the package's dist/*.d.ts (inferred const types included).
import ts from "typescript";
import { readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// config: [distDir, member names, outFile]
const CONFIGS = [
  {
    label: "providers",
    dist: join(ROOT, "packages/providers/dist"),
    members: [
      "createProvider", "resolveContextWindowTokens", "applyWirePersona",
      "resolveProviderConfigResult", "parseApiKeyPool", "apiKeysOfConfig",
      "loadPersonaRegistry", "createLiveKeyPool", "serializePrompt",
      "REASONING_EFFORTS", "isBuiltinProviderName", "defaultProviderRegistryPath",
      "isProviderName", "withPersona", "lookupPersona", "catalogPricesFor",
      "parsePersonaSpec", "createPersonaRuntime", "createKeyPool", "NO_KEY_REASON",
      "effectiveProfiles", "readProviderRegistrySync", "deriveCachePricing",
      "fetchProviderBalance", "PROVIDER_PRESETS", "validateUserProviderEntry",
      "writeProviderRegistrySync", "BUILTIN_PERSONAS", "deletePersonaDefinition",
      "personaIdsInDir", "savePersonaDefinition", "validatePersonaDefinition",
      "outputLimitEscalateFor", "outputEscalationLadderFor", "formatFallbackTrail",
      "resolvePersona", "isOverloadClassFailure", "PROVIDER_PROFILES",
      "supportsReasoningEffort", "parseWire", "parseReasoningReplay",
      "capClientReasoningReplay", "modelAcceptsImages", "supportedEfforts",
      "resolveProviderConfig", "sanitizeModelSelection",
    ],
    out: join(ROOT, "packages/engine/src/ports/provider-port-shape.generated.ts"),
    interfaceName: "ProviderPortShape",
    headerImports: [
      "import type { ProviderConfig, ProviderName, ReasoningEffort, ReasoningReplay, ReasoningFormat, EffectiveProfile, KeyPool, KeyPoolOptions, PersonaDefinition, PersonaRegistry, PersonaRuntime, PersonaRuntimeSlots, ResolvedPersona, UserProviderConfig, ProviderSelection, ProviderBalance, ProviderConfigResult, ProtocolId, RegistryLoadResult, ModelPrices, LayerFlags, AttachmentResolver, ProviderModelEntry, StreamIdleWarningInfo, WindowMode, BuiltinProviderName, WirePersona, CredentialsMap, PriceSource, ProviderRegistryFile, ProviderProfile, ProviderOptions, InputModality, ModelCompanionParams, SanitizedModelSelection, RetiredModelAliases } from \"./provider-types.js\";",
      "import type { ModelClient, Tool, AgentMessage, ImageAttachmentRef, ModelInput, CachePricing } from \"@wudao-org/core\";",
    ],
  },
  {
    label: "browser",
    dist: join(ROOT, "packages/browser/dist"),
    members: ["createBrowserRuntime", "browserToolsFor"],
    out: join(ROOT, "packages/engine/src/ports/browser-port-shape.generated.ts"),
    interfaceName: "BrowserPortShape",
    headerImports: [
      "import type { BrowserRuntime, BrowserRuntimeOptions, BrowserImageSink } from \"./browser-types.js\";",
      "import type { Tool } from \"@wudao-org/core\";",
    ],
  },
  {
    label: "companion-wiring",
    dist: join(ROOT, "../wudao-brain/packages/companion-wiring/dist"),
    members: [
      "createDriverCompanionProducers", "laneOfSessionId", "decidePulseSpoken",
      "createCompanionStore", "utcDay", "resolveLaneConfig", "isDriveId",
      "WISH_KINDS", "WISH_EVENT_KIND", "WISH_ADOPTED_EVENT_KIND", "WISH_IGNORED_EVENT_KIND", "extractLessonCandidates",
    ],
    out: join(ROOT, "packages/engine/src/ports/companion-port-shape.generated.ts"),
    interfaceName: "CompanionPortShape",
    headerImports: [
      "import type { CompanionLane, CompanionProducers, PulseSpokenLine, CompanionStore, CompanionSettings, CompanionLaneConfig, DriveId } from \"./companion-types.js\";",
    ],
  },
  {
    label: "companion",
    dist: join(ROOT, "../wudao-brain/packages/companion/dist"),
    members: ["WISH_KINDS"],
    out: join(ROOT, "packages/engine/src/ports/companion-port-shape2.generated.ts"),
    interfaceName: "CompanionPortShape2",
    headerImports: [
      "import type { WishKind } from \"./companion-types.js\";",
    ],
  },
];

function walkDts(dir, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkDts(p, acc);
    else if (/\.d\.ts$/.test(e.name)) acc.push(p);
  }
  return acc;
}

const printer = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed });

for (const cfg of CONFIGS) {
  // map name -> { dts, node }
  const found = new Map();
  for (const f of walkDts(cfg.dist)) {
    const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.ES2022, true);
    for (const st of sf.statements) {
      if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
      if (ts.isFunctionDeclaration(st) && st.name) found.set(st.name.text, { f, sf, st });
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) found.set(d.name.text, { f, sf, st: d, parent: st });
        }
      }
    }
  }
  const missing = cfg.members.filter((m) => !found.has(m));
  if (missing.length) { console.error(`[${cfg.label}] MISSING:`, missing.join(", ")); }
  let out = `// GENERATED by scripts/extract-port-members.mjs — ${cfg.label} value-port shape.
// 镜像来源：${relative(ROOT, cfg.dist)}/*.d.ts。勿手改；结构一致性由
// packages/cli/src/kernel-bindings.ts 装配点的 tsc 结构检查兜底。
` + (cfg.headerImports ?? []).join("\n") + "\n\n";
  const decls = [];
  const members = [];
  for (const m of cfg.members) {
    const hit = found.get(m);
    if (!hit) continue;
    if (ts.isFunctionDeclaration(hit.st)) {
      // drop export modifier, keep declare
      const text = printer.printNode(ts.EmitHint.Unspecified, hit.st, hit.sf)
        .replace(/^export\s+declare\s+/, "declare ").replace(/^export\s+/, "declare ");
      decls.push(text);
      members.push(`  ${m}: typeof ${m};`);
    } else {
      // variable declaration: print parent statement, drop export
      const text = printer.printNode(ts.EmitHint.Unspecified, hit.parent, hit.sf)
        .replace(/^export\s+declare\s+/, "declare ").replace(/^export\s+/, "declare ");
      decls.push(text);
      members.push(`  readonly ${m}: typeof ${m};`);
    }
  }
  out += decls.join("\n") + "\n\n";
  if (cfg.interfaceName) out += `export interface ${cfg.interfaceName} {\n` + members.join("\n") + "\n}\n";
  writeFileSync(cfg.out, out);
  console.log(`[${cfg.label}] wrote ${cfg.out} (${decls.length} decls, ${missing.length} missing)`);
}
