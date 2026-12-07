# wudao-harness M0+M1 — Scaffold & Agent Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up the wudao-harness monorepo (M0) and implement the core agent loop with a deterministic-model smoke test that reads a file and answers (M1).

**Architecture:** pnpm-workspace monorepo. `packages/core` (the harness runtime, zero runtime deps, provider-agnostic) + `packages/cli` (hello stub for now). The loop is an async generator carrying a mutable `State` with typed `transition` reasons per iteration (non-recursive `while(true)`); loop-exit signal = "an assistant message with no `tool_use` blocks." Core depends only on a `ModelClient` port + a minimal `Tool` interface; a scripted deterministic model drives the acceptance test.

**Tech Stack:** TypeScript 5.6+ (strict, ESM, `NodeNext`), Node 24, pnpm 11 workspaces, vitest 2+. Relative imports use explicit `.js` extensions (NodeNext convention; vitest resolves to `.ts`).

## Global Constraints

- Language: TypeScript, `"type": "module"`, `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`.
- Relative imports MUST use explicit `.js` extensions (e.g. `import { x } from "./types.js"`).
- `packages/core` has **zero runtime dependencies** (only devDependencies: `typescript`, `vitest`).
- `packages/core` MUST NOT import any concrete LLM provider — only the `ModelClient` port defined in core.
- Every task ends green (`pnpm --filter @wudao-org/core test` passes) and with a commit.
- All code, comments, and identifiers in English; commit messages follow Conventional Commits (`feat:`/`chore:`/`test:`/`refactor:`).
- Work happens in `wudao-harness/` (the git repo). Do not touch any sibling reference project.

**Design source of truth:** `/Users/qinyujie/xdev/github/wudao-harness-project/CLAUDE.md` (§3 Design DNA, §5 Roadmap M0/M1).

---

## File Structure

What each file owns (decomposition locked here):

```
wudao-harness/
├── package.json                 root workspace manifest (private, scripts)
├── pnpm-workspace.yaml          declares packages/*
├── pnpm-lock.yaml               (generated)
├── tsconfig.base.json           shared strict TS config
├── .npmrc                       save-exact=true (supply-chain hygiene)
├── .gitignore
└── packages/
    ├── core/
    │   ├── package.json         @wudao-org/core — ESM, zero runtime deps
    │   ├── tsconfig.json        extends base; composite
    │   ├── vitest.config.ts
    │   ├── src/
    │   │   ├── index.ts         public barrel (re-exports public API)
    │   │   ├── types.ts         AgentMessage union, ToolCall, ToolResult, Transition/Terminal/Continue
    │   │   ├── tool.ts          Tool interface, ToolParameterSchema, ModelToolDefinition, TOOL_DEFAULTS, buildTool, validateToolArguments, toModelToolDefinition
    │   │   ├── state.ts         AgentState, AgentStatus
    │   │   ├── model-client.ts  ModelClient port, ModelInput
    │   │   ├── loop.ts          runAgentLoop (async generator), executeToolCall
    │   │   └── tools/
    │   │       └── read-file.ts createReadFileTool (builtin, for the smoke test)
    │   └── tests/
    │       ├── tool.test.ts
    │       ├── validate.test.ts
    │       ├── loop.test.ts
    │       └── fixtures/
    │           └── sample.txt
    └── cli/
        ├── package.json         @wudao/cli — bin: wudao
        ├── tsconfig.json        extends base
        └── src/
            └── index.ts         hello stub (prints version + exits)
```

**Why split this way:** each file has one responsibility; `types.ts` holds pure message/transition types (no imports from other core files except none), `tool.ts` imports only `types.ts`, `state.ts` imports `types.ts` + `tool.ts`, `model-client.ts` imports `types.ts` + `tool.ts` (for `ModelToolDefinition`), `loop.ts` imports all four. This ordering has no import cycles.

---

## Task 1: Workspace root scaffold

**Files:**
- Create: `wudao-harness/package.json`
- Create: `wudao-harness/pnpm-workspace.yaml`
- Create: `wudao-harness/tsconfig.base.json`
- Create: `wudao-harness/.npmrc`
- Create: `wudao-harness/.gitignore`

**Interfaces:**
- Produces: a workspace root that `pnpm install` recognizes, with shared TS config other packages extend.

- [ ] **Step 1: Create `wudao-harness/package.json`**

```json
{
  "name": "wudao-harness",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "description": "A production-grade agent harness (wudao-harness).",
  "scripts": {
    "build": "pnpm -r --filter './packages/*' run build",
    "test": "pnpm -r --filter './packages/*' run test",
    "check": "pnpm -r --filter './packages/*' exec tsc --noEmit"
  },
  "devDependencies": {
    "typescript": "5.6.3"
  },
  "packageManager": "pnpm@11.21.0",
  "engines": {
    "node": ">=22"
  }
}
```

- [ ] **Step 2: Create `wudao-harness/pnpm-workspace.yaml`**

```yaml
packages:
  - "packages/*"
```

- [ ] **Step 3: Create `wudao-harness/tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "lib": ["ES2022"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noImplicitOverride": true,
    "noFallthroughCasesInSwitch": true,
    "exactOptionalPropertyTypes": false,
    "declaration": true,
    "declarationMap": true,
    "sourceMap": true,
    "outDir": "dist",
    "rootDir": "src",
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": false
  }
}
```

- [ ] **Step 4: Create `wudao-harness/.npmrc`**

```
save-exact=true
```

- [ ] **Step 5: Create `wudao-harness/.gitignore`**

```
node_modules/
dist/
*.tsbuildinfo
coverage/
.env
.env.*
!.env.example
*.log
.superpowers/
```

- [ ] **Step 6: Install and verify**

Run: `cd wudao-harness && pnpm install`
Expected: installs the root `typescript` devDependency; no workspace packages yet (that's fine — they're added next); exits 0.

- [ ] **Step 7: Commit**

```bash
cd wudao-harness
git add package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json .npmrc .gitignore
git commit -m "chore: workspace root scaffold (M0)"
```

---

## Task 2: `packages/core` scaffold + vitest

**Files:**
- Create: `wudao-harness/packages/core/package.json`
- Create: `wudao-harness/packages/core/tsconfig.json`
- Create: `wudao-harness/packages/core/vitest.config.ts`
- Create: `wudao-harness/packages/core/src/index.ts`
- Create: `wudao-harness/packages/core/tests/sanity.test.ts`

**Interfaces:**
- Produces: `@wudao-org/core` package that builds with `tsc` and runs vitest; `src/index.ts` is the (currently near-empty) public barrel.

- [ ] **Step 1: Create `packages/core/package.json`**

```json
{
  "name": "@wudao-org/core",
  "version": "0.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": {
    ".": {
    "types": "./dist/index.d.ts",
    "import": "./dist/index.js"
    }
  },
  "files": ["dist"],
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "devDependencies": {
    "typescript": "5.6.3",
    "vitest": "2.1.8"
  }
}
```

- [ ] **Step 2: Create `packages/core/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "tsBuildInfoFile": "dist/.tsbuildinfo"
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create `packages/core/vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
  },
});
```

- [ ] **Step 4: Create `packages/core/src/index.ts`**

```ts
// @wudao-org/core — agent harness runtime.
// Public API is re-exported here as subsystems land (M1+).
export const PACKAGE_NAME = "@wudao-org/core";
```

- [ ] **Step 5: Write the failing sanity test `tests/sanity.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { PACKAGE_NAME } from "../src/index.js";

describe("sanity", () => {
  it("exposes the package name", () => {
    expect(PACKAGE_NAME).toBe("@wudao-org/core");
  });
});
```

- [ ] **Step 6: Install core deps and run the test (verify it passes)**

Run: `cd wudao-harness && pnpm install && pnpm --filter @wudao-org/core test`
Expected: 1 test passes.

- [ ] **Step 7: Verify build emits `dist`**

Run: `pnpm --filter @wudao-org/core build`
Expected: `packages/core/dist/index.js` and `dist/index.d.ts` exist; `tsc` exits 0.

- [ ] **Step 8: Commit**

```bash
cd wudao-harness
git add packages/core pnpm-lock.yaml
git commit -m "chore(core): scaffold @wudao-org/core with vitest (M0)"
```

---

## Task 3: `packages/cli` hello stub

**Files:**
- Create: `wudao-harness/packages/cli/package.json`
- Create: `wudao-harness/packages/cli/tsconfig.json`
- Create: `wudao-harness/packages/cli/src/index.ts`

**Interfaces:**
- Produces: `@wudao/cli` with a `wudao` bin that prints a banner. Proves the second workspace package builds and runs.

- [ ] **Step 1: Create `packages/cli/package.json`**

```json
{
  "name": "@wudao/cli",
  "version": "0.0.0",
  "type": "module",
  "bin": {
    "wudao": "./dist/index.js"
  },
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "start": "node dist/index.js"
  },
  "devDependencies": {
    "typescript": "5.6.3"
  }
}
```

- [ ] **Step 2: Create `packages/cli/tsconfig.json`**

> Note: the shared `tsconfig.base.json` sets `outDir`/`rootDir` as repo-root-relative paths, which break for sub-packages — so each package overrides them relative to its own `tsconfig.json`.

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": {
    "composite": true,
    "tsBuildInfoFile": "dist/.tsbuildinfo",
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create `packages/cli/src/index.ts`**

```ts
#!/usr/bin/env node
// @wudao/cli — entrypoint. Stub for M0; the REPL lands in M10.
const VERSION = "0.0.0";

function main(): void {
  process.stdout.write(`wudao-harness v${VERSION} — scaffold OK\n`);
}

main();
```

- [ ] **Step 4: Install, build, run**

Run: `cd wudao-harness && pnpm install && pnpm --filter @wudao/cli build && pnpm --filter @wudao/cli start`
Expected: prints `wudao-harness v0.0.0 — scaffold OK`.

- [ ] **Step 5: Verify the whole workspace builds and the root scripts work**

Run: `pnpm build && pnpm test`
Expected: both packages build; core tests pass.

- [ ] **Step 6: Commit**

```bash
cd wudao-harness
git add packages/cli pnpm-lock.yaml
git commit -m "chore(cli): scaffold @wudao/cli hello stub (M0)"
```

---

## Task 4: Core message & transition types

**Files:**
- Create: `wudao-harness/packages/core/src/types.ts`
- Create: `wudao-harness/packages/core/tests/types.test.ts`

**Interfaces:**
- Produces (used by every later task — exact names):
  - `ToolCall { id: string; name: string; arguments: Record<string, unknown> }`
  - `ToolResult { content: string; isError?: boolean }`
  - `UserMessage { role: "user"; content: string }`
  - `AssistantMessage { role: "assistant"; content: string; toolCalls?: ToolCall[] }`
  - `ToolResultMessage { role: "tool"; toolCallId: string; name: string; content: string; isError?: boolean }`
  - `AgentMessage = UserMessage | AssistantMessage | ToolResultMessage`
  - `TerminalReason = "completed" | "max_turns" | "aborted"`
  - `Terminal { reason: TerminalReason; finalMessage?: AssistantMessage }`
  - `ContinueReason = "next_turn"`
  - `Continue { reason: ContinueReason }`
  - `Transition = Terminal | Continue`

- [ ] **Step 1: Write the failing test `tests/types.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import type {
  UserMessage, AssistantMessage, ToolResultMessage, AgentMessage,
  Terminal, Continue,
} from "../src/types.js";

describe("message types", () => {
  it("a user message has role user", () => {
    const m: UserMessage = { role: "user", content: "hi" };
    expect(m.role).toBe("user");
  });

  it("an assistant message may carry tool calls", () => {
    const m: AssistantMessage = {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a.txt" } }],
    };
    expect(m.toolCalls?.[0]?.name).toBe("read_file");
  });

  it("a tool result message is correlated by toolCallId", () => {
    const m: ToolResultMessage = {
      role: "tool", toolCallId: "c1", name: "read_file", content: "hello",
    };
    expect(m.toolCallId).toBe("c1");
  });

  it("AgentMessage is the union", () => {
    const msgs: AgentMessage[] = [
      { role: "user", content: "hi" },
      { role: "assistant", content: "done" },
    ];
    expect(msgs).toHaveLength(2);
  });
});

describe("transitions", () => {
  it("Terminal carries completed + final message", () => {
    const t: Terminal = {
      reason: "completed",
      finalMessage: { role: "assistant", content: "ok" },
    };
    expect(t.reason).toBe("completed");
  });

  it("Continue is next_turn", () => {
    const c: Continue = { reason: "next_turn" };
    expect(c.reason).toBe("next_turn");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — `Cannot find module '../src/types.js'`.

- [ ] **Step 3: Implement `src/types.ts`**

```ts
// Core message + transition types for the agent loop.
// These are provider-neutral shapes owned by core (not provider SDK types).

export interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: Record<string, unknown>;
}

export interface ToolResult {
  readonly content: string;
  readonly isError?: boolean;
}

export interface UserMessage {
  readonly role: "user";
  readonly content: string;
}

export interface AssistantMessage {
  readonly role: "assistant";
  readonly content: string;
  readonly toolCalls?: ToolCall[];
}

export interface ToolResultMessage {
  readonly role: "tool";
  readonly toolCallId: string;
  readonly name: string;
  readonly content: string;
  readonly isError?: boolean;
}

export type AgentMessage = UserMessage | AssistantMessage | ToolResultMessage;

// Loop lifecycle: each iteration ends with a typed transition.
export type TerminalReason = "completed" | "max_turns" | "aborted";

export interface Terminal {
  readonly reason: TerminalReason;
  readonly finalMessage?: AssistantMessage;
}

export type ContinueReason = "next_turn";

export interface Continue {
  readonly reason: ContinueReason;
}

export type Transition = Terminal | Continue;
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS (all type + runtime assertions).

- [ ] **Step 5: Verify type-check**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
cd wudao-harness
git add packages/core/src/types.ts packages/core/tests/types.test.ts
git commit -m "feat(core): message and transition types (M1)"
```

---

## Task 5: Tool interface, `buildTool` (fail-closed), and argument validation

**Files:**
- Create: `wudao-harness/packages/core/src/tool.ts`
- Create: `wudao-harness/packages/core/tests/tool.test.ts`
- Create: `wudao-harness/packages/core/tests/validate.test.ts`

**Interfaces:**
- Consumes: `ToolResult` from `./types.js`.
- Produces (exact names later tasks rely on):
  - `ToolParameterSchema { type: "object"; properties: Record<string, ToolParameter>; required?: string[]; additionalProperties?: boolean }`
  - `ToolParameter { type: "string" | "number" | "boolean"; description?: string }`
  - `Tool { name; description; parameters: ToolParameterSchema; execute(args): Promise<ToolResult>; isReadOnly?(args): boolean; isConcurrencySafe?(args): boolean }`
  - `ModelToolDefinition { name; description; parameters: ToolParameterSchema }`
  - `ToolDef` (partial-in shape for `buildTool`)
  - `TOOL_DEFAULTS` (fail-closed defaults)
  - `buildTool(def: ToolDef): Tool`
  - `validateToolArguments(schema, input): { valid: true; args } | { valid: false; error }`
  - `toModelToolDefinition(tool): ModelToolDefinition`

- [ ] **Step 1: Write the failing test `tests/tool.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { buildTool, type Tool } from "../src/tool.js";

describe("buildTool", () => {
  it("fills fail-closed defaults", async () => {
    const tool = buildTool({
      name: "ping",
      description: "ping",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ content: "pong" }),
    });
    expect(tool.name).toBe("ping");
    expect(tool.isReadOnly?.({})).toBe(false);
    expect(tool.isConcurrencySafe?.({})).toBe(false);
    const res = await tool.execute({});
    expect(res.content).toBe("pong");
  });

  it("an explicit isReadOnly overrides the default", () => {
    const tool: Tool = buildTool({
      name: "peek",
      description: "peek",
      parameters: { type: "object", properties: {}, additionalProperties: false },
      execute: async () => ({ content: "ok" }),
      isReadOnly: () => true,
    });
    expect(tool.isReadOnly?.({})).toBe(true);
  });
});
```

- [ ] **Step 2: Write the failing test `tests/validate.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { validateToolArguments } from "../src/tool.js";

const schema = {
  type: "object" as const,
  properties: {
    path: { type: "string" as const, description: "file path" },
    limit: { type: "number" as const },
  },
  required: ["path"],
  additionalProperties: false,
};

describe("validateToolArguments", () => {
  it("accepts valid args with optional omitted", () => {
    const r = validateToolArguments(schema, { path: "a.txt" });
    expect(r.valid).toBe(true);
  });

  it("rejects missing required", () => {
    const r = validateToolArguments(schema, {});
    expect(r.valid).toBe(false);
    if (!r.valid) expect(r.error).toMatch(/path/);
  });

  it("rejects wrong type", () => {
    const r = validateToolArguments(schema, { path: 123 });
    expect(r.valid).toBe(false);
  });

  it("rejects unknown properties when additionalProperties is false", () => {
    const r = validateToolArguments(schema, { path: "a.txt", nope: 1 });
    expect(r.valid).toBe(false);
  });

  it("rejects non-object input", () => {
    const r = validateToolArguments(schema, "not-an-object");
    expect(r.valid).toBe(false);
  });
});
```

- [ ] **Step 3: Run tests to verify they fail**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — `Cannot find module '../src/tool.js'`.

- [ ] **Step 4: Implement `src/tool.ts`**

```ts
import type { ToolResult } from "./types.js";

// Minimal JSON-schema-like parameter shape (string | number | boolean for M1).
export type ToolParameterType = "string" | "number" | "boolean";

export interface ToolParameter {
  readonly type: ToolParameterType;
  readonly description?: string;
}

export interface ToolParameterSchema {
  readonly type: "object";
  readonly properties: Record<string, ToolParameter>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
}

// The wire-format tool definition sent to a model.
export interface ModelToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameterSchema;
}

export interface Tool {
  readonly name: string;
  readonly description: string;
  readonly parameters: ToolParameterSchema;
  execute(args: Record<string, unknown>): Promise<ToolResult>;
  // Risk annotations (M1 subset; expanded in later milestones).
  isReadOnly?(args: Record<string, unknown>): boolean;
  isConcurrencySafe?(args: Record<string, unknown>): boolean;
}

// Partial-in shape; buildTool fills the fail-closed defaults underneath.
export type ToolDef = Pick<Tool, "name" | "description" | "parameters" | "execute"> &
  Partial<Omit<Tool, "name" | "description" | "parameters" | "execute">>;

// Fail-closed: a stubbed tool without explicit overrides never looks safe.
const TOOL_DEFAULTS: Pick<Tool, "isReadOnly" | "isConcurrencySafe"> = {
  isReadOnly: () => false,
  isConcurrencySafe: () => false,
};

export function buildTool(def: ToolDef): Tool {
  return { ...TOOL_DEFAULTS, ...def };
}

export function toModelToolDefinition(tool: Tool): ModelToolDefinition {
  return { name: tool.name, description: tool.description, parameters: tool.parameters };
}

export type ValidationResult =
  | { valid: true; args: Record<string, unknown> }
  | { valid: false; error: string };

export function validateToolArguments(
  schema: ToolParameterSchema,
  input: unknown,
): ValidationResult {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { valid: false, error: "arguments must be a JSON object" };
  }
  const args = input as Record<string, unknown>;

  for (const key of schema.required ?? []) {
    if (!(key in args)) {
      return { valid: false, error: `missing required argument: ${key}` };
    }
  }

  for (const [key, value] of Object.entries(args)) {
    const param = schema.properties[key];
    if (!param) {
      if (schema.additionalProperties === false) {
        return { valid: false, error: `unknown argument: ${key}` };
      }
      continue;
    }
    if (!matchesType(value, param.type)) {
      return { valid: false, error: `argument ${key} must be ${param.type}` };
    }
  }

  return { valid: true, args };
}

function matchesType(value: unknown, type: ToolParameterType): boolean {
  switch (type) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
  }
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS (tool + validate suites green).

- [ ] **Step 6: Verify type-check**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit`
Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
cd wudao-harness
git add packages/core/src/tool.ts packages/core/tests/tool.test.ts packages/core/tests/validate.test.ts
git commit -m "feat(core): Tool interface, fail-closed buildTool, arg validation (M1)"
```

---

## Task 6: `ModelClient` port + scripted deterministic model

**Files:**
- Create: `wudao-harness/packages/core/src/model-client.ts`
- Create: `wudao-harness/packages/core/tests/model-client.test.ts`

**Interfaces:**
- Consumes: `AgentMessage`, `AssistantMessage` from `./types.js`; `ModelToolDefinition` from `./tool.js`.
- Produces (exact names):
  - `ModelInput { systemPrompt: string; messages: readonly AgentMessage[]; tools: readonly ModelToolDefinition[] }`
  - `ModelClient { generate(input: ModelInput): Promise<AssistantMessage> }`
  - `createScriptedModel(responses: AssistantMessage[]): ModelClient & { calls: number }` (test helper)

- [ ] **Step 1: Write the failing test `tests/model-client.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createScriptedModel } from "../src/model-client.js";
import type { AssistantMessage } from "../src/types.js";

describe("createScriptedModel", () => {
  it("returns scripted responses in order", async () => {
    const r1: AssistantMessage = {
      role: "assistant", content: "",
      toolCalls: [{ id: "c1", name: "read_file", arguments: { path: "a" } }],
    };
    const r2: AssistantMessage = { role: "assistant", content: "done" };
    const model = createScriptedModel([r1, r2]);

    const first = await model.generate({ systemPrompt: "s", messages: [], tools: [] });
    const second = await model.generate({ systemPrompt: "s", messages: [], tools: [] });

    expect(first.toolCalls?.[0]?.name).toBe("read_file");
    expect(second.content).toBe("done");
    expect(model.calls).toBe(2);
  });

  it("throws when the script runs out", async () => {
    const model = createScriptedModel([{ role: "assistant", content: "only" }]);
    await model.generate({ systemPrompt: "s", messages: [], tools: [] });
    await expect(
      model.generate({ systemPrompt: "s", messages: [], tools: [] }),
    ).rejects.toThrow(/scripted responses exhausted/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — `Cannot find module '../src/model-client.js'`.

- [ ] **Step 3: Implement `src/model-client.ts`**

```ts
import type { AgentMessage, AssistantMessage } from "./types.js";
import type { ModelToolDefinition } from "./tool.js";

// What core sends to a model for one generation call.
export interface ModelInput {
  readonly systemPrompt: string;
  readonly messages: readonly AgentMessage[];
  readonly tools: readonly ModelToolDefinition[];
}

// The provider port owned by core. Adapters (OpenAI-compatible, Wudao, DeepSeek, ...)
// implement this at the HTTP boundary. Core never imports a concrete provider.
export interface ModelClient {
  generate(input: ModelInput): Promise<AssistantMessage>;
}

// Deterministic, script-driven model for tests/demos (no network, no API key).
// Returns responses[i] on the i-th generate() call.
export function createScriptedModel(
  responses: readonly AssistantMessage[],
): ModelClient & { calls: number } {
  let calls = 0;
  return {
    get calls() {
      return calls;
    },
    async generate(_input: ModelInput): Promise<AssistantMessage> {
      const response = responses[calls];
      if (!response) {
        throw new Error("scripted responses exhausted");
      }
      calls += 1;
      return response;
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS.

- [ ] **Step 5: Verify type-check**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
cd wudao-harness
git add packages/core/src/model-client.ts packages/core/tests/model-client.test.ts
git commit -m "feat(core): ModelClient port + scripted deterministic model (M1)"
```

---

## Task 7: `read_file` builtin tool

**Files:**
- Create: `wudao-harness/packages/core/src/tools/read-file.ts`
- Create: `wudao-harness/packages/core/tests/fixtures/sample.txt`
- Create: `wudao-harness/packages/core/tests/read-file.test.ts`

**Interfaces:**
- Consumes: `buildTool` from `../tool.js`.
- Produces: `createReadFileTool(): Tool` (name `"read_file"`, parameters `{ path: string }`).

- [ ] **Step 1: Create fixture `tests/fixtures/sample.txt`**

```
the quick brown fox
```

- [ ] **Step 2: Write the failing test `tests/read-file.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createReadFileTool } from "../src/tools/read-file.js";

const here = dirname(fileURLToPath(import.meta.url));

describe("read_file tool", () => {
  it("reads a file as utf-8 text", async () => {
    const tool = createReadFileTool();
    const path = join(here, "fixtures", "sample.txt");
    const res = await tool.execute({ path });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("the quick brown fox");
  });

  it("returns an error result for a missing file (does not throw)", async () => {
    const tool = createReadFileTool();
    const res = await tool.execute({ path: join(here, "fixtures", "does-not-exist.txt") });
    expect(res.isError).toBe(true);
  });

  it("is a read-only tool", () => {
    const tool = createReadFileTool();
    expect(tool.isReadOnly?.({ path: "x" })).toBe(true);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — `Cannot find module '../src/tools/read-file.js'`.

- [ ] **Step 4: Implement `src/tools/read-file.ts`**

```ts
import { readFile } from "node:fs/promises";
import { buildTool } from "../tool.js";

// Minimal read_file builtin. Workspace-bounding/path-escape guards land in M2;
// M1 keeps it a thin fs wrapper so the loop smoke test can read a fixture.
export function createReadFileTool() {
  return buildTool({
    name: "read_file",
    description: "Read the complete contents of a file as UTF-8 text.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute or relative file path to read." },
      },
      required: ["path"],
      additionalProperties: false,
    },
    isReadOnly: () => true,
    async execute({ path }) {
      try {
        const content = await readFile(path, "utf8");
        return { content };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { content: `read_file failed: ${message}`, isError: true };
      }
    },
  });
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS.

- [ ] **Step 6: Verify type-check**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit`
Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
cd wudao-harness
git add packages/core/src/tools/read-file.ts packages/core/tests/read-file.test.ts packages/core/tests/fixtures/sample.txt
git commit -m "feat(core): read_file builtin tool (M1)"
```

---

## Task 8: `AgentState` and the agent loop

**Files:**
- Create: `wudao-harness/packages/core/src/state.ts`
- Create: `wudao-harness/packages/core/src/loop.ts`
- Create: `wudao-harness/packages/core/tests/loop.test.ts`

**Interfaces:**
- Consumes: `AgentMessage` from `./types.js`; `Tool` from `./tool.js`; `ModelClient`, `ModelInput` from `./model-client.js`; `toModelToolDefinition`, `validateToolArguments` from `./tool.js`.
- Produces (exact names):
  - `AgentStatus = "idle" | "running" | "error"`
  - `AgentState { systemPrompt: string; messages: AgentMessage[]; tools: Tool[]; status: AgentStatus }`
  - `LoopOptions { maxTurns?: number }` (default `maxTurns = 10`)
  - `LoopEvent` (discriminated union: `turn_started` | `model_call_started` | `model_call_finished` | `tool_call_started` | `tool_call_finished` | `turn_finished`; each carries `runId?: string` and `turn: number` where relevant) — emitted by the generator
  - `runAgentLoop(state, model, options?): AsyncGenerator<LoopEvent, Terminal>` — the core loop

  Loop semantics:
  - For each turn (0-indexed; `turnNumber = turn + 1`): build `ModelInput` from state, call `model.generate`, push the assistant message, then for each `ToolCall` in `assistant.toolCalls`: emit `tool_call_started`, resolve tool by name, `validateToolArguments`, execute, push a `ToolResultMessage` correlated by `toolCallId`, emit `tool_call_finished`.
  - If the assistant message has **no** `toolCalls` → return `Terminal { reason: "completed", finalMessage }`.
  - If `turn` reaches `maxTurns` without a no-tool-call turn → return `Terminal { reason: "max_turns" }`.
  - Unknown tool name or failed validation → a `ToolResultMessage` with `isError: true` (the loop continues; the model sees the error).

- [ ] **Step 1: Implement `src/state.ts`** (no test of its own; covered by loop tests)

```ts
import type { AgentMessage } from "./types.js";
import type { Tool } from "./tool.js";

export type AgentStatus = "idle" | "running" | "error";

export interface AgentState {
  readonly systemPrompt: string;
  messages: AgentMessage[];
  tools: Tool[];
  status: AgentStatus;
}
```

- [ ] **Step 2: Write the failing test `tests/loop.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { runAgentLoop, type LoopEvent, type Terminal } from "../src/loop.js";
import { createScriptedModel } from "../src/model-client.js";
import { createReadFileTool } from "../src/tools/read-file.js";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = join(here, "fixtures", "sample.txt");

// Drive the generator manually to capture its Terminal *return value*.
// (for-await-of consumes yielded events but discards the generator return value.)
async function drain(
  gen: AsyncGenerator<LoopEvent, Terminal>,
): Promise<{ events: LoopEvent[]; terminal: Terminal }> {
  const events: LoopEvent[] = [];
  while (true) {
    const { done, value } = await gen.next();
    if (done) return { events, terminal: value };
    events.push(value);
  }
}

describe("runAgentLoop", () => {
  it("runs a tool call then a final answer (read file -> answer)", async () => {
    const model = createScriptedModel([
      {
        role: "assistant", content: "",
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: fixturePath } }],
      },
      { role: "assistant", content: "THE FILE SAYS: the quick brown fox" },
    ]);

    const state = {
      systemPrompt: "You are a test agent.",
      messages: [{ role: "user", content: "Read the file and echo its content." }],
      tools: [createReadFileTool()],
      status: "idle" as const,
    };

    const { events, terminal } = await drain(runAgentLoop(state, model, { maxTurns: 5 }));

    // events flowed: >=1 turn_started, tool_call_started, tool_call_finished, turn_finished
    expect(events.some((e) => e.type === "tool_call_started")).toBe(true);
    expect(events.some((e) => e.type === "tool_call_finished")).toBe(true);

    expect(terminal.reason).toBe("completed");
    expect(terminal.finalMessage?.content).toContain("the quick brown fox");

    // the loop recorded assistant + tool-result messages into state
    const roles = state.messages.map((m) => m.role);
    expect(roles).toContain("assistant");
    expect(roles).toContain("tool");
  });

  it("returns max_turns when the model never stops calling tools", async () => {
    const looped: { role: "assistant"; content: string; toolCalls: [{ id: string; name: string; arguments: Record<string, unknown> }] } = {
      role: "assistant", content: "",
      toolCalls: [{ id: "c1", name: "read_file", arguments: { path: fixturePath } }],
    };
    const model = createScriptedModel([looped, looped, looped]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "loop" }],
      tools: [createReadFileTool()],
      status: "idle" as const,
    };
    const { terminal } = await drain(runAgentLoop(state, model, { maxTurns: 2 }));
    expect(terminal.reason).toBe("max_turns");
  });

  it("turns an unknown tool into an error result and continues", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "nope", arguments: {} }] },
      { role: "assistant", content: "recovered" },
    ]);
    const state = {
      systemPrompt: "s",
      messages: [{ role: "user", content: "go" }],
      tools: [],
      status: "idle" as const,
    };
    const { events, terminal } = await drain(runAgentLoop(state, model, { maxTurns: 5 }));
    const finished = events.filter((e) => e.type === "tool_call_finished") as Extract<LoopEvent, { type: "tool_call_finished" }>[];
    expect(finished[0]?.isError).toBe(true);
    expect(terminal.reason).toBe("completed");
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — `Cannot find module '../src/loop.js'`.

- [ ] **Step 4: Implement `src/loop.ts`**

```ts
import type { AgentMessage, AssistantMessage, ToolCall, ToolResultMessage, Terminal } from "./types.js";
import type { Tool } from "./tool.js";
import { toModelToolDefinition, validateToolArguments } from "./tool.js";
import type { ModelClient } from "./model-client.js";
import type { AgentState } from "./state.js";

export interface LoopOptions {
  readonly maxTurns?: number;
}

export type LoopEvent =
  | { type: "turn_started"; turn: number }
  | { type: "model_call_started"; turn: number }
  | { type: "model_call_finished"; turn: number; hasToolCalls: boolean; toolCallCount: number }
  | { type: "tool_call_started"; turn: number; toolCallId: string; toolName: string }
  | { type: "tool_call_finished"; turn: number; toolCallId: string; isError: boolean }
  | { type: "turn_finished"; turn: number; toolCallCount: number };

const DEFAULT_MAX_TURNS = 10;

// The agent loop: a non-recursive async generator carrying mutable state.
// Loop-exit signal = an assistant message with NO tool_use blocks.
export async function* runAgentLoop(
  state: AgentState,
  model: ModelClient,
  options: LoopOptions = {},
): AsyncGenerator<LoopEvent, Terminal> {
  const maxTurns = options.maxTurns ?? DEFAULT_MAX_TURNS;

  for (let turn = 0; turn < maxTurns; turn += 1) {
    yield { type: "turn_started", turn };

    yield { type: "model_call_started", turn };
    const assistant: AssistantMessage = await model.generate({
      systemPrompt: state.systemPrompt,
      messages: state.messages,
      tools: state.tools.map(toModelToolDefinition),
    });
    state.messages.push(assistant);
    const toolCalls = assistant.toolCalls ?? [];
    yield {
      type: "model_call_finished",
      turn,
      hasToolCalls: toolCalls.length > 0,
      toolCallCount: toolCalls.length,
    };

    for (const call of toolCalls) {
      yield { type: "tool_call_started", turn, toolCallId: call.id, toolName: call.name };
      const message = await executeToolCall(state.tools, call);
      state.messages.push(message);
      yield {
        type: "tool_call_finished",
        turn,
        toolCallId: call.id,
        isError: message.isError === true,
      };
    }

    yield { type: "turn_finished", turn, toolCallCount: toolCalls.length };

    if (toolCalls.length === 0) {
      return { reason: "completed", finalMessage: assistant };
    }
  }

  return { reason: "max_turns" };
}

async function executeToolCall(
  tools: readonly Tool[],
  call: ToolCall,
): Promise<ToolResultMessage> {
  const tool = tools.find((t) => t.name === call.name);
  if (!tool) {
    return {
      role: "tool",
      toolCallId: call.id,
      name: call.name,
      content: `unknown tool: ${call.name}`,
      isError: true,
    };
  }

  const validation = validateToolArguments(tool.parameters, call.arguments);
  if (!validation.valid) {
    return {
      role: "tool",
      toolCallId: call.id,
      name: call.name,
      content: `invalid arguments: ${validation.error}`,
      isError: true,
    };
  }

  try {
    const result = await tool.execute(validation.args);
    return {
      role: "tool",
      toolCallId: call.id,
      name: call.name,
      content: result.content,
      isError: result.isError,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      role: "tool",
      toolCallId: call.id,
      name: call.name,
      content: `tool ${call.name} threw: ${message}`,
      isError: true,
    };
  }
}

// Re-export so consumers can build messages without reaching into types.ts directly.
export type { AgentMessage, Terminal };
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS (all three loop cases).

- [ ] **Step 6: Verify type-check**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit`
Expected: exit 0.

- [ ] **Step 7: Commit**

```bash
cd wudao-harness
git add packages/core/src/state.ts packages/core/src/loop.ts packages/core/tests/loop.test.ts
git commit -m "feat(core): AgentState and runAgentLoop async generator (M1)"
```

---

## Task 9: Public barrel + M1 acceptance smoke test

**Files:**
- Modify: `wudao-harness/packages/core/src/index.ts`
- Create: `wudao-harness/packages/core/tests/acceptance.test.ts`

**Interfaces:**
- Produces: `@wudao-org/core` public API exports (`runAgentLoop`, `LoopEvent`, `LoopOptions`, `createScriptedModel`, `ModelClient`, `ModelInput`, `buildTool`, `Tool`, `createReadFileTool`, and the message/transition types). The acceptance test imports only from the package barrel.

- [ ] **Step 1: Write the failing acceptance test `tests/acceptance.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  runAgentLoop, createScriptedModel, createReadFileTool,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));

// M1 acceptance: a deterministic model reads a fixture file and reports its content,
// exercising the full loop (model -> tool -> result -> model -> final answer).
describe("M1 acceptance: read file -> answer", () => {
  it("completes with a final answer derived from the file", async () => {
    const fixturePath = join(here, "fixtures", "sample.txt");
    const model = createScriptedModel([
      {
        role: "assistant", content: "",
        toolCalls: [{ id: "c1", name: "read_file", arguments: { path: fixturePath } }],
      },
      { role: "assistant", content: "I read it: the quick brown fox" },
    ]);

    const state = {
      systemPrompt: "You answer questions about files.",
      messages: [{ role: "user", content: "What does the file say?" }],
      tools: [createReadFileTool()],
      status: "idle" as const,
    };

    // Drain yielded events. The final assistant message is pushed into
    // state.messages before the loop returns, so we assert on state
    // (the typical consumer pattern — for-await discards the return value).
    const gen = runAgentLoop(state, model, { maxTurns: 5 });
    for await (const _event of gen) { void _event; }

    const last = state.messages.at(-1);
    expect(last?.role).toBe("assistant");
    if (last?.role === "assistant") {
      expect(last.content).toContain("the quick brown fox");
    }
  });
});
```

- [ ] **Step 2: Run test to verify it fails (barrel not yet exporting)**

Run: `pnpm --filter @wudao-org/core test`
Expected: FAIL — acceptance test fails to import `runAgentLoop`/`createScriptedModel`/`createReadFileTool` from the barrel (only `PACKAGE_NAME` is exported today).

- [ ] **Step 3: Update `src/index.ts` to export the public API**

Replace the contents of `packages/core/src/index.ts` with:

```ts
// @wudao-org/core — agent harness runtime.
// Public API surface for M1. Subsystems (hooks, events bus, context compiler,
// session, providers) are added in later milestones and re-exported here.

export { runAgentLoop } from "./loop.js";
export type { LoopEvent, LoopOptions } from "./loop.js";

export { createScriptedModel } from "./model-client.js";
export type { ModelClient, ModelInput } from "./model-client.js";

export { buildTool, validateToolArguments, toModelToolDefinition } from "./tool.js";
export type {
  Tool, ToolDef, ToolParameter, ToolParameterType, ToolParameterSchema, ModelToolDefinition, ValidationResult,
} from "./tool.js";

export { createReadFileTool } from "./tools/read-file.js";

export type {
  AgentMessage, UserMessage, AssistantMessage, ToolResultMessage, ToolCall, ToolResult,
  Transition, Terminal, Continue, TerminalReason, ContinueReason,
} from "./types.js";

export type { AgentState, AgentStatus } from "./state.js";

export const PACKAGE_NAME = "@wudao-org/core";
```

- [ ] **Step 4: Run the full suite to verify everything passes**

Run: `pnpm --filter @wudao-org/core test`
Expected: PASS (acceptance + all prior suites).

- [ ] **Step 5: Verify type-check + build**

Run: `pnpm --filter @wudao-org/core exec tsc --noEmit && pnpm --filter @wudao-org/core build`
Expected: both exit 0; `dist/index.js` re-exports the public API.

- [ ] **Step 6: Commit**

```bash
cd wudao-harness
git add packages/core/src/index.ts packages/core/tests/acceptance.test.ts
git commit -m "feat(core): public barrel + M1 acceptance smoke test (M1)"
```

---

## Self-Review (run after writing — done)

**1. Spec coverage** (against CLAUDE.md §5 M0/M1):
- M0 scaffold (pnpm workspaces, ESM, strict TS, vitest, core+cli, hello runs) → Tasks 1–3. ✓
- M1 loop (async generator + State + typed transition, non-recursive, exit on no-tool_use) → Tasks 4–9. ✓
- M1 acceptance (deterministic model, read file → answer) → Task 9. ✓
- "core zero runtime deps" → Global Constraint + Task 2 (only devDeps). ✓
- "core never imports a provider" → `ModelClient` is a port; only `createScriptedModel` (test helper) is concrete, in core but not a provider. ✓

**2. Placeholder scan:** No TBD/TODO/"add error handling". Every code step has real code; every run step has an expected result. ✓

**3. Type consistency:** `ToolCall`/`ToolResult`/`AgentMessage`/`Terminal`/`Continue` defined in Task 4, used identically in Tasks 5–9. `buildTool`/`validateToolArguments`/`toModelToolDefinition` (Task 5) used in Task 7/8. `ModelClient`/`ModelInput`/`createScriptedModel` (Task 6) used in Task 8/9. `AgentState` (Task 8) used in `runAgentLoop` signature. `LoopEvent` shape consistent between `loop.ts` and the test's `Extract<...>`. ✓

**Note for the implementer:** `runAgentLoop` is an `AsyncGenerator<LoopEvent, Terminal>` — the `return` value is the `Terminal`. **`for await...of` discards a generator's return value**, so the loop tests use a `drain()` helper that drives `.next()` manually to capture it. The acceptance test instead asserts on `state.messages` (the loop pushes the final assistant message before returning) — the more typical consumer pattern. `verbatimModuleSyntax` is `false` so `export type` + `export` value coexist fine in the barrel.
