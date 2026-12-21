// 采纳缝行为契约测试族（2026-12-21 review 待建之首，R1 根因的机器守卫）：
// 同一夹具（带 provider_change/model_change/agent_root 条目的会话）过全部
// 公开采纳入口——①boot 带史构造 ②车道 open ③resume op——三处断言同一
// 契约：**任何路径持有带史会话，其运行时=该会话条目的重放值**（wudao-video
// 事故的根因就是车道构造不走缝）。新增采纳入口时必须在此挂同款钉。
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, repairOrphanedToolCalls, applyLatestSummaryWindow, resumeChain, activeBranchLeafKey } from "@wudao-org/core";
import type { ModelClient, ModelInput, AgentMessage } from "@wudao-org/core";
import { createDriverSession } from "../src/driver/session-engine.js";
import type { DriverSession, DriverSessionOptions } from "../src/driver/session-engine.js";
import { createLaneManager } from "../src/driver/lane-manager.js";

const config = { apiKey: "t", baseURL: "http://127.0.0.1:1/v1", model: "boot-model" } as DriverSessionOptions["config"];
const cap: ModelClient = { async generate(_i: ModelInput) { return { role: "assistant", content: "ok", stopReason: "end_turn" }; } };

const sessions: DriverSession[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});

/** 夹具：provider glm-5.3 + 活根 /work/fix-root 的带史会话。 */
async function seed(root: string, id: string): Promise<void> {
  const store = createJsonlSessionStore(join(root, ".wudao", "sessions"));
  await store.append(id, { role: "user", content: "老会话" });
  await store.appendEntry(id, { type: "provider_change", provider: "glm-code", model: "glm-5.3", from: "workbuddy", at: new Date().toISOString() });
  await store.appendEntry(id, { type: "agent_root", data: { path: "/work/fix-root", at: new Date().toISOString() } });
}

const loadedWindow = async (root: string, id: string): Promise<{ history: AgentMessage[]; entries: Awaited<ReturnType<ReturnType<typeof createJsonlSessionStore>["loadSessionEntries"]>> }> => {
  const store = createJsonlSessionStore(join(root, ".wudao", "sessions"));
  const entries = await store.loadSessionEntries(id);
  const msgs = entries.filter((e): e is AgentMessage => "role" in e);
  return { history: repairOrphanedToolCalls(applyLatestSummaryWindow(resumeChain(msgs, activeBranchLeafKey(entries)))), entries };
};

const base = (root: string): DriverSessionOptions => ({ config, workspaceRoot: root, contextWindowTokens: 64_000, modelOverride: cap, tools: [] });

describe("采纳缝契约——任何路径持有带史会话，运行时=条目重放值", () => {
  it("① boot 带史构造（session.ts 兜底补读）", async () => {
    const root = mkdtempSync(join(tmpdir(), "adopt-boot-")); roots.push(root);
    await seed(root, "adopt-1");
    const { history } = await loadedWindow(root, "adopt-1");
    const session = await createDriverSession({ ...base(root), sessionId: "adopt-1", resumeHistory: history });
    sessions.push(session);
    const st = session.driver.getStatus() as { model?: { label?: string }; agentRoot?: string };
    expect(st.model?.label).toBe("glm-5.3");
    expect(st.agentRoot).toBe("/work/fix-root");
  });

  it("② 车道 open（构造期同步重放）", async () => {
    const root = mkdtempSync(join(tmpdir(), "adopt-lane-")); roots.push(root);
    await seed(root, "adopt-2");
    const main = await createDriverSession({ ...base(root), sessionId: "main-s" });
    sessions.push(main);
    const lm = createLaneManager({ main, base: base(root) });
    const side = await lm.open("adopt-2");
    const st = side.getStatus() as { model?: { label?: string }; agentRoot?: string };
    expect(st.model?.label).toBe("glm-5.3");
    expect(st.agentRoot).toBe("/work/fix-root");
  });

  it("③ resume op（运行时采纳重放缝）", async () => {
    const root = mkdtempSync(join(tmpdir(), "adopt-resume-")); roots.push(root);
    await seed(root, "adopt-3");
    const session = await createDriverSession({ ...base(root), sessionId: "fresh-boot" });
    sessions.push(session);
    const r = await session.driver.resume("adopt-3");
    expect(r.ok).toBe(true);
    const st = session.driver.getStatus() as { model?: { label?: string }; agentRoot?: string };
    expect(st.model?.label).toBe("glm-5.3");
    expect(st.agentRoot).toBe("/work/fix-root");
  });
});
