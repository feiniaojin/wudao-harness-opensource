// @vitest-environment jsdom
// 2026-12-10 UI 弧 Task1 门：字阶唯一事实源在 tokens.css，styles 内零 px 字面值。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import "../src/styles.css";
import "../src/tokens.css";

const STYLES = join(__dirname, "../src/styles");
const STYLE_FILES = readdirSync(STYLES).filter((f) => f.endsWith(".css"));

describe("Task1 字阶收敛门", () => {
  it("styles/*.css 里 font-size 的 px 字面值为 0（全部走令牌）", () => {
    const offenders: string[] = [];
    for (const f of STYLE_FILES) {
      const text = readFileSync(join(STYLES, f), "utf8");
      for (const m of text.matchAll(/font-size:\s*[\d.]+px/g)) offenders.push(`${f}: ${m[0]}`);
    }
    expect(offenders).toEqual([]);
  });
  it("tokens.css 定义恰五档 --fs-*（caption/ui/body/title/display）", () => {
    const text = readFileSync(join(__dirname, "../src/tokens.css"), "utf8");
    const defs = [...text.matchAll(/--fs-([a-z-]+):/g)].map((m) => m[1]);
    expect(defs.sort()).toEqual(["body", "caption", "display", "title", "ui"]);
  });
  it("亮色块与暗色块令牌键集合一致（对偶完整性）", () => {
    const text = readFileSync(join(__dirname, "../src/tokens.css"), "utf8");
    const dark = text.slice(0, text.indexOf("[data-theme=\"light\"]"));
    const light = text.slice(text.indexOf("[data-theme=\"light\"]"));
    const keys = (block: string) => new Set([...block.matchAll(/--([a-z0-9-]+):/g)].map((m) => m[1]));
    const dk = keys(dark), lk = keys(light);
    expect([...lk].filter((k) => !dk.has(k))).toEqual([]);
  });
});
