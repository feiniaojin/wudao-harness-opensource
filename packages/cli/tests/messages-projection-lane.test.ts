// 2026-12-03 §2.3 —— messagesProjection 车道接线钉（源码 pin，非重实现）。
//
// 钉的是「字段只上 pet 车道」这一接线事实：ui.ts 的 pet 车道构造
// （petSession = createDriverSession）携带 mergeConsecutiveAssistantText
// 投影，主车道构造（const session = createDriverSession）不携带（= 直通，
// 主会话字节零变化）；driver 与 session-engine 的两跳透传各在位。行为面
// （投影作用于模型输入、缺省零变化、不落 state）由 core 的
// tests/messages-merge.test.ts loop 级钉覆盖——这里只防「接线被无声拆掉」。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = (rel: string): string =>
  readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");

describe("2026-12-03 §2.3 — messagesProjection 接线：pet 车道独占，主车道零变化", () => {
  it("ui.ts：投影只在 pet 车道构造点出现（全文件恰一次，且在 pet 构造段内）", () => {
    const ui = src("../src/ui.ts");
    // 全文件恰一次——主车道构造点（其后的 props 直通段）绝无第二个来源。
    expect(ui.split("messagesProjection").length - 1).toBe(1);

    const petStart = ui.indexOf("petSession = await createDriverSession(");
    expect(petStart).toBeGreaterThan(-1);
    // pet 构造段的稳定收尾锚（构造闭合后的第一行）。
    const petEnd = ui.indexOf("const petDrv = petSession.driver;", petStart);
    expect(petEnd).toBeGreaterThan(petStart);
    const petLane = ui.slice(petStart, petEnd);
    expect(petLane).toContain("messagesProjection: mergeConsecutiveAssistantText");

    // 主车道构造点不携带（缺省直通——字节零变化是本任务的宪法）。
    const mainStart = ui.indexOf("const session = await createDriverSession(");
    expect(mainStart).toBeGreaterThan(-1);
    expect(ui.slice(mainStart, petStart)).not.toContain("messagesProjection");
  });

  it("透传两跳在位：session → driver，driver → runAgentLoop（P4 迁包后实体在 engine）", () => {
    // 2026-12-07 合并注记：kernel-architecture P4 起 cli/src/driver/* 是
    // @wudao-org/engine 的 shim——接线实体的源文本钉随迁 engine 新家
    // （session-engine.ts→session.ts；断言语义不变）。
    expect(src("../../engine/src/driver/session.ts")).toContain("messagesProjection: props.messagesProjection");
    expect(src("../../engine/src/driver/agent-driver.ts")).toContain("messagesProjection: o.messagesProjection");
  });
});
