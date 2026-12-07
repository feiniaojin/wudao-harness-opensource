// M-Companion Plan3 T3 —— cli 侧 companion store（.wudao/companion/）确定性验收。
// 三面：events（sourceId 幂等 JSONL append-only）/ thoughts（id 幂等 JSONL）/
// budget（tmp+rename 原子替换 JSON）。时钟全注入（atMs/createdAtMs 字面量），
// 夹具只写 tmpdir（never-delete 红线）；路径纪律用递归 readdir 钉死——
// 断言 tmp root 下创建的每个文件都落在 .wudao/companion/ 之内。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

/** 相对路径是否落在 .wudao/companion/ 之内（按段比对，不靠字符串前缀巧合）。 */
const inCompanionDir = (rel: string): boolean => {
  const segs = rel.split(sep);
  return segs.length > 2 && segs[0] === ".wudao" && segs[1] === "companion";
};
import { createCompanionStore } from "@wudao-org/companion-wiring/store";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mcom-t3-store-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const AT_0 = 1_760_000_000_000;
const AT_1 = 1_760_000_060_000;

/** 递归收集 root 下所有文件相对路径（路径纪律断言的探针）。 */
async function allFilesUnder(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await allFilesUnder(p, base)));
    else if (ent.isFile()) out.push(relative(base, p));
  }
  return out;
}

describe("M-Companion T3 — events（sourceId 幂等 + append-only JSONL）", () => {
  it("首 append true；同 sourceId 二次 append false 且不写行；不同 sourceId 各成一行", async () => {
    const store = createCompanionStore(root);
    const a = await store.events.append({ sourceId: "evt-1", kind: "heartbeat", payload: { n: 1 }, atMs: AT_0 });
    expect(a).toBe(true);
    const dup = await store.events.append({ sourceId: "evt-1", kind: "heartbeat", payload: { n: 2 }, atMs: AT_1 });
    expect(dup).toBe(false);
    const b = await store.events.append({ sourceId: "evt-2", kind: "heartbeat", payload: { n: 3 }, atMs: AT_1 });
    expect(b).toBe(true);
    const all = await store.events.list();
    expect(all).toHaveLength(2);
    expect(all.map((e) => e.sourceId)).toEqual(["evt-1", "evt-2"]);
    // 重复 append 被拒时写入的是首条（n=1），第二条（n=2）从未落盘。
    expect(all[0]).toEqual({ sourceId: "evt-1", kind: "heartbeat", payload: { n: 1 }, atMs: AT_0 });
  });

  it("list(kinds) 按 kind 过滤；undefined 全量；空数组空结果", async () => {
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "a", kind: "pressure", payload: 0, atMs: AT_0 });
    await store.events.append({ sourceId: "b", kind: "wander", payload: 1, atMs: AT_0 });
    await store.events.append({ sourceId: "c", kind: "pressure", payload: 2, atMs: AT_1 });
    expect((await store.events.list()).map((e) => e.sourceId)).toEqual(["a", "b", "c"]);
    expect((await store.events.list(["pressure"])).map((e) => e.sourceId)).toEqual(["a", "c"]);
    expect((await store.events.list(["pressure", "wander"]))).toHaveLength(3);
    expect(await store.events.list(["nope"])).toEqual([]);
    expect(await store.events.list([])).toEqual([]);
  });

  it("JSONL 行完整：每行独立可 JSON.parse 回原对象（嵌套 payload 逐字节幸存）", async () => {
    const store = createCompanionStore(root);
    const payload = { nested: { deep: [1, "两", true, null] }, path: "x/y.ts" };
    await store.events.append({ sourceId: "s", kind: "k", payload, atMs: AT_0 });
    const raw = await readFile(join(root, ".wudao", "companion", "events.jsonl"), "utf8");
    const lines = raw.split("\n").filter((l) => l !== "");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual({ sourceId: "s", kind: "k", payload, atMs: AT_0 });
  });

  it("list 于文件不存在时返回 []（不抛、不建目录）", async () => {
    const store = createCompanionStore(root);
    expect(await store.events.list()).toEqual([]);
    // 只读操作不留任何落盘痕迹（目录自动创建只发生在写侧）。
    expect(await allFilesUnder(root)).toEqual([]);
  });
});

describe("M-Companion T3 — thoughts（id 幂等 + pulse-thoughts.jsonl）", () => {
  it("首 append true；同 id 二次 append false 且 list 只一行；三计数器默认值落盘", async () => {
    const store = createCompanionStore(root);
    const a = await store.thoughts.append({ id: "th-1", topic: "测试焦虑", text: "何不多写几条", createdAtMs: AT_0 });
    expect(a).toBe(true);
    const dup = await store.thoughts.append({ id: "th-1", topic: "别的", text: "别的文本", createdAtMs: AT_1 });
    expect(dup).toBe(false);
    const all = await store.thoughts.list();
    expect(all).toEqual([
      {
        id: "th-1",
        topic: "测试焦虑",
        text: "何不多写几条",
        createdAtMs: AT_0,
        adoptedCount: 0,
        ignoredCount: 0,
        vindicated: false,
      },
    ]);
  });

  it("计数器显式传入时原样落盘", async () => {
    const store = createCompanionStore(root);
    await store.thoughts.append({
      id: "th-2",
      topic: "t",
      text: "x",
      createdAtMs: AT_0,
      adoptedCount: 3,
      ignoredCount: 1,
      vindicated: true,
    });
    expect(await store.thoughts.list()).toEqual([
      { id: "th-2", topic: "t", text: "x", createdAtMs: AT_0, adoptedCount: 3, ignoredCount: 1, vindicated: true },
    ]);
  });
});

describe("M-Companion T3 — budget（budget.json 原子读写）", () => {
  it("读不存在 → null；写后读回 deep-equal；覆盖写读回新值", async () => {
    const store = createCompanionStore(root);
    expect(await store.budget.read()).toBeNull();
    await store.budget.write({ dayUtc: "2026-11-17", spentPermil: 550 });
    expect(await store.budget.read()).toEqual({ dayUtc: "2026-11-17", spentPermil: 550 });
    await store.budget.write({ dayUtc: "2026-11-18", spentPermil: 0 });
    expect(await store.budget.read()).toEqual({ dayUtc: "2026-11-18", spentPermil: 0 });
  });

  it("写走 tmp+rename：落定后 companion 目录内无 .tmp 残留", async () => {
    const store = createCompanionStore(root);
    await store.budget.write({ dayUtc: "2026-11-17", spentPermil: 1 });
    const names = (await readdir(join(root, ".wudao", "companion"))).sort();
    expect(names).toEqual(["budget.json"]);
  });
});

// ───────────────────────── M-Within Plan4 T6 ─────────────────────────

describe("M-Within T6 — journal（多值 append-only，无幂等键）+ thoughts.rewrite（归档）", () => {
  it("journal：无幂等键——同一行重复 append=两行（多值语义，节奏由调用方控制）；list 按落盘序；不存在 → []", async () => {
    const store = createCompanionStore(root);
    expect(await store.journal.list()).toEqual([]);
    const row = { dayUtc: "2026-11-17", topic: "测试焦虑", merged: 3, headline: "何不多写几条", importance: 0.8 };
    expect(await store.journal.append(row)).toBe(true);
    expect(await store.journal.append(row)).toBe(true); // 多值：同内容不拒重
    const row2 = { ...row, topic: "别的" };
    await store.journal.append(row2);
    expect(await store.journal.list()).toEqual([row, row, row2]);
  });

  it("thoughts.rewrite：survivors 全量替换（tmp+rename 无残留），重写后 append 幂等键基于新内容", async () => {
    const store = createCompanionStore(root);
    await store.thoughts.append({ id: "th-1", topic: "a", text: "x", createdAtMs: AT_0 });
    await store.thoughts.append({ id: "th-2", topic: "b", text: "y", createdAtMs: AT_1 });
    const survivors = [
      { id: "th-2", topic: "b", text: "y", createdAtMs: AT_1, adoptedCount: 0, ignoredCount: 0, vindicated: false },
    ];
    await store.thoughts.rewrite(survivors);
    expect(await store.thoughts.list()).toEqual(survivors);
    // 重写后 append 语义照常：survivor 的 id 在新内容中在场 → 拒；新 id → 收。
    expect(await store.thoughts.append({ id: "th-2", topic: "c", text: "z", createdAtMs: AT_1 })).toBe(false);
    expect(await store.thoughts.append({ id: "th-3", topic: "d", text: "w", createdAtMs: AT_1 })).toBe(true);
    // 落定后无 .tmp 残留（与 budget.json 同款原子替换纪律）。
    const names = (await readdir(join(root, ".wudao", "companion"))).sort();
    expect(names).toEqual(["pulse-thoughts.jsonl"]);
  });
});

describe("M-Companion T3 — 路径纪律（never-delete 红线）", () => {
  it("目录自动创建：全新 root 上首个写操作自建 .wudao/companion/", async () => {
    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "e", kind: "k", payload: null, atMs: AT_0 });
    await store.thoughts.append({ id: "t", topic: "a", text: "b", createdAtMs: AT_0 });
    await store.budget.write({ dayUtc: "2026-11-17", spentPermil: 0 });
    const files = (await allFilesUnder(root)).sort();
    expect(files).toEqual([".wudao/companion/budget.json", ".wudao/companion/events.jsonl", ".wudao/companion/pulse-thoughts.jsonl"]);
  });

  it("全量操作后：tmp root 下每个文件都在 .wudao/companion/ 之内；目录外哨兵文件原样未动", async () => {
    // 哨兵：root 直下与 .wudao 直下各放一个 store 无关的文件——store 不得触碰。
    const sentinelRoot = join(root, "sentinel.txt");
    const sentinelWudao = join(root, ".wudao", "sentinel-wudao.txt");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(join(root, ".wudao"), { recursive: true });
    await writeFile(sentinelRoot, "outside-companion", "utf8");
    await writeFile(sentinelWudao, "also-outside", "utf8");

    const store = createCompanionStore(root);
    await store.events.append({ sourceId: "e1", kind: "k", payload: { a: 1 }, atMs: AT_0 });
    await store.events.append({ sourceId: "e2", kind: "k2", payload: null, atMs: AT_1 });
    await store.thoughts.append({ id: "t1", topic: "x", text: "y", createdAtMs: AT_0 });
    await store.budget.write({ dayUtc: "2026-11-17", spentPermil: 42 });
    await store.events.list();
    await store.thoughts.list();
    await store.budget.read();

    const files = await allFilesUnder(root);
    const sentinels = new Set(["sentinel.txt", `.wudao${sep}sentinel-wudao.txt`]);
    const created = files.filter((f) => !sentinels.has(f));
    // store 新建的每个文件都在 .wudao/companion/ 前缀下。
    expect(created.length).toBeGreaterThan(0);
    for (const f of created) {
      expect(inCompanionDir(f), `越界文件：${f}`).toBe(true);
    }
    // 哨兵之外一个不漏、一个不多。
    expect(files.filter((f) => sentinels.has(f))).toHaveLength(2);
    expect(await readFile(sentinelRoot, "utf8")).toBe("outside-companion");
    expect(await readFile(sentinelWudao, "utf8")).toBe("also-outside");
  });
});
