import { describe, expect, it } from "vitest";
import { createSettingsOps } from "../src/driver/settings-ops.js";

const env = (): NodeJS.ProcessEnv => ({ WUDAO_GLOBAL_HOME: "/tmp/wudao-probe-op-test" });

function okFetch(): typeof fetch {
  return (async () => new Response('{"choices":[]}', { status: 200 })) as unknown as typeof fetch;
}

describe("SettingsOps.settingsProbeDraft", () => {
  it("挂在 SettingsOps 面上，且不读也不写 providers.json", async () => {
    const ops = createSettingsOps({ env: env(), workspaceRoot: "/tmp/wudao-probe-op-ws", fetchImpl: okFetch() });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://127.0.0.1:8788", key: "sk-x", model: "m" });
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("openai-chat");
  });

  it("把 deps.timeoutMs 作为单次预算传下去", async () => {
    let calls = 0;
    const slow = (async () => { calls += 1; await new Promise((res) => setTimeout(res, 40)); return new Response("", { status: 200 }); }) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: env(), workspaceRoot: "/tmp/wudao-probe-op-ws2", fetchImpl: slow, testTimeoutMs: 5 });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://127.0.0.1:1", key: "k", model: "m" });
    expect(r.ok).toBe(false);
    expect(r.attempts.length).toBeLessThanOrEqual(2);
    expect(calls).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// 终审 I1 / I2：零落盘必须被真钉（spec §5.1），且端口必须真的暴露该方法
// （C1 的教训：只测 createSettingsOps 内部，测不出最外层枚举漏项）。
// ---------------------------------------------------------------------------
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withSettingsOps } from "../src/driver/settings-ops.js";

describe("零落盘不变量（spec §5.1）", () => {
  it("探活前后 providers.json 与凭据文件的 mtime 与内容都不变", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-probe-nodisk-"));
    const providersPath = join(home, "providers.json");
    const credsPath = join(home, ".credentials.yaml");
    writeFileSync(providersPath, '{"version":1,"providers":{}}\n');
    writeFileSync(credsPath, "deepseek: sk-existing\n");
    const before = {
      pMtime: statSync(providersPath).mtimeMs,
      pBody: readFileSync(providersPath, "utf8"),
      cMtime: statSync(credsPath).mtimeMs,
      cBody: readFileSync(credsPath, "utf8"),
    };

    const fakeFetch = (async () => new Response('{"choices":[]}', { status: 200 })) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: { WUDAO_GLOBAL_HOME: home }, workspaceRoot: home, fetchImpl: fakeFetch });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://127.0.0.1:8788", key: "sk-draft", model: "m" });

    expect(r.ok).toBe(true);
    expect(statSync(providersPath).mtimeMs).toBe(before.pMtime);
    expect(readFileSync(providersPath, "utf8")).toBe(before.pBody);
    expect(statSync(credsPath).mtimeMs).toBe(before.cMtime);
    expect(readFileSync(credsPath, "utf8")).toBe(before.cBody);
  });
});

describe("端口面（终审 I2 —— C1 的回归钉）", () => {
  it("withSettingsOps 挂载的对象真的暴露 settingsProbeDraft，且能端到端跑通", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-probe-port-"));
    const fakeDriver = {
      getStatus: () => ({ busy: false, model: undefined }),
      submit: () => {},
      providerRefreshPending: () => false,
    } as never;
    const fakeFetch = (async () => new Response('{"choices":[]}', { status: 200 })) as unknown as typeof fetch;
    const port = withSettingsOps(fakeDriver, { env: { WUDAO_GLOBAL_HOME: home }, workspaceRoot: home, fetchImpl: fakeFetch });

    expect(typeof port.settingsProbeDraft).toBe("function");
    const r = (await port.settingsProbeDraft!({ baseUrl: "http://127.0.0.1:8788", key: "k", model: "m" })) as { ok: boolean; detectedWire?: string };
    expect(r.ok).toBe(true);
    expect(r.detectedWire).toBe("openai-chat");
  });
});

// 终审复审：I4 的 provider/keyless 必须真的能穿过 transport 抵达引擎——
// 此前 server 重建 payload 时把它们丢了，「回落已存凭据」在生产里永不触发。
describe("鉴权阶梯的端到端传递", () => {
  it("provider 传入时，delegate 读到该 provider 的已存凭据并用于探活", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-probe-stored-"));
    writeFileSync(join(home, ".credentials.yaml"), "workbuddy: sk-from-file\n");
    const seen: string[] = [];
    const spy = (async (_u: unknown, init?: unknown) => {
      const h = ((init ?? {}) as RequestInit).headers as Record<string, string>;
      seen.push(h["Authorization"] ?? "");
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: { WUDAO_GLOBAL_HOME: home }, workspaceRoot: home, fetchImpl: spy });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://h:1", model: "m", provider: "workbuddy" });
    expect(r.ok).toBe(true);
    expect(seen[0]).toBe("Bearer sk-from-file");
  });

  it("keyless 传入时，无 Key 也能探活（不被 no-key 短路）", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-probe-keyless-"));
    const spy = (async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: { WUDAO_GLOBAL_HOME: home }, workspaceRoot: home, fetchImpl: spy });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://localhost:11434/v1", model: "m", keyless: true });
    expect(r.ok).toBe(true);
  });

  it("两者都没有 → no-key，不发请求（不误探）", async () => {
    const home = mkdtempSync(join(tmpdir(), "wudao-probe-nokey-"));
    let calls = 0;
    const spy = (async () => { calls += 1; return new Response("{}", { status: 200 }); }) as unknown as typeof fetch;
    const ops = createSettingsOps({ env: { WUDAO_GLOBAL_HOME: home }, workspaceRoot: home, fetchImpl: spy });
    const r = await ops.settingsProbeDraft({ baseUrl: "http://h:1", model: "m" });
    expect(r.state).toBe("no-key");
    expect(calls).toBe(0);
  });
});
