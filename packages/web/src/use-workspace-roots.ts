// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——工作区双根族（workspace-ux
// B1/B2/B3 + 138）：panelRoot 显示镜像（panelRootSet 回执真相源 + touched
// 防回冲）、agentRoot/bootRoot 镜像、connect 时 agentRootStatus 读、排队
// 切换的 settle 盯梢、切换/保持现状两答。行为与注释随迁零变。
import { useCallback, useEffect, useRef, useState } from "react";
import type { DriverStatus, UiClient } from "./protocol.js";
import { resolveTauriInvoke, tauriPickDirectory } from "./tauri-invoke.js";
import { WORKSPACE_LABEL, pathName } from "./components/app-consts.js";
import type { NoticeVariant } from "./notice-variant.js";

export interface WorkspaceRootsInput {
  readonly client: UiClient;
  readonly notify: (text: string, variant?: NoticeVariant) => void;
  readonly connection: string;
  readonly status: DriverStatus | null;
  /** 主车道 busy（弧 C：不随视角漂移——settle 盯哨读主车道位）。 */
  readonly mainBusy: boolean;
  /** 面板根落定的连带清理（viewer tabs/Ctrl+P 索引/agent-modified 标记——
   *  它们命名旧根相对路径，App 的 IDE 面板族拥有）。 */
  readonly onRootSwitched: () => void;
}

/** 工作区双根族的 App 缝（P5 T5.3 自 App.tsx 外提，行为零变）。 */
export function useWorkspaceRoots(input: WorkspaceRootsInput) {
  const { client, notify, connection, status, mainBusy, onRootSwitched } = input;
  // workspace-ux B1: the file panel's VIEW root — the tree-top switcher's
  // label/tooltip source and the FileTree's remount key. Starts at the
  // placeholder (the connect-time agentRootStatus resolves the real root);
  // a pick moves it through panelRootSet's receipt. The touched ref keeps a
  // reconnect's status reply from clobbering a live pick — once the user
  // moved the panel, only the next pick moves it again.
  const [panelRoot, setPanelRoot] = useState(WORKSPACE_LABEL);
  const panelRootTouched = useRef(false);
  // workspace-ux B3: the agent root's display mirror + the transient confirm
  // card. The mirror ("" until the connect-time agentRootStatus resolves)
  // feeds the card's "仍为 <basename>" half and the 保持现状 notice; the card
  // itself is armed by a successful panelRootSet pick and answered exactly
  // once (切换 / 保持现状 / the queued switch's settle) — plain state, so a
  // reconnect, an ask takeover, or a mode swap can only re-render it, never
  // drop the decision.
  const [agentRoot, setAgentRoot] = useState("");
  // 138 续（2026-11-03 用户令「下拉列表给一个默认空间的选项」）：boot 根
  //（会话锚）的显示镜像——「默认空间」钉项的落点，切走后一键回默认。
  const [bootRoot, setBootRoot] = useState("");
  const [rootCard, setRootCard] = useState<{
    readonly panelRoot: string;
    readonly agentRoot: string;
    queued: boolean;
  } | null>(null);

  // 连接期双根读：the tree-top switcher's label starts at the REAL root
  // instead of the 工作区 placeholder. Runs on every reconnect too, but the
  // touched ref keeps a reply from resetting a root the user already moved
  // with a pick (the op-level truth is panelRootSet's receipt, not this
  // snapshot). An old server (no op) or a shapeless reply keeps the
  // placeholder standing. workspace-ux B3: the same reply also feeds the
  // agent-root mirror — that half is NOT behind the touched ref: the agent
  // root moves only through agentRootSwitch, never a pick.
  useEffect(() => {
    if (connection !== "connected") return;
    let cancelled = false;
    client
      .agentRootStatus()
      .then((r) => {
        if (cancelled) return;
        if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setAgentRoot(r.agentRoot);
        if (typeof r?.bootRoot === "string" && r.bootRoot !== "") setBootRoot(r.bootRoot);
        if (panelRootTouched.current) return;
        if (typeof r?.panelRoot === "string" && r.panelRoot !== "") setPanelRoot(r.panelRoot);
      })
      .catch(() => { /* placeholder stays — display-only */ });
    return () => {
      cancelled = true;
    };
  }, [client, connection]);

  // workspace-ux B3: the queued switch's settle watcher. A busy 切换 parked
  // server-side lands at the run's settle seam — the web never learns that
  // as an event, so the card re-checks agentRootStatus on every IDLE status
  // frame while queued (the driver pokes the status channel when the seam
  // applies the root, so the very next frame carries the landing; a frame
  // racing the seam just reads not-aligned and waits for the next one). The
  // landing notice is the driver's (history channel) — this side only
  // refreshes the mirror and dismisses the card once the roots align.
  useEffect(() => {
    if (rootCard === null || !rootCard.queued) return;
    if (status === null || mainBusy) return; // parked while the run holds the old root（弧 C：主车道位，不随视角漂移）
    let cancelled = false;
    client
      .agentRootStatus()
      .then((r) => {
        if (cancelled) return;
        if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setAgentRoot(r.agentRoot);
        if (typeof r?.bootRoot === "string" && r.bootRoot !== "") setBootRoot(r.bootRoot);
        if (r?.aligned === true) setRootCard(null);
      })
      .catch(() => { /* stay queued — the next status frame retries */ });
    return () => {
      cancelled = true;
    };
  }, [client, status, mainBusy, rootCard]);

  // workspace-ux B1/137: the switcher's pick intent — re-root the file PANEL
  // through panelRootSet. Instant and busy-safe BY DESIGN: the view root is
  // not the agent root, so the run, the draft, and the session all keep
  // their footing. 137（2026-11-02 用户报障「点击切换工作空间后没有真正切换
  // 过来」）：选目录 = 切工作区，不再分两步——一次点击两个根一起动：
  // agentRootSwitch 跟在 panelRootSet 后出线，idle 立即生效；busy 由
  // driver 排队到本轮收束，排队态以通知说明。
  const switchPanelRoot = useCallback(
    (path: string): void => {
      void client.panelRootSet(path).then(
        (r) => {
          const root = typeof r?.root === "string" && r.root !== "" ? r.root : path;
          panelRootTouched.current = true;
          setPanelRoot(root); // the receipt is the truth — a later status reply can't reset it
          onRootSwitched(); // viewer tabs/Ctrl+P 索引/agent-modified 标记名旧根路径——App 侧连带清理
          void client.agentRootSwitch(root).then(
            (sr) => {
              setAgentRoot(root); // local mirror; the status channel agrees on its next reply
              notify(sr?.applied === false
                ? `工作区切换已排队——当前任务结束后生效 → ${root}`
                : `工作区已切换（agent 工作目录已跟随）→ ${root}`);
            },
            (e) => {
              notify(`agent 工作目录切换失败：${e instanceof Error ? e.message : String(e)}——文件面板已切到 ${root}`, "warn");
            },
          );
        },
        (e) => { notify(`切换失败：${e instanceof Error ? e.message : String(e)}`, "warn"); },
      );
    },
    [client, notify, onRootSwitched],
  );
  const onOpenOtherWorkspace = useCallback((): void => {
    // workspace-ux A2: the dialog rides the shared tauriInvoke seam
    // (three-tier resolve). No bridge at all → the CLI notice; a null pick
    // (user cancelled / the dialog threw / an empty string — the seam already
    // normalizes all three) stays silent: same split as the old inline call.
    if (resolveTauriInvoke() === undefined) {
      notify("浏览器模式无法选择目录 — 请通过命令行启动 wudao ui --dir <path>");
      return;
    }
    void tauriPickDirectory().then((path) => {
      if (path === null) return; // user cancelled
      switchPanelRoot(path);
    });
  }, [notify, switchPanelRoot]);

  // workspace-ux B3: the card's 切换 agent 目录 answer — ALWAYS clickable
  // (run-busy is the OP's business: idle applies now, busy queues; only the
  // click's own op is single-flighted). The landing notice is the DRIVER's
  // (history channel) — the web adds no receipt copy for either outcome; a
  // rejection keeps the card armed and answerable with the error notice.
  const rootSwitchInFlight = useRef(false);
  const onAgentRootSwitch = useCallback((): void => {
    const cardNow = rootCard;
    if (cardNow === null || rootSwitchInFlight.current) return;
    rootSwitchInFlight.current = true;
    void client.agentRootSwitch(cardNow.panelRoot).then(
      (r) => {
        rootSwitchInFlight.current = false;
        if (r?.applied === true) {
          setAgentRoot(cardNow.panelRoot); // local mirror; the status channel agrees on its next reply
          setRootCard(null); // the driver's history notice is the receipt
        } else {
          setRootCard({ ...cardNow, queued: true }); // busy: park until the run's settle seam
        }
      },
      (e: unknown) => {
        rootSwitchInFlight.current = false;
        notify(`切换 agent 工作目录失败：${e instanceof Error ? e.message : String(e)}`, "warn");
      },
    );
  }, [client, notify, rootCard]);

  // workspace-ux B3: the card's 保持现状 answer — the one outcome with a WEB
  // receipt (nothing moved server-side, so no driver notice exists to lean
  // on). The copy twins the driver's switch notice shape (basename + abs
  // path) so the two outcomes read as one pair.
  const onAgentRootKeep = useCallback((): void => {
    if (rootCard === null) return;
    const kept = rootCard.agentRoot;
    setRootCard(null);
    notify(kept !== "" ? `agent 工作目录保持不变 → ${pathName(kept)} (${kept})` : "agent 工作目录保持不变");
  }, [notify, rootCard]);

  return { panelRoot, agentRoot, bootRoot, rootCard, switchPanelRoot, onOpenOtherWorkspace, onAgentRootSwitch, onAgentRootKeep };
}
