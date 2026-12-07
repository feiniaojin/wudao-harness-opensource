// ω99-131 — TUI 交付物文件卡：the terminal's render of the deliverable
// receipt the driver already lands on tool history entries (ω99-125 `file`).
// The old shape showed the raw receipt — 中文句 + a JSON line — as one dim
// preview line: the JSON polluted the screen and never said WHERE the file
// is or HOW to open it. This card replaces that line (app.tsx wires it):
// type mark + name + honest KB, the receipt's human sentence, and the
// absolute path plus the open hint (打开 = the system default application,
// the same semantics as the web card's 打开 button, ω99-129). Pure and
// stateless — an ink function component, no effects; `file` is optional on
// the wire, so its absence must (and does) leave every other entry's render
// byte-identical (the zero-drift pin).
import React from "react";
import { Box, Text } from "ink";
import { T } from "./theme.js";
import { fileIconOf, formatKb, type FileCardFile } from "@wudao-org/engine/viewmodel";

// P4：fileIconOf/formatKb/FileCardFile 纯面已迁 @wudao-org/engine/viewmodel
// （engine 的 repl-commands 需要；组件留 tui）——此处保面 re-export。
export { fileIconOf, formatKb, type FileCardFile };

/** The card: three lines under the tool row —
 *  1. `▣ <icon> <name>（<KB>）` in the accent color (the deliverable IS the
 *     turn's headline, not quiet structure);
 *  2. the receipt's human sentence (note), dim — kept because it carries
 *     the 行×列 shape the JSON line would otherwise hold;
 *  3. `位置：<abs path>　打开：open "<name>"`, dim — the path is copyable
 *     as-is; 打开 names the system default application (open on macOS,
 *     the terminal's own verb, so the user can act on it right there).
 *  User language only — no extractor/receipt/entry terms on the face. */
export function FileCard({ file, note }: { file: FileCardFile; note?: string }): React.JSX.Element {
  return (
    <Box flexDirection="column">
      <Text color={T.accent}>{`▣ ${fileIconOf(file.name)} ${file.name}（${formatKb(file.bytes)}）`}</Text>
      {note ? <Text dimColor>{`  ${note}`}</Text> : null}
      <Text dimColor>{`  位置：${file.path}　打开：open "${file.name}"`}</Text>
    </Box>
  );
}
