// AppBanners — 144 P4 §1 外提（App.tsx 瘦身弧，纯搬家：行为零变）：App 壳的
// 三条横幅——只读浏览模式（无 Key）、断线重连中的次级条、重连放弃的琥珀带。
// DOM/文案/role 逐字节随迁（receipts 不动）；props 线程化，App 渲染树在
// TopBar 之后挂 <AppBanners/>。
import { MAX_RECONNECT_ATTEMPTS } from "../protocol.js";
import { matrixReady } from "../wizard.js";
import type { SettingsStatus, UiClient } from "../protocol.js";
// 2026-12-16 用户实报闪烁修（同律加固）：reconnecting 次级条与输入框下的
// 离线横幅同吃一个迟滞门——瞬断不亮，持续断线 ≥1.5s 才亮；gave-up 是终态
// （不自翻回）保持即时。连接态裸真不动。
import { useOfflineNotice } from "../use-offline-notice.js";

/** 148 走查弧 F（九件之 6）——close code 的人话映射（纯函数）。已知码给
 *  中文语因（全角括注，P1 标点规范同源）；未知码保留 `close N` 机器形
 *  透传（不编造语义——boot-digest 的未知族透传同律）。null（尚无关闭
 *  帧）→ 空串（旧形同位）。 */
const CLOSE_CODE_REASONS: Readonly<Record<number, string>> = {
  0: "正常关闭",
  1000: "正常关闭",
  1001: "服务端关闭",
  1005: "连接异常断开",
  1006: "连接异常断开",
  1011: "服务器内部错误",
  4401: "认证失效",
};
export function closeCodeText(lastClose: { readonly code: number } | null): string {
  if (lastClose === null) return "";
  const reason = CLOSE_CODE_REASONS[lastClose.code];
  return reason !== undefined ? `（${reason}）` : `(close ${lastClose.code})`;
}

export function AppBanners(props: {
  /** "checking" until the first settingsStatus reply resolves the gate. */
  readonly wizardGate: "checking" | "show" | "done";
  readonly gateStatus: SettingsStatus | null;
  readonly setWizardGate: (v: "show") => void;
  /** The live connection slice (snap.connection / snap.lastClose / snap.reconnectAttempt). */
  readonly connection: string;
  readonly lastClose: { readonly code: number } | null;
  readonly reconnectAttempt: number;
  readonly client: UiClient;
}): React.JSX.Element | null {
  const { wizardGate, gateStatus, setWizardGate, connection, lastClose, reconnectAttempt, client } = props;
  // 迟滞门只管「亮不亮」：闪断期（<1.5s）不亮；计数/文案仍随裸状态渲染。
  const reconnectingShown = useOfflineNotice(connection === "reconnecting");
  return (
    <>
      {/* M63 §C: the browse-only banner — the wizard was skipped (or its key
       *  removed) while the matrix stays not-ready. 去配置 re-opens the
       *  wizard manually (the version gate does not apply to a user click). */}
      {wizardGate !== "show" && gateStatus !== null && !matrixReady(gateStatus.providers) ? (
        <div className="no-key-banner" role="status">
          {"未配置任何模型 Key —— 当前为只读浏览模式"}
          <button type="button" className="wudao action" onClick={() => setWizardGate("show")}>
            去配置
          </button>
        </div>
      ) : null}
      {reconnectingShown ? (
        <div className="banner quiet" role="status">
          {/* ui-review-r4 P1: the reconnect banner joins the gave-up banner's
              Chinese (the two banners are one flow — an English/Chinese pair
              read as two different systems). 148 走查弧 F（九件之 6）：close
              code 泄漏收口——`(close 0)` 对用户是零信息机器语，走映射表
              （4401=认证失效 / 1006=连接异常断开 / 0·1000=正常关闭 …）；
              未知码原样透传（诚实优先，不编造语义）。同条加「立即重试」
              动作钮（gave-up 带的重连钮同一条 client.reconnect() 缝——
              自动梯子照跑，用户不必等当前退避）。 */}
          {`连接断开${closeCodeText(lastClose)} — 正在重连${
            reconnectAttempt > 1 ? `（第 ${reconnectAttempt}/${MAX_RECONNECT_ATTEMPTS} 次）` : ""
          }… 重连后自动回放历史`}
          <button type="button" className="wudao action" onClick={() => client.reconnect()}>
            立即重试
          </button>
        </div>
      ) : null}
      {connection === "gave-up" ? (
        <div className="banner" role="alert">
          {/* ω99-232: #1 — gave-up 终态的形态诚实处方（超越点，09-09 真报障
              收口）：旧文案教「重启 `wudao ui`」——CLI 命令，桌面形态（主发行
              道）用户没有它；行业桌面连接横幅只给形态内可行动出路。新句 =
              (a) 点名重连已尽力（次数与 MAX_RECONNECT_ATTEMPTS 同源插值，不
              硬编码）；(b) 双形态出路——桌面窗口重启应用 / 浏览器标签从桌面
              应用重开会话，并点名「旧页面的地址可能已失效」（死端口事实：
              刷新在死 URL 上永远无效，正是报障根因句）；(c) 手动重连按钮
              保留（CLI 用户重启服务后点它即回，client.reconnect() 复位梯子
              行为零动）。不自动检测形态（一条文案双形态并列，§五诚实边界）。 */}
          {`连接已断开 — 已连续重连 ${MAX_RECONNECT_ATTEMPTS} 次未成功。在 wudao 桌面应用窗口里遇到时，重启应用即可；在浏览器标签里，请从 wudao 桌面应用重新打开会话（这个旧页面的地址可能已失效）。`}
          <button type="button" className="wudao action" onClick={() => client.reconnect()}>
            重连
          </button>
        </div>
      ) : null}
    </>
  );
}
