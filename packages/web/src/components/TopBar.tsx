// P5 T5.3 续（F2）外提：顶栏（App.tsx 瘦身弧，纯搬家：T9 墨线的 34px
// topbar——会话名/运行徽章/新对话与会话钮/改动·电脑·定时三 chip/审查专注/
// 主题·监控·设置钮 + 窗口拖拽面——JSX 原样迁出，行为零变；props 线程化，
// App 渲染树首位挂 <TopBar/>）。
import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { DriverStatus } from "../protocol.js";
import type { LaneView } from "../use-lane-view.js";
import { tauriStartDrag, tauriToggleMaximize } from "../tauri-invoke.js";
import { IconSessions, IconChart, IconSettings, IconTheme, IconPlus, IconPanelLeft } from "./icons.js";
import type { aggregateSessionChanges } from "./ChangesPanel.js";
import type { aggregateComputerActions } from "./ComputerActionsPanel.js";
import type { NotifyFn } from "../notice-variant.js";

/** 144 P4 §2 — 面矩阵：每面顶栏 chrome 的声明式配置（单一事实源）。
 *  此前「按面手工增减」的三处条件（run 徽章 / 新对话·📋 钮 / 审查专注）
 *  + App 的状态栏分支，收敛进一张机器可读表——TopBar 的渲染门与 App 的
 *  StatusBar 分支都消费它，测试断言三面 chrome 集（加钮=改表，不再人脑
 *  过三面；审计 144 §1.4-2）。全按钮族（改动/电脑/定时三 chip、主题/
 *  监控/设置）不在表内：它们是全勤 chrome，无面际差异。侧栏是结构面
 *  （三壳各自的面板组成），归壳所有，不入顶栏矩阵。 */
export type UiFace = "simple" | "buddy" | "advanced";
export interface FaceChrome {
  /** 运行徽章（tools 计数遥测——新手面的窗口不带）。 */
  readonly runBadge: boolean;
  /** ＋ 新对话钮（buddy 面=侧栏所有，顶栏副本是纯重复）。 */
  readonly newChat: boolean;
  /** 📋 会话拣选器（buddy 面=侧栏即列表；简单/高级无侧栏列表）。 */
  readonly sessionPicker: boolean;
  /** 审查专注（advanced-only 的瞬态几何——键盘孪生 Ctrl+Shift+\ 同门）。 */
  readonly reviewFocus: boolean;
  /** 状态栏（简洁面的窗口终于 composer 包边；power 面保留遥测条）。 */
  readonly statusBar: boolean;
}
export const TOPBAR_CHROME: Record<UiFace, FaceChrome> = {
  simple: { runBadge: false, newChat: true, sessionPicker: true, reviewFocus: false, statusBar: false },
  buddy: { runBadge: true, newChat: false, sessionPicker: false, reviewFocus: false, statusBar: true },
  advanced: { runBadge: true, newChat: true, sessionPicker: true, reviewFocus: true, statusBar: true },
};

/** The 34px topbar（session name + run badge + entry buttons + drag surface）. */
export function TopBar(props: {
  readonly sessionTitle: string;
  readonly tbRun: ReactNode;
  readonly uiMode: "simple" | "buddy" | "advanced";
  readonly busy: boolean;
  readonly notify: NotifyFn;
  readonly view: LaneView;
  readonly setNewChatPending: Dispatch<SetStateAction<boolean>>;
  readonly changesAgg: ReturnType<typeof aggregateSessionChanges>;
  readonly setChangesOpen: Dispatch<SetStateAction<boolean>>;
  readonly computerAgg: ReturnType<typeof aggregateComputerActions>;
  readonly setComputerOpen: Dispatch<SetStateAction<boolean>>;
  readonly schedRows: readonly DriverStatus[] | readonly { readonly id: string }[] | null;
  readonly setSchedulesOpen: (v: boolean) => void;
  readonly setSessionPickerOpen: Dispatch<SetStateAction<boolean>>;
  readonly reviewFocus: boolean;
  readonly toggleReviewFocus: () => void;
  readonly onToggleTheme: () => void;
  readonly setDashboardOpen: Dispatch<SetStateAction<boolean>>;
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
}): React.JSX.Element {
  const {
    sessionTitle, tbRun, uiMode, busy, notify, view, setNewChatPending, changesAgg,
    setChangesOpen, computerAgg, setComputerOpen, schedRows, setSchedulesOpen,
    setSessionPickerOpen, reviewFocus, toggleReviewFocus, onToggleTheme,
    setDashboardOpen, setSettingsOpen,
  } = props;
  // 144 P4 §2：本面的 chrome 集（面矩阵单一事实源——渲染门不再散写
  // uiMode 条件，测试消费同一张表）。
  const chrome = TOPBAR_CHROME[uiMode];
  return (
    <>
    {/* T9 墨线: the 34px topbar — the session's name + run badge live in
        the FLEXIBLE drag surface (the desktop shell's native traffic
        lights own the strip's left end; the browser keeps the tight
        inset), the IconTheme/IconSettings buttons at the right edge; the
        window mark still rides document.title and the 简洁/高级 switch
        lives only on the settings page (偏好). M75-ux1 §1: the strip is
        the window drag region — data-tauri-drag-region on the strip AND
        the spacer (Tauri v2 checks the mousedown TARGET, and the spacer IS
        the empty space; T9's name/badge spans carry it too — they ARE the
        surface now); the buttons stay SIBLINGS without the attribute, so
        they never drag. The css -webkit-app-region pair stays as the
        non-Tauri fallback. */}
    <div
      className="topbar"
      data-tauri-drag-region=""
      onMouseDown={(e) => {
        // M76-ux fix: data-tauri-drag-region alone may not fire on macOS
        // Overlay — this JS fallback calls the Tauri API directly. Only
        // when the TARGET is the drag surface (not a button child).
        // workspace-ux C1: detail===2 (the second click of a double-click)
        // toggles maximize IN THE SAME handler, not a DOM dblclick handler
        // — the drag session the first click starts can swallow the
        // dblclick event on macOS Overlay (Tauri core.js implements zoom
        // the same way, via mousedown detail).
        const t = e.target as HTMLElement;
        if (t.closest("button") === null) {
          if (e.detail === 2) {
            void tauriToggleMaximize();
            return;
          }
          // workspace-ux A2: the old __TAURI__.window.getCurrentWindow() read was dead code (spec A) — the plugin rides tauriStartDrag now.
          void tauriStartDrag();
        }
      }}
    >
      <span className="sp" data-tauri-drag-region="">
        <span className="tb-name" data-tauri-drag-region="" title={sessionTitle}>
          {sessionTitle}
        </span>
        {/* ui-sweep A (顶栏经济, mockup-space-v3): the run badge is
            advanced-speak telemetry (distinct-tools count + ctx watermark)
            — the 简洁 shell's window carries none of it; the context ring
            already lives in its composer. Advanced/buddy (power surfaces)
            keep the badge. 144 P4 §2：条件入面矩阵（chrome.runBadge）。 */}
        {chrome.runBadge && tbRun !== null ? (
          <span className="tb-run" data-tauri-drag-region="">
            {tbRun}
          </span>
        ) : null}
      </span>
      {/* M75-ux3 §10: the + new-chat — confirm first (「清空当前对话？」),
          确认 rides performClear (C1); an icobtn sibling of the theme/settings pair so the
          drag region keeps its no-drag opt-outs. ui-review-r2 P5: the
          IconPlus glyph replaces the bare "+" text.
          ui-sweep A (顶栏经济): in the BUDDY shell these two leave the
          topbar — the session sidebar owns 新对话 and the session list
          outright, so the topbar copies were pure duplicates. The simple
          shell keeps both: it has no sidebar, so the topbar is their only
          home (必要钮); advanced is unchanged. 144 P4 §2：条件入面矩阵
          （chrome.newChat / chrome.sessionPicker）。 */}
      {chrome.newChat ? (
        <button
          type="button"
          className="icobtn new-chat"
          aria-label="新对话"
          title="新对话（清空当前会话）"
          onClick={() => {
            // r2-review MINOR: the same busy refusal as the typed /clear —
            // the confirm's performClear now really wipes the view, so a
            // mid-run click must not sail through ungated.
            if (busy) {
              notify("运行中无法清空对话（任务进行中）", "warn", { transient: true }); /* 144 P1：slash 术语出清 */
              return;
            }
            setNewChatPending(true);
          }}
        >
          <IconPlus />
        </button>
      ) : null}
      {/* ω99-216: the 「改动 N 文件」chip — the changes panel's entry, in
          the 📋 neighborhood. Renders ONLY when the session's receipts
          carry changes (N>0): a zero-changes history (or a pre-ω99-216
          server's receipts without the field) renders no chip at all —
          the topbar is byte-identical for them. All-mode: 改动可见性 is
          session content, not advanced-speak telemetry (the run badge's
          ui-sweep A cut does not apply). */}
      {changesAgg.fileCount > 0 ? (
        <button
          type="button"
          className="tb-changes"
          aria-label="查看会话改动"
          title="本会话改了哪些文件"
          onClick={() => setChangesOpen(true)}
        >
          {`改动 ${changesAgg.fileCount} 文件`}
        </button>
      ) : null}
      {/* (ω99-219 #3 续) the 「电脑操作 N 步」chip — the computer-actions
          panel's entry, the 改动 chip's 邻居 (mechanically the 216 chip:
          same .tb-changes styling + .tb-computer identity class for tests).
          Renders ONLY when computer-tool entries exist (N>0): 读写会话零
          chip、顶栏字节不变。All-mode（同 216）：托付出去的操作可见性是
          会话内容，不是 advanced 遥测。数据跨重启持久（消息面 tool 条目
          resume 重建）。 */}
      {computerAgg.totalSteps > 0 ? (
        <button
          type="button"
          className="tb-changes tb-computer"
          aria-label="查看电脑操作"
          title="本会话在电脑上做了什么"
          onClick={() => setComputerOpen(true)}
        >
          {`电脑操作 ${computerAgg.totalSteps} 步`}
        </button>
      ) : null}
      {/* ω99-317: the 「定时 N」chip — the schedules panel's entry, the 改
          动/电脑 chips' 邻居（mechanically the same family: .tb-changes 视觉
          + .tb-sched 身份类）。Renders ONLY when durable schedules exist
          (N>0)：零任务/读败/旧 server → 零 chip，顶栏字节不变。All-mode
          （同 216）：定时任务的健康可见性不是 advanced 遥测——「到点自己
          醒」的信任就建立在随时能看见它在干嘛上。 */}
      {schedRows !== null && schedRows.length > 0 ? (
        <button
          type="button"
          className="tb-changes tb-sched"
          aria-label="查看定时任务"
          title="定时任务与提醒"
          onClick={() => setSchedulesOpen(true)}
        >
          {`定时 ${schedRows.length}`}
        </button>
      ) : null}
      {/* M76-ux2 §3: the 📋 session picker — the /resume command's
          visualized entry, between the + new-chat and the theme/settings pair; the
          same busy guard as the typed /resume (a mid-run switch would
          branch a live turn). */}
      {chrome.sessionPicker ? (
        <button
          type="button"
          className="icobtn sessions"
          aria-label="会话列表"
          title="切换会话"
          onClick={() => {
            // 弧 C：车道化 server 上开列表不再被 busy 拦（拣选取走车道路
            // 由——切会话是视图动作）；老 server 字节不变。
            if (busy && !view.capable) {
              notify("运行中无法 切换会话（任务进行中）", "warn", { transient: true });
              return;
            }
            setSessionPickerOpen(true);
          }}
        >
          <IconSessions />
        </button>
      ) : null}
      {/* 147 走查弧 E（侧栏排版）：顶栏图标按功能分组加细分隔——会话组
          （＋ 新对话 / 📋 会话列表）· 视图组（审查专注）· 应用组（主题 /
          用量监控 / 设置）。分隔条只在「两组都各有一钮在场」的边界渲染
          （buddy 面无会话/视图钮 → 零分隔；简洁面会话组|应用组一分隔；
          高级面两分隔——走查实见 6 图标无分组）。 */}
      {chrome.reviewFocus ? (
        <>
          <span className="tb-sep" aria-hidden={true} />
          {/* 2026-08-26 §3.3: 审查专注 — advanced-only transient geometry (the
              keyboard twin is Ctrl+Shift+\). aria-pressed carries the on/off
              state; the snapshot-restore semantics live in toggleReviewFocus.
              144 P4 §2：条件入面矩阵（chrome.reviewFocus）。 */}
          <button
            type="button"
            className="icobtn"
            aria-pressed={reviewFocus}
            aria-label="审查专注"
            title={reviewFocus ? "退出审查专注 (Ctrl+Shift+\\)" : "审查专注 (Ctrl+Shift+\\)"}
            onClick={toggleReviewFocus}
          >
            <IconPanelLeft />
          </button>
        </>
      ) : null}
      {chrome.newChat || chrome.sessionPicker || chrome.reviewFocus ? (
        <span className="tb-sep" aria-hidden={true} />
      ) : null}
      <button type="button" className="icobtn" aria-label="切换主题" title="切换主题（浅色/暗色）" onClick={onToggleTheme}>
        <IconTheme />
      </button>
      {/* 139：探针仪表盘（默认可观测面）——settings 同款整页覆盖。146 弧 C
          （复走查 8）：tooltip 写实际内容（模型调用量/工具耗时/回合统计——
          走查猜「用量统计？」的准确回答），「探针」内部词出清。 */}
      <button type="button" className="icobtn" aria-label="用量监控" title="用量监控：模型调用 · 工具耗时 · 回合统计" onClick={() => setDashboardOpen(true)}>
        <IconChart />
      </button>
      <button type="button" className="icobtn" aria-label="设置" title="设置" onClick={() => setSettingsOpen(true)}>
        <IconSettings />
      </button>
    </div>
    </>
  );
}
