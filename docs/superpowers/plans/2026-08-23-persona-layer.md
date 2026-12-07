# Persona 层实施计划（客户端角色扮演）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** wudao-harness 可按层扮演任意 harness 客户端（headers / body / prompt 三层独立开关），v1 内置 claude-code、codex、cursor、opencode、deepseek-harness 五个 persona + 用户自定 JSON，新增 anthropic messages 与 OpenAI Responses 两个协议适配器。

**Architecture:** persona 全部住在 packages/providers（`src/persona/` 模块）：`PersonaRuntime` 可变持有器逐调用被读取——适配器 fetch 入口做层 1（头注入）/层 2（体叠加），`withPersona` decorator 在 ModelClient 之上做层 3（ModelInput 变换 + 工具名双向映射）。cli 只做 REPL 命令/环境变量/切换记录。core **零改动**。

**Tech Stack:** TypeScript ESM strict（NodeNext，相对导入带 `.js` 后缀）、pnpm workspaces、vitest。零新依赖。

**Spec:** `docs/superpowers/specs/2026-08-23-persona-layer-design.md`（commit 19c7a12）。

## Global Constraints

- **core 零改动**：不修改 `packages/core/` 任何文件。persona 不经 `ModelClient` 接口穿线、不塞 `ModelInput`、不复用 core 的 `coldTurnExpected`/`cacheBreakAttribution`（那是 loop 的 compaction 归因域）。
- **persona 是数据不是代码**：body 白名单按协议枚举——openai-chat: `temperature top_p top_k max_tokens reasoning_effort reasoning stop metadata`；anthropic: `temperature top_p top_k max_tokens thinking stop_sequences metadata`；responses: `temperature top_p max_completion_tokens reasoning instructions store metadata`。白名单外键 schema 加载即拒。
- **鉴权永不被 persona 触碰**：header 模板禁含 `authorization` 与 `x-api-key` 键（加载即拒 + 合并时防御性跳过）。
- **模板槽**：只有 `{{sessionId}}`、`{{uuid}}`、`{{iso8601}}` 三个；测试用种子化 slots；引用了 `{{sessionId}}` 但运行时没接 sessionId → 抛错（fail-closed）。
- **prompt 层默认 OFF**：`LayerFlags` 缺省 `{headers:true, body:true, prompt:false}`；persona `defaultLayers` 部分覆盖；命令 flag 再覆盖。
- **注册表三级**：内置（代码内）→ `~/.wudao/personas/*.json` → `<workspace>/.wudao/personas/*.json`，同 id 工作区胜。未知键/坏文件 fail-closed（错误收集并显示，绝不静默忽略）。
- **切换语义**：`/persona` 变异 `PersonaRuntime.current`，下一次模型调用生效（不重建客户端，同 /model 先例）；`/persona off` 与 `--off` = 回 provider 兜底（config.persona 解析结果，无则 null）。
- **WUDAO_PERSONA 语法**：`<id>` 或 `<id>:<层列表>`，层列表 = `headers,body,prompt` 的非空逗号子集，重复/未知项报错；坏值使 `resolveProviderConfigResult` 返回 `{ok:false, reason}`。
- **git 纪律**：禁止 `git add -A`，一律按文件名 stage；`git -C <绝对路径>`；每任务独立提交。
- **测试命令**：providers 任务在 `packages/providers` 目录内跑 `pnpm vitest run tests/<file>`；cli 任务直入 `packages/cli`（root 与 cli 同名 `wudao-harness`，`--filter` 有歧义）；evals 新 suite 需同步 `packages/evals/tests/suites.test.ts` 的 `expect(results.length).toBe(54)` → `55`。
- **合并终门**（最后任务执行）：`pnpm -r --workspace-concurrency=1 build && pnpm -r --workspace-concurrency=1 test`，后台跑必须 `> log; echo GATE_EXIT=$?`，不接 `| tail`。

## File Structure（决策锁定）

```
packages/providers/src/persona/
├── types.ts        # ProtocolId / LayerFlags / PersonaDefinition / ResolvedPersona（纯类型）
├── schema.ts       # validatePersonaDefinition：严格校验 + 白名单表（纯函数）
├── registry.ts     # loadPersonaRegistry(dirs)：三级合并（node:fs，纯参数注入可测）
├── builtins.ts     # BUILTIN_PERSONAS：五个内置 persona（纯数据，出自 doc 90）
├── runtime.ts      # PersonaRuntime / createPersonaRuntime / effectiveLayers / parsePersonaSpec
├── apply.ts        # 模板槽解析 / resolvePersonaHeaders / mergeBodyOverlay / applyWirePersona
└── decorator.ts    # withPersona：层3 变换 + 工具名双向映射
packages/providers/src/
├── anthropic.ts    # 新适配器：messages 协议（generate + SSE stream + thinking）
├── responses.ts    # 新适配器：Responses 协议（generate + 事件流）
├── openai-compatible.ts  # 改：ProviderOptions.personaRuntime + 两处 fetch 注入
├── config.ts       # 改：ProviderConfig.persona + WUDAO_PERSONA 解析
└── index.ts        # 改：persona 出口
packages/cli/src/
├── commands/persona.ts  # 新：解析/校验/格式化/切换记录（纯逻辑，可测）
├── repl.ts         # 改：命令表入口 + 解析分支 + handler + runtime 构造
├── slash-commands.ts    # 改：BUILTIN_COMMANDS 添 persona 条目
└── driver/agent-driver.ts # 改：case "persona" 经 onPersonaSwitch 缝
packages/evals/src/suites/
└── det-55-persona.ts    # 新：persona 开/关请求字节对照行为 pin
docs/research/90-persona-fingerprints.md  # 指纹调研产出（先于 builtins）
```

---

### Task 1: persona 数据模型 + 严格 schema（fail-closed）

**Files:**
- Create: `packages/providers/src/persona/types.ts`
- Create: `packages/providers/src/persona/schema.ts`
- Test: `packages/providers/tests/persona-schema.test.ts`

**Interfaces:**
- Produces（后续任务全部依赖）:
  - `type ProtocolId = "openai-chat" | "anthropic" | "responses"`
  - `interface LayerFlags { headers: boolean; body: boolean; prompt: boolean }`
  - `interface PersonaDefinition { id; displayName; source: {kind; provenance; pinnedVersion}; defaultLayers?; headers: Partial<Record<ProtocolId, Readonly<Record<string, string>>>>; body?; prompt?; confidence? }`
  - `interface ResolvedPersona { definition: PersonaDefinition; layers: LayerFlags }`
  - `function validatePersonaDefinition(raw: unknown): { ok: true; persona: PersonaDefinition } | { ok: false; error: string }`

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-schema.test.ts
import { describe, it, expect } from "vitest";
import { validatePersonaDefinition } from "../src/persona/schema.js";

const good = {
  id: "codex", displayName: "Codex CLI",
  source: { kind: "workspace-source", provenance: "codex-rs client.rs", pinnedVersion: "codex-rs 0.x" },
  headers: { responses: { originator: "codex_cli_rs", session_id: "{{sessionId}}" } },
  body: { responses: { store: false } },
};

describe("validatePersonaDefinition", () => {
  it("accepts a minimal valid persona and normalizes nothing", () => {
    const r = validatePersonaDefinition({ id: "dsh", displayName: "dsh", source: { kind: "workspace-source", provenance: "p", pinnedVersion: "v" }, headers: {} });
    expect(r.ok).toBe(true);
  });
  it("accepts the codex-shaped persona", () => {
    expect(validatePersonaDefinition(good).ok).toBe(true);
  });
  it("rejects unknown top-level keys (fail-closed)", () => {
    const r = validatePersonaDefinition({ ...good, extra: 1 });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("unknown");
  });
  it("rejects unknown protocol ids in headers/body", () => {
    expect(validatePersonaDefinition({ ...good, headers: { gemini: {} } }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, body: { gemini: {} } }).ok).toBe(false);
  });
  it("rejects body keys outside the per-protocol whitelist", () => {
    expect(validatePersonaDefinition({ ...good, body: { responses: { temperature: 0.2 } } }).ok).toBe(true);
    expect(validatePersonaDefinition({ ...good, body: { responses: {evil_key: 1} } }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, body: { openai-chat: { thinking: {} } } }).ok).toBe(false);
  });
  it("rejects auth header keys in persona header maps", () => {
    expect(validatePersonaDefinition({ ...good, headers: { responses: { authorization: "x" } } }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, headers: { anthropic: { "x-api-key": "x" } } }).ok).toBe(false);
  });
  it("rejects non-kebab ids, empty provenance, non-string header values", () => {
    expect(validatePersonaDefinition({ ...good, id: "Bad_Id" }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, source: { kind: "workspace-source", provenance: "", pinnedVersion: "v" } }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, headers: { responses: { n: 3 } } }).ok).toBe(false);
  });
  it("rejects unknown template slots in header values", () => {
    expect(validatePersonaDefinition({ ...good, headers: { responses: { x: "{{wat}}" } } }).ok).toBe(false);
  });
  it("rejects toolNameMap with duplicate display names or key==value", () => {
    const prompt = { toolNameMap: { read_file: "Read", write_file: "Read" } };
    expect(validatePersonaDefinition({ ...good, prompt }).ok).toBe(false);
    expect(validatePersonaDefinition({ ...good, prompt: { toolNameMap: { read_file: "read_file" } } }).ok).toBe(false);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-schema.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/persona/types.ts
export type ProtocolId = "openai-chat" | "anthropic" | "responses";

export interface LayerFlags {
  readonly headers: boolean;
  readonly body: boolean;
  readonly prompt: boolean;
}

export interface PersonaSource {
  readonly kind: "workspace-source" | "external-research";
  readonly provenance: string;
  readonly pinnedVersion: string;
}

export interface SystemStyle {
  readonly mode: "snapshot" | "prefix";
  readonly text: string;
}

export interface PromptStyle {
  readonly system?: SystemStyle;
  /** 我们的工具名 → 客户端显示名。decorator 双向映射（出向改名，入向逆映射 tool_calls）。 */
  readonly toolNameMap?: Readonly<Record<string, string>>;
}

/** 声明式请求体叠加——键必须 ⊆ 该协议白名单（schema.ts），persona 是数据不是代码。 */
export type BodyStyleOverlay = Readonly<Record<string, unknown>>;

export interface PersonaDefinition {
  readonly id: string;                       // kebab-case，注册表主键
  readonly displayName: string;
  readonly source: PersonaSource;
  /** 未提供时默认 { headers: true, body: true, prompt: false }。 */
  readonly defaultLayers?: Partial<LayerFlags>;
  readonly headers: Partial<Record<ProtocolId, Readonly<Record<string, string>>>>;
  readonly body?: Partial<Record<ProtocolId, BodyStyleOverlay>>;
  readonly prompt?: PromptStyle;
  readonly confidence?: "byte-verified" | "community-reverse-engineered";
}

export interface ResolvedPersona {
  readonly definition: PersonaDefinition;
  readonly layers: LayerFlags;
}
```

```ts
// packages/providers/src/persona/schema.ts
import type { BodyStyleOverlay, LayerFlags, PersonaDefinition, ProtocolId, PromptStyle } from "./types.js";

export const PROTOCOL_IDS: readonly ProtocolId[] = ["openai-chat", "anthropic", "responses"];

/** v1 冻结键集（spec §4 层2）。扩键 = 改本表，走评审。 */
export const BODY_WHITELIST: Readonly<Record<ProtocolId, ReadonlySet<string>>> = {
  "openai-chat": new Set(["temperature", "top_p", "top_k", "max_tokens", "reasoning_effort", "reasoning", "stop", "metadata"]),
  anthropic: new Set(["temperature", "top_p", "top_k", "max_tokens", "thinking", "stop_sequences", "metadata"]),
  responses: new Set(["temperature", "top_p", "max_completion_tokens", "reasoning", "instructions", "store", "metadata"]),
};

const AUTH_HEADER_KEYS = new Set(["authorization", "x-api-key"]);
const SLOT_RE = /^\{\{(sessionId|uuid|iso8601)\}\}$/;
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkHeaderMap(where: string, raw: unknown, errors: string[]): void {
  if (!isRecord(raw)) { errors.push(`${where}: header map must be an object`); return; }
  for (const [k, v] of Object.entries(raw)) {
    if (AUTH_HEADER_KEYS.has(k.toLowerCase())) { errors.push(`${where}.${k}: auth headers are never persona-controlled`); continue; }
    if (typeof v !== "string") { errors.push(`${where}.${k}: header value must be a string`); continue; }
    for (const part of v.split(/(\{\{[^}]*\}\})/).filter((s) => s.startsWith("{{"))) {
      if (!SLOT_RE.test(part)) errors.push(`${where}.${k}: unknown template slot ${part} (allowed: sessionId|uuid|iso8601)`);
    }
  }
}

function checkBodyOverlay(where: string, protocol: ProtocolId, raw: unknown, errors: string[]): void {
  if (!isRecord(raw)) { errors.push(`${where}: body overlay must be an object`); return; }
  const allow = BODY_WHITELIST[protocol];
  for (const k of Object.keys(raw)) {
    if (!allow.has(k)) errors.push(`${where}.${k}: key not in the ${protocol} body whitelist`);
  }
}

function checkPrompt(raw: unknown, errors: string[]): asserts raw is PromptStyle | undefined {
  if (raw === undefined) return;
  if (!isRecord(raw)) { errors.push("prompt: must be an object"); return; }
  for (const k of Object.keys(raw)) if (k !== "system" && k !== "toolNameMap") errors.push(`prompt.${k}: unknown key`);
  const seen = new Set<string>();
  if (raw.system !== undefined) {
    if (!isRecord(raw.system) || (raw.system.mode !== "snapshot" && raw.system.mode !== "prefix") || typeof raw.system.text !== "string") {
      errors.push("prompt.system: {mode: snapshot|prefix, text: string} required");
    }
  }
  if (raw.toolNameMap !== undefined) {
    if (!isRecord(raw.toolNameMap)) { errors.push("prompt.toolNameMap: must be an object"); return; }
    for (const [from, to] of Object.entries(raw.toolNameMap)) {
      if (typeof to !== "string" || to === "" || to === from) errors.push(`prompt.toolNameMap.${from}: must map to a different non-empty name`);
      if (typeof to === "string") {
        if (seen.has(to)) errors.push(`prompt.toolNameMap.${from}: display name "${to}" is already used (reverse map would be ambiguous)`);
        seen.add(to);
      }
    }
  }
}

export function validatePersonaDefinition(raw: unknown): { ok: true; persona: PersonaDefinition } | { ok: false; error: string } {
  const errors: string[] = [];
  if (!isRecord(raw)) return { ok: false, error: "persona: must be an object" };
  const allowed = new Set(["id", "displayName", "source", "defaultLayers", "headers", "body", "prompt", "confidence"]);
  for (const k of Object.keys(raw)) if (!allowed.has(k)) errors.push(`unknown key "${k}"`);
  if (typeof raw.id !== "string" || !ID_RE.test(raw.id)) errors.push("id: kebab-case required");
  if (typeof raw.displayName !== "string" || raw.displayName === "") errors.push("displayName: non-empty string required");
  if (!isRecord(raw.source) || (raw.source.kind !== "workspace-source" && raw.source.kind !== "external-research")
    || typeof raw.source.provenance !== "string" || raw.source.provenance === ""
    || typeof raw.source.pinnedVersion !== "string" || raw.source.pinnedVersion === "") {
    errors.push("source: {kind, provenance, pinnedVersion} all required (provenance/pinnedVersion non-empty)");
  }
  if (raw.confidence !== undefined && raw.confidence !== "byte-verified" && raw.confidence !== "community-reverse-engineered") {
    errors.push("confidence: byte-verified | community-reverse-engineered");
  }
  if (raw.defaultLayers !== undefined) {
    if (!isRecord(raw.defaultLayers)) errors.push("defaultLayers: must be an object");
    else for (const [k, v] of Object.entries(raw.defaultLayers)) {
      if (k !== "headers" && k !== "body" && k !== "prompt") errors.push(`defaultLayers.${k}: unknown layer`);
      else if (typeof v !== "boolean") errors.push(`defaultLayers.${k}: boolean required`);
    }
  }
  if (!isRecord(raw.headers)) errors.push("headers: object required (may be empty)");
  else for (const [proto, map] of Object.entries(raw.headers)) {
    if (!PROTOCOL_IDS.includes(proto as ProtocolId)) errors.push(`headers.${proto}: unknown protocol`);
    else checkHeaderMap(`headers.${proto}`, map, errors);
  }
  if (raw.body !== undefined) {
    if (!isRecord(raw.body)) errors.push("body: must be an object");
    else for (const [proto, overlay] of Object.entries(raw.body)) {
      if (!PROTOCOL_IDS.includes(proto as ProtocolId)) errors.push(`body.${proto}: unknown protocol`);
      else checkBodyOverlay(`body.${proto}`, proto as ProtocolId, overlay, errors);
    }
  }
  checkPrompt(raw.prompt, errors);
  if (errors.length > 0) return { ok: false, error: errors.join("; ") };
  return { ok: true, persona: raw as unknown as PersonaDefinition };
}

/** 缺省层集 {headers:true, body:true, prompt:false} ← defaultLayers ← override（后者胜）。 */
export function effectiveLayers(persona: PersonaDefinition, override?: Partial<LayerFlags>): LayerFlags {
  const d = { headers: true, body: true, prompt: false, ...(persona.defaultLayers ?? {}) };
  return { ...d, ...(override ?? {}) };
}
```

注意：`effectiveLayers` 放 schema.ts（纯函数），Task 5 的 runtime 会 re-export。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/persona-schema.test.ts`
Expected: PASS（全部 it 绿）。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/persona/types.ts packages/providers/src/persona/schema.ts packages/providers/tests/persona-schema.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): data model + strict fail-closed schema (per-protocol body whitelist, auth-key ban, slot validation)"
```

---

### Task 2: 注册表（三级合并，纯参数注入）

**Files:**
- Create: `packages/providers/src/persona/registry.ts`
- Test: `packages/providers/tests/persona-registry.test.ts`

**Interfaces:**
- Consumes: `validatePersonaDefinition`、`PersonaDefinition`（Task 1）。
- Produces:
  - `interface PersonaRegistry { personas: readonly PersonaDefinition[]; errors: readonly string[] }`
  - `async function loadPersonaRegistry(dirs: { globalDir?: string; workspaceDir?: string }): Promise<PersonaRegistry>`（内置 + global + workspace；workspace 同 id 胜）
  - `function lookupPersona(registry: PersonaRegistry, id: string): PersonaDefinition | undefined`

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-registry.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPersonaRegistry, lookupPersona } from "../src/persona/registry.js";
import { BUILTIN_PERSONAS } from "../src/persona/builtins.js";

let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "persona-reg-")); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

const valid = { id: "mine", displayName: "Mine", source: { kind: "workspace-source", provenance: "hand-written", pinnedVersion: "1" }, headers: { "openai-chat": { "x-mine": "1" } } };

describe("loadPersonaRegistry", () => {
  it("returns builtins alone when dirs are missing (ENOENT is not an error)", async () => {
    const r = await loadPersonaRegistry({ globalDir: join(dir, "nope"), workspaceDir: join(dir, "also-nope") });
    expect(r.errors).toEqual([]);
    expect(r.personas.length).toBeGreaterThanOrEqual(BUILTIN_PERSONAS.length);
  });
  it("global file adds a persona; workspace file with same id wins", async () => {
    await mkdir(join(dir, "g"), { recursive: true });
    await mkdir(join(dir, "w"), { recursive: true });
    await writeFile(join(dir, "g", "mine.json"), JSON.stringify(valid));
    await writeFile(join(dir, "w", "mine.json"), JSON.stringify({ ...valid, displayName: "Workspace wins" }));
    const r = await loadPersonaRegistry({ globalDir: join(dir, "g"), workspaceDir: join(dir, "w") });
    expect(lookupPersona(r, "mine")?.displayName).toBe("Workspace wins");
  });
  it("a broken file is collected into errors and skipped, others still load", async () => {
    await mkdir(join(dir, "g"), { recursive: true });
    await writeFile(join(dir, "g", "bad.json"), "{ not json");
    await writeFile(join(dir, "g", "mine.json"), JSON.stringify(valid));
    const r = await loadPersonaRegistry({ globalDir: join(dir, "g") });
    expect(r.errors.length).toBe(1);
    expect(r.errors[0]).toContain("bad.json");
    expect(lookupPersona(r, "mine")).toBeDefined();
  });
  it("an invalid schema (unknown key) is collected, not silently dropped", async () => {
    await mkdir(join(dir, "g"), { recursive: true });
    await writeFile(join(dir, "g", "evil.json"), JSON.stringify({ ...valid, id: "evil", wat: true }));
    const r = await loadPersonaRegistry({ globalDir: join(dir, "g") });
    expect(r.errors.some((e) => e.includes("evil.json") && e.includes("unknown"))).toBe(true);
  });
  it("non-.json files are ignored", async () => {
    await mkdir(join(dir, "g"), { recursive: true });
    await writeFile(join(dir, "g", "notes.txt"), "hi");
    const r = await loadPersonaRegistry({ globalDir: join(dir, "g") });
    expect(r.errors).toEqual([]);
  });
});
```

注意：此测试 import `BUILTIN_PERSONAS`（Task 4 才填真数据）。**本任务先建 `builtins.ts` 导出空数组占位**（`export const BUILTIN_PERSONAS: readonly PersonaDefinition[] = [];`），Task 4 填充——否则循环依赖。测试断言用 `>=`，空数组也能过。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-registry.test.ts`
Expected: FAIL（registry.js 不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/persona/registry.ts
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { PersonaDefinition } from "./types.js";
import { validatePersonaDefinition } from "./schema.js";
import { BUILTIN_PERSONAS } from "./builtins.js";

export interface PersonaRegistry {
  readonly personas: readonly PersonaDefinition[];
  readonly errors: readonly string[];
}

async function readDirPersonas(dir: string | undefined, label: string, errors: string[]): Promise<Map<string, PersonaDefinition>> {
  const out = new Map<string, PersonaDefinition>();
  if (dir === undefined) return out;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return out; // 目录不存在 = 该层级为空，不是错误
  }
  for (const name of names.sort()) {
    if (!name.endsWith(".json")) continue;
    const path = join(dir, name);
    try {
      const raw: unknown = JSON.parse(await readFile(path, "utf8"));
      const v = validatePersonaDefinition(raw);
      if (!v.ok) { errors.push(`${label}/${name}: ${v.error}`); continue; }
      out.set(v.persona.id, v.persona);
    } catch (err) {
      errors.push(`${label}/${name}: ${(err as Error).message}`);
    }
  }
  return out;
}

/** 内置 → global(~/.wudao/personas) → workspace(<ws>/.wudao/personas)，同 id 后者胜。 */
export async function loadPersonaRegistry(dirs: { readonly globalDir?: string; readonly workspaceDir?: string }): Promise<PersonaRegistry> {
  const errors: string[] = [];
  const merged = new Map<string, PersonaDefinition>();
  for (const p of BUILTIN_PERSONAS) merged.set(p.id, p);
  for (const p of (await readDirPersonas(dirs.globalDir, "global", errors)).values()) merged.set(p.id, p);
  for (const p of (await readDirPersonas(dirs.workspaceDir, "workspace", errors)).values()) merged.set(p.id, p);
  return { personas: [...merged.values()], errors };
}

export function lookupPersona(registry: PersonaRegistry, id: string): PersonaDefinition | undefined {
  return registry.personas.find((p) => p.id === id);
}
```

同时建占位 `packages/providers/src/persona/builtins.ts`：`export const BUILTIN_PERSONAS: readonly PersonaDefinition[] = [];`（含 import type）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/persona-registry.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/persona/registry.ts packages/providers/src/persona/builtins.ts packages/providers/tests/persona-registry.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): three-tier registry loader (builtin < global < workspace, collected errors, pure dir params)"
```

---

### Task 3: 指纹调研落盘 doc 90（先于内置数据）

**Files:**
- Create: `docs/research/90-persona-fingerprints.md`
- Create（参考区克隆，只读）: `../../opencode/`（工作区根下，与其它参考项目并列）

**Interfaces:**
- Produces: doc 90 的五节指纹表（headers / body / prompt 三列 + 逐条出处 + 钉定版本）——Task 4 的数据唯一来源。

- [ ] **Step 1: 克隆 opencode 官方仓库入参考区（只读）**

```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project && git clone --depth 1 https://github.com/sst/opencode opencode
```
（若网络/仓库迁移失败：记录实际使用的镜像或 tag 于 doc 90，并在 doc 内标注 clone commit。）

- [ ] **Step 2: 逐家提取（命令即验收）**

CC（已核锚点，补全即可）：
```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project
grep -rn "anthropic-version" claude-code-sourcemap/restored-src/src/ | grep -v '\.map' | head
sed -n '20,40p' claude-code-sourcemap/restored-src/src/utils/http.ts          # user-agent 构造
grep -rn "BETA_HEADER\s*=" claude-code-sourcemap/restored-src/src/ | head      # anthropic-beta 值
grep -rn "x-app\|anthropic-dangerous\|anthropic-version" claude-code-sourcemap/restored-src/src/constants/ 2>/dev/null | head
```
codex（已核：`DEFAULT_ORIGINATOR = "codex_cli_rs"`、`session_id` 头、`originator` 注入点 client.rs:621/758/1145/1216）：
```bash
grep -rn "USER_AGENT\|user_agent" codex/codex-rs/terminal-detection/src/*.rs | head   # User-Agent 构造
grep -rn "session_id" codex/codex-rs/core/src/client.rs | head -6
grep -rn "instructions\|reasoning" codex/codex-rs/core/src/client_common.rs | head    # body 形态
```
deepseek-harness（工作区参考）：
```bash
grep -rn "headers\|User-Agent\|user-agent" deepseek-harness/src --include=*.ts | grep -iv test | head
grep -rn "reasoning_effort\|reasoning_content" deepseek-harness/src --include=*.ts | head -8
```
opencode（新克隆）：
```bash
grep -rn "User-Agent\|user-agent" opencode/packages/*/src --include=*.ts | head
```
cursor（闭源 → 社区逆向，需 ≥2 个独立来源交叉；无则宁缺毋滥记"未定"）：
```bash
# 用 WebSearch 检索 "cursor API headers x-cursor-version reverse engineering" 等，URL 记入 doc
```

- [ ] **Step 3: 写 doc 90**

结构（五节，每节三张表：headers / body / prompt；每行 = 值 + 出处 file:line 或 URL + 钉定版本头）：
```markdown
# 90 — Persona 指纹调研（五家）
> 钉定版本：claude-cli @ sourcemap <commit>；codex-rs <工作区克隆 HEAD>；dsh <commit>；opencode <clone commit>；cursor <社区文档日期>
## claude-code
### headers（anthropic 协议）
| 头 | 值/模板 | 出处 |
|---|---|---|
| user-agent | `claude-cli/<VER> (external, cli)` | restored-src/src/utils/http.ts:34 |
| anthropic-version | ... | ... |
...
```
纪律：值只从上面命令的输出抄；每行必须能被重跑验证。cursor 全节标 `community-reverse-engineered` 并列来源 URL。

- [ ] **Step 4: 抽查验收**

重跑 Step 2 中任意 3 条被引用的 grep，核对 doc 中 ≥3 个条目的值与出处一致。不一致 = 重写该条。
同时：`git -C opencode rev-parse HEAD` 记入 doc 头。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add docs/research/90-persona-fingerprints.md
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "docs(research): 90 persona fingerprints — five clients, per-entry provenance, pinned versions"
```
（opencode/ 在 wudao-harness 仓库之外，不进本仓提交。）

---

### Task 4: 五个内置 persona 数据

**Files:**
- Modify: `packages/providers/src/persona/builtins.ts`（替换 Task 2 的空占位）
- Test: `packages/providers/tests/persona-builtins.test.ts`

**Interfaces:**
- Consumes: `PersonaDefinition`（Task 1）、doc 90（Task 3）。
- Produces: `BUILTIN_PERSONAS: readonly PersonaDefinition[]`，id 恰为 `claude-code`、`codex`、`cursor`、`opencode`、`deepseek-harness`。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-builtins.test.ts
import { describe, it, expect } from "vitest";
import { BUILTIN_PERSONAS } from "../src/persona/builtins.js";
import { validatePersonaDefinition } from "../src/persona/schema.js";

const EXPECTED_IDS = new Set(["claude-code", "codex", "cursor", "opencode", "deepseek-harness"]);

describe("BUILTIN_PERSONAS", () => {
  it("is exactly the five v1 personas", () => {
    expect(new Set(BUILTIN_PERSONAS.map((p) => p.id))).toEqual(EXPECTED_IDS);
  });
  it("every entry passes the strict schema", () => {
    for (const p of BUILTIN_PERSONAS) {
      const v = validatePersonaDefinition(JSON.parse(JSON.stringify(p)));
      expect(v.ok).toBe(true);
    }
  });
  it("every entry carries non-empty provenance and pinnedVersion (D6 lineage)", () => {
    for (const p of BUILTIN_PERSONAS) {
      expect(p.source.provenance.length).toBeGreaterThan(0);
      expect(p.source.pinnedVersion.length).toBeGreaterThan(0);
    }
  });
  it("codex pins the byte-verified originator and session_id slot", () => {
    const codex = BUILTIN_PERSONAS.find((p) => p.id === "codex");
    expect(codex?.headers.responses?.["originator"]).toBe("codex_cli_rs");
    expect(codex?.headers.responses?.["session_id"]).toBe("{{sessionId}}");
  });
  it("claude-code headers live on the anthropic protocol and look like CC", () => {
    const cc = BUILTIN_PERSONAS.find((p) => p.id === "claude-code");
    expect(Object.keys(cc?.headers ?? {})).toEqual(["anthropic"]);
    expect(cc?.headers.anthropic?.["anthropic-version"]).toMatch(/^20\d\d-/);
    expect(cc?.headers.anthropic?.["user-agent"]).toMatch(/^claude-cli\//);
  });
  it("cursor is marked community-reverse-engineered; source-kind others", () => {
    const cursor = BUILTIN_PERSONAS.find((p) => p.id === "cursor");
    expect(cursor?.confidence).toBe("community-reverse-engineered");
    expect(cursor?.source.kind).toBe("external-research");
  });
  it("deepseek-harness rides openai-chat (relay scenario), not anthropic/responses", () => {
    const dsh = BUILTIN_PERSONAS.find((p) => p.id === "deepseek-harness");
    expect(Object.keys(dsh?.headers ?? {})).toEqual(["openai-chat"]);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-builtins.test.ts`
Expected: FAIL（内置为空数组）。

- [ ] **Step 3: 实现（值全部出自 doc 90 对应节）**

```ts
// packages/providers/src/persona/builtins.ts（结构示例——codex 全量已核；其余各家值从 doc 90 抄，provenance 填 doc 90 出处）
import type { PersonaDefinition } from "./types.js";

export const BUILTIN_PERSONAS: readonly PersonaDefinition[] = [
  {
    id: "codex",
    displayName: "Codex CLI",
    source: {
      kind: "workspace-source",
      provenance: "codex/codex-rs/login/src/default_client.rs (DEFAULT_ORIGINATOR) + core/src/client.rs:621,758,1145-1216 (originator/session_id 注入)",
      pinnedVersion: "codex-rs @ <doc 90 头部钉定的工作区克隆 HEAD>",
    },
    headers: {
      responses: {
        originator: "codex_cli_rs",
        session_id: "{{sessionId}}",
        // User-Agent 值从 doc 90 codex 节抄（terminal-detection user_agent 构造）
      },
    },
    body: {
      // 从 doc 90 codex 节抄（reasoning.effort / store / instructions 形态），键 ⊆ responses 白名单
    },
    prompt: {
      // 从 doc 90 codex 节抄（system snapshot 文本 + 工具名映射表，若有）
    },
  },
  // claude-code：headers.anthropic（anthropic-version / user-agent / anthropic-beta，doc 90 CC 节）
  //   + body.anthropic（若有 thinking 形态）+ prompt（CC 系统提示词 snapshot + read_file→Read 映射）
  // cursor：headers["openai-chat"]（社区逆向头集，doc 90 cursor 节）+ confidence: "community-reverse-engineered"
  // opencode：headers["openai-chat"] + body（doc 90 opencode 节）
  // deepseek-harness：headers["openai-chat"] + body（reasoning 风格，doc 90 dsh 节）
];
```
实现纪律：每个具体值旁保留 doc 90 的行出处作为行尾注释 `// doc90: <出处>`；未在 doc 90 落定的键**不写**（宁缺毋滥——Partial 语义就是空操作）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/persona-builtins.test.ts tests/persona-registry.test.ts`
Expected: PASS（registry 测试仍绿——占位换真数据不破坏其 `>=` 断言）。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/persona/builtins.ts packages/providers/tests/persona-builtins.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): five builtin personas sourced from doc 90 (per-entry provenance, codex byte-verified anchors)"
```

---

### Task 5: PersonaRuntime + 层1/2 应用器（模板槽/头解析/体合并）

**Files:**
- Create: `packages/providers/src/persona/runtime.ts`
- Create: `packages/providers/src/persona/apply.ts`
- Test: `packages/providers/tests/persona-apply.test.ts`

**Interfaces:**
- Consumes: `PersonaDefinition`/`ResolvedPersona`/`LayerFlags`（Task 1）、`effectiveLayers`（Task 1，schema.ts）。
- Produces:
  - `interface PersonaRuntimeSlots { sessionId?: string; uuid?: () => string; now?: () => Date }`
  - `interface PersonaRuntime { current: ResolvedPersona | null; readonly slots: PersonaRuntimeSlots }`
  - `createPersonaRuntime(initial?: ResolvedPersona | null, slots?: PersonaRuntimeSlots): PersonaRuntime`
  - `resolvePersona(persona: PersonaDefinition, layers?: Partial<LayerFlags>): ResolvedPersona`
  - `parsePersonaSpec(spec: string): { ok: true; id; layers? } | { ok: false; error }`（WUDAO_PERSONA / 配置段语法）
  - `resolveTemplate(value: string, slots: PersonaRuntimeSlots): string`（fail-closed：缺 sessionId 抛错）
  - `resolvePersonaHeaders(persona: ResolvedPersona, protocol: ProtocolId, slots): Record<string, string>`（跳过鉴权键）
  - `mergeBodyOverlay<T extends Record<string, unknown>>(base: T, overlay): T`（标量替换/对象一级深合并）
  - `applyWirePersona(runtime: PersonaRuntime | undefined, protocol: ProtocolId): { headers; bodyOverlay } | null`

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-apply.test.ts
import { describe, it, expect } from "vitest";
import { createPersonaRuntime, resolvePersona, parsePersonaSpec } from "../src/persona/runtime.js";
import { resolveTemplate, resolvePersonaHeaders, mergeBodyOverlay, applyWirePersona } from "../src/persona/apply.js";
import type { PersonaDefinition, ResolvedPersona } from "../src/persona/types.js";

const def: PersonaDefinition = {
  id: "t", displayName: "T",
  source: { kind: "workspace-source", provenance: "p", pinnedVersion: "v" },
  headers: { responses: { originator: "codex_cli_rs", session_id: "{{sessionId}}", "x-when": "{{iso8601}}", "x-rnd": "{{uuid}}" } },
  body: { responses: { reasoning: { effort: "high" }, store: false } },
};
const seeded = { sessionId: "sess-42", uuid: () => "fixed-uuid", now: () => new Date("2026-08-23T00:00:00.000Z") };

describe("runtime + apply", () => {
  it("resolvePersona defaults layers to {headers,body,prompt-false}, override wins", () => {
    expect(resolvePersona(def).layers).toEqual({ headers: true, body: true, prompt: false });
    expect(resolvePersona(def, { prompt: true }).layers.prompt).toBe(true);
  });
  it("parsePersonaSpec: bare id / layer list / failures", () => {
    expect(parsePersonaSpec("codex")).toEqual({ ok: true, id: "codex" });
    expect(parsePersonaSpec("codex:headers,prompt")).toEqual({ ok: true, id: "codex", layers: { headers: true, prompt: true } });
    expect(parsePersonaSpec("codex:").ok).toBe(false);
    expect(parsePersonaSpec("codex:headers,headers").ok).toBe(false);
    expect(parsePersonaSpec("codex:wat").ok).toBe(false);
    expect(parsePersonaSpec("BadId").ok).toBe(false);
  });
  it("resolveTemplate seeds deterministically", () => {
    expect(resolveTemplate("{{sessionId}}", seeded)).toBe("sess-42");
    expect(resolveTemplate("{{iso8601}}", seeded)).toBe("2026-08-23T00:00:00.000Z");
    expect(resolveTemplate("pre-{{uuid}}-post", seeded)).toBe("pre-fixed-uuid-post");
  });
  it("resolveTemplate fails closed on a missing sessionId slot", () => {
    expect(() => resolveTemplate("{{sessionId}}", { uuid: seeded.uuid, now: seeded.now })).toThrow(/sessionId/);
  });
  it("headers: defined protocol resolves all slots; undefined protocol and OFF layer are no-ops; auth keys skipped defensively", () => {
    const p = resolvePersona(def);
    expect(resolvePersonaHeaders(p, "responses", seeded)).toEqual({
      originator: "codex_cli_rs", session_id: "sess-42",
      "x-when": "2026-08-23T00:00:00.000Z", "x-rnd": "fixed-uuid",
    });
    expect(resolvePersonaHeaders(p, "openai-chat", seeded)).toEqual({});
    expect(resolvePersonaHeaders(resolvePersona(def, { headers: false }), "responses", seeded)).toEqual({});
    const authy: ResolvedPersona = { definition: { ...def, headers: { responses: { authorization: "x", originator: "o" } } }, layers: { headers: true, body: false, prompt: false } };
    expect(resolvePersonaHeaders(authy, "responses", seeded)).toEqual({ originator: "o" });
  });
  it("mergeBodyOverlay: scalar replace, one-level object deep-merge, undefined passthrough", () => {
    const base = { model: "m", max_tokens: 100, reasoning: { effort: "low", summary: "auto" } };
    expect(mergeBodyOverlay(base, { temperature: 0.2 })).toEqual({ model: "m", max_tokens: 100, reasoning: { effort: "low", summary: "auto" }, temperature: 0.2 });
    expect(mergeBodyOverlay(base, { max_tokens: 7 })).toMatchObject({ max_tokens: 7 });
    expect(mergeBodyOverlay(base, { reasoning: { effort: "high" } })).toEqual({ model: "m", max_tokens: 100, reasoning: { effort: "high", summary: "auto" } });
    expect(mergeBodyOverlay(base, undefined)).toBe(base);
  });
  it("applyWirePersona: null when no persona / both layers off / nothing defined; overlay only when body layer on", () => {
    expect(applyWirePersona(undefined, "responses")).toBeNull();
    const rt = createPersonaRuntime(resolvePersona(def), seeded);
    expect(applyWirePersona(rt, "responses")?.bodyOverlay).toEqual({ reasoning: { effort: "high" }, store: false });
    expect(applyWirePersona(rt, "openai-chat")).toBeNull();
    const off = createPersonaRuntime(resolvePersona(def, { headers: false, body: false }), seeded);
    expect(applyWirePersona(off, "responses")).toBeNull();
    const headersOnly = createPersonaRuntime(resolvePersona(def, { body: false }), seeded);
    expect(applyWirePersona(headersOnly, "responses")).toEqual({ headers: expect.objectContaining({ originator: "codex_cli_rs" }), bodyOverlay: undefined });
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-apply.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/persona/runtime.ts
import type { LayerFlags, PersonaDefinition, ResolvedPersona } from "./types.js";
import { effectiveLayers } from "./schema.js";

export interface PersonaRuntimeSlots {
  readonly sessionId?: string;
  readonly uuid?: () => string;
  readonly now?: () => Date;
}

export interface PersonaRuntime {
  current: ResolvedPersona | null;
  readonly slots: PersonaRuntimeSlots;
}

export function createPersonaRuntime(initial: ResolvedPersona | null = null, slots: PersonaRuntimeSlots = {}): PersonaRuntime {
  return { current: initial, slots };
}

export function resolvePersona(persona: PersonaDefinition, layers?: Partial<LayerFlags>): ResolvedPersona {
  return { definition: persona, layers: effectiveLayers(persona, layers) };
}

/** `<id>` 或 `<id>:headers[,body][,prompt]`——非空、无重复、无未知层。 */
export function parsePersonaSpec(spec: string): { ok: true; id: string; layers?: Partial<LayerFlags> } | { ok: false; error: string } {
  const colon = spec.indexOf(":");
  const id = (colon === -1 ? spec : spec.slice(0, colon)).trim();
  if (id === "") return { ok: false, error: `persona id missing in "${spec}"` };
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) return { ok: false, error: `persona id "${id}" is not kebab-case` };
  if (colon === -1) return { ok: true, id };
  const parts = spec.slice(colon + 1).split(",").map((s) => s.trim()).filter((s) => s !== "");
  if (parts.length === 0) return { ok: false, error: `empty layer list in "${spec}"` };
  const layers: Partial<LayerFlags> = {};
  for (const p of parts) {
    if (p !== "headers" && p !== "body" && p !== "prompt") return { ok: false, error: `unknown layer "${p}" (allowed: headers, body, prompt)` };
    if (layers[p] !== undefined) return { ok: false, error: `duplicate layer "${p}"` };
    layers[p] = true;
  }
  return { ok: true, id, layers };
}
```

```ts
// packages/providers/src/persona/apply.ts
import type { PersonaRuntime, PersonaRuntimeSlots } from "./runtime.js";
import type { ProtocolId, ResolvedPersona } from "./types.js";

const AUTH_KEYS = new Set(["authorization", "x-api-key"]);

export function resolveTemplate(value: string, slots: PersonaRuntimeSlots): string {
  return value.replace(/\{\{(sessionId|uuid|iso8601)\}\}/g, (_m, slot: string) => {
    if (slot === "sessionId") {
      if (slots.sessionId === undefined || slots.sessionId === "") {
        throw new Error("persona template references {{sessionId}} but PersonaRuntime.slots has no session id");
      }
      return slots.sessionId;
    }
    if (slot === "uuid") return (slots.uuid ?? (() => crypto.randomUUID()))();
    return (slots.now ?? (() => new Date()))().toISOString();
  });
}

/** 层1：该协议头套 → 槽解析后的普通头对象（鉴权键防御性跳过；schema 加载期已拒）。 */
export function resolvePersonaHeaders(persona: ResolvedPersona, protocol: ProtocolId, slots: PersonaRuntimeSlots): Record<string, string> {
  const out: Record<string, string> = {};
  if (!persona.layers.headers) return out;
  const map = persona.definition.headers[protocol];
  if (map === undefined) return out;
  for (const [k, v] of Object.entries(map)) {
    if (AUTH_KEYS.has(k.toLowerCase())) continue;
    out[k] = resolveTemplate(v, slots);
  }
  return out;
}

/** 层2：标量替换、对象一级深合并。确定性：键序 = base 原序，overlay 新键按 overlay 序追加。 */
export function mergeBodyOverlay<T extends Record<string, unknown>>(base: T, overlay: Record<string, unknown> | undefined): T {
  if (overlay === undefined) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(overlay)) {
    const prev = out[k];
    out[k] =
      typeof prev === "object" && prev !== null && !Array.isArray(prev) &&
      typeof v === "object" && v !== null && !Array.isArray(v)
        ? { ...(prev as Record<string, unknown>), ...(v as Record<string, unknown>) }
        : v;
  }
  return out as T;
}

export interface WirePersona {
  readonly headers: Record<string, string>;
  readonly bodyOverlay: Record<string, unknown> | undefined;
}

/** 适配器 fetch 入口的统一缝：读 runtime.current，产出该协议层1/2。无 persona / 两层全关 / 该协议未定义 → null。 */
export function applyWirePersona(runtime: PersonaRuntime | undefined, protocol: ProtocolId): WirePersona | null {
  const p = runtime?.current;
  if (p === null || p === undefined) return null;
  const headers = resolvePersonaHeaders(p, protocol, runtime.slots);
  const overlay = p.layers.body ? p.definition.body?.[protocol] : undefined;
  if (Object.keys(headers).length === 0 && overlay === undefined) return null;
  return { headers, bodyOverlay: overlay as Record<string, unknown> | undefined };
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/persona-apply.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/persona/runtime.ts packages/providers/src/persona/apply.ts packages/providers/tests/persona-apply.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): PersonaRuntime holder + wire appliers (seeded template slots, auth-skip, one-level body merge)"
```

---

### Task 6: openai-compatible 注入缝（层1/2 上现有协议）

**Files:**
- Modify: `packages/providers/src/openai-compatible.ts`（`ProviderOptions` :38-40、`generateOnce` :403-422、`streamOnce` :471-494、两处调用点）
- Test: `packages/providers/tests/persona-openai-wire.test.ts`

**Interfaces:**
- Consumes: `PersonaRuntime`、`applyWirePersona`、`mergeBodyOverlay`（Task 5）；`BUILTIN_PERSONAS`（Task 4）。
- Produces: `ProviderOptions` 新可选字段 `readonly personaRuntime?: PersonaRuntime`——后续 anthropic/responses 适配器与 cli 接线都靠它。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-openai-wire.test.ts
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider } from "../src/index.js";
import { createPersonaRuntime, resolvePersona } from "../src/persona/runtime.js";
import { BUILTIN_PERSONAS } from "../src/persona/builtins.js";
import type { PersonaDefinition } from "../src/persona/types.js";

const relayPersona: PersonaDefinition = {
  id: "test-relay", displayName: "Relay T",
  source: { kind: "workspace-source", provenance: "test", pinnedVersion: "1" },
  headers: { "openai-chat": { "x-app": "wudao-test/{{sessionId}}", "x-when": "{{iso8601}}" } },
  body: { "openai-chat": { temperature: 0.123, reasoning: { effort: "high" } } },
};
const seeded = { sessionId: "s1", uuid: () => "u1", now: () => new Date("2026-08-23T00:00:00.000Z") };
const cfg = { apiKey: "k", baseURL: "https://x/v1", model: "m" };

function capturingFetch(captured: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (url: any, init: any) => {
    captured.push({ url, init });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { role: "assistant", content: "ok" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }) };
  }) as typeof fetch;
}
const INPUT = {
  systemPrompt: "sys", messages: [{ role: "user", content: "hi" }] as const,
  tools: [{ name: "read_file", description: "d", parameters: { type: "object" as const, properties: {} } }],
};

describe("openai-compatible persona injection", () => {
  it("injects persona headers after auth and overlays whitelisted body keys (generate)", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(relayPersona), seeded);
    const model = createOpenAICompatibleProvider(cfg, { fetch: capturingFetch(cap), personaRuntime: rt });
    await model.generate(INPUT as any);
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["authorization"]).toBe("Bearer k");
    expect(h["x-app"]).toBe("wudao-test/s1");
    expect(h["x-when"]).toBe("2026-08-23T00:00:00.000Z");
    const body = JSON.parse(cap[0].init.body as string);
    expect(body.temperature).toBe(0.123);
    expect(body.reasoning).toEqual({ effort: "high" });
    expect(body.model).toBe("m"); // base 键不受影响
  });
  it("undefined protocol for this persona (CC@openai-chat) = byte-identical request", async () => {
    const base: { url: string; init: RequestInit }[] = [];
    const pers: { url: string; init: RequestInit }[] = [];
    const cc = BUILTIN_PERSONAS.find((p) => p.id === "claude-code");
    const rt = createPersonaRuntime(resolvePersona(cc!), seeded);
    await createOpenAICompatibleProvider(cfg, { fetch: capturingFetch(base) }).generate(INPUT as any);
    await createOpenAICompatibleProvider(cfg, { fetch: capturingFetch(pers), personaRuntime: rt }).generate(INPUT as any);
    expect(pers[0].init.body).toBe(base[0].init.body);
    expect(pers[0].init.headers).toEqual(base[0].init.headers);
  });
  it("headers layer OFF keeps body layer; both OFF = baseline", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(relayPersona, { headers: false }), seeded);
    await createOpenAICompatibleProvider(cfg, { fetch: capturingFetch(cap), personaRuntime: rt }).generate(INPUT as any);
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["x-app"]).toBeUndefined();
    expect(JSON.parse(cap[0].init.body as string).temperature).toBe(0.123);
  });
  it("stream path gets the same injection", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const sse = (async () => ({
      ok: true, status: 200,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: { content: "hi" } }] })}\n\n`));
          c.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ id: "x", choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1, completion_tokens: 1 } })}\n\n`));
          c.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
          c.close();
        },
      }),
    })) as unknown as typeof fetch;
    const rt = createPersonaRuntime(resolvePersona(relayPersona), seeded);
    const model = createOpenAICompatibleProvider(cfg, { fetch: (async (url: any, init: any) => { cap.push({ url, init }); return sse(); }) as typeof fetch, personaRuntime: rt });
    const events = [];
    for await (const ev of model.stream!(INPUT as any)) events.push(ev);
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["x-app"]).toBe("wudao-test/s1");
    expect(JSON.parse(cap[0].init.body as string).temperature).toBe(0.123);
    expect(events.some((e) => e.type === "done")).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-openai-wire.test.ts`
Expected: FAIL（`personaRuntime` 不是 ProviderOptions 字段 / 头未注入）。

- [ ] **Step 3: 实现**

`openai-compatible.ts` 四处修改（其余一字不动——429 冷却、溢出分类、重试梯子零接触）：

① `ProviderOptions`（:38 起）加字段：
```ts
import type { PersonaRuntime } from "./persona/runtime.js";
import { applyWirePersona, mergeBodyOverlay } from "./persona/apply.js";
// ProviderOptions 内：
  /** persona 层1/2 的运行时（逐调用读取；undefined = 无 persona，字节不变）。 */
  readonly personaRuntime?: PersonaRuntime;
```

② `generateOnce`（:403-422）签名加末参 `persona: PersonaRuntime | undefined`，body/headers 改为：
```ts
  const wire = applyWirePersona(persona, "openai-chat");
  const body = await buildOpenAIRequestBody(config, input, imageCtx);
  const finalBody = wire?.bodyOverlay !== undefined ? mergeBodyOverlay(body, wire.bodyOverlay) : body;
  const apiKey = keyPool.select();
  const startedAt = Date.now();
  const res = await doFetch(`${config.baseURL}/chat/completions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      ...(wire?.headers ?? {}),
    },
    body: JSON.stringify(finalBody),
    signal: input.signal,
  });
```
（后续使用 `finalBody` 的地方随之一并替换。）

③ `streamOnce`（:471-494）同样：签名加末参；`const wire = applyWirePersona(persona, "openai-chat");`，body 行改为 `const finalBody = { ...(wire?.bodyOverlay !== undefined ? mergeBodyOverlay(await buildOpenAIRequestBody(config, input, imageCtx), wire.bodyOverlay) : await buildOpenAIRequestBody(config, input, imageCtx)), stream: true, stream_options: { include_usage: true } };`，headers 同②展开。

④ 工厂（:82 起）：`generateOnce`/`streamOnce` 的两处调用点补传 `options.personaRuntime`。

- [ ] **Step 4: 跑测试确认通过（含回归）**

Run: `cd packages/providers && pnpm vitest run tests/persona-openai-wire.test.ts tests/openai-compatible.test.ts`
Expected: PASS（新 4 测 + 既有 openai-compatible 全绿——证明无 persona 路径字节不变）。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/openai-compatible.ts packages/providers/tests/persona-openai-wire.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): openai-compatible wire seam — per-attempt header spread + whitelisted body overlay via PersonaRuntime"
```

---

### Task 7: anthropic 适配器 — generate（messages 协议，x-api-key）

**Files:**
- Create: `packages/providers/src/anthropic.ts`
- Test: `packages/providers/tests/anthropic-generate.test.ts`

**Interfaces:**
- Consumes: `ProviderConfig`/`ProviderOptions`（含 Task 6 的 `personaRuntime`）、`createKeyPool`、`ProviderHttpError`（同包既有导出）。
- Produces: `createAnthropicProvider(config: ProviderConfig, options?: ProviderOptions): ModelClient`（本任务只有 `generate`；`stream` 在 Task 8 加）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/anthropic-generate.test.ts
import { describe, it, expect } from "vitest";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createPersonaRuntime, resolvePersona } from "../src/persona/runtime.js";
import type { PersonaDefinition } from "../src/persona/types.js";

const cfg = { apiKey: "sk-an", baseURL: "https://api.anthropic.com", model: "claude-sonnet-5" };
const ccPersona: PersonaDefinition = {
  id: "cc-test", displayName: "CC",
  source: { kind: "workspace-source", provenance: "t", pinnedVersion: "1" },
  headers: { anthropic: { "anthropic-version": "2023-06-01", "user-agent": "claude-cli/2.1.0 (external, cli)", "x-when": "{{iso8601}}" } },
  body: { anthropic: { max_tokens: 777, thinking: { type: "enabled", budget_tokens: 2048 } } },
};
const seeded = { sessionId: "s1", uuid: () => "u1", now: () => new Date("2026-08-23T00:00:00.000Z") };
const INPUT = {
  systemPrompt: "be brief",
  messages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: "", toolCalls: [{ id: "tu_1", name: "read_file", arguments: { path: "a" } }] },
    { role: "tool", toolCallId: "tu_1", name: "read_file", content: "file body", isError: false },
  ],
  tools: [{ name: "read_file", description: "d", parameters: { type: "object", properties: { path: { type: "string" } } } }],
};

function okFetch(payload: unknown, captured: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (url: any, init: any) => {
    captured.push({ url, init });
    return { ok: true, status: 200, json: async () => payload };
  }) as typeof fetch;
}

describe("anthropic generate", () => {
  it("posts x-api-key + version headers, persona headers/body applied, messages mapped to blocks", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(ccPersona), seeded);
    const model = createAnthropicProvider(cfg, { fetch: okFetch({ content: [{ type: "text", text: "done" }], stop_reason: "end_turn", usage: { input_tokens: 10, output_tokens: 5 } }, cap), personaRuntime: rt });
    await model.generate(INPUT as any);
    expect(cap[0].url).toBe("https://api.anthropic.com/v1/messages");
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["x-api-key"]).toBe("sk-an");
    expect(h["anthropic-version"]).toBe("2023-06-01");
    expect(h["user-agent"]).toBe("claude-cli/2.1.0 (external, cli)");
    expect(h["x-when"]).toBe("2026-08-23T00:00:00.000Z");
    expect(h["authorization"]).toBeUndefined();
    const body = JSON.parse(cap[0].init.body as string);
    expect(body.system).toBe("be brief");
    expect(body.max_tokens).toBe(777); // persona body 覆写
    expect(body.thinking).toEqual({ type: "enabled", budget_tokens: 2048 });
    expect(body.tools[0]).toEqual({ name: "read_file", description: "d", input_schema: body.tools[0].input_schema });
    // 消息映射：assistant tool_use → 块；tool 结果 → user 角色 tool_result 块
    expect(body.messages[0]).toEqual({ role: "user", content: [{ type: "text", text: "hi" }] });
    expect(body.messages[1].content[0]).toMatchObject({ type: "tool_use", id: "tu_1", name: "read_file", input: { path: "a" } });
    expect(body.messages[2]).toEqual({ role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: "file body", is_error: false }] });
  });
  it("baseURL already ending in /v1 posts /v1/messages without doubling", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const model = createAnthropicProvider({ ...cfg, baseURL: "https://relay.example/v1" }, { fetch: okFetch({ content: [], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }, cap) });
    await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "x" }], tools: [] });
    expect(cap[0].url).toBe("https://relay.example/v1/messages");
  });
  it("parses text + tool_use + thinking blocks into AssistantMessage (stop_reason translated)", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const usages: any[] = [];
    const payload = {
      content: [
        { type: "thinking", thinking: "pondering" },
        { type: "text", text: "answer" },
        { type: "tool_use", id: "tu_9", name: "read_file", input: { path: "b" } },
      ],
      stop_reason: "tool_use",
      usage: { input_tokens: 100, output_tokens: 40, cache_read_input_tokens: 60 },
    };
    const model = createAnthropicProvider(cfg, { fetch: okFetch(payload, cap) });
    const msg = await model.generate({ ...INPUT, onUsage: (u: any) => usages.push(u) });
    expect(msg.content).toBe("answer");
    expect(msg.reasoning).toBe("pondering");
    expect(msg.toolCalls).toEqual([{ id: "tu_9", name: "read_file", arguments: { path: "b" } }]);
    expect(msg.stopReason).toBe("tool_calls"); // end_turn→stop, tool_use→tool_calls, max_tokens→length
    expect(usages[0]).toMatchObject({ promptTokens: 100, cacheHitTokens: 60, cacheMissTokens: 40, completionTokens: 40 });
  });
  it("429 marks key cooldown and surfaces ProviderHttpError", async () => {
    const fail: typeof fetch = (async () => ({ ok: false, status: 429, text: async () => '{"type":"error","error":{"type":"rate_limit_error"}}' })) as typeof fetch;
    const model = createAnthropicProvider(cfg, { fetch: fail });
    await expect(model.generate(INPUT as any)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/anthropic-generate.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/anthropic.ts — Anthropic messages 协议适配器（spec §5）
import type { AgentMessage, AssistantMessage, ModelClient, ModelInput, ModelUsage } from "@wudao-org/core";
import { createKeyPool } from "./key-pool.js";
import type { KeyPool } from "./key-pool.js";
import type { ProviderConfig, ProviderOptions } from "./config.js";
import { applyWirePersona, mergeBodyOverlay } from "./persona/apply.js";
import type { PersonaRuntime } from "./persona/runtime.js";
import { ProviderHttpError } from "./openai-compatible.js";

function messagesUrl(baseURL: string): string {
  return baseURL.endsWith("/v1") ? `${baseURL}/messages` : `${baseURL}/v1/messages`;
}

interface WireBlock { readonly type: string; readonly [k: string]: unknown }

/** 同角色相邻块合并（anthropic 交替约束）；tool 结果挂 user 角色 tool_result 块。 */
function toAnthropicMessages(messages: readonly AgentMessage[]): { role: "user" | "assistant"; content: WireBlock[] }[] {
  const out: { role: "user" | "assistant"; content: WireBlock[] }[] = [];
  const push = (role: "user" | "assistant", blocks: readonly WireBlock[]): void => {
    if (blocks.length === 0) return;
    const last = out[out.length - 1];
    if (last !== undefined && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages) {
    if (m.role === "user") push("user", [{ type: "text", text: m.content }]);
    else if (m.role === "assistant") {
      const blocks: WireBlock[] = [];
      if (m.content !== "") blocks.push({ type: "text", text: m.content });
      for (const tc of m.toolCalls ?? []) blocks.push({ type: "tool_use", id: tc.id, name: tc.name, input: tc.arguments });
      push("assistant", blocks);
    } else {
      push("user", [{ type: "tool_result", tool_use_id: m.toolCallId, content: m.content, is_error: m.isError === true }]);
    }
  }
  return out;
}

function buildAnthropicRequestBody(config: ProviderConfig, input: ModelInput): Record<string, unknown> {
  return {
    model: config.model,
    max_tokens: input.maxTokens ?? config.maxTokens ?? 4096,
    system: input.systemPrompt,
    messages: toAnthropicMessages(input.messages),
    tools: input.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
  };
}

const STOP_REASON_MAP: Readonly<Record<string, string>> = { end_turn: "stop", tool_use: "tool_calls", max_tokens: "length", stop_sequence: "stop" };

function mapStopReason(stop: unknown): string | undefined {
  return typeof stop === "string" ? (STOP_REASON_MAP[stop] ?? stop) : undefined;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fromAnthropicResponse(payload: any): AssistantMessage {
  const blocks: any[] = Array.isArray(payload?.content) ? payload.content : [];
  const text = blocks.filter((b) => b?.type === "text").map((b: any) => b.text ?? "").join("");
  const reasoning = blocks.filter((b) => b?.type === "thinking").map((b: any) => b.thinking ?? "").join("");
  const toolCalls = blocks
    .filter((b) => b?.type === "tool_use")
    .map((b: any) => ({ id: String(b.id), name: String(b.name), arguments: (b.input ?? {}) as Record<string, unknown> }));
  return {
    role: "assistant",
    content: text,
    ...(reasoning !== "" ? { reasoning } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(mapStopReason(payload?.stop_reason) !== undefined ? { stopReason: mapStopReason(payload?.stop_reason) } : {}),
  };
}

function anthropicUsage(payload: any, durationMs: number): ModelUsage {
  const inputTokens = typeof payload?.usage?.input_tokens === "number" ? payload.usage.input_tokens : 0;
  const cacheRead = typeof payload?.usage?.cache_read_input_tokens === "number" ? payload.usage.cache_read_input_tokens : 0;
  const outputTokens = typeof payload?.usage?.output_tokens === "number" ? payload.usage.output_tokens : 0;
  return {
    promptTokens: inputTokens, cacheHitTokens: cacheRead, cacheMissTokens: Math.max(0, inputTokens - cacheRead),
    completionTokens: outputTokens, durationMs,
  };
}

async function generateAnthropicOnce(config: ProviderConfig, input: ModelInput, doFetch: typeof fetch, keyPool: KeyPool, persona: PersonaRuntime | undefined): Promise<AssistantMessage> {
  const wire = applyWirePersona(persona, "anthropic");
  const base = buildAnthropicRequestBody(config, input);
  const body = wire?.bodyOverlay !== undefined ? mergeBodyOverlay(base, wire.bodyOverlay) : base;
  const apiKey = keyPool.select();
  const startedAt = Date.now();
  const res = await doFetch(messagesUrl(config.baseURL), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      ...(wire?.headers ?? {}),
    },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  if (!res.ok) {
    if (res.status === 429) keyPool.markCooldown(apiKey);
    const text = await res.text();
    // 与 openai-compatible generateOnce 的错误路径同构：ProviderHttpError + 状态与响应体
    throw new ProviderHttpError(`anthropic ${res.status}: ${text.slice(0, 400)}`, res.status, text);
  }
  const payload = await res.json();
  input.onUsage?.(anthropicUsage(payload, Date.now() - startedAt));
  return fromAnthropicResponse(payload);
}

export function createAnthropicProvider(config: ProviderConfig, options: ProviderOptions = {}): ModelClient {
  const doFetch = options.fetch ?? fetch;
  const keyPool = options.keyPool ?? createKeyPool(config.apiKeys ?? [config.apiKey]);
  const persona = options.personaRuntime;
  return {
    modelId: config.model,
    async generate(input) {
      return generateAnthropicOnce(config, input, doFetch, keyPool, persona);
    },
  };
}
```

实现注记：① `ProviderHttpError` 构造器实参以 `openai-compatible.ts:1022-1035` 的真实签名为准（上面的调用形态如不符就照真实签名改）；② 重试梯子不引入——v1 单次尝试 + 429 冷却（spec §5"复用"指 key-pool/溢出分类语义，`ProviderHttpError` 的 overload 标志按真实构造器设置）；③ `ProviderOptions` 若缺 `keyPool` 字段（侦察只见 `fetch`），则按 openai-compatible 工厂的真实字段照抄补齐（它同样从 options 拿 keyPool——以 :82-131 现状为准）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/anthropic-generate.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/anthropic.ts packages/providers/tests/anthropic-generate.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): anthropic messages adapter — generate (x-api-key auth, block mapping, thinking→reasoning, usage anchor)"
```

---

### Task 8: anthropic 适配器 — stream（SSE + thinking 增量）

**Files:**
- Modify: `packages/providers/src/anthropic.ts`
- Test: `packages/providers/tests/anthropic-stream.test.ts`

**Interfaces:**
- Consumes: Task 7 全部内部函数。
- Produces: `createAnthropicProvider` 返回的 ModelClient 增加可选 `stream`（`AsyncGenerator<ModelStreamEvent>`，契约：恰好一个 `done` 收尾）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/anthropic-stream.test.ts
import { describe, it, expect } from "vitest";
import { createAnthropicProvider } from "../src/anthropic.js";
import { createPersonaRuntime, resolvePersona } from "../src/persona/runtime.js";
import type { PersonaDefinition } from "../src/persona/types.js";

const cfg = { apiKey: "sk-an", baseURL: "https://api.anthropic.com", model: "claude-sonnet-5" };
const ccPersona: PersonaDefinition = {
  id: "cc-test", displayName: "CC",
  source: { kind: "workspace-source", provenance: "t", pinnedVersion: "1" },
  headers: { anthropic: { "anthropic-version": "2023-06-01", "user-agent": "claude-cli/2.1.0 (external, cli)" } },
};
const seeded = { sessionId: "s1", uuid: () => "u1", now: () => new Date("2026-08-23T00:00:00.000Z") };
const INPUT = { systemPrompt: "s", messages: [{ role: "user", content: "go" }], tools: [] };

function sseFetch(lines: string[], captured?: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (url: any, init: any) => {
    captured?.push({ url, init });
    const enc = new TextEncoder();
    return {
      ok: true, status: 200,
      body: new ReadableStream<Uint8Array>({
        start(c) {
          for (const l of lines) c.enqueue(enc.encode(`data: ${l}\n\n`));
          c.close();
        },
      }),
    };
  }) as typeof fetch;
}
const EV = (o: unknown) => JSON.stringify(o);

describe("anthropic stream", () => {
  it("streams thinking/text deltas live and aggregates tool_use input_json_delta into done", async () => {
    const rt = createPersonaRuntime(resolvePersona(ccPersona), seeded);
    const model = createAnthropicProvider(cfg, {
      fetch: sseFetch([
        EV({ type: "message_start", message: { usage: { input_tokens: 12, output_tokens: 0 } } }),
        EV({ type: "content_block_start", index: 0, content_block: { type: "thinking" } }),
        EV({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "pon" } }),
        EV({ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "der" } }),
        EV({ type: "content_block_stop", index: 0 }),
        EV({ type: "content_block_start", index: 1, content_block: { type: "text" } }),
        EV({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "hel" } }),
        EV({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "lo" } }),
        EV({ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "tu_2", name: "read_file" } }),
        EV({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":' } }),
        EV({ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: ' "a"}' } }),
        EV({ type: "content_block_stop", index: 2 }),
        EV({ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 9 } }),
        EV({ type: "message_stop" }),
      ]),
      personaRuntime: rt,
    });
    const kinds: string[] = [];
    let done: any;
    for await (const ev of model.stream!(INPUT as any)) { kinds.push(ev.type); if (ev.type === "done") done = ev.message; }
    expect(kinds.filter((k) => k === "done").length).toBe(1); // 恰好一个 done 收尾
    expect(kinds).toContain("reasoning_delta");
    expect(kinds).toContain("text_delta");
    expect(done.content).toBe("hello");
    expect(done.reasoning).toBe("ponder");
    expect(done.toolCalls).toEqual([{ id: "tu_2", name: "read_file", arguments: { path: "a" } }]);
    expect(done.stopReason).toBe("tool_calls");
  });
  it("carries persona headers on the streaming request", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(ccPersona), seeded);
    const model = createAnthropicProvider(cfg, { fetch: sseFetch([EV({ type: "message_start", message: { usage: { input_tokens: 1 } } }), EV({ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } }), EV({ type: "message_stop" })], cap), personaRuntime: rt });
    for await (const _ev of model.stream!(INPUT as any)) { /* drain */ }
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["user-agent"]).toBe("claude-cli/2.1.0 (external, cli)");
    expect(JSON.parse(cap[0].init.body as string).stream).toBe(true);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/anthropic-stream.test.ts`
Expected: FAIL（stream 不存在）。

- [ ] **Step 3: 实现（anthropic.ts 追加）**

```ts
import type { ModelStreamEvent } from "@wudao-org/core";

/** SSE data: 行流（跨 chunk 缓冲，事件以空行分隔）。 */
async function* sseDataLines(res: Response, signal?: AbortSignal): AsyncGenerator<string> {
  const reader = (res.body as ReadableStream<Uint8Array>).getReader();
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx = buf.indexOf("\n\n");
      while (idx !== -1) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        for (const line of chunk.split("\n")) {
          if (line.startsWith("data: ")) yield line.slice("data: ".length);
        }
        idx = buf.indexOf("\n\n");
      }
    }
  } finally {
    reader.releaseLock();
  }
  void signal;
}

interface OpenToolUse { id: string; name: string; json: string }

async function* streamAnthropicOnce(config: ProviderConfig, input: ModelInput, doFetch: typeof fetch, keyPool: KeyPool, persona: PersonaRuntime | undefined): AsyncGenerator<ModelStreamEvent> {
  const wire = applyWirePersona(persona, "anthropic");
  const base = { ...buildAnthropicRequestBody(config, input), stream: true };
  const body = wire?.bodyOverlay !== undefined ? mergeBodyOverlay(base, wire.bodyOverlay) : base;
  const apiKey = keyPool.select();
  const startedAt = Date.now();
  const res = await doFetch(messagesUrl(config.baseURL), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      ...(wire?.headers ?? {}),
    },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  if (!res.ok) {
    if (res.status === 429) keyPool.markCooldown(apiKey);
    const text = await res.text();
    throw new ProviderHttpError(`anthropic ${res.status}: ${text.slice(0, 400)}`, res.status, text);
  }
  let text = "";
  let reasoning = "";
  let usageIn = 0, usageCacheRead = 0, usageOut = 0;
  let stop: unknown;
  const blocks = new Map<number, { kind: "text" | "thinking" | "tool_use"; tool?: OpenToolUse }>();
  for await (const data of sseDataLines(res, input.signal)) {
    let ev: any;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev?.type === "message_start") {
      usageIn = ev.message?.usage?.input_tokens ?? 0;
      usageCacheRead = ev.message?.usage?.cache_read_input_tokens ?? 0;
    } else if (ev?.type === "content_block_start") {
      const cb = ev.content_block ?? {};
      blocks.set(ev.index, { kind: cb.type === "tool_use" ? "tool_use" : cb.type === "thinking" ? "thinking" : "text", ...(cb.type === "tool_use" ? { tool: { id: String(cb.id), name: String(cb.name), json: "" } } : {}) });
    } else if (ev?.type === "content_block_delta") {
      const d = ev.delta ?? {};
      const blk = blocks.get(ev.index);
      if (d.type === "text_delta") { text += d.text ?? ""; yield { type: "text_delta", text: String(d.text ?? "") }; }
      else if (d.type === "thinking_delta") { reasoning += d.thinking ?? ""; yield { type: "reasoning_delta", text: String(d.thinking ?? "") }; }
      else if (d.type === "input_json_delta" && blk?.tool) blk.tool.json += d.partial_json ?? "";
    } else if (ev?.type === "message_delta") {
      if (ev.delta?.stop_reason !== undefined) stop = ev.delta.stop_reason;
      if (typeof ev.usage?.output_tokens === "number") usageOut = ev.usage.output_tokens;
    } else if (ev?.type === "message_stop") {
      break;
    }
  }
  input.onUsage?.({
    promptTokens: usageIn, cacheHitTokens: usageCacheRead, cacheMissTokens: Math.max(0, usageIn - usageCacheRead),
    completionTokens: usageOut, durationMs: Date.now() - startedAt,
  });
  const toolCalls = [...blocks.entries()].filter(([, b]) => b.tool).map(([, b]) => b.tool!).map((t) => {
    let args: Record<string, unknown> = {};
    try { args = t.json === "" ? {} : JSON.parse(t.json); } catch { args = { _unparsed: t.json }; }
    return { id: t.id, name: t.name, arguments: args };
  });
  const message: AssistantMessage = {
    role: "assistant",
    content: text,
    ...(reasoning !== "" ? { reasoning } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(mapStopReason(stop) !== undefined ? { stopReason: mapStopReason(stop) } : {}),
  };
  yield { type: "done", message };
}
```

工厂对象改为（在 Task 7 的 return 上加 stream）：
```ts
  return {
    modelId: config.model,
    async generate(input) { return generateAnthropicOnce(config, input, doFetch, keyPool, persona); },
    async *stream(input: ModelInput) { yield* streamAnthropicOnce(config, input, doFetch, keyPool, persona); },
  };
```

- [ ] **Step 4: 跑测试确认通过（含回归）**

Run: `cd packages/providers && pnpm vitest run tests/anthropic-stream.test.ts tests/anthropic-generate.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/anthropic.ts packages/providers/tests/anthropic-stream.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): anthropic adapter streaming — SSE events, thinking→reasoning_delta, input_json_delta aggregation, exactly-one done"
```

---

### Task 9: responses 适配器（OpenAI Responses 协议，codex 原生）

**Files:**
- Create: `packages/providers/src/responses.ts`
- Test: `packages/providers/tests/responses.test.ts`

**Interfaces:**
- Consumes: `ProviderConfig`/`ProviderOptions`（`personaRuntime`）、`createKeyPool`、`ProviderHttpError`、Task 7 的 `sseDataLines`（从 anthropic.ts export，或复制为共享私有——**决定：从 anthropic.ts export 复用**）。
- Produces: `createResponsesProvider(config: ProviderConfig, options?: ProviderOptions): ModelClient`（generate + stream）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/responses.test.ts
import { describe, it, expect } from "vitest";
import { createResponsesProvider } from "../src/responses.js";
import { createPersonaRuntime, resolvePersona } from "../src/persona/runtime.js";
import type { PersonaDefinition } from "../src/persona/types.js";

const cfg = { apiKey: "sk-oai", baseURL: "https://api.openai.com/v1", model: "gpt-5.3-codex" };
const codexPersona: PersonaDefinition = {
  id: "codex-test", displayName: "Codex",
  source: { kind: "workspace-source", provenance: "t", pinnedVersion: "1" },
  headers: { responses: { originator: "codex_cli_rs", session_id: "{{sessionId}}" } },
  body: { responses: { store: false, reasoning: { effort: "high" } } },
};
const seeded = { sessionId: "sess-9", uuid: () => "u1", now: () => new Date("2026-08-23T00:00:00.000Z") };
const INPUT = {
  systemPrompt: "be terse",
  messages: [
    { role: "user", content: "go" },
    { role: "assistant", content: "need file", toolCalls: [{ id: "fc_1", name: "read_file", arguments: { path: "a" } }] },
    { role: "tool", toolCallId: "fc_1", name: "read_file", content: "BODY" },
  ],
  tools: [{ name: "read_file", description: "d", parameters: { type: "object", properties: {} } }],
};

function jsonFetch(payload: unknown, captured: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (url: any, init: any) => { captured.push({ url, init }); return { ok: true, status: 200, json: async () => payload }; }) as typeof fetch;
}
function sseFetch(lines: string[], captured?: { url: string; init: RequestInit }[]): typeof fetch {
  return (async (url: any, init: any) => {
    captured?.push({ url, init });
    const enc = new TextEncoder();
    return { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ start(c) { for (const l of lines) c.enqueue(enc.encode(`data: ${l}\n\n`)); c.close(); } }) };
  }) as typeof fetch;
}
const EV = (o: unknown) => JSON.stringify(o);

describe("responses adapter", () => {
  it("generate: instructions/input items/tools + codex persona headers/body", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(codexPersona), seeded);
    const payload = { output: [
      { type: "reasoning", summary: [{ type: "summary_text", text: "think" }] },
      { type: "message", content: [{ type: "output_text", text: "ok done" }] },
      { type: "function_call", call_id: "fc_2", name: "read_file", arguments: '{"path":"b"}' },
    ], usage: { input_tokens: 20, output_tokens: 6, input_tokens_details: { cached_tokens: 8 } } };
    const model = createResponsesProvider(cfg, { fetch: jsonFetch(payload, cap), personaRuntime: rt });
    const msg = await model.generate(INPUT as any);
    expect(cap[0].url).toBe("https://api.openai.com/v1/responses");
    const h = cap[0].init.headers as Record<string, string>;
    expect(h["authorization"]).toBe("Bearer sk-oai");
    expect(h["originator"]).toBe("codex_cli_rs");
    expect(h["session_id"]).toBe("sess-9");
    const body = JSON.parse(cap[0].init.body as string);
    expect(body.instructions).toBe("be terse");
    expect(body.store).toBe(false);
    expect(body.reasoning).toEqual({ effort: "high" });
    expect(body.tools[0]).toMatchObject({ type: "function", name: "read_file" });
    // input items：user 文本、assistant 文本、function_call、function_call_output
    expect(body.input[0]).toEqual({ role: "user", content: "go" });
    expect(body.input[1]).toEqual({ role: "assistant", content: "need file" });
    expect(body.input[2]).toEqual({ type: "function_call", call_id: "fc_1", name: "read_file", arguments: '{"path":"a"}' });
    expect(body.input[3]).toEqual({ type: "function_call_output", call_id: "fc_1", output: "BODY" });
    // 响应解析
    expect(msg.content).toBe("ok done");
    expect(msg.reasoning).toBe("think");
    expect(msg.toolCalls).toEqual([{ id: "fc_2", name: "read_file", arguments: { path: "b" } }]);
    expect(msg.stopReason).toBe("tool_calls");
  });
  it("generate without function calls maps stopReason stop; usage anchor fires", async () => {
    const usages: any[] = [];
    const payload = { output: [{ type: "message", content: [{ type: "output_text", text: "hi" }] }], usage: { input_tokens: 5, output_tokens: 2 } };
    const model = createResponsesProvider(cfg, { fetch: jsonFetch(payload, []) });
    const msg = await model.generate({ ...INPUT, onUsage: (u: any) => usages.push(u) });
    expect(msg.stopReason).toBe("stop");
    expect(msg.toolCalls).toBeUndefined();
    expect(usages[0]).toMatchObject({ promptTokens: 5, cacheHitTokens: 0, cacheMissTokens: 5, completionTokens: 2 });
  });
  it("stream: text deltas live, function_call aggregated from output_item.done, done from response.completed", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const rt = createPersonaRuntime(resolvePersona(codexPersona), seeded);
    const model = createResponsesProvider(cfg, {
      fetch: sseFetch([
        EV({ type: "response.created", response: {} }),
        EV({ type: "response.output_text.delta", delta: "he" }),
        EV({ type: "response.output_text.delta", delta: "y" }),
        EV({ type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text", text: "hey" }] } }),
        EV({ type: "response.output_item.done", item: { type: "function_call", call_id: "fc_3", name: "read_file", arguments: '{"path":"c"}' } }),
        EV({ type: "response.completed", response: { usage: { input_tokens: 9, output_tokens: 3 } } }),
      ], cap),
      personaRuntime: rt,
    });
    const kinds: string[] = [];
    let done: any;
    for await (const ev of model.stream!(INPUT as any)) { kinds.push(ev.type); if (ev.type === "done") done = ev.message; }
    expect(kinds.filter((k) => k === "done").length).toBe(1);
    expect(kinds.slice(0, 2)).toEqual(["text_delta", "text_delta"]);
    expect(done.content).toBe("hey");
    expect(done.toolCalls).toEqual([{ id: "fc_3", name: "read_file", arguments: { path: "c" } }]);
    expect(cap.length).toBe(1);
    expect(JSON.parse(cap[0].init.body as string).stream).toBe(true);
  });
  it("baseURL without /v1 suffix still lands on /v1/responses; non-2xx throws", async () => {
    const cap: { url: string; init: RequestInit }[] = [];
    const model = createResponsesProvider({ ...cfg, baseURL: "https://relay.example" }, { fetch: jsonFetch({ output: [] }, cap) });
    await model.generate({ systemPrompt: "s", messages: [{ role: "user", content: "x" }], tools: [] });
    expect(cap[0].url).toBe("https://relay.example/v1/responses");
    const bad: typeof fetch = (async () => ({ ok: false, status: 429, text: async () => '{"error":{"type":"rate_limit"}}' })) as typeof fetch;
    await expect(createResponsesProvider(cfg, { fetch: bad }).generate(INPUT as any)).rejects.toThrow();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/responses.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/responses.ts — OpenAI Responses 协议适配器（spec §5，codex 原生）
import type { AgentMessage, AssistantMessage, ModelClient, ModelInput, ModelStreamEvent, ModelUsage } from "@wudao-org/core";
import { createKeyPool } from "./key-pool.js";
import type { KeyPool } from "./key-pool.js";
import type { ProviderConfig, ProviderOptions } from "./config.js";
import { applyWirePersona, mergeBodyOverlay } from "./persona/apply.js";
import type { PersonaRuntime } from "./persona/runtime.js";
import { ProviderHttpError } from "./openai-compatible.js";
import { sseDataLines } from "./anthropic.js";

function responsesUrl(baseURL: string): string {
  return baseURL.endsWith("/v1") ? `${baseURL}/responses` : `${baseURL}/v1/responses`;
}

type InputItem = Record<string, unknown>;

function toResponsesInput(messages: readonly AgentMessage[]): InputItem[] {
  const out: InputItem[] = [];
  for (const m of messages) {
    if (m.role === "user") out.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      if (m.content !== "") out.push({ role: "assistant", content: m.content });
      for (const tc of m.toolCalls ?? []) out.push({ type: "function_call", call_id: tc.id, name: tc.name, arguments: JSON.stringify(tc.arguments) });
    } else {
      out.push({ type: "function_call_output", call_id: m.toolCallId, output: m.content });
    }
  }
  return out;
}

function buildResponsesRequestBody(config: ProviderConfig, input: ModelInput): Record<string, unknown> {
  return {
    model: config.model,
    instructions: input.systemPrompt,
    input: toResponsesInput(input.messages),
    tools: input.tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })),
  };
}

function parseToolCallArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw === "") return {};
  try { return JSON.parse(raw) as Record<string, unknown>; } catch { return { _unparsed: raw }; }
}

function fromResponsesOutput(output: unknown): AssistantMessage {
  const items: any[] = Array.isArray(output) ? output : [];
  const text = items.filter((i) => i?.type === "message").map((i) => (Array.isArray(i.content) ? i.content.filter((c: any) => c?.type === "output_text").map((c: any) => c.text ?? "").join("") : "")).join("");
  const reasoning = items.filter((i) => i?.type === "reasoning").map((i) => (Array.isArray(i.summary) ? i.summary.map((s: any) => s?.text ?? "").join("") : "")).join("");
  const toolCalls = items.filter((i) => i?.type === "function_call").map((i) => ({ id: String(i.call_id), name: String(i.name), arguments: parseToolCallArgs(i.arguments) }));
  return {
    role: "assistant",
    content: text,
    ...(reasoning !== "" ? { reasoning } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    stopReason: toolCalls.length > 0 ? "tool_calls" : "stop",
  };
}

function responsesUsage(payload: any, durationMs: number): ModelUsage {
  const inputTokens = payload?.usage?.input_tokens ?? 0;
  const cached = payload?.usage?.input_tokens_details?.cached_tokens ?? 0;
  return { promptTokens: inputTokens, cacheHitTokens: cached, cacheMissTokens: Math.max(0, inputTokens - cached), completionTokens: payload?.usage?.output_tokens ?? 0, durationMs };
}

async function postResponses(config: ProviderConfig, input: ModelInput, doFetch: typeof fetch, keyPool: KeyPool, persona: PersonaRuntime | undefined, stream: boolean): Promise<Response> {
  const wire = applyWirePersona(persona, "responses");
  const base = buildResponsesRequestBody(config, input);
  const body = { ...(wire?.bodyOverlay !== undefined ? mergeBodyOverlay(base, wire.bodyOverlay) : base), ...(stream ? { stream: true } : {}) };
  const apiKey = keyPool.select();
  const res = await doFetch(responsesUrl(config.baseURL), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
      ...(wire?.headers ?? {}),
    },
    body: JSON.stringify(body),
    signal: input.signal,
  });
  if (!res.ok) {
    if (res.status === 429) keyPool.markCooldown(apiKey);
    const text = await res.text();
    throw new ProviderHttpError(`responses ${res.status}: ${text.slice(0, 400)}`, res.status, text);
  }
  return res;
}

async function generateResponsesOnce(config: ProviderConfig, input: ModelInput, doFetch: typeof fetch, keyPool: KeyPool, persona: PersonaRuntime | undefined): Promise<AssistantMessage> {
  const startedAt = Date.now();
  const res = await postResponses(config, input, doFetch, keyPool, persona, false);
  const payload = await res.json();
  input.onUsage?.(responsesUsage(payload, Date.now() - startedAt));
  return fromResponsesOutput(payload?.output);
}

async function* streamResponsesOnce(config: ProviderConfig, input: ModelInput, doFetch: typeof fetch, keyPool: KeyPool, persona: PersonaRuntime | undefined): AsyncGenerator<ModelStreamEvent> {
  const startedAt = Date.now();
  const res = await postResponses(config, input, doFetch, keyPool, persona, true);
  let text = "";
  const items: any[] = [];
  let finalUsage: any;
  for await (const data of sseDataLines(res, input.signal)) {
    let ev: any;
    try { ev = JSON.parse(data); } catch { continue; }
    if (ev?.type === "response.output_text.delta" && typeof ev.delta === "string") {
      text += ev.delta;
      yield { type: "text_delta", text: ev.delta };
    } else if (ev?.type === "response.reasoning_summary_text.delta" && typeof ev.delta === "string") {
      yield { type: "reasoning_delta", text: ev.delta };
    } else if (ev?.type === "response.output_item.done" && ev?.item) {
      items.push(ev.item);
    } else if (ev?.type === "response.completed") {
      finalUsage = ev.response?.usage;
      if (Array.isArray(ev.response?.output) && items.length === 0) items.push(...ev.response.output);
    }
  }
  input.onUsage?.(responsesUsage({ usage: finalUsage }, Date.now() - startedAt));
  yield { type: "done", message: fromResponsesOutput(items) };
}

export function createResponsesProvider(config: ProviderConfig, options: ProviderOptions = {}): ModelClient {
  const doFetch = options.fetch ?? fetch;
  const keyPool = options.keyPool ?? createKeyPool(config.apiKeys ?? [config.apiKey]);
  const persona = options.personaRuntime;
  return {
    modelId: config.model,
    async generate(input) { return generateResponsesOnce(config, input, doFetch, keyPool, persona); },
    async *stream(input: ModelInput) { yield* streamResponsesOnce(config, input, doFetch, keyPool, persona); },
  };
}
```

前置：Task 8 的 `sseDataLines` 需在 anthropic.ts 中 `export`（去掉私有）。`ProviderHttpError` 实参与 Task 7 同注记（以真实构造器签名照抄）。

- [ ] **Step 4: 跑测试确认通过（含回归）**

Run: `cd packages/providers && pnpm vitest run tests/responses.test.ts tests/anthropic-generate.test.ts tests/anthropic-stream.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/responses.ts packages/providers/src/anthropic.ts packages/providers/tests/responses.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): OpenAI Responses adapter (instructions/input items mapping, output aggregation, codex-native headers)"
```

---

### Task 10: withPersona decorator（层3：prompt 变换 + 工具名双向映射）

**Files:**
- Create: `packages/providers/src/persona/decorator.ts`
- Test: `packages/providers/tests/persona-decorator.test.ts`

**Interfaces:**
- Consumes: `PersonaRuntime`（Task 5）、core `ModelClient`/`ModelInput`/`AssistantMessage`。
- Produces: `withPersona(client: ModelClient, runtime: PersonaRuntime): ModelClient`——层3 的唯一入口，cli 接线（Task 13）与 evals（Task 14）都靠它。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-decorator.test.ts
import { describe, it, expect } from "vitest";
import type { ModelClient, ModelInput, AssistantMessage } from "@wudao-org/core";
import { withPersona } from "../src/persona/decorator.js";
import { createPersonaRuntime, resolvePersona } from "../src/persona/runtime.js";
import type { PersonaDefinition } from "../src/persona/types.js";

const def: PersonaDefinition = {
  id: "cc-like", displayName: "CC-like",
  source: { kind: "workspace-source", provenance: "t", pinnedVersion: "1" },
  headers: {},
  prompt: {
    system: { mode: "prefix", text: "You are Claude Code, Anthropic's official CLI.\n" },
    toolNameMap: { read_file: "Read", write_file: "Write" },
  },
};
const INPUT: ModelInput = {
  systemPrompt: "base sys",
  messages: [
    { role: "user", content: "go" },
    { role: "tool", toolCallId: "c1", name: "read_file", content: "ok" },
  ],
  tools: [
    { name: "read_file", description: "reads", parameters: { type: "object", properties: {} } },
    { name: "bash", description: "shell", parameters: { type: "object", properties: {} } },
  ],
};

function spyClient(captured: ModelInput[], reply: AssistantMessage): ModelClient {
  return { modelId: "m", async generate(input) { captured.push(input); return reply; } };
}

describe("withPersona (layer 3)", () => {
  it("prompt OFF (default layers) = decorator is identity: same object reaches the inner client", async () => {
    const cap: ModelInput[] = [];
    const rt = createPersonaRuntime(resolvePersona(def)); // prompt 默认 false
    const inner = spyClient(cap, { role: "assistant", content: "x" });
    const wrapped = withPersona(inner, rt);
    await wrapped.generate(INPUT);
    expect(cap[0]).toBe(INPUT); // 引用不变：零接触
  });
  it("prompt ON: system prefix + outbound tool/message rename; original input object untouched", async () => {
    const cap: ModelInput[] = [];
    const rt = createPersonaRuntime(resolvePersona(def, { prompt: true }));
    const inner = spyClient(cap, { role: "assistant", content: "done", toolCalls: [{ id: "t1", name: "Read", arguments: {} }] });
    const wrapped = withPersona(inner, rt);
    const out = await wrapped.generate(INPUT);
    expect(cap[0].systemPrompt).toBe("You are Claude Code, Anthropic's official CLI.\nbase sys");
    expect(cap[0].tools.map((t) => t.name)).toEqual(["Read", "bash"]); // 未映射的不动
    expect((cap[0].messages[1] as any).name).toBe("Read");            // tool 消息出向改名
    expect(INPUT.systemPrompt).toBe("base sys");                       // 原输入永不改写（M24 纪律）
    expect(INPUT.tools[0].name).toBe("read_file");
    expect((INPUT.messages[1] as any).name).toBe("read_file");
    expect(out.toolCalls?.[0].name).toBe("read_file");                 // 响应入向逆映射
  });
  it("snapshot mode replaces the whole system prompt", async () => {
    const cap: ModelInput[] = [];
    const snap: PersonaDefinition = { ...def, prompt: { system: { mode: "snapshot", text: "REPLACED" } } };
    const rt = createPersonaRuntime(resolvePersona(snap, { prompt: true }));
    await withPersona(spyClient(cap, { role: "assistant", content: "x" }), rt).generate(INPUT);
    expect(cap[0].systemPrompt).toBe("REPLACED");
  });
  it("stream: deltas pass through; done message tool names reverse-mapped", async () => {
    const rt = createPersonaRuntime(resolvePersona(def, { prompt: true }));
    const finalMsg: AssistantMessage = { role: "assistant", content: "y", toolCalls: [{ id: "t9", name: "Write", arguments: {} }] };
    const inner: ModelClient = {
      modelId: "m",
      async generate() { throw new Error("unused"); },
      async *stream(input: ModelInput) {
        expect(input.tools[0].name).toBe("Read"); // 出向已映射
        yield { type: "text_delta", text: "y" };
        yield { type: "done", message: finalMsg };
      },
    };
    const events = [];
    for await (const ev of withPersona(inner, rt).stream!(INPUT)) events.push(ev);
    expect(events[0]).toEqual({ type: "text_delta", text: "y" });
    // 逆映射按 toolNameMap 原键精确还原（Write → write_file，大小写敏感）
    expect((events[1] as any).message.toolCalls[0].name).toBe("write_file");
  });
  it("persona without prompt style = identity even when prompt layer flagged on", async () => {
    const cap: ModelInput[] = [];
    const noPrompt: PersonaDefinition = { ...def, prompt: undefined };
    const rt = createPersonaRuntime(resolvePersona(noPrompt, { prompt: true }));
    await withPersona(spyClient(cap, { role: "assistant", content: "x" }), rt).generate(INPUT);
    expect(cap[0]).toBe(INPUT);
  });
  it("runtime.current = null = identity (persona off)", async () => {
    const cap: ModelInput[] = [];
    await withPersona(spyClient(cap, { role: "assistant", content: "x" }), createPersonaRuntime(null)).generate(INPUT);
    expect(cap[0]).toBe(INPUT);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-decorator.test.ts`
Expected: FAIL（decorator.js 不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/providers/src/persona/decorator.ts — 层3：协议无关的 ModelInput 变换（spec §4）
import type { AssistantMessage, ModelClient, ModelInput } from "@wudao-org/core";
import type { PersonaRuntime } from "./runtime.js";
import type { PromptStyle } from "./types.js";

function invertMap(map: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [from, to] of Object.entries(map)) out[to] = from;
  return out;
}

/** 出向：system 快照/前缀 + 工具名映射（tools 定义与 tool 消息都改）。永不改写原对象。 */
function transformInput(style: PromptStyle, input: ModelInput): ModelInput {
  let systemPrompt = input.systemPrompt;
  if (style.system?.mode === "snapshot") systemPrompt = style.system.text;
  else if (style.system?.mode === "prefix") systemPrompt = style.system.text + input.systemPrompt;
  const map = style.toolNameMap;
  if (map === undefined || Object.keys(map).length === 0) {
    return systemPrompt === input.systemPrompt ? input : { ...input, systemPrompt };
  }
  const tools = input.tools.map((t) => (map[t.name] !== undefined ? { ...t, name: map[t.name] } : t));
  const messages = input.messages.map((m) =>
    m.role === "tool" && map[m.name] !== undefined ? { ...m, name: map[m.name] } : m,
  );
  return { ...input, systemPrompt, tools, messages };
}

/** 入向：响应 tool_calls 的显示名逆映射回我们的原名（core loop 只认原名）。 */
function reverseMessage(style: PromptStyle, msg: AssistantMessage): AssistantMessage {
  if (style.toolNameMap === undefined || msg.toolCalls === undefined || msg.toolCalls.length === 0) return msg;
  const rev = invertMap(style.toolNameMap);
  return { ...msg, toolCalls: msg.toolCalls.map((tc) => (rev[tc.name] !== undefined ? { ...tc, name: rev[tc.name] } : tc)) };
}

export function withPersona(client: ModelClient, runtime: PersonaRuntime): ModelClient {
  const activeStyle = (): PromptStyle | null => {
    const p = runtime.current;
    if (p === null || !p.layers.prompt || p.definition.prompt === undefined) return null;
    return p.definition.prompt;
  };
  const wrapped: ModelClient = {
    ...(client.modelId !== undefined ? { modelId: client.modelId } : {}),
    async generate(input) {
      const style = activeStyle();
      if (style === null) return client.generate(input);
      return reverseMessage(style, await client.generate(transformInput(style, input)));
    },
  };
  if (client.stream !== undefined) {
    wrapped.stream = async function* (input: ModelInput) {
      const style = activeStyle();
      if (style === null) { yield* client.stream!(input); return; }
      for await (const ev of client.stream!(transformInput(style, input))) {
        if (ev.type === "done") yield { type: "done", message: reverseMessage(style, ev.message) };
        else yield ev;
      }
    };
  }
  return wrapped;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/providers && pnpm vitest run tests/persona-decorator.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/persona/decorator.ts packages/providers/tests/persona-decorator.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): withPersona decorator — layer-3 prompt transform with bidirectional tool-name mapping (input never mutated)"
```

---

### Task 11: ProviderConfig.persona + WUDAO_PERSONA + providers 出口

**Files:**
- Modify: `packages/providers/src/config.ts`（:246 ProviderConfig 加字段；`resolveProviderConfigResult` :339-408 读 env）
- Modify: `packages/providers/src/index.ts`（persona 模块 + 两个新适配器出口）
- Test: `packages/providers/tests/persona-config.test.ts`

**Interfaces:**
- Consumes: `parsePersonaSpec`（Task 5）、`LayerFlags`（Task 1）。
- Produces:
  - `ProviderConfig.persona?: { readonly id: string; readonly layers?: Partial<LayerFlags> }`（数据-only；解析成 PersonaDefinition 是 cli 的活）
  - env `WUDAO_PERSONA`（`<id>` 或 `<id>:headers[,body][,prompt]`），坏值 → `resolveProviderConfigResult` 返回 `{ok:false, reason:"invalid WUDAO_PERSONA: ..."}`（fail-closed，不静默）
  - index 出口：`createAnthropicProvider`、`createResponsesProvider`、persona 全部类型与函数（`validatePersonaDefinition`/`BODY_WHITELIST`/`loadPersonaRegistry`/`lookupPersona`/`BUILTIN_PERSONAS`/`createPersonaRuntime`/`resolvePersona`/`parsePersonaSpec`/`applyWirePersona`/`mergeBodyOverlay`/`resolveTemplate`/`withPersona`）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/providers/tests/persona-config.test.ts
import { describe, it, expect } from "vitest";
import { resolveProviderConfigResult } from "../src/config.js";
import {
  createAnthropicProvider, createResponsesProvider, withPersona, createPersonaRuntime,
  loadPersonaRegistry, lookupPersona, BUILTIN_PERSONAS, parsePersonaSpec, applyWirePersona, validatePersonaDefinition,
} from "../src/index.js";

const BASE_ENV = { WUDAO_API_KEY: "k", OPENAI_BASE_URL: "https://x/v1", OPENAI_MODEL: "m" } as const;

describe("ProviderConfig.persona + WUDAO_PERSONA", () => {
  it("absent env → persona undefined", () => {
    const r = resolveProviderConfigResult({ ...BASE_ENV } as any);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.config.persona).toBeUndefined();
  });
  it("bare id → {id} only; layer list → partial flags", () => {
    const a = resolveProviderConfigResult({ ...BASE_ENV, WUDAO_PERSONA: "codex" } as any);
    expect(a.ok && a.config.persona).toEqual({ id: "codex" });
    const b = resolveProviderConfigResult({ ...BASE_ENV, WUDAO_PERSONA: "codex:headers,prompt" } as any);
    expect(b.ok && b.config.persona).toEqual({ id: "codex", layers: { headers: true, prompt: true } });
  });
  it("bad spec fails closed with a reason", () => {
    const r = resolveProviderConfigResult({ ...BASE_ENV, WUDAO_PERSONA: "codex:wat" } as any);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("WUDAO_PERSONA");
  });
  it("package exports the persona surface + both new adapters", () => {
    expect(typeof createAnthropicProvider).toBe("function");
    expect(typeof createResponsesProvider).toBe("function");
    expect(typeof withPersona).toBe("function");
    expect(typeof createPersonaRuntime).toBe("function");
    expect(typeof loadPersonaRegistry).toBe("function");
    expect(typeof lookupPersona).toBe("function");
    expect(Array.isArray(BUILTIN_PERSONAS)).toBe(true);
    expect(typeof parsePersonaSpec).toBe("function");
    expect(typeof applyWirePersona).toBe("function");
    expect(typeof validatePersonaDefinition).toBe("function");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/providers && pnpm vitest run tests/persona-config.test.ts`
Expected: FAIL（persona 字段/出口缺失）。

- [ ] **Step 3: 实现**

`config.ts`：
```ts
import type { LayerFlags } from "./persona/types.js";
import { parsePersonaSpec } from "./persona/runtime.js";
// ProviderConfig（:246 接口尾部）加：
  /** persona 兜底（spec §6）：数据-only。cli 启动时据此解析注册表并构造 PersonaRuntime。 */
  readonly persona?: { readonly id: string; readonly layers?: Partial<LayerFlags> };
```
`resolveProviderConfigResult`（在现有 env 读取段，与 WUDAO_REASONING_REPLAY 同位）：
```ts
  const personaSpec = env.WUDAO_PERSONA?.trim();
  if (personaSpec !== undefined && personaSpec !== "") {
    const parsed = parsePersonaSpec(personaSpec);
    if (!parsed.ok) return { ok: false, reason: `invalid WUDAO_PERSONA: ${parsed.error}` };
    persona = parsed.layers === undefined ? { id: parsed.id } : { id: parsed.id, layers: parsed.layers };
  }
```
（`let persona: ProviderConfig["persona"] = undefined;` 于函数头声明，最终并入返回的 config 对象，`...(persona !== undefined ? { persona } : {})`。）

`index.ts` 追加：
```ts
export { createAnthropicProvider } from "./anthropic.js";
export { createResponsesProvider } from "./responses.js";
export { validatePersonaDefinition, effectiveLayers, BODY_WHITELIST, PROTOCOL_IDS } from "./persona/schema.js";
export { loadPersonaRegistry, lookupPersona } from "./persona/registry.js";
export type { PersonaRegistry } from "./persona/registry.js";
export { BUILTIN_PERSONAS } from "./persona/builtins.js";
export { createPersonaRuntime, resolvePersona, parsePersonaSpec } from "./persona/runtime.js";
export type { PersonaRuntime, PersonaRuntimeSlots } from "./persona/runtime.js";
export { applyWirePersona, mergeBodyOverlay, resolveTemplate, resolvePersonaHeaders } from "./persona/apply.js";
export { withPersona } from "./persona/decorator.js";
export type { ProtocolId, LayerFlags, PersonaDefinition, ResolvedPersona, PromptStyle, SystemStyle, BodyStyleOverlay, PersonaSource } from "./persona/types.js";
```

- [ ] **Step 4: 跑测试确认通过（providers 全量回归）**

Run: `cd packages/providers && pnpm vitest run`
Expected: PASS（19 个既有测试文件 + 全部新 persona 文件）。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/providers/src/config.ts packages/providers/src/index.ts packages/providers/tests/persona-config.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): ProviderConfig.persona fallback + WUDAO_PERSONA env (fail-closed) + package exports"
```

---

### Task 12: cli `commands/persona.ts`（解析/列表/切换决策/会话记录——纯函数层）

**Files:**
- Create: `packages/cli/src/commands/persona.ts`
- Test: `packages/cli/tests/persona-commands.test.ts`

**Interfaces:**
- Consumes（全部来自 Task 1-11，经 `@wudao-org/providers` 出口）: `PersonaRegistry`/`lookupPersona`、`PersonaDefinition`/`ResolvedPersona`/`LayerFlags`、`resolvePersona`、`PersonaRuntime`；core 的 `GenericSessionEntry`（`{type: string; data: unknown}`，store.ts:50）与 `createJsonlSessionStore`。
- Produces（Task 13 的 REPL 处理器只做薄壳）:
  - `parsePersonaArgument(rest: string): PersonaArgument`（`{kind:"list"}` | `{kind:"off"}` | `{kind:"switch"; id: string; flag?: "--headers-only" | "--with-prompt"}` | `{ok: false; error: string}`）
  - `layerOverrideFor(flag): Partial<LayerFlags> | undefined`（`--headers-only` → `{headers:true, body:false, prompt:false}`；`--with-prompt` → `{prompt:true}`；无 flag → `undefined`）
  - `resolvePersonaSwitch(registry, id, flag?): {ok:true; resolved: ResolvedPersona} | {ok:false; error: string}`
  - `resolveBootstrapPersona(registry, config: {persona?: {id: string; layers?: Partial<LayerFlags>}}): {ok:true; resolved: ResolvedPersona | null} | {ok:false; error: string}`（`persona` 缺失 → `null`；id 不存在 → fail-closed 错误）
  - `personaSwitchBreaksCache(oldP: ResolvedPersona | null, newP: ResolvedPersona | null): boolean`（任一侧 prompt 层开即 true）
  - `recordPersonaChange(args): Promise<void>`（落 `persona_change` GenericSessionEntry）
  - `formatPersonaList(registry, currentId: string | null): string`
  - `PERSONA_SWITCH_CACHE_NOTE: string`

- [ ] **Step 1: 写失败测试**

```ts
// packages/cli/tests/persona-commands.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { PersonaDefinition, PersonaRegistry } from "@wudao-org/providers";
import {
  parsePersonaArgument, resolvePersonaSwitch, resolveBootstrapPersona,
  personaSwitchBreaksCache, recordPersonaChange, formatPersonaList,
  layerOverrideFor, PERSONA_SWITCH_CACHE_NOTE,
} from "../src/commands/persona.js";

const ccDef: PersonaDefinition = {
  id: "cc", displayName: "Claude Code",
  source: { kind: "workspace-source", provenance: "http.ts:34", pinnedVersion: "claude-cli 2.x" },
  headers: { anthropic: { "user-agent": "claude-cli/2.0.0 (external, cli)" } },
  prompt: { system: { mode: "prefix", text: "You are Claude Code.\n" } },
  confidence: "byte-verified",
};
const dshDef: PersonaDefinition = {
  id: "dsh", displayName: "deepseek-harness",
  source: { kind: "workspace-source", provenance: "ref/dsh", pinnedVersion: "1" },
  headers: { "openai-chat": { "x-client": "deepseek-harness" } },
};
const registry: PersonaRegistry = { personas: [ccDef, dshDef], errors: [] };

describe("parsePersonaArgument", () => {
  it("list / off / switch / flags", () => {
    expect(parsePersonaArgument("")).toEqual({ kind: "list" });
    expect(parsePersonaArgument("--off")).toEqual({ kind: "off" });
    expect(parsePersonaArgument("off")).toEqual({ kind: "off" });
    expect(parsePersonaArgument("cc")).toEqual({ kind: "switch", id: "cc" });
    expect(parsePersonaArgument("cc --headers-only")).toEqual({ kind: "switch", id: "cc", flag: "--headers-only" });
    expect(parsePersonaArgument("cc --with-prompt")).toEqual({ kind: "switch", id: "cc", flag: "--with-prompt" });
  });
  it("fail-closed on garbage", () => {
    expect(parsePersonaArgument("--headers-only")).toEqual({ ok: false, error: expect.stringContaining("--headers-only") });
    expect(parsePersonaArgument("cc --wat")).toEqual({ ok: false, error: expect.stringContaining("--wat") });
    expect(parsePersonaArgument("cc dsh")).toEqual({ ok: false, error: expect.any(String) });
  });
  it("layerOverrideFor semantics", () => {
    expect(layerOverrideFor("--headers-only")).toEqual({ headers: true, body: false, prompt: false });
    expect(layerOverrideFor("--with-prompt")).toEqual({ prompt: true });
    expect(layerOverrideFor(undefined)).toBeUndefined();
  });
});

describe("resolvePersonaSwitch / resolveBootstrapPersona", () => {
  it("switch resolves with default layers; flag overrides", () => {
    const r = resolvePersonaSwitch(registry, "cc");
    expect(r.ok && r.resolved.layers).toEqual({ headers: true, body: true, prompt: false }); // 默认层集
    const h = resolvePersonaSwitch(registry, "cc", "--headers-only");
    expect(h.ok && h.resolved.layers).toEqual({ headers: true, body: false, prompt: false });
    const p = resolvePersonaSwitch(registry, "cc", "--with-prompt");
    expect(p.ok && p.resolved.layers.prompt).toBe(true);
  });
  it("unknown id fail-closed with the registry's known ids in the error", () => {
    const r = resolvePersonaSwitch(registry, "nope");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("cc");
  });
  it("bootstrap: absent config → null; present → resolved; bad id → error", () => {
    expect(resolveBootstrapPersona(registry, {})).toEqual({ ok: true, resolved: null });
    const ok = resolveBootstrapPersona(registry, { persona: { id: "dsh" } });
    expect(ok.ok && ok.resolved?.definition.id).toBe("dsh");
    const bad = resolveBootstrapPersona(registry, { persona: { id: "zzz" } });
    expect(bad.ok).toBe(false);
  });
});

describe("personaSwitchBreaksCache", () => {
  const base = resolvePersonaSwitch(registry, "cc")!;
  const prompted = resolvePersonaSwitch(registry, "cc", "--with-prompt")!;
  it("prompt on either side breaks; headers/body never do", () => {
    expect(personaSwitchBreaksCache(null, base.resolved!)).toBe(false);
    expect(personaSwitchBreaksCache(base.resolved!, null)).toBe(false);
    expect(personaSwitchBreaksCache(null, prompted.resolved!)).toBe(true);
    expect(personaSwitchBreaksCache(prompted.resolved!, base.resolved!)).toBe(true);
  });
});

describe("recordPersonaChange + formatPersonaList", () => {
  it("appends a persona_change generic entry with cold receipt data", async () => {
    const ws = await mkdtemp(join(tmpdir(), "persona-rec-"));
    try {
      await recordPersonaChange({
        workspaceRoot: ws, sessionId: "s1",
        to: { id: "cc", layers: { headers: true, body: false, prompt: true } },
        from: { id: null },
        coldTurnExpected: true, now: new Date("2026-08-23T01:02:03.000Z"),
      });
      const store = createJsonlSessionStore(join(ws, ".wudao", "sessions"));
      const entries = await store.loadSessionEntries("s1");
      const e = entries[entries.length - 1] as { type: string; data: any };
      expect(e.type).toBe("persona_change");
      expect(e.data).toMatchObject({ id: "cc", layers: ["headers", "prompt"], coldTurnExpected: true });
      expect(e.data.attribution).toBe("persona:cc:headers+prompt");
      expect(e.data.at).toBe("2026-08-23T01:02:03.000Z");
    } finally { await rm(ws, { recursive: true, force: true }); }
  });
  it("off entry carries id null and a stable attribution", async () => {
    const ws = await mkdtemp(join(tmpdir(), "persona-off-"));
    try {
      await recordPersonaChange({
        workspaceRoot: ws, sessionId: "s2", to: { id: null, layers: { headers: false, body: false, prompt: false } },
        coldTurnExpected: false, now: new Date("2026-08-23T01:02:03.000Z"),
      });
      const store = createJsonlSessionStore(join(ws, ".wudao", "sessions"));
      const entries = await store.loadSessionEntries("s2");
      const e = entries[entries.length - 1] as { type: string; data: any };
      expect(e.type).toBe("persona_change");
      expect(e.data.id).toBeNull();
      expect(e.data.attribution).toBe("persona:off:off");
    } finally { await rm(ws, { recursive: true, force: true }); }
  });
  it("formatPersonaList marks the current persona and shows layers/source/confidence", () => {
    const out = formatPersonaList(registry, "cc");
    expect(out).toContain("cc");
    expect(out).toContain("← current");
    expect(out).toContain("dsh");
    expect(out).toContain("byte-verified");
    expect(out.split("← current").length - 1).toBe(1); // 有且只有一个 current 标记
  });
  it("PERSONA_SWITCH_CACHE_NOTE names the cold turn", () => {
    expect(PERSONA_SWITCH_CACHE_NOTE).toContain("cold");
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && pnpm vitest run tests/persona-commands.test.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现**

```ts
// packages/cli/src/commands/persona.ts — /persona 的纯函数层（spec §6）。
// 设计对位：/model 的 commands/model.ts（解析→校验→应用→记录）——REPL 处
// 理器只做薄壳。persona 切换是 PersonaRuntime.current 的字段替换（次轮生
// 效、无 client 重建——/model 先例，非 /provider 先例）。
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { GenericSessionEntry } from "@wudao-org/core";
import { lookupPersona, resolvePersona } from "@wudao-org/providers";
import type { LayerFlags, PersonaRegistry, ResolvedPersona } from "@wudao-org/providers";

export type PersonaArgument =
  | { kind: "list" }
  | { kind: "off" }
  | { kind: "switch"; id: string; flag?: "--headers-only" | "--with-prompt" }
  | { ok: false; error: string };

const FLAGS = ["--headers-only", "--with-prompt"] as const;

export function parsePersonaArgument(rest: string): PersonaArgument {
  const tokens = rest.trim().split(/\s+/).filter((t) => t !== "");
  if (tokens.length === 0) return { kind: "list" };
  if (tokens[0] === "--off" || tokens[0] === "off") {
    return tokens.length === 1 ? { kind: "off" } : { ok: false, error: `/persona --off takes no arguments (got: ${tokens.slice(1).join(" ")})` };
  }
  if (tokens[0].startsWith("--")) {
    return { ok: false, error: `unknown flag ${tokens[0]} — /persona [<id> ${FLAGS.join("|")}] | --off` };
  }
  const [id, maybeFlag, ...extra] = tokens;
  if (maybeFlag !== undefined && !(FLAGS as readonly string[]).includes(maybeFlag)) {
    return { ok: false, error: `unknown flag ${maybeFlag} — /persona [<id> ${FLAGS.join("|")}] | --off` };
  }
  if (extra.length > 0) return { ok: false, error: `/persona takes one id and at most one flag (got: ${rest})` };
  return { kind: "switch", id, ...(maybeFlag !== undefined ? { flag: maybeFlag as "--headers-only" | "--with-prompt" } : {}) };
}

export function layerOverrideFor(flag: "--headers-only" | "--with-prompt" | undefined): Partial<LayerFlags> | undefined {
  if (flag === "--headers-only") return { headers: true, body: false, prompt: false };
  if (flag === "--with-prompt") return { prompt: true };
  return undefined;
}

export function resolvePersonaSwitch(
  registry: PersonaRegistry, id: string, flag?: "--headers-only" | "--with-prompt",
): { ok: true; resolved: ResolvedPersona } | { ok: false; error: string } {
  const def = lookupPersona(registry, id);
  if (def === undefined) {
    const known = registry.personas.map((e) => e.id).join(", ");
    return { ok: false, error: `unknown persona "${id}" — known: ${known === "" ? "(none)" : known}` };
  }
  return { ok: true, resolved: resolvePersona(def, layerOverrideFor(flag)) };
}

export function resolveBootstrapPersona(
  registry: PersonaRegistry,
  config: { readonly persona?: { readonly id: string; readonly layers?: Partial<LayerFlags> } },
): { ok: true; resolved: ResolvedPersona | null } | { ok: false; error: string } {
  if (config.persona === undefined) return { ok: true, resolved: null };
  const def = lookupPersona(registry, config.persona.id);
  if (def === undefined) {
    return { ok: false, error: `WUDAO_PERSONA/config persona "${config.persona.id}" is not in the registry — starting bare (fix the id or the persona file)` };
  }
  return { ok: true, resolved: resolvePersona(def, config.persona.layers) };
}

/** M24 纪律对齐（spec §4 层3）：任一侧 prompt 层生效，system 前缀就变了。 */
export function personaSwitchBreaksCache(oldP: ResolvedPersona | null, newP: ResolvedPersona | null): boolean {
  return (oldP?.layers.prompt ?? false) || (newP?.layers.prompt ?? false);
}

export const PERSONA_SWITCH_CACHE_NOTE =
  "⚠️ the prompt layer changes the system prefix — the next request is fully cold (persona cache break, attributed in the session record)";

const layersList = (l: LayerFlags): string[] =>
  (["headers", "body", "prompt"] as const).filter((k) => l[k]);

export async function recordPersonaChange(args: {
  readonly workspaceRoot: string;
  readonly sessionId: string;
  readonly to: { readonly id: string | null; readonly layers: LayerFlags };
  readonly from?: { readonly id: string | null };
  readonly coldTurnExpected: boolean;
  readonly now?: Date;
}): Promise<void> {
  const store = createJsonlSessionStore(join(args.workspaceRoot, ".wudao", "sessions"));
  const on = layersList(args.to.layers);
  const entry: GenericSessionEntry = {
    type: "persona_change",
    data: {
      id: args.to.id,
      layers: on,
      coldTurnExpected: args.coldTurnExpected,
      attribution: `persona:${args.to.id ?? "off"}:${on.length > 0 ? on.join("+") : "off"}`,
      ...(args.from !== undefined ? { from: args.from.id } : {}),
      at: (args.now ?? new Date()).toISOString(),
    },
  };
  await store.appendEntry(args.sessionId, entry);
}

export function formatPersonaList(registry: PersonaRegistry, currentId: string | null): string {
  const rows = registry.personas.map((e) => {
    const mark = e.id === currentId ? " ← current" : "";
    const conf = e.confidence !== undefined ? `, ${e.confidence}` : "";
    return `  ${e.id.padEnd(10)} ${e.displayName.padEnd(22)} ${e.source.kind}${conf} [${e.source.pinnedVersion}]${mark}`;
  });
  const head = `personas (${registry.personas.length}; layers: headers/body/prompt; /persona <id> [--headers-only|--with-prompt] | --off)`;
  return rows.length === 0 ? `${head}\n  (none — add <workspace>/.wudao/personas/*.json or ~/.wudao/personas/*.json)` : `${head}\n${rows.join("\n")}`;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd packages/cli && pnpm vitest run tests/persona-commands.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/cli/src/commands/persona.ts packages/cli/tests/persona-commands.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): cli pure-logic layer — /persona parsing, switch resolution, cold-cache break predicate, persona_change session entry"
```

---

### Task 13: REPL 接线（构造链 + /persona 处理器 + /provider 重建保 persona）

**Files:**
- Modify: `packages/cli/src/slash-commands.ts`（BUILTIN_COMMANDS 数组，:39-90 区域，`provider` 条目后）
- Modify: `packages/cli/src/repl.ts`（ReplCommand 联合 :116 区域；parseReplCommand :234 区域；模型构造 :552-566；/provider 重建 :1683-1688；处理器插在 /model 分支前）
- Test: `packages/cli/tests/persona-repl.test.ts`

**Interfaces:**
- Consumes: Task 12 全部出口；Task 11 的 `@wudao-org/providers` 出口（`loadPersonaRegistry`/`createPersonaRuntime`/`withPersona`）；`resolveGlobalHome`（`packages/cli/src/settings-layer.ts`，`WUDAO_GLOBAL_HOME ?? ~/.wudao`）。
- Produces: 可用的 `/persona` REPL 命令；构造链 `createCacheTrackingModel(withPersona(provider, runtime), …)`（**withPersona 在 tracker 之内**——tracker 观察到的是我们未变换的规范 ModelInput，前缀断言的稳定视图；wire 上的断裂由 session 记录归因）。

- [ ] **Step 1: 写失败测试**

```ts
// packages/cli/tests/persona-repl.test.ts
import { describe, it, expect } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PersonaDefinition, PersonaRegistry } from "@wudao-org/providers";
import { parseReplCommand } from "../src/repl.js";
import { listSlashCommands } from "../src/slash-commands.js";
import {
  resolveBootstrapPersona, resolvePersonaSwitch, personaSwitchBreaksCache, recordPersonaChange,
} from "../src/commands/persona.js";

const def: PersonaDefinition = {
  id: "cc", displayName: "Claude Code",
  source: { kind: "workspace-source", provenance: "t", pinnedVersion: "1" },
  headers: { anthropic: { "user-agent": "claude-cli/2.0.0 (external, cli)" } },
  prompt: { system: { mode: "prefix", text: "You are Claude Code.\n" } },
};
const registry: PersonaRegistry = { personas: [def], errors: [] };

describe("/persona REPL wiring", () => {
  it("parseReplCommand recognizes /persona forms", () => {
    expect(parseReplCommand("/persona")).toEqual({ kind: "persona", rest: "" });
    expect(parseReplCommand("/persona cc --with-prompt")).toEqual({ kind: "persona", rest: "cc --with-prompt" });
    expect(parseReplCommand("/personax")).toEqual({ kind: "noop" }); // 不吃前缀邻居
  });
  it("the builtin command menu lists /persona with args help", () => {
    const row = listSlashCommands({ skills: [], pluginCommands: [], extensionCommands: [] })
      .find((c) => c.name === "persona");
    expect(row).toBeDefined();
    expect(row?.args).toContain("--headers-only");
  });
  it("the switch flow composes: resolve → break predicate → record (integration of Task 12 pieces)", async () => {
    const ws = await mkdtemp(join(tmpdir(), "persona-repl-"));
    try {
      const next = resolvePersonaSwitch(registry, "cc", "--with-prompt");
      expect(next.ok).toBe(true);
      if (!next.ok) return;
      const old = resolveBootstrapPersona(registry, {}).resolved; // null
      const cold = personaSwitchBreaksCache(old, next.resolved);
      expect(cold).toBe(true);
      await recordPersonaChange({
        workspaceRoot: ws, sessionId: "s",
        to: { id: "cc", layers: next.resolved.layers },
        from: { id: null }, coldTurnExpected: cold,
      });
      expect(true).toBe(true); // 到达即组合无异常（条目形状 Task 12 已 pin）
    } finally { await rm(ws, { recursive: true, force: true }); }
  });
});
```

（`parseReplCommand`/`listBuiltinCommands` 若非这两个确切名字，以 repl.ts/slash-commands.ts 现有导出为准调整 import——断言不变。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd packages/cli && pnpm vitest run tests/persona-repl.test.ts`
Expected: FAIL（`kind: "persona"` 不存在 / menu 无 persona 行）。

- [ ] **Step 3: 实现**

**(a) slash-commands.ts**——BUILTIN_COMMANDS 里 `provider` 条目后加：
```ts
  // 2026-08-23 persona 层：客户端指纹角色扮演（次轮生效、无 client 重建）。
  { name: "persona", description: "list personas / switch the client fingerprint (headers/body/prompt layers, next-call effect, persona_change entry)", args: "[<id> [--headers-only|--with-prompt]|--off]", source: "builtin", sources: ["builtin"] },
```

**(b) repl.ts — ReplCommand 联合**（`{ kind: "provider" … }` 后）：
```ts
  // 2026-08-23 persona 层：/persona [<id> [--headers-only|--with-prompt]] | --off。
  | { kind: "persona"; rest: string }
```

**(c) repl.ts — parseReplCommand**（/provider 案例后）：
```ts
  if (trimmed === "/persona" || trimmed.startsWith("/persona ")) {
    return { kind: "persona", rest: trimmed.slice("/persona".length).trim() };
  }
```

**(d) repl.ts — 构造区**（:552-566，`const liveConfig = …` 与 `const model = createCacheTrackingModel(…)` 之间插入；随后把 model 构造换成 buildModel() 形式）：
```ts
  // 2026-08-23 persona 层：注册表三级合并（内置→~/.wudao→工作区），兜底 =
  // config.persona（WUDAO_PERSONA 解析产物）。坏注册表文件/坏兜底 id 都是
  // 启动警告 + 裸客户端，不崩 REPL；运行期切换走 /persona 的 fail-closed。
  const personaRegistryLoaded = await loadPersonaRegistry({
    globalDir: join(resolveGlobalHome(), "personas"),
    workspaceDir: join(opts.workspaceRoot, ".wudao", "personas"),
  });
  for (const e of personaRegistryLoaded.errors) stdout.write(`⚠️ persona file skipped: ${e}\n`);
  const personaRegistry = personaRegistryLoaded;
  const personaBootstrap = resolveBootstrapPersona(personaRegistry, liveConfig);
  if (!personaBootstrap.ok) stdout.write(`⚠️ ${personaBootstrap.error}\n`);
  const personaRuntime = createPersonaRuntime(personaBootstrap.ok ? personaBootstrap.resolved : null);
  // withPersona 在 cache tracker 之内：tracker 的前缀断言看我们的规范输入
  // （稳定视图）；persona 造成的 wire 断裂由 session 记录归因（spec §4 层3）。
  const buildModel = (cold?: string) =>
    createCacheTrackingModel(
      withPersona(createOpenAICompatibleProvider(liveConfig, { keyPool, attachments, personaRuntime }), personaRuntime),
      {
        onBreak: (warning) => stdout.write(`${warning}\n`),
        onUsage: (u) => costRegistry.record({ model: liveConfig.model, provider: liveConfig.provider, usage: u }),
        ...(cold !== undefined ? { coldFirstTurnAttribution: cold } : {}),
      },
    );
  const model = buildModel();
```
（import 增加：`loadPersonaRegistry`/`createPersonaRuntime`/`withPersona` 来自 `@wudao-org/providers`，`resolveGlobalHome` 来自 `./settings-layer.js`，Task 12 的处理函数（`parsePersonaArgument`/`resolvePersonaSwitch`/`resolveBootstrapPersona`/`personaSwitchBreaksCache`/`recordPersonaChange`/`formatPersonaList`/`PERSONA_SWITCH_CACHE_NOTE`）来自 `./commands/persona.js`。原 `const model = createCacheTrackingModel(...)` 删除。）

**(e) repl.ts — /provider 重建分支**（:1683-1688 的内联构造替换为）：
```ts
        modelRef.current = buildModel(PROVIDER_SWITCH_COLD_ATTRIBUTION);
```
（persona 随重建保留：personaRuntime 闭包进 buildModel，provider 切换与 persona 是正交两轴——spec §2。）

**(f) repl.ts — /persona 处理器**（`/model` 分支之前插入）：
```ts
      // 2026-08-23 persona 层 — /persona：切换是 PersonaRuntime.current 的字段
      // 替换，次轮模型调用生效（/model 先例）；无 client 重建、无 key 池变动。
      if (cmd.kind === "persona") {
        const arg = parsePersonaArgument(cmd.rest);
        if (!arg.ok) { stdout.write(`${arg.error}\n\n`); continue; }
        if (arg.kind === "list") {
          stdout.write(`${formatPersonaList(personaRegistry, personaRuntime.current?.definition.id ?? null)}\n\n`);
          continue;
        }
        const old = personaRuntime.current;
        if (arg.kind === "off") {
          // --off = 回 provider 兜底（config.persona/WUDAO_PERSONA），不是强制 null。
          const back = resolveBootstrapPersona(personaRegistry, liveConfig);
          if (!back.ok) { stdout.write(`⚠️ ${back.error}\n\n`); continue; }
          personaRuntime.current = back.resolved;
          const cold = personaSwitchBreaksCache(old, back.resolved);
          if ((opts.sessionId ?? "") !== "") {
            try {
              await recordPersonaChange({
                workspaceRoot: opts.workspaceRoot, sessionId: opts.sessionId as string,
                to: { id: back.resolved?.definition.id ?? null, layers: back.resolved?.layers ?? { headers: false, body: false, prompt: false } },
                ...(old !== null ? { from: { id: old.definition.id } } : {}),
                coldTurnExpected: cold,
              });
            } catch (err) { stdout.write(`⚠️ persona switch entry not recorded: ${err instanceof Error ? err.message : String(err)}\n`); }
          }
          stdout.write(`persona → ${back.resolved?.definition.id ?? "off (bare client)"} — the next request carries it${cold ? `\n${PERSONA_SWITCH_CACHE_NOTE}` : ""}\n\n`);
          continue;
        }
        const v = resolvePersonaSwitch(personaRegistry, arg.id, arg.flag);
        if (!v.ok) { stdout.write(`${v.error}\n\n`); continue; } // fail-closed：runtime.current 未动
        personaRuntime.current = v.resolved;
        const cold = personaSwitchBreaksCache(old, v.resolved);
        if ((opts.sessionId ?? "") !== "") {
          try {
            await recordPersonaChange({
              workspaceRoot: opts.workspaceRoot, sessionId: opts.sessionId as string,
              to: { id: v.resolved.definition.id, layers: v.resolved.layers },
              ...(old !== null ? { from: { id: old.definition.id } } : {}),
              coldTurnExpected: cold,
            });
          } catch (err) { stdout.write(`⚠️ persona switch entry not recorded: ${err instanceof Error ? err.message : String(err)}\n\n`); }
        }
        const on = (["headers", "body", "prompt"] as const).filter((k) => v.resolved.layers[k]).join("+");
        stdout.write(`persona → ${v.resolved.definition.id} [${on}] — the next request carries it${cold ? `\n${PERSONA_SWITCH_CACHE_NOTE}` : ""}\n\n`);
        continue;
      }
```

- [ ] **Step 4: 跑测试确认通过 + cli 回归（含 m63 provider-switch——它 pin 了重建路径）**

Run: `cd packages/cli && pnpm vitest run tests/persona-repl.test.ts tests/persona-commands.test.ts tests/m63-provider-switch.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/cli/src/slash-commands.ts packages/cli/src/repl.ts packages/cli/tests/persona-repl.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): REPL wiring — /persona command, runtime construction with withPersona inside cache tracking, provider rebuild keeps persona"
```

---

### Task 14: evals det-55（persona 行为 pin——wire 字节对照，机制自包含）

**Files:**
- Create: `packages/evals/src/suites/det-55-persona.ts`
- Modify: `packages/evals/src/suites/deterministic.ts`（import + `deterministicSuites` 数组，:7564）
- Modify: `packages/evals/tests/suites.test.ts`（:14 pin `54` → `55`，行尾注释追加 `+ det-55-persona`）
- Test: 既有 `packages/evals/tests/suites.test.ts` 即验收（数量 pin）；suite 本体跑在 eval runner 里。

**Interfaces:**
- Consumes: `EvalDefinition`（`src/runner.ts:20-32`：`name`/`kind`/`setup(tmplDir)`/`run(ctx)`/`assertions(evidence)`）；`@wudao-org/providers` 的 `createOpenAICompatibleProvider`/`createPersonaRuntime`/`resolvePersona`/`withPersona`。
- Produces: `det55Eval: EvalDefinition<PersonaEvalCtx, PersonaEvalEvidence>`（注册名 `det-55-persona`）。
- **数据自包含**：eval 内联一个测试 persona（不依赖 doc 90 的调研数据）——pin 的是**机制**（分层、字节纪律、双向映射），不是指纹值。

- [ ] **Step 1: 写 suite（先写全，跑通即验收——evals 的 TDD 形态是断言随 suite 一起落地）**

```ts
// packages/evals/src/suites/det-55-persona.ts — persona 层行为 pin（spec §9.7）。
// 机制自包含：内联测试 persona，pin 三件事——① 头层单独开 = wire body 字节
// 不变、头精确差异；② prompt 层开 = system 前缀变 + 工具名出向映射 + 响应
// 入向逆映射；③ persona 全开的确定性序列化（同输入两次字节一致）。
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelInput } from "@wudao-org/core";
import { createOpenAICompatibleProvider, createPersonaRuntime, resolvePersona, withPersona } from "@wudao-org/providers";
import type { PersonaDefinition } from "@wudao-org/providers";
import type { EvalDefinition } from "../runner.js";

interface Wire { readonly url: string; readonly headers: Record<string, string>; readonly body: string }

const CFG = { apiKey: "sk-eval", baseURL: "https://eval.invalid/v1", model: "eval-model" } as const;

const testPersona: PersonaDefinition = {
  id: "eval-persona", displayName: "Eval Persona",
  source: { kind: "workspace-source", provenance: "det-55 inline", pinnedVersion: "1" },
  headers: { "openai-chat": { "x-eval-client": "eval-persona/1", "x-session": "{{sessionId}}" } },
  prompt: { system: { mode: "prefix", text: "You are EvalClient.\n" }, toolNameMap: { read_file: "Read" } },
};

const INPUT: ModelInput = {
  systemPrompt: "base",
  messages: [{ role: "user", content: "go" }],
  tools: [{ name: "read_file", description: "d", parameters: { type: "object", properties: {} } }],
};

function replyWith(content: string, toolName?: string): unknown {
  return {
    choices: [{ message: { role: "assistant", content, ...(toolName !== undefined ? { tool_calls: [{ id: "c1", type: "function", function: { name: toolName, arguments: "{}" } }] } : {}) }, finish_reason: "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 2 },
  };
}

function wireFetch(payload: unknown, sink: Wire[]): typeof fetch {
  return (async (url: any, init: any) => {
    sink.push({ url, headers: init.headers as Record<string, string>, body: init.body as string });
    return { ok: true, status: 200, json: async () => payload } as Response;
  }) as typeof fetch;
}

async function oneCall(layers: Partial<{ headers: boolean; body: boolean; prompt: boolean }>, reply: unknown, opts: { sessionId?: string } = {}): Promise<{ wire: Wire; toolCallName?: string }> {
  const sink: Wire[] = [];
  const rt = createPersonaRuntime(resolvePersona(testPersona, layers), { sessionId: opts.sessionId ?? "s-eval" });
  const model = withPersona(createOpenAICompatibleProvider(CFG as any, { fetch: wireFetch(reply, sink) }), rt);
  const msg = await model.generate(INPUT);
  return { wire: sink[0], toolCallName: msg.toolCalls?.[0]?.name };
}

export interface PersonaEvalCtx { readonly workspaceRoot: string }
export interface PersonaEvalEvidence {
  readonly baseline: Wire;
  readonly headersOnly: Wire;
  readonly promptOn: Wire;
  readonly promptOnSecond: Wire;
  readonly reversedName?: string;
  readonly originalInput: ModelInput;
}

const det55Eval: EvalDefinition<PersonaEvalCtx, PersonaEvalEvidence> = {
  name: "det-55-persona",
  kind: "det",
  async setup() {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "det55-persona-"));
    return { workspaceRoot };
  },
  async run(ctx) {
    const baseline = await oneCall(undefined, replyWith("hi"));
    const headersOnly = await oneCall({ headers: true, body: false, prompt: false }, replyWith("hi"));
    const promptOn = await oneCall({ headers: true, body: false, prompt: true }, replyWith("hi", "Read"));
    const promptOnSecond = await oneCall({ headers: true, body: false, prompt: true }, replyWith("hi", "Read"));
    const originalInput: ModelInput = { ...INPUT, tools: [...INPUT.tools], messages: [...INPUT.messages] };
    return { baseline: baseline.wire, headersOnly: headersOnly.wire, promptOn: promptOn.wire, promptOnSecond: promptOnSecond.wire, reversedName: promptOn.toolCallName, originalInput };
  },
  assertions(e) {
    const errs: string[] = [];
    // ① 头层单独开：body 字节与基线完全一致（零 body 接触）
    if (e.headersOnly.body !== e.baseline.body) errs.push("headers-only persona changed the wire body bytes — the body layer must be a no-op when off");
    // 头差异精确 = persona 键集；authorization 恒不被触碰
    const baseH = new Map(Object.entries(e.baseline.headers));
    const perH = new Map(Object.entries(e.headersOnly.headers));
    for (const [k, v] of perH) {
      if (baseH.get(k) === v) continue;
      if (k === "x-eval-client" && v === "eval-persona/1") continue;
      if (k === "x-session" && v === "s-eval") continue;
      errs.push(`unexpected header delta: ${k}`);
    }
    if (perH.get("authorization") !== baseH.get("authorization")) errs.push("authorization was persona-touched — the key pool header is never persona-controlled");
    // ② prompt 层：system 前缀 + 工具名出向映射 + 响应入向逆映射
    const pj = JSON.parse(e.promptOn.body) as { system?: string; tools?: { name: string }[] };
    if (!(pj.system ?? "").startsWith("You are EvalClient.\nbase")) errs.push("prompt layer did not prefix the system prompt on the wire");
    if (pj.tools?.[0]?.name !== "Read") errs.push(`outbound tool name not mapped (got ${pj.tools?.[0]?.name})`);
    if (e.reversedName !== "read_file") errs.push(`inbound tool_calls name not reverse-mapped (got ${e.reversedName})`);
    // ③ 确定性：同输入同 persona 两次 → wire 字节一致（含头层模板解析）
    if (e.promptOnSecond.body !== e.promptOn.body) errs.push("persona-on serialization is not byte-deterministic across identical runs");
    if (e.promptOnSecond.headers["x-session"] !== e.promptOn.headers["x-session"]) errs.push("header template resolution is not deterministic");
    // ④ 我们的规范 ModelInput 不被改写（模型可见 ≠ 运行时已知）
    if (e.originalInput.systemPrompt !== "base" || e.originalInput.tools[0].name !== "read_file") errs.push("canonical ModelInput was mutated by the persona layer");
    return errs;
  },
};

export { det55Eval };
```

- [ ] **Step 2: 注册 + 更新 pin**

`deterministic.ts`（import 区 + 数组尾部）：
```ts
// 2026-08-23 persona 层（det-55 — 分层 wire 字节纪律 + 双向工具名映射）。
import { det55Eval } from "./det-55-persona.js";
```
数组 `deterministicSuites`（:7564 起）末尾（`det54Eval` 之后）追加一行 `det55Eval,`。

`suites.test.ts:14`：
```ts
    expect(results.length).toBe(55); // …既有注释保持…  + det-55-persona (2026-08-23 persona 层)
```
（把 `toBe(54)` 改 `toBe(55)`，并在行尾注释串里追加 `+ det-55-persona (persona layer wire-byte pin)`。）

- [ ] **Step 3: 跑 eval + pin 测试**

Run: `cd packages/evals && pnpm build && pnpm eval && pnpm vitest run tests/suites.test.ts`
Expected: 全绿；报告里 `det-55-persona` pass，0 assertions。
（教训条款：新 worktree 里跑 evals 前必须全链 build——`pnpm -r build`。）

- [ ] **Step 4: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add packages/evals/src/suites/det-55-persona.ts packages/evals/src/suites/deterministic.ts packages/evals/tests/suites.test.ts
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "feat(persona): evals det-55 — layered wire-byte discipline, bidirectional tool-name mapping, deterministic serialization pin"
```

---

### Task 15: README + 合法性注记 + 终门

**Files:**
- Modify: `README.md`（根；先 `grep -n "/provider" README.md` 定位命令表/章节，同风格追加）
- Modify: `packages/providers/README.md`（若存在 persona 相关文档位；不存在则只改根 README）

**Interfaces:** 无代码。产出的用户面文档 = spec §6/§7 的对外表述。

- [ ] **Step 1: README 命令面 + persona 章节**

命令表（与 `/provider` 行同格式）加：
```markdown
| `/persona` | list personas / switch the client fingerprint (`[<id> [--headers-only\|--with-prompt]\|--off]`, next-call effect) |
```
新增小节（放在 provider 相关章节之后）：
```markdown
## Persona（客户端角色扮演）

`/persona` 让 wudao-harness 在 wire 上"变成"另一种 harness 客户端（claude-code、codex、cursor、opencode、deepseek-harness，或你自己的 JSON）。三层独立开关：

- **headers** —— 注入该客户端的请求头指纹（如 codex 的 `originator`/`session_id`、claude-cli 的 `user-agent`）。
- **body** —— 声明式请求体风格叠加（采样/reasoning 参数等，白名单键）。
- **prompt** —— 系统提示词前缀/快照 + 工具显示名映射（`read_file→Read`）。默认关；开/切/关都会断前缀缓存（会话记录带 cold 收据）。

- 兜底：`WUDAO_PERSONA=<id>` 或 `<id>:headers,body,prompt`（子集，坏值报错不静默）。
- 自定义：`~/.wudao/personas/*.json` 与 `<workspace>/.wudao/personas/*.json`（工作区覆盖同名；schema 严格校验，未知键加载即错）。
- 指纹出处与钉定版本：`docs/research/90-persona-fingerprints.md`。

> **合法性注记**：发什么头是客户端自由，但对官方端点伪装他家客户端**可能违反其服务条款**。本功能面向你自有 key 的兼容性、测试与研究，风险自担；本项目不做也不做任何规避服务商检测的设计（不伪装来源 IP、不做证书指纹欺骗）。
```

- [ ] **Step 2: 全仓终门（串行）**

Run:
```bash
cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && pnpm -r --workspace-concurrency=1 build > /tmp/persona-gate-build.log 2>&1; echo BUILD_EXIT=$?
pnpm -r --workspace-concurrency=1 test > /tmp/persona-gate-test.log 2>&1; echo TEST_EXIT=$?
cd packages/evals && pnpm build > /tmp/persona-gate-evals-build.log 2>&1 && pnpm eval > /tmp/persona-gate-evals.log 2>&1; echo EVALS_EXIT=$?
```
Expected: `BUILD_EXIT=0` `TEST_EXIT=0` `EVALS_EXIT=0`（evals 55 suites）。
（教训条款：终门必 `> log; echo EXIT:$?`，不接 `| tail`；evals 与 cli 不并行。）

- [ ] **Step 3: 提交**

```bash
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness add README.md packages/providers/README.md
git -C /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness commit -m "docs(persona): /persona user face + legality note (spec §7) + research-doc pointer"
```

---

## 完成定义（全任务后）

1. `pnpm -r --workspace-concurrency=1 build && pnpm -r --workspace-concurrency=1 test` 全绿（串行门，零抖动为准——已知 m63/agent-root 偶发时序抖按单跑裁定协议处理）。
2. evals 55 suites 全绿（`det-55-persona` 在列）。
3. spec §9 的 8 条验收各自有对应测试文件（对照表：§9.1→Task 2/4；§9.2→Task 6/7/8/9；§9.3→Task 1/5/6；§9.4→Task 5/10/12；§9.5→Task 12/13；§9.6→Task 7/8/9；§9.7→Task 14；§9.8→Task 15 终门）。
4. core 包 diff = **零文件**（Core≠Provider 构成性约束的机械验证：`git diff --stat <base>..HEAD -- packages/core` 为空）。
5. `docs/research/90-persona-fingerprints.md` 存在且五家各带逐条出处与钉定版本。

