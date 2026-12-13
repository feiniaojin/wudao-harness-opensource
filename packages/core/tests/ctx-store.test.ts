// 三文件存储 §1.2/§3 验收（spec §5.4 的 core 层切片 + §4.1 的本地等价投影）：
// ctx 文件的写/读/对账契约，全部确定性、零模型。
import { describe, it, expect } from "vitest";
import { mkdtemp, rm, readFile, writeFile, stat, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJsonlSessionStore, messageEntryId, SUMMARY_MARKER } from "../src/index.js";
import { writeCtxFile, appendCtxEntries, readCtxFile, reconcileCtx, latestSummaryWindow, ctxFilePath } from "../src/session/ctx-store.js";
import type { AgentMessage } from "../src/index.js";

async function newDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "ctx-store-"));
}

const msgs: AgentMessage[] = [
  { role: "user", content: "hello" },
  { role: "assistant", content: "hi there" },
  { role: "user", content: "again" },
];

function headerFor(fullLogBytes: number, last: AgentMessage): { v: 1; systemPrompt: string; createdAt: string; fullLogBytes: number; ctxLastEntryId: string } {
  return { v: 1, systemPrompt: "SP-BYTES", createdAt: "2026-12-11T00:00:00.000Z", fullLogBytes, ctxLastEntryId: messageEntryId(last) };
}

describe("latestSummaryWindow (§4.1 本地等价物)", () => {
  it("returns the LAST summary marker + everything after (pet-lane shape: multiple summaries)", () => {
    const m: AgentMessage[] = [
      { role: "user", content: "ancient" },
      { role: "user", content: `${SUMMARY_MARKER} one` },
      { role: "user", content: "mid" },
      { role: "user", content: `${SUMMARY_MARKER} two` },
      { role: "user", content: "tail-a" },
      { role: "assistant", content: "tail-b" },
    ];
    const out = latestSummaryWindow(m);
    expect(out[0]?.content).toBe(`${SUMMARY_MARKER} two`);
    expect(out.map((x) => x.content)).toEqual([`${SUMMARY_MARKER} two`, "tail-a", "tail-b"]);
  });

  it("no marker → byte-identical copy (not the same array)", () => {
    const out = latestSummaryWindow(msgs);
    expect(out).toEqual(msgs);
    expect(out).not.toBe(msgs);
  });
});

describe("writeCtxFile / readCtxFile (§1.2/§2.1)", () => {
  it("roundtrips header + messages; first line is ctx_header; message lines share the full log's serializer", async () => {
    const dir = await newDir();
    try {
      const store = createJsonlSessionStore(dir);
      for (const m of msgs) await store.append("s1", m);
      const size = (await stat(join(dir, "s1.jsonl"))).size;
      await writeCtxFile(dir, "s1", { ...headerFor(size, msgs[msgs.length - 1]!), windowIndex: 3 }, msgs);
      const read = await readCtxFile(dir, "s1");
      expect(read).toBeDefined();
      expect(read!.header.systemPrompt).toBe("SP-BYTES");
      expect(read!.header.fullLogBytes).toBe(size);
      expect(read!.header.ctxLastEntryId).toBe(messageEntryId(msgs[msgs.length - 1]!));
      expect(read!.messages).toEqual(msgs);
      // first line is the ctx_header transport line
      const firstLine = (await readFile(ctxFilePath(dir, "s1"), "utf8")).split("\n")[0];
      expect(JSON.parse(firstLine!).type).toBe("ctx_header");
      // message lines byte-identical to the full log's message lines (same serializer → entry ids locate across files;
      // the full log's line 1 is the wudao_meta format marker — transport framing, not a message)
      const ctxLines = (await readFile(ctxFilePath(dir, "s1"), "utf8")).split("\n").filter((l) => l.trim() !== "").slice(1);
      const logLines = (await readFile(join(dir, "s1.jsonl"), "utf8")).split("\n").filter((l) => l.trim() !== "").filter((l) => !l.includes("wudao_meta"));
      expect(ctxLines).toEqual(logLines);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("missing file → undefined; corrupt first line → undefined; non-header first line → undefined; corrupt message line → undefined (never throws)", async () => {
    const dir = await newDir();
    try {
      expect(await readCtxFile(dir, "nope")).toBeUndefined();
      const h = headerFor(1, msgs[0]!);
      await writeCtxFile(dir, "s2", h, msgs);
      const file = ctxFilePath(dir, "s2");
      const good = await readFile(file, "utf8");
      await writeFile(file, "{not json\n" + good.split("\n").slice(1).join("\n"), "utf8");
      expect(await readCtxFile(dir, "s2")).toBeUndefined();
      await writeFile(file, good, "utf8"); // restore
      expect(await readCtxFile(dir, "s2")).toBeDefined();
      // first line is a plain message, not a header
      await writeFile(file, `${JSON.stringify(msgs[0])}\n` + good.split("\n").slice(1).join("\n"), "utf8");
      expect(await readCtxFile(dir, "s2")).toBeUndefined();
      // corrupt LAST message line (truncated write)
      await writeFile(file, good.slice(0, good.length - 10), "utf8");
      expect(await readCtxFile(dir, "s2")).toBeUndefined();
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("appendCtxEntries (§2.2 窗口内追加)", () => {
  it("appends when the ctx file exists (same line bytes as the full log)", async () => {
    const dir = await newDir();
    try {
      await writeCtxFile(dir, "s3", headerFor(0, msgs[0]!), msgs);
      const extra: AgentMessage = { role: "user", content: "in-window" };
      await appendCtxEntries(dir, "s3", [extra]);
      const read = await readCtxFile(dir, "s3");
      expect(read!.messages).toEqual([...msgs, extra]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("is a no-op when the ctx file does not exist (creates nothing)", async () => {
    const dir = await newDir();
    try {
      await appendCtxEntries(dir, "s4", msgs);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("reconcileCtx (§3.2 对账)", () => {
  async function seed(): Promise<string> {
    const dir = await newDir();
    const store = createJsonlSessionStore(dir);
    for (const m of msgs) await store.append("s5", m);
    const size = (await stat(join(dir, "s5.jsonl"))).size;
    await writeCtxFile(dir, "s5", headerFor(size, msgs[msgs.length - 1]!), msgs);
    return dir;
  }

  it("sizes match → ok, messages as-is", async () => {
    const dir = await seed();
    try {
      const r = await reconcileCtx(dir, "s5");
      expect(r.kind).toBe("ok");
      if (r.kind === "ok") {
        expect(r.messages).toEqual(msgs);
        expect(r.healedTail).toEqual([]);
      }
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("crash A: full log got appends the ctx missed → tail returned, merged, no message lost; observedFullLogBytes is the PRE-READ stat (heal baseline)", async () => {
    const dir = await seed();
    try {
      const store = createJsonlSessionStore(dir);
      const tail: AgentMessage[] = [
        { role: "user", content: "post-window" },
        { role: "assistant", content: "reply" },
      ];
      for (const m of tail) await store.append("s5", m);
      // a non-message entry rides between (compact_boundary shape) — must be skipped, not fatal
      await store.appendEntry("s5", { type: "compact_boundary", data: { firstKeptEntryId: "x", reason: "threshold", tier: 2 } });
      const statBeforeReconcile = (await stat(join(dir, "s5.jsonl"))).size;
      const r = await reconcileCtx(dir, "s5");
      expect(r.kind).toBe("ok");
      if (r.kind === "ok") {
        expect(r.healedTail).toEqual(tail);
        expect(r.messages).toEqual([...msgs, ...tail]);
        // review 修 3 的单位钉：观测值 == 对账时刻的 stat（调用方治愈写回
        // 必须记这个值——记晚于内容的 fresh stat 会把 ctx 体内没有的消息
        // 计入 bytes，下次 resume 判 ok 静默丢消息）。
        expect(r.observedFullLogBytes).toBe(statBeforeReconcile);
      }
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("crash C: a newer summary marker landed in the full log → stale-window (caller falls back + rebuilds)", async () => {
    const dir = await seed();
    try {
      const store = createJsonlSessionStore(dir);
      await store.append("s5", { role: "user", content: `${SUMMARY_MARKER} fresh summary` });
      const r = await reconcileCtx(dir, "s5");
      expect(r.kind).toBe("stale-window");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("ctxLastEntryId not locatable in the full log → unavailable", async () => {
    const dir = await seed();
    try {
      await writeCtxFile(dir, "s5", headerFor(0, { role: "user", content: "ghost" }), msgs);
      const r = await reconcileCtx(dir, "s5");
      expect(r.kind).toBe("unavailable");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("full log smaller than the recorded bytes (truncated/rotated) → unavailable", async () => {
    const dir = await seed();
    try {
      await writeCtxFile(dir, "s5", headerFor(1_000_000, msgs[msgs.length - 1]!), msgs);
      const r = await reconcileCtx(dir, "s5");
      expect(r.kind).toBe("unavailable");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("missing ctx → unavailable (uncompacted session → legacy path)", async () => {
    const dir = await newDir();
    try {
      const store = createJsonlSessionStore(dir);
      await store.append("s6", msgs[0]!);
      expect((await reconcileCtx(dir, "s6")).kind).toBe("unavailable");
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});

describe("store.list() excludes the ctx view (§1.2)", () => {
  it("a .ctx.jsonl file never appears as a session", async () => {
    const dir = await newDir();
    try {
      const store = createJsonlSessionStore(dir);
      await store.append("real", msgs[0]!);
      await writeCtxFile(dir, "real", headerFor(1, msgs[0]!), msgs);
      expect(await store.list()).toEqual(["real"]);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
