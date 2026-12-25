// 2026-12-25 task-autocomplete 弧 T2——续跑判据纯函数的 7 钉（spec
// docs/superpowers/specs/2026-25-task-autocomplete-design.md §测试）。
import { describe, it, expect } from "vitest";
import { shouldTaskContinue, taskContinueMessage, isSubstantiveQuestion, TASK_CONTINUE_CAP } from "../src/loop/task-continue.js";
import type { AgentMessage } from "../src/types.js";

const u = (c: string): AgentMessage => ({ role: "user", content: c });
const a = (c: string): AgentMessage => ({ role: "assistant", content: c });
const board = (done: number, total: number): AgentMessage =>
  ({ role: "user", content: `[todo board ${done}/${total} done]\n☐ 待办甲\n◐ 进行乙\n☑ 已完成丙` });

const bigTask = [u("做完这三件事"), board(1, 3), a("做了第一件"), a("")];

describe("task-continue — 续跑判据（裁定 C：护盾联动）", () => {
  it("① auto 档：board 有 pending + 空 end_turn → 续，锚=首个未完项", () => {
    const v = shouldTaskContinue({ messages: bigTask, mode: "auto", pendingPermission: false, continueCount: 0 });
    expect(v.cont).toBe(true);
    expect(v.anchor).toContain("待办甲");
  });

  it("② workspace 档：空 end_turn → 续；实质提问 end_turn → 停", () => {
    expect(shouldTaskContinue({ messages: bigTask, mode: "workspace", pendingPermission: false, continueCount: 0 }).cont).toBe(true);
    const asking = [...bigTask.slice(0, -1), a("第一件做完了。需要你确认磁盘清理策略？")];
    expect(shouldTaskContinue({ messages: asking, mode: "workspace", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
    // auto 档同一形状照续（提问当报告收下）。
    expect(shouldTaskContinue({ messages: asking, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(true);
  });

  it("③ board 全 done + end_turn → 零注入（收工）", () => {
    const done = [u("做完这三件事"), board(3, 3), a("全部做完了")];
    expect(shouldTaskContinue({ messages: done, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
  });

  it("④ pendingPermission → 零注入（权限卡优先，两档同）", () => {
    expect(shouldTaskContinue({ messages: bigTask, mode: "auto", pendingPermission: true, continueCount: 0 }).cont).toBe(false);
    expect(shouldTaskContinue({ messages: bigTask, mode: "workspace", pendingPermission: true, continueCount: 0 }).cont).toBe(false);
  });

  it("⑤ board < 3 项 → 零注入（小任务不接管）", () => {
    const small = [u("做一下这两件事"), board(0, 2), a("")];
    expect(shouldTaskContinue({ messages: small, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
  });

  it("⑥ 连续 cap 次 → 停（防打转）", () => {
    expect(shouldTaskContinue({ messages: bigTask, mode: "auto", pendingPermission: false, continueCount: TASK_CONTINUE_CAP }).cont).toBe(false);
    expect(shouldTaskContinue({ messages: bigTask, mode: "auto", pendingPermission: false, continueCount: TASK_CONTINUE_CAP - 1 }).cont).toBe(true);
  });

  it("⑦ 尾非自然 end_turn（tool 尾/toolCalls 尾/user 尾）→ 零注入", () => {
    const toolTail: AgentMessage[] = [...bigTask.slice(0, -1), { role: "tool", toolCallId: "t1", name: "x", content: "r" }];
    expect(shouldTaskContinue({ messages: toolTail, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
    const callsTail: AgentMessage[] = [...bigTask.slice(0, -1), { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "x", arguments: {} }], stopReason: "tool_calls" }];
    expect(shouldTaskContinue({ messages: callsTail, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
    const userTail: AgentMessage[] = [...bigTask.slice(0, -1), u("继续")];
    expect(shouldTaskContinue({ messages: userTail, mode: "auto", pendingPermission: false, continueCount: 0 }).cont).toBe(false);
  });

  it("附：注入文案带锚；isSubstantiveQuestion 启发式钉", () => {
    expect(taskContinueMessage("待办甲")).toContain("待办甲");
    expect(taskContinueMessage(undefined)).toContain("todo board");
    expect(isSubstantiveQuestion("完成了吗？")).toBe(true);
    expect(isSubstantiveQuestion("需要你确认一下")).toBe(true);
    expect(isSubstantiveQuestion("第一件做完了，继续第二件")).toBe(false);
  });
});
