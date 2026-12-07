// 2026-12-03 报障复现（用户：「输入框里切换模型失败，能点但 chip 不变」）。
// 真浏览器 + 真 server + 真 web 包：点开 composer 的模型 chip → 点另一行 →
// chip 标签必须随状态帧更新为所点模型。此前 FakeDriver 的 model 块是静态的，
// e2e 面根本测不到「切换后标签更新」这一段（复现空窗——报障恰好落在这段）。
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { startE2E, type E2EFixture } from "./harness.js";

let fx: E2EFixture | undefined;

beforeEach(async () => {
  fx = await startE2E();
});
afterEach(async () => {
  await fx?.dispose();
  fx = undefined;
});

describe("composer 模型 chip —— 切换后标签随状态帧更新", () => {
  it("点行（同端点 /model）→ chip 标签变成所点模型", async () => {
    const f = fx as E2EFixture;
    await f.page.expectVisible("textarea.composer-ta");
    // 打开下拉
    await f.page.click(".chip.model");
    await f.page.expectVisible(".model-menu");
    // 点 alt-model 行（右栏 .mi，data-model 锚）
    await f.page.click('.model-menu .mi[data-model="alt-model"]');
    // chip 标签更新（状态帧往返）
    await f.page.expectText(".chip.model", "alt-model");
    expect(f.driver.submitted).toContain("/model alt-model");
  });

  it("点行（跨端点 /provider 带模型）→ chip 标签变成**所点**模型（2026-12-03 报障：旧语法落目标家默认模型，点位像丢了）", async () => {
    const f = fx as E2EFixture;
    await f.page.expectVisible("textarea.composer-ta");
    await f.page.click(".chip.model");
    await f.page.expectVisible(".model-menu");
    // 左列切到第二家（alt）→ 右栏点它唯一的模型行——跨端点点位。
    // 联动两栏 hover 即换焦点，右栏行随帧流持续重渲（Playwright 判「不稳
    // 定」）——用 force 点击越过 actionability 等待（DOM/行为断言在后）。
    await f.page.click('.model-menu .mroot .mprov:not(.mrec):has-text("alt")');
    await f.page.page.click('.model-menu .mi[data-model="alt-remote-model"]', { timeout: 5_000, force: true });
    // chip 显示**所点**模型（不是目标家默认）；命令携带模型。
    await f.page.expectText(".chip.model", "alt-remote-model");
    expect(f.driver.submitted).toContain("/provider alt alt-remote-model");
  });
});
