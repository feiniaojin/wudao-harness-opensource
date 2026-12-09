// companion 缺席时，pet 车道的三个工具构造必须「不炸」——这是 ui.ts 无条件
// 构造面的契约（degradedStore 亲口写明「构造不炸、使用才炸」）。
//
// 2026-12-08 实测（v0.5.74 打包 dmg）：开源/打包形态没有私有脑包（modules===null），
// 旧实现 createPersonSaveTool 在构造时 throw unavailable() → startUiSession 抛错 →
// 整个 `wudao ui` 启动失败 → 桌面「sidecar exited before the handshake」。
//
// 本测试在 dev 树（脑包在场）跑，走不到缺席分支——用**源码级契约钉**覆盖缺席
// 分支的具体写法（源码里缺席必须 return degradedTool，不能 throw）。
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const src = readFileSync(fileURLToPath(new URL("../src/companion-bridge.ts", import.meta.url)), "utf8");

describe("companion 缺席分支：降级而非抛错（源码契约）", () => {
  for (const name of ["person_save", "self_save", "memory_recall"]) {
    it(`create*Tool 缺席时返回 degradedTool("${name}")，不 throw`, () => {
      // 缺席分支形如 `return degradedTool("person_save");` 且该工具内不出现 `throw unavailable()`
      const region = src.slice(src.indexOf(`degradedTool("${name}")`) - 200, src.indexOf(`degradedTool("${name}")`) + 40);
      expect(src).toContain(`return degradedTool("${name}");`);
      expect(region).not.toMatch(/throw unavailable\(\);\s*$/m);
    });
  }
  it("degradedTool 构造不炸、execute 才抛 unavailable", () => {
    const i = src.indexOf("const degradedTool");
    const body = src.slice(i, i + 400);
    expect(body).toMatch(/execute: \(\) => \{ throw unavailable\(\); \}/);
  });
});
