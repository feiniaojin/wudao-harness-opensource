// M53 §5 — the tool-description audit's token budget: the six audited core
// tools (read_file/edit/run_script/glob/grep/task) carry examples + negative
// boundaries, but the TOTAL description budget stays sane (every byte rides
// every request's tool array — prefix-cache payload).
import { describe, expect, it } from "vitest";
import { createReadFileTool } from "../src/tools/read-file.js";
import { createEditTool } from "../src/tools/edit.js";
import { createRunScriptTool } from "../src/tools/run-script.js";
import { createGlobTool } from "../src/tools/glob.js";
import { createGrepTool } from "../src/tools/grep.js";
import { createTaskTool } from "../src/tools/task.js";

/** The audit's ceiling: the six descriptions together must stay under this
 *  (they were ~2.0k before M53 §5; examples + negative boundaries may add at
 *  most ~1.2k total). ω99-30 (F): +120 for glob's one-sentence dot-dir
 *  semantics note (the sanctioned release-time append — pattern-as-intent
 *  must be legible to the model, and a hidden reachability rule it cannot
 *  read is a trap it cannot avoid). 137 B3: +180 for read_file's rev
 *  sentence + example (historical reads without checkout — the capability
 *  must be legible to the model or it shells out to git instead). 139 D12:
 *  +150 for edit's NFC/NFD sentence (a model that wrote decomposed accents
 *  must know the match ladder forgives it — otherwise it assumes strict
 *  bytes and burns a round-trip re-reading the file). 2026-12-28 上下文收集弧：
 *  +523 for grep 的参数面描述（path/glob/output_mode/context/case_insensitive/head_limit + 截断提示；
 *  实测 grep 描述 415→938，六工具总和 4648→5171，预算 5171+50=5221）。
 * 2026-12-28 上下文收集弧 2：+88 for glob 的 path 参数与截断提示描述
 *  （实测 glob 描述 482→570，六工具总和 5171→5259，预算 5259+50=5309）。
 * 2026-12-28 上下文收集弧 4：+89 for read_file 的行号与并行读描述
 *  （实测 read_file 描述 939→1028，六工具总和 5259→5348，预算 5348+50=5398）。
 * 2026-12-31 读文件 token 效率弧：+130 for read_file 的 N\t 行号、2000 字符单行截断与可执行续读 trailer 描述
 *  （实测 read_file 描述 1028→1158，六工具总和 5348→5478，预算 5478+50=5528）。
 *  M24 declaration — tool description bytes change = ONE cross-version cold
 *  turn (cold turn expected); frozen within a session. */
const TOTAL_DESCRIPTION_BUDGET_CHARS = 5_528;

describe("tool description audit budget (M53 §5)", () => {
  const tools = [
    createReadFileTool({ workspaceRoot: "/ws" }),
    createEditTool({ workspaceRoot: "/ws" }),
    createRunScriptTool({ workspaceRoot: "/ws" }),
    createGlobTool({ workspaceRoot: "/ws" }),
    createGrepTool({ workspaceRoot: "/ws" }),
    createTaskTool({ registry: { status: () => [], spawn: (() => { throw new Error("unused"); }) as never, abortAll: () => {}, awaitAgents: (() => Promise.resolve([])) as never } as never }),
  ];
  const byName = new Map(tools.map((t) => [t.name, t.description]));

  it("each audited tool has an Example and a negative boundary (Do NOT)", () => {
    for (const name of ["read_file", "edit", "run_script", "glob", "grep", "task"]) {
      const d = byName.get(name) ?? "";
      expect(d.length, `${name} description exists`).toBeGreaterThan(0);
      expect(d, `${name} carries a real example`).toContain("Example:");
      expect(d, `${name} names its negative boundary`).toContain("Do NOT");
    }
  });

  it("the six descriptions together stay inside the budget", () => {
    const total = [...byName.values()].reduce((n, d) => n + d.length, 0);
    expect(total).toBeLessThanOrEqual(TOTAL_DESCRIPTION_BUDGET_CHARS);
  });
});
