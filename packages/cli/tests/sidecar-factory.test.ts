// 2026-12-24 sidecar 弧 T1——工厂优先选项面：
// ① 同一工厂构造两个 driver → 工厂各调一次（每 driver 自建实例，非共享）
// ② 仅实例直注（测试形状）→ 原样使用（status.face 非空）
// ③ 工厂返回 undefined（sidecar 禁用）→ status.face 恒空
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelClient, ModelInput } from "@wudao-org/core";
import { createDriverSession } from "../src/driver/session-engine.js";
import { createLaneManager } from "../src/driver/lane-manager.js";
import type { DriverSession, DriverSessionOptions } from "../src/driver/session-engine.js";
import { createSidecar, type Sidecar } from "../src/sidecar.js";

const config = { apiKey: "t", baseURL: "http://127.0.0.1:1/v1", model: "boot-model" } as DriverSessionOptions["config"];
const cap: ModelClient = { async generate(_i: ModelInput) { return { role: "assistant", content: "low", stopReason: "end_turn" }; } };
const stubSidecar = (): Sidecar => createSidecar({ model: cap });

const sessions: DriverSession[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});
const base = (root: string): DriverSessionOptions => ({ config, workspaceRoot: root, contextWindowTokens: 64_000, modelOverride: cap, tools: [] });

describe("sidecar 工厂优先选项面", () => {
  it("① 同一工厂两个 driver → 工厂各调一次（每 driver 自建）", async () => {
    let calls = 0;
    const factory = (c: DriverSessionOptions["config"]): Sidecar => { calls += 1; expect(c.model).toBe("boot-model"); return stubSidecar(); };
    for (let i = 0; i < 2; i += 1) {
      const root = mkdtempSync(join(tmpdir(), `sc-fac-${i}-`)); roots.push(root);
      const s = await createDriverSession({ ...base(root), sessionId: `sc-${i}`, sidecarFactory: factory });
      sessions.push(s);
      expect((s.driver.getStatus() as { sidecar: { checks: number } | null }).sidecar?.checks).toBe(0);
    }
    expect(calls).toBe(2);
  });

  it("② 仅实例直注 → 原样使用（status.face 非空）", async () => {
    const root = mkdtempSync(join(tmpdir(), "sc-inst-")); roots.push(root);
    const s = await createDriverSession({ ...base(root), sessionId: "sc-inst", sidecar: stubSidecar() });
    sessions.push(s);
    expect((s.driver.getStatus() as { sidecar: unknown }).sidecar).not.toBeNull();
  });

  it("③ 工厂返回 undefined（禁用）→ status.face 恒空", async () => {
    const root = mkdtempSync(join(tmpdir(), "sc-off-")); roots.push(root);
    const s = await createDriverSession({ ...base(root), sessionId: "sc-off", sidecarFactory: () => undefined });
    sessions.push(s);
    expect((s.driver.getStatus() as { sidecar: unknown }).sidecar).toBeNull();
  });
});

// T3——车道实例隔离：工厂形下每条车道自建（A 熔断不串 B）。
describe("sidecar 车道实例隔离", () => {
  it("主车道熔断不影响车道实例（各持各的）", async () => {
    const root = mkdtempSync(join(tmpdir(), "sc-lane-")); roots.push(root);
    const instances: import("@wudao-org/core").unknown[] = [];
    const factory = (): Sidecar => { const inst = stubSidecar(); instances.push(inst as never); return inst; };
    const main = await createDriverSession({ ...base(root), sessionId: "main-lane-sc", sidecarFactory: factory });
    sessions.push(main);
    const lm = createLaneManager({ main, base: { ...base(root), sidecarFactory: factory } as DriverSessionOptions });
    const lane = await lm.open("fresh-lane-sc");
    expect(instances.length).toBe(2);
    expect((lane.getStatus() as { sidecar: { breakerOpen: boolean } | null }).sidecar?.breakerOpen).toBe(false);
  });
});
