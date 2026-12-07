// 2026-12-02 — the deleted-key guarantee on EVERY surface, not just the web
// session engine.
//
// The bug the user reported: "凭据或者 api key 被删除了，还能发起请求继续使用
// token". The 2026-12-01 arc fixed it on the web/session-engine path (the
// live per-request resolver). The final whole-branch review found the OTHER
// surfaces still read an in-memory copy of the boot config:
//   · wudao (TUI)      — apiKeysOfConfig(liveConfigRef)
//   · wudao --no-tui   — apiKeysOfConfig(liveConfig)
//   · wudao "<prompt>" — no pool at all → the adapter snapshots config.apiKeys
//   · the auto-mode sidecar (the tool-call classifier) — no pool at all
// All four now ride ONE shared surface (createFrontendKeySurface), so a
// deleted key stops authenticating everywhere.
//
// These pins drive the REAL construction (not a re-implementation): they call
// the same factory the frontends call, against a temp credentials file, and
// read the pool the adapters read.
import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProviderConfig } from "@wudao-org/providers";
import { createFrontendKeySurface, fillBorrowedKeys } from "../src/driver/session-key-resolver.js";

const roots: string[] = [];
const savedEnv = { ...process.env };

afterEach(() => {
  for (const k of ["WUDAO_GLOBAL_HOME", "WUDAO_PROVIDER", "WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY"] as const) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A hermetic global home with a credentials file holding `provider: key`. */
function homeWith(fileKeys: Record<string, string>): { env: NodeJS.ProcessEnv; home: string } {
  const home = mkdtempSync(join(tmpdir(), "wudao-livekey-"));
  roots.push(home);
  mkdirSync(home, { recursive: true });
  writeFileSync(
    join(home, ".credentials.yaml"),
    Object.entries(fileKeys).map(([k, v]) => `${k}: ${v}`).join("\n") + "\n",
    "utf8",
  );
  const env: NodeJS.ProcessEnv = { WUDAO_GLOBAL_HOME: home };
  for (const k of ["WUDAO_PROVIDER", "WUDAO_API_KEY", "WUDAO_API_KEYS", "OPENAI_API_KEY"]) delete env[k];
  return { env, home };
}

describe("2026-12-02 §4.1 — 删掉的 Key 在所有界面立即失效", () => {
  it("the shared surface serves the file key, and the pool empties the moment the file key is deleted", () => {
    const { env } = homeWith({ deepseek: "sk-file" });
    const config: ProviderConfig = {
      apiKey: "sk-file",
      apiKeys: ["sk-file"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      provider: "deepseek",
    };
    const surface = createFrontendKeySurface({ config, provider: () => config.provider, env });

    // The pool the adapters read (they treat an explicit pool as authoritative).
    expect(surface.keyPool.select()).toBe("sk-file");
    expect(surface.keyPool.snapshot().total).toBe(1);

    // The user deletes the key in 设置 → 供应商 → 删除 Key (the file write).
    writeFileSync(join(env.WUDAO_GLOBAL_HOME as string, ".credentials.yaml"), "", "utf8");

    // The NEXT request must not authenticate with the deleted key.
    expect(surface.keyPool.select()).toBeNull();
    expect(surface.keyPool.snapshot().total).toBe(0);
  });

  it("the boot config's copy of the deleted key is never served (the snapshot is not an authority)", () => {
    // The config still carries apiKey/apiKeys — the deleted-key bug was
    // exactly that the in-memory copy kept authenticating. The surface must
    // read the disk, not the copy.
    const { env } = homeWith({ deepseek: "sk-file" });
    const config: ProviderConfig = {
      apiKey: "sk-file",
      apiKeys: ["sk-file"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      provider: "deepseek",
    };
    const surface = createFrontendKeySurface({ config, provider: () => config.provider, env });
    writeFileSync(join(env.WUDAO_GLOBAL_HOME as string, ".credentials.yaml"), "", "utf8");
    expect(surface.keyPool.select()).toBeNull();
  });

  it("an env key survives a file deletion (env outranks the file — the user's confirmed rule)", () => {
    const { env } = homeWith({ deepseek: "sk-file" });
    env.WUDAO_API_KEY = "sk-env";
    const config: ProviderConfig = {
      apiKey: "sk-env",
      baseURL: "https://api.deepseek.com",
      model: "deepseek-v4-flash",
      provider: "deepseek",
    };
    const surface = createFrontendKeySurface({ config, provider: () => config.provider, env });
    writeFileSync(join(env.WUDAO_GLOBAL_HOME as string, ".credentials.yaml"), "", "utf8");
    // env still provides the key → the request authenticates (this is the
    // rule the user confirmed: "env 本来就优先").
    expect(surface.keyPool.select()).toBe("sk-env");
  });

  it("a keyless provider stays legitimately empty (no key, no refusal)", () => {
    const { env } = homeWith({});
    const config: ProviderConfig = {
      baseURL: "http://localhost:11434/v1",
      model: "qwen3:8b",
      provider: "ollama",
    };
    const surface = createFrontendKeySurface({ config, provider: () => config.provider, env });
    expect(surface.keyPool.select()).toBeNull();
    expect(surface.keyPool.snapshot().total).toBe(0);
  });
});

// §4.1a — the borrow decision had no behavioural pin (only a source-string
// one). It is the higher-risk half of this arc: get it wrong and every
// cross-provider switch to a target with no own key 401s — a worse bug than
// the one being fixed. These drive the real decision.
describe("2026-12-02 §4.1a — 借用槽的行为钉", () => {
  const bootConfig = (): ProviderConfig => ({
    apiKey: "sk-deepseek",
    apiKeys: ["sk-deepseek"],
    baseURL: "https://api.deepseek.com",
    model: "deepseek-v4-flash",
    provider: "deepseek",
  });

  it("a keyed target with no key of its own borrows the previous pool", () => {
    const { env } = homeWith({});
    const surface = createFrontendKeySurface({ config: bootConfig(), provider: () => "glm", env });
    fillBorrowedKeys({
      borrowed: surface.borrowed,
      previousKeys: ["sk-deepseek"],
      // resolveProviderSwitch's actual output for a borrowing switch: the
      // carried pool rides as the target's apiKey (that is what "borrow" means
      // at the resolve layer), which is also the non-keyless marker.
      next: { apiKey: "sk-deepseek", apiKeys: ["sk-deepseek"], baseURL: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.6", provider: "glm" } as ProviderConfig,
      deps: surface.deps,
    });
    expect(surface.borrowed).toEqual(["sk-deepseek"]);
    // The borrowed key is served while its source (the boot config) still has it.
    expect(surface.keyPool.select()).toBe("sk-deepseek");
  });

  it("a KEYLESS target never borrows (a cloud key must not ride to a local server)", () => {
    const { env } = homeWith({});
    const surface = createFrontendKeySurface({ config: bootConfig(), provider: () => "ollama", env });
    fillBorrowedKeys({
      borrowed: surface.borrowed,
      previousKeys: ["sk-deepseek"],
      next: { baseURL: "http://localhost:11434/v1", model: "qwen3:8b", provider: "ollama" } as ProviderConfig,
      deps: surface.deps,
    });
    expect(surface.borrowed).toEqual([]);
    expect(surface.keyPool.select()).toBeNull(); // keyless → legitimately empty
  });

  it("a target with its OWN file key does not borrow (the borrow slot is cleared)", () => {
    const { env } = homeWith({ glm: "sk-glm-file" });
    const surface = createFrontendKeySurface({ config: bootConfig(), provider: () => "glm", env });
    fillBorrowedKeys({
      borrowed: surface.borrowed,
      previousKeys: ["sk-deepseek"],
      next: { baseURL: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.6", provider: "glm" } as ProviderConfig,
      deps: surface.deps,
    });
    expect(surface.borrowed).toEqual([]);
    expect(surface.keyPool.select()).toBe("sk-glm-file"); // its own file key wins
  });

  it("a borrowed key dies when its source is deleted (the file-sourced case)", () => {
    const { env } = homeWith({ deepseek: "sk-deepseek" });
    // The boot config's key IS the file's key, so it is NOT external.
    const surface = createFrontendKeySurface({ config: bootConfig(), provider: () => "glm", env });
    fillBorrowedKeys({
      borrowed: surface.borrowed,
      previousKeys: ["sk-deepseek"],
      next: { apiKey: "sk-deepseek", apiKeys: ["sk-deepseek"], baseURL: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.6", provider: "glm" } as ProviderConfig,
      deps: surface.deps,
    });
    expect(surface.keyPool.select()).toBe("sk-deepseek"); // alive while the source is
    writeFileSync(join(env.WUDAO_GLOBAL_HOME as string, ".credentials.yaml"), "", "utf8");
    expect(surface.keyPool.select()).toBeNull(); // the source is gone → the borrow is gone
  });
});

// 2026-12-02 — the wiring pins. A behaviour pin proves the factory works;
// these prove every FRONTEND actually uses it. Without them a later refactor
// could quietly reintroduce `apiKeysOfConfig(liveConfig)` on one surface and
// the deleted-key bug would return there alone — exactly how it got here: the
// web engine was fixed, the terminal surfaces were not.
describe("2026-12-02 §4.1 — 每个界面都接在同一个面上", () => {
  const src = (rel: string): string =>
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", rel), "utf8");
  // P4 迁包：engine 实体（session-switch 等）从 engine 树读。
  const engSrc = (rel: string): string =>
    readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "engine", "src", rel), "utf8");

  it("the TUI, the REPL, the one-shot and the sidecar all build their pool through the shared surface", () => {
    for (const rel of ["src/tui/app-model.ts", "src/repl.ts", "src/index.ts"]) {
      expect(src(rel), `${rel} 必须通过 createFrontendKeySurface 建池`).toContain("createFrontendKeySurface");
    }
    // The old in-memory-copy pools are gone from both lanes. Whitespace-
    // tolerant (a line break between the tokens must still be caught).
    for (const rel of ["src/tui/app-model.ts", "src/repl.ts"]) {
      expect(src(rel), `${rel} 不得再回到 apiKeysOfConfig(liveConfig) 快照读法`)
        .not.toMatch(/createLiveKeyPool\s*\(\s*\(\s*\)\s*=>\s*apiKeysOfConfig\s*\(/);
    }
    // The sidecar gets the shared pool (it used to build its own snapshot).
    expect(src("src/index.ts")).toMatch(/createSidecarFromConfig\s*\(\s*config,[^;]*sidecarPool/);
    // The one-shot passes an explicit pool to the provider (it used to pass
    // none, so the adapter snapshotted config.apiKeys).
    expect(src("src/index.ts")).toMatch(/keyPool\s*:\s*oneShotKeyPool/);
  });

  it("the borrow decision has ONE spelling (the TUI/REPL must not re-implement it)", () => {
    for (const rel of ["src/driver/session-switch.ts", "src/tui/app-model.ts", "src/repl.ts"]) {
      const read = rel === "src/driver/session-switch.ts" ? engSrc("driver/session-switch.ts") : src(rel);
      expect(read, `${rel} 必须调用共用的 fillBorrowedKeys`).toContain("fillBorrowedKeys(");
    }
  });
});
