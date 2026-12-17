// 145 下弧③（App 三壳拆分，纯搬家）：Buddy 面壳自 App.tsx 外提——App 的
// uiMode 三岔 buddy 位原样迁出（260px 会话列表 + 1fr 对话的双栏 grid、折叠
// 纽、开搜索的 busy 门），行为零变。Props 走「hook 结果整传 + 组件内解构」：
// sessionPanels 整对象 + 独标量缝——chatColumn 经 children 位线程化（与
// AdvancedShell 同律，JSX 逐字节同形；145 M5/蓝图 P3-5）。
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { UiClient } from "../protocol.js";
import type { LaneView } from "../use-lane-view.js";
import type { useSessionPanels } from "../use-session-panels.js";
import type { useAwaitingSessions } from "../use-awaiting-sessions.js";
import type { NotifyFn } from "../notice-variant.js";
import { SessionSidebar } from "./SessionSidebar.js";
import { BUDDY_SIDE_W } from "./app-consts.js";
import { IconChevronRight, IconChevronLeft } from "./icons.js";

/** The Buddy 面壳 — the two-panel 会话列表+对话 shell（自 App.tsx 外提，行为零变）。 */
export function BuddyShell(props: {
  readonly client: UiClient;
  readonly view: LaneView;
  readonly busy: boolean;
  readonly notify: NotifyFn;
  readonly sessionPanels: ReturnType<typeof useSessionPanels>;
  readonly awaiting: ReturnType<typeof useAwaitingSessions>;
  readonly busySessionIds: ReadonlySet<string> | undefined;
  readonly buddyCollapsed: boolean;
  readonly setBuddyCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly chatColumn: ReactNode;
}): React.JSX.Element {
  const { client, view, busy, notify, sessionPanels, awaiting, busySessionIds, buddyCollapsed, setBuddyCollapsed, chatColumn } = props;
  const { setSessionPickerOpen, sessionsEpoch, onRenameSession, onPickSession, onNewChat, onFollowUp } = sessionPanels;

  // M78-buddy §1 (spec §1): the Buddy 模式 two-panel grid — 260px
  // session sidebar / 1fr conversation, no IDE panels. The collapse
  // toggle rides the grid like the IDE's (left chevron collapses to 0px,
  // right chevron brings it back — 用户裁定 12-18 全局禁文本三角字形;
  // <700px starts collapsed). The right cell is the SAME
  // chat column the advanced shell renders (chatColumn above); the
  // StatusBar below stays (buddy keeps it — spec §3, unlike simple).
  return (
    <div
      className="buddy"
      style={{ "--buddy-w": buddyCollapsed ? "0px" : `${BUDDY_SIDE_W}px` } as React.CSSProperties}
    >
      <div className="buddy-cell buddy-left">
        {buddyCollapsed ? null : (
          <SessionSidebar
            client={client}
            activeSessionId={view.sessionId}
            onResume={onPickSession}
            onNewChat={onNewChat}
            /* M85 §3：onOpenSettings 随 sb-f 底部行一并退役——右上已有
               配置入口（用户令：这行不需要）。 */
            /* T8 墨线 §3: the search row rides the topbar 📋 button's EXACT
               lane (data flow frozen). 弧 C：车道化 server 上开列表不再被
               busy 拦（拣选取走车道路由）；老 server 字节不变。 */
            onOpenSearch={() => {
              if (busy && !view.capable) {
                notify("运行中无法 切换会话（任务进行中）", "warn", { transient: true });
                return;
              }
              setSessionPickerOpen(true);
            }}
            /* ω99-150: 行内重命名两参 — the ✎ 的 /rename 车道 + 重取 bump。 */
            onRenameSession={onRenameSession}
            sessionsEpoch={sessionsEpoch}
            /* ω99-251: 等待授权会话 id 集（recoveryStatus 轮询派生）——行挂
               「等你授权」徽标，点击=既有 resume 通路。 */
            awaitingIds={awaiting.set}
            /* 弧 C — 「运行中」徽标集（主车道 busy 会话 + busy 副车道的会
               话）；undefined=老 server → 面隐藏，字节不变。 */
            busySessionIds={busySessionIds}
            /* 小精灵会话弧 — 行内「追问」：fork 该会话进副本继续问（原会话
               不动），与行点击的「恢复」并存。 */
            onFollowUp={onFollowUp}
            /* ω99-147: the five model props are gone with the footer's
               ModelSelector — 模型切换归输入框下的 chips（双入口去重）. */
          />
        )}
      </div>
      <div className="buddy-cell buddy-main">{chatColumn}</div>
      <button
        type="button"
        className="ide-toggle buddy-toggle"
        aria-label={buddyCollapsed ? "展开会话列表" : "折叠会话列表"}
        title={buddyCollapsed ? "展开会话列表" : "折叠会话列表"}
        onClick={() => setBuddyCollapsed((v) => !v)}
      >
        {buddyCollapsed ? <IconChevronRight size={11} /> : <IconChevronLeft size={11} />}
      </button>
    </div>
  );
}
