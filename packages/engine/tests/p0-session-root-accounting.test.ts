// P0 二修 12-18 —— 「在A项目切换工作空间，然后所有的会话都变了」残留。
// 首修（1dd96bc7）改对了**读侧**（过滤根=当前 agent 根、归属=agent_root
// 优先），但**记账侧**仍把新会话的 workspace_root 记在启动根上——桌面端
// 启动根=数据目录，owner=数据目录 → 在 A 的列表里被藏。本文件钉住记账侧
// 三缝的引擎切片（driver 级端到端见 cli/tests/p0-session-root-accounting）：
//   1. freshBoot 延迟记账：workspace_root = **活视图 agent 根**（getLiveRoot
//      缝——桌面 boot-adopt 后活根已是真实工作区 A），不再是启动根；
//   2. /clear 轮换的新段（桌面「新对话」=web /clear 臂）：onSessionCleared
//      武装 pendingRootSegment，新段**首条 user 轮**落 workspace_root(活根)
//      ——ω99-211 落盘延迟纪律原样（零消息段不落空行）；武装一次性；
//   3. 换会话（onHistoryReplaced）卸下武装——被采纳的是既有会话，不是新段。
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { AgentMessage, SessionEntry } from "@wudao-org/core";
import { createSessionPersistenceSeams } from "../src/driver/session-persist.js";
import { WORKSPACE_ROOT_ENTRY_TYPE } from "../src/services/session-list.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, what: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!(await cond())) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

interface SeamKit {
  readonly seams: ReturnType<typeof createSessionPersistenceSeams>;
  readonly store: ReturnType<typeof createJsonlSessionStore>;
  readonly sessionsDir: string;
  readonly live: { current: string };
  readonly driverBox: { current: { getSessionId(): string } | null };
  readonly failures: unknown[];
  readonly cleanup: () => Promise<void>;
}

/** 桌面形：ctx 无启动根面——记账根只经 getLiveRoot 活视图（agentRootBox 的
 * 缝内等价物）。RED 阶段（旧签名）多余属性被运行时忽略 → 记 undefined →
 * 断言红；GREEN 阶段即新契约。 */
async function makeKit(opts: { readonly fresh: boolean; readonly dataDir: string }): Promise<SeamKit> {
  const root = await mkdtemp(join(tmpdir(), "wudao-p02-seam-"));
  const sessionsDir = join(root, ".wudao", "sessions");
  await mkdir(sessionsDir, { recursive: true });
  const store = createJsonlSessionStore(sessionsDir);
  const loadedRef: AgentMessage[] = [];
  const failures: unknown[] = [];
  const live = { current: opts.dataDir };
  const driverBox: { current: { getSessionId(): string } | null } = { current: null };
  const seams = createSessionPersistenceSeams({
    store,
    loadedRef,
    sessionsDir,
    sessionId: "boot1",
    liveConfig: { provider: "p", model: "m", reasoningEffort: undefined } as never,
    allowlist: { clear: () => {} } as never,
    missionBox: {},
    memoryRuntime: { refresh: () => Promise.resolve() },
    driverBox: driverBox as never,
    persistFailed: (e: unknown) => {
      failures.push(e);
    },
    getModel: () => ({ rotate: () => {} }),
    persistState: { earlyUserPersist: Promise.resolve(), freshBootPending: opts.fresh },
    getLiveRoot: () => live.current,
  });
  return {
    seams,
    store,
    sessionsDir,
    live,
    driverBox,
    failures,
    cleanup: () => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }),
  };
}

const workspaceRootsOf = (entries: readonly SessionEntry[]): string[] =>
  entries
    .filter((e): e is { type: string; data: { root: string } } => !("role" in e) && e.type === WORKSPACE_ROOT_ENTRY_TYPE)
    .map((e) => e.data?.root);

describe("P0 二修 12-18 — freshBoot 记账根 = 活视图 agent 根", () => {
  it("首条 user 轮的延迟记账记活根（adopt 后的 A），不记启动根（数据目录）", async () => {
    const kit = await makeKit({ fresh: true, dataDir: "/wudao-desktop/data" });
    try {
      // 桌面 boot-adopt 已发生：活根=真实工作区 A（启动根仍是数据目录）。
      kit.live.current = "/ws/project-a";
      kit.seams.onUserTurn!({ role: "user", content: "hello in A" });
      await until(async () => (await kit.store.loadSessionEntries("boot1")).some((e) => "role" in e), "user line lands");
      const entries = await kit.store.loadSessionEntries("boot1");
      expect(workspaceRootsOf(entries)).toEqual(["/ws/project-a"]);
      // boot 段的既有记账面不动：model_change 照落（ω99-211 原语义）。
      expect(entries.some((e) => !("role" in e) && e.type === "model_change")).toBe(true);
      expect(kit.failures).toEqual([]);
    } finally {
      await kit.cleanup();
    }
  });

  it("无 boot-adopt（活根==启动根）：行为与旧语义一致（记启动根）", async () => {
    const kit = await makeKit({ fresh: true, dataDir: "/plain/boot" });
    try {
      kit.seams.onUserTurn!({ role: "user", content: "plain boot" });
      await until(async () => (await kit.store.loadSessionEntries("boot1")).some((e) => "role" in e), "user line lands");
      expect(workspaceRootsOf(await kit.store.loadSessionEntries("boot1"))).toEqual(["/plain/boot"]);
    } finally {
      await kit.cleanup();
    }
  });
});

describe("P0 二修 12-18 — /clear 轮换新段的归属记账", () => {
  it("clear 武装新段；新段首条 user 轮落 workspace_root(活根)；不落 model_change（M80 现状保持）", async () => {
    const kit = await makeKit({ fresh: false, dataDir: "/wudao-desktop/data" });
    try {
      kit.live.current = "/ws/project-a";
      kit.seams.onSessionCleared!({ fromSessionId: "boot1", toSessionId: "seg2" });
      kit.driverBox.current = { getSessionId: () => "seg2" };
      kit.seams.onUserTurn!({ role: "user", content: "new conversation in A" });
      await until(async () => (await kit.store.loadSessionEntries("seg2")).some((e) => "role" in e), "segment user line lands");
      const entries = await kit.store.loadSessionEntries("seg2");
      expect(workspaceRootsOf(entries)).toEqual(["/ws/project-a"]);
      // 归属条目先于 user 行（同 tick 内 FIFO——与 boot 段同纪律）。
      const rootIdx = entries.findIndex((e) => !("role" in e) && e.type === WORKSPACE_ROOT_ENTRY_TYPE);
      const userIdx = entries.findIndex((e) => "role" in e);
      expect(rootIdx).toBeGreaterThanOrEqual(0);
      expect(rootIdx).toBeLessThan(userIdx);
      // 轮换段不加 boot 记账面（model_change）——只补归属。
      expect(entries.some((e) => !("role" in e) && e.type === "model_change")).toBe(false);
      // 清边界照落旧段（fresh=false → else 臂）。
      const bootEntries = await kit.store.loadSessionEntries("boot1");
      expect(bootEntries.some((e) => !("role" in e) && e.type === "clear_boundary")).toBe(true);
      expect(kit.failures).toEqual([]);
    } finally {
      await kit.cleanup();
    }
  });

  it("武装一次性：新段第二轮回不重复落 workspace_root", async () => {
    const kit = await makeKit({ fresh: false, dataDir: "/d" });
    try {
      kit.live.current = "/ws/a";
      kit.seams.onSessionCleared!({ fromSessionId: "boot1", toSessionId: "seg2" });
      kit.driverBox.current = { getSessionId: () => "seg2" };
      kit.seams.onUserTurn!({ role: "user", content: "first" });
      await until(async () => workspaceRootsOf(await kit.store.loadSessionEntries("seg2")).length === 1, "root entry lands");
      kit.seams.onUserTurn!({ role: "user", content: "second" });
      await until(async () => (await kit.store.loadSessionEntries("seg2")).filter((e) => "role" in e).length >= 2, "second user line");
      await wait(50);
      expect(workspaceRootsOf(await kit.store.loadSessionEntries("seg2"))).toEqual(["/ws/a"]);
    } finally {
      await kit.cleanup();
    }
  });

  it("武装的段未物化就被换走（onHistoryReplaced）→ 卸下武装，不再落归属", async () => {
    const kit = await makeKit({ fresh: false, dataDir: "/d" });
    try {
      kit.seams.onSessionCleared!({ fromSessionId: "boot1", toSessionId: "seg2" });
      // 用户没在 seg2 说话，直接 resume/switch 采纳了既有会话 seg9。
      kit.seams.onHistoryReplaced!([{ role: "user", content: "adopted" }], "seg9");
      kit.driverBox.current = { getSessionId: () => "seg2" };
      kit.seams.onUserTurn!({ role: "user", content: "late turn on abandoned segment" });
      await until(async () => (await kit.store.loadSessionEntries("seg2")).some((e) => "role" in e), "user line lands");
      expect(workspaceRootsOf(await kit.store.loadSessionEntries("seg2"))).toEqual([]);
    } finally {
      await kit.cleanup();
    }
  });

  it("fresh boot 段被 /clear 放弃（未物化）：不落边界、新段武装照常", async () => {
    const kit = await makeKit({ fresh: true, dataDir: "/d" });
    try {
      kit.live.current = "/ws/a";
      kit.seams.onSessionCleared!({ fromSessionId: "boot1", toSessionId: "seg2" });
      await wait(50);
      // ω99-211：未物化的 boot 段不落 clear_boundary（既有语义钉住）。
      expect(await kit.store.loadSessionEntries("boot1")).toEqual([]);
      kit.driverBox.current = { getSessionId: () => "seg2" };
      kit.seams.onUserTurn!({ role: "user", content: "in A" });
      await until(async () => workspaceRootsOf(await kit.store.loadSessionEntries("seg2")).length === 1, "root lands");
      expect(workspaceRootsOf(await kit.store.loadSessionEntries("seg2"))).toEqual(["/ws/a"]);
    } finally {
      await kit.cleanup();
    }
  });

  it("/clear 臂的真实调用序：onSessionCleared 武装后 onHistoryReplaced(同 id) 紧随——武装保持（agent-driver :3903 的序）", async () => {
    const kit = await makeKit({ fresh: false, dataDir: "/d" });
    try {
      kit.live.current = "/ws/a";
      kit.seams.onSessionCleared!({ fromSessionId: "boot1", toSessionId: "seg2" });
      // driver 的 /clear 臂紧随 onHistoryReplaced(state.messages, 新段 id)——
      // 同一轮换的两半，不得卸掉刚武装的段。
      kit.seams.onHistoryReplaced!([], "seg2");
      kit.driverBox.current = { getSessionId: () => "seg2" };
      kit.seams.onUserTurn!({ role: "user", content: "in A after clear" });
      await until(async () => workspaceRootsOf(await kit.store.loadSessionEntries("seg2")).length === 1, "root lands");
      expect(workspaceRootsOf(await kit.store.loadSessionEntries("seg2"))).toEqual(["/ws/a"]);
    } finally {
      await kit.cleanup();
    }
  });
});
