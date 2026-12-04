// 2026-12-01 凭证删除失效弧 — 接线层：settingsDeleteCredential 的 withSettingsOps
// 包装必须 (a) 删除前快照被删 provider 的 Key 值，(b) 删除成功后按该值调
// driver.revokeCredentialKeys，(c) 命中在飞会话则 interrupt，(d) 刷新状态。
//
// Hermeticity: mock credentials 的写盘/读盘 + registry 的 overlay 删除，全部
// 走内存——Windows 沙箱会 EPERM 拦 writePrivateFile。driver 用记录调用的
// fake，直接观察接线是否发生。
import { describe, it, expect, vi, beforeEach } from "vitest";

// 内存凭证：read 返回 mockCreds，delete 按 id 移除并返回 removed。
let mockCreds: Record<string, string> = {};
vi.mock("../src/credentials.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/credentials.js")>();
  return {
    ...orig,
    readCredentialsFile: vi.fn(async () => ({ ...mockCreds })),
    deleteProviderKey: vi.fn(async (id: string) => {
      const removed = Object.hasOwn(mockCreds, id);
      delete mockCreds[id];
      return { path: "", keyCount: Object.keys(mockCreds).length, removed };
    }),
  };
});

// registry overlay 删除走内存（不写 providers.json）。
vi.mock("../src/provider-registry-ops.js", async (importOriginal) => {
  const orig = await importOriginal<typeof import("../src/provider-registry-ops.js")>();
  return {
    ...orig,
    createProviderRegistryOps: () => ({
      settingsDeleteProviderOverlay: vi.fn(async () => ({ ok: true, deleted: false })),
      settingsSaveProvider: vi.fn(async () => ({ ok: true })),
      settingsDeleteProvider: vi.fn(async () => ({ ok: true, deleted: false })),
      settingsListModels: vi.fn(async () => []),
    }),
  };
});

import { withSettingsOps } from "../src/driver/settings-ops.js";
import type { AgentDriver } from "../src/driver/contract.js";
import type { UiDriverPort } from "../src/driver/settings-ops.js";

function fakeDriver(opts: { revokeReturns?: boolean; liveProvider?: string } = {}) {
  const calls = { revoke: [] as string[][], interrupt: 0, refresh: 0 };
  const driver = {
    getStatus: () => ({ model: { provider: opts.liveProvider ?? "deepseek" }, busy: false }),
    getHistory: () => [],
    subscribe: () => () => {},
    onHistory: () => () => {},
    onLoopEvent: () => () => {},
    getEffort: () => undefined,
    getLanguage: () => undefined,
    revokeCredentialKeys: (keys: readonly string[]) => {
      calls.revoke.push([...keys]);
      return opts.revokeReturns ?? true;
    },
    interrupt: () => { calls.interrupt += 1; },
    refreshStatus: () => { calls.refresh += 1; },
  } as unknown as AgentDriver;
  return { driver, calls };
}

function port(driver: AgentDriver): UiDriverPort {
  return withSettingsOps(driver, {
    env: { WUDAO_GLOBAL_HOME: "D:/ai-all-project/herness-dev/wudao-harness-opensource/.test-tmp/revoke-wiring" },
    workspaceRoot: "D:/ai-all-project/herness-dev/wudao-harness-opensource/.test-tmp/revoke-wiring",
    rescan: async () => ({ skills: 0, plugins: 0, hooks: 0 }),
  });
}

describe("settingsDeleteCredential 接线 — 删 Key 即让 live 会话失效", () => {
  beforeEach(() => { mockCreds = {}; });

  it("删除 live provider 的 Key → 快照旧值、按值 revoke、命中则 interrupt、刷新状态", async () => {
    mockCreds = { deepseek: "sk-ds-live", glm: "sk-glm-own" };
    const { driver, calls } = fakeDriver({ revokeReturns: true });
    const p = port(driver);

    const out = await p.settingsDeleteCredential("deepseek");

    expect(out).toMatchObject({ provider: "deepseek", keyDeleted: true, liveSessionInvalidated: true });
    // 只传被删的那一个 Key 值——glm 的 Key 绝不进 revoke（删 ds 不动 glm）。
    expect(calls.revoke).toEqual([["sk-ds-live"]]);
    expect(calls.interrupt).toBe(1);
    expect(calls.refresh).toBe(1);
  });

  it("删除的 Key 不在 live 会话里（revoke 返回 false）→ 不 interrupt，仍刷新", async () => {
    mockCreds = { deepseek: "sk-ds-stale" };
    const { driver, calls } = fakeDriver({ revokeReturns: false });
    const p = port(driver);

    const out = await p.settingsDeleteCredential("deepseek");

    expect(out.liveSessionInvalidated).toBe(false); // 回执如实：其他会话没受影响
    expect(calls.revoke).toEqual([["sk-ds-stale"]]);
    expect(calls.interrupt).toBe(0); // 没命中在飞会话，不打断别人
    expect(calls.refresh).toBe(1);
  });

  it("重复删除（Key 已不在）→ 不 revoke、不 interrupt", async () => {
    mockCreds = {};
    const { driver, calls } = fakeDriver();
    const p = port(driver);

    const out = await p.settingsDeleteCredential("deepseek");

    expect(out).toMatchObject({ keyDeleted: false, liveSessionInvalidated: false });
    expect(calls.revoke).toEqual([]);
    expect(calls.interrupt).toBe(0);
  });
});
