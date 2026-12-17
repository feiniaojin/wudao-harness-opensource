// P5 T5.3 续（F2）外提：连接早退卡（App.tsx 瘦身弧，纯搬家：JSX 原样迁出，
// 行为零变；props 线程化 state/lastClose 两读）。statecover A4 — the
// pre-app connection screen, redesigned to the token language (the old
// bare-text .connect strip was the app's most visible never-designed face):
// a centered surface card with the 悟 logo, one of three honest states, and
// the mono detail line (state token + close code) kept reachable.
// Presentation only: the F5 theme/reconnect interplay is untouched (the
// settingsStatus effect in App requires "connected"; the theme button lives
// in the topbar this branch never renders).
//
// 146 走查弧 B（错误终态面三件，docs/research/146-visual-walkthrough-1.md）：
//   ① 孤字换行根治——auth-failed 的长单句拆「原因/办法」两段（.connect-copy
//      纵列 + text-wrap:balance），不再「…完成认」+「证」独占一行；
//   ② 错误态给出路——主钮「重新连接」（App 接既有重连缝 client.reconnect()，
//      gave-up 横幅同款）+ 次级「复制诊断」（copyToClipboard 收诊断串，
//      瞬态「已复制」回落）；
//   ③ 页脚调试串收进 <details> 可折叠详情——默认只显级别一词（连接失败/
//      连接中），`wudao ui · state · close N` 收进展开位（内部状态不再直出）；
//   吉祥物降权——错误卡（auth-failed/closed）加 .err-face：精灵帧纯 CSS
//      降饱和+缩小（不动资产文件），红绿撞色缓解的主手段（走查问题 3/5）。
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon.js";
import { IconChevronDown } from "./icons.js";
import { copyToClipboard } from "./ContextMenu.js";
import type { UiSnapshot } from "../protocol.js";

/** The pre-app connection screen（state ∈ auth-failed | closed | connecting…）。 */
export function ConnectScreen(props: {
  readonly state: Exclude<UiSnapshot["connection"], "connected" | "reconnecting" | "gave-up">;
  readonly lastClose: { readonly code: number } | null;
  /** 146 弧 B — 主钮「重新连接」的既有重连缝（App 线程化 client.reconnect()，
   *  gave-up 横幅的重连钮同一条路）。 */
  readonly onReconnect: () => void;
}): React.JSX.Element {
  const { state, lastClose, onReconnect } = props;
  // 146 弧 B：复制诊断的瞬态回执（「已复制」2s 回落；unmount 清理计时器）。
  const [diagCopied, setDiagCopied] = useState(false);
  const diagTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (diagTimer.current !== null) clearTimeout(diagTimer.current);
  }, []);
  const diagLine = `wudao ui · ${state}${lastClose !== null ? ` · close ${lastClose.code}` : ""}`;
  const copyDiag = (): void => {
    void copyToClipboard(`${diagLine}\n${window.location.href}`).then((ok) => {
      if (!ok) return;
      setDiagCopied(true);
      if (diagTimer.current !== null) clearTimeout(diagTimer.current);
      diagTimer.current = setTimeout(() => setDiagCopied(false), 2000);
    });
  };
  const failed = state === "auth-failed" || state === "closed";
  return (
    <div className="app">
      <div className="connect-shell">
        <div className={`connect-card${failed ? " err-face" : ""}`} role={state === "auth-failed" ? "alert" : "status"}>
          <div className="logo" aria-hidden={true} />
          {state === "auth-failed" ? (
            <>
              <div className="connect-title">认证失败</div>
              {/* 146 弧 B：原因/办法两段拆（.connect-msg.err=原因，普通段=办法）。
                  旧单句「…—— 请重新打开…完成认证」在卡宽下孤字换行。 */}
              <div className="connect-copy">
                <p className="connect-msg err">Token 无效或已过期。</p>
                <p className="connect-msg">请重新打开启动时打印的连接地址，完成认证。</p>
              </div>
              {/* 146 弧 B：错误态出路——主钮走既有重连缝，次级复制诊断串
                  （含当前地址，报障时一键带上）。 */}
              <div className="connect-actions">
                <button type="button" className="wudao action" onClick={onReconnect}>
                  重新连接
                </button>
                <button type="button" className="connect-diag" aria-live="polite" onClick={copyDiag}>
                  {diagCopied ? "已复制" : "复制诊断"}
                </button>
              </div>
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
          {/* 146 弧 B：页脚调试串收进可折叠详情——默认只显级别一词（连接失败/
              连接中），`wudao ui · state · close N` 的内部状态串进展开位，
              不再直出在错误面页脚（走查问题 2 的「调试泄漏」半）。 */}
          <details className="connect-meta">
            <summary>
              {failed ? "连接失败" : "连接中"}
              {/* 用户裁定 12-18 全局禁文本三角字形：自绘 ▸/▾ ::after 退役 →
                  下 chevron 图标（展开态 CSS 翻转——方向语义随行保真）。 */}
              <span className="caret" aria-hidden={true}><IconChevronDown size={11} /></span>
            </summary>
            <div className="connect-meta-diag">{diagLine}</div>
          </details>
        </div>
      </div>
    </div>
  );
}
