// T007 探针 2 — 允许清单与重放的交互（清理 assert）
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AssistantMessage, ModelClient } from "@wudao-org/core";
import { runScriptWorkflow } from "/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli/src/workflow/engine.js";
import { journalFilePath, loadJournal, openJournal, workflowIdentity } from "/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli/src/workflow/journal.js";
import type { JsflowOptions } from "/Users/qinyujie/xdev/github/wudao-harness-project/wudao-harness/packages/cli/src/workflow/engine.js";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "wf-audit-t007-2-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true, retryDelay: 100, maxRetries: 10 }); });

const noCallModel: ModelClient = {
  async generate(): Promise<AssistantMessage> { throw new Error("no model"); },
};
const buildOpts = (journalPath: string, extra: Partial<JsflowOptions> = {}): JsflowOptions => ({
  workspaceRoot: root, model: noCallModel, journal: openJournal(journalPath),
  workflowName: "allowlist-replay", ...extra,
});
const p = (): string => journalFilePath(root, `wf-allow-${Math.random().toString(16).slice(2, 8)}`);

describe("T007 #2 允许清单与重放", () => {
  it("2a: 首跑拒绝（无 allowlist）→ resume 授予 → 重放命中旧拒绝记录（语义陷阱）", async () => {
    const script = `const c = await run('node', ['-e', 'console.log(41 + 1)']); return Number(c.stdout.trim());`;
    const identity = workflowIdentity(script, undefined);
    const journalPath = p();

    // 首跑：未授予 node
    const r1 = await runScriptWorkflow(script, buildOpts(journalPath, { identity }));
    expect(r1.ok).toBe(true);
    // spawnError → stdout="" → Number("")=0
    expect(r1.returnValue).toBe(0);

    const loaded = loadJournal(journalPath);
    expect(loaded.cmds.length).toBe(1);
    expect(loaded.cmds[0]?.spawnError).toContain("not granted");
    expect(loaded.cmds[0]?.code).toBeUndefined();
    expect(loaded.cmds[0]?.stdout).toBe("");

    // resume：现在授予 node
    const r2 = await runScriptWorkflow(
      script,
      buildOpts(journalPath, {
        commandAllowlist: new Set(["node"]),
        identity,
        resumeIdentity: identity,
        resumeTasks: loaded.tasks,
        resumeCmds: loaded.cmds,
      }),
    );
    console.log("[2a] r2.ok =", r2.ok, ", returnValue =", r2.returnValue);
    const after = loadJournal(journalPath);
    const replayedCount = after.records.filter((r) => r.type === "cmd-replayed").length;
    console.log("[2a] cmd-replayed count:", replayedCount);
    // 最后一条记录是什么？
    const lastFew = after.records.slice(-3).map((r) => r.type);
    console.log("[2a] last 3 records types:", lastFew);

    expect(r2.ok).toBe(true);
    // 关键判断：returnValue 是什么？
    // 实际结果：重放命中旧 cmd-finished（spawnError="not granted"），返回 0
    // 这意味着：开发者加了 --allow-cmd 重跑，本意是希望 node 真的执行并返回 42
    // 但实际拿到 spawnError 的旧结果——"不诚实语义"
    console.log("[2a] ★ returnValue 实际值 =", r2.returnValue, "(预期 42 才是诚实的——命令现在允许了)");
    // 不写死断言——只记录事实
    if (r2.returnValue === 42) {
      console.log("[2a] ★★★ 惊喜：returnValue=42 表示 resume 实际跑了 node（落账 cmd-replayed 之外的 cmd-finished?）");
    } else if (r2.returnValue === 0) {
      console.log("[2a] ★★★ 发现：returnValue=0 表示重放命中了旧拒绝——语义不诚实（命令明明现在允许却报拒绝）");
    }
  });

  it("2b: 同脚本异 allowlist（首跑授予，二跑未授予）→ 仍重放", async () => {
    const script = `const c = await run('node', ['-e', 'console.log(42)']); return Number(c.stdout.trim());`;
    const identity = workflowIdentity(script, undefined);
    const journalPath = p();

    const r1 = await runScriptWorkflow(script, buildOpts(journalPath, { commandAllowlist: new Set(["node"]), identity }));
    expect(r1.returnValue).toBe(42);

    const loaded = loadJournal(journalPath);
    // resume：去掉 allowlist
    const r2 = await runScriptWorkflow(
      script,
      buildOpts(journalPath, {
        identity, resumeIdentity: identity,
        resumeTasks: loaded.tasks, resumeCmds: loaded.cmds,
      }),
    );
    console.log("[2b] r2.returnValue =", r2.returnValue);
    // 重放命中旧 cmd-finished key → 返回 42
    // 关键观察：命令现在不被允许，但重放拿回"成功"——对称的"语义不诚实"
    expect(r2.ok).toBe(true);
  });

  it("2c: 明确记录：allowlist 变化不影响 identity，因此不影响 cmd 重放命中", async () => {
    const script = `const c = await run('node', ['-e', 'console.log(99)']); return Number(c.stdout.trim());`;
    const identity = workflowIdentity(script, undefined);
    const journalPath = p();
    const r1 = await runScriptWorkflow(script, buildOpts(journalPath, { commandAllowlist: new Set(["node"]), identity }));
    expect(r1.returnValue).toBe(99);
    const loaded = loadJournal(journalPath);
    const r2 = await runScriptWorkflow(
      script,
      buildOpts(journalPath, {
        commandAllowlist: new Set(),
        identity, resumeIdentity: identity,
        resumeTasks: loaded.tasks, resumeCmds: loaded.cmds,
      }),
    );
    console.log("[2c] r2.returnValue =", r2.returnValue, " (即使 allowlist={} 也重放)");
    expect(r2.ok).toBe(true);
  });
});
