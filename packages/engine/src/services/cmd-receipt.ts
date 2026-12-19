// 用户报障 12-18（方案C）：shell-only 轮收据文本收敛——文件名永不平铺
// （317 文件曾整屏平铺），目录分布摘要由路径一级段计数派生。changes
// 载荷（完整清单，改动面板数据源）不受影响——文本只是展示摘要。
export function cmdChangeSummaryText(paths: readonly string[]): string {
  const dirs = new Map<string, number>();
  let rootFiles = 0;
  for (const p of paths) {
    const i = p.indexOf("/");
    if (i <= 0) rootFiles += 1; // 根级（无一级目录）归「其他」
    else dirs.set(p.slice(0, i), (dirs.get(p.slice(0, i)) ?? 0) + 1);
  }
  const ranked = [...dirs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  // ≤5 目录全列（根级文件并入尾「其他」）；>5 取前4、余量合计进「其他」。
  const shown = ranked.length <= 5 ? ranked : ranked.slice(0, 4);
  const rest = ranked.slice(shown.length).reduce((n, [, c]) => n + c, 0) + rootFiles;
  const parts = [...shown.map(([d, n]) => `${d} ${n}`), ...(rest > 0 ? [`其他 ${rest}`] : [])];
  return `命令改动 ${paths.length} 文件${parts.length > 0 ? ` · ${parts.join(" · ")}` : ""}`;
}
