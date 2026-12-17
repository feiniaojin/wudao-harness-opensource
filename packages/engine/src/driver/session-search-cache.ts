// 调研 137 A1（qwen-code 2026-12-11 session-search-text-projection-cache 的
// 同形落地，TS 实现）——会话检索的可检索文本投影 sidecar。
//
// 问题：searchSessionFiles 是 raw-scan——createReadStream 逐行扫全部
// *.jsonl。qwen 实测生产 store 仅 0.51% 字节是可检索文本（其余是 tool
// result/收据/快照等内容搜索永不匹配的记录）；投影 sidecar 让冷搜
// 82s→287ms（286x）。我们同病：每搜全量读原始 JSONL。
//
// 形状（按我方架构）：
//   - 每会话一份投影 `<id>.searchtext.json`：只含 user/assistant 消息的
//     可见正文行（extractText 与 raw-scan 共用同一导出，永不漂移）。
//   - 缓存目录：<globalHome>/cache/session-search-text/<sha256(sessionsDir)>/
//     ——按 sessionsDir 分键（同 qwen sha256(chatsDir)）。落 harness 全局
//     状态目录（WUDAO_GLOBAL_HOME 语义），**绝不落工作区**：缓存路径只从
//     globalHome 派生、与 sessionsDir 无父子关系——只读工作区不会因搜索
//     被写一个字节（信任边界纪律是结构性的，不是开关）。
//   - 增量维护：投影记录源 JSONL 已投影字节偏移（srcSize，只计完整行）。
//     身份 = size + mtimeMs：双等 → 未变（零源读）；size 增长且边界是
//     换行 → 只扫 appended 区追加；size 收缩 / 同尺寸重写（mtime 失配）/
//     边界失守 / 投影坏 → 整份重建。撕裂尾行（无换行的半行）本轮参与
//     搜索但不持久化——下一轮从最后完整边界重扫（store 的 torn-tail heal
//     会补上换行）。
//   - 原子写：writePrivateFile（tmp+rename+0600，目录链 0700、symlink 拒
//     绝——credentials/tokens 同款私有存储纪律）+ 进程内按投影路径
//     single-flight（并发搜索不交叉写同一 temp 名）。
//   - 自完整性：digest = sha256(canonical entries)。原子写杜绝撕裂，digest
//     兜住位腐/被改——任何读坏（JSON 坏/形状坏/digest 失配）都当无投影
//     处理：本轮回落 raw-scan（现函数原样保留的回落腿），顺手重建自愈。
//   - fail-open：投影读坏/写失败/任何异常 → 该会话回落 scanFile。搜索绝不
//     因缓存失败而失败，也绝不比 raw-scan 多漏/多报（两路最终判定同为
//     正文 includes，见 session-search.ts 的预滤安全律）。
//   - prune：4096 文件 / 512MB 总量 / 5min 节流三帽照抄 qwen；孤儿（源
//     JSONL ENOENT）回收、超龄 .tmp-* 清扫、逐出按**源转录 mtime** 最旧
//     优先（不是 sidecar 写时间）。
//   - 首搜建暖（惰性），其后增量——不做后台预热（YAGNI）。
// 残余风险（qwen 同类"stale identity"注记）：保持 size+mtime 双等的原位
// 重写、以及"先改写前缀再增长"的病态写，身份判定不可分辨（qwen 用前缀
// sha256 重哈希缓解前者的一部分；本实现按任务规格取 size+mtime 身份）。
// 失败模式是漏报一个病态重写里的命中，永不误报——回落腿与两路一致性
// 钉测覆盖其余全部失效路径。
import { createHash } from "node:crypto";
import { open, readFile, readdir, rm, stat, lstat } from "node:fs/promises";
import { join } from "node:path";
import { resolveGlobalHome } from "../services/settings-layer.js";
import { ensurePrivateDirectory, writePrivateFile } from "../services/private-storage.js";
import {
  collectSessionSearchHits,
  scanFile,
  snippetAround,
  extractText,
  type SessionSearchCaps,
  type SessionSearchHit,
  type HitRow,
} from "./session-search.js";

/** Sidecar 文件名后缀（prune 按此后缀识别条目并映射回会话 id）。 */
const CACHE_ENTRY_SUFFIX = ".searchtext.json";
const CACHE_SUBDIR = join("cache", "session-search-text");
export const SESSION_SEARCH_TEXT_CACHE_MAX_FILES = 4096;
export const SESSION_SEARCH_TEXT_CACHE_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
export const SESSION_SEARCH_TEXT_PRUNE_INTERVAL_MS = 5 * 60_000;
/** 滞留 .tmp-* 的清扫龄（与写路径的存活窗口同量级）。 */
export const SESSION_SEARCH_TEXT_TMP_MAX_AGE_MS = 5 * 60_000;
/** 区域读取块大小（qwen 同量级；换行字节 0x0A 不出现在 UTF-8 多字节
 * 续字节里，跨块切行安全）。 */
const READ_CHUNK = 256 * 1024;

/** 一条投影条目：k = 角色（u/a），t = 可见正文（原文大小写，供 snippet）。 */
interface ProjectionEntry {
  readonly k: "u" | "a";
  readonly t: string;
}

/** 投影文件体（JSON）。digest = sha256(JSON.stringify(entries))——读写两侧
 * 用同一序列化，round-trip 确定性由纯 string 字段保证。 */
interface ProjectionDoc {
  readonly v: 1;
  readonly srcSize: number;
  readonly srcMtimeMs: number;
  readonly digest: string;
  readonly entries: readonly ProjectionEntry[];
}

// ---------------------------------------------------------------------------
// 缓存目录（键控 + 私有目录纪律）
// ---------------------------------------------------------------------------

/** 每 sessionsDir 一份缓存目录，按其绝对路径 sha256 分键（同 qwen
 * sha256(chatsDir)）：两个工作区的 store 永不共享条目。 */
export function sessionSearchTextCacheDir(globalHome: string, sessionsDir: string): string {
  const key = createHash("sha256").update(sessionsDir).digest("hex");
  return join(globalHome, CACHE_SUBDIR, key);
}

/** 解析（并按需创建）缓存目录：0700 逐组件、symlink 链拒绝（私有存储
 * 纪律）。任何失败 → undefined → 整个搜索回落 raw 路径（globalHome 不可
 * 写的机器上每次搜索只付一次失败 mkdir，不逐会话白跑）。 */
function resolveSessionSearchTextCacheDir(globalHome: string, sessionsDir: string): string | undefined {
  try {
    // ensurePrivateDirectory 是同步原语（win32 ACL 走 spawnSync）——一次调
    // 用建立全部缺失组件并收紧 0700；已存在时是几次 stat。
    return ensurePrivateDirectory(sessionSearchTextCacheDir(globalHome, sessionsDir));
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// 投影读写
// ---------------------------------------------------------------------------

function digestOf(entries: readonly ProjectionEntry[]): string {
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

/** 读 + 全量校验（版本/形状/digest）。任何失败 → null（= 无投影，回落 +
 * 重建自愈）。文件缺失也是 null——ENOENT 是常态（首搜）。 */
async function loadProjection(path: string): Promise<ProjectionDoc | null> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    return null;
  }
  let p: unknown;
  try {
    p = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof p !== "object" || p === null) return null;
  const h = p as Record<string, unknown>;
  if (h["v"] !== 1) return null;
  if (!Number.isSafeInteger(h["srcSize"]) || (h["srcSize"] as number) < 0) return null;
  if (typeof h["srcMtimeMs"] !== "number" || !Number.isFinite(h["srcMtimeMs"])) return null;
  if (typeof h["digest"] !== "string") return null;
  const entries = h["entries"];
  if (!Array.isArray(entries)) return null;
  for (const e of entries) {
    if (typeof e !== "object" || e === null) return null;
    const ee = e as Record<string, unknown>;
    if ((ee["k"] !== "u" && ee["k"] !== "a") || typeof ee["t"] !== "string") return null;
  }
  const typed = entries as ProjectionEntry[];
  if (digestOf(typed) !== h["digest"]) return null;
  return { v: 1, srcSize: h["srcSize"] as number, srcMtimeMs: h["srcMtimeMs"] as number, digest: h["digest"], entries: typed };
}

/** 一行 → 投影条目。与 scanFile 的逐行管线完全同语义（parse 失败跳、
 * 非 user/assistant 跳、空正文跳）——同一判定的两个调用点，语义来自
 * session-search.ts 导出的 extractText。 */
function entryFromLine(line: string): ProjectionEntry | null {
  let e: unknown;
  try {
    e = JSON.parse(line);
  } catch {
    return null; // 半行尾写 / 损坏行
  }
  if (typeof e !== "object" || e === null || !("role" in e)) return null;
  const role = (e as { role?: unknown }).role;
  if (role !== "user" && role !== "assistant") return null; // 工具行等
  const text = extractText((e as { content?: unknown }).content);
  if (text.trim() === "") return null; // reasoning-only 的 assistant 等
  return { k: role === "user" ? "u" : "a", t: text };
}

/** 扫源文件 [start, end) 字节区：按 0x0A 切完整行（跨块 carry 拷贝——
 * 复用缓冲不携带悬挂引用），逐行派生条目；最后一个换行之后的字节是撕裂
 * 尾行——单独返回（本轮可搜、不持久化）。返回 completeBytes = 折入完整
 * 行的字节数（含换行）——持久化偏移只推进到这里。 */
async function scanRegion(
  file: string,
  start: number,
  end: number,
): Promise<{ entries: ProjectionEntry[]; completeBytes: number; tailEntry: ProjectionEntry | null }> {
  const fh = await open(file, "r");
  try {
    const buf = Buffer.alloc(READ_CHUNK);
    let pos = start;
    let consumed = 0;
    let carry: Buffer | null = null;
    const entries: ProjectionEntry[] = [];
    while (pos < end) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(READ_CHUNK, end - pos), pos);
      if (bytesRead <= 0) break;
      pos += bytesRead;
      const data: Buffer = carry === null ? buf.subarray(0, bytesRead) : Buffer.concat([carry, buf.subarray(0, bytesRead)]);
      let lineStart = 0;
      for (;;) {
        const nl = data.indexOf(10, lineStart); // 0x0A
        if (nl === -1) break;
        const e = entryFromLine(data.subarray(lineStart, nl).toString("utf8"));
        if (e !== null) entries.push(e);
        lineStart = nl + 1;
      }
      // carry 必须拷贝：buf 下一轮覆写，subarray 是视图不是副本。
      carry = Buffer.from(data.subarray(lineStart));
      consumed += data.length - carry.length;
    }
    const tailEntry = carry !== null && carry.length > 0 ? entryFromLine(carry.toString("utf8")) : null;
    return { entries, completeBytes: consumed, tailEntry };
  } finally {
    await fh.close();
  }
}

/** 增量维护的核心判定（见文件头）。stat 失败 → 抛（调用方回落 raw）。 */
async function ensureProjection(sessionsDir: string, cacheDir: string, id: string): Promise<readonly ProjectionEntry[]> {
  const srcFile = join(sessionsDir, `${id}.jsonl`);
  const st = await stat(srcFile);
  const path = join(cacheDir, `${id}${CACHE_ENTRY_SUFFIX}`);
  const proj = await loadProjection(path);
  if (proj !== null && proj.srcSize === st.size && proj.srcMtimeMs === st.mtimeMs) {
    return proj.entries; // 未变——零源字节读
  }
  let base: number;
  let prior: readonly ProjectionEntry[];
  if (
    proj !== null && st.size > proj.srcSize &&
    (proj.srcSize === 0 || (await byteAtIsNewline(srcFile, proj.srcSize - 1)))
  ) {
    base = proj.srcSize; // 追加：只扫 appended 区
    prior = proj.entries;
  } else {
    base = 0; // 收缩 / 同尺寸重写 / 边界失守 / 无投影：整份重建
    prior = [];
  }
  const region = await scanRegion(srcFile, base, st.size);
  const persisted = [...prior, ...region.entries];
  const doc: ProjectionDoc = {
    v: 1,
    srcSize: base + region.completeBytes,
    srcMtimeMs: st.mtimeMs, // 读前 stat：读期间并发追加由 size 差额在下一轮补扫
    digest: digestOf(persisted),
    entries: persisted,
  };
  await writePrivateFile(path, JSON.stringify(doc));
  return region.tailEntry !== null ? [...persisted, region.tailEntry] : persisted;
}

/** [off] 字节是否换行（append 边界校验：投影偏移必须停在行界上）。读 0
 * 字节（竞走收缩）按非换行处理 → 触发重建。 */
async function byteAtIsNewline(file: string, off: number): Promise<boolean> {
  const fh = await open(file, "r");
  try {
    const one = Buffer.alloc(1);
    const { bytesRead } = await fh.read(one, 0, 1, off);
    return bytesRead === 1 && one[0] === 10;
  } finally {
    await fh.close();
  }
}

// ---------------------------------------------------------------------------
// 搜索路径（投影优先，fail-open 回落）
// ---------------------------------------------------------------------------

/** 投影条目上的搜索：与 scanFile 的命中判定完全一致（正文 includes），
 * snippet 同一函数。 */
function searchEntries(entries: readonly ProjectionEntry[], qLower: string, perSession: number): HitRow[] {
  const rows: HitRow[] = [];
  for (const e of entries) {
    if (!e.t.toLowerCase().includes(qLower)) continue;
    rows.push({ kind: e.k === "u" ? "user" : "assistant", snippet: snippetAround(e.t, qLower) });
    if (rows.length >= perSession) break;
  }
  return rows;
}

/** 进程内按投影路径 single-flight（store.ts 写队列同款尾巴模式）：并发
 * 搜索对同一会话的建暖/追加串行落盘，不会交叉写坏 temp。Map 不清理——
 * 每条目一个已决 promise，量级 = 本进程搜过的会话数，可忽略。 */
const inflight = new Map<string, Promise<unknown>>();
function enqueueProjection<T>(key: string, job: () => Promise<T>): Promise<T> {
  const run = (inflight.get(key) ?? Promise.resolve()).then(job, job);
  inflight.set(key, run.then(() => undefined, () => undefined));
  return run;
}

/** 投影优先包装（wire 面）：编排/帽/过滤/元数据装配全部复用
 * collectSessionSearchHits（与 raw 腿同一段代码），只换扫描器——
 * SessionSearchHit 形状不变，server/web 零改动。缓存目录解析失败 → 整个
 * 搜索退化为 raw 路径（行为与 searchSessionFiles 等价）。 */
export async function searchSessionFilesWithProjection(
  dir: string,
  q: string,
  opts: import("../services/session-list.js").SessionListFilter & SessionSearchCaps = {},
): Promise<readonly SessionSearchHit[]> {
  const cacheDir = resolveSessionSearchTextCacheDir(resolveGlobalHome(), dir);
  const scan = async (file: string, id: string, qLower: string, perSession: number): Promise<readonly HitRow[]> => {
    if (cacheDir === undefined) return scanFile(file, qLower, perSession);
    try {
      const entries = await enqueueProjection(join(cacheDir, `${id}${CACHE_ENTRY_SUFFIX}`), () => ensureProjection(dir, cacheDir, id));
      return searchEntries(entries, qLower, perSession);
    } catch {
      return scanFile(file, qLower, perSession); // fail-open：回落腿
    }
  };
  const hits = await collectSessionSearchHits(dir, q, opts, scan);
  if (cacheDir !== undefined) {
    void pruneSessionSearchTextCache(dir, cacheDir).catch(() => {}); // best-effort，不挡搜索
  }
  return hits;
}

// ---------------------------------------------------------------------------
// prune（三帽 + 孤儿 + tmp 清扫；qwen 同款，5min/目录 节流）
// ---------------------------------------------------------------------------

export interface PruneSessionSearchTextCacheOptions {
  readonly maxFiles?: number;
  readonly maxTotalBytes?: number;
  readonly tmpMaxAgeMs?: number;
}

/** 节流表：cacheDir → 上次 prune 时刻。测试用 reset 清零。 */
const lastPruneAt = new Map<string, number>();
const PRUNE_THROTTLE_MAX_ENTRIES = 256;

/** 删掉源转录已消失的条目（ENOENT only——瞬态 stat 错误保留 sidecar）、
 * 清扫超龄 .tmp-*、按**源转录 mtime** 最旧优先逐出到双帽下。best-effort
 * 且节流：转录永远是权威，prune 失败只费磁盘。 */
export async function pruneSessionSearchTextCache(
  sessionsDir: string,
  cacheDir: string,
  options: PruneSessionSearchTextCacheOptions = {},
): Promise<void> {
  const now = Date.now();
  const previous = lastPruneAt.get(cacheDir);
  if (previous !== undefined && now - previous < SESSION_SEARCH_TEXT_PRUNE_INTERVAL_MS) return;
  if (!lastPruneAt.has(cacheDir) && lastPruneAt.size >= PRUNE_THROTTLE_MAX_ENTRIES) {
    const oldest = lastPruneAt.keys().next().value;
    if (oldest !== undefined) lastPruneAt.delete(oldest);
  }
  lastPruneAt.set(cacheDir, now);

  const maxFiles = options.maxFiles ?? SESSION_SEARCH_TEXT_CACHE_MAX_FILES;
  const maxTotalBytes = options.maxTotalBytes ?? SESSION_SEARCH_TEXT_CACHE_MAX_TOTAL_BYTES;
  const tmpMaxAgeMs = options.tmpMaxAgeMs ?? SESSION_SEARCH_TEXT_TMP_MAX_AGE_MS;

  let names: string[];
  try {
    names = await readdir(cacheDir);
  } catch {
    return;
  }
  const entries: Array<{ name: string; transcriptMtimeMs: number; size: number }> = [];
  let totalBytes = 0;
  for (const name of names) {
    const fullPath = join(cacheDir, name);
    if (name.includes(".tmp-")) {
      try {
        const st = await lstat(fullPath);
        if (st.isFile() && !st.isSymbolicLink() && now - st.mtimeMs >= tmpMaxAgeMs) {
          await rm(fullPath, { force: true });
        }
      } catch {
        // best-effort：看不懂的留着
      }
      continue;
    }
    if (!name.endsWith(CACHE_ENTRY_SUFFIX)) continue;
    const sessionId = name.slice(0, -CACHE_ENTRY_SUFFIX.length);
    try {
      const st = await lstat(fullPath);
      if (!st.isFile() || st.isSymbolicLink()) continue;
      let transcriptMtimeMs: number;
      try {
        transcriptMtimeMs = (await lstat(join(sessionsDir, `${sessionId}.jsonl`))).mtimeMs;
      } catch (error) {
        if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") continue; // 瞬态错误：保留
        await rm(fullPath, { force: true }); // 孤儿：源转录已删
        continue;
      }
      entries.push({ name, transcriptMtimeMs, size: st.size });
      totalBytes += st.size;
    } catch {
      // best-effort：看不懂的留着
    }
  }
  if (entries.length <= maxFiles && totalBytes <= maxTotalBytes) return;
  entries.sort((a, b) => a.transcriptMtimeMs - b.transcriptMtimeMs || a.name.localeCompare(b.name));
  let count = entries.length;
  for (const entry of entries) {
    if (count <= maxFiles && totalBytes <= maxTotalBytes) break;
    try {
      await rm(join(cacheDir, entry.name), { force: true });
      count -= 1;
      totalBytes -= entry.size;
    } catch {
      // best-effort：逐出失败只费磁盘
    }
  }
}

/** 测试缝：清零节流表（prune 的 5min 窗口不跨测试串扰）。 */
export function resetSessionSearchTextCacheForTesting(): void {
  lastPruneAt.clear();
}
