# wudao-harness M10 — Interactive REPL Plan

> Spec: `docs/superpowers/specs/2026-08-14-m10-interactive-tui-design.md`

**Goal:** `pnpm start` (no prompt) enters a continuous REPL; each typed prompt runs the agent with streaming, same session.

## Task 1: `src/repl.ts` — parseReplCommand + runRepl + test

**Files:** Create `packages/cli/src/repl.ts`; Create `packages/cli/tests/repl.test.ts`.

- [ ] **Step 1: implement `src/repl.ts`**

```ts
import * as readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { runAgentLoop, createTaskTool, type AgentState, type LoopEvent } from "@wudao-org/core";
import type { ProviderConfig } from "@wudao-org/providers";
import { createOpenAICompatibleProvider } from "@wudao-org/providers";
import { parseLogLevel, summarizeToolCall, truncate, LEVEL_ORDER, type LogLevel } from "./log.js";
import type { PermissionDecision } from "@wudao-org/core";
import { decidePermission, modeFromArgv } from "./permission.js";

export type ReplCommand =
  | { kind: "prompt"; text: string }
  | { kind: "exit" }
  | { kind: "clear" }
  | { kind: "help" }
  | { kind: "noop" };

export function parseReplCommand(line: string): ReplCommand {
  const trimmed = line.trim();
  if (trimmed === "") return { kind: "noop" };
  if (trimmed === "/exit" || trimmed === "/quit") return { kind: "exit" };
  if (trimmed === "/clear") return { kind: "clear" };
  if (trimmed === "/help" || trimmed === "/?") return { kind: "help" };
  return { kind: "prompt", text: line };
}

export async function runRepl(opts: {
  readonly config: ProviderConfig;
  readonly workspaceRoot: string;
  readonly buildTools: (model: ReturnType<typeof createOpenAICompatibleProvider>) => readonly import("@wudao-org/core").Tool[];
  readonly contextWindowTokens: number;
}): Promise<void> {
  const model = createOpenAICompatibleProvider(opts.config);
  const argv = process.argv;
  const level = parseLogLevel(argv, process.env);
  const ge = (l: LogLevel) => LEVEL_ORDER[level] >= LEVEL_ORDER[l];
  const mode = modeFromArgv(argv);

  const tools = opts.buildTools(model);

  const state: AgentState = {
    systemPrompt: "You are wudao-harness, a coding agent with subagents. Use tools (read_file, write_file, edit, run_command, glob, grep, task) to explore and modify code, then answer concisely.",
    messages: [],
    tools,
    status: "idle",
  };

  const canUseTool = async (toolName: string, input: Record<string, unknown>): Promise<PermissionDecision> => {
    const d = decidePermission(mode, toolName);
    if (d !== "ask") return d;
    return askApprove(toolName, summarizeToolCall(toolName, input));
  };

  const rl = readline.createInterface({ input: stdin, output: stdout });
  stdout.write("Interactive mode — /help for commands, /exit to quit.\n\n");

  // eslint-disable-next-line no-constant-condition
  while (true) {
    const line = await rl.question("wudao> ");
    const cmd = parseReplCommand(line);
    if (cmd.kind === "exit") break;
    if (cmd.kind === "noop") continue;
    if (cmd.kind === "help") {
      stdout.write("  /exit   quit\n  /clear  clear history\n  /help   show this\n\n");
      continue;
    }
    if (cmd.kind === "clear") {
      state.messages = [];
      stdout.write("(history cleared)\n\n");
      continue;
    }
    // run the prompt
    state.messages.push({ role: "user", content: cmd.text });
    let streamed = false;
    const gen = runAgentLoop(state, model, {
      maxTurns: 10,
      canUseTool,
      compaction: { contextWindowTokens: opts.contextWindowTokens, reserveTokens: 16384 },
    });
    for await (const event of gen) {
      if (event.type === "assistant_delta") {
        if (ge("info")) { stdout.write(event.text); streamed = true; }
      } else if (event.type === "model_call_finished" && event.hasToolCalls && ge("info")) {
        stdout.write(`\n← model (${event.toolCallCount} tool call(s))\n`);
      } else if (event.type === "tool_call_started" && ge("info")) {
        const s = summarizeToolCall(event.toolName, event.input);
        stdout.write(`🔧 ${event.toolName}${s ? ": " + truncate(s, 120) : ""}\n`);
      } else if (event.type === "tool_call_finished" && ge("debug")) {
        stdout.write(`    ↳ ${event.isError ? "[error] " : ""}${truncate(event.result, 400)}\n`);
      } else if (event.type === "compacted" && ge("info")) {
        stdout.write(`♻️ compacted context\n`);
      }
    }
    if (streamed) stdout.write("\n");
    else {
      const last = state.messages.at(-1);
      if (last?.role === "assistant") stdout.write(`${last.content}\n`);
    }
    stdout.write("\n");
  }
  rl.close();
}

function askApprove(toolName: string, summary: string): Promise<PermissionDecision> {
  return new Promise((resolve) => {
    stdout.write(`🔑 allow ${toolName}${summary ? ": " + truncate(summary, 100) : ""}? [y/N] `);
    const onData = (chunk: Buffer | string): void => {
      const a = String(chunk).split("\n")[0]?.trim().toLowerCase() ?? "";
      stdin.removeListener("data", onData);
      stdin.pause();
      resolve(a === "y" || a === "yes" ? { behavior: "allow" } : { behavior: "deny", reason: "user denied" });
    };
    stdin.once("data", onData);
    stdin.resume();
  });
}
```

- [ ] **Step 2: test `tests/repl.test.ts`**

```ts
import { describe, it, expect } from "vitest";
import { parseReplCommand } from "../src/repl.js";

describe("parseReplCommand", () => {
  it("empty → noop", () => { expect(parseReplCommand("   ")).toEqual({ kind: "noop" }); });
  it("/exit → exit", () => { expect(parseReplCommand("/exit")).toEqual({ kind: "exit" }); });
  it("/quit → exit", () => { expect(parseReplCommand("/quit")).toEqual({ kind: "exit" }); });
  it("/clear → clear", () => { expect(parseReplCommand("/clear")).toEqual({ kind: "clear" }); });
  it("/help → help", () => { expect(parseReplCommand("/help")).toEqual({ kind: "help" }); });
  it("text → prompt", () => { expect(parseReplCommand("hello world")).toEqual({ kind: "prompt", text: "hello world" }); });
  it("preserves leading/trailing spaces in prompt text", () => {
    expect(parseReplCommand("  hello  ")).toEqual({ kind: "prompt", text: "  hello  " });
  });
});
```

- [ ] **Step 3: run → pass. tsc clean. Commit** `feat(cli): REPL command parser + interactive loop (M10)`.

---

## Task 2: wire REPL into main()

**Files:** Modify `packages/cli/src/index.ts`.

- [ ] **Step 1:** In `main()`, the current no-arg path prints a banner. Change it to enter the REPL when a provider config exists; otherwise keep the banner + guidance.

```ts
  if (!prompt) {
    // Interactive REPL mode
    const plan = buildRunPlan({ prompt: "" });
    if (plan.kind === "no-key") {
      process.stdout.write(`wudao-harness v${VERSION}\n\nNo API key found. Set WUDAO_API_KEY (or OPENAI_API_KEY), or run: pnpm demo\n`);
      return;
    }
    await runRepl({
      config: plan.config,
      workspaceRoot: process.cwd(),
      buildTools: (model) => buildToolSet(process.cwd(), model),
      contextWindowTokens: Number(process.env.WUDAO_CONTEXT_WINDOW ?? "64000") || 64000,
    });
    return;
  }
```

Also factor out the tool-building from runReal into a `buildToolSet(workspaceRoot, model)` function that both runReal and runRepl use. This avoids duplication.

- [ ] **Step 2:** `pnpm build && pnpm test` green. tsc clean.
- [ ] **Step 3:** Commit `feat(cli): wire interactive REPL into main() (M10)`.

---

## Self-Review

**1. Spec coverage:** parseReplCommand + runRepl (T1); main() wiring (T2). ✓
**2. No placeholders:** all code complete. ✓
**3. Zero new deps:** uses `node:readline/promises` (built-in). ✓
