// P0-3 用户裁定 12-18 —— 工作区=会话配置的核心语义重构（driver 级端到端，
// 红测先行：修复前 dist 上 contextRootSet 不存在 → 4 测全红；引擎切片/纯函
// 数面见 engine/tests/p0-session-root-*.test.ts）。
//
// 最终模型（用户裁定链 ③ + 补裁定「启动会话默认空间=当前上下文，用户可任
// 意切换会话的工作空间」）：
//   - 会话根绑定：会话的工作区在创建时定格（记账），此后不可被隐式改写。
//     chip 的纯上下文切换（contextRootSet）**不给活跃会话 append agent_root、
//     不改其根**——当前对话保持打开（乙），继续在原根跑工具。
//   - 工作区上下文根（contextRoot）：chip 切换只改它——管**新会话默认根**
//     （新对话/clear 轮换落 contextRoot：记账+活根）。（追加裁定第三条后
//     「列表过滤根」职责终结：列表恒全量，过滤只余 scope:"workspace" 能力。）
//   - 活跃会话的运行根：session 打开/切换/resume 时活根←该会话 agent_root
//     （无记录回 bootRoot——P0-5 用户裁定 12-19 resume 污染止血，原 contextRoot
//     兜底退役）；chip 切换在有会话打开时不动活根。
//   - agentRootSwitch op（确认卡「会话跟随」路径）**保留原语义**：显式切换
//     该会话的工作空间——append agent_root、移活根（用户自由改绑的入口；
//     /worktree enter/exit 是另一个，见 worktree-driver 家族）。
//   - boot-adopt：无会话（空对话）时 chip 切换活根随上下文一起落（既有行为
//     等价），归属由首条 user 轮的延迟记账（workspace_root）落账。
//
// 本文件跑在 engine dist 上（cli 惯例）——red 阶段 = 修复前 dist，green
// 阶段 = 重建后 dist。装配/助手沿兄弟文件 p0-session-root-accounting 的已
// 验证范式（bootDesktop 同形 + entries 形 workspaceRootsOf + 内联 await）。
process.env.WUDAO_GLOBAL_HOME = join(tmpdir(), `wudao-p03-cli-${process.pid}-${Date.now().toString(36)}`);

import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { ModelClient, ModelInput, AgentMessage } from "@wudao-org/core";
import type { ProviderConfig } from "@wudao-org/providers";
import { createDriverSession } from "../src/driver/session-engine.js";
import type { DriverSession, DriverSessionOptions } from "../src/driver/session-engine.js";
import { createLaneManager } from "../src/driver/lane-manager.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 8000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const config: ProviderConfig = { apiKey: "test-key", baseURL: "http://127.0.0.1:1/v1", model: "fake-model-x" };

/** 无限「ok」模型——多次 submit 不耗尽（createScriptedModel 会抛尽）。 */
function okModel(): ModelClient {
  return {
    async generate(_input: ModelInput): Promise<AgentMessage> {
      return { role: "assistant", content: "ok", stopReason: "end_turn" };
    },
  };
}

const roots: string[] = [];
const sessions: DriverSession[] = [];
afterEach(async () => {
  for (const s of sessions.splice(0)) await s.close();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10 });
});

const tmp = (): string => {
  const d = mkdtempSync(join(tmpdir(), "wudao-p03-cli-"));
  roots.push(d);
  return d;
};

interface Boot {
  readonly session: DriverSession;
  readonly root: string;
  readonly store: ReturnType<typeof createJsonlSessionStore>;
  /** P0-5：工具边界根的 box 镜像（session-gate 的 OPERATION root 读它）——
   * resume 只动内存活根时它必须同走（断言③用）。 */
  readonly box: { current: string };
}

/** 指定根上的会话（桌面形：sessionFresh 记账臂 + 私有 agentRootBox=工具边界
 * 缝；显式 sessionId——生产 resolveSession 同形）。 */
async function bootAt(root: string, sessionId: string): Promise<Boot> {
  const box = { current: root };
  const session = await createDriverSession({
    config,
    workspaceRoot: root,
    contextWindowTokens: 64_000,
    modelOverride: okModel(),
    tools: [],
    sessionId,
    sessionFresh: true,
    agentRootBox: box,
  });
  sessions.push(session);
  return { session, root, store: createJsonlSessionStore(join(root, ".wudao", "sessions")), box };
}

const workspaceRootsOf = (entries: readonly { type?: string; data?: { root?: string }; role?: string }[]): string[] =>
  entries
    .filter((e) => e.role === undefined && e.type === "workspace_root")
    .map((e) => e.data?.root);
const agentRootCountOf = (entries: readonly { type?: string; role?: string }[]): number =>
  entries.filter((e) => e.role === undefined && e.type === "agent_root").length;
const countType = (entries: readonly { type?: string; role?: string }[], type: string): number =>
  entries.filter((e) => e.role === undefined && e.type === type).length;

const settle = (s: DriverSession): Promise<void> => until(() => s.driver.isIdle(), "driver idle");

// ---------------------------------------------------------------------------
// A. 会话打开 → chip 切 B（contextRootSet 纯上下文）——裁定的五条病形
// ---------------------------------------------------------------------------

describe("P0-3 A：会话打开 → contextRootSet(B) 纯上下文切换", () => {
  it("①agent_root 条目数不变 ②活根仍 A ③列表恒全量（能力视图=B）④此后新对话落 B ⑤resume A 回 A", async () => {
    const { session, root: a, store } = await bootAt(tmp(), "boot-p03-a");
    const b = tmp();
    const driver = session.driver;

    // 打开 A 会话：首条 user 轮物化 boot 段（freshBoot 记账 workspace_root=A）。
    driver.submit("first conversation in A");
    await settle(session);
    const sid = driver.getSessionId();
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid)).length === 1, "boot workspace_root lands");
    expect(workspaceRootsOf(await store.loadSessionEntries(sid))).toEqual([a]);
    const beforeEntries = await store.loadSessionEntries(sid);
    const agentRootBefore = agentRootCountOf(beforeEntries);
    const wsRootBefore = countType(beforeEntries, "workspace_root");

    // chip 切 B：纯上下文（有会话打开——当前对话保持打开）。
    const ctx = await driver.contextRootSet(b);
    expect(ctx.contextRoot).toBe(b);
    expect(ctx.movedSessionRoot).toBe(false);

    // ①该会话的 agent_root / workspace_root 条目数不变（不可被隐式改写）。
    const afterEntries = await store.loadSessionEntries(sid);
    expect(agentRootCountOf(afterEntries)).toBe(agentRootBefore);
    expect(countType(afterEntries, "workspace_root")).toBe(wsRootBefore);

    // ②活根仍 A：driver 自读面（agentRootStatus 的 agentRoot）+ 状态帧。
    expect((await driver.agentRootStatus()).agentRoot).toBe(a);
    expect(driver.getStatus().agentRoot).toBe(a);
    // 状态帧携带 contextRoot（过滤根镜像）。
    expect(driver.getStatus().contextRoot).toBe(b);
    // ③列表（P0-3 第三条追加裁定：恒全量）——A/B 会话与活跃会话全显，行带
    //    ownerRoot 供归属分辨；过滤能力（scope:"workspace"，过滤根=
    //    contextRoot=B）同形钉住：B 的可见，A 的（含活跃会话）不可见。
    await store.append("sb", { role: "user", content: "session in B" });
    await store.appendEntry("sb", { type: "agent_root", data: { path: b, at: "2026-12-18T00:00:00.000Z" } });
    await store.append("sa", { role: "user", content: "session in A" });
    await store.appendEntry("sa", { type: "workspace_root", data: { root: a } });
    await until(async () => (await driver.sessions()).some((r) => r.id === "sb"), "sb in the all list");
    expect(new Set((await driver.sessions()).map((r) => r.id))).toEqual(new Set(["sb", "sa", sid]));
    const scoped = await driver.sessions({ scope: "workspace" });
    expect(new Set(scoped.map((r) => r.id))).toEqual(new Set(["sb"]));
    const by = new Map((await driver.sessions()).map((r) => [r.id, r]));
    expect(by.get("sb")?.ownerRoot).toBe(b);
    expect(by.get("sa")?.ownerRoot).toBe(a);

    // ④此后「新对话」落 B：/clear 轮换——活根对齐 contextRoot，新段归属记账 B。
    expect(driver.submit("/clear")).toBe("cleared");
    const sid2 = driver.getSessionId();
    expect(sid2).not.toBe(sid);
    await until(async () => (await driver.agentRootStatus()).agentRoot === b, "rotation re-roots live root to context");
    driver.submit("new conversation in B");
    await settle(session);
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid2)).length === 1, "rotation segment accounting");
    expect(workspaceRootsOf(await store.loadSessionEntries(sid2))).toEqual([b]);
    expect(agentRootCountOf(await store.loadSessionEntries(sid2))).toBe(0);

    // ⑤resume A 会话 → 活根回 A（会话自己的绑定根）；contextRoot 留 B（乙）。
    const outcome = await driver.resume(sid);
    expect(outcome.ok).toBe(true);
    await until(async () => (await driver.agentRootStatus()).agentRoot === a, "resume re-roots to session A");
    expect(driver.getStatus().contextRoot).toBe(b);
  });
});

// ---------------------------------------------------------------------------
// B. 确认卡路径 agentRootSwitch（P0-4 用户裁定 12-18 改帽：会话切根不牵动
//    上下文——移动的是本会话的根，新会话默认空间保持用户原上下文）
// ---------------------------------------------------------------------------

describe("P0-3 B：agentRootSwitch（确认卡「会话跟随」）——会话自己的改绑", () => {
  it("append agent_root + 移活根；contextRoot 不牵动（新对话默认空间保持用户原上下文）", async () => {
    const { session, root: a, store } = await bootAt(tmp(), "boot-p03-b");
    const b = tmp();
    const driver = session.driver;
    driver.submit("conversation in A");
    await settle(session);
    const sid = driver.getSessionId();
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid)).length === 1, "boot workspace_root lands");

    const sw = await driver.agentRootSwitch(b);
    expect(sw.applied).toBe(true);
    expect(sw.queued).toBe(false);
    // append agent_root（显式改绑落账——138 的重放真相源）。
    await until(async () => agentRootCountOf(await store.loadSessionEntries(sid)) === 1, "agent_root appended");
    // 活根 = B（本会话的根——会话内切根合法且跟随）。
    expect((await driver.agentRootStatus()).agentRoot).toBe(b);
    // P0-4：contextRoot 不随确认卡牵动（状态帧同钉——新会话默认空间=用户原上下文 A）。
    expect(driver.getStatus().contextRoot).toBe(a);
    expect((await driver.agentRootStatus()).contextRoot).toBe(a);
    // 归属已随 agent_root 落 B：scope 能力（过滤根=contextRoot=A）下该会话不再可见。
    await until(async () => !(await driver.sessions({ scope: "workspace" })).some((r) => r.id === sid), "rebound session left scope A");
  });
});

// ---------------------------------------------------------------------------
// C. 无会话（boot-adopt 等价）：chip 切换活根随上下文一起落
// ---------------------------------------------------------------------------

describe("P0-3 C：空对话时 contextRootSet = 既有行为等价", () => {
  it("movedSessionRoot=true：活根落 B、零 agent_root、首条 user 轮记账 workspace_root=B", async () => {
    const { session, root: a, store } = await bootAt(tmp(), "boot-p03-c");
    const b = tmp();
    const driver = session.driver;
    const ctx = await driver.contextRootSet(b);
    expect(ctx.movedSessionRoot).toBe(true);
    expect(ctx.contextRoot).toBe(b);
    expect((await driver.agentRootStatus()).agentRoot).toBe(b);

    // 会话创建时定格：首条 user 轮的延迟记账落 workspace_root=B（非 agent_root）。
    driver.submit("start working in B");
    await settle(session);
    const sid = driver.getSessionId();
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid)).length === 1, "boot workspace_root lands");
    expect(workspaceRootsOf(await store.loadSessionEntries(sid))).toEqual([b]);
    expect(agentRootCountOf(await store.loadSessionEntries(sid))).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// D. P0-5 用户裁定 12-19（resume 污染止血 + 补记账加门）——resume 无记录会话
//    的活根回落 **bootRoot**（core.o.workspaceRoot：会话锚/老会话的创建地与
//    默认空间——不随 chip 切根漂移）；纯兜底采纳只动内存活根，不落盘。
//    事故链（12-19 用户实测）：chip 切 B 落进程级 contextRoot=B → B 上下文点
//    开无记录老会话 X → 旧兜底把活根拉到 B + ensure 把 workspace_root=B 永久
//    写进 X 的 JSONL——逐个点开老会话=逐个被改写成 B（「全都变成了同一个空间」）。
// ---------------------------------------------------------------------------

describe("P0-5 D：resume 无记录会话的活根回落 bootRoot（不吃上下文）", () => {
  it("B 上下文点开无记录老会话 → ①活根=bootRoot（非 B）②JSONL 零新增条目③工具边界在 bootRoot", async () => {
    const { session, root: a, store, box } = await bootAt(tmp(), "boot-p05-d");
    const b = tmp();
    const driver = session.driver;
    // 预置一条「从未记录任何根」的老会话 X（pre-M58 形）。
    await store.append("legacy-p05", { role: "user", content: "old conversation, no root entries" });

    driver.submit("conversation in A");
    await settle(session);
    // chip 切 B（纯上下文——会话打开，活根留 A）→ B 上下文（事故前提）。
    await driver.contextRootSet(b);
    expect((await driver.agentRootStatus()).agentRoot).toBe(a);

    const before = await store.loadSessionEntries("legacy-p05");
    const outcome = await driver.resume("legacy-p05");
    expect(outcome.ok).toBe(true);
    // ①活根 = bootRoot（A），不是 B（当前上下文）；contextRoot 不被 resume
    //   牵动（乙——用户上下文保持）。
    await until(async () => (await driver.agentRootStatus()).agentRoot === a, "no-record resume falls back to BOOT root");
    expect(driver.getStatus().contextRoot).toBe(b);
    // ②补记账关门：X 的 JSONL 零新增条目（纯兜底采纳只动内存活根，不落盘）。
    await wait(200); // ensure 若误跑，resumeFn 尾部的 append 早已落盘
    expect(await store.loadSessionEntries("legacy-p05")).toEqual(before);
    expect(workspaceRootsOf(await store.loadSessionEntries("legacy-p05"))).toEqual([]);
    // ③工具边界（agentRootBox——权限 OPERATION root 的喂食面）同在 bootRoot。
    expect(box.current).toBe(a);
  });

  it("X 有 agent_root=R（真命中）→ 活根=R、ensure 仍补 workspace_root=R", async () => {
    const { session, store } = await bootAt(tmp(), "boot-p05-e");
    const b = tmp();
    const r = tmp();
    const driver = session.driver;
    await store.append("rec-p05", { role: "user", content: "session with its own recorded root" });
    await store.appendEntry("rec-p05", { type: "agent_root", data: { path: r, at: "2026-12-19T00:00:00.000Z" } });

    driver.submit("conversation in A");
    await settle(session);
    await driver.contextRootSet(b); // B 上下文

    const outcome = await driver.resume("rec-p05");
    expect(outcome.ok).toBe(true);
    // 会话自身条目命中：活根=R——既不吃上下文 B，也不吃 bootRoot 兜底。
    await until(async () => (await driver.agentRootStatus()).agentRoot === r, "own agent_root wins over context and boot");
    // 真命中仍补：ensure 把 workspace_root 对齐到 R（agent_root 归属优先，补写
    // 冗余但无害——加门只关「纯兜底」臂，不误伤有真相源的会话）。
    await until(async () => workspaceRootsOf(await store.loadSessionEntries("rec-p05")).length === 1, "re-point still lands for recorded sessions");
    expect(workspaceRootsOf(await store.loadSessionEntries("rec-p05"))).toEqual([r]);
  });
});

// ---------------------------------------------------------------------------
// P0-4 用户裁定 12-18（会话切根不牵动上下文）——「A 会话切换工作空间，不允
// 许影响到其他会话」。红测三条病形：①确认卡 agentRootSwitch ②/worktree
// （worktree-driver 家族）③车道 adopt。唯二合法的 contextRoot 变更 =
// contextRootSet（chip 显式切上下文）与 boot-adopt（bootRootAdopt 通道）。
// ---------------------------------------------------------------------------

describe("P0-4 ①：A 会话 agentRootSwitch 到 B → 新对话（/clear 轮换）落原 contextRoot", () => {
  it("contextRoot 全程留 A；轮换活根对齐 A；新段记账 [A] 且根条目先于首条 user 行落", async () => {
    const { session, root: a, store } = await bootAt(tmp(), "boot-p04-a");
    const b = tmp();
    const driver = session.driver;
    driver.submit("conversation in A");
    await settle(session);
    const sid = driver.getSessionId();
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid)).length === 1, "boot workspace_root lands");

    // 确认卡改绑：本会话的根 → B；contextRoot 不牵动（状态帧即时钉）。
    const sw = await driver.agentRootSwitch(b);
    expect(sw.applied).toBe(true);
    expect((await driver.agentRootStatus()).agentRoot).toBe(b);
    expect(driver.getStatus().contextRoot).toBe(a);

    // 新对话（/clear 轮换）落**原 contextRoot**（A）而非 B。
    expect(driver.submit("/clear")).toBe("cleared");
    const sid2 = driver.getSessionId();
    expect(sid2).not.toBe(sid);
    await until(async () => (await driver.agentRootStatus()).agentRoot === a, "rotation re-roots to ORIGINAL context");
    driver.submit("new conversation stays in A");
    await settle(session);
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid2)).length === 1, "rotation segment accounting");
    expect(workspaceRootsOf(await store.loadSessionEntries(sid2))).toEqual([a]);
    expect(agentRootCountOf(await store.loadSessionEntries(sid2))).toBe(0);
    // 加严裁定（会话层保存）：段物化即自带自己的根——workspace_root 与首条
    // user 行同 tick 落且先于它（store 单 FIFO 保序；武装-消费等价保形钉）。
    const entries2 = await store.loadSessionEntries(sid2);
    const rootIdx = entries2.findIndex((e) => e.role === undefined && e.type === "workspace_root");
    const userIdx = entries2.findIndex((e) => e.role === "user");
    expect(rootIdx).toBeGreaterThanOrEqual(0);
    expect(userIdx).toBeGreaterThan(rootIdx);
  });
});

describe("P0-4 ②车道：主会话切根不牵动新开车道默认根；车道自身切根不牵动主上下文", () => {
  it("主 contextRoot 留 A → 新开车道落 A；车道 agentRootSwitch 后主 contextRoot 仍 A", async () => {
    const { session, root: a } = await bootAt(tmp(), "boot-p04-lane");
    const b = tmp();
    const c = tmp();
    const driver = session.driver;
    driver.submit("conversation in A");
    await settle(session);

    // 主会话确认卡切到 B：contextRoot 留 A（事故缝①在车道面的投影）。
    await driver.agentRootSwitch(b);
    expect(driver.getStatus().contextRoot).toBe(a);

    // 新开车道（web 忙时「新对话」形）：默认根=主车道**上下文根**（A），
    // 不吃主会话的切根（修复前 contextRoot 被拖到 B → 车道落 B）。
    const laneBase: DriverSessionOptions = {
      config,
      workspaceRoot: a,
      contextWindowTokens: 64_000,
      modelOverride: okModel(),
      tools: [],
    };
    const lm = createLaneManager({ main: session, base: laneBase });
    try {
      const lane = await lm.open("p04-lane-1");
      await until(async () => (await lane.agentRootStatus()).agentRoot === a, "lane adopts the main CONTEXT root");
      expect((await lane.agentRootStatus()).agentRoot).toBe(a);

      // 车道自身切根：车道会话自己的事——主 contextRoot 不动。
      const laneSw = await lane.agentRootSwitch(c);
      expect(laneSw.applied).toBe(true);
      expect((await lane.agentRootStatus()).agentRoot).toBe(c);
      expect(driver.getStatus().contextRoot).toBe(a);
    } finally {
      await lm.close("p04-lane-1").catch(() => undefined);
    }
  });
});

describe("P0-4 ③（加严裁定）：已物化会话的目录只从会话自身存储读取", () => {
  it("建会话后 chip 切 contextRoot → 该会话 ownerRoot/条目/resume 根均不变", async () => {
    const { session, root: a, store } = await bootAt(tmp(), "boot-p04-own");
    const b = tmp();
    const driver = session.driver;
    driver.submit("conversation in A");
    await settle(session);
    const sid = driver.getSessionId();
    await until(async () => workspaceRootsOf(await store.loadSessionEntries(sid)).length === 1, "entry lands");

    // chip 纯上下文切 B（会话打开）——已建会话的归属不可被全局变化追溯影响。
    await driver.contextRootSet(b);
    const by = new Map((await driver.sessions()).map((r) => [r.id, r]));
    expect(by.get(sid)?.ownerRoot).toBe(a);
    expect(workspaceRootsOf(await store.loadSessionEntries(sid))).toEqual([a]);

    // resume 该会话：活根回它自己记录的 A（归属根链首选自身条目）。
    expect(driver.submit("/clear")).toBe("cleared");
    driver.submit("second conversation in A");
    await settle(session);
    const outcome = await driver.resume(sid);
    expect(outcome.ok).toBe(true);
    await until(async () => (await driver.agentRootStatus()).agentRoot === a, "resume roots to the session's OWN record");
    expect(driver.getStatus().contextRoot).toBe(b);
  });
});
