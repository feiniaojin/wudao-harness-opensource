// M-Within P6 Plan6 T2 —— [脉搏] speak 线确定性验收（docs/superpowers/plans/
// 2026-11-18-companion-surface-plan.md Task 2）。覆盖三层（companion-lane T5
// 「决策函数单测 + 收口缝源码钉」双层范式）：
//   · 纯决策面 —— decidePulseSpoken（有标记/无标记/标记非行首不认/光杆标记
//     不认/directive 前缀不碰撞）+ renderPulseSpokenNotice（通知卡两行）+
//     pulseSpokenEvent（sourceId=`spoken-<thoughtId>` 幂等键 + payload 截 200）；
//   · 收口决策执行器 —— settleCompanionTurnOutput（面全注入）：有标记 → 通知卡
//     恰一次 + pulse-spoken 事件行落盘（sourceId 键于念头行 id——同 directive
//     重放幂等）+ pulse_thought 照落；无标记 → 照常 silent（thought 行已有、
//     零通知零事件）；
//   · repl 收口缝源码钉 —— settle 调用块注入 emitNotice（stdout）与
//     appendSpokenEvent（companionEventsStore.events.append），且在 companionTurn
//     收口块 + off 门之内（companion turn 内部面——任务轮字节全等无涉）。
// 文案红线：渲染串是用户面（💓/详情 /pulse），pulse_spoken 类词不出现。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const replSrc = () =>
  readFileSync(fileURLToPath(new URL("../src/repl.ts", import.meta.url)), "utf8");

// ---------------------------------------------------------------------------
// 1. 纯决策面 —— 标记识别 / 渲染串 / 事件构造。
// ---------------------------------------------------------------------------

describe("Plan6 T2 — decidePulseSpoken（标记识别）", () => {
  it("行首 [脉搏] 标记 → 认（text = 标记后余文 trim）", async () => {
    const { decidePulseSpoken, PULSE_SPOKEN_MARKER } = await import("@wudao-org/companion-wiring/spoken");
    expect(PULSE_SPOKEN_MARKER).toBe("[脉搏]");
    expect(decidePulseSpoken("[脉搏] 我注意到你连着三次修红了同一个构建")).toEqual({
      text: "我注意到你连着三次修红了同一个构建",
    });
    // 余文首尾空白剥掉；多行余文保留行结构。
    expect(decidePulseSpoken("[脉搏]   第一行\n第二行  ")).toEqual({
      text: "第一行\n第二行",
    });
  });

  it("无标记 → null（照常 silent）", async () => {
    const { decidePulseSpoken } = await import("@wudao-org/companion-wiring/spoken");
    expect(decidePulseSpoken("复盘：这次红是收尾没跑聚焦测试。")).toBeNull();
    expect(decidePulseSpoken("")).toBeNull();
  });

  it("标记非行首不认（fail-closed：缩进/句中/非首行一律 silent）", async () => {
    const { decidePulseSpoken } = await import("@wudao-org/companion-wiring/spoken");
    expect(decidePulseSpoken("  [脉搏] 缩进不是行首")).toBeNull();
    expect(decidePulseSpoken("先说话 [脉搏] 句中不认")).toBeNull();
    expect(decidePulseSpoken("第一行\n[脉搏] 非首行不认")).toBeNull();
  });

  it("光杆标记（余文 trim 后为空）不认——没有可说的话不算 speak", async () => {
    const { decidePulseSpoken } = await import("@wudao-org/companion-wiring/spoken");
    expect(decidePulseSpoken("[脉搏]")).toBeNull();
    expect(decidePulseSpoken("[脉搏]   \n  ")).toBeNull();
  });

  it("directive 前缀 [脉搏·显化] 不碰撞（产出面拿到 directive 形文本也不误认）", async () => {
    const { decidePulseSpoken } = await import("@wudao-org/companion-wiring/spoken");
    expect(decidePulseSpoken("[脉搏·显化] 你心里有个念头在长大：")).toBeNull();
  });
});

describe("Plan6 T2 — renderPulseSpokenNotice（通知卡渲染串）", () => {
  it("两行：💓 卡行 + 「详情 /pulse」提示（无尾换行——调用方补）", async () => {
    const { renderPulseSpokenNotice } = await import("@wudao-org/companion-wiring/spoken");
    expect(renderPulseSpokenNotice("这个测试反复红，先看看是不是收尾没跑聚焦")).toBe(
      "💓 小精灵：这个测试反复红，先看看是不是收尾没跑聚焦\n详情 /pulse",
    );
  });
});

describe("Plan6 T2 — pulseSpokenEvent（事件行构造）", () => {
  it("kind pulse-spoken · sourceId=spoken-<thoughtId> · payload 全文 · atMs 透传", async () => {
    const { pulseSpokenEvent, PULSE_SPOKEN_EVENT_KIND } = await import("@wudao-org/companion-wiring/spoken");
    expect(PULSE_SPOKEN_EVENT_KIND).toBe("pulse-spoken");
    expect(pulseSpokenEvent("thought-abc123", "说出口的文本", 4321)).toEqual({
      sourceId: "spoken-thought-abc123",
      kind: "pulse-spoken",
      payload: { text: "说出口的文本" },
      atMs: 4321,
    });
  });

  it("payload.text 截 200（超长截断；边界 200 恰不截）", async () => {
    const { pulseSpokenEvent, PULSE_SPOKEN_PAYLOAD_MAX } = await import("@wudao-org/companion-wiring/spoken");
    expect(PULSE_SPOKEN_PAYLOAD_MAX).toBe(200);
    const exact = "x".repeat(200);
    expect((pulseSpokenEvent("t", exact, 0).payload as { text: string }).text).toBe(exact);
    const long = "字".repeat(250);
    expect((pulseSpokenEvent("t", long, 0).payload as { text: string }).text).toBe("字".repeat(200));
  });
});

// ---------------------------------------------------------------------------
// 2. 收口决策执行器 —— settleCompanionTurnOutput（面全注入，T5 决策函数扩展）。
// ---------------------------------------------------------------------------

describe("Plan6 T2 — settleCompanionTurnOutput speak 线（决策执行器单测）", () => {
  const directive = "[脉搏·显化] 你心里有个念头在长大：\n- 念头：mood:mood:挂念\n- 强度：0.80（档位由确定性政策定，模型不自决）";

  interface ThoughtRow { readonly id: string; readonly topic: string; readonly text: string; readonly createdAtMs: number }
  interface EventRow { readonly sourceId: string; readonly kind: string; readonly payload: unknown; readonly atMs: number }
  interface Faces {
    readonly thoughts: ThoughtRow[];
    readonly events: EventRow[];
    readonly notices: string[];
    readonly appendThought: (t: ThoughtRow) => Promise<boolean>;
    readonly appendSpokenEvent: (e: EventRow) => Promise<boolean>;
    readonly emitNotice: (text: string) => void;
    readonly saveLesson: (l: { kind: "lesson"; text: string; tags: readonly string[] }) => Promise<void>;
  }

  function mockFaces(): Faces {
    const thoughts: ThoughtRow[] = [];
    const events: EventRow[] = [];
    const notices: string[] = [];
    return {
      thoughts,
      events,
      notices,
      appendThought: async (t) => { thoughts.push(t); return true; },
      appendSpokenEvent: async (e) => { events.push(e); return true; },
      emitNotice: (text) => { notices.push(text); },
      saveLesson: async () => {},
    };
  }

  it("产出带行首 [脉搏] → 通知卡恰一次 + pulse-spoken 事件行（sourceId 键于念头行 id）+ thought 照落", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(directive, "[脉搏] 这个点你可能想先记下来", faces, 1234);
    // 通知卡恰一次（渲染串 = 纯函数产出）。
    expect(faces.notices).toEqual(["💓 小精灵：这个点你可能想先记下来\n详情 /pulse"]);
    // pulse_thought 照落（T5 既有面不回退）。
    expect(faces.thoughts).toHaveLength(1);
    // 事件行恰一条：sourceId = spoken-<念头行 id>（同 directive 重放 → 同 id → 幂等）。
    expect(faces.events).toEqual([{
      sourceId: `spoken-${faces.thoughts[0]!.id}`,
      kind: "pulse-spoken",
      payload: { text: "这个点你可能想先记下来" },
      atMs: 1234,
    }]);
  });

  it("通知卡先于任何 await（说话不被磁盘记账延迟）——notices 在 thoughts 之前已写", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const order: string[] = [];
    const faces = {
      appendThought: async (t: ThoughtRow) => { order.push("thought"); return true; },
      appendSpokenEvent: async (e: EventRow) => { order.push("event"); return true; },
      emitNotice: () => { order.push("notice"); },
      saveLesson: async () => { order.push("lesson"); },
    };
    await settleCompanionTurnOutput(directive, "[脉搏] 先说话", faces, 1);
    expect(order[0]).toBe("notice");
  });

  it("无标记 → 照常 silent：thought 照落、零通知、零事件（T5 行为不回退）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(directive, "沉淀：这个念头先记下不用打扰人。", faces, 1234);
    expect(faces.thoughts).toHaveLength(1);
    expect(faces.notices).toEqual([]);
    expect(faces.events).toEqual([]);
  });

  it("标记非行首（缩进）→ silent（识别与渲染同源，决策面已钉）", async () => {
    const { settleCompanionTurnOutput } = await import("../src/repl.js");
    const faces = mockFaces();
    await settleCompanionTurnOutput(directive, "  [脉搏] 缩进不算说出口", faces, 1234);
    expect(faces.notices).toEqual([]);
    expect(faces.events).toEqual([]);
    expect(faces.thoughts).toHaveLength(1); // thought 落的是事实，照落
  });
});

// ---------------------------------------------------------------------------
// 3. repl 收口缝源码钉 —— settle 调用块注入两新面，且在 companionTurn 收口块
//    与 off 门之内（companion turn 内部面；任务轮路径零涉——字节全等不受触）。
// ---------------------------------------------------------------------------

describe("Plan8.6 — answerAfterDirective（只认本指令之后的产出）", () => {
  const DIRECTIVE = "[脉搏·显化] 你心里有个念头在长大：\n- 念头：drive:first-contact:news";

  it("配额挂起/中断的空轮：一条新 assistant 都没有 → null（绝不捞上一轮人的回答）", async () => {
    const { answerAfterDirective } = await import("@wudao-org/companion-wiring/spoken");
    // 实测形态：用户问「我想吃蛋糕」，助手答完，随后伴侣指令进来但一个字没生成。
    const rows = [
      { role: "user", content: "我想吃蛋糕，和咖啡，你呢" },
      { role: "assistant", content: "哈哈，我不会真的吃也喝不了——" },
      { role: "user", content: DIRECTIVE },
    ];
    expect(answerAfterDirective(rows, DIRECTIVE)).toBeNull();
  });

  it("本指令之后有产出 → 取它（最近一条 assistant）", async () => {
    const { answerAfterDirective } = await import("@wudao-org/companion-wiring/spoken");
    const rows = [
      { role: "user", content: "旧问题" },
      { role: "assistant", content: "旧回答" },
      { role: "user", content: DIRECTIVE },
      { role: "assistant", content: "[脉搏] 新产出" },
    ];
    expect(answerAfterDirective(rows, DIRECTIVE)).toBe("[脉搏] 新产出");
  });

  it("provider 报错尾不是产出 → null（真机五条「念头」全是 (error: …) 的定谳）", async () => {
    const { answerAfterDirective, isErrorContent } = await import("@wudao-org/companion-wiring/spoken");
    // 真机形态（glm-code 模型不存在）：run 层把 400 合成为 assistant 尾。
    const errTail = '(error: provider request failed: 400 {"type":"error","error":{"type":"invalid_request_error","code":"1211","message":"[1211][模型不存在，请检查模型代码。]"}} — glm-code)';
    const rows = [
      { role: "user", content: DIRECTIVE },
      { role: "assistant", content: errTail },
    ];
    // 错误不是产出：念头不落、spoken 不报、person-seed 不熏、thought-pulse 不注。
    expect(answerAfterDirective(rows, DIRECTIVE)).toBeNull();
    expect(isErrorContent(errTail)).toBe(true);
    expect(isErrorContent("[脉搏] 真产出")).toBe(false);
    expect(isErrorContent("(interrupted)")).toBe(false); // 中断另有判定（isUnfinishedTail）
  });

  it("找不到指令行 → 退化为尾部首个 assistant（真人轮旧行为逐字节不变）", async () => {
    const { answerAfterDirective } = await import("@wudao-org/companion-wiring/spoken");
    const rows = [
      { role: "user", content: "问题" },
      { role: "assistant", content: "回答" },
    ];
    expect(answerAfterDirective(rows, "[脉搏·显化] 不在史里的指令")).toBe("回答");
  });
});

describe("Plan6 T2 — repl 收口缝接线（源码钉）", () => {
  it("settle 调用注入 emitNotice（stdout）+ appendSpokenEvent（store events 面）", () => {
    const src = replSrc();
    // companion-spoken 纯面被 repl 侧消费。开源断连弧（2026-12-07）：私有包
    // import 收口进 companion-bridge——钉子同步改钉 bridge 块（spoken 四面
    // decidePulseSpoken/renderPulseSpokenNotice/pulseSpokenEvent/answerAfterDirective）。
    expect(src).toContain("from \"./companion-bridge.js\"");
    expect(src).toMatch(/decidePulseSpoken,/);
    expect(src).toMatch(/renderPulseSpokenNotice,/);
    expect(src).toMatch(/pulseSpokenEvent,/);
    expect(src).toMatch(/answerAfterDirective,/);
    // settle 调用块的两新面。
    expect(src).toContain("emitNotice: (text) => stdout.write(`${text}\\n\\n`),");
    expect(src).toContain("appendSpokenEvent: (e) => companionEventsStore.events.append(e),");
    // 收口缝定位：companionTurn 收口块内、off 门内（off = speak 线零动作）。
    const settleClaimedIdx = src.indexOf("companionTurnGate.settleClaimed();");
    const offGateIdx = src.indexOf("if (companionRuntime.getMode() !== \"off\") {");
    const emitIdx = src.indexOf("emitNotice: (text) => stdout.write(`${text}\\n\\n`),");
    expect(settleClaimedIdx).toBeGreaterThan(-1);
    expect(offGateIdx).toBeGreaterThan(-1);
    expect(emitIdx).toBeGreaterThan(offGateIdx); // off 门之内
    expect(emitIdx).toBeGreaterThan(settleClaimedIdx); // companionTurn 收口块之内
  });
});
