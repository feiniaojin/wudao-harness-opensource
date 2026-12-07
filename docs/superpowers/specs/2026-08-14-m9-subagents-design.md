# M9 Subagents — Design Spec

> Date: 2026-08-14. Status: approved (user said "go"). Implementation follows.

## What

A **`task` tool** that lets the main agent spawn **context-isolated child agents** (subagents). Each subagent gets a fresh conversation, a specialized system prompt, and a filtered tool set. It runs its own `runAgentLoop` to completion and returns its final answer as the tool result back to the parent. The parent sees only the answer — not the subagent's full trajectory (token savings + focus).

## Why

- **Context isolation saves tokens**: the parent doesn't carry the subagent's exploration/reading. Only the final answer enters the parent's context.
- **Specialized roles**: a read-only "general-purpose" subagent for research; a "coder" subagent for implementation. The parent orchestrates.
- **Cache-friendly**: each subagent has its own short, stable prefix → caches independently.

## Architecture

```
Parent agent (runAgentLoop)
  └─ calls task({ description, prompt, subagent_type })
       └─ runSubagent():
            ├─ fresh AgentState (empty messages, specialized systemPrompt)
            ├─ filtered tools (read-only or coding, NOT including task itself)
            ├─ runAgentLoop(childState, model, { maxTurns: 8, canUseTool: inherited, compaction: inherited })
            └─ return state.messages.at(-1).content  ← the answer
```

### Key decisions

1. **Synchronous** (parent waits). Background subagents deferred (v1.1).
2. **Subagent types** (v1 built-in, no `.wudao/agents/*.md` files yet):
   - `general-purpose` (default): read-only tools (read_file, glob, grep). For research/exploration.
   - `coder`: full tools (read_file, write_file, edit, run_command, glob, grep). For implementation.
3. **No nested subagents**: the `task` tool is NOT in the subagent's tool set. Subagents can't spawn sub-subagents (v1).
4. **Permission inheritance**: the subagent inherits the parent's `canUseTool` gate. `--auto` → subagent auto; `--read-only` → subagent read-only regardless of type; `default` → subagent uses the interactive gate.
5. **Model sharing**: the subagent uses the SAME `ModelClient` as the parent (no separate model config for v1).
6. **Compaction inheritance**: the subagent inherits the parent's compaction config.
7. **Subagent events**: not surfaced to the parent's CLI at info level (silent). At debug level, printed indented (`    └─ 🔧 subagent read_file: ...`).
8. **Session persistence**: subagent transcripts are NOT persisted in v1 (in-memory only). Sidechain JSONL deferred.
9. **maxTurns**: subagent default 8 (shorter than parent's 10).

## Interfaces (exact names)

- `SubagentType { name; description; systemPrompt; toolNames: readonly string[] }`
- `BUILTIN_SUBAGENT_TYPES: Record<string, SubagentType>` — `"general-purpose"` + `"coder"`.
- `runSubagent(options: RunSubagentOptions): Promise<string>` — returns the final answer text.
- `RunSubagentOptions { model; allTools; subagentType; prompt; workspaceRoot; loopOptions?; canUseTool?; onEvent? }`
- `createTaskTool(options: { model; allTools; workspaceRoot; loopOptions?; canUseTool?; onSubagentEvent? }): Tool` — name `"task"`.
- The task tool's parameters: `{ description: string; prompt: string; subagent_type?: string }`.

## What's deferred (v1.1+)

- Background subagents (parent continues while child runs).
- Custom agent definition files (`.wudao/agents/*.md`).
- Subagent transcript persistence (sidechain JSONL).
- Nested subagents (sub-subagents).
- Per-subagent model selection.
