// engine/protocol/slash —— listSlashCommands op 的结果形状（wire 类型，P5
// T5.2 自 web/slash.ts 的类型段迁入；web 侧函数族留 web，类型 re-export 保面）。
/** Where a command row comes from (the driver's listSlashCommands data). */
export type SlashSource = "builtin" | "skill" | "plugin" | "extension";

/** Mirrors the driver's SlashCommandInfo (the listSlashCommands op's result). */
export interface SlashCommandInfo {
  /** The completable token (no leading slash): "help", "skill:alpha". */
  readonly name: string;
  /** One-line description (menu dim text / help body). */
  readonly description: string;
  /** Display-only usage suffix: "<goal>" (completion inserts the name). */
  readonly args?: string;
  /** M53 §4: arguments are sensitive — the suggestion menu previews them as
   *  `<redacted>` instead of the args template. */
  readonly isSensitive?: boolean;
  /** M53 §4: executes immediately even while a run is in flight (read-only,
   *  model-independent commands bypass the steering queue). */
  readonly immediate?: boolean;
  /** Every source that defines this name (the parse-priority winner leads). */
  readonly sources?: readonly string[];
  readonly source: SlashSource;
}

/** The menu's token for a line: the text after "/" while the user is still
 *  typing the command word (no whitespace yet). Undefined = no menu. */
