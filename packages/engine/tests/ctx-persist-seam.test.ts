// 三文件存储 §1.2/§2.2 验收（spec §5.4 #11/#12/#17 的引擎缝切片）：
// createSessionPersistenceSeams 的 ctx 写路径——压缩后整份重建、窗口内
// 双写、全量日志 append-only 纪律。全部确定性、零模型。
import { describe, it, expect } from "vitest";
import { mkdtemp, mkdir, rm, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, readCtxFile, messageEntryId, SUMMARY_MARKER } from "@wudao-org/core";
import type { AgentMessage } from "@wudao-org/core";
import { createSessionPersistenceSeams } from "../src/driver/session-persist.js";
import { buildCompactBoundaryEntry, lastCompactBoundary } from "../src/services/session-entry.js";

async function newWorkspace(): Promise<{ root: string; sessionsDir: string }> {
  const root = await mkdtemp(join(tmpdir(), "ctx-seam-"));
  const sessionsDir = join(root, ".wudao", "sessions");
  await mkdir(sessionsDir, { recursive: true });
  return { root, sessionsDir };
}

function makeSeams(sessionsDir: string) {
  const store = createJsonlSessionStore(sessionsDir);
  const loadedRef: AgentMessage[] = [];
  const failures: unknown[] = [];
  const seams = createSessionPersistenceSeams({
    store,
    loadedRef,
    workspaceRoot: sessionsDir,
    sessionsDir,
    sessionId: "sess",
    liveConfig: { provider: "p", model: "m", reasoningEffort: undefined } as never,
    allowlist: { clear: () => {} } as never,
    missionBox: {},
    memoryRuntime: { refresh: () => Promise.resolve() },
    driverBox: { current: null },
    persistFailed: (e) => {
      failures.push(e);
    },
    getModel: () => ({ rotate: () => {} }),
    persistState: { earlyUserPersist: Promise.resolve(), freshBootPending: false },
  });
  return { seams, store, loadedRef, failures };
}

const summary: AgentMessage = { role: "user", content: `${SUMMARY_MARKER} frozen summary` };
const retainedTail: AgentMessage[] = [
  { role: "user", content: "kept-1" },
  { role: "assistant", content: "kept-2" },
];
const fullLog = (dir: string) => readFile(join(dir, "sess.jsonl"), "utf8");

describe("ctx write wiring (§2.2 写入漏斗)", () => {
  it("#11 compaction → ctx exists, header carries the §2.1 systemPrompt bytes, messages = summary + retainedTail", async () => {
    const { sessionsDir } = await newWorkspace();
    try {
      const { seams, store } = makeSeams(sessionsDir);
      // pre-compaction in-window messages land in the full log first
      seams.onUserTurn!({ role: "user", content: "old material" });
      await new Promise((r) => setTimeout(r, 30));
      const fullLogBefore = await fullLog(sessionsDir);

      seams.onCompacted!(summary, { systemPrompt: "PROMPT-BYTES-AT-COMPACTION", retainedTail, windowIndex: 2 });
      seams.onCompactBoundary!({ firstKeptEntryId: "kept-1-id", reason: "threshold", tier: 2, windowIndex: 2 });
      await new Promise((r) => setTimeout(r, 50));

      const ctx = await readCtxFile(sessionsDir, "sess");
      expect(ctx).toBeDefined();
      expect(ctx!.header.systemPrompt).toBe("PROMPT-BYTES-AT-COMPACTION");
      expect(ctx!.header.windowIndex).toBe(2);
      expect(ctx!.messages).toEqual([summary, ...retainedTail]);
      expect(ctx!.header.ctxLastEntryId).toBe(messageEntryId(retainedTail[retainedTail.length - 1]!));
      // fullLogBytes == the SETTLED full log (summary + boundary rows landed before the stat)
      expect(ctx!.header.fullLogBytes).toBe((await stat(join(sessionsDir, "sess.jsonl"))).size);
      // the boundary row is on the full log (M52 seam unchanged)
      expect(lastCompactBoundary(await store.loadSessionEntries("sess"))?.reason).toBe("threshold");
      // #17 full log is append-only: the pre-compaction bytes are still its prefix
      expect((await fullLog(sessionsDir)).startsWith(fullLogBefore)).toBe(true);
    } finally {
      await rm(sessionsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("#12 in-window appends reach BOTH files with the same entry id", async () => {
    const { sessionsDir } = await newWorkspace();
    try {
      const { seams } = makeSeams(sessionsDir);
      seams.onCompacted!(summary, { systemPrompt: "SP", retainedTail });
      seams.onCompactBoundary!({ firstKeptEntryId: "x", reason: "threshold", tier: 2 });
      await new Promise((r) => setTimeout(r, 50));

      const post: AgentMessage[] = [
        { role: "user", content: "post-window question" },
        { role: "assistant", content: "post-window answer" },
      ];
      seams.onRunComplete!(post);
      await new Promise((r) => setTimeout(r, 50));

      const ctx = await readCtxFile(sessionsDir, "sess");
      expect(ctx!.messages).toEqual([summary, ...retainedTail, ...post]);
      // same entry id on both sides (shared serializer → lines locate across files)
      const logText = await fullLog(sessionsDir);
      for (const m of post) {
        expect(logText).toContain(`${JSON.stringify(m)}`);
        const round = ctx!.messages.find((x) => messageEntryId(x) === messageEntryId(m));
        expect(round).toEqual(m); // same entry id in BOTH files, same bytes
      }
    } finally {
      await rm(sessionsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("no compaction yet → no ctx file, appends stay full-log-only (legacy path unchanged)", async () => {
    const { sessionsDir } = await newWorkspace();
    try {
      const { seams } = makeSeams(sessionsDir);
      seams.onUserTurn!({ role: "user", content: "fresh" });
      await new Promise((r) => setTimeout(r, 30));
      expect(await readCtxFile(sessionsDir, "sess")).toBeUndefined();
      expect(await readFile(join(sessionsDir, "sess.jsonl"), "utf8")).toContain("fresh");
    } finally {
      await rm(sessionsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
