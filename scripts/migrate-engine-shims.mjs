// P4 迁包第二阶段：cli 侧收尾（shim 化 + kernel-bindings + 定向补丁）。
// 前置：migrate-engine.mjs 已写出 packages/engine/src/**（moves 映射在此重算，
// 与搬机器同构）。本脚本会【删除】cli/src 下已迁文件并写 shim。
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "packages/cli/src");

// 与 migrate-engine.mjs 同构的 moves 重算（读 cli 现状已不可——文件还在！
// 此时 cli/src 未删，closure 计算仍有效）。
import { readdirSync } from "node:fs";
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
function resolveRel(fromAbs, spec) {
  let target = resolve(dirname(fromAbs), spec);
  if (target.endsWith(".js")) target = target.slice(0, -3);
  for (const cand of [target + ".ts", target + ".tsx", target, join(target, "index.ts"), join(target, "index.tsx")]) {
    if (fileSet.has(cand)) return cand;
  }
  return null;
}
const graph = new Map();
for (const f of files) {
  const body = readFileSync(f, "utf8");
  const deps = new Set();
  let m;
  const re1 = /^import\s+(?:type\s+)?[\s\S]*?from\s+["']([^"']+)["'];?/gm;
  const re3 = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
  const specs = [];
  while ((m = re1.exec(body))) specs.push(m[1]);
  while ((m = re3.exec(body))) specs.push(m[1]);
  for (const spec of specs) {
    if (!spec.startsWith(".")) continue;
    const hit = resolveRel(f, spec);
    if (hit) deps.add(hit);
  }
  graph.set(f, deps);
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
  for (const d of graph.get(f) ?? []) if (!closure.has(d)) stack.push(d);
}
const STAY = new Set(["repl.ts", "index.ts", "ui.ts", "tui/file-card.tsx"]);
const stayDirs = ["terminal", "tui", "constitution", "lsp", "meta"];
const isStay = (r) => STAY.has(r) || stayDirs.includes(r.split("/")[0]);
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
console.log("moves:", moves.size);

const cliPkg = JSON.parse(readFileSync(join(ROOT, "packages/cli/package.json"), "utf8"));
const VERSION = cliPkg.version;

// —— shim 化 ————————————————————————————————————————
let n = 0;
for (const [oldRel, newRel] of moves) {
  const abs = join(SRC, oldRel);
  const orig = readFileSync(abs, "utf8");
  const hasDefault = /^export default/m.test(orig);
  const engineSpec = `@wudao-org/engine/${newRel.replace(/\.tsx?$/, "")}`;
  const depth = oldRel.split("/").length - 1;
  const bindImport = `${"../".repeat(depth)}kernel-bindings.js`;
  let shim = `// P4 engine 迁包 shim（kernel-architecture T4.1）：实体已迁
// packages/engine/src/${newRel}；本文件保旧路径与旧导出面（cli 内部与
// tests 的既有 import 零改动），并在加载时确保端口装配（kernel-bindings）。
import "${bindImport}";
export * from "${engineSpec}";
`;
  if (hasDefault) shim += `export { default } from "${engineSpec}";\n`;
  if (oldRel === "version.ts") {
    shim = `// P4 engine 迁包 shim：VERSION 字面量留在 cli（check-version-positions
// 版本位门读此处字面量——门本身钉死与 engine/package.json 等十位一致）；
// 其余成员 re-export engine。
export const VERSION = "${VERSION}";
export { maxTurns, defaultMaxSlices } from "${engineSpec}";
`;
  }
  if (oldRel === "commands/wish.ts") {
    shim = shim.replace(`export { default } from "${engineSpec}";`, "");
    shim += `export { WISH_ADOPTED_EVENT_KIND, WISH_IGNORED_EVENT_KIND } from "@wudao-org/companion-wiring/runtime";
`;
  }
  if (oldRel === "longterm-memory.ts") {
    shim = `// P4 engine 迁包 shim：companion 保面 re-export（LESSON_*/extract*
// 单源在私有接线包——engine 不得 import 私有仓，缝 6；本面由 cli 保）。
import "${bindImport}";
export * from "${engineSpec}";
export {
  LESSON_IMPERATIVE_MARKERS, LESSON_CORRECTIVE_MARKERS, LESSON_MIN_CHARS, LESSON_MAX_CHARS,
  LTS_MEMORY_CAPTURE_MAX_PER_SESSION, extractLessonCandidates,
} from "@wudao-org/companion-wiring";
`;
  }
  writeFileSync(abs, shim);
  n++;
}
console.log("shims written:", n);

// —— kernel-bindings.ts ————————————————————————————————
const kb = `// 端口装配点（P4 T4.2/T4.2d）：engine 的 ProviderPort/BrowserPort/
// CompanionPort 在此绑定真实实现。所有迁包 shim 的第一行 import 本模块——
// 任何经 cli 路径进入 engine 的加载序都先完成装配（tests 与 REPL 同链）。
// 正式装配根是 @wudao-org/engine 的 createEngine(deps)（wiring）；本模块是
// 它的 import 副作用形态（幂等 bind），二者等价、可共存。
import { bindProviderPort, bindBrowserPort, bindCompanionPort } from "@wudao-org/engine/ports";
import {
  createProvider, resolveContextWindowTokens, applyWirePersona, resolveProviderConfigResult,
  parseApiKeyPool, apiKeysOfConfig, loadPersonaRegistry, createLiveKeyPool, serializePrompt,
  REASONING_EFFORTS, isBuiltinProviderName, defaultProviderRegistryPath, isProviderName,
  withPersona, lookupPersona, catalogPricesFor, parsePersonaSpec, createPersonaRuntime,
  createKeyPool, NO_KEY_REASON, effectiveProfiles, readProviderRegistrySync, deriveCachePricing,
  fetchProviderBalance, PROVIDER_PRESETS, validateUserProviderEntry, writeProviderRegistrySync,
  BUILTIN_PERSONAS, deletePersonaDefinition, personaIdsInDir, savePersonaDefinition,
  validatePersonaDefinition, outputLimitEscalateFor, outputEscalationLadderFor,
  formatFallbackTrail, resolvePersona, isOverloadClassFailure, PROVIDER_PROFILES,
  supportsReasoningEffort, parseWire, parseReasoningReplay, capClientReasoningReplay,
  modelAcceptsImages, supportedEfforts, resolveProviderConfig,
} from "@wudao-org/providers";
import { createBrowserRuntime, browserToolsFor } from "@wudao-org/browser";
import { createCompanionPort } from "@wudao-org/companion-wiring/engine-port";

bindProviderPort({
  createProvider, resolveContextWindowTokens, applyWirePersona, resolveProviderConfigResult,
  parseApiKeyPool, apiKeysOfConfig, loadPersonaRegistry, createLiveKeyPool, serializePrompt,
  REASONING_EFFORTS, isBuiltinProviderName, defaultProviderRegistryPath, isProviderName,
  withPersona, lookupPersona, catalogPricesFor, parsePersonaSpec, createPersonaRuntime,
  createKeyPool, NO_KEY_REASON, effectiveProfiles, readProviderRegistrySync, deriveCachePricing,
  fetchProviderBalance, PROVIDER_PRESETS, validateUserProviderEntry, writeProviderRegistrySync,
  BUILTIN_PERSONAS, deletePersonaDefinition, personaIdsInDir, savePersonaDefinition,
  validatePersonaDefinition, outputLimitEscalateFor, outputEscalationLadderFor,
  formatFallbackTrail, resolvePersona, isOverloadClassFailure, PROVIDER_PROFILES,
  supportsReasoningEffort, parseWire, parseReasoningReplay, capClientReasoningReplay,
  modelAcceptsImages, supportedEfforts, resolveProviderConfig,
});
bindBrowserPort({ createBrowserRuntime, browserToolsFor });
bindCompanionPort(createCompanionPort());
`;
writeFileSync(join(SRC, "kernel-bindings.ts"), kb);
console.log("kernel-bindings written");

// —— 定向补丁：tui/file-card.tsx 纯面 re-export ————————————————
const fc = join(SRC, "tui/file-card.tsx");
let fcBody = readFileSync(fc, "utf8");
fcBody = fcBody.replace(`/** The deliverable the driver extracts (file-receipt.ts ToolFileReceipt) —
 *  path=absolute, name=basename, bytes=positive finite. */
export interface FileCardFile {
  readonly path: string;
  readonly name: string;
  readonly bytes: number;
}

/** ω99-131: the deliverable's type mark, derived in the RENDER layer from
 *  the name's extension (the same derivation rule as the web card — the
 *  driver lands only path/name/bytes on the wire). Exported for tests. */
export function fileIconOf(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".xlsx")) return "📊";
  if (n.endsWith(".docx")) return "📄";
  if (n.endsWith(".pptx")) return "📽️";
  return "📦";
}

/** ω99-131: one decimal KB, the receipt's own size format — the card and
 *  the receipt sentence must never disagree about the same file. */
export function formatKb(bytes: number): string {
  return \`\${(bytes / 1024).toFixed(1)} KB\`;
}`, `// P4：fileIconOf/formatKb/FileCardFile 纯面已迁 @wudao-org/engine/viewmodel
// （engine 的 repl-commands 需要；组件留 tui）——此处保面 re-export。
export { fileIconOf, formatKb, type FileCardFile } from "@wudao-org/engine/viewmodel";`);
writeFileSync(fc, fcBody);
console.log("file-card patched");

// —— 定向补丁：repl.ts 的 ReplCommand 单源化（engine/protocol）————————
const repl = join(SRC, "repl.ts");
let replBody = readFileSync(repl, "utf8");
const start = replBody.indexOf("export type ReplCommand =");
if (start === -1) { console.error("ReplCommand def not found in repl.ts"); process.exit(1); }
// 找 union 结束（";" 顶格）
const endMarker = "\n;";
const end = replBody.indexOf(endMarker, start);
if (end === -1) { console.error("ReplCommand end not found"); process.exit(1); }
const replacement = `// P4：ReplCommand 的单源已迁 @wudao-org/engine/protocol（op 面，缝 5）——
// 此处保面 re-export（cli 内部用型与外部消费面零改动）。
import type { ReplCommand } from "@wudao-org/engine/protocol";
export type { ReplCommand };`;
replBody = replBody.slice(0, start) + replacement + replBody.slice(end + endMarker.length);
writeFileSync(repl, replBody);
console.log("repl.ts ReplCommand re-export patched");
