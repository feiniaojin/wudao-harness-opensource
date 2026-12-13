// round5 采纳（hive 凭据预检）：扇出（2+ 并发子代理）前做一次阻塞式
// 凭据预检——max_tokens=1 的最小请求；auth 类失败（401/403）立即向父层
// 返回一个错误，不再扇出 N 个各自失败的孩子。单孩子派生零开销。
// 直接调 executeTask（导出供测试），registry 全 mock —— 全确定性、零网络。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type { ModelClient, ModelInput, AgentStatusInfo } from "@wudao-org/core";
import { BUILTIN_ROLES } from "@wudao-org/core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeTask } from "../src/agents/task-tool.js";
import { resetCredentialPreflightMemoForTests } from "../src/agents/task-tool-support.js";

/** auth 失败模型：每次 generate 都抛 401（带 status 字段的 provider 形状）。 */
function authFailModel() {
  const inputs: ModelInput[] = [];
  const model: ModelClient = {
    async generate(input) {
      inputs.push(input);
      throw Object.assign(new Error("401 invalid api key"), { status: 401 });
    },
  };
  return { model, inputs };
}

/** 网络失败模型：非 auth 类（500，无 status 字段）——预检不拦。 */
function netFailModel() {
  const inputs: ModelInput[] = [];
  const model: ModelClient = {
    async generate(input) {
      inputs.push(input);
      throw new Error("socket hang up");
    },
  };
  return { model, inputs };
}

function okModel() {
  const inputs: ModelInput[] = [];
  const model: ModelClient = {
    async generate(input) {
      inputs.push(input);
      return { role: "assistant", content: "hi" };
    },
  };
  return { model, inputs };
}

interface RegistryMock {
  spawns: number;
  statusList: { id: string; role: string; status: "queued" | "running" | "done" | "failed" | "aborted" }[];
}

function mockRegistry(statusList: RegistryMock["statusList"]) {
  const m: RegistryMock = { spawns: 0, statusList };
  return {
    mock: m,
    registry: {
      spawn: () => {
        m.spawns += 1;
        return {
          id: "bg-9",
          done: Promise.resolve({ ok: true, report: "child report", id: "child-1", role: "worker" }),
          warnings: [] as string[],
        };
      },
      status: () => m.statusList as unknown as readonly AgentStatusInfo[],
      awaitAgents: async () => [],
      cancel: () => true,
      abortAll: () => {},
      steer: () => {},
    },
  };
}

let root: string;
let origCwd: string;

beforeEach(async () => {
  resetCredentialPreflightMemoForTests();
  root = await mkdtemp(join(tmpdir(), "cred-preflight-"));
  origCwd = process.cwd();
  process.chdir(root);
});
afterEach(async () => {
  process.chdir(origCwd);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function makeCtx(model: ModelClient, registry: any) {
  let counter = 0;
  const dispatches = new Map<string, { settled: boolean }>();
  return {
    model,
    allTools: [],
    registry,
    workspaceRoot: root,
    runId: "run-1",
    statsPath: join(root, "stats.json"),
    roster: async () => ({ profiles: new Map(Object.entries(BUILTIN_ROLES)), shadowed: [] }),
    hasNudged: () => false,
    markNudged: () => {},
    nextCallId: () => `t-${++counter}`,
    recordDispatch: (callId: string, info: { settled: boolean }) => void dispatches.set(callId, info),
    getDispatch: (callId: string) => dispatches.get(callId),
    settleDispatch: (callId: string) => {
      const d = dispatches.get(callId);
      if (d !== undefined) d.settled = true;
    },
  };
}

const FANOUT_ARGS = { prompt: "做点事", description: "d", background: true };

describe("凭据预检 —— 扇出失败放大消除", () => {
  it("已有 2 个孩子在飞（本次是第 3+ 个）+ auth 失败 → 返回 1 个错误，0 个孩子被派生，预检恰好 1 次最小请求", async () => {
    const { model, inputs } = authFailModel();
    const { registry, mock } = mockRegistry([
      { id: "bg-0", role: "general-purpose", status: "running" },
      { id: "bg-1", role: "general-purpose", status: "queued" },
    ]);
    const r = await executeTask(FANOUT_ARGS, makeCtx(model, registry as never));
    expect(r.isError).toBe(true);
    expect(r.content).toContain("credential");
    expect(mock.spawns).toBe(0); // 没有孩子被派生
    expect(inputs).toHaveLength(1); // 恰一次预检
    expect(inputs[0]!.maxTokens).toBe(1); // 最小请求
    expect(inputs[0]!.messages[0]).toMatchObject({ role: "user", content: "hi" });
  });

  it("小扇出（0 或 1 个在飞）→ 不做预检：auth 失败也不在派生前拦截（孩子自己暴露错误）", async () => {
    // 0 在飞（单孩子）
    const zero = authFailModel();
    const rz = mockRegistry([]);
    const rzOut = await executeTask(FANOUT_ARGS, makeCtx(zero.model, rz.registry as never));
    expect(rz.mock.spawns).toBe(1); // 照常派生
    expect(zero.inputs).toHaveLength(0); // 零预检开销
    expect(rzOut.isError).toBeUndefined();
    // 1 在飞（第 2 个孩子——registry 的 overlap 常态车道，不预检）
    const one = authFailModel();
    const ro = mockRegistry([{ id: "bg-0", role: "general-purpose", status: "running" }]);
    const roOut = await executeTask(FANOUT_ARGS, makeCtx(one.model, ro.registry as never));
    expect(ro.mock.spawns).toBe(1);
    expect(one.inputs).toHaveLength(0);
    expect(roOut.isError).toBeUndefined();
  });

  it("非 auth 类失败（网络）→ 预检放行：孩子照常派生（fail-open，瞬时故障不拦扇出）", async () => {
    const { model, inputs } = netFailModel();
    const { registry, mock } = mockRegistry([
      { id: "bg-0", role: "general-purpose", status: "running" },
      { id: "bg-1", role: "general-purpose", status: "queued" },
    ]);
    const r = await executeTask(FANOUT_ARGS, makeCtx(model, registry as never));
    expect(mock.spawns).toBe(1);
    expect(inputs).toHaveLength(1);
    expect(r.isError).toBeUndefined();
  });

  it("预检成功 → 派生照常；TTL 内的第二次扇出不再重复预检（成功记忆）", async () => {
    const { model, inputs } = okModel();
    const { registry, mock } = mockRegistry([
      { id: "bg-0", role: "general-purpose", status: "running" },
      { id: "bg-1", role: "general-purpose", status: "queued" },
    ]);
    const r1 = await executeTask(FANOUT_ARGS, makeCtx(model, registry as never));
    expect(mock.spawns).toBe(1);
    expect(r1.isError).toBeUndefined();
    expect(inputs).toHaveLength(1);
    // 第二次扇出：成功结果被记忆，不再打模型。
    const r2 = await executeTask(FANOUT_ARGS, makeCtx(model, registry as never));
    expect(mock.spawns).toBe(2);
    expect(r2.isError).toBeUndefined();
    expect(inputs).toHaveLength(1);
  });
});
