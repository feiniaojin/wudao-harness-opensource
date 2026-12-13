// round5 采纳（helixharness 变更清单封存）——driver 装配面：run 收束后，
// 封存的 change_manifest 以 generic entry 落进会话 JSONL（append-only、
// 内容寻址、可重推导）。driver 装配范式抄 engine/tests/steer-semantics.test.ts
// 的最小装配；零真实 provider。全部确定性。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ModelClient } from "@wudao-org/core";
import { createJsonlSessionStore } from "@wudao-org/core";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentDriver, type AgentDriver } from "../src/driver/agent-driver.js";
import { bindProviderPort, type ProviderPort } from "../src/ports/provider-port.js";

const execFileAsync = promisify(execFile);

// 引擎单测的最小 providerPort 假（同 steer-semantics：全部缺席值）。
bindProviderPort({
  outputEscalationLadderFor: () => undefined,
  outputLimitEscalateFor: () => undefined,
  formatFallbackTrail: () => "",
} as unknown as ProviderPort);

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd, encoding: "utf8" });
  return stdout;
}

const okModel = (): ModelClient => ({
  async generate() {
    return { role: "assistant", content: "好了" };
  },
});

let root: string;
let origCwd: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "manifest-wiring-"));
  origCwd = process.cwd();
  process.chdir(root);
  await mkdir(join(root, ".wudao", "sessions"), { recursive: true });
  await git(["init", "-q"], root);
  await git(["config", "user.email", "t@example.com"], root);
  await git(["config", "user.name", "t"], root);
  await writeFile(join(root, "seed.txt"), "seed\n", "utf8");
  await git(["add", "."], root);
  await git(["commit", "-q", "-m", "seed"], root);
});

afterEach(async () => {
  process.chdir(origCwd);
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function settle(driver: AgentDriver): Promise<void> {
  await until(() => driver.getStatus().busy === false, "driver idle");
  await wait(30);
  await until(() => driver.getStatus().busy === false, "driver truly idle");
}

function makeDriver(model: ModelClient, sessionId: string): { driver: AgentDriver; store: ReturnType<typeof createJsonlSessionStore> } {
  const store = createJsonlSessionStore(join(root, ".wudao", "sessions"));
  const driver = createAgentDriver({
    systemPrompt: "s",
    summarize: (toolName) => toolName,
    model,
    tools: [],
    gates: { todo: false, verify: false },
    sessionStore: store,
    workspaceRoot: root,
    sessionId,
  });
  return { driver, store };
}

const manifestEntries = async (store: ReturnType<typeof createJsonlSessionStore>, sessionId: string) => {
  const entries = await store.loadSessionEntries(sessionId);
  return entries.filter((e) => !("role" in e) && (e as { type?: string }).type === "change_manifest");
};

describe("run 收束封存 change_manifest（generic entry 车道）", () => {
  it("成功 run 后：一条 change_manifest 落 JSONL，hash 与工作区内容一致；后续 run 各封存一条（append-only）", async () => {
    const { driver, store } = makeDriver(okModel(), "sess-a");
    await writeFile(join(root, "changed.txt"), "changed-content\n", "utf8");
    expect(driver.submit("看一下")).toBe("started");
    await settle(driver);
    await until(async () => (await manifestEntries(store, "sess-a")).length === 1, "first change_manifest lands");
    const first = (await manifestEntries(store, "sess-a"))[0] as { type: string; data: { manifestSha256: string; entries: { path: string; hash: string }[]; sessionId: string } };
    expect(first.type).toBe("change_manifest");
    expect(first.data.sessionId).toBe("sess-a");
    const row = first.data.entries.find((e) => e.path === "changed.txt");
    expect(row).toBeDefined();
    const crypto = await import("node:crypto");
    expect(row!.hash).toBe(crypto.createHash("sha256").update("changed-content\n", "utf8").digest("hex"));

    // 第二个 run（改动不同）再封存一条 —— append-only，不覆写。
    await writeFile(join(root, "changed.txt"), "changed-again\n", "utf8");
    expect(driver.submit("再看一下")).toBe("started");
    await settle(driver);
    await until(async () => (await manifestEntries(store, "sess-a")).length === 2, "second change_manifest lands");
    const second = (await manifestEntries(store, "sess-a"))[1] as { data: { manifestSha256: string } };
    expect(second.data.manifestSha256).not.toBe(first.data.manifestSha256);
  });
});
