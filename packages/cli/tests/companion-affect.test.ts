// M-Within Plan4 T3 —— cli affect 事件摄取适配确定性验收。
// 三入口（mission 结局 / 用户纠正 / 动作回退）→ kind:"affect" 行落 companion store events：
// 幂等（sourceId 去重）、payload 字段完整（T4 水位消费契约：affectKind/evidenceRef/domain/atMs）、
// 未知 outcome typed 拒绝（discriminated result，不 throw）。
// 时钟全注入（nowMs 字面量）；夹具只写 tmpdir（never-delete 红线）；路径纪律递归 readdir 钉死。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";

import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import {
  AFFECT_EVENT_KIND,
  ingestMissionOutcome,
  ingestCorrection,
  ingestRevertedAction,
} from "@wudao-org/companion-wiring/affect";

/** 相对路径是否落在 .wudao/companion/ 之内（按段比对，不靠字符串前缀巧合）。 */
const inCompanionDir = (rel: string): boolean => {
  const segs = rel.split(sep);
  return segs.length > 2 && segs[0] === ".wudao" && segs[1] === "companion";
};

/** 递归收集 root 下所有文件相对路径（路径纪律断言的探针）。 */
async function allFilesUnder(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const ent of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) out.push(...(await allFilesUnder(p, base)));
    else if (ent.isFile()) out.push(relative(base, p));
  }
  return out;
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mwithin-t3-affect-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const AT_0 = 1_760_000_000_000;
const AT_1 = 1_760_000_060_000;
const AT_2 = 1_760_000_120_000;

// 钉死的 sourceId 口径字面量：hashString(FNV-1a) 的 16 进制（无定宽——稳定性锚在数值本身）。
// 字面量钉死而非测试内重算：hash 算法若变，sourceId 全体漂移 → 跨版本幂等破裂，测试必须叫。
const CORR_TEXT = "把超时判成成功是错的";
const CORR_SOURCE_ID = "affect-corr-1fe29cd"; // hashString("把超时判成成功是错的").toString(16) === "1fe29cd"
const REV_A_SOURCE_ID = "affect-rev-3f0d7c10"; // hashString("src/a.ts").toString(16) === "3f0d7c10"
const REV_B_SOURCE_ID = "affect-rev-ef56b25b"; // hashString("src/b.ts").toString(16) === "ef56b25b"

describe("M-Within Plan4 T3 — ingestMissionOutcome", () => {
  it("四结局各落一行：sourceId/kind/payload 字段完整（evidenceRef=mission:<id>，affectKind=outcome）", async () => {
    const store = createCompanionStore(root);
    const outcomes = ["gate-red", "ratchet-red", "task-complete", "mission-abandoned"] as const;
    for (const [i, outcome] of outcomes.entries()) {
      const r = await ingestMissionOutcome(store, {
        missionId: "m-07",
        outcome,
        domain: "harness-dev",
        nowMs: AT_0 + i,
      });
      expect(r).toEqual({ ok: true, appended: true });
    }
    const rows = await store.events.list();
    expect(rows.map((e) => e.sourceId)).toEqual(outcomes.map((o) => `affect-mission-m-07-${o}`));
    // 字段完整性逐字段核对（T4 水位消费契约）。
    expect(rows[0]).toEqual({
      sourceId: "affect-mission-m-07-gate-red",
      kind: "affect",
      payload: {
        affectKind: "gate-red",
        evidenceRef: "mission:m-07",
        domain: "harness-dev",
        atMs: AT_0,
        missionId: "m-07",
        outcome: "gate-red",
        lane: "main",
      },
      atMs: AT_0,
    });
    expect(rows[3]).toEqual({
      sourceId: "affect-mission-m-07-mission-abandoned",
      kind: "affect",
      payload: {
        affectKind: "mission-abandoned",
        evidenceRef: "mission:m-07",
        domain: "harness-dev",
        atMs: AT_0 + 3,
        missionId: "m-07",
        outcome: "mission-abandoned",
        lane: "main",
      },
      atMs: AT_0 + 3,
    });
  });

  it("幂等：同 missionId+outcome 二次 appended:false 不写行；异 outcome/异 missionId 各成新行", async () => {
    const store = createCompanionStore(root);
    const first = await ingestMissionOutcome(store, {
      missionId: "m-1", outcome: "gate-red", domain: "d", nowMs: AT_0,
    });
    expect(first).toEqual({ ok: true, appended: true });
    // 同参重放（含不同 nowMs——sourceId 不含时间，重放必命中同一行）。
    const dup = await ingestMissionOutcome(store, {
      missionId: "m-1", outcome: "gate-red", domain: "d", nowMs: AT_1,
    });
    expect(dup).toEqual({ ok: true, appended: false });
    // 异 outcome → 新 sourceId → 新行。
    const other = await ingestMissionOutcome(store, {
      missionId: "m-1", outcome: "task-complete", domain: "d", nowMs: AT_1,
    });
    expect(other).toEqual({ ok: true, appended: true });
    // 异 missionId → 新 sourceId → 新行。
    const otherMission = await ingestMissionOutcome(store, {
      missionId: "m-2", outcome: "gate-red", domain: "d", nowMs: AT_2,
    });
    expect(otherMission).toEqual({ ok: true, appended: true });
    const rows = await store.events.list();
    expect(rows).toHaveLength(3);
    // 重复 append 被拒时写入的是首条（nowMs=AT_0），重放的 AT_1 从未落盘。
    expect(rows[0]?.atMs).toBe(AT_0);
  });

  it("未知 outcome → typed 拒绝（不 throw），零行落盘", async () => {
    const store = createCompanionStore(root);
    const r = await ingestMissionOutcome(store, {
      missionId: "m-1", outcome: "gate-green", domain: "d", nowMs: AT_0,
    });
    expect(r).toEqual({ ok: false, reason: "unknown-outcome", outcome: "gate-green" });
    expect(await store.events.list()).toEqual([]);
    // 空串/大小写变体同拒（fail-closed：不模糊匹配）。
    const r2 = await ingestMissionOutcome(store, {
      missionId: "m-1", outcome: "Gate-Red", domain: "d", nowMs: AT_0,
    });
    expect(r2).toEqual({ ok: false, reason: "unknown-outcome", outcome: "Gate-Red" });
    expect(await store.events.list()).toEqual([]);
  });
});

describe("M-Within Plan4 T3 — ingestCorrection", () => {
  it("落行字段完整：sourceId=hash(text60) 16 进制，evidenceRef=source，affectKind=user-correction", async () => {
    const store = createCompanionStore(root);
    const r = await ingestCorrection(store, {
      source: "memory-refiner", text60: CORR_TEXT, domain: "harness-dev", nowMs: AT_0,
    });
    expect(r).toEqual({ ok: true, appended: true });
    const rows = await store.events.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      sourceId: CORR_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "user-correction",
        evidenceRef: "memory-refiner",
        domain: "harness-dev",
        atMs: AT_0,
        source: "memory-refiner",
        text60: CORR_TEXT,
        lane: "main",
      },
      atMs: AT_0,
    });
  });

  it("text 去重语义：同 text60 不同 source/domain/nowMs → 同 sourceId 二次 appended:false，首条幸存", async () => {
    const store = createCompanionStore(root);
    const first = await ingestCorrection(store, {
      source: "memory-refiner", text60: CORR_TEXT, domain: "harness-dev", nowMs: AT_0,
    });
    expect(first).toEqual({ ok: true, appended: true });
    const dup = await ingestCorrection(store, {
      source: "manual", text60: CORR_TEXT, domain: "other-domain", nowMs: AT_1,
    });
    expect(dup).toEqual({ ok: true, appended: false });
    const rows = await store.events.list();
    expect(rows).toHaveLength(1);
    // 落盘的是首条（source=memory-refiner/domain=harness-dev/AT_0），重放参数从未落盘。
    expect(rows[0]?.payload).toEqual({
      affectKind: "user-correction",
      evidenceRef: "memory-refiner",
      domain: "harness-dev",
      atMs: AT_0,
      source: "memory-refiner",
      text60: CORR_TEXT,
      lane: "main",
    });
    // 异文本 → 新 sourceId → 新行。
    const other = await ingestCorrection(store, {
      source: "manual", text60: "别把用户没说的话写进报告", domain: "harness-dev", nowMs: AT_1,
    });
    expect(other).toEqual({ ok: true, appended: true });
    expect(await store.events.list()).toHaveLength(2);
  });
});

describe("M-Within Plan4 T3 — ingestRevertedAction", () => {
  it("落行字段完整：sourceId=hash(fileRef) 16 进制，evidenceRef=fileRef，affectKind=action-reverted", async () => {
    const store = createCompanionStore(root);
    const r = await ingestRevertedAction(store, {
      fileRef: "src/a.ts", domain: "harness-dev", nowMs: AT_0,
    });
    expect(r).toEqual({ ok: true, appended: true });
    const rows = await store.events.list();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      sourceId: REV_A_SOURCE_ID,
      kind: "affect",
      payload: {
        affectKind: "action-reverted",
        evidenceRef: "src/a.ts",
        domain: "harness-dev",
        atMs: AT_0,
        fileRef: "src/a.ts",
        lane: "main",
      },
      atMs: AT_0,
    });
  });

  it("幂等：同 fileRef 二次 false；异 fileRef 新行（不同内容不同哈希）", async () => {
    const store = createCompanionStore(root);
    expect(await ingestRevertedAction(store, { fileRef: "src/a.ts", domain: "d", nowMs: AT_0 }))
      .toEqual({ ok: true, appended: true });
    expect(await ingestRevertedAction(store, { fileRef: "src/a.ts", domain: "d", nowMs: AT_1 }))
      .toEqual({ ok: true, appended: false });
    expect(await ingestRevertedAction(store, { fileRef: "src/b.ts", domain: "d", nowMs: AT_1 }))
      .toEqual({ ok: true, appended: true });
    const rows = await store.events.list();
    expect(rows.map((e) => e.sourceId)).toEqual([REV_A_SOURCE_ID, REV_B_SOURCE_ID]);
  });
});

describe("M-Within Plan4 T3 — 三入口共存与路径纪律", () => {
  it("三入口同行于 events.jsonl：list([\"affect\"]) 全取、异 kind 过滤不受染；AFFECT_EVENT_KIND=\"affect\"", async () => {
    const store = createCompanionStore(root);
    await ingestMissionOutcome(store, { missionId: "m", outcome: "ratchet-red", domain: "d", nowMs: AT_0 });
    await ingestCorrection(store, { source: "manual", text60: CORR_TEXT, domain: "d", nowMs: AT_1 });
    await ingestRevertedAction(store, { fileRef: "src/a.ts", domain: "d", nowMs: AT_2 });
    // 异 kind 行混排（affect 行不得污染别 kind 的过滤，反之亦然）。
    await store.events.append({ sourceId: "hb-1", kind: "heartbeat", payload: 0, atMs: AT_2 });
    expect(AFFECT_EVENT_KIND).toBe("affect");
    const affectRows = await store.events.list([AFFECT_EVENT_KIND]);
    expect(affectRows.map((e) => e.sourceId)).toEqual([
      "affect-mission-m-ratchet-red",
      CORR_SOURCE_ID,
      REV_A_SOURCE_ID,
    ]);
    expect((await store.events.list(["heartbeat"])).map((e) => e.sourceId)).toEqual(["hb-1"]);
    expect(await store.events.list()).toHaveLength(4);
  });

  it("路径纪律：全部落盘文件都在 .wudao/companion/ 之内（递归探针）", async () => {
    const store = createCompanionStore(root);
    await ingestMissionOutcome(store, { missionId: "m", outcome: "task-complete", domain: "d", nowMs: AT_0 });
    await ingestCorrection(store, { source: "manual", text60: CORR_TEXT, domain: "d", nowMs: AT_0 });
    await ingestRevertedAction(store, { fileRef: "src/a.ts", domain: "d", nowMs: AT_0 });
    const files = await allFilesUnder(root);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(inCompanionDir(f)).toBe(true);
  });
});
