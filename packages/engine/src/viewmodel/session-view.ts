// engine/viewmodel/session-view —— 会话流 + 车道的投影纯函数（spec §5、P5 T5.1）。
// ViewModel = projectModel(snapshot)：无 IO、确定性、可表驱动单测。输入类型是
// web 状态树的结构切片（PetInput 先例：字段名与 protocol 的 DriverStatus/
// HistoryEntry/SessionRow/LaneStatusWire 一一对应，web 侧对象结构兼容直传），
// engine/viewmodel 对 web 包零依赖、零 import。
//
// 投影位置铁律（spec §5 定谳）：web 引用本包、在渲染进程本地对状态流跑投影；
// 线上跑的仍是增量帧，engine 侧不做投影下发。

/** 会话标题梯子的兜底字（与 web App.tsx 的既有兜底同字面）。 */
export const SESSION_TITLE_FALLBACK = "悟道Harness";

/** 标题/摘要共用的首行截断帽（16 字，Array.from 按码点数）。 */
export const TITLE_LINE_CAP = 16;

/** DriverStatus 的会话流相关切片（title/tools/edits 徽标派生的输入面）。 */
export interface SessionViewStatusSlice {
  readonly sessionId: string;
  /** 协议 sessionName（driver 的 /rename 落点；缺省=老 server）。 */
  readonly sessionName?: string | null;
  readonly busy: boolean;
  readonly live: {
    /** 在飞工具行（runningEditPaths 只看 edit/write_file 的 summary）。 */
    readonly busyTools: readonly { readonly name: string; readonly summary: string }[];
  };
}

/** 副车道状态切片（busySessionIds 的输入面；结构兼容 LaneStatusWire/LaneSnapshot）。 */
export interface SessionViewLaneSlice {
  readonly busy: boolean;
  readonly sessionId: string;
}

/** 会话列表行切片（结构兼容 protocol SessionRow）。 */
export interface SessionViewRowSlice {
  readonly id: string;
  readonly mtime: string;
  readonly firstUser: string;
  readonly name?: string;
  /** pet 车道固定行（heroLatest 永不指向它——租约互斥不可恢复）。 */
  readonly lane?: "pet";
}

/** 会话流条目切片（结构兼容 protocol HistoryEntry 的全部成员：user 行带
 *  text、tool 行带 name、其余 kind 两者皆无——投影按 kind+字段在场判读）。 */
export interface SessionViewEntry {
  readonly kind: string;
  readonly text?: string;
  readonly name?: string;
}

/** projectSessionView 的会话输入（web 状态树切片的聚合面）。 */
export interface SessionViewSession {
  /** 主车道 DriverStatus 切片；null = 未连上/无状态（标题走兜底梯）。 */
  readonly status: SessionViewStatusSlice | null;
  /** 合并视图后的会话流（wire history + localNotes 由调用方先并好）。 */
  readonly history: readonly SessionViewEntry[];
  /** 用户起的名（sessions store 的活跃行读出；主车道视图专属）。 */
  readonly activeName: string | null;
  /** 会话列表行（标题梯的第三级）；null = 列表未就位。 */
  readonly sessionRows: readonly SessionViewRowSlice[] | null;
  /** 「继续上次会话」的行源（heroLatest 从中取 mtime 最新非 pet 行）；缺省
   *  回落 sessionRows（单读面场景——App 的实况是 activeName 同一趟的
   *  heroRows 专读，P5 T5.3 接线传入）。 */
  readonly heroRows?: readonly SessionViewRowSlice[] | null;
  /** true = 看主车道（activeName 梯级只在主视图生效——车道名在侧栏行上）。 */
  readonly viewingMain: boolean;
}

/** projectSessionView 的产出：会话面一次投影出的全部只读派生。 */
export interface SessionView {
  /** 顶栏会话标题（activeName → sessionName → 行梯 → 首行 16 字 → 兜底）。 */
  readonly title: string;
  /** 本会话用过的去重工具名数（运行徽标的 tools 数）。 */
  readonly toolsUsed: number;
  /** 在飞 edit/write_file 的目标路径集（EditCard 行的转圈判据）。 */
  readonly runningEditPaths: ReadonlySet<string>;
  /** 侧栏「运行中」徽标集（主车道 busy 会话 + 每 busy 副车道的会话）；
   *  undefined = 老 server（无 lanes 帧）——面隐藏，字节不变。 */
  readonly busySessionIds: ReadonlySet<string> | undefined;
  /** 「继续上次会话」的目标：mtime 最新的非 pet 行；null = 无可继续会话。 */
  readonly heroLatest: SessionViewRowSlice | null;
}

/** 会话列表行的标题梯（web SessionSidebar.sessionTitle 的同规则投影）：
 * pet 行固定名 → 用户命名 → 首行 16 字 → id 前 8。 */
export function sessionRowTitleOf(r: SessionViewRowSlice): string {
  if (r.lane === "pet") return "小精灵";
  const name = (r.name ?? "").trim();
  if (name !== "") return name;
  const line = r.firstUser.trim();
  if (line !== "") {
    const chars = Array.from(line);
    return chars.length > TITLE_LINE_CAP ? `${chars.slice(0, TITLE_LINE_CAP).join("")}…` : line;
  }
  return r.id.slice(0, 8);
}

/** 会话流第一条用户消息的首行（trim；空串 = 无）。纯。 */
function firstUserLineOf(history: readonly SessionViewEntry[]): string {
  for (const e of history) {
    if (e.kind !== "user") continue;
    const text = e.text ?? "";
    const nl = text.indexOf("\n");
    const line = (nl === -1 ? text : text.slice(0, nl)).trim();
    if (line !== "") return line;
  }
  return "";
}

/** 会话流 + 车道的投影器（spec §5 契约第一器）。表驱动钉于
 *  tests/viewmodel.test.ts；输入是快照切片，产出只读——每次调用新对象。 */
export function projectSessionView(
  session: SessionViewSession,
  lanes?: Readonly<Record<string, SessionViewLaneSlice>> | null,
): SessionView {
  const { status, history, activeName, sessionRows, viewingMain } = session;
  const heroRows = session.heroRows !== undefined ? session.heroRows : sessionRows;

  // 标题梯（与 web App.tsx 既有梯级逐字对齐）：
  // ① 用户起的名（仅主视图）② 协议 sessionName ③ 列表行梯
  // ④ 会话流首行 16 字 ⑤ 兜底字。
  let title = SESSION_TITLE_FALLBACK;
  if (viewingMain && activeName !== null) title = activeName;
  else {
    const named = (status?.sessionName ?? "").trim();
    if (named !== "") title = named;
    else {
      const active = sessionRows?.find((r) => r.id === status?.sessionId);
      if (active !== undefined) title = sessionRowTitleOf(active);
      else {
        const line = firstUserLineOf(history);
        if (line !== "") {
          const chars = Array.from(line);
          title = chars.length > TITLE_LINE_CAP ? `${chars.slice(0, TITLE_LINE_CAP).join("")}…` : line;
        }
      }
    }
  }

  // 运行徽标：去重工具名数（重复的 read_file 仍是一件工具）。
  const toolNames = new Set<string>();
  for (const e of history) if (e.kind === "tool" && e.name !== undefined) toolNames.add(e.name);
  const toolsUsed = toolNames.size;

  // 在飞编辑路径集：busyTools 里 edit/write_file 行的 summary（目标路径）。
  const runningEditPaths = new Set<string>();
  for (const t of status?.live.busyTools ?? []) {
    if (t.name === "edit" || t.name === "write_file") runningEditPaths.add(t.summary);
  }

  // 侧栏运行徽标集：undefined = 老 server（lanes 快照缺位）。
  let busySessionIds: ReadonlySet<string> | undefined;
  if (lanes !== undefined && lanes !== null) {
    const busy = new Set<string>();
    if (status !== null && status.busy && status.sessionId !== "") busy.add(status.sessionId);
    for (const l of Object.values(lanes)) if (l.busy && l.sessionId !== "") busy.add(l.sessionId);
    busySessionIds = busy;
  }

  // 「继续上次会话」：mtime 最新非 pet 行（服务端序已按 mtime，防御性重排）。
  let heroLatest: SessionViewRowSlice | null = null;
  if (heroRows !== null && heroRows !== undefined) {
    const rows = [...heroRows].filter((r) => r.lane !== "pet");
    rows.sort((a, b) => (a.mtime < b.mtime ? 1 : a.mtime > b.mtime ? -1 : 0));
    heroLatest = rows[0] ?? null;
  }

  return { title, toolsUsed, runningEditPaths, busySessionIds, heroLatest };
}
