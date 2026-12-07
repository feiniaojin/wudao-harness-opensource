// ω99-291 — 宠物应用组件（状态核心 + 组合）。从 main.tsx 单体拆出的第三件：
// machine/frame/chat/awaiting/inputOpen/layout 六态在此归账；信号层
// （signals.ts）与交互层（interaction.ts）的 hook 按总线注册序组合——
// usePetStateFrames 必须是最后一个信号 hook（pet-root 的 harness 取最末
// transformCallback 注册为 state handler，序变=测试面崩）。对
// ../tauri-invoke.js 零 import（omega99-291 钉的缝：总线接线只在 signals，
// 直接操纵只在 interaction）。渲染体从 main.tsx 逐字搬运（278 ② 的
// display/pokeEpoch/poked/pet-expr 钉仍在渲染面）。
import { useEffect, useMemo, useRef, useState } from "react";
import { initialPetMachineState, stepPetMachine } from "./pet-state.js";
import { petFrameToInput } from "./pet-frame.js";
import type { PetFrame } from "./pet-frame.js";
import { PET_SKINS } from "./skins/index.js";
import { PetSprite } from "./PetSprite.js";
import { Bubble } from "./Bubble.js";
import type { PetLayoutMode } from "./Bubble.js";
import { applyFrame, emptyPetChat, mergeChat, pushTurn } from "./pet-chat.js";
import { usePetBrainSignal, usePetDeliverySignal, usePetHistorySignal, usePetLayoutSync, usePetSelectionSignal, usePetSkinSignal, usePetSpokeSignal, usePetStateFrames, usePetThemeSignal, usePetToastSignal } from "./signals.js";
import { usePointerInteraction, useWakeNudge } from "./interaction.js";
import { mountPetFileIngest } from "../pet-drop.js";
import { appendChips, rejectionNoticeText, removeChip } from "./pet-files.js";
import type { PetChipState } from "./pet-files.js";

/** The pet app: the machine + the pointer layer + the bubble (ω99-99). The
 *  machine steps on every wudao-pet-state frame the MAIN window's relay
 *  emits (the pet itself never opens a WS); the bubble streams answerTail
 *  and opens into an input on a CLICK (not a drag). drag never enters the
 *  machine: the pointer layer overrides the rendered display and restores
 *  the machine's value on release (the boundary note in pet-state.ts).
 *  ω99-145 wake nudge rides visibilitychange: a hidden→visible transition
 *  remounts the sprite (motionEpoch key) — the pet never freezes itself
 *  (常活, 用户令 09-07). If the frames stop, the pet holds its last
 *  display — accepted P0 behavior, nothing is invented locally. */
export function PetApp() {
  // --- 状态核心（PetApp 自有域） ---------------------------------------------
  const [machine, setMachine] = useState(initialPetMachineState);
  const [frame, setFrame] = useState<PetFrame | null>(null);
  const [inputOpen, setInputOpen] = useState(false);
  // ω99-196 — 窗口形态机：Bubble 上抛 mode → set_pet_layout（接线在
  // signals 的 usePetLayoutSync）。挂载首帧 compact（幂等：Rust 启动已预
  // 收缩，此处兜住「窗口曾在 bubble/answer 形态下被杀」的恢复边角）。
  const [layoutMode, setLayoutMode] = useState<PetLayoutMode>("compact");
  // ω99-201: #3 — 迷你聊天窗本地态（用户令 09-08：发送即时反馈 + 回答与
  // 输入同窗）：chat=transcript（≤3 轮，applyFrame/pushTurn 纯规则归账，
  // 服务器协议零改）；awaiting=发送后首帧前的本地旗（「思考中…」即时
  // 通路①——不等帧；任何帧到达即清，之后由 livePending 的活格推导接力）。
  const [chat, setChat] = useState(emptyPetChat);
  const [awaiting, setAwaiting] = useState(false);
  // M-UX —— 说话泡状态（声明随 pet-file-command 接线前移；消费 effect 仍在
  // turns 之后——块序见彼处注释）。拒绝回执复用这条 30s TTL 通道。
  const [spoken, setSpoken] = useState<{ text: string } | null>(null);
  const spokenArmed = useRef(false);
  const lastSpokenText = useRef<string>("");
  // pet-file-command v1 —— 拖入文件 chips（图片轨读字节/文档轨进 inbox 的
  // 呈现面，Bubble 只投影）。chipsRef 与 state 同步（渲染期赋值——
  // onBatch 闭包读 ref 不读 state，连击拖入各批在最新轨道上累加）。
  const [chips, setChips] = useState<PetChipState>({ images: [], files: [] });
  const chipsRef = useRef(chips);
  chipsRef.current = chips;
  // 修复环 I-1 —— 拒绝的内联回执（input 态输入面呈现；与说话泡同源——
  // 文本出自 rejectionNoticeText，两通道共享一个事实源）。生命周期：新批
  // 全成即清、发送（onChipsCleared）即清；关窗场景 spoken 照旧（形态机
  // 不动）。终审 F2：图片独走（空文本+仅图片 Enter）的提示同走此通道
  // （Bubble onRejectNote 上抛——命令是发送单元，图片必须随一句话走）。
  const [rejectNote, setRejectNote] = useState<string | null>(null);

  // pet-file-command v1 —— 宠物窗自消费 pet-file-drop（Task 7 后唯一消费
  // 线，主窗旧消费面已退役）：分类 → 图片 read_dropped_file / 文档
  // import_dropped_file → onBatch。拖入即弹输入框；拒绝回执双通道（修复环
  // I-1）：input 态内联小字（rejectNote）+ 说话泡 30s TTL（关窗场景）——
  // 文案同源 rejectionNoticeText（修复环 I-2：kind→文案单一事实源，表驱动
  // 钉在 pet-files.test.ts）。位置纪律：本 effect 必须声明在信号层之前——
  // pet-root 的 harness 取最末 transformCallback 注册为 state handler，
  // ingest 监听序变=该测试面崩（usePetStateFrames「殿后」契约）。接缝纪律
  // （omega99-291 钉①：PetApp 对 ../tauri-invoke.js 零 import）——invoke/
  // listen 的生产默认值封在 pet-drop.ts 里，这里只传 onBatch。
  useEffect(
    () =>
      mountPetFileIngest({
        onBatch: (batch, rejected) => {
          setInputOpen(true);
          const r = appendChips(chipsRef.current, batch);
          chipsRef.current = r.state; // v1.1：同拍连批预同步（setChips 的重渲前，
          //   下一批 onBatch 读到的 ref 已是本批结果——连击拖入不再后批覆盖前批）
          setChips(r.state);
          if (rejected.length > 0 || r.rejected > 0) {
            const text = rejectionNoticeText(rejected[0]?.kind);
            setSpoken({ text });
            setRejectNote(text);
          } else {
            setRejectNote(null); // 新批全成——旧回执失效
          }
        },
      }),
    [],
  );

  // --- 信号层（hook 调用序=总线注册序；state 帧殿后——pet-root 契约） -------
  const { delivery, clearDelivery } = usePetDeliverySignal();
  // M-Fly L12 —— 脑波（精灵脑光点：唤醒驱动亮度/呼吸速率）。
  const { brain } = usePetBrainSignal();
  const { selection, clearSelection } = usePetSelectionSignal();
  const skinId = usePetSkinSignal();
  // ω99-196 — 窗口形态机（layoutSync 无总线注册，插位不占信号序）：Bubble
  // 上抛 mode → set_pet_layout。挂载首帧 compact（幂等：Rust 启动已预收缩，
  // 此处兜住「窗口曾在 bubble/answer 形态下被杀」的恢复边角）。
  // 力量形态（2026-11-05）：skinId 进依赖——换肤即时重应用当前 mode，Rust
  // 按新肤解析 compact 高度（power 120 / 其余 84），窗随形象长高。
  usePetLayoutSync(layoutMode, skinId);
  // ω99-237 — toast 的被拒轮回滚（stable setter only——首渲染捕获即安全）：
  // 弹掉末位 live 活格 + 清 awaiting（被拒的轮永无来帧，不回滚就是一行
  // 永久的假「思考中…」）。
  const toast = usePetToastSignal(() => {
    setAwaiting(false);
    setChat((c) => {
      const last = c.turns.length > 0 ? c.turns[c.turns.length - 1] : undefined;
      if (last === undefined || !last.live) return c;
      return { turns: c.turns.slice(0, -1) };
    });
  });
  const { history, requestHistory, clearHistory } = usePetHistorySignal();
  usePetThemeSignal();
  // 2026-12-03 §3 — 推送制主路：说话帧直达弹泡，不依赖重拉史（监听住
  //  signals——omega99-291 缝①，此处只供 handler）。lastSpokenText 与旧拉
  //  制链共享判重（史回执同文不重弹）；spokenArmed 由推送消费（本轮已弹，
  //  旧链不再判）。
  usePetSpokeSignal((text) => {
    lastSpokenText.current = text;
    spokenArmed.current = false;
    setSpoken({ text });
  });
  usePetStateFrames((f) => {
    setFrame(f);
    setMachine((m) => stepPetMachine(m, petFrameToInput(f), Date.now()));
    setChat((c) => applyFrame(c, f)); // ω99-201: 帧归账进 transcript 活格
    setAwaiting(false); // ω99-201: 首帧到达——本地 awaiting 旗退役
  });

  // --- 交互层 -----------------------------------------------------------------
  const motionEpoch = useWakeNudge(requestHistory);
  const { dragging, releaseFlash, pokeEpoch, pokeFlash, pokeExpr, onPointerDown } = usePointerInteraction({ inputOpen, setInputOpen });

  const figure = PET_SKINS[skinId].component;

  // --- 输入会话与史拉取的边沿（PetApp 自有域的效应） --------------------------

  // ω99-143：失焦自动收起输入——用户点了别处（主窗/其它 app）即视为放弃，
  // always-on-top 气泡不钉屏。关闭通路自此三条皆不依赖键盘焦点（取消按钮/
  // 再点宠物/失焦；Esc 仅在宠物窗仍持焦时可用）。
  useEffect(() => {
    if (!inputOpen) return;
    const onBlur = (): void => setInputOpen(false);
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  }, [inputOpen]);

  // ω99-271 — 拉取沿②开沿：inputOpen 置 true（用户点开聊天面）时 refetch——
  // 正要被读的就是史。StrictMode 双挂载会多发一发，读幂等无害。
  useEffect(() => {
    if (inputOpen) requestHistory();
  }, [inputOpen]);

  // ω99-271 — 拉取沿③落定沿：busy true→false（run 刚结束——本轮此刻才进
  // pet.jsonl，回执把完整问答带回来，替换掉流式尾窗归账的截断版）。
  const frameBusy = frame?.busy ?? false;
  const prevFrameBusy = useRef(false);
  useEffect(() => {
    if (prevFrameBusy.current && !frameBusy) {
      requestHistory();
      spokenArmed.current = true; // M-UX 说话泡：下降沿置位（见下方消费 effect）
    }
    if (frameBusy) spokenArmed.current = false; // 新轮开跑：撤防（旧轮错过就错过）
    prevFrameBusy.current = frameBusy;
  }, [frameBusy]);

  // --- 派生与回调 ---------------------------------------------------------------

  // ω99-201 — onPetTurn（宠物源轮入账 + 置 awaiting）与 livePending 派生：
  // awaiting（发送后首帧前）|| 末位活格有问无答且帧 busy（推理期）——两条通路
  // 合成「思考中…」的完整覆盖；主窗轮（q=""的兜底格或无格）天然不置
  // livePending（D8：主窗工作时宠物只有精灵动画，不弹独立思考中形态）。
  const onPetTurn = (d: string): void => {
    setChat((c) => pushTurn(c, d));
    setAwaiting(true);
  };
  // ω99-271 — 显示层转写 = 本地 chat ∥ 完整史 的纯合并（史在场则升级匹配轮
  // 为全文；缺席照旧本地）。livePending 也读合并末位：史里已落定的轮拿全文
  // 后 a≠""，思考中旗自然熄灭——不靠帧冻结先到。
  const turns = useMemo(
    () => (history === null ? chat.turns : mergeChat(history, chat).turns),
    [history, chat],
  );
  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : undefined;
  const livePending =
    awaiting ||
    (lastTurn !== undefined && lastTurn.live && lastTurn.q !== "" && lastTurn.a === "" && (frame?.busy ?? false) === true);

  // M-UX —— 说话泡消费（用户令「它说话的时候才应该弹出气泡」「额外弹出一个
  // 气泡，然后再加入到会话流小精灵的信息后面」）：busy 下降沿置位（上方边沿
  // effect）后，合并史末位若是**说出档**自述轮（q="" 且 spoken=true——史行行首
  // 曾带 [脉搏]，mergeChat 摄入剥标记留旗；silent 轮旗 false 不弹），弹 30s
  // 长驻泡（Bubble TTL 关）。armed 保证只在「本轮刚结束」判一次——启动/重放
  // 的史加载不弹旧话；同一条不重弹（史刷新幂等）。2026-12-03 终审 Minor：
  // 判重收**前缀**——推送帧的文本被 server 截 500（index.ts truncateSafe），
  // >500 字的说话行在拉链上拿到全文后 `!==` 截断版会误判新话重弹；全文以截
  // 断版为前缀即同一条（记空=没记过——空串是一切串的前缀，不作前缀判，否则
  // 无推送忆记时拉链永不弹）。
  useEffect(() => {
    if (!spokenArmed.current) return;
    const last = turns.length > 0 ? turns[turns.length - 1] : undefined;
    if (
      last !== undefined && last.q === "" && last.spoken === true &&
      last.a !== "" && last.live !== true && last.a !== lastSpokenText.current &&
      !(lastSpokenText.current !== "" && last.a.startsWith(lastSpokenText.current))
    ) {
      lastSpokenText.current = last.a;
      spokenArmed.current = false; // 消费：本轮已弹
      setSpoken({ text: last.a });
    }
  }, [turns]);

  return (
    <>
      <Bubble
        inputOpen={inputOpen}
        answerTail={frame?.answerTail ?? ""}
        waitingUser={machine.display === "waiting-user"}
        busyNarration={frame?.busyNarration ?? null}
        workKind={frame?.workKind ?? null}
        onInputClose={() => setInputOpen(false)}
        delivery={delivery}
        onDeliveryClose={clearDelivery}
        spoken={spoken}
        onSpokenClose={() => setSpoken(null)}
        ask={frame?.ask ?? null}
        selection={selection}
        onSelectionClose={clearSelection}
        onLayoutMode={setLayoutMode}
        transcript={turns}
        onPetTurn={onPetTurn}
        livePending={livePending}
        skinId={skinId}
        model={frame?.model ?? null}
        effort={frame?.effort ?? null}
        workspaceName={frame?.workspaceName ?? null}
        /* M85-final（终审 M-3/I-3）— workspacePath 只接线不消费（帧契约补
           齐 spec §2 蒸馏四项）；modelChoices/recentWorkspaces 是 I-3 数据
           面升级的弹层列表源（null=缺席 → Bubble 回落手输面）。 */
        workspacePath={frame?.workspacePath ?? null}
        modelChoices={frame?.modelChoices ?? null}
        recentWorkspaces={frame?.recentWorkspaces ?? null}
        onNewSession={() => {
          // M85-pet §2 — 新会话的本地清屏（点击是本地事实；服务器史由
          // petNewSession 归档轮换，帧不携带回执——本地三态清空呈现「已开
          // 新局」，op 失败时下一拉取沿带回真值，诚实收敛）。三态缺一不可：
          // chat 不清=旧转写残留；awaiting 不清=假「思考中…」；history 不清
          // =mergeChat 用 stale 史复活刚清掉的旧轮。
          setChat(emptyPetChat);
          setAwaiting(false);
          clearHistory();
        }}
        fileChips={chips}
        onRemoveChip={(id) => setChips((s) => removeChip(s, id))}
        onClearChips={() => {
          setChips({ images: [], files: [] });
          setRejectNote(null); // v1.1 清空钮：回执随 chips 语义终结（与发送清同效）
        }}
        onChipsCleared={() => {
          setChips({ images: [], files: [] });
          setRejectNote(null); // 发送即清（回执随 chips 语义终结）
        }}
        rejectNote={rejectNote}
        onRejectNote={setRejectNote}
      />
      {/* ω99-274: #3 — skinId 下传 Bubble：聊天记录头像跟随当前肤（换肤事件
          已驱动本组件重渲，头像随新 sheet 即时换图，与精灵同帧生效）。 */}
      {/* ω99-145: key=motionEpoch — hidden→visible 转变时重挂精灵，重建 CSS
          动画（wake nudge，取代旧 paused 冻结线）。 */}
      <PetSprite
        key={motionEpoch}
        display={dragging ? "drag" : releaseFlash ? "release" : machine.display}
        skinId={skinId}
        figure={figure}
        pokeEpoch={pokeEpoch}
        poked={pokeFlash}
        brainArousal={brain?.arousalTint ?? null}
        onPointerDown={onPointerDown}
      />
      {/* ω99-237 — 斜杠早拦 toast（主窗 relay 拒令的回执面）：独立浮层，
          不进 Bubble 的形态机（input 态在场时也必须可见——用户刚在输入框
          发的斜杠；compact 窗也不与精灵/气泡重叠——窗顶居中）。 */}
      {toast !== null && (
        <div className="pet-toast" data-pet-toast="" role="status">{toast}</div>
      )}
      {/* ω99-278（续，标记 #6 见上）— 戳一戳表情气泡：精灵头顶小话泡
          （toast 的底部镜像位），POKE_EXPR_MS 后自消；独立浮层不进 Bubble
          形态机（input 态在场时也可见——用户刚戳了精灵）。 */}
      {pokeExpr !== null && (
        <div className="pet-expr" data-pet-expr="" role="status">{pokeExpr}</div>
      )}
    </>
  );
}
