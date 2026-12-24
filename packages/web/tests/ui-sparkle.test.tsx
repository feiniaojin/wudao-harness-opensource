// @vitest-environment jsdom
// 2026-12-10 会话流四修 Task7 门：sparkle 四角星 + 呼吸动画（符号与门）。
// spec §4 裁定：四角星（Gemini 风格）+ 呼吸动画 = 全应用统一「正在工作」
// 符号。本 Task 只铺地基（图标 + 动画 + 门）——Task 8 迁 .spin 消费面并
// 退役旧 spinner。四面钉：
//   ① sparkle 进 Icon 名表（vendored 集 + 注册表 + 渲染契约：className
//      合并 "ic breathe"、尺寸三档由类型系统强制）；
//   ② `.breathe` 在 30-activity.css 且 keyframes 用 transform:scale +
//      opacity（脉动，非旋转——spec §4 红线）；时长走 var(--dur-breathe)
//      长周期档（duration 门零字面量）；
//   ③ `--dur-breathe` 在 tokens.css（暗色 :root 定义、亮色继承——对偶完
//      整性门同 ui-tokens 的 light⊆dark 语义）；
//   ④ reduced-motion 静态降级：全局唯一灭灯块里 `.breathe { animation:
//      none; opacity: .7 }`（.shimmer 灭灯的同款位置——不另开第二块，
//      ui-review-r2 I6 钉 EXACTLY ONE）。
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Icon } from "../src/components/Icon.js";
import { stylesCss } from "./styles-source.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
const mount = (el: React.ReactElement): HTMLElement => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(el);
  });
  return container;
};
afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  document.body.innerHTML = "";
});

const ACTIVITY = readFileSync(join(process.cwd(), "src/styles/30-activity.css"), "utf8");
const TOKENS = readFileSync(join(process.cwd(), "src/tokens.css"), "utf8");
const LIGHT_AT = TOKENS.indexOf('[data-theme="light"]');

describe("Task7 ① — sparkle 进 Icon 名表", () => {
  it("vendored sparkle.svg 在集内且走 vendor 归一律（@license；2026-12-24 实心例外：fill=currentColor）", () => {
    const svg = readFileSync(join(process.cwd(), "src/assets/icons/sparkle.svg"), "utf8");
    expect(svg).toContain("@license lucide-static");
    // 2026-12-24 实心星弧（用户裁定）：sparkle 是描边归一律的唯一实心例外
    //（13px 描边读作「四方的圈」）；渲染壳的 filled 旗承担 fill 注入。
    expect(svg).toContain('fill="currentColor"');
    const open = svg.slice(svg.indexOf("<svg"), svg.indexOf(">", svg.indexOf("<svg")));
    expect(open).not.toMatch(/\swidth=/);
    expect(open).not.toMatch(/\sheight=/);
    expect(open).not.toMatch(/class=/);
  });

  it("vendor-icons.mjs MANIFEST 收录 sparkle（脚本重跑不丢字形）", () => {
    const manifest = readFileSync(join(process.cwd(), "scripts/vendor-icons.mjs"), "utf8");
    expect(manifest).toMatch(/^  "sparkle",$/m);
  });

  it("渲染契约：Task8 消费形态 <Icon name=\"sparkle\" size={13|16} className=\"breathe\" /> 原样成立", () => {
    const c = mount(createElement(Icon, { name: "sparkle", size: 13, className: "breathe" }));
    const svgs = c.querySelectorAll("svg");
    expect(svgs.length).toBe(1);
    const svg = svgs[0] as SVGSVGElement;
    expect(svg.getAttribute("class")).toBe("ic breathe");
    expect(svg.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(svg.querySelector("path")).not.toBeNull();
    // 16 档同表（尺寸三档由 Icon 的联合类型在编译期强制——运行时钉宽度）。
    const d = mount(createElement(Icon, { name: "sparkle", size: 16 }));
    const wide = d.querySelector("svg") as SVGSVGElement;
    expect(Number.parseFloat(wide.getAttribute("width") ?? "")).toBeCloseTo(16 * 0.9, 6);
  });
});

describe("Task7 ② — .breathe 呼吸动画（transform+opacity 脉动）", () => {
  it(".breathe 走 var(--dur-breathe) 长周期档 + transform-origin center", () => {
    expect(ACTIVITY).toMatch(
      /\.breathe\s*\{[^}]*animation:\s*breathe var\(--dur-breathe\) ease-in-out infinite;[^}]*transform-origin:\s*center;/s,
    );
  });

  it("@keyframes breathe 纯 scale 脉动（2026-12-24 实心星弧：opacity 近消失分量退役——实心星不需要描边时代的可见性补偿）", () => {
    const kf = ACTIVITY.match(/@keyframes breathe\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(kf).toMatch(/transform:\s*scale\(/);
    expect(kf).not.toMatch(/opacity:\s*[\d.]+/); // 纯缩放（opacity 退役）
    // 旋转是旧符号的语言——呼吸 keyframes 里零 rotate。
    expect(kf).not.toMatch(/rotate/);
  });

  it("时长零字面量（duration 门：声明走 var(--dur-breathe)）", () => {
    const decl = ACTIVITY.match(/\.breathe\s*\{[^}]*\}/s)?.[0] ?? "";
    expect(decl).not.toMatch(/\b\d*\.?\d+m?s\b/);
  });
});

describe("Task7 ③ — --dur-breathe 长周期档进 tokens（对偶）", () => {
  it("--dur-breathe:3200ms 在暗色 :root 定义（亮色继承——light⊆dark 对偶门）", () => {
    expect(TOKENS.slice(0, LIGHT_AT)).toContain("--dur-breathe:3200ms");
    // 亮色块不另起炉灶（重定义会分叉两主题的呼吸节拍）。
    expect(TOKENS.slice(LIGHT_AT)).not.toMatch(/--dur-breathe:/);
  });
});

describe("Task7 ④ — reduced-motion 静态降级（全局唯一灭灯块）", () => {
  it("灭灯块里 .breathe 静态化：animation none + opacity .7", () => {
    const block = stylesCss.match(
      /@media \(prefers-reduced-motion: reduce\)\s*{([\s\S]*?)\n}/,
    )?.[1] ?? "";
    expect(block).toMatch(/\.breathe\s*\{[^}]*animation:\s*none;[^}]*opacity:\s*\.7;/s);
  });
});

// ---------------------------------------------------------------------------
// Task8 — 全 .spin 消费面迁移后旧符号退役：源码零消费防复活钉。呼吸星是
// 全应用唯一「正在工作」符号；IconSpinner / className="spin" / `.spin {` /
// @keyframes spin 任何一个回流都算复活。注意精确区分：`.tree-spin` 是树
// 局部的脉冲 token（spec §4 明示不纳入本族），钉子不得误杀——所有断言都
// 按字面前缀锚定（`.spin` 带点+花括号、`spin` 紧跟 @keyframes），而
// `tree-spin` / `tree-spin-pulse` 不含这些前缀形态。
// ---------------------------------------------------------------------------
describe("Task8 — .spin/IconSpinner 退役（零消费防复活钉）", () => {
  const srcFiles: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(tsx?|css)$/.test(e.name)) srcFiles.push(p);
    }
  };
  walk(join(process.cwd(), "src"));

  it("源码零消费：IconSpinner 组件与它的每个导入面都不在 src", () => {
    // 组件定义 + import 行 + JSX 消费——一个词锚定全族（注释也一并清了）。
    const offenders = srcFiles.filter((f) => /IconSpinner/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });

  it("源码零消费：className=\"spin\" 与 CSS 侧 `.spin {` / @keyframes spin 均零出现", () => {
    for (const f of srcFiles) {
      const text = readFileSync(f, "utf8");
      // JSX 消费形态。
      expect(text, f).not.toContain('className="spin"');
      // CSS 声明形态（`.tree-spin {` 不含 `.spin {` 字面前缀——见上）。
      expect(text, f).not.toMatch(/\.spin\s*\{/);
      // keyframes 形态（`@keyframes tree-spin-pulse` 不含 `@keyframes spin`）。
      expect(text, f).not.toMatch(/@keyframes spin\s*\{/);
    }
  });
});
