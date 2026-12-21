// P5 T5.3 外提（App.tsx 瘦身弧，纯搬家）——工作区双根族（workspace-ux
// B1/B2/B3 + 138）：panelRoot 显示镜像（panelRootSet 回执真相源 + touched
// 防回冲）、agentRoot/bootRoot 镜像、connect 时 agentRootStatus 读、排队
// 切换的 settle 盯梢、切换/保持现状两答。
// P0-3 用户裁定 12-18（工作区=会话配置）：chip 的选目录链改「纯上下文切换」
// ——panelRootSet + contextRootSet（上下文根：列表过滤根+新会话默认根），
// **不再直发 agentRootSwitch**；有会话打开时（movedSessionRoot=false）武装
// 「会话跟随」确认卡，卡的「切换」答才是 agentRootSwitch（显式改绑通道，
// 原语义保留：append agent_root + 移活根）。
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
  /** 2026-12-20 运行中切换会话弧——视图源根（看谁读谁：主车道视图=主
   *  status.agentRoot；车道视图=lanes[sid].agentRoot，use-lane-view 派生）
   *  与视图车道的 op 寻址 sid（null=主车道）。chip 显示与确认卡落点随视图。 */
  readonly viewAgentRoot: string | undefined;
  readonly viewSid: string | null;
  /** 主车道 busy（弧 C：不随视角漂移——settle 盯哨读主车道位）。 */
  readonly mainBusy: boolean;
  /** 面板根落定的连带清理（viewer tabs/Ctrl+P 索引/agent-modified 标记——
   *  它们命名旧根相对路径，App 的 IDE 面板族拥有）。 */
  readonly onRootSwitched: () => void;
}

/** 工作区双根族的 App 缝（P5 T5.3 自 App.tsx 外提，行为零变）。 */
export function useWorkspaceRoots(input: WorkspaceRootsInput) {
  const { client, notify, connection, status, mainBusy, onRootSwitched, viewAgentRoot, viewSid } = input;
  // workspace-ux B1: the file panel's VIEW root — the tree-top switcher's
  // label/tooltip source and the FileTree's remount key. Starts at the
  // placeholder (the connect-time agentRootStatus resolves the real root);
  // a pick moves it through panelRootSet's receipt. The touched ref keeps a
  // reconnect's status reply from clobbering a live pick — once the user
  // moved the panel, only the next pick moves it again.
  const [panelRoot, setPanelRoot] = useState(WORKSPACE_LABEL);
  const panelRootTouched = useRef(false);
  // workspace-ux B3: the agent root's local mirror + the transient confirm
  // card. 用户裁定 12-19（chip 直读 status）后本 state 退为**占位镜像**——
  // 只在连接前/断连（status=null，显示值回落到它）与显式写点（连接期
  // agentRootStatus 读、空对话上下文落定、agentRootSwitch 回执）各说各话；
  // 帧不回写它。显示真值在下方 frameAgentRoot 派生。The card itself is
  // armed by a successful panelRootSet pick and answered exactly once
  // (切换 / 保持现状 / the queued switch's settle) — plain state, so a
  // reconnect, an ask takeover, or a mode swap can only re-render it, never
  // drop the decision.
  const [localAgentRoot, setLocalAgentRoot] = useState("");
  // 138 续（2026-11-03 用户令「下拉列表给一个默认空间的选项」）：boot 根
  //（会话锚）的显示镜像——「默认空间」钉项的落点，切走后一键回默认。
  const [bootRoot, setBootRoot] = useState("");
  // 12-20 复发修：卡带**归属车道 sid**（null=主车道）——armed/排队中的卡只在
  // 归属视图显示（切换到别的会话不再满屏提示）；settle 盯归属车道的忙位。
  const [rootCard, setRootCard] = useState<{
    readonly panelRoot: string;
    readonly agentRoot: string;
    queued: boolean;
    readonly sid: string | null;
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
        if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setLocalAgentRoot(r.agentRoot);
        if (typeof r?.bootRoot === "string" && r.bootRoot !== "") setBootRoot(r.bootRoot);
        if (panelRootTouched.current) return;
        if (typeof r?.panelRoot === "string" && r.panelRoot !== "") setPanelRoot(r.panelRoot);
      })
      .catch(() => { /* placeholder stays — display-only */ });
    return () => {
      cancelled = true;
    };
  }, [client, connection]);

  // 用户裁定 12-19（chip 直读 status）：agentRoot 的显示值从「帧 →
  // useEffect → setAgentRoot(state)」的中间 state 派生改为**渲染期直接从
  // status 帧派生**——chip 与 SSE 帧同拍，不经 useEffect 的二次 dispatch
  // （React 批处理/时序缝隙消除）。引擎侧 resume 重放 / applyAgentRoot /
  // 轮换对齐都写 agentWorkspaceRoot 并 emit 状态帧（DriverStatus.agentRoot
  // 镜像），帧就是实时真值。跨帧纪律沿 ω99-255：非空串才有效（老服务端
  // absent 静默、空串静默——回落占位镜像）；帧只喂 agent 根——panelRoot
  // 的真相源仍是 panelRootSet 回执 + touched 防回冲，bootRoot 状态帧不携
  // 带（连接期读不变）。
  // 2026-12-20 视图源：车道视图读车道自己的根（undefined=字段缺席——老
  // server 车道/首帧前，回落主车道帧再回落占位镜像）。
  const frameAgentRoot = viewAgentRoot ?? status?.agentRoot;
  const agentRoot = typeof frameAgentRoot === "string" && frameAgentRoot !== "" ? frameAgentRoot : localAgentRoot;

  // 用户报障 12-19 终极根治（React 渲染管线瓶颈）：1 秒轮询 SSE 快照
  // 直接写 chip DOM。React 的 useSyncExternalStore → App → ChatColumn →
  // InputBox → Chip 管线经六层修法（帧直读/sessionId watcher/事件/DOM
  // 强写/SSE-force/anti-revert）均未解——MutationObserver 证实 chip DOM
  // 在会话切换后从未被 React 触碰。轮询是唯一可靠通道。
  useEffect(() => {
    if (connection !== "connected") return;
    const tick = (): void => {
      try {
        const snap = client.getSnapshot();
        // 12-20 视图源轮询：车道视图写车道自己的根（主车道行为不变——12-19
        // 终修教训的 DOM 直写保底保留，只是源头跟视图）。
        const root = viewSid !== null ? snap?.lanes?.[viewSid]?.agentRoot : snap?.status?.agentRoot;
        if (typeof root === "string" && root !== "") {
          const name = root.split("/").filter(Boolean).pop() ?? root;
          const chipLabel = document.querySelector(".chip.work .chip-label");
          if (chipLabel instanceof HTMLElement && chipLabel.textContent !== name) {
            chipLabel.textContent = name;
            chipLabel.closest(".chip.work")?.setAttribute("title", root);
          }
          if (root !== localAgentRoot) setLocalAgentRoot(root);
        }
      } catch { /* snapshot read failure — retry next tick */ }
    };
    const id = setInterval(tick, 1000);
    tick();
    return () => clearInterval(id);
  }, [client, connection, viewSid]);

  // 用户报障 12-19（chip 不跟随——SSE 帧丢失确认）：resume 完成后
  // use-session-panels 发 `wudao:session-switched` 事件（HTTP op 回执，
  // 不依赖 SSE 帧投递）——监听并主动拉 agentRootStatus 刷新 chip。
  useEffect(() => {
    if (connection !== "connected") return;
    const handler = (): void => {
      client
        .agentRootStatus()
        .then((r) => {
          if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setLocalAgentRoot(r.agentRoot);
        })
        .catch(() => { /* next event retries */ });
    };
    window.addEventListener("wudao:session-switched", handler);
    return () => {
      window.removeEventListener("wudao:session-switched", handler);
    };
  }, [client, connection]);

  // 用户报障 12-19（chip 不跟随——E2E 复现确认）：status 帧的 agentRoot
  // 更新可能因 React 渲染批处理/引用比较而不触发 chip 重渲。sessionId
  // 变化是会话切换的铁信号——直接在此主动拉 agentRootStatus（op 返回
  // 当前真值，不依赖帧投递），确保 localAgentRoot 同步。双保险：帧直读
  // （上方 frameAgentRoot）+ sessionId 变化主动拉。
  useEffect(() => {
    if (connection !== "connected") return;
    const sid = status?.sessionId;
    if (typeof sid !== "string" || sid === "") return;
    let cancelled = false;
    client
      .agentRootStatus()
      .then((r) => {
        if (cancelled) return;
        if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setLocalAgentRoot(r.agentRoot);
      })
      .catch(() => { /* 下次 sessionId 变化重试 */ });
    return () => {
      cancelled = true;
    };
  }, [status?.sessionId, client, connection]);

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
    // 12-20 复发修：排队盯**归属车道**的忙位（卡是哪条车道 armed 的，等它
    // 跑完——主车道位只对 sid=null 的卡有意义）。
    const ownerBusy = rootCard.sid === null
      ? mainBusy
      : (client.getSnapshot().lanes?.[rootCard.sid]?.busy ?? false);
    if (status === null || ownerBusy) return;
    let cancelled = false;
    client
      .agentRootStatus()
      .then((r) => {
        if (cancelled) return;
        if (typeof r?.agentRoot === "string" && r.agentRoot !== "") setLocalAgentRoot(r.agentRoot);
        if (typeof r?.bootRoot === "string" && r.bootRoot !== "") setBootRoot(r.bootRoot);
        if (r?.aligned === true) setRootCard(null);
      })
      .catch(() => { /* stay queued — the next status frame retries */ });
    return () => {
      cancelled = true;
    };
  }, [client, status, mainBusy, rootCard]); // lanes 经 getSnapshot 现读

  // workspace-ux B1/137 → P0-3 用户裁定 12-18（工作区=会话配置）：选目录 =
  // **纯上下文切换**——panelRootSet（文件面板视图根，busy-safe 原样）+
  // contextRootSet（上下文根：会话列表过滤根 + 新会话默认根）。137 时代的
  // 「一次点击两个根一起动」（直发 agentRootSwitch）退役：有会话打开时它
  // 会隐式改写会话的绑定根——裁定禁止。新链路的会话面语义：
  //   - movedSessionRoot=true（空对话/boot-adopt 形）：活根已随上下文落定，
  //     agentRoot 镜像同步，零确认卡（两根本就一起动）；
  //   - movedSessionRoot=false（有会话打开——乙）：会话根未动（工具目录留
  //     在原根跑），agentRoot 镜像保持，武装「会话跟随」确认卡——卡的
  //     「切换」答 = agentRootSwitch（显式改绑通道，原语义保留），「保持现
  //     状」答 = 关卡。回执述上下文切换（会话仍在 X 运行），不再述「agent
  //     工作目录已跟随」（那是确认卡路径的回执语义）。
  const switchPanelRoot = useCallback(
    (path: string): void => {
      void client.panelRootSet(path).then(
        (r) => {
          const root = typeof r?.root === "string" && r.root !== "" ? r.root : path;
          panelRootTouched.current = true;
          setPanelRoot(root); // the receipt is the truth — a later status reply can't reset it
          onRootSwitched(); // viewer tabs/Ctrl+P 索引/agent-modified 标记名旧根路径——App 侧连带清理
          void client.contextRootSet(root).then(
            (cr) => {
              if (cr?.movedSessionRoot === true) {
                setLocalAgentRoot(root); // 空对话：活根随上下文落定——占位镜像同步，零确认卡（显示值同拍的帧随后即到）
                notify(`工作区已切换 → ${root}`);
                return;
              }
              // 有会话打开：纯上下文已落，会话根未动——确认卡接管显式改绑。
              notify(`工作区上下文已切换 → ${root}——当前会话仍在原工作区运行，可在确认卡中选择跟随`);
              setRootCard({ panelRoot: root, agentRoot, queued: false, sid: viewSid });
            },
            (e) => {
              notify(`工作区上下文切换失败：${e instanceof Error ? e.message : String(e)}——文件面板已切到 ${root}`, "warn");
            },
          );
        },
        (e) => { notify(`切换失败：${e instanceof Error ? e.message : String(e)}`, "warn"); },
      );
    },
    [client, notify, onRootSwitched, agentRoot],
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

  // workspace-ux B3 → P0-3（12-18 工作区=会话配置）：确认卡「会话跟随」的
  // 「切换」答 = agentRootSwitch——**显式改绑**通道（append agent_root +
  // 移活根，原语义保留；用户「可任意切换会话的工作空间」的入口）。ALWAYS
  // clickable（run-busy is the OP's business: idle applies now, busy queues;
  // only the click's own op is single-flighted）。The landing notice is the
  // DRIVER's（「agent 工作目录已切换」——它确实移了会话的工作目录）——
  // the web adds no receipt copy for either outcome; a rejection keeps the
  // card armed and answerable with the error notice.
  const rootSwitchInFlight = useRef(false);
  const onAgentRootSwitch = useCallback((): void => {
    const cardNow = rootCard;
    if (cardNow === null || rootSwitchInFlight.current) return;
    rootSwitchInFlight.current = true;
    void client.agentRootSwitch(cardNow.panelRoot, cardNow.sid === null ? undefined : cardNow.sid).then(
      (r) => {
        rootSwitchInFlight.current = false;
        if (r?.applied === true) {
          setLocalAgentRoot(cardNow.panelRoot); // local mirror; the status channel agrees on its next reply（chip 跟随后续帧）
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

  // P0-3（12-18 工作区=会话配置）：卡的「会话留在原工作区」答——the one
  // outcome with a WEB receipt（nothing moved server-side beyond the context
  // switch that already landed, so no driver notice exists to lean on）。语
  // 义=乙：当前对话保持打开、继续在自己的绑定根跑；上下文（列表/新会话默
  // 认根）已在 chip 那步切走。
  const onAgentRootKeep = useCallback((): void => {
    if (rootCard === null) return;
    const kept = rootCard.agentRoot;
    setRootCard(null);
    notify(kept !== "" ? `当前会话仍在这个工作区运行 → ${pathName(kept)} (${kept})——列表与新会话已按新上下文` : "当前会话仍留在原工作区——列表与新会话已按新上下文");
  }, [notify, rootCard]);

  return { panelRoot, agentRoot, bootRoot, rootCard: rootCard !== null && rootCard.sid === viewSid ? rootCard : null, switchPanelRoot, onOpenOtherWorkspace, onAgentRootSwitch, onAgentRootKeep };
}
