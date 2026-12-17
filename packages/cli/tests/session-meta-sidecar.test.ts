// 会话三文件存储 spec §5.3（测试 7-10）— `<id>.meta.json` 元信息 sidecar +
// collectSessionRows 的懒回填快路径。快路径与全量读 fallback 共用同一个
// deriveSessionMeta（单一派生），所以「sidecar 行 == 全量读行」是构造保证，
// 测试 7 的 golden 对比（删 meta 重列）钉住它不被破坏。
import { describe, it, expect, vi } from "vitest";
import { mkdtemp, rm, stat, writeFile, readFile, unlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { createJsonlSessionStore } from "@wudao-org/core";
import type { SessionStore } from "@wudao-org/core";
import { collectSessionRows } from "../src/session-list.js";
import { readSessionMeta } from "@wudao-org/engine/services/session-meta";

// TOCTOU race injection: when armed, the store's loadSessionEntries appends a
// REAL complete line before reading — exactly what a concurrent writer landing
// between the pre-read stat and the entries load looks like to the fallback
// (stat saw the OLD size; the grown file disagrees with it). The raced line
// truly lands on disk, so the raw coin read observes the grown bytes.
//
// 2026-12-13 重造（原 node:fs/promises pad mock 失效）：旧机制给 readFile
// 挂尾巴模拟竞态——它依赖 vi.mock 触达 store 的 readFile，而 @wudao-org/core
// 的 dist 在 vitest 2.1.8 下走 externalize（原生 import，绕过 mock 注册表），
// pad 从未注入，entries 恒为 2，「泊车 3 条消息」断言满载外也稳定红。新机
// 制在可 mock 的缝上（engine dist 内联处理，vi.mock("@wudao-org/core") 能拦
// 截其对 store 工厂的 import）注入**真实**落盘 append——同样的竞态窗口，
// 零 fs 依赖，确定性触发。
const { raceAppend } = vi.hoisted(() => ({ raceAppend: { dir: "", id: "" } }));
vi.mock("@wudao-org/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@wudao-org/core")>();
  const realCreate = actual.createJsonlSessionStore;
  return {
    ...actual,
    createJsonlSessionStore: (rootDir: string): SessionStore => {
      const store = realCreate(rootDir);
      return {
        ...store,
        loadSessionEntries: async (id: string) => {
          if (raceAppend.dir === rootDir && raceAppend.id === id) {
            // The raced append: one complete json line, truly on disk — the
            // store's own write path (torn-tail heal sees a healthy file).
            await store.append(id, { role: "user", content: "raced" });
          }
          return store.loadSessionEntries(id);
        },
      };
    },
  };
});

async function scratch(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

async function cleanup(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}

// A representative session: name + model state + user/assistant messages +
// a workspace_root recording — every meta field populated.
async function seedSession(dir: string, id: string): Promise<void> {
  const store = createJsonlSessionStore(dir);
  await store.appendEntry(id, { type: "session_name", name: "fix-the-login-bug", source: "derived" });
  await store.appendEntry(id, { type: "model_change", model: "deepseek-v4-flash", provider: "deepseek", at: "2026-01-01T00:00:00.000Z" });
  await store.append(id, { role: "user", content: "Fix the login bug in the auth module over there please and thanks" });
  await store.append(id, { role: "assistant", content: "done" });
  await store.appendEntry(id, { type: "workspace_root", data: { root: "/wt/here" } });
}

describe("session meta sidecar — spec §5.3 #7（写入 + golden 对比）", () => {
  it("first list writes <id>.meta.json with fullLogBytes == stat size; sidecar rows deep-equal full-read rows", async () => {
    const dir = await scratch("wudao-meta7-");
    try {
      await seedSession(dir, "sess7");
      // First list: no meta yet → fallback full read + backfill write.
      const rowsSidecarPath = await collectSessionRows(dir);
      const jsonl = join(dir, "sess7.jsonl");
      const size = (await stat(jsonl)).size;
      const meta = await readSessionMeta(dir, "sess7");
      expect(meta).toBeDefined();
      expect(meta?.v).toBe(2); // P0 12-17 升版（workspaceRoot 改 sessionOwnerRoot 派生）
      expect(meta?.fullLogBytes).toBe(size);
      expect(typeof meta?.fullLogLines).toBe("number");
      expect((meta?.fullLogLines ?? 0) > 0).toBe(true);
      expect(meta?.messages).toBe(2);
      expect(meta?.name).toBe("fix-the-login-bug");
      expect(meta?.nameSource).toBe("derived");
      expect(meta?.model).toBe("deepseek-v4-flash");
      expect(meta?.provider).toBe("deepseek");
      expect(meta?.workspaceRoot).toBe("/wt/here");
      expect(meta?.unfinished).toBe(false);
      expect(meta?.errored).toBe(false);
      expect(meta?.firstUser).toContain("Fix the login bug");

      // Golden comparison: delete the meta and re-list — the fallback
      // (full-read) path must produce IDENTICAL rows to the sidecar path.
      await unlink(join(dir, "sess7.meta.json"));
      const rowsFullPath = await collectSessionRows(dir);
      expect(rowsFullPath).toEqual(rowsSidecarPath);
      // ...and the fallback refreshed the sidecar (bytes match again).
      expect(await readSessionMeta(dir, "sess7")).toBeDefined();
      expect((await readSessionMeta(dir, "sess7"))?.fullLogBytes).toBe((await stat(jsonl)).size);
    } finally {
      await cleanup(dir);
    }
  });
});

describe("session meta sidecar — spec §5.3 #8（缺失 / 损坏 / bytes 不匹配 → 回退 + 刷新）", () => {
  it("corrupt meta JSON falls back to the full read, keeps rows correct, refreshes the sidecar", async () => {
    const dir = await scratch("wudao-meta8a-");
    try {
      await seedSession(dir, "sess8a");
      await collectSessionRows(dir); // backfill
      await writeFile(join(dir, "sess8a.meta.json"), "{corrupt json!!", "utf8");
      expect(await readSessionMeta(dir, "sess8a")).toBeUndefined();
      const rows = await collectSessionRows(dir);
      const row = rows.find((r) => r.id === "sess8a");
      expect(row?.messages).toBe(2);
      expect(row?.model).toBe("deepseek-v4-flash");
      expect(row?.name).toBe("fix-the-login-bug");
      // refreshed: valid JSON again, bytes match stat
      const meta = await readSessionMeta(dir, "sess8a");
      expect(meta?.fullLogBytes).toBe((await stat(join(dir, "sess8a.jsonl"))).size);
    } finally {
      await cleanup(dir);
    }
  });

  it("bytes mismatch (append after list) falls back, returns UPDATED rows, refreshes bytes", async () => {
    const dir = await scratch("wudao-meta8b-");
    try {
      const store = createJsonlSessionStore(dir);
      await store.append("sess8b", { role: "user", content: "one" });
      await collectSessionRows(dir); // backfill (2 messages? 1 message)
      // Grow the log after the sidecar was written → stale fullLogBytes.
      await store.append("sess8b", { role: "assistant", content: "two" });
      const metaBefore = await readSessionMeta(dir, "sess8b");
      expect(metaBefore?.fullLogBytes).not.toBe((await stat(join(dir, "sess8b.jsonl"))).size);
      const rows = await collectSessionRows(dir); // mismatch → fallback
      expect(rows.find((r) => r.id === "sess8b")?.messages).toBe(2);
      const metaAfter = await readSessionMeta(dir, "sess8b");
      expect(metaAfter?.fullLogBytes).toBe((await stat(join(dir, "sess8b.jsonl"))).size);
      expect(metaAfter?.messages).toBe(2);
    } finally {
      await cleanup(dir);
    }
  });

  it("wrong-version meta (v:3) is treated as absent → fallback + rewrite at v2 (P0 12-17 升版)", async () => {
    const dir = await scratch("wudao-meta8c-");
    try {
      await seedSession(dir, "sess8c");
      await collectSessionRows(dir);
      const meta = await readSessionMeta(dir, "sess8c");
      await writeFile(join(dir, "sess8c.meta.json"), JSON.stringify({ ...meta, v: 3 }), "utf8");
      expect(await readSessionMeta(dir, "sess8c")).toBeUndefined();
      const rows = await collectSessionRows(dir);
      expect(rows.find((r) => r.id === "sess8c")?.messages).toBe(2);
      expect((await readSessionMeta(dir, "sess8c"))?.v).toBe(2);
    } finally {
      await cleanup(dir);
    }
  });
});

describe("session meta sidecar — spec §5.3 #9（第二次列表不读 jsonl）", () => {
  it("with a fresh sidecar, clobbering the jsonl CONTENT (same byte size) leaves the rows untouched", async () => {
    const dir = await scratch("wudao-meta9-");
    try {
      await seedSession(dir, "sess9");
      const first = await collectSessionRows(dir); // backfill
      expect((await readSessionMeta(dir, "sess9"))?.fullLogBytes).toBe((await stat(join(dir, "sess9.jsonl"))).size);
      // Replace the jsonl content with same-size garbage: the stat-based
      // byte check still passes, so a CORRECT fast path never reads it and
      // the rows survive; a regression (re-read) parses zero messages.
      const jsonl = join(dir, "sess9.jsonl");
      const size = (await stat(jsonl)).size;
      const t = (await stat(jsonl)).mtime;
      await writeFile(jsonl, Buffer.alloc(size, 0x78));
      // keep mtime stable so the row comparison isolates content provenance
      await utimes(jsonl, t, t);
      const second = await collectSessionRows(dir);
      expect(second).toEqual(first);
      expect(second.find((r) => r.id === "sess9")?.messages).toBe(2);
    } finally {
      await cleanup(dir);
    }
  });
});

describe("session meta sidecar — spec §5.3 #10（性能夹具 N=100 × 200 行）", () => {
  it("backfill list + sidecar list both correct; second list provably skips every jsonl", async () => {
    const dir = await scratch("wudao-meta10-");
    try {
      const N = 100;
      const LINES = 200;
      const line = `${JSON.stringify({ role: "user", content: `message body ${"x".repeat(40)}` })}\n`;
      const ids: string[] = [];
      for (let i = 0; i < N; i += 1) {
        const id = `perf-${String(i).padStart(3, "0")}`;
        ids.push(id);
        await writeFile(join(dir, `${id}.jsonl`), line.repeat(LINES), "utf8");
      }
      const t0 = performance.now();
      const first = await collectSessionRows(dir); // backfill: full reads + writes
      const t1 = performance.now();
      expect(first.length).toBe(N);
      expect(first.every((r) => r.messages === LINES)).toBe(true);
      // Clobber EVERY jsonl with same-size garbage before the second list:
      // correct sidecar path never reads them → all 200-message rows survive.
      for (const id of ids) {
        const p = join(dir, `${id}.jsonl`);
        const size = (await stat(p)).size;
        await writeFile(p, Buffer.alloc(size, 0x78), null as never);
      }
      const t2 = performance.now();
      const second = await collectSessionRows(dir); // sidecar path
      const t3 = performance.now();
      expect(second.length).toBe(N);
      expect(second.every((r) => r.messages === LINES)).toBe(true);
      const backfillMs = Math.round(t1 - t0);
      const clobberMs = Math.round(t2 - t1);
      const sidecarMs = Math.round(t3 - t2);
      // No hard ms assertion on CI (flaky); timings are reported below. The
      // relative check only runs when the backfill leg is long enough to be
      // a meaningful reference — on pathological load a sub-floor backfill
      // makes the comparison noise, so it degrades to a logged note.
      console.log(`[meta-sidecar perf] N=${N}×${LINES} backfill=${backfillMs}ms jsonl-clobber=${clobberMs}ms sidecar-list=${sidecarMs}ms`);
      if (backfillMs >= 100) {
        expect(sidecarMs).toBeLessThan(backfillMs);
      } else {
        console.log(`[meta-sidecar perf] backfill=${backfillMs}ms under the 100ms reference floor — timing assertion skipped (pathological load)`);
      }
    } finally {
      await cleanup(dir);
    }
  });
});

describe("session meta sidecar — 字节币 TOCTOU（review Important）", () => {
  it("an append landing between the entries load and the raw read → NO sidecar write (coin must be the pre-read stat)", async () => {
    const dir = await scratch("wudao-metaTOCTOU-");
    try {
      await seedSession(dir, "toctou");
      const jsonl = join(dir, "toctou.jsonl");
      const statSize = (await stat(jsonl)).size;
      // Arm the race (see the mock block's header for the mechanism): the
      // raced append lands between the fallback's pre-read stat and the
      // entries load. Those raced bytes must NOT become the sidecar coin: a
      // too-big coin makes the NEXT list's stat match and serve a stale row.
      raceAppend.dir = dir;
      raceAppend.id = "toctou";
      try {
        const rows = await collectSessionRows(dir); // fallback (no meta yet)
        // Row itself is still sane (the entries parse the raced message too —
        // a real mid-fallback append has the same effect).
        expect(rows.find((r) => r.id === "toctou")?.messages).toBe(3);
        // …but NO sidecar was written: the raw read's bytes disagree with the
        // pre-read stat, so the refresh is skipped wholesale.
        expect(await readSessionMeta(dir, "toctou")).toBeUndefined();
      } finally {
        raceAppend.dir = "";
        raceAppend.id = "";
      }
      // The raced line REALLY landed (a real append, not a read-side
      // illusion) — the file grew past the pre-read stat.
      const grown = (await stat(jsonl)).size;
      expect(grown).toBeGreaterThan(statSize);
      // Disarmed: the next fallback writes the coin from the clean stat —
      // and it equals the grown size (self-heal: no too-big coin survives).
      const rows2 = await collectSessionRows(dir);
      const meta = await readSessionMeta(dir, "toctou");
      expect(meta).toBeDefined();
      expect(meta?.fullLogBytes).toBe((await stat(jsonl)).size);
      expect(meta?.fullLogBytes).toBe(grown);
      expect(rows2.find((r) => r.id === "toctou")?.messages).toBe(3);
    } finally {
      raceAppend.dir = "";
      raceAppend.id = "";
      await cleanup(dir);
    }
  });
});

describe("session meta sidecar — 回收站生命周期（delete/restore 搬家跟随）", () => {
  it("delete moves jsonl+meta into .trash; the trash list works (meta path); restore brings both back", async () => {
    const dir = await scratch("wudao-metatrash-");
    try {
      const { deleteSessionFile, restoreSessionFile, listTrashedSessions } = await import(
        "@wudao-org/engine/driver/session-delete"
      );
      await seedSession(dir, "sTrash");
      await collectSessionRows(dir); // backfill writes the sidecar
      expect(await readSessionMeta(dir, "sTrash")).toBeDefined();

      const del = await deleteSessionFile(dir, "sTrash");
      expect(del).toEqual({ deleted: true });
      // jsonl AND meta moved into .trash
      expect(await readFile(join(dir, ".trash", "sTrash.meta.json"), "utf8")).toContain("fullLogBytes");
      const trashRows = await listTrashedSessions(dir);
      expect(trashRows.length).toBe(1);
      expect(trashRows[0]?.messages).toBe(2);
      expect(trashRows[0]?.name).toBe("fix-the-login-bug");

      const res = await restoreSessionFile(dir, "sTrash");
      expect(res).toEqual({ restored: true });
      expect(await readSessionMeta(dir, "sTrash")).toBeDefined();
      const rows = await collectSessionRows(dir);
      expect(rows.find((r) => r.id === "sTrash")?.messages).toBe(2);
    } finally {
      await cleanup(dir);
    }
  });
});
