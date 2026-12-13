// P5 T5.3 续（F2）外提：连接早退卡（App.tsx 瘦身弧，纯搬家：JSX 原样迁出，
// 行为零变；props 线程化 state/lastClose 两读）。statecover A4 — the
// pre-app connection screen, redesigned to the token language (the old
// bare-text .connect strip was the app's most visible never-designed face):
// a centered surface card with the 悟 logo, one of three honest states, and
// the mono detail line (state token + close code) kept reachable.
// Presentation only: the F5 theme/reconnect interplay is untouched (the
// settingsStatus effect in App requires "connected"; the theme button lives
// in the topbar this branch never renders).
import { Icon } from "./Icon.js";
import type { UiSnapshot } from "../protocol.js";

/** The pre-app connection screen（state ∈ auth-failed | closed | connecting…）. */
export function ConnectScreen(props: {
  readonly state: Exclude<UiSnapshot["connection"], "connected" | "reconnecting" | "gave-up">;
  readonly lastClose: { readonly code: number } | null;
}): React.JSX.Element {
  const { state, lastClose } = props;
  return (
    <div className="app">
      <div className="connect-shell">
        <div className="connect-card" role={state === "auth-failed" ? "alert" : "status"}>
          <div className="logo" aria-hidden={true} />
          {state === "auth-failed" ? (
            <>
              <div className="connect-title">认证失败</div>
              <div className="connect-msg err">Token 无效或已过期 —— 请重新打开启动时打印的 URL 完成认证</div>
            </>
          ) : state === "closed" ? (
            <>
              <div className="connect-title">连接已断开</div>
              {/* ω99-232: #2 — closed 卡出路句（同 #1 的死端口事实）：刷新
                  是本状态唯一的自救，但旧地址若已失效，刷新只在死 URL 上
                  循环——补一行从桌面应用重开会话的出路。标题与「刷新页面
                  重连」按钮保留（state-cover 钉）。 */}
              <div className="connect-msg">若刷新后仍连不上，请从 wudao 桌面应用重新打开会话（旧地址可能已失效）。</div>
              <button type="button" className="wudao action" onClick={() => window.location.reload()}>
                刷新页面重连
              </button>
            </>
          ) : (
            <>
              <div className="connect-row">
                <Icon name="sparkle" size={16} className="breathe" />
                <span className="connect-title">正在连接 wudao 服务…</span>
              </div>
              {/* ω99-232: #3 — connecting 卡 msg 去实现术语（user-facing
                  copy = benefits 规矩）：「sidecar」是 harness 内部词，
                  用户行动位在应用形态里——长停即重开应用（双形态弧 #1/#2
                  的同族句）。 */}
              <div className="connect-msg">若长时间停留在此，请重新打开 wudao 桌面应用。</div>
            </>
          )}
          <div className="connect-meta">{`wudao ui · ${state}${lastClose !== null ? ` · close ${lastClose.code}` : ""}`}</div>
        </div>
      </div>
    </div>
  );
}
