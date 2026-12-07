// P4 T4.1/T4.2d 端口缝行为测试：
//  1. 未装配时的语义——provider fail-fast、companion 优雅降级（spec 缝 6）；
//  2. 装配后的透传（假端口注入，spec §6.5 engine 层测法）；
//  3. createEngine 的幂等重绑。
// 注意：companion 降级测试必须在 bind 之前跑（import 序即装配序——本套件
// 不 import cli/kernel-bindings，端口 holder 停留在降级面）。
import { describe, expect, it } from "vitest";
import {
  bindCompanionPort, companionPort,
  providerPort, bindProviderPort,
} from "../src/ports/index.js";

describe("CompanionPort 缺席降级（缝 6）", () => {
  it("laneOfSessionId 恒归 main（主循环路径不受扰）", () => {
    expect(companionPort().laneOfSessionId("any-session")).toBe("main");
    expect(companionPort().laneOfSessionId("pet")).toBe("main");
    expect(companionPort().laneOfSessionId(undefined)).toBe("main");
  });
  it("decidePulseSpoken 恒 null（无脉搏说出）", () => {
    expect(companionPort().decidePulseSpoken("[脉搏] 你好")).toBeNull();
  });
  it("生产者束为全吞 no-op（永不 reject）", async () => {
    const producers = companionPort().createDriverCompanionProducers(undefined);
    await expect(Promise.resolve(producers.onSessionCorrections([]))).resolves.toBeUndefined();
  });
  it("store 家族被使用时才 fail-visible", () => {
    expect(() => companionPort().createCompanionStore("/tmp/x")).toThrow(/未装配/);
  });
});

describe("ProviderPort fail-fast", () => {
  it("未装配即取用 → 明确报错（不静默）", () => {
    expect(() => providerPort()).toThrow(/ProviderPort 未装配/);
  });
});

describe("端口装配与透传（假端口注入）", () => {
  it("bind 后经端口取到注入实现", () => {
    const fake = { isProviderName: (v: string) => v === "fake" } as unknown as Parameters<typeof bindProviderPort>[0];
    bindProviderPort(fake);
    expect(providerPort().isProviderName("fake")).toBe(true);
    expect(providerPort().isProviderName("deepseek")).toBe(false);
  });
  it("createCompanionPort 形状：bind 后 laneOfSessionId 透传", () => {
    const fakeCompanion = {
      laneOfSessionId: (id: string | undefined) => (id === "pet" ? "pet" : "main"),
    } as unknown as Parameters<typeof bindCompanionPort>[0];
    bindCompanionPort(fakeCompanion);
    expect(companionPort().laneOfSessionId("pet")).toBe("pet");
    expect(companionPort().laneOfSessionId("other")).toBe("main");
  });
});
