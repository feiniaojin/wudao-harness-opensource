// ToolCallCard — 工具卡弧 Task 1：统一工具调用卡的 settled 态（tool 条目）。
// 三行结构：头行（状态符 + 工具名 + 耗时）→ 入参行（常驻）→ 出参行（随
// 头行折叠/展开）；出参体 8 行帽 → 展开 50 → 收起（CapToggle）。shell 的
// `$ 命令` 回显行与尾行 `[exit N]` 拆出——命令已是入参行，退出码挂到块
// 标签（`出参 · exit 0`），不再与正文混排。err 纪律：✕ 状态符 + .err 壳
// + 出参标签『出错』+ 耗时省略（红律：失败文本本身就是该卡的摘要）；空
// preview 的 err 出参渲染 [error]，ok 空 preview 整行省略。
// 公共 helpers（capLines / CapToggle / 两帽常量 / fileIconOf /
// isEditRunning）自本文件出（T1 起的单一事实源）；SimpleErrorCard 与既有
// 测试经 import 消费。
// 工具卡弧 Task 2：edit 条目分支落地——入参行 = entry.path，出参行 =
// diff 体（DiffView + #455 平衡折叠，useDiffFold 单一事实源）；running 骑
// data-status="run" + sparkle 呼吸星。tool 条目入参行升级：TOOL_ARG_LANG
// 命中走 TokenSpans 高亮、CHIP_TOOLS + onOpenFile 在场走 fv-chip（点击
// 冒泡截断）；交付物行（FileCardRow）与 TOOL_ARG_LANG/CHIP_TOOLS 表均在
// 本文件。run 态的 RunToolCallCard 是 Task 3 的范围，不在本文件。
// T1 修复轮（评审 C1+I1+I2）：err 路径收编 ω99-212 权限引导卡（机器标记
// → ComputerPermGuide，重试走 onAction 缝）；头行补 sr-only 状态词（完成/
// 进行中/出错——状态符 aria-hidden，读屏只靠这个词）；err 出参正文着红
// （.tc-out.err 消费者见 10-toolcards.css）。
import { useState } from "react";
import type { HistoryEntry, LiveBusyTool } from "../protocol.js";
import { balancedDiffRows, collapseContext, computeDiff } from "../diff.js";
import type { DiffRow } from "../diff.js";
import { DiffView } from "./DiffView.js";
import { TokenSpans } from "./Tokens.js";
import { ComputerPermGuide, computerPermGuideFor } from "./ComputerPermGuide.js";
import { IconCheck } from "./icons.js";
import { Icon, type IconName } from "./Icon.js";
import { tauriInvokeCommand } from "../tauri-invoke.js";

type ToolEntry = Extract<HistoryEntry, { kind: "tool" }>;
type EditEntry = Extract<HistoryEntry, { kind: "edit" }>;

/** The hard card cap (research 35 #2: 8 行硬上限). 用户报障 12-17（截屏实见
 *  末行裁半）修订：折叠态的 CSS 侧帽是**行界钳制** -webkit-line-clamp: 8
 *  （10-toolcards.css——.tc-text 继承 --lh-body，任何 px 帽都与行框错位、
 *  落刀即裁半行）。两侧的 8 必须同源——改这里须同步那条规则，反之亦然。 */
export const CARD_LINE_CAP = 8;

/** M76-ux2 §2 (spec #16): the EXPANDED cap — one 展开 gesture raises the
 *  ceiling from 8 to 50 lines (收起 drops back); anything longer scrolls
 *  inside the raised body. */
export const EXPAND_LINE_CAP = 50;

/** The max-height of a card body: 8 lines of 12px/1.6 (mockup §3: 132px). The
 *  inline style (not a class) keeps the cap assertable from jsdom. */
export const BODY_MAX_HEIGHT = "132px";

/** M76-ux2 §2: the RAISED ceiling — 50 lines of the same 12px/1.6. */
export const EXPANDED_BODY_MAX_HEIGHT = "960px";

/** Split to the cap; `total` carries the honest pre-cap line count. */
export function capLines(text: string, cap = CARD_LINE_CAP): { readonly lines: readonly string[]; readonly total: number } {
  const all = text.split("\n");
  return { lines: all.slice(0, cap), total: all.length };
}

/** M76-ux2 §2 (spec #16): the truncation footer is now a TOGGLE — truncated
 *  shows 「展开（N 行）」 with the honest total, one click raises the cap to
 *  EXPAND_LINE_CAP; expanded shows 「收起」 and drops back to 8. Shared by
 *  the simple activity card AND the advanced toolcard (HistoryList).
 *  用户裁定 12-18 全局禁文本三角字形：▾/▴ 尾缀退役，纯文字展开/收起。 */
export function CapToggle({ total, expanded, onToggle }: {
  total: number;
  expanded: boolean;
  onToggle: () => void;
}): React.JSX.Element {
  return (
    <button type="button" className="activity-toggle" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? "收起" : `展开（${total} 行）`}
    </button>
  );
}

/** ω99-125: the deliverable's type mark, derived in the RENDER layer from
 *  the name's extension (.xlsx→chart .pptx→film else file-text)。116 弧 C：
 *  emoji 位图（📊📽📄）退役 → Icon 细线字形（中性 text-2 色，弧令）——
 *  the derivation never rides the wire (the driver lands only path/name/bytes). */
export function fileIconOf(name: string): IconName {
  const n = name.toLowerCase();
  if (n.endsWith(".xlsx")) return "chart-column";
  if (n.endsWith(".pptx")) return "film";
  return "file-text";
}

/** UI-5 C7-A: is this edit entry's write still in flight? The busyTools row
 *  and the edit history entry both derive from the SAME tool_call_started
 *  event's `input.path` — the busy row's summary is literally the path string
 *  (cli summarizeToolCall's edit/write_file branch) and the entry's path is
 *  `str(ev.input.path)` — so `name + summary === path` is an exact key, no
 *  call id needed. `write_file` MUST be in the match set: an overwrite also
 *  lands an edit entry (the driver diffs it against the on-disk content), so
 *  excluding it would leave the overwrite card lying ✓ while it writes. */
export function isEditRunning(entry: EditEntry, busyTools: readonly LiveBusyTool[]): boolean {
  return busyTools.some((t) => (t.name === "edit" || t.name === "write_file") && t.summary === entry.path);
}

/** 高亮 spec §2 落点 2: the tool-card arg lines that ARE code, keyed by tool
 *  name (today: shell's summary is the command text). Anything absent
 *  renders plain — a bare path colored per-word is noise. */
export const TOOL_ARG_LANG: Readonly<Record<string, string>> = { shell: "shell" };

/** 高亮 spec §2 落点 4: the tools whose summary IS a workspace path — the
 *  入参行 renders it as a chip opening the file (the callback threads down
 *  from the App's tab seam, absent → plain text). */
export const CHIP_TOOLS: ReadonlySet<string> = new Set(["write_file", "read_file"]);

/** 用户报障 12-17（入参展示错误）：入参行的「长」阈。数据层修后 summary 携带
 *  真实入参（shell 命令全文/多行 JSON），.tc-val 的 2 行帽（line-clamp）是
 *  默认截断态；超过本阈挂 data-long + 展开钮（.activity-toggle 族——既有
 *  展开钮语言复用）。阈取 ~2 行 mono 的码元量（jsdom 不可测视觉行数，字符
 *  阈是确定性判定）；≥3 硬行（换行符）必然被帽剪，同判。 */
export const TC_IN_LONG_CHARS = 160;

/** 入参是否按「长」处理（纯函数——settled 与 run 两态同判，T7 的入参行
 *  恒定骨架契约：同一 summary 同一 DOM）。 */
export function isLongInput(summary: string): boolean {
  return summary.length > TC_IN_LONG_CHARS || summary.split("\n").length > 2;
}

/** 长入参的展开/收起钮（CapToggle 的同族形——无行数脚注：入参的单位是
 *  命令/JSON，不是行）。 */
function TcInToggle({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }): React.JSX.Element {
  return (
    <button type="button" className="activity-toggle" aria-expanded={expanded} onClick={onToggle}>
      {expanded ? "收起" : "展开"}
    </button>
  );
}

/** #455: the diff body's folded state is the BALANCED two-sign preview, not
 *  the hunk's head. The hunk keeps its full form (展开 raises to it — slicing
 *  the patch would lie), but the FOLD itself must show both sides: every `+`
 *  row sits after every `-` row (git hunk order), so the old 132px window —
 *  ≈7 rows — landed inside the del block for 19/27 edits of the reported
 *  session and read as 「只有 - 号没有 + 号」. perSide=3 keeps each side's
 *  head with honest counted elision markers; hunks under the line cap stay
 *  untouched (the preview only folds overflow). */
function useDiffFold(entry: EditEntry): {
  full: readonly DiffRow[];
  rows: readonly DiffRow[];
  overCap: boolean;
  expanded: boolean;
  toggle: () => void;
} {
  const [expanded, setExpanded] = useState(false);
  const full = collapseContext(computeDiff(entry.oldString, entry.newString));
  const overCap = full.length > CARD_LINE_CAP;
  const rows = !expanded && overCap ? balancedDiffRows(full, 3) : full;
  return { full, rows, overCap, expanded, toggle: () => setExpanded((v) => !v) };
}

/** ω99-125/129: 交付物文件卡行 — one line between the head and the body:
 *  type icon, the file name, an honest KB size, and TWO actions: 「打开」
 *  (primary, ω99-129 — open_path, the system default application; ⌘P 存
 *  PDF rides the OS pipeline, the make_pdf ruling's替代路径) and 「在访达中
 *  显示」 (reveal_path). User language — no implementation terms on the
 *  product face. Both clicks go through the null-safe tauri seam; in a
 *  browser (no bridge) the call resolves null and the click is a silent
 *  no-op — the buttons stay (the desktop is the product face; hiding them
 *  would fork the render on an environment probe). Never rendered on
 *  error entries. T7：外部消费者已零（两面均经统一卡），export 收回。 */
function FileCardRow({ file }: { file: { readonly path: string; readonly name: string; readonly bytes: number } }): React.JSX.Element {
  return (
    <div className="act-file-card">
      <span className="act-file-icon" aria-hidden={true}><Icon name={fileIconOf(file.name)} size={13} /></span>
      <span className="act-file-name">{file.name}</span>
      <span className="act-file-size">{`${(file.bytes / 1024).toFixed(1)} KB`}</span>
      {/* 144 P1（借类名偿还）：打开 (open_path) 持正式类 .act-file-open——
          ω99-129 弧曾借 .act-file-reveal 绕弧白名单（「styles.css is OUTSIDE
          this arc's whitelist」），144 审计点名清偿；样式与 reveal 钮同一
          动作钮族（30-activity.css 双选择器共享），视觉零变化。 */}
      <button
        type="button"
        className="act-file-open"
        onClick={() => {
          void tauriInvokeCommand("open_path", { path: file.path });
        }}
      >
        打开
      </button>
      <button
        type="button"
        className="act-file-reveal"
        onClick={() => {
          void tauriInvokeCommand("reveal_path", { path: file.path });
        }}
      >
        在访达中显示
      </button>
    </div>
  );
}

/** The settled tool call's card: one bordered .toolcard with a clickable
 * 32px head (status glyph + tool name + right-edge duration), the ALWAYS
 * PRESENT 入参 row, and the 出参 row that folds with the head. Default
 * open — the historical surface always showed the result. */
export function ToolCallCard(props: {
  entry: ToolEntry | EditEntry;
  /** UI-5 C7-A: the write this entry describes is still in flight (edit 分支
   *  消费——data-status="run" + sparkle；settled tool 条目无 run 态，历史
   *  tool 条目只在 tool_call_finished 落地，在飞调用走 LiveArea 的 busy
   *  行 / Task 3 的 RunToolCallCard)。 */
  running?: boolean;
  /** edit 头 → 文件 tab 的落点（edit 分支的 diff 体消费——DiffView 的 path
   *  chip；tool 入参行的 fv-chip 同缝）。 */
  onOpenFile?: (path: string) => void;
  /** 错误结果里的重试缝（Task 2/3 消费）。 */
  onAction?: (text: string) => void;
}): React.JSX.Element {
  const [open, setOpen] = useState(true);
  const { entry } = props;
  if (entry.kind === "edit") {
    // T2 的 edit 分支：同三行契约——头行（状态符 + 「edit」名）/ 入参行
    // （path）/ 出参行（diff 体）。UI-5 C7-A：卡片在 tool-call START 落卡，
    // running 谓词驱动 ◐→✓（sparkle 呼吸星——会话流四修 Task8 统一工作
    // 符号）；edit 条目无 isError/durationMs——err 态与耗时都不渲染。
    const status: "ok" | "run" = props.running === true ? "run" : "ok";
    return (
      <div className="toolcard" data-status={status} data-open={open}>
        <button type="button" className="head" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="st" aria-hidden={true}>
            {status === "run" ? <Icon name="sparkle" size={13} className="breathe" /> : <IconCheck size={13} />}
          </span>
          <span className="sr-only">{status === "run" ? "进行中" : "完成"}</span>
          <span className="name">edit</span>
        </button>
        <div className="tc-in">
          <span className="tc-label">入参</span>
          {/* 终审 M-1：title 全文悬浮（spec §1）——.tc-val line-clamp 2 截断
              后悬浮是看全参的途径（fv-chip 分支自带自身 title，同律）。 */}
          <span className="tc-val" title={entry.path}>{entry.path}</span>
        </div>
        {open ? <EditOutBody entry={entry} onOpenFile={props.onOpenFile} /> : null}
      </div>
    );
  }
  // UI-5 C7-A：状态只看完成态（isError 单独决定 err）——completed-but-empty
  // 的结果读 ✓，不再有 preview-presence 启发式。
  const status: "ok" | "err" = entry.isError ? "err" : "ok";
  // 终审 M：err 且命中引导卡（机器标记）的卡禁用折叠——引导卡的修复路径
  //（打开哪、勾选谁、回来点重试）不能被一次头行点击整卡藏掉（aria-expanded
  // 恒 true、onClick 直返）。判定镜像 ToolOutBody 的渲染谓词（err + 非空
  // preview + computerPermGuideFor 命中）。
  const permLock = entry.isError === true && (entry.resultPreview ?? "") !== ""
    ? computerPermGuideFor(entry.resultPreview ?? "") !== null
    : false;
  // 耗时格式照抄旧 ToolCard（UI-4 C10）：一位小数、sub-0.1s 如实读 <0.1s；
  // durationMs 缺席（老 server / pre-I21 历史）→ 无 .dur。err 卡不渲染耗时
  // （红律——失败首行是该卡的摘要，耗时不是）。
  const seconds = (entry.durationMs ?? 0) / 1000;
  const dur = entry.durationMs !== undefined && !entry.isError ? `· ${seconds < 0.1 ? "<0.1" : seconds.toFixed(1)}s` : "";
  return (
    <div className={`toolcard${entry.isError ? " err" : ""}`} data-status={status} data-open={open}>
      <button type="button" className="head" aria-expanded={permLock ? true : open} onClick={() => { if (permLock) return; setOpen(!open); }}>
        <span className="st" aria-hidden={true}>{entry.isError ? "✕" : <IconCheck size={13} />}</span>
        <span className="sr-only">{status === "err" ? "出错" : "完成"}</span>
        <span className="name">{entry.name}</span>
        {dur !== "" ? <span className="dur">{dur}</span> : null}
      </button>
      {/* ω99-125: the deliverable receipt's card row — only on non-error
       *  entries carrying `file`; its absence keeps the DOM untouched. */}
      {entry.file !== undefined && !entry.isError ? <FileCardRow file={entry.file} /> : null}
      {/* 用户报障 12-17：入参区展示完整入参——长入参挂 data-long（CSS 帽的
          挂钩）+ 展开钮（ToolInVal 内渲染）；短入参零标记零钮。 */}
      <div className="tc-in" data-long={isLongInput(entry.summary) ? "true" : undefined}>
        <span className="tc-label">入参</span>
        <ToolInVal entry={entry} onOpenFile={props.onOpenFile} />
      </div>
      {open ? <ToolOutBody entry={entry} onAction={props.onAction} /> : null}
    </div>
  );
}

/** 高亮 spec §2 落点 2/4 —— the 入参 row's value cell（T2 自旧高级卡的
 *  args 派发迁入）：TOOL_ARG_LANG 命中的工具其摘要是代码 → TokenSpans 着
 *  色；CHIP_TOOLS 命中且 onOpenFile 在场 → fv-chip（点击打开文件、冒泡截
 *  断——不触发头行折叠的语义与旧卡一致）；其余渲染纯文本（bare path 逐词
 *  着色是噪音）。空摘要回落 (无参数摘要)。终审 M-1（spec §1）：非 chip 分
 *  支的 .tc-val 挂 title 全文悬浮——line-clamp 2 截断后看全参的途径
 *  （fv-chip 分支自带自身 title，不重复挂）。 */
function ToolInVal({ entry, onOpenFile }: { entry: ToolEntry; onOpenFile?: (path: string) => void }): React.JSX.Element {
  // 用户报障 12-17：长入参默认 2 行帽 + 展开钮放开（data-open 释帽 + 保留
  // 行界的 pre-wrap）；fv-chip 分支不带（chip 自身省略且点击开文件，帽语言
  // 不适用）。settled/run 两态同规则（isLongInput 纯函数同判）。
  const [expanded, setExpanded] = useState(false);
  const long = isLongInput(entry.summary);
  const toggle = long ? (
    <TcInToggle expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
  ) : null;
  const openAttr = long && expanded ? { "data-open": true } : {};
  const lang = TOOL_ARG_LANG[entry.name];
  if (lang !== undefined && entry.summary !== "") {
    return (
      <>
        <span className="tc-val" title={entry.summary} {...openAttr}>
          <TokenSpans text={entry.summary} lang={lang} />
        </span>
        {toggle}
      </>
    );
  }
  if (CHIP_TOOLS.has(entry.name) && onOpenFile !== undefined && entry.summary !== "") {
    return (
      <button
        type="button"
        className="fv-chip"
        title={entry.summary}
        onClick={(e) => { e.stopPropagation(); onOpenFile(entry.summary); }}
      >
        {entry.summary}
      </button>
    );
  }
  return (
    <>
      <span className="tc-val" title={entry.summary} {...openAttr}>{entry.summary === "" ? "（无参数摘要）" : entry.summary}</span>
      {toggle}
    </>
  );
}

/** The edit entry's 出参 row: label `出参` + the diff body. The fold is the
 *  #455 balanced preview (useDiffFold 单一折叠事实源)；帽本体在 .tc-diff
 *  （内联 maxHeight + 内部滚动），data-truncated 挂在帽元素上且随「当前
 *  帽下是否真的被截」如实挂（T1 语义：折叠态看 8 行帽、展开态看 50 行帽）
 *  ——不挂 .tc-out 行，T1 的行级截断规则（132px+hidden）会吞掉 CapToggle。 */
function EditOutBody({ entry, onOpenFile }: { entry: EditEntry; onOpenFile?: (path: string) => void }): React.JSX.Element {
  const { full, rows, overCap, expanded, toggle } = useDiffFold(entry);
  const cap = expanded ? EXPAND_LINE_CAP : CARD_LINE_CAP;
  return (
    <div className="tc-out">
      <span className="tc-label">出参</span>
      <div className="tc-diff diffwrap" data-truncated={full.length > cap} style={{ maxHeight: expanded ? EXPANDED_BODY_MAX_HEIGHT : BODY_MAX_HEIGHT }}>
        <DiffView path={entry.path} oldString={entry.oldString} newString={entry.newString} rows={rows} onOpenFile={onOpenFile} />
        {overCap ? (
          <CapToggle total={full.length} expanded={expanded} onToggle={toggle} />
        ) : null}
        {expanded && full.length > EXPAND_LINE_CAP ? (
          <div className="activity-foot">{`⋯ diff 共 ${full.length} 行，卡内滚动查看`}</div>
        ) : null}
      </div>
    </div>
  );
}

/** The 出参 row: ok 空 preview → 整行省略；err 空 preview → [error]；8 行
 *  帽 + CapToggle 展开 50。data-truncated 随「当前帽下是否真的被截」如实
 *  挂，data-expanded 随展开态挂（终审 I-1 修的两态标记）——CSS 截断帽拆
 *  两态且落在 .tc-text（见 10-toolcards.css）：折叠 132px 截断；展开后
 *  total ≤ 50 帽解除（全文直出）、> 50 抬 960px 帽 + overflow-y:auto 卡内
 *  滚动（EXPAND_LINE_CAP 的文档承诺）。旧缺陷：行级 132px+hidden 规则在
 *  展开后 total > 50 时仍生效，50 行被剪死且无内滚。 */
function ToolOutBody({ entry, onAction }: { entry: ToolEntry; onAction?: (text: string) => void }): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const preview = entry.resultPreview ?? "";
  if (preview === "" && !entry.isError) return null;
  // ω99-212（评审修复轮 C1；轮 2 复审回滚 onAction 守卫）：err 且命中
  // 机器标记 → 权限引导卡嵌在 CapToggle 之后。渲染谓词只有「err + 机器
  // 标记」；onAction 是调用方接线（缺席 → ComputerPermGuide 的降级路径：
  // 渲染步骤卡、省略重试钮——旧 HistoryList ToolResult 同行为）。
  const permGuide = entry.isError === true && preview !== "" ? computerPermGuideFor(preview) : null;
  const cap = expanded ? EXPAND_LINE_CAP : CARD_LINE_CAP;
  const { lines, total } = capLines(preview, cap);
  // shell 拆分照抄旧 ToolBody 的 inout 分支（品牌弧补丁：命令和输出全放
  // 一起、做好区分）：`$ 命令` 回显行剥掉（命令已是入参行）、尾行
  // `[exit N]` 拆出挂块标签，输出=纯结果体；拆后按同帽再截。
  let outLines = lines;
  let exitTag = "";
  if (entry.name === "shell" && preview !== "") {
    const raw = preview.split("\n");
    const body = [...raw];
    if (body.length > 0 && body[0]!.startsWith("$ ")) body.shift();
    const last = body[body.length - 1] ?? "";
    const m = /^\[exit (-?\d+)\]$/.exec(last.trim());
    if (body.length > 0 && m !== null) {
      exitTag = ` · exit ${m[1]}`;
      body.pop();
    }
    const capped = capLines(body.join("\n"), cap);
    outLines = capped.lines;
  }
  const joined = outLines.join("\n");
  const text = preview === "" ? "[error]" : joined === "" && exitTag !== "" ? "（无输出）" : joined;
  return (
    <div className={`tc-out${entry.isError ? " err" : ""}`} data-truncated={total > cap} data-expanded={expanded}>
      <span className="tc-label">{`${entry.isError ? "出错" : "出参"}${exitTag}`}</span>
      <span className="tc-text">{text}</span>
      {total > CARD_LINE_CAP || expanded ? (
        <CapToggle total={total} expanded={expanded} onToggle={() => setExpanded((v) => !v)} />
      ) : null}
      {permGuide !== null ? <ComputerPermGuide text={preview} onRetry={onAction} /> : null}
    </div>
  );
}

// 工具卡弧 Task 3：run 态——进行中卡（同一 .toolcard 壳）+ busyToolHasCard
// （Task 5 起两面共用——简洁面 SimpleMode 与高级面 LiveArea 各自套谓词
// 过滤 busy 行）。

/** The in-flight tool call's card — the run 态 of the same .toolcard shell:
 *  sparkle 工作符（.breathe，LiveArea Spinner 同形——两面一个等待符）+
 *  工具名 + 常驻入参行（空 → (无参数摘要)，与 settled 同规则）；流式
 *  tail 的末 3 非空行进 出参 行（无 tail 无出参行——busy 调用还没有
 *  结果，也没有帽/展开：3 行本身就是设计）；sidecar 检查骑右缘 .dur 位
 *  （盾牌 +『检查中』）；转入后台钮是借鉴弧 δ 的缝——callId 与 handler
 *  双在场才渲染（老 server/无 callId 行字节不变）。头行不是按钮（在飞
 *  调用无体可展——busy 行时代的既有立场）。 */
export function RunToolCallCard(props: {
  readonly tool: LiveBusyTool;
  readonly onDetach?: (callId: string) => void;
}): React.JSX.Element {
  const { tool, onDetach } = props;
  // 用户报障 12-17：长入参的展开/收起——与 settled 卡同规则（isLongInput
  // 同判；T7 时间半的 run→settled 入参行逐字节相等契约，同一 summary 在
  // 两态出同一 DOM 形）。
  const [inExpanded, setInExpanded] = useState(false);
  const inLong = isLongInput(tool.summary);
  // tail 末 3 非空行（品牌弧补丁：执行过程可见——本卡就是 tail 算法的
  // 单一事实源）；全空白 tail 等价无 tail。
  const tailLines = tool.tail === undefined
    ? []
    : tool.tail.split("\n").filter((l) => l.trim() !== "").slice(-3);
  return (
    <div className="toolcard" data-status="run">
      <div className="head">
        <span className="st" aria-hidden={true}><Icon name="sparkle" size={13} className="breathe" /></span>
        <span className="sr-only">进行中</span>
        <span className="name">{tool.name}</span>
        {tool.gating ? (
          <span className="dur gating"><Icon name="shield" size={11} /> 检查中</span>
        ) : null}
        {onDetach !== undefined && tool.callId !== undefined ? (
          <button type="button" className="detach" aria-label="把这个工具调用转入后台" title="不再等待——调用转后台继续跑，完成后自动并入对话" onClick={() => onDetach(tool.callId as string)}>转入后台</button>
        ) : null}
      </div>
      <div className="tc-in" data-long={inLong ? "true" : undefined}>
        <span className="tc-label">入参</span>
        {/* 终审 M-1：title 全文悬浮与 settled 卡同律——T7 时间半钉了 run→
            settled 的入参行逐字节相等，title 只在单侧挂会破该契约。 */}
        <span className="tc-val" title={tool.summary} data-open={inLong && inExpanded ? true : undefined}>{tool.summary === "" ? "（无参数摘要）" : tool.summary}</span>
        {inLong ? (
          <TcInToggle expanded={inExpanded} onToggle={() => setInExpanded((v) => !v)} />
        ) : null}
      </div>
      {tailLines.length > 0 ? (
        <div className="tc-out">
          <span className="tc-label">出参</span>
          <span className="tc-text">{tailLines.join("\n")}</span>
        </div>
      ) : null}
    </div>
  );
}

/** UI-5 C7-A: does this busy row's write ALREADY have a card in history?
 *  The face must not render the running write twice (card ◐ + busy
 *  row ◐). `edit` unconditionally has one — the driver appends the edit
 *  entry in the same tool_call_started branch that publishes the busy row,
 *  no await between. `write_file` only when an edit entry with the same
 *  path exists: an OVERWRITE lands a diff card (dedupe); a NEW file lands
 *  no card, so its busy row stays the only in-flight affordance. All other
 *  tools never render a card while running — their rows pass through.
 *  (工具卡弧 Task 3 自 SimpleMode 剪切迁入；Task 5 起两面同规则——简洁面
 *  在 SimpleMode 的 turnlive、高级面在 LiveArea 的 panel-list 各自套本
 *  谓词过滤 busy 行。面板计数不受 dedup 影响：计数=busyTools 总数。) */
export function busyToolHasCard(tool: LiveBusyTool, history: readonly HistoryEntry[]): boolean {
  if (tool.name === "edit") return true;
  if (tool.name === "write_file") return history.some((e) => e.kind === "edit" && e.path === tool.summary);
  return false;
}
