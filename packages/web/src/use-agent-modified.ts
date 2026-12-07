// P5 T5.3 续（F2）外提：agent-modified 盯哨族（App.tsx 瘦身弧，纯搬家：盯哨
// 效应与两清缝原样迁出，行为零变；解构名与渲染面原名一致保 JSX 零改）。
// 内容：RAW driver 历史的新 write_file/edit_file 条目盯哨（epoch 守卫重放
// 重播种）+ 改动路径集合（FileTree 的 accent 条标）+ 两清缝（手动 ⟳ /
// 工作区切换——agent 自驱刷新永不清）。treeRefresh 的 bump 经回调缝回
// App（use-panel-layout 的 bumpTreeRefresh——onRootSwitched 同款范式）。
import { useCallback, useEffect, useRef, useState } from "react";
import { isWriteTool } from "./components/app-consts.js";
import type { LaneView } from "./use-lane-view.js";

/** agent-modified 盯哨族的 App 缝状态（P5 T5.3 续自 App.tsx 外提，行为零变）。 */
export function useAgentModified(opts: {
  readonly view: LaneView;
  readonly bumpTreeRefresh: () => void;
}): {
  readonly agentModifiedRef: React.MutableRefObject<Set<string>>;
  readonly agentModifiedKey: number;
  readonly onClearAgentModified: () => void;
} {
  const { view, bumpTreeRefresh } = opts;
  // M74-ide §3: agent refresh (spec §2) — watch the RAW driver history (the
  // merge below adds localNotes, which never carry tool entries) for NEW
  // write_file/edit_file tool entries and bump the tree's refresh key; the
  // tree re-fetches its root + expanded dirs while keeping the user's place.
  // The epoch guards the replay: the auth/reconnect/clear/resume history is
  // a REPLACEMENT (reset:true → historyEpoch bumps), so the mark RESEEDS
  // there instead of reading the replayed tail as fresh writes — only
  // entries that append WITHIN one epoch can bump the refresh.
  // M76-ux2 §1: the same watcher now also RECORDS the new writes' summaries
  // (the target paths) in the agent-modified set — FileTree marks those
  // rows with the accent bar until the user's manual ⟳ or a workspace
  // switch clears the set. The ref carries the mutable set; the KEY is the
  // state that makes each mutation visible (a ref alone never re-renders).
  const seenEpoch = useRef<number>(-1);
  const seenKey = useRef<string>("");
  const seenWrites = useRef(0);
  const agentModifiedRef = useRef<Set<string>>(new Set());
  const [agentModifiedKey, setAgentModifiedKey] = useState(0);
  useEffect(() => {
    const writeEntries = view.history.filter(isWriteTool);
    if (seenKey.current !== view.key || seenEpoch.current !== view.historyEpoch) {
      // A replay (or 弧 C's view switch) is a replacement, not news — reseed.
      seenKey.current = view.key;
      seenEpoch.current = view.historyEpoch;
      seenWrites.current = writeEntries.length;
      return;
    }
    if (writeEntries.length > seenWrites.current) {
      // The delta beyond the seen count is exactly what this frame added.
      for (const e of writeEntries.slice(seenWrites.current)) {
        if (e.summary !== "") agentModifiedRef.current.add(e.summary);
      }
      setAgentModifiedKey((k) => k + 1);
      bumpTreeRefresh();
    }
    seenWrites.current = Math.max(seenWrites.current, writeEntries.length); // a shrink resyncs, never bumps
  }, [view.history, view.historyEpoch, view.key, bumpTreeRefresh]);

  // M76-ux2 §1: the marker set's TWO clears — the manual ⟳ (FileTree's
  // onManualRefresh) and a workspace switch. An AGENT-driven refresh never
  // clears: the marks exist to survive their own write's reload.
  const onClearAgentModified = useCallback((): void => {
    if (agentModifiedRef.current.size === 0) return;
    agentModifiedRef.current.clear();
    setAgentModifiedKey((k) => k + 1);
  }, []);

  return { agentModifiedRef, agentModifiedKey, onClearAgentModified };
}
