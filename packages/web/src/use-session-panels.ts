// P5 T5.3 续（F2）外提：会话管理族（App.tsx 瘦身弧，纯搬家：状态/效应/动作
// 原样迁出，行为零变；解构名与渲染面原名一致保 JSX 零改）。内容：📋 弹框的
// 行集/回收站行集 + sessionsEpoch 重读纪元（rename/delete/restore/sessionName
// 变化/pet 刷新五触发者）+ activeName/heroRows/schedSessions 的同一趟 sessions
// 读（255 W2「零多余重读」钉）+ 选中/追问/空态双入口/清空/新对话六动作。
// 缝：resumeRows/resumeIntent 状态留 App（inputHidden 与 /resume 命令面在
// App），经 setResumeRows/setResumeIntent 回写；heroLatest（sessionVM 派生，
// 声明序在后的引用环）经 heroLatestRef latest-ref 缝（dropTabRef 同款 idiom）；
// onFollowUp 的泊车草稿 seed 经 followUpSeedRef 缝（useComposerDrafts 声明序
// 在后——same latest-ref reason）。
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { DriverStatus, LaneSnapshot, SessionRow, UiSnapshot, UiClient } from "./protocol.js";
import { pickLaneRoute, type LaneView, type SessionViews } from "./use-lane-view.js";
import { tauriListenEvent } from "./tauri-invoke.js";
import { WUDAO_PET_SESSIONS_REFRESH_EVENT } from "./pet/pet-frame.js";
import type { NotifyFn } from "./notice-variant.js";

/** 会话管理族的 App 缝状态（P5 T5.3 续自 App.tsx 外提，行为零变）。 */
export function useSessionPanels(opts: {
  readonly client: UiClient;
  readonly notify: NotifyFn;
  readonly status: DriverStatus | null;
  readonly lanes: Readonly<Record<string, LaneSnapshot>> | undefined;
  readonly connection: UiSnapshot["connection"];
  readonly view: LaneView;
  readonly views: SessionViews;
  readonly viewingMain: boolean;
  readonly viewedSessionId: string | null;
  readonly busy: boolean;
  readonly setViewLane: Dispatch<SetStateAction<string | null>>;
  readonly setResumeRows: Dispatch<SetStateAction<readonly SessionRow[] | null>>;
  readonly setResumeIntent: Dispatch<SetStateAction<"resume" | "followup">>;
  /** latest-ref 缝：sessionVM 的 heroLatest（声明序在 hook 后）——onResumeLatest
   * 调用时读现值（dropTabRef idiom，行为零变）。 */
  readonly heroLatestRef: { readonly current: { readonly id: string } | null };
  /** latest-ref 缝：onFollowUp 的泊车草稿 seed（useComposerDrafts 声明序在
   * hook 后）——App 每渲染回填，调用时读现值。 */
  readonly followUpSeedRef: { readonly current: () => void };
}): {
  readonly sessionPickerOpen: boolean;
  readonly setSessionPickerOpen: Dispatch<SetStateAction<boolean>>;
  readonly sessionRows: readonly SessionRow[] | null;
  readonly trashRows: readonly SessionRow[] | null;
  readonly sessionsEpoch: number;
  readonly activeName: string | null;
  readonly heroRows: readonly SessionRow[] | null;
  readonly schedSessions: readonly SessionRow[] | null;
  readonly onRenameSession: (id: string, name: string) => void;
  readonly onDeleteSession: (id: string) => Promise<boolean>;
  readonly onRestoreSession: (id: string) => Promise<boolean>;
  readonly onPickSession: (id: string) => void;
  readonly onFollowUp: (id: string) => void;
  readonly onResumeLatest: () => void;
  readonly onAskFromHistory: () => void;
  readonly performClear: (fresh?: boolean) => void;
  readonly onNewChat: () => void;
} {
  const {
    client, notify, status, lanes, connection, view, views, viewingMain, viewedSessionId,
    busy, setViewLane, setResumeRows, setResumeIntent, heroLatestRef, followUpSeedRef,
  } = opts;
  // M76-ux2 §3: the 📋 session picker — the open flag plus the ASYNC rows
  // (null while the sessions op is in flight; the picker renders 加载中…
  // instead of an empty lie).
  const [sessionPickerOpen, setSessionPickerOpen] = useState(false);
  const [sessionRows, setSessionRows] = useState<readonly SessionRow[] | null>(null);
  // ω99-283（续，标记见上）— 弹框回收站面的行集 + 纪元（null = 取数中/车道
  // 缺席 → 入口隐藏；恢复成功 bump trashEpoch → 就地重取）。与 sessionRows
  // 同款快照语义。
  const [trashRows, setTrashRows] = useState<readonly SessionRow[] | null>(null);
  const [trashEpoch, setTrashEpoch] = useState(0);

  // ω99-150: 侧栏行内重命名 — the ✎ rides the SAME /rename lane the TUI
  // repl speaks (client.submit); once it lands, sessionsEpoch bumps so the
  // sidebar re-reads the store (web carries no rename push event —
  // onSessionRenamed is the TUI lane). Driver semantics are honest v1:
  // /rename renames the CURRENT session, so a non-current row's ✎ GUIDES
  // (controller small-knife: without this guard the driver silently renames
  // the LIVE session while the receipt confirms the wrong object — the
  // inline-guard form follows the onOpenSearch busy-refusal precedent).
  const [sessionsEpoch, setSessionsEpoch] = useState(0);
  const onRenameSession = useCallback(
    (id: string, name: string): void => {
      // 0.5.11 — 「当前打开」按视图车道判（副车道会话此前被误拒）；/rename
      // 也随视图车道提交（命令落在该会话自己的驱动器上）。
      if (id !== viewedSessionId) {
        notify("命名只对当前打开的会话生效：先打开它再命名");
        return;
      }
      void client
        .submit(`/rename ${name}`, view.sid === null ? undefined : { sid: view.sid })
        .then(() => {
          setSessionsEpoch((e) => e + 1);
          notify(`会话已命名：${name}`);
        })
        .catch((e: unknown) => notify(`命名失败：${e instanceof Error ? e.message : String(e)}`, "warn")); // ω99-204: #1
    },
    [client, notify, viewedSessionId, view.sid],
  );

  // ω99-279（续，标记见上）— 弹框回收站式删除的 op 车道：确认后发 sessionDelete，
  // 应答分叉诚实回执（用户语，零实现术语）。deleted=true → sessionsEpoch++
  //（弹框列表态与侧栏/顶栏的重读缝同源收敛）；resolve true 让弹框自行
  // 重跑搜索查询（搜索态）。拒答（active=正在使用 / not-found=已删过）不
  // 重发不 bump——列表本来就没变。
  const onDeleteSession = useCallback(
    (id: string): Promise<boolean> =>
      client.sessionDelete(id).then(
        (r) => {
          if (r.deleted) {
            setSessionsEpoch((e) => e + 1);
            notify("已删除会话", "ok");
            return true;
          }
          if (r.reason === "active") notify("会话正在使用中，暂不能删除", "warn");
          else notify("没有找到这个会话（可能已删除）");
          return false;
        },
        (e: unknown) => {
          notify(`删除失败：${e instanceof Error ? e.message : String(e)}`, "warn");
          return false;
        },
      ),
    [client, notify],
  );

  // ω99-283（续，标记见上）— 弹框回收站恢复的 op 车道：点「恢复」发
  // sessionRestore，应答分叉诚实回执（用户语，零实现术语）。restored=true
  // → 双重取（sessionsEpoch++：弹框列表态与侧栏重读；trashEpoch++：回收站
  // 行集重读）+ resolve true 让弹框视图回主列表。拒答（target-exists=已
  // 存在同名会话 / not-found=回收站里已没有）不 bump 不重发——盘没变。
  const onRestoreSession = useCallback(
    (id: string): Promise<boolean> =>
      client.sessionRestore(id).then(
        (r) => {
          if (r.restored) {
            setSessionsEpoch((e) => e + 1);
            setTrashEpoch((e) => e + 1);
            notify("已恢复，回到列表可继续");
            return true;
          }
          if (r.reason === "target-exists") notify("已存在同名会话");
          else notify("回收站里已没有这条");
          return false;
        },
        (e: unknown) => {
          notify(`恢复失败：${e instanceof Error ? e.message : String(e)}`, "warn");
          return false;
        },
      ),
    [client, notify],
  );

  // ω99-255: #3 — 自动命名的 web 车道：触发器即状态面。sessionName 不是
  // 展示源（侧栏行名走 store 重读）——它是变化信号：跨帧比对（ref 防自激），
  // 变化才 bump 既有 sessionsEpoch，侧栏/顶栏名走 ω99-150/156 的既有重读缝
  // 自然收敛（零新组件零新 fetch 逻辑零新 op）。首帧只记录不 bump（boot/
  // resume 的名字不产生多余重读）；老 server 无字段（undefined≡null）恒静默；
  // 值不变零 bump（值不变零帧同族纪律）。
  const sessionNameSeenRef = useRef<{ name: string | null; armed: boolean }>({ name: null, armed: false });
  useEffect(() => {
    const seen = sessionNameSeenRef.current;
    const name = status?.sessionName ?? null;
    if (!seen.armed) {
      sessionNameSeenRef.current = { name, armed: true }; // 首帧只记录
      return;
    }
    if (name === seen.name) return; // 值不变/缺场——静默
    sessionNameSeenRef.current = { name, armed: true };
    setSessionsEpoch((e) => e + 1);
  }, [status?.sessionName]);

  // P0 二修 12-18 的第六触发者（切根 → 侧栏重取）随 P0-3 追加裁定 12-18
  //（第三条：列表恒全量）**整段退役**：列表不再按任何根过滤——contextRoot/
  // agentRoot 的跨帧变化与列表内容无关，重取是纯噪音（255 W2 零多余重读纪
  // 律反过来要求缺席；钉的反转见 p0-agentroot-sessions-refresh）。列表的新
  // 鲜度仍由其余触发者管：rename/delete/restore/sessionName/精灵刷新。

  // M85-final I-1 — 小精灵归档轮换的主窗刷新信号（spec §1 语义 A 的呈现
  // 缺口补口）：petNewSession 归档回执非 null 时主车道 sessionName 不动、
  // pet 帧无变化信号——已打开的侧栏不会重取，「精灵 · …」归档行要等某次
  // 无关操作才出现。relay（main.tsx 挂载，同窗）在回执后广播
  // WUDAO_PET_SESSIONS_REFRESH_EVENT，此监听 bump 既有 sessionsEpoch——
  // 侧栏/弹框沿 ω99-150/156/255 的同一重读缝收敛（第五个触发者，同款
  // additive 接一枪：零新组件零新 fetch 逻辑零新 op）。浏览器（listen →
  // null）静默降级——桌面桥在场才有信号。
  useEffect(() => {
    let dead = false;
    let off: (() => void) | null = null;
    void tauriListenEvent(WUDAO_PET_SESSIONS_REFRESH_EVENT, () => {
      setSessionsEpoch((e) => e + 1);
    }).then((unlisten) => {
      if (dead) unlisten?.();
      else off = unlisten;
    });
    return () => {
      dead = true;
      off?.();
    };
  }, []);

  // M76-ux2 §3: the picker's data — fetch the session rows on OPEN (not on
  // mount: the list is a snapshot for one open, and a pick replays the
  // session right after). A failure closes the picker with a notice; the
  // rows reset to null (加载中…) on every reopen.
  // ω99-279（续，标记见上）— deps 加 sessionsEpoch：删除成功的纪元 bump 让
  // 开着的弹框就地重读（删了的行消失）；初始 epoch=0 不触发，boot op 序
  //（op[0] 契约缝）不动。
  useEffect(() => {
    if (!sessionPickerOpen) return;
    setSessionRows(null);
    let cancelled = false;
    client
      .sessions()
      .then((rows) => {
        if (!cancelled) setSessionRows(rows);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setSessionPickerOpen(false);
        notify(`会话列表加载失败：${e instanceof Error ? e.message : String(e)}`, "warn");
      });
    return () => {
      cancelled = true;
    };
  }, [client, sessionPickerOpen, notify, sessionsEpoch]);

  // ω99-283（续，标记见上）— 回收站行集：弹框打开时取（与 sessions 同款
  // 打开时快照语义；恢复成功的 trashEpoch bump 让开着的弹框就地重取）。
  // 旧 server 无该 op → 拒答静默（trashRows 留 null，回收站入口隐藏——
  // 回归安全默认，弹框逐字节回 279/277 面）。
  useEffect(() => {
    if (!sessionPickerOpen) return;
    setTrashRows(null);
    let cancelled = false;
    client
      .sessionTrashList()
      .then((rows) => {
        if (!cancelled) setTrashRows(rows);
      })
      .catch(() => {
        /* 旧 server 拒答 → 车道缺席，入口隐藏 */
      });
    return () => {
      cancelled = true;
    };
  }, [client, sessionPickerOpen, trashEpoch]);

  // ω99-156: the CURRENT session's name — the driver owns it (/rename lane,
  // 150). App reads it at the same epochs the sidebar re-reads the store, so
  // every identity surface (topbar + statusbar) converges to the name the
  // user gave, from any entry (boot / typed /resume / picker pick / rename).
  // A listing miss or failure fails OPEN to the heuristic lanes below —
  // identity surfaces never break on a listing problem.
  // Placement: the brief pinned this next to sessionsEpoch (:886), but an
  // op-sending effect declared there fires BEFORE the connection-gated
  // bootstrap ops in the authOk commit (connection flips on the first state
  // frame) and steals the documented op[0] seam (listSlashCommands — see the
  // settingsStatus effect's comment). Declared AFTER every
  // connection-gated op effect, beside the picker's own sessions read — the
  // boot listing lands as op #4 and the seam stands.
  const [activeName, setActiveName] = useState<string | null>(null);
  // 小精灵会话弧 — 空态双入口的数据门（同一趟 sessions 读的第 4 个消费者：
  // activeName/schedSessions/行位之后顺手喂 hero——零新增 boot op、零新增读
  // 节拍，ω99-317「同一趟读顺手留给面板」同款范式；ui-review-r2 I8 的两次
  // mount 取数钉不动）。有可续会话才亮双入口；失败/空 → 零渲染（hero 字节
  // 同形）。
  const [heroRows, setHeroRows] = useState<readonly SessionRow[] | null>(null);
  // ω99-317 — schedSessions（activeName 那一趟 sessions 读顺手存的全量行——
  // 定时任务面板的会话名 join 用，零新增读节拍）。
  const [schedSessions, setSchedSessions] = useState<readonly SessionRow[] | null>(null);
  // ω99-286: #6 — 断点续跑的「当前会话未完成」位：与 activeName 同一趟
  // sessions 读（零新增 boot op、零新增读节拍——255 W2 的「帧推送零多余
  // 重读」钉住 busy 帧不是读信号，deps 保持原样），同一批行里找自己的行读
  // unfinished（?? false：旧 server 的行无此字段，永不 arm——能力缺席=
  // 面隐藏）。节拍恰是 activeName 的（会话切换 / sessionsEpoch bump）。run
  // 收尾后行位可能陈旧——不在读侧补（那正是 255 钉死的零多余重读面），
  // 点击时 op 回执收敛：started:false → 「没有需要继续的任务」toast，按钮
  // 已随点击解除（arm 单发）。
  // ω99-289: #4 — arm 记 mode（报告实名：`{sid, mode}` 单对象形）：
  // unfinished（286 中断面，文案/回执零漂移）/ errored（失败面——行
  // errored ?? false 同款容忍，横幅与回执按 mode 分语）。两行位互斥（判据
  // 形状自身保证），同趟读零新增节拍。
  // 多 driver 并发（09-17 用户令）：断点续跑/失败重试横幅退役——continueArm
  // 武装态随横幅一起退役（弹框「未完成」chip 面不受影响，它读行字段自渲染）。
  useEffect(() => {
    const sid = status?.sessionId;
    if (sid === undefined) return;
    let cancelled = false;
    void client
      .sessions()
      .then((rows) => {
        if (cancelled) return;
        const row = rows.find((r) => r.id === sid);
        setActiveName(row !== undefined && row.name !== undefined && row.name !== "" ? row.name : null);
        // ω99-317: 同一趟读顺手把全量行留给定时任务面板的会话名 join——
        // 零新增读节拍（255 W2 的「零多余重读」钉），节拍恰是本车道的。
        if (!cancelled) setSchedSessions(rows);
        // 小精灵会话弧：同一趟读喂空态双入口的数据门（见 heroRows 声明注）。
        if (!cancelled) setHeroRows(rows);
      })
      .catch(() => {
        if (!cancelled) setActiveName(null);
        if (!cancelled) setSchedSessions(null);
        if (!cancelled) setHeroRows([]); // 失败=空（双入口静默隐藏，零报错面）
      });
    return () => {
      cancelled = true;
    };
  }, [client, status?.sessionId, sessionsEpoch]);

  // 多 driver 弧 C → 用户裁定 2026-12-20（运行中切换会话）——侧栏点击四路
  // （pickLaneRoute）：主车道已持有→看主车道；某副车道已持有→看该车道（均
  // 零 op）；无人持有+主车道 busy→resume {id, sid} 开新车道（多任务并行）；
  // 无人持有+idle→resume {id} 进主车道。老 server（无 lanes）：保留原
  // busy 门 + 裸 resume 单车道路径，字节不变。
  const onPickSession = useCallback(
    (id: string) => {
      // 两路共用的判决分叉（ω99-225: #5 — occupied is actionable: name the
      // window to close or say wait; ok stays silent — the history frames
      // receipt the switch）。弧 C：车道路多一个拒答回退（回主视图）。
      const resumeNotify = (
        outcome: { readonly ok: true } | { readonly ok: false; readonly reason: "not_found" } | { readonly ok: false; readonly reason: "occupied"; readonly holderPid: number },
        onRefuse?: () => void,
      ): void => {
        if (outcome.ok) return;
        onRefuse?.();
        if (outcome.reason === "occupied") {
          notify(`会话正被另一个 wudao 进程（#${outcome.holderPid}）占用——请关闭旧窗口，或稍候重试`, "warn");
          return;
        }
        notify("会话不存在——可能已被删除");
      };
      const resumeFailed = (e: unknown): void => notify(`恢复会话失败：${e instanceof Error ? e.message : String(e)}`, "warn"); // ω99-202: #7（144 P1 词面更新：会话列表是点选面，无命令可回显）
      if (view.capable) {
        setResumeRows(null);
        // 用户裁定 2026-12-20（运行中切换会话）：侧栏点击四路——
        //   view-main：主车道已持有 → 纯视图回正（零 op）；
        //   view-lane：某挂载车道已持有 → 视图切到该车道（零 op）；
        //   open-lane：无人持有 + 主车道 busy → resume(id, sid) 开新车道，
        //     主任务后台照跑（◐ 徽标）——「运行中无法 切换会话」就此退役；
        //   main-switch：无人持有 + idle → resume(id)（12-19 主车道语义，
        //     SessionRuntime 重放 → chip 跟随）。
        // 12-19 chip bug 的真根因（呈现在视图层读主车道）由 T4 的视图状态
        // 源关死——本缝只管路由。
        const route = pickLaneRoute(status, lanes, id);
        if (route.kind === "view-main") {
          setViewLane(null);
          return;
        }
        if (route.kind === "view-lane") {
          setViewLane(route.laneId);
          return;
        }
        // 弧 C 纪律：open-lane/main-switch 的分岔读**主车道** busy（不随视角
        // 漂移——车道视图里 view.busy 是该车道的忙位，不能当主车道占用判据）。
        if (status?.busy === true) {
          // open-lane：主车道忙 → 开新车道承接（不拒绝——多任务并行核心）。
          setViewLane(route.laneId);
          void client.resume(id, route.laneId).then((outcome: { readonly ok: boolean }) => {
            resumeNotify(outcome as Parameters<typeof resumeNotify>[0]);
          }, resumeFailed);
          return;
        }
        setViewLane(null);
        void client.resume(id).then((outcome: { readonly ok: boolean }) => {
          resumeNotify(outcome as Parameters<typeof resumeNotify>[0]);
        }, resumeFailed);
        return;
      }
      // ui-review-r2 I2: the busy refusal the 📋 picker and the typed /resume
      // already apply at OPEN time — the sidebar row (and any picker that
      // outlived a run start) hits it here, at the seam every entry shares.
      if (busy) {
        notify("运行中无法 切换会话（任务进行中）", "warn", { transient: true });
        return;
      }
      setResumeRows(null);
      void client.resume(id).then((outcome: { readonly ok: boolean }) => {
        resumeNotify(outcome as Parameters<typeof resumeNotify>[0]);
        // 用户报障 12-19（chip 不跟随——最终根治）：resume 成功后开一个
        // **临时 SSE 连接**拉第一个状态帧（含正确 agentRoot），直接写
        // chip DOM。绕过 React 状态层和 op 端点（两者均有可靠性问题）。
        // 连接用完即关（拿到帧 or 3 秒超时）。500ms 延迟让引擎 settle。
        if (outcome.ok) {
          setTimeout(() => {
            try {
              const token = window.location.hash.slice(1);
              if (token === "") return;
              const es = new EventSource(`${window.location.origin}/events?t=${token}`);
              const done = (): void => { es.close(); };
              es.addEventListener("message", (e: MessageEvent<string>) => {
                try {
                  const d = JSON.parse(e.data) as { t?: string; state?: { agentRoot?: string } };
                  if (d.t === "state" && typeof d.state?.agentRoot === "string" && d.state.agentRoot !== "") {
                    const name = d.state.agentRoot.split("/").filter(Boolean).pop() ?? d.state.agentRoot;
                    const chip = document.querySelector(".chip.work .chip-label");
                    if (chip instanceof HTMLElement && chip.textContent !== name) {
                      chip.textContent = name;
                      chip.closest(".chip.work")?.setAttribute("title", d.state.agentRoot);
                    }
                    done();
                  }
                } catch { /* non-JSON frame — ignore */ }
              });
              setTimeout(done, 3000);
            } catch { /* SSE 不可用 — 事件+帧直读仍在 */ }
          }, 500);
        }
      }, resumeFailed);
    },
    [view.capable, status, lanes, busy, client, notify, setViewLane, setResumeRows],
  );

  // 小精灵会话弧 — 追问发射口：resumeFork（resume 的 fork 形 op——服务端字节
  // 复制原会话到全新 id 再 resume 副本，原会话永不改写）。成功后视图随主车
  // 道的 reset 帧自然切到副本；聚焦输入框（seed 语义=以当前 buffer 值重播+
  // focus——不打断未发送草稿——经 followUpSeedRef 缝回 App 的泊车草稿），
  // 收据话术收益向（不露 fork/副本实现词）。老服务端（无该 op）→ 干净拒答
  // err → 失败 toast（入口不隐藏，桌面端捆绑当前 server 必有；独立旧 server
  // 的降级面留此收据）。
  const onFollowUp = useCallback(
    (id: string) => {
      setResumeRows(null);
      void client.resumeFork(id).then(
        (outcome) => {
          if (outcome.ok) {
            setViewLane(null); // fork 永远落在主车道——视图切回主车道跟随副本
            notify("已基于这段对话开了新篇——直接输入你的问题，原对话保持不变");
            followUpSeedRef.current();
            return;
          }
          if (outcome.reason === "busy") {
            notify("任务进行中——等它跑完再追问", "warn");
            return;
          }
          if (outcome.reason === "occupied") {
            notify(`会话正被另一个 wudao 进程（#${outcome.holderPid}）占用——请关闭旧窗口，或稍候重试`, "warn");
            return;
          }
          notify("会话不存在——可能已被删除");
        },
        (e: unknown) => notify(`追问失败：${e instanceof Error ? e.message : String(e)}`, "warn"),
      );
    },
    [client, notify, setViewLane, setResumeRows, followUpSeedRef],
  );

  // 小精灵会话弧 — 空态双入口：①继续上次会话=既有选中通路（onPickSession
  // 的 busy 门/占用回执原样复用）；②从历史会话提问=装载选择器（followup
  // 意图——拣选走 onFollowUp 的 fork 流）。装载失败/空列表各给安静回执。
  // heroLatest 经 latest-ref 缝读现值（sessionVM 声明序在本 hook 后——
  // dropTabRef idiom，行为零变）。
  const onResumeLatest = useCallback((): void => {
    if (heroLatestRef.current !== null) onPickSession(heroLatestRef.current.id);
  }, [onPickSession, heroLatestRef]);
  const onAskFromHistory = useCallback((): void => {
    if (busy && !view.capable) {
      notify("运行中无法 切换会话（任务进行中）", "warn", { transient: true });
      return;
    }
    void client
      .sessions()
      .then((rows) => {
        if (rows.length === 0) {
          notify("暂无可追问的会话");
          return;
        }
        setResumeIntent("followup");
        setResumeRows(rows);
      })
      .catch((e: unknown) => notify(`打开会话列表失败：${e instanceof Error ? e.message : String(e)}`, "warn"));
  }, [busy, view.capable, client, notify, setResumeIntent, setResumeRows]);

  // ui-review-r2 C1: the ONE clear path every confirm rides (typed /clear's
  // ClearConfirm, the + button's NewChatConfirm) — and, since ω99-276, the
  // buddy sidebar's 新对话 rides it DIRECTLY (fresh=true, no confirm).
  // The old typed-/clear arm wiped only the VIEW while the driver kept the
  // whole conversation — the next submit silently carried the "cleared"
  // context to the model. Now the confirm goes to the DRIVER through the
  // submit wire (a "frontend" outcome = the driver defers the render to us,
  // so the view wipe IS the clear; any other outcome leaves the view to the
  // driver's own history-reset frame), and the local clearView() fallback
  // covers only the wire that cannot take the op (offline / refused).
  // ω99-276（续，标记见上）— fresh=true 是「新对话」叙事档：/clear 在
  // driver 侧轮转 session id = 开出全新空会话，原会话文件不动、仍在侧栏
  // 列表随时切回——收据话术换成「已开启新会话…原会话已保留在列表」；
  // fresh=false（显式 /clear 确认路径）字面零漂移（components/
  // ui-review-r4 的收据钉在案）。
  const performClear = useCallback(
    (fresh = false): void => {
      const head = fresh ? "已开启新会话" : "历史已清空";
      const tail = fresh ? "原会话已保留在列表，随时点开切回" : "已保存的历史仍在磁盘，可从会话列表恢复"; /* 144 P1：/resume 出清 */
      const wipeView = (receipt: string): void => {
        client.clearView();
        views.filterNotes(view.key, () => false);
        notify(receipt);
      };
      if (connection !== "connected") {
        // 弧 C：clearView 只清主车道视图——车道视图离线时诚实拒答，不误清主视图。
        if (!viewingMain) {
          notify(`（${head} —— 离线且副车道无法本地清空；${tail}）`);
          return;
        }
        wipeView(`（${head} —— 离线：仅重置了视图；${tail}）`);
        return;
      }
      void client.submit("/clear", view.sid === null ? undefined : { sid: view.sid }).then(
        (outcome) => {
          // M80 landed the driver's real /clear arm: "cleared" means the DRIVER
          // wiped the conversation and rotated the session id (its history
          // reset frame owns the view; the epoch re-seeds the watchers) — the
          // receipt says fresh session. "frontend" is the OLDER server's defer
          // (no driver arm existed): the view wipe IS the clear there, and the
          // receipt keeps the humbler view-reset wording.
          if (outcome === "cleared") {
            notify(`（${head} —— 全新会话；${tail}）`, "ok");
          } else if (outcome === "frontend") {
            wipeView(`（${head} —— 仅重置了视图；${tail}）`);
          }
          // Any other outcome: the driver refused the clear itself (e.g. "notice"
          // — a run in flight) and its own notice already said why; the view
          // stays exactly as it is.
        },
        (e: unknown) => {
          wipeView(`（${head} —— 清空未被接受：${e instanceof Error ? e.message : String(e)}；仅重置了视图）`); /* 144 P1：/clear 出清 + 括注全角 */
        },
      );
    },
    [client, notify, connection, views, view.key, view.sid, viewingMain],
  );

  // M78-buddy §2 → ω99-276 直通：busy 拒绝保留（措辞改新对话叙事）；确认
  // 弹窗环节退役——点按即 performClear(true)（/clear → driver 轮转 session
  // id = 直接切到新的空会话；旧会话留在列表可随时恢复）。
  const onNewChat = useCallback((): void => {
    // 多 driver 并发（09-17 用户令「运行中创建新会话不该调 /clear」）：
    // 主车道忙时开新车道（新 session id + resume 到该车道），/clear 只
    // 用于闲时从主车道原地轮转。老 server 保留旧 busy 门。
    if (busy && view.capable) {
      const newId = `wudao-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;
      const sid = `L-${newId}`;
      setViewLane(sid);
      void client.resume(newId, sid).catch((e: unknown) => {
        setViewLane(null);
        notify(`新会话创建失败：${e instanceof Error ? e.message : String(e)}`, "warn");
      });
      return;
    }
    if (busy && !view.capable) {
      notify("任务进行中，稍后再开新对话", "warn");
      return;
    }
    performClear(true);
  }, [busy, notify, performClear, view.capable, client, setViewLane]);

  return {
    sessionPickerOpen, setSessionPickerOpen, sessionRows, trashRows, sessionsEpoch,
    activeName, heroRows, schedSessions,
    onRenameSession, onDeleteSession, onRestoreSession,
    onPickSession, onFollowUp, onResumeLatest, onAskFromHistory, performClear, onNewChat,
  };
}
