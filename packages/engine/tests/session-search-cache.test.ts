// 调研 137 A1（qwen-code .qst 投影 cache 的同形落地）——会话检索可检索文本
// 投影 sidecar 的一致性钉测（doc 137「下一步 #2」）：
//   1. 同一 store 两路搜（投影路径 vs raw-scan 路径）hits 逐字段完全等价；
//   2. 增量追加 / 撕裂尾行 / 收缩 / 同尺寸重写之后等价保持；
//   3. 坏投影（JSON 坏 / digest 失配）fail-open 回落 raw-scan（搜索绝不失败）；
//   4. 缓存只落 harness 全局状态目录（WUDAO_GLOBAL_HOME），工作区零写入；
//   5. prune 三帽（4096 文件 / 512MB / 5min 节流）+ 孤儿回收 + tmp 清扫。
// 另钉 raw 腿的预滤安全律：q 含 JSON 转义敏感字符（" \ 控制符）时行级
// substring 预滤会漏正文命中（正文里的 " 在行内是 \"）——这类 q 必须放弃
// 预滤全额解析，否则两路不可能等价。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  readFileSync, writeFileSync, appendFileSync, mkdirSync, mkdtempSync, rmSync,
  readdirSync, statSync, utimesSync, existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { searchSessionFiles } from "../src/driver/session-search.js";
import {
  searchSessionFilesWithProjection,
  sessionSearchTextCacheDir,
  pruneSessionSearchTextCache,
  resetSessionSearchTextCacheForTesting,
} from "../src/driver/session-search-cache.js";

const SUFFIX = ".searchtext.json";

let root = "";
let sessionsDir = "";
let ghome = "";

function setup(): void {
  root = mkdtempSync(join(tmpdir(), "wudao-sst-e2e-"));
  sessionsDir = join(root, ".wudao", "sessions");
  mkdirSync(sessionsDir, { recursive: true });
  ghome = mkdtempSync(join(tmpdir(), "wudao-sst-ghome-"));
  process.env.WUDAO_GLOBAL_HOME = ghome;
}

function teardown(): void {
  delete process.env.WUDAO_GLOBAL_HOME;
  rmSync(root, { recursive: true, force: true });
  rmSync(ghome, { recursive: true, force: true });
  resetSessionSearchTextCacheForTesting();
}

function writeSession(id: string, lines: readonly unknown[]): void {
  writeFileSync(join(sessionsDir, `${id}.jsonl`), `${lines.map((l) => JSON.stringify(l)).join("\n")}\n`, "utf8");
}

function seedCorpus(): void {
  writeSession("s1", [
    { type: "model_change", model: "deepseek-chat", provider: "deepseek", at: "2026-12-14T00:00:00.000Z" },
    { role: "user", content: "fix the payment bug in checkout" },
    { role: "assistant", content: "fixed the payment bug" },
    { type: "tool_result", content: "bug bug bug inside a tool line" },
    { role: "user", content: "thanks" },
  ]);
  writeSession("s2", [
    { role: "user", content: [{ type: "text", text: "配置项 alpha" }, { type: "image", source: "x" }] },
    { role: "assistant", content: [{ type: "text", text: "配置项 confirmed" }, { type: "text", text: " tail" }] },
  ]);
  writeSession("s3", [
    { role: "user", content: 'He said: say "hi" loudly' },
    { role: "assistant", content: 'I replied say "hi" back' },
  ]);
  writeSession("s4-other-root", [
    { type: "workspace_root", data: { root: "/elsewhere/main" } },
    { role: "user", content: "另一个 worktree 的 zebra 消息" },
  ]);
  writeSession("s5-caps", Array.from({ length: 7 }, (_, i) => ({ role: "user", content: `capline number ${i}` })));
  for (let i = 0; i < 12; i++) {
    writeSession(`t${i}`, Array.from({ length: 6 }, (_, j) => ({ role: "user", content: `totline ${i}-${j}` })));
  }
  writeSession("s6-blank", [
    { role: "assistant", content: [] },
    { role: "user", content: "blank neighbor" },
  ]);
}

/** 递归快照（相对路径 → size+mtimeMs）：钉「搜索绝不写工作区」。 */
function snapshotTree(dir: string, base = dir): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    const rel = full.slice(base.length);
    if (st.isDirectory()) {
      for (const [k, v] of snapshotTree(full, base)) out.set(k, v);
    } else {
      out.set(rel, `${st.size}:${st.mtimeMs}`);
    }
  }
  return out;
}

const ALL_QUERIES = ["bug", "配置项", 'say "hi"', "alpha", "zebra", "totline", "capline", "blank", "absent-needle-xyz"] as const;

async function expectEquivalent(q: string, opts?: { filterWorkspaceRoot?: string }): Promise<void> {
  const raw = await searchSessionFiles(sessionsDir, q, opts ?? {});
  const cold = await searchSessionFilesWithProjection(sessionsDir, q, opts ?? {});
  expect(cold).toEqual(raw);
  const warm = await searchSessionFilesWithProjection(sessionsDir, q, opts ?? {});
  expect(warm).toEqual(raw);
}

describe("调研 137 A1 — 投影 sidecar：两路一致性（钉测）", () => {
  beforeEach(setup);
  afterEach(teardown);

  it("raw 腿预滤安全律：含 \" 的查询找得到正文命中（转义敏感字符放弃预滤）", async () => {
    seedCorpus();
    const hits = await searchSessionFiles(sessionsDir, 'say "hi"', {});
    expect(hits.length).toBeGreaterThanOrEqual(2); // user + assistant 两行都命中
    expect(hits.every((h) => h.snippet.includes('"hi"'))).toBe(true);
  });

  it("全量等价：冷/暖投影路径与 raw-scan hits 逐字段相等（含过滤/帽/中文/缺省查询）", async () => {
    seedCorpus();
    for (const q of ALL_QUERIES) await expectEquivalent(q);
    for (const q of ALL_QUERIES) await expectEquivalent(q, { filterWorkspaceRoot: "/this/worktree" });
    // total 帽：12×6=72 个 totline 命中 → 两路都截到 50。
    expect((await searchSessionFiles(sessionsDir, "totline", {})).length).toBe(50);
    expect((await searchSessionFilesWithProjection(sessionsDir, "totline", {})).length).toBe(50);
  });

  it("首搜建暖：sidecar 落 WUDAO_GLOBAL_HOME 键控目录，工作区零写入", async () => {
    seedCorpus();
    const before = snapshotTree(root);
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    const after = snapshotTree(root);
    expect(after).toEqual(before); // 只读工作区纪律：搜索不写工作区一个字节
    const cacheDir = sessionSearchTextCacheDir(ghome, sessionsDir);
    expect(existsSync(join(cacheDir, `s1${SUFFIX}`))).toBe(true);
    expect(existsSync(join(cacheDir, `s5-caps${SUFFIX}`))).toBe(true);
    // 键控：不同 sessionsDir → 不同缓存目录（同 qwen sha256(chatsDir) 分键）。
    const other = sessionSearchTextCacheDir(ghome, join(root, "other-sessions"));
    expect(other).not.toBe(cacheDir);
  });

  it("暖路径真的读投影：自洽毒化探针（合法 digest + 当刻身份）注入假文本可被搜到", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    const path = join(sessionSearchTextCacheDir(ghome, sessionsDir), `s6-blank${SUFFIX}`);
    const doc = JSON.parse(readFileSync(path, "utf8")) as {
      srcSize: number; srcMtimeMs: number; digest: string; entries: { k: string; t: string }[];
    };
    doc.entries.push({ k: "u", t: "poisonneedle from a self-consistent cache" });
    const st = statSync(join(sessionsDir, "s6-blank.jsonl"));
    doc.srcSize = st.size;
    doc.srcMtimeMs = st.mtimeMs;
    doc.digest = createHash("sha256").update(JSON.stringify(doc.entries)).digest("hex");
    writeFileSync(path, JSON.stringify(doc), "utf8");
    const hits = await searchSessionFilesWithProjection(sessionsDir, "poisonneedle", {});
    expect(hits.length).toBe(1); // 暖搜直接吃了投影条目（身份契约内的残余风险面）
    expect(hits[0]?.snippet).toContain("poisonneedle");
  });

  it("增量追加等价：会话增长只扫 appended 区，追加后两路仍逐字段相等", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    appendFileSync(join(sessionsDir, "s1.jsonl"), `${JSON.stringify({ role: "user", content: "fresh appended bugline" })}\n`, "utf8");
    await expectEquivalent("bugline");
    for (const q of ALL_QUERIES) await expectEquivalent(q);
    const doc = JSON.parse(readFileSync(join(sessionSearchTextCacheDir(ghome, sessionsDir), `s1${SUFFIX}`), "utf8")) as { srcSize: number };
    expect(doc.srcSize).toBe(statSync(join(sessionsDir, "s1.jsonl")).size);
  });

  it("撕裂尾行：本轮可搜（与 raw 等价），行补全后仍等价", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    // 无换行的完整 JSON 尾行：raw 的 readline 会给出一行、投影只持久化完整行——本轮也必须搜到。
    appendFileSync(join(sessionsDir, "s1.jsonl"), JSON.stringify({ role: "assistant", content: "torn tail torpline" }), "utf8");
    // 先跑一次 raw 促发 store 的 torn-tail heal（loadSessionEntries 会补换行、
    // 文件 mtime 随之 +2ms）——两路比对前让文件静定，mtime 乳动不是投影缺陷。
    await searchSessionFiles(sessionsDir, "torpline", {});
    await expectEquivalent("torpline");
    appendFileSync(join(sessionsDir, "s1.jsonl"), `\n${JSON.stringify({ role: "user", content: "after completion bugline2" })}\n`, "utf8");
    await expectEquivalent("bugline2");
    for (const q of ALL_QUERIES) await expectEquivalent(q);
    expect(JSON.parse(readFileSync(join(sessionSearchTextCacheDir(ghome, sessionsDir), `s1${SUFFIX}`), "utf8"))).toBeTruthy();
  });

  it("坏投影 fail-open：JSON 坏 / digest 失配都回落 raw-scan，且副作用自愈", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    const path = join(sessionSearchTextCacheDir(ghome, sessionsDir), `s2${SUFFIX}`);
    writeFileSync(path, "{ not json", "utf8");
    for (const q of ALL_QUERIES) await expectEquivalent(q);
    expect(() => JSON.parse(readFileSync(path, "utf8"))).not.toThrow(); // 回落腿顺手重建了 sidecar
    const doc = JSON.parse(readFileSync(path, "utf8")) as { digest: string; entries: { k: string; t: string }[] };
    doc.entries[0]!.t = "digest-tamper text";
    writeFileSync(path, JSON.stringify(doc), "utf8"); // JSON 合法但 digest 已失配
    for (const q of ALL_QUERIES) await expectEquivalent(q);
  });

  it("收缩与同尺寸重写：mtime/size 失配触发整份重建，两路仍等价", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "capline", {});
    // 收缩 + 内容变化：旧投影的 srcSize 越界 → 重建。
    writeSession("s5-caps", [{ role: "user", content: "shrunken needle remains" }]);
    const later = new Date(Date.now() + 10_000);
    utimesSync(join(sessionsDir, "s5-caps.jsonl"), later, later);
    await expectEquivalent("capline"); // 两路都为空
    await expectEquivalent("shrunken");
    // 同尺寸原位重写（size 相同、mtime 不同）：身份失配 → 重建，不吃陈旧条目。
    const path = join(sessionsDir, "s6-blank.jsonl");
    await searchSessionFilesWithProjection(sessionsDir, "blank", {});
    const body = `${JSON.stringify({ role: "user", content: "same-size needle AAA" })}\n`;
    writeFileSync(path, `${JSON.stringify({ role: "user", content: "same-size needle BBB" })}\n`.slice(0, body.length), "utf8");
    const bumped = new Date(Date.now() + 20_000);
    utimesSync(path, bumped, bumped);
    await expectEquivalent("same-size");
  });

  it("prune：孤儿回收 / 文件帽数帽最旧转录优先 / tmp 清扫 / 5min 节流", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    await searchSessionFilesWithProjection(sessionsDir, "capline", {});
    const cacheDir = sessionSearchTextCacheDir(ghome, sessionsDir);
    // 孤儿：源 JSONL 没了 → sidecar 删除。
    rmSync(join(sessionsDir, "s5-caps.jsonl"));
    resetSessionSearchTextCacheForTesting();
    await pruneSessionSearchTextCache(sessionsDir, cacheDir);
    expect(existsSync(join(cacheDir, `s5-caps${SUFFIX}`))).toBe(false);
    expect(existsSync(join(cacheDir, `s1${SUFFIX}`))).toBe(true);
    // 文件数帽：只留 3 份受控 sidecar（s1/s2/s6-blank，其余先删掉，避免
    // 未受控条目以更旧 mtime 混入逐出序），帽 2 → 最旧转录先逐出。
    for (const name of readdirSync(cacheDir)) {
      if (name.endsWith(SUFFIX) && !["s1", "s2", "s6-blank"].some((id) => name === `${id}${SUFFIX}`)) {
        rmSync(join(cacheDir, name));
      }
    }
    const base = Date.now() - 100_000;
    for (const [i, id] of ["s6-blank", "s1", "s2"].entries()) {
      const t = new Date(base + i * 1000);
      utimesSync(join(sessionsDir, `${id}.jsonl`), t, t);
    }
    resetSessionSearchTextCacheForTesting();
    await pruneSessionSearchTextCache(sessionsDir, cacheDir, { maxFiles: 2 });
    expect(existsSync(join(cacheDir, "s6-blank" + SUFFIX))).toBe(false); // 最旧
    expect(existsSync(join(cacheDir, "s1" + SUFFIX))).toBe(true);
    expect(existsSync(join(cacheDir, "s2" + SUFFIX))).toBe(true);
    // tmp 清扫：超龄 tmp 删、新鲜 tmp 留。
    const agedTmp = join(cacheDir, `s1${SUFFIX}.tmp-999`);
    const freshTmp = join(cacheDir, `s2${SUFFIX}.tmp-123`);
    writeFileSync(agedTmp, "x", "utf8");
    writeFileSync(freshTmp, "x", "utf8");
    utimesSync(agedTmp, new Date(Date.now() - 10 * 60_000), new Date(Date.now() - 10 * 60_000));
    resetSessionSearchTextCacheForTesting();
    await pruneSessionSearchTextCache(sessionsDir, cacheDir, { maxTotalBytes: 1024 * 1024 * 1024 });
    expect(existsSync(agedTmp)).toBe(false);
    expect(existsSync(freshTmp)).toBe(true);
    // 节流：窗口内第二次 prune 是 no-op（新孤儿存活）。
    rmSync(join(sessionsDir, "s1.jsonl"));
    await pruneSessionSearchTextCache(sessionsDir, cacheDir);
    expect(existsSync(join(cacheDir, "s1" + SUFFIX))).toBe(true); // 被节流挡下
    resetSessionSearchTextCacheForTesting();
    await pruneSessionSearchTextCache(sessionsDir, cacheDir);
    expect(existsSync(join(cacheDir, "s1" + SUFFIX))).toBe(false);
  });

  it("字节帽：总字节超帽时按最旧转录逐出到帽下", async () => {
    seedCorpus();
    await searchSessionFilesWithProjection(sessionsDir, "bug", {});
    const cacheDir = sessionSearchTextCacheDir(ghome, sessionsDir);
    resetSessionSearchTextCacheForTesting();
    await pruneSessionSearchTextCache(sessionsDir, cacheDir, { maxTotalBytes: 1 });
    // 帽 1 字节：任何 sidecar 都容不下 → 全部逐出（最旧优先删完为止）。
    expect(readdirSync(cacheDir).filter((n) => n.endsWith(SUFFIX))).toEqual([]);
  });
});
