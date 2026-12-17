// no-triangle-glyphs — 用户裁定 12-18 全局禁文本三角字形：
// 「全局样式 UI 都必须禁止（▸/▾/▴/◂/◀/▶），太难看了，太小气」。
// 门形 = hex 门手法（源文本扫描，零白名单）：src/ 全部 .ts/.tsx/.css 剥掉
// 注释后不得出现这六个字形——剥注释是刻意的执法面选择：门管的是「会渲染
// 的文本」（JSX 文本节点、字符串字面量、CSS content），注释里的历史记述
// 与裁定引文（含「▸/▾ 字形被否」这类规则出处）不在执法面内。字符串字面量
// 与模板串保留不剥：TS 字符串就是 JSX 文本的载体（{"拉取模型 ▾"} 曾是
// 实案），CSS 的 content: "▸" 也是字符串——都是本门的正打击面。
// 替换语言（按场景）：展开/收起 → 文字或 IconChevronDown；面板折叠 →
// IconChevronRight/Left；下拉指示 → IconChevronDown；纯装饰 → 删。
// 若 pet/精灵动画帧等确需箭头字符：先以 SVG/图标评估，再动本门。
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// fileURLToPath，不做字符串裁剪（win32 的盘符教训）。
const SRC = join(fileURLToPath(import.meta.url), "../../src");
function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

/** 六个被禁字形（文本三角族）。 */
const GLYPHS = ["▸", "▾", "▴", "◂", "◀", "▶"] as const;

/** 剥注释（状态机，非正则）：块注释与行注释整段删除；单/双/
 * 模板字符串原样保留（它们是渲染文本的载体——执法面，不是噪音）。
 * 剥过头的方向只会误报（fail-loud），不会漏报——门宁可红给人看。 */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  // 状态：code（含 JSX 文本）/ line / block / sq / dq / tpl
  let state: "code" | "line" | "block" | "sq" | "dq" | "tpl" = "code";
  while (i < src.length) {
    const c = src[i]!;
    const next = src[i + 1] ?? "";
    if (state === "code") {
      if (c === "/" && next === "*") { state = "block"; i += 2; continue; }
      if (c === "/" && next === "/") { state = "line"; i += 2; continue; }
      if (c === "'") { state = "sq"; out += c; i += 1; continue; }
      if (c === '"') { state = "dq"; out += c; i += 1; continue; }
      if (c === "`") { state = "tpl"; out += c; i += 1; continue; }
      out += c;
      i += 1;
      continue;
    }
    if (state === "line") {
      if (c === "\n") { state = "code"; out += c; }
      i += 1;
      continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") { state = "code"; i += 2; continue; }
      i += 1;
      continue;
    }
    // 字符串态：保留原文；反斜杠转义成对放行。
    if (c === "\\") { out += c + next; i += 2; continue; }
    if ((state === "sq" && c === "'") || (state === "dq" && c === '"') || (state === "tpl" && c === "`")) {
      state = "code";
    }
    out += c;
    i += 1;
  }
  return out;
}

/** 执法核心（纯函数）：返回违规清单（文件相对路径 + 行号 + 字形）。 */
function glyphViolations(files: readonly string[]): string[] {
  const out: string[] = [];
  for (const file of files) {
    const stripped = stripComments(readFileSync(file, "utf8"));
    for (const g of GLYPHS) {
      let at = stripped.indexOf(g);
      while (at !== -1) {
        const line = stripped.slice(0, at).split("\n").length;
        out.push(`${file.slice(SRC.length + 1)}:${line} ${g}`);
        at = stripped.indexOf(g, at + 1);
      }
    }
  }
  return out;
}

// 扫描面：src/ 全部 .ts/.tsx/.css（styles/ 分片、pet.css、组件、根部模块）。
const SCANNED = walk(SRC).filter((p) => p.endsWith(".tsx") || p.endsWith(".ts") || p.endsWith(".css"));

describe("no-triangle-glyphs — 用户裁定 12-18 全局禁文本三角字形", () => {
  it("扫描面非空（门真的在读源，不是空转）", () => {
    expect(SCANNED.length).toBeGreaterThan(50);
    expect(SCANNED.some((p) => p.endsWith("icons.tsx"))).toBe(true);
    expect(SCANNED.some((p) => p.endsWith("30-activity.css"))).toBe(true);
  });

  it("src 剥注释后零三角字形（零白名单）", () => {
    expect(glyphViolations(SCANNED)).toEqual([]);
  });

  it("剥离器方向性钉：JSX 文本/字符串/CSS content 命中，注释放行", () => {
    // 命中面：会渲染的三种载体。
    expect(glyphViolationsOf(`<span>▾</span>`)).toContain("▾");
    expect(glyphViolationsOf(`{"拉取模型 ▾"}`)).toContain("▾");
    expect(glyphViolationsOf(`summary::before { content: "▸ "; }`)).toContain("▸");
    expect(glyphViolationsOf("{cond ? `展开 ▾ （${n} 行）` : \"收起 ▴\"}")).toBeTruthy();
    // 放行面：注释（含 JSX 注释）里的字形是记述不是渲染。
    expect(glyphViolationsOf(`// ▸/▾ 字形被否「太难看太小气」\nconst a = 1;`)).toEqual([]);
    expect(glyphViolationsOf(`{/* M75: the ◂ collapse button */}\n<b>x</b>`)).toEqual([]);
    expect(glyphViolationsOf(`/* 0.3.10：原生 ▶ 与自绘 ▸ 同屏 */\n.x { color: red; }`)).toEqual([]);
  });
});

/** 剥离器单测的便捷面：对源文本片段返回命中的字形集。 */
function glyphViolationsOf(src: string): string[] {
  const stripped = stripComments(src);
  return GLYPHS.filter((g) => stripped.includes(g));
}
