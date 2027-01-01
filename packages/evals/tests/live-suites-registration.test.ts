import { describe, it, expect } from "vitest";
import { liveSuites, buildLargeFileSource, buildMinifiedBundleSource } from "../src/suites/live.js";

// M12: live-07 的注册与无 key 时的 skip 行为必须有测试钉——此前只靠 live 实跑
// 间接覆盖（无 key 的 CI 上永远 skip，注册回归不会被发现）。
describe("liveSuites registry — live-07 (M12)", () => {
  const suite = liveSuites.find((d) => d.name === "live-07-context-gathering-accuracy");

  it("registers live-07-context-gathering-accuracy with kind live", () => {
    expect(suite).toBeDefined();
    expect(suite!.kind).toBe("live");
  });

  it("skip() returns a non-empty reason string when no API key is in the env", () => {
    expect(suite?.skip).toBeTypeOf("function");
    // 临时清掉 key 相关的环境变量（含 provider 选择，防未知 provider 抛错），
    // 结束后原样恢复——不污染同进程的其它测试。
    const keys = ["WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY", "WUDAO_PROVIDER"];
    const saved = new Map(keys.map((k) => [k, process.env[k]]));
    try {
      for (const k of keys) delete process.env[k];
      const reason = suite!.skip!();
      expect(typeof reason).toBe("string");
      expect((reason ?? "").length).toBeGreaterThan(0);
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });

  it("skip() returns undefined once an API key is present", () => {
    const keys = ["WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY", "WUDAO_PROVIDER"];
    const saved = new Map(keys.map((k) => [k, process.env[k]]));
    try {
      for (const k of keys) delete process.env[k];
      process.env.WUDAO_API_KEY = "test-key-not-used";
      expect(suite!.skip!()).toBeUndefined();
    } finally {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});

describe("liveSuites registry — live-08 / live-09 (A/B token measurement, 2027-01-01)", () => {
  for (const name of ["live-08-large-file-reading", "live-09-minified-line-reading"]) {
    it(`registers ${name} with kind live and a skip() that needs a key`, () => {
      const suite = liveSuites.find((d) => d.name === name);
      expect(suite).toBeDefined();
      expect(suite!.kind).toBe("live");
      const keys = ["WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY", "WUDAO_PROVIDER"];
      const saved = new Map(keys.map((k) => [k, process.env[k]]));
      try {
        for (const k of keys) delete process.env[k];
        expect((suite!.skip!() ?? "").length).toBeGreaterThan(0);
      } finally {
        for (const [k, v] of saved) {
          if (v === undefined) delete process.env[k];
          else process.env[k] = v;
        }
      }
    });
  }

  it("live-08 fixture is a large multi-line file with the target function past line 1000", () => {
    const { text, lineNo } = buildLargeFileSource();
    expect(lineNo).toBeGreaterThan(1000);
    expect(text.split("\n").length).toBeGreaterThan(1500);
    expect(text.split("\n")[lineNo - 1]).toContain("computeRetryBackoff");
  });

  it("live-09 fixture is one ~120KB line whose answer sits after grep's 500-char preview and inside the 2000-char line cap", () => {
    const text = buildMinifiedBundleSource();
    expect(text.includes("\n")).toBe(false);
    expect(text.length).toBeGreaterThan(120_000);
    const at = text.indexOf("CHECK-7F3A");
    expect(at).toBeGreaterThan(500);
    expect(at).toBeLessThan(2000);
  });
});
