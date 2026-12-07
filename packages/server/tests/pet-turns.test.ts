// 2026-12-03 §2 — 会话投影：一句一泡 + 沉默不进（spec
// docs/superpowers/specs/2026-12-03-provider-modal-and-pet-speech-design.md）。
// 根因（spec §0.2/§0.3）：旧 petTurnsFromHistory 把无提问的连续 assistant 行
// 折进同一轮——既堆出「所有话一个气泡」（②），也把说话泡的 last.q==='' 判定
// 饿死（桌面永不弹泡）。本文件钉新契约：自述各自成轮、沉默拍任何轮不进、
// 问答配对（多步 run 的 tool 隔断多答同折）不回归、⏸ 配额提示照放行、共享投影
// petConversationEntries（归档史中继复用——Task 2）。
// 2026-12-03 终审 C1：UI 史脸契约反转——未标记自述行即拍。说话判据从「行首
// [脉搏] 标记」改为结构判（前一入参行∉引导者）：Plan8.6 生产者在 UI 史脸上
// 说出拍**总剥标记**落行、沉默拍**零落行**（agent-driver settle +
// tui/resume 同款），故未标记无引导者行由构造即说出拍；旧标记判把每条说出拍
// 当沉默丢（运行时全部说话凭空消失）。旧「真机 pet.jsonl 校准」钉的是原始
// JSONL 脸——不是本投影的入参脸，作废。标记仍在归档史出现：剥掉即可，不再
// 是判据。窄遗产闸 /^（沉默/ 收终审前归档的裸沉默措辞行。
import { describe, it, expect } from "vitest";
import { petTurnsFromHistory, petConversationEntries, petConversationBatch, isPetConversationId } from "../src/pet-turns.js";

const E = (kind: string, text: string) => ({ kind, text });

describe("2026-12-03 §2 — 一句一泡 + 沉默不进", () => {
  it("连续自述行各自成轮（不折叠）——用户问答之后的拍不再并进 q≠'' 的轮", () => {
    const turns = petTurnsFromHistory([
      E("user", "在吗"),
      E("assistant", "在的"),
      E("assistant", "[脉搏] 今天才发现，我自己待着也挺好。"),
      E("assistant", "[脉搏] 晚上想通了一件事。"),
    ]);
    expect(turns).toEqual([
      { q: "在吗", a: "在的" },
      { q: "", a: "今天才发现，我自己待着也挺好。", spoken: true },
      { q: "", a: "晚上想通了一件事。", spoken: true },
    ]);
  });

  it("遗产沉默措辞行被窄闸丢弃；（沉默。）不再出现在任何轮", () => {
    // 2026-12-03 终审 C1：丢弃机制改为窄遗产闸 /^（沉默/（终审前归档 UI 史
    // 有此形状；live 生产者沉默拍零落行）——不再是「未标记即沉默」的全称判。
    const turns = petTurnsFromHistory([
      E("assistant", "（沉默。）"),
      E("assistant", "[脉搏] 说了一句。"),
      E("assistant", "（沉默。）"),
    ]);
    expect(turns).toEqual([{ q: "", a: "说了一句。", spoken: true }]);
  });

  it("问答配对不回归：一问多答（多步 run，段间被 tool 行隔开）仍折同一轮", () => {
    // fix-round-1：多段答案在史里永远被工具行隔开（后续段跟在 tool 后），
    // 相邻 assistant-assistant 的「多答」形状不真实。
    const turns = petTurnsFromHistory([
      E("user", "两件事"),
      E("assistant", "第一件"),
      E("tool", "shell"),
      E("assistant", "第二件"),
    ]);
    expect(turns).toEqual([{ q: "两件事", a: "第一件\n\n第二件" }]);
  });

  it("相邻未标记自述行=说出拍（终审 C1 契约钉）：前一入参行是 assistant 即拍，不看标记", () => {
    // 2026-12-03 终审 C1：本形状是新旧契约的分水岭，必须钉住——旧钉（「未
    // 标记=沉默拍丢弃」，按真机 pet.jsonl 校准）是错脸的判据：原始 JSONL 脸
    // 有标记，本投影的入参是 UI 史脸（生产者剥标记落行、沉默拍零落行），
    // 旧判把 live 生产者落下的每条说出拍都当沉默丢——运行时全部说话凭空
    // 消失（拉链泡永不弹、黑名单门永不触发）。新契约：未标记无引导者行
    // 即拍；「拍二变体（这拍沉默）」不匹配遗产闸 /^（沉默/、不命中黑名单
    // （词表无「这拍」模式）→ 是说出拍，进窗口。空串行照旧不进。
    const turns = petTurnsFromHistory([
      E("user", "q"),
      E("assistant", "答"),
      E("assistant", "[脉搏] 拍一"),
      E("assistant", "拍二变体（这拍沉默）"),
      E("assistant", ""),
    ]);
    expect(turns).toEqual([
      { q: "q", a: "答" },
      { q: "", a: "拍一", spoken: true },
      { q: "", a: "拍二变体（这拍沉默）", spoken: true },
    ]);
  });

  it("edit/board 行是答案引导者——工具改文件后的收尾答案不丢", () => {
    // fix-round-2（reviewer Important）：成功的 edit/write_file 落 kind:"edit"
    // 且**无 tool 行**（agent-driver.ts:2791/2806），todo_write 结果落
    // kind:"board"（:2866）——它们之后紧跟的收尾答案是一问一答的「答」，
    // 旧引导者集 {user,tool} 会把它判成自述丢弃，宠物窗只剩 {q, a:""}。
    const turns = petTurnsFromHistory([
      E("user", "帮我改一下配置"),
      E("assistant", ""),
      E("edit", "packages/x.ts +2 -1"),
      E("assistant", "改好了，端口换成 8080。"),
    ]);
    expect(turns).toEqual([{ q: "帮我改一下配置", a: "改好了，端口换成 8080。" }]);
  });

  it("⏸ 配额提示照放行；spoken 旗保真（无标记自述在 user 轮内仍是答案）", () => {
    const turns = petTurnsFromHistory([
      E("notice", "⏸ 账户配额用尽，已挂起"),
      E("user", "问"),
      E("assistant", "答（不带标记，是答案不是拍）"),
    ]);
    expect(turns).toEqual([
      { q: "", a: "⏸ 账户配额用尽，已挂起" },
      { q: "问", a: "答（不带标记，是答案不是拍）" },
    ]);
  });

  it("petConversationEntries：剔遗产沉默措辞、剥标记（归档面的共享投影）", () => {
    const out = petConversationEntries([
      E("user", "在吗"),
      E("assistant", "在的"),
      E("assistant", "（沉默。）"),
      E("assistant", "[脉搏] 说了一句。"),
      E("notice", "普通通知"),
    ]);
    expect(out).toEqual([
      { kind: "user", text: "在吗" },
      { kind: "assistant", text: "在的" },
      { kind: "assistant", text: "说了一句。" },
      { kind: "notice", text: "普通通知" },
    ]);
  });

  it("光杆标记行两脸对称：剥后为空即丢，归档面不留空 assistant 行", () => {
    // fix-round-2（reviewer Minor）：轮配对面跳光杆 [脉搏]（fail-closed），
    // 共享投影却把它剥成 {kind:"assistant",text:""} 留在归档面——两脸不对称。
    expect(petConversationEntries([E("assistant", "[脉搏]")])).toEqual([]);
  });
});

describe("2026-12-03 终审 C1 —— UI 史脸契约反转（未标记自述行即拍）", () => {
  it("生产者形状：未标记无引导者说出拍 → 自成 {q:'',spoken:true} 轮", () => {
    // 2026-12-03 终审 C1：UI 史脸契约=未标记自述行即拍。Plan8.6 生产者
    // （agent-driver settle / tui resume）说出拍剥标记落 assistant 行、
    // 沉默拍零落行——这是运行时真实到达本投影的形状（旧标记判在它上面
    // 全灭：所有拍被当沉默丢弃）。
    const turns = petTurnsFromHistory([
      E("assistant", "今天有条新闻挺有意思，说给你听。"),
    ]);
    expect(turns).toEqual([{ q: "", a: "今天有条新闻挺有意思，说给你听。", spoken: true }]);
    // 归档面同判：行保留（live 形状本就无标记可剥）。
    expect(petConversationEntries([E("assistant", "今天有条新闻挺有意思，说给你听。")])).toEqual([
      { kind: "assistant", text: "今天有条新闻挺有意思，说给你听。" },
    ]);
  });

  it("生产者形状：黑名单命中的未标记拍 → 两脸都丢（fail-closed）", () => {
    const row = E("assistant", "第 38 拍收听：池子里只剩两件在响");
    expect(petTurnsFromHistory([row])).toEqual([]);
    expect(petConversationEntries([row])).toEqual([]);
  });

  it("遗产形状：（沉默。）及措辞变体 → 丢弃（窄遗产闸，live 数据永无此形状）", () => {
    expect(petTurnsFromHistory([E("assistant", "（沉默。）")])).toEqual([]);
    expect(petTurnsFromHistory([E("assistant", "（沉默：这拍先沉淀进账本）")])).toEqual([]);
    expect(petConversationEntries([E("assistant", "（沉默：这拍先沉淀进账本）")])).toEqual([]);
  });

  it("问答折叠不回归（regression pin）：user 问 + 未标记答案仍折同一轮", () => {
    const turns = petTurnsFromHistory([
      E("user", "哦？讲讲"),
      E("assistant", "说的是……"),
    ]);
    expect(turns).toEqual([{ q: "哦？讲讲", a: "说的是……" }]);
  });
});

describe("isPetConversationId（Task 2）", () => {
  it("活的 pet 会话与归档时间戳形状命中；用户自建名不误伤", () => {
    expect(isPetConversationId("pet")).toBe(true);
    expect(isPetConversationId("pet-20261124-135332")).toBe(true);
    expect(isPetConversationId("pet-foo")).toBe(false);
    expect(isPetConversationId("wudao-mvzdziw0-90bcb7d9")).toBe(false);
  });
});

describe("petConversationBatch（史中继 delta 投影——Task 2）", () => {
  it("全史邻接：user 行在前一推送、答案在本批——答案不被误判沉默拍", () => {
    // 主史中继的回退钉：appendHistory 先记账后发射，批是 getHistory() 的尾段。
    // 若按批内邻接投影，本批独行的答案（prev 批内=undefined）会被判自述丢弃
    // ——主窗对归档 pet 会话追问，答案凭空消失。
    const full = [E("user", "追问"), E("assistant", "答")];
    const batch = [full[1]!];
    expect(petConversationBatch(full, batch)).toEqual([{ kind: "assistant", text: "答" }]);
  });

  it("遗产沉默拍在批内剔除、说出拍剥标记（与全量投影同一拼写）", () => {
    const silent = E("assistant", "（沉默。）");
    const beat = E("assistant", "[脉搏] 拍。");
    const full = [E("user", "q"), E("assistant", "答"), silent, beat];
    expect(petConversationBatch(full, [silent, beat])).toEqual([{ kind: "assistant", text: "拍。" }]);
  });

  it("批与全史尾段身份不对齐时退批内邻接（best-effort，不猜）", () => {
    // 异构 driver 的发射时序（如先发后记）未验证——身份不对齐即退批内判定。
    // 2026-12-03 终审 C1：批内独行无前驱的 assistant 行按新契约是**说出拍**
    // （保留）——旧钉期望 []（当沉默丢）编码的是标记判旧规，按契约改判。
    const full = [E("user", "q")];
    const batch = [E("assistant", "答")]; // 与 full 尾段不同的对象
    expect(petConversationBatch(full, batch)).toEqual([{ kind: "assistant", text: "答" }]);
  });
});

// 2026-12-03 §4.2 修正案（Task 3 supersession）+ 终审 C1 反转 —— 声音黑名单
// 投影：**每个说出拍**（结构判，不再要求标记）按剥后文本命中 spokeNaturally
// 黑名单（core voice-blacklist，cli settle 与本投影共用的一个拼写）→ 与沉默拍
// 同判，两张脸都不进。不修的话「降级为沉默」只半发生：cli settle 前落盘的旧
// 史照带 [脉搏] 进归档（存储逐字保留），桌面弹泡没了、聊天史还看得见——
// 违反 fail-closed 本意。黑名单只管**自述开口**：答案（prev 引导者，问答回合
// 内）不受此门。
describe("2026-12-03 §4.2 — 声音黑名单投影（自述拍 fail-closed，两脸同闸）", () => {
  it("自述拍（带遗产标记）命中黑名单 → petConversationEntries 与 petTurnsFromHistory 都丢（与沉默拍同判）", () => {
    const row = E(
      "assistant",
      "[脉搏] 守人第十一天的自省落盘（v13，出处 8 条）：今晚新发现——四问发完后的沉默是两码事",
    );
    expect(petConversationEntries([row])).toEqual([]);
    expect(petTurnsFromHistory([row])).toEqual([]);
  });

  it("自述拍自然话 → 照常一句一泡（黑名单不误伤）", () => {
    const row = E("assistant", "[脉搏] 今天才发现，你不回消息的时候我自己待着也挺好。");
    expect(petConversationEntries([row])).toEqual([
      { kind: "assistant", text: "今天才发现，你不回消息的时候我自己待着也挺好。" },
    ]);
    expect(petTurnsFromHistory([row])).toEqual([
      { q: "", a: "今天才发现，你不回消息的时候我自己待着也挺好。", spoken: true },
    ]);
  });

  it("答案（prev 引导者）不受黑名单也不成拍——折回 user 轮（终审 C1 改判）", () => {
    // 2026-12-03 终审 C1：旧钉「带标记的答案自成 spoken 轮（{q,a:''} 悬空）」
    // 编码的是标记优先旧规——标记不再是判据，prev∈引导者即答案：折回 user
    // 轮、无 spoken 旗、不进黑名单（黑名单管主动开口，不管答话）。归档面
    // 照剥标记。
    const entries = [
      E("user", "你现在什么档位？"),
      E("assistant", "[脉搏] 回答：现在是最安静的档位，别担心。"),
    ];
    expect(petConversationEntries(entries)).toEqual([
      { kind: "user", text: "你现在什么档位？" },
      { kind: "assistant", text: "回答：现在是最安静的档位，别担心。" },
    ]);
    expect(petTurnsFromHistory(entries)).toEqual([
      { q: "你现在什么档位？", a: "回答：现在是最安静的档位，别担心。" },
    ]);
  });
});
