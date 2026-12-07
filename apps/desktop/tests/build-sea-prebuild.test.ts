// 0.5.54 — build-sea 预建清单的结构钉（防 ω99-117 的 browser 缺陷第三次复发）。
//
// 病史：build-sea.mjs 的 buildPackages() 手抄了一份「cli 之前要先建」的包清单。
// ω99-117 补过 browser（当时 cli 新增了 @wudao-org/browser 依赖，清单没跟上，
// 全新 checkout TS2307）；悟道脑弧 cli 又新增 @wudao-org/companion 依赖，清单
// 再次没跟上——主树因 dist 早已存在而长期掩盖，直到 0.5.54 用隔离 worktree
// （全新树、零 dist）构建才炸出来。
//
// 钉法：清单 ⊇ cli package.json 的全部 workspace 依赖（从清单文本里正则抽出来
// 对账——build-sea 是带副作用的构建脚本，不能 import，只读源码文本）。
// 以后 cli 再加 workspace 依赖而不补清单，这条先红，不用等全新 checkout。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8");
const SEA = read("../scripts/build-sea.mjs");
const CLI_PKG = JSON.parse(read("../../../packages/cli/package.json")) as {
  dependencies?: Record<string, string>;
};

/** 清单：buildPackages() 里那个 for-of 数组（唯一一处 `"wudao-harness", "@wudao-org/web"` 收尾形）。 */
function prebuildList(): string[] {
  const m = SEA.match(/for \(const pkg of \[([^\]]+)\]\)/);
  if (m === null) throw new Error("build-sea.mjs 里找不到 buildPackages 的 for-of 清单——结构变了请同步本钉");
  return [...m[1]!.matchAll(/"([^"]+)"/g)].map((x) => x[1]!);
}

describe("build-sea 预建清单", () => {
  it("清单覆盖 cli 的全部 workspace 依赖（core/providers/server/browser/companion/web）", () => {
    const wsDeps = Object.entries(CLI_PKG.dependencies ?? {})
      .filter(([, spec]) => String(spec).startsWith("workspace:"))
      .map(([name]) => name);
    expect(wsDeps.length).toBeGreaterThanOrEqual(5); // 防夹具读空
    const list = prebuildList();
    const missing = wsDeps.filter((d) => !list.includes(d));
    expect(missing, `cli 依赖了 ${missing.join(", ")} 但 build-sea 预建清单没有——全新 checkout 的 desktop:build 会 TS2307`).toEqual([]);
  });

  it("cli（wudao-harness）排在它的依赖之后、web 之前（web 的 vite build 吃 cli 面）", () => {
    const list = prebuildList();
    const cli = list.indexOf("wudao-harness");
    expect(cli).toBeGreaterThan(-1);
    for (const d of ["@wudao-org/core", "@wudao-org/companion"]) {
      expect(list.indexOf(d)).toBeLessThan(cli);
    }
    expect(list.indexOf("@wudao-org/web")).toBeGreaterThan(cli);
  });
});
