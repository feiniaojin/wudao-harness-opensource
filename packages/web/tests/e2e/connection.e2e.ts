// PB-3 E2E @e2e @slow — 断连重连（A0 H3 起 SSE 语义）：杀 server→重连横幅
// 出现→同 port 重启→EventSource 原生重连接上→横幅退场→历史在场→可继续发
// 消息。核心钉 #4。传输装配：默认 http-sse（POST /op + GET /events——
// window.__WUDAO_TRANSPORT__ 断言）；?transport=ws 逃生阀冒烟一条（spec
// 2026-12-06 §3 裁决 3：WS 保留一个版本周期，退役弧删）。
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { releaseBrowser, startE2E, type E2EFixture } from "./harness.js";

let fx: E2EFixture | null = null;
afterEach(async () => {
  await fx?.dispose();
  fx = null;
});
afterAll(async () => {
  await releaseBrowser();
});

describe("@e2e @slow 断连重连（SSE 语义）：server 死→横幅→server 回→横幅退场→可发消息", () => {
  beforeEach(async () => {
    fx = await startE2E({
      mode: "buddy",
      mainScript: [{ reply: "断连前的回复", delayMs: 40 }, { reply: "重连后的回复：恢复正常", delayMs: 40 }],
    });
    await fx.page.expectAppReady();
  });

  it("默认装配 = http-sse（主窗 stamp 断言）", async () => {
    const { page } = fx as E2EFixture;
    await page.expectTransport("http-sse");
  });

  it("杀 server → 重连横幅 → 重启 → 原生重连接上横幅退场 → 发消息可用（核心钉 #4）", async () => {
    const { page, driver } = fx as E2EFixture;

    // ① 正常发一条，收到回复（基线：POST /op 一问一答 + SSE 推流）。
    await page.submitComposer("断连前的问题");
    await page.expectText(".entry", "断连前的回复", 15_000);

    // ② 杀 server：SSE 连接被终结 → error+CONNECTING（浏览器原生自动重连
    //    进行中）→ 「连接断开 — 正在重连」横幅在 1.5s 迟滞门后在场（2026-12-16
    //    用户实报闪烁修：瞬断不闪屏，持续断线才亮；expectVisible 的 10s 窗
    //    覆盖门宽）。
    await page.expectGone(".banner.quiet", 1_000).catch(() => {});
    const kill = fx as E2EFixture;
    await kill.server.close();
    await page.expectVisible(".banner.quiet", 10_000);
    await page.expectText(".banner.quiet", "连接断开");

    // ③ 同 port 重启（fake 状态全程存活）：EventSource 原生重连（自动回带
    //    Last-Event-ID，服务端按缺口补发/压轴 state）接上，横幅退场——
    //    断连前的问答都在（重连引导 reset 重放或本地快照保留，两路都绿）。
    await kill.restartServer();
    await page.expectGone(".banner.quiet", 30_000);
    await page.expectText(".entry", "断连前的回复", 10_000);
    await page.expectText(".entry", "断连前的问题", 10_000);

    // ④ 恢复正常：继续发消息 → 收到回复。
    await page.submitComposer("重连后的问题");
    await page.expectText(".entry", "重连后的回复：恢复正常", 15_000);
    expect(driver.mainHistory().length).toBeGreaterThanOrEqual(4);
  });

  it("断连期间视图保留（重连态不清空会话转录）", async () => {
    const { page } = fx as E2EFixture;
    await page.submitComposer("留在页面上的问题");
    await page.expectText(".entry", "断连前的回复", 15_000);
    const holder = fx as E2EFixture;
    await holder.server.close();
    await page.expectVisible(".banner.quiet", 10_000);
    // 重连态（非 connecting）下 App 照常渲染：转录不退场。
    await page.expectText(".entry", "留在页面上的问题", 2_000);
    await holder.restartServer();
    await page.expectGone(".banner.quiet", 30_000);
  });
});

describe("@e2e @slow WS 逃生阀冒烟（?transport=ws——spec §3 裁决 3）", () => {
  beforeEach(async () => {
    fx = await startE2E({
      mode: "buddy",
      transport: "ws",
      mainScript: [{ reply: "ws 逃生阀的回复", delayMs: 40 }],
    });
    await fx.page.expectAppReady();
  });

  it("?transport=ws → WudaoClient+WS 装配，一问一答可用", async () => {
    const { page } = fx as E2EFixture;
    await page.expectTransport("ws");
    await page.submitComposer("走 ws 的问题");
    await page.expectText(".entry", "ws 逃生阀的回复", 15_000);
  });
});
