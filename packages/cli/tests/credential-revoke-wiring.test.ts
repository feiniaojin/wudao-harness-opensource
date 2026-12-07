// 2026-12-01 凭证删除失效弧（OSS PR#5 eb560b49 语义移植适配，2026-12-07）—
// 接线层：settingsDeleteKey 的 withSettingsOps 包装必须 (a) 删除前快照被删
// provider 的 Key 值并调 driver.revokeCredentialKeys 探针命中，(b) 删除成功
// 后按命中 interrupt 在飞会话，(c) 刷新状态，(d) 回执如实带出
// liveSessionInvalidated。
//
// 适配注记：OSS 版 vi.mock 了 credentials/registry 模块（Windows 沙箱 EPERM
// 规避）；本引擎的 settings-ops 经 cli shim → @wudao-org/engine 内部相对
// import，mock shim 拦不到引擎侧调用。改用真实临时 home（macOS/Linux 无
// EPERM 面；同 settings-ops.test.ts 的既有形态）——顺带把真实文件往返也钉
// 进弧里。driver 用记录调用的 fake，直接观察接线是否发生。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withSettingsOps } from "../src/driver/settings-ops.js";
import type { AgentDriver } from "../src/driver/contract.js";
import type { UiDriverPort } from "@wudao-org/engine/protocol";
import { saveProviderKey } from "../src/credentials.js";

let home: string;
let root: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "wudao-revoke-wire-home-"));
  root = mkdtempSync(join(tmpdir(), "wudao-revoke-wire-root-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ WUDAO_GLOBAL_HOME: home, ...extra });

/** 记录调用的 fake driver：revoke 可配置返回值（命中/未命中两分支）。 */
function fakeDriver(opts: { revokeReturns?: boolean } = {}) {
  const calls = { revoke: [] as string[][], interrupt: 0, refresh: 0 };
  const driver = {
    getStatus: () => ({ model: { provider: "deepseek" }, busy: false }),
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
    env: env(),
    workspaceRoot: root,
    rescan: async () => ({ skills: 0, plugins: 0, hooks: 0 }),
  });
}

describe("settingsDeleteKey 接线 — 删 Key 即让 live 会话失效", () => {
  it("删除命中在飞会话的 Key → 删除前按快照值探针、命中则 interrupt、刷新状态、回执如实", async () => {
    const e = env();
    await saveProviderKey("deepseek", "sk-ds-live", e);
    await saveProviderKey("glm", "sk-glm-own", e);
    const { driver, calls } = fakeDriver({ revokeReturns: true });
    const p = port(driver);

    const out = await p.settingsDeleteKey?.("deepseek");

    expect(out).toMatchObject({ provider: "deepseek", deleted: true, liveSessionInvalidated: true });
    // 探针只带被删的那一个 Key 值（删除【前】的文件快照）——glm 的 Key
    // 绝不进探针（删 ds 不动 glm）。
    expect(calls.revoke).toEqual([["sk-ds-live"]]);
    expect(calls.interrupt).toBe(1);
    expect(calls.refresh).toBe(1);
  });

  it("删除的 Key 不在 live 会话里（探针未命中）→ 不 interrupt，仍刷新、回执如实报 false", async () => {
    const e = env();
    await saveProviderKey("deepseek", "sk-ds-stale", e);
    const { driver, calls } = fakeDriver({ revokeReturns: false });
    const p = port(driver);

    const out = await p.settingsDeleteKey?.("deepseek");

    expect(out).toMatchObject({ deleted: true, liveSessionInvalidated: false }); // 回执如实：别的会话没受影响
    expect(calls.revoke).toEqual([["sk-ds-stale"]]);
    expect(calls.interrupt).toBe(0); // 没命中在飞会话，不打断别人
    expect(calls.refresh).toBe(1);
  });

  it("重复删除（Key 已不在文件）→ 不探针、不 interrupt、回执 deleted:false", async () => {
    const { driver, calls } = fakeDriver();
    const p = port(driver);

    const out = await p.settingsDeleteKey?.("deepseek");

    expect(out).toMatchObject({ deleted: false, liveSessionInvalidated: false });
    expect(calls.revoke).toEqual([]);
    expect(calls.interrupt).toBe(0);
    expect(calls.refresh).toBe(0); // no-op 删除不搅动视图（provider-page 弧的既有纪律）
  });
});
