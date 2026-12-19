// AgentRootCard — workspace-ux B3 → P0-3 用户裁定 12-18（工作区=会话配置）：
// chip 纯上下文切换（contextRootSet movedSessionRoot=false）后武装的**会话跟
// 随**确认卡——the permission-ask slot's position and form (the .approval
// card's structure, accent-tinted instead of amber: an informational confirm,
// not a permission risk). NOT history-embedded buttons: the append-only
// history only ever receives the outcome texts (the switch's notice is the
// DRIVER's — the web adds none; 保持现状's is the parent's notify).
//
// 卡的「切换」答 = agentRootSwitch——**显式改绑**通道（append agent_root +
// 移活根，138 原语义保留）：用户「可任意切换会话的工作空间」的入口；纯上
// 下文已先行落定（文件面板/列表/新会话默认根），这卡只裁会话自己的根。
//
// States: armed (the two-root copy + the two answers) and queued (a busy
// 切换 parked server-side until the run's settle seam — buttons hidden: there
// is no un-park op, so the decision is locked; the busy→idle settle refresh
// via agentRootStatus dismisses the card once the roots align). The 切换
// button is ALWAYS clickable — run-busy is the op's business (idle applies
// now, busy queues), never a disabled state.

/** The card's display name for a root — the last non-empty path segment
 *  (the root itself stands in when the path has none). */
export function rootBasename(path: string): string {
  return path.split("/").filter((p) => p !== "").slice(-1)[0] ?? path;
}

export function AgentRootCard({ panelRoot, agentRoot, queued, onSwitch, onKeep }: {
  /** The picked root (the file panel's new view root = the switch target). */
  readonly panelRoot: string;
  /** The agent's root at arm time — the "still at" half of the copy ("" =
   *  unknown: the card says 原目录 instead of guessing). */
  readonly agentRoot: string;
  /** A busy 切换 parked until the run's settle seam. */
  readonly queued: boolean;
  /** 切换会话工作区（会话跟随）— fire agentRootSwitch(panelRoot)（显式改绑：
   *  append agent_root + 移活根）。 */
  readonly onSwitch: () => void;
  /** 保持现状 — dismiss with the web notice. */
  readonly onKeep: () => void;
}): React.JSX.Element {
  const panelName = rootBasename(panelRoot);
  const agentName = agentRoot !== "" ? rootBasename(agentRoot) : null;
  return (
    <div className="approval agent-root" role="alertdialog" aria-label="会话工作区确认">
      <div className="strip">{queued ? "已排队 — 将在当前任务结束后切换" : "工作区上下文已切换 · 会话工作区待确认"}</div>
      <div className="why">
        {queued
          ? `当前任务保持原工作目录；任务结束后会话工作区将切换 → ${panelName} (${panelRoot})`
          : `工作区上下文已切到 ${panelName}（列表与新会话已跟随）。当前会话的工作区仍为 ${agentName ?? "原目录"}——工具继续在其中运行。`}
      </div>
      {!queued ? (
        <div className="btns">
          <button type="button" className="deny" onClick={onKeep}>
            会话留在原工作区
          </button>
          <button type="button" className="allow" onClick={onSwitch}>
            会话跟随切换
          </button>
        </div>
      ) : null}
    </div>
  );
}
