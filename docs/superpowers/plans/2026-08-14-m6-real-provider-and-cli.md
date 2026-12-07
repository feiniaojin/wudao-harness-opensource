# wudao-harness M6 — Real Model Provider + CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. Steps use `- [ ]` checkboxes.

**Goal:** Let the user run wudao-harness against a REAL model (OpenAI-compatible: Wudao/DeepSeek/GLM/Qwen) via a CLI, with a graceful no-key fallback to guidance. Non-streaming first (fits the existing `ModelClient.generate(): Promise<AssistantMessage>` port).

**Architecture:** New workspace package `@wudao-org/providers` implementing core's `ModelClient` port against OpenAI Chat Completions (config via env). `@wudao/cli` gains a `run` mode: with a key it builds the real provider + `read_file` tool and runs the loop; without a key it prints a friendly fallback pointing to `pnpm demo`. **Dependency direction stays correct:** providers → core (core never imports a provider).

**Tech Stack:** TypeScript, Node 24 (global `fetch`), pnpm workspaces, vitest. ESM, strict, NodeNext.

## Global Constraints

- `"type":"module"`, strict TS, `NodeNext`, `noUncheckedIndexedAccess`, `isolatedModules`. Relative imports/re-exports use explicit `.js`; type-only imports use `import type`.
- `@wudao-org/core` stays ZERO-runtime-dep and imports NO concrete provider. `@wudao-org/providers` depends on `@wudao-org/core` (workspace:*), never the reverse.
- Each package's `tsconfig.json` overrides `rootDir:"src"`/`outDir:"dist"` (the shared base sets them repo-root-relative).
- Each task ends green + committed (Conventional Commits). Work ONLY inside `wudao-harness/`.

---

## File Structure

```
packages/
├── providers/                     NEW
│   ├── package.json               @wudao-org/providers, deps: @wudao-org/core (workspace), devDeps: typescript, vitest
│   ├── tsconfig.json              extends base; rootDir/outDir override; composite
│   ├── vitest.config.ts
│   ├── src/
│   │   ├── index.ts               barrel: createOpenAICompatibleProvider, resolveProviderConfig, types
│   │   ├── config.ts              env-based config resolution (WUDAO_* / OPENAI_*)
│   │   └── openai-compatible.ts   createOpenAICompatibleProvider({baseURL,apiKey,model,fetch?}): ModelClient
│   └── tests/
│       └── openai-compatible.test.ts   unit test with injected fetch mock
└── cli/
    ├── package.json               MODIFY: add deps @wudao-org/core + @wudao-org/providers (workspace); bin already present
    ├── tsconfig.json              (unchanged)
    └── src/
        └── index.ts               MODIFY: add `run` mode (prompt arg -> real loop); keep banner fallback
```

**No import cycles:** `config.ts` (no core import), `openai-compatible.ts` imports core types only (`import type`), `index.ts` re-exports.

---

## Task 1: `@wudao-org/providers` package scaffold

**Files:**
- Create: `packages/providers/package.json`, `packages/providers/tsconfig.json`, `packages/providers/vitest.config.ts`, `packages/providers/src/index.ts`
- Create: `packages/providers/tests/sanity.test.ts`

**Interfaces:**
- Consumes: `@wudao-org/core` (workspace) — for the `ModelClient` type.
- Produces: a buildable, testable `@wudao-org/providers` package (empty barrel + sanity test for now).

- [ ] **Step 1: `packages/providers/package.json`**

```json
{
  "name": "@wudao-org/providers",
  "version": "0.0.0",
  "type": "module",
  "main": "./dist/index.js",
  "types": "./dist/index.d.ts",
  "exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } },
  "files": ["dist"],
  "scripts": { "build": "tsc -p tsconfig.json", "test": "vitest run", "test:watch": "vitest" },
  "dependencies": { "@wudao-org/core": "workspace:*" },
  "devDependencies": { "typescript": "5.6.3", "vitest": "2.1.8" }
}
```

- [ ] **Step 2: `packages/providers/tsconfig.json`** (note the rootDir/outDir override)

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

- [ ] **Step 3: `packages/providers/vitest.config.ts`**

```ts
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["tests/**/*.test.ts"], environment: "node" } });
```

- [ ] **Step 4: `packages/providers/src/index.ts`**

```ts
// @wudao-org/providers — concrete ModelClient adapters. Depends on @wudao-org/core (the port).
export const PACKAGE_NAME = "@wudao-org/providers";
```

- [ ] **Step 5: failing sanity test `packages/providers/tests/sanity.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { PACKAGE_NAME } from "../src/index.js";

describe("sanity", () => {
  it("exposes the package name", () => {
    expect(PACKAGE_NAME).toBe("@wudao-org/providers");
  });
});
```

- [ ] **Step 6: install + run + build**

Run: `cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && pnpm install && pnpm --filter @wudao-org/providers test && pnpm --filter @wudao-org/providers build`
Expected: 1 test passes; `dist/index.js` emitted.

- [ ] **Step 7: commit**

```bash
git add packages/providers pnpm-lock.yaml
git commit -m "chore(providers): scaffold @wudao-org/providers (M6)"
```

---

## Task 2: OpenAI-compatible provider + env config

**Files:**
- Create: `packages/providers/src/config.ts`, `packages/providers/src/openai-compatible.ts`
- Modify: `packages/providers/src/index.ts` (barrel)
- Create: `packages/providers/tests/openai-compatible.test.ts`

**Interfaces:**
- Consumes (from `@wudao-org/core`): `ModelClient`, `ModelInput`, `AssistantMessage`, `ToolCall`.
- Produces (exact names):
  - `ProviderConfig { apiKey: string; baseURL: string; model: string }`
  - `resolveProviderConfig(env?: NodeJS.ProcessEnv): ProviderConfig | null` — reads `WUDAO_API_KEY`/`OPENAI_API_KEY`, `WUDAO_BASE_URL`/`OPENAI_BASE_URL` (default `https://api.openai.com/v1`), `WUDAO_MODEL`/`OPENAI_MODEL` (default `gpt-4o-mini`). Returns `null` if no API key.
  - `createOpenAICompatibleProvider(config: ProviderConfig, options?: { fetch?: typeof fetch }): ModelClient` — returns `{ generate(input) }` that POSTs to `${baseURL}/chat/completions`, maps the response to an `AssistantMessage` (content + tool_calls).

- [ ] **Step 1: `packages/providers/src/config.ts`**

```ts
export interface ProviderConfig {
  readonly apiKey: string;
  readonly baseURL: string;
  readonly model: string;
}

// Resolve provider config from env. Returns null when no API key is present
// (so callers can fall back to a deterministic demo instead of crashing).
export function resolveProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig | null {
  const apiKey = env.WUDAO_API_KEY ?? env.OPENAI_API_KEY;
  if (!apiKey) return null;
  const baseURL = env.WUDAO_BASE_URL ?? env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  const model = env.WUDAO_MODEL ?? env.OPENAI_MODEL ?? "gpt-4o-mini";
  return { apiKey, baseURL, model };
}
```

- [ ] **Step 2: failing test `packages/providers/tests/openai-compatible.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { createOpenAICompatibleProvider, resolveProviderConfig } from "../src/index.js";

describe("resolveProviderConfig", () => {
  it("returns null without an API key", () => {
    expect(resolveProviderConfig({})).toBeNull();
  });
  it("reads WUDAO_* with OPENAI_* fallback", () => {
    const c = resolveProviderConfig({ WUDAO_API_KEY: "k", WUDAO_BASE_URL: "https://x/v1", WUDAO_MODEL: "wudao-1" });
    expect(c?.apiKey).toBe("k");
    expect(c?.model).toBe("wudao-1");
  });
  it("falls back to OPENAI_* and defaults", () => {
    const c = resolveProviderConfig({ OPENAI_API_KEY: "ok" });
    expect(c?.apiKey).toBe("ok");
    expect(c?.baseURL).toBe("https://api.openai.com/v1");
    expect(c?.model).toBe("gpt-4o-mini");
  });
});

describe("createOpenAICompatibleProvider", () => {
  it("maps a chat completion response to an AssistantMessage", async () => {
    let posted: any = {};
    const fakeFetch = (async (url: string, init: any) => {
      posted = { url, init };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [
            {
              message: {
                role: "assistant",
                content: "hello world",
                tool_calls: [
                  { id: "call_1", type: "function", function: { name: "read_file", arguments: '{"path":"a.txt"}' } },
                ],
              },
            },
          ],
        }),
      };
    }) as typeof fetch;

    const model = createOpenAICompatibleProvider(
      { apiKey: "k", baseURL: "https://x/v1", model: "m" },
      { fetch: fakeFetch },
    );
    const msg = await model.generate({
      systemPrompt: "sys",
      messages: [{ role: "user", content: "hi" }],
      tools: [{ name: "read_file", description: "d", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }],
    });

    expect(posted.url).toBe("https://x/v1/chat/completions");
    const body = JSON.parse(posted.init.body);
    expect(body.model).toBe("m");
    expect(body.messages[0].role).toBe("system");
    expect(body.tools[0].function.name).toBe("read_file");
    expect(msg.role).toBe("assistant");
    expect(msg.content).toBe("hello world");
    expect(msg.toolCalls?.[0]?.id).toBe("call_1");
    expect(msg.toolCalls?.[0]?.name).toBe("read_file");
    expect(msg.toolCalls?.[0]?.arguments).toEqual({ path: "a.txt" });
  });

  it("throws a clear error on a non-OK response", async () => {
    const fakeFetch = (async () => ({ ok: false, status: 401, text: async () => "unauthorized" })) as typeof fetch;
    const model = createOpenAICompatibleProvider({ apiKey: "k", baseURL: "https://x/v1", model: "m" }, { fetch: fakeFetch });
    await expect(model.generate({ systemPrompt: "s", messages: [], tools: [] })).rejects.toThrow(/401/);
  });
});
```

- [ ] **Step 3: run test to verify it fails**

Run: `pnpm --filter @wudao-org/providers test`
Expected: FAIL — `createOpenAICompatibleProvider` not exported.

- [ ] **Step 4: implement `packages/providers/src/openai-compatible.ts`**

```ts
import type { AssistantMessage, ModelClient, ModelInput, ToolCall } from "@wudao-org/core";
import type { ProviderConfig } from "./config.js";

export interface ProviderOptions {
  // Injectable for tests; defaults to global fetch (Node 18+).
  readonly fetch?: typeof fetch;
}

export function createOpenAICompatibleProvider(config: ProviderConfig, options: ProviderOptions = {}): ModelClient {
  const doFetch = options.fetch ?? fetch;
  return {
    async generate(input: ModelInput): Promise<AssistantMessage> {
      const body = toOpenAIRequest(config.model, input);
      const res = await doFetch(`${config.baseURL}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        const detail = await safeText(res);
        throw new Error(`provider request failed: ${res.status} ${detail}`);
      }

      const json = (await res.json()) as ChatCompletionResponse;
      const message = json.choices?.[0]?.message;
      if (!message) {
        throw new Error("provider response missing choices[0].message");
      }

      const toolCalls: ToolCall[] | undefined = message.tool_calls?.map((tc) => ({
        id: tc.id,
        name: tc.function.name,
        arguments: parseArguments(tc.function.arguments),
      }));

      return {
        role: "assistant",
        content: message.content ?? "",
        toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      };
    },
  };
}

interface ChatCompletionResponse {
  choices?: Array<{
    message: {
      role: string;
      content?: string;
      // OpenAI ignores reasoning_content; some domestic providers return it. We don't surface it yet.
      reasoning_content?: string;
      tool_calls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
    };
  }>;
}

function toOpenAIRequest(model: string, input: ModelInput) {
  const messages = [
    { role: "system", content: input.systemPrompt },
    ...input.messages.map((m) => toOpenAIMessage(m)),
  ];
  const tools = input.tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
  return { model, messages, tools, tool_choice: "auto" };
}

function toOpenAIMessage(m: ModelInput["messages"][number]) {
  switch (m.role) {
    case "user":
      return { role: "user", content: m.content };
    case "assistant":
      return {
        role: "assistant",
        content: m.content,
        ...(m.toolCalls && m.toolCalls.length > 0
          ? { tool_calls: m.toolCalls.map((tc) => ({ id: tc.id, type: "function", function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } })) }
          : {}),
      };
    case "tool":
      return { role: "tool", tool_call_id: m.toolCallId, content: m.content };
  }
}

function parseArguments(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}
```

- [ ] **Step 5: update barrel `packages/providers/src/index.ts`**

```ts
// @wudao-org/providers — concrete ModelClient adapters. Depends on @wudao-org/core (the port).
export { createOpenAICompatibleProvider } from "./openai-compatible.js";
export type { ProviderOptions } from "./openai-compatible.js";
export { resolveProviderConfig } from "./config.js";
export type { ProviderConfig } from "./config.js";
```

- [ ] **Step 6: run tests + typecheck + build**

Run: `pnpm --filter @wudao-org/providers test && pnpm --filter @wudao-org/providers exec tsc --noEmit && pnpm --filter @wudao-org/providers build`
Expected: provider tests pass (3 config + 2 provider); tsc clean; dist emitted.

- [ ] **Step 7: commit**

```bash
git add packages/providers
git commit -m "feat(providers): OpenAI-compatible ModelClient + env config (M6)"
```

---

## Task 3: CLI `run` mode (real model, graceful fallback)

**Files:**
- Modify: `packages/cli/package.json` (add deps)
- Modify: `packages/cli/src/index.ts` (add run mode)
- Create: `packages/cli/tests/run.test.ts` (no-key path — deterministic, no network)

**Interfaces:**
- Consumes: `@wudao-org/core` (`runAgentLoop`, `createReadFileTool`, `AgentState`), `@wudao-org/providers` (`resolveProviderConfig`, `createOpenAICompatibleProvider`).

Behavior of `wudao` CLI:
- No args → print banner + usage (current behavior, kept).
- `wudao "<prompt>"` → if `resolveProviderConfig()` returns a config, build the real provider + `[createReadFileTool()]` and run `runAgentLoop`, printing a compact trace + the final answer; if no config (no API key), print a friendly message: no key set, point to `pnpm demo` and the env vars.

- [ ] **Step 1: `packages/cli/package.json` — add dependencies**

Add to `package.json`:
```json
  "dependencies": { "@wudao-org/core": "workspace:*", "@wudao-org/providers": "workspace:*" },
```
Keep existing devDependencies/scripts/bin. Then `pnpm install`.

- [ ] **Step 2: failing test `packages/cli/tests/run.test.ts` (no-key path, no network)**

```ts
import { describe, it, expect } from "vitest";
import { buildRunPlan } from "../src/run.js";

describe("buildRunPlan", () => {
  it("returns a 'no-key' plan when no provider config resolves", () => {
    const plan = buildRunPlan({ prompt: "hi", env: {} });
    expect(plan.kind).toBe("no-key");
  });
  it("returns a 'real' plan with the provider config when a key is set", () => {
    const plan = buildRunPlan({ prompt: "hi", env: { WUDAO_API_KEY: "k", WUDAO_MODEL: "wudao-1" } });
    expect(plan.kind).toBe("real");
    if (plan.kind === "real") expect(plan.config.model).toBe("wudao-1");
  });
});
```

- [ ] **Step 3: run test to verify it fails**

Run: `pnpm --filter @wudao/cli exec vitest run` (note: cli has no vitest yet — add `vitest` to cli devDeps and a `vitest.config.ts` first if needed; simplest: add `vitest` devDep + the config). Expected: FAIL — `../src/run.js` missing.

- [ ] **Step 4: create `packages/cli/src/run.ts`** (pure decision logic — testable without network)

```ts
import type { ProviderConfig } from "@wudao-org/providers";
import { resolveProviderConfig } from "@wudao-org/providers";

export type RunPlan =
  | { kind: "no-key"; prompt: string }
  | { kind: "real"; prompt: string; config: ProviderConfig };

export interface BuildRunPlanInput {
  readonly prompt: string;
  readonly env?: NodeJS.ProcessEnv;
}

export function buildRunPlan(input: BuildRunPlanInput): RunPlan {
  const config = resolveProviderConfig(input.env);
  if (!config) return { kind: "no-key", prompt: input.prompt };
  return { kind: "real", prompt: input.prompt, config };
}
```

- [ ] **Step 5: rewrite `packages/cli/src/index.ts`** to add the run mode

```ts
#!/usr/bin/env node
// @wudao/cli — entrypoint. `wudao "<prompt>"` runs the agent against a real model
// (when WUDAO_API_KEY/OPENAI_API_KEY is set); otherwise prints guidance.
import { runAgentLoop, createReadFileTool, type AgentState } from "@wudao-org/core";
import { createOpenAICompatibleProvider } from "@wudao-org/providers";
import { buildRunPlan } from "./run.js";

const VERSION = "0.0.0";

async function main(): Promise<void> {
  const prompt = process.argv.slice(2).join(" ").trim();

  if (!prompt) {
    process.stdout.write(`wudao-harness v${VERSION}\n\nUsage:\n  wudao "<your prompt>"   # run against a real model (needs WUDAO_API_KEY or OPENAI_API_KEY)\n  pnpm demo               # deterministic demo, no API key\n`);
    return;
  }

  const plan = buildRunPlan({ prompt });
  if (plan.kind === "no-key") {
    process.stdout.write(`No API key found. Set WUDAO_API_KEY (or OPENAI_API_KEY), optionally WUDAO_BASE_URL / WUDAO_MODEL, then rerun.\nFor a no-key demo: pnpm demo\n`);
    return;
  }

  await runReal(plan.prompt, plan.config);
}

async function runReal(prompt: string, config: { apiKey: string; baseURL: string; model: string }): Promise<void> {
  const state: AgentState = {
    systemPrompt: "You are wudao-harness, a coding agent. Use tools, then answer concisely.",
    messages: [{ role: "user", content: prompt }],
    tools: [createReadFileTool()],
    status: "idle",
  };
  const model = createOpenAICompatibleProvider(config);
  process.stdout.write(`model: ${config.model}\n`);
  const gen = runAgentLoop(state, model, { maxTurns: 10 });
  for await (const event of gen) {
    if (event.type === "tool_call_started") process.stdout.write(`🔧 ${event.toolName}\n`);
    else if (event.type === "model_call_finished" && event.hasToolCalls) process.stdout.write(`← model (${event.toolCallCount} tool call(s))\n`);
  }
  const last = state.messages.at(-1);
  process.stdout.write(`\n${last?.role === "assistant" ? last.content : "(no answer)"}\n`);
}

main().catch((err) => {
  process.stderr.write(`wudao: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
```

- [ ] **Step 6: add vitest to cli** — `packages/cli/package.json` devDependencies add `"vitest": "2.1.8"`, scripts add `"test": "vitest run"`; create `packages/cli/vitest.config.ts` (same include pattern). Then `pnpm install`.

- [ ] **Step 7: run cli tests + typecheck + build**

Run: `pnpm --filter @wudao/cli test && pnpm --filter @wudao/cli exec tsc --noEmit && pnpm --filter @wudao/cli build`
Expected: run.test passes; tsc clean; dist built.

- [ ] **Step 8: verify no-key + banner behavior manually**

Run: `cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && pnpm --filter @wudao/cli build && env -u WUDAO_API_KEY -u OPENAI_API_KEY node packages/cli/dist/index.js "hello"`
Expected: prints the "No API key found..." message, exit 0.
Run: `node packages/cli/dist/index.js`
Expected: prints banner + usage.

- [ ] **Step 9: commit**

```bash
git add packages/cli packages/providers pnpm-lock.yaml
git commit -m "feat(cli): run mode with real provider + graceful no-key fallback (M6)"
```

---

## Task 4: Whole-workspace integration verify

**Files:** none (verification only) — but record results in a report.

- [ ] **Step 1: from repo root**

Run: `cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && pnpm install && pnpm build && pnpm test && pnpm demo`
Expected: all 3 packages build; core (23) + providers (5) + cli (2) tests pass; `pnpm demo` prints the deterministic final answer.

- [ ] **Step 2: confirm dependency direction** — `grep -R "@wudao-org/providers" packages/core/src` should return nothing (core must not import providers).

Run: `grep -RIn "@wudao-org/providers" packages/core/src || echo "OK: core does not import providers"`

- [ ] **Step 3: write a short report** to `.superpowers/sdd/2026-08-14-m6-real-provider-and-cli/integration-report.md` with the actual `pnpm test` + `pnpm demo` output and the grep result. No commit needed (verification).

---

## Self-Review

**1. Spec coverage:** provider port implemented (Task 2), CLI run mode + fallback (Task 3), dependency direction enforced (Task 4 Step 2). ✓
**2. Placeholder scan:** all code blocks complete; every run step has expected output. ✓
**3. Type consistency:** `ModelClient`/`ModelInput`/`AssistantMessage`/`ToolCall` from core used verbatim; `ProviderConfig` defined in config.ts, used in openai-compatible.ts + run.ts; `RunPlan` discriminated on `kind`. ✓

**Note for the implementer:** Non-streaming only (fits the current `generate(): Promise<AssistantMessage>` port). `reasoning_content` from domestic providers is accepted but not surfaced (core's `AssistantMessage` has no reasoning field yet — that's a later milestone). The real-model happy path can't be exercised without an API key; the unit test uses an injected `fetch` mock, and the CLI no-key path is tested directly.
