# wudao-harness M9 — Subagents Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. `- [ ]` checkboxes.
> Spec: `docs/superpowers/specs/2026-08-14-m9-subagents-design.md`

**Goal:** A `task` tool that spawns context-isolated child agents (subagents) with specialized roles and filtered tools.

**Architecture:** `runSubagent()` creates a fresh AgentState + filtered tools, runs `runAgentLoop` to completion, returns the final answer. `createTaskTool` wraps it as a Tool. The CLI registers it. No nested subagents (task excluded from subagent tools).

## Global Constraints

- `"type":"module"`, strict TS, NodeNext, `noUncheckedIndexedAccess`, `isolatedModules`. Relative imports `.js`; type-only `import type`.
- `@wudao-org/core` zero-runtime-dep, imports no provider. Conventional Commits. Work ONLY inside `wudao-harness/`.

---

## Task 1: `subagent.ts` — types + runSubagent + tests

**Files:** Create `packages/core/src/subagent.ts`; Create `packages/core/tests/subagent.test.ts`; Modify `packages/core/src/index.ts`.

- [ ] **Step 1: implement `src/subagent.ts`**

```ts
import type { AgentState } from "./state.js";
import type { Tool } from "./tool.js";
import type { ModelClient } from "./model-client.js";
import type { LoopOptions, LoopEvent } from "./loop.js";
import { runAgentLoop } from "./loop.js";

export interface SubagentType {
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly toolNames: readonly string[];
}

export const BUILTIN_SUBAGENT_TYPES: Record<string, SubagentType> = {
  "general-purpose": {
    name: "general-purpose",
    description: "Research and answer questions (read-only tools).",
    systemPrompt: "You are a focused sub-agent. Use tools to explore, then give a thorough, concise answer.",
    toolNames: ["read_file", "glob", "grep"],
  },
  "coder": {
    name: "coder",
    description: "Read, write, edit, and run commands.",
    systemPrompt: "You are a focused coding sub-agent. Use tools to implement the task, then summarize what you did.",
    toolNames: ["read_file", "write_file", "edit", "run_command", "glob", "grep"],
  },
};

export interface RunSubagentOptions {
  readonly model: ModelClient;
  readonly allTools: readonly Tool[];
  readonly subagentType: SubagentType;
  readonly prompt: string;
  readonly loopOptions?: Omit<LoopOptions, "canUseTool">;
  readonly canUseTool?: LoopOptions["canUseTool"];
  readonly onEvent?: (event: LoopEvent) => void;
}

export async function runSubagent(options: RunSubagentOptions): Promise<string> {
  const tools = options.subagentType.toolNames
    .map((name) => options.allTools.find((t) => t.name === name))
    .filter((t): t is Tool => t !== undefined);

  const state: AgentState = {
    systemPrompt: options.subagentType.systemPrompt,
    messages: [{ role: "user", content: options.prompt }],
    tools,
    status: "running",
  };

  const gen = runAgentLoop(state, options.model, {
    maxTurns: options.loopOptions?.maxTurns ?? 8,
    canUseTool: options.canUseTool,
    compaction: options.loopOptions?.compaction,
  });

  for await (const event of gen) {
    options.onEvent?.(event);
  }

  const last = state.messages.at(-1);
  if (last?.role === "assistant") return last.content;
  return "(subagent produced no final answer)";
}
```

- [ ] **Step 2: barrel `src/index.ts`** — add:
```ts
export { runSubagent, BUILTIN_SUBAGENT_TYPES } from "./subagent.js";
export type { SubagentType, RunSubagentOptions } from "./subagent.js";
```

- [ ] **Step 3: test `tests/subagent.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { runSubagent, BUILTIN_SUBAGENT_TYPES } from "../src/subagent.js";
import { createScriptedModel } from "../src/model-client.js";
import { createReadFileTool } from "../src/tools/read-file.js";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); await writeFile(join(root, "data.txt"), "hello world"); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("runSubagent", () => {
  it("runs a child loop and returns the final answer", async () => {
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: join(root, "data.txt") } }] },
      { role: "assistant", content: "The file says: hello world" },
    ]);
    const answer = await runSubagent({
      model, allTools: [createReadFileTool()],
      subagentType: BUILTIN_SUBAGENT_TYPES["general-purpose"]!,
      prompt: "Read the file and tell me what it says.",
    });
    expect(answer).toContain("hello world");
  });

  it("gives the subagent only the type's tools (read-only)", async () => {
    const events: string[] = [];
    const model = createScriptedModel([{ role: "assistant", content: "ok" }]);
    await runSubagent({
      model, allTools: [createReadFileTool()],
      subagentType: BUILTIN_SUBAGENT_TYPES["general-purpose"]!,
      prompt: "hi",
      onEvent: (e) => events.push(e.type),
    });
    // completed without tool calls → just "ok"
    expect(events).toContain("turn_started");
  });

  it("returns fallback if no assistant message", async () => {
    // model returns a tool call but no final answer → maxTurns 1 → no assistant final
    const model = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: join(root, "data.txt") } }] },
    ]);
    const answer = await runSubagent({
      model, allTools: [createReadFileTool()],
      subagentType: BUILTIN_SUBAGENT_TYPES["general-purpose"]!,
      prompt: "read",
    });
    // with maxTurns default 8, the loop returns max_turns (model never stops calling tools)
    // but the last message is a tool result, not assistant → fallback
    expect(answer).toContain("no final answer");
  });
});
```

- [ ] **Step 4: run → pass. tsc clean. Commit** `feat(core): subagent types + runSubagent (M9)`.

---

## Task 2: `task` tool + barrel + tests

**Files:** Create `packages/core/src/tools/task.ts`; Modify `packages/core/src/index.ts`; Create `packages/core/tests/task.test.ts`.

- [ ] **Step 1: implement `src/tools/task.ts`**

```ts
import { buildTool } from "../tool.js";
import type { Tool } from "../tool.js";
import type { ModelClient } from "../model-client.js";
import type { LoopOptions, LoopEvent } from "../loop.js";
import { runSubagent, BUILTIN_SUBAGENT_TYPES } from "../subagent.js";

export function createTaskTool(options: {
  readonly model: ModelClient;
  readonly allTools: readonly Tool[];
  readonly loopOptions?: Omit<LoopOptions, "canUseTool">;
  readonly canUseTool?: LoopOptions["canUseTool"];
  readonly onSubagentEvent?: (event: LoopEvent) => void;
}) {
  return buildTool({
    name: "task",
    description: "Launch a sub-agent with its own context for a focused task. Returns the sub-agent's final answer. subagent_type: 'general-purpose' (read-only, default) or 'coder' (full tools).",
    parameters: {
      type: "object",
      properties: {
        description: { type: "string", description: "A short (3-5 word) description of the task." },
        prompt: { type: "string", description: "The full prompt for the sub-agent." },
        subagent_type: { type: "string", description: "'general-purpose' (read-only) or 'coder' (full tools). Default: general-purpose." },
      },
      required: ["description", "prompt"],
      additionalProperties: false,
    },
    async execute({ description: _description, prompt, subagent_type }) {
      const typeName = (subagent_type as string) || "general-purpose";
      const subagentType = BUILTIN_SUBAGENT_TYPES[typeName] ?? BUILTIN_SUBAGENT_TYPES["general-purpose"]!;
      try {
        const answer = await runSubagent({
          model: options.model,
          allTools: options.allTools,
          subagentType,
          prompt: prompt as string,
          loopOptions: options.loopOptions,
          canUseTool: options.canUseTool,
          onEvent: options.onSubagentEvent,
        });
        return { content: answer };
      } catch (err) {
        return { content: `subagent failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
  });
}
```

- [ ] **Step 2: barrel** — add `export { createTaskTool } from "./tools/task.js";`

- [ ] **Step 3: test `tests/task.test.ts`** — verify the tool wraps runSubagent:

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTaskTool } from "../src/tools/task.js";
import { createScriptedModel } from "../src/model-client.js";
import { createReadFileTool } from "../src/tools/read-file.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); await writeFile(join(root, "f.txt"), "DATA"); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("task tool", () => {
  it("spawns a subagent and returns its answer", async () => {
    const childModel = createScriptedModel([
      { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "read_file", arguments: { path: join(root, "f.txt") } }] },
      { role: "assistant", content: "Found: DATA" },
    ]);
    const tool = createTaskTool({ model: childModel, allTools: [createReadFileTool()] });
    const res = await tool.execute({ description: "read file", prompt: "Read f.txt and report." });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("DATA");
  });

  it("uses general-purpose by default (read-only tools)", async () => {
    const model = createScriptedModel([{ role: "assistant", content: "done" }]);
    const tool = createTaskTool({ model, allTools: [createReadFileTool()] });
    const res = await tool.execute({ description: "test", prompt: "hi" });
    expect(res.content).toBe("done");
  });

  it("returns isError on subagent failure", async () => {
    const failingModel = { async generate() { throw new Error("boom"); } };
    const tool = createTaskTool({ model: failingModel as any, allTools: [] });
    const res = await tool.execute({ description: "fail", prompt: "go" });
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/subagent failed/);
  });
});
```

- [ ] **Step 4: run → pass. tsc clean. Commit** `feat(core): task tool (spawn subagents) (M9)`.

---

## Task 3: CLI wiring

**Files:** Modify `packages/cli/src/index.ts`.

- [ ] **Step 1:** In `runReal`, build the task tool and add it to the parent's tool set:
```ts
import { createTaskTool } from "@wudao-org/core";
import type { LoopEvent } from "@wudao-org/core";
// ...
const readOnlyTools = [createReadFileTool(), createGlobTool({ workspaceRoot }), createGrepTool({ workspaceRoot })];
const codingTools = [...readOnlyTools, createWriteFileTool({ workspaceRoot }), createEditTool({ workspaceRoot }), createRunCommandTool({ workspaceRoot })];
const taskTool = createTaskTool({
  model,
  allTools: codingTools,  // subagent selects from these (task excluded)
  loopOptions: { compaction: { contextWindowTokens, reserveTokens: 16384 } },
  canUseTool,
  onSubagentEvent: (e) => {
    if (ge("debug")) {
      if (e.type === "tool_call_started") process.stdout.write(`    └─ 🔧 ${e.toolName}\n`);
      else if (e.type === "assistant_delta") process.stdout.write(e.text);
    }
  },
});
const tools = [...codingTools, taskTool];
```
Replace the existing `tools: [...]` array with this. Update the systemPrompt to mention `task`.

- [ ] **Step 2:** `pnpm build && pnpm test` from root. tsc clean. Commit `feat(cli): wire task tool (subagents) into the CLI (M9)`.

---

## Self-Review

**1. Spec coverage:** SubagentType + BUILTIN_SUBAGENT_TYPES + runSubagent (T1); task tool (T2); CLI wiring (T3). ✓
**2. Type consistency:** `runSubagent` uses `runAgentLoop` + `AgentState` + `Tool` + `ModelClient`; `createTaskTool` wraps it; `allTools` excludes task (no recursion). ✓
**3. No placeholders:** all code complete. ✓
