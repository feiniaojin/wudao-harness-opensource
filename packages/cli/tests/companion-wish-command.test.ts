// M-Drive Plan5 T5 —— /wish 命令族确定性验收（docs/superpowers/plans/
// 2026-11-17-companion-drives-plan.md Task 5）。覆盖三层：
//   · 纯决策面 —— parseWishCommand（bare/adopt/ignore/坏动词用法回执）+
//     collectWishCards（近 3 日窗、未处置状态=无对应手势行、坏行防御跳过）；
//   · 手势落行 —— runWishGesture（adopt/ignore 各落 kind:"wish-adopted"/
//     "wish-ignored" 行、sourceId=`wish-<gesture>-<id>` 幂等、未知 id typed 拒
//     +可用 id 列表）；runWishCommand 端到端回执（采纳确认指向 /mission）。
//   · 注册源码钉 —— repl-commands.ts 解析块 / repl.ts 分发块 / slash-commands.ts
//     菜单条目 / plugin-loaders 内建名册（companion 套件 repl.ts 源码钉范式，
//     T1 同款纪律）。
// 时钟字面量注入（NOW=2025-11-17T17:20:00Z——卡 id 的 dayUtc 由 atMs 推出，
// 夹具 id 全部按此锚推算）；夹具只写 tmpdir（never-delete 红线）。命令只动
// store——不触发 tick、不建 mission（约束由源码钉面覆盖）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWishCard, WISH_KINDS } from "@wudao-org/companion";
import { createCompanionStore } from "@wudao-org/companion-wiring/store";
import {
  parseWishCommand,
  collectWishCards,
  runWishGesture,
  runWishCommand,
  formatWishList,
  WISH_ADOPTED_EVENT_KIND,
  WISH_IGNORED_EVENT_KIND,
} from "../src/commands/wish.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mdrive-t5-wish-cmd-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
});

const NOW = 1_763_400_000_000; // 2025-11-17T17:20:00Z（固定钟——窗边界断言的字面量锚）
const DAY = 86_400_000;

/** 夹具卡（真 buildWishCard 造——payload 形状以纯库为唯一真源，不手拼）。 */
function seedCard(store: ReturnType<typeof createCompanionStore>, opts: {
  readonly id: string;
  readonly atMs: number;
  readonly drive?: "grow" | "belong";
  readonly kind?: "sandbox-practice" | "digest";
  readonly seq?: number;
  readonly summary?: string;
}): Promise<boolean> {
  const card = buildWishCard({
    drive: opts.drive ?? "grow",
    kind: opts.kind ?? "sandbox-practice",
    nowMs: opts.atMs,
    evidence: {
      evidenceRefs: ["drive-mission-m1-task-complete", "drive-mission-m2-task-complete"],
      summary: opts.summary ?? "grow 驱动亏欠 0.80",
    },
    seq: opts.seq ?? 1,
  });
  expect(card.id).toBe(opts.id); // 夹具口径自检：id 由 dayUtc+seq 推出，漂移即测试叫
  return store.events.append({ sourceId: card.id, kind: "wish", payload: card, atMs: opts.atMs });
}

describe("M-Drive Plan5 T5 — parseWishCommand（纯解析）", () => {
  it("bare/adopt/ignore/坏动词四态 + 前后空白容忍", () => {
    expect(parseWishCommand("")).toEqual({ kind: "list" });
    expect(parseWishCommand("   ")).toEqual({ kind: "list" });
    expect(parseWishCommand("adopt wish-2025-11-16-1")).toEqual({
      kind: "adopt",
      id: "wish-2025-11-16-1",
    });
    expect(parseWishCommand("  ignore   wish-2025-11-16-2 ")).toEqual({
      kind: "ignore",
      id: "wish-2025-11-16-2",
    });
    const bad = parseWishCommand("foo bar");
    expect(bad.kind).toBe("usage");
    if (bad.kind === "usage") expect(bad.message).toContain("用法");
    const noId = parseWishCommand("adopt");
    expect(noId.kind).toBe("usage");
  });
});

describe("M-Drive Plan5 T5 — collectWishCards（近 3 日窗 + 未处置状态）", () => {
  it("窗内卡入列（含边界=恰 3 日前）、窗外卡剔除、手势行定状态", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-15-1", atMs: NOW - 2 * DAY }); // 窗内未处置
    await seedCard(store, {
      id: "wish-2025-11-14-1", atMs: NOW - 3 * DAY, // 恰 3 日前——边界含
      drive: "belong", kind: "digest", summary: "belong 驱动亏欠 1.00",
    });
    await seedCard(store, { id: "wish-2025-11-09-1", atMs: NOW - 8 * DAY }); // 窗外剔除
    await store.events.append({ // 已采纳手势行（payload.cardId 链接）
      sourceId: "wish-adopted-wish-2025-11-14-1",
      kind: WISH_ADOPTED_EVENT_KIND,
      payload: { cardId: "wish-2025-11-14-1" },
      atMs: NOW - DAY,
    });
    const events = await store.events.list();
    const views = collectWishCards(events, NOW);
    expect(views.map((v) => v.card.id)).toEqual(["wish-2025-11-15-1", "wish-2025-11-14-1"]);
    expect(views[0]?.status).toBe("pending");
    expect(views[1]?.status).toBe("adopted");
  });

  it("忽略手势行定 ignored；坏 wish 行（payload 不合约/未来 atMs）防御跳过不炸", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    await store.events.append({
      sourceId: "wish-ignored-wish-2025-11-16-1",
      kind: WISH_IGNORED_EVENT_KIND,
      payload: { cardId: "wish-2025-11-16-1" },
      atMs: NOW,
    });
    await store.events.append({ sourceId: "wish-2025-11-16-9", kind: "wish", payload: "not-a-card", atMs: NOW - DAY });
    await store.events.append({ sourceId: "wish-2025-11-18-9", kind: "wish", payload: { junk: true }, atMs: NOW + DAY });
    const views = collectWishCards(await store.events.list(), NOW);
    expect(views).toHaveLength(1);
    expect(views[0]?.status).toBe("ignored");
  });
});

describe("M-Drive Plan5 T5 — runWishGesture（adopt/ignore 落行 + 幂等 + 未知 id 拒）", () => {
  it("adopt：落 wish-adopted 行（sourceId/payload/atMs 逐字段），重复 adopt 幂等不落行", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    const first = await runWishGesture(store, { gesture: "adopt", id: "wish-2025-11-16-1", nowMs: NOW });
    expect(first).toEqual({
      ok: true, gesture: "adopt", cardId: "wish-2025-11-16-1",
      appended: true, priorStatus: "pending", title: "想练习：grow 驱动亏欠 0.80",
    });
    const rows = await store.events.list([WISH_ADOPTED_EVENT_KIND]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sourceId: "wish-adopted-wish-2025-11-16-1",
      kind: "wish-adopted",
      payload: { cardId: "wish-2025-11-16-1" },
      atMs: NOW,
    });
    const second = await runWishGesture(store, { gesture: "adopt", id: "wish-2025-11-16-1", nowMs: NOW + 1000 });
    expect(second).toMatchObject({ ok: true, appended: false, priorStatus: "adopted" });
    expect(await store.events.list([WISH_ADOPTED_EVENT_KIND])).toHaveLength(1); // 幂等：仍一行
  });

  it("ignore：落 wish-ignored 行同款幂等；不触发 tick/不建 mission（只动 events 面）", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    const first = await runWishGesture(store, { gesture: "ignore", id: "wish-2025-11-16-1", nowMs: NOW });
    expect(first).toMatchObject({ ok: true, gesture: "ignore", appended: true });
    const again = await runWishGesture(store, { gesture: "ignore", id: "wish-2025-11-16-1", nowMs: NOW + 1000 });
    expect(again).toMatchObject({ ok: true, appended: false });
    const all = await store.events.list();
    expect(all.filter((e) => e.kind === WISH_IGNORED_EVENT_KIND)).toHaveLength(1);
    expect(all.filter((e) => e.kind !== "wish" && e.kind !== WISH_IGNORED_EVENT_KIND)).toHaveLength(0); // 零 mission/beat 杂行
  });

  it("未知 id → typed 拒 + 可用（待处置）id 列表；ignore 过的卡仍可采纳（人是最终裁量）", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    await seedCard(store, { id: "wish-2025-11-16-2", atMs: NOW - DAY, seq: 2 });
    await store.events.append({
      sourceId: "wish-adopted-wish-2025-11-16-2",
      kind: WISH_ADOPTED_EVENT_KIND,
      payload: { cardId: "wish-2025-11-16-2" },
      atMs: NOW,
    });
    const miss = await runWishGesture(store, { gesture: "adopt", id: "wish-1999-01-01-1", nowMs: NOW });
    expect(miss).toEqual({
      ok: false, reason: "unknown-id",
      availableIds: ["wish-2025-11-16-1"], // 已采纳卡不列入可用
    });
    await runWishGesture(store, { gesture: "ignore", id: "wish-2025-11-16-1", nowMs: NOW });
    const cross = await runWishGesture(store, { gesture: "adopt", id: "wish-2025-11-16-1", nowMs: NOW });
    expect(cross).toMatchObject({ ok: true, appended: true, priorStatus: "ignored" });
    // 窗外（NOW+4 日的近 3 日窗不含 11-16 卡）：零可用
    const empty = await runWishGesture(store, { gesture: "adopt", id: "wish-x", nowMs: NOW + 4 * DAY });
    expect(empty).toEqual({ ok: false, reason: "unknown-id", availableIds: [] });
  });
});

describe("M-Drive Plan5 T5 — runWishCommand / formatWishList（回执面）", () => {
  it("列表：每卡 id/kind/drive/title/why.summary/acceptance/maxPerDay 全渲染 + 处置提示行", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    const text = await runWishCommand({ store, args: "", nowMs: NOW });
    expect(text).toContain("wish-2025-11-16-1");
    expect(text).toContain("sandbox-practice");
    expect(text).toContain("grow");
    expect(text).toContain("想练习：grow 驱动亏欠 0.80");
    expect(text).toContain("沙盒完成+教训行");
    expect(text).toContain("3"); // maxPerDay
    expect(text).toContain("/wish adopt");
    expect(text).toContain("/wish ignore");
  });

  it("空列表：友好提示含 signal 模式开启 hint（Plan6 T5 后如实：/pulse on，真源 settings.json 重启保持）", () => {
    const text = formatWishList([]);
    expect(text).toContain("没有愿望卡");
    expect(text).toContain("signal");
    expect(text).toContain("/pulse on");
    // 文案红线（user-facing copy = benefits）：实现术语/路径不出现在回执。
    expect(text).not.toContain("setMode");
    expect(text).not.toContain("packages/");
  });

  it("adopt 回执：确认 + /mission 立项提示（v1 不自动建）；幂等重发有已处置回执", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    const ok = await runWishCommand({ store, args: "adopt wish-2025-11-16-1", nowMs: NOW });
    expect(ok).toContain("已采纳");
    expect(ok).toContain("/mission");
    const again = await runWishCommand({ store, args: "adopt wish-2025-11-16-1", nowMs: NOW + 1000 });
    expect(again).toContain("已");
    expect(again).not.toContain("已采纳愿望卡"); // 幂等回执与首发可区分
  });

  it("ignore 回执：确认落行；未知 id 友好错误列出可用 id；坏动词用法回执", async () => {
    const store = createCompanionStore(root);
    await seedCard(store, { id: "wish-2025-11-16-1", atMs: NOW - DAY });
    const miss = await runWishCommand({ store, args: "adopt wish-nope-1", nowMs: NOW });
    expect(miss).toContain("wish-2025-11-16-1"); // 可用 id 在错误回执里
    const ok = await runWishCommand({ store, args: "ignore wish-2025-11-16-1", nowMs: NOW });
    expect(ok).toContain("已忽略");
    const usage = await runWishCommand({ store, args: "frobnicate", nowMs: NOW });
    expect(usage).toContain("用法");
  });
});

describe("M-Drive Plan5 T5 — 命令注册源码钉（repl-commands/repl/slash-commands/plugin-loaders）", () => {
  const read = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

  it("repl-commands.ts：/wish 解析块（prefix-neighbor 纪律）", () => {
    const src = read("../../engine/src/services/repl-commands.ts");
    expect(src).toContain(`if (trimmed === "/wish" || trimmed.startsWith("/wish ")) {`);
    expect(src).toContain(`return { kind: "wish", args: trimmed.slice("/wish".length).trim() };`);
  });

  it("repl.ts：ReplCommand 联合含 wish 态 + 主循环分发块（companionEventsStore、不 tick 不建 mission）", () => {
    // P4：ReplCommand 联合单源已迁 engine/protocol（repl.ts re-export 保型）。
    const union = read("../../engine/src/protocol/repl-command.ts");
    expect(union).toContain(`| { kind: "wish"; args: string }`);
    const src = read("../src/repl.ts");
    expect(src).toContain(`if (cmd.kind === "wish") {`);
    expect(src).toContain("runWishCommand({ store: companionEventsStore");
  });

  it("slash-commands.ts：内置菜单条目（名字/描述/args 模板）", () => {
    const src = read("../../engine/src/services/slash-commands.ts");
    expect(src).toContain(`{ name: "wish",`);
    expect(src).toContain("adopt <id>");
  });

  it("plugin-loaders.ts：内建名册含 wish（插件不得遮蔽，防御纵深；pulse 是 Plan6 T1 追加——名册非终结态）", () => {
    const src = read("../../engine/src/services/plugin-loaders.ts");
    expect(src).toMatch(/BUILTIN_COMMAND_NAMES[^=]*=.*"mission", "wish", "pulse", "journal"\]/);
  });
});

describe("M-Drive Plan5 T6 —— WISH_KINDS 单源 fold（cli 本地副本退役）", () => {
  it("commands/wish.ts 自 @wudao-org/companion 导入规范集，不再本地枚举（改后 tsc 钉：纯库撤导出即红）", () => {
    const src = readFileSync(fileURLToPath(new URL("../../engine/src/commands/wish.ts", import.meta.url)), "utf8");
    // P4 迁包（缝 6）：engine 不 import 私有仓——单源纪律经 CompanionPort 保持
    //（WISH_KINDS 值面在端口，装配点 kernel-bindings ← 私有仓 engine-port）。
    expect(src).toContain("companionPort().WISH_KINDS");
    expect(src).not.toMatch(/const WISH_KINDS/); // 本地副本已退役
    // 手势 kind 常量同样单源（runtime 规范家；P4 起经端口取用，re-export 面移 cli shim）。
    expect(src).toContain("companionPort().WISH_EVENT_KIND");
    expect(src).toContain("companionPort().WISH_ADOPTED_EVENT_KIND");
    expect(src).not.toMatch(/const WISH_ADOPTED_EVENT_KIND/);
    expect(src).not.toMatch(/const WISH_IGNORED_EVENT_KIND/);
  });

  it("规范集行为面：四类恰收、越域拒（防 import 退化成恒真集）", () => {
    expect(WISH_KINDS.has("digest")).toBe(true);
    expect(WISH_KINDS.has("sandbox-practice")).toBe(true);
    expect(WISH_KINDS.has("workspace-proposal")).toBe(true);
    expect(WISH_KINDS.has("self-eval")).toBe(true);
    expect(WISH_KINDS.has("sandbox")).toBe(false);
    expect(WISH_KINDS.has("toString")).toBe(false); // 原型链键不逃逸（Object.hasOwn 同款心）
  });
});
