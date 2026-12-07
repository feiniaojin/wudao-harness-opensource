// 2026-12-01 provider-page rebuild — Task 12 Step 3 的自动化版：把手工十项
// 清单压成真实浏览器上的交互钉（真实 server + 真实 bundle + 真实内核）。
//
// 覆盖（逐条对回计划 Step 3）：
//   3  点行 → 弹窗里找不到「编辑」「配置模型」（操作入口唯一）
//   4  ＋Ollama → 出现 ollama 行，弹窗自动打开
//   5  再点一次 → ollama-2（多实例）
//   7  加模型 → 「切换到该供应商」由禁用变可用，且保存的行带上 defaultModel
//       （解析层读的就是它——没有它，切换会被 needs-model 拒绝）
//   8  点切换 → submit("/provider ollama")
//   10 删除 Key → 确认 → settingsDeleteKey；卡片回读为缺 Key
//
// 未覆盖（需真实 Ollama 进程或真实凭据文件，留给手工/真机）：
//   1/2 定高行与行末无「应用」（纯视觉，单测 decl 断言覆盖）
//   6  拉取 ▾ 打到本机 Ollama（无进程时只有错误分支，单测覆盖）
//   9  保存 Key 的真实 0600 落盘（fake driver 不碰磁盘）
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { releaseBrowser, startE2E, waitFor, type E2EFixture } from "./harness.js";

let fx: E2EFixture | null = null;
beforeEach(async () => {
  fx = await startE2E({ mode: "buddy" });
  await fx.page.expectAppReady();
});
afterEach(async () => {
  await fx?.dispose();
  fx = null;
});
afterAll(async () => {
  await releaseBrowser();
});

const openProviderTab = async (f: E2EFixture): Promise<void> => {
  await f.page.clickDom('.topbar button[aria-label="设置"]');
  await f.page.expectVisible(".settings-page");
  await f.page.expectVisible("#settings-panel-provider");
};

const rowOf = (provider: string): string => `.provider-row[data-provider="${provider}"]`;

// 2026-12-03 §1 Task 11 — 小视口（桌面主窗日常非最大化：tauri.conf.json
// 默认 1000×700；这里比它还矮 60px，把「头尾恒可命中」逼到极限）。两条断言
// 正对用户原话的两个症状：① 弹框显示不全 → 尾部的 保存 必须可命中（不需要
// 滚动就能点到）；② 滚动条遮挡页面内容 → scrim 期间的页面级滚动被停掉。
describe("@e2e @slow 2026-12-03 §1 — 小视口（1000×640）下的弹框", () => {
  const SMALL = { width: 1000, height: 640 };
  it("弹框头尾恒可见：保存按钮在 .pvd-foot（滚动区外）且可命中；scrim 期间页面滚动锁定", async () => {
    const f = fx as E2EFixture;
    await f.page.setViewportSize(SMALL);
    await openProviderTab(f);
    await f.page.click(rowOf("fake"));
    await f.page.expectVisible(".provider-detail");

    // (1) 尾部在滚动容器 OUTSIDE：.pvd-foot 是 .pvd-body 的兄弟，不是它的
    //     后代。只靠 expectVisible 不够（叠在滚动区底下的按钮也"visible"），
    //     所以按几何证：footer 的盒子不落在 body 的滚动视口之内被裁切，且
    //     保存按钮的中心点确实命中它自己（elementFromPoint 不是被遮的别家）。
    const geom = await f.page.evaluate(() => {
      const body = document.querySelector(".pvd-body") as HTMLElement | null;
      const foot = document.querySelector(".pvd-foot") as HTMLElement | null;
      const save = foot === null ? null : ([...foot.querySelectorAll("button")] as HTMLButtonElement[]).find((b) => (b.textContent ?? "").trim() === "保存") ?? null;
      if (body === null || foot === null || save === null) return null;
      const card = document.querySelector(".modal-card.pvd") as HTMLElement | null;
      const r = save.getBoundingClientRect();
      const cardRect = (card as HTMLElement).getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        footIsBodyChild: body.contains(foot),
        saveInsideCard: r.top >= cardRect.top && r.bottom <= cardRect.bottom,
        saveInViewport: r.top >= 0 && r.bottom <= window.innerHeight,
        saveHit: hit !== null && (hit === save || save.contains(hit)),
      };
    });
    expect(geom).not.toBeNull();
    expect(geom!.footIsBodyChild).toBe(false); // 尾在滚动区外（三段式）
    expect(geom!.saveInsideCard).toBe(true); // 尾仍在弹框框内（没被顶出）
    expect(geom!.saveInViewport).toBe(true); // 1000×640 下无需滚动即可见
    expect(geom!.saveHit).toBe(true); // 且命中它自己（没被 overlay 遮住）

    // (2) scrim 期间页面级滚动被锁：.set-body 的 computed overflow 为 hidden
    //     （CSS body.pvd-open .set-body { overflow: hidden }），即那条「遮挡
    //     页面内容」的滚动条在弹窗底下不再活动。
    const overflow = await f.page.evaluate(() => {
      const el = document.querySelector(".set-body");
      return el === null ? null : getComputedStyle(el).overflow;
    });
    expect(overflow).toBe("hidden");
    expect(await f.page.count("body.pvd-open")).toBe(1);

    // 关弹窗 → 锁释放（同一断言面反向）。
    await f.page.click('.provider-detail button:has-text("取消")');
    await f.page.expectGone(".provider-detail");
    const after = await f.page.evaluate(() => {
      const el = document.querySelector(".set-body");
      return el === null ? null : getComputedStyle(el).overflow;
    });
    // 解锁后不再是 hidden（.set-body 自身的 overflow-y: auto——shorthand
    // 序列化在不同引擎里有 "auto"/"visible auto" 的差异，这里只钉「锁没了」）。
    expect(after).not.toBe("hidden");
    expect(await f.page.count("body.pvd-open")).toBe(0);
  });
});

describe("@e2e @slow 供应商页重建 — 手工清单的自动化钉", () => {
  it("点行 → 弹窗只有一处操作入口（无「编辑」「配置模型」）", async () => {
    const f = fx as E2EFixture;
    await openProviderTab(f);
    await f.page.click(rowOf("fake"));
    await f.page.expectVisible(".provider-detail");

    // The two deleted doors must be absent from the LIVE DOM — not merely
    // from a string in the source.
    const texts = (await f.page.texts(".provider-detail button")).map((t) => t.trim());
    expect(texts).not.toContain("编辑");
    expect(texts).not.toContain("配置模型");
    expect(texts).not.toContain("保存修改");
    // The single commit edge is present.
    expect(texts).toContain("保存");
    expect(texts).toContain("取消");
  });

  it("＋Ollama 两次 → ollama 与 ollama-2 两行（多实例），弹窗自动打开", async () => {
    const f = fx as E2EFixture;
    await openProviderTab(f);

    await f.page.click('.provider-presets .preset-add:has-text("Ollama")');
    await waitFor("ollama 行落表", () => f.driver.registry.has("ollama"));
    await f.page.expectVisible(".provider-detail");
    // The modal opened on the minted instance, not the draft form.
    await f.page.expectVisible(rowOf("ollama"));

    await f.page.click(".provider-detail button:has-text(\"取消\")");
    await f.page.click('.provider-presets .preset-add:has-text("Ollama")');
    await waitFor("第二个 Ollama 去重成 ollama-2", () => f.driver.registry.has("ollama-2"));
    await f.page.expectVisible(rowOf("ollama-2"));
    // And the first instance is untouched — two rows, two endpoints' worth of
    // independent identity (the 多实例 requirement).
    await f.page.expectVisible(rowOf("ollama"));
  });

  it("加模型 → 切换按钮由禁用变可用；点它 submit /provider <id>", async () => {
    const f = fx as E2EFixture;
    await openProviderTab(f);
    // Mint an Ollama row and press 保存 so it carries zero models (preset rows
    // land model-less by design — §3.3).
    await f.page.click('.provider-presets .preset-add:has-text("Ollama")');
    await waitFor("ollama 行落表", () => f.driver.registry.has("ollama"));
    // The modal opens only once the refreshed matrix carries the minted id.
    await f.page.expectVisible(".provider-detail");

    // Model-less: the switch gate is DISABLED (a model-less switch throws
    // needs-model server-side).
    const switchBtn = ".provider-detail .detail-switch";
    expect(await f.page.count(switchBtn)).toBe(1);
    // 禁用态直接读属性（不去点：Playwright 会等可命中而挂住）。
    expect(await f.page.attr(switchBtn, "disabled")).not.toBeNull();

    // Add a model by hand and save.
    await f.page.type(".model-add-name", "qwen3:8b");
    await f.page.click(".provider-detail button:has-text(\"＋\")");
    await f.page.click(".provider-detail button:has-text(\"保存\")");
    await waitFor("模型落表", () => ((f.driver.registry.get("ollama")?.["models"] as unknown[] | undefined)?.length ?? 0) === 1);

    // The saved row must carry defaultModel — this is the field the CLI's
    // resolver reads when it answers `/provider ollama`. Without it the switch
    // refuses needs-model (the Critical the final review caught: the preset
    // row is minted WITHOUT defaultModel and the resolver read defaultModel
    // only, so the documented next step — add a model — was a dead end).
    expect(f.driver.registry.get("ollama")?.["defaultModel"]).toBe("qwen3:8b");

    // Re-open from the list and confirm the gate flipped. The save refreshes
    // the matrix; close the modal first if it is still up so the row is hit.
    if ((await f.page.count(".provider-detail")) > 0) {
      await f.page.click('.provider-detail button:has-text("取消")');
      await f.page.expectGone(".provider-detail");
    }
    await f.page.click(rowOf("ollama"));
    await f.page.expectVisible(".provider-detail");
    expect(await f.page.attr(switchBtn, "disabled")).toBeNull();

    await f.page.click(switchBtn);
    await waitFor("submit 收到 /provider ollama", () => f.driver.submitted.some((l) => l === "/provider ollama"));
  });

  it("删除 Key → 确认 → settingsDeleteKey(provider)；卡片回读为缺 Key", async () => {
    const f = fx as E2EFixture;
    // A cloud row holding a credentials-file key.
    f.driver.seedProvider({
      provider: "my-gateway",
      label: "My Gateway",
      status: "ready",
      keySource: "credentials",
      endpoint: "https://gw.example.com/v1",
      baseUrl: "https://gw.example.com/v1",
      defaultModel: "m-x",
      custom: true,
      models: [{ name: "m-x" }],
    });
    await openProviderTab(f);
    await f.page.click(rowOf("my-gateway"));
    await f.page.expectVisible(".provider-detail");

    await f.page.click('.provider-detail button:has-text("删除 Key")');
    await f.page.expectVisible(".confirm-row");
    // Two-step: nothing deleted until 确认删除.
    expect(f.driver.deletedKeys).toEqual([]);
    await f.page.click('.confirm-row button:has-text("确认删除")');
    await waitFor("settingsDeleteKey 收到 my-gateway", () => f.driver.deletedKeys.includes("my-gateway"));
    // The card re-reads as missing-key (no key left on the row).
    await waitFor("卡片回读为缺 Key", () => f.driver.providerCard("my-gateway")?.keySource === null);
  });
});
