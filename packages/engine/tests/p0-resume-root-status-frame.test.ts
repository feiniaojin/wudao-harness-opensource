// 用户报障 12-19（chip 随会话根刷新）引擎侧收口——resume 重放根后的**无条件
// 帧推送**。web 侧已钉 agentRoot 镜像跟随状态帧（p0-chip-follows-agentroot-
// frame）；但 resumeFn 的根重放块（persistence.ts）直接写 agentWorkspaceRoot
// 后没有自己的 emit——重放后的首帧此前只靠 refreshGitBranch 的异步读触发
// （branch 值变化才 emit）。两个根分支名相同或都非 git 时**零帧**，web 的
// 监听收不到新 agentRoot，chip 停在旧工作区。对照：applyAgentRoot（切根各
// 缝，agent-driver.ts 尾）与 /clear 轮换对齐（routedSubmit case "clear" 尾
// 的 emit）都在根移动后无条件 emit——本文件把 resume 补齐成同款闭环：
//   1. 重放移动了活根（agent_root 命中/无记录兜底回落 bootRoot）→ 状态帧
//      必达（本测夹具全程非 git——refreshGitBranch 恒 null→null 零帧，钉的
//      正是「不靠 branch 变化」的确定性）；
//   2. 同根 resume → 零多余帧（值不变零帧纪律，255 同形）。
import { describe, it, expect } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, createScriptedModel } from "@wudao-org/core";
import type { SessionEntry, ModelClient, ModelInput } from "@wudao-org/core";
import { AGENT_ROOT_ENTRY_TYPE, WORKSPACE_ROOT_ENTRY_TYPE } from "../src/services/session-list.js";
import { summarizeToolCall } from "../src/services/log.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import type { AgentDriver } from "../src/driver/agent-driver.js";
import type { DriverStatus } from "../src/driver/types.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

async function tmpSessions(): Promise<{ root: string; dir: string; cleanup: () => Promise<void> }> {
  const root = await mkdtemp(join(tmpdir(), "wudao-p0-frame-"));
  const dir = join(root, ".wudao", "sessions");
  await mkdir(dir, { recursive: true });
  return { root, dir, cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) };
}

const wsRoot = (root: string): SessionEntry => ({ type: WORKSPACE_ROOT_ENTRY_TYPE, data: { root } });
const agentRoot = (path: string): SessionEntry => ({ type: AGENT_ROOT_ENTRY_TYPE, data: { path, at: "2026-12-19T00:00:00.000Z" } });

/** 一个带首条 user 消息 + 可选附加条目的会话文件。 */
async function seedSession(dir: string, id: string, extras: readonly SessionEntry[] = []): Promise<void> {
  const store = createJsonlSessionStore(dir);
  await store.append(id, { role: "user", content: `prompt for ${id}` });
  for (const e of extras) await store.appendEntry(id, e);
}

async function makeDriver(root: string): Promise<AgentDriver> {
  const scripted = createScriptedModel([{ role: "assistant", content: "ok" }]);
  const model: ModelClient = {
    generate: (input: ModelInput) => scripted.generate(input),
  };
  return createAgentDriver({
    systemPrompt: "s",
    summarize: summarizeToolCall,
    model,
    tools: [],
    workspaceRoot: root,
  });
}

describe("resume 重放根 → 状态帧必达（用户报障 12-19 引擎侧收口）", () => {
  it("agent_root 命中的换根 resume：重放后状态帧携带新 agentRoot（非 git 夹具——不靠 branch 变化）", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-p0-frame-b-"));
    const driver = await makeDriver(a);
    const frames: DriverStatus[] = [];
    driver.subscribe(() => frames.push(driver.getStatus()));
    try {
      await seedSession(dir, "sB", [wsRoot(a), agentRoot(b)]);
      expect(driver.getStatus().agentRoot).toBe(a); // 重放前：活根=启动根 A
      // resume 采纳 sB：活根 B（agent_root 真命中）。两个临时目录都非 git
      // ——refreshGitBranch 恒 null→null 零 emit，帧只能来自重放块自己的 emit。
      const outcome = await driver.resume("sB");
      expect(outcome.ok).toBe(true);
      await until(() => frames.some((f) => f.agentRoot === b), "resume replay frame carries the new agentRoot");
      expect(driver.getStatus().agentRoot).toBe(b);
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("P0-5 兜底形（无记录老会话）：活根已切 B 后 resume → 回落 bootRoot 的帧同样必达", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const b = await mkdtemp(join(tmpdir(), "wudao-p0-frame-b2-"));
    const driver = await makeDriver(a);
    const frames: DriverStatus[] = [];
    driver.subscribe(() => frames.push(driver.getStatus()));
    try {
      await seedSession(dir, "legacy"); // 无任何根条目
      const sw = await driver.agentRootSwitch(b); // 确认卡路径把活根显式切到 B
      expect(sw.applied).toBe(true);
      await until(() => frames.some((f) => f.agentRoot === b), "switch frame", 1000);
      // B 上下文点开无记录老会话：P0-5 兜底回落 bootRoot（A）——移动 B→A，
      // 帧必须携带 A（web 的 chip 显示「默认空间」靠它）。
      const outcome = await driver.resume("legacy");
      expect(outcome.ok).toBe(true);
      await until(() => frames.some((f) => f.agentRoot === a), "fallback frame carries bootRoot");
      expect(driver.getStatus().agentRoot).toBe(a);
    } finally {
      await cleanup();
      await rm(b, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("同根 resume：零多余换根帧（值不变零帧纪律）", async () => {
    const { root: a, dir, cleanup } = await tmpSessions();
    const driver = await makeDriver(a);
    const frames: DriverStatus[] = [];
    driver.subscribe(() => frames.push(driver.getStatus()));
    try {
      await seedSession(dir, "sA", [agentRoot(a)]); // 会话根 == 当前活根
      const outcome = await driver.resume("sA");
      expect(outcome.ok).toBe(true);
      await wait(120); // 让任何潜在的重放帧有机会落地
      // 根维度纪律：零异根帧（换会话帧与本 emit 都不带别的根；帧数不钉——
      // 并发的模型/档位重放车道在同 resume 尾有无条件 emit，帧数归它管）。
      expect(frames.some((f) => f.agentRoot !== a && f.agentRoot !== undefined)).toBe(false);
      expect(driver.getStatus().agentRoot).toBe(a);
    } finally {
      await cleanup();
    }
  });
});
