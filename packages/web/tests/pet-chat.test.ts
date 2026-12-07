// ω99-201 — 宠物窗本地 transcript 纯模块（pet-chat.ts）receipts，先红后绿。
// transcript 是宠物窗本地态（服务器协议零改——answerTail 自 ω99-272 起携带
// 全文）：pushTurn 记宠物源的轮（ω99-272 起无轮数帽、live 只挂新末位），
// applyFrame 把状态帧按规则序①②③归账进活格，digest 把问题压成 ≤24 字摘
// 要（Array.from 码点计字——CJK 不按 UTF-16 半个算）。纯模块零 DOM 零
// React 零 import，同 busy-narration 的边界。
import { describe, expect, it } from "vitest";
import { applyFrame, digest, emptyPetChat, mergeChat, pushTurn } from "../src/pet/pet-chat.js";

describe("ω99-201 pushTurn（宠物源轮入账）", () => {
  it("空 chat 推一轮：{q,a:\"\",live:true}——live 只挂新末位", () => {
    const c = pushTurn(emptyPetChat, "帮我查天气");
    expect(c.turns).toEqual([{ q: "帮我查天气", a: "", live: true }]);
  });

  it("live 唯一性：再推一轮，旧末位冻结（live=false，q/a 不动）", () => {
    const c1 = pushTurn(emptyPetChat, "第一问");
    const c2 = pushTurn(c1, "第二问");
    expect(c2.turns[0]).toEqual({ q: "第一问", a: "", live: false });
    expect(c2.turns[1]?.live).toBe(true);
  });

  it("ω99-272: #7 — 无限：轮数不设帽（60 轮全保，最旧不被逐——本地转写无限，滚动区承接）", () => {
    let c = emptyPetChat;
    for (let i = 0; i < 60; i += 1) c = pushTurn(c, `第${i}问`);
    expect(c.turns).toHaveLength(60);
    expect(c.turns[0]?.q).toBe("第0问"); // 最旧仍在
    expect(c.turns[59]?.live).toBe(true); // live 唯一性不受影响
  });

  it("空 q 合法（主窗轮兜底格同形——q 可为空串）", () => {
    const c = pushTurn(emptyPetChat, "");
    expect(c.turns).toEqual([{ q: "", a: "", live: true }]);
  });
});

describe("ω99-201 applyFrame（帧归账规则①②③）", () => {
  it("规则①：turns 空 && tail≠\"\" → 建 {q:\"\",a:tail,live:true}（主窗轮兜底建格）", () => {
    const c = applyFrame(emptyPetChat, { busy: true, answerTail: "主窗的回答" });
    expect(c.turns).toEqual([{ q: "", a: "主窗的回答", live: true }]);
  });

  it("规则②-a：末位 live && tail≠\"\" → 填 a（流式尾窗续写活格，live 不动）", () => {
    const c0 = pushTurn(emptyPetChat, "问句");
    const c1 = applyFrame(c0, { busy: true, answerTail: "回答开头" });
    expect(c1.turns[0]?.a).toBe("回答开头");
    expect(c1.turns[0]?.live).toBe(true);
    const c2 = applyFrame(c1, { busy: true, answerTail: "回答开头变长" });
    expect(c2.turns[0]?.a).toBe("回答开头变长");
  });

  it("规则②-b：末位 live && tail==\"\" && !busy → 冻结（live=false，a 保最后非空值）", () => {
    const c0 = applyFrame(pushTurn(emptyPetChat, "问句"), { busy: true, answerTail: "最终回答" });
    const c = applyFrame(c0, { busy: false, answerTail: "" });
    expect(c.turns[0]).toEqual({ q: "问句", a: "最终回答", live: false });
  });

  it("规则②-c：末位 live && tail==\"\" && busy → 不变（推理期空尾不是结束）", () => {
    const c0 = pushTurn(emptyPetChat, "问句");
    const c = applyFrame(c0, { busy: true, answerTail: "" });
    expect(c.turns).toEqual(c0.turns);
  });

  it("规则③：末位 !live && tail≠\"\" → 新一轮自他处开始（push {q:\"\",live:true}）", () => {
    const live = applyFrame(pushTurn(emptyPetChat, "问一"), { busy: true, answerTail: "答一" });
    const frozen = applyFrame(live, { busy: false, answerTail: "" });
    const c = applyFrame(frozen, { busy: true, answerTail: "新轮的回答" });
    expect(c.turns.length).toBe(2);
    expect(c.turns[1]).toEqual({ q: "", a: "新轮的回答", live: true });
  });

  it("全空帧（!busy、tail==\"\"、turns 空）→ 不建格（无轮可归）", () => {
    const c = applyFrame(emptyPetChat, { busy: false, answerTail: "" });
    expect(c.turns).toEqual([]);
  });
});

describe("ω99-201 digest（问题摘要 ≤24 字）", () => {
  it("短串原样（≤24 字不加省略号）", () => {
    expect(digest("短问题")).toBe("短问题");
    expect(digest("a".repeat(24))).toBe("a".repeat(24));
  });

  it("ASCII 超 24 字截 24 + …", () => {
    expect(digest("a".repeat(30))).toBe(`${"a".repeat(24)}…`);
  });

  it("CJK 按字计（Array.from 码点）：25 个汉字 → 24 字 + …", () => {
    expect(digest("汉".repeat(25))).toBe(`${"汉".repeat(24)}…`);
  });
});

describe("Plan8.9 — mergeChat 宠物自述轮去重（q=\"\" 流式/史配对）", () => {
  it("本地流式尾窗与史全文同轮：合并为一（史全文胜出）——不再回答两次", () => {
    const local = { turns: [{ q: "", a: "[脉搏] 早安。红灯又闪", live: true }] };
    const history = [{ q: "", a: "早安。红灯又闪了一次，账早对平了。" }];
    const merged = mergeChat(history, local);
    expect(merged.turns).toEqual([
      { q: "", a: "早安。红灯又闪了一次，账早对平了。", live: true },
    ]);
  });

  it("两条不同的宠物自述（内容无前缀关系）都保留", () => {
    const local = { turns: [{ q: "", a: "第二条话", live: true }] };
    const history = [{ q: "", a: "第一条完全不同的话" }];
    const merged = mergeChat(history, local);
    expect(merged.turns).toHaveLength(2);
  });
});

describe("M-UX — 史行摄入剥 [脉搏] 标记 + spoken 旗（说话泡检测面）", () => {
  it("说出档史行（行首 [脉搏]）：标记剥掉、spoken=true、正文 trimStart", () => {
    const merged = mergeChat(
      [{ q: "", a: "[脉搏] 今天很冷，我想起了小雨说过冬天要看雪。" }],
      { turns: [] },
    );
    const t = merged.turns[0]!;
    expect(t.a).toBe("今天很冷，我想起了小雨说过冬天要看雪。");
    expect(t.a.startsWith("[脉搏]")).toBe(false);
    expect(t.spoken).toBe(true);
  });

  it("silent 史行（无标记）：spoken 旗缺席/false——不弹泡只进会话流", () => {
    const merged = mergeChat(
      [{ q: "", a: "① 这念头是查热榜 ② 值得 ③ 已默默记住" }],
      { turns: [] },
    );
    const t = merged.turns[0]!;
    expect(t.spoken).not.toBe(true);
  });

  it("用户问答轮不吃标记逻辑（q≠\"\" 原样）", () => {
    const merged = mergeChat(
      [{ q: "[脉搏] 不是自述轮的边界情况", a: "回答" }],
      { turns: [] },
    );
    expect(merged.turns[0]!.q).toBe("[脉搏] 不是自述轮的边界情况");
    expect(merged.turns[0]!.spoken).not.toBe(true);
  });
});

describe("M-UX — spoken 旗显式走线（源头剥标记后的检测面）", () => {
  it("源头已剥的行：spoken=true 旗直达（无标记可认）", () => {
    const merged = mergeChat(
      [{ q: "", a: "今晚有种该放手的感觉。", spoken: true }],
      { turns: [] },
    );
    expect(merged.turns[0]!.a).toBe("今晚有种该放手的感觉。");
    expect(merged.turns[0]!.spoken).toBe(true);
  });

  it("旧档回落（行首标记）：仍认说出档并剥标记", () => {
    const merged = mergeChat(
      [{ q: "", a: "[脉搏] 旧版本落下的行。" }],
      { turns: [] },
    );
    expect(merged.turns[0]!.a).toBe("旧版本落下的行。");
    expect(merged.turns[0]!.spoken).toBe(true);
  });

  it("句中散落标记（旧档防御）：全量剥、不算说出档", () => {
    const merged = mergeChat(
      [{ q: "", a: "开头——[脉搏]句中乱放的标记——结尾" }],
      { turns: [] },
    );
    expect(merged.turns[0]!.a).toBe("开头——句中乱放的标记——结尾");
    expect(merged.turns[0]!.spoken).not.toBe(true);
  });
});
