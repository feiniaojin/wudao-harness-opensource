// 三文件存储 §2.3/§3 验收（spec §5.4 #13-#16/#17/#18 的 resume 切片）：resume
// 先读 ctx 视图、对账、回退与重建；全量日志逐字节不变是每个场景的回归钉。
// 复用 m52-ctx 的 driver harness（scripted model，零真实模型）。
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, rm, readFile, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, applySummaryMarkers, writeCtxFile, readCtxFile, messageEntryId, nodeKey, SUMMARY_MARKER } from "@wudao-org/core";
import type { AgentMessage, ModelClient } from "@wudao-org/core";
import { createAgentDriver } from "../src/driver/agent-driver.js";
import { buildActiveBranchEntry } from "../src/session-entry.js";

const noopModel: ModelClient = {
  async generate() {
    return { role: "assistant", content: "ok" };
  },
};
const summarize = (_t: string, i: Record<string, unknown>): string => `${i["path"] ?? ""}`;

async function newWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "ctx-resume-"));
  await mkdir(join(dir, ".wudao", "sessions"), { recursive: true });
  return dir;
}

function makeDriver(root: string, systemPrompt = "BOOT-PROMPT") {
  const driver = createAgentDriver({
    model: noopModel,
    tools: [],
    systemPrompt,
    summarize,
    workspaceRoot: root,
    compaction: { contextWindowTokens: 64_000 },
  });
  return driver;
}

/** A compacted session on disk: full log = [marker, tail…] and a ctx file
 *  snapshot at the recorded size. Returns the paths' contents for tweaking. */
async function seedCompacted(root: string, id: string): Promise<{ window: AgentMessage[]; ctxBytes: number }> {
  const sessionsDir = join(root, ".wudao", "sessions");
  const store = createJsonlSessionStore(sessionsDir);
  const window: AgentMessage[] = [
    { role: "user", content: `${SUMMARY_MARKER} frozen` },
    { role: "user", content: "kept-a" },
    { role: "assistant", content: "kept-b" },
  ];
  for (const m of window) await store.append(id, m);
  const ctxBytes = (await stat(join(sessionsDir, `${id}.jsonl`))).size;
  await writeCtxFile(sessionsDir, id, { v: 1, systemPrompt: "SNAPSHOT-PROMPT", createdAt: "2026-12-11T00:00:00.000Z", fullLogBytes: ctxBytes, ctxLastEntryId: messageEntryId(window[window.length - 1]!) }, window);
  return { window, ctxBytes };
}

const settle = () => new Promise((r) => setTimeout(r, 120)); // fire-and-forget heal/rebuild writes

/** P0 二修 12-18（钉随迁）→ P0-5 用户裁定 12-19（补记账加门）——resume 的
 * 归属 re-point 尾行：resumeFn 在时钟决策之后落 ensureWorkspaceRootEntry
 * (store, id, agentWorkspaceRoot)，且**仅当归属根来自会话自身条目**（真命中）
 * 才落。本文件夹具会话从未记录根 → 加门后尾部恒空（纯兜底采纳不落盘）；
 * #17「全量日志逐字节不变」的本义是 append-only（无改写），随源演进为：
 * 原字节仍是**前缀** + 尾部若非空则恰是这条归属行。 */
async function expectLogAppendOnly(root: string, id: string, logBefore: string): Promise<string> {
  const sessionsDir = join(root, ".wudao", "sessions");
  const after = await readFile(join(sessionsDir, `${id}.jsonl`), "utf8");
  expect(after.startsWith(logBefore)).toBe(true); // 原字节仍是前缀——append-only 纪律原样
  const tail = after.slice(logBefore.length);
  if (tail !== "") {
    expect(tail).toBe(`${JSON.stringify({ type: "workspace_root", data: { root } })}\n`); // 尾部恰是归属行，无其他私货
  }
  return tail;
}

describe("resume reads the ctx view first (§2.3/§3.2)", () => {
  it("#13 crash A: full log appends the ctx missed → reconciled tail, ctx healed, systemPrompt bytes reproduced", async () => {
    const root = await newWorkspace();
    try {
      const { window } = await seedCompacted(root, "ca");
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      const missed: AgentMessage[] = [
        { role: "user", content: "missed-question" },
        { role: "assistant", content: "missed-answer" },
      ];
      for (const m of missed) await store.append("ca", m);
      const logBefore = await readFile(join(sessionsDir, "ca.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("ca")).toEqual({ ok: true });
      expect(driver.state.messages).toEqual([...window, ...missed]); // no message lost
      expect(driver.state.systemPrompt).toBe("SNAPSHOT-PROMPT"); // §2.1 byte snapshot, not the boot rebuild
      await settle();
      const healed = await readCtxFile(sessionsDir, "ca");
      expect(healed!.messages).toEqual([...window, ...missed]);
      // P0 二修 12-18（钉随迁）：对账基线=**对账时刻**的日志尺寸——归属
      // re-point 尾行在对账之后落（resumeFn 尾部），恰差这一行的字节。
      const tail13 = await expectLogAppendOnly(root, "ca", logBefore);
      expect(healed!.header.fullLogBytes).toBe((await stat(join(sessionsDir, "ca.jsonl"))).size - Buffer.byteLength(tail13)); // accounting baseline is current
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("#14 crash B: corrupt ctx → legacy full-log fallback + ctx rebuilt from the window", async () => {
    const root = await newWorkspace();
    try {
      const { window } = await seedCompacted(root, "cb");
      const sessionsDir = join(root, ".wudao", "sessions");
      const ctxFile = join(sessionsDir, "cb.ctx.jsonl");
      const good = await readFile(ctxFile, "utf8");
      await writeFile(ctxFile, good.slice(0, Math.floor(good.length / 2)), "utf8"); // truncated mid-write
      const logBefore = await readFile(join(sessionsDir, "cb.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("cb")).toEqual({ ok: true });
      // the legacy projection (chain:true — Step 1 flips this call site to the
      // last-window semantic; the fallback itself is unchanged by this step)
      const expected = applySummaryMarkers(window, { chain: true });
      expect(driver.state.messages).toEqual(expected);
      await settle();
      const rebuilt = await readCtxFile(sessionsDir, "cb");
      expect(rebuilt).toBeDefined(); // §3.1 row 4: fallback + rebuild
      expect(rebuilt!.messages[0]?.content).toBe(`${SUMMARY_MARKER} frozen`);
      await expectLogAppendOnly(root, "cb", logBefore); // #17（P0 二修 12-18 钉随迁：前缀不变 + 归属 re-point 尾行）
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("#15 crash C: summary landed in the full log, ctx not rebuilt → fallback reads the NEW boundary + ctx rebuilt to it", async () => {
    const root = await newWorkspace();
    try {
      const { window } = await seedCompacted(root, "cc");
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      const fresh: AgentMessage[] = [
        { role: "user", content: `${SUMMARY_MARKER} fresh summary` },
        { role: "user", content: "after-new-boundary" },
      ];
      for (const m of fresh) await store.append("cc", m);
      const logBefore = await readFile(join(sessionsDir, "cc.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("cc")).toEqual({ ok: true });
      // the new summary is read (补齐到新边界) — via the fallback path
      expect(driver.state.messages.some((m) => m.content === `${SUMMARY_MARKER} fresh summary`)).toBe(true);
      await settle();
      const rebuilt = await readCtxFile(sessionsDir, "cc");
      expect(rebuilt).toBeDefined();
      expect(rebuilt!.messages[0]?.content).toBe(`${SUMMARY_MARKER} fresh summary`); // rebuilt to the NEW window
      expect(rebuilt!.messages).toEqual([fresh[0]!, fresh[1]!]); // last-window shape: summary + after
      await expectLogAppendOnly(root, "cc", logBefore); // #17（P0 二修 12-18 钉随迁：前缀不变 + 归属 re-point 尾行）
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("#16 no ctx file (uncompacted session) → legacy path, byte-identical behavior", async () => {
    const root = await newWorkspace();
    try {
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      const plain: AgentMessage[] = [
        { role: "user", content: "one" },
        { role: "assistant", content: "two" },
        { role: "user", content: "three" },
      ];
      for (const m of plain) await store.append("nc", m);
      const logBefore = await readFile(join(sessionsDir, "nc.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("nc")).toEqual({ ok: true });
      expect(driver.state.messages).toEqual(applySummaryMarkers(plain, { chain: true })); // identity for a marker-free chain
      expect(driver.state.systemPrompt).toBe("BOOT-PROMPT"); // no snapshot → boot prompt untouched
      await settle();
      expect(await readCtxFile(sessionsDir, "nc")).toBeUndefined(); // no window → no lazy ctx
      await expectLogAppendOnly(root, "nc", logBefore); // #17（P0 二修 12-18 钉随迁：前缀不变 + 归属 re-point 尾行）
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("#18 pet-lane shape: three summaries in the log, ctx at the last window → resume yields ONLY the last window", async () => {
    const root = await newWorkspace();
    try {
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      const log: AgentMessage[] = [
        { role: "user", content: "ancient-original" },
        { role: "user", content: `${SUMMARY_MARKER} one` },
        { role: "user", content: "between-windows" },
        { role: "user", content: `${SUMMARY_MARKER} two` },
        { role: "user", content: "also-folded-eventually" },
        { role: "user", content: `${SUMMARY_MARKER} three` },
        { role: "user", content: "live-tail-a" },
        { role: "assistant", content: "live-tail-b" },
      ];
      for (const m of log) await store.append("pet", m);
      const ctxBytes = (await stat(join(sessionsDir, "pet.jsonl"))).size;
      const lastWindow = log.slice(5)!;
      await writeCtxFile(sessionsDir, "pet", { v: 1, systemPrompt: "PET-SNAPSHOT", createdAt: "2026-12-11T00:00:00.000Z", fullLogBytes: ctxBytes, ctxLastEntryId: messageEntryId(lastWindow[lastWindow.length - 1]!) }, lastWindow);
      const logBefore = await readFile(join(sessionsDir, "pet.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("pet")).toEqual({ ok: true });
      expect(driver.state.messages).toEqual(lastWindow); // ONLY the last window
      expect(driver.state.messages.some((m) => m.content === `${SUMMARY_MARKER} one`)).toBe(false);
      expect(driver.state.messages.some((m) => m.content === `${SUMMARY_MARKER} two`)).toBe(false);
      expect(driver.state.systemPrompt).toBe("PET-SNAPSHOT");
      await expectLogAppendOnly(root, "pet", logBefore); // #17（P0 二修 12-18 钉随迁：前缀不变 + 归属 re-point 尾行）
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("review 修 2 — /rewind turn divergence: abandoned turns stay in the file, resume serves the ACTIVE chain only (ctx falls back + rebuilds)", async () => {
    const root = await newWorkspace();
    try {
      const { window } = await seedCompacted(root, "rw");
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      // The rewound-away turns: still APPENDED to the file (branch semantics,
      // never truncation) — everything rewindTurn leaves behind.
      const abandoned: AgentMessage[] = [
        { role: "user", content: "turn-that-got-rewound" },
        { role: "assistant", content: "its-answer" },
      ];
      for (const m of abandoned) await store.append("rw", m);
      // The post-rewind continuation: the next submit links its parentUuid AT
      // THE CUT (rewindTurn's contract), jumping over the abandoned turns —
      // this is what actually forks them off the active chain.
      const cutKey = nodeKey(window[window.length - 1]!);
      const continued: AgentMessage = { role: "user", content: "post-rewind-turn", parentUuid: cutKey };
      await store.append("rw", continued);
      // The active_branch entry the swap records (leafKey = the cut tip).
      await store.appendEntry("rw", buildActiveBranchEntry(cutKey));
      const logBefore = await readFile(join(sessionsDir, "rw.jsonl"), "utf8");

      const driver = makeDriver(root);
      expect(await driver.resume("rw")).toEqual({ ok: true });
      // The active chain only — the abandoned turns NEVER reach the live
      // context (the branch-blind tail reconcile would have merged them).
      expect(driver.state.messages).toEqual([...window, continued]);
      expect(driver.state.messages.some((m) => m.content === "turn-that-got-rewound")).toBe(false);
      await settle();
      // ctx was rebuilt to the ACTIVE chain's window (self-heals back to the fast path).
      const rebuilt = await readCtxFile(sessionsDir, "rw");
      expect(rebuilt).toBeDefined();
      expect(rebuilt!.messages).toEqual([...window, continued]);
      await expectLogAppendOnly(root, "rw", logBefore); // #17（P0 二修 12-18 钉随迁：前缀不变 + 归属 re-point 尾行）
      driver.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("review 修 3 — heal never records bytes the ctx body does not cover: appends landing around the heal are picked up by the NEXT resume", async () => {
    const root = await newWorkspace();
    try {
      const { window } = await seedCompacted(root, "hr");
      const sessionsDir = join(root, ".wudao", "sessions");
      const store = createJsonlSessionStore(sessionsDir);
      const first: AgentMessage[] = [
        { role: "user", content: "crash-a-tail" },
      ];
      for (const m of first) await store.append("hr", m);

      const driver = makeDriver(root);
      expect(await driver.resume("hr")).toEqual({ ok: true });
      expect(driver.state.messages).toEqual([...window, ...first]);
      // A message lands BETWEEN the heal's content and its bookkeeping — the
      // exact race window. By construction the healed header records the
      // pre-read observed size, so this append leaves actual > recorded and
      // the next resume tail-reconciles it instead of masking it.
      const racing: AgentMessage = { role: "user", content: "lands-during-heal" };
      await store.append("hr", racing);
      await settle();

      const driver2 = makeDriver(root);
      expect(await driver2.resume("hr")).toEqual({ ok: true });
      expect(driver2.state.messages).toEqual([...window, ...first, racing]); // no silent loss
      await settle();
      const healed = await readCtxFile(sessionsDir, "hr");
      expect(healed!.header.fullLogBytes).toBeLessThanOrEqual((await stat(join(sessionsDir, "hr.jsonl"))).size); // recorded ≤ covered, always
      driver.dispose();
      driver2.dispose();
    } finally {
      await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
