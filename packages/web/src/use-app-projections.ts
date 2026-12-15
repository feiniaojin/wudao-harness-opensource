// 145 下弧③（App 三壳拆分，纯搬家）：App 的三投影 memo 族自 App.tsx 外提
// ——history 合并（localNotes 按光标交错）/composerVM（projectComposerView）
// /sessionVM（projectSessionView 五派生 + heroLatestRef 回填）/runningEditPaths
//（identity-ref 纪律）。纯 memo 无效应，钩子位随原声明序；行为与注释零变。
import { useMemo, useRef } from "react";
import type { DriverStatus, LaneSnapshot, SessionRow } from "./protocol.js";
import { projectComposerView, projectSessionView } from "@wudao-org/engine/viewmodel";
import type { ComposerView } from "@wudao-org/engine/viewmodel";
import type { LaneView } from "./use-lane-view.js";
import type { LocalNote } from "./components/app-consts.js";
import { mergeLocalNotes } from "./components/app-consts.js";

export interface AppProjectionsInput {
  readonly view: LaneView;
  readonly localNotes: readonly LocalNote[];
  readonly status: DriverStatus | null;
  /** App 先解好的视图车道模型块（0.5.11 的「车道 ?? 主车道」回落）。 */
  readonly viewModel: DriverStatus["model"] | undefined;
  readonly activeName: string | null;
  readonly sessionRows: readonly SessionRow[] | null;
  readonly heroRows: readonly SessionRow[] | null;
  readonly viewingMain: boolean;
  readonly lanes: Readonly<Record<string, LaneSnapshot>> | undefined;
  /** use-session-panels 的 latest-ref 缝（sessionVM 声明序在 hook 后的引用
   *  环，dropTabRef idiom——App 创建、本钩子回填现值）。 */
  readonly heroLatestRef: { current: { readonly id: string } | null };
}

/** App 的三投影面（自 App.tsx 外提，行为零变）。 */
export function useAppProjections(input: AppProjectionsInput) {
  const { view, localNotes, status, viewModel, activeName, sessionRows, heroRows, viewingMain, lanes, heroLatestRef } = input;

  // M72 §3: the history merge is memoized so streaming status frames (which
  // change neither snap.history nor localNotes) keep ONE identity down both
  // shells — HistoryList's grouping transform and its memoized rows bail
  // instead of rebuilding per delta. 0.3.4 反馈（切模式通知钉底）: localNotes
  // interleave at their cursor instead of concatenating at the end — a notice
  // renders where it happened, like a message.
  // ω99-276（续，标记见上）③ — 合并时刻先按视图代滤一遍：reset 帧与代清效
  // 应之间恰有一帧渲染（effect 在 commit 后才跑），不过滤的话旧代回执会在新
  // 会话转录尾部闪现一帧。状态修剪归下方 epoch 效应，这里保证「永远不渲染」。
  const history = useMemo(
    () => mergeLocalNotes(view.history, localNotes.filter((n) => n.epoch === view.historyEpoch)),
    [view.history, localNotes, view.historyEpoch],
  );

  // P5 T5.3 续（F2）接线：输入框 chips（权限档显示词/循环下一档 + 模型块三
  // 面）收敛进 engine/viewmodel 的 projectComposerView（客户端本地投影——
  // spec §5 定谳；档位词汇与 protocol-core 的 modeLabel/cycleMode 是 twin
  // 纪律的逐字对齐，此处换投影器调用面，行为零变）。model 入参=App 先解好
  // 的视图车道模型块（0.5.11 的「车道 ?? 主车道」回落——投影器缺省回落
  // status.model 是主车道视图的常态路径，双保险同值）。
  const composerVM: ComposerView = useMemo(
    () => projectComposerView(status ?? {}, viewModel),
    [status, viewModel],
  );

  // P5 T5.3 接线：会话面五派生（标题梯/tools 徽标/在飞编辑集/车道 busy 集/
  // heroLatest）收敛进 engine/viewmodel 的 projectSessionView（客户端本地投
  // 影——spec §5 定谳）。runningEditPaths 保 identity-ref 纪律：busyTools 是
  // 每帧新数组，Set 身份逐帧换会击穿 memoized 行——内容等值时保上一身份
  //（forkBadgeKeys 的 prop-for-memoized-list 同款 idiom）。
  const sessionVM = useMemo(
    () => projectSessionView({ status, history, activeName, sessionRows, heroRows, viewingMain }, lanes),
    [status, history, activeName, sessionRows, heroRows, viewingMain, lanes],
  );
  // latest-ref 缝的回填（use-session-panels 的 onResumeLatest 经此读现值——
  // sessionVM 声明序在 hook 后的引用环，dropTabRef idiom，行为零变）。
  heroLatestRef.current = sessionVM.heroLatest;
  const runningEditPathsRef = useRef<ReadonlySet<string> | null>(null);
  const runningEditPaths: ReadonlySet<string> = useMemo(() => {
    const paths = sessionVM.runningEditPaths;
    const prev = runningEditPathsRef.current;
    if (prev !== null && prev.size === paths.size && [...paths].every((p) => prev.has(p))) return prev;
    runningEditPathsRef.current = paths;
    return paths;
  }, [sessionVM.runningEditPaths]);

  return { history, composerVM, sessionVM, heroLatest: sessionVM.heroLatest, runningEditPaths };
}
