// P5 T5.3 续（F2）外提：高级模式三栏面（App.tsx 瘦身弧，纯搬家：advanced
// 分支的 JSX 原样迁出，行为零变；App 的 uiMode 三岔 else 位挂 <AdvancedShell/>，
// chatColumn 经 children 位线程化）。Props 走「hook 结果整传 + 组件内解构」：
// layout（use-panel-layout 全量）/roots（use-workspace-roots）/modified
//（use-agent-modified）三整对象——JSX 逐字节同形。
// 147 走查弧 E（问题 2）：新增中央空态「最近打开」的持有与接线（recent
// -files-store 读写 + activeTab touch 效应）——F2 的「纯搬家」章就此止步，
// 本文件自此有自己的状态（仅此一件）。
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { UiClient } from "../protocol.js";
import type { LaneView } from "../use-lane-view.js";
import type { usePanelLayout } from "../use-panel-layout.js";
import type { useWorkspaceRoots } from "../use-workspace-roots.js";
import type { useAgentModified } from "../use-agent-modified.js";
import { FileTree } from "./FileTree.js";
import { FileViewer } from "./FileViewer.js";
import { IconFolder, IconFileText, IconClose, IconChevronRight, IconChevronLeft } from "./icons.js";
import { PANEL_W_MIN, panelWMax } from "./app-consts.js";
// 147 走查弧 E（问题 2）：中央空态「最近打开」的持久层（读写 + 按根过滤）。
import {
  readRecentFiles,
  recentFilesOfRoot,
  touchRecentFile,
  writeRecentFiles,
} from "../recent-files-store.js";

/** The advanced shell — the Cursor-style three-panel grid (M74-ide §3). */
export function AdvancedShell(props: {
  readonly client: UiClient;
  readonly wizardGate: "checking" | "show" | "done";
  readonly view: LaneView;
  readonly layout: ReturnType<typeof usePanelLayout>;
  readonly roots: ReturnType<typeof useWorkspaceRoots>;
  readonly modified: ReturnType<typeof useAgentModified>;
  readonly onPrefill: (text: string) => void;
  readonly chatColumn: ReactNode;
}): React.JSX.Element {
  const { client, wizardGate, view, layout, roots, modified, onPrefill, chatColumn } = props;
  const {
    tabs, activeTabIndex, setActiveTabIndex, activeTab, openTab, closeTab, closeActiveTab,
    onTreeSelect, onTabReadFailed, centerCollapsed, setCenterCollapsed, leftCollapsed,
    setLeftCollapsed, rightCollapsed, setRightCollapsed, treeW, chatW, onAtMention,
    treeRefresh, onKnownPaths, beginPanelDrag, resetPanelWidth, nudgePanelWidth,
  } = layout;
  const { panelRoot, bootRoot, onOpenOtherWorkspace, switchPanelRoot: onSwitchWorkspace } = roots;
  const { agentModifiedRef, agentModifiedKey, onClearAgentModified } = modified;
  // 147 走查弧 E（问题 2）：中央空态「最近打开」——(根, 相对路径) 对的
  // per-viewer 持久层（recent-models-store 范式）。写点 = 激活 tab 的文件
  // （打开与切换都 touch——最近在前）；面板根切换重读（条目按根过滤，跨根
  // 垃圾永不入场）。磁盘↔内存镜像走 writeRecentFiles 的 as-persisted 返回。
  const [recentFiles, setRecentFiles] = useState(() => recentFilesOfRoot(readRecentFiles(), panelRoot));
  useEffect(() => {
    setRecentFiles(recentFilesOfRoot(readRecentFiles(), panelRoot));
  }, [panelRoot]);
  const activeTabPath = activeTab?.path;
  const activeTabIsDir = activeTab?.isDir ?? false;
  useEffect(() => {
    if (activeTabPath === undefined || activeTabIsDir) return; // 文件才记（目录 tab 是导航不是内容）
    setRecentFiles(
      recentFilesOfRoot(
        writeRecentFiles(touchRecentFile(readRecentFiles(), panelRoot, activeTabPath)),
        panelRoot,
      ),
    );
  }, [activeTabPath, activeTabIsDir, panelRoot]);
  return (
    <>
      {/* M74-ide §3: the advanced shell is a Cursor-style three-panel grid
          (spec §1) — left file tree / center read-only viewer / right the
          EXISTING chat + composer flow (composition untouched, just
          wrapped in the third cell). The side widths ride the
          --tree-w/--chat-w vars (220px/360px — the 2026-08-26 §3.3
          rebalance; 审查专注 overrides transiently below); the boundary
          controls position off the SAME vars so one width drives
          everything: a 16px collapse toggle per side (chevron icons —
          用户裁定 12-18 全局禁文本三角字形, sets the var
          to 0px and back, remembering the pre-collapse width) and a 4px
          col-resize handle per inner edge (absent while collapsed). */}
      <div
        className="ide"
        style={
          {
            "--tree-w": leftCollapsed ? "0px" : `${treeW}px`,
            "--mid-w": centerCollapsed ? "0px" : "1fr",
            "--chat-w": rightCollapsed ? "0px" : `${chatW}px`,
          } as React.CSSProperties
        }
      >
        <div className="ide-cell ide-left">
          {/* The data panels wait for the shell-preference round trip
              (settingsStatus resolves the 简洁/高级 pick — the same gate
              the wizard uses): a 简洁 user's connect must not mount the
              tree and fire file ops for a shell that unmounts a tick
              later (spec §7 — the simple shell renders none of this,
              ops included). A server without the op rejects it, which
              also resolves the gate; the viewer is op-free until a
              selection exists, so only the tree needs the gate. */}
          {wizardGate !== "checking" ? (
            <FileTree
              key={panelRoot}
              client={client}
              workspaceRoot={panelRoot}
              bootRoot={bootRoot !== "" ? bootRoot : undefined}
              selectedPath={activeTab?.path ?? null}
              onSelect={onTreeSelect}
              onAtMention={onAtMention}
              refreshKey={treeRefresh}
              onSwitchWorkspace={onSwitchWorkspace}
              onOpenOtherWorkspace={onOpenOtherWorkspace}
              onPathsChange={onKnownPaths}
              modifiedPaths={agentModifiedRef.current}
              modifiedKey={agentModifiedKey}
              onManualRefresh={onClearAgentModified}
            />
          ) : null}
        </div>
        <div className="ide-cell ide-center">
          {/* M75-ux2 §3: the 32px tab strip — filename + × close per tab,
              an accent underline on the active one, the [+] placeholder
              when empty, and the collapse-chevron button at the right end
              (hidden once the column is 0px; the absolute chevron toggle on
              the grid takes over so the collapse never strands). */}
          <div className="tabbar" role="tablist">
            {tabs.length === 0 ? (
              <span className="tab-empty" title="从左侧选择文件打开标签">
                +
              </span>
            ) : (
              tabs.map((t, i) => (
                <div
                  key={t.path}
                  className={`tab${i === activeTabIndex ? " active" : ""}`}
                  data-path={t.path}
                  role="tab"
                  aria-selected={i === activeTabIndex}
                  title={t.path}
                  tabIndex={0}
                  // ui-review-r1 I3: the tab is a plain div with onClick —
                  // keyboard users could not reach it. Enter/Space (and
                  // Space's scroll default suppressed) ride the same
                  // activate path the click does.
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActiveTabIndex(i);
                    }
                  }}
                  onClick={() => setActiveTabIndex(i)}
                >
                  {t.isDir ? <IconFolder size={11} /> : <IconFileText size={11} />}
                  <span className="tname">{t.name}</span>
                  <button
                    type="button"
                    className="tclose"
                    aria-label={`关闭 ${t.name}`}
                    title={`关闭 ${t.name}`}
                    onClick={(ev) => {
                      ev.stopPropagation(); // close, not activate
                      closeTab(i);
                    }}
                  >
                    <IconClose size={11} />
                  </button>
                </div>
              ))
            )}
            {centerCollapsed ? null : (
              <button
                type="button"
                className="tabbar-collapse"
                aria-label="折叠中栏"
                title="折叠中栏"
                onClick={() => setCenterCollapsed(true)}
              >
                {/* 用户裁定 12-18 全局禁文本三角字形：◂ 字符退役 → 左 chevron 图标 */}
                <IconChevronLeft size={11} />
              </button>
            )}
          </div>
          <FileViewer
            client={client}
            path={activeTab?.path ?? null}
            isDir={activeTab?.isDir ?? false}
            onOpenPath={openTab} /* M75-ux2 §8: breadcrumb dir clicks open dir tabs */
            onReadFailed={onTabReadFailed} /* ui-review-r3 P2: a stale persisted tab drops on its failed read */
            refreshEpoch={view.historyEpoch} /* ui-review-r4 I3: a reset replay refetches the open tab（弧 C：被看车道的重放） */
            onClose={closeActiveTab} /* 墨线 T11: the head's × rides the SAME closeTab the tabbar's × does */
            onPrefill={onPrefill} /* ω99-148: the viewer's「改这段」chip rides the /edit draft seam (M63 §D) */
            recentFiles={recentFiles} /* 147 弧 E：空态最近打开行（按当前面板根过滤） */
            onOpenRecent={(p) => openTab(p, false)} /* 与树行/调色板同一开页缝 */
          />
        </div>
        <div className="ide-cell ide-right">
          {/* M78-buddy §3: the conversation column lives once, above —
              the Buddy shell renders the same element. */}
          {chatColumn}
        </div>
        <button
          type="button"
          className="ide-toggle"
          data-side="left"
          aria-label={leftCollapsed ? "展开文件树" : "折叠文件树"}
          title={leftCollapsed ? "展开文件树" : "折叠文件树"}
          onClick={() => setLeftCollapsed((v) => !v)}
        >
          {/* 用户裁定 12-18 全局禁文本三角字形：▸/◂ 字符退役 → chevron 图标对 */}
          {leftCollapsed ? <IconChevronRight size={11} /> : <IconChevronLeft size={11} />}
        </button>
        <button
          type="button"
          className="ide-toggle"
          data-side="right"
          aria-label={rightCollapsed ? "展开会话栏" : "折叠会话栏"}
          title={rightCollapsed ? "展开会话栏" : "折叠会话栏"}
          onClick={() => setRightCollapsed((v) => !v)}
        >
          {rightCollapsed ? <IconChevronLeft size={11} /> : <IconChevronRight size={11} />}
        </button>
        {/* M75-ux2 §3: the collapsed center's way back — the in-strip
            collapse chevron went with the 0px column, so the chevron
            toggle rides the grid. */}
        {centerCollapsed ? (
          <button
            type="button"
            className="ide-toggle"
            data-side="center"
            aria-label="展开中栏"
            title="展开中栏"
            onClick={() => setCenterCollapsed(false)}
          >
            <IconChevronRight size={11} />
          </button>
        ) : null}
        {leftCollapsed ? null : (
          <div
            className="ide-drag"
            data-side="left"
            role="separator"
            aria-orientation="vertical"
            aria-label="文件树宽度"
            title="拖动调整宽度 · 双击重置"
            // ui-review-r3 I3: the handle is a REAL separator — focusable
            // (the stylesheet's :focus-visible ring finally reaches it),
            // arrow/Home/End resize through the drag's own clamp, and the
            // value trio exposes the width to assistive tech.
            tabIndex={0}
            aria-valuemin={PANEL_W_MIN}
            aria-valuemax={panelWMax()}
            aria-valuenow={treeW}
            onKeyDown={nudgePanelWidth("left")}
            onMouseDown={beginPanelDrag("left")}
            onDoubleClick={resetPanelWidth("left")}
          />
        )}
        {rightCollapsed ? null : (
          <div
            className="ide-drag"
            data-side="right"
            role="separator"
            aria-orientation="vertical"
            aria-label="会话栏宽度"
            title="拖动调整宽度 · 双击重置"
            tabIndex={0}
            aria-valuemin={PANEL_W_MIN}
            aria-valuemax={panelWMax()}
            aria-valuenow={chatW}
            onKeyDown={nudgePanelWidth("right")}
            onMouseDown={beginPanelDrag("right")}
            onDoubleClick={resetPanelWidth("right")}
          />
        )}
      </div>
    </>
  );
}
