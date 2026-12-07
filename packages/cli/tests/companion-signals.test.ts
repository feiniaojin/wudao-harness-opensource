// M-Companion Plan3 T5 —— companion 信号适配（mission/goal 停滞投影）确定性验收。
// 纯投影：missionFace/goalFace 全部用结构桩（mock faces）注入，nowMs 字面量注入，
// 无 fs、无系统钟——readSignalInputs 只做词表映射 + 聚合，不做任何阈值判定
// （阈值判定是 @wudao-org/companion evaluateSignals 的事，属 T2 已验收范围）。
// 词表钉死：mission ACTIVE 集 = {"active"}（mission-model.ts 全词表
// active|completed|abandoned|stale 中唯一在途态）；goal LIVE 集 =
// {"active","paused","budget_limited"}（core goal-state.ts LiveGoalStatus）。
import { describe, it, expect } from "vitest";
import { readSignalInputs } from "@wudao-org/companion-wiring/signals";

const NOW = 1_760_000_000_000;

type MissionRow = { status: string; oldestTodoSinceMs: number | null };
type GoalRow = {
  status: string;
  budgetRemainingPermil: number | null;
  lastSettlementMs: number | null;
};

const missionFace = (rows: MissionRow[]) => ({ listMissions: () => rows });
const goalFace = (row: GoalRow | null) => ({ replay: () => row });

describe("M-Companion T5 — mission 投影（三态 + 词表 + 聚合）", () => {
  it("无 mission（空列表）→ active=false、oldestTodoSinceMs=null", () => {
    const out = readSignalInputs({ missionFace: missionFace([]), goalFace: goalFace(null), nowMs: NOW });
    expect(out.mission).toEqual({ active: false, oldestTodoSinceMs: null });
  });

  it("活跃带停滞锚（oldestTodoSinceMs 直取透传，不掺时钟运算）", () => {
    const since = NOW - 45 * 60_000;
    const out = readSignalInputs({
      missionFace: missionFace([{ status: "active", oldestTodoSinceMs: since }]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.mission).toEqual({ active: true, oldestTodoSinceMs: since });
  });

  it("活跃无停滞锚（todo 锚 null = 无从判距）→ active=true、oldestTodoSinceMs=null", () => {
    const out = readSignalInputs({
      missionFace: missionFace([{ status: "active", oldestTodoSinceMs: null }]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.mission).toEqual({ active: true, oldestTodoSinceMs: null });
  });

  it("只有终态 mission（completed/abandoned/stale）→ active=false（词表钉死：ACTIVE 集仅 active）", () => {
    const out = readSignalInputs({
      missionFace: missionFace([
        { status: "completed", oldestTodoSinceMs: NOW - 9_000_000 },
        { status: "abandoned", oldestTodoSinceMs: NOW - 9_000_000 },
        { status: "stale", oldestTodoSinceMs: NOW - 9_000_000 },
      ]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.mission).toEqual({ active: false, oldestTodoSinceMs: null });
  });

  it("多个活跃 mission → 取最老（min）非空 todo 锚；终态 mission 的锚不参聚", () => {
    const older = NOW - 2 * 60 * 60_000;
    const newer = NOW - 30 * 60_000;
    const out = readSignalInputs({
      missionFace: missionFace([
        { status: "active", oldestTodoSinceMs: newer },
        { status: "completed", oldestTodoSinceMs: NOW - 99 * 60 * 60_000 },
        { status: "active", oldestTodoSinceMs: older },
      ]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.mission).toEqual({ active: true, oldestTodoSinceMs: older });
  });

  it("活跃 mission 均无锚（含一个 null）→ oldestTodoSinceMs=null，不借终态锚", () => {
    const out = readSignalInputs({
      missionFace: missionFace([
        { status: "active", oldestTodoSinceMs: null },
        { status: "active", oldestTodoSinceMs: null },
      ]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.mission).toEqual({ active: true, oldestTodoSinceMs: null });
  });
});

describe("M-Companion T5 — goal 投影（三态 + LIVE 词表）", () => {
  it("replay()=null（无 goal 条目）→ active=false、budgetRemaining=false、lastSettlementMs=null", () => {
    const out = readSignalInputs({
      missionFace: missionFace([]),
      goalFace: goalFace(null),
      nowMs: NOW,
    });
    expect(out.goal).toEqual({ active: false, budgetRemaining: false, lastSettlementMs: null });
  });

  it("live 有预算（active，remaining=500‰）→ active=true、budgetRemaining=true、结算时刻透传", () => {
    const settled = NOW - 20 * 60_000;
    const out = readSignalInputs({
      missionFace: missionFace([]),
      goalFace: goalFace({ status: "active", budgetRemainingPermil: 500, lastSettlementMs: settled }),
      nowMs: NOW,
    });
    expect(out.goal).toEqual({ active: true, budgetRemaining: true, lastSettlementMs: settled });
  });

  it("live 无预算（budget_limited，remaining=0‰）→ active=true、budgetRemaining=false（信号面如实：没钱可烧）", () => {
    const out = readSignalInputs({
      missionFace: missionFace([]),
      goalFace: goalFace({ status: "budget_limited", budgetRemainingPermil: 0, lastSettlementMs: NOW - 60_000 }),
      nowMs: NOW,
    });
    expect(out.goal).toEqual({ active: true, budgetRemaining: false, lastSettlementMs: NOW - 60_000 });
  });

  it("paused 也在 LIVE 集（目标仍在桌上）；remaining=null（未设预算）→ budgetRemaining=false、不臆造数字", () => {
    const out = readSignalInputs({
      missionFace: missionFace([]),
      goalFace: goalFace({ status: "paused", budgetRemainingPermil: null, lastSettlementMs: null }),
      nowMs: NOW,
    });
    expect(out.goal).toEqual({ active: true, budgetRemaining: false, lastSettlementMs: null });
  });

  it("终态 status（complete/error/idle 词表外）→ active=false（纯投影：字段仍如实透传，active 旗裁决生死）", () => {
    const settled = NOW - 60_000;
    const out = readSignalInputs({
      missionFace: missionFace([]),
      goalFace: goalFace({ status: "complete", budgetRemainingPermil: 100, lastSettlementMs: settled }),
      nowMs: NOW,
    });
    expect(out.goal).toEqual({ active: false, budgetRemaining: true, lastSettlementMs: settled });
  });
});

describe("M-Companion T5 — 组合 + 时钟注入", () => {
  it("全量组合：活跃带锚 mission + live 有预算有结算 goal → SignalInputs 全形钉死", () => {
    const since = NOW - 3 * 60 * 60_000;
    const settled = NOW - 30 * 60_000;
    const out = readSignalInputs({
      missionFace: missionFace([{ status: "active", oldestTodoSinceMs: since }]),
      goalFace: goalFace({ status: "active", budgetRemainingPermil: 720, lastSettlementMs: settled }),
      nowMs: NOW,
    });
    expect(out).toEqual({
      nowMs: NOW,
      // Plan8.7 —— 陪伴面（未注入 lastUserTurnMs = 无从判距 → null）。
      userAwayMs: null,
      mission: { active: true, oldestTodoSinceMs: since },
      goal: { active: true, budgetRemaining: true, lastSettlementMs: settled },
    });
  });

  it("nowMs 字面量直通（适配层不碰时钟；换 nowMs 只改投影的 nowMs，锚/结算原样）", () => {
    const deps = {
      missionFace: missionFace([{ status: "active", oldestTodoSinceMs: 1_759_000_000_000 }]),
      goalFace: goalFace({ status: "active", budgetRemainingPermil: 10, lastSettlementMs: 1_759_000_000_000 }),
    };
    const a = readSignalInputs({ ...deps, nowMs: NOW });
    const b = readSignalInputs({ ...deps, nowMs: NOW + 123_456 });
    expect(a.nowMs).toBe(NOW);
    expect(b.nowMs).toBe(NOW + 123_456);
    expect(b.mission.oldestTodoSinceMs).toBe(1_759_000_000_000);
    expect(b.goal.lastSettlementMs).toBe(1_759_000_000_000);
  });
});
