// 2026-12-01 凭证删除失效弧（OSS PR#5 eb560b49 语义移植适配，2026-12-07）—
// 删除 provider 的 Key 后，「正用着它」的 live 会话必须立即失效，且只问被删
// provider 的 Key（删 deepseek 不动正在用 glm 自有 Key 的会话）。
//
// 引擎（P4 迁包后）的 live 池每请求重读凭据文件（session-key-resolver §4.1
// —— spend-after-delete 的架构级根治：OSS 版要摘内存快照，本引擎根本没有
// 快照可摘），故 PR 的 revokeCredentialKeys 在这里是「删除前的命中探针」：
// 真 seam → 解析链（env 门控 → 凭据文件 → borrow 过滤）按值命中。文件用真
// 实临时 home（createKeyResolverDeps 构造期要读 bootFileKeys——与生产同形），
// 不触系统家目录；不落任何会话盘（workspaceRoot 用临时目录）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { asMutableConfig } from "../src/commands/model.js";
import { deleteProviderKey, readCredentialsFileSync, saveProviderKey } from "../src/credentials.js";
import { createKeyResolverDeps, resolveSessionKeys } from "../src/driver/session-key-resolver.js";
import { createProviderSwitchSeam } from "../src/driver/session-engine-switch.js";
import type { ProviderSwitchCtx } from "../src/driver/session-engine-switch.js";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import { createScriptedModel } from "@wudao-org/core";
import { summarizeToolCall } from "../src/log.js";

let home: string;
let root: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "wudao-revoke-home-"));
  root = mkdtempSync(join(tmpdir(), "wudao-revoke-root-"));
});
afterEach(() => {
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const env = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ WUDAO_GLOBAL_HOME: home, ...extra });

/** Mount the REAL seam + a real driver over a live config and resolver deps
 *  pointed at the temp home. Only the members under test need ctx fields;
 *  everything else is an unused construction-time stub (the seam destructures
 *  eagerly but never invokes them on this path). */
function mounted(liveConfig: ReturnType<typeof asMutableConfig>, e: NodeJS.ProcessEnv, borrowed: string[] = []) {
  const borrowedKeys = borrowed;
  const keyResolverDeps = createKeyResolverDeps({
    config: liveConfig,
    provider: () => liveConfig.provider,
    env: e,
    borrowed: () => borrowedKeys,
  });
  const seam = createProviderSwitchSeam({
    liveConfig,
    borrowedKeys,
    keyResolverDeps,
  } as unknown as ProviderSwitchCtx);
  // 最小 driver 形（同 settings-ops.test.ts 的构造）：本测试不触发任何
  // 会话落盘。
  const driver = createAgentDriver({
    model: createScriptedModel([{ role: "assistant", content: "ok" }]),
    systemPrompt: "s",
    summarize: summarizeToolCall,
    workspaceRoot: root,
    onProviderSwitch: seam,
  });
  return { driver, seam, keyResolverDeps, borrowedKeys };
}

describe("revokeCredentialKeys — 精确探针命中，删 ds 不动 glm", () => {
  it("live 会话正用被删 provider 的文件 Key → 探针命中；删除后解析链即刻失去该值", async () => {
    const e = env();
    await saveProviderKey("deepseek", "sk-ds-1", e);
    const live = asMutableConfig({
      apiKey: "sk-ds-1",
      apiKeys: ["sk-ds-1"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-chat",
      provider: "deepseek",
    });
    const { driver, keyResolverDeps } = mounted(live, e);

    // 删除前：解析链 [file[deepseek]] 含被删值 → 命中（调用方据此 interrupt）。
    expect(driver.revokeCredentialKeys(["sk-ds-1"])).toBe(true);
    // 删除后：文件即真相，下一次请求的解析链自动不再含该值（无需重启、
    // 无需重建客户端——这正是 PR#5 语义在每请求重读架构下的形态）。
    await deleteProviderKey("deepseek", e);
    expect(resolveSessionKeys(keyResolverDeps)).toEqual([]);
  });

  it("删 ds 但当前会话用的是 glm 自有 Key → 不命中、零改动", async () => {
    const e = env();
    await saveProviderKey("deepseek", "sk-deepseek-deleted", e);
    await saveProviderKey("glm", "sk-glm-own", e);
    const live = asMutableConfig({
      apiKey: "sk-glm-own",
      apiKeys: ["sk-glm-own"],
      baseURL: "https://open.bigmodel.cn",
      model: "glm-4.6",
      provider: "glm",
    });
    const { driver, keyResolverDeps } = mounted(live, e);

    // 被删的是 ds 的 Key 值，glm 会话的解析链（file[glm]）不含它。
    expect(driver.revokeCredentialKeys(["sk-deepseek-deleted"])).toBe(false);
    await deleteProviderKey("deepseek", e);
    // glm 会话的服务不受任何影响。
    expect(resolveSessionKeys(keyResolverDeps)).toEqual(["sk-glm-own"]);
    expect(readCredentialsFileSync(e)["glm"]).toBe("sk-glm-own");
  });

  it("borrow 槽借来的正是被删值（跨供应商回退）→ 命中；删除后 borrow 过滤自动摘除", async () => {
    const e = env();
    await saveProviderKey("deepseek", "sk-ds-1", e);
    // glm 无自有 Key，切过去时借了 ds 的池（§4.1a）。生产形态：resolve 出的
    // 目标 config 带着借来的 Key（borrow 只发生在 next.apiKey !== undefined
    // 时），applyProviderConfig 已把它同步进 liveConfig——所以这里的
    // apiKey 就是借来的值本身（在文件里仍由 ds 行持有，构造期的
    // externalBootKeys 按值排除它，不会抢占解析链）。borrow 槽的存活过滤
    // 因文件尚有该值而放行——解析链正用被删值。
    const live = asMutableConfig({
      apiKey: "sk-ds-1",
      apiKeys: ["sk-ds-1"],
      baseURL: "https://open.bigmodel.cn",
      model: "glm-4.6",
      provider: "glm",
    });
    const { driver, keyResolverDeps } = mounted(live, e, ["sk-ds-1"]);

    expect(resolveSessionKeys(keyResolverDeps)).toEqual(["sk-ds-1"]);
    expect(driver.revokeCredentialKeys(["sk-ds-1"])).toBe(true);
    // 值的源头（ds 的文件行）一删，borrow 过滤按值摘除——「用着被删凭证」
    // 的借用会话立即失去服务，这正是 PR#5 要堵的 spend-after-delete。
    await deleteProviderKey("deepseek", e);
    expect(resolveSessionKeys(keyResolverDeps)).toEqual([]);
  });

  it("env 拥有者不命中：会话服务 env 键，文件删除动不了它的服务", async () => {
    const e = env({ WUDAO_API_KEY: "sk-env", WUDAO_PROVIDER: "deepseek" });
    await saveProviderKey("deepseek", "sk-file", e);
    const live = asMutableConfig({
      apiKey: "sk-env",
      apiKeys: ["sk-env"],
      baseURL: "https://api.deepseek.com",
      model: "deepseek-chat",
      provider: "deepseek",
    });
    const { driver, keyResolverDeps } = mounted(live, e);

    // 解析链走 env（门控：deepseek 是 selected）——删文件键不影响服务，
    // 回执不得谎报「已失效」。
    expect(resolveSessionKeys(keyResolverDeps)).toEqual(["sk-env"]);
    expect(driver.revokeCredentialKeys(["sk-file"])).toBe(false);
  });

  it("空列表不误伤：零改动", async () => {
    const e = env();
    await saveProviderKey("glm", "sk-glm-own", e);
    const live = asMutableConfig({
      apiKey: "sk-glm-own",
      apiKeys: ["sk-glm-own"],
      baseURL: "https://open.bigmodel.cn",
      model: "glm-4.6",
      provider: "glm",
    });
    const { driver } = mounted(live, e);

    expect(driver.revokeCredentialKeys([])).toBe(false);
  });
});
