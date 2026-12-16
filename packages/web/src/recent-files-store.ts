// 147 真机走查弧 E — 中央空态「最近打开」的 per-viewer 持久层（recent-models
// -store 范式：单版本化 key、try/catch 全包、畸形读作空——UI_LAYOUT_KEY 律；
// 纯函数 touch 与 localStorage 读写分离，可脱离存储直钉）。
// 载荷 { recent: { root, path }[] }：**数组存序**（头 = 最新），条目身份 =
// (工作区根, 工作区相对路径) 对——不同根的最近文件互不污染（空态按当前面板
// 根过滤读，跨根垃圾永不入场）；全局封顶 24 条（超限丢最旧），单根展示 5 条。
// 写点在 AdvancedShell 的 activeTab 效应（viewer 里被打开/切换到的文件 touch
// 一次）；本层零网络零 op 零盘路径。
const RECENT_FILES_KEY = "wudao.recent-files.v1";

/** The stored-list caps（全局 24 条；单根展示 5 条——超限丢最旧）。 */
export const MAX_RECENT_FILES_STORED = 24;
export const MAX_RECENT_FILES_SHOWN = 5;

/** One recently-opened file — the (root, path) pair is the entry's identity
 * (same name in two roots / re-touched same file are each one entry). */
export type RecentFile = { readonly root: string; readonly path: string };

/** Read the persisted pairs; ANY malformed payload (corrupt JSON, wrong
 * shape, a blocked storage) reads as empty — never a crash. Per-ENTRY
 * guard: only {root, path} 双非空串 entries survive（214/215 同款粒度——
 * 畸形条目不废整份）。 */
export function readRecentFiles(): RecentFile[] {
  try {
    const raw = window.localStorage.getItem(RECENT_FILES_KEY);
    if (raw === null) return [];
    const v = JSON.parse(raw) as { recent?: unknown };
    if (typeof v !== "object" || v === null || !Array.isArray(v.recent)) return [];
    const out: RecentFile[] = [];
    for (const e of v.recent) {
      if (typeof e !== "object" || e === null) continue;
      const { root, path } = e as { root?: unknown; path?: unknown };
      if (typeof root !== "string" || root === "") continue;
      if (typeof path !== "string" || path === "") continue;
      out.push({ root, path });
    }
    return out;
  } catch {
    return [];
  }
}

/** Persist the pairs (globally capped, oldest dropped) and return the list
 * AS PERSISTED — the caller mirrors it in state so memory and disk never
 * drift apart. Best-effort: a blocked storage never crashes the UI. */
export function writeRecentFiles(list: readonly RecentFile[]): RecentFile[] {
  const kept: RecentFile[] =
    list.length > MAX_RECENT_FILES_STORED ? list.slice(0, MAX_RECENT_FILES_STORED) : [...list];
  try {
    window.localStorage.setItem(RECENT_FILES_KEY, JSON.stringify({ recent: kept }));
  } catch {
    /* blocked storage: recents stay a view-layer nicety */
  }
  return kept;
}

/** 滤同对 + 头插 + 裁尾（全局 cap 24）——纯函数，可脱离 localStorage 直钉。
 * 重触已开文件 = 挪头去旧位，绝不重复；数组序即语义（头 = 最新）。 */
export function touchRecentFile(
  list: readonly RecentFile[],
  root: string,
  path: string,
  cap: number = MAX_RECENT_FILES_STORED,
): RecentFile[] {
  return [
    { root, path },
    ...list.filter((e) => !(e.root === root && e.path === path)),
  ].slice(0, cap);
}

/** The per-root read for the empty state: entries of THIS panel root, most-
 * recent-first, capped at the display bound (5). */
export function recentFilesOfRoot(
  list: readonly RecentFile[],
  root: string,
  shown: number = MAX_RECENT_FILES_SHOWN,
): string[] {
  return list.filter((e) => e.root === root).slice(0, shown).map((e) => e.path);
}
