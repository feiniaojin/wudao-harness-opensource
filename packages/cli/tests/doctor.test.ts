// M55 §C2 — /doctor tests.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import {
  checkNodeVersion,
  checkProviderConfig,
  checkApiKey,
  checkSettingsJson,
  checkMcpJson,
  checkSessionDir,
  checkWudaoDiskUsage,
  checkCompanionData,
  checkEvalSuites,
  formatDoctorReport,
  type DoctorInput,
} from "../src/commands/doctor.js";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

describe("/doctor", () => {
  const testDir = join(tmpdir(), `wudao-doctor-test-${Date.now()}`);

  beforeAll(() => {
    // Setup: create test directory structure
    mkdirSync(join(testDir, ".wudao", "sessions"), { recursive: true });
    mkdirSync(join(testDir, ".wudao", "evals"), { recursive: true });
    writeFileSync(join(testDir, ".wudao", "evals", "result-1.json"), "{}");
    writeFileSync(join(testDir, ".wudao", "settings.json"), '{"test": true}');
    writeFileSync(join(testDir, ".wudao", "mcp.json"), '{"test": true}');
  });

  afterAll(() => {
    // Cleanup
    try {
      rmSync(testDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {}
  });

  it("checks node version", () => {
    const input: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
    };
    const result = checkNodeVersion(input);
    expect(result.status).toBe("ok");
    expect(result.label).toContain("Node.js");

    const oldNode: DoctorInput = {
      cwd: testDir,
      nodeVersion: "20.0.0",
      requiredNode: ">=22",
    };
    const result2 = checkNodeVersion(oldNode);
    expect(result2.status).toBe("warn");
    expect(result2.hint).toBe("upgrade Node.js");
  });

  it("checks provider config resolution", () => {
    const input: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
    };
    const result = checkProviderConfig(input);
    // May fail if no env is set, but should not throw
    expect(["ok", "warn"]).toContain(result.status);
  });

  it("checks API key presence", () => {
    const withKey: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      providerKey: "sk-test1234567890",
    };
    const result = checkApiKey(withKey);
    expect(result.status).toBe("ok");
    expect(result.label).toContain("…");

    const withoutKey: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
    };
    const result2 = checkApiKey(withoutKey);
    expect(result2.status).toBe("warn");
  });

  it("checks settings.json parse", () => {
    const withSettings: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      settingsPath: join(testDir, ".wudao", "settings.json"),
    };
    const result = checkSettingsJson(withSettings);
    expect(result.status).toBe("ok");

    const noSettings: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
    };
    const result2 = checkSettingsJson(noSettings);
    expect(result2.status).toBe("ok");
    expect(result2.label).toContain("not present");
  });

  it("checks mcp.json parse", () => {
    const withMcp: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      mcpConfigPath: join(testDir, ".wudao", "mcp.json"),
    };
    const result = checkMcpJson(withMcp);
    expect(result.status).toBe("ok");
  });

  it("checks session dir writability", () => {
    const withDir: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      sessionDir: join(testDir, ".wudao", "sessions"),
    };
    const result = checkSessionDir(withDir);
    expect(result.status).toBe("ok");
    expect(result.label).toContain("writable");

    const noDir: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
    };
    const result2 = checkSessionDir(noDir);
    expect(result2.status).toBe("ok");
    expect(result2.label).toContain("not present");
  });

  it("checks .wudao disk usage", () => {
    const withDir: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      wudaoDir: join(testDir, ".wudao"),
    };
    const result = checkWudaoDiskUsage(withDir);
    expect(result.status).toBe("ok");
    expect(result.label).toContain("files");
  });

  it("checks eval suites", () => {
    const withEvals: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      evalDir: join(testDir, ".wudao", "evals"),
    };
    const result = checkEvalSuites(withEvals);
    expect(result.status).toBe("ok");
    expect(result.label).toContain("result files");
  });

  // 伴侣数据体检（真机四缺陷固化——2026-11-24 手工扫真机数据逮到的四类病）。
  describe("companion 数据体检", () => {
    const mk = (): string => {
      const d = join(tmpdir(), `wudao-doctor-companion-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, ".wudao", "companion");
      mkdirSync(d, { recursive: true });
      return d;
    };
    // mk() 返回 .wudao/companion；check 内部自己 join("companion")——所以
    // wudaoDir 传 .wudao 这一级。
    const inputFor = (companionDir: string): DoctorInput => ({
      cwd: "/", nodeVersion: "22", requiredNode: ">=22",
      wudaoDir: join(companionDir, ".."),
    });
    it("无数据目录 → ok（还没起过脑不是问题）", () => {
      const r = checkCompanionData({ cwd: "/", nodeVersion: "22", requiredNode: ">=22", wudaoDir: "/nonexistent-xyz" });
      expect(r.status).toBe("ok");
    });
    it("① 日记同题同日重复 → warn（L76 的病的体检面）", () => {
      const d = mk();
      const rows = Array.from({ length: 30 }, () => JSON.stringify({ dayUtc: "2026-11-20", topic: "same-topic", headline: "同一条" }));
      writeFileSync(join(d, "journal.jsonl"), rows.join("\n") + "\n");
      const r = checkCompanionData(inputFor(d));
      expect(r.status).toBe("warn");
      expect(r.label).toContain("不同的话题日");
    });
    it("② 念头正文是错误尾 → warn + 提示查模型（L77 的病的体检面）", () => {
      const d = mk();
      writeFileSync(join(d, "pulse-thoughts.jsonl"),
        Array.from({ length: 5 }, (_, i) => JSON.stringify({ id: `t${i}`, topic: "x", text: "(error: provider request failed: 400)" })).join("\n") + "\n");
      const r = checkCompanionData(inputFor(d));
      expect(r.status).toBe("warn");
      expect(r.label).toContain("报错信息");
      expect(r.hint).toContain("模型");
    });
    it("③ 印迹空转（走深多但零印迹）→ warn；④ 重复记账键 → warn", () => {
      const d = mk();
      writeFileSync(join(d, "circuits.json"), JSON.stringify({ graph: { growth: Array(2000).fill(1.5), engram: { episodes: [] } } }));
      writeFileSync(join(d, "events.jsonl"),
        Array.from({ length: 25 }, () => JSON.stringify({ sourceId: "dup-key", kind: "beat" })).join("\n") + "\n");
      const r = checkCompanionData(inputFor(d));
      expect(r.status).toBe("warn");
      expect(r.label).toContain("一条记忆都没留下");
      expect(r.label).toContain("重复记账键");
    });
    it("健康态 → ok（各项有数据且干净）", () => {
      const d = mk();
      writeFileSync(join(d, "journal.jsonl"),
        Array.from({ length: 25 }, (_, i) => JSON.stringify({ dayUtc: `2026-11-${String(i + 1).padStart(2, "0")}`, topic: `t${i}`, headline: `h${i}` })).join("\n") + "\n");
      writeFileSync(join(d, "pulse-thoughts.jsonl"),
        Array.from({ length: 5 }, (_, i) => JSON.stringify({ id: `t${i}`, topic: "x", text: "正常念头" })).join("\n") + "\n");
      writeFileSync(join(d, "events.jsonl"),
        Array.from({ length: 25 }, (_, i) => JSON.stringify({ sourceId: `e${i}`, kind: "beat" })).join("\n") + "\n");
      const r = checkCompanionData(inputFor(d));
      expect(r.status).toBe("ok");
      expect(r.label).toContain("数据健康");
    });
  });

  it("formats full doctor report", () => {
    const input: DoctorInput = {
      cwd: testDir,
      nodeVersion: "22.0.0",
      requiredNode: ">=22",
      providerKey: "sk-test",
      settingsPath: join(testDir, ".wudao", "settings.json"),
      mcpConfigPath: join(testDir, ".wudao", "mcp.json"),
      sessionDir: join(testDir, ".wudao", "sessions"),
      wudaoDir: join(testDir, ".wudao"),
      evalDir: join(testDir, ".wudao", "evals"),
    };
    const report = formatDoctorReport(input);
    expect(report).toMatch(/^doctor:/);
    expect(report).toMatch(/✅|⚠️/);
  });
});
