// 2026-08-31 minimax-401 弧 — the session's key pool must be a LIVE view
// over the one mutable config holder, not a boot-time snapshot.
//
// The bug this file pins: session-engine built ONE createKeyPool from the
// BOOT config and passed that same object into every client rebuilt at a
// /provider switch; adapters treat an explicit pool as authoritative
// (options.keyPool ?? own-config pool), so a kimi→minimax switch sent the
// BOOT provider's key to api.minimaxi.com → `401 login fail` on every
// retry. m63's seamFor substitutes scripted clients, so the REAL build
// seam's key identity was never asserted — this test drives the REAL
// engine seam (no modelOverride) and observes the pool through the same
// surface /status reads (`statusline.keys`, the pool object handed to the
// driver).
//
// Hermeticity: WUDAO_GLOBAL_HOME redirects the resolver's global home
// (credentials file, registry, settings) into a temp dir, so the switch
// deterministically resolves the TARGET's OWN saved key (the file leg —
// exactly the settings-page save that produced the reported 401). Without
// it, the resolver would borrow the boot pool (its documented fallback for
// a target with no own key) and the count would never move.
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ProviderConfig } from "@wudao-org/providers";
import { createDriverSession } from "../src/driver/session-engine.js";
import type { DriverSession } from "../src/driver/session-engine.js";

// Boot with TWO keys (a multi-key pool) — enough for a switch to make the
// count MOVE; an unreachable baseURL is fine, /provider never calls the
// model (construction is offline).
const bootConfig: ProviderConfig = {
  apiKey: "sk-boot-1",
  apiKeys: ["sk-boot-1", "sk-boot-2"],
  baseURL: "http://127.0.0.1:1/v1",
  model: "boot-model-x",
};

const sessions: DriverSession[] = [];
const roots: string[] = [];
const savedEnv: Record<string, string | undefined> = {};
const ENV_KEYS = ["WUDAO_GLOBAL_HOME", "WUDAO_PROVIDER", "WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY"] as const;

afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
    delete savedEnv[k];
  }
  for (const r of roots.splice(0)) {
    for (let i = 0; i < 10; i += 1) {
      try {
        rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EPERM") throw e;
        await new Promise((res) => setTimeout(res, 50));
      }
    }
  }
});

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

/** Save the env keys once per test (the shared afterEach restores them). */
function saveEnvOnce(): void {
  for (const k of ENV_KEYS) if (!(k in savedEnv)) savedEnv[k] = process.env[k];
}

/** The /status surface for the pool: { keys: { total, available, cooling } }. */
function keysTotal(session: DriverSession): number | undefined {
  const snap = session.driver.snapshotForStatusline() as { keys?: { total?: number } };
  return snap.keys?.total;
}

describe("session-engine key pool — live resolver (per-request read)", () => {
  it("a /provider switch re-seats the pool on the TARGET's keys (boot snapshot cannot ride the switch)", async () => {
    const ws = mkdtempSync(join(tmpdir(), "wudao-eng-keys-"));
    roots.push(ws);
    saveEnvOnce();
    // Hermetic global home: the target's saved key lives in OUR credentials
    // file, never the developer's real one.
    const home = mkdtempSync(join(tmpdir(), "wudao-eng-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    // A DIFFERENT provider's file key (glm): the env keys below belong to the
    // selected deepseek, so the boot pool is the 2-key env pool; the switch to
    // glm resolves glm's own file key (env is gated OFF for a non-selected
    // provider) — the count moves 2 → 1.
    writeFileSync(join(home, ".credentials.yaml"), "glm: sk-glm-file-key\n", "utf8");
    process.env.WUDAO_GLOBAL_HOME = home;
    process.env.WUDAO_PROVIDER = "deepseek"; // selected == boot provider → env pool counts at boot
    process.env.WUDAO_API_KEYS = "sk-boot-1,sk-boot-2";
    delete process.env.WUDAO_API_KEY;
    delete process.env.OPENAI_API_KEY;

    const session = await createDriverSession({
      config: { ...bootConfig, provider: "deepseek" },
      workspaceRoot: ws,
      contextWindowTokens: 64_000,
      tools: [],
    });
    sessions.push(session);
    // Boot: the env pool (2 keys) — the selected provider is deepseek.
    expect(keysTotal(session)).toBe(2);

    session.driver.submit("/provider glm");
    await until(() => keysTotal(session) === 1, "the switch to re-seat the key pool on the target's keys");

    // The switch itself landed (not just the pool): the model moved off the
    // boot model and a provider_change row hit the session JSONL.
    expect(session.driver.getStatus().model).not.toBe("boot-model-x");
    const sessionId = session.driver.getSessionId();
    const file = join(ws, ".wudao", "sessions", `${sessionId}.jsonl`);
    // writeEntry lands asynchronously after the successful build — poll.
    await until(() => {
      if (!existsSync(file)) return false;
      const rows = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as { type?: string });
      return rows.some((r) => r.type === "provider_change");
    }, "the provider_change row to hit the session JSONL");
    expect(existsSync(file)).toBe(true);
  });
});

// Spec §4.1 / §4.1a — the key resolution chain is LIVE: every select() reads
// the credentials file, so a key deleted on disk stops authenticating at the
// NEXT request. The bug this pins: the session copied credentials-file keys
// into liveConfig.apiKeys at boot and every request read THAT copy — deleting
// the key on disk left the copy intact and requests kept flowing (billing
// continued). The borrowed pool (a cross-provider switch with no own key)
// must die with its source too.
describe("Key 解析链 — 实时读盘 + 借用池", () => {
  /** 建一个会话，返回观察面。Hermetic global home + a bare boot（no
   *  provider/env keys → the boot pool is empty until a /provider lands）. */
  async function bootSession(opts: { fileKeys?: Record<string, string>; env?: Record<string, string> }) {
    const ws = mkdtempSync(join(tmpdir(), "wudao-live-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-live-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    if (opts.fileKeys !== undefined) {
      writeFileSync(join(home, ".credentials.yaml"),
        Object.entries(opts.fileKeys).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n", "utf8");
    }
    saveEnvOnce();
    process.env.WUDAO_GLOBAL_HOME = home;
    delete process.env.WUDAO_PROVIDER;
    delete process.env.WUDAO_API_KEY;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;
    for (const [k, v] of Object.entries(opts.env ?? {})) process.env[k] = v;
    const session = await createDriverSession({
      config: { apiKey: "sk-boot", baseURL: "http://127.0.0.1:1/v1", model: "m" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    return { session, home };
  }

  it("删掉凭据文件里的 Key → 下一笔请求的池为空", async () => {
    const { session, home } = await bootSession({ fileKeys: { deepseek: "sk-file" } });
    session.driver.submit("/provider deepseek");
    await until(() => keysTotal(session) === 1, "profile key lands");

    writeFileSync(join(home, ".credentials.yaml"), "", "utf8"); // 用户删了 Key
    await until(() => keysTotal(session) === 0, "the deleted key must leave the pool");
  });

  it("env Key 在选中 provider 之外仍算给 BOOT provider（--provider glm + WUDAO_API_KEY 的回归钉）", async () => {
    // The production `--provider glm` boot: the flag is NOT written to
    // WUDAO_PROVIDER (index.ts passes it as a selection), so the boot config
    // carries provider "glm" while the env-selected provider defaults to
    // deepseek. resolveProviderConfigResult sources env keys UNGATED, so the
    // boot authenticates glm with WUDAO_API_KEY — the live resolver must
    // reproduce that, NOT drop the key because provider ≠ envSelectedProvider.
    const ws = mkdtempSync(join(tmpdir(), "wudao-flagprov-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-flagprov-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    saveEnvOnce();
    process.env.WUDAO_GLOBAL_HOME = home;
    process.env.WUDAO_API_KEY = "sk-env";
    delete process.env.WUDAO_PROVIDER;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;
    const session = await createDriverSession({
      config: { apiKey: "sk-env", baseURL: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.6", provider: "glm" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    expect(keysTotal(session)).toBe(1); // the boot's env key survives — no silent 401
  });

  it("借用池：切到无自有 Key 的供应商仍能取到借用 Key；删掉该 Key 后失效", async () => {
    const { session, home } = await bootSession({ fileKeys: { deepseek: "sk-file" } });
    // deepseek 有 Key；glm 没有 → 切到 glm 会借用。
    session.driver.submit("/provider deepseek");
    await until(() => keysTotal(session) === 1, "deepseek key lands");
    session.driver.submit("/provider glm");
    await until(() => keysTotal(session) === 1, "glm borrows the pool");

    // 现在把 deepseek 的 Key 从文件删掉 → 借用池按 Key 值比对失效。
    writeFileSync(join(home, ".credentials.yaml"), "", "utf8");
    await until(() => keysTotal(session) === 0, "the borrowed key must die with its source");
  });

  it("外部注入的配置（Key 不在 env/文件里）仍能鉴权——但不得随 /provider 漂移", async () => {
    // The provenance discriminator (2026-12-02): a hand-built ProviderConfig
    // whose key exists NOWHERE on disk is the authority for that key — the
    // resolver must serve it (8 session-engine suites boot exactly this way).
    // It must ALSO not survive a switch: the key belongs to the boot provider,
    // never to the next endpoint.
    const ws = mkdtempSync(join(tmpdir(), "wudao-ext-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-ext-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, ".credentials.yaml"), "glm: sk-glm-file-key\n", "utf8");
    saveEnvOnce();
    process.env.WUDAO_GLOBAL_HOME = home;
    delete process.env.WUDAO_PROVIDER;
    delete process.env.WUDAO_API_KEY;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;

    const session = await createDriverSession({
      config: { apiKey: "sk-injected", baseURL: "http://127.0.0.1:1/v1", model: "m", provider: "deepseek" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    // Boot: the injected key is served (nothing on disk carries it).
    expect(keysTotal(session)).toBe(1);

    // Switch: the target's own file key wins; the boot key does NOT ride the
    // switch as a direct binding (the external leg is provider-scoped).
    session.driver.submit("/provider glm");
    await until(() => keysTotal(session) === 1 && session.driver.getStatus().model !== "m", "switch lands on glm");
    expect(keysTotal(session)).toBe(1);

    // Deleting glm's file key drops the pool to 0: the boot key was NOT
    // borrowed (glm had a key of its own at switch time), and the external leg
    // is scoped to the boot provider, so it cannot backstop another endpoint.
    writeFileSync(join(home, ".credentials.yaml"), "", "utf8");
    await until(() => keysTotal(session) === 0, "the switched session must not fall back to the boot key");
  });

  it("keyless 端点：无 Key 是合法状态，池为空但请求可发", async () => {
    const ws = mkdtempSync(join(tmpdir(), "wudao-keyless-"));
    roots.push(ws);
    const home = mkdtempSync(join(tmpdir(), "wudao-keyless-home-"));
    roots.push(home);
    mkdirSync(home, { recursive: true });
    writeFileSync(join(home, "providers.json"), JSON.stringify({
      version: 1,
      providers: { ollama: { baseUrl: "http://localhost:11434/v1", defaultModel: "qwen3:8b", keyless: true, preset: "ollama" } },
    }), "utf8");
    saveEnvOnce();
    process.env.WUDAO_GLOBAL_HOME = home;
    delete process.env.WUDAO_PROVIDER;
    delete process.env.WUDAO_API_KEY;
    delete process.env.WUDAO_API_KEYS;
    delete process.env.OPENAI_API_KEY;

    const session = await createDriverSession({
      config: { apiKey: "sk-boot", baseURL: "http://127.0.0.1:1/v1", model: "m" },
      workspaceRoot: ws, contextWindowTokens: 64_000, tools: [],
    });
    sessions.push(session);
    session.driver.submit("/provider ollama");
    // 不该崩，池为空但会话可用。
    await until(() => keysTotal(session) === 0, "keyless pool is legitimately empty");
  });
});
