// 拆分运动（借鉴弧 δ 顺带件，file-size 棘轮）：server/index.ts 的 pet 历史
// 纯函数外提（ω99-271/272 的全保真折叠——逐字节搬家，行为零变化；index.ts
// re-export 维持既有公共面，tests 的导入路径不动）。
// 2026-12-03 §2（spec 2026-12-03-provider-modal-and-pet-speech-design）：根因
// 改判——旧折叠把无提问的连续自述行折进同一轮，既是「所有话堆一个气泡」（②）
// 的根因，也把说话泡的 last.q==='' 判定饿死（桌面永不弹泡，spec §0.3 定谳）。
// 新契约：自述**一句一泡**（每行独立成轮 q=""、spoken 旗显式走线）、沉默拍
// **任何会话脸不进**（存储照旧追加，spec §2.2 裁决）、问答配对不回归（多步
// run 的多段答案仍折同一轮——那是问答语义，不是自述）。
// 2026-12-03 终审 C1（判据反转——UI 史脸契约，取代 fix-round-1 的「真机
// pet.jsonl 校准」）：旧判「行首 [脉搏] 标记=说话、未标记自述=沉默」校准的是
// **原始 JSONL 脸**——错的脸。本投影的全部入参（server/index.ts 的 petHistory
// op 与归档史中继两缝）喂的都是 driver.getHistory() 的 **UI 史脸**，而 Plan8.6
// 生产者在这张脸上：①说出拍落 assistant 行时**已剥掉标记**（agent-driver.ts
// settle 落 companionSpoken.text；tui/resume.ts 的 companionSpokenText 同款
// 剥）；②沉默拍**零落行**（companionSpoken===null 整轮不 append）。所以在
// UI 史脸上「未标记的无引导者 assistant 行」**由构造即说出拍**，沉默拍根本
// 不出现——旧判把每一条说出拍当沉默丢，运行时全部说话凭空消失（拉链泡因
// spoken:true 轮永不出现而永不弹；黑名单门因标记缺席而永不触发）。
// ANSWER_LEADERS 判据保留：答案永远跟在 user/tool/edit/board/divider 行后
// （生产者收口语义），伴侣轮指令 user 行不落史，故拍行通常无引导者。例外：
// 伴侣轮也带只读工具白名单，先调白名单工具再说话的拍会落 tool 行在前——
// 那行按答案折进前轮（不出独立泡）。与旧标记判在该形状上行为一致（终审
// 复核 Minor：措辞归真，非行为变化）。
// 窄遗产闸：终审前的归档 UI 史可有裸沉默措辞行（旧生产者真落过），/^（沉默/
// 起头的拍丢弃（live 数据永无此形状）。
import { spokeNaturally } from "@wudao-org/core";
import type { PetHistoryTurnWire } from "./ports.js";

/** 行首 [脉搏] 标记（协议字面——与 cli companion-spoken / web pet-frame 同字）。
 *  live UI 史不出现（生产者落史前已剥）；终审前的归档史可带——剥掉即可，
 *  不再作为说话判据（终审 C1：判据是结构，不是标记）。 */
const PULSE_MARKER = "[脉搏]";

/** 答案引导者（fix-round-2，reviewer Important）：answer 行的合法前驱集合。
 *  user=首答；tool=多步 run 的后续段。edit/board 同类：成功的 edit/write_file
 *  落 kind:"edit" 且**无 tool 行**（agent-driver.ts:2791/2806），todo_write 结果
 *  落 kind:"board"（:2866）——它们之后紧跟的收尾答案同样是一问一答的「答」，
 *  不计入会把真机形状 user, assistant(""), edit, assistant("改好了…") 的末答
 *  判成自述丢弃（宠物窗只剩 {q, a:""}——静默丢数据的回归）。divider=M25
 *  resume 视图行（同不进 JSONL 的投影行）——pet 车道未验证出现，计入是安全侧。 */
const ANSWER_LEADERS: ReadonlySet<string> = new Set(["user", "tool", "edit", "board", "divider"]);

/** 说出拍判定（终审 C1，UI 史脸结构契约）：assistant 行且它的前一**入参行**
 *  不是答案引导者——上一行是 assistant/notice/error/开头，即上一 run 已收尾、
 *  本行是下一拍的拍子（伴侣轮指令不进史）。必须在**原始入参**上求值（先过滤
 *  会改变相邻关系）。 */
const isSelfTalk = (entries: readonly { kind: string }[], i: number): boolean => {
  const prev = entries[i - 1]?.kind;
  return entries[i]!.kind === "assistant" && (prev === undefined || !ANSWER_LEADERS.has(prev));
};

/** 剥行首 [脉搏] 标记（offset 0 严格命中；标记不是内容）。 */
const stripPulseMarker = (text: string): string =>
  text.startsWith(PULSE_MARKER) ? text.slice(PULSE_MARKER.length).trim() : text;

/** 终审 C1 —— 窄遗产闸：剥标记后以 `（沉默` 起头的拍是旧生产者落过的沉默
 *  措辞行（终审前的归档 UI 史：`（沉默。）` 及措辞变体；live 生产者沉默拍
 *  零落行）。按拍丢弃——它不是说出的话。 */
const LEGACY_SILENT = /^（沉默/;

/** 2026-12-03 §4.2 修正案 + 终审 C1 反转 — 声音黑名单门（fail-closed）：
 *  **每个说出拍**按剥标记后的文本过 spokeNaturally（@wudao-org/core
 *  voice-blacklist——cli settle 降级与本投影共用的一个拼写），命中 → 与沉默拍
 *  同判：任何会话脸不进。旧版只认带标记的行——UI 史脸上标记已被生产者剥掉，
 *  门永不触发（半失效）；现在结构判的拍全过门。只门自述拍：**答案**
 *  （prev∈引导者，问答回合内）不受此门——黑名单管的是「主动开口念日志」，
 *  不是「答用户的话」。 */
const blacklistedSelfTalk = (
  entries: readonly { kind: string }[],
  i: number,
  strippedText: string,
): boolean =>
  isSelfTalk(entries, i) && !spokeNaturally(strippedText);

/** 2026-12-03 §2.1 共享投影：剥 [脉搏] 标记、剔遗产沉默措辞与黑名单自述。
 *  两个会话面共用（宠物窗 petTurnsFromHistory / 归档史中继）——拍判据与
 *  剥除各只有一个拼写，脸上一致。终审 C1：自述拍**保留**（旧版按标记判把
 *  live 生产者落下的每条说出拍都当沉默丢了）。
 *  fix-round-2（reviewer Minor）：剥后为空的 assistant 行（光杆标记、空串）
 *  丢弃——归档面不留宠物窗看不到东西的空行（两脸对称）。
 *  Task 2 —— 全量面委托 petConversationBatch(entries, entries)：投影核心
 *  只有一个实现，全量=「批即全史」的退化形。 */
export function petConversationEntries(
  entries: readonly { kind: string; text?: string }[],
): { kind: string; text?: string }[] {
  return petConversationBatch(entries, entries);
}

/** Task 2（2026-12-03 §2.2）—— 史中继的 delta 投影：批内每行按**全史**邻接
 *  判拍/剥标记。appendHistory 先记账后发射——回调时刻批已是 getHistory()
 *  的尾段（真 driver 语义；批内元素与全史尾段同对象引用）。若按批内邻接投
 *  影，「user 行在前一推送、答案在本批」的真答案会被判自述误丢（主窗对
 *  归档 pet 会话追问，答案凭空消失——正是本弧要修的静默丢数据类）；全史邻
 *  接与宠物窗拉取面的判据同源，两脸一致。批与尾段**对象身份**不对齐（异构
 *  driver 的发射时序未验证）时退批内邻接 best-effort，不猜。 */
export function petConversationBatch(
  full: readonly { kind: string; text?: string }[],
  batch: readonly { kind: string; text?: string }[],
): { kind: string; text?: string }[] {
  const n = batch.length;
  const start = full.length - n;
  const aligned = start >= 0 && batch.every((e, k) => full[start + k] === e);
  const src = aligned ? full : batch;
  const base = aligned ? start : 0;
  const out: { kind: string; text?: string }[] = [];
  for (let k = 0; k < n; k += 1) {
    const e = batch[k]!;
    const i = base + k;
    if (e.kind === "assistant" && typeof e.text === "string") {
      // 终审 C1：自述拍保留（剥标记）；两道丢弃闸与轮配对面同判——剥后空
      // （光杆标记/空串）与遗产沉默措辞；黑名单只门自述（答案不进门）。
      const clean = stripPulseMarker(e.text);
      if (clean === "") continue;
      if (LEGACY_SILENT.test(clean)) continue;
      if (blacklistedSelfTalk(src, i, clean)) continue;
      out.push({ kind: e.kind, text: clean });
      continue;
    }
    out.push(e);
  }
  return out;
}

/** 2026-12-03 §2.1：宠物会话判据——活的 "pet"（侧栏不可开，史走 petHistory op）
 *  与归档轮换形 pet-YYYYMMDD-HHMMSS。精确到时间戳形状：用户自建会话名
 *  （pet-foo）不误伤——过投影会剔它的沉默自述行，必须窄判。 */
export function isPetConversationId(sid: string): boolean {
  return sid === "pet" || /^pet-\d{8}-\d{6}$/.test(sid);
}

export function petTurnsFromHistory(
  entries: readonly { kind: string; text?: string }[],
): PetHistoryTurnWire[] {
  const rounds: { q: string; parts: string[]; error?: string; spoken?: boolean }[] = [];
  // 答案槽（answer sink）：当前收答案的轮下标（user 轮，或无主 run 的首段轮）。
  // 多步 run 的 tool 行穿插不闭槽（一问多答同折，ω99-271 (a)）；自述拍成轮即
  // 闭槽——其后的答案段是新 run 的，折回去会把 last.q 顶成 ''，说话泡判定
  // 又被饿死（spec §0.3）。-1 = 无槽。
  let sink = -1;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i]!;
    if (e.kind === "user") {
      rounds.push({ q: typeof e.text === "string" ? e.text : "", parts: [] });
      sink = rounds.length - 1;
      continue;
    }
    if (e.kind === "assistant" && typeof e.text === "string" && e.text !== "") {
      // M-UX（用户令「还是各种脉搏脉搏」）：[脉搏] 标记**源头全量剥除**——本
      // 投影是宠物史出线的总闸，标记剥在这里一次处处干净；终审 C1 起 live
      // 史已无标记可剥（生产者先剥了），这里剥的是终审前归档史的遗留标记。
      // 说出判据是**结构**：无引导者（isSelfTalk）即拍，一句一泡。
      const clean = stripPulseMarker(e.text);
      if (clean === "") continue; // 光杆标记——没有可说的话不算拍（fail-closed）
      if (isSelfTalk(entries, i)) {
        // 终审 C1：UI 史脸契约——无引导者 assistant 行由构造即说出拍（生产者
        // 剥标记落行、沉默拍零落行）。遗产沉默措辞与黑名单命中 → 与沉默同判
        // 降级，任何轮不进（fail-closed）。
        if (LEGACY_SILENT.test(clean)) continue;
        if (blacklistedSelfTalk(entries, i, clean)) continue;
        rounds.push({ q: "", parts: [clean], spoken: true });
        sink = -1;
        continue;
      }
      if (sink >= 0) {
        rounds[sink]!.parts.push(clean);
      } else {
        // 无主 run 的答案段（开篇 tool 后的收尾等）：起新 q="" 轮并成为答案槽
        // ——后续 tool 隔断的段折进同一轮，不污染更早的问答/拍轮。
        rounds.push({ q: "", parts: [clean] });
        sink = rounds.length - 1;
      }
      continue;
    }
    // Plan8.6 —— 少数**关于精灵自身状态**的操作员提示必须到窗口：账户配额用尽
    // 被挂起时它一个字都说不出来，旧投影把这条 notice 也吞掉，用户看到的就是
    // 「它什么都没做」（实测报障）。只放行 ⏸ 前缀的配额提示，其余通知（让位、
    // 启动、回执）仍不进对话面。配额卡不闭答案槽——不拆问答对。
    if (e.kind === "notice" && typeof e.text === "string" && e.text.startsWith("⏸")) {
      rounds.push({ q: "", parts: [e.text] });
      continue;
    }
    const last = rounds[rounds.length - 1];
    if (last === undefined) continue; // dangling — no leading user turn
    if (
      e.kind === "error" && last.parts.length === 0
      && typeof e.text === "string" && e.text !== "" && last.error === undefined
    ) {
      last.error = e.text;
    }
  }
  return rounds.map((r) => ({
    q: r.q,
    a: r.parts.length > 0 ? r.parts.join("\n\n") : (r.error ?? ""),
    ...(r.spoken === true ? { spoken: true } : {}),
  }));
}
