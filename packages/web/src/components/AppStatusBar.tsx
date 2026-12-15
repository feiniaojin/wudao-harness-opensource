// 145 下弧③（App 三壳拆分，纯搬家）：状态行面自 App.tsx 外提——
// TOPBAR_CHROME.statusBar 条件入面（144 P4 §2 的面矩阵第三处）与 StatusBar
// 的 props 线程化（ω99-224 buddy 变体的工作区信任锚）原样迁出，行为零变、
// DOM 逐字节同形（与 AppBanners/AppModals 同族的外提渲染面先例）。
import type { DriverStatus, UiClient } from "../protocol.js";
import { StatusBar } from "./StatusBar.js";
import { TOPBAR_CHROME } from "./TopBar.js";
import { pathName } from "./app-consts.js";
import type { AppUiMode } from "./SimpleShell.js";

/** The statusline face — advanced/buddy 面的底栏（自 App.tsx 外提，行为零变）。 */
export function AppStatusBar(props: {
  readonly client: UiClient;
  readonly status: DriverStatus | null;
  readonly connected: boolean;
  readonly uiMode: AppUiMode;
  /** ω99-156 的命名会话头（会话管理族的 activeName）。 */
  readonly sessionName: string | null;
  /** AGENT 根的 B3 镜像（工作区信任锚的 basename/全路径双读）。 */
  readonly agentRoot: string;
}): React.JSX.Element | null {
  const { client, status, connected, uiMode, sessionName, agentRoot } = props;
  // M65-space §2: the statusline is ADVANCED-only — the simple shell's
  // window ends at the composer wrap (12px bottom inset); the driver
  // state it carried stays reachable through the composer's context
  // ring. M78-buddy §3: the Buddy shell KEEPS it (spec §3 — the
  // two-panel layout is a power surface, not the novice projection).
  // 144 P4 §2：条件入面矩阵（TOPBAR_CHROME.statusBar——审计 144
  // §1.4-2 点名的第三处手工条件）。
  if (!TOPBAR_CHROME[uiMode].statusBar) return null;
  return (
    <StatusBar
      status={status}
      ctxInfo={() => client.ctxInfo()}
      stale={!connected}
      sessionName={sessionName ?? undefined} /* ω99-156: the named-session head */
      /* ω99-224: #2 — the buddy variant's props: the view-state flag +
         the workspace trust anchor. workspaceName/Path read the AGENT
         root's B3 mirror (never the file panel's view root — a pick can
         move the panel independently of where the agent works); the
         basename is the glance, the full path is the hover. Advanced
         (buddy=false) renders byte-identically — the props ride unused. */
      buddy={uiMode === "buddy"}
      workspaceName={agentRoot !== "" ? pathName(agentRoot) : undefined}
      workspacePath={agentRoot !== "" ? agentRoot : undefined}
    />
  );
}
