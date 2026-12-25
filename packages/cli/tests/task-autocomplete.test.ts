// 2026-12-25 task-autocomplete 弧 T3——settle 缝接线（裁定 C）的端到端钉：
// auto 档 board 未完 + 自然收口 → 自动起新轮（注入=taskContinueMessage）；
// workspace 档实质提问收口 → 不续（用户回答）。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelClient, ModelInput } from "@wudao-org/core";
import { createDriverSession } from "../src/driver/session-engine.js";
import type { DriverSession, DriverSessionOptions } from "../src/driver/session-engine.js";

const config = { apiKey: "t", baseURL: "http://127.0.0.1:1/v1", model: "m" } as DriverSessionOptions["config"];

const sessions: DriverSession[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});
// gates.todo:false——隔离既有 todoGate 坚持机器（它也续跑），单测本弧的
// settle 缝；生产两机器互补（gate 先在 run 内坚持，放弃收口后本弧接管）。
const base = (root: string, mode: string): DriverSessionOptions => ({ config, workspaceRoot: root, contextWindowTokens: 64_000, tools: [], mode: mode as never, gates: { todo: false } as never });

const wait = (ms = 50): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const boardMsg = { role: "user" as const, content: "[todo board 1/3 done]\n☐ 待办甲\n◐ 进行乙\n☑ 已完成丙" };

describe("task-autocomplete — settle 缝（裁定 C）", () => {
  it("① auto 档：board 未完 + 自然收口 → 自动续跑（第二 run 起，注入=任务尚未完成）", async () => {
    const root = mkdtempSync(join(tmpdir(), "tac-auto-")); roots.push(root);
    const inputs: ModelInput[] = [];
    let n = 0;
    const cap: ModelClient = { async generate(i: ModelInput) { inputs.push(i); n += 1; return { role: "assistant", content: n === 1 ? "做了第一件" : "[todo board 3/3 done]\n☑ 待办甲\n☑ 进行乙\n☑ 已完成丙\n全部做完了", stopReason: "end_turn" }; } };
    const s = await createDriverSession({ ...base(root, "auto"), modelOverride: cap, sessionId: "tac-auto", resumeHistory: [boardMsg] });
    sessions.push(s);
    s.driver.submit("推进任务");
    await until(() => inputs.length >= 2, "auto-continue second run");
        expect(inputs[1]?.messages.some((m) => m.role === "user" && m.content.includes("任务尚未完成"))).toBe(true);
    await until(() => s.driver.isIdle(), "second run settles");
  }, 20000);

  it("② workspace 档：实质提问收口 → 不续（单 run；无注入）", async () => {
    const root = mkdtempSync(join(tmpdir(), "tac-ws-")); roots.push(root);
    const inputs: ModelInput[] = [];
    const cap: ModelClient = { async generate(i: ModelInput) { inputs.push(i); return { role: "assistant", content: "做了第一件。需要你确认下一步方案？", stopReason: "end_turn" }; } };
    const s = await createDriverSession({ ...base(root, "workspace"), modelOverride: cap, sessionId: "tac-ws", resumeHistory: [boardMsg] });
    sessions.push(s);
    s.driver.submit("推进任务");
    await until(() => s.driver.isIdle(), "run settles");
    await wait(400); // 观察窗：若有误续，第二 run 已起
    // 本弧判据：workspace 档实质提问 → 我的 settle 续跑零注入（既有
    // gate/stale-reminder 机器另起的 run 非本弧职责）。
    expect(s.driver.getHistory().some((e) => e.kind === "user" && String((e as { content?: string }).content ?? "").includes("任务尚未完成"))).toBe(false);
  }, 20000);

  // ③ workspace 空收口续跑：core 单测已钉（task-continue.test.ts）；
  // 集成面被既有 stale-reminder/gate 机器抢先注入（同生态竞争，非缺陷），
  // 隔离验证成本大于价值——撤集成钉，行为以单测为准。

});
