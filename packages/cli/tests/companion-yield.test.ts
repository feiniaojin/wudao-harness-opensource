// M-Companion Plan3 T7 —— 让位 + 两态判定 验收。
// 面：gate 的 claim 在途面（currentClaimed/settleClaimed）与让位清空（clearPending）·
// 让位判定 companionYieldToHumanInput（mock 中断面：companion 轮在途时人类输入 →
// abort 恰一次 + 停泊队列清空；非 companion 轮/无轮在途 → 零动作，既有暂存语义
// 不变）· runtime 两态（注入的 isRunInFlight=true → decideBeat task-busy 拒）·
// repl 接线源码钉（park 缝让位分支 / settleClaimed 收口 / run-settle+user-turn
// activity 证据行 / readActivity 聚合 activity 行）。夹具只写 mkdtemp tmpdir
// （never-delete 红线）；时钟全注入。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { SignalInputs, ContextTuple } from "@wudao-org/companion";
import { createCompanionRuntime, utcDay } from "@wudao-org/companion-wiring/runtime";
import { createCompanionTurnGate, COMPANION_DIRECTIVE_PREFIX } from "../src/tools.js";
import { companionYieldToHumanInput, createCompanionYieldDecision } from "../src/repl-commands.js";

const replSrc = (): string =>
  readFileSync(fileURLToPath(new URL("../src/repl.ts", import.meta.url)), "utf8");

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "pulse-t7-yield-")); });
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => {});
});

const directiveOf = (n: number): string =>
  `${COMPANION_DIRECTIVE_PREFIX} 你心里有个念头在长大：\n- 念头：pressure:self-check#${n}`;

// ---------------------------------------------------------------------------
// 1. gate 的 claim 在途面 —— 让位判定的唯一事实源。
// ---------------------------------------------------------------------------

describe("T7 — CompanionTurnGate claim 在途面", () => {
  it("claim 命中 → currentClaimed=true；settleClaimed 收口 → false；可循环", () => {
    const gate = createCompanionTurnGate();
    expect(gate.currentClaimed()).toBe(false); // 出厂无在途
    gate.park(directiveOf(1));
    expect(gate.currentClaimed()).toBe(false); // 只 park 不算在途——没成轮
    expect(gate.claim(directiveOf(1))).toBe(true);
    expect(gate.currentClaimed()).toBe(true); // 轮在途
    gate.settleClaimed();
    expect(gate.currentClaimed()).toBe(false); // 收口复位
    // 下一轮照常可 claim（settle 不伤队列语义）。
    gate.park(directiveOf(2));
    expect(gate.claim(directiveOf(2))).toBe(true);
    expect(gate.currentClaimed()).toBe(true);
    gate.settleClaimed();
  });

  it("claim 不命中（人类文本/非头）→ currentClaimed 不动", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    expect(gate.claim("先回答我这个")).toBe(false);
    expect(gate.currentClaimed()).toBe(false); // 人类插队不产生在途标记
  });

  it("clearPending 清空停泊队列、不动 claim 在途位（在途位由收口 settle 收）", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    gate.park(directiveOf(2));
    expect(gate.claim(directiveOf(1))).toBe(true); // 第一条成轮，第二条停泊
    gate.clearPending();
    expect(gate.pending()).toEqual([]); // 停泊 directive 不再争道
    expect(gate.currentClaimed()).toBe(true); // 被中断的轮仍需正常收口
    gate.settleClaimed();
    expect(gate.currentClaimed()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// 2. 让位判定 —— mock 中断面（abortRun 恰一次/零次），脉冲永不凌驾于人。
// ---------------------------------------------------------------------------

describe("T7 — companionYieldToHumanInput（mock 中断面）", () => {
  it("companion 轮在途 + 人类输入 → 让位：abortRun 恰一次，停泊队列清空", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    gate.park(directiveOf(2)); // 停泊的兄弟 directive——让位后不得争道
    expect(gate.claim(directiveOf(1))).toBe(true);
    let aborts = 0;
    const yielded = companionYieldToHumanInput({
      gate,
      isRunInFlight: () => true,
      abortRun: () => { aborts += 1; },
    });
    expect(yielded).toBe(true);
    expect(aborts).toBe(1); // Esc 同型中断，恰好一次
    expect(gate.pending()).toEqual([]); // 让位清空停泊队列
  });

  it("非 companion 轮在途（人类/任务轮）→ 零动作：不 abort、队列原样（steering/暂存语义不变）", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1)); // 有停泊 directive，但当前在途轮不是 companion
    let aborts = 0;
    const yielded = companionYieldToHumanInput({
      gate,
      isRunInFlight: () => true,
      abortRun: () => { aborts += 1; },
    });
    expect(yielded).toBe(false);
    expect(aborts).toBe(0);
    expect(gate.pending()).toEqual([directiveOf(1)]); // 停泊承诺仍兑现
  });

  it("companion 轮已收口（claim 不在途）→ 不让位：abort 零次", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    expect(gate.claim(directiveOf(1))).toBe(true);
    gate.settleClaimed(); // 轮已结束
    let aborts = 0;
    expect(companionYieldToHumanInput({
      gate,
      isRunInFlight: () => true, // 另一个（非 companion）run 在途
      abortRun: () => { aborts += 1; },
    })).toBe(false);
    expect(aborts).toBe(0);
  });

  it("claim 在途但无 run 在途（about-to-start/收口窗口）→ 不让位：abort 零次", () => {
    const gate = createCompanionTurnGate();
    gate.park(directiveOf(1));
    expect(gate.claim(directiveOf(1))).toBe(true);
    let aborts = 0;
    expect(companionYieldToHumanInput({
      gate,
      isRunInFlight: () => false, // activeGen === null
      abortRun: () => { aborts += 1; },
    })).toBe(false);
    expect(aborts).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2b. 让位决策闩（T7 R1）——主通道（取线点）与 park 缝共用：一轮恰一次 abort。
// ---------------------------------------------------------------------------

describe("T7 R1 — createCompanionYieldDecision（一次性闩）", () => {
  const armCompanion = (gate: ReturnType<typeof createCompanionTurnGate>): string => {
    const d = directiveOf(1);
    gate.park(d);
    gate.claim(d);
    return d;
  };

  it("主通道形状：companion 在途 + 用户行到达 → 让位一次；同轮后续行（闩）零再 abort 零再回执", () => {
    const gate = createCompanionTurnGate();
    armCompanion(gate);
    gate.park(directiveOf(2)); // 停泊兄弟——首轮让位即清
    let aborts = 0;
    let receipts = 0;
    const decision = createCompanionYieldDecision({
      gate,
      isRunInFlight: () => true, // abort 异步收口：第二条到达时 run 仍在途
      abortRun: () => { aborts += 1; },
      onYield: () => { receipts += 1; },
    });
    expect(decision.maybeYield()).toBe(true); // 第一条用户行 → 让位
    expect(aborts).toBe(1);
    expect(receipts).toBe(1);
    expect(gate.pending()).toEqual([]);
    expect(decision.maybeYield()).toBe(false); // 第二条用户行（同轮）→ 闩拒
    expect(aborts).toBe(1); // 恰一次
    expect(receipts).toBe(1); // 单回执
  });

  it("reArm（下一个 companion claim 成轮）→ 重新武装，可再让位", () => {
    const gate = createCompanionTurnGate();
    armCompanion(gate);
    let aborts = 0;
    const decision = createCompanionYieldDecision({
      gate,
      isRunInFlight: () => true,
      abortRun: () => { aborts += 1; },
    });
    expect(decision.maybeYield()).toBe(true);
    gate.settleClaimed(); // 上一陪伴轮收口
    const d2 = directiveOf(2);
    gate.park(d2);
    gate.claim(d2); // 新陪伴轮
    decision.reArm(); // claim 成轮处调用
    expect(decision.maybeYield()).toBe(true);
    expect(aborts).toBe(2); // 两个陪伴轮各让位一次
  });

  it("非 companion 轮在途 → maybeYield 恒 false 且不消耗闩（回执零）", () => {
    const gate = createCompanionTurnGate();
    let aborts = 0;
    const decision = createCompanionYieldDecision({
      gate,
      isRunInFlight: () => true,
      abortRun: () => { aborts += 1; },
    });
    expect(decision.maybeYield()).toBe(false);
    expect(aborts).toBe(0);
    // 之后 companion 轮真在途 → 仍可让位（false 判定不置闩）。
    armCompanion(gate);
    expect(decision.maybeYield()).toBe(true);
    expect(aborts).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. 两态判定 —— runtime：注入的 isRunInFlight=true → task-busy 拒。
// ---------------------------------------------------------------------------

describe("T7 — 两态判定（runtime task-busy）", () => {
  const BASE_NOW = Date.UTC(2026, 10, 17, 10, 0, 0);
  const stallSignals = (nowMs: number): SignalInputs => ({
    nowMs,
    mission: { active: true, oldestTodoSinceMs: nowMs - 4 * 86_400_000 },
    goal: { active: true, budgetRemaining: true, lastSettlementMs: nowMs - 4 * 86_400_000 },
  });
  const tupleStub = (nowMs: number): ContextTuple => ({
    workspace: "test", domain: "general", actionClass: "think", outcomeBand: "unknown",
    dayOfWeek: new Date(nowMs).getUTCDay(), hourBand: "morning", daysSinceBucket: "none",
  });
  const make = (runInFlight: boolean) => createCompanionRuntime({
    rootDir: root,
    now: () => BASE_NOW,
    ownerId: `t7-${runInFlight ? "busy" : "idle"}`,
    readSignals: stallSignals,
    readActivity: () => ({ activityMs: 0, idleMs: 0 }),
    isRunInFlight: () => runInFlight,
    buildTuple: tupleStub,
  });

  it("run 在途（isRunInFlight=true）→ task-busy：零 beat 零注入零事件行", async () => {
    const rt = make(true);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r.reason).toBe("task-busy");
    expect(r.acted).toBe(false);
    expect(r.injectionQueued).toBe(false);
    expect(rt.takeInjection()).toBeUndefined();
    // task-busy 是静默拒：不落 beat 事件行（区分于 acted 的记账）。
    const events = await readFile(join(root, ".wudao", "companion", "events.jsonl"), "utf8").catch(() => "");
    expect(events).not.toContain(`"kind":"beat"`);
  });

  it("对照：同信号无 run 在途 → beat（两态翻转即全决策差异）", async () => {
    const rt = make(false);
    rt.setMode("signal");
    const r = await rt.tick();
    expect(r.reason).toBe("beat");
    expect(r.acted).toBe(true);
    expect(utcDay(BASE_NOW)).toBe("2026-11-17");
  });
});

// ---------------------------------------------------------------------------
// 4. repl 接线源码钉 —— park 缝让位分支 / settleClaimed 收口 / activity 证据行 /
//    readActivity 聚合 activity 行 / isRunInFlight 真源。
// ---------------------------------------------------------------------------

describe("T7 — repl 接线（源码钉）", () => {
  it("park 缝（onParkedLine，命令 await 窗等无 pending question 时刻的入口）带让位判定", () => {
    const src = replSrc();
    const parkIdx = src.indexOf("const onParkedLine = (line: string): void => {");
    expect(parkIdx).toBeGreaterThan(0);
    const yieldIdx = src.indexOf("companionYield.maybeYield();", parkIdx);
    expect(yieldIdx).toBeGreaterThan(parkIdx); // 让位判定在 park 缝内
    const pushIdx = src.indexOf("pendingLines.push(line);", parkIdx);
    expect(pushIdx).toBeGreaterThan(yieldIdx); // 判定先于暂存（让位的轮先被中断）
  });

  it("让位主通道（T7 R1）：主循环取线点（companion 提交 fire-and-forget 时的真实用户入口）带判定", () => {
    const src = replSrc();
    const questionIdx = src.indexOf('line = await rl.question("wudao> ");');
    expect(questionIdx).toBeGreaterThan(0);
    const mainYieldIdx = src.indexOf('if (line.trim() !== "") companionYield.maybeYield();', questionIdx);
    expect(mainYieldIdx).toBeGreaterThan(questionIdx); // 取到线即判定（空行不算提交）
    const bangIdx = src.indexOf("const bang = parseBangCommand(line);", questionIdx);
    expect(bangIdx).toBeGreaterThan(mainYieldIdx); // 判定在解析之前——任何非空人类行（含命令）都让位
  });

  it("让位中断面 = Esc/^C 同型三件套：interrupted 置位 → abort 信号 → gen.return 兜底", () => {
    const src = replSrc();
    const facesIdx = src.indexOf("abortRun: () => {");
    expect(facesIdx).toBeGreaterThan(0);
    const intrIdx = src.indexOf("interrupted = true;", facesIdx);
    const abortIdx = src.indexOf("activeAbort?.abort();", facesIdx);
    expect(intrIdx).toBeGreaterThan(facesIdx);
    expect(abortIdx).toBeGreaterThan(intrIdx); // 与 onSigint 同序：先置位再 abort
    const retIdx = src.indexOf("void activeGen.return(undefined as never);", abortIdx);
    expect(retIdx).toBeGreaterThan(abortIdx); // 兜底在 abort 之后（onSigint 三件套同序）
    const blockEnd = src.indexOf("onYield: () => {", facesIdx);
    expect(retIdx).toBeLessThan(blockEnd); // 同一 faces 块内
    expect(src.slice(blockEnd, blockEnd + 200)).toContain("已让位"); // 回执只走 onYield 一处
  });

  it("闩的武装面：companion claim 成轮处 reArm（每轮恰好一次让位机会）", () => {
    const src = replSrc();
    const claimIdx = src.indexOf("const companionTurn = companionTurnGate.claim(turnText);");
    expect(claimIdx).toBeGreaterThan(0);
    const reArmIdx = src.indexOf("if (companionTurn) companionYield.reArm();", claimIdx);
    expect(reArmIdx).toBeGreaterThan(claimIdx);
  });

  it("收口：工具面恢复之后 settleClaimed 复位在途标记", () => {
    const src = replSrc();
    const restoreIdx = src.indexOf("state.tools = toolsBackup;");
    expect(restoreIdx).toBeGreaterThan(0);
    const settleIdx = src.indexOf("companionTurnGate.settleClaimed();", restoreIdx);
    expect(settleIdx).toBeGreaterThan(restoreIdx); // settle 在工具面恢复之后（同一收口块）
  });

  it("activity 证据行：用户轮与 run 收口各落一行，均在 !companionTurn 门下", () => {
    const src = replSrc();
    expect(src).toContain('if (!companionTurn) recordCompanionActivity("user-turn");');
    expect(src).toContain('if (!companionTurn) recordCompanionActivity("run-settle");');
    // sourceId 幂等键模板：run-/user- 前缀 + 会话 id + 会话序号。
    expect(src).toContain('`${kind === "run-settle" ? "run" : "user"}-${sid}-${companionActSeq}`');
  });

  it("readActivity 聚合 activity 行（beat 行近似退役）+ run 在途算 activity 但排除 companion 自身轮", () => {
    const src = replSrc();
    // 证据刷新只取 run-settle/user-turn 行（beat 是脉冲自身动作，不算 engagement）。
    expect(src).toContain('companionEventsStore.events.list(["user-turn", "run-settle"])');
    // readActivity 的 run 在途面与 isRunInFlight 同源（activeGen），且防自我充压：
    // companion 自身轮不算 activity（R1）。
    const readActIdx = src.indexOf("readActivity: (nowMs) => {");
    expect(readActIdx).toBeGreaterThan(0);
    expect(src.slice(readActIdx, readActIdx + 900)).toContain(
      "activeGen !== null && !companionTurnGate.currentClaimed()",
    );
    // isRunInFlight 真源钉（T6 已接，T7 复核）：runTurn 在途=busy。
    expect(src).toContain("isRunInFlight: () => activeGen !== null,");
  });
});
