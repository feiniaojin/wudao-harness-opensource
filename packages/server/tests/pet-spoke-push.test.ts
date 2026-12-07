// 2026-12-03 §3 —— pushPetSpoke 推送面（Task 8，先红后绿）：createUiServer
// 返回值新增 pushPetSpoke(text) —— 宠物车道收口判定「说出口」时由 cli 侧
// 调用，{t:"pet-spoke"} 帧直达桌面（弹泡不等重拉史）。夹具同 Task 2
// pet-archive-relay 的假 driver/真 WS 驱动模式：send 只对已认证客户端发射，
// 所以断言在真 WS 信道上收帧（比 mock send 强——钉住「帧真的过线」）。
// 截 500 代理对安全（core truncateSafe——ASCII/BMP 与 slice 字节同形）。
import { describe, it, expect, afterEach } from "vitest";
import WebSocket from "ws";
import { createUiServer, type UiDriverPort, type UiServer } from "../src/index.js";

const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));

async function until(cond: () => boolean, what: string, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  await wait();
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await wait();
  }
}

const servers: UiServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

interface Frame {
  t?: string;
  text?: string;
}

/** 主车道假 driver（同 pet-archive-relay.test.ts 的 relayDriver 形状——
 *  pushPetSpoke 不触 driver 面，最小空实现即可过类型门）。 */
const fakeDriver: UiDriverPort = {
  subscribe: () => () => {},
  getStatus: () => ({ live: { reasoning: "", answer: "", busyTools: [] }, busy: false, mode: "workspace" }),
  getHistory: () => [],
  onHistory: () => () => {},
  onLoopEvent: () => () => {},
  submit: () => "started",
  interrupt: () => {},
  resume: async () => ({ ok: true }),
  setMode: () => {},
  answerPermission: () => false,
  listSlashCommands: () => [],
  sessions: async () => [],
  rewind: async () => "rewound",
};

async function authed(): Promise<{ srv: UiServer; frames: Frame[] }> {
  const srv = await createUiServer({ driver: fakeDriver });
  servers.push(srv);
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}`);
  const frames: Frame[] = [];
  const open = new Promise<void>((resolve) => ws.once("open", resolve));
  ws.on("message", (data) => frames.push(JSON.parse(String(data)) as Frame));
  await open;
  ws.send(JSON.stringify({ t: "auth", token: srv.token }));
  await until(() => frames.some((f) => f.t === "history"), "initial replay");
  // auth 重放帧与后续推送共用 frames——过滤只看 pet-spoke。
  return { srv, frames };
}

const spokeFrames = (frames: Frame[]): Frame[] => frames.filter((f) => f.t === "pet-spoke");

describe("2026-12-03 §3 — pushPetSpoke", () => {
  it("推送 {t:'pet-spoke'} 帧；超长截 500（代理对安全）；空串不推", async () => {
    const { srv, frames } = await authed();
    frames.length = 0;
    srv.pushPetSpoke("说了一句");
    srv.pushPetSpoke("x".repeat(600));
    // 纯代理对文本（每字 2 个 UTF-16 单元）：500 位切点正落在代理对中间，
    // truncateSafe 回退一单位——结果不得含孤立代理项。
    srv.pushPetSpoke("𝄞".repeat(400));
    srv.pushPetSpoke("");
    await until(() => spokeFrames(frames).length >= 3, "three pet-spoke frames");
    const fs = spokeFrames(frames);
    expect(fs[0]).toEqual({ t: "pet-spoke", text: "说了一句" });
    expect(fs[1]?.t).toBe("pet-spoke");
    expect(fs[1]?.text?.length).toBe(500);
    expect(fs[2]?.text?.length).toBeLessThanOrEqual(500);
    // 纯代理对文本截断后仍须整对：逐码点全在星面（无孤立代理项混入）。
    const cps = Array.from(fs[2]?.text ?? "");
    expect(cps.length).toBeGreaterThan(0);
    for (const cp of cps) expect(cp.codePointAt(0)).toBeGreaterThan(0xffff);
    // 空串不发帧（fail-closed：无话可说不弹泡）。
    await wait(80);
    expect(spokeFrames(frames).length).toBe(3);
  });
});
