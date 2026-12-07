// viewmodel/file-icons —— 终端 View 与 engine 共享的交付物文件卡纯函数
// （ω99-131 的 fileIconOf/formatKb）。P4 迁包：这两个纯 helper 原长在
// cli/src/tui/file-card.tsx（react/ink 组件），engine 的 repl-commands 需要
// 它们而 engine 不得依赖 ink——纯面下沉 viewmodel（§5.5：cli 终端 View 的
// 共享投影面），组件留在 tui 并从这里 re-export。
export interface FileCardFile {
  readonly path: string;
  readonly name: string;
  readonly bytes: number;
}

/** ω99-131: the deliverable's type mark, derived in the RENDER layer from
 *  the name's extension (the same derivation rule as the web card — the
 *  driver lands only path/name/bytes on the wire). */
export function fileIconOf(name: string): string {
  const n = name.toLowerCase();
  if (n.endsWith(".xlsx")) return "📊";
  if (n.endsWith(".docx")) return "📄";
  if (n.endsWith(".pptx")) return "📽️";
  return "📦";
}

/** ω99-131: one decimal KB, the receipt's own size format — the card and
 *  the receipt sentence must never disagree about the same file. */
export function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}
