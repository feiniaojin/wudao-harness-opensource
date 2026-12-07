// 2026-12-03 报障第二腿：用户在新会话（副车道视图）里点模型 chip 切换，
// chip 标签必须随**该车道**的状态帧更新（不是主车道的）。此前 e2e 只测过
// 主车道视角；副车道的「提交带 sid、chip 读 lanes[sid].model」这段无覆盖。
import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { startE2E, releaseBrowser, type E2EFixture } from "./harness.js";

let fx: E2EFixture | null = null;

beforeEach(async () => {
  fx = await startE2E({
    mainEntries: [
      { kind: "user", text: "主会话开场" },
      { kind: "assistant", text: "主会话就绪" },
    ],
    seeds: [
      {
        id: "wudao-e2e-side-b",
        firstUser: "副会话 B 的首个任务",
        entries: [
          { kind: "user", text: "副会话 B 的首个任务" },
          { kind: "assistant", text: "副会话 B 的旧回答" },
        ],
      },
    ],
  });
  await fx.page.expectAppReady();
});
afterEach(async () => {
  await fx?.dispose();
  fx = null;
});
afterAll(async () => {
  await releaseBrowser();
});

describe("副车道视角的模型 chip 切换", () => {
  it("切到 B 车道 → 点模型行 → chip 标签随车道状态更新", async () => {
    const f = fx as E2EFixture;
    await f.page.click('.sb-i:has-text("副会话 B 的首个任务")');
    await f.page.expectText(".entry", "副会话 B 的旧回答", 15_000);
    await f.page.click(".chip.model");
    await f.page.expectVisible(".model-menu");
    await f.page.click('.model-menu .mi[data-model="alt-model"]');
    await f.page.expectText(".chip.model", "alt-model");
  });
});
