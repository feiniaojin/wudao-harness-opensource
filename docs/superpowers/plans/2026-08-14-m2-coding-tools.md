# wudao-harness M2 — Coding Tools (write / edit / run_command) Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development or superpowers:executing-plans. `- [ ]` checkboxes.

**Goal:** Give the agent real coding capability — create/modify files and run shell commands — so it can do actual work (not just read). Adds `write_file`, `edit`, `run_command` tools + a workspace path-safety helper, wires them into the CLI, and live-verifies a real coding task against DeepSeek.

**Architecture:** Tools live in `packages/core/src/tools/` (same `buildTool` interface, fail-closed). A new `workspace.ts` helper resolves a path against a workspace root and rejects escapes (realpath check), shared by `write_file`/`edit`/`run_command`. The CLI expands its tool set from `[read_file]` to `[read_file, write_file, edit, run_command]`, rooted at the current working directory.

**Tech Stack:** TypeScript, Node 24 (`node:fs/promises`, `node:child_process`, `node:path`, `node:url`), pnpm workspaces, vitest. ESM, strict, NodeNext.

## Global Constraints

- `"type":"module"`, strict TS, `NodeNext`, `noUncheckedIndexedAccess`, `isolatedModules`. Relative imports/re-exports use explicit `.js`; type-only imports use `import type`.
- `@wudao-org/core` stays ZERO-runtime-dep (Node built-ins OK) and imports NO concrete provider.
- Each tool uses `buildTool` (fail-closed). Destructured `execute` args come in as `Record<string, unknown>` → cast to the expected type inside `execute` (as in `read_file`).
- Tools never throw out of `execute` — failures become `{content, isError:true}` (the loop depends on this).
- Each task green + committed (Conventional Commits). Work ONLY inside `wudao-harness/`.

---

## File Structure

```
packages/core/src/tools/
├── workspace.ts        NEW — resolveWorkspacePath(root, path): {ok, absPath} | {ok:false, error}; escape-safe
├── write-file.ts       NEW — createWriteFileTool({workspaceRoot}): Tool "write_file"
├── edit.ts             NEW — createEditTool({workspaceRoot}): Tool "edit" (exact string replace)
└── run-command.ts      NEW — createRunCommandTool({workspaceRoot, timeoutMs?, maxOutputBytes?}): Tool "run_command"
packages/core/src/index.ts        MODIFY — export the new tools + helper
packages/core/tests/workspace.test.ts, write-file.test.ts, edit.test.ts, run-command.test.ts   NEW
packages/cli/src/index.ts         MODIFY — tools = [read_file, write_file, edit, run_command], rooted at cwd
```

**No import cycles:** `workspace.ts` imports only `node:path`/`node:fs/promises`; the tool files import `buildTool` from `../tool.js` + `resolveWorkspacePath` from `./workspace.js`.

---

## Task 1: Workspace path-safety helper

**Files:** Create `packages/core/src/tools/workspace.ts`; Create `packages/core/tests/workspace.test.ts`.

**Interfaces:**
- Produces: `resolveWorkspacePath(workspaceRoot: string, inputPath: string): Promise<{ ok: true; absPath: string } | { ok: false; error: string }>` — resolves `inputPath` (absolute, or relative to `workspaceRoot`), then verifies the REAL path is inside `workspaceRoot` (via `realpath`), rejecting `..` escapes and symlink targets that escape. Returns `{ok:false,error}` on violation (does not throw).

- [ ] **Step 1: failing test `tests/workspace.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveWorkspacePath } from "../src/tools/workspace.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("resolveWorkspacePath", () => {
  it("accepts a relative path inside the root", async () => {
    const r = await resolveWorkspacePath(root, "a.txt");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.absPath).toBe(join(root, "a.txt"));
  });
  it("accepts an absolute path inside the root", async () => {
    const r = await resolveWorkspacePath(root, join(root, "a.txt"));
    expect(r.ok).toBe(true);
  });
  it("rejects a parent escape via ..", async () => {
    const r = await resolveWorkspacePath(root, "../evil.txt");
    expect(r.ok).toBe(false);
  });
  it("rejects an absolute path outside the root", async () => {
    const r = await resolveWorkspacePath(root, join(tmpdir(), "evil.txt"));
    expect(r.ok).toBe(false);
  });
});
```

- [ ] **Step 2: run → fails (module missing).**
- [ ] **Step 3: implement `src/tools/workspace.ts`**

```ts
import { resolve, relative, sep } from "node:path";
import { realpath } from "node:fs/promises";

export type WorkspaceResolution = { ok: true; absPath: string } | { ok: false; error: string };

// Resolve inputPath against workspaceRoot and ensure the real path stays inside the root.
// Returns {ok:false,error} on escape; never throws.
export async function resolveWorkspacePath(workspaceRoot: string, inputPath: string): Promise<WorkspaceResolution> {
  const root = await safeRealpath(workspaceRoot);
  if (!root) return { ok: false, error: `workspace root not found: ${workspaceRoot}` };

  const candidate = resolve(root, inputPath);
  // Fast path: lexical containment before touching the filesystem.
  const rel = relative(root, candidate);
  if (rel.startsWith(`..${sep}`) || rel === `..`) {
    return { ok: false, error: `path escapes workspace: ${inputPath}` };
  }

  // If the candidate exists, verify its real path is still inside the root (symlink guard).
  const real = await safeRealpath(candidate);
  if (real !== undefined) {
    const realRel = relative(root, real);
    if (realRel.startsWith(`..${sep}`) || realRel === `..`) {
      return { ok: false, error: `path escapes workspace (symlink?): ${inputPath}` };
    }
    return { ok: true, absPath: real };
  }
  return { ok: true, absPath: candidate };
}

async function safeRealpath(p: string): Promise<string | undefined> {
  try {
    return await realpath(p);
  } catch {
    return undefined;
  }
}
```

- [ ] **Step 4: run → passes.** `pnpm --filter @wudao-org/core exec tsc --noEmit` clean.
- [ ] **Step 5: commit** `feat(core): workspace path-safety helper (M2)`.

---

## Task 2: `write_file` tool

**Files:** Create `packages/core/src/tools/write-file.ts`; Create `packages/core/tests/write-file.test.ts`.

**Interfaces:**
- Produces: `createWriteFileTool(options: { workspaceRoot: string }): Tool` — name `"write_file"`, params `{ path: string; content: string }` (required), NOT read-only. Writes UTF-8 (overwrites). Uses `resolveWorkspacePath`; on escape → `{content, isError:true}`.

- [ ] **Step 1: failing test `tests/write-file.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWriteFileTool } from "../src/tools/write-file.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("write_file", () => {
  it("writes content to a file inside the workspace", async () => {
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "out.txt", content: "hello" });
    expect(res.isError).toBeFalsy();
    expect(await readFile(join(root, "out.txt"), "utf8")).toBe("hello");
  });
  it("is not read-only", () => {
    expect(createWriteFileTool({ workspaceRoot: root }).isReadOnly?.({ path: "a", content: "" })).toBe(false);
  });
  it("rejects a path that escapes the workspace", async () => {
    const tool = createWriteFileTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "../evil.txt", content: "x" });
    expect(res.isError).toBe(true);
  });
});
```

- [ ] **Step 2: run → fails.**
- [ ] **Step 3: implement `src/tools/write-file.ts`**

```ts
import { writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { mkdir } from "node:fs/promises";
import { buildTool } from "../tool.js";
import { resolveWorkspacePath } from "./workspace.js";

export function createWriteFileTool(options: { workspaceRoot: string }) {
  return buildTool({
    name: "write_file",
    description: "Create or overwrite a file with the given UTF-8 content. Path must be inside the workspace.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path inside the workspace." },
        content: { type: "string", description: "Full file contents to write." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    async execute({ path, content }) {
      const resolved = await resolveWorkspacePath(options.workspaceRoot, path as string);
      if (!resolved.ok) return { content: resolved.error, isError: true };
      try {
        await mkdir(dirname(resolved.absPath), { recursive: true });
        await writeFile(resolved.absPath, content as string, "utf8");
        return { content: `wrote ${path}` };
      } catch (err) {
        return { content: `write_file failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
  });
}
```

- [ ] **Step 4: run → passes.** tsc clean.
- [ ] **Step 5: commit** `feat(core): write_file tool (M2)`.

---

## Task 3: `edit` tool

**Files:** Create `packages/core/src/tools/edit.ts`; Create `packages/core/tests/edit.test.ts`.

**Interfaces:**
- Produces: `createEditTool(options: { workspaceRoot: string }): Tool` — name `"edit"`, params `{ path: string; old_string: string; new_string: string }`. Replaces the FIRST occurrence of `old_string` with `new_string`. Errors: file missing, `old_string` not found, `old_string` not unique (appears >1×) → all become `isError:true`. Bounded by workspace.

- [ ] **Step 1: failing test `tests/edit.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEditTool } from "../src/tools/edit.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); await writeFile(join(root, "f.txt"), "foo bar foo"); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("edit", () => {
  it("replaces a unique occurrence", async () => {
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "f.txt", old_string: "bar", new_string: "baz" });
    expect(res.isError).toBeFalsy();
    expect(await readFile(join(root, "f.txt"), "utf8")).toBe("foo baz foo");
  });
  it("errors when old_string is not unique", async () => {
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "f.txt", old_string: "foo", new_string: "x" });
    expect(res.isError).toBe(true);
  });
  it("errors when old_string is absent", async () => {
    const tool = createEditTool({ workspaceRoot: root });
    const res = await tool.execute({ path: "f.txt", old_string: "nope", new_string: "x" });
    expect(res.isError).toBe(true);
  });
});
```

- [ ] **Step 2: run → fails.**
- [ ] **Step 3: implement `src/tools/edit.ts`**

```ts
import { readFile, writeFile } from "node:fs/promises";
import { buildTool } from "../tool.js";
import { resolveWorkspacePath } from "./workspace.js";

export function createEditTool(options: { workspaceRoot: string }) {
  return buildTool({
    name: "edit",
    description: "Replace the first occurrence of old_string with new_string in a file. old_string must be unique.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string" },
        old_string: { type: "string" },
        new_string: { type: "string" },
      },
      required: ["path", "old_string", "new_string"],
      additionalProperties: false,
    },
    async execute({ path, old_string, new_string }) {
      const resolved = await resolveWorkspacePath(options.workspaceRoot, path as string);
      if (!resolved.ok) return { content: resolved.error, isError: true };
      try {
        const content = await readFile(resolved.absPath, "utf8");
        const oldStr = old_string as string;
        const first = content.indexOf(oldStr);
        if (first === -1) return { content: `edit failed: old_string not found in ${path}`, isError: true };
        if (content.indexOf(oldStr, first + 1) !== -1) return { content: `edit failed: old_string is not unique in ${path}`, isError: true };
        const updated = content.slice(0, first) + (new_string as string) + content.slice(first + oldStr.length);
        await writeFile(resolved.absPath, updated, "utf8");
        return { content: `edited ${path}` };
      } catch (err) {
        return { content: `edit failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    },
  });
}
```

- [ ] **Step 4: run → passes.** tsc clean.
- [ ] **Step 5: commit** `feat(core): edit tool (M2)`.

---

## Task 4: `run_command` tool

**Files:** Create `packages/core/src/tools/run-command.ts`; Create `packages/core/tests/run-command.test.ts`.

**Interfaces:**
- Produces: `createRunCommandTool(options: { workspaceRoot: string; timeoutMs?: number; maxOutputBytes?: number }): Tool` — name `"run_command"`, params `{ command: string }`. Runs the command via `child_process.exec` with `cwd = workspaceRoot`, `timeout` (default 30000), captures stdout+stderr, truncates to `maxOutputBytes` (default 65536). Returns `{content: "$ command\n<combined output>\n[exit N]"}` (isError true if exit code != 0). NOT bounded by resolveWorkspacePath (commands are arbitrary) but cwd is the workspace.

- [ ] **Step 1: failing test `tests/run-command.test.ts`**

```ts
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunCommandTool } from "../src/tools/run-command.js";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "ws-")); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("run_command", () => {
  it("runs a command and returns stdout", async () => {
    const tool = createRunCommandTool({ workspaceRoot: root });
    const res = await tool.execute({ command: "node -e \"process.stdout.write('hi')\"" });
    expect(res.isError).toBeFalsy();
    expect(res.content).toContain("hi");
  });
  it("flags a non-zero exit as isError", async () => {
    const tool = createRunCommandTool({ workspaceRoot: root });
    const res = await tool.execute({ command: "node -e \"process.exit(3)\"" });
    expect(res.isError).toBe(true);
    expect(res.content).toMatch(/exit 3/);
  });
  it("runs with cwd = workspaceRoot", async () => {
    const tool = createRunCommandTool({ workspaceRoot: root });
    const res = await tool.execute({ command: "node -e \"process.stdout.write(process.cwd())\"" });
    expect(res.content).toContain(root);
  });
});
```

- [ ] **Step 2: run → fails.**
- [ ] **Step 3: implement `src/tools/run-command.ts`**

```ts
import { exec } from "node:child_process";
import { buildTool } from "../tool.js";

export function createRunCommandTool(options: { workspaceRoot: string; timeoutMs?: number; maxOutputBytes?: number }) {
  const timeoutMs = options.timeoutMs ?? 30_000;
  const maxOutputBytes = options.maxOutputBytes ?? 65_536;
  return buildTool({
    name: "run_command",
    description: "Run a shell command in the workspace. Returns combined stdout+stderr and the exit code.",
    parameters: {
      type: "object",
      properties: { command: { type: "string", description: "The shell command to run." } },
      required: ["command"],
      additionalProperties: false,
    },
    async execute({ command }) {
      return new Promise((resolveP) => {
        exec(command as string, { cwd: options.workspaceRoot, timeout: timeoutMs, maxBuffer: maxOutputBytes }, (err, stdout, stderr) => {
          const combined = `${stdout}${stderr ? (stdout ? "\n" : "") + stderr : ""}`.slice(0, maxOutputBytes);
          const code = err ? (err as NodeJS.ErrnoException & { code?: number }).code ?? 1 : 0;
          const text = `$ ${command as string}\n${combined}\n[exit ${code}]`;
          resolveP({ content: text, isError: code !== 0 });
        });
      });
    },
  });
}
```

- [ ] **Step 4: run → passes.** tsc clean.
- [ ] **Step 5: commit** `feat(core): run_command tool (M2)`.

---

## Task 5: Barrel exports + wire tools into the CLI

**Files:** Modify `packages/core/src/index.ts`; Modify `packages/cli/src/index.ts`.

- [ ] **Step 1: `packages/core/src/index.ts`** — add to the existing tool exports:

```ts
export { resolveWorkspacePath } from "./tools/workspace.js";
export { createWriteFileTool } from "./tools/write-file.js";
export { createEditTool } from "./tools/edit.js";
export { createRunCommandTool } from "./tools/run-command.js";
```

- [ ] **Step 2: `packages/cli/src/index.ts`** — in `runReal`, replace `tools: [createReadFileTool()]` with a workspace-rooted set:

```ts
  const workspaceRoot = process.cwd();
  const state: AgentState = {
    systemPrompt: "You are wudao-harness, a coding agent. Use tools (read_file, write_file, edit, run_command) to accomplish the task, then answer concisely.",
    messages: [{ role: "user", content: prompt }],
    tools: [
      createReadFileTool(),
      createWriteFileTool({ workspaceRoot }),
      createEditTool({ workspaceRoot }),
      createRunCommandTool({ workspaceRoot }),
    ],
    status: "idle",
  };
```
Add the imports at the top: `import { runAgentLoop, createReadFileTool, createWriteFileTool, createEditTool, createRunCommandTool, type AgentState } from "@wudao-org/core";`

- [ ] **Step 3: build + test everything**

Run: `cd /Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness && pnpm build && pnpm test`
Expected: all packages build; core (now +12 tool/workspace tests) + providers (7) + cli (2) all green.

- [ ] **Step 4: commit** `feat(cli): wire write_file/edit/run_command tools into the CLI (M2)`.

---

## Self-Review

**1. Spec coverage:** workspace helper (T1), write_file (T2), edit (T3), run_command (T4), barrel + CLI wiring (T5). ✓
**2. Placeholder scan:** all code blocks complete; every run step has expected output. ✓
**3. Type consistency:** `Tool`/`buildTool` from `tool.js`, `resolveWorkspacePath` from `workspace.js`, all tool factories return `Tool`; CLI uses them via `@wudao-org/core` barrel. ✓

**Note:** No permission system yet (M8) — `run_command`/`write_file` run freely within the workspace. The CLI prints the tool calls in its trace so the user sees what happens. Acceptable for `试用`; permissions are a later milestone.
