// 调研 139 E19（a reference harness formal-proof 范式）—— lane-verdicts.ts 决策表的验收：
//   ① 全叉积枚举：每张表 State×Action 全组合各断言一条（表驱动生成），
//      oracle 是改造前 lanes.ts 各 if 链的**独立转录**（不是表的再读——
//      表读表等于同义反复，oracle 与表分立才构成等价证明）；
//   ② 黄金一致性守卫：全部表的枚举输出 + steering 表序 + 命令面通知文案
//      序列化进 golden 文件（含 sha256），任何表变更必须显式再生成：
//        UPDATE_LANE_GOLDEN=1 npx vitest run tests/lane-verdicts.test.ts
//   ③ 字节冻结钉：七个命令面门通知文案与改造前字面量逐字节相等（含
//      全/半角括号差异——别「归一」）。
// 黄金文件首建于本弧（重构弧）：冻结的是改造前现状行为。
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  CRON_DRAIN_DECISIONS, IDLE_SEAM_DECISIONS, LANE_COMMAND_FACES, MICROCOMPACT_DECISIONS, QUOTA_WAKE_DECISIONS, STEERING_DRAIN_TABLE,
  decideCommandFace, decideCronDrain, decideIdleSeamHold, decideMicrocompactGate, decideQuotaWake, decideSteeringDrain,
  type CronDrainState, type IdleSeamHoldState, type LaneCommandName, type MicrocompactGateState, type QuotaWakeState, type SteeringAvailability, type SteeringLaneName,
} from "../src/driver/lane-verdicts.js";

const GOLDEN_PATH = join(__dirname, "golden", "lane-verdicts.golden.json");

// ── 全叉积生成器（canonical 序：首旗外层 → 末旗内层，二进制递增） ──────────

function idleSeamStates(): IdleSeamHoldState[] {
  const out: IdleSeamHoldState[] = [];
  for (let b = 0; b < 32; b += 1) {
    out.push({
      busy: ((b >> 4) & 1) === 1,
      interrupted: ((b >> 3) & 1) === 1,
      compacting: ((b >> 2) & 1) === 1,
      inactive: ((b >> 1) & 1) === 1,
      disposed: (b & 1) === 1,
    });
  }
  return out;
}

const STEERING_LANES: readonly SteeringLaneName[] = ["user", "cron", "peer", "childMail", "monitor", "detach", "system"];

function steeringAvailabilities(): SteeringAvailability[] {
  const out: SteeringAvailability[] = [];
  for (let b = 0; b < 128; b += 1) {
    const a: Record<string, boolean> = {};
    STEERING_LANES.forEach((lane, i) => { a[lane] = ((b >> (6 - i)) & 1) === 1; });
    out.push(a as SteeringAvailability);
  }
  return out;
}

function cronDrainStates(): CronDrainState[] {
  return [
    { present: false, isWake: false },
    { present: false, isWake: true }, // 不可达防御行（isWake ⇒ present）
    { present: true, isWake: false },
    { present: true, isWake: true },
  ];
}

function quotaWakeStates(): QuotaWakeState[] {
  return [
    { started: false, overCap: false },
    { started: false, overCap: true },
    { started: true, overCap: false },
    { started: true, overCap: true },
  ];
}

function microcompactStates(): MicrocompactGateState[] {
  const out: MicrocompactGateState[] = [];
  for (const occupied of [false, true]) {
    for (const killSwitch of [false, true]) {
      for (const emptyMessages of [false, true]) {
        for (const idleOverHour of [false, true]) {
          for (const opportunity of ["none", "usage_over", "cache_dying"] as const) {
            out.push({ occupied, killSwitch, emptyMessages, idleOverHour, opportunity });
          }
        }
      }
    }
  }
  return out;
}

const COMMANDS: readonly LaneCommandName[] = ["btw", "goal", "mission", "wish", "journal", "schedule", "loop"];

// ── 独立 oracle：改造前 lanes.ts 各 if 链的逐字转录（等价证明的另一边） ─────

const oracleIdleSeam = (s: IdleSeamHoldState): "hold" | "open" =>
  s.busy || s.interrupted || s.compacting || s.inactive || s.disposed ? "hold" : "open";

/** 改造前 take() ladder 的优先序（独立于 STEERING_DRAIN_TABLE 写死）。 */
const FROZEN_STEERING_PRIORITY: readonly SteeringLaneName[] = [
  "user", "cron", "peer", "childMail", "monitor", "detach", "system",
];

const oracleSteering = (a: SteeringAvailability): SteeringLaneName | undefined =>
  FROZEN_STEERING_PRIORITY.find((lane) => a[lane]);

const oracleCronDrain = (s: CronDrainState): "none" | "steer" | "wake-consumed" => {
  if (!s.present) return "none";
  if (!s.isWake) return "steer";
  return "wake-consumed";
};

const oracleQuotaWake = (s: QuotaWakeState): "consumed" | "halt" | "rearm" => {
  if (s.started) return "consumed";
  if (s.overCap) return "halt";
  return "rearm";
};

const oracleMicrocompact = (s: MicrocompactGateState): { proceed: boolean; reason: "usage_over" | "cache_dying" | undefined } => {
  if (s.occupied || s.killSwitch || s.emptyMessages) return { proceed: false, reason: undefined };
  if (s.idleOverHour) return { proceed: true, reason: undefined };
  if (s.opportunity === "none") return { proceed: false, reason: undefined };
  return { proceed: true, reason: s.opportunity };
};

/** 改造前七处散落门通知字面量的字节冻结钉（勿「归一」全/半角括号）。 */
const FROZEN_GATE_NOTICES: Readonly<Record<LaneCommandName, string>> = {
  btw: "用法：/btw <问题> — 不打断主任务，借用会话缓存前缀旁路提问",
  goal: "(此会话无 goal 界面——/goal 在当前运行时不可用)",
  mission: "(此会话无任务战役界面——/mission 在当前运行时不可用)",
  wish: "（此会话无工作区根——/wish 需要 .wudao/companion 存储）",
  journal: "（此会话无工作区根——/journal 需要 .wudao/companion 存储）",
  schedule: "（durable 调度由 `wudao ui` 宿主承载——启动它管理 durable 任务；会话级调度是 cron_create/cron_list/cron_delete）",
  loop: "(无调度器可用——检查 WUDAO_DISABLE_CRON 与 .wudao/cron.json)",
};

// ── ① 全叉积枚举（表驱动生成，全组合各断言一条） ────────────────────────────

describe("调研 139 E19 — 空闲缝持有门全叉积（2^5=32）", () => {
  it.each(idleSeamStates())("oracle 等价 %j", (s) => {
    expect(decideIdleSeamHold(s), JSON.stringify(s)).toBe(oracleIdleSeam(s));
  });
  it("表行数恰 32（缺键/多键都红——fail-closed 不许藏洞）", () => {
    expect(Object.keys(IDLE_SEAM_DECISIONS).length).toBe(32);
  });
});

describe("调研 139 E19 — steering 排空优先序全叉积（2^7=128）", () => {
  it.each(steeringAvailabilities())("oracle 等价 %j", (a) => {
    expect(decideSteeringDrain(a), JSON.stringify(a)).toBe(oracleSteering(a));
  });
  it("表序与冻结优先序逐行相等（改序=行为弧，须显式过黄金）", () => {
    expect(STEERING_DRAIN_TABLE.map((r) => r.lane)).toEqual([...FROZEN_STEERING_PRIORITY]);
  });
});

describe("调研 139 E19 — cron 注入解码全叉积（4）", () => {
  it.each(cronDrainStates())("oracle 等价 %j", (s) => {
    expect(decideCronDrain(s), JSON.stringify(s)).toBe(oracleCronDrain(s));
  });
  it("表行数恰 4", () => {
    expect(Object.keys(CRON_DRAIN_DECISIONS).length).toBe(4);
  });
});

describe("调研 139 E19 — 配额唤醒重排裁决全叉积（4）", () => {
  it.each(quotaWakeStates())("oracle 等价 %j", (s) => {
    expect(decideQuotaWake(s), JSON.stringify(s)).toBe(oracleQuotaWake(s));
  });
  it("表行数恰 4", () => {
    expect(Object.keys(QUOTA_WAKE_DECISIONS).length).toBe(4);
  });
});

describe("调研 139 E19 — 空闲 microcompact 入口门全叉积（2^4×3=48）", () => {
  it.each(microcompactStates())("oracle 等价 %j", (s) => {
    expect(decideMicrocompactGate(s), JSON.stringify(s)).toEqual(oracleMicrocompact(s));
  });
  it("表行数恰 48", () => {
    expect(Object.keys(MICROCOMPACT_DECISIONS).length).toBe(48);
  });
});

describe("调研 139 E19 — 车道命令面可用门全叉积（7×2=14）", () => {
  it.each(COMMANDS.flatMap((command) => [true, false].map((available) => ({ command, available }))))(
    "oracle 等价 %j",
    ({ command, available }) => {
      expect(decideCommandFace(command, available)).toBe(available ? "dispatch" : "gate");
      if (!available) {
        expect(LANE_COMMAND_FACES[command].gateNotice, `${command} 门通知字节冻结`).toBe(FROZEN_GATE_NOTICES[command]);
      }
    },
  );
});

// ── ② 黄金一致性守卫（表内容 hash 入黄金；变更须显式再生成） ────────────────

function buildGoldenContent(): Record<string, unknown> {
  const families = {
    idleSeam: {
      count: 32,
      entries: idleSeamStates().map((s) => ({ state: s, verdict: decideIdleSeamHold(s) })),
    },
    steeringDrain: {
      count: 128,
      table: STEERING_DRAIN_TABLE.map((r) => ({ lane: r.lane, ruleId: r.ruleId })),
      entries: steeringAvailabilities().map((a) => ({ available: a, winner: decideSteeringDrain(a) ?? null })),
    },
    cronDrain: {
      count: 4,
      entries: cronDrainStates().map((s) => ({ state: s, verdict: decideCronDrain(s) })),
    },
    quotaWake: {
      count: 4,
      entries: quotaWakeStates().map((s) => ({ state: s, verdict: decideQuotaWake(s) })),
    },
    microcompact: {
      count: 48,
      entries: microcompactStates().map((s) => ({ state: s, verdict: decideMicrocompactGate(s) })),
    },
    commandFaces: {
      count: 14,
      gateNotices: COMMANDS.map((c) => ({ command: c, gateNotice: LANE_COMMAND_FACES[c].gateNotice, ruleId: LANE_COMMAND_FACES[c].ruleId })),
      entries: COMMANDS.flatMap((command) => [true, false].map((available) => ({ command, available, verdict: decideCommandFace(command, available) }))),
    },
  };
  const contentsSha256 = createHash("sha256").update(JSON.stringify(families), "utf8").digest("hex");
  return { provenance: "调研 139 E19（a reference harness formal-proof 范式）—— lanes.ts 门禁决策表化首冻", contentsSha256, families };
}

describe("调研 139 E19 — 黄金一致性守卫", () => {
  it("全表内容（枚举输出 + 表序 + 通知文案 + sha256）与黄金文件逐字段相等", () => {
    const content = buildGoldenContent();
    if (process.env.UPDATE_LANE_GOLDEN === "1") {
      mkdirSync(dirname(GOLDEN_PATH), { recursive: true });
      writeFileSync(GOLDEN_PATH, `${JSON.stringify(content, null, 2)}\n`, "utf8");
      return;
    }
    let raw: string;
    try {
      raw = readFileSync(GOLDEN_PATH, "utf8");
    } catch {
      throw new Error(`黄金文件缺失或不可读（${GOLDEN_PATH}）——表内容首冻/再生成：UPDATE_LANE_GOLDEN=1 npx vitest run tests/lane-verdicts.test.ts`);
    }
    const golden = JSON.parse(raw) as ReturnType<typeof buildGoldenContent>;
    expect(content.contentsSha256, "表内容 hash 与黄金不符——表被变更，须显式再生成（UPDATE_LANE_GOLDEN=1 npx vitest run tests/lane-verdicts.test.ts）并在提交信息说明变更语义").toBe(golden.contentsSha256);
    expect(content, "黄金文件内容与当前表全量不一致（hash 相同但内容不同=手工编辑黄金）").toEqual(golden);
  });
});
