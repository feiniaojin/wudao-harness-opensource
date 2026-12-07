// 诊断（2026-12-04「点了没反应」）：菜单开着时，右栏行 DOM 是否被持续
// 重挂/挪位——每次 state 帧到达，App 重渲，若行节点被换（key 变或父结构
// 变），浏览器的 click（mousedown→mouseup 两段）落在不同节点上即被丢。
import { describe, it, expect, beforeEach, afterEach, afterAll } from "vitest";
import { startE2E, releaseBrowser, type E2EFixture } from "./harness.js";

let fx: E2EFixture | undefined;
beforeEach(async () => { fx = await startE2E(); });
afterEach(async () => { await fx?.dispose(); fx = undefined; });
afterAll(async () => { await releaseBrowser(); });

describe("模型菜单行的 DOM 稳定性", () => {
  it("菜单开 2 秒（含状态帧流），行节点不被换、位置不漂", async () => {
    const f = fx as E2EFixture;
    await f.page.expectVisible("textarea.composer-ta");
    await f.page.click(".chip.model");
    await f.page.expectVisible(".model-menu");
    const r = await f.page.page.evaluate<any>(() => {
      const row = document.querySelector('.model-menu .mi[data-model="alt-model"]') as HTMLElement;
      if (row === null) return { found: false };
      const mark = row as HTMLElement & { __probe?: number };
      mark.__probe = 42;
      const r0 = row.getBoundingClientRect();
      return new Promise((resolve) => {
        let detached = 0; let moved = 0; const samples = 40;
        let i = 0;
        const t = setInterval(() => {
          const cur = document.querySelector('.model-menu .mi[data-model="alt-model"]') as (HTMLElement & { __probe?: number });
          if (cur === null || cur.__probe !== 42) detached += 1;
          else {
            const r2 = cur.getBoundingClientRect();
            if (Math.abs(r2.top - r0.top) > 1 || Math.abs(r2.left - r0.left) > 1) moved += 1;
          }
          if (++i >= samples) { clearInterval(t); resolve({ found: true, detached, moved, frames: samples }); }
        }, 50);
      });
    });
    console.log("诊断:", JSON.stringify(r));
    expect(r.found).toBe(true);
    expect(r.detached).toBe(0); // 行节点被换 = 点击两段落不同节点 = 「点了没反应」
    expect(r.moved).toBe(0);
  });
});
