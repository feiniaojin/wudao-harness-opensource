// P5 T5.3 续（F2）外提：IDE 面板几何族（App.tsx 瘦身弧，纯搬家：状态/效应/
// 手势/快捷键原样迁出，行为零变；解构名与渲染面原名一致保 JSX 零改）。
// 内容：tabs 标签带（开/关/满逐出/drop 缝/Ctrl+W·Tab·1..9 短路）+ 三栏折叠
// 位 + 双栏拖宽/键盘微调/双击复位 + 审查专注进出快照 + 布局持久化（v1 单键）
// + <900px/<700px 折叠效应 + Ctrl+P 调色板与 Ctrl+B/\\ 和弦（Cmd+, 开设置经
// setSettingsOpen 缝回 App——settingsOpen 是整页换壳位，归 App 所有）。
// treeRefresh 的外部 bump（agent 写盯哨/重连重取）走 bumpTreeRefresh 回调缝；
// 工作区根切换的 tabs/索引清空走 resetTabs 缝（use-workspace-roots 的
// onRootSwitched 同款回调缝范式）。
import { useCallback, useEffect, useRef, useState, type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type SetStateAction } from "react";
import {
  CHAT_W_DEFAULT,
  MAX_TABS,
  PANEL_W_MIN,
  REVIEW_CHAT_W,
  TREE_W_DEFAULT,
  UI_LAYOUT_KEY,
  ViewerTab,
  PersistedLayout,
  clampPanelWidth,
  hydrateTabs,
  isBuddyNarrowWindow,
  isNarrowWindow,
  panelWMax,
  pathName,
  readPersistedLayout,
} from "./components/app-consts.js";

/** IDE 面板几何族的 App 缝状态（P5 T5.3 续自 App.tsx 外提，行为零变）。 */
export function usePanelLayout(opts: {
  readonly notify: (text: string) => void;
  readonly uiMode: "simple" | "buddy" | "advanced";
  readonly setSettingsOpen: Dispatch<SetStateAction<boolean>>;
}): {
  readonly tabs: readonly ViewerTab[];
  readonly activeTabIndex: number;
  readonly setActiveTabIndex: Dispatch<SetStateAction<number>>;
  readonly activeTab: ViewerTab | null;
  readonly openTab: (path: string, isDir: boolean) => void;
  readonly closeTab: (index: number) => void;
  readonly closeActiveTab: () => void;
  readonly onTreeSelect: (path: string, isDir?: boolean) => void;
  readonly onTabReadFailed: (path: string) => void;
  readonly onHistoryOpenFile: (path: string) => void;
  readonly resetTabs: () => void;
  readonly centerCollapsed: boolean;
  readonly setCenterCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly leftCollapsed: boolean;
  readonly setLeftCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly rightCollapsed: boolean;
  readonly setRightCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly treeW: number;
  readonly chatW: number;
  readonly reviewFocus: boolean;
  readonly toggleReviewFocus: () => void;
  readonly treeRefresh: number;
  readonly bumpTreeRefresh: () => void;
  readonly mentionArm: { readonly path: string; readonly nonce: number } | null;
  readonly onAtMention: (path: string) => void;
  readonly onMentionApplied: () => void;
  readonly searchOpen: boolean;
  readonly setSearchOpen: Dispatch<SetStateAction<boolean>>;
  readonly onKnownPaths: (paths: readonly string[]) => void;
  readonly getAllKnownPaths: () => readonly string[];
  readonly onOpenPath: (path: string) => void;
  readonly buddyCollapsed: boolean;
  readonly setBuddyCollapsed: Dispatch<SetStateAction<boolean>>;
  readonly beginPanelDrag: (side: "left" | "right") => (e: ReactMouseEvent) => void;
  readonly resetPanelWidth: (side: "left" | "right") => () => void;
  readonly nudgePanelWidth: (side: "left" | "right") => (e: ReactKeyboardEvent) => void;
} {
  const { notify, uiMode, setSettingsOpen } = opts;
  // M74-ide §3: the IDE panels' App-level state. The collapse flags and the
  // px widths drive the grid's --tree-w/--mid-w/--chat-w vars; treeRefresh is
  // the tree's reload key (the manual ⟳ button and the agent-write watcher
  // both land here through the same prop); mentionArm is the @-linkage seam
  // into the composer.
  // M75-ux2 §3: the single selection is now a TAB STRIP — tabs[] +
  // activeTabIndex feed BOTH the tree's highlight and the viewer's fetch;
  // centerCollapsed zeroes the middle column (the ◂ button in the strip).
  // ui-review-r3 P2: the persisted layout hydrates ONCE per mount (the ref
  // keeps re-renders from re-reading storage); the persist effect below
  // writes it back on every change. A malformed payload read as {} — every
  // initializer below keeps its factory default.
  const savedLayoutRef = useRef<Partial<PersistedLayout> | null>(null);
  if (savedLayoutRef.current === null) savedLayoutRef.current = readPersistedLayout();
  const savedLayout = savedLayoutRef.current;
  const [tabs, setTabs] = useState<readonly ViewerTab[]>(() => hydrateTabs(savedLayout));
  const [activeTabIndex, setActiveTabIndex] = useState(() => {
    const n = hydrateTabs(savedLayout).length;
    return typeof savedLayout.activeTabIndex === "number"
      ? Math.min(Math.max(Math.trunc(savedLayout.activeTabIndex), 0), Math.max(n - 1, 0))
      : 0;
  });
  const [centerCollapsed, setCenterCollapsed] = useState<boolean>(() =>
    typeof savedLayout.centerCollapsed === "boolean" ? savedLayout.centerCollapsed : false);
  const [leftCollapsed, setLeftCollapsed] = useState<boolean>(() =>
    typeof savedLayout.leftCollapsed === "boolean" ? savedLayout.leftCollapsed : isNarrowWindow());
  const [rightCollapsed, setRightCollapsed] = useState<boolean>(() =>
    typeof savedLayout.rightCollapsed === "boolean" ? savedLayout.rightCollapsed : false);
  const [treeW, setTreeW] = useState(() =>
    typeof savedLayout.treeW === "number" && Number.isFinite(savedLayout.treeW)
      ? clampPanelWidth(savedLayout.treeW) // re-clamped: a narrower window since the save never restores an over-wide panel
      : TREE_W_DEFAULT);
  const [chatW, setChatW] = useState(() =>
    typeof savedLayout.chatW === "number" && Number.isFinite(savedLayout.chatW) ? clampPanelWidth(savedLayout.chatW) : CHAT_W_DEFAULT);
  // 2026-08-26 spec §3.3 — 审查专注 (review focus): a TRANSIENT geometry
  // override for the advanced shell — the tree collapses through the SAME
  // leftCollapsed mechanism, chat narrows to the 320px rail, and the
  // read-only viewer takes the 1fr remainder (编写变审查，预览为主). Enter
  // snapshots {leftCollapsed, chatW}; exit restores the snapshot. It is
  // deliberately NOT a persisted flag: quitting mid-focus leaves the bare
  // (focus-time) geometry for the next launch — spec §3.3, accepted edge.
  const [reviewFocus, setReviewFocus] = useState(false);
  const reviewSnapshotRef = useRef<{ leftCollapsed: boolean; chatW: number } | null>(null);
  const enterReviewFocus = useCallback((): void => {
    reviewSnapshotRef.current = { leftCollapsed, chatW };
    setReviewFocus(true);
    setLeftCollapsed(true);
    setChatW(REVIEW_CHAT_W);
  }, [leftCollapsed, chatW]);
  const exitReviewFocus = useCallback((): void => {
    const snap = reviewSnapshotRef.current;
    setReviewFocus(false);
    if (snap !== null) {
      setLeftCollapsed(snap.leftCollapsed);
      setChatW(snap.chatW);
    }
    reviewSnapshotRef.current = null;
  }, []);
  const toggleReviewFocus = useCallback((): void => {
    if (reviewFocus) exitReviewFocus();
    else enterReviewFocus();
  }, [reviewFocus, enterReviewFocus, exitReviewFocus]);
  // Leaving the advanced shell (the settings mode chips) exits the focus —
  // the override is advanced-only geometry; simple/buddy never see it.
  useEffect(() => {
    if (uiMode !== "advanced") exitReviewFocus();
  }, [uiMode, exitReviewFocus]);
  const [treeRefresh, setTreeRefresh] = useState(0);
  // P5 T5.3 续外提的回调缝：App 侧的 agent 写盯哨 / 重连重取 bump 走这里
  //（use-workspace-roots 的 onRootSwitched 同款范式——行为与原
  // setTreeRefresh((k) => k + 1) 逐字节等值）。
  const bumpTreeRefresh = useCallback((): void => {
    setTreeRefresh((k) => k + 1);
  }, []);
  const [mentionArm, setMentionArm] = useState<{ readonly path: string; readonly nonce: number } | null>(null);
  // M75-ux3 §6: the Ctrl+P palette's open flag + the loaded-path index.
  // FileTree reports every loaded listing through onPathsChange and the
  // ref holds the live index — the palette reads it on open/type, so no
  // per-keystroke state churn rides through the App.
  const [searchOpen, setSearchOpen] = useState(false);
  const knownPathsRef = useRef<readonly string[]>([]);
  // M78-buddy §1: the Buddy sidebar's collapse flag (the ◂ toggle + the
  // <700px auto-collapse below both land here; 0px collapses the grid's
  // left column, spec §1).
  // ω99-206: #1 — only a saved manual COLLAPSE restores; a saved expand
  // never re-squeezes a <700px start (the stored widths' hydrate re-clamp).
  const [buddyCollapsed, setBuddyCollapsed] = useState<boolean>(() =>
    savedLayout?.buddyCollapsed === true || isBuddyNarrowWindow());

  // M74-ide §3 (spec §1): <900px auto-collapses the LEFT panel — and only
  // on the DOWNWARD crossing, so a manual re-expand at a narrow width stands
  // (and a wide window's manual collapse survives unrelated resizes). The
  // initial narrow case resolves in the useState initializer.
  const prevNarrow = useRef<boolean>(isNarrowWindow());
  const prevBuddyNarrow = useRef<boolean>(isBuddyNarrowWindow());
  useEffect(() => {
    const onResize = (): void => {
      const narrow = isNarrowWindow();
      if (narrow && !prevNarrow.current) setLeftCollapsed(true);
      prevNarrow.current = narrow;
      // M78-buddy §1 (spec §1): <700px collapses the Buddy sidebar — the
      // same downward-only crossing rule (a manual re-expand at a narrow
      // width stands; a wide window's manual collapse survives).
      const buddyNarrow = isBuddyNarrowWindow();
      if (buddyNarrow && !prevBuddyNarrow.current) setBuddyCollapsed(true);
      prevBuddyNarrow.current = buddyNarrow;
      // ui-review-r4 P3: re-clamp BOTH stored widths — the clamp reads the
      // CURRENT window, so a tree dragged to 720px on a 1800px window stayed
      // 80% of a later 900px one (only the collapse crossings were handled).
      // State is set only when the clamped value actually differs, so an
      // unrelated resize never churns the persist effect. Widening never
      // grows a panel (the stored pick stands; the next drag re-sizes).
      setTreeW((w) => {
        const c = clampPanelWidth(w);
        return c !== w ? c : w;
      });
      setChatW((w) => {
        const c = clampPanelWidth(w);
        return c !== w ? c : w;
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // ui-review-r3 P2: persist the layout slice on every change — ONE
  // versioned key (a shape change bumps the v1, old payloads read as
  // defaults). A blocked or full storage is a silent no-op: the layout just
  // doesn't survive the reload. The shell MODE is deliberately absent —
  // settings' ui.defaultMode already persists it (no duplication).
  useEffect(() => {
    try {
      window.localStorage.setItem(
        UI_LAYOUT_KEY,
        JSON.stringify({
          treeW,
          chatW,
          leftCollapsed,
          centerCollapsed,
          rightCollapsed,
          buddyCollapsed,
          tabs: tabs.map(({ path, isDir }) => ({ path, isDir })),
          activeTabIndex,
        } satisfies PersistedLayout),
      );
    } catch {
      /* quota/blocked storage — the defaults own the next mount */
    }
  }, [treeW, chatW, leftCollapsed, centerCollapsed, rightCollapsed, buddyCollapsed, tabs, activeTabIndex]);

  // M74-ide §3 + M75-ux2 §3: the tree → app wiring. A file/dir row click
  // opens (or activates) a CENTER TAB — the tree highlights the active
  // tab's path, the viewer renders it; the @ button arms the composer's
  // mention (the InputBox appends the trailing @token and reports back, the
  // same arm/apply discipline as the /edit draft).
  const activeTab: ViewerTab | null = tabs[activeTabIndex] ?? null;
  const openTab = (path: string, isDir: boolean): void => {
    const existing = tabs.findIndex((t) => t.path === path);
    if (existing >= 0) {
      setActiveTabIndex(existing); // §4: re-clicking a dir collapses the subtree, keeps the tab
      return;
    }
    // ω99-153: at cap, evict the OLDEST tab the user is not currently viewing
    // (the on-screen tab is sacred — an editor never silently closes the
    // visible buffer) and SAY which tab gave way (notify = the .notice-bub
    // lane the rename guidance rides).
    if (tabs.length >= MAX_TABS) {
      const evictIdx = activeTabIndex === 0 ? 1 : 0;
      const evicted = tabs[evictIdx];
      if (evicted !== undefined) {
        const next = tabs.filter((_, i) => i !== evictIdx).concat({ path, name: pathName(path), isDir });
        setTabs(next);
        setActiveTabIndex(next.length - 1);
        notify(`标签已满（${MAX_TABS} 个）：已关闭「${evicted.name}」`);
        return;
      }
    }
    const next: ViewerTab[] = [...tabs, { path, name: pathName(path), isDir }];
    setTabs(next);
    setActiveTabIndex(next.length - 1);
  };
  const closeTab = (index: number): void => {
    const next = tabs.filter((_, i) => i !== index);
    setTabs(next);
    setActiveTabIndex((cur) => {
      if (next.length === 0) return 0; // last close → the strip's [+] placeholder + empty viewer
      if (index < cur) return cur - 1; // a close left of the active shifts the strip
      if (index === cur) return Math.min(cur, next.length - 1); // activate the neighbor
      return cur;
    });
  };
  // 墨线 T11 (controller 补完): the viewer head's × — the SAME close the
  // tabbar's × rides (closeTab on the active index). Not one of the
  // viewer's fetch-effect keys, so a fresh identity per render is safe.
  const closeActiveTab = (): void => {
    if (activeTab !== null) closeTab(activeTabIndex);
  };
  const onTreeSelect = (path: string, isDir?: boolean): void => {
    openTab(path, isDir === true);
  };
  // ui-review-r3 P2: a persisted tab whose target no longer exists drops
  // when its read rejects (FileViewer's onReadFailed → closeTab's index
  // dance). The latest-ref keeps the callback identity STABLE — the viewer's
  // fetch effect keys on it — while the behavior stays current.
  const dropTabRef = useRef<(path: string) => void>(() => {});
  dropTabRef.current = (path: string): void => {
    const idx = tabs.findIndex((t) => t.path === path);
    if (idx >= 0) closeTab(idx);
  };
  const onTabReadFailed = useCallback((path: string): void => {
    dropTabRef.current(path);
  }, []);
  // 高亮 spec §2 落点 4: history chips open file tabs. The latest-ref keeps
  // the callback identity STABLE (HistoryList is React.memo — a fresh closure
  // per render would rebuild every row on each streaming frame); the
  // dropTabRef precedent two blocks up.
  const openFileRef = useRef<(path: string) => void>(() => {});
  openFileRef.current = (path: string): void => { openTab(path, false); };
  const onHistoryOpenFile = useCallback((path: string): void => { openFileRef.current(path); }, []);
  const onAtMention = useCallback((path: string): void => {
    setMentionArm((cur) => ({ path, nonce: (cur?.nonce ?? 0) + 1 }));
  }, []);
  const onMentionApplied = useCallback((): void => {
    setMentionArm(null);
  }, []);

  // M75-ux3 §6: the palette's index feed + open seam. onOpenPath lands on
  // the SAME tab strip a tree-row click drives (openTab — the palette opens
  // or activates a CENTER TAB); closing on open is the palette's own
  // discipline, not the opener's.
  const onKnownPaths = useCallback((paths: readonly string[]): void => {
    knownPathsRef.current = paths;
  }, []);
  const getAllKnownPaths = useCallback((): readonly string[] => knownPathsRef.current, []);
  const onOpenPath = (path: string): void => {
    setSearchOpen(false);
    openTab(path, false);
  };

  // M75-ux2 §3: the tab gestures are APP-level keys (registered here, not in
  // the composer): Ctrl+W closes the active tab, Ctrl+Tab / Ctrl+Shift+Tab
  // cycle (wrapping), Ctrl+1~9 jump to the Nth. Inert while the strip is
  // empty — the simple shell and a fresh mount share that no-op. The focus
  // refinements (§13: which keys the composer keeps) land with the global
  // shortcut registry; these three never collide with its set.
  // ui-review-r1 I4: CTRL-ONLY. The old ctrl||meta guard preventDefaulted
  // Cmd+W with a tab open — hijacking close-window on the macOS shell and
  // close-tab in browsers (Cmd+1~9 is the browser's own tab jump too); the
  // Cmd-combos stay the platform's.
  // 145 下弧①（键位盘点诚实收口）：标签带只在高级面渲染——简洁/Buddy 面
  // 这组和弦原本在不可见状态上做功（死键），随帮助层落地一并入睡眠：
  // uiMode!=="advanced" 时整组不注册。
  useEffect(() => {
    if (uiMode !== "advanced") return;
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.metaKey) return;
      if (e.key === "w" || e.key === "W") {
        if (tabs.length === 0) return;
        e.preventDefault();
        closeTab(activeTabIndex);
        return;
      }
      if (e.key === "Tab") {
        if (tabs.length < 2) return;
        e.preventDefault();
        setActiveTabIndex((cur) => (cur + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length);
        return;
      }
      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        if (idx >= tabs.length) return;
        e.preventDefault();
        setActiveTabIndex(idx);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [uiMode, tabs, activeTabIndex]);

  // M75-ux3 §13 (subset) — the global chords, registered on window so they
  // fire with the composer focused too (the input never claims these
  // combos). Ctrl+P toggles the palette (§6); Ctrl+B toggles the left
  // panel; Ctrl+\ toggles the CENTER panel (Task 2's --mid-w collapse —
  // the state lives here now, the seam is wired); Cmd+, (Mac) / Ctrl+,
  // (elsewhere) opens settings (App 的整页换壳位经 setSettingsOpen 缝回).
  // The palette's own input owns its keys while focused — a chord typed
  // THERE stays there, so Ctrl+P never self-closes the palette it just
  // focused.
  // 145 下弧①（键位盘点诚实收口）：设置和弦三面通用（整页换壳位与面无
  // 关）；其余 IDE 和弦（调色板/三栏折叠/审查专注）只在高级面注册——
  // 简洁/Buddy 面此前按这些键会在不可见面板上做功（Ctrl+P 更会带着
  // 上一次高级面会话的陈旧文件索引开一个空面板），一并入睡眠。帮助层
  // （shortcut-registry.ts）按同一口径分组（通用 / 高级面）。
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.altKey) return; // Alt-combos stay the platform's
      // 设置和弦先判（三面通用）——先于 IDE 面门控。
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      if (uiMode !== "advanced") return;
      const t = e.target;
      // ui-review-r3 P4: swallow ONLY the palette-owning chord while the
      // palette's input holds focus — Ctrl+P there never re-toggles the
      // palette it just focused (Esc/arrows/typing are the input's own
      // keys already). Every OTHER chord (Ctrl+B, Ctrl+\, Cmd/Ctrl+,) now
      // reaches the global handler with the palette open, instead of dying
      // at the old blanket guard.
      if (
        t instanceof HTMLInputElement &&
        t.classList.contains("search-input") &&
        e.ctrlKey &&
        (e.key === "p" || e.key === "P")
      ) {
        return;
      }
      if (e.ctrlKey && (e.key === "p" || e.key === "P")) {
        e.preventDefault();
        setSearchOpen((v) => !v);
        return;
      }
      if (e.ctrlKey && (e.key === "b" || e.key === "B")) {
        e.preventDefault();
        setLeftCollapsed((v) => !v);
        return;
      }
      // 2026-08-26 §3.3: Ctrl+Shift+\ toggles 审查专注 (review focus) —
      // matched on e.code, not e.key: US layouts give Shift+\ the key "|",
      // so the plain branch would never fire there (and on layouts where
      // e.key stays "\\" it would double-fire). The plain chord keeps a
      // !shiftKey guard so the two can never collide.
      if (e.ctrlKey && e.shiftKey && e.code === "Backslash") {
        e.preventDefault();
        toggleReviewFocus();
        return;
      }
      if (e.ctrlKey && !e.shiftKey && e.key === "\\") {
        e.preventDefault();
        setCenterCollapsed((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // setSettingsOpen 是 App 的 useState setter（App 生命周期内恒稳定）——
    // 入 deps 满足 exhaustive-deps，行为与原 [toggleReviewFocus] 等值。
  }, [uiMode, toggleReviewFocus, setSettingsOpen]);

  // M74-ide §3 (spec §1): pointer-driven width resize. mousedown arms (the
  // start pointer + the start width); window-level mousemove recomputes the
  // clamped px value; mouseup releases. The width lives in React state and
  // reaches the grid through the inline --tree-w/--chat-w var, so CSS and
  // drag agree on one number.
  const beginPanelDrag = useCallback(
    (side: "left" | "right") => (e: ReactMouseEvent): void => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = side === "left" ? treeW : chatW;
      const setW = side === "left" ? setTreeW : setChatW;
      const onMove = (ev: MouseEvent): void => {
        const delta = ev.clientX - startX;
        setW(clampPanelWidth(side === "left" ? startW + delta : startW - delta));
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [treeW, chatW],
  );

  // M76-ux2 §5 (spec #19): double-click on a drag handle resets that side to
  // its spec default (left 220 / right 360 — the 2026-08-26 §3.3 rebalance) —
  // the drag keeps fine sizing, the dbl-click is the way back. The center
  // column never participates (no default width — it is the 1fr remainder).
  const resetPanelWidth = useCallback(
    (side: "left" | "right") => (): void => {
      if (side === "left") setTreeW(TREE_W_DEFAULT);
      else setChatW(CHAT_W_DEFAULT);
    },
    [],
  );

  // ui-review-r3 I3: the keyboard twin of the drag — ArrowLeft/ArrowRight
  // move the handle ±16px through the SAME clamp the drag (and the
  // double-click reset) ride; Home/End hit the clamp's floor/ceiling. The
  // arrows follow the HANDLE's facing (the right handle: → narrows — the
  // same mirrored delta a drag of that handle applies).
  const nudgePanelWidth = useCallback(
    (side: "left" | "right") => (e: ReactKeyboardEvent): void => {
      const setW = side === "left" ? setTreeW : setChatW;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const toward = (e.key === "ArrowRight" ? 1 : -1) * (side === "left" ? 1 : -1);
        const cur = side === "left" ? treeW : chatW;
        setW(clampPanelWidth(cur + 16 * toward));
        return;
      }
      if (e.key === "Home") {
        e.preventDefault();
        setW(clampPanelWidth(PANEL_W_MIN));
        return;
      }
      if (e.key === "End") {
        e.preventDefault();
        setW(clampPanelWidth(panelWMax()));
      }
    },
    [treeW, chatW],
  );

  // P5 T5.3 续外提的回调缝：工作区根切换时 viewer tabs / 激活索引 / Ctrl+P
  // 索引全清（tabs 名的是旧根相对路径——use-workspace-roots 的
  // onRootSwitched 调用，原三行逐字节等值）。
  const resetTabs = useCallback((): void => {
    setTabs([]);
    setActiveTabIndex(0);
    knownPathsRef.current = [];
  }, []);

  return {
    tabs, activeTabIndex, setActiveTabIndex, activeTab, openTab, closeTab, closeActiveTab,
    onTreeSelect, onTabReadFailed, onHistoryOpenFile, resetTabs,
    centerCollapsed, setCenterCollapsed, leftCollapsed, setLeftCollapsed,
    rightCollapsed, setRightCollapsed, treeW, chatW,
    reviewFocus, toggleReviewFocus, treeRefresh, bumpTreeRefresh,
    mentionArm, onAtMention, onMentionApplied,
    searchOpen, setSearchOpen, onKnownPaths, getAllKnownPaths, onOpenPath,
    buddyCollapsed, setBuddyCollapsed,
    beginPanelDrag, resetPanelWidth, nudgePanelWidth,
  };
}
