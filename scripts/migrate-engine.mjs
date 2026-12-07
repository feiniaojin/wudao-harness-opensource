// P4 engine 迁包搬机器（kernel-architecture T4.1/T4.2d，one-shot 工具）。
//
// 前置：extract-{provider-types,port-members,type-mirrors}.mjs 已生成端口面；
// packages/engine 骨架（package.json/tsconfig/src/{ports,protocol}）在位；
// settings-ops 的 startUiSession 注入已预打。
// 输出：
//   1. packages/engine/src/** 迁入文件（相对 import 重映射 + adapters import
//      改端口缝 + session-engine* 消结巴）；
//   2. packages/cli/src/** 旧路径 shim（kernel-bindings 保装配 + re-export
//      engine 深路径；version.ts 特例保字面量）；
//   3. cli/src/kernel-bindings.ts（端口装配点）。
// 非幂等；跑前工作区须干净。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "packages/cli/src");
const ENG = join(ROOT, "packages/engine/src");

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(ts|tsx)$/.test(e.name)) acc.push(p);
  }
  return acc;
}
const files = walk(SRC);
const fileSet = new Set(files);
const relOf = (f) => relative(SRC, f);

// resolve a relative spec from a cli file to a cli fileSet hit
function resolveRel(fromAbs, spec) {
  let target = resolve(dirname(fromAbs), spec);
  if (target.endsWith(".js")) target = target.slice(0, -3);
  for (const cand of [target + ".ts", target + ".tsx", target, join(target, "index.ts"), join(target, "index.tsx")]) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}

// —— graph + closure ————————————————————————————————————————
const graph = new Map();
for (const f of files) {
  const body = readFileSync(f, "utf8");
  const deps = new Set();
  const specs = [];
  const res = [
    /^import\s+(?:type\s+)?[\s\S]*?from\s+["']([^"']+)["'];?/gm,
    /^export\s+(?:type\s+)?\{[^}]*\}\s*from\s+["']([^"']+)["'];?/gm,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of res) { let m; while ((m = re.exec(body))) specs.push({ spec: m[1], start: m.index, end: m.index + m[0].length, full: m[0] }); }
  for (const { spec } of specs) {
    if (!spec.startsWith(".")) continue;
    const hit = resolveRel(f, spec);
    if (hit) deps.add(hit);
  }
  graph.set(f, { deps, specs, body });
}

const seedDirs = ["driver", "commands", "agents", "peer", "teams", "workflow", "memory", "improve", "extensions"];
const seedFiles = ["skills.ts", "marketplace.ts", "hooks-config.ts", "schedules.ts", "tools.ts", "ui.ts"];
const isSeed = (f) => { const r = relOf(f); return seedDirs.includes(r.split("/")[0]) || seedFiles.includes(r); };
const closure = new Set();
const stack = files.filter(isSeed);
while (stack.length) {
  const f = stack.pop();
  if (closure.has(f)) continue;
  closure.add(f);
  for (const d of graph.get(f).deps) if (!closure.has(d)) stack.push(d);
}

const STAY = new Set(["repl.ts", "index.ts", "ui.ts", "tui/file-card.tsx"]);
const stayDirs = ["terminal", "tui", "constitution", "lsp", "meta"];
const isStay = (r) => STAY.has(r) || stayDirs.includes(r.split("/")[0]);
const expectedClash = new Set(["repl.ts", "ui.ts", "tui/resume.ts", "tui/theme.ts", "tui/input-state.ts", "tui/file-card.tsx", "constitution/store.ts", "constitution/tools.ts", "constitution/prompt.ts"]);
for (const f of closure) {
  const r = relOf(f);
  if (isStay(r) && !expectedClash.has(r)) throw new Error(`unexpected stay-clash: ${r}`);
}

const SPECIAL = {
  "tui/resume.ts": "driver/resume.ts",
  "tui/theme.ts": "viewmodel/theme.ts",
  "tui/input-state.ts": "viewmodel/input-state.ts",
  "constitution/store.ts": "services/constitution/store.ts",
  "constitution/tools.ts": "services/constitution/tools.ts",
  "constitution/prompt.ts": "services/constitution/prompt.ts",
};
const keepDirs = ["driver", "commands", "agents", "peer", "teams", "workflow", "memory", "improve", "extensions", "mcp", "computer", "telemetry"];
function newRelOf(r) {
  r = r.replace(/^driver\/session-engine(-[a-z]+)?\.ts$/, "driver/session$1.ts");
  if (SPECIAL[r]) return SPECIAL[r];
  const top = r.split("/")[0];
  if (keepDirs.includes(top)) return r;
  if (/^doc-/.test(r)) return `doc/${r}`;
  return `services/${r}`;
}
const moves = new Map();
for (const f of closure) {
  const r = relOf(f);
  if (isStay(r) && !SPECIAL[r]) continue;
  moves.set(r, newRelOf(r));
}

// —— port knowledge ————————————————————————————————————————
function exportedNames(p) {
  const body = readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  const names = new Set();
  for (const m of body.matchAll(/(?:^|\n)export\s+(?:declare\s+)?(?:abstract\s+)?(?:interface|type|class|enum|function|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  return names;
}
const P = {
  provider: {
    types: exportedNames(join(ENG, "ports/provider-types.ts")),
    values: new Set(["createProvider","resolveContextWindowTokens","applyWirePersona","resolveProviderConfigResult","parseApiKeyPool","apiKeysOfConfig","loadPersonaRegistry","createLiveKeyPool","serializePrompt","REASONING_EFFORTS","isBuiltinProviderName","defaultProviderRegistryPath","isProviderName","withPersona","lookupPersona","catalogPricesFor","parsePersonaSpec","createPersonaRuntime","createKeyPool","NO_KEY_REASON","effectiveProfiles","readProviderRegistrySync","deriveCachePricing","fetchProviderBalance","PROVIDER_PRESETS","validateUserProviderEntry","writeProviderRegistrySync","BUILTIN_PERSONAS","deletePersonaDefinition","personaIdsInDir","savePersonaDefinition","validatePersonaDefinition","outputLimitEscalateFor","outputEscalationLadderFor","formatFallbackTrail","resolvePersona","isOverloadClassFailure","PROVIDER_PROFILES","supportsReasoningEffort","parseWire","parseReasoningReplay","capClientReasoningReplay","modelAcceptsImages","supportedEfforts","resolveProviderConfig"]),
    module: "provider-port", accessor: "providerPort",
  },
  browser: {
    types: exportedNames(join(ENG, "ports/browser-types.ts")),
    values: new Set(["createBrowserRuntime", "browserToolsFor"]),
    module: "browser-port", accessor: "browserPort",
  },
  companion: {
    types: exportedNames(join(ENG, "ports/companion-types.ts")),
    values: new Set(["createDriverCompanionProducers","laneOfSessionId","decidePulseSpoken","createCompanionStore","utcDay","resolveLaneConfig","isDriveId","WISH_KINDS","WISH_EVENT_KIND","WISH_ADOPTED_EVENT_KIND","WISH_IGNORED_EVENT_KIND","extractLessonCandidates"]),
    module: "companion-port", accessor: "companionPort",
  },
};
const cap = (k) => k.charAt(0).toUpperCase() + k.slice(1);
function pkgKind(spec) {
  if (spec.startsWith("@wudao-org/providers")) return "provider";
  if (spec.startsWith("@wudao-org/browser")) return "browser";
  if (spec.startsWith("@wudao-org/companion")) return "companion";
  return null;
}

const problems = [];
const emits = []; // { oldRel, newRel, body }

for (const [oldRel, newRel] of moves) {
  const abs = join(SRC, oldRel);
  let body = readFileSync(abs, "utf8");

  // —— 定向预处理 ——————————————————————————————
  if (oldRel === "commands/wish.ts") {
    body = body.replace(/^export \{ WISH_ADOPTED_EVENT_KIND, WISH_IGNORED_EVENT_KIND \};\n?/m, "");
  }
  if (oldRel === "longterm-memory.ts") {
    body = body.replace(/^export \{\n  LESSON_IMPERATIVE_MARKERS[^}]*\};\n?/m, "");
  }
  if (oldRel === "driver/agent-driver.ts") {
    body = body.replace(/import \{ parseReplCommand, FIND_TUI_ONLY_NOTICE \} from "\.\.\/repl\.js";/, `import { parseReplCommand, FIND_TUI_ONLY_NOTICE } from "../services/repl-commands.js";`);
    body = body.replace(/import \{ resumeEntries([^}]*)\} from "\.\.\/tui\/resume\.js";/, `import { resumeEntries$1} from "./resume.js";`);
    body = body.replace(/import type \{ ReceiptAnchor \} from "\.\.\/tui\/resume\.js";/, `import type { ReceiptAnchor } from "./resume.js";`);
  }
  if (/^driver\//.test(oldRel) && oldRel !== "driver/agent-driver.ts") {
    body = body.replace(/^import \{ resumeEntries[^}]*\} from "\.\.\/tui\/resume\.js";\n/gm, "");
    body = body.replace(/^import \{ parseReplCommand[^}]*\} from "\.\.\/repl\.js";\n/gm, "");
  }
  body = body.replace(/import type \{ ReplCommand \} from "\.\/repl\.js";/, `import type { ReplCommand } from "../protocol/repl-command.js";`);

  const engineAbs = join(ENG, newRel);
  const typeImports = { provider: new Set(), browser: new Set(), companion: new Set() };
  const valueAliases = { provider: new Map(), browser: new Map(), companion: new Map() }; // localName -> origName
  const splices = [];
  const portTypeNeed = new Set();

  // 语句级匹配（重新扫描当前 body）
  const stmtRes = [
    /^import\s+(type\s+)?([\s\S]*?)\s+from\s+["']([^"']+)["'];?/gm,
    /^export\s+(type\s+)?\{([^}]*)\}\s*from\s+["']([^"']+)["'];?/gm,
    /\bimport\(\s*["']([^"']+)["']\s*\)/g,
  ];
  for (const re of stmtRes) {
    let m;
    while ((m = re.exec(body))) {
      const full = m[0];
      const isExportForm = full.startsWith("export");
      const isDyn = full.startsWith("import(") || /^import\(/.test(full);
      const spec = isDyn ? m[1] : (m[3] ?? m[1]);
      const typeKw = !isDyn && !isExportForm ? m[1] : m[1]; // group1 = "type " when present
      if (!spec) continue;
      const kind = pkgKind(spec);
      if (kind) {
        if (oldRel === "longterm-memory.ts" && spec === "@wudao-org/companion-wiring") {
          splices.push([m.index, m.index + full.length, ""]); // import + re-export 保面在 cli shim 侧
          continue;
        }
        if (isDyn) {
          const after = body.slice(m.index + full.length, m.index + full.length + 1);
          if (after === ".") continue; // inline import("x").Type — 由 inlineRe 处理
          problems.push(`${oldRel}: dynamic import of ${spec}`);
          continue;
        }
        if (isExportForm) {
          // engine 内 re-export adapters 面：值 → 经 accessor 不可能（export 需静态）→ 报问题
          problems.push(`${oldRel}: export-from ${spec}（${m[2].trim()}）`);
          continue;
        }
        const clause = m[2] ?? "";
        const names = clause.replace(/[{}]/g, "").split(",").map((x) => x.trim()).filter(Boolean);
        if (names.length === 0 || names[0].startsWith("*")) { problems.push(`${oldRel}: star import of ${spec}`); continue; }
        for (const rawName of names) {
          const isType = typeKw === "type " || rawName.startsWith("type ");
          const clean = rawName.replace(/^type\s+/, "");
          const [orig, alias] = clean.split(/\s+as\s+/).map((x) => x.trim());
          const pk = P[kind];
          if (pk.values.has(orig)) {
            if (isType) { pk.types.has(orig) ? typeImports[kind].add(alias ?? orig) : problems.push(`${oldRel}: ${orig} 值符号被 type 导入`); continue; }
            valueAliases[kind].set(alias ?? orig, orig);
          } else if (pk.types.has(orig)) {
            typeImports[kind].add(alias ? `${orig} as ${alias}` : orig);
          } else {
            problems.push(`${oldRel}: ${spec} 的 ${orig} 不在端口面`);
          }
        }
        splices.push([m.index, m.index + full.length, ""]);
        continue;
      }
      if (spec.startsWith(".")) {
        const hit = resolveRel(abs, spec);
        if (!hit) continue;
        const hitRel = relOf(hit);
        if (moves.has(hitRel)) {
          let np = relative(dirname(engineAbs), join(ENG, moves.get(hitRel))).replace(/\.tsx?$/, ".js");
          if (!np.startsWith(".")) np = "./" + np;
          splices.push([m.index, m.index + full.length, full.replaceAll(spec, np)]);
        } else if (isStay(hitRel)) {
          problems.push(`${oldRel}: 相对 import "${spec}" → 留 cli 的 ${hitRel}`);
        } else {
          problems.push(`${oldRel}: 相对 import "${spec}" → 未入迁集的 ${hitRel}`);
        }
        continue;
      }
      // inline import("@wudao-org/providers").Type 形态
      if (isDyn && pkgKind(spec)) { /* unreachable (handled above) */ }
    }
  }
  // inline import type refs: import("@wudao-org/providers").X → X（镜像名）
  const inlineRe = /import\(\s*["'](@wudao-org\/(?:providers|browser|companion[a-z-]*))["']\s*\)\.([A-Za-z_$][\w$]*)/g;
  let im;
  while ((im = inlineRe.exec(body))) {
    const kind = pkgKind(im[1]);
    const name = im[2];
    if (P[kind].types.has(name) || P[kind].values.has(name)) {
      typeImports[kind].add(name);
      splices.push([im.index, im.index + im[0].length, name]);
    } else {
      problems.push(`${oldRel}: inline import(${im[1]}).${name} 不在端口面`);
    }
  }

  // 应用 splice（倒序、区间去重）
  splices.sort((a, b) => b[0] - a[0]);
  let lastStart = Infinity;
  for (const [s, e, t] of splices) {
    if (e > lastStart) continue; // 重叠跳过（保守）
    body = body.slice(0, s) + t + body.slice(e);
    lastStart = s;
  }

  // 值引用前缀化（三类位置须豁免：typeof 位、export 子句、对象字面量键）
  // 1) typeof SYM → XxxPort["SYM"]（typeof 后只能跟标识符，不能跟调用式）
  for (const kind of ["provider", "browser", "companion"]) {
    for (const [local, orig] of valueAliases[kind]) {
      const reT = new RegExp(`typeof\\s+${local}(?![\\w$])`, "g");
      if (reT.test(body)) portTypeNeed.add(kind);
      body = body.replace(reT, `${cap(kind)}Port["${orig}"]`);
    }
  }
  // 2) 掩码 export { ... }; 子句（局部再导出的绑定名不得前缀）
  const masks = [];
  body = body.replace(/^export\s+\{[^}]*\};?$/gm, (mm) => { masks.push(mm); return `/*__MASK${masks.length - 1}__*/`; });
  // 2.5) spread 位：...SYM → ...accessor().SYM（点号回溯会挡 spread，先吃掉）
  for (const kind of ["provider", "browser", "companion"]) {
    for (const [local, orig] of valueAliases[kind]) {
      const accessor = `${P[kind].accessor}()`;
      const reS = new RegExp(`\\.\\.\\.${local}(?![\\w$])`, "g");
      body = body.replace(reS, `...${accessor}.${orig}`);
    }
  }
  // 3) 通用前缀（负向先行排除后随 ":" 的对象键位）
  for (const kind of ["provider", "browser", "companion"]) {
    for (const [local, orig] of valueAliases[kind]) {
      const accessor = `${P[kind].accessor}()`;
      const re = new RegExp(`(?<![\\w$.\\/"'])${local}(?![\\w$])(?!\\s*:)`, "g");
      body = body.replace(re, `${accessor}.${orig}`);
    }
  }
  body = body.replace(/\/\*__MASK(\d+)__\*\//g, (_mm, i) => masks[Number(i)]);

  // 端口 import 头
  const depth = newRel.split("/").length - 1;
  const prefix = "../".repeat(depth) + "ports/";
  const head = [];
  for (const kind of ["provider", "browser", "companion"]) {
    if (valueAliases[kind].size > 0 || portTypeNeed.has(kind)) {
      const extras = portTypeNeed.has(kind) ? `, type ${cap(kind)}Port` : "";
      head.push(`import { ${P[kind].accessor}${extras} } from "${prefix}${P[kind].module}.js";`);
    }
    if (typeImports[kind].size > 0) head.push(`import type { ${[...typeImports[kind]].sort().join(", ")} } from "${prefix}${P[kind].module}.js";`);
  }
  if (head.length) {
    // 插到第一个非注释行之前（保持文件头注释在上）
    const lines = body.split("\n");
    let i = 0;
    while (i < lines.length && (lines[i].startsWith("//") || lines[i].trim() === "")) i++;
    lines.splice(i, 0, ...head);
    body = lines.join("\n");
  }
  emits.push({ oldRel, newRel, body });
}

if (problems.length) {
  console.error(`PROBLEMS (${problems.length}):`);
  for (const p of [...new Set(problems)]) console.error("  -", p);
  process.exit(1);
}

// —— 写出 ————————————————————————————————————————————————
let nEmit = 0, nShim = 0;
for (const { oldRel, newRel, body } of emits) {
  const dst = join(ENG, newRel);
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, body);
  nEmit++;
}
console.log(`engine files written: ${nEmit}; moves: ${moves.size}`);

// —— 校验：engine 内相对 import 不逃逸 ————————————————————————
const engFiles = walk(ENG);
let escapes = 0;
for (const f of engFiles) {
  const b = readFileSync(f, "utf8");
  const re = /(?:from\s+|import\(\s*)["'](\.[^"']+)["']/g;
  let m;
  while ((m = re.exec(b))) {
    const t = resolve(dirname(f), m[1]);
    if (!t.startsWith(ENG)) { console.error(`ESCAPE: ${relative(ENG, f)} -> ${m[1]}`); escapes++; }
  }
  for (const bad of ["@wudao-org/providers", "@wudao-org/browser", "@wudao-org/companion"]) {
    if (b.includes(`from "${bad}`) || b.includes(`import("${bad}`) || b.includes(`from "${bad}"`)) { console.error(`ADAPTER-IMPORT: ${relative(ENG, f)} -> ${bad}`); escapes++; }
  }
}
if (escapes) { console.error(`${escapes} escapes`); process.exit(1); }
console.log("no escapes; no adapter imports in engine.");
